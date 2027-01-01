/** The complete surface available to a hosted game. The player supplies it at mount time. */
import type { GameStorage, RoomDocuments, ReadableDocuments } from './storage.js';
import type { gameOptions } from './game-options.js';
import type { Group, Json, PlayerGender, RoomCollection, RoomDataChange, RoomRates } from './index.js';

export type PlayerLayout = typeof gameOptions.layouts[number];
export type LoadingScene = typeof gameOptions.loading_scenes[number];
/** What players see on the web while the game loads. The apps have a screen of their own and never load any of this. */
export interface LoadingOptions {
  scene?: LoadingScene;
  /** The color of the progress, as #rrggbb. */
  color?: string;
  /** Takes the place of the name and fills up with the download. */
  logo?: string;
  /** One HTML file for the scene `custom`. `html` is only for local previews. */
  page?: import('./upload.js').GameArchive | { html: string };
}
export interface PlayerOptions {
  loading?: LoadingOptions;
  layout?: PlayerLayout;
  orientation?: typeof gameOptions.orientations[number];
  room_start?: typeof gameOptions.room_starts[number];
  /** Named collections copied into each room from its published build. */
  room_data?: RoomCollection[];
}

/** Validated metadata returned from a live build. A local preview may also use inline HTML. */
export type PublishedPlayerOptions = Omit<PlayerOptions, 'loading'> & {
  loading?: Omit<LoadingOptions, 'scene' | 'page'> & {
    scene: LoadingScene;
    page?: import('./upload.js').GameArchive;
  };
};

/** CSS pixels relative to the game's frame. Insets include device and player controls. */
export type GameViewport = Readonly<{
  width: number;
  height: number;
  insets: Readonly<{ top: number; right: number; bottom: number; left: number }>;
  layout: PlayerLayout;
  fullscreen: boolean;
  collapsed: boolean;
}>;

export type PlayerIdentity = 'public' | 'anonymous' | 'guest' | 'solo';
export type GamePlayer = Readonly<{
  id: string;
  identity: PlayerIdentity;
  /** True when a verified account is playing openly. Hidden seats never advertise the account. */
  isSignedIn: boolean;
  /** ONVO's room name for this player. Only the chosen alias is visible on a hidden seat. */
  name: string;
  /** Alias of name, kept for existing games. */
  displayName: string;
  isHost: boolean;
  /** Room country for any identity, including anonymous. Null if hidden, unknown or solo. */
  country: string | null;
  /** Only present for a public seat when its account shares this detail. */
  gender?: PlayerGender;
  connected: boolean;
}>;

export type GameConnection = 'solo' | 'joining' | 'connected' | 'reconnecting';

export type GameSnapshot<State extends Json = Json> = Readonly<{
  session: string;
  roomId: string | null;
  /** Read at mount and on every transition. Only solo may offer a local start.
   * Connecting, closing a menu or waiting for the host never implies a leave. */
  connection: GameConnection;
  /** UTC deadline while the room waits for its host to reconnect. */
  hostReturnAt?: number;
  /** Last server close reason when returning to solo, e.g. host_timeout. */
  leaveReason?: string;
  /** Only the caller's group. No private roster or media credentials. */
  group: Group | null;
  groupScope: string | null;
  voiceRange: number | null;
  rulesOnly: boolean;
  /** Server budgets for this room, when available. */
  rates?: RoomRates;
  /** UTC deadline in milliseconds. Null means no scheduled end. */
  roomExpiresAt?: number | null;
  /** Map seat IDs to stable IDs within this room. Empty in solo. */
  owners: Readonly<Record<string, string>>;
  /** Seat countries, or null if hidden or unknown. No user identifiers. */
  countries: Readonly<Record<string, string | null>>;
  /** Includes only seats that publicly share their gender. */
  genders?: Readonly<Partial<Record<string, PlayerGender>>>;
  identities?: Readonly<Record<string, Exclude<PlayerIdentity, 'solo'>>>;
  creatorCountry: string | null;
  allowedCountries: readonly string[];
  collections: readonly RoomCollection[];
  self: string;
  host: string;
  /** Connected non-spectators. */
  players: readonly string[];
  /** Includes reserved players during a reconnect. */
  seats: readonly string[];
  data: State | null;
  version: number;
  /** Room membership persists through reconnection. */
  online: boolean;
  /** Includes local solo play for compatibility. Use connection for multiplayer. */
  connected: boolean;
}>;

export type InstanceView = Readonly<{
  role: 'manage' | 'participate';
  title: string;
  config: Json;
  questions: number;
  paused: boolean;
  count: number;
}>;
export type InstanceReceipt = { position: number; score: number | null };
export type InstanceResults = {
  items: (InstanceReceipt & { data: Json; created_at: string })[];
  next: number | null;
};
/** Available only in interactive games. ONVO binds the link and authenticates the visitor. */
export interface GameInstance {
  readonly role: 'setup' | 'participate' | 'manage';
  readonly preview: boolean;
  /** Null during setup. Read again to refresh the count or pause status. */
  read(): Promise<InstanceView | null>;
  /** Call on a player gesture. Only config and title are public. */
  create(input: { title: string; config: Json; answerKey?: string[] }): Promise<InstanceView>;
  /** Call on a visitor gesture. Only the owner can read the response data. */
  submit(data: Json, answers?: string[]): Promise<InstanceReceipt>;
  /** Owner only. Newest first. Pass next as before to read the next page. */
  results(before?: number): Promise<InstanceResults>;
}

