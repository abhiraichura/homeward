import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { Button } from './Button';
import { Sheet } from './Sheet';
import { Text } from './Text';

export interface ConfirmOptions {
  title: string;
  text?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

type Confirm = (o: ConfirmOptions) => Promise<boolean>;
const Ctx = createContext<Confirm>(async () => false);

/** `await confirm({ title: 'Delete?' })`. Works the same on iOS, Android and the web (Alert.alert does nothing on web). */
export const useConfirm = () => useContext(Ctx);

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolver = useRef<((v: boolean) => void) | null>(null);

  const confirm = useCallback<Confirm>((o) => {
    resolver.current?.(false);
    setOpts(o);
    return new Promise<boolean>((resolve) => {
      resolver.current = resolve;
    });
  }, []);

  const finish = (v: boolean) => {
    resolver.current?.(v);
    resolver.current = null;
    setOpts(null);
  };
  const value = useMemo(() => confirm, [confirm]);

  return (
    <Ctx.Provider value={value}>
      {children}
      <Sheet visible={!!opts} onClose={() => finish(false)} title={opts?.title}>
        {opts?.text ? <Text tone="muted">{opts.text}</Text> : null}
        <View style={{ gap: 10, paddingTop: 4 }}>
          <Button title={opts?.confirmLabel ?? 'Confirm'} variant={opts?.danger ? 'danger' : 'accent'} onPress={() => finish(true)} testID="confirm-yes" />
          <Button title={opts?.cancelLabel ?? 'Cancel'} variant="secondary" onPress={() => finish(false)} testID="confirm-no" />
        </View>
      </Sheet>
    </Ctx.Provider>
  );
}
