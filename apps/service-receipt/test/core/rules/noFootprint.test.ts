import { describe, expect, it } from 'vitest';
import { noFootprint } from '../../../src/core/rules/noFootprint';
import type { Footprint, Worklog } from '../../../src/core/types';
import { ALL_RULES, makeCtx, makeLine, makeMilestoneLine, makeTicket } from '../../helpers/builders';

const ticket = (footprints: Footprint[], worklogs: Worklog[] = []) => makeCtx({ tickets: { 'CHK-1': makeTicket({ footprints, worklogs }) } });

describe('noFootprint', () => {
  it('fires PARTIAL (never UNSUPPORTED) for the full amount and asks the vendor', () => {
    const v = noFootprint(makeLine(), ticket([]));
    expect(v?.status).toBe('PARTIAL');
    expect(v?.atIssueCents).toBe(96_000);
    expect(v?.message).toMatch(/ask the vendor/i);
  });

  it('does not fire when the person is the assignee', () => {
    const v = noFootprint(makeLine(), makeCtx());
    expect(v?.status).toBe('SUPPORTED');
    expect(v?.atIssueCents).toBe(0);
  });

  it('boundary: any single footprint kind by the person is enough, and a worklog entry alone is enough', () => {
    for (const kind of ['assignee', 'comment', 'transition', 'worklog'] as const) {
      expect(noFootprint(makeLine(), ticket([{ personKey: 'alice', kind, at: '2026-11-02T00:00:00.000Z' }]))?.status).toBe('SUPPORTED');
    }
    const logOnly = ticket([], [{ personKey: 'alice', minutes: 30, started: '2026-11-02T00:00:00.000Z', created: '2026-11-02T00:30:00.000Z' }]);
    expect(noFootprint(makeLine(), logOnly)?.status).toBe('SUPPORTED');
  });

  it('footprints by other people do not count', () => {
    const v = noFootprint(makeLine(), ticket([{ personKey: 'bob', kind: 'assignee', at: '2026-11-02T00:00:00.000Z' }]));
    expect(v?.status).toBe('PARTIAL');
  });

  it('missing data: no ticket evidence, no person, or a milestone line is not applicable', () => {
    expect(noFootprint(makeLine({ ticketKey: 'CHK-404' }), makeCtx())).toBeNull();
    expect(noFootprint(makeLine({ personKey: undefined }), makeCtx())).toBeNull();
    expect(noFootprint(makeMilestoneLine(), makeCtx())).toBeNull();
    expect(noFootprint(makeLine(), makeCtx({ tickets: { 'CHK-1': makeTicket({ exists: false, footprints: [] }) } }))).toBeNull();
  });

  it('disabled: returns null when NO_FOOTPRINT is not enabled', () => {
    expect(noFootprint(makeLine(), { ...ticket([]), enabled: new Set(ALL_RULES.filter((r) => r !== 'NO_FOOTPRINT')) })).toBeNull();
  });

  it('evidence refs: the ticket when firing; the footprints when passing', () => {
    expect(noFootprint(makeLine(), ticket([]))?.evidence).toEqual([{ type: 'ticket', ref: 'CHK-1', label: 'Ticket CHK-1' }]);
    const pass = noFootprint(makeLine(), ticket([{ personKey: 'alice', kind: 'comment', at: '2026-11-05T10:00:00.000Z' }]));
    expect(pass?.evidence).toContainEqual(expect.objectContaining({ type: 'comment', ref: 'CHK-1/comment/alice/2026-11-05T10:00:00.000Z' }));
  });
});
