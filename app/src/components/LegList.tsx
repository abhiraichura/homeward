import { View } from 'react-native';
import { MODE_META, type Leg, type TripView } from '@homeward/shared';
import { useFmt } from '@/lib/format';
import { legTitle, shortPlace } from '@/lib/trip';
import { ModeIcon } from './ModeIcon';
import { Button, Card, Chip, Text, type ChipTone } from './ui';

const STATUS: Record<string, { label: string; tone: ChipTone }> = {
  scheduled: { label: 'Upcoming', tone: 'neutral' },
  boarding: { label: 'Boarding', tone: 'info' },
  moving: { label: 'On the way', tone: 'success' },
  arrived: { label: 'Arrived', tone: 'neutral' },
  cancelled: { label: 'Cancelled', tone: 'danger' },
  skipped: { label: 'Skipped', tone: 'neutral' },
};

function details(l: Leg): string[] {
  const d = l.details ?? {};
  const out: string[] = [];
  const pick = (k: string, label: string) => {
    const v = d[k];
    if (v != null && v !== '') out.push(`${label} ${v}`);
  };
  pick('depTerminal', 'Terminal');
  pick('depGate', 'Gate');
  if (d.arrTerminal) out.push(`Arrives terminal ${d.arrTerminal}`);
  if (d.baggage) out.push(`Baggage ${d.baggage}`);
  if (d.aircraft) out.push(String(d.aircraft));
  return out;
}

export function LegList({ view, canEdit, busy, onDepart, onArrive }: { view: TripView; canEdit: boolean; busy?: string | null; onDepart: (leg: Leg) => void; onArrive: (leg: Leg) => void }) {
  const f = useFmt();
  const active = view.trip.status === 'active';
  const current = view.legs.find((l) => l.status !== 'arrived' && l.status !== 'skipped' && l.status !== 'cancelled');
  return (
    <View style={{ gap: 10 }}>
      {view.legs.map((l) => {
        const st = STATUS[l.status] ?? STATUS.scheduled!;
        const isCurrent = current?.id === l.id;
        const dep = l.actualDep ?? l.estDep ?? l.schedDep;
        const arr = l.actualArr ?? l.estArr ?? l.schedArr;
        const changedDep = l.schedDep && dep && Math.abs(Date.parse(dep) - Date.parse(l.schedDep)) > 4 * 60_000 && !l.actualDep;
        const changedArr = l.schedArr && arr && Math.abs(Date.parse(arr) - Date.parse(l.schedArr)) > 4 * 60_000 && !l.actualArr;
        const extra = details(l);
        return (
          <Card key={l.id} style={{ gap: 10 }} tone={l.status === 'cancelled' ? 'danger' : 'default'}>
            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
              <ModeIcon mode={l.mode} size={38} muted={l.status === 'arrived'} />
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong" numberOfLines={2}>
                  {legTitle(l)}
                </Text>
                <Text variant="small" tone="muted" numberOfLines={1}>
                  {[MODE_META[l.mode].label, l.carrier, l.number].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <Chip label={st.label} tone={st.tone} />
            </View>

            <View style={{ flexDirection: 'row', gap: 16 }}>
              <View style={{ flex: 1 }}>
                <Text variant="caption" tone="faint">
                  {l.actualDep ? 'Left' : 'Departs'} · {shortPlace(l.from.name)}
                </Text>
                <Text variant="bodyStrong">{f.clock(dep, l.from.tz)}</Text>
                {changedDep ? (
                  <Text variant="small" tone="warning">
                    was {f.clock(l.schedDep, l.from.tz)}
                  </Text>
                ) : (
                  <Text variant="small" tone="faint">
                    {f.day(dep, l.from.tz)}
                  </Text>
                )}
              </View>
              <View style={{ flex: 1 }}>
                <Text variant="caption" tone="faint">
                  {l.actualArr ? 'Arrived' : 'Arrives'} · {shortPlace(l.to.name)}
                </Text>
                <Text variant="bodyStrong">{f.clock(arr, l.to.tz)}</Text>
                {changedArr ? (
                  <Text variant="small" tone="warning">
                    was {f.clock(l.schedArr, l.to.tz)}
                  </Text>
                ) : (
                  <Text variant="small" tone="faint">
                    {f.day(arr, l.to.tz)}
                  </Text>
                )}
              </View>
            </View>

            {extra.length ? (
              <Text variant="small" tone="muted">
                {extra.join(' · ')}
              </Text>
            ) : null}
            {l.notes ? (
              <Text variant="small" tone="muted">
                {l.notes}
              </Text>
            ) : null}

            {canEdit && active && isCurrent ? (
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {l.status !== 'moving' ? <Button title="We've set off" icon="play" small variant="soft" full={false} style={{ flex: 1 }} loading={busy === `d${l.id}`} onPress={() => onDepart(l)} /> : null}
                <Button title="We've arrived" icon="flag" small variant="soft" full={false} style={{ flex: 1 }} loading={busy === `a${l.id}`} onPress={() => onArrive(l)} />
              </View>
            ) : null}
          </Card>
        );
      })}
    </View>
  );
}
