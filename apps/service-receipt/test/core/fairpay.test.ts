import { describe, expect, it } from 'vitest';
import { findCounterEvidence, type FairPayInput } from '../../src/core/fairpay';
import { fairPayItemId } from '../../src/core/ids';
import type { Footprint, Verdict } from '../../src/core/types';
import { c, makeLine, makeMilestoneLine, makeTicket } from '../helpers/builders';

const flagged: Verdict[] = [
  { rule: 'NO_FOOTPRINT', status: 'PARTIAL', atIssueCents: c(96_000), message: 'no footprint', evidence: [] },
];
const clean: Verdict[] = [{ rule: 'NO_FOOTPRINT', status: 'SUPPORTED', atIssueCents: c(0), message: 'ok', evidence: [] }];
const comment = (personKey: string, at: string): Footprint => ({ personKey, kind: 'comment', at });

/** Line ticket CHK-1 with no footprints by alice; CHK-2 is a same-epic sibling. */
function input(over: Partial<FairPayInput> = {}): FairPayInput {
  return {
    tickets: { 'CHK-1': makeTicket({ footprints: [], worklogs: [] }), 'CHK-2': makeTicket({ key: 'CHK-2', footprints: [], worklogs: [] }) },
    siblings: { 'CHK-1': ['CHK-2'] },
    ...over,
  };
}

