import { Icon } from '@/components/ui/Icon';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { PushPrompt } from '@/components/PushPrompt';
import { TripCard } from '@/components/TripCard';
import { Banner, Empty, Header, Loading, Screen, Section, Segmented, useWide } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { useTrips } from '@/lib/hooks';
import { useSession } from '@/lib/session';
import { usePalette } from '@/theme';

export default function Trips() {
  const p = usePalette();
  const { user } = useSession();
  const wide = useWide();
  const [scope, setScope] = useState<'current' | 'history'>('current');
  const q = useTrips(scope);
  const rank = (s: string) => (s === 'active' ? 0 : s === 'planned' ? 1 : 2);
  const all = [...(q.data ?? [])].sort((a, b) => rank(a.trip.status) - rank(b.trip.status));
  const mine = all.filter((t) => t.role === 'traveler');
  const following = all.filter((t) => t.role === 'watcher');

  const plan = (
    <Pressable onPress={() => router.push('/trip/new')} accessibilityRole="button" accessibilityLabel="Plan a trip" testID="plan-trip" style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: p.accent, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="add" size={26} color={p.onAccent} />
    </Pressable>
  );

  const grid = (items: typeof all) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
      {items.map((t) => (
        <View key={t.trip.id} style={{ width: wide ? '48.8%' : '100%' }}>
          <TripCard summary={t} />
        </View>
      ))}
    </View>
  );

  return (
    <Screen maxWidth={wide ? 1080 : 760} onRefresh={() => void q.refetch()} refreshing={q.isRefetching && !q.isLoading}>
      <Header title={user ? `Hi ${user.name.split(' ')[0]}` : 'Trips'} subtitle={scope === 'current' ? 'Trips happening now and coming up' : 'Past trips'} large right={plan} />
      <Segmented
        value={scope}
        onChange={setScope}
        options={[
          { value: 'current', label: 'Now & next' },
          { value: 'history', label: 'History' },
        ]}
      />
      {scope === 'current' ? <PushPrompt /> : null}
      {q.isError && q.data ? <Banner tone="warning" text="Can’t refresh right now. Showing what we last saw." /> : null}
      {q.isLoading ? <Loading label="Loading your trips…" /> : null}
      {!q.data && q.fetchStatus === 'paused' ? <Empty icon="cloud-offline" title="You’re offline" text="Your trips will show here as soon as you have a connection." /> : null}
      {q.isError && !q.data ? <Empty icon="cloud-offline" title="Can’t load your trips" text={errorMessage(q.error)} action="Try again" onAction={() => void q.refetch()} /> : null}

      {q.data && !all.length ? (
        scope === 'current' ? (
          <Empty icon="navigate-circle" title="No trips right now" text="Plan a journey and choose who follows it. They’ll see where you are and when you’ll arrive, without a phone call." action="Plan a trip" onAction={() => router.push('/trip/new')} />
        ) : (
          <Empty icon="time" title="No past trips yet" text="Finished trips show up here so you can look back at where you went." />
        )
      ) : null}

      {mine.length ? <Section title={scope === 'current' ? 'Your trips' : 'Trips you made'}>{grid(mine)}</Section> : null}
      {following.length ? <Section title={scope === 'current' ? 'Following' : 'Trips you followed'}>{grid(following)}</Section> : null}
    </Screen>
  );
}
