import { View } from 'react-native';
import { colorForId, initials, legibleBg, readableOn } from '@homeward/shared';
import { Text } from './Text';

export function Avatar({ name, id, color, size = 44 }: { name: string; id?: string; color?: string; size?: number }) {
  const bg = legibleBg(color ?? colorForId(id ?? name));
  return (
    <View
      accessibilityLabel={name}
      style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: readableOn(bg), fontWeight: '800', fontSize: size * 0.38, lineHeight: size * 0.5 }}>{initials(name)}</Text>
    </View>
  );
}
