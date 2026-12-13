import { Icon } from '@/components/ui/Icon';
import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { readableOn } from '@homeward/shared';
import { usePalette } from '@/theme';
import { Text } from './Text';

type Kind = 'info' | 'success' | 'error';
interface ToastApi {
  show(message: string, kind?: Kind): void;
}
const Ctx = createContext<ToastApi>({ show: () => undefined });
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const p = usePalette();
  const insets = useSafeAreaInsets();
  const [toast, setToast] = useState<{ message: string; kind: Kind; id: number } | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const show = useCallback(
    (message: string, kind: Kind = 'info') => {
      if (timer.current) clearTimeout(timer.current);
      setToast({ message, kind, id: Date.now() });
      Animated.timing(opacity, { toValue: 1, duration: 160, useNativeDriver: Platform.OS !== 'web' }).start();
      timer.current = setTimeout(() => {
        Animated.timing(opacity, { toValue: 0, duration: 220, useNativeDriver: Platform.OS !== 'web' }).start(() => setToast(null));
      }, kind === 'error' ? 5000 : 2600);
    },
    [opacity],
  );
  const api = useMemo(() => ({ show }), [show]);
  const bg = toast?.kind === 'error' ? p.danger : toast?.kind === 'success' ? p.success : p.brand;
  return (
    <Ctx.Provider value={api}>
      {children}
      {toast ? (
        <View pointerEvents="none" style={[styles.host, { bottom: insets.bottom + 84 }]}>
          <Animated.View style={[styles.toast, { backgroundColor: bg, opacity }]} accessibilityLiveRegion="polite">
            <Icon name={toast.kind === 'error' ? 'alert-circle' : toast.kind === 'success' ? 'checkmark-circle' : 'information-circle'} size={18} color={readableOn(bg)} />
            <Text variant="small" style={{ color: readableOn(bg), fontWeight: '600', flexShrink: 1 }}>
              {toast.message}
            </Text>
          </Animated.View>
        </View>
      ) : null}
    </Ctx.Provider>
  );
}

const styles = StyleSheet.create({
  host: { position: 'absolute', left: 0, right: 0, alignItems: 'center', paddingHorizontal: 16 },
  toast: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14, maxWidth: 520, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 10, shadowOffset: { width: 0, height: 4 } },
});
