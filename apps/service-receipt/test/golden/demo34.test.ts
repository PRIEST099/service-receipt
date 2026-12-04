// golden/demo34: every judge-path figure at each of the nine scripted steps (ARCHITECTURE.md
// section 1 event script; test/golden/script.ts is the normative copy).
import { describe, expect, it } from 'vitest';
import { DEMO_FLAGGED, DEMO_TEST_ANCHOR } from '../../src/core/fixtures/demo';
import { lineInvariantHolds } from '../../src/core/totals';
import type { LineState, RuleId } from '../../src/core/types';
import { replayDemo, type ContestAnswer, type Replay, type StepOutcome } from './harness';
import { DEMO_SCRIPT, INVOICED_CENTS, type ScriptStepId } from './script';

const FLAGGED_RULES: Record<number, RuleId> = Object.fromEntries(
  Object.values(DEMO_FLAGGED).map((f) => [f.lineNo, f.rule]),
);
const L9 = DEMO_FLAGGED.noFootprint.lineNo;
const L17 = DEMO_FLAGGED.billedTwice.lineNo;
const L30 = DEMO_FLAGGED.outOfScope.lineNo;
const L34 = DEMO_FLAGGED.milestone.lineNo;

/** Expected state of the four flagged lines after each step (the 30 others are noted below). */
const FLAGGED_STATES: Record<ScriptStepId, Record<number, LineState>> = {
  '3': { [L9]: 'FLAGGED', [L17]: 'FLAGGED', [L30]: 'FLAGGED', [L34]: 'FLAGGED' },
  '4': { [L9]: 'FLAGGED', [L17]: 'FLAGGED', [L30]: 'FLAGGED', [L34]: 'FLAGGED' },
  '6': { [L9]: 'FLAGGED', [L17]: 'FLAGGED', [L30]: 'FLAGGED', [L34]: 'CLEAN' },
  '7a': { [L9]: 'FLAGGED', [L17]: 'FLAGGED', [L30]: 'FLAGGED', [L34]: 'CLEAN' },
  '7b': { [L9]: 'CLEAN', [L17]: 'FLAGGED', [L30]: 'FLAGGED', [L34]: 'CLEAN' },
  '7c': { [L9]: 'CLEAN', [L17]: 'FLAGGED', [L30]: 'CLEAN', [L34]: 'CLEAN' },
  '7d': { [L9]: 'CLEAN', [L17]: 'SETTLED', [L30]: 'CLEAN', [L34]: 'CLEAN' },
  '7e': { [L9]: 'SETTLED', [L17]: 'SETTLED', [L30]: 'SETTLED', [L34]: 'SETTLED' },
  '7f': { [L9]: 'SETTLED', [L17]: 'SETTLED', [L30]: 'SETTLED', [L34]: 'SETTLED' },
};

function stepOf(steps: StepOutcome[], id: ScriptStepId): StepOutcome {
  const s = steps.find((x) => x.step === id);
  if (!s) throw new Error(`no outcome for step ${id}`);
  return s;
}

function line(o: StepOutcome, n: number) {
  const l = o.november.lines.find((x) => x.lineNo === n);
  if (!l) throw new Error(`no line ${n}`);
  return l;
}

function objections(o: StepOutcome, n: number): RuleId[] {
  return line(o, n).verdicts.filter((v) => v.status !== 'SUPPORTED').map((v) => v.rule).sort();
}

