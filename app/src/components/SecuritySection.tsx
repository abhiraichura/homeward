import { useCallback, useEffect, useState } from 'react';
import { Linking, Platform, View } from 'react-native';
import type { SecurityEvent, SecurityEventKind, SecurityOverview } from '@homeward/shared';
import { Banner, Button, Card, Check, Input, Loading, Row, Section, Sheet, Text, useConfirm, useToast } from '@/components/ui';
import { errorMessage, getApi } from '@/lib/api';
import { useFmt } from '@/lib/format';
import { useSession, useUser } from '@/lib/session';
import { copyText } from '@/lib/share';

const EVENT_TEXT: Record<SecurityEventKind, string> = {
  signup: 'Account created',
  login: 'Signed in',
  login_failed: 'Wrong password entered',
  login_2fa_failed: 'Wrong two-step code entered',
  password_changed: 'Password changed',
  password_reset: 'Password reset with an emailed code',
  twofactor_enabled: 'Two-step verification turned on',
  twofactor_disabled: 'Two-step verification turned off',
  recovery_codes_created: 'New recovery codes created',
  recovery_code_used: 'A recovery code was used to sign in',
  email_verified: 'Email address confirmed',
  sessions_revoked: 'Signed out of all devices',
  token_reuse: 'A signed-out session tried to carry on, so every session was ended to be safe',
  account_suspended: 'Account suspended',
  account_restored: 'Account restored',
};
const WARN: SecurityEventKind[] = ['login_failed', 'login_2fa_failed', 'token_reuse', 'recovery_code_used', 'twofactor_disabled'];

