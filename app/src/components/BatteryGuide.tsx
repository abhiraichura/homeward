import { Linking, Platform, View } from 'react-native';
import { oemGuideFor } from '@homeward/shared';
import { Banner, Button, Sheet, Text } from './ui';
import { kv } from '@/lib/storage';

/** The phone's maker and brand, on Android only. */
export function androidMaker(): { manufacturer: string | null; brand: string | null } {
  if (Platform.OS !== 'android') return { manufacturer: null, brand: null };
  const c = Platform.constants as unknown as { Manufacturer?: string; Brand?: string };
  return { manufacturer: c.Manufacturer ?? null, brand: c.Brand ?? null };
}

export const batteryGuideDone = () => kv.get<boolean>('batteryGuideDone');
export const markBatteryGuideDone = () => kv.set('batteryGuideDone', true);

/**
 * Step-by-step for keeping Homeward alive when the screen is off. It matters most on Xiaomi, Samsung, Huawei, Oppo and Vivo phones,
 * where the maker closes background apps by default (see dontkillmyapp.com).
 */
export function BatteryGuide({ visible, onClose, onDone }: { visible: boolean; onClose: () => void; onDone?: () => void }) {
  const { manufacturer, brand } = androidMaker();
  const guide = oemGuideFor(manufacturer, brand);
  return (
    <Sheet visible={visible} onClose={onClose} title="Keep trip sharing running" tall>
      <Text tone="muted">
        To save battery, some phones close apps when the screen is off. That can stop your family seeing where you are, right when they are checking. Do these steps once.
      </Text>
      <Banner tone="info" text={Platform.OS === 'android' ? `Steps for ${guide.name}. Menu names can differ a little on your phone.` : 'These steps are for Android phones. iPhones do not need them.'} />
      <View style={{ gap: 12 }}>
        {guide.steps.map((s, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: 10 }}>
            <Text variant="bodyStrong" style={{ width: 22 }}>
              {i + 1}.
            </Text>
            <Text style={{ flex: 1 }}>{s}</Text>
          </View>
        ))}
      </View>
      {Platform.OS !== 'web' ? <Button title="Open Homeward’s settings" icon="settings" variant="soft" onPress={() => void Linking.openSettings()} /> : null}
      <Button
        title="I’ve done this"
        variant="accent"
        onPress={() => {
          void markBatteryGuideDone();
          onDone?.();
          onClose();
        }}
      />
      <Text variant="small" tone="faint" center onPress={() => void Linking.openURL('https://dontkillmyapp.com')} accessibilityRole="link">
        More help for your phone: dontkillmyapp.com
      </Text>
    </Sheet>
  );
}
