import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform } from 'react-native';
import type { TripView } from '@homeward/shared';
import { currentServerUrl } from '@/lib/api';
import { useFmt } from '@/lib/format';
import { useUser } from '@/lib/session';
import { flushNow, permissionLevel, requestPermission, startTracking, trackingStatus, trackingSupported, type PermissionLevel, type TrackingStatus } from '@/lib/tracking';
import { BatteryGuide, batteryGuideDone } from './BatteryGuide';
import { Banner, Card, Text } from './ui';

/** Shows (and manages) whether this phone is sending its location for the trip. Only for the traveller of an active trip. */
export function TrackingPanel({ view }: { view: TripView }) {
  const user = useUser();
  const f = useFmt();
  const { trip, state } = view;
  const sharing = trip.status === 'active' && state.sharing === 'on';
  const [status, setStatus] = useState<TrackingStatus | null>(null);
  const [level, setLevel] = useState<PermissionLevel>('undetermined');
  const [failed, setFailed] = useState<'denied' | 'disabled' | 'error' | null>(null);
  const [busy, setBusy] = useState(false);
  const started = useRef<string | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideDone, setGuideDone] = useState(true);
  useEffect(() => {
    if (Platform.OS === 'android') void batteryGuideDone().then((d) => setGuideDone(!!d));
  }, []);

  const refresh = useCallback(async () => {
    setStatus(await trackingStatus().catch(() => null));
    setLevel(await permissionLevel().catch(() => 'undetermined' as const));
  }, []);

  const begin = useCallback(
    async (interactive: boolean) => {
      const r = await startTracking(trip.id, currentServerUrl(), user.prefs.battery, interactive);
      setFailed(r.ok ? null : r.reason);
      await refresh();
    },
    [trip.id, user.prefs.battery, refresh],
  );

  // The first time the traveller opens an active trip on this phone, ask for location in context.
  useEffect(() => {
    if (!sharing || started.current === trip.id) return;
    started.current = trip.id;
    void begin(true);
  }, [sharing, trip.id, begin]);

  useEffect(() => {
    if (!sharing) return;
    void refresh();
    const t = setInterval(() => void refresh(), 5000);
    return () => clearInterval(t);
  }, [sharing, refresh]);

  if (trip.status !== 'active') return null;

  if (state.sharing === 'paused') {
    return <Banner tone="warning" icon="pause-circle" title="Sharing is paused" text="Your family can see your last position, but nothing new is sent until you resume." />;
  }
  if (!trackingSupported) {
    return <Banner tone="info" title="This browser can’t share your location" text="Your family still sees the trip on the schedule. For live position, open Homeward on your phone and use the same account." />;
  }
  if (failed === 'disabled' || level === 'denied' || failed === 'denied') {
    return (
      <Banner
        tone="danger"
        title="Location is off, so family can’t see where you are"
        text={failed === 'disabled' ? 'Turn on Location Services for your phone, then come back.' : Platform.OS === 'web' ? 'Allow location for this site in your browser, then try again.' : 'Allow location for Homeward in your phone’s settings.'}
        action={Platform.OS !== 'web' && level === 'denied' ? 'Open settings' : 'Try again'}
        onAction={async () => {
          if (Platform.OS !== 'web' && level === 'denied') return void Linking.openSettings();
          setBusy(true);
          await requestPermission().catch(() => undefined);
          await begin(false);
          setBusy(false);
        }}
      />
    );
  }
  if (status?.mode === 'foreground' && Platform.OS !== 'web') {
    return (
      <Banner
        tone="warning"
        title="Sharing only while the app is open"
        text="Choose “Always” for location in your phone’s settings so family can follow with the screen locked."
        action="Open settings"
        onAction={() => void Linking.openSettings()}
      />
    );
  }
  const last = status?.lastUploadAt ? new Date(status.lastUploadAt).toISOString() : null;
  return (
    <Card style={{ gap: 4 }}>
      <Text variant="bodyStrong">{status?.running ? 'Sharing your location' : busy ? 'Starting…' : 'Getting ready to share…'}</Text>
      <Text variant="small" tone="muted">
        {Platform.OS === 'web' ? 'Works while this page stays open. ' : level === 'granted' ? 'Works even when your phone is locked. ' : ''}
        {last ? `Last sent ${f.ago(last)}.` : 'Nothing sent yet.'}
        {status && status.pending > 0 ? ` ${status.pending} ${status.pending === 1 ? 'update is' : 'updates are'} waiting for a connection.` : ''}
      </Text>
      {status && status.pending > 0 ? (
        <Text variant="small" tone="accent" style={{ fontWeight: '700' }} accessibilityRole="button" onPress={() => void flushNow().then(refresh)}>
          Send now
        </Text>
      ) : null}
      {Platform.OS === 'android' && !guideDone ? (
        <Text variant="small" tone="accent" style={{ fontWeight: '700' }} accessibilityRole="button" onPress={() => setGuideOpen(true)}>
          Family stop seeing you when the screen is off? Fix your battery settings
        </Text>
      ) : null}
      <BatteryGuide visible={guideOpen} onClose={() => setGuideOpen(false)} onDone={() => setGuideDone(true)} />
    </Card>
  );
}
