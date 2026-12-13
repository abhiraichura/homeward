// Enumerations and static metadata shared by server, app and watcher page.

export const TRANSPORT_MODES = ['flight', 'train', 'bus', 'car', 'taxi', 'motorbike', 'bicycle', 'ferry', 'walk', 'other'] as const;
export type TransportMode = (typeof TRANSPORT_MODES)[number];

/** Modes that follow roads, so a driving route and drive-time estimate make sense. */
export const ROAD_MODES: readonly TransportMode[] = ['car', 'bus', 'taxi', 'motorbike'];
/** Modes where the person decides when to go: no timetable, so no ticket times are needed. */
export const FREEFORM_MODES: readonly TransportMode[] = ['car', 'taxi', 'motorbike', 'bicycle', 'walk'];

/** Trip lifecycle. Sharing (on/paused/ended) is tracked separately. */
export const TRIP_STATUSES = ['planned', 'active', 'completed', 'cancelled'] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];

export const SHARING_STATES = ['on', 'paused', 'ended'] as const;
export type SharingState = (typeof SHARING_STATES)[number];

export const LEG_STATUSES = ['scheduled', 'boarding', 'moving', 'arrived', 'cancelled', 'skipped'] as const;
export type LegStatus = (typeof LEG_STATUSES)[number];

/**
 * How much a watcher wants to hear. `arrival`, `key` and `all` each include the one before. `alerts` is different: it is for
 * people who worry less than they are told to, and is only told when something is wrong. It changes what they are *notified*
 * about, not what they can see when they open the trip.
 */
export const DETAIL_LEVELS = ['alerts', 'arrival', 'key', 'all'] as const;
export type DetailLevel = (typeof DETAIL_LEVELS)[number];

