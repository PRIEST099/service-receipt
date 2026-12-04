// The only caller of migrationRunner.run() (SHARED.md section 4). Three paths reach it: the
// install/upgrade trigger (via migrate-q), the hourly guard, and lazily the first resolver call,
// because the spikes saw the install event delivered only after a redeploy (SHARED.md section 14).
import { kvs } from '@forge/kvs';
import { migrationRunner } from '@forge/sql';
import { MIGRATIONS } from './migrations';

export const MIGRATION_STATUS_KEY = 'migration:status';

export interface MigrationStatus {
  count: number;
  at: string;
}

let enqueued = false;

function enqueueAll(): void {
  if (enqueued) return;
  for (const m of MIGRATIONS) migrationRunner.enqueue(m.name, m.sql);
  enqueued = true;
}

/** Runs every pending migration and records how many of ours are applied. Returns the names run now. */
export async function runMigrations(): Promise<string[]> {
  enqueueAll();
  const ran = await migrationRunner.run();
  const applied = new Set((await migrationRunner.list()).map((m) => m.name));
  const count = MIGRATIONS.filter((m) => applied.has(m.name)).length;
  const status: MigrationStatus = { count, at: new Date().toISOString() };
  await kvs.set(MIGRATION_STATUS_KEY, status);
  return ran;
}

export async function schemaReady(): Promise<boolean> {
  const s = await kvs.get<MigrationStatus>(MIGRATION_STATUS_KEY);
  return !!s && typeof s.count === 'number' && s.count >= MIGRATIONS.length;
}

/**
 * Read paths call this first. Ready: true at once. Otherwise it runs the migrations inline within
 * `budgetMs` (a resolver has 25 s) and answers whether the schema is ready now; a run that does
 * not finish in time is picked up by the next call or the queue (every DDL is IF NOT EXISTS and
 * the runner skips what it already applied).
 */
export async function ensureSchema(budgetMs = 12_000): Promise<boolean> {
  try {
    if (await schemaReady()) return true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), budgetMs);
    });
    try {
      await Promise.race([runMigrations(), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    return await schemaReady();
  } catch (e) {
    console.warn('ensureSchema: migration attempt failed', e instanceof Error ? e.message : String(e));
    return false;
  }
}
