// Binds the panel handlers to @forge/resolver with the Forge adapters.
import Resolver from '@forge/resolver';
import { ensureSchema } from '../db/migrate';
import { jiraClient } from '../jira/client';
import { forgePorts } from '../platform/forgePorts';
import { getSetup, saveSetup } from '../platform/settings';
import { getSeed } from '../platform/seedStore';
import { createPanelHandlers, type PanelContext } from './panel';
import { pushDeps, userTwg } from '../graph/forgeGraph';
import { pushReceipt } from '../graph/connector';

/** Calls that change a receipt: after one succeeds, the receipt Document in the Teamwork Graph is updated. */
const CHANGES_RECEIPT = new Set(['release', 'lineAction', 'answerBlocker', 'moveTo', 'recheck', 'demoCloseBugs', 'demoVendorContest']);

async function pushAfter(context: PanelContext): Promise<void> {
  const key = String(context?.extension?.issue?.key ?? '').toUpperCase();
  if (!key) return;
  const deps = pushDeps();
  const row = await deps.ports.repo.invoiceForIssue(key);
  if (!row) return;
  // At most 4 s: the user is waiting on the panel, and the push is best-effort.
  await Promise.race([pushReceipt(deps, row.header.invoiceId, context?.accountId), new Promise((r) => setTimeout(r, 4000))]);
}

export function panelResolver() {
  const handlers = createPanelHandlers({
    ports: forgePorts(),
    userJira: jiraClient('user'),
    ensureSchema: () => ensureSchema(),
    getSetup,
    saveSetup,
    appJira: jiraClient('app'),
    getSeed,
    twg: userTwg,
  });
  const resolver = new Resolver();
  for (const [name, fn] of Object.entries(handlers)) {
    resolver.define(name, async (req) => {
      const context = req.context as PanelContext;
      const out = (await (fn as (r: { payload?: unknown; context?: PanelContext }) => Promise<unknown>)({ payload: req.payload, context })) as Record<string, unknown>;
      if (CHANGES_RECEIPT.has(name) && out?.['status'] === 'ok') {
        try {
          await pushAfter(context);
        } catch (e) {
          console.warn(`graph push after ${name}: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      return out;
    });
  }
  return resolver.getDefinitions();
}
