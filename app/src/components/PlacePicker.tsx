import { Icon } from '@/components/ui/Icon';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import type { GeoResult, Place } from '@homeward/shared';
import { errorMessage, getApi } from '@/lib/api';
import { currentPosition } from '@/lib/tracking';
import { radius, usePalette } from '@/theme';
import { Input, Row, Sheet, Text } from './ui';

export function toPlace(r: GeoResult): Place {
  return { name: r.name, address: r.address ?? null, lat: r.lat, lon: r.lon, tz: r.tz ?? null, iata: r.iata ?? null };
}

export interface PlacePickerProps {
  label: string;
  value: Place | null;
  onChange: (p: Place | null) => void;
  /** Prefer airports in results (flights). */
  airports?: boolean;
  /** Bias results toward here (for example the other end of the leg). */
  near?: { lat: number; lon: number } | null;
  placeholder?: string;
  error?: string | null;
  allowCurrent?: boolean;
}

export function PlacePicker({ label, value, onChange, airports, near, placeholder = 'Search for a place', error, allowCurrent = true }: PlacePickerProps) {
  const p = usePalette();
  const [open, setOpen] = useState(false);
  return (
    <View style={{ gap: 6 }}>
      <Text variant="small" tone="muted" style={{ fontWeight: '600' }}>
        {label}
      </Text>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value?.name ?? 'not set'}`}
        style={[styles.box, { backgroundColor: p.card, borderColor: error ? p.danger : p.line }]}>
        <Icon name={airports ? 'airplane-outline' : 'location-outline'} size={18} color={p.faint} />
        <View style={{ flex: 1 }}>
          <Text tone={value ? 'default' : 'faint'} numberOfLines={1}>
            {value ? value.name : placeholder}
          </Text>
          {value?.address ? (
            <Text variant="small" tone="faint" numberOfLines={1}>
              {value.address}
            </Text>
          ) : null}
        </View>
        {value ? (
          <Pressable onPress={() => onChange(null)} hitSlop={10} accessibilityLabel={`Clear ${label}`}>
            <Icon name="close-circle" size={20} color={p.faint} />
          </Pressable>
        ) : (
          <Icon name="search" size={18} color={p.faint} />
        )}
      </Pressable>
      {error ? (
        <Text variant="small" tone="danger">
          {error}
        </Text>
      ) : null}
      <SearchSheet
        visible={open}
        title={label}
        airports={airports}
        near={near}
        allowCurrent={allowCurrent}
        onClose={() => setOpen(false)}
        onPick={(pl) => {
          onChange(pl);
          setOpen(false);
        }}
      />
    </View>
  );
}

function SearchSheet({ visible, title, airports, near, allowCurrent, onClose, onPick }: { visible: boolean; title: string; airports?: boolean; near?: { lat: number; lon: number } | null; allowCurrent?: boolean; onClose: () => void; onPick: (p: Place) => void }) {
  const p = usePalette();
  const [q, setQ] = useState('');
  const [results, setResults] = useState<GeoResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (!visible) {
      setQ('');
      setResults([]);
      setErr(null);
    }
  }, [visible]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      setBusy(false);
      setErr(null);
      return;
    }
    const mine = ++seq.current;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const r = await getApi().searchPlaces(term, { near: near ?? undefined, airports });
        if (mine !== seq.current) return;
        setResults(r);
        setErr(null);
      } catch (e) {
        if (mine !== seq.current) return;
        setErr(errorMessage(e, 'Search is unavailable right now.'));
      } finally {
        if (mine === seq.current) setBusy(false);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [q, near?.lat, near?.lon, airports]);

  const useHere = async () => {
    setLocating(true);
    setErr(null);
    try {
      const pos = await currentPosition();
      if (!pos) {
        setErr('Could not get your location. Check that location is allowed for Homeward.');
        return;
      }
      const hit = await getApi().reverseGeocode(pos.lat, pos.lon).catch(() => null);
      onPick(hit ? { ...toPlace(hit), name: hit.name || 'My location' } : { name: 'My location', lat: pos.lat, lon: pos.lon });
    } finally {
      setLocating(false);
    }
  };

  return (
    <Sheet visible={visible} onClose={onClose} title={title} tall>
      <Input value={q} onChangeText={setQ} placeholder={airports ? 'City, airport or code (e.g. LHR)' : 'Address, city or place'} icon="search" autoFocus autoCorrect={false} autoCapitalize="none" returnKeyType="search" right={busy ? <ActivityIndicator color={p.accent} /> : undefined} />
      {allowCurrent ? (
        <Pressable onPress={useHere} disabled={locating} accessibilityRole="button" style={[styles.here, { backgroundColor: p.cardAlt }]}>
          {locating ? <ActivityIndicator color={p.accent} /> : <Icon name="navigate" size={18} color={p.accent} />}
          <Text style={{ fontWeight: '600' }}>Use my current location</Text>
        </Pressable>
      ) : null}
      {err ? (
        <Text variant="small" tone="danger">
          {err}
        </Text>
      ) : null}
      <View>
        {results.map((r, i) => (
          <Row
            key={r.id}
            title={r.name}
            subtitle={[r.iata ? r.iata.toUpperCase() : null, r.address].filter(Boolean).join(' · ') || null}
            icon={r.iata ? 'airplane' : 'location'}
            onPress={() => onPick(toPlace(r))}
            last={i === results.length - 1}
          />
        ))}
        {!busy && !err && q.trim().length >= 2 && results.length === 0 ? (
          <Text tone="muted" center style={{ paddingVertical: 20 }}>
            Nothing found for “{q.trim()}”. Try a nearby city or a different spelling.
          </Text>
        ) : null}
        {q.trim().length < 2 && !err ? (
          <Text tone="faint" center style={{ paddingVertical: 20 }}>
            {airports ? 'Type a city, airport name or 3-letter code.' : 'Type at least two letters.'}
          </Text>
        ) : null}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, borderWidth: 1.5, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 8 },
  here: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: radius.md },
});
