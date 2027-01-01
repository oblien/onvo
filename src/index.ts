import { MotionReader, MotionWriter } from './motion.js';
import { writers, type RoomDocuments, type RoomDocumentMeta } from './storage.js';
export { storageLimits } from './storage.js';
export type {
  DocumentMeta,
  RoomDocuments,
  RoomDocumentMeta,
  GameDocument,
  ReadableDocuments,
  WritableDocuments,
  GameStorage,
} from './storage.js';
/** Browser and Node client for the ONVO v1 play protocol. */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type RoomCollection = { name: string; write: 'owner' | 'all' | 'host' | 'player' | 'group' };
export type RoomDataChange = { collection: string; key: string; revision: string | null };
export type Permission = 'admit' | 'lock' | 'mute' | 'kick' | 'ban' | 'assign';
export type Group = { id: string; label: string };
export type Channels = {
  groups: Group[];
  chat: 'room' | 'group' | 'both';
  voice: 'room' | 'group' | 'choice';
  direct: boolean;
  /** Optional distance for client-side attenuation in game units. */
  range?: number;
};
/** Effective permissions for this connection. Private groups are never included in the roster. */
export type Audience = {
  managed: boolean;
  group: Group | null;
  scope: string | null;
  roomChat: boolean;
  groupChat: boolean;
  direct: boolean;
  canChat: boolean;
  voice: 'room' | 'group' | null;
  canSpeak: boolean;
  permissions: Permission[];
  rulesOnly: boolean;
};
export type ChatTarget = { channel: 'room' | 'group' } | { channel: 'direct'; to: string };
export { countryCode, countryFlag, countryName, countryOptions } from './countries.js';
export type PlayerGender = 'male' | 'female';
export type RoomPerson = {
  id:string; username:string; display_name:string|null; avatar_url:string|null; is_verified:boolean;
  gender?: PlayerGender;
  membership_badge?: 'creator'|'plus'; creator_badge?: string; badges?: string[];
  /** A studio, a brand or ONVO itself. */
  account_type?: 'business';
  /** The business that this person belongs to. */
  affiliation?: { id: string; username: string; display_name: string | null; avatar_url: string };
};
/** Only for the trusted host. Never forward the account card or a play grant to game code. */
export type PlayIdentity =
  | { kind: 'account'; country: string | null; profile: RoomPerson }
  | { kind: 'guest'; country: string | null; profile: null };
export type Member = {
  id: string;
  /** Null if unknown or hidden by the account. */
  country: string | null;
  /** Shared only by a visible account after admission. */
  gender?: PlayerGender;
  guest: boolean;
  anonymous?: boolean;
  guestName?: string;
  /** Opaque identity scoped to this room. Multiple seats may belong to one owner. */
  ownerId: string;
  spectator: boolean;
  role: string | null;
  connected: boolean;
  ready: boolean;
  muted: boolean;
  moderator: boolean;
  textMuted: boolean;
  voiceMuted: boolean;
  group: string | null;
  permissions: Permission[];
};
export type Listing = {
  allowGuests?: boolean;
  id: string;
  creatorCountry: string | null;
  allowedCountries: string[];
  name: string;
  capacity: number;
  occupied: number;
  /** Connected players, excluding spectators and disconnected reservations. */
  playing: number;
  listed: boolean;
  requiresApproval: boolean;
  requiresCode: boolean;
  locked: boolean;
};
/** A room link identifies the current host, who may differ from the sender. */
export type InviteHost =
  | { identity: 'public'; displayName: string; username: string; avatarUrl: string | null }
  | { identity: 'anonymous'; displayName?: string };
