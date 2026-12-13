import { Icon } from '@/components/ui/Icon';
import { View } from 'react-native';
import { MODE_META, type TripView } from '@homeward/shared';
import { useNow } from '@/hooks/useNow';
import { useFmt } from '@/lib/format';
import { usePalette } from '@/theme';
import { Card, Chip, ProgressStrip, Text } from './ui';
import { legWeights } from '@/lib/trip';

const BASIS: Record<string, string> = {
  phone: 'From their phone’s live location',
  feed: 'From the live flight feed',
  schedule: 'From the timetable',
  blend: 'Live location and timetable combined',
};

/** Big arrival time, countdown and how sure we are. */
export function EtaCard({ view }: { view: TripView }) {
  const p = usePalette();
  const f = useFmt();
  const now = useNow(15_000);
  const { state, trip, legs, traveler } = view;
  const eta = state.eta;
  const active = trip.status === 'active';
  const tz = eta?.tz ?? legs[legs.length - 1]?.to.tz ?? null;
  const mins = eta?.at ? (Date.parse(eta.at) - now) / 60000 : null;
  const cur = legs.find((l) => l.id === state.currentLegId) ?? null;
  const dest = trip.destination?.name ?? legs[legs.length - 1]?.to.name ?? 'destination';
  const range = eta?.earliest && eta.latest && Date.parse(eta.latest) - Date.parse(eta.earliest) > 10 * 60_000 ? `${f.clock(eta.earliest, tz)}–${f.clock(eta.latest, tz)}` : null;

  if (trip.status === 'completed') {
    return (
      <Card tone="success" style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="checkmark-circle" size={24} color={p.success} />
          <Text variant="h3">Arrived safely</Text>
        </View>
        <Text tone="muted">
          {traveler.name} reached {dest}
          {trip.endedAt ? ` at ${f.dayTime(trip.endedAt, tz)}` : ''}.
        </Text>
      </Card>
    );
  }
  if (trip.status === 'cancelled') {
    return (
      <Card tone="danger" style={{ gap: 6 }}>
        <Text variant="h3">Trip cancelled</Text>
        <Text tone="muted">This trip was cancelled, so there is nothing more to follow.</Text>
      </Card>
    );
  }
  if (!eta?.at) {
    return (
      <Card style={{ gap: 6 }}>
        <Text variant="caption" tone="muted">
          Arrival
        </Text>
        <Text variant="h3">{active ? 'Working out the arrival time…' : 'Not started yet'}</Text>
        <Text tone="muted">{active ? 'We will show it as soon as there is a location or timetable to go on.' : 'The arrival time shows here once the trip starts.'}</Text>
      </Card>
    );
  }

  const late = eta.delayMin >= 5;
  return (
    <Card style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="caption" tone="muted">
            Arriving at {dest}
          </Text>
          <Text variant="display" accessibilityLabel={`Arrives at ${f.clock(eta.at, tz)}`}>
            {f.clock(eta.at, tz)}
          </Text>
          {active && mins != null ? (
            <Text variant="bodyStrong" tone="muted">
              {mins > 1 ? `in ${f.dur(mins)}` : mins > -5 ? 'any moment now' : 'due'}
            </Text>
          ) : null}
        </View>
        <View style={{ alignItems: 'flex-end', gap: 6 }}>
          {late ? <Chip label={`${f.dur(eta.delayMin)} late`} tone="warning" icon="time" /> : eta.delayMin <= -5 ? <Chip label={`${f.dur(-eta.delayMin)} early`} tone="success" icon="flash" /> : <Chip label="On time" tone="success" icon="checkmark" />}
          {cur ? <Chip label={MODE_META[cur.mode].label} tone="neutral" /> : null}
        </View>
      </View>
      <ProgressStrip legs={legs.map((l, i) => ({ id: l.id, mode: l.mode, status: l.status, progress: l.progress, weight: legWeights(legs)[i] }))} height={10} />
      <View style={{ gap: 2 }}>
        {range ? (
          <Text variant="small" tone="muted">
            Likely between {range}
          </Text>
        ) : null}
        <Text variant="small" tone="faint">
          {BASIS[eta.basis] ?? ''}
          {state.lastSeen && eta.basis !== 'schedule' ? ` · updated ${f.ago(state.lastSeen.at)}` : ''}
        </Text>
      </View>
    </Card>
  );
}
