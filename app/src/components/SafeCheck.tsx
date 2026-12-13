import { useState } from 'react';
import { View } from 'react-native';
import { CHECK_GRACE_OPTIONS, CHECK_WAIT_MIN, nextClockTime, parseClockInput, type TripView } from '@homeward/shared';
import { Banner, Button, Input, Segmented, Text, useToast } from '@/components/ui';
import { errorMessage, getApi } from '@/lib/api';
import { useFmt } from '@/lib/format';
import { primeTrip } from '@/lib/query';

export type CheckGrace = (typeof CHECK_GRACE_OPTIONS)[number] | null;

const WORD: Record<string, string> = { off: 'Off', '30': '30 min', '60': '1 hour', '120': '2 hours' };
const LONG: Record<number, string> = { 30: '30 minutes', 60: 'an hour', 120: 'two hours' };

const toKey = (v: CheckGrace) => (v == null ? 'off' : String(v));
const fromKey = (k: string): CheckGrace => (k === 'off' ? null : (Number(k) as CheckGrace));

/** The traveller's choice: should Homeward ask "are you OK?" if they are late, and how late. Off unless they turn it on. */
export function SafeCheckPicker({ value, onChange, disabled }: { value: CheckGrace; onChange: (v: CheckGrace) => void; disabled?: boolean }) {
  return (
    <View style={{ gap: 10 }}>
      <Text variant="bodyStrong">If I’m late, check on me</Text>
      <Segmented value={toKey(value)} onChange={(k) => !disabled && onChange(fromKey(k))} options={['off', ...CHECK_GRACE_OPTIONS.map(String)].map((k) => ({ value: k, label: WORD[k]! }))} />
      <Text variant="small" tone="muted">
        {value == null
          ? 'Off. Nobody is told anything just because you are late.'
          : `If you haven’t arrived ${LONG[value]} after the expected time, Homeward asks you “Are you OK?”. If you don’t answer within ${CHECK_WAIT_MIN} minutes, the people following are told where you were last seen. Nothing is sent while sharing is paused.`}
      </Text>
    </View>
  );
}

/**
 * "I should be there by 6". Optional: without it the ticket time, or the first estimate once the trip is under way, is what counts.
 * The time is read the way people write it and shown back as a full day and time before it is saved, so "6" is never a surprise.
 * `base` is the moment the trip is expected to be under way, so a trip planned for tomorrow gets tomorrow's 6 o'clock.
 */
export function ExpectedByField({ expectedBy, base, onChange }: { expectedBy: string | null; base: number; onChange: (iso: string | null) => Promise<boolean> }) {
  const f = useFmt();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const parsed = parseClockInput(text);
  const when = parsed ? new Date(nextClockTime(parsed, base, -new Date(base).getTimezoneOffset())).toISOString() : null;
  const run = async (iso: string | null) => {
    setBusy(true);
    try {
      if (await onChange(iso)) setText(''); // what they typed stays if it was refused, so they can fix it
    } finally {
      setBusy(false);
    }
  };
  if (expectedBy) {
    return (
      <View style={{ gap: 8 }}>
        <Text variant="bodyStrong">You said you’ll be there by {f.dayTime(expectedBy)}</Text>
        <Text variant="small" tone="muted">
          Homeward counts from this time, not the ticket or the estimate.
        </Text>
        <Button title="Use the ticket time or estimate instead" variant="soft" small full={false} loading={busy} onPress={() => void run(null)} />
      </View>
    );
  }
  return (
    <View style={{ gap: 8 }}>
      <Input label="I should be there by (optional)" value={text} onChangeText={setText} placeholder="6:30 pm" maxLength={10} keyboardType="numbers-and-punctuation" />
      {text.trim() && !parsed ? (
        <Text variant="small" tone="danger">
          Write a time like 18:30 or 6:30 pm.
        </Text>
      ) : when ? (
        <Text variant="small" tone="muted">
          That is {f.dayTime(when)}.
        </Text>
      ) : (
        <Text variant="small" tone="muted">
          If you leave this empty, Homeward counts from the ticket time, or the first estimate once you are on your way.
        </Text>
      )}
      {when ? <Button title="Use this time" variant="soft" small full={false} loading={busy} onPress={() => void run(when)} /> : null}
    </View>
  );
}

/**
 * Shown on the traveller's own trip screen while a check is open. Asking comes first and is private: the people following
 * are told nothing until the traveller has had time to answer.
 */
export function AreYouOk({ view, onFinish }: { view: TripView; onFinish: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState<string>('60');
  const kind = view.state.check;
  if (view.viewer.role !== 'traveler' || view.trip.status !== 'active' || !kind) return null;

  const answer = async () => {
    setBusy(true);
    try {
      const fresh = await getApi().checkIn(view.trip.id, Number(again) as 30 | 60 | 120);
      primeTrip(fresh);
      toast.show(kind === 'alerted' ? 'Thanks. Your followers have been told you are OK.' : 'Thanks. We won’t ask again for now.', 'success');
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 12 }} testID="are-you-ok">
      <Banner
        tone={kind === 'alerted' ? 'danger' : 'warning'}
        icon={kind === 'alerted' ? 'alert-circle' : 'help-circle'}
        title={kind === 'alerted' ? 'Your followers have been told' : 'Are you OK?'}
        text={
          kind === 'alerted'
            ? 'You haven’t arrived and didn’t answer, so the people following were told where you were last seen. Tell them you are OK and they will be told.'
            : `You haven’t arrived yet. Tell us you are OK. If we don’t hear from you in ${CHECK_WAIT_MIN} minutes, the people following will be told.`
        }
      />
      <View style={{ gap: 8 }}>
        <Text variant="small" tone="muted">
          Ask me again in
        </Text>
        <Segmented value={again} onChange={setAgain} options={CHECK_GRACE_OPTIONS.map((m) => ({ value: String(m), label: WORD[String(m)]! }))} />
      </View>
      <Button title="I’m OK" icon="checkmark-circle" variant="accent" loading={busy} onPress={answer} testID="check-ok" />
      <Button title="I’ve arrived" icon="flag" variant="soft" onPress={onFinish} />
    </View>
  );
}
