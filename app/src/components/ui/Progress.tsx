import { StyleSheet, View } from 'react-native';
import { MODE_COLOR, usePalette } from '@/theme';

export interface StripLeg {
  id: string;
  mode: string;
  status: string;
  progress: number;
  weight?: number;
}

/** A segmented progress bar: one segment per leg, filled in the mode colour. */
export function ProgressStrip({ legs, height = 8 }: { legs: StripLeg[]; height?: number }) {
  const p = usePalette();
  const share = (l: StripLeg) => (l.status === 'arrived' || l.status === 'skipped' ? 1 : l.status === 'moving' || l.status === 'boarding' ? Math.max(0, Math.min(1, l.progress)) : 0);
  const total = legs.reduce((a, l) => a + Math.max(1, l.weight ?? 1), 0) || 1;
  const pct = Math.round((legs.reduce((a, l) => a + share(l) * Math.max(1, l.weight ?? 1), 0) / total) * 100);
  return (
    <View
      style={{ flexDirection: 'row', gap: 4, height }}
      accessibilityRole="progressbar"
      aria-label="Journey progress"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext={`${pct} percent of the journey`}>
      {legs.map((l) => {
        const done = l.status === 'arrived' || l.status === 'skipped';
        const live = l.status === 'moving' || l.status === 'boarding';
        const fill = done ? 1 : live ? Math.max(0.04, Math.min(1, l.progress)) : 0;
        return (
          <View key={l.id} style={{ flexGrow: Math.max(1, l.weight ?? 1), flexBasis: 0, minWidth: 14, backgroundColor: p.cardAlt, borderRadius: height, overflow: 'hidden' }}>
            <View style={[StyleSheet.absoluteFill, { width: `${fill * 100}%`, backgroundColor: l.status === 'cancelled' ? p.danger : MODE_COLOR[l.mode] ?? MODE_COLOR.other, opacity: done ? 0.55 : 1, borderRadius: height }]} />
          </View>
        );
      })}
    </View>
  );
}