export const SEVERITIES = ['info', 'notice', 'warning', 'urgent'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const EVENT_TYPES = [
  'trip_started',
  'leg_boarding',
  'leg_departed',
  'leg_arrived',
  'trip_completed',
  'trip_cancelled',
  'eta_changed',
  'delayed',
  'approaching',
  'stopped',
  'resumed',
  'connection_risk',
  'connection_missed',
  'diverted',
  'leg_cancelled',
  'stale',
  'low_battery',
  'sharing_paused',
  'sharing_resumed',
  'note',
  'sos',
  'sos_resolved',
  'check_in',
  'overdue',
  'check_ok',
] as const;

/** How long after the expected arrival Homeward asks the traveller if they are OK (minutes). Off by default. */
export const CHECK_GRACE_OPTIONS = [30, 60, 120] as const;
/** How long the traveller has to answer before the people following are told (minutes). */
export const CHECK_WAIT_MIN = 15;
export type EventType = (typeof EVENT_TYPES)[number];

export const DIET_PREFS = ['vegetarian', 'vegan', 'halal', 'kosher', 'gluten_free', 'lactose_free'] as const;
export type DietPref = (typeof DIET_PREFS)[number];

export const PLACE_KINDS = ['food', 'cafe', 'fuel', 'toilet', 'rest', 'sight', 'lodging', 'pharmacy', 'transport', 'other'] as const;
export type PlaceKind = (typeof PLACE_KINDS)[number];

export const CONTACT_KINDS = ['sms', 'whatsapp', 'email'] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

export const BATTERY_MODES = ['high', 'balanced', 'saver'] as const;
export type BatteryMode = (typeof BATTERY_MODES)[number];

// ---------------------------------------------------------------------------
// Display metadata
// ---------------------------------------------------------------------------

export interface ModeMeta {
  label: string;
  /** Ionicons glyph name (used by the app). */
  icon: string;
  /** "is flying", "is on the train" */
  verb: string;
  /** "flight", "train", "drive" */
  noun: string;
}

export const MODE_META: Record<TransportMode, ModeMeta> = {
  flight: { label: 'Flight', icon: 'airplane', verb: 'flying', noun: 'flight' },
  train: { label: 'Train', icon: 'train', verb: 'on the train', noun: 'train' },
  bus: { label: 'Bus', icon: 'bus', verb: 'on the bus', noun: 'bus' },
  car: { label: 'Car', icon: 'car', verb: 'driving', noun: 'drive' },
  taxi: { label: 'Taxi or minibus', icon: 'car-sport', verb: 'travelling', noun: 'ride' },
  motorbike: { label: 'Motorbike', icon: 'speedometer', verb: 'riding', noun: 'ride' },
  bicycle: { label: 'Bicycle', icon: 'bicycle', verb: 'cycling', noun: 'ride' },
  ferry: { label: 'Ferry', icon: 'boat', verb: 'on the ferry', noun: 'ferry' },
  walk: { label: 'Walk', icon: 'walk', verb: 'walking', noun: 'walk' },
  other: { label: 'Other', icon: 'navigate', verb: 'travelling', noun: 'journey' },
};

export interface EventMeta {
  /** Lowest watcher detail level that receives a push for this event. */
  level: Exclude<DetailLevel, 'alerts'>;
  severity: Severity;
  icon: string;
  label: string;
}

export const EVENT_META: Record<EventType, EventMeta> = {
  trip_started: { level: 'key', severity: 'info', icon: 'play-circle', label: 'Trip started' },
  leg_boarding: { level: 'all', severity: 'info', icon: 'enter', label: 'Boarding' },
  leg_departed: { level: 'key', severity: 'info', icon: 'exit', label: 'Departed' },
  leg_arrived: { level: 'key', severity: 'notice', icon: 'flag', label: 'Arrived' },
  trip_completed: { level: 'arrival', severity: 'notice', icon: 'home', label: 'Trip complete' },
  trip_cancelled: { level: 'arrival', severity: 'warning', icon: 'close-circle', label: 'Trip cancelled' },
  eta_changed: { level: 'key', severity: 'notice', icon: 'time', label: 'Arrival time changed' },
  delayed: { level: 'key', severity: 'warning', icon: 'alert-circle', label: 'Delay' },
  approaching: { level: 'key', severity: 'info', icon: 'navigate-circle', label: 'Getting close' },
  stopped: { level: 'all', severity: 'info', icon: 'pause-circle', label: 'Stopped' },
  resumed: { level: 'all', severity: 'info', icon: 'play-circle', label: 'Moving again' },
  connection_risk: { level: 'key', severity: 'warning', icon: 'git-merge', label: 'Connection at risk' },
  connection_missed: { level: 'arrival', severity: 'urgent', icon: 'warning', label: 'Connection missed' },
  diverted: { level: 'arrival', severity: 'urgent', icon: 'swap-horizontal', label: 'Diverted' },
  leg_cancelled: { level: 'arrival', severity: 'urgent', icon: 'close-circle', label: 'Leg cancelled' },
  stale: { level: 'key', severity: 'warning', icon: 'cellular', label: 'No recent update' },
  low_battery: { level: 'key', severity: 'warning', icon: 'battery-dead', label: 'Low battery' },
  sharing_paused: { level: 'key', severity: 'notice', icon: 'pause', label: 'Sharing paused' },
  sharing_resumed: { level: 'key', severity: 'notice', icon: 'play', label: 'Sharing resumed' },
  note: { level: 'arrival', severity: 'info', icon: 'chatbubble', label: 'Message' },
  sos: { level: 'arrival', severity: 'urgent', icon: 'warning', label: 'SOS' },
  sos_resolved: { level: 'arrival', severity: 'notice', icon: 'checkmark-circle', label: 'SOS cleared' },
  // check_in is only ever shown to the traveller; overdue and check_ok go to everyone following
  check_in: { level: 'arrival', severity: 'warning', icon: 'help-circle', label: 'Are you OK?' },
  overdue: { level: 'arrival', severity: 'urgent', icon: 'alert-circle', label: 'Not arrived' },
  check_ok: { level: 'arrival', severity: 'notice', icon: 'checkmark-circle', label: 'Says they are OK' },
};

/** What counts as "something is wrong" for a person who asked to hear only that. Arrival, boarding and battery are left out on purpose. */
export const ALERT_EVENTS: readonly EventType[] = [
  'delayed', 'connection_risk', 'connection_missed', 'diverted', 'leg_cancelled', 'trip_cancelled', 'stale', 'sos', 'sos_resolved', 'overdue', 'check_ok',
];

const LEVEL_RANK: Record<Exclude<DetailLevel, 'alerts'>, number> = { arrival: 0, key: 1, all: 2 };

/** The level that decides what a person may *see*. Someone who asked to be told only about problems can still open the trip like a "key updates" follower. */
export const visibleLevel = (level: DetailLevel): Exclude<DetailLevel, 'alerts'> => (level === 'alerts' ? 'key' : level);

/** True when a watcher with `watcherLevel` should be *notified* about an event type. Use `visibleLevel` first to decide what they may see. */
export function levelIncludes(watcherLevel: DetailLevel, eventType: EventType): boolean {
  if (watcherLevel === 'alerts') return ALERT_EVENTS.includes(eventType);
  return LEVEL_RANK[watcherLevel] >= LEVEL_RANK[EVENT_META[eventType].level];
}

export const DEFAULT_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const DEFAULT_TILE_ATTRIBUTION = '&copy; OpenStreetMap contributors';
