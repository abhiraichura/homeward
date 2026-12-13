import { Platform, Pressable, Text, View, useColorScheme } from 'react-native';

/**
 * Shown instead of a blank or technical error screen. It deliberately uses only plain React Native pieces,
 * because it renders when the app's own providers may not exist. It never prints the raw error to the person.
 */
export function CrashScreen({ error, retry }: { error: Error; retry: () => Promise<void> | void }) {
  const dark = useColorScheme() === 'dark';
  const bg = dark ? '#0b1322' : '#f4f6fa';
  const text = dark ? '#eef2fa' : '#0b1b3a';
  const muted = dark ? '#a9b6cc' : '#5d6b85';
  const accent = dark ? '#ff8a38' : '#ff7a1a';
  const onAccent = dark ? '#1a0d00' : '#0b1b3a';

  const msg = String(error?.message ?? '');
  const offline = (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.onLine === false) || /Loading module|Failed to fetch|ChunkLoad|Network request failed|dynamically imported/i.test(msg);
  if (typeof console !== 'undefined') console.error('[crash]', error);

  const again = () => {
    if (offline && Platform.OS === 'web' && typeof location !== 'undefined') location.reload();
    else void retry();
  };

  return (
    <View role="alert" style={{ flex: 1, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14 }}>
      <Text accessibilityRole="header" style={{ color: text, fontSize: 24, fontWeight: '800', textAlign: 'center' }}>
        {offline ? 'No connection right now' : 'Something went wrong'}
      </Text>
      <Text style={{ color: muted, fontSize: 16, lineHeight: 23, textAlign: 'center', maxWidth: 360 }}>
        {offline
          ? 'Homeward could not load this screen. Check your signal or Wi-Fi, then try again. Anything already loaded is still on your screen when you come back.'
          : 'We could not show this screen. Nothing you shared has been lost. Try again, and if it keeps happening, close and reopen Homeward.'}
      </Text>
      <Pressable
        onPress={again}
        accessibilityRole="button"
        accessibilityLabel="Try again"
        style={{ backgroundColor: accent, borderRadius: 14, paddingVertical: 15, paddingHorizontal: 32, marginTop: 8, minWidth: 180, alignItems: 'center' }}>
        <Text style={{ color: onAccent, fontSize: 17, fontWeight: '800' }}>Try again</Text>
      </Pressable>
    </View>
  );
}
