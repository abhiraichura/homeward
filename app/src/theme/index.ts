import { useColorScheme } from 'react-native';

export const light = {
  bg: '#f4f6fa',
  card: '#ffffff',
  cardAlt: '#eef2f8',
  text: '#0b1b3a',
  muted: '#5d6b85',
  faint: '#5f6d87',
  line: '#e3e8f1',
  brand: '#0b1b3a',
  onBrand: '#ffffff',
  accent: '#ff7a1a',
  /** The accent colour as text on a light surface (the bright orange is only 2.6:1 there). */
  accentText: '#b93c0a',
  onAccent: '#0b1b3a',
  success: '#15803d',
  successBg: '#dcfce7',
  warning: '#b45309',
  warningBg: '#fef3c7',
  danger: '#b91c1c',
  dangerBg: '#fee2e2',
  info: '#1d4ed8',
  infoBg: '#dbeafe',
  live: '#16a34a',
  overlay: 'rgba(11,27,58,0.45)',
  shadow: '#0b1b3a',
  dark: false,
};

export const dark: typeof light = {
  bg: '#0b1322',
  card: '#121d33',
  cardAlt: '#1a2744',
  text: '#e8eefb',
  muted: '#9aabc6',
  faint: '#8798b5',
  line: '#22314d',
  brand: '#e8eefb',
  onBrand: '#0b1b3a',
  accent: '#ff8a38',
  accentText: '#ff8a38',
  onAccent: '#1a0d00',
  success: '#4ade80',
  successBg: '#12351f',
  warning: '#fbbf24',
  warningBg: '#3a2a0b',
  danger: '#f87171',
  dangerBg: '#3b1114',
  info: '#60a5fa',
  infoBg: '#14264a',
  live: '#4ade80',
  overlay: 'rgba(0,0,0,0.6)',
  shadow: '#000000',
  dark: true,
};

export type Palette = typeof light;

export function usePalette(): Palette {
  return useColorScheme() === 'dark' ? dark : light;
}

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;
export const radius = { sm: 8, md: 12, lg: 18, xl: 24, pill: 999 } as const;

/** Route colours, matching the live map. */
export const MODE_COLOR: Record<string, string> = {
  flight: '#7c5cff',
  train: '#0ea5a4',
  bus: '#e08a00',
  car: '#2563eb',
  taxi: '#a16207',
  motorbike: '#be185d',
  bicycle: '#4d7c0f',
  ferry: '#0891b2',
  walk: '#16a34a',
  other: '#6b7280',
};
