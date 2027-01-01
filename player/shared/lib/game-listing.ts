import type { GameLanguages } from 'onvo-multiplayer';
import { gameOptions, type Category, type GameLocale } from 'onvo-multiplayer/game-options';

// The standalone player also accepts browser locales outside the site's menu.
export function gameLocale(locale: string): GameLocale {
  return gameOptions.locales.find((code) => code === locale) ?? gameOptions.locales[0];
}

export function isGameCategory(value: string): value is Category {
  return gameOptions.categories.some((category) => category === value);
}

// Keep the raw manifest in the query cache. A language switch must be reversible
// without refetching or changing the snapshot used by the publishing editor.
export function localizeGame<T extends GameLanguages & { title: string }>(game: T, locale: string): T {
  const translation = game.translations?.[gameLocale(locale)];
  return translation ? { ...game, title: translation.title, description: translation.description } : game;
}
