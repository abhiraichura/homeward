import * as Clipboard from 'expo-clipboard';
import { Platform, Share } from 'react-native';

/** Open the system share sheet; where there is none (most desktop browsers) copy to the clipboard instead. */
export async function shareText(message: string, title?: string): Promise<'shared' | 'copied' | 'failed'> {
  try {
    if (Platform.OS === 'web') {
      const nav = typeof navigator !== 'undefined' ? (navigator as Navigator & { share?: (d: { text?: string; title?: string }) => Promise<void> }) : null;
      if (nav?.share) {
        try {
          await nav.share({ text: message, title });
          return 'shared';
        } catch (e) {
          if ((e as Error)?.name === 'AbortError') return 'failed';
        }
      }
      await Clipboard.setStringAsync(message);
      return 'copied';
    }
    const r = await Share.share({ message, title });
    return r.action === Share.dismissedAction ? 'failed' : 'shared';
  } catch {
    try {
      await Clipboard.setStringAsync(message);
      return 'copied';
    } catch {
      return 'failed';
    }
  }
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await Clipboard.setStringAsync(text);
    return true;
  } catch {
    return false;
  }
}