/** Current game in a stable room. Version is a build number, never a checkpoint revision. */
export type RoomGame = { game: string; version: number; generation: number };
export type InviteInfo = Listing & Partial<RoomGame> & {
  /** Omitted when this viewer cannot see the host. No roster or account IDs. */
  host?: InviteHost;
  /** Only the reserving session can claim a prepared or disconnected host seat. */
  claimOwner: boolean;
  /** A disconnected seat in a switched game belongs to this signed-in session. */
  resumeGame?: boolean;
  hostReturnAt?: number;
  claimAnonymous?: boolean;
  guestName?: string;
};
export type JoinRequest = {
  id: string;
  member: string;
  country: string | null;
  guest: boolean;
  anonymous?: boolean;
  guestName?: string;
  spectator: boolean;
  expiresAt: number;
};
export type RoomRates = {
  playerHz: number;
  roomHz: number;
  playerEvents: number;
  roomEvents: number;
};
export type RoomPolicy = {
  /** The creator unlocks voice for the whole room, including guests. */
  voiceIncluded: boolean;
  tier: 'free' | 'plus';
  expiresAt: number | null;
  audioBitrate: number;
  warningSeconds: number;
};
export type RoomView = Listing & {
  /** Incremented only when the host changes games. */
  generation?: number;
  policy?: RoomPolicy;
  /** Whether the current host created the room. Omitted for other seats when the host is hidden. */
  creatorHost?: boolean;
  /** Server-selected update budgets. Absent on pre-motion servers. */
  rates?: RoomRates;
  collections: RoomCollection[];
  /** Visible to the current owner and moderators only. */
  requests?: JoinRequest[];
  chat: boolean;
  /** The service takes replies and reactions. Older ones leave it out. */
  reactions?: boolean;
  voiceAvailable: boolean;
  voice: boolean;
  voiceRevision: number;
  /** Opaque lifetime of the media room, including across worker recovery. */
  voiceInstance?: string;
  /** Stable public slug for sharing this room, independent of the loaded build. */
  inviteGame?: string;
  /** Host only. Room capacity before the current game's lower limit. */
  switchCapacity?: number;
  channels: Channels;
  audience: Audience;
  /** Only the current owner receives the room ban list. */
  banned?: string[];
  hostId: string;
  /** UTC deadline while the host is away. Only the original session can reclaim the seat. */
  hostReturnAt?: number;
  members: Member[];
  state: Json;
  version: number;
};
export type Snapshot = RoomView & {
  selfId: string;
  status: 'connected' | 'reconnecting' | 'closed';
  reason?: string;
  /** Only present on an explicit, authorized game handoff for this seat. */
  keepVoice?: true;
};
export type VoiceAccess = {
  audioBitrate?: number;
  url: string;
  token: string;
  revision: number;
  publish: boolean;
};
export type GameSignal = { type: 'signal'; from: string; name: string; data: Json };
export type GameEvent = { type: 'event'; from: string; name: string; data: Json; private: boolean };
export type ChatMessage = {
  type: 'chat';
  from: string;
  text: string;
  id: string;
  /** The message it answers. */
  reply?: string;
} & ChatTarget;
/** Somebody's one emoji on a message. Null took it back. */
export type ChatReaction = { type: 'reaction'; message: string; from: string; emoji: string | null } & ChatTarget;
export type RoomOptions = {
  /** Hide the account profile and gender. Public country and room permissions stay the same. */
  anonymous?: boolean;
  guestName?: string;
  /** Controls signed-out guests only. All signed-in players may hide their profile. */
  allowGuests?: boolean;
  /** ISO alpha-2 codes for new players and spectators. Empty allows all. */
  allowedCountries?: string[];
  name?: string;
  capacity?: number;
  listed?: boolean;
  requiresApproval?: boolean;
  code?: string;
  chat?: boolean;
  voice?: boolean;
  channels?: Channels;
};
export type JoinOptions = { anonymous?: boolean; guestName?: string; code?: string; spectator?: boolean };
/** Local-only join controls. Neither the callback nor the signal goes over HTTP. */
export type JoinControl = {
  signal?: AbortSignal;
  onWaiting?: (expiresAt: number) => void;
  /** Opt into waiting for a public socket. The room has not reserved a seat. */
  onCapacity?: (retryAfterMs: number) => void;
};
export type RoomBenefits = Pick<RoomPolicy, 'tier' | 'audioBitrate' | 'voiceIncluded'> & {
  hostedRooms: number;
  playSessions: number;
  lifetimeSeconds: number | null;
  prioritySeconds: number;
  rates: RoomRates;
};
export type QueuePosition = { position: number; retryAfterMs: number };
export type CreateControl = {
  signal?: AbortSignal;
  /** Opt in to retry explicit queue responses. Network timeouts are never replayed. */
  onQueued?: (queue: QueuePosition) => void;
};
type Ticket = {
  ticket: string;
  roomId: string;
  shard?: string;
  motion?: number;
  handoff?: number;
  renewAfterMs?: number;
  recoveryMs?: number;
  socketUrl?: string;
};
export type ClientOptions = {
  /** Absolute API base ending in /v3. */
  endpoint: string;
  gameId: string;
  /** Automatic binary negotiation by default. JSON is useful for legacy proxies and diagnostics. */
  motion?: 'auto' | 'json';
  /** Opt in only if the shell can swap games and resume a seat on game_changed. */
  handoff?: boolean;
  /** Optional immutable build number. Reject admission if the public release changed. */
  version?: number;
  /** A game-scoped play grant. Omit for a new guest. Never supply an account or service secret. */
  getToken?: () => string | Promise<string>;
};

export class OnvoError extends Error {
  constructor(
    readonly code: string,
    readonly queue?: QueuePosition,
    readonly status?: number,
    readonly retryAfterMs?: number,
  ) {
    super(code);
    this.name = 'OnvoError';
  }
}

