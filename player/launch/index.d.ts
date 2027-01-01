import type { PlayerGame } from './player.js';
import type { LoadingScene, PlayerOptions } from './game.js';
export type { LoadingOptions, LoadingScene } from './game.js';
/** Every screen but `custom`, in the order in which creators see them. The first one is the default. */
export declare const launchScenes: Exclude<LoadingScene, 'custom'>[];
type Shown = Pick<PlayerGame, 'title' | 'images'> & { player?: PlayerOptions };
export declare function launchScreen(game: Shown, locale: 'en' | 'ar', hosted: boolean, logo?: string): string;
/** Shows a screen in a box of any size. It loads again and again, or stands still at `at`, from 0 to 1. */
export declare function launchPreview(
  host: HTMLElement,
  game: Shown,
  options?: { locale?: 'en' | 'ar'; logo?: string; at?: number },
): { destroy(): void };
