import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import { View } from 'react-native';
import { EVENT_META, type TripEvent } from '@homeward/shared';
import { useFmt } from '@/lib/format';
import { usePalette } from '@/theme';
import { Text } from './ui';

/** Everything that happened on the trip, newest first. */
export function Timeline({ events, tz }: { events: TripEvent[]; tz?: string | null }) {
  const p = usePalette();
  const f = useFmt();
  if (!events.length) {
    return (
      <Text tone="muted" style={{ paddingVertical: 8 }}>
        Updates will appear here as the trip goes on.
      </Text>
    );
  }
  const colorOf = (sev: string) => (sev === 'urgent' ? p.danger : sev === 'warning' ? p.warning : sev === 'notice' ? p.info : p.faint);
  return (
    <View>
      {events.map((e, i) => {
        const meta = EVENT_META[e.type];
        const c = colorOf(e.severity);
        return (
          <View key={e.id} style={{ flexDirection: 'row', gap: 12 }} accessible accessibilityLabel={`${e.message}. ${f.ago(e.at)}`}>
            <View style={{ alignItems: 'center', width: 28 }}>
              <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: p.cardAlt, alignItems: 'center', justifyContent: 'center' }}>
                <Icon name={meta.icon as keyof typeof Ionicons.glyphMap} size={16} color={c} />
              </View>
              {i < events.length - 1 ? <View style={{ flex: 1, width: 2, backgroundColor: p.line, marginVertical: 2 }} /> : null}
            </View>
            <View style={{ flex: 1, paddingBottom: 16 }}>
              <Text variant="body">{e.message}</Text>
              <Text variant="small" tone="faint">
                {f.dayTime(e.at, tz)} · {f.ago(e.at)}
              </Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}
