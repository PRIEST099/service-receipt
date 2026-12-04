// migrate-q consumer (900 s), the install trigger and the hourly guard (SHARED.md section 4).
import { forgeQueue } from '../platform/forgeQueue';
import { runMigrations, schemaReady } from '../db/migrate';

export async function migrate(): Promise<void> {
  try {
    const ran = await runMigrations();
    console.log(`migrate: ran ${ran.length} migration(s)`);
  } catch (e) {
    console.error('migrate: failed', e instanceof Error ? e.message : String(e));
    throw e;
  }
}

/** avi:forge:installed:app / avi:forge:upgraded:app: 25 s, so it only queues. */
export async function onInstalled(): Promise<void> {
  await forgeQueue.push('migrate-q', { reason: 'installed' });
}

/** Hourly: the upgraded event fires only on major versions, so re-queue while the schema lags. */
export async function migrateGuard(): Promise<void> {
  if (!(await schemaReady())) await forgeQueue.push('migrate-q', { reason: 'hourly' });
}