export interface GameContext<
  State extends Json = Json,
  Action extends Json = Json,
  Motion extends Json = Json,
> {
  readonly snapshot: GameSnapshot<State>;
  readonly instance?: GameInstance;
  readonly player: GamePlayer;
  readonly players: readonly GamePlayer[];
  readonly ui: { openProfile(seat: string): void };
  /** Best effort, once per kind and slot, up to 32 pairs per play. Use fixed
   * game ordinals (1–1024). Never encode player identifiers or input. */
  milestone?(
    kind: 'level.start' | 'level.complete' | 'level.fail' | 'objective.complete' | 'tutorial.complete',
    milestone: number,
  ): void;
  /** Optional, approved native placements. Always provide an unsponsored fallback. */
  readonly sponsors?: {
    list(): Promise<readonly { id:string; brand:string; placement:string; cta:string; image?:string }[]>;
    /** Report that the placement was actually displayed in the scene. */
    visible(id:string): Promise<boolean>;
    /** Request the host's labeled outbound confirmation from a player gesture. */
    open(id:string): Promise<boolean>;
  };
  /** A player can join from ONVO without remounting. Read snapshot at mount,
   * subscribe here and use change(previous) for game state and host changes. */
  onConnectionChanged(fn: (snapshot: GameSnapshot<State>) => void): () => void;
  onPlayersChanged(fn: (players: readonly GamePlayer[]) => void): () => void;
  /** Request the ONVO room panel from a player's click. Older players only offer the toolbar. */
  openRoom?(): void;
  /** Open the shared chat from a player gesture. No message content is exposed to the game. */
  openChat?(): void;
  /** Private to this player and game. Separate from room and solo checkpoints. */
  readonly storage: GameStorage;
  /** Public creator data. Read only for the game. */
  readonly shared: ReadableDocuments;
  /** Bound to the current joined room. Acquire again when snapshot.session changes. */
  roomData(collection: string): RoomDocuments;
  /** Queue a replaceable, public update. True means queued locally, never a delivery receipt. */
  signal(data: Motion, to?: '@group'): boolean;
  /** Send replaceable float32 movement through the shared player's paced transport. */
  sync(name: string, data: Json, to?: '@group'): boolean;
  /** Positions in world units for local distance attenuation. Never controls permission or microphone capture. */
  positions(positions: Record<string, readonly [number, number] | readonly [number, number, number]>): void;
  /** Request a discrete action. Use snapshot.host as the target for host validation. */
  emit(data: Action, to?: string): Promise<void>;
  /** Compare and set the shared checkpoint as host, or save the local solo state. */
  save(data: State): Promise<void>;
}

/** Per-game, per-device preferences. The host player supplies only the requested keys. */
export interface GraphicsSettings {
  resolution: 'auto' | 'low' | 'balanced' | 'high';
  reflections: 'auto' | 'on' | 'off';
  rain: boolean;
  fps: boolean;
}

export interface GameHandlers<State extends Json = Json> {
  /** Refresh the changed key. revision is null after deletion. */
  roomDataChanged?(change: RoomDataChange): void;
  change?(previous: GameSnapshot<State>): void;
  /** Inputs from players are untrusted, even in a typed game. Validate before applying. */
  signal?(from: string, data: unknown): void;
  sync?(from: string, name: string, data: unknown): void;
  event?(from: string, data: unknown): void;
  /** Called after mount and whenever the usable area changes. */
  viewport?(view: GameViewport): void;
  focus?(active: boolean): void;
  sound?(enabled: boolean): void;
  look?(xSign: -1 | 1, ySign: -1 | 1): void;
  graphicsOptions?: readonly (keyof GraphicsSettings)[];
  graphics?(settings: Readonly<Partial<GraphicsSettings>>): void;
}
export type MountGame<State extends Json = Json, Action extends Json = Json, Motion extends Json = Json> = (
  root: HTMLElement,
  game: GameContext<State, Action, Motion>,
) => GameHandlers<State> | void;

/** Optional operator-installed server module. Never executed in a player or from an uploaded build. */
export type RoomRestrictions = {
  groups: Group[];
  members: Record<
    string,
    { group: string; text?: 'off' | 'read' | 'write'; voice?: 'off' | 'listen' | 'speak' }
  >;
};
export type RoomRules = (room: {
  game: string;
  seats(): { host: string; players: string[]; reserved: string[] };
  send(seat: string, data: Json): boolean;
  restrict(access: RoomRestrictions | null): void;
  authoritative(): void;
}) => { receive(seat: string, input: Json): void; close(): void } | undefined;
