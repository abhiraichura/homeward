import { Icon } from '@/components/ui/Icon';
import { createElement, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import type { MapEmbedMessage, MapHostMessage } from '@homeward/shared';
import { currentServerUrl } from '@/lib/api';
import { radius, usePalette } from '@/theme';
import { Button } from './ui/Button';
import { Text } from './ui/Text';
import type { TripMapProps } from './TripMap';

/** Web: the same Leaflet page in an iframe, driven with postMessage. */
export default function TripMap({ payload, height = 300, style, onMarker, centerOn }: TripMapProps) {
  const p = usePalette();
  const frame = useRef<HTMLIFrameElement | null>(null);
  const [ready, setReady] = useState(false);
  const [moved, setMoved] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const lastSent = useRef('');
  const latest = useRef(payload);
  latest.current = payload;
  const base = currentServerUrl();

  const send = useCallback((msg: MapHostMessage) => frame.current?.contentWindow?.postMessage(JSON.stringify(msg), '*'), []);

  useEffect(() => {
    if (ready && centerOn) send({ type: 'map.center', lat: centerOn.lat, lon: centerOn.lon, zoom: 15 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerOn?.n, ready]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      let m: MapEmbedMessage;
      try {
        m = typeof e.data === 'string' ? JSON.parse(e.data) : e.data;
      } catch {
        return;
      }
      if (m.type === 'map.ready') {
        setReady(true);
        setFailed(false);
        lastSent.current = JSON.stringify(latest.current);
        send({ type: 'map.set', payload: latest.current });
      } else if (m.type === 'map.marker') onMarker?.(m.id);
      else if (m.type === 'map.interacted') setMoved(true);
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [onMarker, send]);

  useEffect(() => {
    if (!ready) return;
    const json = JSON.stringify(payload);
    if (json === lastSent.current) return;
    lastSent.current = json;
    send({ type: 'map.set', payload });
  }, [payload, ready, send]);

  // an iframe that never says "ready" means the server could not be reached
  useEffect(() => {
    if (ready) return;
    const t = setTimeout(() => setFailed(true), 15000);
    return () => clearTimeout(t);
  }, [ready, attempt]);

  return (
    <View style={[styles.box, { height, backgroundColor: p.cardAlt }, style]}>
      {createElement('iframe', {
        key: attempt,
        ref: (el: HTMLIFrameElement | null) => {
          frame.current = el;
        },
        src: `${base}/embed/map`,
        title: 'Map of the journey',
        style: { border: 0, width: '100%', height: '100%', display: 'block', background: 'transparent' },
        referrerPolicy: 'no-referrer',
      })}
      {!ready && !failed ? (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: p.cardAlt }]} pointerEvents="none">
          <ActivityIndicator color={p.accent} />
        </View>
      ) : null}
      {failed && !ready ? (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: p.cardAlt, gap: 10, padding: 20 }]}>
          <Icon name="cloud-offline" size={30} color={p.faint} />
          <Text tone="muted" center>
            The map could not load. Check your connection.
          </Text>
          <Button
            title="Try again"
            small
            full={false}
            variant="secondary"
            onPress={() => {
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          />
        </View>
      ) : null}
      {ready && moved ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setMoved(false);
            send({ type: 'map.fit' });
          }}
          style={[styles.fit, { backgroundColor: p.card, borderColor: p.line }]}>
          <Icon name="scan" size={16} color={p.text} />
          <Text variant="small" style={{ fontWeight: '700' }}>
            Show all
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { overflow: 'hidden', borderRadius: radius.lg },
  center: { alignItems: 'center', justifyContent: 'center' },
  fit: { position: 'absolute', top: 12, right: 12, flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1 },
});
