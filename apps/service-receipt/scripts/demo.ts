// `npm run demo [-- YYYY-MM-DD]`: replays the judge-path event script (ARCHITECTURE.md
// section 1) on demoFixture(anchor) through the real engine, prints the receipt after each
// step and then the judge-path figures.
//
// It calls the same replay as the golden test (src/core/fixtures/replay.ts, DECISIONS.md
// INT-2). It exits 1 if any step's totals disagree with the event-script table, if any
// judge-path figure disagrees with the architecture, or if a step is refused; 0 otherwise.
import { DEMO_TEST_ANCHOR } from '../src/core/fixtures/demo';
import { EVENT_SCRIPT, JUDGE_PATH_EXPECTED, type JudgePathFigures } from '../src/core/fixtures/demoScript';
import { judgePath, replayDemo } from '../src/core/fixtures/replay';
import { formatCents } from '../src/core/money';
import { renderReceipt } from '../src/core/receipt';
import type { Cents } from '../src/core/types';

const money = (n: number): string => formatCents(n as Cents);

/** How each judge-path figure is printed: money in dollars, everything else as is. */
const FIGURES: readonly { key: keyof JudgePathFigures; label: string; money?: true }[] = [
  { key: 'lineCount', label: 'Step 3   lines on the November invoice' },
  { key: 'cleanLines', label: 'Step 3   clean lines' },
  { key: 'flaggedLineNos', label: 'Step 3   flagged lines' },
  { key: 'invoicedCents', label: 'Step 3   invoiced', money: true },
  { key: 'firstReleaseCents', label: 'Step 4   "Release undisputed" pays', money: true },
  { key: 'line17Cents', label: 'Step 5   line 17 (billed twice)', money: true },
  { key: 'line17LinksEarlierInvoiceLine', label: 'Step 5   line 17 links the October line' },
  { key: 'line34Cents', label: 'Step 6   line 34 (milestone)', money: true },
  { key: 'line34PayableAfterRecheck', label: 'Step 6   line 34 payable after three bugs close' },
  { key: 'shortPayRefusedWith', label: 'Step 7   short-pay refused with' },
  { key: 'shortPayAllowedAfterAnswer', label: 'Step 7   short-pay allowed once October is answered' },
  { key: 'line9FairPayItems', label: 'Step 7   Fair-Pay items shown for line 9' },
  { key: 'line9ConcededCents', label: 'Step 7   line 9 conceded, payable', money: true },
  { key: 'line30WonCents', label: 'Step 7   vendor wins line 30, payable', money: true },
  { key: 'line17CreditedCents', label: 'Step 7   short-pay credits line 17', money: true },
  { key: 'secondReleaseCents', label: 'Step 7   second "Release undisputed" pays', money: true },
  { key: 'paidCents', label: 'End      paid', money: true },
  { key: 'creditedCents', label: 'End      credited', money: true },
  { key: 'closeAllowed', label: 'End      "Close invoice" allowed' },
];

function show(v: unknown, asMoney: boolean): string {
  if (asMoney && typeof v === 'number') return money(v);
  if (Array.isArray(v)) return v.join(', ');
  return v === null ? 'none' : String(v);
}

function main(): number {
  const anchor = process.argv[2] ?? DEMO_TEST_ANCHOR;
  const out = (s = ''): void => {
    process.stdout.write(`${s}\n`);
  };

  const replay = replayDemo(anchor);
  const fx = replay.fixture;
  out(`Service Receipt demo: vendor ${fx.vendorName}, anchor ${anchor}`);
  out(`Invoice ${fx.november.header.invoiceNumber} (${fx.november.header.periodStart} to ${fx.november.header.periodEnd}); earlier invoice ${fx.october.header.invoiceNumber} (${fx.october.header.periodStart} to ${fx.october.header.periodEnd}) has one open contest.`);
  out(`Submit gate: ${replay.submitGate.allowed ? 'allowed' : `refused (${replay.submitGate.code})`}`);

  let mismatches = 0;
  for (const scripted of EVENT_SCRIPT) {
    const o = replay.steps.find((x) => x.step === scripted.step);
    if (!o) throw new Error(`the replay has no step ${scripted.step}`);
    const t = o.totals;
    const got = [t.releasedCents, t.heldCents, t.disputedCents, t.creditedCents];
    const want = [scripted.releasedCents, scripted.heldCents, scripted.disputedCents, scripted.creditedCents];
    const ok = got.every((v, i) => v === want[i]);
    if (!ok) mismatches += 1;
    const fmt = (xs: number[]): string => xs.map(money).join(' / ');
    out();
    out('='.repeat(100));
    out(`Step ${scripted.step}: ${scripted.events}`);
    out(`  ${o.note}`);
    out(`  released / held / disputed / credited: ${fmt(got)}  ${ok ? 'matches the script' : `MISMATCH, script says ${fmt(want)}`}`);
    out('='.repeat(100));
    out(renderReceipt(o.november, 'text') as string);
  }

  const figures = judgePath(replay);
  out();
  out('='.repeat(100));
  out('Judge path figures (ARCHITECTURE.md section 1), from the engine');
  out('='.repeat(100));
  for (const f of FIGURES) {
    const got = figures[f.key];
    const want = JUDGE_PATH_EXPECTED[f.key];
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (!ok) mismatches += 1;
    out(`  ${f.label.padEnd(56)} ${show(got, f.money === true).padStart(12)}  ${ok ? 'ok' : `MISMATCH, architecture says ${show(want, f.money === true)}`}`);
  }
  out();
  out(
    mismatches === 0
      ? 'All nine steps match the event script and every judge-path figure matches the architecture.'
      : `${mismatches} figure(s) do not match the architecture.`,
  );
  return mismatches === 0 ? 0 : 1;
}

try {
  process.exitCode = main();
} catch (err) {
  process.stderr.write(`demo failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exitCode = 1;
}
