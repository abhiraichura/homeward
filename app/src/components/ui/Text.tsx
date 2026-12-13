import { Text as RNText, type TextProps as RNTextProps, type TextStyle } from 'react-native';
import { usePalette, type Palette } from '@/theme';

export type TextVariant = 'display' | 'title' | 'h2' | 'h3' | 'body' | 'bodyStrong' | 'small' | 'caption' | 'mono';
export type TextTone = 'default' | 'muted' | 'faint' | 'accent' | 'danger' | 'success' | 'warning' | 'inverse' | 'brand';

const VARIANTS: Record<TextVariant, TextStyle> = {
  display: { fontSize: 40, lineHeight: 46, fontWeight: '800', letterSpacing: -1 },
  title: { fontSize: 26, lineHeight: 32, fontWeight: '800', letterSpacing: -0.5 },
  h2: { fontSize: 20, lineHeight: 26, fontWeight: '700', letterSpacing: -0.2 },
  h3: { fontSize: 17, lineHeight: 23, fontWeight: '650' as TextStyle['fontWeight'] },
  body: { fontSize: 16, lineHeight: 23, fontWeight: '400' },
  bodyStrong: { fontSize: 16, lineHeight: 23, fontWeight: '600' },
  small: { fontSize: 14, lineHeight: 20, fontWeight: '400' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: 0.6, textTransform: 'uppercase' },
  mono: { fontSize: 14, lineHeight: 20, fontFamily: 'Courier', fontWeight: '500' },
};

function toneColor(p: Palette, tone: TextTone): string {
  switch (tone) {
    case 'muted': return p.muted;
    case 'faint': return p.faint;
    case 'accent': return p.accentText;
    case 'danger': return p.danger;
    case 'success': return p.success;
    case 'warning': return p.warning;
    case 'inverse': return p.onBrand;
    case 'brand': return p.brand;
    default: return p.text;
  }
}

export interface TextProps extends RNTextProps {
  variant?: TextVariant;
  tone?: TextTone;
  center?: boolean;
}

export function Text({ variant = 'body', tone = 'default', center, style, ...rest }: TextProps) {
  const p = usePalette();
  return <RNText {...rest} style={[VARIANTS[variant], { color: toneColor(p, tone) }, center && { textAlign: 'center' }, style]} />;
}
