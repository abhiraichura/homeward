import { Icon } from '@/components/ui/Icon';
import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { LOCALES, type PublicUser, type Watcher } from '@homeward/shared';
import { ExpectedByField, SafeCheckPicker } from '@/components/SafeCheck';
import { AddLinkSheet, DETAIL_COPY, DetailPicker, LanguagePicker } from '@/components/WatcherEditor';
import { Avatar, Banner, Button, Card, Check, Empty, Header, Input, Loading, Screen, Section, Sheet, Text, useConfirm, useToast } from '@/components/ui';
import { errorMessage, getApi } from '@/lib/api';
import { useCircles, useConfig, useTrip } from '@/lib/hooks';
import { primeTrip } from '@/lib/query';
import { useUser } from '@/lib/session';
import { copyText, shareText } from '@/lib/share';
import { useFmt } from '@/lib/format';
import { usePalette } from '@/theme';

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export default function Share() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useTrip(id);
  const circles = useCircles();
  const config = useConfig();
  const me = useUser();
  const toast = useToast();
  const [addMember, setAddMember] = useState(false);
  const [addLink, setAddLink] = useState(false);

  if (q.isLoading) {
    return (
      <Screen>
        <Header title="Who follows" back />
        <Loading />
      </Screen>
    );
  }
  const view = q.data;
  if (!view || view.viewer.role !== 'traveler') {
    return (
      <Screen>
        <Header title="Who follows" back />
        <Empty icon="lock-closed" title="Only the traveller can change this" text="The person making the trip chooses who follows it." />
      </Screen>
    );
  }
  const tripId = view.trip.id;
  const watchers = (view.watchers ?? []).filter((w) => !w.revokedAt);
  const followingIds = new Set(watchers.map((w) => w.user?.id).filter(Boolean) as string[]);
  const candidates = new Map<string, PublicUser>();
  for (const c of circles.data ?? []) for (const m of c.members) if (m.user.id !== me.id && !followingIds.has(m.user.id)) candidates.set(m.user.id, m.user);
  const feats = config.data?.features;
  const ended = view.trip.status === 'completed' || view.trip.status === 'cancelled';

  const refresh = async () => {
    const fresh = await getApi().trip(tripId);
    primeTrip(fresh);
  };

  return (
    <Screen>
      <Header title="Who follows" subtitle={view.trip.title} back large />
      {ended ? <Banner tone="info" text="This trip has ended. Followers can still see how it went until you delete it." /> : null}
      {!watchers.length ? <Empty icon="people-circle" title="Nobody is following yet" text="Add people from your circles, or share a link with anyone, even without the app." /> : null}

      {watchers.map((w) => (
        <WatcherCard key={w.id} tripId={tripId} w={w} onChanged={refresh} />
      ))}

      {!ended ? (
        <Section title="Add someone">
          <View style={{ gap: 10 }}>
            <Button title="From my circles" icon="people" variant="soft" onPress={() => setAddMember(true)} />
            <Button title="Share by link" icon="link" variant="soft" onPress={() => setAddLink(true)} />
          </View>
        </Section>
      ) : null}

      {!ended ? (
        <Section title="If you’re late">
          <Card>
            <SafeCheckPicker
              value={(view.trip.checkGraceMin as 30 | 60 | 120 | null) ?? null}
              onChange={async (v) => {
                try {
                  primeTrip(await getApi().updateTrip(tripId, { checkGraceMin: v }));
                } catch (e) {
                  toast.show(errorMessage(e), 'error');
                }
              }}
            />
            {view.trip.checkGraceMin ? (
              <View style={{ marginTop: 14 }}>
                <ExpectedByField
                  expectedBy={view.trip.expectedBy}
                  base={Math.max(Date.now(), view.trip.startedAt ? 0 : Date.parse(view.legs[0]?.schedDep ?? '') || 0)}
                  onChange={async (iso) => {
                    try {
                      primeTrip(await getApi().updateTrip(tripId, { expectedBy: iso }));
                      return true;
                    } catch (e) {
                      toast.show(errorMessage(e), 'error');
                      return false;
                    }
                  }}
                />
              </View>
            ) : null}
          </Card>
        </Section>
      ) : null}

      <Sheet visible={addMember} onClose={() => setAddMember(false)} title="Add from your circles">
        {candidates.size ? (
          [...candidates.values()].map((u) => (
            <Pressable
              key={u.id}
              accessibilityRole="button"
              onPress={async () => {
                try {
                  await getApi().addWatcher(tripId, { kind: 'member', userId: u.id, detail: 'key' });
                  await refresh();
                  toast.show(`${u.name} can follow this trip now`, 'success');
                  setAddMember(false);
                } catch (e) {
                  toast.show(errorMessage(e), 'error');
                }
              }}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 }}>
              <Avatar name={u.name} id={u.id} color={u.color} size={40} />
              <Text variant="bodyStrong" style={{ flex: 1 }}>
                {u.name}
              </Text>
              <Icon name="add-circle" size={26} color="#ff7a1a" />
            </Pressable>
          ))
        ) : (
          <Text tone="muted">Everyone in your circles is already following, or you have no circles yet. Make or join one in the Family tab.</Text>
        )}
      </Sheet>
      <AddLinkSheet
        visible={addLink}
        onClose={() => setAddLink(false)}
        sms={!!feats?.sms}
        whatsapp={!!feats?.whatsapp}
        email={!!feats?.email}
        onAdd={async (w) => {
          try {
            const added = await getApi().addWatcher(tripId, w);
            await refresh();
            toast.show(`Link ready for ${added.label}`, 'success');
          } catch (e) {
            toast.show(errorMessage(e), 'error');
          }
        }}
      />
    </Screen>
  );
}

