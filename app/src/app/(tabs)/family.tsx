import { Icon } from '@/components/ui/Icon';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import type { Circle } from '@homeward/shared';
import { Avatar, Banner, Button, Card, Chip, Empty, Header, Input, Loading, Screen, Sheet, Text, useConfirm, useToast, useWide } from '@/components/ui';
import { currentServerUrl, errorMessage, getApi } from '@/lib/api';
import { useCircles } from '@/lib/hooks';
import { useUser } from '@/lib/session';
import { copyText, shareText } from '@/lib/share';
import { usePalette } from '@/theme';

export default function Family() {
  const wide = useWide();
  const q = useCircles();
  const toast = useToast();
  const [create, setCreate] = useState(false);
  const [join, setJoin] = useState(false);
  const circles = q.data ?? [];

  const refresh = async () => {
    await q.refetch();
  };

  return (
    <Screen maxWidth={wide ? 900 : 760} onRefresh={() => void q.refetch()} refreshing={q.isRefetching && !q.isLoading}>
      <Header title="Family" subtitle="The people you share trips with" large />
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <Button title="New circle" icon="add-circle" variant="accent" full={false} style={{ flex: 1 }} onPress={() => setCreate(true)} testID="new-circle" />
        <Button title="Join with a code" icon="key" variant="secondary" full={false} style={{ flex: 1 }} onPress={() => setJoin(true)} testID="join-circle" />
      </View>

      {q.isLoading ? <Loading /> : null}
      {!q.data && q.fetchStatus === 'paused' ? <Empty icon="cloud-offline" title="You’re offline" text="Your circles will show here as soon as you have a connection." /> : null}
      {q.isError && !q.data ? <Empty icon="cloud-offline" title="Can’t load your circles" text={errorMessage(q.error)} action="Try again" onAction={() => void q.refetch()} /> : null}
      {q.data && !circles.length ? (
        <Empty icon="people-circle" title="No circles yet" text="A circle is a small group, like your family. Create one and share the code, or join one with a code you were given. Anyone in a circle can be chosen to follow your trips." />
      ) : null}

      {circles.map((c) => (
        <CircleCard key={c.id} circle={c} onChanged={refresh} />
      ))}

      <CreateSheet visible={create} onClose={() => setCreate(false)} onDone={async () => { setCreate(false); await refresh(); toast.show('Circle created', 'success'); }} />
      <JoinSheet visible={join} onClose={() => setJoin(false)} onDone={async (name) => { setJoin(false); await refresh(); toast.show(`Joined ${name}`, 'success'); }} />
    </Screen>
  );
}

