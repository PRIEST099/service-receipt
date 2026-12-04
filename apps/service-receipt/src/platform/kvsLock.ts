// LockPort over KVS (SHARED.md section 5): FAIL_IF_EXISTS with the expiry in the value, because
// expired KVS entries can linger for up to 48 h. The holder releases in `finally`.
import { kvs } from '@forge/kvs';
import type { LockPort } from '../ports';

interface LockValue {
  owner: string;
  expiresAt: number;
}

/** True for the error KVS raises when FAIL_IF_EXISTS meets an existing key. */
export function isKeyExists(e: unknown): boolean {
  if (!e || typeof e !== 'object') return false;
  const err = e as { code?: unknown; responseDetails?: { status?: unknown }; message?: unknown };
  if (err.responseDetails?.status === 409) return true;
  const text = `${String(err.code ?? '')} ${String(err.message ?? '')}`.toUpperCase();
  return text.includes('EXIST') || text.includes('CONFLICT');
}

export function createKvsLock(now: () => number = () => Date.now()): LockPort {
  async function trySet(key: string, value: LockValue): Promise<boolean> {
    try {
      await kvs.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS' });
      return true;
    } catch (e) {
      if (isKeyExists(e)) return false;
      throw e;
    }
  }

  return {
    async acquire(key, ttlMs, owner) {
      const value: LockValue = { owner, expiresAt: now() + ttlMs };
      if (await trySet(key, value)) return true;
      const held = await kvs.get<LockValue>(key);
      if (held && typeof held.expiresAt === 'number' && held.expiresAt > now()) return false;
      // Expired (or unreadable) lock: remove it and try once more; a racing caller may win.
      await kvs.delete(key);
      return trySet(key, value);
    },
    async release(key, owner) {
      const held = await kvs.get<LockValue>(key);
      if (held && held.owner === owner) await kvs.delete(key);
    },
  };
}
