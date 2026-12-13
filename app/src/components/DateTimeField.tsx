import { Icon } from '@/components/ui/Icon';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { formatDayTime, tzLabel, zonedParts, zonedToIso } from '@homeward/shared';
import { useFmt } from '@/lib/format';
import { radius, usePalette } from '@/theme';
import { Button, Sheet, Text } from './ui';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "14:30", "2:30pm", "1430", "9" → minutes since midnight, or null. */
export function parseTime(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/\./g, '');
  const m = /^(\d{1,2})(?::?(\d{2}))?\s*(am|pm)?$/.exec(s);
  if (!m) return null;
  let h = Number(m[1]);
  const mi = m[2] ? Number(m[2]) : 0;
  if (mi > 59) return null;
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    if (m[3] === 'pm' && h < 12) h += 12;
    if (m[3] === 'am' && h === 12) h = 0;
  } else if (h > 23) return null;
  return h * 60 + mi;
}

const pad = (n: number) => String(n).padStart(2, '0');
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

export interface DateTimeFieldProps {
  label: string;
  /** ISO instant, or null when not set. */
  value: string | null;
  onChange: (iso: string | null) => void;
  /** The time is read and shown as wall-clock time in this place (IANA zone). */
  tz?: string | null;
  placeholder?: string;
  error?: string | null;
  optional?: boolean;
  /** Where the calendar opens when there is no value yet. */
  defaultTo?: string | null;
  /** Pick a day only (the value is midnight at the place). */
  dateOnly?: boolean;
}

/**
 * A date and time field that works the same on iOS, Android and the web. The time is the local
 * time at the place (a 09:00 departure from Tokyo is 09:00 in Tokyo, whatever your phone says).
 */