export interface Room {
  readonly id: string;
  /** Stable snapshots for React and other external-store consumers. Treat as immutable. */
  getSnapshot(): Snapshot;
  subscribe(listener: () => void): () => void;
  /** Access a room-readable collection declared by the creator in player.room_data. */
  roomData(collection: string): RoomDocuments;
  /** Invalidation only. Refresh on join or reconnect as well. */
  onRoomDataChange(listener: (change: RoomDataChange) => void): () => void;
  /** Sent by the platform after a verified Store update, never by gameplay events. */
  onRelease(listener:(notice:ReleaseNotice)=>void):()=>void;
  onEvent(listener: (event: GameEvent) => void): () => void;
  /** Transient latest-value updates, without acknowledgements or replay. */
  signal(name: string, data: Json, to?: '@group'): boolean;
  /** Paced movement. Numbers use float32. Receive through onSignal just like signal(). */
  sync(name: string, data: Json, to?: '@group'): boolean;
  onSignal(listener: (event: GameSignal) => void): () => void;
  onChat(listener: (message: ChatMessage) => void): () => void;
  onReaction(listener: (reaction: ChatReaction) => void): () => void;
  send(name: string, data: Json, options?: { to: string }): Promise<void>;
  /** `reply` is the ID of the message it answers. */
  chat(text: string, target?: ChatTarget, reply?: string): Promise<void>;
  /** One of ❤️ 😂 🔥 👏 👍 😮 per person and message. Null takes it back. Use the message's target. */
  react(message: string, emoji: string | null, target?: ChatTarget): Promise<void>;
  setChannels(channels: Channels): Promise<void>;
  assignGroup(member: string, group: string | null): Promise<void>;
  selectVoice(channel: 'room' | 'group'): Promise<void>;
  ready(value: boolean): Promise<void>;
  setState(state: Json, expectedVersion?: number): Promise<void>;
  setRole(member: string, role: string | null): Promise<void>;
  setLocked(value: boolean): Promise<void>;
  setListed(value: boolean): Promise<void>;
  setApprovalRequired(value: boolean): Promise<void>;
  setAllowedCountries(countries: string[]): Promise<void>;
  decideRequest(request: string, approve: boolean): Promise<void>;
  mute(member: string, value: boolean, medium?: 'text' | 'voice'): Promise<void>;
  setModerator(member: string, value: boolean, permissions?: Permission[]): Promise<void>;
  setChatEnabled(value: boolean): Promise<void>;
  setVoiceEnabled(value: boolean): Promise<void>;
  /** Platform client only. Never pass this grant to a game frame. */
  voiceAccess(): Promise<VoiceAccess>;
  ban(member: string): Promise<void>;
  unban(member: string): Promise<void>;
  kick(member: string): Promise<void>;
  transferHost(member: string): Promise<void>;
  end(): Promise<void>;
  leave(): Promise<void>;
}

const fail = (code: string): never => {
  throw new OnvoError(code);
};
const maxBytes = 16 * 1024;
const encoder = new TextEncoder();
// A malformed command closes the socket. Match the room protocol before sending.
const validChatId = (id: string) => typeof id === 'string' && /^[0-9a-f]{20}$/.test(id);
const chatEmoji = new Set(['❤️', '😂', '🔥', '👏', '👍', '😮']);

