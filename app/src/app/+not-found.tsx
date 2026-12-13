import { Redirect, router, usePathname } from 'expo-router';
import { useEffect } from 'react';
import { Empty, Loading, Screen } from '@/components/ui';
import { useSession } from '@/lib/session';
import { kv } from '@/lib/storage';

const AUTH_PATHS = ['/welcome', '/login', '/signup', '/forgot'];

/**
 * Also the "wrong side of the sign-in" screen: a signed-out visitor who opens a signed-in address
 * (like "/" or a trip link) lands here, and is sent to the welcome page, remembering where they wanted to go.
 */
export default function NotFound() {
  const { status } = useSession();
  const path = usePathname();
  const wantsTrip = /^\/trip\/[^/]+$/.test(path);

  useEffect(() => {
    if (status === 'out' && wantsTrip) void kv.set('pendingPath', path);
  }, [status, wantsTrip, path]);

  if (status === 'loading') return <Loading />;
  if (status === 'out') return <Redirect href="/welcome" />;
  if (AUTH_PATHS.includes(path)) return <Redirect href="/" />;
  return (
    <Screen maxWidth={460}>
      <Empty icon="compass" title="This page doesn’t exist" text="The link may be old or mistyped." action="Go to Homeward" onAction={() => router.replace('/')} />
    </Screen>
  );
}
