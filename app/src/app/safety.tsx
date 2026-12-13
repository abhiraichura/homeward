import { Linking, View } from 'react-native';
import { SAFETY_SECTIONS } from '@homeward/shared';
import { Button, Card, Header, Screen, Text, useToast } from '@/components/ui';
import { currentServerUrl } from '@/lib/api';

export default function Safety() {
  const toast = useToast();
  return (
    <Screen gap={16}>
      <Header title="Safety and help" subtitle="In plain words" back large />
      {SAFETY_SECTIONS.map((s) => (
        <Card key={s.title} style={{ gap: 8 }}>
          <Text variant="h3" accessibilityRole="header">
            {s.title}
          </Text>
          <View style={{ gap: 8 }}>
            {s.body.map((b) => (
              <Text key={b} tone="muted">
                {b}
              </Text>
            ))}
          </View>
        </Card>
      ))}
      <Button
        title="Report misuse"
        icon="flag"
        variant="secondary"
        onPress={() => Linking.openURL(`${currentServerUrl()}/report`).catch(() => toast.show('Could not open the report page', 'error'))}
        testID="report-misuse"
      />
    </Screen>
  );
}
