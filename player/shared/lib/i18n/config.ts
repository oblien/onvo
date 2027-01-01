/**
 * Every language of the website by its own name, in the order of the menu. Each has a folder in `locales`. English comes
 * first and has every text. A new language is a folder and a line here.
 */
export const LANGUAGE_NAMES = {
  en: 'English',
  ar: 'العربية',
  es: 'Español',
  'pt-BR': 'Português',
  fr: 'Français',
  de: 'Deutsch',
  it: 'Italiano',
  nl: 'Nederlands',
  pl: 'Polski',
  cs: 'Čeština',
  sv: 'Svenska',
  hu: 'Magyar',
  el: 'Ελληνικά',
  tr: 'Türkçe',
  ru: 'Русский',
  uk: 'Українська',
  ro: 'Română',
  ja: '日本語',
  ko: '한국어',
  'zh-Hans': '简体中文',
  'zh-Hant': '繁體中文',
  hi: 'हिन्दी',
  bn: 'বাংলা',
  ur: 'اردو',
  fa: 'فارسی',
  id: 'Indonesia',
  ms: 'Melayu',
  vi: 'Tiếng Việt',
  th: 'ไทย',
  fil: 'Filipino',
} as const;
export type Locale = keyof typeof LANGUAGE_NAMES;
export const LOCALES = Object.keys(LANGUAGE_NAMES) as Locale[];

export const DEFAULT_LOCALE: Locale = 'en';
export const LANG_COOKIE = 'onvo_lang';
export const LANGUAGE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * The languages of what is not in `locales`: game pages by their makers, permissions and looks from the server, the legal
 * texts and the docs. Readers of the other languages get the English.
 */
export const WRITTEN = ['en', 'ar'] as const;
export type Written = (typeof WRITTEN)[number];
export const written = (locale: Locale): Written => (locale === 'ar' ? 'ar' : 'en');

export function isLocale(value: unknown): value is Locale {
  return LOCALES.some((locale) => locale === value);
}


/** Languages whose landing page has an address of its own. The others would take the names of members: `/es` is a profile. */
export function landingLocale(segment: string): Locale | null {
  return WRITTEN.find((locale) => locale === segment) ?? null;
}

/** Where the landing page is for somebody who reads this language. Without an address of its own that is `/`, in their language. */
export function landingPath(locale: Locale) {
  return locale !== DEFAULT_LOCALE && landingLocale(locale) ? '/' + locale : '/';
}

export function isLanding(path: string) {
  return path === '/' || landingLocale(path.slice(1)) !== null;
}

const RTL = new Set<string>(['ar', 'fa', 'he', 'ur']);

export function isRtl(locale: Locale) {
  return RTL.has(locale);
}

export function dir(locale: Locale): 'ltr' | 'rtl' {
  return isRtl(locale) ? 'rtl' : 'ltr';
}

/** For dates and numbers. ONVO prints the digits 0 to 9 in every language. */
export function intl(locale: Locale) {
  return locale + '-u-nu-latn';
}

/** Another language in the words of this one: German, ألمانية. */
export function languageName(code: string, locale: Locale) {
  return new Intl.DisplayNames([locale], { type: 'language' }).of(code) ?? code;
}

/** The first of the wanted languages that the website speaks: `pt-PT` finds `pt-BR`, `zh-TW` finds `zh-Hant`. */
export function bestLocale(wanted: readonly string[]): Locale | null {
  for (const tag of wanted) {
    if (isLocale(tag)) return tag;
    let full: Intl.Locale;
    try {
      full = new Intl.Locale(tag).maximize();
    } catch {
      continue;
    }
    const found = LOCALES.find((locale) => {
      const one = new Intl.Locale(locale).maximize();
      return one.language === full.language && one.script === full.script;
    });
    if (found) return found;
  }
  return null;
}
