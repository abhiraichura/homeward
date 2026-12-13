// Many Android makers close apps that run in the background to save battery. That silently stops trip sharing when the screen
// is off, which is exactly when a family is watching. These are the steps people have to do once, per maker.
//
// Source: dontkillmyapp.com pages for Xiaomi, Samsung, Huawei, Oppo and Vivo, read in October 2026. The site rates Xiaomi, Samsung,
// Huawei and OnePlus worst (5 of 5), Oppo 4 and Vivo 3. Menu names change between phone models and software versions, so the
// steps describe what to look for rather than promising an exact path. Re-check them on real phones before launch.

export type OemKey = 'xiaomi' | 'samsung' | 'huawei' | 'oppo' | 'vivo' | 'other';

export interface OemGuide {
  key: OemKey;
  /** What to call the phone maker in the screen ("Xiaomi"). */
  name: string;
  steps: string[];
}

const COMMON_TAIL = 'If Homeward asks to “allow background activity” or “run in the background”, say yes.';

export const OEM_GUIDES: Record<OemKey, OemGuide> = {
  xiaomi: {
    key: 'xiaomi',
    name: 'Xiaomi, Redmi or POCO',
    steps: [
      'Open your recent apps. Pull the Homeward card down (or touch and hold it) and choose the lock, so “clear all” cannot close it.',
      'In Settings, open Apps, then Homeward. Turn on Autostart.',
      'Still in Homeward’s settings, open Battery saver (or Battery) and choose “No restrictions”.',
      COMMON_TAIL,
    ],
  },
  samsung: {
    key: 'samsung',
    name: 'Samsung',
    steps: [
      'In Settings, open Apps, then Homeward, then Battery. Choose “Unrestricted” (or “Don’t optimize”).',
      'In Settings, open Battery (or Device care), then Background usage limits. Remove Homeward from “Sleeping apps” and “Deep sleeping apps”, and add it to “Never sleeping apps”.',
      'On the same screen, turn off “Put unused apps to sleep”.',
      'After a big software update, check these again: Samsung sometimes puts apps back on the restricted list.',
    ],
  },
  huawei: {
    key: 'huawei',
    name: 'Huawei or Honor',
    steps: [
      'In Settings, open Battery, then App launch. Find Homeward and switch it to “Manage manually”.',
      'In the box that appears, turn on all three switches: Auto-launch, Secondary launch and Run in background.',
      'In Settings, open Apps, then Homeward, then Battery. Turn on “Keep running after screen off” if you see it.',
      COMMON_TAIL,
    ],
  },
  oppo: {
    key: 'oppo',
    name: 'Oppo, Realme or OnePlus',
    steps: [
      'Open your recent apps and lock Homeward (touch and hold its card, then choose the lock).',
      'In Settings, open Apps, then Homeward. Turn on Auto launch (also called Auto start-up).',
      'In the same place, open Battery and choose “Allow background activity” (or “Don’t optimize”).',
      COMMON_TAIL,
    ],
  },
  vivo: {
    key: 'vivo',
    name: 'Vivo or iQOO',
    steps: [
      'In Settings, open Apps, then Autostart, and turn on Homeward.',
      'In Settings, open Battery, then Background power consumption management. Set Homeward to “Allow”.',
      'In Settings, open Apps, then Homeward, then Battery. Choose “Unrestricted” (or “Not optimized”).',
      'Open your recent apps and lock Homeward.',
    ],
  },
  other: {
    key: 'other',
    name: 'your phone',
    steps: [
      'In Settings, open Apps, then Homeward, then Battery. Choose “Unrestricted” (or “Don’t optimize”).',
      'Allow background activity or auto-start for Homeward if you see those options.',
      'Open your recent apps and lock Homeward if your phone offers a lock.',
    ],
  },
};

const BRAND_TO_OEM: Array<[RegExp, OemKey]> = [
  [/xiaomi|redmi|poco|blackshark/i, 'xiaomi'],
  [/samsung/i, 'samsung'],
  [/huawei|honor/i, 'huawei'],
  [/oppo|realme|oneplus/i, 'oppo'],
  [/vivo|iqoo/i, 'vivo'],
];

/** Picks the guide from the phone's reported maker and brand. Unknown makers get the general steps. */
export function oemGuideFor(manufacturer?: string | null, brand?: string | null): OemGuide {
  const text = `${manufacturer ?? ''} ${brand ?? ''}`;
  for (const [re, key] of BRAND_TO_OEM) if (re.test(text)) return OEM_GUIDES[key];
  return OEM_GUIDES.other;
}
