// Internal (server-side) row types. These are richer than the wire types in @homeward/shared.

import type {
  EtaInfo,
  EventType,
  LatLon,
  LegStatus,
  LivePosition,
  Place,
  Severity,
  SharingState,
  TransportMode,
  TripStatus,
} from '@homeward/shared';

export interface FlightSnapshot {
  status: string | null;
  cancelled: boolean;
  diverted: boolean;
  schedDep: string | null;
  schedArr: string | null;
  estDep: string | null;
  estArr: string | null;
  actualDep: string | null;
  actualArr: string | null;
  position: LivePosition | null;
  progress: number | null;
  details: Record<string, string | number | null>;
  source: string;
}

export interface StoredRoute {
  polyline: LatLon[];
  distanceM: number;
  durationSec: number;
  source: 'osrm' | 'estimate';
}

/** Per-leg memory so alerts fire once per episode. */
export interface LegFlags {
  boardingAnnounced?: boolean;
  departAnnounced?: boolean;
  /** thresholds in seconds already announced (3600, 1800, 600) */
  approach?: number[];
  lastEtaEventAt?: number;
  stopped?: boolean;
  stoppedAnnounced?: boolean;
  stoppedAt?: LatLon;
  connectionRiskSlackMin?: number | null;
  connectionMissedAnnounced?: boolean;
  assumedDeparture?: boolean;
  assumedArrival?: boolean;
  cancelledAnnounced?: boolean;
  divertedAnnounced?: boolean;
  /** metres progressed so far along the route (monotonic) */
  alongM?: number;
  /** path length travelled so far, used to calibrate the detour factor when no route is known */
  pathM?: number;
  pathTs?: number;
  pathLat?: number;
  pathLon?: number;
}

export interface LegRow {
  id: string;
  tripId: string;
  idx: number;
  mode: TransportMode;
  carrier: string | null;
  number: string | null;
  from: Place;
  to: Place;
  schedDep: string | null;
  schedArr: string | null;
  estDep: string | null;
  estArr: string | null;
  actualDep: string | null;
  actualArr: string | null;
  status: LegStatus;
  progress: number;
  delayMin: number;
  confidence: number;
  position: LivePosition | null;
  notes: string | null;
  details: Record<string, string | number | null>;
  feedKey: string | null;
  route: StoredRoute | null;
  manualDep: boolean;
  manualArr: boolean;
  announcedEta: string | null;
  announcedDelayMin: number;
  /** Straight-line distance used for progress weights. */
  distM: number;
  flags: LegFlags;
  feed: FlightSnapshot | null;
  feedAt: string | null;
  /** Transient: uncertainty window (ms) computed during evaluation, not persisted. */
  rangeMs?: number;
}

export interface TripFlags {
  lowBatteryAnnounced?: boolean;
  staleAnnounced?: boolean;
  completedAnnounced?: boolean;
  startedAnnounced?: boolean;
  /** Safe-arrival check: when the traveller was asked if they are OK (ms), and whether followers have since been told. */
  checkAskedAt?: number | null;
  checkAlerted?: boolean;
  /** The traveller said they are OK: do not ask again before this time (ms). */
  checkSnoozeUntil?: number | null;
  /** The arrival time the traveller was expected at, fixed when the trip began (so being stuck does not keep moving the goalposts). */
  checkExpectAt?: number | null;
}

export interface TripCore {
  currentLegId: string | null;
  progress: number;
  eta: EtaInfo | null;
  lastSeen: LivePosition | null;
  battery: number | null;
  updatedAt: string;
  flags: TripFlags;
}

export interface TripRow {
  id: string;
  travelerId: string;
  title: string;
  status: TripStatus;
  sharing: SharingState;
  autoStart: boolean;
  consentAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  createdAt: string;
  origin: Place | null;
  destination: Place | null;
  core: TripCore;
  sosActive: boolean;
  /** Safe-arrival check: minutes after the expected arrival to ask the traveller if they are OK. null = off. */
  checkGraceMin: number | null;
  /** Safe-arrival check: a time the traveller chose ("I should be there by 6"). When set it is used instead of the ticket or estimate. */
  expectedBy: string | null;
}

export interface PingRow {
  ts: number;
  lat: number;
  lon: number;
  accuracy: number | null;
  speed: number | null;
  heading: number | null;
  altitude: number | null;
  battery: number | null;
}

export interface NewEvent {
  type: EventType;
  severity: Severity;
  legId: string | null;
  message: string;
  /** epoch ms */
  at: number;
  data: Record<string, unknown>;
}

export interface Traveler {
  name: string;
  callName?: string | null;
  shareStops: boolean;
}

export interface EvalInput {
  now: number;
  trip: TripRow;
  legs: LegRow[];
  /** Recent pings, ascending by ts (the engine uses the tail as its window). */
  pings: PingRow[];
  /** Only pings with ts > this are replayed one by one (so batched/offline pings produce correct transitions). */
  replayAfter: number;
  traveler: Traveler;
  hour12?: boolean | null;
  /** True when the trip has never received a phone ping (schedule/feed only mode). */
  everPinged: boolean;
}

export interface EvalOutput {
  trip: Pick<TripRow, 'status' | 'sharing' | 'endedAt' | 'core'>;
  legs: LegRow[];
  events: NewEvent[];
}
