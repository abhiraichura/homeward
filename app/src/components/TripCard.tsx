import { Icon } from '@/components/ui/Icon';
import { router } from 'expo-router';
import { View } from 'react-native';
import { MODE_META, type TripSummary } from '@homeward/shared';
import { useNow } from '@/hooks/useNow';
import { useFmt } from '@/lib/format';
import { legWeights, stateChip } from '@/lib/trip';
import { usePalette } from '@/theme';
import { ModeIcon } from './ModeIcon';
import { Avatar, Card, Chip, ProgressStrip, Text } from './ui';

export function TripCard({ summary }: { summary: TripSummary }) {
  const p = usePalette();
  const f = useFmt();
  const now = useNow(30_000);
  const { trip, traveler, state, legs, role } = summary;
  const chip = stateChip(state, f.ago);
  const weights = legWeights(legs);
  const eta = state.eta?.at;
  const mins = eta ? (Date.parse(eta) - now) / 60000 : null;
  const active = trip.status === 'active';
  const tz = state.eta?.tz ?? legs[legs.length - 1]?.to.tz ?? null;
  let line: string | null = null;
  if (active && eta) line = `Arrives ${f.clock(eta, tz)}${mins != null && mins > 1 ? ` · in ${f.dur(mins)}` : mins != null ? ' · any moment' : ''}`;
  else if (trip.status === 'planned') line = trip.autoStart ? 'Starts automatically before departure' : 'Not started yet';
  else if (trip.status === 'completed' && trip.endedAt) line = `Finished ${f.dayTime(trip.endedAt, tz)}`;
  const first = legs[0];

  return (
    <Card onPress={() => router.push(`/trip/${trip.id}`)} style={{ gap: 12 }} accessibilityLabel={`${trip.title}: ${state.headline}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <Avatar name={traveler.name} id={traveler.id} color={traveler.color} size={42} />
        <View style={{ flexGrow: 1, flexBasis: 130, flexShrink: 1 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {trip.title}
          </Text>
          <Text variant="small" tone="muted" numberOfLines={1}>
            {role === 'traveler' ? 'Your trip' : `${traveler.name} · you follow`}
          </Text>
        </View>
        <Chip label={chip.label} tone={chip.tone} dot={chip.dot} />
      </View>

      <Text variant="body" numberOfLines={3}>
        {state.headline}
      </Text>
      {state.subline ? (
        <Text variant="small" tone="muted" numberOfLines={2} style={{ marginTop: -6 }}>
          {state.subline}
        </Text>
      ) : null}

      {legs.length ? <ProgressStrip legs={legs.map((l, i) => ({ ...l, weight: weights[i] }))} /> : null}

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flexDirection: 'row', gap: 4 }}>
          {legs.slice(0, 5).map((l) => (
            <ModeIcon key={l.id} mode={l.mode} size={22} muted={l.status === 'arrived'} />
          ))}
        </View>
        <Text variant="small" tone={active ? 'default' : 'muted'} style={{ flex: 1, fontWeight: active ? '600' : '400' }} numberOfLines={1}>
          {line ?? (first ? `${MODE_META[first.mode].label}${legs.length > 1 ? ` + ${legs.length - 1} more` : ''}` : '')}
        </Text>
        <Icon name="chevron-forward" size={18} color={p.faint} />
      </View>
    </Card>
  );
}