export function createClient({ endpoint, gameId, getToken, version, motion, handoff }: ClientOptions) {
  if (!/^[a-z0-9_-]{1,64}$/.test(gameId)) fail('invalid_game');
  const base = new URL(endpoint);
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname);
  if (
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    (base.protocol !== 'https:' && !(local && base.protocol === 'http:'))
  )
    fail('invalid_endpoint');
  base.pathname = base.pathname.replace(/\/+$/, '') + '/play/';
  const socketUrl = new URL('socket', base);
  socketUrl.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';

  let guest: Promise<string> | undefined;
  async function request<T>(path: string, body?: object, method = body ? 'POST' : 'GET'): Promise<T> {
    const headers: Record<string, string> = {};
    if (path !== 'guest') {
      if (!getToken) {
        guest ??= request<{ token: string }>('guest', { version })
          .then((result) => result.token)
          .catch((error) => {
            guest = undefined;
            throw error;
          });
      }
      const token = getToken ? await getToken() : await guest;
      if (!token) fail('grant_required');
      headers.authorization = 'Bearer ' + token;
    }
    if (body) headers['content-type'] = 'application/json';
    const response = await fetch(new URL(gameId + '/' + path, base), {
      headers,
      method,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
      credentials: 'same-origin',
      redirect: 'error',
      cache: 'no-store',
    });
    // An intermediary can return an HTML error page, even with status 200.
    // Never replay the original request when its outcome is unknown.
    const result = (await response.json().catch((error: unknown) => {
      if (error instanceof SyntaxError)
        throw new OnvoError('service_unavailable', undefined, response.ok ? undefined : response.status);
      throw error;
    })) as { data: T; error?: { code: string; details?: QueuePosition } };
    if (!response.ok) {
      const code = result.error?.code ?? 'request_failed';
      throw new OnvoError(
        code,
        code === 'room_queued' ? result.error?.details : undefined,
        response.status,
        code === 'connection_capacity' || (code === 'rate_limited' && response.status === 429)
          ? result.error?.details?.retryAfterMs
          : undefined,
      );
    }
    return result.data;
  }

  async function acquire(
    path: string,
    options: object,
    control?: CreateControl & JoinControl,
  ): Promise<Ticket> {
    let waiting = false;
    try {
      while (true) {
        if (control?.signal?.aborted) fail('cancelled');
        try {
          const ticket = await request<Ticket>(path, options);
          waiting = false;
          return ticket;
        } catch (error) {
          if (
            path.endsWith('/join') &&
            control?.onCapacity &&
            error instanceof OnvoError &&
            error.code === 'connection_capacity' &&
            error.status === 429 &&
            Number.isFinite(error.retryAfterMs)
          ) {
            const delay = Math.max(1000, Math.min(15000, error.retryAfterMs!));
            control.onCapacity(delay);
            await waitForRetry(delay + Math.random() * 250, control.signal);
            continue;
          }
          if (
            path !== 'rooms' ||
            !control?.onQueued ||
            !(error instanceof OnvoError) ||
            error.code !== 'room_queued' ||
            !error.queue ||
            !Number.isFinite(error.queue.retryAfterMs)
          )
            throw error;
          waiting = true;
          control.onQueued(error.queue);
          const ms = Math.max(1000, Math.min(15000, error.queue.retryAfterMs)) + Math.random() * 250;
          await waitForRetry(ms, control.signal);
        }
      }
    } finally {
      if (waiting && control?.signal?.aborted) void request('queue/cancel', {}).catch(() => {});
    }
  }

  async function enter(path: string, options: object, control?: JoinControl & CreateControl): Promise<Room> {
    if (control?.signal?.aborted) fail('cancelled');
    const admission = await acquire(path, options, control);
    const { roomId, socketUrl: destination } = admission;
    const resume = () => request<Ticket>('rooms/' + roomId + '/resume', {});
    const renew = () => request<{ renewAfterMs: number }>('rooms/' + roomId + '/renew', {});
    const collection = (name: string, scope?: string, valid?: () => boolean) => {
      if (typeof name !== 'string' || !/^[a-z][a-z0-9_-]{0,31}$/.test(name)) fail('validation_failed');
      return writers<RoomDocumentMeta>(
        async <T>(suffix: string, method: 'GET' | 'PUT' | 'DELETE', body?: object) => {
          if (valid && !valid()) fail('group_changed');
          const result = await request<T>(
            'rooms/' + roomId + '/storage/' + name + suffix + (scope ? '?scope=' + scope : ''),
            body,
            method,
          );
          if (valid && !valid()) fail('group_changed');
          return result;
        },
      );
    };
    return openRoom(
      socketAddress(socketUrl.href, destination),
      admission,
      resume,
      collection,
      motion !== 'json',
      handoff === true,
      control,
      renew,
    );
  }
  return {
    /** Private account documents are independent of room membership. */
    storage: writers((suffix, method, body) => {
      if (!getToken) fail('account_required');
      return request('storage' + suffix, body, method);
    }),
    rooms: {
      identity: () => request<PlayIdentity>('identity'),
      me: () => request<RoomPerson>('me'),
      /** Report only through a connected seat. The game frame has no access to this client. */
      report: (id: string, input: {
        submission: string; channel: 'play' | 'chat' | 'voice'; target?: string;
        category: 'danger' | 'terrorism' | 'child_safety' | 'harassment' | 'privacy' | 'fraud' | 'other';
        description: string;
      }) => {
        if (!/^[a-f0-9]{20}$/.test(id)) fail('invalid_room');
        return request<{ receipt: string }>('rooms/' + id + '/reports', input);
      },
      people: (id:string) => {
        if (!/^[a-f0-9]{20}$/.test(id)) fail('invalid_room');
        return request<{seat:string;profile:RoomPerson}[]>('rooms/'+id+'/people');
      },
      list: () => request<Listing[]>('rooms'),
      benefits: () => request<RoomBenefits>('benefits'),
      /** Apply an existing subscription to this creator's live room. Never charges a card. */
      applyPlus: (id: string) => {
        if (!/^[a-f0-9]{20}$/.test(id)) fail('invalid_room');
        return request<{ upgraded: boolean; voice: boolean }>('rooms/' + id + '/apply-plus', {});
      },
      cancelQueue: () => request<{ ok: true }>('queue/cancel', {}),
      create: (options: RoomOptions = {}, control?: CreateControl) => enter('rooms', options, control),
      info: (id: string) => {
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) fail('invalid_room');
        return request<InviteInfo>('rooms/' + id + '/info', {});
      },
      join: (id: string, options: JoinOptions = {}, control?: JoinControl) => {
        if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id)) fail('invalid_room');
        return enter('rooms/' + id + '/join', options, control);
      },
      /** Host only. Pass the generation from the snapshot used to select the game. */
      switchGame: (id: string, game: string, generation: number) => {
        if (!/^[a-f0-9]{20}$/.test(id)) fail('invalid_room');
        if (!/^[a-z0-9][a-z0-9_-]{0,62}$/.test(game) || !Number.isSafeInteger(generation) || generation < 0)
          fail('invalid_game');
        return request<RoomGame>('rooms/' + id + '/switch', { game, generation });
      },
      /** Exchange the prior seat's grant after game_changed. Keep the token in the trusted shell only. */
      handoff: (id: string) => {
        if (!/^[a-f0-9]{20}$/.test(id)) fail('invalid_room');
        return request<RoomGame & { token: string }>('rooms/' + id + '/handoff', {});
      },
      /** Reconnect a reserved seat with the destination game's scoped grant, without a new join. */
      resume: (id: string, control?: JoinControl) => {
        if (!/^[a-f0-9]{20}$/.test(id)) fail('invalid_room');
        return enter('rooms/' + id + '/resume', {}, control);
      },
    },
  };
}

