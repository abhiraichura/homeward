import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { ActivityIndicator, Platform, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { readableOn } from '@homeward/shared';
import { radius, usePalette } from '@/theme';
import { Text } from './Text';

export type ButtonVariant = 'primary' | 'accent' | 'secondary' | 'ghost' | 'danger' | 'soft' | 'onDark';

export interface ButtonProps {
  title: string;
  onPress?: () => void;
  variant?: ButtonVariant;
  icon?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  small?: boolean;
  full?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  accessibilityHint?: string;
}

export function Button({ title, onPress, variant = 'primary', icon, loading, disabled, small, full = true, style, testID, accessibilityHint }: ButtonProps) {
  const p = usePalette();
  const inactive = disabled || loading;
  const scheme = {
    primary: { bg: p.brand, fg: p.onBrand, border: p.brand },
    accent: { bg: p.accent, fg: p.onAccent, border: p.accent },
    secondary: { bg: 'transparent', fg: p.text, border: p.line },
    ghost: { bg: 'transparent', fg: p.accentText, border: 'transparent' },
    soft: { bg: p.cardAlt, fg: p.text, border: 'transparent' },
    danger: { bg: p.danger, fg: readableOn(p.danger), border: p.danger },
    onDark: { bg: 'transparent', fg: '#ffffff', border: 'rgba(255,255,255,0.4)' },
  }[variant];
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={accessibilityHint}
      aria-disabled={!!inactive}
      aria-busy={!!loading}
      disabled={inactive}
      onPress={() => {
        if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => undefined);
        onPress?.();
      }}
      style={({ pressed }) => [
        styles.base,
        small ? styles.small : styles.regular,
        { backgroundColor: scheme.bg, borderColor: scheme.border, opacity: inactive ? 0.55 : pressed ? 0.85 : 1 },
        full ? styles.full : styles.auto,
        style,
      ]}>
      {loading ? (
        <ActivityIndicator color={scheme.fg} />
      ) : (
        <View style={styles.row}>
          {icon ? <Icon name={icon} size={small ? 16 : 19} color={scheme.fg} style={{ marginRight: 8 }} /> : null}
          <Text variant={small ? 'small' : 'bodyStrong'} style={{ color: scheme.fg, fontWeight: '700' }}>
            {title}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: { borderRadius: radius.md, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  regular: { minHeight: 52, paddingHorizontal: 20 },
  small: { minHeight: 38, paddingHorizontal: 14, borderRadius: radius.sm + 2 },
  full: { alignSelf: 'stretch' },
  auto: { alignSelf: 'flex-start' },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
});
