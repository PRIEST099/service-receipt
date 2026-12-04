// jira:workflowValidator `sr-gate` and the issue-updated trigger (ARCHITECTURE.md section 5, "Gate").
//
// The validator maps the target status to SHORT_PAY or CLOSE using the status ids "Set up demo" stored, reads
// SQL only, and always answers { result, errorMessage } from inside try/catch: a thrown error or a slow answer
// would make Jira block with its own generic message (SHARED.md section 14). A transition into any other
// status, or on an issue without an invoice, is allowed.
//
// The trigger runs after Jira accepted such a transition (for example a judge using Jira's own status menu)
// and applies the gate's effect through `applyGate`, which is idempotent, so a panel button that already
// applied it changes nothing the second time.
import { route } from '@forge/api';
import type { Ports } from '../ports';
import type { SeedState } from '../seed/jiraSeed';
import { applyGate, gateDecision } from '../usecases/lineActions';
import type { JiraCall } from '../jira/client';

export interface ValidatorArgs {
  issue?: { key?: string; id?: string | number };
  transition?: { from?: unknown; to?: unknown };
  user?: { accountId?: string };
}

export interface ValidatorResult {
  result: boolean;
  errorMessage?: string;
}

const statusIdOf = (v: unknown): string => (v && typeof v === 'object' ? String((v as { id?: unknown }).id ?? '') : String(v ?? ''));

function gateFor(seed: SeedState | null, statusId: string): 'SHORT_PAY' | 'CLOSE' | null {
  if (!seed?.gate || !statusId) return null;
  if (statusId === seed.gate.statuses.shortPay.statusId) return 'SHORT_PAY';
  if (statusId === seed.gate.statuses.closed.statusId) return 'CLOSE';
  return null;
}

export async function validateTransition(args: ValidatorArgs, deps: { ports: Ports; getSeed: () => Promise<SeedState | null> }): Promise<ValidatorResult> {
  try {
    const key = typeof args?.issue?.key === 'string' ? args.issue.key : '';
    const gate = gateFor(await deps.getSeed(), statusIdOf(args?.transition?.to));
    if (!key || !gate) return { result: true };
    const row = await deps.ports.repo.invoiceForIssue(key);
    if (!row) return { result: true };
    if (gate === 'CLOSE' && row.state === 'CLOSED') return { result: true };
    const decision = await gateDecision(deps.ports, row.header.invoiceId, gate);
    if (!decision) return { result: true };
    if (decision.allowed) return { result: true };
    const what = gate === 'SHORT_PAY' ? 'approve the short-pay' : 'close the invoice';
    return { result: false, errorMessage: `Service Receipt cannot ${what} yet. ${decision.message}` };
  } catch (e) {
    console.error(`sr-gate: ${e instanceof Error ? e.message : String(e)}`);
    return { result: false, errorMessage: 'Service Receipt could not check this invoice just now, so the move is held. Try again in a moment.' };
  }
}

export interface IssueUpdatedEvent {
  issue?: { key?: string; id?: string | number };
  atlassianId?: string;
}

/** After Jira accepted a move into a gated status: apply the gate's effect (idempotent). */
export async function onIssueUpdated(event: IssueUpdatedEvent, deps: { ports: Ports; getSeed: () => Promise<SeedState | null>; appJira: JiraCall }): Promise<string> {
  const key = typeof event?.issue?.key === 'string' ? event.issue.key : '';
  const seed = await deps.getSeed();
  if (!key || !seed?.gate || !seed.invoiceProject || !key.startsWith(`${seed.invoiceProject.key}-`)) return 'ignored';
  const row = await deps.ports.repo.invoiceForIssue(key);
  if (!row) return 'no invoice';
  const r = await deps.appJira('GET', route`/rest/api/3/issue/${key}?fields=status`);
  const statusId = String((r.body as { fields?: { status?: { id?: unknown } } } | null)?.fields?.status?.id ?? '');
  const gate = gateFor(seed, statusId);
  if (!gate) return 'not a gated status';
  const actor = { accountId: event.atlassianId ?? 'app', type: event.atlassianId ? ('user' as const) : ('app' as const) };
  const out = await applyGate(deps.ports, row.header.invoiceId, gate, actor);
  return out.ok ? `${gate} applied (${out.changed})` : `${gate} not applied: ${out.code}`;
}
