import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { distanceM, FREEFORM_MODES, MODE_META, readableOn, TRANSPORT_MODES, zonedParts, zonedToIso, type TransportMode } from '@homeward/shared';
import { errorMessage, getApi } from '@/lib/api';
import { useFmt } from '@/lib/format';
import { applyFlight, flightDate, type LegDraft, type LegErrors } from '@/lib/legs';
import { MODE_COLOR, radius, usePalette } from '@/theme';
import { DateTimeField } from './DateTimeField';
import { PlacePicker } from './PlacePicker';
import { Banner, Button, Card, Input, Text } from './ui';

const NUMBER_LABEL: Partial<Record<TransportMode, string>> = {
  flight: 'Flight number',
  train: 'Train number (optional)',
  bus: 'Route or service (optional)',
  ferry: 'Sailing (optional)',
};

export interface LegEditorProps {
  draft: LegDraft;
  index: number;
  count: number;
  errors: LegErrors;
  onChange: (next: LegDraft) => void;
  onRemove?: () => void;
  onMove?: (dir: -1 | 1) => void;
}

export function LegEditor({ draft, index, count, errors, onChange, onRemove, onMove }: LegEditorProps) {
  const p = usePalette();
  const set = (patch: Partial<LegDraft>) => onChange({ ...draft, ...patch });
  const [lookupDate, setLookupDate] = useState<string | null>(draft.schedDep);
  const [lookup, setLookup] = useState<{ busy: boolean; ok?: string; warn?: string }>({ busy: false });
  const isFlight = draft.mode === 'flight';

  const changeMode = (mode: TransportMode) => {
    if (mode === draft.mode) return;
    set({ mode, feedKey: mode === 'flight' ? draft.feedKey : null, details: mode === 'flight' ? draft.details : null });
  };

  const doLookup = async () => {
    const number = draft.number.replace(/\s+/g, '').toUpperCase();
    const date = flightDate(lookupDate ?? draft.schedDep, draft.from?.tz);
    if (!/^[A-Z0-9]{2,3}\d{1,4}[A-Z]?$/.test(number)) return setLookup({ busy: false, warn: 'Enter a flight number like BA117.' });
    if (!date) return setLookup({ busy: false, warn: 'Choose the departure date first.' });
    setLookup({ busy: true });
    try {
      const r = await getApi().lookupFlight(number, date);
      if (!r.flight) return setLookup({ busy: false, warn: r.note ?? 'No flight found. You can enter the details yourself.' });
      onChange(applyFlight(draft, r.flight));
      setLookup({ busy: false, ok: `Found ${r.flight.number}: ${r.flight.from.iata ?? r.flight.from.name} to ${r.flight.to.iata ?? r.flight.to.name}. Check the times below.` });
    } catch (e) {
      setLookup({ busy: false, warn: errorMessage(e, 'Flight lookup is unavailable right now. You can enter the details yourself.') });
    }
  };

  return (
    <Card style={{ gap: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: MODE_COLOR[draft.mode], alignItems: 'center', justifyContent: 'center' }}>
          <Text variant="small" style={{ color: readableOn(MODE_COLOR[draft.mode]), fontWeight: '800' }}>
            {index + 1}
          </Text>
        </View>
        <Text variant="h3" style={{ flex: 1 }}>
          {count > 1 ? `Leg ${index + 1}` : 'Your journey'}
        </Text>
        {onMove && index > 0 ? (
          <Pressable onPress={() => onMove(-1)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Move leg earlier">
            <Icon name="arrow-up" size={20} color={p.muted} />
          </Pressable>
        ) : null}
        {onMove && index < count - 1 ? (
          <Pressable onPress={() => onMove(1)} hitSlop={8} accessibilityRole="button" accessibilityLabel="Move leg later">
            <Icon name="arrow-down" size={20} color={p.muted} />
          </Pressable>
        ) : null}
        {onRemove && count > 1 ? (
          <Pressable onPress={onRemove} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove leg ${index + 1}`}>
            <Icon name="trash-outline" size={20} color={p.danger} />
          </Pressable>
        ) : null}
      </View>

      {/* A wrapping grid, not a sideways scroller: with ten kinds of transport the last ones would be out of sight. */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole="tablist">
        {TRANSPORT_MODES.map((m) => {
          const on = draft.mode === m;
          return (
            <Pressable
              key={m}
              onPress={() => changeMode(m)}
              accessibilityRole="tab"
              aria-selected={on}
              accessibilityLabel={MODE_META[m].label}
              style={{ alignItems: 'center', gap: 4, flexGrow: 1, flexBasis: 64, minWidth: 64, paddingVertical: 10, paddingHorizontal: 4, borderRadius: radius.md, borderWidth: 1.5, borderColor: on ? MODE_COLOR[m] : p.line, backgroundColor: on ? MODE_COLOR[m] : p.card }}>
              <Icon name={MODE_META[m].icon as keyof typeof Ionicons.glyphMap} size={22} color={on ? readableOn(MODE_COLOR[m]) : p.muted} />
              <Text variant="small" style={{ color: on ? readableOn(MODE_COLOR[m]) : p.muted, fontWeight: '600', fontSize: 12, textAlign: 'center' }}>
                {MODE_META[m].label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {isFlight ? (
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1 }}>
              <Input label={NUMBER_LABEL.flight} value={draft.number} onChangeText={(t) => set({ number: t.toUpperCase(), feedKey: null })} placeholder="BA117" autoCapitalize="characters" autoCorrect={false} error={errors.number} />
            </View>
            <View style={{ flex: 1 }}>
              <DateTimeField label="Departure date" dateOnly tz={draft.from?.tz} value={lookupDate} onChange={(v) => setLookupDate(v)} defaultTo={draft.schedDep} />
            </View>
          </View>
          <Button title="Fill in from flight number" icon="search" variant="soft" small loading={lookup.busy} onPress={doLookup} />
          {lookup.ok ? <Banner tone="success" text={lookup.ok} /> : null}
          {lookup.warn ? <Banner tone="warning" text={lookup.warn} /> : null}
        </View>
      ) : NUMBER_LABEL[draft.mode] ? (
        <Input label={NUMBER_LABEL[draft.mode]} value={draft.number} onChangeText={(t) => set({ number: t })} autoCapitalize="characters" autoCorrect={false} error={errors.number} />
      ) : null}

      <PlacePicker label="From" value={draft.from} onChange={(v) => set({ from: v, feedKey: null })} airports={isFlight} near={draft.to ? { lat: draft.to.lat, lon: draft.to.lon } : null} error={errors.from} />
      <PlacePicker label="To" value={draft.to} onChange={(v) => set({ to: v, feedKey: null })} airports={isFlight} near={draft.from ? { lat: draft.from.lat, lon: draft.from.lon } : null} error={errors.to} allowCurrent={false} />

      <RouteHint draft={draft} />

      <DateTimeField
        label={isFlight || draft.mode === 'train' || draft.mode === 'bus' || draft.mode === 'ferry' ? 'Departs' : 'Leaving at'}
        optional={!['flight', 'train', 'bus', 'ferry'].includes(draft.mode)}
        value={draft.schedDep}
        tz={draft.from?.tz}
        onChange={(v) => set({ schedDep: v })}
        defaultTo={draft.schedDep ?? nineAm(lookupDate, draft.from?.tz)}
        error={errors.schedDep}
      />
      <DateTimeField
        label={isFlight || draft.mode === 'train' || draft.mode === 'bus' || draft.mode === 'ferry' ? 'Arrives' : 'Expected arrival'}
        optional={!['flight', 'train', 'bus', 'ferry'].includes(draft.mode)}
        value={draft.schedArr}
        tz={draft.to?.tz}
        onChange={(v) => set({ schedArr: v })}
        defaultTo={draft.schedArr ?? draft.schedDep}
        error={errors.schedArr}
      />
      {!isFlight && !draft.schedArr && FREEFORM_MODES.includes(draft.mode) ? (
        <Text variant="small" tone="faint" style={{ marginTop: -8 }}>
          No arrival time needed. Homeward works it out from the route and the phone’s live location.
        </Text>
      ) : null}
      {draft.from?.tz && draft.to?.tz && draft.from.tz !== draft.to.tz ? (
        <Text variant="small" tone="faint" style={{ marginTop: -8 }}>
          Times are local to each place: the departure in {draft.from.name.split(',')[0]}, the arrival in {draft.to.name.split(',')[0]}.
        </Text>
      ) : null}

      <Input label="Note for your family (optional)" value={draft.notes} onChangeText={(t) => set({ notes: t })} placeholder="e.g. Gate B12, meet at arrivals" maxLength={500} />
    </Card>
  );
}

const BY: Partial<Record<TransportMode, string>> = { car: ' by car', taxi: ' by road', motorbike: ' by road', walk: ' on foot', bicycle: ' by bicycle, roughly' };

/** 9:00 on the chosen day (in the departure place's time zone) as a sensible place for the time picker to start. */
function nineAm(iso: string | null, tz: string | null | undefined): string | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return null;
  const d = zonedParts(t, tz);
  return zonedToIso(d.year, d.month, d.day, 9, 0, tz);
}

/** "About 42 km · 38 min by car" once both ends are chosen. */
function RouteHint({ draft }: { draft: LegDraft }) {
  const p = usePalette();
  const f = useFmt();
  const { from, to, mode } = draft;
  const q = useQuery({
    queryKey: ['route', mode, from?.lat, from?.lon, to?.lat, to?.lon],
    queryFn: () => getApi().routePreview(mode, from!, to!),
    enabled: !!from && !!to,
    staleTime: 30 * 60_000,
    retry: 0,
  });
  if (!from || !to) return null;
  const straight = distanceM(from.lat, from.lon, to.lat, to.lon);
  const d = q.data?.distanceM ?? straight;
  const mins = q.data ? q.data.durationSec / 60 : null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: p.cardAlt, padding: 10, borderRadius: radius.md }}>
      <Icon name="trail-sign" size={18} color={p.muted} />
      <Text variant="small" tone="muted" style={{ flex: 1 }}>
        {`About ${f.dist(d)}${mins ? ` · around ${f.dur(mins)}${BY[mode] ?? ''}` : mode === 'flight' ? ' in a straight line' : ''}`}
      </Text>
    </View>
  );
}
