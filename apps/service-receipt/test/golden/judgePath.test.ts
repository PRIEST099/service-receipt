// golden/judge-path: the prose figures of the judge path (ARCHITECTURE.md section 1, steps 3
// to 7) come out of the real engine, and `npm run demo` prints them. The expected values are
// written here by hand from the architecture text, independently of src/core/fixtures.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEMO_FLAGGED, DEMO_TEST_ANCHOR } from '../../src/core/fixtures/demo';
import { CONTEST_OPENED_AT_UNSET } from '../../src/core/lineMachine';
import { EVENT_SCRIPT, JUDGE_PATH_EXPECTED, SCRIPT_INVOICED_CENTS } from '../../src/core/fixtures/demoScript';
import { judgePath, replayDemo, type ContestAnswer } from './harness';
import { DEMO_SCRIPT, INVOICED_CENTS } from './script';

/** Section 1, judge path, in cents: written from the architecture text, not from src. */
const ARCHITECTURE_JUDGE_PATH = {
  lineCount: 34, // "34 lines colour"
  cleanLines: 30, // "30 clean"
  flaggedLineNos: [9, 17, 30, 34], // "Flagged lines: 17 billed twice, 9 no footprint, 30 out of scope, 34 milestone"
  invoicedCents: 8_640_000, // "$86,400 invoiced"
  firstReleaseCents: 7_728_000, // "Release undisputed: $77,280"
  line17Cents: 480_000, // "Line 17: $4,800"
  line17LinksEarlierInvoiceLine: true, // "with a link to the October line"
  line34Cents: 240_000, // "line 34 ($2,400)"
  line34PayableAfterRecheck: true, // "flips to payable"
  shortPayRefusedWith: 'BUYER_ARREARS', // "Jira refuses until the October contest is answered"
  shortPayAllowedAfterAnswer: true,
  line9FairPayItems: 2, // "after Fair-Pay": the fixture's two items (FGR-2)
  line9ConcededCents: 144_000, // "line 9 is conceded after Fair-Pay ($1,440)"
  line30WonCents: 48_000, // "the vendor wins line 30 ($480)"
  line17CreditedCents: 480_000, // "short-pay credits line 17"
  secondReleaseCents: 432_000, // "Release undisputed is pressed again" (lines 34, 9, 30)
  paidCents: 8_160_000, // "End: paid $81,600"
  creditedCents: 480_000, // "credited $4,800"
  closeAllowed: true, // "Close invoice allowed"
};

describe('golden/judge-path: figures from the engine', () => {
  it('the demo script table in src equals the normative golden copy', () => {
    expect(EVENT_SCRIPT).toEqual(DEMO_SCRIPT);
    expect(SCRIPT_INVOICED_CENTS).toBe(INVOICED_CENTS);
  });

  it('the figures the demo checks against are the architecture figures', () => {
    expect(JUDGE_PATH_EXPECTED).toEqual(ARCHITECTURE_JUDGE_PATH);
  });

  it.each<ContestAnswer>(['UPHOLD', 'REJECT'])('every judge-path figure comes out of the replay (October contest %s)', (answer) => {
    expect(judgePath(replayDemo(DEMO_TEST_ANCHOR, { octoberAnswer: answer }))).toEqual(ARCHITECTURE_JUDGE_PATH);
  });

  it.each(['2027-01-01', '2028-02-29', '2026-03-31', '2026-12-31'])('every judge-path figure holds at anchor %s', (anchor) => {
    expect(judgePath(replayDemo(anchor))).toEqual(ARCHITECTURE_JUDGE_PATH);
  });

  it('the figures move with the engine: a run whose short-pay was not refused reports no refusal code', () => {
    // judgePath reads the run; it does not echo constants. Removing the October contest from the
    // replay outcome must change the reported refusal, and a missing release must read 0.
    const r = replayDemo(DEMO_TEST_ANCHOR);
    const tampered = {
      ...r,
      steps: r.steps.map((s) =>
        s.step === '7a' ? { ...s, gate: { allowed: true, code: null, message: '', blockers: [] } } : s.step === '4' ? { ...s, releases: [] } : s,
      ),
    };
    const f = judgePath(tampered);
    expect(f.shortPayRefusedWith).toBeNull();
    expect(f.firstReleaseCents).toBe(0);
  });

  it('step 7c records the contest instant the adapter passes, not the placeholder', () => {
    const r = replayDemo(DEMO_TEST_ANCHOR);
    const l30 = r.steps.find((s) => s.step === '7c')!.november.lines.find((l) => l.lineNo === DEMO_FLAGGED.outOfScope.lineNo)!;
    expect(l30.contest).toEqual({ state: 'UPHELD', openedAt: '2026-12-01T13:00:00.000Z' });
    expect(l30.contest?.openedAt).not.toBe(CONTEST_OPENED_AT_UNSET);
  });
});

describe('npm run demo', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const runDemo = (...args: string[]) =>
    spawnSync(process.execPath, ['--import', 'tsx', 'scripts/demo.ts', ...args], { cwd: root, encoding: 'utf8', timeout: 60_000 });

  it('exits 0 and prints every judge-path figure with its architecture value', () => {
    const r = runDemo();
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    for (const figure of ['$86,400.00', '$77,280.00', '$4,800.00', '$2,400.00', '$1,440.00', '$480.00', '$4,320.00', '$81,600.00', 'BUYER_ARREARS']) {
      expect(r.stdout).toContain(figure);
    }
    expect(r.stdout).not.toContain('MISMATCH');
    expect(r.stdout).toContain('every judge-path figure matches the architecture');
    // One "matches the script" line per scripted step, and one "ok" per judge-path figure.
    expect(r.stdout.match(/matches the script/g)).toHaveLength(9);
    expect(r.stdout.match(/ ok$/gm)).toHaveLength(Object.keys(ARCHITECTURE_JUDGE_PATH).length);
  });

  it('exits 1 on an anchor that is not a calendar day', () => {
    const r = runDemo('2026-02-30');
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('demo failed');
  });
});
