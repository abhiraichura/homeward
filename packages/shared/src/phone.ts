// Phone numbers, so a text or WhatsApp message reaches the person it is meant for.
//
// People type numbers the way they say them: "07700 900123" in Britain, "98765 43210" in India, "0803 123 4567" in Nigeria.
// None of those mean anything to an SMS or WhatsApp provider, which needs the full international form (E.164: "+447700900123").
// A message to a number that was read the wrong way fails without a sound, or worse reaches a stranger, and the person who
// asked for it believes their family has been told. So the app turns what was typed into the international form using the
// traveller's own country, shows the result for them to check, and the server accepts only the international form.
//
// Calling codes are from the ITU E.164 assignments (stable for decades). The list covers the countries the app is most likely to
// meet first; a number that starts with "+" works for any country, listed or not.

/** ISO 3166 country → international calling code. */
export const DIAL_CODES: Record<string, string> = {
  AE: '971', AF: '93', AL: '355', AM: '374', AO: '244', AR: '54', AT: '43', AU: '61', AZ: '994',
  BA: '387', BD: '880', BE: '32', BF: '226', BG: '359', BH: '973', BJ: '229', BO: '591', BR: '55', BW: '267', BY: '375',
  CA: '1', CD: '243', CH: '41', CI: '225', CL: '56', CM: '237', CN: '86', CO: '57', CR: '506', CU: '53', CY: '357', CZ: '420',
  DE: '49', DK: '45', DO: '1', DZ: '213',
  EC: '593', EE: '372', EG: '20', ES: '34', ET: '251',
  FI: '358', FR: '33',
  GB: '44', GE: '995', GH: '233', GR: '30', GT: '502',
  HK: '852', HN: '504', HR: '385', HU: '36',
  ID: '62', IE: '353', IL: '972', IN: '91', IQ: '964', IR: '98', IS: '354', IT: '39',
  JM: '1', JO: '962', JP: '81',
  KE: '254', KG: '996', KH: '855', KR: '82', KW: '965', KZ: '7',
  LA: '856', LB: '961', LK: '94', LT: '370', LU: '352', LV: '371', LY: '218',
  MA: '212', MD: '373', ME: '382', MG: '261', MK: '389', ML: '223', MM: '95', MN: '976', MU: '230', MX: '52', MY: '60', MZ: '258',
  NA: '264', NE: '227', NG: '234', NI: '505', NL: '31', NO: '47', NP: '977', NZ: '64',
  OM: '968',
  PA: '507', PE: '51', PH: '63', PK: '92', PL: '48', PR: '1', PT: '351', PY: '595',
  QA: '974',
  RO: '40', RS: '381', RU: '7', RW: '250',
  SA: '966', SD: '249', SE: '46', SG: '65', SI: '386', SK: '421', SN: '221', SO: '252', SV: '503', SY: '963',
  TG: '228', TH: '66', TJ: '992', TN: '216', TR: '90', TT: '1', TW: '886', TZ: '255',
  UA: '380', UG: '256', US: '1', UY: '598', UZ: '998',
  VE: '58', VN: '84',
  YE: '967',
  ZA: '27', ZM: '260', ZW: '263',
};

export const COUNTRY_NAMES: Record<string, string> = {
  AE: 'United Arab Emirates', AF: 'Afghanistan', AL: 'Albania', AM: 'Armenia', AO: 'Angola', AR: 'Argentina', AT: 'Austria', AU: 'Australia', AZ: 'Azerbaijan',
  BA: 'Bosnia and Herzegovina', BD: 'Bangladesh', BE: 'Belgium', BF: 'Burkina Faso', BG: 'Bulgaria', BH: 'Bahrain', BJ: 'Benin', BO: 'Bolivia', BR: 'Brazil', BW: 'Botswana', BY: 'Belarus',
  CA: 'Canada', CD: 'DR Congo', CH: 'Switzerland', CI: "Côte d'Ivoire", CL: 'Chile', CM: 'Cameroon', CN: 'China', CO: 'Colombia', CR: 'Costa Rica', CU: 'Cuba', CY: 'Cyprus', CZ: 'Czechia',
  DE: 'Germany', DK: 'Denmark', DO: 'Dominican Republic', DZ: 'Algeria',
  EC: 'Ecuador', EE: 'Estonia', EG: 'Egypt', ES: 'Spain', ET: 'Ethiopia',
  FI: 'Finland', FR: 'France',
  GB: 'United Kingdom', GE: 'Georgia', GH: 'Ghana', GR: 'Greece', GT: 'Guatemala',
  HK: 'Hong Kong', HN: 'Honduras', HR: 'Croatia', HU: 'Hungary',
  ID: 'Indonesia', IE: 'Ireland', IL: 'Israel', IN: 'India', IQ: 'Iraq', IR: 'Iran', IS: 'Iceland', IT: 'Italy',
  JM: 'Jamaica', JO: 'Jordan', JP: 'Japan',
  KE: 'Kenya', KG: 'Kyrgyzstan', KH: 'Cambodia', KR: 'South Korea', KW: 'Kuwait', KZ: 'Kazakhstan',
  LA: 'Laos', LB: 'Lebanon', LK: 'Sri Lanka', LT: 'Lithuania', LU: 'Luxembourg', LV: 'Latvia', LY: 'Libya',
  MA: 'Morocco', MD: 'Moldova', ME: 'Montenegro', MG: 'Madagascar', MK: 'North Macedonia', ML: 'Mali', MM: 'Myanmar', MN: 'Mongolia', MU: 'Mauritius', MX: 'Mexico', MY: 'Malaysia', MZ: 'Mozambique',
  NA: 'Namibia', NE: 'Niger', NG: 'Nigeria', NI: 'Nicaragua', NL: 'Netherlands', NO: 'Norway', NP: 'Nepal', NZ: 'New Zealand',
  OM: 'Oman',
  PA: 'Panama', PE: 'Peru', PH: 'Philippines', PK: 'Pakistan', PL: 'Poland', PR: 'Puerto Rico', PT: 'Portugal', PY: 'Paraguay',
  QA: 'Qatar',
  RO: 'Romania', RS: 'Serbia', RU: 'Russia', RW: 'Rwanda',
  SA: 'Saudi Arabia', SD: 'Sudan', SE: 'Sweden', SG: 'Singapore', SI: 'Slovenia', SK: 'Slovakia', SN: 'Senegal', SO: 'Somalia', SV: 'El Salvador', SY: 'Syria',
  TG: 'Togo', TH: 'Thailand', TJ: 'Tajikistan', TN: 'Tunisia', TR: 'Türkiye', TT: 'Trinidad and Tobago', TW: 'Taiwan', TZ: 'Tanzania',
  UA: 'Ukraine', UG: 'Uganda', US: 'United States', UY: 'Uruguay', UZ: 'Uzbekistan',
  VE: 'Venezuela', VN: 'Vietnam',
  YE: 'Yemen',
  ZA: 'South Africa', ZM: 'Zambia', ZW: 'Zimbabwe',
};

