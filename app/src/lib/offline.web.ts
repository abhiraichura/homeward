/** Keeps the app's own files on the device so it opens without a connection. Safe to call more than once. */
export function registerOfflineShell() {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    if (!/^https:$|^http:$/.test(location.protocol)) return;
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  } catch {
    /* private windows and old browsers: the app still works online */
  }
}
