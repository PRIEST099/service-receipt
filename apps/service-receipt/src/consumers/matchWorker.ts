// match-q consumer (900 s). Body: { invoiceId }. At-least-once: runMatch is idempotent.
import { InvocationError, InvocationErrorCode } from '@forge/events';
import { forgePorts } from '../platform/forgePorts';
import type { Ports } from '../ports';
import { ensureSchema } from '../db/migrate';
import { runMatch, type MatchOutcome } from '../usecases/runMatch';
import { pushReceipt } from '../graph/connector';
import { pushDeps } from '../graph/forgeGraph';

export interface QueueEvent {
  body?: Record<string, unknown>;
}

/** Testable core of the handler: BUSY (another writer holds the lock) asks the queue to retry. */
export async function handleMatchEvent(ports: Ports, event: QueueEvent, schema: () => Promise<boolean>): Promise<MatchOutcome | 'INVALID' | 'NO_SCHEMA' | InvocationError> {
  const invoiceId = event?.body?.['invoiceId'];
  if (typeof invoiceId !== 'string' || !/^[0-9a-f]{20}$/.test(invoiceId)) return 'INVALID';
  if (!(await schema())) return new InvocationError({ retryAfter: 30, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST });
  const outcome = await runMatch(ports, invoiceId);
  if (outcome === 'BUSY') return new InvocationError({ retryAfter: 15, retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST });
  return outcome;
}

export async function matchWorker(event: QueueEvent): Promise<InvocationError | void> {
  const r = await handleMatchEvent(forgePorts(), event, () => ensureSchema(60_000));
  if (r instanceof InvocationError) return r;
  console.log(`match-worker: ${String(r)}`);
  const invoiceId = event?.body?.['invoiceId'];
  if (typeof invoiceId === 'string' && r !== 'INVALID' && r !== 'NO_SCHEMA') {
    const pushed = await pushReceipt(pushDeps(), invoiceId);
    console.log(`match-worker: graph ${'skipped' in pushed ? `skipped (${pushed.skipped})` : pushed.ok ? 'pushed' : 'refused'}`);
  }
}
