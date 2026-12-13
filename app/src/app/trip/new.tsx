import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { type TransportMode } from '@homeward/shared';
import { LegEditor } from '@/components/LegEditor';
import { SafeCheckPicker, type CheckGrace } from '@/components/SafeCheck';
import { WatcherEditor, draftToWatcherInput, type WatcherDraft } from '@/components/WatcherEditor';
import { Banner, Button, Card, Check, Chip, Header, Input, Screen, Sheet, Text, useConfirm, useToast } from '@/components/ui';
import { errorMessage, getApi } from '@/lib/api';
import { useCircles, useConfig } from '@/lib/hooks';
import { draftsFromImport, draftToInput, emptyLeg, hasErrors, suggestTitle, validateLegs, type LegDraft } from '@/lib/legs';
import { primeTrip } from '@/lib/query';
import { useUser } from '@/lib/session';
import { usePalette } from '@/theme';

type Start = 'now' | 'auto' | 'later';

export default function NewTrip() {
  const p = usePalette();
  const user = useUser();
  const toast = useToast();
  const confirm = useConfirm();
  const circles = useCircles();
  const config = useConfig();
  const [step, setStep] = useState(0);
  const [legs, setLegs] = useState<LegDraft[]>(() => [emptyLeg('car')]);
  const [watchers, setWatchers] = useState<WatcherDraft[]>([]);
  const [title, setTitle] = useState('');
  const [start, setStart] = useState<Start>('now');
  const [consent, setConsent] = useState(false);
  const [checkGrace, setCheckGrace] = useState<CheckGrace>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [paste, setPaste] = useState(false);

  const errors = useMemo(() => validateLegs(legs), [legs]);
  const feats = config.data?.features ?? { sms: false, whatsapp: false, email: false, registration: true, expoPush: false, webPushKey: null, flightLookup: 'none', liveFlights: false, discovery: true };
  const first = legs[0];
  const canAuto = !!first?.schedDep && Date.parse(first.schedDep) > Date.now();

  const patchLeg = (i: number, next: LegDraft) => setLegs((ls) => ls.map((l, j) => (j === i ? next : l)));
  const addLeg = (mode: TransportMode = 'car') => setLegs((ls) => [...ls, emptyLeg(mode, ls[ls.length - 1])]);
  const removeLeg = (i: number) => setLegs((ls) => ls.filter((_, j) => j !== i));
  const moveLeg = (i: number, dir: -1 | 1) =>
    setLegs((ls) => {
      const j = i + dir;
      if (j < 0 || j >= ls.length) return ls;
      const copy = [...ls];
      [copy[i], copy[j]] = [copy[j]!, copy[i]!];
      return copy;
    });

  const next = () => {
    setErr(null);
    if (step === 0) {
      setShowErrors(true);
      if (hasErrors(errors)) return setErr('A few things need fixing before we can continue. They are marked below.');
      if (!title) setTitle(suggestTitle(legs));
    }
    setStep((s) => Math.min(2, s + 1));
  };

  const create = async () => {
    if (!consent) return setErr('Please confirm that you are happy for these people to follow the trip.');
    setBusy(true);
    setErr(null);
    try {
      const view = await getApi().createTrip({
        title: title.trim() || suggestTitle(legs),
        legs: legs.map(draftToInput),
        watchers: watchers.map(draftToWatcherInput),
        autoStart: start === 'auto',
        startNow: start === 'now',
        consent: true,
        checkGraceMin: checkGrace,
      });
      primeTrip(view);
      toast.show(start === 'now' ? 'Trip started' : 'Trip saved', 'success');
      router.replace(`/trip/${view.trip.id}`);
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
    }
  };

  const leave = async () => {
    const touched = legs.some((l) => l.from || l.to) || watchers.length > 0;
    if (!touched || (await confirm({ title: 'Discard this trip?', text: 'What you have entered so far will be lost.', confirmLabel: 'Discard', danger: true }))) {
      router.canGoBack() ? router.back() : router.replace('/');
    }
  };

  const labels = ['Route', 'Who follows', 'Start'];
  return (
    <Screen>
      <Header title="Plan a trip" subtitle={`Step ${step + 1} of 3 · ${labels[step]}`} back={leave} />
      <View style={{ flexDirection: 'row', gap: 6 }} accessibilityRole="progressbar" accessibilityLabel={`Step ${step + 1} of 3`} accessibilityValue={{ min: 1, max: 3, now: step + 1 }}>
        {labels.map((l, i) => (
          <View key={l} style={{ flex: 1, height: 5, borderRadius: 3, backgroundColor: i <= step ? p.accent : p.cardAlt }} />
        ))}
      </View>

      {step === 0 ? (
        <>
          <Button title="Paste a booking confirmation" icon="clipboard" variant="soft" onPress={() => setPaste(true)} />
          {legs.map((l, i) => (
            <LegEditor key={l.key} draft={l} index={i} count={legs.length} errors={showErrors ? errors[i] ?? {} : {}} onChange={(n) => patchLeg(i, n)} onRemove={() => removeLeg(i)} onMove={(d) => moveLeg(i, d)} />
          ))}
          <Button title="Add another leg" icon="add" variant="secondary" onPress={() => addLeg(legs[legs.length - 1]?.mode === 'flight' ? 'car' : 'flight')} testID="add-leg" />
          <Text variant="small" tone="faint">
            A journey can have several legs, like a drive to the airport, a flight, then a train. Family sees the whole thing as one trip.
          </Text>
        </>
      ) : null}

      {step === 1 ? (
        <>
          <Text tone="muted">Choose who can follow this trip. They see where you are and when you will arrive, only while the trip is on. You can change this any time.</Text>
          <WatcherEditor value={watchers} onChange={setWatchers} circles={circles.data ?? []} selfId={user.id} features={{ sms: feats.sms, whatsapp: feats.whatsapp, email: feats.email }} />
          {!watchers.length ? <Banner tone="info" text="Nobody is following yet. You can add people now, or after the trip is created." /> : null}
        </>
      ) : null}

      {step === 2 ? (
        <>
          <Input label="Trip name" value={title} onChangeText={setTitle} maxLength={80} placeholder={suggestTitle(legs)} />
          <Card style={{ gap: 14 }}>
            <Text variant="bodyStrong">When should sharing begin?</Text>
            <View style={{ gap: 10 }}>
              <StartOption selected={start === 'now'} onPress={() => setStart('now')} title="Start now" text="Family can follow straight away." />
              <StartOption selected={start === 'auto'} disabled={!canAuto} onPress={() => setStart('auto')} title="Start automatically" text={canAuto ? 'Sharing begins shortly before the first departure.' : 'Needs a departure time in the future.'} />
              <StartOption selected={start === 'later'} onPress={() => setStart('later')} title="Save for later" text="Nothing is shared until you press Start on the trip." />
            </View>
          </Card>
          <Card>
            <SafeCheckPicker value={checkGrace} onChange={setCheckGrace} />
          </Card>
          <Card style={{ gap: 10 }}>
            <Text variant="bodyStrong">Summary</Text>
            <Text tone="muted">
              {legs.length} {legs.length === 1 ? 'leg' : 'legs'} · {watchers.length ? `${watchers.length} ${watchers.length === 1 ? 'person' : 'people'} following` : 'nobody following yet'}
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {watchers.map((w) => (
                <Chip key={w.id} label={w.name} tone="neutral" icon={w.kind === 'link' ? 'link' : 'person'} />
              ))}
            </View>
          </Card>
          <Check
            checked={consent}
            onChange={setConsent}
            label="I’m happy for these people to follow this trip"
            sub="They will see my live location and arrival time while it runs. I can pause or stop at any time."
          />
        </>
      ) : null}

      {err ? <Banner tone="danger" text={err} /> : null}

      <View style={{ flexDirection: 'row', gap: 10 }}>
        {step > 0 ? <Button title="Back" variant="secondary" full={false} style={{ flex: 1 }} onPress={() => { setErr(null); setStep(step - 1); }} /> : null}
        {step < 2 ? (
          <Button title="Continue" variant="accent" full={false} style={{ flex: 2 }} onPress={next} testID="wizard-next" />
        ) : (
          <Button title={start === 'now' ? 'Start trip' : 'Save trip'} variant="accent" full={false} style={{ flex: 2 }} loading={busy} onPress={create} testID="wizard-create" />
        )}
      </View>

      <PasteSheet
        visible={paste}
        onClose={() => setPaste(false)}
        onUse={(found) => {
          setLegs((cur) => (cur.every((l) => !l.from && !l.to) ? found : [...cur, ...found]));
          setPaste(false);
          setShowErrors(false);
        }}
      />
    </Screen>
  );
}

