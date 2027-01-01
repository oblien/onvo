// ISO 3166-1 alpha-2, shared with the hosted player and web via onvo/countries.
// Never synthesize a country from user language, a phone number or a timezone.
export const countryCodes: readonly string[] = Object.freeze(
  'AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW'.split(
    ' ',
  ),
);
const known = new Set(countryCodes);
export function countryCode(value: unknown): string | null {
  if (typeof value !== 'string' || !/^[a-z]{2}$/i.test(value)) return null;
  const code = value.toUpperCase();
  return known.has(code) ? code : null;
}

export function countryFlag(value: unknown): string {
  const code = countryCode(value);
  return code ? String.fromCodePoint(127397 + code.charCodeAt(0), 127397 + code.charCodeAt(1)) : '🌐';
}

const labels = new Map<string, Intl.DisplayNames>();
export function countryName(value: unknown, locale = 'en'): string {
  const code = countryCode(value);
  if (!code) return '';
  try {
    let names = labels.get(locale);
    if (!names) {
      names = new Intl.DisplayNames(locale, { type: 'region' });
      if (labels.size >= 8) labels.clear();
      labels.set(locale, names);
    }
    return names.of(code) || code;
  } catch {
    return code;
  }
}

export function countryOptions(locale = 'en') {
  let collator: Intl.Collator;
  try {
    collator = new Intl.Collator(locale);
  } catch {
    collator = new Intl.Collator('en');
  }
  return countryCodes
    .map((code) => ({ code, name: countryName(code, locale), flag: countryFlag(code) }))
    .sort((a, b) => collator.compare(a.name, b.name));
}

// External restrictions accept only known, unique countries. [] opens the room.
export function countryList(input: unknown): string[] | null {
  if (!Array.isArray(input) || input.length > countryCodes.length) return null;
  const codes = new Set<string>();
  for (const raw of input) {
    const code = countryCode(raw);
    if (!code || codes.has(code)) return null;
    codes.add(code);
  }
  return [...codes].sort();
}
