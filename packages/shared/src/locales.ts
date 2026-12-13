// Languages the question a stranger receives can be shown in. Only the language list lives here, so the app stays small:
// the sentences are in consentText.ts, which only the server loads.

export const LOCALES = [
  { code: 'en', name: 'English', dir: 'ltr' },
  { code: 'es', name: 'Español', dir: 'ltr' },
  { code: 'pt', name: 'Português', dir: 'ltr' },
  { code: 'fr', name: 'Français', dir: 'ltr' },
  { code: 'de', name: 'Deutsch', dir: 'ltr' },
  { code: 'hi', name: 'हिन्दी', dir: 'ltr' },
  { code: 'bn', name: 'বাংলা', dir: 'ltr' },
  { code: 'ar', name: 'العربية', dir: 'rtl' },
  { code: 'id', name: 'Bahasa Indonesia', dir: 'ltr' },
  { code: 'tr', name: 'Türkçe', dir: 'ltr' },
  { code: 'ru', name: 'Русский', dir: 'ltr' },
  { code: 'zh', name: '中文（简体）', dir: 'ltr' },
  { code: 'sw', name: 'Kiswahili', dir: 'ltr' },
] as const;

export type LocaleCode = (typeof LOCALES)[number]['code'];
export const LOCALE_CODES = LOCALES.map((l) => l.code) as unknown as readonly [LocaleCode, ...LocaleCode[]];
export const DEFAULT_LOCALE: LocaleCode = 'en';

export const isLocale = (v: unknown): v is LocaleCode => typeof v === 'string' && (LOCALE_CODES as readonly string[]).includes(v);
export const localeName = (code: LocaleCode): string => LOCALES.find((l) => l.code === code)?.name ?? 'English';
export const localeDir = (code: LocaleCode): 'ltr' | 'rtl' => LOCALES.find((l) => l.code === code)?.dir ?? 'ltr';

/**
 * The languages an owner has switched on, from a setting like "en,es,ar". Not set (or blank) means all of them. English is always on, since
 * it is what everyone falls back to. A setting with no recognised language means English only, so a typo never switches everything on.
 */
export function parseLanguageList(raw: string | null | undefined): LocaleCode[] {
  if (raw == null || raw.trim() === '') return LOCALES.map((l) => l.code);
  const wanted = raw.split(/[\s,;]+/).map((s) => s.trim().toLowerCase());
  return LOCALES.map((l) => l.code).filter((c) => c === 'en' || wanted.includes(c));
}

/** The best match for a browser's Accept-Language header ("fr-CA,fr;q=0.9,en;q=0.8"), or null when none of the allowed languages is listed. */
export function pickLocale(header: string | null | undefined, allowed: readonly LocaleCode[] = LOCALE_CODES): LocaleCode | null {
  if (!header) return null;
  const wanted = header
    .split(',')
    .slice(0, 12)
    .map((part, i) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = Number(params.map((p) => p.trim()).find((p) => p.startsWith('q='))?.slice(2) ?? '1');
      return { primary: tag.trim().toLowerCase().split('-')[0] ?? '', q: Number.isFinite(q) ? q : 0, i };
    })
    .filter((w) => w.q > 0 && w.primary)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  for (const w of wanted) {
    const code = w.primary === 'in' ? 'id' : w.primary; // older Android reports Indonesian as "in"
    if (isLocale(code) && allowed.includes(code)) return code;
  }
  return null;
}

// Country calling codes where one of our languages is by far the most likely one to be read. Left out on purpose: places where several
// are common (India, Switzerland, Belgium, Canada, Kenya, Nigeria...). There the traveller chooses, and the default stays English.
const DIAL_LOCALE: Array<[string, LocaleCode]> = [
  ['34', 'es'], ['52', 'es'], ['54', 'es'], ['56', 'es'], ['57', 'es'], ['51', 'es'], ['58', 'es'], ['593', 'es'], ['502', 'es'],
  ['55', 'pt'], ['351', 'pt'], ['33', 'fr'], ['49', 'de'], ['43', 'de'], ['880', 'bn'], ['62', 'id'], ['90', 'tr'], ['7', 'ru'], ['86', 'zh'],
  ['966', 'ar'], ['971', 'ar'], ['20', 'ar'], ['212', 'ar'], ['213', 'ar'], ['216', 'ar'], ['962', 'ar'], ['964', 'ar'], ['965', 'ar'], ['968', 'ar'], ['973', 'ar'], ['974', 'ar'],
];

/** A guess at the language for a full international number ("+34 600 000 000"), or null when there is no clear one. Only a suggestion. */
export function suggestLocale(e164: string | null | undefined): LocaleCode | null {
  const digits = (e164 ?? '').replace(/[^\d+]/g, '');
  if (!digits.startsWith('+')) return null;
  const n = digits.slice(1);
  let best: [string, LocaleCode] | null = null;
  for (const entry of DIAL_LOCALE) if (n.startsWith(entry[0]) && (!best || entry[0].length > best[0].length)) best = entry;
  return best ? best[1] : null;
}
