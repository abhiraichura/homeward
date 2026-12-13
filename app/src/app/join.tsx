import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { BrandMark } from '@/components/Brand';
import { Banner, Button, Card, Header, Loading, Screen, Text, useToast } from '@/components/ui';
import { errorMessage, getApi } from '@/lib/api';
import { qk, queryClient } from '@/lib/query';
import { useSession } from '@/lib/session';

type Preview = { circleName: string; ownerName: string; memberCount: number };

/** Opened from an invite link (homeward://join?code=… or https://server/join?code=…). */
export default function Join() {
  const { code: raw } = useLocalSearchParams<{ code?: string }>();
  const code = (Array.isArray(raw) ? raw[0] : raw ?? '').toUpperCase();
  const { status } = useSession();
  const toast = useToast();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!code) return setErr('This invite link has no code in it.');
    let alive = true;
    getApi()
      .invitePreview(code)
      .then((p) => alive && setPreview(p))
      .catch((e) => alive && setErr(errorMessage(e, 'This invite is not valid any more. Ask for a new one.')));
    return () => {
      alive = false;
    };
  }, [code]);

  // This screen stays underneath the sign-in screens. When sign-in finishes the app lands on the home tabs,
  // so step back to this screen (once) so the person can accept the invite they came for.
  const prevStatus = useRef(status);
  useEffect(() => {
    const was = prevStatus.current;
    prevStatus.current = status;
    if (was === 'out' && status === 'in' && code) {
      const t = setTimeout(() => router.dismissTo({ pathname: '/join', params: { code } }), 0);
      return () => clearTimeout(t);
    }
  }, [status, code]);

  const join = async () => {
    setBusy(true);
    try {
      const c = await getApi().joinCircle(code);
      await queryClient.invalidateQueries({ queryKey: qk.circles });
      toast.show(`You joined ${c.name}`, 'success');
      router.replace('/family');
    } catch (e) {
      setErr(errorMessage(e));
      setBusy(false);
    }
  };

  const signInFirst = (to: '/login' | '/signup') => router.push(to);

  return (
    <Screen maxWidth={460} gap={18}>
      <Header title="You’re invited" back={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      <BrandMark size={44} />
      {!preview && !err ? <Loading label="Checking the invite…" /> : null}
      {err ? <Banner tone="danger" text={err} /> : null}
      {preview ? (
        <Card style={{ gap: 8 }}>
          <Text variant="caption" tone="muted">
            Circle
          </Text>
          <Text variant="title">{preview.circleName}</Text>
          <Text tone="muted">
            {preview.ownerName} invited you. {preview.memberCount} {preview.memberCount === 1 ? 'person is' : 'people are'} in it so far.
          </Text>
        </Card>
      ) : null}
      {preview ? (
        status === 'in' ? (
          <Button title="Join this circle" variant="accent" loading={busy} onPress={join} testID="join-accept" />
        ) : status === 'out' ? (
          <View style={{ gap: 10 }}>
            <Text tone="muted">Create an account, or sign in, to join. We’ll bring you back here.</Text>
            <Button title="Create an account" variant="accent" onPress={() => signInFirst('/signup')} />
            <Button title="I already have an account" variant="secondary" onPress={() => signInFirst('/login')} />
          </View>
        ) : null
      ) : null}
      {status === 'in' ? <Button title="Not now" variant="ghost" onPress={() => router.replace('/')} /> : null}
    </Screen>
  );
}
