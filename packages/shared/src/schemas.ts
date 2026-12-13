// Request validation. Used by the server to validate input and by clients for typing.

import { z } from 'zod';
import { BATTERY_MODES, CONTACT_KINDS, DETAIL_LEVELS, DIET_PREFS, TRANSPORT_MODES } from './enums';
import { LOCALE_CODES } from './locales';

const isoDate = z.string().refine((s) => !Number.isNaN(Date.parse(s)), 'Invalid date').transform((s) => new Date(s).toISOString());
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm');

export const EmailSchema = z.string().trim().toLowerCase().email().max(254);
export const PasswordSchema = z.string().min(8, 'At least 8 characters').max(200);
export const NameSchema = z.string().trim().min(1).max(60);

export const SignupSchema = z.object({
  email: EmailSchema,
  password: PasswordSchema,
  name: NameSchema,
  /** The person confirms they are at least 16 years old (see privacy policy). */
  ageConfirmed: z.literal(true, { error: 'You must confirm you are 16 or older' }),
  timezone: z.string().max(64).nullish(),
});
export type SignupBody = z.infer<typeof SignupSchema>;

export const LoginSchema = z.object({ email: EmailSchema, password: z.string().min(1).max(200) });
export type LoginBody = z.infer<typeof LoginSchema>;

export const RefreshSchema = z.object({ refreshToken: z.string().min(10).max(500) });
export type RefreshBody = z.infer<typeof RefreshSchema>;

export const ForgotSchema = z.object({ email: EmailSchema });
export const ResetSchema = z.object({
  email: EmailSchema,
  code: z.string().regex(/^\d{6}$/, 'Enter the 6 digit code'),
  newPassword: PasswordSchema,
});

export const PrefsSchema = z.object({
  diet: z.array(z.enum(DIET_PREFS)).max(DIET_PREFS.length),
  hour12: z.boolean().nullable(),
  units: z.enum(['metric', 'imperial']),
  battery: z.enum(BATTERY_MODES),
  timezone: z.string().max(64).nullable(),
  quietHours: z.object({ from: hhmm, to: hhmm }).nullable(),
  shareStops: z.boolean(),
  callName: z.string().trim().max(30).nullable(),
});

export const UpdateMeSchema = z.object({
  name: NameSchema.optional(),
  phone: z
    .string()
    .trim()
    .regex(/^\+?[0-9 ()\-]{6,20}$/, 'Enter a valid phone number')
    .nullable()
    .optional(),
  prefs: PrefsSchema.partial().optional(),
});
export type UpdateMeBody = z.infer<typeof UpdateMeSchema>;

export const ChangePasswordSchema = z.object({ currentPassword: z.string().min(1), newPassword: PasswordSchema });
export const DeleteAccountSchema = z.object({ password: z.string().min(1), code: z.string().trim().max(24).optional() });

const CodeField = z.string().trim().min(6, 'Enter the code').max(24);
export const TwoFactorLoginSchema = z.object({ challenge: z.string().min(10).max(2000), code: CodeField });
export const PasswordOnlySchema = z.object({ password: z.string().min(1).max(200) });
export const CodeSchema = z.object({ code: CodeField });
export const PasswordAndCodeSchema = z.object({ password: z.string().min(1).max(200), code: CodeField });
export const EmailVerifySchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit code') });

export const RegisterDeviceSchema = z.object({
  platform: z.enum(['ios', 'android', 'web']),
  kind: z.enum(['expo', 'webpush']),
  /** Expo push token, or a JSON-encoded PushSubscription for web push. */
  token: z.string().min(10).max(4000),
});
export type RegisterDeviceBody = z.infer<typeof RegisterDeviceSchema>;

export const CircleCreateSchema = z.object({ name: z.string().trim().min(1).max(60) });
export const CircleUpdateSchema = z.object({ name: z.string().trim().min(1).max(60) });
export const CircleJoinSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{6,12}$/, 'Invite codes are 6 to 12 letters and numbers'),
});

// ---------------------------------------------------------------------- places

export const PlaceSchema = z.object({
  name: z.string().trim().min(1).max(200),
  address: z.string().max(300).nullish(),
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  tz: z.string().max(64).nullish(),
  iata: z.string().max(4).nullish(),
});

// ----------------------------------------------------------------------- trips

export const LegInputSchema = z.object({
  mode: z.enum(TRANSPORT_MODES),
  carrier: z.string().trim().max(80).nullish(),
  number: z.string().trim().max(16).nullish(),
  from: PlaceSchema,
  to: PlaceSchema,
  schedDep: isoDate.nullish(),
  schedArr: isoDate.nullish(),
  notes: z.string().max(500).nullish(),
  /** Provider key from the flight lookup (enables live polling). */
  feedKey: z.string().max(200).nullish(),
  details: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).nullish(),
});
export type LegInput = z.infer<typeof LegInputSchema>;

