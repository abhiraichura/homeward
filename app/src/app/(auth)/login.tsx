import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { BrandMark } from '@/components/Brand';
import { Banner, Button, Header, Input, type InputRef, Screen, Text } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { useSession } from '@/lib/session';

export default function Login() {
  const { login, loginTwoFactor } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // second step, only for accounts that turned on two-step verification
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const pw = useRef<InputRef>(null);

  const submit = async () => {
    if (!email.trim() || !password) return setErr('Enter your email and password.');
    setBusy(true);
    setErr(null);
    try {
      const next = await login(email.trim().toLowerCase(), password);
      if (next) {
        setChallenge(next.challenge);
        setBusy(false);
      }
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
    }
  };

  const submitCode = async () => {
    if (!challenge) return;
    if (code.replace(/\s/g, '').length < 6) return setErr(recovery ? 'Enter one of your recovery codes.' : 'Enter the 6-digit code from your authenticator app.');
    setBusy(true);
    setErr(null);
    try {
      await loginTwoFactor(challenge, code.trim());
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
    }
  };

  if (challenge) {
    return (
      <Screen maxWidth={460} gap={18}>
        <Header
          title="Two-step check"
          back={() => {
            setChallenge(null);
            setCode('');
            setErr(null);
            setBusy(false);
          }}
        />
        <View style={{ paddingVertical: 4 }}>
          <BrandMark size={44} />
        </View>
        <Text tone="muted">
          {recovery ? 'Enter one of the recovery codes you saved when you turned on two-step verification. Each one works only once.' : 'Open your authenticator app and enter the 6-digit code for Homeward.'}
        </Text>
        <Input
          key={recovery ? 'recovery' : 'code'}
          label={recovery ? 'Recovery code' : 'Code from your app'}
          value={code}
          onChangeText={setCode}
          autoCapitalize={recovery ? 'characters' : 'none'}
          autoCorrect={false}
          keyboardType={recovery ? 'default' : 'number-pad'}
          autoComplete="one-time-code"
          textContentType="oneTimeCode"
          maxLength={recovery ? 14 : 7}
          returnKeyType="go"
          onSubmitEditing={submitCode}
          icon="shield-checkmark"
          testID="login-code"
          autoFocus
        />
        {err ? <Banner tone="danger" text={err} /> : null}
        <Button title="Verify and sign in" variant="accent" loading={busy} onPress={submitCode} testID="login-code-submit" />
        <Button
          title={recovery ? 'Use my authenticator app instead' : 'I lost my phone: use a recovery code'}
          variant="ghost"
          onPress={() => {
            setRecovery((r) => !r);
            setCode('');
            setErr(null);
          }}
          testID="login-toggle-recovery"
        />
      </Screen>
    );
  }

  return (
    <Screen maxWidth={460} gap={18}>
      <Header title="Welcome back" back />
      <View style={{ paddingVertical: 4 }}>
        <BrandMark size={44} />
      </View>
      <Input label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" returnKeyType="next" onSubmitEditing={() => pw.current?.focus()} icon="mail" testID="login-email" />
      <Input ref={pw} label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" returnKeyType="go" onSubmitEditing={submit} icon="lock-closed" testID="login-password" />
      {err ? <Banner tone="danger" text={err} /> : null}
      <Button title="Sign in" variant="accent" loading={busy} onPress={submit} testID="login-submit" />
      <Button title="Forgot your password?" variant="ghost" onPress={() => router.push('/forgot')} />
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
        <Text tone="muted">New here?</Text>
        <Text tone="accent" style={{ fontWeight: '700' }} accessibilityRole="link" onPress={() => router.replace('/signup')}>
          Create an account
        </Text>
      </View>
    </Screen>
  );
}
