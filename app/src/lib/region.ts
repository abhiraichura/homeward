import { useEffect, useState } from 'react';
import { DIAL_CODES } from '@homeward/shared';
import { kv } from './storage';

/** The country the phone is set to ("GB" from "en-GB"), or null when the language has no region. */
export function deviceRegion(): string | null {
  try {
    const loc = new Intl.DateTimeFormat().resolvedOptions().locale;
    const m = /[-_]([A-Za-z]{2})(?:[-_]|$)/.exec(loc);
    return m ? m[1]!.toUpperCase() : null;
  } catch {
    return null;
  }
}

const KEY = 'emergencyCountry';
export const savedEmergencyCountry = () => kv.get<string>(KEY);
export const saveEmergencyCountry = (code: string) => kv.set(KEY, code);

const PHONE_KEY = 'phoneCountry';

/**
 * The country that phone numbers typed without a "+" are read as (the traveller's own, since their family is usually near them).
 * Starts from the phone's region setting, and remembers a change.
 */
export function usePhoneRegion(): [string | null, (code: string) => void] {
  const [region, setRegion] = useState<string | null>(() => {
    const d = deviceRegion();
    return d && DIAL_CODES[d] ? d : null;
  });
  useEffect(() => {
    let live = true;
    void kv.get<string>(PHONE_KEY).then((s) => {
      if (live && s && DIAL_CODES[s]) setRegion(s);
    });
    return () => {
      live = false;
    };
  }, []);
  return [
    region,
    (code) => {
      setRegion(code);
      void kv.set(PHONE_KEY, code);
    },
  ];
}
