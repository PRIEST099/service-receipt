// seed-q consumer (900 s). Body: { runId }. Runs "Set up demo" steps for up to ~13 minutes, then re-queues
// itself when work is left (the step runner is resumable and idempotent).
import { ensureSchema } from '../db/migrate';
import { jiraClient } from '../jira/client';
import { forgePorts } from '../platform/forgePorts';
import { forgeQueue } from '../platform/forgeQueue';
import { getSeed, saveSeed } from '../platform/seedStore';
import { saveSetup } from '../platform/settings';
import { runSeed } from '../seed/jiraSeed';

const BUDGET_MS = 780_000;

export async function seedWorker(event: { body?: Record<string, unknown> }): Promise<void> {
  const runId = event?.body?.['runId'];
  const s = await getSeed();
  if (!s || typeof runId !== 'string' || s.runId !== runId) {
    console.log('seed-worker: no matching run');
    return;
  }
  if (!(await ensureSchema(60_000))) {
    await forgeQueue.push('seed-q', { runId }, { delayInSeconds: 30 });
    return;
  }
  const ports = forgePorts();
  const outcome = await runSeed(
    {
      call: jiraClient('app'),
      repo: ports.repo,
      now: () => ports.clock.now(),
      load: getSeed,
      save: saveSeed,
      onAppData: async (anchor, vendorId) => {
        await saveSetup({ demoAnchor: anchor, demoVendorId: vendorId });
      },
    },
    BUDGET_MS,
  );
  console.log(`seed-worker: ${outcome}`);
  if (outcome === 'more') await forgeQueue.push('seed-q', { runId });
}
