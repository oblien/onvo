import type { GameLanguages } from 'onvo-multiplayer';
import { written, type Locale } from './i18n/config';

// Keep the raw manifest in the query cache. A language switch must be reversible
// without refetching or changing the snapshot used by the publishing editor.
export function localizeGame<T extends GameLanguages & { title: string }>(game: T, locale: Locale): T {
  const translation = game.translations?.[written(locale)];
  return translation ? { ...game, title: translation.title, description: translation.description } : game;
}
