import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { RoomBuffer, type RoomObservation, type RoomEvent, type RoomRelease } from '../analytics/observations/rooms-wire.js';
import type { Static } from '@sinclair/typebox';
import { WebSocket } from 'ws';
import { MotionPacket, MotionReader, type Sample } from '../../../src/motion.js';
import { countryCode, countryList } from '../../../src/countries.js';
import { isRefused } from '../moderation/filter.js';
import { admissionPolicy, benefits, ingressPolicy, motionPolicy, voiceBitrate } from './room-policy.js';
import { LatencyWindow } from './latency.js';
import { fingerprint } from './receipts.js';
import { roomProfiles, RoomBudget } from './rates.js';
import type {
  Permission,
  InviteInfo,
  JoinOptions,
  Json,
  Listing,
  Member,
  RoomOptions,
  RoomPolicy,
  RoomView,
  DirectoryRoom,
} from './contract.js';
// The room engine only needs this capability. Provider credentials and the
// media controller stay in the application that runs the worker.
interface VoiceService {
  readonly canModerate: boolean;
  issue(room: string, seat: string, revision: number, publish: boolean): Promise<import('./contract.js').VoiceAccess>;
  retire(name: string, shutdown?: boolean): void;
}
import type { Command, Signal, Control, Collection, DataRequest, RoomAccess, RoomProfile } from './protocol.js';
import type { RoomGame as RoomGameSchema, SwitchRelease } from './game-switch.js';

import {
  Audiences,
  VoiceChannels,
  defaultPermissions,
  validChannels,
  type RoomRestrictions,
} from './audience.js';
// A single writer per room. Only control-plane operations leave this worker.
const opaque = () => randomBytes(24).toString('base64url');
const shortId = () => randomBytes(10).toString('hex');
// The per-shard server key survives replacement. It never enters a checkpoint.
const codeKey = process.env.ONVO_CHECKPOINT_TOKEN
  ? createHmac('sha256', process.env.ONVO_CHECKPOINT_TOKEN).update('room-identity-v1').digest()
  : randomBytes(32);
const digest = (id: string, code: string) =>
  createHmac('sha256', codeKey)
    .update(id + ':' + code)
    .digest('hex');

export class Refused extends Error {
  constructor(
    readonly code: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 503 = 403,
  ) {
    super(code);
  }
}

export interface Grant {
  roomPolicy?: string;
  observation?: RoomRelease;
  /** Gateway-only identifiers. No account session, grant or token is sent to a game. */
  sessionKey?: string;
  /** Issuance time of an account play grant. Renewal must not advance this. */
  issuedAt?: number;
  /** Public slug supplied by the gateway for resolving unversioned web invitations only. */
  sourceGame?: string;
  proof?: string;
  previousProof?: string;
  roomId?: string;
  generation?: number;
  /** Private admission order across devices. Excluded from all player snapshots. */
  playOrder?: number;
  /** Internal session seat behind a room-local pseudonym. Never serialize in a public view. */
  privateSeat?: string;
  guestName?: string;
  /** Standalone servers resolve site identities before issuing a grant. */
  siteMember?: boolean;
  /** Private evidence for admission and approval, independent of display settings. */
  country?: string | null;
  profile?: RoomProfile;
  plusRoom?: boolean;
  renewable?: boolean;
  sample?: string;
  collections?: Collection[];
  subject: string;
  id: string;
  game: string;
  expires: number;
}

type RoomGame = Static<typeof RoomGameSchema>;
type GameTarget = Static<typeof SwitchRelease>;
type Rotation = {
  current: RoomGame;
  changedAt: number;
  // Opaque release scopes only. In particular never reveal a private source link.
  previous: string[];
  publicSources: string[];
  inviteGame: string;
  capacity: number;
  guests: boolean;
};

type Update = {
  sampledAt?: number;
  sender: Seat;
  name: string;
  scope?: string;
  sample?: Sample;
  packet?: MotionPacket;
  frame?: string;
  bytes?: number;
  delayed?: number;
};
interface Seat {
  participant?: string;
  awayAt?: number;
  /** Negotiated on every socket, never inferred from browser or platform. */
  handoff?: boolean;
  /** Original grant still proves this seat until the replacement socket binds. */
  switching?: boolean;
  activated?: (success: boolean) => void;
  moved?: boolean;
  slot?: number;
  motion?: { reader: MotionReader; sent: Sample[]; received: Sample[] };
  ownerId: string;
  grant: Grant;
  spectator: boolean;
  role: string | null;
  ready: boolean;
  textMuted: boolean;
  voiceMuted: boolean;
  permissions: Permission[];
  group: string | null;
  selectedVoice: 'room' | 'group';
  voicePublish?: boolean;
  lastSwitch?: number;
  audienceKey?: string;
  edits?: number[];
  moderator: boolean;
  voiceRevision?: number;
  voiceHoldUntil?: number;
  dataBudget?: { reset: number; count: number };
  lastVoice: number;
  joined: boolean;
  lastChat: number;
  lastReaction?: number;
  until: number;
  ticket?: string;
  requestId?: string;
  ws?: WebSocket;
}

export type Referee = {
  receive(seat: string, input: Json): void;
  /** Server-private JSON. Restore must reject incompatible state. */
  checkpoint?(): Json;
  restore?(data: Json): void;
  close(): void;
};
export type RoomRules = (room: {
  game: string;
  seats(): { host: string; players: string[]; reserved: string[] };
  send(seat: string, data: Json): boolean;
  restrict(access: RoomRestrictions | null): void;
  /** Require gameplay inputs to go through the referee. */
  authoritative(): void;
}) => Referee | undefined;

interface Lobby {
  observation?: RoomObservation;
  rotation?: Rotation;
  releaseNotice?: { type:'release'; version:number; reloadAt:number|null };
  dirty?: () => void;
  creatorKey: string;
  allowGuests?: boolean;
  /** The original public seat, if any. Resolve its current display country when listing. */
  creatorSeat?: string;
  allowedCountries: string[];
  policy: RoomPolicy;
  audiences: Audiences;
  media: VoiceChannels;

  referee?: Referee;
  sample?: string;
  collections: Collection[];
  id: string;
  game: string;
  name: string;
  capacity: number;
  listed: boolean;
  requiresApproval: boolean;
  // Waiting sockets cannot receive room traffic or consume gameplay seats.
  waiting: Map<string, Seat>;
  code?: string;
  chat: boolean;
  locked: boolean;
  hostId: string;
  seats: Map<string, Seat>;
  // At most four streams per sender. Keep their order through pacing and replacement.
  pending: Map<Seat, Update[]>;
  budget: RoomBudget;
  lane: number;
  kicks: Map<string, number>;
  bans: Map<string, string>;
  silenced: Map<string, { textMuted: boolean; voiceMuted: boolean }>;
  voiceAvailable: boolean;
  voice: boolean;
  voiceRequested: boolean;
  voiceHeld?: boolean;
  state: Json;
  version: number;
}

// An explicit allowlist keeps credentials, waiting sockets, ticket nonces,
// transport dictionaries, voice tokens, in-flight chat and poses out of Redis.
function saveRoom(room: Lobby) {
  const {
    id,
    creatorKey,
    allowGuests,
    creatorSeat,
    allowedCountries,
    policy,
    game,
    sample,
    collections,
    name,
    capacity,
    listed,
    requiresApproval,
    code,
    chat,
    locked,
    hostId,
    voiceRequested,
    state,
    version,
  } = room;
  const seats = Array.from(room.seats.values(), (s) => ({
    participant: s.participant,
    // Recovery requires a fresh gateway binding and a fresh consent check.
    grant: s.grant.roomPolicy ? { ...s.grant, roomPolicy: undefined } : s.grant,
    joined: s.joined,
    moved: s.moved,
    switching: s.switching,
    handoff: s.handoff,
    ownerId: s.ownerId,
    spectator: s.spectator,
    ready: s.ready,
    textMuted: s.textMuted,
    voiceMuted: s.voiceMuted,
    permissions: s.permissions,
    role: s.role,
    group: s.group,
    selectedVoice: s.selectedVoice,
    moderator: s.moderator,
    until: s.ws ? null : s.until,
    lastChat: s.lastChat,
    edits: s.edits,
    dataBudget: s.dataBudget,
  })).filter((s) => s.joined || s.grant.id === hostId);
  return {
    format: 1,
    observation: room.observation,
    rotation: room.rotation,
    id,
    creatorKey,
    allowGuests,
    creatorSeat,
    allowedCountries,
    policy,
    game,
    sample,
    collections,
    name,
    capacity,
    listed,
    requiresApproval,
    code,
    chat,
    locked,
    hostId,
    voiceRequested,
    state,
    version,
    seats,
    rates: room.budget.rates,
    voiceHeld: room.voiceHeld,
    groups: room.audiences.checkpoint(),
    kicks: [...room.kicks],
    bans: [...room.bans],
    silenced: [...room.silenced],
    trusted: !!room.referee,
    simulation: room.referee?.checkpoint?.(),
  };
}
export type SavedRoom = ReturnType<typeof saveRoom>;
export type RoomJournal = {
  dirty(id: string): void;
  flush(): Promise<void>;
  valid(): boolean;
};

type Binding = { room: Lobby; seat: Seat };
type Ticket = Binding & { expires: number; resume?: Grant };

function checkedCountries(input: unknown): string[] {
  const codes = countryList(input);
  if (!codes) throw new Refused('invalid_countries', 400);
  return codes;
}
function allowedIn(room: Lobby, grant: Grant) {
  return !room.allowedCountries.length || room.allowedCountries.includes(countryCode(grant.country) ?? '');
}
// Only gateway-authenticated accounts can own a room. The seat may be hidden.
function accountSeat(grant: Grant) {
  return grant.siteMember === true || grant.subject.startsWith('account-');
}
function observeSeat(room: RoomObservation, seat: Seat) {
  return !room.consentRequired || !accountSeat(seat.grant) || !!seat.grant.roomPolicy;
}
const creatorKey = (grant: Grant) => createHash('sha256').update(grant.subject).digest('hex');
function roomPolicy(tier: RoomPolicy['tier']): RoomPolicy {
  const { voiceIncluded, audioBitrate, lifetimeSeconds } = benefits[tier];
  return {
    tier, voiceIncluded, audioBitrate,
    warningSeconds: admissionPolicy.warningSeconds,
    expiresAt: lifetimeSeconds === null ? null : Date.now() + lifetimeSeconds * 1000,
  };
}
function hostReturnAt(room: Lobby) {
  const host = room.seats.get(room.hostId);
  return host?.joined && !presentInRoom(host) ? host.until : undefined;
}
// During a handoff, keep connected players in the directory while their
// replacement socket opens. The in-game roster still reports real connectivity.
function presentInRoom(seat?: Seat) {
  return !!seat?.ws || (!!seat?.switching && !seat.moved && seat.until > Date.now());
}
function sameRoom(grant: Grant, room: Lobby) {
  return grant.game === room.game && (!grant.roomId ||
    (grant.roomId === room.id && grant.generation === room.rotation?.current.generation));
}
function switchedSession(room: Lobby, grant: Grant) {
  if (!room.rotation || !grant.sessionKey || !accountSeat(grant) || grant.roomId) return;
  for (const seat of room.seats.values()) {
    if (seat.grant.sessionKey === grant.sessionKey && seat.grant.subject === grant.subject) return seat;
  }
}
function reloadGrant(room: Lobby, grant: Grant) {
  // Only a new account grant may replace a lost browser credential. In
  // particular an A grant from before A → B → A is not a reload of the new A.
  return room.rotation && grant.game === room.game && grant.issuedAt !== undefined &&
    grant.issuedAt >= room.rotation.changedAt;
}
function visible(room: Lobby, subject: string) {
  return !room.bans.has(subject) && (room.kicks.get(subject) ?? 0) <= Date.now();
}
function publicSource(grant: Grant) {
  return grant.sourceGame && !grant.sourceGame.startsWith('link_')
    ? createHash('sha256').update(grant.sourceGame).digest('hex') : undefined;
}
// Even in a persistent room, retain the original invite and only a bounded
// set of recent releases. Repeated selections refresh their position.
function remember(history: string[] = [], value?: string) {
  if (!value || history[0] === value) return history;
  const next = history.filter((v) => v !== value);
  if (next.length >= admissionPolicy.switchHistory) next.splice(1, 1);
  return [...next, value];
}
function identity(grant: Grant) {
  const guest = !accountSeat(grant);
  return {
    country: countryCode(guest ? grant.country : grant.profile?.country),
    guest,
    ...(grant.privateSeat ? { anonymous: true } : {}),
    ...(grant.guestName ? { guestName: grant.guestName } : {}),
  };
}

