import { Ionicons } from '@expo/vector-icons';
import type { ComponentProps } from 'react';

export type IconName = keyof typeof Ionicons.glyphMap;

/**
 * An icon that is purely decoration. Icon fonts are drawn from private-use characters, and without this a screen reader
 * can read them out as gibberish or fold them into the name of the button they sit in.
 */
export function Icon(props: ComponentProps<typeof Ionicons>) {
  return <Ionicons {...props} aria-hidden accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}