export const dialCodeFor = (region: string | null | undefined): string | null => (region ? DIAL_CODES[region.toUpperCase()] ?? null : null);

export type PhoneResult =
  | { ok: true; e164: string; assumedRegion: string | null }
  | { ok: false; reason: 'empty' | 'letters' | 'needs_country' | 'too_short' | 'too_long' };

// Calling codes, longest first, for splitting "+447700900123" into "44" and the rest.
const CODES_BY_LENGTH = [...new Set(Object.values(DIAL_CODES))].sort((a, b) => b.length - a.length);

/**
 * Turns what a person typed into "+<country code><number>".
 *
 * - "+44 7700 900123", "0044 7700 900123" and "+44 (0) 7700 900123" are already international.
 * - Anything else is read as a number from `region` (the traveller's country): the leading "0" that many countries put in front
 *   of local numbers is dropped, and the country code is added. With no region, a local number is refused, because guessing wrong
 *   is worse than asking again.
 */
export function toE164(input: string, region?: string | null): PhoneResult {
  const raw = input.trim();
  if (!raw) return { ok: false, reason: 'empty' };
  if (/[A-Za-z]/.test(raw)) return { ok: false, reason: 'letters' };
  let s = raw.replace(/[\s().\-_/]/g, '');
  // "+44 (0) 7700…": the (0) is the local trunk digit, not part of the number, so it is dropped before the brackets are.
  const international = /^\s*(\+|00)/.test(raw);
  if (international) {
    s = raw.replace(/^\s*(\+|00)/, '').replace(/\(0\)/g, '').replace(/[\s().\-_/]/g, '');
  }
  if (!/^\d+$/.test(s)) return { ok: false, reason: 'letters' };
  let digits = s;
  let assumed: string | null = null;
  if (!international) {
    const code = dialCodeFor(region);
    if (!code) return { ok: false, reason: 'needs_country' };
    assumed = region!.toUpperCase();
    if (code === '1') {
      if (digits.length === 11 && digits.startsWith('1')) digits = digits.slice(1); // "1 202 555 0123"
    } else if (code === '7') {
      if (digits.length === 11 && /^[78]/.test(digits)) digits = digits.slice(1); // Russia and Kazakhstan dial 8 (or 7) first
    } else if (digits.startsWith('0')) {
      digits = digits.replace(/^0+/, ''); // trunk prefix
    }
    digits = code + digits;
  }
  if (digits.length < 8) return { ok: false, reason: 'too_short' };
  if (digits.length > 15) return { ok: false, reason: 'too_long' };
  if (digits.startsWith('0')) return { ok: false, reason: 'needs_country' };
  return { ok: true, e164: `+${digits}`, assumedRegion: assumed };
}

/** "+447700900123" → "+44 7700 900 123": easy to read back and check. For display only. */
export function formatPhone(e164: string): string {
  const d = e164.replace(/\D/g, '');
  const code = CODES_BY_LENGTH.find((c) => d.startsWith(c)) ?? d.slice(0, 2);
  const rest = d.slice(code.length);
  if (rest.length < 7) return `+${code} ${rest}`;
  const head = rest.slice(0, rest.length - 6);
  return `+${code} ${head} ${rest.slice(-6, -3)} ${rest.slice(-3)}`;
}

export const PHONE_PROBLEM: Record<Exclude<PhoneResult, { ok: true }>['reason'], string> = {
  empty: 'Add a phone number.',
  letters: 'A phone number has only digits, spaces and a leading +.',
  needs_country: 'Start the number with + and the country code, like +44 7700 900123.',
  too_short: 'That number looks too short. Check it and try again.',
  too_long: 'That number looks too long. Check it and try again.',
};