export function DateTimeField({ label, value, onChange, tz, placeholder, error, optional, defaultTo, dateOnly }: DateTimeFieldProps) {
  const p = usePalette();
  const f = useFmt();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text variant="small" tone="muted" style={{ fontWeight: '600' }}>
        {label}
        {optional ? ' (optional)' : ''}
      </Text>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value ? (dateOnly ? f.day(value, tz) : formatDayTime(value, tz, null)) : 'not set'}`}
        style={[styles.box, { backgroundColor: p.card, borderColor: error ? p.danger : p.line }]}>
        <Icon name="calendar-outline" size={18} color={p.faint} />
        <View style={{ flex: 1 }}>
          <Text tone={value ? 'default' : 'faint'} numberOfLines={1}>
            {value ? (dateOnly ? f.dayLong(value, tz) : f.dayTime(value, tz)) : placeholder ?? (dateOnly ? 'Choose a date' : 'Choose date and time')}
          </Text>
        </View>
        {value && tz && !dateOnly ? (
          <Text variant="small" tone="faint">
            {tzLabel(value, tz)}
          </Text>
        ) : null}
        {value && optional ? (
          <Pressable onPress={() => onChange(null)} hitSlop={10} accessibilityLabel={`Clear ${label}`}>
            <Icon name="close-circle" size={20} color={p.faint} />
          </Pressable>
        ) : null}
      </Pressable>
      {error ? (
        <Text variant="small" tone="danger">
          {error}
        </Text>
      ) : null}
      <PickerSheet
        visible={open}
        title={label}
        value={value}
        tz={tz}
        seed={defaultTo}
        dateOnly={dateOnly}
        onClose={() => setOpen(false)}
        onPick={(iso) => {
          onChange(iso);
          setOpen(false);
        }}
      />
    </View>
  );
}

function PickerSheet({ visible, title, value, tz, seed, dateOnly, onClose, onPick }: { visible: boolean; title: string; value: string | null; tz?: string | null; seed?: string | null; dateOnly?: boolean; onClose: () => void; onPick: (iso: string) => void }) {
  const p = usePalette();
  const f = useFmt();
  const start = useMemo(() => {
    const base = value ? Date.parse(value) : seed ? Date.parse(seed) : Date.now() + 3600_000;
    const z = zonedParts(base, tz);
    return { ...z, minutes: value ? z.hour * 60 + z.minute : seed ? z.hour * 60 + z.minute : Math.ceil((z.hour * 60 + z.minute) / 15) * 15 };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  const [y, setY] = useState(start.year);
  const [mo, setMo] = useState(start.month);
  const [day, setDay] = useState(start.day);
  const [minutes, setMinutes] = useState(Math.min(start.minutes, 24 * 60 - 1));
  const [text, setText] = useState('');
  const [bad, setBad] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setY(start.year);
    setMo(start.month);
    setDay(start.day);
    setMinutes(Math.min(start.minutes, 24 * 60 - 1));
  }, [visible, start]);

  const shown = `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
  useEffect(() => {
    setText(shown);
    setBad(false);
  }, [shown]);

  const first = (new Date(Date.UTC(y, mo - 1, 1)).getUTCDay() + 6) % 7; // Monday first
  const total = daysIn(y, mo);
  const cells: Array<number | null> = [...Array(first).fill(null), ...Array.from({ length: total }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);

  const shift = (d: number) => {
    const next = new Date(Date.UTC(y, mo - 1 + d, 1));
    setY(next.getUTCFullYear());
    setMo(next.getUTCMonth() + 1);
    setDay((cur) => Math.min(cur, daysIn(next.getUTCFullYear(), next.getUTCMonth() + 1)));
  };
  const step = (delta: number) => setMinutes((m) => (m + delta + 24 * 60) % (24 * 60));
  const commitText = () => {
    const parsed = parseTime(text);
    if (parsed == null) setBad(true);
    else {
      setBad(false);
      setMinutes(parsed);
    }
  };
  const finalIso = () => {
    if (dateOnly) return zonedToIso(y, mo, Math.min(day, total), 0, 0, tz);
    const parsed = parseTime(text);
    const mins = parsed ?? minutes;
    return zonedToIso(y, mo, Math.min(day, total), Math.floor(mins / 60), mins % 60, tz);
  };
  const preview = zonedToIso(y, mo, Math.min(day, total), Math.floor(minutes / 60), minutes % 60, tz);
  const today = zonedParts(Date.now(), tz);

  return (
    <Sheet visible={visible} onClose={onClose} title={title} tall>
      <View style={styles.monthRow}>
        <Pressable onPress={() => shift(-1)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Previous month" style={styles.nav}>
          <Icon name="chevron-back" size={22} color={p.text} />
        </Pressable>
        <Text variant="h3" style={{ flex: 1 }} center accessibilityLiveRegion="polite">
          {MONTHS[mo - 1]} {y}
        </Text>
        <Pressable onPress={() => shift(1)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Next month" style={styles.nav}>
          <Icon name="chevron-forward" size={22} color={p.text} />
        </Pressable>
      </View>
      <View style={styles.grid}>
        {WEEKDAYS.map((w) => (
          <View key={w} style={styles.cell}>
            <Text variant="caption" tone="faint">
              {w}
            </Text>
          </View>
        ))}
        {cells.map((c, i) => {
          const selected = c === day;
          const isToday = c === today.day && mo === today.month && y === today.year;
          return (
            <View key={i} style={styles.cell}>
              {c ? (
                <Pressable
                  onPress={() => setDay(c)}
                  accessibilityRole="button"
                  accessibilityLabel={`${c} ${MONTHS[mo - 1]} ${y}`}
                  aria-selected={selected}
                  style={[styles.day, selected && { backgroundColor: p.brand }, !selected && isToday && { borderWidth: 1.5, borderColor: p.accent }]}>
                  <Text style={{ color: selected ? p.onBrand : p.text, fontWeight: selected || isToday ? '700' : '400' }}>{c}</Text>
                </Pressable>
              ) : null}
            </View>
          );
        })}
      </View>

      {dateOnly ? null : (
      <>
      <View style={[styles.timeBox, { backgroundColor: p.card, borderColor: bad ? p.danger : p.line }]}>
        <Pressable onPress={() => step(-15)} hitSlop={8} accessibilityRole="button" accessibilityLabel="15 minutes earlier" style={[styles.step, { backgroundColor: p.cardAlt }]}>
          <Icon name="remove" size={20} color={p.text} />
        </Pressable>
        <View style={{ flex: 1, alignItems: 'center' }}>
          <TextInput
            value={text}
            onChangeText={(t) => {
              setText(t);
              setBad(false);
            }}
            onBlur={commitText}
            onSubmitEditing={commitText}
            keyboardType="numbers-and-punctuation"
            returnKeyType="done"
            maxLength={8}
            selectTextOnFocus
            accessibilityLabel="Time"
            style={[styles.time, { color: p.text }, { outlineStyle: 'none' } as object]}
          />
          <Text variant="small" tone={bad ? 'danger' : 'faint'}>
            {bad ? 'Try 14:30 or 2:30pm' : `Local time${tz ? ' at the place' : ''}`}
          </Text>
        </View>
        <Pressable onPress={() => step(15)} hitSlop={8} accessibilityRole="button" accessibilityLabel="15 minutes later" style={[styles.step, { backgroundColor: p.cardAlt }]}>
          <Icon name="add" size={20} color={p.text} />
        </Pressable>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        {[-60, -5, 5, 60].map((d) => (
          <Pressable key={d} onPress={() => step(d)} accessibilityRole="button" style={[styles.quick, { backgroundColor: p.cardAlt }]}>
            <Text variant="small" style={{ fontWeight: '600' }}>
              {d > 0 ? '+' : '−'}
              {Math.abs(d) >= 60 ? `${Math.abs(d) / 60} h` : `${Math.abs(d)} min`}
            </Text>
          </Pressable>
        ))}
      </View>
      </>
      )}

      <Text variant="small" tone="muted" center>
        {dateOnly ? f.dayLong(preview, tz) : f.dayTime(preview, tz)}
        {tz && !dateOnly ? ` (${tzLabel(preview, tz)})` : ''}
      </Text>
      <Button title="Done" variant="accent" onPress={() => onPick(finalIso())} />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, borderWidth: 1.5, borderRadius: radius.md, paddingHorizontal: 14 },
  monthRow: { flexDirection: 'row', alignItems: 'center' },
  nav: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, alignItems: 'center', justifyContent: 'center', height: 44 },
  day: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  timeBox: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1.5, borderRadius: radius.md, padding: 10 },
  step: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  time: { fontSize: 34, fontWeight: '800', textAlign: 'center', minWidth: 120, paddingVertical: 2 },
  quick: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill },
});
