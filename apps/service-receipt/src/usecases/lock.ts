// Every writing use case holds `lock:invoice:{id}` and answers "busy" when it is taken
// (ARCHITECTURE.md section 4, "Write order without transactions").
import { randomUUID } from 'node:crypto';
import type { Ports } from '../ports';

export const RESOLVER_LOCK_MS = 60_000;
/** The match worker may run up to its 900 s timeout. */
export const WORKER_LOCK_MS = 900_000;

export const lockKey = (invoiceId: string): string => `lock:invoice:${invoiceId}`;

export type Locked<T> = { busy: true } | { busy: false; value: T };

export async function withInvoiceLock<T>(ports: Pick<Ports, 'lock'>, invoiceId: string, ttlMs: number, fn: () => Promise<T>): Promise<Locked<T>> {
  const owner = randomUUID();
  const key = lockKey(invoiceId);
  if (!(await ports.lock.acquire(key, ttlMs, owner))) return { busy: true };
  try {
    return { busy: false, value: await fn() };
  } finally {
    await ports.lock.release(key, owner);
  }
}
