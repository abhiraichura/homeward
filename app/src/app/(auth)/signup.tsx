import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { BrandMark } from '@/components/Brand';
import { Banner, Button, Check, Header, Input, type InputRef, Screen, Text } from '@/components/ui';
import { errorMessage, fieldErrors } from '@/lib/api';
import { useConfig } from '@/lib/hooks';
import { useSession } from '@/lib/session';

export default function Signup() {
  const { signup } = useSession();
  const config = useConfig();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [age, setAge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const emailRef = useRef<InputRef>(null);
  const pwRef = useRef<InputRef>(null);
  const closed = config.data && !config.data.features.registration;

  const submit = async () => {
    const f: Record<string, string> = {};
    if (!name.trim()) f.name = 'Tell us what to call you.';
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) f.email = 'Enter a valid email address.';
    if (password.length < 8) f.password = 'Use at least 8 characters.';
    if (!age) f.age = 'Please confirm you are 16 or older.';
    setFields(f);
    setErr(null);
    if (Object.keys(f).length) return;
    setBusy(true);
    try {
      let tz: string | null = null;
      try {
        tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
      } catch {
        tz = null;
      }
      await signup({ name: name.trim(), email: email.trim().toLowerCase(), password, ageConfirmed: true, timezone: tz });
    } catch (e) {
      const fe = fieldErrors(e);
      if (Object.keys(fe).length) setFields(fe);
      else setErr(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Screen maxWidth={460} gap={18}>
      <Header title="Create your account" back />
      <View style={{ paddingVertical: 4 }}>
        <BrandMark size={44} />
      </View>
      {closed ? <Banner tone="warning" text="This server is not taking new sign-ups right now. Ask whoever runs it for an account." /> : null}
      <Input label="Your name" value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" textContentType="name" returnKeyType="next" onSubmitEditing={() => emailRef.current?.focus()} error={fields.name} icon="person" testID="signup-name" />
      <Input ref={emailRef} label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email" textContentType="emailAddress" returnKeyType="next" onSubmitEditing={() => pwRef.current?.focus()} error={fields.email} icon="mail" testID="signup-email" />
      <Input ref={pwRef} label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="new-password" textContentType="newPassword" hint="At least 8 characters" returnKeyType="go" onSubmitEditing={submit} error={fields.password} icon="lock-closed" testID="signup-password" />
      <View style={{ gap: 4 }}>
        <Check checked={age} onChange={setAge} label="I am 16 or older" sub="Homeward is for teenagers and adults. Accounts for younger children are not supported." />
        {fields.age || fields.ageConfirmed ? (
          <Text variant="small" tone="danger">
            {fields.age ?? fields.ageConfirmed}
          </Text>
        ) : null}
      </View>
      {err ? <Banner tone="danger" text={err} /> : null}
      <Button title="Create account" variant="accent" loading={busy} disabled={!!closed} onPress={submit} testID="signup-submit" />
      <Text variant="small" tone="faint" center>
        Your location is only shared during a trip you start, and only with the people you choose.
      </Text>
      <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 6 }}>
        <Text tone="muted">Already have an account?</Text>
        <Text tone="accent" style={{ fontWeight: '700' }} accessibilityRole="link" onPress={() => router.replace('/login')}>
          Sign in
        </Text>
      </View>
    </Screen>
  );
}
