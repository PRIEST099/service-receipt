// KVS lock, migration runner, settings and queue adapters against the @forge/* stubs.
import { beforeEach, describe, expect, it } from 'vitest';
import { MIGRATIONS } from '../../src/db/migrations';
import { ensureSchema, MIGRATION_STATUS_KEY, runMigrations, schemaReady } from '../../src/db/migrate';
import { migrate, migrateGuard, onInstalled } from '../../src/consumers/migrate';
import { createKvsLock, isKeyExists } from '../../src/platform/kvsLock';
import { forgeQueue } from '../../src/platform/forgeQueue';
import { DEFAULT_SETTINGS, getSetup, kvsSettings, saveSetup, SETTINGS_KEY } from '../../src/platform/settings';
import { kvs, store } from '../stubs/forge-kvs';
import { runner } from '../stubs/forge-sql';
import { pushed } from '../stubs/forge-events';

beforeEach(() => {
  store.clear();
  runner.applied.clear();
  runner.runs = 0;
  runner.delayMs = 0;
  runner.fail = null;
  pushed.length = 0;
});

describe('KVS lock (FAIL_IF_EXISTS with its own expiry)', () => {
  it('lets one owner in, refuses a second, and releases only for the owner', async () => {
    let t = 1_000;
    const lock = createKvsLock(() => t);
    expect(await lock.acquire('lock:invoice:a', 60_000, 'o1')).toBe(true);
    expect(await lock.acquire('lock:invoice:a', 60_000, 'o2')).toBe(false);
    await lock.release('lock:invoice:a', 'o2');
    expect(await lock.acquire('lock:invoice:a', 60_000, 'o2')).toBe(false);
    await lock.release('lock:invoice:a', 'o1');
    expect(await lock.acquire('lock:invoice:a', 60_000, 'o2')).toBe(true);
    t += 1;
  });

  it('takes over a lock past its expiresAt (expired KVS entries can linger for 48 h)', async () => {
    let t = 1_000;
    const lock = createKvsLock(() => t);
    expect(await lock.acquire('k', 5_000, 'dead-worker')).toBe(true);
    t += 5_001;
    expect(await lock.acquire('k', 5_000, 'next')).toBe(true);
    expect(await kvs.get('k')).toMatchObject({ owner: 'next' });
  });

  it('rethrows KVS errors that are not "key exists"', () => {
    expect(isKeyExists({ code: 'KEY_ALREADY_EXISTS' })).toBe(true);
    expect(isKeyExists({ responseDetails: { status: 409 } })).toBe(true);
    expect(isKeyExists(new Error('rate limited'))).toBe(false);
  });
});

describe('migrations runner (SHARED.md section 4 and section 14)', () => {
  it('enqueues every migration once, runs them and records the applied count', async () => {
    expect(await schemaReady()).toBe(false);
    const ran = await runMigrations();
    expect(ran).toEqual(MIGRATIONS.map((m) => m.name));
    expect(runner.enqueued.map((m) => m.name)).toEqual(MIGRATIONS.map((m) => m.name));
    expect(await kvs.get(MIGRATION_STATUS_KEY)).toMatchObject({ count: MIGRATIONS.length });
    expect(await schemaReady()).toBe(true);
    expect(await runMigrations()).toEqual([]); // enqueue is not repeated (it would throw)
  });

  it('runs lazily on the first read when the install event never arrived', async () => {
    expect(await ensureSchema()).toBe(true);
    expect(runner.runs).toBe(1);
    expect(await ensureSchema()).toBe(true);
    expect(runner.runs).toBe(1);
  });

  it('answers "not ready" within its budget instead of failing, and on a runner error', async () => {
    runner.delayMs = 200;
    expect(await ensureSchema(20)).toBe(false);
    runner.delayMs = 0;
    runner.fail = new Error('SQL unavailable');
    expect(await ensureSchema()).toBe(false);
  });

  it('install trigger and hourly guard only queue; the consumer migrates', async () => {
    await onInstalled();
    expect(pushed).toEqual([{ queue: 'migrate-q', event: { body: { reason: 'installed' } } }]);
    await migrateGuard();
    expect(pushed).toHaveLength(2);
    await migrate();
    expect(await schemaReady()).toBe(true);
    await migrateGuard();
    expect(pushed).toHaveLength(2);
  });
});

describe('settings and queue adapters', () => {
  it('fall back to defaults and keep setup patches', async () => {
    expect(await kvsSettings.get()).toEqual(DEFAULT_SETTINGS);
    await kvs.set(SETTINGS_KEY, { demoMode: false, realSiteRules: 'yes' });
    expect(await kvsSettings.get()).toEqual({ demoMode: false, realSiteRules: false });
    await saveSetup({ demoAnchor: '2026-12-03' });
    await saveSetup({ demoVendorId: 'v' });
    expect(await getSetup()).toEqual({ demoAnchor: '2026-12-03', demoVendorId: 'v' });
  });

  it('wraps queue bodies in { body } (mandatory for @forge/events 3.x)', async () => {
    await forgeQueue.push('match-q', { invoiceId: 'x' }, { delayInSeconds: 5 });
    expect(pushed).toEqual([{ queue: 'match-q', event: { body: { invoiceId: 'x' }, delayInSeconds: 5 } }]);
  });
});
