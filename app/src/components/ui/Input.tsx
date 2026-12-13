import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import { forwardRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { radius, usePalette } from '@/theme';
import { Text } from './Text';

export type InputRef = ComponentRef<typeof TextInput>;

export interface InputProps extends TextInputProps {
  label?: string;
  error?: string | null;
  hint?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  right?: React.ReactNode;
}

export const Input = forwardRef<InputRef, InputProps>(function Input({ label, error, hint, icon, right, secureTextEntry, style, ...rest }, ref) {
  const p = usePalette();
  const [focused, setFocused] = useState(false);
  const [reveal, setReveal] = useState(false);
  const secure = secureTextEntry && !reveal;
  return (
    <View style={styles.wrap}>
      {label ? (
        <Text variant="small" tone="muted" style={styles.label}>
          {label}
        </Text>
      ) : null}
      <View
        style={[
          styles.box,
          { backgroundColor: p.card, borderColor: error ? p.danger : focused ? p.accent : p.line },
        ]}>
        {icon ? <Icon name={icon} size={18} color={p.faint} style={{ marginRight: 10 }} /> : null}
        <TextInput
          ref={ref}
          {...rest}
          secureTextEntry={secure}
          onFocus={(e) => {
            setFocused(true);
            rest.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            rest.onBlur?.(e);
          }}
          placeholderTextColor={p.faint}
          accessibilityLabel={rest.accessibilityLabel ?? label ?? rest.placeholder}
          style={[styles.input, { color: p.text }, style, { outlineStyle: 'none' } as object]}
        />
        {secureTextEntry ? (
          <Pressable onPress={() => setReveal((v) => !v)} hitSlop={12} accessibilityRole="button" accessibilityLabel={reveal ? 'Hide password' : 'Show password'} aria-pressed={reveal} style={{ flexShrink: 0, marginLeft: 8 }}>
            <Icon name={reveal ? 'eye-off' : 'eye'} size={20} color={p.faint} />
          </Pressable>
        ) : (
          right
        )}
      </View>
      {error ? (
        <Text variant="small" tone="danger" style={styles.msg}>
          {error}
        </Text>
      ) : hint ? (
        <Text variant="small" tone="faint" style={styles.msg}>
          {hint}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { alignSelf: 'stretch' },
  label: { marginBottom: 6, fontWeight: '600' },
  box: { flexDirection: 'row', alignItems: 'center', borderWidth: 1.5, borderRadius: radius.md, minHeight: 52, paddingHorizontal: 14 },
  input: { flex: 1, minWidth: 0, fontSize: 16, paddingVertical: 12 },
  msg: { marginTop: 6 },
});
