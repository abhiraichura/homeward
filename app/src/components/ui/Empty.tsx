import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import { ActivityIndicator, View } from 'react-native';
import { usePalette } from '@/theme';
import { Button } from './Button';
import { Text } from './Text';

export function Empty({ icon = 'compass', title, text, action, onAction }: { icon?: keyof typeof Ionicons.glyphMap; title: string; text?: string; action?: string; onAction?: () => void }) {
  const p = usePalette();
  return (
    <View style={{ alignItems: 'center', gap: 10, paddingVertical: 36, paddingHorizontal: 12 }}>
      <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: p.cardAlt, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={34} color={p.faint} />
      </View>
      <Text variant="h3" center>
        {title}
      </Text>
      {text ? (
        <Text tone="muted" center style={{ maxWidth: 360 }}>
          {text}
        </Text>
      ) : null}
      {action ? (
        <View style={{ marginTop: 8, alignSelf: 'stretch', maxWidth: 320, width: '100%' }}>
          <Button title={action} onPress={onAction} variant="accent" />
        </View>
      ) : null}
    </View>
  );
}

export function Loading({ label }: { label?: string }) {
  const p = usePalette();
  return (
    <View style={{ alignItems: 'center', padding: 36, gap: 12 }} accessibilityRole="progressbar" accessibilityLabel={label ?? 'Loading'}>
      <ActivityIndicator color={p.accent} size="large" />
      {label ? <Text tone="muted">{label}</Text> : null}
    </View>
  );
}
