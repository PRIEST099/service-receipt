// Fair-Pay counter-evidence from the Teamwork Graph (read API, asUser only). For one flagged line it walks the
// billed ticket's neighbourhood through curated queries and looks for the billed person's footprint:
//   1. the ticket's own comments and linked pull requests, plus its parent (epic) and linked work items;
//   2. the parent's other children (sibling tickets);
//   3. comments on those related tickets.
// Three requests at most, run only when someone opens a line, because the read API throttles near 128 calls in
// 20 s. Evidence follows the Jira rules' cutoff: anything created after the invoice's evidence cutoff is ignored,
// so a comment added after the flag cannot clear it.
//
// Authorship is honest: a comment counts as the person's own only when its author is their Atlassian account.
// A comment that merely names them (alias or display name) is reported as a mention, with weaker wording; on demo
// sites every comment is written by the installing user and names the alias, so demo evidence shows as mentions.
// Any GraphQL error (they arrive with HTTP 200: throttling, a missing scope) makes the result UNAVAILABLE rather
// than "nothing found", unless evidence was already found, in which case the message says the search was partial.

export type TwgResult = { data?: Record<string, unknown> | null; errors?: { message?: string; extensions?: { code?: string } }[] };
export type TwgCall = (query: string, variables: Record<string, unknown>, operationName: string) => Promise<TwgResult>;

export interface GraphPerson {
  displayName: string;
  alias?: string;
  accountId?: string;
}

export interface GraphEvidenceItem {
  kind: 'COMMENT_ON_TICKET' | 'COMMENT_ON_RELATED' | 'MENTIONED_ON_TICKET' | 'MENTIONED_ON_RELATED' | 'LINKED_PULL_REQUEST';
  ticketKey: string;
  summary: string;
  url?: string;
  at?: string;
}

export interface GraphEvidence {
  status: 'FOUND' | 'NONE' | 'UNAVAILABLE';
  message: string;
  items: GraphEvidenceItem[];
  /** How many related tickets were searched besides the billed one. */
  relatedChecked: number;
}

export const MAX_RELATED = 25;
export const COMMENT_WINDOW = 'P180D';

export const issueAri = (cloudId: string, issueId: string): string => `ari:cloud:jira:${cloudId}:issue/${issueId}`;
const userAri = (accountId: string): string => `ari:cloud:identity::user/${accountId}`;

type WorkItem = { id?: string; key?: string; summary?: string };
type Comment = { id?: string; content?: string | null; createdAt?: string | null; webUrl?: string | null; author?: { id?: string | null; name?: string | null } | null };
type PullRequest = { id?: string; displayName?: string | null; url?: string | null; createdAt?: string | null; author?: { id?: string | null; name?: string | null } | null };

const nodes = <T>(conn: unknown): T[] => {
  const edges = (conn as { edges?: ({ node?: T } | null)[] } | null | undefined)?.edges ?? [];
  return edges.map((e) => e?.node).filter((n): n is T => !!n);
};

const Q_TICKET = `query svcreceipt_fairpayTicket($id: ID!, $since: String!) {
  parent: jiraWorkItemHierarchy(id: $id, first: 1, kinds: [PARENT]) { edges { node { ... on JiraWorkItem { id key summary } } } }
  linked: jiraWorkItemHierarchy(id: $id, first: 25, kinds: [LINKED]) { edges { node { ... on JiraWorkItem { id key summary } } } }
  comments: jiraWorkItemComments(id: $id, first: 25, since: $since) { edges { node { ... on JiraWorkItemComment { id content createdAt webUrl author { id name } } } } }
  prs: jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25) { edges { node { ... on ExternalPullRequest { id displayName url createdAt author { id name } } } } }
}`;

const Q_SIBLINGS = `query svcreceipt_fairpaySiblings($id: ID!) {
  kids: jiraWorkItemHierarchy(id: $id, first: 25, kinds: [CHILD]) { edges { node { ... on JiraWorkItem { id key summary } } } }
}`;