/** Sign-in protection: email confirmation, two-step verification, recent activity, sign out everywhere. */
export function SecuritySection() {
  const user = useUser();
  const { logout } = useSession();
  const confirm = useConfirm();
  const toast = useToast();
  const [email, setEmail] = useState(false);
  const [twoFactor, setTwoFactor] = useState(false);
  const [activity, setActivity] = useState(false);
  const [left, setLeft] = useState<number | null>(null);

  // how many recovery codes remain is shown on the row
  useEffect(() => {
    let alive = true;
    if (!user.twoFactor) {
      setLeft(null);
      return;
    }
    getApi()
      .security()
      .then((o) => alive && setLeft(o.twoFactor.recoveryCodesLeft))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [user.twoFactor, twoFactor]);

  return (
    <Section title="Sign-in and security">
      {!user.emailVerified ? (
        <Banner tone="warning" title="Confirm your email" text="This protects your account, lets you recover it, and unlocks email, text and WhatsApp updates for people without the app." action="Confirm now" onAction={() => setEmail(true)} />
      ) : null}
      <Card style={{ paddingVertical: 4 }}>
        <Row title="Email" subtitle={user.emailVerified ? `${user.email} · confirmed` : `${user.email} · not confirmed yet`} icon={user.emailVerified ? 'mail-open' : 'mail-unread'} onPress={user.emailVerified ? undefined : () => setEmail(true)} chevron={!user.emailVerified} />
        <Row
          title="Two-step verification"
          subtitle={user.twoFactor ? `On${left !== null ? ` · ${left} recovery code${left === 1 ? '' : 's'} left` : ''}` : 'Off · asks for a code from an authenticator app when you sign in'}
          icon="shield-checkmark"
          onPress={() => setTwoFactor(true)}
          testID="security-2fa"
        />
        <Row title="Recent security activity" subtitle="Sign-ins and changes to your account" icon="list" onPress={() => setActivity(true)} testID="security-activity" />
        <Row
          title="Sign out of all devices"
          subtitle="Use this if a phone is lost or you think someone else got in"
          icon="log-out"
          danger
          last
          onPress={async () => {
            if (!(await confirm({ title: 'Sign out everywhere?', text: 'Every phone and browser, including this one, will need to sign in again.', confirmLabel: 'Sign out everywhere', danger: true }))) return;
            try {
              await getApi().revokeAllSessions();
              await logout();
            } catch (e) {
              toast.show(errorMessage(e), 'error');
            }
          }}
        />
      </Card>
      <EmailSheet visible={email} onClose={() => setEmail(false)} />
      <TwoFactorSheet visible={twoFactor} onClose={() => setTwoFactor(false)} />
      <ActivitySheet visible={activity} onClose={() => setActivity(false)} />
    </Section>
  );
}

// ------------------------------------------------------------------ email

function EmailSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const user = useUser();
  const { setUser } = useSession();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const send = useCallback(async () => {
    setSending(true);
    setErr(null);
    try {
      await getApi().sendEmailCode();
      setSent(true);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setSending(false);
    }
  }, []);

  useEffect(() => {
    if (visible) {
      setCode('');
      setSent(false);
      setErr(null);
    }
  }, [visible]);

  const verify = async () => {
    setBusy(true);
    setErr(null);
    try {
      setUser(await getApi().verifyEmail(code.trim()));
      toast.show('Email confirmed', 'success');
      onClose();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title="Confirm your email">
      <Text tone="muted">
        We emailed a 6-digit code to {user.email} when you signed up. Enter it below, or ask for a new one. It is valid for 15 minutes. Check your spam folder if it has not arrived.
      </Text>
      <Input label="6-digit code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} returnKeyType="go" onSubmitEditing={verify} testID="email-code" />
      {err ? <Banner tone="danger" text={err} /> : null}
      {sent ? <Banner tone="success" text="A new code is on its way." /> : null}
      <Button title="Confirm" variant="accent" loading={busy} onPress={verify} disabled={code.trim().length !== 6} testID="email-confirm" />
      <Button title={sending ? 'Sending…' : 'Send me a new code'} variant="ghost" onPress={send} disabled={sending} testID="email-resend" />
    </Sheet>
  );
}

// ------------------------------------------------------------------ two-step verification

type Stage = 'home' | 'password' | 'scan' | 'codes' | 'manage-codes' | 'disable';

const groups = (s: string) => s.replace(/(.{4})/g, '$1 ').trim();

function TwoFactorSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const user = useUser();
  const { setUser } = useSession();
  const toast = useToast();
  const [stage, setStage] = useState<Stage>('home');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [setup, setSetup] = useState<{ secret: string; uri: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setStage('home');
      setPassword('');
      setCode('');
      setSetup(null);
      setCodes([]);
      setSaved(false);
      setErr(null);
    }
  }, [visible]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const start = () =>
    run(async () => {
      if (!password) throw new Error('Enter your password.');
      setSetup(await getApi().twoFactorSetup(password));
      setPassword('');
      setCode('');
      setStage('scan');
    });
  const enable = () =>
    run(async () => {
      const r = await getApi().twoFactorEnable(code.trim());
      setUser(r.user);
      setCodes(r.recoveryCodes);
      setCode('');
      setStage('codes');
    });
  const newCodes = () =>
    run(async () => {
      if (!password) throw new Error('Enter your password.');
      setCodes(await getApi().newRecoveryCodes(password, code.trim()));
      setPassword('');
      setCode('');
      setSaved(false);
      setStage('codes');
    });
  const disable = () =>
    run(async () => {
      if (!password) throw new Error('Enter your password.');
      setUser(await getApi().twoFactorDisable(password, code.trim()));
      toast.show('Two-step verification is off', 'success');
      onClose();
    });

  const codeField = (label = '6-digit code from your app') => (
    <Input label={label} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={14} testID="tf-code" hint="You can also use a recovery code." />
  );

  return (
    <Sheet visible={visible} onClose={onClose} title="Two-step verification" tall>
      {stage === 'home' && !user.twoFactor ? (
        <>
          <Text tone="muted">
            With two-step verification, a stolen or guessed password is not enough to get into your account. When you sign in you also enter a 6-digit code from an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator, Authy, 1Password or Apple Passwords.
          </Text>
          <Text tone="muted">Because Homeward shows where you are, we strongly recommend turning this on.</Text>
          <Button title="Turn on" variant="accent" onPress={() => setStage('password')} testID="tf-start" />
        </>
      ) : null}

      {stage === 'home' && user.twoFactor ? (
        <>
          <Banner tone="success" title="Two-step verification is on" text="You will be asked for a code from your authenticator app whenever you sign in on a new device." />
          <Button title="Get new recovery codes" variant="secondary" onPress={() => { setErr(null); setPassword(''); setCode(''); setStage('manage-codes'); }} testID="tf-newcodes" />
          <Button title="Turn off" variant="ghost" onPress={() => { setErr(null); setPassword(''); setCode(''); setStage('disable'); }} testID="tf-off" />
        </>
      ) : null}

      {stage === 'password' ? (
        <>
          <Text tone="muted">First, confirm it is you.</Text>
          <Input label="Your password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" returnKeyType="go" onSubmitEditing={start} testID="tf-password" />
          {err ? <Banner tone="danger" text={err} /> : null}
          <Button title="Continue" variant="accent" loading={busy} onPress={start} testID="tf-continue" />
        </>
      ) : null}

      {stage === 'scan' && setup ? (
        <>
          <Text variant="bodyStrong">1. Add Homeward to your authenticator app</Text>
          <Text tone="muted">In the app, choose “Add account” and then “Enter a setup key”. Type or paste this key. Keep it private. It is the same as a password.</Text>
          <Card style={{ gap: 10 }}>
            <Text variant="title" selectable style={{ letterSpacing: 1.5 }} testID="tf-secret">
              {groups(setup.secret)}
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
              <Button title="Copy key" icon="copy" variant="soft" small full={false} onPress={async () => toast.show((await copyText(setup.secret)) ? 'Key copied' : 'Could not copy', 'info')} />
              {Platform.OS !== 'web' ? <Button title="Open in authenticator app" icon="open" variant="soft" small full={false} onPress={() => Linking.openURL(setup.uri).catch(() => toast.show('No authenticator app found. Copy the key instead.', 'error'))} /> : null}
            </View>
          </Card>
          <Text variant="bodyStrong">2. Enter the code it shows</Text>
          <Input label="6-digit code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={7} returnKeyType="go" onSubmitEditing={enable} testID="tf-code" />
          {err ? <Banner tone="danger" text={err} /> : null}
          <Button title="Turn on two-step verification" variant="accent" loading={busy} onPress={enable} disabled={code.replace(/\s/g, '').length !== 6} testID="tf-enable" />
        </>
      ) : null}

      {stage === 'codes' ? (
        <>
          <Banner tone="warning" title="Save these recovery codes now" text="If you lose your phone, each code lets you sign in once. They will not be shown again. Keep them somewhere safe, such as a password manager or a printed note." />
          <Card style={{ gap: 6 }}>
            {codes.map((c) => (
              <Text key={c} variant="bodyStrong" selectable style={{ letterSpacing: 1.5 }} testID="tf-recovery">
                {c}
              </Text>
            ))}
          </Card>
          <Button title="Copy all codes" icon="copy" variant="soft" onPress={async () => toast.show((await copyText(codes.join('\n'))) ? 'Codes copied' : 'Could not copy', 'info')} />
          <Check checked={saved} onChange={setSaved} label="I have saved these codes" />
          <Button title="Done" variant="accent" disabled={!saved} onPress={onClose} testID="tf-done" />
        </>
      ) : null}

      {stage === 'manage-codes' || stage === 'disable' ? (
        <>
          <Text tone="muted">{stage === 'disable' ? 'Turning this off makes your account easier to break into. Confirm it is you.' : 'The old codes stop working. Confirm it is you.'}</Text>
          <Input label="Your password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" testID="tf-password" />
          {codeField()}
          {err ? <Banner tone="danger" text={err} /> : null}
          <Button title={stage === 'disable' ? 'Turn off two-step verification' : 'Create new recovery codes'} variant={stage === 'disable' ? 'danger' : 'accent'} loading={busy} onPress={stage === 'disable' ? disable : newCodes} testID="tf-confirm" />
        </>
      ) : null}
    </Sheet>
  );
}

