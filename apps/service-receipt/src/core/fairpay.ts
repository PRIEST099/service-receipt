// Fair-Pay: evidence for the vendor's side on a flagged line.
import { MATCHED_BY_TEXT, methodOf, rosterMatch } from './attribution';
import { fairPayItemId } from './ids';
import type { CounterEvidenceInput, EvidenceRef, FairPayItem, FairPayKind, Footprint, InvoiceLine, MatchedBy, Sow, Verdict } from './types';

export type { LinkedPage } from './types';

/** Kept for callers written before INT-1: linkedPages now lives on CounterEvidenceInput. */
export type FairPayInput = CounterEvidenceInput;

const KIND_ORDER: readonly FairPayKind[] = [
  'REVIEWED_LINKED_PR',
  'COMMENTED_ON_SIBLING',
  'MENTIONED_ON_TICKET',
  'REOPENED_IN_PERIOD',
  'LINKED_PAGE',
];

interface Candidate {
  kind: FairPayKind;
  source: 'graph' | 'jira';
  summary: string;
  /** evidence[0] is the item's identity. */
  evidence: EvidenceRef[];
}

const upper = (s: string): string => s.trim().toUpperCase();

function lookup<T>(rec: Record<string, T> | undefined, key: string, raw: string): T | undefined {
  if (rec === undefined) return undefined;
  return Object.prototype.hasOwnProperty.call(rec, key) ? rec[key] : Object.prototype.hasOwnProperty.call(rec, raw) ? rec[raw] : undefined;
}

// A comment matched by account is the person's own comment; one matched by name only names them
// (ATTR-1), and the words say which.
function commentRefs(ticketKey: string, person: string, marks: readonly Footprint[], fallback: MatchedBy): EvidenceRef[] {
  return marks.map((f) => {
    const m = methodOf(f, fallback);
    return {
      type: 'comment',
      ref: `${ticketKey}/comment/${person}/${f.at}`,
      label: m === 'account' ? `${person} commented on ${ticketKey} at ${f.at} (${MATCHED_BY_TEXT.account})` : `A comment on ${ticketKey} at ${f.at} names ${person} (${MATCHED_BY_TEXT.name})`,
    };
  });
}

/** 'account' when any of the marks is the person's own (account-matched) record. */
const strongest = (marks: readonly Footprint[], fallback: MatchedBy): MatchedBy => (marks.some((f) => methodOf(f, fallback) === 'account') ? 'account' : 'name');

/**
 * Kinds: REVIEWED_LINKED_PR | COMMENTED_ON_SIBLING | MENTIONED_ON_TICKET | REOPENED_IN_PERIOD | LINKED_PAGE.
 * FairPayItem.id = sha256(lineId|kind|first evidence ref): the same evidence found by graph
 * and by Jira is one item. New items are OPEN.
 *
 * Returns [] when no verdict objects (every verdict SUPPORTED). One item per PR review, per sibling
 * ticket, per line ticket (mention, reopen) and per page, so graph and Jira finding the same thing
 * merge by id: evidence is the union, and the source is 'graph' when the graph found it.
 * Items come out in the kind order above, then by first evidence ref.
 */
