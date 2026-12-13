import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import { BATTERY_MODES, DIET_PREFS, type BatteryMode, type DietPref, type UserPrefs } from '@homeward/shared';
import { Avatar, Banner, Button, Card, Check, Chip, Header, Input, Row, Screen, Section, Segmented, Sheet, Text, useConfirm, useToast, useWide } from '@/components/ui';
import { APP_VERSION } from '@/lib/config';
import { currentServerUrl, errorMessage, getApi } from '@/lib/api';
import { BatteryGuide } from '@/components/BatteryGuide';
import { SecuritySection } from '@/components/SecuritySection';
import { saveExport } from '@/lib/exportData';
import { useConfig } from '@/lib/hooks';
import { enablePush, isRegistered, pushPermission, type PushPermission } from '@/lib/push';
import { useSession, useUser } from '@/lib/session';
import { permissionLevel, requestPermission, trackingSupported, type PermissionLevel } from '@/lib/tracking';

const DIET_LABEL: Record<DietPref, string> = { vegetarian: 'Vegetarian', vegan: 'Vegan', halal: 'Halal', kosher: 'Kosher', gluten_free: 'Gluten-free', lactose_free: 'Lactose-free' };
const BATTERY_COPY: Record<BatteryMode, { label: string; help: string }> = {
  high: { label: 'Precise', help: 'Updates often and as accurately as the phone can. Uses more battery.' },
  balanced: { label: 'Balanced', help: 'A good mix of freshness and battery life. Recommended.' },
  saver: { label: 'Saver', help: 'Updates less often to save battery. The arrival time may be a little rougher.' },
};
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export default function Settings() {
  const wide = useWide();
  const { logout } = useSession();
  const confirm = useConfirm();
  const config = useConfig();
  const [editProfile, setEditProfile] = useState(false);
  const [changePw, setChangePw] = useState(false);
  const [del, setDel] = useState(false);

  return (
    <Screen maxWidth={wide ? 900 : 760}>
      <Header title="Settings" large />
      <ProfileCard onEdit={() => setEditProfile(true)} />
      <Section title="Alerts and location">
        <AlertsCard />
        <LocationCard />
      </Section>
      <Section title="Preferences">
        <PrefsCard />
      </Section>
      <SecuritySection />
      <Section title="Your data">
        <DataCard onDelete={() => setDel(true)} />
      </Section>
      <Section title="Account">
        <Card style={{ paddingVertical: 4 }}>
          <Row title="Change password" icon="key" onPress={() => setChangePw(true)} />
          <Row
            title="Sign out"
            icon="log-out"
            last
            onPress={async () => {
              if (await confirm({ title: 'Sign out?', text: 'If you are sharing a trip, location sharing on this phone stops.', confirmLabel: 'Sign out' })) await logout();
            }}
          />
        </Card>
      </Section>
      <Section title="About">
        <Card style={{ gap: 6 }}>
          <Text variant="bodyStrong">Homeward {APP_VERSION}</Text>
          <Text variant="small" tone="muted">
            Server: {currentServerUrl().replace(/^https?:\/\//, '')}
            {config.data ? ` · v${config.data.version}` : ''}
          </Text>
          <Text variant="small" tone="faint" style={{ marginTop: 6 }}>
            Maps and places © OpenStreetMap contributors. Search by Nominatim, routes by OSRM, nearby places from Overpass, history from Wikipedia (CC BY-SA). Flight data from {config.data?.features.flightLookup && config.data.features.flightLookup !== 'none' ? config.data.features.flightLookup : 'your flight data provider'} when configured.
          </Text>
        </Card>
      </Section>
      <ProfileSheet visible={editProfile} onClose={() => setEditProfile(false)} />
      <PasswordSheet visible={changePw} onClose={() => setChangePw(false)} />
      <DeleteSheet visible={del} onClose={() => setDel(false)} />
    </Screen>
  );
}

function ProfileCard({ onEdit }: { onEdit: () => void }) {
  const user = useUser();
  return (
    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <Avatar name={user.name} id={user.id} color={user.color} size={56} />
      <View style={{ flex: 1 }}>
        <Text variant="h3" numberOfLines={1}>
          {user.name}
        </Text>
        <Text variant="small" tone="muted" numberOfLines={1}>
          {user.email}
        </Text>
        {user.phone ? (
          <Text variant="small" tone="muted">
            {user.phone}
          </Text>
        ) : null}
      </View>
      <Button title="Edit" small full={false} variant="soft" onPress={onEdit} />
    </Card>
  );
}

function AlertsCard() {
  const toast = useToast();
  const [perm, setPerm] = useState<PushPermission>('undetermined');
  const [reg, setReg] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const load = useCallback(async () => {
    setPerm(await pushPermission().catch(() => 'denied' as const));
    setReg(await isRegistered());
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const on = perm === 'granted' && reg;
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong">Trip alerts on this device</Text>
          <Text variant="small" tone="muted">
            {on ? 'On. You will hear when someone you follow sets off, is delayed or arrives.' : perm === 'denied' ? (Platform.OS === 'web' ? 'Blocked for this site. Allow notifications from the lock icon next to the address, then reload.' : 'Blocked in your phone’s settings.') : 'Off. Turn on to hear when your family arrives.'}
          </Text>
        </View>
        <Chip label={on ? 'On' : perm === 'denied' ? 'Blocked' : 'Off'} tone={on ? 'success' : perm === 'denied' ? 'danger' : 'neutral'} />
      </View>
      {note ? <Banner tone="warning" text={note} /> : null}
      <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
        {!on && !(perm === 'denied' && Platform.OS === 'web') ? (
          <Button
            title={perm === 'denied' && Platform.OS !== 'web' ? 'Open settings' : 'Turn on alerts'}
            small
            full={false}
            variant="accent"
            loading={busy === 'on'}
            onPress={async () => {
              if (perm === 'denied' && Platform.OS !== 'web') return void Linking.openSettings();
              setBusy('on');
              setNote(null);
              const r = await enablePush(getApi());
              setBusy(null);
              if (!r.ok) setNote(r.message);
              else toast.show('Alerts are on', 'success');
              await load();
            }}
          />
        ) : on ? (
          <Button
            title="Send a test alert"
            small
            full={false}
            variant="soft"
            loading={busy === 'test'}
            onPress={async () => {
              setBusy('test');
              try {
                const r = await getApi().sendTestNotification();
                toast.show(r.sent ? 'Sent. It should arrive in a moment.' : 'No device is registered yet. Try turning alerts off and on.', r.sent ? 'success' : 'error');
              } catch (e) {
                toast.show(errorMessage(e), 'error');
              } finally {
                setBusy(null);
              }
            }}
          />
        ) : null}
      </View>
    </Card>
  );
}

function LocationCard() {
  const [level, setLevel] = useState<PermissionLevel>('undetermined');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => setLevel(await permissionLevel().catch(() => 'denied' as const)), []);
  useEffect(() => {
    void load();
  }, [load]);
  const copy: Record<PermissionLevel, { chip: string; tone: 'success' | 'warning' | 'danger' | 'neutral'; text: string }> = {
    granted: { chip: 'Always', tone: 'success', text: 'Family can follow your trip even when your phone is locked.' },
    foreground: { chip: 'While open', tone: 'warning', text: Platform.OS === 'web' ? 'Your location is shared while this page stays open.' : 'Sharing only works while the app is open. Choose “Always” in settings so it keeps working with the phone locked.' },
    denied: { chip: 'Blocked', tone: 'danger', text: 'Homeward can’t see your location, so it can’t share live progress.' },
    undetermined: { chip: 'Not set', tone: 'neutral', text: 'Homeward asks when you start your first trip.' },
  };
  const c = copy[level];
  if (!trackingSupported) {
    return (
      <Card style={{ gap: 6 }}>
        <Text variant="bodyStrong">Location</Text>
        <Text variant="small" tone="muted">
          This browser can’t share location. Use the Homeward app on your phone to share a trip, or keep following trips here.
        </Text>
      </Card>
    );
  }
  return (
    <Card style={{ gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong">Location sharing</Text>
          <Text variant="small" tone="muted">
            {c.text}
          </Text>
        </View>
        <Chip label={c.chip} tone={c.tone} />
      </View>
      {level !== 'granted' ? (
        <Button
          title={level === 'denied' && Platform.OS !== 'web' ? 'Open settings' : level === 'foreground' && Platform.OS !== 'web' ? 'Allow all the time' : 'Allow location'}
          small
          full={false}
          variant="soft"
          loading={busy}
          onPress={async () => {
            if ((level === 'denied' || level === 'foreground') && Platform.OS !== 'web') return void Linking.openSettings();
            setBusy(true);
            setLevel(await requestPermission().catch(() => 'denied' as const));
            setBusy(false);
          }}
        />
      ) : null}
    </Card>
  );
}

function PrefsCard() {
  const user = useUser();
  const { updateMe } = useSession();
  const toast = useToast();
  const prefs = user.prefs;
  const [quietOn, setQuietOn] = useState(!!prefs.quietHours);
  const [from, setFrom] = useState(prefs.quietHours?.from ?? '22:00');
  const [to, setTo] = useState(prefs.quietHours?.to ?? '07:00');
  const [tz, setTz] = useState(prefs.timezone ?? '');
  const [quietErr, setQuietErr] = useState<string | null>(null);

  const save = async (patch: Partial<UserPrefs>) => {
    try {
      await updateMe({ prefs: patch });
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    }
  };
  const deviceTz = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return '';
    }
  })();
  const toggleDiet = (d: DietPref) => void save({ diet: prefs.diet.includes(d) ? prefs.diet.filter((x) => x !== d) : [...prefs.diet, d] });

  const [guide, setGuide] = useState(false);
  const saveQuiet = async () => {
    if (!quietOn) return save({ quietHours: null });
    if (!HHMM.test(from) || !HHMM.test(to)) return setQuietErr('Use 24-hour times like 22:00 and 07:00.');
    setQuietErr(null);
    await save({ quietHours: { from, to } });
    toast.show('Quiet hours saved', 'success');
  };

  return (
    <Card style={{ gap: 20 }}>
      <View style={{ gap: 8 }}>
        <Text variant="bodyStrong">Distance units</Text>
        <Segmented value={prefs.units} onChange={(units) => void save({ units })} options={[{ value: 'metric', label: 'Kilometres' }, { value: 'imperial', label: 'Miles' }]} />
      </View>
      <View style={{ gap: 8 }}>
        <Text variant="bodyStrong">Clock</Text>
        <Segmented
          value={prefs.hour12 === null ? 'auto' : prefs.hour12 ? '12' : '24'}
          onChange={(v) => void save({ hour12: v === 'auto' ? null : v === '12' })}
          options={[{ value: 'auto', label: 'Automatic' }, { value: '12', label: '12-hour' }, { value: '24', label: '24-hour' }]}
        />
      </View>
      <View style={{ gap: 8 }}>
        <Text variant="bodyStrong">Battery use while sharing</Text>
        <Segmented value={prefs.battery} onChange={(battery) => void save({ battery })} options={BATTERY_MODES.map((b) => ({ value: b, label: BATTERY_COPY[b].label }))} />
        <Text variant="small" tone="muted">
          {BATTERY_COPY[prefs.battery].help}
        </Text>
        {Platform.OS === 'android' ? (
          <Text variant="small" tone="accent" style={{ fontWeight: '700' }} accessibilityRole="button" onPress={() => setGuide(true)}>
            Sharing stops when the screen is off? Fix your phone’s battery settings
          </Text>
        ) : null}
        <BatteryGuide visible={guide} onClose={() => setGuide(false)} />
      </View>
      <View style={{ gap: 8 }}>
        <Text variant="bodyStrong">Food preferences</Text>
        <Text variant="small" tone="muted">
          Used to mark places that fit when you look for somewhere to eat.
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {DIET_PREFS.map((d) => (
            <Chip key={d} label={DIET_LABEL[d]} selected={prefs.diet.includes(d)} onPress={() => toggleDiet(d)} />
          ))}
        </View>
      </View>
      <Check checked={prefs.shareStops} onChange={(shareStops) => void save({ shareStops })} label="Tell family when I stop" sub="For example “Sara has stopped for 20 minutes near Oxford”. Off keeps stops private." />
      <View style={{ gap: 10 }}>
        <Check checked={quietOn} onChange={(v) => { setQuietOn(v); if (!v) void save({ quietHours: null }); }} label="Quiet hours for alerts I receive" sub="Only urgent alerts, like an SOS, come through during this time." />
        {quietOn ? (
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}>
                <Input label="From" value={from} onChangeText={setFrom} placeholder="22:00" keyboardType="numbers-and-punctuation" maxLength={5} />
              </View>
              <View style={{ flex: 1 }}>
                <Input label="Until" value={to} onChangeText={setTo} placeholder="07:00" keyboardType="numbers-and-punctuation" maxLength={5} />
              </View>
            </View>
            <Input label="Your time zone" value={tz} onChangeText={setTz} placeholder={deviceTz || 'Europe/London'} autoCapitalize="none" autoCorrect={false} hint="Quiet hours follow this time zone." onEndEditing={() => void save({ timezone: tz.trim() || null })} />
            {!tz && deviceTz ? <Button title={`Use ${deviceTz}`} small full={false} variant="soft" onPress={() => { setTz(deviceTz); void save({ timezone: deviceTz }); }} /> : null}
            {quietErr ? <Banner tone="danger" text={quietErr} /> : null}
            <Button title="Save quiet hours" small full={false} variant="primary" onPress={() => void saveQuiet()} />
          </View>
        ) : null}
      </View>
    </Card>
  );
}

