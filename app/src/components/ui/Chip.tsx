import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { radius, usePalette } from '@/theme';
import { Text } from './Text';

export type ChipTone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'accent';

export function Chip({ label, tone = 'neutral', icon, selected, onPress, dot }: { label: string; tone?: ChipTone; icon?: keyof typeof Ionicons.glyphMap; selected?: boolean; onPress?: () => void; dot?: boolean }) {
  const p = usePalette();
  const map = {
    neutral: { bg: p.cardAlt, fg: p.muted },
    success: { bg: p.successBg, fg: p.success },
    warning: { bg: p.warningBg, fg: p.warning },
    danger: { bg: p.dangerBg, fg: p.danger },
    info: { bg: p.infoBg, fg: p.info },
    accent: { bg: p.accent, fg: p.onAccent },
  }[tone];
  const bg = selected ? p.brand : map.bg;
  const fg = selected ? p.onBrand : map.fg;
  const body = (
    <View style={[styles.chip, { backgroundColor: bg }]}>
      {dot ? <View style={[styles.dot, { backgroundColor: fg }]} /> : null}
      {icon ? <Icon name={icon} size={14} color={fg} style={{ marginRight: 5 }} /> : null}
      <Text variant="small" style={{ color: fg, fontWeight: '700', fontSize: 13 }} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable onPress={onPress} accessibilityRole={selected === undefined ? 'button' : 'checkbox'} aria-checked={selected === undefined ? undefined : selected} hitSlop={4}>
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.pill, paddingHorizontal: 11, paddingVertical: 5, alignSelf: 'flex-start' },
  dot: { width: 7, height: 7, borderRadius: 4, marginRight: 6 },
});
