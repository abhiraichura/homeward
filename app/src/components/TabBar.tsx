import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import type { BottomTabBarProps } from 'expo-router/js-tabs';
import * as Haptics from 'expo-haptics';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { usePalette } from '@/theme';
import { Text } from './ui';

type Icon = keyof typeof Ionicons.glyphMap;
export const TAB_ICONS: Record<string, { on: Icon; off: Icon }> = {
  index: { on: 'navigate', off: 'navigate-outline' },
  explore: { on: 'compass', off: 'compass-outline' },
  family: { on: 'people', off: 'people-outline' },
  settings: { on: 'settings', off: 'settings-outline' },
};

/** Our own bottom bar, so labels and icons look and size the same on iOS, Android and the web. */
export function TabBar({ state, descriptors, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const p = usePalette();
  return (
    <View role="navigation" aria-label="Main" style={[styles.bar, { backgroundColor: p.card, borderTopColor: p.line, paddingBottom: Math.max(insets.bottom, 8) }]}>
      <View accessibilityRole="tablist" style={{ flex: 1, flexDirection: 'row' }}>
      {state.routes.map((route, index) => {
        const focused = state.index === index;
        const opts = descriptors[route.key]?.options ?? {};
        const title = typeof opts.title === 'string' ? opts.title : route.name;
        const icon = TAB_ICONS[route.name] ?? { on: 'ellipse', off: 'ellipse-outline' };
        const color = focused ? p.accentText : p.faint;
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityLabel={title}
            aria-selected={focused}
            testID={`tab-${route.name}`}
            onPress={() => {
              const e = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
              if (!focused && !e.defaultPrevented) {
                if (Platform.OS !== 'web') void Haptics.selectionAsync().catch(() => undefined);
                navigateToTab(route.key);
              }
            }}
            onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
            style={({ pressed }) => [styles.item, pressed && { opacity: 0.7 }]}>
            <Icon name={focused ? icon.on : icon.off} size={24} color={color} />
            <Text style={{ color, fontSize: 12, lineHeight: 16, fontWeight: focused ? '700' : '600' }}>{title}</Text>
          </Pressable>
        );
      })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 },
  item: { flex: 1, alignItems: 'center', gap: 3, paddingVertical: 2 },
});
