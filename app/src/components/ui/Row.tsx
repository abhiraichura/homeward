import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { usePalette } from '@/theme';
import { Text } from './Text';

export function Row({
  title, subtitle, icon, iconColor, left, right, onPress, danger, chevron, last, testID,
}: { testID?: string;  title: string; subtitle?: string | null; icon?: keyof typeof Ionicons.glyphMap; iconColor?: string; left?: React.ReactNode; right?: React.ReactNode; onPress?: () => void; danger?: boolean; chevron?: boolean; last?: boolean }) {
  const p = usePalette();
  const body = (
    <View style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: p.line }]}>
      {left ?? (icon ? (
        <View style={[styles.icon, { backgroundColor: p.cardAlt }]}>
          <Icon name={icon} size={19} color={danger ? p.danger : iconColor ?? p.brand} />
        </View>
      ) : null)}
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" tone={danger ? 'danger' : 'default'} numberOfLines={2}>
          {title}
        </Text>
        {subtitle ? (
          <Text variant="small" tone="muted" numberOfLines={3}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
      {chevron || (onPress && !right) ? <Icon name="chevron-forward" size={18} color={p.faint} /> : null}
    </View>
  );
  if (!onPress) return body;
  return (
    <Pressable onPress={onPress} accessibilityRole="button" testID={testID} style={({ pressed }) => pressed && { opacity: 0.7 }}>
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  icon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});
