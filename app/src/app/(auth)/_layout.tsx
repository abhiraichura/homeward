import { Stack } from 'expo-router';
import { usePalette } from '@/theme';

// "forgot" sorts before "welcome", so say where the group starts.
export const unstable_settings = { initialRouteName: 'welcome' };

export default function AuthLayout() {
  const p = usePalette();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: p.bg } }} />;
}
