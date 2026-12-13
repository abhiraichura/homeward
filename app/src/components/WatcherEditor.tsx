import { Icon } from '@/components/ui/Icon';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { COUNTRY_NAMES, DETAIL_LEVELS, DIAL_CODES, LOCALES, PHONE_PROBLEM, formatPhone, suggestLocale, toE164, type Circle, type ContactKind, type DetailLevel, type LocaleCode, type PublicUser, type WatcherInput } from '@homeward/shared';
import { usePalette } from '@/theme';
import { useConfig } from '@/lib/hooks';
import { usePhoneRegion } from '@/lib/region';
import { useUser } from '@/lib/session';
import { Avatar, Banner, Button, Card, Check, Input, Segmented, Sheet, Text } from './ui';

// `short` is for the four-way switch, which must fit a 320 px screen; `label` is the full name used in sentences.
export const DETAIL_COPY: Record<DetailLevel, { label: string; short: string; help: string }> = {
  alerts: { label: 'Problems', short: 'Problems', help: 'Nothing unless something goes wrong: a delay, a missed connection, no signal, a cancellation or an SOS. They can still open the trip any time to see where you are.' },
  arrival: { label: 'Arrival only', short: 'Arrival', help: 'One message when they arrive, plus anything urgent like a cancellation or SOS.' },
  key: { label: 'Key updates', short: 'Updates', help: 'Departures, arrivals, delays and when they are getting close.' },
  all: { label: 'Everything', short: 'All', help: 'Every step: boarding, stops, moving again and each change.' },
};

export function DetailPicker({ value, onChange }: { value: DetailLevel; onChange: (v: DetailLevel) => void }) {
  return (
    <View style={{ gap: 6 }}>
      <Segmented value={value} onChange={onChange} options={DETAIL_LEVELS.map((d) => ({ value: d, label: DETAIL_COPY[d].short }))} />
      <Text variant="small" tone="muted">
        <Text variant="small" style={{ fontWeight: '700' }}>
          {DETAIL_COPY[value].label}.{' '}
        </Text>
        {DETAIL_COPY[value].help}
      </Text>
    </View>
  );
}

/**
 * The language the question is asked in, for a person who is texted, WhatsApped or emailed. It is shown as chips because there are
 * too many for a segmented control. Each is named in its own language so the person choosing can find it without reading English.
 */
