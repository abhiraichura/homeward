import { Icon } from '@/components/ui/Icon';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { radius, usePalette } from '@/theme';
import { Text } from './Text';

/** A bottom sheet on phones and a centred dialog on wide screens. */
export function Sheet({ visible, onClose, title, children, tall }: { visible: boolean; onClose: () => void; title?: string; children: React.ReactNode; tall?: boolean }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const wide = width >= 700;
  return (
    <Modal visible={visible} animationType={wide ? 'fade' : 'slide'} transparent onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable style={[styles.scrim, { backgroundColor: p.overlay, justifyContent: wide ? 'center' : 'flex-end', alignItems: wide ? 'center' : 'stretch' }]} onPress={onClose} accessibilityLabel="Close">
          <Pressable
            onPress={() => undefined}
            style={[
              styles.sheet,
              { backgroundColor: p.bg, paddingBottom: Math.max(insets.bottom, 16), maxHeight: height * (tall ? 0.92 : 0.82) },
              wide && { width: 560, borderRadius: radius.xl },
            ]}>
            <View style={styles.head}>
              <Text variant="h2" style={{ flex: 1 }} numberOfLines={1} accessibilityRole="header">
                {title}
              </Text>
              <Pressable onPress={onClose} hitSlop={12} accessibilityLabel="Close" accessibilityRole="button">
                <Icon name="close-circle" size={28} color={p.faint} />
              </Pressable>
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 8, gap: 14 }}>
              {children}
            </ScrollView>
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  scrim: { flex: 1 },
  sheet: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingTop: 8 },
  head: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 12 },
});