function publicGender(grant: Grant, gender?: string) {
  return !grant.privateSeat && accountSeat(grant) && (gender === 'male' || gender === 'female') ? gender : undefined;
}

function visibleProfile(grant: Grant, profile?: RoomProfile): RoomProfile | undefined {
  if (!profile || !accountSeat(grant)) return;
  // A slow claim or callback must never undo a more recent privacy edit.
  if (grant.profile && grant.profile.at > profile.at) return grant.profile;
  return {
    at: profile.at,
    country: countryCode(profile.country),
    gender: publicGender(grant, profile.gender),
  };
}

function displayName(value: string) {
  const name = value.normalize('NFC').trim().replace(/ +/g, ' ');
  if (
    name.length > 24 ||
    !/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(name) ||
    /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}@]/u.test(value)
  ) throw new Refused('invalid_guest_name', 400);
  return name;
}

// The gateway continues to meter the same account and session. The worker
// maps it to a new random id only at admission, including chat and LiveKit.
function present(grant: Grant, { anonymous, guestName }: JoinOptions): Grant {
  const signedIn = accountSeat(grant);
  if (anonymous && !signedIn) throw new Refused('account_required');
  if (anonymous && grant.siteMember) throw new Refused('site_identity_required');
  if (guestName !== undefined) {
    if (signedIn && !anonymous && !grant.privateSeat) throw new Refused('invalid_guest_name', 400);
    grant = { ...grant, guestName: displayName(guestName) };
  }
  if (anonymous) grant = { ...grant, privateSeat: grant.id, id: shortId() };
  return { ...grant, profile: visibleProfile(grant, grant.profile) };
}
function membership(room: Lobby, sessionSeat: string) {
  const seat = room.seats.get(sessionSeat);
  if (seat && !seat.grant.privateSeat) return seat;
  for (const other of room.seats.values()) if (other.grant.privateSeat === sessionSeat) return other;
}

function listing(room: Lobby): Listing {
  return {
    id: room.id,
    allowGuests: room.allowGuests ?? true,
    name: room.name,
    capacity: room.capacity,
    creatorCountry: room.creatorSeat ? countryCode(room.seats.get(room.creatorSeat)?.grant.profile?.country) : null,
    allowedCountries: room.allowedCountries,
    occupied: room.seats.size,
    playing: [...room.seats.values()].filter((s) => presentInRoom(s) && !s.spectator).length,
    listed: room.listed,
    requiresApproval: room.requiresApproval,
    requiresCode: !!room.code,
    locked: room.locked,
  };
}

/** Signed-in players in the room, the host first. Hidden accounts, guests and
 *  spectators stay out, and a room with a code tells nobody who is inside. */
const shownPeople = 8;
function people(room: Lobby, subject: string) {
  if (room.code || (room.allowGuests === false && !subject.startsWith('account-'))) return [];
  const shown = [];
  for (const [id, seat] of room.seats) {
    if (!seat.joined || !seat.ws || seat.spectator || seat.grant.privateSeat || !accountSeat(seat.grant)) continue;
    const uid = Number(seat.grant.subject.slice(8));
    if (Number.isSafeInteger(uid) && uid > 0) shown.push({ uid, host: id === room.hostId });
  }
  return shown.sort((a, b) => Number(b.host) - Number(a.host)).slice(0, shownPeople);
}

function requests(room: Lobby) {
  return [...room.waiting.values()]
    .filter((s) => s.ws && s.until > Date.now())
    .map((s) => ({
      id: s.requestId!,
      member: s.grant.id,
      ...identity(s.grant),
      spectator: s.spectator,
      expiresAt: s.until,
    }));
}
function notifyManagers(room: Lobby) {
  const frame = JSON.stringify({ type: 'requests', requests: requests(room) });
  for (const s of room.seats.values())
    if (s.ws && (s.permissions.includes('admit') || s.grant.id === room.hostId)) deliver(s.ws, frame);
}
function roster(room: Lobby) {
  const members: Member[] = [];
  for (const seat of room.seats.values()) {
    if (seat.joined) {
      const gender = publicGender(seat.grant, seat.grant.profile?.gender);
      members.push({
        id: seat.grant.id,
        ...identity(seat.grant),
        ...(gender ? { gender } : {}),
        ownerId: seat.ownerId,
        connected: !!seat.ws,
        spectator: seat.spectator,
        role: seat.role,
        ready: seat.ready,
        muted: seat.textMuted && seat.voiceMuted,
        textMuted: seat.textMuted,
        voiceMuted: seat.voiceMuted,
        permissions: seat.permissions,
        group: room.audiences.restricted ? null : seat.group,
        moderator: seat.moderator,
      });
    }
  }
  return members;
}
function view(room: Lobby, viewer: Seat, members = roster(room)): RoomView {
  const owner = viewer.grant.id === room.hostId;
  const host = room.seats.get(room.hostId);
  const audience = room.audiences.for(room, viewer);
  return {
    ...listing(room),
    generation: room.rotation?.current.generation ?? 0,
    rates: room.budget.rates,
    policy: room.policy,
    collections: room.collections,
    members,
    hostId: room.hostId,
    hostReturnAt: hostReturnAt(room),
    chat: room.chat,
    // Tells the players that this service takes replies and reactions.
    reactions: true,
    voice: room.voice,
    channels: room.audiences.channels,
    audience,
    voiceRevision: room.media.revision(audience),
    ...(audience.voice ? { voiceInstance: room.media.instance } : {}),
    ...(room.rotation ? { inviteGame: room.rotation.inviteGame } : {}),
    ...(owner ? { switchCapacity: room.rotation?.capacity ?? room.capacity } : {}),
    voiceAvailable: room.voiceAvailable,
    ...(owner || viewer.permissions.includes('admit') ? { requests: requests(room) } : {}),
    ...(owner ? { banned: [...room.bans.values()] } : {}),
    ...(host && (owner || !host.grant.privateSeat)
      ? { creatorHost: room.creatorKey === creatorKey(host.grant) }
      : {}),
    state: room.state,
    version: room.version,
  };
}

function deliver(ws: WebSocket, frame: string) {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > 256 * 1024) {
    ws.terminate();
    return;
  }
  ws.send(frame);
}

function broadcast(room: Lobby, packet: object, except?: Seat) {
  const frame = JSON.stringify(packet);
  for (const seat of room.seats.values()) {
    if (seat.ws && seat !== except && seat.grant.expires > Date.now()) deliver(seat.ws, frame);
  }
}

function revokeVoice(room: Lobby, seat: Seat) {
  room.media.revoke(seat.voiceRevision);
  seat.voiceRevision = seat.voiceHoldUntil = seat.voicePublish = undefined;
}

function changed(room: Lobby, except?: Seat, privacyOnly = false) {
  room.dirty?.();
  // Re-evaluate only on membership/policy changes. Never rotate another group's audio.
  const live = new Set<number>();
  const now = Date.now();
  for (const seat of room.seats.values()) {
    if (seat.voiceRevision === undefined) continue;
    const a = room.audiences.for(room, seat);
    if (seat.grant.expires <= now || (!seat.ws && (seat.voiceHoldUntil ?? 0) <= now) ||
        seat.voiceRevision !== room.media.revision(a) || seat.voicePublish !== a.canSpeak)
      revokeVoice(room, seat);
  }
  const members = roster(room);
  const frames = new Map<string, string>();
  for (const seat of room.seats.values()) {
    // A revocation affects every holder of the same LiveKit channel.
    if (seat.voiceRevision !== undefined && !room.media.isIssued(seat.voiceRevision)) revokeVoice(room, seat);
    if (!seat.ws) {
      if (seat.voiceRevision !== undefined) live.add(seat.voiceRevision);
      continue;
    }
    if (seat.grant.expires <= now) continue;
    const snapshot = view(room, seat, members);
    live.add(snapshot.voiceRevision);
    // Never signal a hidden change to unaffected participants. Reuse the
    // serialized body only for identical rights, including manager-only fields.
    const key = JSON.stringify([seat.grant.id === room.hostId, snapshot.audience, snapshot.voiceRevision]);
    if (privacyOnly && seat.audienceKey === key) continue;
    seat.audienceKey = key;
    if (seat === except) continue;
    let frame = frames.get(key);
    if (!frame) {
      frame = JSON.stringify({ type: 'room', room: snapshot });
      frames.set(key, frame);
    }
    deliver(seat.ws, frame);
  }
  room.media.prune(live);
}
function sendGroup(room: Lobby, scope: string, packet: object) {
  const frame = JSON.stringify(packet);
  for (const member of room.seats.values()) {
    if (member.ws && member.grant.expires > Date.now() && room.audiences.scope(member) === scope)
      deliver(member.ws, frame);
  }
}
export type Limits = { rooms: number; grants: number; sockets: number };
export const labLimits: Limits = { rooms: 64, grants: 256, sockets: 128 };
export const workerLimits: Limits = { rooms: 1024, grants: 16384, sockets: 4096 };

export class Rooms {
  readonly observations = new RoomBuffer();

  // Called at membership transitions only. The queue stays in memory on
  // this worker. No identifiers shared with clients enter an observation.
  private observe(room: Lobby, kind: RoomEvent['kind'], seat?: Seat) {
    const data = room.observation;
    if (!data || !data.started || !this.observations.enabled(data)) return;
    if (data.consentRequired && (!seat || !observeSeat(data, seat))) return;
    const at = Date.now();
    let players = 0;
    for (const other of room.seats.values()) if (other.joined && other.ws && !other.spectator) players++;
    const wait = seat?.awayAt;
    this.observations.add({
      id: randomUUID(), at, kind, game: data.game, version: data.version, linked: data.linked,
      ...(seat?.grant.roomPolicy ? { roomPolicy: seat.grant.roomPolicy } : {}),
      session: data.session, actor: seat?.participant ?? data.session, guest: seat ? !accountSeat(seat.grant) : false,
      roomRole: !seat || room.hostId === seat.grant.id ? 'host' : seat.spectator ? 'spectator' : 'player',
      roomAccess: !room.listed ? 'private' : room.requiresApproval || room.locked || room.code ||
        room.allowedCountries.length ? 'restricted' : 'public',
      roomPlayers: players, roomGeneration: room.rotation?.current.generation ?? 0,
      ...(wait && (kind === 'room.join' || kind === 'room.reconnect')
        ? { roomWaitMs: Math.min(86_400_000, Math.max(0, at - wait)) } : {}),
    });
  }

