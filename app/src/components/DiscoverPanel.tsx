import { Icon } from '@/components/ui/Icon';
import { Ionicons } from '@expo/vector-icons';
import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as WebBrowser from 'expo-web-browser';
import { useState } from 'react';
import { Linking, Platform, Pressable, ScrollView, View } from 'react-native';
import type { Discovery, PlaceKind } from '@homeward/shared';
import { errorMessage, getApi } from '@/lib/api';
import { useFmt } from '@/lib/format';
import { radius, usePalette } from '@/theme';
import { Card, Chip, Empty, Loading, Text } from './ui';

const KINDS: Array<{ key: string; label: string; kinds: PlaceKind[] | null; icon: keyof typeof Ionicons.glyphMap }> = [
  { key: 'all', label: 'Everything', kinds: null, icon: 'apps' },
  { key: 'eat', label: 'Eat & drink', kinds: ['food', 'cafe'], icon: 'restaurant' },
  { key: 'see', label: 'See & learn', kinds: ['sight'], icon: 'camera' },
  { key: 'stop', label: 'Rest stops', kinds: ['fuel', 'toilet', 'rest'], icon: 'cafe' },
  { key: 'stay', label: 'Stay', kinds: ['lodging'], icon: 'bed' },
  { key: 'health', label: 'Pharmacy', kinds: ['pharmacy'], icon: 'medkit' },
];

const KIND_ICON: Record<PlaceKind, keyof typeof Ionicons.glyphMap> = {
  food: 'restaurant', cafe: 'cafe', fuel: 'speedometer', toilet: 'water', rest: 'leaf', sight: 'camera', lodging: 'bed', pharmacy: 'medkit', transport: 'train', other: 'location',
};

async function openUrl(url: string) {
  try {
    if (Platform.OS === 'web') await Linking.openURL(url);
    else await WebBrowser.openBrowserAsync(url);
  } catch {
    /* nothing sensible to do */
  }
}

export interface DiscoverPanelProps {
  lat: number;
  lon: number;
  /** "Porto" - used for the sentence "Things near Porto". */
  label: string;
  radius?: number;
  /** Called when a place is chosen so the map can highlight it. */
  onSelect?: (item: { id: string; lat: number; lon: number; name: string; kind: 'place' | 'history' }) => void;
  compact?: boolean;
}

export function DiscoverPanel({ lat, lon, label, radius: rad = 3000, onSelect, compact }: DiscoverPanelProps) {
  const p = usePalette();
  const f = useFmt();
  const [kind, setKind] = useState('all');
  const sel = KINDS.find((k) => k.key === kind)!;
  const q = useQuery<Discovery>({
    queryKey: ['places', Math.round(lat * 200) / 200, Math.round(lon * 200) / 200, rad, kind],
    queryFn: () => getApi().discover(lat, lon, { radius: rad, kinds: sel.kinds?.join(','), label }),
    staleTime: 10 * 60_000,
  });
  const data = q.data;
  const places = data?.places ?? [];
  const history = kind === 'all' || kind === 'see' ? data?.history ?? [] : [];

  return (
    <View style={{ gap: 14 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
        {KINDS.map((k) => (
          <Chip key={k.key} label={k.label} icon={k.icon} selected={kind === k.key} onPress={() => setKind(k.key)} />
        ))}
      </ScrollView>

      {q.isLoading ? <Loading label={`Looking around ${label}…`} /> : null}
      {q.isError ? <Empty icon="cloud-offline" title="Couldn’t load suggestions" text={errorMessage(q.error)} action="Try again" onAction={() => q.refetch()} /> : null}

      {data && !places.length && !history.length ? <Empty icon="compass" title="Nothing found nearby" text="Try another category, or check again once you’re closer to a town." /> : null}

      {history.length ? (
        <View style={{ gap: 10 }}>
          <Text variant="caption" tone="muted">
            Worth knowing about
          </Text>
          {history.slice(0, compact ? 2 : 5).map((h) => (
            <Card key={h.id} onPress={() => (onSelect ? onSelect({ id: h.id, lat: h.lat, lon: h.lon, name: h.title, kind: 'history' }) : openUrl(h.url))} style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', gap: 12 }}>
                {h.thumbnail ? <Image source={{ uri: h.thumbnail }} style={{ width: 72, height: 72, borderRadius: radius.md, backgroundColor: p.cardAlt }} contentFit="cover" accessibilityLabel={h.title} /> : null}
                <View style={{ flex: 1, gap: 2 }}>
                  <Text variant="bodyStrong" numberOfLines={2}>
                    {h.title}
                  </Text>
                  <Text variant="small" tone="muted" numberOfLines={4}>
                    {h.extract}
                  </Text>
                </View>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <Text variant="small" tone="faint" style={{ flex: 1 }}>
                  {f.dist(h.distanceM)} away
                </Text>
                {onSelect ? (
                  <Pressable onPress={() => openUrl(h.url)} hitSlop={8} accessibilityRole="link">
                    <Text variant="small" tone="accent" style={{ fontWeight: '700' }}>
                      Read more
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </Card>
          ))}
        </View>
      ) : null}

      {places.length ? (
        <View style={{ gap: 10 }}>
          <Text variant="caption" tone="muted">
            Near {label}
          </Text>
          {places.slice(0, compact ? 6 : 20).map((pl) => (
            <Card key={pl.id} onPress={() => onSelect?.({ id: pl.id, lat: pl.lat, lon: pl.lon, name: pl.name, kind: 'place' })} style={{ gap: 6 }}>
              <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center' }}>
                <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: p.cardAlt, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={KIND_ICON[pl.kind] ?? 'location'} size={20} color={p.brand} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong" numberOfLines={1}>
                    {pl.name}
                  </Text>
                  <Text variant="small" tone="muted" numberOfLines={1}>
                    {[pl.cuisine?.replace(/;/g, ', ').replace(/_/g, ' '), f.dist(pl.distanceM)].filter(Boolean).join(' · ')}
                  </Text>
                </View>
                {pl.dietMatch ? <Chip label="Fits your diet" tone="success" icon="leaf" /> : null}
              </View>
              {pl.openingHours || pl.address || pl.accessible ? (
                <Text variant="small" tone="faint" numberOfLines={2}>
                  {[pl.openingHours, pl.address, pl.accessible ? 'Step-free access' : null].filter(Boolean).join(' · ')}
                </Text>
              ) : null}
              {pl.website || pl.phone ? (
                <View style={{ flexDirection: 'row', gap: 16 }}>
                  {pl.website ? (
                    <Pressable onPress={() => openUrl(pl.website!)} hitSlop={8} accessibilityRole="link">
                      <Text variant="small" tone="accent" style={{ fontWeight: '700' }}>
                        Website
                      </Text>
                    </Pressable>
                  ) : null}
                  {pl.phone ? (
                    <Pressable onPress={() => Linking.openURL(`tel:${pl.phone}`)} hitSlop={8} accessibilityRole="link">
                      <Text variant="small" tone="accent" style={{ fontWeight: '700' }}>
                        Call
                      </Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </Card>
          ))}
        </View>
      ) : null}

      {data?.attribution?.length ? (
        <Text variant="small" tone="faint">
          {data.attribution.join(' · ')}
        </Text>
      ) : null}
    </View>
  );
}