function StartOption({ selected, onPress, title, text, disabled }: { selected: boolean; onPress: () => void; title: string; text: string; disabled?: boolean }) {
  const p = usePalette();
  return (
    <Card
      onPress={disabled ? undefined : onPress}
      aria-selected={selected}
      aria-disabled={!!disabled}
      style={{ gap: 2, borderColor: selected ? p.accent : p.line, borderWidth: selected ? 2 : 1, opacity: disabled ? 0.5 : 1 }}>
      <Text variant="bodyStrong">{title}</Text>
      <Text variant="small" tone="muted">
        {text}
      </Text>
    </Card>
  );
}

function PasteSheet({ visible, onClose, onUse }: { visible: boolean; onClose: () => void; onUse: (legs: LegDraft[]) => void }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [found, setFound] = useState<{ legs: LegDraft[]; warnings: string[]; confidence: 'high' | 'medium' | 'low' } | null>(null);

  const reset = () => {
    setText('');
    setFound(null);
    setErr(null);
  };
  const run = async () => {
    if (text.trim().length < 10) return setErr('Paste the text of your booking confirmation first.');
    setBusy(true);
    setErr(null);
    setFound(null);
    try {
      const r = await getApi().importText(text);
      if (!r.legs.length) setErr('No flights found in that text. Paste the whole confirmation email, including flight numbers like BA117.');
      else setFound({ legs: draftsFromImport(r), warnings: r.warnings, confidence: r.confidence });
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={() => { reset(); onClose(); }} title="Paste a booking" tall>
      <Text tone="muted">Copy the text of a flight confirmation email and paste it here. Homeward finds the flights, airports and times. You check them before anything is saved.</Text>
      <Input value={text} onChangeText={setText} multiline numberOfLines={7} placeholder="Paste your confirmation here…" style={{ minHeight: 150, textAlignVertical: 'top' }} accessibilityLabel="Booking text" />
      {err ? <Banner tone="warning" text={err} /> : null}
      {!found ? <Button title="Find my flights" variant="accent" loading={busy} onPress={run} /> : null}
      {found ? (
        <View style={{ gap: 10 }}>
          <Banner
            tone={found.confidence === 'high' ? 'success' : 'warning'}
            title={`Found ${found.legs.length} ${found.legs.length === 1 ? 'flight' : 'flights'}`}
            text={found.confidence === 'high' ? 'Everything was readable. Please still check the times.' : 'Some details were unclear. You can fix them on the next screen.'}
          />
          {found.warnings.map((w) => (
            <Text key={w} variant="small" tone="warning">
              • {w}
            </Text>
          ))}
          {found.legs.map((l) => (
            <Text key={l.key} variant="bodyStrong">
              {l.number || 'Flight'}: {l.from?.iata ?? l.from?.name ?? '?'} → {l.to?.iata ?? l.to?.name ?? '?'}
            </Text>
          ))}
          <Button title="Use these flights" variant="accent" onPress={() => { onUse(found.legs); reset(); }} />
          <Button title="Try different text" variant="ghost" onPress={reset} />
        </View>
      ) : null}
    </Sheet>
  );
}
