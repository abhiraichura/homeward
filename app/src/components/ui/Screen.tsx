import { Icon } from '@/components/ui/Icon';
import { router } from 'expo-router';
import { KeyboardAvoidingView, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, View, useWindowDimensions, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePalette } from '@/theme';
import { Text } from './Text';

export const MAX_WIDTH = 760;

export function useWide() {
  const { width } = useWindowDimensions();
  return width >= 980;
}

export interface ScreenProps {
  children: React.ReactNode;
  /** Scrolls the content (default). Set false for screens that manage their own scrolling. */
  scroll?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** Content max width on large screens. */
  maxWidth?: number;
  contentStyle?: StyleProp<ViewStyle>;
  /** Reserve space for a bottom tab bar. */
  tabs?: boolean;
  /** Don't pad at the top (a header or map is flush against the status bar). */
  flushTop?: boolean;
  gap?: number;
}

export function Screen({ children, scroll = true, onRefresh, refreshing, maxWidth = MAX_WIDTH, contentStyle, flushTop, gap = 16 }: ScreenProps) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const inner: StyleProp<ViewStyle> = [styles.inner, { maxWidth, gap }, contentStyle];
  return (
    <View role="main" style={{ flex: 1, backgroundColor: p.bg, paddingTop: flushTop ? 0 : insets.top }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        {scroll ? (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: insets.bottom + 24, paddingHorizontal: 16, alignItems: 'center' }}
            refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={p.accent} /> : undefined}
            showsVerticalScrollIndicator={false}>
            <View style={inner}>{children}</View>
          </ScrollView>
        ) : (
          <View style={{ flex: 1, alignItems: 'center' }}>
            <View style={[inner, { flex: 1, width: '100%' }]}>{children}</View>
          </View>
        )}
      </KeyboardAvoidingView>
    </View>
  );
}

export function Header({ title, subtitle, back, right, large }: { title: string; subtitle?: string | null; back?: boolean | (() => void); right?: React.ReactNode; large?: boolean }) {
  const p = usePalette();
  return (
    <View style={styles.header}>
      {back ? (
        <Pressable
          onPress={() => (typeof back === 'function' ? back() : router.canGoBack() ? router.back() : router.replace('/'))}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="Back"
          style={[styles.back, { backgroundColor: p.card, borderColor: p.line }]}>
          <Icon name="chevron-back" size={22} color={p.text} />
        </Pressable>
      ) : null}
      <View style={{ flex: 1 }}>
        <Text variant={large ? 'title' : 'h2'} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? (
          <Text variant="small" tone="muted" numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
}

export function Section({ title, action, onAction, children }: { title: string; action?: string; onAction?: () => void; children: React.ReactNode }) {
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text variant="caption" tone="muted" accessibilityRole="header">
          {title}
        </Text>
        {action ? (
          <Pressable onPress={onAction} hitSlop={8} accessibilityRole="button">
            <Text variant="small" tone="accent" style={{ fontWeight: '700' }}>
              {action}
            </Text>
          </Pressable>
        ) : null}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  inner: { width: '100%', paddingTop: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 },
  back: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
