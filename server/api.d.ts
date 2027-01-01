/** LiveKit runs on the media server. These credentials stay in the trusted room process. */
export interface LiveKitOptions {
  /** Browser-visible WSS address. WS is accepted for loopback only. */
  url: string;
  apiKey: string;
  secret: string;
  /** Optional private address used to retire old channels on mute, kick and leave. */
  serviceUrl?: string;
}

export interface RoomVoice {
  readonly canModerate: boolean;
  issue(room: string, seat: string, revision: number, publish: boolean): Promise<import('onvo-multiplayer').VoiceAccess>;
  retire(name: string, shutdown?: boolean): void;
}

/** Loads the optional livekit-server-sdk only when requested. */
export declare function liveKit(options: LiveKitOptions): Promise<RoomVoice>;

/** One isolated room service per website. Never put apiKey into browser code. */
export interface RoomServerOptions {
  games: readonly string[];
  /** Exact HTTPS origins, or HTTP on loopback for local development. */
  origins: readonly string[];
  /** Optional server-to-server grant endpoint. Omit for local issuance only. */
  apiKey?: string;
  /** Enable voice for this site's rooms with await liveKit(...). */
  voice?: RoomVoice;
  limits?: { rooms?: number; sockets?: number; grants?: number };
}

export interface SiteUser {
  gameId: string;
  /** A stable, private ID from your authenticated session. */
  userId: string;
}

export interface SiteGrantOptions extends SiteUser {
  /** Optional public player label. 1–24 characters. */
  displayName?: string;
  /** 1–7200 seconds, defaults to 3600. Expiry also ends connected seats. */
  ttlSeconds?: number;
}

export interface SiteGrant {
  token: string;
  /** Unix milliseconds. */
  expiresAt: number;
}

export interface RoomServer {
  /** Bind on loopback by default. Terminate TLS at your reverse proxy. */
  listen(port?: number, host?: string): Promise<{ port: number }>;
  issueGrant(input: SiteGrantOptions): SiteGrant;
  /** Invalidate this player's grants and active seats for one game. */
  revokeUser(input: SiteUser): void;
  /** Drain blocks new rooms while current players finish. */
  drain(value?: boolean): void;
  stats(): RoomStats;
  close(): Promise<void>;
}

export declare function createRoomServer(options: RoomServerOptions): RoomServer;

export type RoomStats = {
  sockets: number;
  rooms: number;
  grants: number;
  tickets: number;
  draining: boolean;
};

export interface MultiplayerOptions {
  /** HTTPS address of your room service including /v3. */
  endpoint: string;
  /** A service key shared with the room server. Never an Oblien access token. */
  apiKey: string;
}

export interface MultiplayerService {
  issueGrant(input: SiteGrantOptions): Promise<SiteGrant>;
  revokeUser(input: SiteUser): Promise<void>;
  stats(): Promise<RoomStats>;
  drain(value?: boolean): Promise<void>;
}

/** Server-to-server client. Use createClient from onvo for individual players. */
export declare function createMultiplayer(options: MultiplayerOptions): MultiplayerService;
