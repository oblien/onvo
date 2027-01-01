import { COARSE, COARSE_ANYWHERE, REFUSED, REFUSED_ANYWHERE } from './words.js';

// The word filter by itself, without configuration or services, so that the room workers use the same one.
const WORD = '[\\p{L}\\p{M}\\p{N}]';
/** One spelling for everything that reads the same: case, marks of Arabic, punctuation, and l.e.t.t.e.r.s apart. */
function plain(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u00AD\u200B-\u200F\u2060\uFEFF\u0640\u064B-\u0652]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{M}\p{N}@$!]+/gu, ' ')
    .replace(/(?<=(?:^| )\p{L}) (?=\p{L}(?: |$))/gu, '')
    .trim();
}
const letters: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };
/** "n1gg3r" and the like. Numbers of their own stay numbers. */
const spelled = (text: string) => text.replace(/(?<=\p{L})[013457@$!](?=\p{L})/gu, (sign) => letters[sign]!);
const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function matcher(words: string[], anywhere: string[]) {
  const whole = [...new Set(words.map(plain))].map(escape).join('|');
  return new RegExp(`(?<!${WORD})(?:${whole})(?!${WORD})|${anywhere.map((w) => escape(plain(w))).join('|')}`, 'u');
}
const refused = matcher(REFUSED, REFUSED_ANYWHERE);
const coarse = matcher(COARSE, COARSE_ANYWHERE);
const hits = (test: RegExp, text: string) => test.test(text) || test.test(spelled(text));

/** Whether a text may not be posted anywhere, whoever wants to read it. */
export const isRefused = (text: string | null | undefined) => !!text && hits(refused, plain(text));
/** Coarse language. People who keep their filter on receive it blurred. */
export const isCoarse = (text: string) => hits(coarse, plain(text));