export function LanguagePicker({ value, onChange, note }: { value: LocaleCode; onChange: (v: LocaleCode) => void; note?: string }) {
  const p = usePalette();
  // The owner of the service can switch languages off (LANGUAGES); with only English left there is nothing to choose.
  const offered = useOfferedLanguages();
  if (offered.length < 2) return null;
  return (
    <View style={{ gap: 6 }}>
      <Text variant="small" tone="muted" style={{ fontWeight: '600' }}>
        Language of the message they get
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }} accessibilityRole="radiogroup">
        {LOCALES.filter((l) => offered.includes(l.code)).map((l) => {
          const on = l.code === value;
          return (
            <Pressable
              key={l.code}
              onPress={() => onChange(l.code)}
              accessibilityRole="radio"
              aria-checked={on}
              accessibilityLabel={l.name}
              style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1.5, borderColor: on ? p.text : p.line, backgroundColor: on ? p.card : p.cardAlt }}>
              <Text variant="small" style={{ fontWeight: on ? '700' : '500', color: on ? p.text : p.muted }}>
                {l.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <Text variant="small" tone="faint">
        {note ?? 'They can also change the language on the page they open.'}
      </Text>
    </View>
  );
}

/** The languages this service offers. Until the settings have loaded, only English: nothing is chosen from a list that may not apply. */
function useOfferedLanguages(): LocaleCode[] {
  const config = useConfig();
  return config.data?.languages ?? ['en'];
}

export type WatcherDraft = WatcherInput & { id: string; name: string; sub?: string; user?: PublicUser };

const KIND_LABEL: Record<ContactKind, string> = { sms: 'Text message', whatsapp: 'WhatsApp', email: 'Email' };

/** Add someone who gets a link instead of the app. */
export function AddLinkSheet({ visible, onClose, onAdd, sms, whatsapp, email }: { visible: boolean; onClose: () => void; onAdd: (w: Extract<WatcherInput, { kind: 'link' }>) => void; sms: boolean; whatsapp: boolean; email: boolean }) {
  const [label, setLabel] = useState('');
  const [kind, setKind] = useState<ContactKind | 'none'>('none');
  const [contact, setContact] = useState('');
  const [detail, setDetail] = useState<DetailLevel>('key');
  const [chosenLang, setChosenLang] = useState<LocaleCode | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [region, setRegion] = usePhoneRegion();
  // texts, WhatsApp and email reach people who never signed up, so they unlock once the sender has confirmed their own email
  const verified = useUser().emailVerified;
  const canReach = (sms || whatsapp || email) && verified;
  // Until the traveller picks one, guess from the country code of the number. It is only a starting point they can change.
  const phone = kind === 'sms' || kind === 'whatsapp' ? toE164(contact.trim(), region) : null;
  const offered = useOfferedLanguages();
  const suggested = phone && phone.ok ? suggestLocale(phone.e164) : null;
  const guessed = suggested && offered.includes(suggested) ? suggested : null;
  const lang: LocaleCode = chosenLang ?? guessed ?? 'en';
  const kinds = ([['none', 'Just a link'], ...(canReach && sms ? [['sms', 'Text']] : []), ...(canReach && whatsapp ? [['whatsapp', 'WhatsApp']] : []), ...(canReach && email ? [['email', 'Email']] : [])] as Array<[ContactKind | 'none', string]>);

  const reset = () => {
    setLabel('');
    setKind('none');
    setContact('');
    setDetail('key');
    setChosenLang(null);
    setErr(null);
  };
  const submit = () => {
    const name = label.trim();
    if (!name) return setErr('Who is this for? For example “Gran”.');
    let value: string | null = null;
    if (kind !== 'none') {
      const c = contact.trim();
      if (kind === 'email') {
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c)) return setErr('Enter a valid email address.');
        value = c;
      } else {
        // Send the full international number: that is what a text or WhatsApp needs to reach the right person.
        const phone = toE164(c, region);
        if (!phone.ok) return setErr(PHONE_PROBLEM[phone.reason]);
        value = phone.e164;
      }
    }
    onAdd({ kind: 'link', label: name, contactKind: kind === 'none' ? null : kind, contact: value, detail, lang: kind === 'none' ? null : lang });
    reset();
    onClose();
  };
  return (
    <Sheet visible={visible} onClose={() => { reset(); onClose(); }} title="Share by link" tall>
      <Text tone="muted">They don’t need the app or an account. They open a page that shows where you are and when you’ll arrive, and you can stop it at any time.</Text>
      <Input label="Who is it for?" value={label} onChangeText={setLabel} placeholder="Gran" maxLength={60} autoFocus />
      <View style={{ gap: 6 }}>
        <Text variant="small" tone="muted" style={{ fontWeight: '600' }}>
          Send them updates by
        </Text>
        <Segmented value={kind} onChange={setKind} options={kinds.map(([value, l]) => ({ value, label: l }))} />
      </View>
      {!verified && (sms || whatsapp || email) ? (
        <Banner
          tone="info"
          text="To send updates by text, WhatsApp or email, first confirm your own email address. It stops strangers from misusing this. You can still share a link and send it yourself."
          action="Confirm email"
          onAction={() => {
            reset();
            onClose();
            router.push('/settings');
          }}
        />
      ) : null}
      {kind !== 'none' ? (
        <Input
          label={kind === 'email' ? 'Email address' : `${KIND_LABEL[kind as ContactKind]} number`}
          value={contact}
          onChangeText={setContact}
          keyboardType={kind === 'email' ? 'email-address' : 'phone-pad'}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder={kind === 'email' ? 'gran@example.com' : '+44 7700 900123'}
        />
      ) : null}
      {kind === 'sms' || kind === 'whatsapp' ? <PhoneCheck contact={contact} region={region} onRegion={setRegion} /> : null}
      {kind !== 'none' ? (
        <LanguagePicker value={lang} onChange={setChosenLang} note={!chosenLang && guessed ? 'Chosen from the country code of the number. Change it if they read another language.' : undefined} />
      ) : null}
      {kind !== 'none' ? (
        <Banner
          tone="info"
          text={`${label.trim() || 'They'} will get one message asking if they would like updates. Nothing else is sent, and they cannot see where you are, until they say yes. They can stop it any time.`}
        />
      ) : null}
      <DetailPicker value={detail} onChange={setDetail} />
      {err ? <Banner tone="danger" text={err} /> : null}
      <Button title="Add" variant="accent" onPress={submit} />
    </Sheet>
  );
}

