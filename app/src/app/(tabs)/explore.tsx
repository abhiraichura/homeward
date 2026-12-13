import { useEffect, useState } from 'react';
import { DiscoverPanel } from '@/components/DiscoverPanel';
import { PlacePicker } from '@/components/PlacePicker';
import { Banner, Button, Card, Header, Screen, Text, useWide } from '@/components/ui';
import { getApi } from '@/lib/api';
import { kv } from '@/lib/storage';
import { currentPosition } from '@/lib/tracking';
import type { Place } from '@homeward/shared';

export default function Explore() {
  const wide = useWide();
  const [center, setCenter] = useState<Place | null>(null);
  const [locating, setLocating] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    void kv.get<Place>('explore.center').then((c) => c && setCenter(c));
  }, []);
  const choose = (pl: Place | null) => {
    setCenter(pl);
    if (pl) void kv.set('explore.center', pl);
    else void kv.remove('explore.center');
  };

  const nearMe = async () => {
    setLocating(true);
    setErr(null);
    try {
      const pos = await currentPosition();
      if (!pos) return setErr('Could not get your location. Allow location for Homeward, or search for a place instead.');
      const hit = await getApi().reverseGeocode(pos.lat, pos.lon).catch(() => null);
      choose({ name: hit?.name ?? 'Near you', address: hit?.address ?? null, lat: pos.lat, lon: pos.lon, tz: hit?.tz ?? null });
    } finally {
      setLocating(false);
    }
  };

  return (
    <Screen maxWidth={wide ? 900 : 760}>
      <Header title="Explore" subtitle="Food, sights and the story of the places on your way" large />
      <Card style={{ gap: 12 }}>
        <PlacePicker label="Around" value={center} onChange={choose} placeholder="Search for a town or place" allowCurrent={false} />
        <Button title="Near me" icon="navigate" variant="soft" loading={locating} onPress={nearMe} />
        {err ? <Banner tone="warning" text={err} /> : null}
      </Card>
      {center ? (
        <DiscoverPanel lat={center.lat} lon={center.lon} label={center.name.split(',')[0] ?? center.name} radius={3000} />
      ) : (
        <Text tone="muted" center style={{ paddingVertical: 24 }}>
          Pick a place, or use your location, to see where to eat, what to see and a bit of history.
        </Text>
      )}
    </Screen>
  );
}
