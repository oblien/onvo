import type { PublishedPlayerOptions } from './game.js';
import type { GameMode, LinkAction } from './game-options.js';
export type { GameViewport, PlayerLayout, PlayerOptions } from './game.js';
export interface PlayerGame {
  game: string;
  title: string;
  capacity: number;
  /** Playing alone is only offered when this is 1, the default. */
  min_players?: number;
  online: boolean;
  mode?: GameMode;
  link_action?: LinkAction;
  guests?: boolean;
  creator?: string;
  public_rooms?: number | null;
  players_online?: number | null;
  images?: string[];
  pointer_lock?: boolean;
  version?: number;
  sha256?: string;
  page_url?: string;
  player?: PublishedPlayerOptions;
}
export interface PlayerConfig {
  game: PlayerGame;
  /** Browser bundle exposing OnvoGame.mount. Omit on ONVO's own game pages. */
  bundle?: string;
  locale?: 'en' | 'ar';
  solo?: boolean;
  logo?: string;
  endpoint?: string;
  /** A game-specific play grant. Never a creator token. */
  getToken?: () => string | Promise<string>;
  /** Standalone browser clients may lazy-load livekit-client from their own bundle. */
  loadVoice?: () => Promise<unknown>;
}
/** Mount once in a dedicated player document. */
export declare function createPlayer(options: PlayerConfig): { destroy(): void };