describe('findCounterEvidence', () => {
  it('none found: no counter-evidence gives no items', () => {
    expect(findCounterEvidence(makeLine(), flagged, input())).toEqual([]);
  });

  it('none found: a line with no objecting verdict gets no items even when evidence exists', () => {
    const ev = input({ tickets: { 'CHK-1': makeTicket({ reopenedInPeriod: true }) } });
    expect(findCounterEvidence(makeLine(), clean, ev)).toEqual([]);
    expect(findCounterEvidence(makeLine(), [], ev)).toEqual([]);
  });

  it('none found: a line without a ticket (milestone) gets no items', () => {
    expect(findCounterEvidence(makeMilestoneLine(), flagged, input())).toEqual([]);
  });

  it('REVIEWED_LINKED_PR: the person reviewed a PR linked to the ticket (graph)', () => {
    const items = findCounterEvidence(makeLine(), flagged, input({ graph: { prReviewers: { 'CHK-1': ['bob', 'alice'] }, comments: {} } }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'REVIEWED_LINKED_PR', source: 'graph', state: 'OPEN' });
    expect(items[0]?.evidence[0]).toMatchObject({ type: 'pr', ref: 'CHK-1/pr-review/alice' });
    // Someone else's review is not evidence for alice.
    expect(findCounterEvidence(makeLine(), flagged, input({ graph: { prReviewers: { 'CHK-1': ['bob'] }, comments: {} } }))).toEqual([]);
  });

  it('COMMENTED_ON_SIBLING: the person commented on a same-epic ticket (Jira)', () => {
    const ev = input();
    ev.tickets['CHK-2'] = makeTicket({ key: 'CHK-2', footprints: [comment('alice', '2026-11-05T10:00:00.000Z')] });
    const items = findCounterEvidence(makeLine(), flagged, ev);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'COMMENTED_ON_SIBLING', source: 'jira', state: 'OPEN' });
    expect(items[0]?.evidence.map((e) => [e.type, e.ref])).toEqual([
      ['ticket', 'CHK-2'],
      ['comment', 'CHK-2/comment/alice/2026-11-05T10:00:00.000Z'],
    ]);
  });

  it('MENTIONED_ON_TICKET: the person appears in a comment on the line ticket', () => {
    const items = findCounterEvidence(
      makeLine({ personKey: 'alice' }),
      [{ ...flagged[0]!, rule: 'LATE_EVIDENCE' }],
      input({ tickets: { 'CHK-1': makeTicket({ footprints: [comment('alice', '2026-11-06T10:00:00.000Z')] }) } }),
    );
    expect(items.map((i) => i.kind)).toEqual(['MENTIONED_ON_TICKET']);
    expect(items[0]?.evidence[0]).toMatchObject({ type: 'ticket', ref: 'CHK-1' });
  });

  it('REOPENED_IN_PERIOD: the ticket was reopened in the period', () => {
    const items = findCounterEvidence(makeLine(), flagged, input({ tickets: { 'CHK-1': makeTicket({ footprints: [], reopenedInPeriod: true }) } }));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'REOPENED_IN_PERIOD', source: 'jira', state: 'OPEN' });
  });

  it('LINKED_PAGE: the person worked on a page linked to the ticket', () => {
    const ev = input({ linkedPages: { 'CHK-1': [{ pageId: 'page-42', title: 'Checkout runbook', personKeys: ['alice'], source: 'jira' }] } });
    const items = findCounterEvidence(makeLine(), flagged, ev);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'LINKED_PAGE', source: 'jira' });
    expect(items[0]?.evidence[0]).toMatchObject({ type: 'page', ref: 'page-42' });
    const notHers = input({ linkedPages: { 'CHK-1': [{ pageId: 'page-42', title: 'x', personKeys: ['bob'], source: 'jira' }] } });
    expect(findCounterEvidence(makeLine(), flagged, notHers)).toEqual([]);
  });

  it('ids are sha256(lineId|kind|first evidence ref) and items are OPEN', () => {
    const items = findCounterEvidence(makeLine(), flagged, input({ tickets: { 'CHK-1': makeTicket({ reopenedInPeriod: true }) } }));
    expect(items[0]?.id).toBe(fairPayItemId('line-1', 'REOPENED_IN_PERIOD', 'CHK-1'));
    expect(items[0]?.id).toMatch(/^[0-9a-f]{20}$/);
    // Another line with the same evidence gets a different id.
    const other = findCounterEvidence(makeLine({ id: 'line-2' }), flagged, input({ tickets: { 'CHK-1': makeTicket({ reopenedInPeriod: true }) } }));
    expect(other[0]?.id).not.toBe(items[0]?.id);
  });

  it('graph and Jira sources deduplicated: the same sibling comment is one item, chip says graph', () => {
    const at = '2026-11-05T10:00:00.000Z';
    const ev = input({ graph: { prReviewers: {}, comments: { 'CHK-2': [comment('alice', at)] } } });
    ev.tickets['CHK-2'] = makeTicket({ key: 'CHK-2', footprints: [comment('alice', at)] });
    const jiraOnly = findCounterEvidence(makeLine(), flagged, { ...ev, graph: undefined });
    const both = findCounterEvidence(makeLine(), flagged, ev);
    expect(both).toHaveLength(1);
    expect(both[0]?.id).toBe(jiraOnly[0]?.id);
    expect(both[0]?.source).toBe('graph');
    expect(jiraOnly[0]?.source).toBe('jira');
    expect(both[0]?.evidence).toHaveLength(2); // sibling ticket + one comment, not duplicated
  });

  it('graph and Jira deduplicated: different comments on the same sibling merge into one item with both', () => {
    const ev = input({ graph: { prReviewers: {}, comments: { 'CHK-2': [comment('alice', '2026-11-07T00:00:00.000Z')] } } });
    ev.tickets['CHK-2'] = makeTicket({ key: 'CHK-2', footprints: [comment('alice', '2026-11-05T00:00:00.000Z')] });
    const items = findCounterEvidence(makeLine(), flagged, ev);
    expect(items).toHaveLength(1);
    expect(items[0]?.evidence.filter((e) => e.type === 'comment')).toHaveLength(2);
  });

  it('graph and Jira deduplicated: a mention and a linked page found by both are one item each', () => {
    const at = '2026-11-06T10:00:00.000Z';
    const ev = input({
      tickets: { 'CHK-1': makeTicket({ footprints: [comment('alice', at)] }) },
      graph: { prReviewers: {}, comments: { 'CHK-1': [comment('alice', at)] } },
      linkedPages: {
        'CHK-1': [
          { pageId: 'page-42', title: 'Runbook', personKeys: ['alice'], source: 'jira' },
          { pageId: 'page-42', title: 'Runbook', personKeys: ['alice'], source: 'graph' },
        ],
      },
    });
    const items = findCounterEvidence(makeLine(), flagged, ev);
    expect(items.map((i) => [i.kind, i.source])).toEqual([
      ['MENTIONED_ON_TICKET', 'graph'],
      ['LINKED_PAGE', 'graph'],
    ]);
  });

  it('all five kinds together come out in kind order, deterministically', () => {
    const ev = input({
      tickets: {
        'CHK-1': makeTicket({ footprints: [comment('alice', '2026-11-06T00:00:00.000Z')], reopenedInPeriod: true }),
        'CHK-2': makeTicket({ key: 'CHK-2', footprints: [comment('alice', '2026-11-05T00:00:00.000Z')] }),
        'CHK-3': makeTicket({ key: 'CHK-3', footprints: [comment('alice', '2026-11-04T00:00:00.000Z')] }),
      },
      siblings: { 'CHK-1': ['CHK-3', 'chk-2', 'CHK-1'] },
      graph: { prReviewers: { 'CHK-1': ['alice'] }, comments: {} },
      linkedPages: { 'CHK-1': [{ pageId: 'p1', title: 'Spec', personKeys: ['alice'], source: 'graph' }] },
    });
    const items = findCounterEvidence(makeLine(), flagged, ev);
    expect(items.map((i) => `${i.kind}:${i.evidence[0]?.ref}`)).toEqual([
      'REVIEWED_LINKED_PR:CHK-1/pr-review/alice',
      'COMMENTED_ON_SIBLING:CHK-2',
      'COMMENTED_ON_SIBLING:CHK-3',
      'MENTIONED_ON_TICKET:CHK-1',
      'REOPENED_IN_PERIOD:CHK-1',
      'LINKED_PAGE:p1',
    ]);
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    expect(items.every((i) => i.state === 'OPEN')).toBe(true);
    expect(findCounterEvidence(makeLine(), flagged, ev)).toEqual(items);
  });
});