  private departed(room: Lobby, seat: Seat) {
    if (!seat.participant || seat.awayAt !== undefined) return;
    seat.awayAt = Date.now();
    this.observe(room, 'room.leave', seat);
  }
  private readonly grants = new Map<string, Grant>();
  private readonly rooms = new Map<string, Lobby>();
  private readonly tickets = new Map<string, Ticket>();
  private readonly consumed = new Map<string, number>();
  private trackReceipts = false;
  enableReceipts() {
    this.trackReceipts = true;
  }
  receipts(hashes: string[]) {
    return hashes.flatMap((id, i) => (this.consumed.has(id) ? [i] : []));
  }
  private readonly attempts = new Map<string, { failures: number; retryAt: number }>();
  private readonly joinAttempts = new Map<string, { count: number; retryAt: number }>();
  // Stagger rooms across one movement period, avoiding a worker-wide burst.
  private readonly lanes = Array.from({ length: 4 }, () => new Set<Lobby>());
  private wakeMotion?: (lane: number) => void;
  private nextLane = 0;
  private tick = 0;
  private batchMotion = false;
  adjustMotion(busy: number, loopMs: number, framesPerSecond: number) {
    const high = motionPolicy.batchAbove,
      low = motionPolicy.speedUpBelow;
    if (busy >= high.busy || loopMs >= high.loopMs || framesPerSecond >= high.framesPerSecond)
      this.batchMotion = true;
    else if (busy <= low.busy && loopMs <= low.loopMs && framesPerSecond <= low.framesPerSecond)
      this.batchMotion = false;
  }
  private readonly motionWait = new LatencyWindow();
  readonly stats = {
    signals: 0,
    coalesced: 0,
    dropped: 0,
    delivered: 0,
    frames: 0,
    events: 0,
    binaryIn: 0,
    binaryFrames: 0,
    motionBytesOut: 0,
    paced: 0,
    eventsLimited: 0,
  };
  constructor(
    private readonly graceMs = 15_000,
    private readonly ticketMs = ingressPolicy.ticketMs,
    private readonly voiceService?: VoiceService,
    private readonly shard = '',
    readonly limits: Limits = labLimits,
    private readonly rules?: RoomRules,
    private readonly profiles = roomProfiles(),
    private readonly hostGraceMs = admissionPolicy.hostReturnSeconds * 1000,
  ) {}
  journal?: RoomJournal;
  // A paused or partitioned former writer must not keep processing traffic.
  serving() {
    return !this.journal || this.journal.valid();
  }
  checkpoint(id: string) {
    const room = this.rooms.get(id);
    return room ? saveRoom(room) : null;
  }
  checkpointSimulations() {
    for (const room of this.rooms.values()) if (room.referee?.checkpoint) room.dirty?.();
  }
  private readonly reservations = new Set<Seat>();
  restore(data: SavedRoom, lastSeen: number) {
    const now = Date.now();
    const { seats, groups, bans, kicks, silenced, rates, simulation, trusted, format, ...common } = data;
    if (
      format !== 1 ||
      !data.id.startsWith(this.shard) ||
      this.rooms.has(data.id) ||
      !/^[a-f0-9]{20}$/.test(data.id) ||
      !seats.length ||
      seats.length > data.capacity ||
      data.capacity > 16 ||
      this.rooms.size >= this.limits.rooms
    )
      throw Error('Invalid room checkpoint');
    if (
      (data.policy.expiresAt !== null && data.policy.expiresAt <= now) ||
      (seats.some((s) => s.joined) && lastSeen + admissionPolicy.recoverySeconds * 1000 <= now)
    )
      return false;
    // Older checkpoints predate the entitlement. Resolve those from the
    // original room tier so a legacy Free call cannot resume on recovery.
    const voiceIncluded = data.policy.voiceIncluded ?? benefits[data.policy.tier]?.voiceIncluded === true;
    const policy = {
      ...data.policy,
      voiceIncluded,
      audioBitrate: voiceIncluded ? data.policy.audioBitrate : 0,
    };
    const room: Lobby = {
      ...common,
      allowedCountries: checkedCountries(data.allowedCountries ?? []),
      waiting: new Map(),
      seats: new Map(),
      pending: new Map(),
      lane: this.nextLane++ % this.lanes.length,
      budget: new RoomBudget(rates),
      bans: new Map(bans),
      kicks: new Map(kicks),
      silenced: new Map(silenced),
      audiences: Audiences.recover(groups),
      media: this.roomMedia(data.id),
      policy,
      ...this.roomVoice(policy, data.voiceRequested, !!data.voiceHeld),
    };
    for (const seat of seats) {
      const until = seat.until ?? lastSeen + admissionPolicy.recoverySeconds * 1000;
      if (seat.grant.game !== data.game || room.seats.has(seat.grant.id)) throw Error('Invalid saved seat');
      if (until <= now || seat.grant.expires <= now) continue;
      room.seats.set(seat.grant.id, { ...seat, until, lastVoice: 0,
        ...(seat.participant ? { awayAt: lastSeen } : {}) });
    }
    const host = room.seats.get(data.hostId);
    // A restart never promotes another seat or restarts an existing countdown.
    if (!host || host.spectator || !accountSeat(host.grant)) return false;
    host.until = Math.min(host.until, host.grant.expires, policy.expiresAt ?? Infinity);
    try {
      this.installRules(room);
      if (trusted !== !!room.referee) throw Error('Rules version mismatch');
      if (trusted) {
        if (simulation === undefined || !room.referee?.restore) throw Error('Missing saved rules');
        room.referee.restore(simulation);
      }
    } catch (error) {
      room.referee?.close();
      throw error;
    }
    if (this.reservations.size + room.seats.size > this.limits.sockets)
      throw Error('Recovery exceeds seat capacity');
    for (const seat of room.seats.values()) this.reservations.add(seat);
    this.track(room);
    return true;
  }
  private track(room: Lobby) {
    this.rooms.set(room.id, room);
    if (this.journal) {
      room.dirty = () => this.journal!.dirty(room.id);
      room.dirty();
    }
  }
  metrics() {
    return {
      ...this.stats,
      reservations: this.reservations.size,
      rooms: this.rooms.size,
      grants: this.grants.size,
      tickets: this.tickets.size,
      motionWaitP95Ms: this.motionWait.p95(),
      motionPeriodMs: this.batchMotion ? 32 : 16,
    };
  }
  // Recovery creates a fresh instance, so pre-crash JWTs cannot re-enter.
  private roomMedia(id: string) {
    return new VoiceChannels('onvo-room-' + id, (name) => void this.voiceService?.retire(name, this.suspendMedia));
  }
  private roomVoice(policy: RoomPolicy, requested: boolean, held: boolean) {
    const voiceHeld = policy.voiceIncluded && held;
    const voiceRequested = policy.voiceIncluded && requested;
    const voiceAvailable = policy.voiceIncluded && !!this.voiceService && !this.suspendMedia && !voiceHeld;
    return { voiceAvailable, voiceRequested, voiceHeld, voice: voiceAvailable && voiceRequested };
  }
  private suspendMedia = false;
  voiceHeld = false;
  setVoiceHold(value: boolean) {
    this.voiceHeld = value;
    if (value || this.suspendMedia || !this.voiceService) return;
    for (const room of this.rooms.values())
      if (room.voiceHeld) {
        Object.assign(room, this.roomVoice(room.policy, room.voiceRequested, false));
        changed(room);
      }
  }
  get voiceSuspended() {
    return this.suspendMedia;
  }
  // Operator override is independent of the host's preference. This only
  // runs on transitions. The movement, chat and admission paths never wait
  // for LiveKit, including during channel retirement.
  setVoiceSuspended(suspended: boolean) {
    if (this.suspendMedia === suspended) return;
    this.suspendMedia = suspended;
    if (!this.voiceService) return;
    for (const room of this.rooms.values()) {
      if (!room.policy.voiceIncluded) continue;
      Object.assign(
        room,
        this.roomVoice(room.policy, room.voiceRequested, this.voiceHeld && !!room.voiceHeld),
      );
      changed(room);
    }
  }
  // A stale gateway can still send a create after the controller starts draining.
  // Check inside create, after reading the body, also covering prepared rooms.
  draining = false;
  // Only dirty senders are touched at flush time. A slow reader drops old
  // motion instead of delaying the next reliable chat or room update.
  binary(binding: Binding, ws: WebSocket, input: Uint8Array) {
    const { seat } = binding;
    if (!seat.motion || !seat.joined || seat.ws !== ws) throw new Refused('invalid_motion');
    // Advance the sender dictionary even when policy or pacing discards a sample.
    // Only the worker assigns the sender ID and recipient set.
    seat.motion.reader.read(input, (sample) => {
      this.stats.binaryIn++;
      const { name, peer } = sample.layout;
      this.queue(binding, ws, { sender: seat, name, scope: peer ?? undefined, sample });
    });
  }

  signal(binding: Binding, ws: WebSocket, op: Signal) {
    const frame = JSON.stringify({
      type: 'signal',
      from: binding.seat.grant.id,
      name: op.name,
      data: op.data,
    });
    this.queue(binding, ws, {
      sender: binding.seat,
      name: op.name,
      frame,
      scope: op.scope,
      bytes: Buffer.byteLength(frame),
    });
  }

  private queue({ room, seat }: Binding, ws: WebSocket, update: Update) {
    if (!seat.joined || seat.ws !== ws || seat.spectator || seat.grant.expires <= Date.now()) return;
    if (room.audiences.rulesOnly || (update.scope && room.audiences.scope(seat) !== update.scope)) return;
    let batch = room.pending.get(seat);
    if (!batch) {
      batch = [];
      room.pending.set(seat, batch);
      this.lanes[room.lane]!.add(room);
      this.wakeMotion?.(room.lane);
    }
    let index = 0;
    for (; index < batch.length; index++) {
      const prev = batch[index]!;
      if (prev.name === update.name && prev.scope === update.scope) {
        this.stats.coalesced++;
        update.delayed = prev.delayed;
        break;
      }
    }
    if (index >= 4) {
      this.stats.dropped++;
      return;
    }
    // Sample one in 64 without an additional clock read on every packet.
    if ((this.stats.signals++ & 63) === 0) update.sampledAt = performance.now();
    batch[index] = update;
  }

  // One scheduler per worker. Event-only rooms never arm it. Stop as soon
  // as the last dirty room drains, even when its sockets stay connected.
  startMotionClock() {
    let timer: ReturnType<typeof setInterval> | undefined;
    const stop = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const pending = () => this.lanes.some((lane) => lane.size > 0);
    this.wakeMotion = (lane) => {
      if (timer !== undefined) return;
      this.tick = lane;
      timer = setInterval(() => {
        this.flushNext();
        if (!this.batchMotion && pending()) this.flushNext();
        if (!pending()) stop();
      }, 8);
    };
    if (pending()) this.wakeMotion(this.lanes.findIndex((lane) => lane.size > 0));
    return () => {
      this.wakeMotion = undefined;
      stop();
    };
  }
  flushNext() {
    this.flushLane(this.lanes[this.tick++ % this.lanes.length]!);
  }
  flush() {
    for (const lane of this.lanes) this.flushLane(lane);
  }
  private flushLane(dirty: Set<Lobby>) {
    if (!dirty.size || !this.serving()) return;
    const now = Date.now(),
      clock = performance.now();
    // A flush is synchronous. Reuse scratch space across rooms, never the
    // per-recipient dictionary or any bytes handed to a socket.
    const ready: Update[] = [];
    const batch: string[] = [];
    const binary: Uint8Array[] = [];
    for (const room of dirty) {
      ready.length = 0;
      // Charge the latest value once, before fan-out. Keep throttled values
      // at the front for the next tick, without building a history of poses.
      for (const [sender, updates] of room.pending) {
        if (!sender.ws || sender.grant.expires <= now || room.audiences.rulesOnly) {
          room.pending.delete(sender);
          continue;
        }
        let retained = 0;
        for (const u of updates) {
          if (u.scope && room.audiences.scope(sender) !== u.scope) continue;
          if (!room.budget.take(sender.grant.subject, 'movement', clock)) {
            if (u.delayed === undefined) {
              u.delayed = clock;
              this.stats.paced++;
            }
            if (clock - u.delayed > 1000) {
              this.stats.dropped++;
            } else updates[retained++] = u;
            continue;
          }
          if (u.sample) {
            const sent = sender.motion!.sent;
            u.packet = new MotionPacket(u.sample, sender.slot!, sender.grant.id, sent[u.sample.id]);
            sent[u.sample.id] = u.sample;
          }
          if (u.sampledAt !== undefined) this.motionWait.record(clock - u.sampledAt, clock);
          ready.push(u);
        }
        if (retained) updates.length = retained;
        else room.pending.delete(sender);
      }
      if (!room.pending.size) dirty.delete(room);
      if (!ready.length) continue;
      for (const seat of room.seats.values()) {
        const ws = seat.ws;
        if (!ws || ws.readyState !== WebSocket.OPEN || seat.grant.expires <= now) continue;
        let scope: string | null | undefined;
        let size = 0,
          binarySize = 0;
        batch.length = binary.length = 0;
        for (const u of ready) {
          if (u.sender === seat) continue;
          if (u.scope) {
            if (scope === undefined) scope = room.audiences.scope(seat);
            if (scope !== u.scope) continue;
          }
          if (ws.bufferedAmount > 32768) {
            this.stats.dropped++;
            continue;
          }
          if (seat.motion && u.packet) {
            const received = seat.motion.received;
            const packet = u.packet.forPeer(received[u.packet.id]);
            if (ready.length === 1) {
              // No concatenation or temporary list for the common single update.
              this.sendBinary(ws, packet);
              received[u.packet.id] = u.packet.sample;
              continue;
            }
            if (binarySize + packet.length > 16384) {
              this.sendBinaryBatch(ws, binary, binarySize);
              binary.length = 0;
              binarySize = 0;
              if (ws.bufferedAmount > 32768) {
                this.stats.dropped++;
                continue;
              }
            }
            binary.push(packet);
            binarySize += packet.length;
            received[u.packet.id] = u.packet.sample;
          } else {
            // A legacy recipient needs one JSON encoding, shared with all
            // other legacy recipients. Modern peers stay on the binary path.
            if (u.frame === undefined) {
              u.frame = JSON.stringify({
                type: 'signal',
                from: u.sender.grant.id,
                name: u.name,
                data: u.sample!.layout.root.write(u.sample!),
              });
              u.bytes = Buffer.byteLength(u.frame);
            }
            if (size + u.bytes! > 16 * 1024 - 64) {
              this.sendSignals(ws, batch);
              size = 0;
              batch.length = 0;
            }
            batch.push(u.frame);
            size += u.bytes! + 1;
          }
        }
        if (binary.length) this.sendBinaryBatch(ws, binary, binarySize);
        if (batch.length) this.sendSignals(ws, batch);
      }
    }
  }

