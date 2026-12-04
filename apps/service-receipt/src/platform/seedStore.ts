// KVS `seed`: the "Set up demo" run (src/seed/jiraSeed.ts), read by the panel, the validator and the trigger.
import { kvs } from '@forge/kvs';
import type { SeedState } from '../seed/jiraSeed';

export const SEED_KEY = 'seed';

export async function getSeed(): Promise<SeedState | null> {
  return (await kvs.get<SeedState>(SEED_KEY)) ?? null;
}

export async function saveSeed(s: SeedState): Promise<void> {
  await kvs.set(SEED_KEY, s);
}