/** One request with an aliased comments field per related ticket. Ids are passed as variables, never inlined. */
export function relatedCommentsQuery(count: number): string {
  const vars = Array.from({ length: count }, (_, i) => `$r${i}: ID!`).join(', ');
  const fields = Array.from(
    { length: count },
    (_, i) => `  c${i}: jiraWorkItemComments(id: $r${i}, first: 25, since: $since) { edges { node { ... on JiraWorkItemComment { id content createdAt webUrl author { id name } } } } }`,
  ).join('\n');
  return `query svcreceipt_fairpayRelated($since: String!, ${vars}) {\n${fields}\n}`;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** AUTHOR: written by the person's own account. MENTION: names them, with no known other author. NO: neither. */
export function commentRelation(c: Comment, p: GraphPerson): 'AUTHOR' | 'MENTION' | 'NO' {
  const authorId = c.author?.id ?? null;
  if (p.accountId && authorId === userAri(p.accountId)) return 'AUTHOR';
  // A known author who is someone else is never the person's footprint, even if the text names them
  // (a buyer asking "did bl-leo ever touch this?" is not evidence for the vendor).
  if (authorId) return 'NO';
  const text = c.content ?? '';
  const named = [p.alias, p.displayName]
    .filter((n): n is string => !!n && n.trim().length >= 3)
    .some((n) => new RegExp(`(^|[^\\p{L}\\p{N}_-])${escapeRe(n.trim())}(?=$|[^\\p{L}\\p{N}_-])`, 'iu').test(text));
  return named ? 'MENTION' : 'NO';
}

/** True when the item was created on or before the cutoff (unparseable dates are not evidence). */
const inTime = (at: string | null | undefined, cutoffMs: number): boolean => {
  if (!Number.isFinite(cutoffMs)) return true;
  const t = Date.parse(String(at ?? ''));
  return Number.isFinite(t) && t <= cutoffMs;
};

const firstError = (r: TwgResult): string | null => {
  const e = r.errors?.[0];
  return e ? `${e.extensions?.code ?? 'ERROR'}: ${e.message ?? 'unknown'}` : null;
};

export interface GraphFairPayOptions {
  /** Evidence after this instant (ms) is ignored, like the Jira rules (lateEvidence, noFootprint). */
  cutoffMs?: number;
}

export async function graphFairPay(tw: TwgCall, cloudId: string, ticket: { issueId: string; key: string }, person: GraphPerson, opts: GraphFairPayOptions = {}): Promise<GraphEvidence> {
  const cutoff = opts.cutoffMs ?? Number.NaN;
  const unavailable = (why: string): GraphEvidence => ({ status: 'UNAVAILABLE', message: `Teamwork Graph unavailable (${why}). The Jira checks above still apply.`, items: [], relatedChecked: 0 });
  try {
    const items: GraphEvidenceItem[] = [];
    let partial: string | null = null;
    const t = await tw(Q_TICKET, { id: issueAri(cloudId, ticket.issueId), since: COMMENT_WINDOW }, 'svcreceipt_fairpayTicket');
    if (!t.data || firstError(t)) return unavailable(firstError(t) ?? 'no data');

    for (const c of nodes<Comment>(t.data['comments'])) {
      if (!inTime(c.createdAt, cutoff)) continue;
      const rel = commentRelation(c, person);
      if (rel === 'AUTHOR') items.push({ kind: 'COMMENT_ON_TICKET', ticketKey: ticket.key, summary: `${person.displayName} commented on ${ticket.key}`, url: c.webUrl ?? undefined, at: c.createdAt ?? undefined });
      if (rel === 'MENTION') items.push({ kind: 'MENTIONED_ON_TICKET', ticketKey: ticket.key, summary: `A comment on ${ticket.key} names ${person.displayName}`, url: c.webUrl ?? undefined, at: c.createdAt ?? undefined });
    }
    // A pull request counts only when its author is the person's own account; display names are free text.
    for (const pr of nodes<PullRequest>(t.data['prs'])) {
      if (person.accountId && pr.author?.id === userAri(person.accountId) && inTime(pr.createdAt, cutoff)) {
        items.push({ kind: 'LINKED_PULL_REQUEST', ticketKey: ticket.key, summary: `${person.displayName} authored pull request ${pr.displayName ?? ''} linked to ${ticket.key}`.trim(), url: pr.url ?? undefined, at: pr.createdAt ?? undefined });
      }
    }

    const parent = nodes<WorkItem>(t.data['parent']).find((w) => w.id && w.key);
    const linked = nodes<WorkItem>(t.data['linked']).filter((w) => w.id && w.key && w.key !== ticket.key);
    const related = new Map<string, WorkItem>();
    for (const w of linked) related.set(w.id!, w);
    if (parent?.id) {
      related.set(parent.id, parent);
      const s = await tw(Q_SIBLINGS, { id: parent.id }, 'svcreceipt_fairpaySiblings');
      if (!s.data || firstError(s)) partial = firstError(s) ?? 'sibling tickets unavailable';
      for (const w of nodes<WorkItem>(s.data?.['kids'])) if (w.id && w.key && w.key !== ticket.key) related.set(w.id, w);
    }
    const targets = [...related.values()].slice(0, MAX_RELATED);
    let relatedChecked = 0;
    if (targets.length) {
      const vars: Record<string, unknown> = { since: COMMENT_WINDOW };
      targets.forEach((w, i) => (vars[`r${i}`] = w.id));
      const r = await tw(relatedCommentsQuery(targets.length), vars, 'svcreceipt_fairpayRelated');
      if (!r.data || firstError(r)) partial = partial ?? firstError(r) ?? 'related comments unavailable';
      targets.forEach((w, i) => {
        const conn = r.data?.[`c${i}`];
        if (conn === undefined || conn === null) return;
        relatedChecked += 1;
        for (const c of nodes<Comment>(conn)) {
          if (!inTime(c.createdAt, cutoff)) continue;
          const relation = commentRelation(c, person);
          if (relation === 'NO') continue;
          const where = parent && w.id === parent.id ? `the parent of ${ticket.key}` : linked.some((a) => a.id === w.id) ? `linked to ${ticket.key}` : `in the same epic as ${ticket.key}`;
          items.push(
            relation === 'AUTHOR'
              ? { kind: 'COMMENT_ON_RELATED', ticketKey: w.key!, summary: `${person.displayName} commented on ${w.key}, ${where}`, url: c.webUrl ?? undefined, at: c.createdAt ?? undefined }
              : { kind: 'MENTIONED_ON_RELATED', ticketKey: w.key!, summary: `A comment on ${w.key}, ${where}, names ${person.displayName}`, url: c.webUrl ?? undefined, at: c.createdAt ?? undefined },
          );
        }
      });
    }

    if (partial && items.length === 0) return unavailable(partial);
    const signs = `${items.length} sign${items.length === 1 ? '' : 's'}`;
    return {
      status: items.length ? 'FOUND' : 'NONE',
      message: items.length
        ? `Teamwork Graph found ${signs} of ${person.displayName}'s work around ${ticket.key}${partial ? ` (the search was partial: ${partial})` : ''}. Weigh mentions less than the person's own comments.`
        : `Teamwork Graph found no comment or pull request by ${person.displayName} on ${ticket.key} or ${relatedChecked} related ticket(s) before the evidence cutoff.`,
      items,
      relatedChecked,
    };
  } catch (e) {
    return unavailable(e instanceof Error ? e.message : String(e));
  }
}
