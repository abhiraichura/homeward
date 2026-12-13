import { Icon } from '@/components/ui/Icon';
import { router } from 'expo-router';
import { Tabs } from 'expo-router/js-tabs';
import { useEffect } from 'react';
import { TAB_ICONS, TabBar } from '@/components/TabBar';
import { useWide } from '@/components/ui';
import { kv } from '@/lib/storage';
import { usePalette } from '@/theme';

const TABS = [
  { name: 'index', title: 'Trips' },
  { name: 'explore', title: 'Explore' },
  { name: 'family', title: 'Family' },
  { name: 'settings', title: 'Settings' },
] as const;

export default function TabsLayout() {
  const p = usePalette();
  const wide = useWide();

  // someone opened a trip link before signing in: take them there now
  useEffect(() => {
    void kv.get<string>('pendingPath').then((path) => {
      if (path && /^\/trip\/[^/]+$/.test(path)) {
        void kv.remove('pendingPath');
        router.push(path as never);
      }
    });
  }, []);

  return (
    <Tabs
      tabBar={wide ? undefined : (props) => <TabBar {...props} />}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: p.accent,
        tabBarInactiveTintColor: p.faint,
        tabBarPosition: wide ? 'left' : 'bottom',
        tabBarVariant: wide ? 'material' : 'uikit',
        tabBarStyle: { backgroundColor: p.card, borderColor: p.line },
        tabBarLabelStyle: { fontWeight: '600', fontSize: 12, lineHeight: 16 },
        sceneStyle: { backgroundColor: p.bg },
      }}>
      {TABS.map((t) => (
        <Tabs.Screen
          key={t.name}
          name={t.name}
          options={{
            title: t.title,
            tabBarIcon: ({ focused, color, size }) => <Icon name={focused ? TAB_ICONS[t.name]!.on : TAB_ICONS[t.name]!.off} size={size} color={color as string} />,
            tabBarAccessibilityLabel: t.title,
          }}
        />
      ))}
    </Tabs>
  );
}
