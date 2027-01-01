/** One isolated room service per website. Never put apiKey into browser code. */
export interface RoomServerOptions {
  games: readonly string[];
  /** Exact HTTPS origins, or HTTP on loopback for local development. */
  origins: readonly string[];
  /** Optional server-to-server grant endpoint. Omit for local issuance only. */
  apiKey?: string;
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
