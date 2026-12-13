import { useEffect, useState } from 'react';
import { Banner } from '@/components/ui';
import { getApi } from '@/lib/api';
import { enablePush, isRegistered, pushPermission } from '@/lib/push';
import { kv } from '@/lib/storage';

/** A gentle one-time nudge to turn on alerts. Hidden once alerts are on, refused, or dismissed. */
export function PushPrompt() {
  const [show, setShow] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [perm, reg, dismissed] = await Promise.all([pushPermission().catch(() => 'denied' as const), isRegistered(), kv.get<boolean>('pushPromptDismissed')]);
      if (alive) setShow(perm === 'undetermined' && !reg && !dismissed);
    })();
    return () => {
      alive = false;
    };
  }, []);

  if (!show) return null;
  const enable = async () => {
    setBusy(true);
    const r = await enablePush(getApi());
    setBusy(false);
    if (r.ok) setShow(false);
    else {
      setMsg(r.message);
      await kv.set('pushPromptDismissed', true);
    }
  };
  if (msg) return <Banner tone="warning" text={msg} action="OK" onAction={() => setShow(false)} />;
  return (
    <Banner
      tone="info"
      icon="notifications"
      title="Hear when they arrive"
      text="Turn on alerts so Homeward can tell you when someone you follow sets off, is running late or gets there."
      action={busy ? 'One moment…' : 'Turn on alerts'}
      onAction={enable}
    />
  );
}