function CircleCard({ circle, onChanged }: { circle: Circle; onChanged: () => Promise<void> }) {
  const p = usePalette();
  const me = useUser();
  const toast = useToast();
  const confirm = useConfirm();
  const [rename, setRename] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const owner = circle.ownerId === me.id;
  const link = `${currentServerUrl()}/join?code=${circle.inviteCode}`;

  const run = async (key: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusy(key);
    try {
      await fn();
      await onChanged();
      if (ok) toast.show(ok, 'success');
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    } finally {
      setBusy(null);
    }
  };

  const invite = async () => {
    const r = await shareText(`Join my circle “${circle.name}” on Homeward so we can follow each other’s trips. Code: ${circle.inviteCode}\n${link}`, 'Join my circle on Homeward');
    if (r === 'copied') toast.show('Invite copied. Paste it in a message.', 'success');
  };

  return (
    <Card style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>
          <Text variant="h2" numberOfLines={1}>
            {circle.name}
          </Text>
          <Text variant="small" tone="muted">
            {circle.members.length} {circle.members.length === 1 ? 'person' : 'people'}
          </Text>
        </View>
        {owner ? (
          <Pressable onPress={() => setRename(true)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Rename circle">
            <Icon name="create-outline" size={22} color={p.muted} />
          </Pressable>
        ) : null}
      </View>

      <View style={{ gap: 12 }}>
        {circle.members.map((m) => (
          <View key={m.user.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Avatar name={m.user.name} id={m.user.id} color={m.user.color} size={38} />
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" numberOfLines={1}>
                {m.user.name}
                {m.user.id === me.id ? ' (you)' : ''}
              </Text>
            </View>
            {m.role === 'owner' ? <Chip label="Owner" tone="info" /> : null}
            {owner && m.user.id !== me.id ? (
              <Pressable
                onPress={async () => {
                  if (await confirm({ title: `Remove ${m.user.name}?`, text: 'They will stop being able to be chosen for your trips. Trips they already follow keep going until they end.', confirmLabel: 'Remove', danger: true })) {
                    await run(`rm${m.user.id}`, () => getApi().removeMember(circle.id, m.user.id), `${m.user.name} removed`);
                  }
                }}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel={`Remove ${m.user.name}`}>
                <Icon name="close-circle" size={24} color={p.faint} />
              </Pressable>
            ) : null}
          </View>
        ))}
      </View>

      <View style={{ backgroundColor: p.cardAlt, borderRadius: 14, padding: 14, gap: 10 }}>
        <Text variant="caption" tone="muted">
          Invite code
        </Text>
        <Text variant="title" style={{ letterSpacing: 4, fontFamily: 'Courier' }} selectable accessibilityLabel={`Invite code ${circle.inviteCode.split('').join(' ')}`}>
          {circle.inviteCode}
        </Text>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Button title="Share invite" icon="share-social" small full={false} variant="primary" onPress={invite} />
          <Button
            title="Copy code"
            icon="copy"
            small
            full={false}
            variant="soft"
            onPress={async () => toast.show((await copyText(circle.inviteCode)) ? 'Code copied' : 'Could not copy', 'info')}
          />
          {owner ? (
            <Button
              title="New code"
              icon="refresh"
              small
              full={false}
              variant="soft"
              loading={busy === 'rotate'}
              onPress={async () => {
                if (await confirm({ title: 'Make a new code?', text: 'The old code stops working straight away. People already in the circle stay in it.', confirmLabel: 'Make new code' })) {
                  await run('rotate', () => getApi().rotateInviteCode(circle.id), 'New code ready');
                }
              }}
            />
          ) : null}
        </View>
      </View>

      <Button
        title={owner ? 'Delete circle' : 'Leave circle'}
        variant="ghost"
        small
        full={false}
        loading={busy === 'leave'}
        style={{ alignSelf: 'flex-start' }}
        onPress={async () => {
          const ok = await confirm({
            title: owner ? `Delete “${circle.name}”?` : `Leave “${circle.name}”?`,
            text: owner ? 'Everyone is removed from the circle. Trips are not deleted.' : 'You will stop seeing this circle’s people when you choose who follows a trip.',
            confirmLabel: owner ? 'Delete circle' : 'Leave circle',
            danger: true,
          });
          if (ok) await run('leave', () => (owner ? getApi().deleteCircle(circle.id) : getApi().removeMember(circle.id, me.id)), owner ? 'Circle deleted' : 'You left the circle');
        }}
      />

      <RenameSheet visible={rename} circle={circle} onClose={() => setRename(false)} onDone={async () => { setRename(false); await onChanged(); }} />
    </Card>
  );
}

function CreateSheet({ visible, onClose, onDone }: { visible: boolean; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    if (!name.trim()) return setErr('Give the circle a name, like “Family”.');
    setBusy(true);
    setErr(null);
    try {
      await getApi().createCircle(name.trim());
      setName('');
      onDone();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="New circle">
      <Text tone="muted">You’ll get a code to share. Anyone who joins can be chosen to follow your trips.</Text>
      <Input label="Circle name" value={name} onChangeText={setName} placeholder="Family" autoFocus maxLength={60} returnKeyType="done" onSubmitEditing={submit} testID="circle-name" />
      {err ? <Banner tone="danger" text={err} /> : null}
      <Button title="Create circle" variant="accent" loading={busy} onPress={submit} testID="circle-create" />
    </Sheet>
  );
}

function JoinSheet({ visible, onClose, onDone }: { visible: boolean; onClose: () => void; onDone: (circleName: string) => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    const c = code.trim().toUpperCase();
    if (!/^[A-Z0-9]{6,12}$/.test(c)) return setErr('Invite codes are 6 to 12 letters and numbers.');
    setBusy(true);
    setErr(null);
    try {
      const circle = await getApi().joinCircle(c);
      setCode('');
      onDone(circle.name);
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Join a circle">
      <Text tone="muted">Ask the person who made the circle for its invite code.</Text>
      <Input label="Invite code" value={code} onChangeText={(t) => setCode(t.toUpperCase())} autoCapitalize="characters" autoCorrect={false} placeholder="ABC123" autoFocus maxLength={12} returnKeyType="go" onSubmitEditing={submit} testID="join-code" />
      {err ? <Banner tone="danger" text={err} /> : null}
      <Button title="Join" variant="accent" loading={busy} onPress={submit} testID="join-submit" />
    </Sheet>
  );
}

function RenameSheet({ visible, circle, onClose, onDone }: { visible: boolean; circle: Circle; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(circle.name);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const submit = async () => {
    if (!name.trim()) return setErr('The name can’t be empty.');
    setBusy(true);
    setErr(null);
    try {
      await getApi().renameCircle(circle.id, name.trim());
      onDone();
    } catch (e) {
      setErr(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Rename circle">
      <Input label="Circle name" value={name} onChangeText={setName} maxLength={60} autoFocus returnKeyType="done" onSubmitEditing={submit} />
      {err ? <Banner tone="danger" text={err} /> : null}
      <Button title="Save" variant="accent" loading={busy} onPress={submit} />
    </Sheet>
  );
}