// ------------------------------------------------------------------ activity

function ActivitySheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const f = useFmt();
  const [data, setData] = useState<SecurityOverview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!visible) return;
    setData(null);
    setErr(null);
    getApi()
      .security()
      .then(setData)
      .catch((e) => setErr(errorMessage(e)));
  }, [visible]);
  return (
    <Sheet visible={visible} onClose={onClose} title="Recent security activity" tall>
      <Text tone="muted">If you see something you do not recognise, change your password and sign out of all devices.</Text>
      {err ? <Banner tone="danger" text={err} /> : null}
      {!data && !err ? <Loading label="Loading…" /> : null}
      {data ? (
        <Card style={{ paddingVertical: 4 }}>
          {data.events.length === 0 ? <Text tone="muted">Nothing yet.</Text> : null}
          {data.events.map((e: SecurityEvent, i: number) => (
            <Row
              key={e.id}
              title={EVENT_TEXT[e.kind] ?? e.kind}
              subtitle={[f.dayTime(e.at), e.device, e.ip].filter(Boolean).join(' · ')}
              icon={WARN.includes(e.kind) ? 'warning' : 'checkmark-circle'}
              iconColor={WARN.includes(e.kind) ? '#c2410c' : undefined}
              last={i === data.events.length - 1}
            />
          ))}
        </Card>
      ) : null}
    </Sheet>
  );
}
