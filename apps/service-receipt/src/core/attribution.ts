// How a person was tied to Jira evidence, in words every verdict and Fair-Pay item repeats
// (DECISIONS.md ATTR-1). PURE.
//
// Real sites: people are matched only by their Atlassian account (worklog author, comment author,
// changelog author, assignee). Demo sites: the seeded people have no accounts, so the seeder writes
// every record as the installing user and names the person in the text; the adapter matches those
// by alias, and every message says so.
import type { MatchedBy, Sow } from './types';

export const MATCHED_BY_TEXT: Record<MatchedBy, string> = {
  account: 'matched by Atlassian account',
  name: 'matched by name in the demo data',
};

/** How the roster identifies the person: an account on the roster entry means 'account'. */
export function rosterMatch(sow: Pick<Sow, 'roster'>, personKey: string): MatchedBy {
  return sow.roster.some((r) => r.personKey === personKey && typeof r.accountId === 'string' && r.accountId !== '') ? 'account' : 'name';
}

/** The method of one record, falling back to the roster for records without one. */
export function methodOf(item: { matchedBy?: MatchedBy }, fallback: MatchedBy): MatchedBy {
  return item.matchedBy ?? fallback;
}

/** "matched by Atlassian account", "matched by name in the demo data", or both, for a set of records. */
export function howMatched(items: readonly { matchedBy?: MatchedBy }[], fallback: MatchedBy): string {
  const methods = new Set(items.map((i) => methodOf(i, fallback)));
  if (methods.size === 0) methods.add(fallback);
  const order: MatchedBy[] = ['account', 'name'];
  return order
    .filter((m) => methods.has(m))
    .map((m, i) => (i === 0 ? MATCHED_BY_TEXT[m] : MATCHED_BY_TEXT[m].replace(/^matched /, '')))
    .join(' and ');
}

/** For a search that found nothing: how the person was looked for. */
export function lookedFor(method: MatchedBy): string {
  return method === 'account' ? 'looked for by Atlassian account' : 'looked for by name in the demo data';
}
