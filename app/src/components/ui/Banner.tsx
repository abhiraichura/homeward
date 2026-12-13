import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, View } from 'react-native';
import { radius, usePalette } from '@/theme';
import { Button } from './Button';
import { Text } from './Text';

export function Banner({
  tone = 'info', title, text, icon, action, onAction,
}: { tone?: 'info' | 'warning' | 'danger' | 'success'; title?: string; text: string; icon?: keyof typeof Ionicons.glyphMap; action?: string; onAction?: () => void }) {
  const p = usePalette();
  const c = { info: [p.infoBg, p.info], warning: [p.warningBg, p.warning], danger: [p.dangerBg, p.danger], success: [p.successBg, p.success] }[tone];
  const ic = icon ?? ({ info: 'information-circle', warning: 'alert-circle', danger: 'warning', success: 'checkmark-circle' } as const)[tone];
  return (
    <View style={[styles.box, { backgroundColor: c[0] }]} accessibilityRole="alert">
      <Icon name={ic} size={22} color={c[1]} style={{ marginTop: 1 }} />
      <View style={{ flex: 1, gap: 2 }}>
        {title ? <Text variant="bodyStrong" style={{ color: c[1] }}>{title}</Text> : null}
        <Text variant="small" style={{ color: p.text }}>{text}</Text>
        {action ? (
          <View style={{ marginTop: 8 }}>
            <Button title={action} onPress={onAction} variant="secondary" small full={false} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', gap: 10, padding: 14, borderRadius: radius.md },
});