export function findCounterEvidence(line: InvoiceLine, verdicts: Verdict[], ev: FairPayInput, sow?: Pick<Sow, 'roster'>): FairPayItem[] {
  if (!verdicts.some((v) => v.status !== 'SUPPORTED')) return [];
  if (line.ticketKey === undefined || line.ticketKey.trim() === '') return [];

  const key = upper(line.ticketKey);
  const raw = line.ticketKey;
  const person = line.personKey;
  // Records without a method fall back to the roster (an account on the roster means 'account').
  const fallback: MatchedBy = sow && person !== undefined ? rosterMatch(sow, person) : 'name';
  const candidates: Candidate[] = [];
  const ticketRef = (k: string, label: string): EvidenceRef => ({ type: 'ticket', ref: k, label });

  // REVIEWED_LINKED_PR (graph only: Jira has no review edges).
  if (person !== undefined && (lookup(ev.graph?.prReviewers, key, raw) ?? []).includes(person)) {
    candidates.push({
      kind: 'REVIEWED_LINKED_PR',
      source: 'graph',
      summary: `${person} reviewed a pull request linked to ${key}.`,
      evidence: [
        { type: 'pr', ref: `${key}/pr-review/${person}`, label: `Pull request linked to ${key}, reviewed by ${person}` },
        ticketRef(key, `Ticket ${key}`),
      ],
    });
  }

  // COMMENTED_ON_SIBLING: one item per same-epic ticket the person commented on.
  if (person !== undefined) {
    const siblings = [...new Set((lookup(ev.siblings, key, raw) ?? []).map(upper))].filter((s) => s !== key);
    for (const sib of siblings) {
      const jira = (ev.tickets[sib]?.footprints ?? []).filter((f) => f.kind === 'comment' && f.personKey === person);
      const graph = (lookup(ev.graph?.comments, sib, sib) ?? []).filter((f) => f.personKey === person);
      for (const [source, marks] of [['jira', jira], ['graph', graph]] as const) {
        if (marks.length === 0) continue;
        candidates.push({
          kind: 'COMMENTED_ON_SIBLING',
          source,
          summary:
            strongest(marks, fallback) === 'account'
              ? `${person} commented on ${sib}, in the same epic as ${key} (${MATCHED_BY_TEXT.account}).`
              : `A comment on ${sib}, in the same epic as ${key}, names ${person} (${MATCHED_BY_TEXT.name}).`,
          evidence: [ticketRef(sib, `Sibling ticket ${sib}`), ...commentRefs(sib, person, marks, fallback)],
        });
      }
    }
  }

  // MENTIONED_ON_TICKET: the person appears in a comment on the line's own ticket.
  if (person !== undefined) {
    const jira = (lookup(ev.tickets, key, raw)?.footprints ?? []).filter((f) => f.kind === 'comment' && f.personKey === person);
    const graph = (lookup(ev.graph?.comments, key, raw) ?? []).filter((f) => f.personKey === person);
    for (const [source, marks] of [['jira', jira], ['graph', graph]] as const) {
      if (marks.length === 0) continue;
      candidates.push({
        kind: 'MENTIONED_ON_TICKET',
        source,
        summary:
          strongest(marks, fallback) === 'account'
            ? `${person} commented on ${key} (${MATCHED_BY_TEXT.account}).`
            : `${person} is named in a comment on ${key} (${MATCHED_BY_TEXT.name}).`,
        evidence: [ticketRef(key, `Ticket ${key}`), ...commentRefs(key, person, marks, fallback)],
      });
    }
  }

  // REOPENED_IN_PERIOD (Jira changelog).
  if (lookup(ev.tickets, key, raw)?.reopenedInPeriod === true) {
    candidates.push({
      kind: 'REOPENED_IN_PERIOD',
      source: 'jira',
      summary: `${key} was reopened during the invoice period, so work on it in the period is plausible.`,
      evidence: [ticketRef(key, `Ticket ${key} reopened in the period`)],
    });
  }

  // LINKED_PAGE: a page linked to the ticket that the person wrote or edited.
  if (person !== undefined) {
    for (const page of lookup(ev.linkedPages, key, raw) ?? []) {
      if (!page.personKeys.includes(person)) continue;
      candidates.push({
        kind: 'LINKED_PAGE',
        source: page.source,
        summary: `${person} worked on the page "${page.title}" linked to ${key}.`,
        evidence: [
          { type: 'page', ref: page.pageId, label: `Page "${page.title}" linked to ${key}` },
          ticketRef(key, `Ticket ${key}`),
        ],
      });
    }
  }

  const byId = new Map<string, FairPayItem>();
  for (const cand of candidates) {
    const first = cand.evidence[0]!;
    const id = fairPayItemId(line.id, cand.kind, first.ref);
    const existing = byId.get(id);
    if (existing === undefined) {
      byId.set(id, { id, kind: cand.kind, source: cand.source, summary: cand.summary, evidence: [...cand.evidence], state: 'OPEN' });
      continue;
    }
    const seen = new Set(existing.evidence.map((e) => `${e.type}|${e.ref}`));
    for (const e of cand.evidence) {
      if (!seen.has(`${e.type}|${e.ref}`)) {
        existing.evidence.push(e);
        seen.add(`${e.type}|${e.ref}`);
      }
    }
    if (cand.source === 'graph') existing.source = 'graph';
  }

  return [...byId.values()].sort((a, b) => {
    const k = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
    if (k !== 0) return k;
    const ra = a.evidence[0]!.ref;
    const rb = b.evidence[0]!.ref;
    return ra < rb ? -1 : ra > rb ? 1 : 0;
  });
}
