// Rule OUT_OF_SCOPE. See the rule table in ARCHITECTURE.md section 3.
// Fires when the ticket is missing, or its project/epic is outside SOW scope. UNSUPPORTED, full amount.
// Returns null when not applicable, including when 'OUT_OF_SCOPE' is not in ctx.enabled.
// Scope: the project must be in scope.projects and, when scope.epics is non-empty, the epic must be in
// scope.epics. An empty list puts no limit on that axis. Keys compare upper-cased.
// A T&M line with no ticket key counts as "ticket missing"; milestone lines are not applicable.
import { cents } from '../money';
import type { EvidenceRef, InvoiceLine, Rule, RuleContext, Verdict } from '../types';

const norm = (s: string): string => s.trim().toUpperCase();

export const outOfScope: Rule = (line: InvoiceLine, ctx: RuleContext): Verdict | null => {
  if (!ctx.enabled.has('OUT_OF_SCOPE')) return null;
  if (line.kind !== 'TM') return null;

  const fire = (message: string, evidence: EvidenceRef[]): Verdict => ({
    rule: 'OUT_OF_SCOPE',
    status: 'UNSUPPORTED',
    atIssueCents: line.invoicedCents,
    message,
    evidence,
  });

  if (line.ticketKey === undefined || line.ticketKey.trim() === '') {
    return fire('The line names no ticket.', []);
  }
  const key = norm(line.ticketKey);
  const ticket = ctx.tickets[key] ?? ctx.tickets[line.ticketKey];
  if (ticket === undefined || !ticket.exists) {
    return fire(`Ticket ${key} does not exist or is not visible.`, [{ type: 'ticket', ref: key, label: `Ticket ${key} not found` }]);
  }

  const projects = ctx.sow.scope.projects.map(norm);
  const epics = ctx.sow.scope.epics.map(norm);
  const project = norm(ticket.projectKey);
  const epic = ticket.epicKey === undefined ? undefined : norm(ticket.epicKey);
  const projectOk = projects.length === 0 || projects.includes(project);
  const epicOk = epics.length === 0 || (epic !== undefined && epics.includes(epic));

  const scopeLabel = `SOW scope: projects ${projects.join(', ') || 'any'}; epics ${epics.join(', ') || 'any'}`;
  const evidence: EvidenceRef[] = [
    { type: 'ticket', ref: key, label: `Ticket ${key} in project ${project}${epic ? `, epic ${epic}` : ''}` },
    { type: 'sow', ref: `${ctx.sow.id}#scope`, label: scopeLabel },
  ];

  if (projectOk && epicOk) {
    return { rule: 'OUT_OF_SCOPE', status: 'SUPPORTED', atIssueCents: cents(0), message: `${key} is inside the SOW scope.`, evidence };
  }
  const why = !projectOk ? `project ${project} is not in scope` : `epic ${epic ?? '(none)'} is not in scope`;
  return fire(`${key} is outside the SOW: ${why}.`, evidence);
};
