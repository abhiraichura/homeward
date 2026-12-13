import { useEffect, useState } from 'react';
import { Linking, Pressable, ScrollView, View } from 'react-native';
import { EMERGENCY, EMERGENCY_COUNTRIES, emergencyDialNumber, emergencyLines } from '@homeward/shared';
import { Banner, Button, Card, Input, Sheet, Text } from './ui';
import { errorMessage, getApi } from '@/lib/api';
import { deviceRegion, savedEmergencyCountry, saveEmergencyCountry } from '@/lib/region';
import { currentPosition } from '@/lib/tracking';
import { usePalette } from '@/theme';

/** Who to call first, for the country the phone is set to (changeable, because people travel). */
function EmergencyCall() {
  const p = usePalette();
  const [code, setCode] = useState<string | null>(deviceRegion());
  const [pick, setPick] = useState(false);
  useEffect(() => {
    void savedEmergencyCountry().then((c) => c && setCode(c));
  }, []);
  const lines = emergencyLines(code);
  const dial = emergencyDialNumber(code);
  const known = code && EMERGENCY[code];
  return (
    <Card style={{ gap: 12, borderColor: p.danger, borderWidth: 1.5 }}>
      <Text variant="bodyStrong">If you are in danger, call for help first</Text>
      {known ? (
        <View style={{ gap: 4 }}>
          <Text variant="small" tone="muted">
            Emergency numbers in {known.name}
          </Text>
          {lines.map((l) => (
            <Text key={l.label + l.number}>
              {l.label}: <Text variant="bodyStrong">{l.number}</Text>
            </Text>
          ))}
        </View>
      ) : (
        <Text tone="muted">Call your local emergency number. 112 works from many mobile phones around the world, but not everywhere.</Text>
      )}
      {dial ? <Button title={`Call ${dial}`} icon="call" variant="danger" onPress={() => void Linking.openURL(`tel:${dial}`)} testID="sos-call" /> : null}
      <Pressable onPress={() => setPick(true)} accessibilityRole="button" accessibilityLabel="Change country for emergency numbers" hitSlop={8}>
        <Text variant="small" tone="accent" style={{ fontWeight: '700' }}>
          {known ? 'In a different country? Change' : 'Choose a country to see its numbers'}
        </Text>
      </Pressable>
      <Text variant="small" tone="faint">
        Homeward cannot call emergency services for you. These numbers come from a public list and may be out of date.
      </Text>
      <Sheet visible={pick} onClose={() => setPick(false)} title="Which country are you in?" tall>
        <ScrollView style={{ maxHeight: 420 }}>
          {EMERGENCY_COUNTRIES.map((c) => (
            <Pressable
              key={c.code}
              onPress={() => {
                setCode(c.code);
                void saveEmergencyCountry(c.code);
                setPick(false);
              }}
              accessibilityRole="button"
              style={{ paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: p.line }}>
              <Text style={{ fontWeight: c.code === code ? '800' : '500' }}>{c.name}</Text>
            </Pressable>
          ))}
        </ScrollView>
      </Sheet>
    </Card>
  );
}

/** Confirm and send an SOS. It goes to everyone following, with the last known position. */
export function SosSheet({ tripId, visible, onClose, onSent }: { tripId: string; visible: boolean; onClose: () => void; onSent: () => void }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      // use a fresh position if we can get one quickly, otherwise the server uses the last one it has
      const pos = await Promise.race([currentPosition(), new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
      await getApi().sos(tripId, { lat: pos?.lat ?? null, lon: pos?.lon ?? null, message: message.trim() || null });
      setMessage('');
      onSent();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Send an SOS">
      <EmergencyCall />
      <Text tone="muted">Sending an SOS alerts everyone following this trip and shares where you are.</Text>
      <Text tone="muted">Add a short message if you can (optional).</Text>
      <Input value={message} onChangeText={setMessage} placeholder="e.g. Car broke down, no injuries" maxLength={300} multiline accessibilityLabel="SOS message" style={{ minHeight: 70, textAlignVertical: 'top' }} />
      {err ? <Banner tone="warning" text={err} /> : null}
      <Button title="Send SOS to everyone following" variant="danger" icon="warning" loading={busy} onPress={send} testID="sos-send" />
      <Button title="Cancel" variant="secondary" onPress={onClose} />
    </Sheet>
  );
}
