import { Icon } from '@/components/ui/Icon';
import { View } from 'react-native';
import { Text } from './ui';

export function BrandMark({ size = 56, onDark }: { size?: number; onDark?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <View style={{ width: size, height: size, borderRadius: size * 0.3, backgroundColor: '#ff7a1a', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="home" size={size * 0.52} color="#0b1b3a" />
      </View>
      <Text variant="h2" style={{ color: onDark ? '#fff' : undefined, fontSize: size * 0.46, lineHeight: size * 0.6 }}>
        Homeward
      </Text>
    </View>
  );
}