function listeners<T>() {
  const set = new Set<(value: T) => void>();
  return {
    add(listener: (value: T) => void) {
      set.add(listener);
      return () => {
        set.delete(listener);
      };
    },
    emit(value: T) {
      for (const listener of set) {
        try {
          listener(value);
        } catch (error) {
          console.error('ONVO listener failed', error);
        }
      }
    },
    clear() {
      set.clear();
    },
  };
}

export type ReleaseNotice={type:'release';version:number;reloadAt:number|null};
type Frame =
  | ReleaseNotice
  | ({ type: 'game_changed'; keepVoice?: true } & RoomGame)
  | GameEvent
  | ({ type: 'data' } & RoomDataChange)
  | GameSignal
  | ChatMessage
  | ChatReaction
  | { type: 'signals'; items: GameSignal[] }
  | { type: 'waiting'; roomId: string; expiresAt: number; waitMs?: number }
  | { type: 'requests'; requests: JoinRequest[] }
  | { type: 'welcome'; room: RoomView; selfId: string }
  | { type: 'room'; room: RoomView }
  | { type: 'ack'; id: string; error?: string; access?: VoiceAccess };

// Only the admission service may direct one-use tickets to a separate edge.
// No play or account bearer credential is ever sent to this URL.
function socketAddress(fallback: string, override?: string) {
  if (!override) return fallback;
  const u = new URL(override);
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== '/v3/play/socket' ||
    !(
      u.protocol === 'wss:' ||
      (u.protocol === 'ws:' && u.hostname === '127.0.0.1' && new URL(fallback).protocol === 'ws:')
    )
  )
    fail('invalid_endpoint');
  return u.href;
}

function waitForRetry(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    if (signal?.aborted) done();
    else signal?.addEventListener('abort', done, { once: true });
  });
}