export const WatcherInputSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('member'),
    userId: z.string().min(1).max(64),
    detail: z.enum(DETAIL_LEVELS).default('key'),
  }),
  z.object({
    kind: z.literal('link'),
    label: z.string().trim().min(1).max(60),
    contactKind: z.enum(CONTACT_KINDS).nullish(),
    contact: z.string().trim().max(254).nullish(),
    detail: z.enum(DETAIL_LEVELS).default('key'),
    quiet: z.object({ from: hhmm, to: hhmm }).nullish(),
    /** The language the question is asked in. Only used for people who are texted, WhatsApped or emailed. */
    lang: z.enum(LOCALE_CODES).nullish(),
  }),
]);
export type WatcherInput = z.infer<typeof WatcherInputSchema>;

export const UpdateWatcherSchema = z.object({
  detail: z.enum(DETAIL_LEVELS).optional(),
  quiet: z.object({ from: hhmm, to: hhmm }).nullable().optional(),
  label: z.string().trim().min(1).max(60).optional(),
  lang: z.enum(LOCALE_CODES).nullable().optional(),
});

export const CreateTripSchema = z.object({
  title: z.string().trim().max(80).nullish(),
  legs: z.array(LegInputSchema).min(1).max(10),
  watchers: z.array(WatcherInputSchema).max(25).default([]),
  /** Begin tracking when the first leg is about to depart. */
  autoStart: z.boolean().default(false),
  /** Begin tracking immediately. */
  startNow: z.boolean().default(false),
  /** The traveller has confirmed who may follow this trip. */
  consent: z.literal(true, { error: 'Please confirm who can follow this trip' }),
  /** Ask "are you OK?" this many minutes after the expected arrival; tell followers if there is no answer. Empty means off. */
  checkGraceMin: z.union([z.literal(30), z.literal(60), z.literal(120)]).nullish(),
});
export type CreateTripBody = z.infer<typeof CreateTripSchema>;

export const UpdateTripSchema = z.object({
  title: z.string().trim().max(80).optional(),
  autoStart: z.boolean().optional(),
  checkGraceMin: z.union([z.literal(30), z.literal(60), z.literal(120)]).nullable().optional(),
  /** "I should be there by": the moment the safe-arrival check counts from. Empty goes back to the ticket time or first estimate. */
  expectedBy: isoDate.nullable().optional(),
});

/** "I'm OK": ask me again after this many minutes if I have still not arrived. */
export const CheckInSchema = z.object({
  againInMin: z.union([z.literal(30), z.literal(60), z.literal(120)]).default(60),
});

export const UpdateLegSchema = LegInputSchema.partial();

export const PingSchema = z.object({
  lat: z.number().min(-90).max(90),
  lon: z.number().min(-180).max(180),
  accuracy: z.number().min(0).max(100000).nullish(),
  speed: z.number().min(-1).max(400).nullish(),
  heading: z.number().min(-1).max(360).nullish(),
  altitude: z.number().min(-1000).max(100000).nullish(),
  battery: z.number().min(0).max(1).nullish(),
  /** Epoch milliseconds when the fix was taken on the device. */
  ts: z.number().int().positive(),
});
export type PingInput = z.infer<typeof PingSchema>;

export const PingBatchSchema = z.object({ pings: z.array(PingSchema).min(1).max(200) });
export type PingBatchBody = z.infer<typeof PingBatchSchema>;

export const SosSchema = z.object({
  lat: z.number().min(-90).max(90).nullish(),
  lon: z.number().min(-180).max(180).nullish(),
  message: z.string().trim().max(300).nullish(),
});
export const NoteSchema = z.object({ text: z.string().trim().min(1).max(280) });

export const GeoSearchQuerySchema = z.object({
  q: z.string().trim().min(2).max(120),
  lat: z.coerce.number().min(-90).max(90).optional(),
  lon: z.coerce.number().min(-180).max(180).optional(),
  airports: z.enum(['1', '0']).optional(),
});

export const FlightLookupQuerySchema = z.object({
  number: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{2,3}\s?\d{1,4}[A-Z]?$/, 'Enter a flight number like BA117'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD'),
});

export const RoutePreviewQuerySchema = z.object({
  mode: z.enum(TRANSPORT_MODES),
  fromLat: z.coerce.number().min(-90).max(90),
  fromLon: z.coerce.number().min(-180).max(180),
  toLat: z.coerce.number().min(-90).max(90),
  toLon: z.coerce.number().min(-180).max(180),
});

export const DiscoverQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lon: z.coerce.number().min(-180).max(180),
  radius: z.coerce.number().int().min(200).max(25000).default(3000),
  kinds: z.string().max(100).optional(),
  label: z.string().max(100).optional(),
});

export const ImportTextSchema = z.object({
  text: z.string().min(10).max(30000),
  /** ISO date used when the text only has "21 Oct" style dates. */
  defaultYear: z.number().int().min(2000).max(2100).optional(),
});
