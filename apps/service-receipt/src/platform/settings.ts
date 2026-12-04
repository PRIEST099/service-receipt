// KVS `settings` and `setup` (ARCHITECTURE.md section 4). Missing keys fall back to the defaults.
import { kvs } from '@forge/kvs';
import type { Settings, SettingsPort } from '../ports';
import type { OwnDataMeta } from '../usecases/ownDataCheck';

export const SETTINGS_KEY = 'settings';
export const SETUP_KEY = 'setup';
/** The last own-data check (DECISIONS.md OWN-1). */
export const OWN_DATA_KEY = 'own-data';

export const DEFAULT_SETTINGS: Settings = { demoMode: true, realSiteRules: false };

/** What M2 records in `setup`: the demo anchor day once the demo vendor and SOW are loaded. */
export interface Setup {
  demoAnchor?: string;
  demoVendorId?: string;
  /** The request "Vendor submits" created on the seeded invoice project (M3). */
  demoRequestKey?: string;
}

export const kvsSettings: SettingsPort = {
  async get() {
    const s = await kvs.get<Partial<Settings>>(SETTINGS_KEY);
    return {
      demoMode: typeof s?.demoMode === 'boolean' ? s.demoMode : DEFAULT_SETTINGS.demoMode,
      realSiteRules: typeof s?.realSiteRules === 'boolean' ? s.realSiteRules : DEFAULT_SETTINGS.realSiteRules,
    };
  },
};

export async function getSetup(): Promise<Setup> {
  return (await kvs.get<Setup>(SETUP_KEY)) ?? {};
}

export async function saveSetup(patch: Setup): Promise<Setup> {
  const next = { ...(await getSetup()), ...patch };
  await kvs.set(SETUP_KEY, next);
  return next;
}

export async function getOwnDataMeta(): Promise<OwnDataMeta | null> {
  return (await kvs.get<OwnDataMeta>(OWN_DATA_KEY)) ?? null;
}

export async function saveOwnDataMeta(m: OwnDataMeta | null): Promise<void> {
  if (m) await kvs.set(OWN_DATA_KEY, m);
  else await kvs.delete(OWN_DATA_KEY);
}