function WatcherCard({ tripId, w, onChanged }: { tripId: string; w: Watcher; onChanged: () => Promise<void> }) {
  const p = usePalette();
  const f = useFmt();
  const toast = useToast();
  const confirm = useConfirm();
  const [quiet, setQuiet] = useState(!!w.quiet);
  const [from, setFrom] = useState(w.quiet?.from ?? '22:00');
  const [to, setTo] = useState(w.quiet?.to ?? '07:00');
  const [err, setErr] = useState<string | null>(null);
  const isLink = w.kind === 'link';

  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    try {
      await fn();
      await onChanged();
      if (ok) toast.show(ok, 'success');
    } catch (e) {
      toast.show(errorMessage(e), 'error');
    }
  };

  return (
    <Card style={{ gap: 14 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {w.user ? (
          <Avatar name={w.user.name} id={w.user.id} color={w.user.color} size={40} />
        ) : (
          <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: p.cardAlt, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="link" size={20} color={p.muted} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong" numberOfLines={1}>
            {w.label}
          </Text>
          <Text variant="small" tone="muted" numberOfLines={1}>
            {isLink ? (w.contactKind ? `Updates by ${w.contactKind === 'sms' ? 'text' : w.contactKind}${w.contactHint ? ` (${w.contactHint})` : ''}` : 'Link only') : 'In the app'}
            {w.consent === 'waiting' || w.consent === 'declined' ? '' : w.lastOpenedAt ? ` · opened ${f.ago(w.lastOpenedAt)}` : isLink ? ' · not opened yet' : ''}
          </Text>
        </View>
        <Pressable
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={`Stop ${w.label} following`}
          onPress={async () => {
            if (await confirm({ title: `Stop ${w.label} following?`, text: isLink ? 'Their link stops working straight away.' : 'This trip disappears from their list.', confirmLabel: 'Stop sharing', danger: true })) {
              await run(() => getApi().removeWatcher(tripId, w.id), `${w.label} removed`);
            }
          }}>
          <Icon name="close-circle" size={26} color={p.faint} />
        </Pressable>
      </View>

      {w.consent === 'waiting' ? (
        <Banner
          tone="info"
          title={`Waiting for ${w.label} to accept`}
          text={`${w.label} was sent a message asking if they want updates${w.inviteSentAt ? ` ${f.ago(w.inviteSentAt)}` : ''}. Until they say yes, nothing else is sent and they cannot see your trip.`}
          action="Ask again"
          onAction={() => void run(() => getApi().resendInvite(tripId, w.id), `Asked ${w.label} again`)}
        />
      ) : null}
      {w.consent === 'waiting' ? <LanguagePicker value={w.lang ?? 'en'} onChange={(lang) => void run(() => getApi().updateWatcher(tripId, w.id, { lang }), `The next message to ${w.label} will be in ${LOCALES.find((l) => l.code === lang)?.name ?? 'that language'}`)} note="Applies if you ask again. They can also change the language on the page they open." /> : null}
      {w.consent === 'declined' ? (
        <Banner tone="warning" title={`${w.label} is not receiving updates`} text="They said no or stopped the messages, so they will not hear about this trip. If you need them to know, tell them yourself." />
      ) : null}

      {isLink && w.url ? (
        <View style={{ backgroundColor: p.cardAlt, borderRadius: 12, padding: 12, gap: 10 }}>
          <Text variant="small" tone="muted" selectable numberOfLines={2} style={{ fontFamily: 'Courier' }}>
            {w.url}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button
              title="Share link"
              icon="share-social"
              small
              full={false}
              onPress={async () => {
                const r = await shareText(`Follow my trip live, no app needed: ${w.url}`, 'Follow my trip');
                if (r === 'copied') toast.show('Link copied. Paste it in a message.', 'success');
              }}
            />
            <Button title="Copy" icon="copy" small full={false} variant="soft" onPress={async () => toast.show((await copyText(w.url!)) ? 'Link copied' : 'Could not copy', 'info')} />
          </View>
        </View>
      ) : null}

      <DetailPicker value={w.detail} onChange={(detail) => void run(() => getApi().updateWatcher(tripId, w.id, { detail }))} />

      {isLink ? (
        <View style={{ gap: 10 }}>
          <Check checked={quiet} onChange={(v) => { setQuiet(v); if (!v) void run(() => getApi().updateWatcher(tripId, w.id, { quiet: null })); }} label="Quiet hours" sub={`Only urgent alerts reach ${w.label} during this time (their time zone is used).`} />
          {quiet ? (
            <View style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Input label="From" value={from} onChangeText={setFrom} maxLength={5} keyboardType="numbers-and-punctuation" />
                </View>
                <View style={{ flex: 1 }}>
                  <Input label="Until" value={to} onChangeText={setTo} maxLength={5} keyboardType="numbers-and-punctuation" />
                </View>
              </View>
              {err ? <Text variant="small" tone="danger">{err}</Text> : null}
              <Button
                title="Save quiet hours"
                small
                full={false}
                variant="soft"
                onPress={() => {
                  if (!HHMM.test(from) || !HHMM.test(to)) return setErr('Use 24-hour times like 22:00 and 07:00.');
                  setErr(null);
                  void run(() => getApi().updateWatcher(tripId, w.id, { quiet: { from, to } }), 'Saved');
                }}
              />
            </View>
          ) : null}
        </View>
      ) : (
        <Text variant="small" tone="faint">
          {DETAIL_COPY[w.detail].label}. They can set their own quiet hours in Settings.
        </Text>
      )}
    </Card>
  );
}
