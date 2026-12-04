// Rule RATE_DRIFT. See the rule table in ARCHITECTURE.md section 3.
// Fires when the billed rate is above the card rate for the role. PARTIAL,
// invoiced - mulRate(minutes, card).
// Returns null when not applicable, including when 'RATE_DRIFT' is not in ctx.enabled.
//
// Card rate (RMF-5 as superseded by REV-6):
// - the billed role's card rate, capped by the card rate of the person's roster role, so a
//   rostered dev billed as `lead` is paid at most the dev card ("role upgrade"). When the person
//   has several roster entries active in the period, the dearest of their card rates is the cap
//   (a promotion inside the period is not punished);
// - when the billed role is not on the card (a typo), the person's roster role card;
// - with no card rate at all the card counts as 0, so the whole amount is at issue.
// Rates are looked up as own properties only: a role named `constructor` or `__proto__` from a
// vendor CSV is just a role with no card rate (REV-7).
// The rule compares money, not rates (REV-1): a billed rate above the card that rounds to the
// same amount puts nothing at issue and is SUPPORTED, so a $0 "flag" never holds a line.
import { cents, formatCents, mulRate } from '../money';
import type { Cents, EvidenceRef, InvoiceLine, RosterEntry, Rule, RuleContext, Verdict } from '../types';

/** The card rate for `role`, or undefined when the role is not an own key with a usable rate. */
export function cardRate(rates: Record<string, Cents>, role: string | undefined): Cents | undefined {
  if (role === undefined || !Object.prototype.hasOwnProperty.call(rates, role)) return undefined;
  const r: unknown = rates[role];
  return typeof r === 'number' && Number.isSafeInteger(r) && r >= 0 ? (r as Cents) : undefined;
}

/** Roster entries of the person active in the invoice period (at least one inclusive day). */
function activeEntries(roster: readonly RosterEntry[], person: string, from: string, to: string): RosterEntry[] {
  return roster.filter((r) => r.personKey === person && r.activeFrom <= to && (r.activeTo === undefined || r.activeTo >= from));
}

export const rateDrift: Rule = (line: InvoiceLine, ctx: RuleContext): Verdict | null => {
  if (!ctx.enabled.has('RATE_DRIFT')) return null;
  if (line.kind !== 'TM' || line.minutes === undefined || line.rateCents === undefined) return null;

  const rates = ctx.sow.rates;
  const billedCard = cardRate(rates, line.role);

  // The person's roster role with the dearest card rate: active entries first, any entry otherwise
  // (notOnRoster reports a person who is not active; this rule only prices the line).
  let rosterRole: string | undefined;
  let rosterCard: Cents | undefined;
  if (line.personKey !== undefined) {
    const active = activeEntries(ctx.sow.roster, line.personKey, ctx.invoice.periodStart, ctx.invoice.periodEnd);
    const entries = active.length > 0 ? active : ctx.sow.roster.filter((r) => r.personKey === line.personKey);
    for (const e of entries) {
      const r = cardRate(rates, e.role);
      if (r !== undefined && (rosterCard === undefined || r > rosterCard)) {
        rosterCard = r;
        rosterRole = e.role;
      }
    }
  }

  let role: string | undefined;
  let card: Cents | undefined;
  let viaRoster = false;
  if (billedCard !== undefined && (rosterCard === undefined || billedCard <= rosterCard)) {
    role = line.role;
    card = billedCard;
  } else if (rosterCard !== undefined) {
    role = rosterRole;
    card = rosterCard;
    viaRoster = true;
  }

  const evidence: EvidenceRef[] =
    card === undefined
      ? [{ type: 'sow', ref: `${ctx.sow.id}#rates`, label: `No card rate for role ${line.role ?? '(none)'}` }]
      : [
          {
            type: 'sow',
            ref: `${ctx.sow.id}#rates/${role}`,
            label: `Card rate for ${role}: ${formatCents(card)}/h${viaRoster ? ` (roster role of ${line.personKey})` : ''}`,
          },
        ];

  const allowed = mulRate(line.minutes, card ?? cents(0));
  const excess = Math.max(0, line.invoicedCents - allowed);

  if (excess === 0) {
    return {
      rule: 'RATE_DRIFT',
      status: 'SUPPORTED',
      atIssueCents: cents(0),
      message:
        card !== undefined && line.rateCents > card
          ? `Billed ${formatCents(line.rateCents)}/h is above the card rate of ${formatCents(card)}/h, but the amount is the same as at the card rate.`
          : `Billed ${formatCents(line.rateCents)}/h is within the card rate of ${formatCents(card ?? cents(0))}/h.`,
      evidence,
    };
  }

  let message: string;
  if (card === undefined) {
    message = `Role ${line.role ?? '(none)'} has no card rate; ${formatCents(line.rateCents)}/h is not supported.`;
  } else if (viaRoster && billedCard !== undefined) {
    message = `${line.personKey} is on the roster as ${role} (${formatCents(card)}/h) but is billed as ${line.role} at ${formatCents(line.rateCents)}/h.`;
  } else {
    message = `Billed ${formatCents(line.rateCents)}/h is above the card rate of ${formatCents(card)}/h for ${role}.`;
  }
  return { rule: 'RATE_DRIFT', status: 'PARTIAL', atIssueCents: cents(excess), message, evidence };
};
