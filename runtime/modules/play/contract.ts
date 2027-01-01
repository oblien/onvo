// Wire types. Compatibility with the public SDK is checked in packages/onvo/test.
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
export type Member = {
  id: string;
  /** Resolved by ONVO on admission. No account IDs or IPs. */
  country: string | null;
  /** Shared only by a visible account after admission. */
  gender?: 'male' | 'female';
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
/** One directory row. The gateway resolves accounts to cards and never forwards their ids. */
export type DirectoryRoom = { scope: string; room: Listing; people?: { uid: number; host: boolean }[] };
/** A room link identifies the current host, who may differ from the sender. */
export type InviteHost =
  | { identity: 'public'; displayName: string; username: string; avatarUrl: string | null }
  | { identity: 'anonymous'; displayName?: string };
export type InviteInfo = Listing & {
  /** Current public release when the room has changed games. */
  game?: string;
  version?: number;
  generation?: number;
  /** The gateway verified this disconnected player's original account session. */
  resumeGame?: boolean;
  /** Omitted when this viewer cannot see the host. No roster or account IDs. */
  host?: InviteHost;
  /** Only the reserving session can claim a prepared or disconnected host seat. */
  claimOwner: boolean;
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
  voiceIncluded: boolean;
  tier: 'free' | 'plus';
  expiresAt: number | null;
  audioBitrate: number;
  warningSeconds: number;
};
export type RoomView = Listing & {
  /** Compare-and-swap for game changes. Independent of checkpoint version. */
  generation?: number;
  policy?: RoomPolicy;
  /** Omitted for other seats when the host is hidden. */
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
  voiceInstance?: string;
  inviteGame?: string;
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
export type ChatMessage = { type: 'chat'; from: string; text: string; id: string; reply?: string } & ChatTarget;
/** Somebody's one emoji on a message. Null took it back. */
export type ChatReaction = { type: 'reaction'; message: string; from: string; emoji: string | null } & ChatTarget;
export type RoomOptions = {
  /** Keep account authority and hide its public profile for this membership. */
  anonymous?: boolean;
  guestName?: string;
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
