import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/ui/Icon';
import { Text } from '@/components/ui';
import { useRealtimeStatus } from '@/lib/realtime';
import { usePalette } from '@/theme';

/**
 * Shown when the app cannot reach Homeward. The screens still show the last information received, which can look
 * current, so people must be told it may not be. It waits a few seconds first so a quick reconnect does not flash.
 */
export function ConnectionPill({ enabled }: { enabled: boolean }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const status = useRealtimeStatus();
  const [off, setOff] = useState(false);

  useEffect(() => {
    if (!enabled || status === 'open') {
      setOff(false);
      return;
    }
    const t = setTimeout(() => setOff(true), 6000);
    return () => clearTimeout(t);
  }, [enabled, status]);

  // browsers report losing the network straight away, so say so without waiting
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const goneOffline = () => setOff(true);
    window.addEventListener('offline', goneOffline);
    return () => window.removeEventListener('offline', goneOffline);
  }, []);

  if (!enabled || !off) return null;
  return (
    <View pointerEvents="none" style={[styles.host, { bottom: insets.bottom + 132 }]}>
      <View role="status" aria-live="polite" style={[styles.pill, { backgroundColor: p.card, borderColor: p.warning }]}>
        <Icon name="cloud-offline" size={18} color={p.warning} />
        <Text variant="small" style={{ flexShrink: 1, fontWeight: '600' }}>
          Can’t reach Homeward. You’re seeing what we last knew, so times may be out of date.
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: 0, right: 0, alignItems: 'center', paddingHorizontal: 16 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 14, borderWidth: 1.5, maxWidth: 520 },
});
