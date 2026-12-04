// Every Forge handler. manifest.yml names them as index.<export> (SHARED.md section 1).
import { jiraClient } from './jira/client';
import { forgePorts } from './platform/forgePorts';
import { getSeed } from './platform/seedStore';
import { ensureSchema } from './db/migrate';
import { billedFor, getReceipt, vendorScorecard, type ActionDeps, type ActionPayload } from './rovo/actions';
import { adminResolver } from './resolvers/adminResolver';
import { panelResolver } from './resolvers/panelResolver';
import { onIssueUpdated as handleIssueUpdated, validateTransition, type IssueUpdatedEvent, type ValidatorArgs, type ValidatorResult } from './validators/gate';

export { matchWorker } from './consumers/matchWorker';
export { migrate, migrateGuard, onInstalled } from './consumers/migrate';
export { seedWorker } from './consumers/seedWorker';
import { deleteReceiptForIssue, handleConnectionChange, type ConnectionEvent } from './graph/connector';
import { forgeKv, pushDeps } from './graph/forgeGraph';

/** trigger issue-deleted (avi:jira:deleted:issue): a deleted request takes its receipt Document with it. */
export async function onIssueDeleted(event: { issue?: { key?: string } }): Promise<void> {
  const key = String(event?.issue?.key ?? '');
  if (!/^[A-Z][A-Z0-9_]+-[1-9][0-9]*$/.test(key)) return;
  const out = await deleteReceiptForIssue(pushDeps(), key);
  if (out !== 'NONE') console.log(`issue-deleted ${key}: graph ${out}`);
}

/** graph:connector `sr-receipts` onConnectionChange: an org admin connected, updated or removed the connector. */
export async function onGraphConnection(event: ConnectionEvent): Promise<void> {
  const out = await handleConnectionChange(forgeKv, event);
  console.log(`graph connection: ${out}`);
}

/** jira:issuePanel sr-panel resolver. */
export const resPanel = panelResolver();

/** jira:adminPage sr-admin resolver. */
export const resAdmin = adminResolver();

/** jira:workflowValidator sr-gate (function validator). */
export async function gate(args: ValidatorArgs): Promise<ValidatorResult> {
  return validateTransition(args, { ports: forgePorts(), getSeed });
}

/** trigger on-issue-updated (avi:jira:updated:issue): 25 s, one status read and one applyGate. */
export async function onIssueUpdated(event: IssueUpdatedEvent): Promise<void> {
  try {
    const out = await handleIssueUpdated(event, { ports: forgePorts(), getSeed, appJira: jiraClient('app') });
    if (out !== 'ignored') console.log(`on-issue-updated ${event?.issue?.key ?? ''}: ${out}`);
  } catch (e) {
    console.error(`on-issue-updated failed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

const actionDeps = (): ActionDeps => ({ ports: forgePorts(), userJira: jiraClient('user'), ensureSchema: () => ensureSchema() });

/** Rovo action `get-receipt` (agent Checkweigher + MCP). */
export async function actReceipt(payload: ActionPayload): Promise<unknown> {
  return getReceipt(payload, actionDeps());
}

/** Rovo action `billed-for` (agent Checkweigher + MCP). */
export async function actBilled(payload: ActionPayload): Promise<unknown> {
  return billedFor(payload, actionDeps());
}

/** Rovo action `vendor-scorecard` (agent Checkweigher + MCP). */
export async function actScorecard(payload: ActionPayload): Promise<unknown> {
  return vendorScorecard(payload, actionDeps());
}
