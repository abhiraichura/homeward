import Constants from 'expo-constants';
import { Platform } from 'react-native';

const PORT = 8787;

/** Where the Homeward server is, unless the user changed it on the welcome screen. */
export function defaultApiUrl(): string {
  const env = process.env.EXPO_PUBLIC_API_URL;
  if (typeof env === 'string' && env) return env.replace(/\/+$/, '');
  // (Expo turns a null in app.json into {}, so only trust a real string)
  const extra = (Constants.expoConfig?.extra as { apiUrl?: unknown } | undefined)?.apiUrl;
  if (typeof extra === 'string' && extra) return extra.replace(/\/+$/, '');
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    const { protocol, hostname, port, origin } = window.location;
    // `expo start --web` serves the app on 8081/19006 while the API runs on its own port
    if (port === '8081' || port === '19006') return `${protocol}//${hostname}:${PORT}`;
    return origin;
  }
  // native development: the dev machine that serves the JS bundle is also running the API
  const hostUri = Constants.expoConfig?.hostUri ?? (Constants as { expoGoConfig?: { debuggerHost?: string } }).expoGoConfig?.debuggerHost;
  const host = hostUri?.split(':')[0];
  if (host) return `http://${host}:${PORT}`;
  return Platform.OS === 'android' ? `http://10.0.2.2:${PORT}` : `http://localhost:${PORT}`;
}

const fromExtra = (Constants.expoConfig?.extra as { eas?: { projectId?: unknown } } | undefined)?.eas?.projectId;
const fromEas = Constants.easConfig?.projectId;
export const EAS_PROJECT_ID: string | undefined = typeof fromExtra === 'string' && fromExtra ? fromExtra : typeof fromEas === 'string' && fromEas ? fromEas : undefined;

export const APP_VERSION = Constants.expoConfig?.version ?? '1.0.0';
