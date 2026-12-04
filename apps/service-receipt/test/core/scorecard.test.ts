// core/scorecard: vendorCleanLineRate and buyerOverturnRate (definitions in DECISIONS.md,
// fixtures-golden-receipt-demo); zero invoices give 0, never NaN.
import { describe, expect, it } from 'vitest';
import { DEMO_TEST_ANCHOR, demoFixture } from '../../src/core/fixtures/demo';
import { scorecard } from '../../src/core/scorecard';
import type { ContestState, LineRecord, LineState, Verdict } from '../../src/core/types';
import { c, makeLineRecord, makeSnapshot } from '../helpers/builders';
import { replayDemo } from '../golden/harness';

const objection: Verdict = { rule: 'NO_FOOTPRINT', status: 'PARTIAL', atIssueCents: c(96_000), message: 'Ask the vendor', evidence: [] };
const supported: Verdict = { rule: 'RATE_DRIFT', status: 'SUPPORTED', atIssueCents: c(0), message: 'Rate at card', evidence: [] };

function line(id: string, state: LineState, verdicts: Verdict[] = [], contest?: ContestState): LineRecord {
  return makeLineRecord({ id, state, verdicts, ...(contest ? { contest: { state: contest, openedAt: '2026-12-02T10:00:00.000Z' } } : {}) });
}

describe('core/scorecard', () => {
  it('zero invoices gives 0 for both rates, not NaN', () => {
    const s = scorecard([]);
    expect(s).toEqual({ vendorCleanLineRate: 0, buyerOverturnRate: 0 });
    expect(Number.isNaN(s.vendorCleanLineRate)).toBe(false);
    expect(Number.isNaN(s.buyerOverturnRate)).toBe(false);
  });

  it('invoices with no lines, or only PENDING lines, give 0 (nothing matched yet)', () => {
    expect(scorecard([makeSnapshot({ lines: [] })])).toEqual({ vendorCleanLineRate: 0, buyerOverturnRate: 0 });
    expect(scorecard([makeSnapshot({ lines: [line('p1', 'PENDING'), line('p2', 'PENDING')] })])).toEqual({ vendorCleanLineRate: 0, buyerOverturnRate: 0 });
  });

  it('clean rate = matched lines without an objecting verdict / matched lines (SUPPORTED verdicts are clean)', () => {
    const inv = makeSnapshot({
      lines: [
        line('a', 'CLEAN'),
        line('b', 'SETTLED', [supported]),
        line('c', 'FLAGGED', [objection, supported]),
        line('d', 'SETTLED', [objection]), // conceded or credited: the finding stays on record
        line('e', 'PENDING'), // not matched: left out of both counts
      ],
    });
    expect(scorecard([inv]).vendorCleanLineRate).toBe(2 / 4);
  });

  it('pools every invoice passed in', () => {
    const a = makeSnapshot({ lines: [line('a1', 'CLEAN'), line('a2', 'FLAGGED', [objection])] });
    const b = makeSnapshot({ lines: [line('b1', 'CLEAN'), line('b2', 'CLEAN'), line('b3', 'CLEAN'), line('b4', 'SETTLED')] });
    expect(scorecard([a, b]).vendorCleanLineRate).toBe(5 / 6);
  });

  it('overturn rate = UPHELD / (UPHELD + REJECTED); OPEN contests and uncontested lines do not count', () => {
    const inv = makeSnapshot({
      lines: [
        line('u1', 'CLEAN', [objection], 'UPHELD'),
        line('u2', 'SETTLED', [objection], 'UPHELD'),
        line('r1', 'REJECTED', [objection], 'REJECTED'),
        line('o1', 'CONTESTED', [objection], 'OPEN'),
        line('f1', 'FLAGGED', [objection]),
      ],
    });
    expect(scorecard([inv]).buyerOverturnRate).toBe(2 / 3);
  });

  it('only OPEN contests gives an overturn rate of 0, not NaN', () => {
    const inv = makeSnapshot({ lines: [line('o1', 'CONTESTED', [objection], 'OPEN')] });
    expect(scorecard([inv]).buyerOverturnRate).toBe(0);
  });

  it('rates stay within [0, 1]', () => {
    const all = makeSnapshot({ lines: [line('a', 'CLEAN', [], 'UPHELD'), line('b', 'CLEAN', [], 'UPHELD')] });
    expect(scorecard([all])).toEqual({ vendorCleanLineRate: 1, buyerOverturnRate: 1 });
    const none = makeSnapshot({ lines: [line('a', 'FLAGGED', [objection]), line('b', 'REJECTED', [objection], 'REJECTED')] });
    expect(scorecard([none])).toEqual({ vendorCleanLineRate: 0, buyerOverturnRate: 0 });
  });

  it('on the demo: October has 11 of 12 clean and an OPEN contest (no answered contests yet)', () => {
    const fx = demoFixture(DEMO_TEST_ANCHOR);
    expect(scorecard([fx.october])).toEqual({ vendorCleanLineRate: 11 / 12, buyerOverturnRate: 0 });
  });

  it('on the demo after the judge path: 30 of 34 November lines clean plus line 34 after the recount; both contests upheld', () => {
    const { steps } = replayDemo(DEMO_TEST_ANCHOR, { octoberAnswer: 'UPHOLD' });
    const end = steps[steps.length - 1]!;
    // November: 30 clean + line 34 (passes on recount) = 31 of 34; October: 11 of 12.
    const s = scorecard([end.october, end.november]);
    expect(s.vendorCleanLineRate).toBe((31 + 11) / 46);
    expect(s.buyerOverturnRate).toBe(1); // line 30 and the October line were both upheld
    const rejected = replayDemo(DEMO_TEST_ANCHOR, { octoberAnswer: 'REJECT' }).steps.at(-1)!;
    expect(scorecard([rejected.october, rejected.november]).buyerOverturnRate).toBe(1 / 2);
  });
});