async function openRoom(
  url: string,
  initial: Ticket,
  resume: () => Promise<Ticket>,
  roomData: (name: string, scope?: string, valid?: () => boolean) => RoomDocuments,
  negotiate: boolean,
  supportsHandoff: boolean,
  control?: JoinControl,
  renew?: () => Promise<{ renewAfterMs: number }>,
): Promise<Room> {
  const { roomId: id, renewAfterMs, recoveryMs } = initial;
  const changes = listeners<void>();
  const events = listeners<GameEvent>();
  const releases = listeners<ReleaseNotice>();
  const signals = listeners<GameSignal>();
  const chat = listeners<ChatMessage>();
  const reactions = listeners<ChatReaction>();
  const roomChanges = listeners<RoomDataChange>();
  const pending = new Map<string, (error?: string, access?: VoiceAccess) => void>();
  let snapshot: Snapshot;
  let active: WebSocket | undefined;
  let stopped = false;
  let sequence = 0;
  let writer: MotionWriter | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  type Queued = { name: string; data: Json; scope?: string; compact: boolean };
  const queued = new Map<string, Queued>();
  let credits = 1,
    last = 0;
  let rawCredits = 30,
    lastRaw = 0;
  function resetMotion() {
    clearTimeout(timer);
    timer = undefined;
    queued.clear();
    writer = undefined;
    credits = 1;
    last = 0;
    rawCredits = 30;
    lastRaw = 0;
  }

  function canSend(scope?: string) {
    return (
      !!active &&
      active.readyState === 1 &&
      !stopped &&
      snapshot.status === 'connected' &&
      active.bufferedAmount <= 32768 &&
      !snapshot.audience?.rulesOnly &&
      (!scope || scope === snapshot.audience?.scope) &&
      !snapshot.members.find((m) => m.id === snapshot.selfId)?.spectator
    );
  }

  function transmit(item: Queued, deferred = false) {
    const { name, data, scope, compact } = item;
    // Immediate sends were checked in move. A delayed send may have changed teams.
    if (deferred && !canSend(scope)) return false;
    const packet = writer?.encode(name, data, scope, compact);
    if (packet) {
      // If send throws, discard this socket so neither side reuses a missing base.
      try {
        active!.send(packet);
      } catch {
        active!.close();
        return false;
      }
    } else {
      const frame = JSON.stringify({ v: 1, type: 'signal', name, data, scope });
      if (encoder.encode(frame).length > 2048) return deferred ? false : fail('too_large');
      active!.send(frame);
    }
    return true;
  }

  // Both entry points share one socket budget, even when the game mixes
  // lossless signals and compact poses in the same animation loop.
  function refillRaw(now: number) {
    rawCredits = Math.min(30, rawCredits + (now - lastRaw) * 0.03);
    lastRaw = now;
  }

  function pace(immediate?: Queued) {
    timer = undefined;
    const now = performance.now();
    refillRaw(now);
    const r = snapshot.rates;
    const hz = r ? Math.min(r.playerHz, r.roomHz / Math.max(1, snapshot.playing)) : 15;
    // Start with one sample. Allow one interval of scheduling jitter thereafter,
    // so a late render does not leave every following pose a frame behind.
    credits = last ? Math.min(2, credits + ((now - last) * hz) / 1000) : 1;
    last = now;
    // Most calls have credit and no competing stream. Avoid a map insertion,
    // a key allocation and an iterator for every frame in that case.
    if (immediate && credits >= 1 && rawCredits >= 1) {
      credits--;
      rawCredits--;
      return transmit(immediate);
    }
    if (immediate) queued.set((immediate.scope ?? '') + ':' + immediate.name, immediate);
    else if (queued.size && credits >= 1 && rawCredits >= 1) {
      const [key, item] = queued.entries().next().value!;
      queued.delete(key);
      credits--;
      rawCredits--;
      try {
        transmit(item, true);
      } catch {
        /* Invalid deferred JSON has no delivery receipt. */
      }
    }
    if (queued.size) {
      const wait = Math.max(((1 - credits) * 1000) / hz, ((1 - rawCredits) * 1000) / 30);
      timer = setTimeout(pace, Math.max(1, Math.ceil(wait)));
    }
    return true;
  }

  function move(name: string, data: Json, to: '@group' | undefined, compact: boolean) {
    if (typeof name !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/.test(name) || data === undefined)
      fail('invalid_event');
    const scope = to === '@group' ? (snapshot.audience?.scope ?? undefined) : undefined;
    if ((to && !scope) || !canSend(scope)) return false;
    const item = { name, data, scope, compact };
    // Keep signal() compatible with short bursts. Pace sustained animation
    // loops and sync() locally so a 120 Hz renderer never floods a socket.
    if (!compact && !queued.size) {
      refillRaw(performance.now());
      if (rawCredits >= 1) {
        rawCredits--;
        return transmit(item);
      }
    }
    if (timer === undefined && !queued.size) return pace(item);
    const key = (scope ?? '') + ':' + name;
    if (queued.size >= 4 && !queued.has(key)) return false;
    queued.set(key, item);
    return timer !== undefined || pace();
  }

  let renewal: ReturnType<typeof setTimeout> | undefined;
  function scheduleRenewal(delay?: number) {
    clearTimeout(renewal);
    if (!renew || !delay || !Number.isFinite(delay) || stopped) return;
    const connection = active;
    renewal = setTimeout(
      async () => {
        if (stopped || connection !== active) return;
        try {
          const next = await renew();
          if (active === connection) scheduleRenewal(next.renewAfterMs);
        } catch (error) {
          if (stopped || active !== connection) return;
          if (error instanceof OnvoError && [401, 403, 404, 409].includes(error.status ?? 0)) {
            close(error.code);
          } else scheduleRenewal(10000 + Math.random() * 3000);
        }
      },
      Math.max(1000, delay),
    );
    (renewal as unknown as { unref?: () => void }).unref?.();
  }
  function close(reason: string, keepVoice = false) {
    if (stopped) return;
    stopped = true;
    clearTimeout(renewal);
    resetMotion();
    active?.close();
    for (const settle of pending.values()) settle(reason);
    if (snapshot) {
      snapshot = { ...snapshot, status: 'closed', reason, keepVoice: keepVoice ? true : undefined };
      changes.emit();
    }
    changes.clear();
    events.clear();
    releases.clear();
    signals.clear();
    chat.clear();
    reactions.clear();
    roomChanges.clear();
  }

  async function reconnect() {
    snapshot = { ...snapshot, status: 'reconnecting' };
    changes.emit();
    clearTimeout(renewal);
    const delays = [150, 400, 900, 1800, 2500, 3200, 3500];
    const deadline = performance.now() + Math.min(90000, Math.max(0, recoveryMs ?? 0));
    for (let i = 0; i < delays.length || performance.now() < deadline; i++) {
      const wait = delays[i] ?? 3000;
      await new Promise((resolve) =>
        setTimeout(resolve, wait + Math.random() * (i < delays.length ? 100 : 1000)),
      );
      if (stopped) return;
      try {
        const next = await resume();
        if (!stopped) {
          url = socketAddress(url, next.socketUrl);
          await attach(next);
          scheduleRenewal(next.renewAfterMs);
        }
        return;
      } catch (error) {
        // A store election can outlast the worker lease. Only repeat the
        // authenticated resume request, never a creation or game command.
        // Auth, ban, membership and permanent room errors remain terminal.
        if (
          error instanceof OnvoError &&
          error.status !== undefined &&
          (error.status === 408 || error.status === 429 || (error.status >= 500 && error.status < 600))
        )
          continue;
        if (
          error instanceof OnvoError &&
          ![
            'connection_lost',
            'timeout',
            'worker_unavailable',
            'checkpoint_unavailable',
            'service_unavailable',
          ].includes(error.code)
        ) {
          close(error.code);
          return;
        }
      }
    }
    close('reconnect_failed');
  }

  const upgradeFailed = Symbol('upgrade_failed');
  function attach(admission: Ticket, joining?: JoinControl, firstDeadline?: number) {
    const { ticket, motion: wire, shard = initial.shard } = admission;
    return new Promise<void>((resolve, reject) => {
      const signal = joining?.signal;
      if (signal?.aborted) return reject(new OnvoError('cancelled'));
      const remaining = firstDeadline === undefined ? 5000 : firstDeadline - performance.now();
      if (remaining <= 0) return reject(new OnvoError('timeout'));
      const ws = shard ? new WebSocket(url, 'onvo.v1.' + shard) : new WebSocket(url);
      active = ws;
      ws.binaryType = 'arraybuffer';
      const binary = negotiate && wire === 1;
      const reader = binary ? new MotionReader(false) : undefined;
      writer = binary ? new MotionWriter() : undefined;
      let opened = false,
        accepted = false;
      let waiting = false,
        cancelled = false;
      const cancel = (code: string) => {
        if (accepted || cancelled) return;
        cancelled = true;
        cleanup();
        ws.close();
        reject(new OnvoError(code));
      };
      const abort = () => cancel('cancelled');
      const cleanup = () => {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', abort);
      };
      let timeout = setTimeout(() => cancel('timeout'), remaining);
      signal?.addEventListener('abort', abort, { once: true });
      ws.onopen = () => {
        if (cancelled || ws !== active || stopped) return;
        opened = true;
        const handoff = supportsHandoff && admission.handoff === 1 ? 1 : undefined;
        ws.send(JSON.stringify({ v: 1, type: 'auth', ticket, motion: binary ? 1 : undefined, handoff }));
      };
      ws.onerror = () => ws.close();
      ws.onmessage = ({ data }) => {
        if (ws !== active || stopped || cancelled) return;
        if (accepted && reader && data instanceof ArrayBuffer) {
          try {
            reader.read(new Uint8Array(data), (s) => {
              signals.emit({
                type: 'signal',
                from: s.layout.peer!,
                name: s.layout.name,
                data: s.layout.root.write(s),
              });
            });
          } catch {
            ws.close(4000, 'bad_motion');
          }
          return;
        }
        let frame: Frame;
        try {
          frame = JSON.parse(data);
        } catch {
          ws.close(4000, 'bad_frame');
          return;
        }
        if (!accepted) {
          if (frame?.type === 'waiting' && frame.roomId === id && !waiting) {
            waiting = true;
            clearTimeout(timeout);
            // Use the server's relative deadline so a clock difference cannot
            // shorten the wait. Older workers used a fixed one-minute window.
            const remaining =
              typeof frame.waitMs === 'number' && Number.isSafeInteger(frame.waitMs)
                ? Math.max(0, Math.min(86_400_000, frame.waitMs))
                : 60_000;
            timeout = setTimeout(() => cancel('request_expired'), remaining + 5000);
            try {
              joining?.onWaiting?.(frame.expiresAt);
            } catch {
              cancel('cancelled');
            }
            return;
          }
          if (frame?.type !== 'welcome' || frame.room?.id !== id) {
            ws.close(4000, 'unexpected_welcome');
            return;
          }
          cleanup();
          accepted = true;
          snapshot = { ...frame.room, selfId: frame.selfId, status: 'connected' };
          changes.emit();
          resolve();
          return;
        }
        switch (frame.type) {
          case 'game_changed':
            // Only the authenticated handoff endpoint can select the next build
            // and credential. Never interpret a gameplay event as a redirect.
            close(
              'game_changed',
              supportsHandoff && admission.handoff === 1 && frame.keepVoice === true &&
                frame.generation === (snapshot.generation ?? 0) + 1,
            );
            break;
          case 'release':
            releases.emit(frame);
            break;
          case 'requests':
            snapshot = { ...snapshot, requests: frame.requests };
            changes.emit();
            break;
          case 'room':
            snapshot = { ...frame.room, selfId: snapshot.selfId, status: 'connected' };
            changes.emit();
            break;
          case 'ack':
            pending.get(frame.id)?.(frame.error, frame.access);
            break;
          case 'signal':
            signals.emit(frame);
            break;
          case 'signals':
            for (const item of frame.items) signals.emit(item);
            break;
          case 'data':
            roomChanges.emit({ collection: frame.collection, key: frame.key, revision: frame.revision });
            break;
          case 'event':
            events.emit(frame);
            break;
          case 'chat':
            chat.emit(frame);
            break;
          case 'reaction':
            reactions.emit(frame);
            break;
        }
      };
      ws.onclose = ({ code, reason }) => {
        cleanup();
        const error = code === 4012 ? 'game_changed' : code >= 4000 ? reason || 'denied' : 'connection_lost';
        if (!accepted) {
          if (cancelled) return;
          cancelled = true;
          if (!opened && firstDeadline !== undefined && code === 1006) return reject(upgradeFailed);
          reject(new OnvoError(error));
          return;
        }
        if (ws !== active || stopped) return;
        active = undefined;
        resetMotion();
        for (const settle of pending.values()) settle('connection_lost');
        if (code >= 4000 || code === 1000) close(error);
        else void reconnect();
      };
    });
  }

  async function command(fields: object, access?: (grant: VoiceAccess) => void) {
    const ws = active;
    if (!ws || ws.readyState !== 1 || snapshot.status !== 'connected' || stopped) return fail('offline');
    if (pending.size >= 64 || ws.bufferedAmount > 128 * 1024) return fail('backpressure');
    const id = String(++sequence);
    const message = JSON.stringify({ v: 1, id, ...fields });
    if (encoder.encode(message).length > maxBytes) return fail('too_large');
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => settle('ack_timeout'), 5000);
      function settle(error?: string, grant?: VoiceAccess) {
        clearTimeout(timer);
        pending.delete(id);
        if (error) reject(new OnvoError(error));
        else if (access && !grant) reject(new OnvoError('voice_unavailable'));
        else {
          if (access && grant) access(grant);
          resolve();
        }
      }
      pending.set(id, settle);
      try {
        ws!.send(message);
      } catch {
        settle('connection_lost');
      }
    });
  }

  // A failed TLS handshake or upgrade cannot have sent the one-use ticket.
  // Stay within the original timeout. After open, only authenticated resume
  // can recover an established seat, and that path has its own backoff.
  const deadline = performance.now() + 5000;
  for (let attempt = 0; ; attempt++) {
    try {
      await attach(initial, control, deadline);
      break;
    } catch (error) {
      if (error !== upgradeFailed) throw error;
      if (attempt >= 2) throw new OnvoError('connection_lost');
      const delay = 150 * 2 ** attempt + Math.random() * 150;
      if (performance.now() + delay >= deadline) throw new OnvoError('timeout');
      await waitForRetry(delay, control?.signal);
    }
  }
  scheduleRenewal(renewAfterMs);
  const readers = (target: ChatTarget) => {
    if (target?.channel === 'direct') {
      if (typeof target.to !== 'string' || !target.to || target.to.length > 64) fail('invalid_chat');
      return { channel: target.channel, to: target.to };
    }
    if (target?.channel === 'group')
      return { channel: target.channel, scope: snapshot.audience.scope ?? undefined };
    if (target?.channel !== 'room') fail('invalid_chat');
    return { channel: target.channel };
  };
  return {
    id,
    getSnapshot: () => snapshot,
    subscribe: changes.add,
    roomData(name) {
      if (!snapshot.collections?.some((c) => c.name === name && c.write === 'group')) return roomData(name);
      const scope = snapshot.audience.scope;
      return roomData(
        name,
        scope ?? undefined,
        () => !!scope && snapshot.status === 'connected' && snapshot.audience.scope === scope,
      );
    },
    onRoomDataChange: roomChanges.add,
    onEvent: events.add,
    onRelease: releases.add,
    onSignal: signals.add,
    signal: (name, data, to) => move(name, data, to, false),
    sync: (name, data, to) => move(name, data, to, true),
    onChat: chat.add,
    onReaction: reactions.add,
    async send(name, data, options) {
      if (
        !/^[a-zA-Z][a-zA-Z0-9_.:-]{0,63}$/.test(name) ||
        data === undefined ||
        (options && (!options.to || options.to.length > 64))
      )
        fail('invalid_event');
      let to = options?.to;
      if (to === '@group') {
        if (!snapshot.audience.scope) fail('group_changed');
        to = '@group:' + snapshot.audience.scope;
      }
      await command({ type: 'event', name, data, to });
    },
    async chat(text, target = { channel: 'room' }, reply) {
      if (typeof text !== 'string' || !text.trim() || text.length > 500) fail('invalid_chat');
      if (reply !== undefined && !validChatId(reply)) fail('invalid_chat');
      await command({ type: 'chat', text, reply, ...readers(target) });
    },
    async react(message, emoji, target = { channel: 'room' }) {
      if (!validChatId(message) || (emoji !== null && !chatEmoji.has(emoji))) fail('invalid_reaction');
      await command({ type: 'react', message, emoji, ...readers(target) });
    },
    ready: (value) => command({ type: 'ready', value }),
    setState: (state, expectedVersion = snapshot.version) =>
      command({ type: 'state', state, expectedVersion }),
    setRole: (member, role) => command({ type: 'role', member, role }),
    setLocked: (value) => command({ type: 'lock', value }),
    setListed: (value) => command({ type: 'listed', value }),
    setApprovalRequired: (value) => command({ type: 'approval', value }),
    setAllowedCountries: (countries) => command({ type: 'countries', countries }),
    decideRequest: (request, value) => command({ type: 'decide', request, value }),
    mute: (member, value, medium) => command({ type: 'mute', member, value, medium }),
    setChannels: (channels) => command({ type: 'channels', channels }),
    assignGroup: (member, group) => command({ type: 'assign', member, group }),
    selectVoice: (channel) => command({ type: 'selectVoice', channel }),
    setModerator: (member, value, permissions) => command({ type: 'moderator', member, value, permissions }),
    setChatEnabled: (value) => command({ type: 'chatPolicy', value }),
    setVoiceEnabled: (value) => command({ type: 'voicePolicy', value }),
    async voiceAccess() {
      let result: VoiceAccess | undefined;
      await command({ type: 'voice' }, (access) => {
        result = access;
      });
      return result!;
    },
    ban: (member) => command({ type: 'ban', member }),
    unban: (member) => command({ type: 'unban', member }),
    kick: (member) => command({ type: 'kick', member }),
    transferHost: (member) => command({ type: 'transfer', member }),
    end: () => command({ type: 'end' }),
    async leave() {
      if (stopped) return;
      try {
        if (snapshot.status === 'connected') await command({ type: 'leave' });
      } finally {
        close('left');
      }
    },
  };
}

export * from './platform.js';
export { gameSiteDocument, type GameDomain } from './embed.js';
