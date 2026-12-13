import { router } from 'expo-router';
import { useState } from 'react';
import { Banner, Button, Header, Input, Screen, Text, useToast } from '@/components/ui';
import { errorMessage, getApi } from '@/lib/api';

export default function Forgot() {
  const toast = useToast();
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const send = async () => {
    const e = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return setErr('Enter a valid email address.');
    setBusy(true);
    setErr(null);
    try {
      await getApi().forgotPassword(e);
      setEmail(e);
      setStep('code');
    } catch (x) {
      setErr(errorMessage(x));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (!/^\d{6}$/.test(code.trim())) return setErr('Enter the 6 digit code from the email.');
    if (password.length < 8) return setErr('Use at least 8 characters for the new password.');
    setBusy(true);
    setErr(null);
    try {
      await getApi().resetPassword(email, code.trim(), password);
      toast.show('Password changed. You can sign in now.', 'success');
      router.dismissTo('/login');
    } catch (x) {
      setErr(errorMessage(x));
      setBusy(false);
    }
  };

  return (
    <Screen maxWidth={460} gap={18}>
      <Header title="Reset your password" back />
      {step === 'email' ? (
        <>
          <Text tone="muted">Enter the email you signed up with and we’ll send you a 6 digit code.</Text>
          <Input label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" icon="mail" returnKeyType="go" onSubmitEditing={send} />
          {err ? <Banner tone="danger" text={err} /> : null}
          <Button title="Send the code" variant="accent" loading={busy} onPress={send} />
        </>
      ) : (
        <>
          <Banner tone="success" text={`If there is an account for ${email}, a code is on its way. It lasts 15 minutes.`} />
          <Input label="6 digit code" value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} icon="keypad" />
          <Input label="New password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" hint="At least 8 characters" icon="lock-closed" returnKeyType="go" onSubmitEditing={reset} />
          {err ? <Banner tone="danger" text={err} /> : null}
          <Button title="Change password" variant="accent" loading={busy} onPress={reset} />
          <Button title="Use a different email" variant="ghost" onPress={() => { setStep('email'); setErr(null); }} />
        </>
      )}
    </Screen>
  );
}
