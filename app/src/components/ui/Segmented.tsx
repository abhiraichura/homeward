import { Pressable, StyleSheet, View } from 'react-native';
import { radius, usePalette } from '@/theme';
import { Text } from './Text';

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  const p = usePalette();
  return (
    <View style={[styles.wrap, { backgroundColor: p.cardAlt }]} accessibilityRole="tablist">
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityRole="tab" aria-selected={on} style={[styles.seg, on && { backgroundColor: p.card, shadowColor: p.shadow, shadowOpacity: p.dark ? 0 : 0.12, shadowRadius: 4, shadowOffset: { width: 0, height: 1 } }]}>
            <Text variant="small" style={{ fontWeight: on ? '700' : '500', color: on ? p.text : p.muted }}>
              {o.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flexDirection: 'row', borderRadius: radius.md, padding: 4 },
  seg: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 9, borderRadius: radius.sm + 2 },
});
