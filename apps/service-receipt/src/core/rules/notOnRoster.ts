// Rule NOT_ON_ROSTER. See the rule table in ARCHITECTURE.md section 3.
// Fires when the person is not active on the SOW roster in the period. UNSUPPORTED, full amount.
// Returns null when not applicable, including when 'NOT_ON_ROSTER' is not in ctx.enabled.
// "Active in the period": a roster entry for the person whose [activeFrom, activeTo] (activeTo open
// when absent) overlaps the invoice period on at least one inclusive UTC day.
import { cents } from '../money';
import type { InvoiceLine, Rule, RuleContext, Verdict } from '../types';

export const notOnRoster: Rule = (line: InvoiceLine, ctx: RuleContext): Verdict | null => {
  if (!ctx.enabled.has('NOT_ON_ROSTER')) return null;
  if (line.personKey === undefined) return null; // milestone lines name no person

  const { periodStart, periodEnd } = ctx.invoice;
  const entries = ctx.sow.roster.filter((r) => r.personKey === line.personKey);
  const active = entries.find((r) => r.activeFrom <= periodEnd && (r.activeTo === undefined || r.activeTo >= periodStart));
  const sowRef = `${ctx.sow.id}#roster`;

  if (active) {
    return {
      rule: 'NOT_ON_ROSTER',
      status: 'SUPPORTED',
      atIssueCents: cents(0),
      message: `${line.personKey} is on the roster as ${active.role} for this period.`,
      evidence: [
        {
          type: 'sow',
          ref: `${sowRef}/${active.personKey}`,
          label: `Roster: ${active.personKey} (${active.role}) active ${active.activeFrom} to ${active.activeTo ?? 'open'}`,
        },
      ],
    };
  }

  const detail =
    entries.length === 0
      ? 'is not on the SOW roster'
      : `is on the roster only for ${entries.map((r) => `${r.activeFrom} to ${r.activeTo ?? 'open'}`).join(', ')}`;
  return {
    rule: 'NOT_ON_ROSTER',
    status: 'UNSUPPORTED',
    atIssueCents: line.invoicedCents,
    message:
      entries.length === 0
        ? `${line.personKey} ${detail}.`
        : `${line.personKey} ${detail}, outside the period ${periodStart} to ${periodEnd}.`,
    evidence: [
      entries.length === 0
        ? { type: 'sow', ref: sowRef, label: `Roster of ${ctx.sow.id} has no entry for ${line.personKey}` }
        : { type: 'sow', ref: `${sowRef}/${line.personKey}`, label: `Roster entry for ${line.personKey} ${detail}` },
    ],
  };
};
