// Golden harness: the replay lives in src/core/fixtures/replay.ts so that `npm run demo` and
// this test run the same code (DECISIONS.md INT-2). This file only re-exports it for the
// golden test; the test compares the outcome with its own normative copy of the script
// (test/golden/script.ts).
export {
  judgePath,
  replayDemo,
  toInvoiceLine,
  type ContestAnswer,
  type Replay,
  type ReplayOptions,
  type StepOutcome,
} from '../../src/core/fixtures/replay';
