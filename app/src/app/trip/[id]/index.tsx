import { Icon } from '@/components/ui/Icon';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, viewToMapPayload, type Leg, type TripView } from '@homeward/shared';
import { DiscoverPanel } from '@/components/DiscoverPanel';
import { EtaCard } from '@/components/EtaCard';
import { LegList } from '@/components/LegList';
import { AreYouOk } from '@/components/SafeCheck';
import { NoteSheet } from '@/components/NoteSheet';
import { SosSheet } from '@/components/SosSheet';
import { Timeline } from '@/components/Timeline';
import { TrackingPanel } from '@/components/TrackingPanel';
import TripMap from '@/components/TripMap';
import { Avatar, Banner, Button, Card, Chip, Empty, Header, Loading, Screen, Section, Segmented, Text, useConfirm, useToast, useWide } from '@/components/ui';
import { errorMessage, getApi } from '@/lib/api';
import { useFmt } from '@/lib/format';
import { useTrip } from '@/lib/hooks';
import { primeTrip, qk, queryClient } from '@/lib/query';
import { useUser } from '@/lib/session';
import { stopTracking } from '@/lib/tracking';
import { shortPlace, stateChip } from '@/lib/trip';
import { usePalette } from '@/theme';

export default function TripScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useTrip(id);
  useFocusEffect(
    useCallback(() => {
      void q.refetch();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [id]),
  );

  if (q.isLoading) {
    return (
      <Screen>
        <Header title="Trip" back />
        <Loading label="Loading the trip…" />
      </Screen>
    );
  }
  if (!q.data) {
    return (
      <Screen>
        <Header title="Trip" back />
        {q.fetchStatus === 'paused' || (q.isError && !(q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 403))) ? (
          // a bad connection is not the same as a missing trip, so do not tell someone their trip is gone.
          // With no connection and nothing saved, the request waits ("paused") rather than failing, so check for that too.
          <Empty icon="cloud-offline" title="Can’t load this trip right now" text={`${q.isError ? errorMessage(q.error) : 'You’re offline.'} Trips you have already opened stay available without a connection.`} action="Try again" onAction={() => void q.refetch()} />
        ) : (
          <Empty icon="alert-circle" title="This trip isn’t available" text="It may have been removed, or you may no longer be following it." action="Back to trips" onAction={() => router.replace('/')} />
        )}
      </Screen>
    );
  }
  return <TripBody view={q.data} onRefresh={() => void q.refetch()} refreshing={q.isRefetching} />;
}

