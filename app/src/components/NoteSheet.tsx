import { useState } from 'react';
import { Banner, Button, Input, Sheet, Text } from './ui';
import { errorMessage, getApi } from '@/lib/api';

const QUICK = ['Running about 15 minutes late', 'Stopping for food', 'All good, nearly there', 'Phone is low on battery'];

/** A short message to everyone following ("Stopping for lunch"). */
export function NoteSheet({ tripId, visible, onClose, onSent }: { tripId: string; visible: boolean; onClose: () => void; onSent: () => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async (t = text) => {
    if (!t.trim()) return setErr('Write a message first.');
    setBusy(true);
    setErr(null);
    try {
      await getApi().postNote(tripId, t.trim());
      setText('');
      onSent();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Message your family">
      <Text tone="muted">Everyone following this trip gets it as an update.</Text>
      <Input value={text} onChangeText={setText} placeholder="Write a short message" maxLength={280} multiline style={{ minHeight: 70, textAlignVertical: 'top' }} accessibilityLabel="Message" autoFocus />
      <Text variant="caption" tone="muted">
        Or tap one
      </Text>
      {QUICK.map((q) => (
        <Button key={q} title={q} variant="soft" small onPress={() => setText(q)} />
      ))}
      {err ? <Banner tone="danger" text={err} /> : null}
      <Button title="Send" variant="accent" loading={busy} onPress={() => send()} testID="note-send" />
    </Sheet>
  );
}