  private sendBinaryBatch(ws: WebSocket, batch: Uint8Array[], size: number) {
    this.sendBinary(ws, batch.length === 1 ? batch[0]! : Buffer.concat(batch, size), batch.length);
  }

  private sendBinary(ws: WebSocket, packet: Uint8Array, count = 1) {
    ws.send(packet);
    this.stats.motionBytesOut += packet.length;
    this.stats.binaryFrames++;
    this.stats.frames++;
    this.stats.delivered += count;
  }

  private sendSignals(ws: WebSocket, batch: string[]) {
    if (ws.bufferedAmount > 32768) {
      this.stats.dropped += batch.length;
      return;
    }
    const frame = batch.length === 1 ? batch[0]! : '{"type":"signals","items":[' + batch.join(',') + ']}';
    ws.send(frame);
    this.stats.motionBytesOut += Buffer.byteLength(frame);
    this.stats.frames++;
    this.stats.delivered += batch.length;
  }

  async voice({ room, seat }: Binding, ws: WebSocket) {
    if (!room.policy.voiceIncluded || !room.voiceAvailable || !room.voice)
      throw new Refused('voice_disabled');
    const access = room.audiences.for(room, seat);
    if (
      !seat.joined ||
      !this.voiceService ||
      !this.voiceService.canModerate ||
      !access.voice ||
      seat.ws !== ws ||
      seat.grant.expires <= Date.now()
    )
      throw new Refused('voice_disabled');
    const rev = room.media.revision(access);
    if (seat.voiceRevision === rev && Date.now() - seat.lastVoice < 500) throw new Refused('try_later', 429);
    seat.voiceRevision = rev;
    seat.lastVoice = Date.now();
    seat.voicePublish = access.canSpeak;
    room.media.grant(rev);
    const grant = await this.voiceService.issue(room.media.name(rev), seat.grant.id, rev, access.canSpeak);
    const after = room.audiences.for(room, seat);
    if (
      seat.ws !== ws ||
      !this.serving() ||
      !this.voiceService.canModerate ||
      seat.grant.expires <= Date.now() ||
      rev !== room.media.revision(after) ||
      access.canSpeak !== after.canSpeak
    )
      throw new Refused('voice_disabled');
    return { ...grant, audioBitrate: room.policy.audioBitrate };
  }

  guest(game: string, subject = opaque()) {
    const { token } = this.localGrant(game, subject, admissionPolicy.grantSeconds);
    return { token };
  }

  /** In-memory credentials only. The production gateway supplies its own grants. */
  localGrant(game: string, subject: string, ttlSeconds: number, member?: { displayName?: string }) {
    if (this.grants.size >= this.limits.grants) throw new Refused('lab_full', 429);
    const token = opaque();
    const expires = Date.now() + ttlSeconds * 1000;
    this.grants.set(token, {
      subject,
      id: shortId(),
      game,
      expires,
      ...(member && { siteMember: true, guestName: member.displayName === undefined ? undefined : displayName(member.displayName) }),
    });
    return { token, expiresAt: expires };
  }

  revokeLocalMember(game: string, subject: string) {
    const matches = (grant: Grant) => grant.siteMember && grant.subject === subject && grant.game === game;
    for (const [token, grant] of this.grants) if (matches(grant)) this.grants.delete(token);
    for (const room of this.rooms.values()) {
      if (room.game !== game) continue;
      for (const seat of room.waiting.values()) if (matches(seat.grant)) this.dismiss(room, seat, 'revoked');
      for (const seat of room.seats.values()) if (matches(seat.grant)) this.remove(room, seat, 'revoked');
    }
  }

  authorize(game: string, bearer: string | undefined) {
    const grant = bearer?.startsWith('Bearer ') && this.grants.get(bearer.slice(7));
    if (!grant || grant.game !== game || grant.expires <= Date.now()) throw new Refused('invalid_grant', 401);
    return grant;
  }

  // Creator-only, off the gameplay path. Count connected seats even in private
  // rooms. A notice cannot be authored by client events or cross a play link.
  releaseImpact(scopes: Set<string>, update?: {version:number; reloadAt:number|null}) {
    let players=0, rooms=0;
    for(const room of this.rooms.values()){
      if(!scopes.has(room.game)) continue;
      let active=false;
      for(const seat of room.seats.values()){
        if(!seat.ws || seat.ws.readyState !== WebSocket.OPEN || !seat.joined) continue;
        players++;
        active=true;
      }
      if(active) rooms++;
      if(update){
        room.releaseNotice={type:'release',...update};
        broadcast(room,room.releaseNotice);
      }
    }
    return {players,rooms};
  }

  // Aggregate in one pass per worker. No per-game fanout on a catalog request.
  directory() {
    const totals = new Map<string, { rooms: number; players: number }>();
    for (const room of this.rooms.values()) {
      if (!room.listed || !presentInRoom(room.seats.get(room.hostId))) continue;
      const stats = totals.get(room.game) ?? { rooms: 0, players: 0 };
      stats.rooms++;
      for (const seat of room.seats.values()) if (presentInRoom(seat) && !seat.spectator) stats.players++;
      totals.set(room.game, stats);
    }
    return [...totals.entries()];
  }

  // The account opening the trusted player must claim the invitation. A tool
  // never holds a socket or receives a ticket or a microphone grant.
  prepare(grant: Grant, options: RoomOptions) {
    const { roomId } = this.create(grant, options);
    const room = this.rooms.get(roomId)!;
    const seat = membership(room, grant.id)!;
    const now = Date.now();
    seat.until = Math.min(
      now + admissionPolicy.ownerClaimSeconds * 1000,
      grant.expires,
      room.policy.expiresAt ?? Infinity,
    );
    return { roomId, claim_seconds: Math.max(0, Math.ceil((seat.until - now) / 1000)) };
  }

  private live(id: string) {
    const room = this.rooms.get(id);
    if (!room) return;
    const now = Date.now();
    if (room.policy.expiresAt !== null && room.policy.expiresAt <= now)
      return void this.end(room, 'room_expired');
    if ((hostReturnAt(room) ?? Infinity) <= now) return void this.end(room, 'host_timeout');
    return room;
  }

  // Private gateway metadata. No subject, credential or room roster is exposed.
  creator(id: string) {
    return this.live(id)?.creatorKey;
  }
  reserved(id: string, seat?: string) {
    const room = this.live(id);
    if (!room || !seat) return !!room;
    if (membership(room, seat)) return true;
    for (const waiting of room.waiting.values()) if ((waiting.grant.privateSeat ?? waiting.grant.id) === seat) return true;
    return false;
  }
  // Privacy edits can arrive during approval, a reconnect or a game change.
  // Keep the seat and the original country used to evaluate admission.
  updateProfile(id: string, subject: string, profile: RoomProfile) {
    const room = this.live(id);
    if (!room || !subject.startsWith('account-')) return;
    let rosterChanged = false, requestsChanged = false;
    for (const seat of [...room.seats.values(), ...room.waiting.values()]) {
      const grant = seat.grant;
      if (grant.subject !== subject) continue;
      const previous = grant.profile;
      const next = visibleProfile(grant, profile);
      if (!next || next === previous) continue;
      grant.profile = next;
      const countryChanged = previous?.country !== next.country;
      if (!countryChanged && previous?.gender === next.gender) {
        room.dirty?.();
        continue;
      }
      if (seat.requestId) requestsChanged ||= countryChanged;
      else rosterChanged = true;
    }
    if (rosterChanged) changed(room);
    else if (requestsChanged) notifyManagers(room);
  }

