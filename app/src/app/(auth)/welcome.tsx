import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BrandMark } from '@/components/Brand';
import { Banner, Button, Input, Sheet, Text } from '@/components/ui';
import { currentServerUrl, errorMessage, setServerUrl } from '@/lib/api';
import { defaultApiUrl } from '@/lib/config';

const POINTS: Array<{ icon: keyof typeof Ionicons.glyphMap; title: string; text: string }> = [
  { icon: 'time', title: 'A real arrival time', text: 'Live from their phone or the flight feed, not a guess.' },
  { icon: 'notifications', title: 'Alerts that sound like people', text: '“Sara reached Danbury. About 20 minutes to go.” Only as often as you choose.' },
  { icon: 'shield-checkmark', title: 'Private by design', text: 'Only while a trip is on, only for people they pick, stoppable with one tap.' },
];

export default function Welcome() {
  const insets = useSafeAreaInsets();
  const [serverOpen, setServerOpen] = useState(false);
  return (
    <View role="main" style={{ flex: 1, backgroundColor: '#0b1b3a' }}>
      <ScrollView contentContainerStyle={{ flexGrow: 1, alignItems: 'center', paddingTop: insets.top + 36, paddingBottom: insets.bottom + 24, paddingHorizontal: 24 }}>
        <View style={{ width: '100%', maxWidth: 460, flex: 1, gap: 28 }}>
          <BrandMark onDark />
          <View style={{ gap: 12 }}>
            <Text variant="display" style={{ color: '#fff' }} accessibilityRole="header">
              Know they got there.
            </Text>
            <Text style={{ color: '#b8c6e4', fontSize: 18, lineHeight: 26 }}>
              Follow a trip by car, train, bus, ferry or plane, without the phone calls. Built for families.
            </Text>
          </View>
          <View style={{ gap: 18 }}>
            {POINTS.map((pt) => (
              <View key={pt.title} style={{ flexDirection: 'row', gap: 14 }}>
                <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={pt.icon} size={21} color="#ff9a4d" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong" style={{ color: '#fff' }}>
                    {pt.title}
                  </Text>
                  <Text variant="small" style={{ color: '#9fb0d3' }}>
                    {pt.text}
                  </Text>
                </View>
              </View>
            ))}
          </View>
          <View style={{ flex: 1, minHeight: 12 }} />
          <View style={{ gap: 12 }}>
            <Button title="Create an account" variant="accent" onPress={() => router.push('/signup')} testID="welcome-signup" />
            <Button title="Sign in" variant="onDark" onPress={() => router.push('/login')} testID="welcome-login" />
            <Pressable onPress={() => router.push('/privacy')} hitSlop={10} accessibilityRole="link" style={{ alignSelf: 'center' }}>
              <Text variant="small" style={{ color: '#7f92bb', textDecorationLine: 'underline' }}>
                Privacy, in plain words
              </Text>
            </Pressable>
            {Platform.OS !== 'web' ? (
              <Pressable onPress={() => setServerOpen(true)} hitSlop={10} accessibilityRole="button" style={{ alignSelf: 'center', paddingTop: 6 }}>
                <Text variant="small" style={{ color: '#7f92bb' }}>
                  Server: {currentServerUrl().replace(/^https?:\/\//, '')} · Change
                </Text>
              </Pressable>
            ) : null}
          </View>
        </View>
      </ScrollView>
      <ServerSheet visible={serverOpen} onClose={() => setServerOpen(false)} />
    </View>
  );
}

function ServerSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const [url, setUrl] = useState(currentServerUrl());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (value: string | null) => {
    setBusy(true);
    setErr(null);
    try {
      const next = await setServerUrl(value);
      // make sure it really is a Homeward server before we trust it
      const r = await fetch(`${next}/api/config`).then((x) => x.json()).catch(() => null);
      if (!r || typeof r.name !== 'string' || !r.features) {
        await setServerUrl(null);
        setUrl(defaultApiUrl());
        throw new Error('That address did not answer like a Homeward server. Check it and try again.');
      }
      setUrl(next);
      onClose();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Server">
      <Text tone="muted">Using your own Homeward server? Enter its address. Everyone sharing trips together should use the same server.</Text>
      <Input label="Server address" value={url} onChangeText={setUrl} autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://homeward.example.com" />
      {err ? <Banner tone="danger" text={err} /> : null}
      <Button title="Save" variant="accent" loading={busy} onPress={() => save(url)} />
      <Button title="Use the default" variant="ghost" onPress={() => save(null)} />
    </Sheet>
  );
}
