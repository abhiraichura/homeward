// Emergency numbers, so the SOS screen can say exactly who to call where the traveller is.
//
// Source: the Wikipedia "List of emergency telephone numbers" page, read in October 2026, cross-checked against general knowledge.
// A wrong number here is a safety problem, so confirm every row against the country's own authority before launch and re-check yearly.
// Entries were left out when the source and general knowledge disagreed (for example Peru, Ethiopia and Sri Lanka list only what is certain).

export interface EmergencyEntry {
  name: string;
  /** One number for everything (or the main one), when the country has it. */
  general?: string;
  police?: string;
  ambulance?: string;
  fire?: string;
  /** Other numbers that also reach emergency services from a mobile phone. */
  also?: string[];
}

export const EMERGENCY: Record<string, EmergencyEntry> = {
  AE: { name: 'United Arab Emirates', police: '999', ambulance: '998', fire: '997' },
  AR: { name: 'Argentina', general: '911', police: '101', ambulance: '107', fire: '100' },
  AU: { name: 'Australia', general: '000', also: ['112 from a mobile'] },
  BD: { name: 'Bangladesh', general: '999' },
  BR: { name: 'Brazil', police: '190', ambulance: '192', fire: '193' },
  CA: { name: 'Canada', general: '911' },
  CL: { name: 'Chile', police: '133', ambulance: '131', fire: '132' },
  CN: { name: 'China', police: '110', ambulance: '120', fire: '119' },
  CO: { name: 'Colombia', general: '123', also: ['112'] },
  DE: { name: 'Germany', general: '112', police: '110' },
  EG: { name: 'Egypt', police: '122', ambulance: '123', fire: '180' },
  ES: { name: 'Spain', general: '112' },
  FR: { name: 'France', general: '112', police: '17', ambulance: '15', fire: '18' },
  GB: { name: 'United Kingdom', general: '999', also: ['112'] },
  GH: { name: 'Ghana', general: '112', police: '191', ambulance: '193', fire: '192' },
  ID: { name: 'Indonesia', general: '112', police: '110', ambulance: '118', fire: '113' },
  IE: { name: 'Ireland', general: '112', also: ['999'] },
  IN: { name: 'India', general: '112', police: '100', ambulance: '108', fire: '101' },
  IR: { name: 'Iran', police: '110', ambulance: '115', fire: '125' },
  IT: { name: 'Italy', general: '112' },
  JP: { name: 'Japan', police: '110', ambulance: '119', fire: '119' },
  KE: { name: 'Kenya', general: '999', also: ['112'] },
  KR: { name: 'South Korea', police: '112', ambulance: '119', fire: '119' },
  MA: { name: 'Morocco', police: '19', ambulance: '15', fire: '15', also: ['112 from a mobile'] },
  MX: { name: 'Mexico', general: '911' },
  MY: { name: 'Malaysia', general: '999', also: ['112 from a mobile'] },
  NG: { name: 'Nigeria', general: '112' },
  NL: { name: 'Netherlands', general: '112' },
  NP: { name: 'Nepal', police: '100', ambulance: '102', fire: '101' },
  NZ: { name: 'New Zealand', general: '111' },
  PH: { name: 'Philippines', general: '911' },
  PK: { name: 'Pakistan', police: '15', ambulance: '1122', fire: '16', also: ['112 from a mobile'] },
  PL: { name: 'Poland', general: '112', police: '997', ambulance: '999', fire: '998' },
  PT: { name: 'Portugal', general: '112' },
  RU: { name: 'Russia', general: '112', police: '102', ambulance: '103', fire: '101' },
  SA: { name: 'Saudi Arabia', general: '911', police: '999', ambulance: '997', fire: '998' },
  SG: { name: 'Singapore', police: '999', ambulance: '995', fire: '995' },
  TH: { name: 'Thailand', police: '191', ambulance: '1669', fire: '199', also: ['112 from a mobile'] },
  TR: { name: 'Turkey', general: '112' },
  UA: { name: 'Ukraine', general: '112', police: '102', ambulance: '103', fire: '101' },
  US: { name: 'United States', general: '911' },
  VN: { name: 'Vietnam', police: '113', ambulance: '115', fire: '114' },
  ZA: { name: 'South Africa', police: '10111', ambulance: '10177', also: ['112 from a mobile'] },
};

export interface EmergencyLine {
  label: string;
  number: string;
}

/** The numbers to show for a country, most useful first. Empty when the country is not in the list. */
export function emergencyLines(code: string | null | undefined): EmergencyLine[] {
  const e = code ? EMERGENCY[code.toUpperCase()] : undefined;
  if (!e) return [];
  const out: EmergencyLine[] = [];
  const seen = new Set<string>();
  const add = (label: string, number?: string) => {
    if (number && !seen.has(`${label}${number}`)) {
      seen.add(`${label}${number}`);
      out.push({ label, number });
    }
  };
  add('Emergency', e.general);
  add('Police', e.police);
  if (e.ambulance && e.ambulance === e.fire) add('Ambulance and fire', e.ambulance);
  else {
    add('Ambulance', e.ambulance);
    add('Fire', e.fire);
  }
  return out;
}

/** The single number to offer as a one-tap call: the general number, else police. */
export function emergencyDialNumber(code: string | null | undefined): string | null {
  const e = code ? EMERGENCY[code.toUpperCase()] : undefined;
  return e ? e.general ?? e.police ?? e.ambulance ?? null : null;
}

/** Countries in the list, alphabetically, for a chooser. */
export const EMERGENCY_COUNTRIES = Object.entries(EMERGENCY)
  .map(([code, e]) => ({ code, name: e.name }))
  .sort((a, b) => a.name.localeCompare(b.name));