  // A verified suspension also closes waiting and hidden seats. Ordinary
  // device handoff waits for welcome before evicting a previous player.
  gameSession(action: 'wait' | 'replace' | 'suspend', id: string, session: string, subject: string, order: number) {
    const room = this.live(id);
    if (!room) return false;
    const seat = membership(room, session) ?? Array.from(room.waiting.values()).find(
      (s) => (s.grant.privateSeat ?? s.grant.id) === session && s.grant.subject === subject,
    );
    if (!seat || seat.grant.subject !== subject) return false;
    if (action === 'suspend') {
      if (seat.requestId) this.dismiss(room, seat, 'banned');
      else this.remove(room, seat, 'banned');
      return true;
    }
    if (action === 'wait') {
      if (seat.grant.playOrder !== order) return false;
      if (seat.joined && seat.ws) return true;
      seat.activated?.(false);
      return new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => finish(false), this.ticketMs + admissionPolicy.approvalSeconds * 1000).unref();
        const finish = (ok: boolean) => {
          clearTimeout(timer);
          seat.activated = undefined;
          resolve(ok);
        };
        seat.activated = finish;
      });
    }
    if ((seat.grant.playOrder ?? 0) >= order) return false;
    // The first admission has no other seat to watch. If it's still waiting
    // or its ticket was never consumed, it must not connect after a switch.
    // A prepared owner claim has no play order and remains available to claim.
    if (!seat.joined && !seat.grant.playOrder) return false;
    if (seat.requestId) {
      this.dismiss(room, seat, 'session_moved');
      return true;
    }
    if (seat.grant.id !== room.hostId) {
      this.remove(room, seat, 'session_moved');
      return true;
    }
    // Keep ownership and the ordinary host return deadline. Only an explicit
    // new join can reclaim this seat. An old device must never auto-resume it.
    seat.moved = true;
    if (seat.ticket) this.tickets.delete(seat.ticket);
    seat.ticket = undefined;
    const ws = seat.ws;
    if (ws) {
      this.disconnect({ room, seat }, ws);
      ws.close(4003, 'session_moved');
    } else {
      revokeVoice(room, seat);
      changed(room);
    }
    return true;
  }
  renew(grant: Grant, id: string) {
    const room = this.lookup(grant, id);
    const seat = membership(room, grant.id);
    if (seat?.moved) throw new Refused('session_moved', 409);
    if (
      !seat?.joined ||
      seat.grant.subject !== grant.subject ||
      (grant.roomId && (!grant.proof || !seat.grant.proof ||
        (grant.proof !== seat.grant.proof && grant.previousProof !== seat.grant.proof))) ||
      seat.grant.expires <= Date.now() ||
      (!seat.ws && seat.until <= Date.now())
    )
      throw new Refused('reservation_lost', 409);
    if (grant.expires > seat.grant.expires) {
      seat.grant.expires = grant.expires;
      room.dirty?.();
    }
    return { expiresAt: seat.grant.expires, renewAfterMs: this.renewAfter(seat) };
  }

  private connected(grant: Grant, id: string) {
    const room = this.live(id);
    const seat = room && membership(room, grant.id);
    if (
      !room ||
      !sameRoom(grant, room) ||
      !seat?.joined ||
      (seat.grant.roomId && !grant.roomId) ||
      (room.rotation && seat.grant.proof && grant.proof !== seat.grant.proof) ||
      seat.ws?.readyState !== WebSocket.OPEN ||
      seat.grant.subject !== grant.subject ||
      seat.grant.expires <= Date.now()
    )
      throw new Refused('unavailable', 404);
    return { room, seat, ws: seat.ws };
  }

  // Private gateway call. Waiting, disconnected and displaced seats have no access.
  data(grant: Grant, id: string, request: DataRequest): RoomAccess {
    const { room, seat } = this.connected(grant, id);
    const policy = room.collections.find((item) => item.name === request.collection);
    if (!policy) throw new Refused('unknown_collection');
    const scope = policy.write === 'group' ? room.audiences.scope(seat) : null;
    if (policy.write === 'group' && (!scope || request.scope !== scope)) throw new Refused('group_changed');
    if (!request.change) {
      const now = Date.now();
      if (!seat.dataBudget || now >= seat.dataBudget.reset)
        seat.dataBudget = { reset: now + 60_000, count: 0 };
      if (++seat.dataBudget.count > 240) throw new Refused('try_later', 429);
    } else {
      const packet = { type: 'data', collection: policy.name, ...request.change };
      if (scope) sendGroup(room, scope, packet);
      else broadcast(room, packet);
    }
    return {
      ownerId: seat.ownerId,
      ...(room.rotation ? { generation: room.rotation.current.generation } : {}),
      spectator: seat.spectator,
      host: room.hostId === seat.grant.id,
      write: policy.write,
      ...(scope ? { scope } : {}),
    };
  }

  // Only the trusted gateway may resolve public seats. The game, voice
  // service, roster and moderation APIs never receive the account mapping.
  publicSeats(grant: Grant, id: string) {
    const { room } = this.connected(grant, id);
    const visible: {seat: string; uid: number}[] = [];
    for (const seat of room.seats.values()) {
      if (!seat.joined || seat.grant.privateSeat || !accountSeat(seat.grant)) continue;
      const uid = Number(seat.grant.subject.slice(8));
      if (Number.isSafeInteger(uid) && uid > 0) visible.push({seat:seat.grant.id, uid});
    }
    return visible;
  }

  // Private API-to-worker operation. Return only the reporter's public ID
  // and a verified target for storage. Never add subjects to public rosters.
  reportTarget(grant: Grant, id: string, target?: string) {
    const { room, seat } = this.connected(grant, id);
    const other = target && target !== seat.grant.id ? room.seats.get(target) : undefined;
    return {
      reporter: seat.grant.id,
      members: [
        { id: seat.grant.id },
        ...(other?.joined ? [{ id: other.grant.id, subject: other.grant.subject }] : []),
      ],
    };
  }

  manage(grant: Grant, id: string, command?: Static<typeof Control>) {
    const { room, seat, ws } = this.connected(grant, id);
    if (command) {
      this.apply({ room, seat }, ws, { v: 1, id: '0', ...command.action });
      return { ok: true };
    }
    const {
      members,
      creatorCountry,
      allowedCountries,
      policy,
      rates,
      hostId,
      banned,
      channels,
      audience,
      chat,
      voiceAvailable,
      voice,
      locked,
      listed,
      requiresApproval,
      requests,
    } = view(room, seat);
    return {
      members,
      creatorCountry,
      allowedCountries,
      policy,
      rates,
      hostId,
      banned,
      channels,
      audience,
      chat,
      voiceAvailable,
      voice,
      locked,
      listed,
      requiresApproval,
      requests,
    };
  }

  // One pass for the active games on the current catalog page. The trusted
  // gateway supplies release scopes and the viewer, never a seat or a roster.
  directoryPage(scopes: Set<string>, subject: string) {
    const rows: DirectoryRoom[] = [];
    for (const r of this.rooms.values()) {
      if (
        !scopes.has(r.game) ||
        !r.listed ||
        !presentInRoom(r.seats.get(r.hostId)) ||
        r.bans.has(subject) ||
        (r.kicks.get(subject) ?? 0) > Date.now()
      )
        continue;
      rows.push({ scope: r.game, room: listing(r), people: people(r, subject) });
      if (rows.length >= 100) break;
    }
    return rows;
  }

  // The trusted gateway supplies the opted-in account and its reservation.
  // Never publish a reservation, pending request, reconnect grace seat or spectator.
  profileRoom(id: string, seatId: string, subject: string, viewer: string) {
    const room = this.live(id);
    const seat = room?.seats.get(seatId);
    if (
      !room?.listed ||
      room.code ||
      !presentInRoom(room.seats.get(room.hostId)) ||
      !seat?.joined ||
      seat.grant.privateSeat ||
      !presentInRoom(seat) ||
      seat.spectator ||
      seat.grant.subject !== subject ||
      seat.grant.expires <= Date.now() ||
      room.bans.has(viewer) ||
      (room.kicks.get(viewer) ?? 0) > Date.now()
    )
      return null;
    return { scope: room.game, room: listing(room), hosting: room.hostId === seatId };
  }

  list(grant: Grant) {
    return [...this.rooms.values()]
      .filter(
        (r) =>
          r.game === grant.game &&
          r.listed &&
          !r.bans.has(grant.subject) &&
          (r.kicks.get(grant.subject) ?? 0) <= Date.now() &&
          presentInRoom(r.seats.get(r.hostId)),
      )
      .slice(0, 100)
      .map(listing);
  }

  // Only authenticated worker RPCs can carry plusRoom. Validate the actual
  // connected seat (including hidden hosts) and promote in one synchronous
  // turn of the room writer. No fetch, payment or reconnect in this path.
  applyPlus(grant: Grant, id: string) {
    const { room, seat } = this.connected(grant, id);
    if (!accountSeat(grant) || !grant.plusRoom || seat.grant.id !== room.hostId ||
        room.creatorKey !== creatorKey(grant)) throw new Refused('creator_plus_required', 403);
    if (room.policy.tier === 'plus') return { upgraded: false, voice: room.voice };
    const policy = roomPolicy('plus');
    const budget = new RoomBudget(this.profiles.plus);
    Object.assign(room, { policy, budget }, this.roomVoice(policy, true, this.voiceHeld));
    changed(room);
    return { upgraded: true, voice: room.voice };
  }

  create(grant: Grant, options: RoomOptions) {
    if (grant.roomId) throw new Refused('invalid_grant', 401);
    if (!accountSeat(grant)) throw new Refused('account_required');
    if (this.draining) throw new Refused('worker_unavailable', 503);
    if (options.channels && !validChannels(options.channels)) throw new Refused('invalid_channels', 400);
    if (this.rooms.size >= this.limits.rooms || this.reservations.size >= this.limits.sockets)
      throw new Refused('lab_full', 429);
    const id = this.shard + shortId().slice(this.shard.length);
    if (grant.siteMember) {
      // The standalone gateway has no distributed admission queue. Protect
      // its room budget even when one member has several grants.
      const owner = creatorKey(grant);
      let count = 0;
      for (const room of this.rooms.values())
        if (room.creatorKey === owner && ++count >= benefits.free.hostedRooms)
          throw new Refused('room_limit', 429);
    }
    const tier = grant.plusRoom ? 'plus' : 'free';
    const policy = roomPolicy(tier);
    // A site operator brings its own media server. This field is set only by
    // localGrant for the SDK, never by a browser or a hosted ONVO grant.
    if (grant.siteMember && this.voiceService) {
      policy.voiceIncluded = true;
      policy.audioBitrate = voiceBitrate;
    }
    grant = present(grant, options);
    const observation = grant.observation && this.observations.start(grant.observation);
    // Keep the release reference at room scope only, never on a transferable seat grant.
    if (grant.observation) grant = { ...grant, observation: undefined };
    const room: Lobby = {
      observation,
      id,
      allowGuests: options.allowGuests ?? true,
      // Discovery and forwarded links are outside the room.
      creatorSeat: grant.privateSeat ? undefined : grant.id,
      allowedCountries: checkedCountries(options.allowedCountries ?? []),
      creatorKey: creatorKey(grant),
      policy,
      game: grant.game,
      sample: grant.sample,
      collections: grant.collections ?? [],
      name: options.name ?? 'Open room',
      capacity: options.capacity ?? 8,
      listed: options.listed ?? !options.code,
      requiresApproval: options.requiresApproval ?? false,
      waiting: new Map(),
      code: options.code ? digest(id, options.code) : undefined,
      hostId: grant.id,
      chat: options.chat ?? true,
      locked: false,
      state: null,
      version: 0,
      seats: new Map(),
      pending: new Map(),
      lane: this.nextLane++ % this.lanes.length,
      budget: new RoomBudget(grant.plusRoom ? this.profiles.plus : this.profiles.free),
      kicks: new Map(),
      bans: new Map(),
      silenced: new Map(),

      audiences: new Audiences(options.channels),
      media: this.roomMedia(id),
      ...this.roomVoice(policy, options.voice ?? true, this.voiceHeld),
    };
    this.track(room);
    const ticket = this.reserve(room, grant, false);
    try {
      this.installRules(room);
    } catch {
      this.end(room);
      throw new Refused('rules_unavailable', 503);
    }
    return ticket;
  }

  private installRules(room: Lobby) {
    room.referee = this.rules?.({
      game: room.sample ?? room.game,
      seats() {
        const players: string[] = [],
          reserved: string[] = [];
        for (const s of room.seats.values()) {
          if (!s.joined || s.spectator) continue;
          reserved.push(s.grant.id);
          if (s.ws?.readyState === WebSocket.OPEN) players.push(s.grant.id);
        }
        return { host: room.hostId, players, reserved };
      },
      send: (id, data) => {
        if (!this.serving()) return false;
        const s = room.seats.get(id);
        if (
          !s?.joined ||
          s.spectator ||
          s.grant.expires <= Date.now() ||
          s.ws?.readyState !== WebSocket.OPEN ||
          s.ws.bufferedAmount > 32768
        )
          return false;
        const frame = JSON.stringify({ type: 'event', name: 'play', from: '@rules', data, private: true });
        if (Buffer.byteLength(frame) > 16384) return false;
        deliver(s.ws, frame);
        return true;
      },
      restrict: (access) => {
        room.audiences.restrict(access);
        room.pending.clear();
        if (this.rooms.get(room.id) === room) changed(room, undefined, true);
      },
      authoritative: () => {
        room.audiences.rulesOnly = true;
        room.pending.clear();
        if (this.rooms.get(room.id) === room) changed(room);
      },
    });
    if (this.journal && room.referee && (!room.referee.restore || !room.referee.checkpoint))
      throw Error('Trusted rules must support checkpoint recovery');
  }

  // Only the room writer commits a transition. Prepare a detached next game
  // before touching any ticket, socket, quota, rule instance or directory row.
  switchGame(grant: Grant, id: string, target: GameTarget): RoomGame | Promise<RoomGame> {
    const { room, seat: host } = this.connected(grant, id);
    if (!accountSeat(grant) || host.grant.id !== room.hostId) throw new Refused('host_only');
    const now = Date.now();
    const rotation = room.rotation;
    const generation = rotation?.current.generation ?? 0;
    if (target.generation !== generation) throw new Refused('game_changed', 409);
    const { game, version, scope } = target;
    if (scope === room.game) return { game, version, generation };
    if (rotation && now - rotation.changedAt < admissionPolicy.switchIntervalMs)
      throw new Refused('try_later', 429);
    const max = rotation?.capacity ?? room.capacity;
    const capacity = Math.min(max, target.capacity);
    const guests = rotation?.guests ?? room.allowGuests !== false;
    const seats = new Map<string, Seat>();
    for (const [member, seat] of room.seats) {
      if (!seat.joined || seat.grant.expires <= now || (!seat.ws && seat.until <= now)) continue;
      if (!seat.handoff || !seat.grant.proof) throw new Refused('game_reconnect_required', 409);
      if (!target.guests && !accountSeat(seat.grant)) throw new Refused('game_guests', 409);
      const grace = member === room.hostId ? this.hostGraceMs : admissionPolicy.switchReturnSeconds * 1000;
      seats.set(member, {
        ...seat,
        ...(seat.participant ? { awayAt: seat.awayAt ?? now } : {}),
        grant: {
          ...seat.grant, game: scope, sample: undefined, roomId: id, generation: generation + 1,
          collections: undefined,
        },
        switching: !!seat.ws || seat.switching,
        until: seat.ws ? Math.min(now + grace, seat.grant.expires, room.policy.expiresAt ?? Infinity) : seat.until,
        ws: undefined, ticket: undefined, activated: undefined, motion: undefined,
        voiceHoldUntil: seat.voiceRevision === undefined ? undefined :
          (seat.voiceHoldUntil ?? now + admissionPolicy.switchVoiceHoldMs),
        audienceKey: undefined,
        ready: false, role: null,
      });
    }
    if (capacity < target.minPlayers || seats.size > capacity) throw new Refused('game_capacity', 409);
    const previous = remember(rotation?.previous, room.game);
    const source = publicSource(grant);
    const publicSources = remember(rotation?.publicSources, source);
    // Never propagate a private play-link credential to other participants.
    const inviteGame = rotation?.inviteGame ?? (source ? grant.sourceGame! : game);
    const current = { game, version, generation: generation + 1 };
    const next: Lobby = {
      ...room,
      observation: room.observation && { ...room.observation, game, version, linked: false },
      game: scope, sample: grant.sample, collections: target.collections, seats, capacity,
      allowGuests: guests && target.guests,
      rotation: { current, previous, publicSources, inviteGame, capacity: max, guests, changedAt: now },
      waiting: new Map(), pending: new Map(), state: null, version: 0,
      releaseNotice: undefined, dirty: undefined, referee: undefined,
      audiences: room.audiences.nextGame(),
    };
    try {
      this.installRules(next);
    } catch {
      next.referee?.close();
      throw new Refused('rules_unavailable', 503);
    }

    // No await from validation through publication. A late close, gameplay
    // packet or rule callback can only address the detached, empty lobby.
    const sockets = new Map<WebSocket, string>();
    for (const seat of room.seats.values()) {
      if (seat.ticket) this.tickets.delete(seat.ticket);
      this.reservations.delete(seat);
      if (!seats.has(seat.grant.id)) revokeVoice(room, seat);
      if (seat.ws) sockets.set(seat.ws, seat.grant.id);
      seat.ws = undefined;
      seat.activated?.(false);
    }
    room.seats.clear();
    room.pending.clear();
    room.dirty = undefined;
    this.lanes[room.lane]!.delete(room);
    for (const seat of next.seats.values()) this.reservations.add(seat);
    this.track(next);
    // Reconcile inherited calls only after the new rules have committed.
    changed(next);
    this.cancelRequests(room, 'game_changed');
    // Cleanup faults must not turn a committed switch into a failed request.
    try {
      room.referee?.close();
    } catch {
      process.emitWarning('Failed to close retired room rules', { code: 'ONVO_ROOM_RULES' });
    }
    const announce = () => {
      this.observe(next, 'room.switch', next.seats.get(next.hostId));
      const frame = JSON.stringify({ type: 'game_changed', ...current });
      const continuing = JSON.stringify({ type: 'game_changed', ...current, keepVoice: true });
      for (const [ws, member] of sockets) {
        const seat = seats.get(member);
        const keep = seat?.voiceRevision !== undefined && (seat.voiceHoldUntil ?? 0) > Date.now()
          && next.media.isIssued(seat.voiceRevision);
        deliver(ws, keep ? continuing : frame);
        ws.close(4012, 'game_changed');
      }
      return current;
    };
    if (!this.journal) return announce();
    // Let recovery choose the committed generation after an ambiguous failure.
    // Never direct clients to a new game before the writer has persisted it.
    return this.journal.flush().then(announce, () => {
      for (const ws of sockets.keys()) ws.terminate();
      throw new Refused('checkpoint_unavailable', 503);
    });
  }

  // Private gateway call. A release must have actually occupied this room.
  // A social attachment additionally requires a currently listed, visible room.
  resolveGame(id: string, scope: string, viewer?: string) {
    const room = this.live(id);
    if (!room || (scope !== room.game && !room.rotation?.previous.includes(scope))) return null;
    if (viewer === undefined) return room.rotation?.current ?? null;
    if (!room.listed || !presentInRoom(room.seats.get(room.hostId)) || !visible(room, viewer)) return null;
    return {
      ...(room.rotation?.current ?? { game: null, version: null, generation: 0 }),
      room: listing(room),
    };
  }

  // A handoff proves the original seat; a generation, game slug, invitation
  // or public member ID is never enough. A page refresh can also prove the
  // same *disconnected* account session using the current game's fresh grant.
  handoff(grant: Grant, id: string) {
    const room = this.live(id);
    const now = Date.now();
    if (!room?.rotation || !visible(room, grant.subject) || grant.expires <= now ||
        (grant.roomId && grant.roomId !== id)) throw new Refused('unavailable', 404);
    const member = membership(room, grant.id);
    const seat = member?.grant.proof && member.grant.proof === grant.proof
      ? member
      : reloadGrant(room, grant) ? switchedSession(room, grant) : undefined;
    if (!seat?.joined || !seat.grant.proof || seat.ws || seat.until <= now || seat.grant.expires <= now ||
        seat.grant.subject !== grant.subject) throw new Refused('reservation_lost', 409);
    if (seat.moved) throw new Refused('session_moved', 409);
    return {
      ...room.rotation.current,
      seat: seat.grant.privateSeat ?? seat.grant.id,
      previousProof: seat.grant.proof,
    };
  }

  private lookup(grant: Grant, id: string) {
    const room = this.live(id);
    if (!room || !visible(room, grant.subject) || (grant.roomId && grant.roomId !== id))
      throw new Refused('unavailable', 404);
    const seat = membership(room, grant.id);
    if (!sameRoom(grant, room) || (seat?.grant.roomId && !grant.roomId && !seat.moved)) {
      if (room.rotation && grant.proof && seat?.grant.proof === grant.proof &&
          seat.grant.subject === grant.subject) throw new Refused('game_changed', 409);
      throw new Refused('unavailable', 404);
    }
    return room;
  }
  info(grant: Grant, id: string, resolveHost?: (uid: number) => void): InviteInfo {
    const room = this.live(id);
    if (!room || !visible(room, grant.subject) || (grant.roomId && grant.roomId !== id) ||
        (grant.game !== room.game && !room.rotation?.previous.includes(grant.game) &&
          !room.rotation?.publicSources.includes(publicSource(grant) ?? '')))
      throw new Refused('unavailable', 404);
    const host = room.seats.get(room.hostId);
    const seat = switchedSession(room, grant);
    const resumeGame = seat?.joined && reloadGrant(room, grant) && !seat.ws && !seat.moved &&
      seat.until > Date.now() && seat.grant.expires > Date.now();
    const claimOwner =
      !!host &&
      !host.ws &&
      host.until > Date.now() &&
      (room.rotation ? !!host.moved && seat === host : (host.grant.privateSeat ?? room.hostId) === grant.id) &&
      host.grant.subject === grant.subject;
    if (!host || (!host.joined && !claimOwner)) throw new Refused('unavailable', 404);
    // Take the summary and current host from one room snapshot. Only the
    // trusted gateway may resolve an account, never the game or a lab client.
    const showHost = host.joined && !claimOwner && (room.allowGuests !== false || accountSeat(grant));
    if (showHost && !host.grant.privateSeat && accountSeat(host.grant)) {
      const uid = Number(host.grant.subject.slice(8));
      if (Number.isSafeInteger(uid) && uid > 0) resolveHost?.(uid);
    }
    return {
      ...listing(room), claimOwner, hostReturnAt: hostReturnAt(room),
      ...room.rotation?.current,
      ...(resumeGame ? { resumeGame: true } : {}),
      ...(resumeGame && seat.grant.privateSeat
        ? { claimAnonymous: true, guestName: seat.grant.guestName }
        : {}),
      ...(showHost && host.grant.privateSeat
        ? { host: { identity: 'anonymous' as const, displayName: host.grant.guestName }, creatorCountry: null }
        : {}),
      ...(claimOwner && host.grant.privateSeat
        ? { claimAnonymous: true, guestName: host.grant.guestName }
        : {}),
    };
  }
  enter(grant: Grant, id: string, resume: boolean, options: JoinOptions) {
    const room = this.lookup(grant, id);
    const seat = membership(room, grant.id);
    if (seat && seat.grant.subject !== grant.subject) throw new Refused('invalid_grant', 401);
    if (resume) {
      this.renew(grant, id);
      if (!seat?.joined || (!seat.ws && seat.until <= Date.now())) throw new Refused('reservation_lost', 409);
      return this.issue(room, seat, grant);
    }
    if (grant.roomId) throw new Refused('invalid_grant', 401);
    const returning = switchedSession(room, grant);
    if (returning) {
      if (!reloadGrant(room, grant) || !returning.moved || returning.ws || returning.until <= Date.now() ||
          returning.grant.id !== room.hostId || (seat && seat !== returning))
        throw new Refused('already_joined', 409);
      // A displaced host explicitly rejoined. Admission charged the current
      // game's session key. Retire the earlier key and retain any pseudonym.
      if (returning.ticket) this.tickets.delete(returning.ticket);
      if (returning.grant.privateSeat) returning.grant.privateSeat = grant.id;
      else {
        room.seats.delete(room.hostId);
        if (room.creatorSeat === room.hostId) room.creatorSeat = grant.id;
        returning.grant.id = room.hostId = grant.id;
        room.seats.set(room.hostId, returning);
      }
      Object.assign(returning.grant, {
        roomPolicy: grant.roomPolicy,
        profile: visibleProfile(returning.grant, grant.profile),
        playOrder: grant.playOrder, expires: grant.expires, proof: grant.proof,
        roomId: undefined, generation: undefined,
      });
      return this.issue(room, returning);
    }
    if (
      seat &&
      !seat.ws &&
      seat.until > Date.now() &&
      seat.grant.subject === grant.subject &&
      room.hostId === seat.grant.id
    ) {
      // The creator chose privacy at reservation time. Only an unclaimed
      // hidden seat may complete its label. Reconnects retain the same one.
      if (!seat.joined && seat.grant.privateSeat && options.guestName !== undefined)
        seat.grant = present(seat.grant, { guestName: options.guestName });
      seat.activated?.(false);
      seat.grant.roomPolicy = grant.roomPolicy;
      seat.grant.profile = visibleProfile(seat.grant, grant.profile);
      seat.grant.playOrder = grant.playOrder;
      seat.grant.sessionKey = grant.sessionKey;
      seat.grant.proof = grant.proof;
      seat.grant.expires = grant.expires;
      return this.issue(room, seat);
    }
    if (seat) throw new Refused('already_joined', 409);
    if (hostReturnAt(room)) throw new Refused('host_away', 409);
    if (!accountSeat(grant) && room.allowGuests === false) throw new Refused('account_required');
    grant = present(grant, options);
    // Admission applies to new seats only, including spectators. An existing
    // reservation keeps its verified identity through a reconnect.
    if (!allowedIn(room, grant)) throw new Refused('country_restricted');
    if (this.reservations.size >= this.limits.sockets) throw new Refused('lab_full', 429);
    if (room.locked || !room.seats.get(room.hostId)?.joined) throw new Refused('locked');
    if (room.code) {
      const now = Date.now();
      let budget = this.attempts.get(grant.subject);
      if (!budget || budget.retryAt <= now) {
        budget = { failures: 0, retryAt: now + 30_000 };
        this.attempts.set(grant.subject, budget);
      }
      if (budget.failures >= 5) throw new Refused('try_later', 429);
      if (room.code !== digest(id, options.code ?? '')) {
        budget.failures++;
        throw new Refused('bad_code');
      }
    }
    if (room.seats.size >= room.capacity) {
      // A stale pending ticket should never occupy the last seat between sweeps.
      for (const pending of room.seats.values())
        if (!pending.joined && pending.until <= Date.now()) this.remove(room, pending, 'expired');
    }
    if (room.seats.size >= room.capacity) throw new Refused('full', 409);
    if (room.requiresApproval) {
      if (
        room.waiting.size >= 16 ||
        [...room.waiting.values()].some((s) => s.grant.subject === grant.subject)
      )
        throw new Refused('try_later', 429);
      // Repeated cancel/rejoin cycles must not flood the moderators' UI.
      const now = Date.now();
      let budget = this.joinAttempts.get(grant.subject);
      if (!budget || budget.retryAt <= now) {
        budget = { count: 0, retryAt: now + 30_000 };
        this.joinAttempts.set(grant.subject, budget);
      }
      if (++budget.count > 6) throw new Refused('try_later', 429);
    }
    return this.reserve(room, grant, !!options.spectator, room.requiresApproval);
  }

  private reserve(room: Lobby, grant: Grant, spectator: boolean, waiting = false) {
    const seat: Seat = {
      // The secret never leaves this worker. Hash only on reservation, never on a frame.
      ownerId: createHmac('sha256', codeKey)
        .update(JSON.stringify([grant.privateSeat ? 'hidden-owner' : 'owner', room.game, room.id, grant.subject]))
        .digest('hex')
        .slice(0, 32),
      grant,
      spectator,
      role: null,
      joined: false,
      ready: false,
      ...(room.silenced.get(grant.subject) ?? { textMuted: false, voiceMuted: false }),
      group: null,
      selectedVoice: 'room',
      permissions: [],
      moderator: false,
      lastVoice: 0,
      lastChat: 0,
      until: Date.now() + this.ticketMs,
    };
    if (waiting) {
      seat.requestId = shortId();
      room.waiting.set(seat.requestId, seat);
    } else room.seats.set(grant.id, seat);
    return this.issue(room, seat);
  }

  private renewAfter(seat: Seat) {
    return Math.max(1000, seat.grant.expires - Date.now() - admissionPolicy.renewBeforeSeconds * 1000);
  }
  private issue(room: Lobby, seat: Seat, resume?: Grant) {
    this.reservations.add(seat);
    if (seat.ticket) this.tickets.delete(seat.ticket);
    const ticket = opaque();
    seat.ticket = ticket;
    this.tickets.set(ticket, { room, seat, resume, expires: Date.now() + this.ticketMs });
    return {
      roomId: room.id,
      ticket,
      motion: 1,
      handoff: 1,
      ...((this.journal || seat.grant.id === room.hostId)
        ? { recoveryMs: Math.max(this.journal ? admissionPolicy.recoverySeconds * 1000 : 0,
            seat.grant.id === room.hostId ? this.hostGraceMs : 0) }
        : {}),
      ...(seat.grant.renewable ? { renewAfterMs: this.renewAfter(seat) } : {}),
      ...(this.shard ? { shard: this.shard } : {}),
    };
  }

  bind(ws: WebSocket, ticket: string, binary = false, handoff = false): Binding {
    const entry = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    if (!entry || entry.expires <= Date.now() || (!entry.seat.joined && entry.room.locked))
      throw new Refused('invalid_ticket');
    const { room, seat } = entry;
    if (this.live(room.id) !== room) throw new Refused('invalid_ticket');
    if (!seat.joined && hostReturnAt(room)) throw new Refused('host_away');
    if (
      (seat.requestId ? room.waiting.get(seat.requestId) : room.seats.get(seat.grant.id)) !== seat ||
      seat.grant.expires <= Date.now() ||
      (!seat.ws && seat.until <= Date.now())
    )
      throw new Refused('invalid_ticket');
    if (this.trackReceipts && this.consumed.size < this.limits.sockets * 4)
      this.consumed.set(fingerprint(ticket), Date.now() + this.ticketMs);
    // A replacement connection always starts with an empty dictionary.
    seat.handoff = handoff;
    seat.motion = binary ? { reader: new MotionReader(true), sent: [], received: [] } : undefined;
    if (seat.requestId) {
      seat.ticket = undefined;
      seat.ws = ws;
      const now = Date.now();
      if (room.observation && observeSeat(room.observation, seat)) seat.awayAt = now;
      seat.until = Math.min(
        now + admissionPolicy.approvalSeconds * 1000,
        seat.grant.expires,
        room.policy.expiresAt ?? Infinity,
      );
      deliver(
        ws,
        JSON.stringify({
          type: 'waiting',
          roomId: room.id,
          expiresAt: seat.until,
          waitMs: Math.max(0, seat.until - now),
        }),
      );
      notifyManagers(room);
      return { room, seat };
    }
    if (entry.resume) {
      seat.grant.roomPolicy = entry.resume.roomPolicy;
      seat.grant.proof = entry.resume.proof;
      seat.grant.sessionKey = entry.resume.sessionKey;
      seat.grant.roomId = entry.resume.roomId;
      seat.grant.generation = entry.resume.generation;
    }
    return this.welcome(room, seat, ws);
  }
  private welcome(room: Lobby, seat: Seat, ws: WebSocket) {
    const old = seat.ws;
    const returning = seat.joined;
    if (seat.slot === undefined) {
      let used = 0;
      for (const other of room.seats.values()) if (other.slot !== undefined) used |= 1 << other.slot;
      seat.slot = 0;
      while (used & (1 << seat.slot)) seat.slot++;
    }
    seat.ws = ws;
    seat.joined = true;
    if (seat.voiceHoldUntil !== undefined && seat.voiceHoldUntil <= Date.now()) revokeVoice(room, seat);
    seat.voiceHoldUntil = undefined;
    seat.switching = undefined;
    seat.moved = false;
    seat.ticket = undefined;
    if (old) {
      room.pending.delete(seat);
      revokeVoice(room, seat);
    }
    old?.close(4003, 'replaced');
    const snapshot = view(room, seat);
    deliver(ws, JSON.stringify({ type: 'welcome', selfId: seat.grant.id, room: snapshot }));
    if(room.releaseNotice) deliver(ws,JSON.stringify(room.releaseNotice));
    changed(room, seat);
    seat.activated?.(true);
    if (room.observation && this.observations.enabled(room.observation)) {
      const starting = !room.observation.started && room.hostId === seat.grant.id;
      if (starting) room.observation.started = true;
      if (observeSeat(room.observation, seat)) {
        seat.participant ??= randomUUID();
        if (starting) this.observe(room, 'room.create', seat);
        this.observe(room, returning ? 'room.reconnect' : 'room.join', seat);
      } else seat.participant = undefined;
      seat.awayAt = undefined;
    }
    return { room, seat };
  }

  disconnect({ room, seat }: Binding, ws: WebSocket) {
    if (seat.ws !== ws) return;
    if (seat.requestId) {
      this.dismiss(room, seat, 'cancelled');
      return;
    }
    room.pending.delete(seat);
    revokeVoice(room, seat);
    seat.ws = undefined;
    this.departed(room, seat);
    const hosting = seat.grant.id === room.hostId;
    seat.until = Math.min(
      Date.now() + (hosting ? this.hostGraceMs : this.graceMs),
      seat.grant.expires,
      room.policy.expiresAt ?? Infinity,
    );
    if (hosting) this.cancelRequests(room, 'host_away');
    changed(room);
  }

  private dismiss(room: Lobby, seat: Seat, reason: string, notify = true) {
    if (!seat.requestId || !room.waiting.delete(seat.requestId)) return;
    seat.activated?.(false);
    this.reservations.delete(seat);
    if (seat.ticket) this.tickets.delete(seat.ticket);
    const ws = seat.ws;
    seat.ws = undefined;
    ws?.close(4002, reason);
    if (ws && notify) notifyManagers(room);
  }
  private cancelRequests(room: Lobby, reason: string) {
    for (const seat of room.waiting.values()) this.dismiss(room, seat, reason, false);
  }
  private decide(room: Lobby, request: string, approve: boolean) {
    const candidate = room.waiting.get(request);
    if (!candidate?.ws || candidate.ws.readyState !== WebSocket.OPEN || candidate.until <= Date.now())
      throw new Refused('request_expired', 409);
    if (!approve) return this.dismiss(room, candidate, 'declined');
    if (room.locked || !room.requiresApproval) throw new Refused('locked');
    this.lookup(candidate.grant, room.id);
    if (!allowedIn(room, candidate.grant)) return this.dismiss(room, candidate, 'country_restricted');
    if (room.seats.has(candidate.grant.id)) throw new Refused('already_joined', 409);
    if (room.seats.size >= room.capacity) throw new Refused('full', 409);
    room.waiting.delete(request);
    const ws = candidate.ws;
    candidate.ws = undefined;
    candidate.requestId = undefined;
    Object.assign(
      candidate,
      room.silenced.get(candidate.grant.subject) ?? { textMuted: false, voiceMuted: false },
    );
    room.seats.set(candidate.grant.id, candidate);
    if (room.seats.size === room.capacity) this.cancelRequests(room, 'full');
    this.welcome(room, candidate, ws);
  }
  private end(room: Lobby, reason = 'ended', host = room.seats.get(room.hostId)) {
    room.referee?.close();
    room.referee = undefined;
    this.cancelRequests(room, reason);
    this.rooms.delete(room.id);
    room.dirty?.();
    this.lanes[room.lane]!.delete(room);
    room.media.prune(new Set());
    for (const seat of room.seats.values()) {
      seat.activated?.(false);
      if (seat.ticket) this.tickets.delete(seat.ticket);
      room.pending.delete(seat);
      this.reservations.delete(seat);
      seat.ws?.close(4002, reason);
      seat.ws = undefined;
      this.departed(room, seat);
    }
    room.seats.clear();
    this.observe(room, 'room.closed', host);
  }

  private setMuted(room: Lobby, subject: string, value: boolean, medium?: 'text' | 'voice') {
    const state = room.silenced.get(subject) ?? { textMuted: false, voiceMuted: false };
    if (value && room.silenced.size >= 256 && !room.silenced.has(subject))
      throw new Refused('mute_limit', 429);
    if (medium !== 'voice') state.textMuted = value;
    if (medium !== 'text') state.voiceMuted = value;
    if (state.textMuted || state.voiceMuted) room.silenced.set(subject, state);
    else room.silenced.delete(subject);
    for (const member of room.seats.values())
      if (member.grant.subject === subject) Object.assign(member, state);
  }

  private promote(room: Lobby, seat: Seat) {
    seat.moderator = false;
    seat.permissions = [];
    room.hostId = seat.grant.id;
    // The owner cannot be a moderation target, including after succession.
    if (seat.textMuted || seat.voiceMuted) this.setMuted(room, seat.grant.subject, false);
  }

  private remove(room: Lobby, seat: Seat, reason: string) {
    if (!room.seats.delete(seat.grant.id)) return;
    seat.activated?.(false);
    this.reservations.delete(seat);
    if (seat.ticket) this.tickets.delete(seat.ticket);
    room.pending.delete(seat);
    revokeVoice(room, seat);
    seat.ws?.close(4001, reason);
    seat.ws = undefined;
    this.departed(room, seat);
    if (room.hostId === seat.grant.id) return this.end(room, seat.joined ? 'host_timeout' : 'ended', seat);
    changed(room);
  }

  sweep(now = Date.now()) {
    for (const [hash, expires] of this.consumed) {
      if (expires > now) break;
      this.consumed.delete(hash);
    }
    if (!this.serving()) return;
    for (const [id, budget] of this.attempts) if (budget.retryAt <= now) this.attempts.delete(id);
    for (const [id, budget] of this.joinAttempts) if (budget.retryAt <= now) this.joinAttempts.delete(id);
    for (const [token, grant] of this.grants) if (grant.expires <= now) this.grants.delete(token);
    for (const [ticket, entry] of this.tickets) if (entry.expires <= now) this.tickets.delete(ticket);
    const clock = performance.now();
    for (const room of this.rooms.values()) {
      if (room.policy.expiresAt !== null && room.policy.expiresAt <= now) {
        this.end(room, 'room_expired');
        continue;
      }
      room.budget.sweep(clock);
      for (const seat of room.waiting.values())
        if (seat.until <= now || seat.grant.expires <= now) this.dismiss(room, seat, 'request_expired');
      for (const [id, until] of room.kicks) if (until <= now) room.kicks.delete(id);
      for (const seat of room.seats.values()) {
        if (seat.grant.expires <= now || (!seat.ws && seat.until <= now)) this.remove(room, seat, 'expired');
        else if (seat.voiceHoldUntil !== undefined && seat.voiceHoldUntil <= now) {
          revokeVoice(room, seat);
          changed(room);
        }
      }
    }
  }

  apply({ room, seat }: Binding, ws: WebSocket, op: Command) {
    if (room.policy.expiresAt !== null && room.policy.expiresAt <= Date.now())
      throw new Refused('room_expired');
    if (!seat.joined || seat.ws !== ws || seat.grant.expires <= Date.now())
      throw new Refused('invalid_grant');
    const from = seat.grant.id;
    const host = () => {
      if (room.hostId !== from) throw new Refused('host_only');
    };
    const player = () => {
      if (seat.spectator) throw new Refused('spectator');
    };
    const target = (id: string) => {
      const member = room.seats.get(id);
      if (!member?.joined) throw new Refused('unknown_member');
      return member;
    };
    const moderator = (permission: Permission) => {
      if (!seat.permissions.includes(permission)) host();
    };
    const edit = () => {
      const now = Date.now();
      seat.edits = (seat.edits ?? []).filter((t) => now - t < 10000);
      if (seat.edits.length >= 40) throw new Refused('try_later', 429);
      seat.edits.push(now);
    };
    const manageable = (id: string, permission: Permission) => {
      moderator(permission);
      if (id === from || id === room.hostId) throw new Refused('protected_member');
      const other = target(id);
      if (other.moderator && room.hostId !== from) throw new Refused('protected_member');
      // A guest may play in two tabs. A moderator cannot act on a protected
      // identity by targeting its second seat.
      for (const same of room.seats.values()) {
        if (same.grant.subject !== other.grant.subject) continue;
        if (same.grant.id === room.hostId || (same.moderator && room.hostId !== from))
          throw new Refused('protected_member');
      }
      return other;
    };
    const chargeEvent = () => {
      if (!room.budget.take(seat.grant.subject, 'events')) {
        this.stats.eventsLimited++;
        throw new Refused('rate_limited', 429);
      }
    };
    switch (op.type) {
      case 'voice':
        throw new Refused('invalid_command');
      case 'event': {
        player();
        chargeEvent();
        this.stats.events++;
        if (op.name === 'play' && op.to === '@rules') {
          if (!room.referee) throw new Refused('rules_unavailable', 409);
          room.referee.receive(from, op.data as Json);
          return;
        }
        if (room.audiences.rulesOnly) throw new Refused('rules_only');
        const packet = { type: 'event', name: op.name, from, data: op.data, private: !!op.to };
        if (!op.to) return broadcast(room, packet);
        if (op.to.startsWith('@group:')) {
          const scope = room.audiences.scope(seat);
          if (!scope || op.to !== '@group:' + scope) throw new Refused('group_changed');
          return sendGroup(room, scope, packet);
        }
        const recipient = target(op.to === 'host' ? room.hostId : op.to);
        if (recipient.ws?.readyState !== WebSocket.OPEN || recipient.grant.expires <= Date.now())
          throw new Refused('offline');
        return deliver(recipient.ws, JSON.stringify(packet));
      }
      case 'chat':
      case 'react': {
        const a = room.audiences.for(room, seat);
        const channel = op.channel ?? 'room';
        if (
          !a.canChat ||
          (channel === 'room' && !a.roomChat) ||
          (channel === 'direct' && !a.direct) ||
          (channel === 'group' && (!a.groupChat || op.scope !== a.scope)) ||
          (channel !== 'direct' && op.to !== undefined)
        )
          throw new Refused('chat_disabled');
        const now = Date.now();
        // Six reactions are tapped faster than two sentences are written.
        if (op.type === 'chat' ? now - seat.lastChat < 500 : now - (seat.lastReaction ?? 0) < 150)
          throw new Refused('try_later');
        const direct = channel === 'direct' ? target(op.to ?? '') : undefined;
        if (direct && (!direct.ws || direct === seat || !room.audiences.for(room, direct).direct))
          throw new Refused('chat_disabled');
        if (op.type === 'chat' && isRefused(op.text)) throw new Refused('content_rules');
        if (op.type === 'chat') seat.lastChat = now;
        else seat.lastReaction = now;
        // Messages live only with the players, so the room passes on what they refer to and keeps nothing.
        const frame = JSON.stringify(
          op.type === 'chat'
            ? { type: 'chat', id: shortId(), from, text: op.text.trim(), channel, to: op.to, reply: op.reply }
            : { type: 'reaction', message: op.message, from, emoji: op.emoji, channel, to: op.to },
        );
        for (const m of room.seats.values()) {
          if (!m.ws || m.grant.expires <= Date.now()) continue;
          if (direct && m !== direct && m !== seat) continue;
          if (channel === 'group') {
            const other = room.audiences.for(room, m);
            if (!other.groupChat || other.scope !== a.scope) continue;
          }
          deliver(m.ws, frame);
        }
        return;
      }
      case 'channels': {
        host();
        if (room.audiences.restricted) throw new Refused('game_managed');
        if (!validChannels(op.channels)) throw new Refused('invalid_channels', 400);
        edit();
        room.audiences.configure(op.channels);
        for (const m of room.seats.values()) {
          if (!op.channels.groups.some((g) => g.id === m.group)) m.group = null;
          if (!m.group || op.channels.voice !== 'choice') m.selectedVoice = 'room';
        }
        break;
      }
      case 'assign': {
        moderator('assign');
        if (room.audiences.restricted) throw new Refused('game_managed');
        const m = room.hostId === from ? target(op.member) : manageable(op.member, 'assign');
        if (op.group && !room.audiences.channels.groups.some((g) => g.id === op.group))
          throw new Refused('unknown_group');
        if (room.hostId !== from && m.grant.subject === seat.grant.subject)
          throw new Refused('protected_member');
        edit();
        room.pending.delete(m);
        m.group = op.group;
        if (!op.group) m.selectedVoice = 'room';
        break;
      }
      case 'selectVoice': {
        if (
          !room.voice ||
          room.audiences.restricted ||
          room.audiences.channels.voice !== 'choice' ||
          (op.channel === 'group' && !seat.group)
        )
          throw new Refused('voice_disabled');
        if (seat.lastSwitch && Date.now() - seat.lastSwitch < 2000) throw new Refused('try_later', 429);
        seat.lastSwitch = Date.now();
        seat.selectedVoice = op.channel;
        break;
      }
      case 'ready':
        player();
        seat.ready = op.value;
        break;
      case 'state':
        host();
        if (room.audiences.rulesOnly) throw new Refused('rules_only');
        if (room.version !== op.expectedVersion) throw new Refused('stale_version');
        if (Buffer.byteLength(JSON.stringify(op.state)) > 8192) throw new Refused('too_large');
        chargeEvent();
        room.state = op.state as Json;
        room.version++;
        break;
      case 'role':
        host();
        target(op.member).role = op.role;
        break;
      case 'listed':
        host();
        room.listed = op.value;
        break;
      case 'countries': {
        host();
        const allowed = checkedCountries(op.countries);
        edit();
        room.allowedCountries = allowed;
        for (const applicant of room.waiting.values()) {
          if (!allowedIn(room, applicant.grant)) this.dismiss(room, applicant, 'country_restricted', false);
        }
        // Invalidate pending one-use tickets and release their reservations
        // synchronously. A rule change never evicts an admitted player.
        for (const other of room.seats.values()) {
          if (other.joined || other.grant.id === room.hostId || allowedIn(room, other.grant)) continue;
          if (other.ticket) this.tickets.delete(other.ticket);
          room.seats.delete(other.grant.id);
          this.reservations.delete(other);
        }
        break;
      }
      case 'decide':
        moderator('admit');
        return this.decide(room, op.request, op.value);
      case 'lock':
      case 'approval': {
        if (op.type === 'lock') {
          moderator('lock');
          room.locked = op.value;
          if (op.value) this.cancelRequests(room, 'locked');
        } else {
          host();
          room.requiresApproval = op.value;
          if (!op.value) this.cancelRequests(room, 'access_changed');
        }
        // Invalidate issued but unused tickets when admission becomes stricter.
        if (op.value)
          for (const other of room.seats.values()) {
            if (other.joined) continue;
            if (other.ticket) this.tickets.delete(other.ticket);
            room.seats.delete(other.grant.id);
            this.reservations.delete(other);
          }
        break;
      }
      case 'moderator': {
        host();
        const m = target(op.member);
        if (m.spectator || m === seat || !m.ws) throw new Refused('ineligible');
        edit();
        m.moderator = op.value;
        m.permissions = op.value ? (op.permissions ?? defaultPermissions) : [];
        break;
      }
      case 'chatPolicy':
        host();
        edit();
        room.chat = op.value;
        break;
      case 'voicePolicy':
        host();
        if (!room.policy.voiceIncluded && op.value) throw new Refused('voice_plus_required');
        if (!room.voiceAvailable) throw new Refused('voice_unavailable');
        edit();
        room.voice = room.voiceRequested = op.value;
        break;
      case 'mute': {
        const subject = manageable(op.member, 'mute').grant.subject;
        edit();
        this.setMuted(room, subject, op.value, op.medium);
        break;
      }
      case 'transfer': {
        host();
        const next = target(op.member);
        if (!accountSeat(next.grant) || next.spectator || !next.ws) throw new Refused('ineligible');
        this.promote(room, next);
        break;
      }
      case 'ban':
      case 'kick': {
        const other = manageable(op.member, op.type);
        const subject = other.grant.subject;
        if (op.type === 'ban') {
          if (room.bans.size >= 256) throw new Refused('ban_limit', 429);
          room.bans.set(subject, op.member);
        } else {
          if (room.kicks.size >= 256) throw new Refused('kick_limit', 429);
          room.kicks.set(subject, Date.now() + 60_000);
        }
        for (const candidate of room.waiting.values())
          if (candidate.grant.subject === subject) this.dismiss(room, candidate, 'unavailable');
        for (const member of room.seats.values())
          if (member.grant.subject === subject)
            this.remove(room, member, op.type === 'ban' ? 'banned' : 'kicked');
        return;
      }
      case 'unban': {
        host();
        const entry = [...room.bans.entries()].find(([, id]) => id === op.member);
        if (!entry) throw new Refused('unknown_member');
        room.bans.delete(entry[0]);
        room.silenced.delete(entry[0]);
        break;
      }
      case 'end':
        host();
        if (op.id !== '0' && this.journal) {
          seat.ws = undefined;
          this.end(room);
          void this.journal.flush().then(
            () => {
              deliver(ws, JSON.stringify({ type: 'ack', id: op.id }));
              ws.close(4002, 'ended');
            },
            () => ws.terminate(),
          );
          return;
        }
        if (op.id !== '0') deliver(ws, JSON.stringify({ type: 'ack', id: op.id }));
        return this.end(room);
      case 'leave':
        // Reserve the host even on an intentional leave. End is the explicit
        // close action. Disconnect detaches this socket before the close event.
        if (from === room.hostId) this.disconnect({ room, seat }, ws);
        else {
          seat.ws = undefined;
          this.remove(room, seat, 'left');
        }
        if (this.journal) {
          void this.journal.flush().then(
            () => {
              deliver(ws, JSON.stringify({ type: 'ack', id: op.id }));
              ws.close(4001, 'left');
            },
            () => ws.terminate(),
          );
          return;
        }
        deliver(ws, JSON.stringify({ type: 'ack', id: op.id }));
        ws.close(4001, 'left');
        return;
    }
    changed(room);
  }
}
