// Draft legs: what the trip wizard edits before they become API input.

import { distanceM, localDate, type FlightInfo, type ImportSuggestion, type LegInput, type Place, type TransportMode } from '@homeward/shared';

export interface LegDraft {
  key: string;
  mode: TransportMode;
  carrier: string;
  number: string;
  from: Place | null;
  to: Place | null;
  schedDep: string | null;
  schedArr: string | null;
  notes: string;
  feedKey: string | null;
  details: Record<string, string | number | null> | null;
}

export type LegErrors = Partial<Record<'from' | 'to' | 'schedDep' | 'schedArr' | 'number', string>>;

let counter = 0;
export const newKey = () => `leg${Date.now().toString(36)}${(counter++).toString(36)}`;

export function emptyLeg(mode: TransportMode = 'car', prev?: LegDraft | null): LegDraft {
  const dep = prev?.schedArr ? new Date(Date.parse(prev.schedArr) + 60 * 60_000).toISOString() : null;
  return {
    key: newKey(), mode, carrier: '', number: '', from: prev?.to ?? null, to: null,
    schedDep: dep, schedArr: null, notes: '', feedKey: null, details: null,
  };
}

/** Modes that run to a timetable: the ticket's times are the only way to estimate arrival. */
export const SCHEDULED_MODES: TransportMode[] = ['flight', 'train', 'bus', 'ferry'];

export function validateLeg(l: LegDraft, prev?: LegDraft | null): LegErrors {
  const e: LegErrors = {};
  if (!l.from) e.from = 'Choose where this leg starts';
  if (!l.to) e.to = 'Choose where this leg ends';
  if (l.from && l.to && distanceM(l.from.lat, l.from.lon, l.to.lat, l.to.lon) < 100) e.to = 'Start and end are the same place';
  if (SCHEDULED_MODES.includes(l.mode)) {
    if (!l.schedDep) e.schedDep = 'Add the departure time from your ticket';
    if (!l.schedArr) e.schedArr = 'Add the arrival time from your ticket';
  }
  if (l.schedDep && l.schedArr && Date.parse(l.schedArr) <= Date.parse(l.schedDep)) e.schedArr = 'Arrival must be after departure';
  if (l.schedDep && prev?.schedArr && Date.parse(l.schedDep) < Date.parse(prev.schedArr)) e.schedDep = 'This leaves before the previous leg arrives';
  if (l.number && !/^[A-Za-z0-9 -]{1,16}$/.test(l.number)) e.number = 'Letters and numbers only';
  return e;
}

export function validateLegs(legs: LegDraft[]): Array<LegErrors> {
  return legs.map((l, i) => validateLeg(l, legs[i - 1]));
}

export const hasErrors = (all: LegErrors[]) => all.some((e) => Object.keys(e).length > 0);

export function draftToInput(l: LegDraft): LegInput {
  return {
    mode: l.mode,
    carrier: l.carrier.trim() || null,
    number: l.number.replace(/\s+/g, '').toUpperCase() || null,
    from: l.from!,
    to: l.to!,
    schedDep: l.schedDep,
    schedArr: l.schedArr,
    notes: l.notes.trim() || null,
    feedKey: l.feedKey,
    details: l.details,
  };
}

export function draftsFromImport(s: ImportSuggestion): LegDraft[] {
  return s.legs.map((x) => ({
    key: newKey(), mode: x.mode, carrier: x.carrier ?? '', number: x.number ?? '', from: x.from, to: x.to,
    schedDep: x.schedDep, schedArr: x.schedArr, notes: x.note ?? '', feedKey: null, details: null,
  }));
}

export function applyFlight(l: LegDraft, f: FlightInfo): LegDraft {
  return {
    ...l,
    mode: 'flight',
    carrier: f.carrier ?? l.carrier,
    number: f.number,
    from: f.from,
    to: f.to,
    schedDep: f.schedDep ?? f.estDep ?? l.schedDep,
    schedArr: f.schedArr ?? f.estArr ?? l.schedArr,
    feedKey: f.feedKey,
    details: Object.keys(f.details ?? {}).length ? f.details : l.details,
  };
}

/** YYYY-MM-DD of the departure, in the departure place's zone. */
export const flightDate = (iso: string | null, tz?: string | null) => (iso ? localDate(iso, tz) : null);

/** A readable one-line title for a draft trip. */
export function suggestTitle(legs: LegDraft[]): string {
  const first = legs[0]?.from;
  const last = legs[legs.length - 1]?.to;
  const short = (n: string) => n.replace(/ (International |Intl\.? )?Airport$/i, '').replace(/,.*$/, '');
  if (!first || !last) return 'My trip';
  return `${short(first.name)} to ${short(last.name)}`;
}
