import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { Stack, SplashScreen, ThemeProvider, DarkTheme, DefaultTheme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { ConnectionPill } from '@/components/ConnectionPill';
import { ConfirmProvider, ToastProvider } from '@/components/ui';
import { getApi } from '@/lib/api';
import { useKeepPush, useKeepTracking } from '@/lib/keepers';
import { configurePush, disablePush, useNotificationRouting } from '@/lib/push';
import { registerOfflineShell } from '@/lib/offline';
import { persister, queryClient, shouldPersist } from '@/lib/query';
import { RealtimeProvider } from '@/lib/realtime';
import { SessionProvider, useSession } from '@/lib/session';
import { stopTracking } from '@/lib/tracking'; // importing this module also registers the background location task
import { usePalette } from '@/theme';

void SplashScreen.preventAutoHideAsync().catch(() => undefined);
configurePush();

export { CrashScreen as ErrorBoundary } from '@/components/CrashScreen';

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
          persister,
          maxAge: 3 * 24 * 3600_000,
          buster: 'v1',
          dehydrateOptions: { shouldDehydrateQuery: (q) => q.state.status === 'success' && shouldPersist(q.queryKey) },
        }}>
        <SessionProvider
          onLogout={async () => {
            await stopTracking().catch(() => undefined);
            await disablePush(getApi()).catch(() => undefined);
          }}>
          <Shell />
        </SessionProvider>
      </PersistQueryClientProvider>
    </SafeAreaProvider>
  );
}

function Shell() {
  const p = usePalette();
  const { status } = useSession();
  const signedIn = status === 'in';

  useEffect(() => {
    if (status !== 'loading') void SplashScreen.hideAsync().catch(() => undefined);
  }, [status]);

  useEffect(() => {
    registerOfflineShell();
  }, []);

  const nav = {
    ...(p.dark ? DarkTheme : DefaultTheme),
    colors: { ...(p.dark ? DarkTheme : DefaultTheme).colors, background: p.bg, card: p.card, text: p.text, border: p.line, primary: p.accent },
  };

  return (
    <ThemeProvider value={nav}>
      <StatusBar style={p.dark ? 'light' : 'dark'} />
      <RealtimeProvider enabled={signedIn}>
        <ToastProvider>
         <ConfirmProvider>
          <Keepers enabled={signedIn} />
          {status === 'loading' ? (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: p.bg }}>
              {Platform.OS === 'web' ? <ActivityIndicator color={p.accent} size="large" /> : null}
            </View>
          ) : (
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: p.bg } }}>
              <Stack.Protected guard={signedIn}>
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="trip/new" options={{ presentation: 'modal' }} />
                <Stack.Screen name="trip/[id]/index" />
                <Stack.Screen name="trip/[id]/share" options={{ presentation: 'modal' }} />
              </Stack.Protected>
              <Stack.Protected guard={!signedIn}>
                <Stack.Screen name="(auth)" />
              </Stack.Protected>
              <Stack.Screen name="join" />
              <Stack.Screen name="privacy" />
              <Stack.Screen name="safety" />
            </Stack>
          )}
          <ConnectionPill enabled={signedIn} />
         </ConfirmProvider>
        </ToastProvider>
      </RealtimeProvider>
    </ThemeProvider>
  );
}

function Keepers({ enabled }: { enabled: boolean }) {
  useNotificationRouting(enabled);
  useKeepTracking(enabled);
  useKeepPush(enabled);
  return null;
}
