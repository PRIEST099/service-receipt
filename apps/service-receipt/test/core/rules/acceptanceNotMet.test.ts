import { describe, expect, it } from 'vitest';
import { acceptanceNotMet } from '../../../src/core/rules/acceptanceNotMet';
import { ALL_RULES, makeCtx, makeLine, makeMilestone, makeMilestoneLine, makeSow } from '../../helpers/builders';

// Milestone M1: count <= 5, fee $2,400.
const counts = (n: number | null) => makeCtx({ counts: { M1: n } });

describe('acceptanceNotMet', () => {
  it('fires PARTIAL for the full fee when the count fails the comparator', () => {
    const v = acceptanceNotMet(makeMilestoneLine(), counts(8));
    expect(v?.status).toBe('PARTIAL');
    expect(v?.atIssueCents).toBe(240_000);
    expect(v?.message).toContain('8');
  });

  it('does not fire when the count passes', () => {
    const v = acceptanceNotMet(makeMilestoneLine(), counts(3));
    expect(v?.status).toBe('SUPPORTED');
    expect(v?.atIssueCents).toBe(0);
  });

  it('boundary: milestone at threshold passes, one over fails', () => {
    expect(acceptanceNotMet(makeMilestoneLine(), counts(5))?.status).toBe('SUPPORTED');
    expect(acceptanceNotMet(makeMilestoneLine(), counts(6))?.status).toBe('PARTIAL');
  });

  it('applies >= and = comparators', () => {
    const ge = makeCtx({ sow: makeSow({ milestones: [makeMilestone({ comparator: '>=', threshold: 10 })] }), counts: { M1: 10 } });
    expect(acceptanceNotMet(makeMilestoneLine(), ge)?.status).toBe('SUPPORTED');
    expect(acceptanceNotMet(makeMilestoneLine(), { ...ge, counts: { M1: 9 } })?.status).toBe('PARTIAL');
    const eq = makeCtx({ sow: makeSow({ milestones: [makeMilestone({ comparator: '=', threshold: 0 })] }), counts: { M1: 0 } });
    expect(acceptanceNotMet(makeMilestoneLine(), eq)?.status).toBe('SUPPORTED');
    expect(acceptanceNotMet(makeMilestoneLine(), { ...eq, counts: { M1: 1 } })?.status).toBe('PARTIAL');
  });

  it('missing data: a null count never passes, nor does an absent count or a milestone missing from the SOW', () => {
    const nullCount = acceptanceNotMet(makeMilestoneLine(), counts(null));
    expect(nullCount?.status).toBe('PARTIAL');
    expect(nullCount?.message).toContain('could not be counted');
    expect(acceptanceNotMet(makeMilestoneLine(), makeCtx({ counts: {} }))?.status).toBe('PARTIAL');
    expect(acceptanceNotMet(makeMilestoneLine({ milestoneId: 'M9' }), makeCtx({ counts: { M9: 0 } }))?.status).toBe('PARTIAL');
  });

  it('is not applicable to T&M lines or a milestone line without a milestone id', () => {
    expect(acceptanceNotMet(makeLine(), counts(8))).toBeNull();
    expect(acceptanceNotMet(makeMilestoneLine({ milestoneId: undefined }), counts(8))).toBeNull();
  });

  it('disabled: returns null when ACCEPTANCE_NOT_MET is not enabled', () => {
    const ctx = makeCtx({ counts: { M1: 8 }, enabled: new Set(ALL_RULES.filter((r) => r !== 'ACCEPTANCE_NOT_MET')) });
    expect(acceptanceNotMet(makeMilestoneLine(), ctx)).toBeNull();
  });

  it('evidence refs: the JQL count and the SOW milestone', () => {
    const v = acceptanceNotMet(makeMilestoneLine(), counts(8));
    expect(v?.evidence).toEqual([
      { type: 'jqlCount', ref: makeMilestone().jql, label: '8 matching issue(s)' },
      { type: 'sow', ref: 'sow-1#milestones/M1', label: 'Accepted when the count is <= 5' },
    ]);
  });
});
