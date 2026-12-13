import { Pressable, StyleSheet, View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { radius, usePalette } from '@/theme';

export interface CardProps extends ViewProps {
  onPress?: () => void;
  padded?: boolean;
  tone?: 'default' | 'danger' | 'warning' | 'success' | 'info';
  style?: StyleProp<ViewStyle>;
}

export function Card({ onPress, padded = true, tone = 'default', style, children, ...rest }: CardProps) {
  const p = usePalette();
  const bg = { default: p.card, danger: p.dangerBg, warning: p.warningBg, success: p.successBg, info: p.infoBg }[tone];
  const border = { default: p.line, danger: p.danger, warning: p.warning, success: p.success, info: p.info }[tone];
  const base: StyleProp<ViewStyle> = [
    styles.card,
    { backgroundColor: bg, borderColor: tone === 'default' ? p.line : border, shadowColor: p.shadow, shadowOpacity: p.dark ? 0 : 0.06 },
    padded && styles.padded,
    style,
  ];
  if (onPress) {
    return (
      <Pressable accessibilityRole="button" onPress={onPress} style={({ pressed }) => [base, pressed && { opacity: 0.85 }]} {...rest}>
        {children}
      </Pressable>
    );
  }
  return (
    <View style={base} {...rest}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, borderWidth: 1, shadowOffset: { width: 0, height: 4 }, shadowRadius: 14, elevation: 1 },
  padded: { padding: 16 },
});