/** Shows how the number will be read, so a mistake is seen before the message is sent to the wrong place. */
function PhoneCheck({ contact, region, onRegion }: { contact: string; region: string | null; onRegion: (code: string) => void }) {
  const p = usePalette();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const typed = contact.trim();
  const phone = typed ? toE164(typed, region) : null;
  const matches = Object.entries(COUNTRY_NAMES)
    .filter(([, n]) => n.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => a[1].localeCompare(b[1]))
    .slice(0, 6);
  return (
    <View style={{ gap: 8 }}>
      {phone?.ok ? (
        <Text variant="small" style={{ color: p.success, fontWeight: '600' }} accessibilityLiveRegion="polite">
          {`Will be sent to ${formatPhone(phone.e164)}`}
        </Text>
      ) : phone && phone.reason === 'needs_country' ? (
        <Text variant="small" tone="muted" accessibilityLiveRegion="polite">
          Start with + and the country code, or choose a country below.
        </Text>
      ) : null}
      <Pressable onPress={() => setOpen(!open)} accessibilityRole="button" accessibilityState={{ expanded: open }} hitSlop={6}>
        <Text variant="small" tone="muted">
          {region ? `A number without + is read as ${COUNTRY_NAMES[region]} (+${DIAL_CODES[region]}). ` : 'A number without + cannot be read yet. '}
          <Text variant="small" style={{ color: p.accentText, fontWeight: '700' }}>
            {region ? 'Change' : 'Choose a country'}
          </Text>
        </Text>
      </Pressable>
      {open ? (
        <View style={{ gap: 6 }}>
          <Input value={q} onChangeText={setQ} placeholder="Search for a country" autoCorrect={false} accessibilityLabel="Search for a country" />
          {matches.map(([code, name]) => (
            <Pressable
              key={code}
              onPress={() => {
                onRegion(code);
                setOpen(false);
                setQ('');
              }}
              accessibilityRole="button"
              style={{ paddingVertical: 10, paddingHorizontal: 4, flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text>{name}</Text>
              <Text tone="muted">{`+${DIAL_CODES[code]}`}</Text>
            </Pressable>
          ))}
          {matches.length === 0 ? <Text variant="small" tone="muted">No match. You can always start the number with + and its country code.</Text> : null}
        </View>
      ) : null}
    </View>
  );
}

/** Pick who follows a trip: people in your circles, or anyone through a link. */
export function WatcherEditor({
  value, onChange, circles, selfId, features,
}: { value: WatcherDraft[]; onChange: (next: WatcherDraft[]) => void; circles: Circle[]; selfId: string; features: { sms: boolean; whatsapp: boolean; email: boolean } }) {
  const p = usePalette();
  const [linkOpen, setLinkOpen] = useState(false);
  const members = new Map<string, PublicUser>();
  for (const c of circles) for (const m of c.members) if (m.user.id !== selfId) members.set(m.user.id, m.user);
  const picked = (id: string) => value.find((w) => w.kind === 'member' && w.userId === id);

  const toggle = (u: PublicUser, on: boolean) => {
    if (!on) return onChange(value.filter((w) => !(w.kind === 'member' && w.userId === u.id)));
    onChange([...value, { id: `m-${u.id}`, kind: 'member', userId: u.id, detail: 'key', name: u.name, user: u }]);
  };
  const setDetail = (id: string, detail: DetailLevel) => onChange(value.map((w) => (w.id === id ? { ...w, detail } : w)));

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 10 }}>
        <Text variant="caption" tone="muted">
          People in your circles
        </Text>
        {members.size ? (
          <Card style={{ gap: 14 }}>
            {[...members.values()].map((u) => (
              <View key={u.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Avatar name={u.name} id={u.id} color={u.color} size={36} />
                <View style={{ flex: 1 }}>
                  <Check checked={!!picked(u.id)} onChange={(on) => toggle(u, on)} label={u.name} />
                </View>
              </View>
            ))}
          </Card>
        ) : (
          <Banner tone="info" title="No circle yet" text="Create a circle or join one with an invite code to follow trips in the app. Meanwhile you can share a link with anyone below." action="Open Family" onAction={() => router.push('/family')} />
        )}
      </View>

      <View style={{ gap: 10 }}>
        <Text variant="caption" tone="muted">
          Anyone, by link
        </Text>
        <Button title="Share with someone by link" icon="link" variant="soft" onPress={() => setLinkOpen(true)} />
      </View>

      {value.length ? (
        <View style={{ gap: 10 }}>
          <Text variant="caption" tone="muted">
            Following this trip ({value.length})
          </Text>
          {value.map((w) => (
            <Card key={w.id} style={{ gap: 12 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                {w.kind === 'member' && w.user ? (
                  <Avatar name={w.user.name} id={w.user.id} color={w.user.color} size={36} />
                ) : (
                  <View style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: p.cardAlt, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="link" size={18} color={p.muted} />
                  </View>
                )}
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {w.name}
                  </Text>
                  <Text variant="small" tone="muted" numberOfLines={1}>
                    {w.kind === 'member' ? 'In the app' : w.contactKind ? `Will be asked first, then updates by ${KIND_LABEL[w.contactKind].toLowerCase()}` : 'Link only'}
                  </Text>
                </View>
                <Pressable onPress={() => onChange(value.filter((x) => x.id !== w.id))} hitSlop={10} accessibilityRole="button" accessibilityLabel={`Remove ${w.name}`}>
                  <Icon name="close-circle" size={24} color={p.faint} />
                </Pressable>
              </View>
              <DetailPicker value={w.detail} onChange={(d) => setDetail(w.id, d)} />
            </Card>
          ))}
        </View>
      ) : null}

      <AddLinkSheet
        visible={linkOpen}
        onClose={() => setLinkOpen(false)}
        sms={features.sms}
        whatsapp={features.whatsapp}
        email={features.email}
        onAdd={(w) => onChange([...value, { ...w, id: `l-${Date.now().toString(36)}`, name: w.label }])}
      />
    </View>
  );
}

/** Strip the display fields before sending to the API. */
export function draftToWatcherInput(w: WatcherDraft): WatcherInput {
  if (w.kind === 'member') return { kind: 'member', userId: w.userId, detail: w.detail };
  return { kind: 'link', label: w.label, contactKind: w.contactKind ?? null, contact: w.contact ?? null, detail: w.detail, quiet: w.quiet ?? null, lang: w.lang ?? null };
}