function TripBody({ view, onRefresh, refreshing }: { view: TripView; onRefresh: () => void; refreshing: boolean }) {
  const p = usePalette();
  const f = useFmt();
  const me = useUser();
  const wide = useWide();
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const confirm = useConfirm();
  const { trip, state, legs, traveler } = view;
  const isTraveler = view.viewer.role === 'traveler';
  const active = trip.status === 'active';
  const chip = stateChip(state, f.ago);

  const [busy, setBusy] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [selected, setSelected] = useState<{ id: string; lat: number; lon: number; name: string; kind: 'place' | 'history' } | null>(null);
  const [centerOn, setCenterOn] = useState<{ lat: number; lon: number; n: number } | null>(null);
  const [noteOpen, setNoteOpen] = useState(false);
  const [sosOpen, setSosOpen] = useState(false);
  const [nearbyOpen, setNearbyOpen] = useState(false);
  const [around, setAround] = useState<'here' | 'there'>(active && state.lastSeen && state.lastSeen.source !== 'schedule' ? 'here' : 'there');

  const payload = useMemo(
    () =>
      viewToMapPayload(view, {
        theme: p.dark ? 'dark' : 'light',
        focus: selected ? 'none' : follow && active ? 'follow' : 'fit',
        markers: selected ? [{ id: selected.id, lat: selected.lat, lon: selected.lon, label: selected.name, kind: selected.kind }] : [],
      }),
    [view, p.dark, follow, active, selected],
  );

  const act = async (key: string, fn: () => Promise<TripView | unknown>, ok?: string) => {
    setBusy(key);
    try {
      const r = await fn();
      if (r && typeof r === 'object' && 'trip' in r && 'legs' in r) primeTrip(r as TripView);
      else await queryClient.invalidateQueries({ queryKey: qk.trip(trip.id) });
      if (ok) toast.show(ok, 'success');
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const here = state.lastSeen && state.lastSeen.source !== 'schedule' ? state.lastSeen : null;
  const currentLeg = legs.find((l) => l.id === state.currentLegId) ?? legs[0];
  const place =
    around === 'here' && here
      ? { lat: here.lat, lon: here.lon, label: 'where they are' }
      : active && currentLeg
        ? { lat: currentLeg.to.lat, lon: currentLeg.to.lon, label: shortPlace(currentLeg.to.name) }
        : { lat: (legs[legs.length - 1] ?? legs[0])!.to.lat, lon: (legs[legs.length - 1] ?? legs[0])!.to.lon, label: shortPlace((legs[legs.length - 1] ?? legs[0])!.to.name) };

  const tzEnd = state.eta?.tz ?? legs[legs.length - 1]?.to.tz ?? null;
  const followers = (view.watchers ?? []).filter((w) => !w.revokedAt);

  const doFinish = async () => {
    if (await confirm({ title: 'Finish this trip?', text: 'Sharing stops and your family is told you have arrived.', confirmLabel: 'Yes, I’ve arrived' })) {
      await act('finish', () => getApi().completeTrip(trip.id), 'Trip finished');
      void stopTracking();
    }
  };
  const doCancel = async () => {
    if (await confirm({ title: 'Cancel this trip?', text: active ? 'Sharing stops now and people following are told it was cancelled.' : 'The trip is removed from your plans.', confirmLabel: 'Cancel trip', cancelLabel: 'Keep it', danger: true })) {
      await act('cancel', () => getApi().cancelTrip(trip.id), 'Trip cancelled');
      void stopTracking();
    }
  };
  const doDelete = async () => {
    if (await confirm({ title: 'Delete this trip?', text: 'It and its history are removed for everyone.', confirmLabel: 'Delete', danger: true })) {
      setBusy('delete');
      try {
        await getApi().deleteTrip(trip.id);
        queryClient.removeQueries({ queryKey: qk.trip(trip.id) });
        await queryClient.invalidateQueries({ queryKey: ['trips'] });
        router.replace('/');
      } catch (e) {
        toast.show(errorMessage(e), 'error');
        setBusy(null);
      }
    }
  };
  const doLeave = async () => {
    if (await confirm({ title: `Stop following ${traveler.name}?`, text: 'This trip disappears from your list. They can add you again if they want.', confirmLabel: 'Stop following', danger: true })) {
      setBusy('leave');
      try {
        await getApi().leaveTrip(trip.id);
        queryClient.removeQueries({ queryKey: qk.trip(trip.id) });
        await queryClient.invalidateQueries({ queryKey: ['trips'] });
        router.replace('/');
      } catch (e) {
        toast.show(errorMessage(e), 'error');
        setBusy(null);
      }
    }
  };

  const map = (
    <View style={wide ? { flex: 1 } : undefined}>
      <TripMap payload={payload} height={wide ? '100%' : 320} centerOn={centerOn} onMarker={() => undefined} />
      {active ? (
        <View style={{ position: 'absolute', left: 12, bottom: 12 }}>
          <Chip label={follow ? 'Following live' : 'Follow live'} icon={follow ? 'locate' : 'locate-outline'} tone={follow ? 'success' : 'neutral'} selected={follow} onPress={() => { setSelected(null); setFollow((v) => !v); }} />
        </View>
      ) : null}
    </View>
  );

  const content = (
    <View style={{ gap: 16 }}>
      <Card style={{ gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <Avatar name={traveler.name} id={traveler.id} color={traveler.color} size={40} />
          <View style={{ flexGrow: 1, flexBasis: 130, flexShrink: 1 }}>
            <Text variant="bodyStrong">
              {isTraveler ? 'You' : traveler.name}
            </Text>
            <Text variant="small" tone="muted">
              {trip.status === 'planned' ? 'Planned' : trip.status === 'active' ? 'On the way' : trip.status === 'completed' ? 'Finished' : 'Cancelled'}
            </Text>
          </View>
          <Chip label={chip.label} tone={chip.tone} dot={chip.dot} />
        </View>
        <Text variant="h3" accessibilityLiveRegion="polite">
          {state.headline}
        </Text>
        {state.subline ? <Text tone="muted">{state.subline}</Text> : null}
        {state.battery != null && state.battery <= 0.2 && active ? (
          <Text variant="small" tone="warning">
            Phone battery is low ({Math.round(state.battery * 100)}%).
          </Text>
        ) : null}
      </Card>

      {state.sosActive ? (
        <Banner
          tone="danger"
          title={isTraveler ? 'Your SOS is active' : `${traveler.name} sent an SOS`}
          text={
            view.sos
              ? `${view.sos.message ? `“${view.sos.message}” · ` : ''}Sent ${f.ago(view.sos.at)}.${isTraveler ? ' Everyone following has been alerted.' : ' If you can’t reach them, call the emergency services.'}`
              : 'Everyone following has been alerted.'
          }
          action={isTraveler ? 'I’m safe, clear it' : view.sos?.lat != null ? 'Open in maps' : undefined}
          onAction={() => {
            if (isTraveler) void act('sos-clear', () => getApi().resolveSos(trip.id), 'SOS cleared');
            else if (view.sos?.lat != null && view.sos.lon != null) void Linking.openURL(`https://www.openstreetmap.org/?mlat=${view.sos.lat}&mlon=${view.sos.lon}#map=16/${view.sos.lat}/${view.sos.lon}`);
          }}
        />
      ) : null}

      <AreYouOk view={view} onFinish={doFinish} />

      <EtaCard view={view} />

      {isTraveler ? <TrackingPanel view={view} /> : null}

      {isTraveler && trip.status !== 'completed' && trip.status !== 'cancelled' ? (
        <Card style={{ gap: 10 }}>
          {trip.status === 'planned' ? (
            <>
              <Button title="Start trip now" icon="play" variant="accent" loading={busy === 'start'} onPress={() => act('start', () => getApi().startTrip(trip.id), 'Trip started')} testID="trip-start" />
              {trip.autoStart ? <Text variant="small" tone="muted">This trip also starts by itself shortly before the first departure.</Text> : null}
            </>
          ) : (
            <>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Button
                  title={state.sharing === 'paused' ? 'Resume sharing' : 'Pause sharing'}
                  icon={state.sharing === 'paused' ? 'play' : 'pause'}
                  variant="soft"
                  full={false}
                  style={{ flex: 1 }}
                  loading={busy === 'pause'}
                  onPress={() => act('pause', () => (state.sharing === 'paused' ? getApi().resumeTrip(trip.id) : getApi().pauseTrip(trip.id)).then((r) => { if (state.sharing !== 'paused') void stopTracking(); return r; }))}
                  testID="trip-pause"
                />
                <Button title="Message" icon="chatbubble" variant="soft" full={false} style={{ flex: 1 }} onPress={() => setNoteOpen(true)} />
              </View>
              <Button title="I’ve arrived" icon="flag" variant="accent" loading={busy === 'finish'} onPress={doFinish} testID="trip-finish" />
              {!state.sosActive ? <Button title="SOS" icon="warning" variant="secondary" onPress={() => setSosOpen(true)} testID="trip-sos" /> : null}
            </>
          )}
          <Button title={trip.status === 'planned' ? 'Remove this trip' : 'Cancel trip'} variant="ghost" small full={false} style={{ alignSelf: 'flex-start' }} loading={busy === 'cancel'} onPress={trip.status === 'planned' ? doDelete : doCancel} />
        </Card>
      ) : null}

      {isTraveler ? (
        <Card onPress={() => router.push(`/trip/${trip.id}/share`)} style={{ gap: 8 }} testID="trip-followers">
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Icon name="people" size={22} color={p.brand} />
            <Text variant="bodyStrong" style={{ flex: 1 }}>
              {followers.length ? `${followers.length} following` : 'Nobody is following yet'}
            </Text>
            <Text variant="small" tone="accent" style={{ fontWeight: '700' }}>
              Manage
            </Text>
          </View>
          {followers.length ? (
            <Text variant="small" tone="muted" numberOfLines={2}>
              {followers.map((w) => w.label).join(', ')}
            </Text>
          ) : (
            <Text variant="small" tone="muted">
              Add family or share a link so they can see where you are.
            </Text>
          )}
        </Card>
      ) : null}

      <Section title={legs.length > 1 ? 'Your legs' : 'Journey'}>
        <LegList
          view={view}
          canEdit={isTraveler}
          busy={busy}
          onDepart={(l: Leg) => act(`d${l.id}`, () => getApi().markDeparted(trip.id, l.id))}
          onArrive={(l: Leg) => act(`a${l.id}`, () => getApi().markArrived(trip.id, l.id))}
        />
      </Section>

      <Section title="Places and stories on the way">
        {!nearbyOpen ? (
          <Button title="Show food, sights and history nearby" icon="compass" variant="soft" onPress={() => setNearbyOpen(true)} testID="show-nearby" />
        ) : (
          <View style={{ gap: 12 }}>
            <Segmented value={around} onChange={setAround} options={[{ value: 'here', label: 'Where they are' }, { value: 'there', label: 'Where they’re going' }]} />
            {around === 'here' && !here ? (
              <Text tone="muted">We don’t have a live position yet, so here is the area around the destination.</Text>
            ) : null}
            <DiscoverPanel
              lat={around === 'here' && here ? here.lat : place.lat}
              lon={around === 'here' && here ? here.lon : place.lon}
              label={around === 'here' && here ? 'where they are' : place.label}
              compact
              onSelect={(item) => {
                setSelected(item);
                setCenterOn({ lat: item.lat, lon: item.lon, n: Date.now() });
              }}
            />
          </View>
        )}
      </Section>

      <Section title="Updates">
        <Card>
          <Timeline events={view.events} tz={tzEnd} />
        </Card>
      </Section>

      {!isTraveler ? <Button title="Stop following this trip" variant="ghost" small full={false} style={{ alignSelf: 'flex-start' }} loading={busy === 'leave'} onPress={doLeave} /> : null}
      {isTraveler && (trip.status === 'completed' || trip.status === 'cancelled') ? <Button title="Delete this trip" variant="ghost" small full={false} style={{ alignSelf: 'flex-start' }} loading={busy === 'delete'} onPress={doDelete} /> : null}
      <Text variant="small" tone="faint">
        {view.viewer.role === 'watcher' ? `You follow this trip as ${me.name}. ` : ''}Updated {f.ago(state.updatedAt)}.
      </Text>
    </View>
  );

  const header = (
    <Header
      title={trip.title}
      subtitle={isTraveler ? 'Your trip' : `${traveler.name}’s trip`}
      back
      right={
        isTraveler ? (
          <Pressable onPress={() => router.push(`/trip/${trip.id}/share`)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Who follows this trip" style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: p.card, borderWidth: 1, borderColor: p.line, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="people" size={20} color={p.text} />
          </Pressable>
        ) : null
      }
    />
  );

  return (
    <>
      {wide ? (
        <Screen scroll={false} maxWidth={1320}>
          {header}
          <View style={{ flex: 1, flexDirection: 'row', gap: 20, paddingBottom: insets.bottom + 16 }}>
            <View style={{ flex: 1 }}>{map}</View>
            <ScrollView style={{ width: 460 }} contentContainerStyle={{ paddingBottom: 24 }} showsVerticalScrollIndicator={false}>
              {content}
            </ScrollView>
          </View>
        </Screen>
      ) : (
        <Screen onRefresh={onRefresh} refreshing={refreshing}>
          {header}
          {map}
          {content}
        </Screen>
      )}
      <NoteSheet tripId={trip.id} visible={noteOpen} onClose={() => setNoteOpen(false)} onSent={() => { setNoteOpen(false); toast.show('Sent to everyone following', 'success'); void queryClient.invalidateQueries({ queryKey: qk.trip(trip.id) }); }} />
      <SosSheet tripId={trip.id} visible={sosOpen} onClose={() => setSosOpen(false)} onSent={() => { setSosOpen(false); toast.show('SOS sent', 'success'); void queryClient.invalidateQueries({ queryKey: qk.trip(trip.id) }); }} />
    </>
  );
}
