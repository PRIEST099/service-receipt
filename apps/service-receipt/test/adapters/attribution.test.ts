// ATTR-1: real-site people (an Atlassian account on the roster) are matched only by account (worklog author,
// comment author, changelog author, assignee); demo-seeded people (an alias and no account) only by name in
// the text. Every verdict and Fair-Pay item says which. Runs the real adapter against recorded-shape Jira JSON,
// then the real rules on what it built.
import { describe, expect, it } from 'vitest';
import { howMatched, lookedFor, rosterMatch } from '../../src/core/attribution';
import { findCounterEvidence } from '../../src/core/fairpay';
import { matchInvoice } from '../../src/core/match';
import { defaultEnabledRules } from '../../src/core/rules/index';
import { lateEvidence } from '../../src/core/rules/lateEvidence';
import { noFootprint } from '../../src/core/rules/noFootprint';
import type { Cents, InvoiceHeader, InvoiceLine, Sow } from '../../src/core/types';
import type { JiraCall } from '../../src/jira/client';
import { createJiraEvidence, personMatcher } from '../../src/jira/evidence';
import type { PersonRef } from '../../src/ports';

const header: InvoiceHeader = {
  invoiceId: 'inv', vendorId: 'v', invoiceNumber: 'INV-1', periodStart: '2026-11-01', periodEnd: '2026-11-30', submittedAt: '2026-12-01T09:00:00.000Z',
};
// Ana is a real user (account, and an alias that must be ignored); Leo is demo-seeded (alias only).
const people: PersonRef[] = [
  { personKey: 'ana', displayName: 'Ana Real', accountId: 'acc-ana', alias: 'ana' },
  { personKey: 'leo', displayName: 'Leo Martin', alias: 'bl-leo' },
];
const sow: Sow = {
  id: 's',
  capCents: 100_000_000 as Cents,
  graceDays: 3,
  scope: { projects: ['CHK'], epics: [] },
  rates: { dev: 12_000 as Cents },
  roster: [
    { personKey: 'ana', role: 'dev', accountId: 'acc-ana', activeFrom: '2026-01-01' },
    { personKey: 'leo', role: 'dev', activeFrom: '2026-01-01' },
  ],
  milestones: [],
};
const adf = (text: string) => ({ type: 'doc', version: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const line = (personKey: string, ticketKey: string, minutes = 480): InvoiceLine => ({
  id: `${personKey}-${ticketKey}`, lineNo: 1, kind: 'TM', personKey, role: 'dev', ticketKey, minutes, rateCents: 12_000 as Cents, invoicedCents: (minutes * 200) as Cents, description: 'x',
});

/**
 * CHK-1: everything written by the installing user ('acc-admin'), naming both people in text. Ana must get
 *        nothing from it (her account wrote nothing); Leo is matched by name.
 * CHK-2: Ana's own worklog, comment, transition and assignment (her account); a comment by someone else names Leo.
 */
function issues() {
  const base = (id: string, key: string, fields: Record<string, unknown>) => ({
    id, key, fields: { project: { key: 'CHK' }, issuetype: { subtask: false }, created: '2026-10-20T08:00:00.000+0000', labels: [], ...fields },
  });
  return {
    'CHK-1': base('1', 'CHK-1', {
      assignee: { accountId: 'acc-admin' },
      labels: ['ana', 'bl-leo'],
      comment: { total: 1, comments: [{ created: '2026-11-03T11:00:00.000+0000', author: { accountId: 'acc-admin' }, body: adf('ana and bl-leo paired on this') }] },
      worklog: {
        total: 2,
        worklogs: [
          { started: '2026-11-02T09:00:00.000+0000', created: '2026-11-02T17:30:00.000+0000', timeSpentSeconds: 28800, author: { accountId: 'acc-admin' }, comment: adf('ana: checkout flow') },
          { started: '2026-11-02T09:00:00.000+0000', created: '2026-11-02T17:30:00.000+0000', timeSpentSeconds: 28800, author: { accountId: 'acc-admin' }, comment: adf('bl-leo: checkout flow') },
        ],
      },
    }),
    'CHK-2': base('2', 'CHK-2', {
      assignee: { accountId: 'acc-ana' },
      comment: {
        total: 2,
        comments: [
          { created: '2026-11-05T10:00:00.000+0000', author: { accountId: 'acc-ana' }, body: adf('done') },
          { created: '2026-11-05T11:00:00.000+0000', author: { accountId: 'acc-someone' }, body: adf('thanks bl-leo') },
        ],
      },
      worklog: { total: 1, worklogs: [{ started: '2026-11-04T09:00:00.000+0000', created: '2026-11-04T17:00:00.000+0000', timeSpentSeconds: 14400, author: { accountId: 'acc-ana' }, comment: adf('') }] },
    }),
  } as Record<string, unknown>;
}

const jira: JiraCall = async (method, path, body) => {
  const p = path.value;
  if (p === '/rest/api/3/issue/bulkfetch') {
    const all = issues();
    const keys = (body as { issueIdsOrKeys: string[] }).issueIdsOrKeys;
    return { status: 200, body: { issues: keys.filter((k) => all[k]).map((k) => all[k]) } };
  }
  if (p === '/rest/api/3/changelog/bulkfetch') {
    return {
      status: 200,
      body: {
        issueChangeLogs: [
          { issueId: '1', changeHistories: [{ created: '2026-11-06T18:00:00.000+0000', author: { accountId: 'acc-admin' }, items: [{ field: 'status', fieldId: 'status' }] }] },
          {
            issueId: '2',
            changeHistories: [
              { created: '2026-11-01T08:00:00.000+0000', author: { accountId: 'acc-admin' }, items: [{ field: 'assignee', to: 'acc-ana' }] },
              { created: '2026-11-06T18:00:00.000+0000', author: { accountId: 'acc-ana' }, items: [{ field: 'status', fieldId: 'status' }] },
            ],
          },
        ],
      },
    };
  }
  return { status: 404, body: {} };
};

async function collect() {
  return createJiraEvidence(jira).collect({ header, sow, people, ticketKeys: ['CHK-1', 'CHK-2'] });
}

describe('attribution: real-site people by account, demo people by name (ATTR-1)', () => {
  it('personMatcher: a person with an account is never matched by alias, text or label', () => {
    const m = personMatcher(people);
    expect(m.byAccount('acc-ana')).toBe('ana');
    expect(m.inText('ana did this')).toEqual([]);
    expect(m.byLabel('ana')).toBeUndefined();
    expect(m.inText('bl-leo did this')).toEqual(['leo']);
    expect(m.byLabel('BL-LEO')).toBe('leo');
    expect(m.byAccount('acc-admin')).toBeUndefined();
  });

  it('records written by someone else that name a real person give that person nothing', async () => {
    const { tickets } = await collect();
    const chk1 = tickets['CHK-1']!;
    expect(chk1.footprints.filter((f) => f.personKey === 'ana')).toEqual([]);
    expect(chk1.worklogs.filter((w) => w.personKey === 'ana')).toEqual([]);
    // The demo person is matched by name in the same records, and each record says so.
    expect(chk1.worklogs).toEqual([{ personKey: 'leo', minutes: 480, started: '2026-11-02T09:00:00.000Z', created: '2026-11-02T17:30:00.000Z', matchedBy: 'name' }]);
    expect(new Set(chk1.footprints.map((f) => `${f.personKey}:${f.kind}:${f.matchedBy}`))).toEqual(new Set(['leo:assignee:name', 'leo:comment:name', 'leo:worklog:name']));
  });

  it('a real person is matched by their own worklog, comment, transition and assignment', async () => {
    const { tickets } = await collect();
    const chk2 = tickets['CHK-2']!;
    expect(chk2.worklogs).toEqual([{ personKey: 'ana', minutes: 240, started: '2026-11-04T09:00:00.000Z', created: '2026-11-04T17:00:00.000Z', matchedBy: 'account' }]);
    expect(chk2.footprints.filter((f) => f.personKey === 'ana').map((f) => `${f.kind}:${f.matchedBy}`).sort()).toEqual(['assignee:account', 'comment:account', 'transition:account', 'worklog:account']);
    // Someone else's comment naming the demo person still counts for the demo person, by name.
    expect(chk2.footprints.filter((f) => f.personKey === 'leo')).toEqual([{ personKey: 'leo', kind: 'comment', at: '2026-11-05T11:00:00.000Z', matchedBy: 'name' }]);
  });

  it('NO_FOOTPRINT flags a real person who is only named in text, and says the search was by account', async () => {
    const { tickets } = await collect();
    const ctx = { invoice: header, sow, ledger: [], tickets, counts: {}, priorLines: [], enabled: defaultEnabledRules(false) };
    const ana1 = noFootprint(line('ana', 'CHK-1'), ctx)!;
    expect(ana1.status).toBe('PARTIAL');
    expect(ana1.message).toContain('(looked for by Atlassian account)');
    const ana2 = noFootprint(line('ana', 'CHK-2'), ctx)!;
    expect(ana2.status).toBe('SUPPORTED');
    expect(ana2.message).toBe('ana left 5 footprint(s) on CHK-2 (matched by Atlassian account).');
    expect(ana2.evidence.slice(1).every((e) => e.label.endsWith('(matched by Atlassian account)'))).toBe(true);
    const leo1 = noFootprint(line('leo', 'CHK-1'), ctx)!;
    expect(leo1.status).toBe('SUPPORTED');
    expect(leo1.message).toContain('(matched by name in the demo data)');
  });

  it('LATE_EVIDENCE and the whole match say how the backing worklogs were matched', async () => {
    const { tickets } = await collect();
    const ctx = { invoice: header, sow, ledger: [], tickets, counts: {}, priorLines: [], enabled: defaultEnabledRules(false) };
    expect(lateEvidence(line('ana', 'CHK-2', 240), ctx)!.message).toContain('1 backing worklog(s) by ana (matched by Atlassian account)');
    expect(lateEvidence(line('leo', 'CHK-1'), ctx)!.message).toContain('by leo (matched by name in the demo data)');
    const results = matchInvoice([line('ana', 'CHK-1'), { ...line('ana', 'CHK-2', 240), id: 'a2', lineNo: 2 }, { ...line('leo', 'CHK-1'), id: 'l1', lineNo: 3 }], { invoice: header, sow, ledger: [], tickets, counts: {}, enabled: defaultEnabledRules(false) });
    expect(results.map((r) => r.status)).toEqual(['PARTIAL', 'SUPPORTED', 'SUPPORTED']);
  });

  it('Fair-Pay calls an account-matched comment the person\'s own, and a name-matched one a mention', () => {
    const flagged = [{ rule: 'NO_FOOTPRINT' as const, status: 'PARTIAL' as const, atIssueCents: 1 as Cents, message: '', evidence: [] }];
    const ticket = (personKey: string, matchedBy?: 'account' | 'name') => ({
      key: 'CHK-9', exists: true, projectKey: 'CHK', reopenedInPeriod: false, worklogs: [],
      footprints: [{ personKey, kind: 'comment' as const, at: '2026-11-05T10:00:00.000Z', ...(matchedBy ? { matchedBy } : {}) }],
    });
    const own = findCounterEvidence(line('ana', 'CHK-1'), flagged, { tickets: { 'CHK-9': ticket('ana', 'account') }, siblings: { 'CHK-1': ['CHK-9'] } }, sow);
    expect(own[0]!.summary).toBe('ana commented on CHK-9, in the same epic as CHK-1 (matched by Atlassian account).');
    expect(own[0]!.evidence[1]!.label).toBe('ana commented on CHK-9 at 2026-11-05T10:00:00.000Z (matched by Atlassian account)');
    const named = findCounterEvidence(line('leo', 'CHK-1'), flagged, { tickets: { 'CHK-9': ticket('leo', 'name') }, siblings: { 'CHK-1': ['CHK-9'] } }, sow);
    expect(named[0]!.summary).toBe('A comment on CHK-9, in the same epic as CHK-1, names leo (matched by name in the demo data).');
    // A record without a method falls back to the roster: an account on the roster means "by account".
    const legacy = findCounterEvidence(line('ana', 'CHK-1'), flagged, { tickets: { 'CHK-9': ticket('ana') }, siblings: { 'CHK-1': ['CHK-9'] } }, sow);
    expect(legacy[0]!.summary).toContain('(matched by Atlassian account)');
  });

  it('the wording helpers', () => {
    expect(rosterMatch(sow, 'ana')).toBe('account');
    expect(rosterMatch(sow, 'leo')).toBe('name');
    expect(rosterMatch(sow, 'nobody')).toBe('name');
    expect(howMatched([{ matchedBy: 'account' }, { matchedBy: 'name' }], 'name')).toBe('matched by Atlassian account and by name in the demo data');
    expect(howMatched([], 'account')).toBe('matched by Atlassian account');
    expect(lookedFor('name')).toBe('looked for by name in the demo data');
  });
});

