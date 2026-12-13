import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import { View } from 'react-native';
import { MODE_META, readableOn, type TransportMode } from '@homeward/shared';
import { MODE_COLOR } from '@/theme';

export function ModeIcon({ mode, size = 36, muted }: { mode: TransportMode; size?: number; muted?: boolean }) {
  const bg = muted ? '#94a3b8' : MODE_COLOR[mode] ?? MODE_COLOR.other;
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Icon name={MODE_META[mode].icon as keyof typeof Ionicons.glyphMap} size={size * 0.52} color={readableOn(bg)} />
    </View>
  );
}
