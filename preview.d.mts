import type { PlayerGame } from './dist/player.js';
import type { GameFile, GameArchive } from './dist/upload.js';
export function previewFiles(game: PlayerGame, files: GameFile[], cover?: string): Promise<{
  url: string;
  close(): Promise<void>;
}>;
export function preview(game: PlayerGame, bundle: string, cover: string): Promise<string>;
export function renderPlayer(
  game: PlayerGame,
  options?: {
    hosted?: boolean;
    instance?: { id: string; paused: boolean; questions: number; role: 'manage' | 'participate' };
    gameActions?: Record<'reload' | 'page' | 'feedback' | 'text' | 'prompt' | 'sent' | 'closed' | 'limit' |
      'profile' | 'reportGame' | 'reportCreator' | 'reportPrompt' | 'reported' | 'reportSend' |
      'cancel' | 'send' | 'retry', string>;
    assetVersion?: string;
    logo?: string;
    solo?: boolean;
    bundle?: string;
    archive?: GameArchive;
    locale?: 'en' | 'ar';
  },
): Promise<string>;
export function labPlayerURL(input: string | URL): string;
