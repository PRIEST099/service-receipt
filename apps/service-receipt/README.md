# Service Receipt

Checks every vendor invoice line against the work that vendor left in Jira. Clean lines are
released the same day; flagged lines go back to the vendor to contest or credit.

**Judges: start with [JUDGES.md](JUDGES.md)** (install, the five-minute path, what is under the hood).

The Forge app is live through M3 plus the Rovo agent "Checkweigher" and its MCP server: issue panel,
admin page with "Set up demo", Forge SQL, the `sr-gate` workflow validator and the match and seed queues.
Live evidence is in `M2-LIVE.md` and `M3-LIVE.md`. The build spec is `ARCHITECTURE.md`; decisions taken
while building are in `DECISIONS.md`. Deploy with `../../forge deploy -e development` (Forge CLI 16 on Node 24).

The sections below describe the pure core engine (`src/core`), which needs no Atlassian login.

## Run M1

Node 22.12 or later on an even major: `^22.12.0 || ^24.0.0 || >=26.0.0`, the range vitest 5
supports (tested on 26.8.2; `.nvmrc` says 24 because the Forge CLI needs it in M2+).

```sh
npm ci                 # dev dependencies only: typescript, vitest, @vitest/coverage-v8, fast-check, tsx
npm run typecheck      # tsc --noEmit, strict
npm test               # vitest run: core, rules, property, golden and trap tests
npm run test:coverage  # same, with v8 coverage of src/core
npm run ci             # typecheck, then test: what CI runs
npm run demo           # replays the judge-path event script, prints the receipt per step and the judge-path figures
```

## Layout

```
src/core/          pure engine: money, ids, csv, rules/, match, fairpay, lineMachine,
                   invoiceMachine, arrears, gates, release, totals, scorecard, receipt,
                   worklogInvoice, fixtures/{demo,demoScript,replay}.ts
src/ports.ts       interfaces for the M2 use cases (repo, Jira, clock, queue, lock)
test/core          unit tests per module (test/core/rules per rule)
test/property      fast-check properties (conservation, round trips, idempotence)
test/golden        the seven-step judge path against the event script, and the judge-path figures
test/traps         T01..T20 CSV traps with expected.json
test/adversarial   regression tests from the M1 review (DECISIONS.md REV-*)
test/ci            checks the CI workflow in ci/
scripts/demo.ts    the `npm run demo` CLI
```

Core rules: no `@forge/*` imports, no clock reads (`now` and `submittedAt` are passed in), no
randomness, no I/O. Money is integer cents (`Cents`), never floats.

## CI

`ci/service-receipt.yml` is a GitHub Actions workflow: `npm ci`, `npm run typecheck`, `npm test`
on Node 22.12.0, 24 and 26, with no Forge CLI and no secrets. GitHub reads workflows only from the
repo root, so install it by copying it unchanged to `.github/workflows/service-receipt.yml` there
(DECISIONS.md REV-13); `test/ci/ci.test.ts` checks its contents.
