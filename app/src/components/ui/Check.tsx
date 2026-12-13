import { Icon } from '@/components/ui/Icon';
import { Pressable, View } from 'react-native';
import { usePalette } from '@/theme';
import { Text } from './Text';

export function Check({ checked, onChange, label, sub }: { checked: boolean; onChange: (v: boolean) => void; label: string; sub?: string }) {
  const p = usePalette();
  return (
    <Pressable onPress={() => onChange(!checked)} accessibilityRole="checkbox" aria-checked={checked} style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
      <View style={{ width: 24, height: 24, borderRadius: 7, borderWidth: 2, borderColor: checked ? p.accent : p.faint, backgroundColor: checked ? p.accent : 'transparent', alignItems: 'center', justifyContent: 'center', marginTop: 1 }}>
        {checked ? <Icon name="checkmark" size={16} color={p.onAccent} /> : null}
      </View>
      <View style={{ flex: 1 }}>
        <Text variant="body">{label}</Text>
        {sub ? (
          <Text variant="small" tone="muted">
            {sub}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}