function DataCard({ onDelete }: { onDelete: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Card style={{ paddingVertical: 4 }}>
      <Row title="Privacy and how your data is used" icon="shield-checkmark" onPress={() => router.push('/privacy')} />
      <Row title="Safety and getting help" subtitle="If you are worried about being followed, or got a message you did not expect" icon="hand-left" onPress={() => router.push('/safety')} />
      <Row
        title={busy ? 'Preparing your data…' : 'Download my data'}
        subtitle="Your profile, circles, trips and events as a file"
        icon="download"
        onPress={async () => {
          if (busy) return;
          setBusy(true);
          try {
            const r = await saveExport(await getApi().exportData());
            if (r === 'saved') toast.show('Your data was downloaded', 'success');
          } catch (e) {
            toast.show(errorMessage(e), 'error');
          } finally {
            setBusy(false);
          }
        }}
      />
      <Row title="Delete my account" subtitle="Removes your account, trips and location history for good" icon="trash" danger last onPress={onDelete} />
    </Card>
  );
}

function ProfileSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const user = useUser();
  const { updateMe } = useSession();
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone ?? '');
  const [call, setCall] = useState(user.prefs.callName ?? '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (visible) {
      setName(user.name);
      setPhone(user.phone ?? '');
      setCall(user.prefs.callName ?? '');
      setErr(null);
    }
  }, [visible, user.name, user.phone, user.prefs.callName]);
  const submit = async () => {
    if (!name.trim()) return setErr('Your name can’t be empty.');
    setBusy(true);
    setErr(null);
    try {
      await updateMe({ name: name.trim(), phone: phone.trim() || null, prefs: { callName: call.trim() || null } });
      onClose();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Edit profile">
      <Input label="Name" value={name} onChangeText={setName} autoCapitalize="words" maxLength={60} />
      <Input
        label="What your family calls you (optional)"
        value={call}
        onChangeText={setCall}
        maxLength={30}
        placeholder={name.trim().split(/\s+/)[0] || 'Your name'}
        hint="Used in messages about your trips, like “Wei is driving to Leeds”. Leave it empty to use the first word of your name."
      />
      <Input label="Phone (optional)" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="+44 7700 900123" hint="Only used if you ask for text alerts." />
      {err ? <Banner tone="danger" text={err} /> : null}
      <Button title="Save" variant="accent" loading={busy} onPress={submit} />
    </Sheet>
  );
}

function PasswordSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const toast = useToast();
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    if (!cur) return setErr('Enter your current password.');
    if (next.length < 8) return setErr('Use at least 8 characters for the new password.');
    setBusy(true);
    setErr(null);
    try {
      await getApi().changePassword(cur, next);
      setCur('');
      setNext('');
      onClose();
      toast.show('Password changed', 'success');
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Change password">
      <Input label="Current password" value={cur} onChangeText={setCur} secureTextEntry autoComplete="current-password" />
      <Input label="New password" value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" hint="At least 8 characters. A long phrase you can remember is best." returnKeyType="go" onSubmitEditing={submit} />
      {err ? <Banner tone="danger" text={err} /> : null}
      <Button title="Change password" variant="accent" loading={busy} onPress={submit} />
    </Sheet>
  );
}

function DeleteSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { logout } = useSession();
  const user = useUser();
  const [pw, setPw] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    if (!pw) return setErr('Enter your password to confirm.');
    if (user.twoFactor && code.replace(/\s/g, '').length < 6) return setErr('Enter a code from your authenticator app, or a recovery code.');
    setBusy(true);
    setErr(null);
    try {
      await getApi().deleteAccount(pw, user.twoFactor ? code.trim() : undefined);
      await logout();
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Delete your account">
      <Banner tone="danger" title="This can’t be undone" text="Your account, circles you own, trips, and location history are deleted straight away. People following your trips will see them end." />
      <Input label="Your password" value={pw} onChangeText={setPw} secureTextEntry autoComplete="current-password" returnKeyType={user.twoFactor ? 'next' : 'go'} onSubmitEditing={user.twoFactor ? undefined : submit} />
      {user.twoFactor ? <Input label="Code from your authenticator app" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={14} hint="Or one of your recovery codes." returnKeyType="go" onSubmitEditing={submit} /> : null}
      {err ? <Banner tone="danger" text={err} /> : null}
      <Button title="Delete my account" variant="danger" loading={busy} onPress={submit} />
      <Button title="Keep my account" variant="secondary" onPress={onClose} />
    </Sheet>
  );
}
