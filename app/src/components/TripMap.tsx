import { Icon } from '@/components/ui/Icon';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import type { MapEmbedMessage, MapHostMessage, MapPayload } from '@homeward/shared';
import { currentServerUrl } from '@/lib/api';
import { radius, usePalette } from '@/theme';
import { Button } from './ui/Button';
import { Text } from './ui/Text';

export interface TripMapProps {
  payload: MapPayload;
  height?: DimensionValue;
  style?: StyleProp<ViewStyle>;
  onMarker?: (id: string) => void;
  /** Change `n` to move the camera to this point. */
  centerOn?: { lat: number; lon: number; n: number } | null;
}

/** The live map: a Leaflet page served by the Homeward server, driven with postMessage. */
export default function TripMap({ payload, height = 300, style, onMarker, centerOn }: TripMapProps) {
  const p = usePalette();
  const ref = useRef<WebView<object>>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [moved, setMoved] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const lastSent = useRef('');
  const latest = useRef(payload);
  latest.current = payload;
  const base = currentServerUrl();

  const send = useCallback((msg: MapHostMessage) => ref.current?.postMessage(JSON.stringify(msg)), []);

  useEffect(() => {
    if (!ready) return;
    const json = JSON.stringify(payload);
    if (json === lastSent.current) return;
    lastSent.current = json;
    send({ type: 'map.set', payload });
  }, [payload, ready, send]);

  useEffect(() => {
    if (ready && centerOn) send({ type: 'map.center', lat: centerOn.lat, lon: centerOn.lon, zoom: 15 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [centerOn?.n, ready]);

  const onMessage = (e: WebViewMessageEvent) => {
    let m: MapEmbedMessage;
    try {
      m = JSON.parse(e.nativeEvent.data);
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

  return (
    <View style={[styles.box, { height, backgroundColor: p.cardAlt }, style]}>
      <WebView<object>
        key={attempt}
        ref={ref}
        source={{ uri: `${base}/embed/map` }}
        onMessage={onMessage}
        onError={() => setFailed(true)}
        onHttpError={() => setFailed(true)}
        originWhitelist={['http://*', 'https://*']}
        onShouldStartLoadWithRequest={(r: { url: string }) => r.url.startsWith(base) || r.url.startsWith('about:') || /^https:\/\/[a-z0-9.-]*tile[a-z0-9.-]*\//i.test(r.url)}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        overScrollMode="never"
        setSupportMultipleWindows={false}
        allowsLinkPreview={false}
        style={{ backgroundColor: 'transparent' }}
        accessibilityLabel="Map of the journey"
      />
      {!ready && !failed ? (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: p.cardAlt }]} pointerEvents="none">
          <ActivityIndicator color={p.accent} />
        </View>
      ) : null}
      {failed ? (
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
              setReady(false);
              setFailed(false);
              setAttempt((n) => n + 1);
            }}
          />
        </View>
      ) : null}
      {ready && moved ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Show the whole journey"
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
  fit: { position: 'absolute', top: 12, right: 12, flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, borderWidth: 1, shadowColor: '#000', shadowOpacity: 0.15, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } },
});