describe.each<ContestAnswer>(['UPHOLD', 'REJECT'])('golden/demo34 (October contest answered with %s)', (answer) => {
  // Replayed once per answer, lazily, so a failing dependency fails the tests, not collection.
  let cached: Replay | undefined;
  const run = (): Replay => (cached ??= replayDemo(DEMO_TEST_ANCHOR, { octoberAnswer: answer }));

  it('replays all nine scripted steps in order', () => {
    expect(run().steps.map((s) => s.step)).toEqual(DEMO_SCRIPT.map((s) => s.step));
  });

  it('the November submission passes the SUBMIT gate (no vendor arrears)', () => {
    expect(run().submitGate.allowed).toBe(true);
    expect(run().submitGate.code).toBeNull();
  });

  it.each(DEMO_SCRIPT.map((s) => [s.step, s] as const))('step %s: released, held, disputed and credited match the script', (id, scripted) => {
    const o = stepOf(run().steps, id);
    expect(o.totals.invoicedCents).toBe(INVOICED_CENTS);
    expect({
      released: o.totals.releasedCents,
      held: o.totals.heldCents,
      disputed: o.totals.disputedCents,
      credited: o.totals.creditedCents,
    }).toEqual({
      released: scripted.releasedCents,
      held: scripted.heldCents,
      disputed: scripted.disputedCents,
      credited: scripted.creditedCents,
    });
  });

  it.each(DEMO_SCRIPT.map((s) => s.step))('step %s: every line keeps released + held + credited = invoiced and 0 <= disputed <= held', (id) => {
    const o = stepOf(run().steps, id);
    for (const l of o.november.lines) expect(lineInvariantHolds(l), `line ${l.lineNo}`).toBe(true);
    for (const l of o.october.lines) expect(lineInvariantHolds(l), `October line ${l.lineNo}`).toBe(true);
  });

  it.each(DEMO_SCRIPT.map((s) => s.step))('step %s: the four flagged lines are in their scripted states and the other 30 follow', (id) => {
    const o = stepOf(run().steps, id);
    for (const [n, state] of Object.entries(FLAGGED_STATES[id])) expect(o.lineStates[Number(n)], `line ${n}`).toBe(state);
    const others = Object.entries(o.lineStates).filter(([n]) => !(Number(n) in FLAGGED_RULES)).map(([, s]) => s);
    expect(others).toHaveLength(30);
    // Step 3 matched them CLEAN; from the first release on they are paid in full.
    expect(new Set(others)).toEqual(new Set([id === '3' ? 'CLEAN' : 'SETTLED']));
  });

  it('step 3: 30 CLEAN and exactly lines 9, 17, 30, 34 FLAGGED, each by its one rule and for its full amount', () => {
    const o = stepOf(run().steps, '3');
    const flagged = o.november.lines.filter((l) => l.state === 'FLAGGED').map((l) => l.lineNo).sort((a, b) => a - b);
    expect(flagged).toEqual([9, 17, 30, 34]);
    expect(o.november.lines.filter((l) => l.state === 'CLEAN')).toHaveLength(30);
    for (const f of Object.values(DEMO_FLAGGED)) {
      expect(objections(o, f.lineNo), `line ${f.lineNo}`).toEqual([f.rule]);
      expect(line(o, f.lineNo).disputedCents, `line ${f.lineNo}`).toBe(f.cents);
      expect(line(o, f.lineNo).heldCents, `line ${f.lineNo}`).toBe(f.cents);
    }
    for (const l of o.november.lines.filter((x) => x.state === 'CLEAN')) expect(objections(o, l.lineNo), `line ${l.lineNo}`).toEqual([]);
    expect(o.november.state).toBe('IN_REVIEW');
    expect(o.results).toHaveLength(34);
  });

  it('step 3: NO_FOOTPRINT is PARTIAL (ask the vendor), never UNSUPPORTED; BILLED_TWICE and OUT_OF_SCOPE are UNSUPPORTED', () => {
    const o = stepOf(run().steps, '3');
    const status = (n: number) => line(o, n).verdicts.find((v) => v.rule === FLAGGED_RULES[n])!.status;
    expect(status(L9)).toBe('PARTIAL');
    expect(status(L17)).toBe('UNSUPPORTED');
    expect(status(L30)).toBe('UNSUPPORTED');
    expect(status(L34)).toBe('PARTIAL');
  });

  it('step 5 (judge path): line 17 is $4,800 and its BILLED_TWICE evidence links the October line', () => {
    const o = stepOf(run().steps, '4');
    const l17 = line(o, L17);
    expect(l17.invoicedCents).toBe(480_000);
    const octLine = run().fixture.october.lines.find((l) => l.personKey === l17.personKey && l.ticketKey === l17.ticketKey);
    expect(octLine).toBeDefined();
    const verdict = l17.verdicts.find((v) => v.rule === 'BILLED_TWICE')!;
    expect(verdict.evidence.some((e) => e.ref.includes(octLine!.id))).toBe(true);
  });

  it('step 3: Fair-Pay finds at least one item for line 9 and none for line 17 (so 7d is not blocked)', () => {
    const o = stepOf(run().steps, '3');
    expect(line(o, L9).fairPay.length).toBeGreaterThanOrEqual(1);
    expect(line(o, L9).fairPay.every((i) => i.state === 'OPEN')).toBe(true);
    expect(line(o, L17).fairPay.filter((i) => i.state === 'OPEN')).toEqual([]);
  });

  it('step 4: one release of $77,280 over the 30 clean lines, one ledger row each', () => {
    const o = stepOf(run().steps, '4');
    expect(o.releases).toHaveLength(1);
    const rel = o.releases[0]!;
    expect(rel.seq).toBe(0);
    expect(rel.releasedCents).toBe(7_728_000);
    expect(rel.lineIds).toHaveLength(30);
    const novRows = o.ledger.filter((r) => r.invoiceId === run().fixture.november.header.invoiceId);
    expect(novRows).toHaveLength(30);
    expect(novRows.reduce((sum, r) => sum + r.paidCents, 0)).toBe(7_728_000);
    expect(new Set(novRows.map((r) => r.lineId))).toEqual(new Set(rel.lineIds));
  });

  it('step 6: the recount passes line 34, which is payable but not yet paid', () => {
    const o = stepOf(run().steps, '6');
    const l34 = line(o, L34);
    expect(objections(o, L34)).toEqual([]);
    expect(l34.disputedCents).toBe(0);
    expect(l34.heldCents).toBe(240_000);
    expect(l34.releasedCents).toBe(0);
    // The recheck reads a ledger that now holds this invoice's own rows; nothing new is flagged.
    expect(objections(o, L17)).toEqual(['BILLED_TWICE']);
    expect(objections(o, L9)).toEqual(['NO_FOOTPRINT']);
    expect(objections(o, L30)).toEqual(['OUT_OF_SCOPE']);
  });

  it('step 7a: short-pay is refused with BUYER_ARREARS naming the October line; the answer clears the arrears', () => {
    const o = stepOf(run().steps, '7a');
    expect(o.gate?.allowed).toBe(false);
    expect(o.gate?.code).toBe('BUYER_ARREARS');
    const contested = run().fixture.october.lines.find((l) => l.contest?.state === 'OPEN')!;
    expect(o.gate?.blockers.map((b) => b.lineId)).toEqual([contested.id]);
    expect(o.refusals.length).toBeGreaterThanOrEqual(1);
    for (const r of o.refusals) {
      expect(r.code).toBe('GATE_REFUSED');
      expect(r.gate?.code).toBe('BUYER_ARREARS');
    }
    // The refused short-pay moved no money (the step-7a figures equal step 6).
    expect(o.totals).toEqual(stepOf(run().steps, '6').totals);
    const answered = o.october.lines.find((l) => l.id === contested.id)!;
    expect(answered.contest?.state).toBe(answer === 'UPHOLD' ? 'UPHELD' : 'REJECTED');
    expect(answered.state).toBe(answer === 'UPHOLD' ? 'CLEAN' : 'REJECTED');
  });

  it('step 7b: conceding line 9 concedes its open Fair-Pay items', () => {
    const l9 = line(stepOf(run().steps, '7b'), L9);
    expect(l9.disputedCents).toBe(0);
    expect(l9.heldCents).toBe(144_000);
    expect(l9.fairPay.length).toBeGreaterThanOrEqual(1);
    expect(l9.fairPay.every((i) => i.state === 'CONCEDED')).toBe(true);
  });

  it('step 7c: the vendor wins line 30 (contest UPHELD), payable in full', () => {
    const l30 = line(stepOf(run().steps, '7c'), L30);
    expect(l30.contest?.state).toBe('UPHELD');
    expect(l30.disputedCents).toBe(0);
    expect(l30.heldCents).toBe(48_000);
  });

  it('step 7d: the short-pay gate is open and credits line 17 in full', () => {
    const o = stepOf(run().steps, '7d');
    expect(o.gate).toMatchObject({ allowed: true, code: null });
    const l17 = line(o, L17);
    expect(l17.creditedCents).toBe(480_000);
    expect(l17.heldCents).toBe(0);
    expect(l17.releasedCents).toBe(0);
  });

  it('step 7e: the second release pays exactly lines 9, 30 and 34 ($4,320), one new ledger row each', () => {
    const o = stepOf(run().steps, '7e');
    expect(o.releases).toHaveLength(2);
    const rel = o.releases[1]!;
    expect(rel.seq).toBe(1);
    expect(rel.id).not.toBe(o.releases[0]!.id);
    expect(rel.releasedCents).toBe(432_000);
    const lineNos = rel.lineIds.map((id) => o.november.lines.find((l) => l.id === id)!.lineNo).sort((a, b) => a - b);
    expect(lineNos).toEqual([9, 30, 34]);
    const novRows = o.ledger.filter((r) => r.invoiceId === run().fixture.november.header.invoiceId);
    expect(novRows).toHaveLength(33);
    expect(new Set(novRows.map((r) => r.lineId)).size).toBe(33); // ledger rows written once per line
    expect(novRows.reduce((sum, r) => sum + r.paidCents, 0)).toBe(8_160_000);
  });

  it('step 7f: CLOSE is allowed and the invoice closes with nothing held', () => {
    const o = stepOf(run().steps, '7f');
    expect(o.gate).toMatchObject({ allowed: true, code: null });
    expect(o.november.state).toBe('CLOSED');
    expect(o.november.lines.every((l) => l.state === 'SETTLED')).toBe(true);
    expect(o.totals.heldCents).toBe(0);
  });
});

describe('golden/demo34 determinism', () => {
  it('two replays at the same anchor produce identical outcomes', () => {
    expect(replayDemo(DEMO_TEST_ANCHOR)).toEqual(replayDemo(DEMO_TEST_ANCHOR));
  });

  it.each(['2027-01-01', '2028-02-29', '2026-03-31'])('the script figures hold at another anchor (%s)', (anchor) => {
    const { steps } = replayDemo(anchor);
    for (const scripted of DEMO_SCRIPT) {
      const o = stepOf(steps, scripted.step);
      expect([o.totals.releasedCents, o.totals.heldCents, o.totals.disputedCents, o.totals.creditedCents], `step ${scripted.step}`).toEqual([
        scripted.releasedCents,
        scripted.heldCents,
        scripted.disputedCents,
        scripted.creditedCents,
      ]);
    }
  });
});
