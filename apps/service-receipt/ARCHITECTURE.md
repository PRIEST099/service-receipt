# Service Receipt: architecture (build spec v4)

Sources: `docs/platform/01..07` and `10-rejudge-vs-real-field.md` section 6. Where the platform notes say UNVERIFIED, section 9 names the fallback. Decisions here are final for implementation agents. Reviewed 2026-12-03 against the platform notes: section 10 lists what changed and what is still risky, and `docs/SHARED.md` specifies the plumbing this app implements the same way as The Advocate.

## 1. Product and judge path

- Service Receipt checks every vendor invoice line against the work that vendor left in Jira.
- Clean lines are released the same day; flagged lines go back to the vendor to contest or credit.
- Before any short-pay, a Fair-Pay check shows evidence for the vendor's side.
- Jira refuses "Close invoice", and refuses the buyer's short-pay while the buyer owes that vendor an answer.
- Every verdict is deterministic; the core path needs no LLM, Rovo, Teamwork Graph or relay.

**Agent name: Checkweigher** (a checkweighman verified the scale for both sides). No hits in the local field dossiers or in a Dec 3 web search of Marketplace and Codegeist; re-check the Devpost gallery before filming.

**Judge path.** Every figure comes from the golden fixture `demoInvoice34`, and JUDGES.md is generated from it. Flagged lines: 17 billed twice, 9 no footprint, 30 out of scope, 34 milestone.

1. Admin page, "Set up demo".
2. Submit the November invoice as vendor ("Vendor submits" in demo controls; the portal is the optional second route).
3. 34 lines colour: 30 clean, 4 flagged, $86,400 invoiced.
4. "Release undisputed": $77,280.
5. Line 17: $4,800, with a link to the October line.
6. Close three Sev-1 bugs; line 34 ($2,400) flips to payable.
7. "Approve short-pay": Jira refuses until the October contest is answered. Then line 9 is conceded after Fair-Pay ($1,440), the vendor wins line 30 ($480), short-pay credits line 17, and "Release undisputed" is pressed again. End: paid $81,600, credited $4,800, "Close invoice" allowed.

**Event script (normative).** `golden/demo34` replays exactly these events and JUDGES.md is generated from the same list. Figures are November-invoice totals in dollars.

| Step | Events | Released | Held | Disputed | Credited |
|---|---|---|---|---|---|
| 3 | `MATCHED` x34: 30 CLEAN, 4 FLAGGED | 0 | 86,400 | 9,120 | 0 |
| 4 | `RELEASE` | 77,280 | 9,120 | 9,120 | 0 |
| 6 | three bugs closed, `RECHECK`: line 34 CLEAN (payable, not yet paid) | 77,280 | 9,120 | 6,720 | 0 |
| 7a | `SHORT_PAY` refused with `BUYER_ARREARS`; buyer answers the October contest (`UPHOLD` or `REJECT`) | 77,280 | 9,120 | 6,720 | 0 |
| 7b | `CONCEDE` line 9 | 77,280 | 9,120 | 5,280 | 0 |
| 7c | `CONTEST` line 30 (simulated vendor), then `UPHOLD` | 77,280 | 9,120 | 4,800 | 0 |
| 7d | `SHORT_PAY`: line 17 SETTLED | 77,280 | 4,320 | 0 | 4,800 |
| 7e | `RELEASE` (lines 34, 9, 30) | 81,600 | 0 | 0 | 4,800 |
| 7f | `CLOSE` allowed | 81,600 | 0 | 0 | 4,800 |

**Period labels.** "November" and "October" are the labels for the test anchor date 2026-11-30. On a live site the period is rolling (section 7), so `fixtures/demo.ts` exports `demoFixture(anchor: IsoDate)`, and the UI and JUDGES.md name the two invoices by invoice number and print the real dates. Seeded project and request keys are read from `setup`, never assumed.

## 2. Repo layout

```
apps/service-receipt/
  package.json  tsconfig.json  vitest.config.ts  .nvmrc (24)
  manifest/base.yml  manifest/overlays/{graph,rovo,agent,llm}.yml  manifest/apps.json (app id per variant)
  scripts/build-manifest.ts -> manifest.yml + src/generated/variant.ts   scripts/check-manifest.ts (offline)
  src/core/            PURE: no @forge/*, no Date.now(), no I/O (node:crypto allowed)
    types.ts money.ts ids.ts csv.ts match.ts fairpay.ts lineMachine.ts invoiceMachine.ts
    arrears.ts gates.ts release.ts scorecard.ts receipt.ts worklogInvoice.ts
    rules/{billedTwice,notOnRoster,rateDrift,outOfScope,capOverrun,lateEvidence,
           acceptanceNotMet,acceptedBeforePeriod,noFootprint,index}.ts
    fixtures/demo.ts   SOW, cast, 34 lines, October invoice (used by seeder AND tests)
  src/index.ts         re-exports every handler; manifest handlers are index.<name>
  src/ports.ts         interfaces for repo, Jira, clock, queue, lock (no @forge/* import)
  src/usecases/{ingestInvoice,runMatch,applyLineEvent,applyGate,recheck}.ts   core + ports only; the only writers
  src/db/{migrations,repo}.ts          Forge SQL
  src/jira/{client,evidence,workflow,properties}.ts
  src/resolvers/{panel,portal,admin,record}.ts
  src/validators/gate.ts
  src/consumers/{matchWorker,seedWorker,migrate}.ts
  src/triggers/{installed,issueCreated,attachment,issueUpdated}.ts
  src/seed/{plan,steps,cleanup,preflight}.ts
  src/optional/{graph,actions,llm}.ts  src/capabilities.ts
  src/frontend/{panel,portalCreate,portalDetail,record,admin}.jsx  components/*.jsx
  relay/               Cloudflare Worker for rovo:agentConnector (full variant only)
  test/{core,property,traps,golden,usecases,adapters,manifest,relay}/   traps/T01..T20.csv + expected.json
  test/live/           needs a site and a login; never part of `npm test`
  JUDGES.md PRIVACY.md README.md
```

UI is **UI Kit** (`render: native`, `@forge/react` 12.6.0) on every surface, as note 07 recommends. Two production apps are built from one source: **core** (site-admin install, zero egress) and **full** (core plus the optional overlays, each of which can be dropped on its own). `build-manifest.ts` writes `manifest.yml` and `src/generated/variant.ts` together, and `capabilities.ts` reads that constant; a Forge variable can be forgotten on one environment and would silently turn the full app into core. `npm run deploy:core` and `deploy:full` build, check that `app.id` matches the variant in `manifest/apps.json`, then deploy.

## 3. Core engine

```ts
type Cents = number & { __b: 'cents' };          // integer
type IsoDate = string;       // 'YYYY-MM-DD', a UTC calendar day, inclusive at both ends of a period
type IsoInstant = string;    // RFC 3339 UTC with 'Z', millisecond precision
type RuleId =
 'BILLED_TWICE'|'NOT_ON_ROSTER'|'RATE_DRIFT'|'OUT_OF_SCOPE'|'CAP_OVERRUN'|
 'LATE_EVIDENCE'|'ACCEPTANCE_NOT_MET'|'ACCEPTED_BEFORE_PERIOD'|'NO_FOOTPRINT';
type VerdictStatus = 'SUPPORTED'|'PARTIAL'|'UNSUPPORTED';

interface InvoiceHeader { invoiceId: string; vendorId: string; invoiceNumber: string; periodStart: IsoDate; periodEnd: IsoDate; submittedAt: IsoInstant }
interface InvoiceLine { id: string; lineNo: number; kind: 'TM'|'MILESTONE'; personKey?: string; role?: string;
  ticketKey?: string; milestoneId?: string; minutes?: number; rateCents?: Cents; invoicedCents: Cents; description: string }
interface Sow { id: string; capCents: Cents; graceDays: number; scope: { projects: string[]; epics: string[] };
  rates: Record<string, Cents>; roster: RosterEntry[]; milestones: Milestone[] }
interface Milestone { id: string; feeCents: Cents; jql: string; comparator: '<='|'>='|'='; threshold: number }
interface LedgerEntry { invoiceId: string; lineId: string; ticketKey?: string; personKey?: string; milestoneId?: string;
  periodStart: IsoDate; periodEnd: IsoDate; paidCents: Cents }
interface TicketEvidence { key: string; exists: boolean; projectKey: string; epicKey?: string; resolvedAt?: IsoInstant;
  reopenedInPeriod: boolean; footprints: Footprint[]; worklogs: { personKey: string; minutes: number; started: IsoInstant; created: IsoInstant }[] }
interface EvidenceRef { type: 'ticket'|'worklog'|'ledgerLine'|'sow'|'jqlCount'|'pr'|'comment'|'page'; ref: string; label: string }
interface Verdict { rule: RuleId; status: VerdictStatus; atIssueCents: Cents; message: string; evidence: EvidenceRef[] }
interface RuleContext { invoice: InvoiceHeader; sow: Sow; ledger: LedgerEntry[]; tickets: Record<string, TicketEvidence>;
  counts: Record<string, number|null>; priorLines: InvoiceLine[]; enabled: ReadonlySet<RuleId> }
type Rule = (line: InvoiceLine, ctx: RuleContext) => Verdict | null;   // null = not applicable
interface RosterEntry { personKey: string; role: string; accountId?: string; activeFrom: IsoDate; activeTo?: IsoDate }
interface Footprint { personKey: string; kind: 'assignee'|'comment'|'transition'|'worklog'; at: IsoInstant }
interface FairPayItem { id: string; kind: FairPayKind; source: 'graph'|'jira'; summary: string; evidence: EvidenceRef[];
  state: 'OPEN'|'DISMISSED'|'CONCEDED' }
type LineState = 'PENDING'|'CLEAN'|'FLAGGED'|'CONTESTED'|'REJECTED'|'SETTLED';
interface LineRecord extends InvoiceLine { state: LineState; releasedCents: Cents; heldCents: Cents; disputedCents: Cents;
  creditedCents: Cents; verdicts: Verdict[]; fairPay: FairPayItem[]; contest?: { state: 'OPEN'|'UPHELD'|'REJECTED'; openedAt: IsoInstant } }
interface InvoiceSnapshot { header: InvoiceHeader; state: InvoiceState; lines: LineRecord[] }
type LineEvent = { type: 'MATCHED'|'RECHECK'; result: LineResult } | { type: 'DISMISS_FAIR_PAY'; itemId: string }
  | { type: 'RELEASE'|'CONCEDE'|'CONTEST'|'UPHOLD'|'REJECT'|'ACCEPT_CREDIT' } | { type: 'SHORT_PAY'; gate: GateDecision };
type SkipReason = 'EMPTY'|'COLUMNS'|'HOURS'|'RATE'|'AMOUNT'|'TICKET_KEY'|'NEGATIVE'|'FORMULA'|'DUPLICATE'|'OVER_LIMIT';

// Added in review: every type the signatures below name.
type InvoiceState = 'DRAFT'|'BLOCKED_ARREARS'|'RECEIVED'|'MATCHING'|'MATCH_FAILED'|'IN_REVIEW'|'CLOSED';
type FairPayKind = 'REVIEWED_LINKED_PR'|'COMMENTED_ON_SIBLING'|'MENTIONED_ON_TICKET'|'REOPENED_IN_PERIOD'|'LINKED_PAGE';
interface LineResult { lineId: string; status: VerdictStatus; disputedCents: Cents; verdicts: Verdict[] }   // SUPPORTED = clean
interface OpenItem { invoiceId: string; invoiceNumber: string; periodEnd: IsoDate; lineId: string; lineNo: number;
  contestId?: string; since: IsoInstant }
interface ArrearsState { vendorOwes: OpenItem[]; buyerOwes: OpenItem[] }
type GateCode = 'VENDOR_ARREARS'|'BUYER_ARREARS'|'OPEN_EXCEPTIONS'|'OPEN_FAIR_PAY'|'OPEN_CONTEST'|'MATCH_RUNNING'|'NOT_READY';
interface GateDecision { allowed: boolean; code: GateCode|null; message: string; blockers: OpenItem[] }
interface Refusal { code: 'ILLEGAL_TRANSITION'|'GATE_REFUSED'|'NOTHING_TO_RELEASE'|'UNKNOWN_ITEM'; message: string; gate?: GateDecision }
interface Release { id: string; invoiceId: string; seq: number; releasedCents: Cents; lineIds: string[]; at: IsoInstant }
interface ImportWarning { row?: number; code: 'HEADER_MISMATCH'|'MIXED_HEADER'|'ROWS_SKIPPED'; message: string }
interface CounterEvidenceInput { tickets: Record<string, TicketEvidence>; siblings: Record<string, string[]>;   // ticket -> same-epic keys
  graph?: { prReviewers: Record<string, string[]>; comments: Record<string, Footprint[]> } }                   // keyed by ticket
interface Period { start: IsoDate; end: IsoDate }
interface RealWorklog { ticketKey: string; personKey: string; role: string; minutes: number; started: IsoInstant }
```

| Rule | Fires when | Status, amount at issue |
|---|---|---|
| `billedTwice` | a ledger row from a different invoice, or an earlier line of this invoice (lower `lineNo`), has the same person+ticket with an overlapping period, or the same milestone. Ledger rows carrying this `invoiceId` are ignored, so a re-import never flags itself | UNSUPPORTED, full |
| `notOnRoster` | person not active on the roster in the period | UNSUPPORTED, full |
| `rateDrift` | billed rate above the card rate for the role | PARTIAL, `invoiced - mulRate(minutes, card)` |
| `outOfScope` | ticket missing, or project/epic outside SOW scope | UNSUPPORTED, full |
| `capOverrun` | ledger total + prior lines + this line exceeds the cap | PARTIAL excess on the crossing line, UNSUPPORTED after |
| `lateEvidence` | a backing worklog (same person and ticket, `started` inside the period) has `created` later than `min(submittedAt, end of day of periodEnd + graceDays)` | PARTIAL, `mulRate(late minutes, billed rate)` capped at invoiced |
| `acceptanceNotMet` | `counts[milestoneId]` fails the comparator, or is `null` (JQL error, or more than 1,000 matches) | PARTIAL, full fee |
| `acceptedBeforePeriod` | resolved before period, not reopened (off unless `realSiteRules`) | UNSUPPORTED, full |
| `noFootprint` | no assignee, comment, transition or worklog by the person | PARTIAL only, full, "ask the vendor" |

```ts
// money.ts
mulRate(minutes: number, rateCentsPerHour: Cents): Cents   // round half up: floor((minutes * rate + 30) / 60), integers only
// ids.ts: sha256(vendor|invoiceNumber|kind|person|ticket|milestone|occurrence) first 20 hex
stableLineId(h: InvoiceHeader, l: Omit<InvoiceLine,'id'>, occurrence: number): string
invoiceId(vendorId: string, invoiceNumber: string): string   // sha256(vendor|number) first 20 hex; number trimmed and upper-cased
// csv.ts: template columns invoice_number,vendor,period_start,period_end,line_no,kind,person,role,ticket,hours,rate,amount,milestone,description
parseInvoiceCsv(text: string, opts: { maxLines: 200; maxBytes: 262144; vendorId: string; submittedAt: IsoInstant }):
  { header: InvoiceHeader|null; lines: InvoiceLine[];   // vendorId and submittedAt come from the adapter, never from the file
  skipped: { row: number; reason: SkipReason; raw: string }[]; warnings: ImportWarning[] }
// match.ts
matchInvoice(lines: InvoiceLine[], ctx: Omit<RuleContext,'priorLines'>): LineResult[]
  // LineResult { lineId; status: worst verdict; disputedCents = min(invoiced, sum atIssue); verdicts }
// fairpay.ts: kinds REVIEWED_LINKED_PR | COMMENTED_ON_SIBLING | MENTIONED_ON_TICKET | REOPENED_IN_PERIOD | LINKED_PAGE
findCounterEvidence(line: InvoiceLine, verdicts: Verdict[], ev: CounterEvidenceInput): FairPayItem[]
  // FairPayItem.id = sha256(lineId|kind|first evidence ref): the same evidence found by graph and by Jira is one item
// lineMachine.ts
applyLineEvent(line: LineRecord, ev: LineEvent): { ok: true; line: LineRecord } | { ok: false; refusal: Refusal }
// arrears.ts, gates.ts
computeArrears(vendorId: string, invoices: InvoiceSnapshot[]): { vendorOwes: OpenItem[]; buyerOwes: OpenItem[] }
evaluateGate(gate: 'SUBMIT'|'RELEASE'|'SHORT_PAY'|'CLOSE', snap: InvoiceSnapshot, arrears: ArrearsState): GateDecision
  // GateDecision { allowed; code: 'VENDOR_ARREARS'|'BUYER_ARREARS'|'OPEN_EXCEPTIONS'|'OPEN_FAIR_PAY'|'OPEN_CONTEST'|'MATCH_RUNNING'|'NOT_READY'|null; message; blockers }
// release.ts
releaseUndisputed(snap: InvoiceSnapshot, seq: number, now: IsoInstant): { lines: LineRecord[]; release: Release; ledger: LedgerEntry[] }
  // Release.id = sha256(invoiceId|seq); seq is the count of earlier releases on the invoice
toErpCsv(release: Release, snap: InvoiceSnapshot): string
scorecard(invoices: InvoiceSnapshot[]): { vendorCleanLineRate: number; buyerOverturnRate: number }
renderReceipt(snap: InvoiceSnapshot, as: 'markdown'|'adf'|'text'): string | object
invoiceFromWorklogs(worklogs: RealWorklog[], rates: Record<string, Cents>, period: Period): string  // CSV
```

**Line invariants:** `released + held + credited = invoiced` and `0 <= disputed <= held`, in integer cents. Actor and time are recorded by the adapter in `audit_events`.

**Definitions the signatures rely on (added in review; change the fixture and this list together).**
- **Time.** Everything is UTC. A period is two inclusive calendar days; "end of day" is 23:59:59.999Z. Core never reads a clock: `submittedAt` and `now` are passed in by the adapter.
- **CSV values.** Hours are a decimal with at most two places and become minutes once, by round half up on the decimal string (no floats). Money cells may carry `$` and thousands commas, with at most two decimals. Ticket keys are upper-cased before matching. Decimal commas and semicolon delimiters are not guessed: the file fails with `HEADER_MISMATCH`.
- **Skip reasons.** `EMPTY`: no non-blank cell. `COLUMNS`: wrong cell count, or a cell the line kind requires is blank. `HOURS`, `RATE`, `AMOUNT`: the cell does not parse; `AMOUNT` also when a T&M amount differs from `mulRate(minutes, rate)`. `NEGATIVE`: a numeric cell is below zero (credit notes are out of scope). `TICKET_KEY`: not a Jira key. `FORMULA`: a text cell starts with `=`, `+`, `-` or `@`. `DUPLICATE`: the `line_no` was already seen in this file (identical content under a different `line_no` is kept; that is `billedTwice`'s job). `OVER_LIMIT`: the 201st data row and later. A file with skipped rows is still ingested, and both sides see the skipped rows.
- **Line result.** `status` is the worst verdict status, `SUPPORTED` when no rule objects. A line is FLAGGED when it is not `SUPPORTED`. `disputedCents = min(invoiced, sum of atIssueCents over verdicts that are not SUPPORTED)`.
- **Arrears.** `vendorOwes`: FLAGGED lines on this vendor's other invoices that were submitted no later than the submitted invoice (ordered by the adapter's `submittedAt`, never by the vendor-written period; M1 review, DECISIONS.md REV-3). `buyerOwes`: lines with an OPEN contest on any other invoice of this vendor (REV-4). A REJECTED or SETTLED line is nobody's arrears. `computeArrears` returns `ArrearsState` for all invoices; `evaluateGate` applies the submission-order filter.
- **Counts.** `counts` is keyed by `milestoneId`; `null` means "could not be counted" and never passes.

**Line state machine:**

| Event (actor) | From -> To | Money |
|---|---|---|
| `MATCHED` | PENDING -> CLEAN or FLAGGED | held = invoiced, disputed = min(held, at issue) |
| `RELEASE` (buyer) | any with held > disputed; SETTLED if held reaches 0, except that a line with an OPEN contest stays CONTESTED (REV-1) | released += held - disputed |
| `RECHECK` | FLAGGED, CONTESTED, REJECTED -> CLEAN when the line now passes (an open contest closes as UPHELD); otherwise the state stays | disputed = min(held, at issue) |
| `DISMISS_FAIR_PAY(item)` (buyer) | FLAGGED, REJECTED | none |
| `CONCEDE` (buyer) | FLAGGED, CONTESTED, REJECTED -> CLEAN (an open contest closes as UPHELD; open Fair-Pay items become CONCEDED) | disputed = 0 |
| `CONTEST` (vendor) | FLAGGED -> CONTESTED | none |
| `UPHOLD` / `REJECT` (buyer) | CONTESTED -> CLEAN / REJECTED | uphold: disputed = 0 |
| `ACCEPT_CREDIT` (vendor) | FLAGGED, REJECTED -> SETTLED if held reaches 0, else CLEAN | credited += disputed, held -= disputed, disputed = 0 |
| `SHORT_PAY` (buyer) | FLAGGED, REJECTED -> SETTLED if held reaches 0, else CLEAN; guard: `gate.allowed` | credited += disputed, held -= disputed, disputed = 0 |

CLEAN with `held > 0` means payable: the money moves only on the next `RELEASE`, which can be pressed any number of times. The original table credited money without taking it out of `held`, which broke the line invariant; the two credit rows above now move it. A verdict found by `RECHECK` after the money was released is recorded but moves nothing (clawback is out of scope).

**Invoice states** (`invoiceMachine.ts`): `DRAFT -> BLOCKED_ARREARS | RECEIVED -> MATCHING -> IN_REVIEW -> CLOSED`; `BLOCKED_ARREARS -> RECEIVED` once the vendor answers; `MATCH_FAILED -> MATCHING` on retry.

**Gates.** SUBMIT refuses on `vendorOwes` (unanswered flagged lines on an invoice submitted earlier). SHORT_PAY refuses on `buyerOwes` (open contest on any other invoice of the vendor), an open Fair-Pay item, or an open contest on this invoice. CLOSE refuses unless every line is SETTLED and `buyerOwes` is empty. RELEASE is always allowed after matching. Messages address the decision ("Short-pay is on hold: the October contest on line 12 has no answer"), never a person. Unknown state fails closed (`NOT_READY`).

**Gate modes.** `native` (validator attached): Jira refuses the transition. `panel-only` (attach failed or was declined): the panel buttons refuse, but Jira's own transition is not blocked. In that mode `on-issue-updated` records `GATE_BYPASSED` in `audit_events` when a gated status is reached without a passing gate, the panel shows it, and Preflight and JUDGES.md name the active mode. Panel-only mode is never described as "Jira refuses".

**Test matrix** (vitest + fast-check, target 180+, runs with no Atlassian login):

| File | Named cases |
|---|---|
| `core/money` | half-up rounding, zero minutes, 2^53 guard |
| `core/csv` | BOM, CRLF, quoted commas, formula-injection cell, bad hours, negative amount, 201st line, duplicate row, header mismatch; every skip has a reason |
| `core/rules/*` | per rule: fires, does not fire, boundary, missing data, disabled, evidence refs (9 x 6) |
| `core/match` | worst status wins, disputed capped at invoiced, no-footprint never UNSUPPORTED |
| `core/fairpay` | each kind found, none found, graph and Jira sources deduplicated |
| `core/lineMachine` | every legal transition; every illegal one refused |
| `core/gates`, `arrears` | each refusal code; buyer arrears clears on answer |
| `core/release` | release totals, ERP CSV sums, ledger rows written once |
| `golden/demo34` | every JUDGES.md figure at each of the seven steps |
| `property/*` | conservation per line and invoice under random event sequences; no negative bucket; re-import idempotent (same ids, no new ledger rows); line shuffle changes only cap verdicts; SETTLED is absorbing; CLOSE allowed implies held = 0; ERP total = released; parse(serialize(x)) = x |
| `traps/T01..T20` | same ticket, two people; adjacent periods; partial period overlap; rate equal to card; role typo; reopened old ticket; milestone at threshold; cap exactly reached; worklog created in the submit second; grace-day edge; zero-hour line; unknown ticket; lowercase key; duplicate inside one invoice; negative line; two milestones on one JQL; roster start after period; 200 lines; currency symbol; resubmission after credit |
| `adapters/*` | repo round-trip on a SQL fake; validator returns `{result,errorMessage}` on throw, on missing schema and on an unmapped status id; seed plan idempotent and resumable from every step; workflow patch on a recorded workflow JSON (adds statuses, transitions and the rule once; applying it twice changes nothing; status objects carry only the five writable fields). `@forge/*` is aliased to stubs in `vitest.config.ts`, so none of this needs a login |
| `core/ids`, `core/invoiceMachine` (added) | ids stable across runs, key case and whitespace; `occurrence` separates identical rows; every legal invoice transition, every illegal one refused, `MATCH_FAILED` retry, `BLOCKED_ARREARS` released when the vendor answers |
| `core/receipt`, `scorecard`, `worklogInvoice` (added) | three render formats agree on totals; `summaryMd` stays under 8,000 characters for 200 lines; scorecard with zero invoices; `parseInvoiceCsv(invoiceFromWorklogs(x))` matches clean; ERP CSV escapes cells starting with `=`, `+`, `-`, `@` |
| `core/csv`, `core/rules` (added) | semicolon delimiter and decimal comma refused, not guessed; over `maxBytes`; hours with three decimals; rows with a different invoice number or period; period boundaries at 00:00:00.000Z and 23:59:59.999Z; `billedTwice` ignores ledger rows of the same invoice; `lateEvidence` with `submittedAt` before and after the grace cutoff; credit on a partly disputed line leaves the rest payable |
| `usecases/*` (in-memory ports, added) | the judge path end to end from the event script; the same queue event delivered twice; match worker stopped after N lines resumes; release interrupted between the line update and the ledger write is finished by the next call; two actors releasing at once; validator passes, then the trigger's re-check refuses; portal caller who is not the reporter, anonymous caller, draft owned by another account; the app's own transition arriving as an event |
| `manifest/*` (added) | core output has no graph, Rovo, remote or `llm` module and none of their scopes; function, endpoint and remote keys at most 23 characters; agent and MCP names at most 30; action descriptions at most 255 and at most 10 inputs; output passes the `@forge/manifest` validator offline |
| `relay/*` (added) | FIT with wrong audience, wrong issuer, expired; tampered task id; `GetTask` for an unknown id returns `-32001`; `CancelTask`; comment posted once across repeated `GetTask`; a task older than 10 minutes completes with a link |

## 4. Data model

Forge SQL (TiDB): no foreign keys, no transactions, one statement per call. One `migrationRunner.enqueue('vNNN_<table>', 'CREATE TABLE IF NOT EXISTS ...')` per table, indexes inline (25 DDL per minute). Shorthand below: ids `VARCHAR(40)`; `*_cents` `BIGINT`; `*_at` `DATETIME(3)` UTC; names `VARCHAR(120)`; NOT NULL unless marked.

```sql
vendors(id PK, name VARCHAR(120), demo TINYINT, created_at)
vendor_contacts(vendor_id, account_id VARCHAR(128), PK(vendor_id, account_id))
sows(id PK, vendor_id, name, cap_cents, grace_days INT, scope_json TEXT, active_from DATE, active_to DATE NULL)
sow_rates(sow_id, role VARCHAR(60), rate_cents, PK(sow_id, role))
sow_roster(sow_id, person_key VARCHAR(80), display_name, role, account_id NULL, active_from DATE, active_to DATE NULL, PK(sow_id, person_key))
sow_milestones(id PK, sow_id, name, fee_cents, jql TEXT, comparator VARCHAR(2), threshold INT)
invoices(id PK, vendor_id, sow_id, invoice_number VARCHAR(60), issue_key VARCHAR(30) NULL, period_start DATE, period_end DATE,
  state VARCHAR(20), source VARCHAR(12), csv_sha256 CHAR(64), submitted_at NULL, matched_at NULL, closed_at NULL,
  match_seq INT, lines_total INT, lines_done INT, created_by VARCHAR(128) NULL, recheck_at NULL, demo TINYINT,
  UNIQUE(vendor_id, invoice_number), INDEX(issue_key))
invoice_sources(invoice_id PK, csv MEDIUMTEXT, skipped_json TEXT)
invoice_lines(id PK, invoice_id, line_no INT, kind VARCHAR(10), person_key NULL, role NULL, ticket_key NULL, milestone_id NULL,
  minutes INT NULL, rate_cents NULL, invoiced_cents, released_cents, held_cents, disputed_cents, credited_cents,
  state VARCHAR(12), description VARCHAR(255), INDEX(invoice_id, line_no), INDEX(ticket_key))
line_verdicts(line_id, rule VARCHAR(24), status VARCHAR(12), at_issue_cents, message VARCHAR(400), evidence_json TEXT, match_seq INT, PK(line_id, rule))
ledger(id PK /* sha(line_id|release_id) */, vendor_id, invoice_id, line_id, ticket_key NULL, person_key NULL, milestone_id NULL,
  period_start DATE, period_end DATE, minutes INT NULL, paid_cents, paid_at, INDEX(vendor_id, ticket_key, person_key))
fair_pay_items(id PK, line_id, kind VARCHAR(24), source VARCHAR(8), summary VARCHAR(400), evidence_json TEXT, state VARCHAR(10), decided_by NULL, decided_at NULL, INDEX(line_id))
contests(id PK, line_id, invoice_id, vendor_id, state VARCHAR(10), vendor_note TEXT, evidence_json TEXT, opened_at, answered_at NULL, answered_by NULL, INDEX(vendor_id, state))
arrears(id PK, vendor_id, side VARCHAR(6), invoice_id, line_id, contest_id NULL, opened_at, cleared_at NULL, INDEX(vendor_id, side, cleared_at))
releases(id PK, invoice_id, seq INT, kind VARCHAR(12), state VARCHAR(8) /* PENDING, DONE */, released_cents, line_count INT,
  actor VARCHAR(128), created_at, UNIQUE(invoice_id, seq))
export_batches(id PK, release_id, invoice_id, csv MEDIUMTEXT, sha256 CHAR(64), created_at)
audit_events(id PK, at, actor VARCHAR(128), actor_type VARCHAR(10), invoice_id NULL, line_id NULL, event VARCHAR(40), detail_json TEXT, INDEX(invoice_id, at))
seed_objects(kind VARCHAR(20), ref VARCHAR(80), payload MEDIUMTEXT NULL /* workflow snapshot before patching */, created_at, PK(kind, ref))
graph_objects(external_id PK, invoice_id, usn BIGINT, index_status VARCHAR(20), checked_at NULL)
```

Writes are idempotent upserts keyed by stable ids. The match worker writes verdicts, then advances `lines_done`, so a retry resumes. `arrears` is a projection rebuilt from `computeArrears` after every line event.

**Write order without transactions (added in review).** A line's state and its money columns live in one row and change in one `UPDATE ... WHERE id = ? AND state = ? AND held_cents = ?`, with the old values as the guard. The `audit_events` row is written first with a deterministic id (`sha256(lineId|event|match_seq or release seq)`, first 40 hex), then the line row, then the projections (`ledger`, `arrears`, `sr-receipt`). A release inserts its `releases` row as `PENDING`, updates the lines, inserts the ledger rows (deterministic ids, so repeats are no-ops) and then marks the row `DONE`; any later call for that invoice, and the hourly guard, finish a `PENDING` release before doing anything else. Every writing use case holds the KVS lock `lock:invoice:{id}` and answers "busy, try again" when it is taken. Whether a Forge SQL `UPDATE` reports affected rows is not in the platform notes, so the lock is what the design relies on.

- **KVS** (`storage:app`): `settings` (demo mode, `realSiteRules`, LLM and relay toggles), `setup` (project ids and keys, status ids, validator rule state, gate mode, request type id), `graph:connectionId`, `migration:status`, `lock:invoice:{id}` (`keyPolicy: FAIL_IF_EXISTS`; the value holds `expiresAt` and is checked on read because expired KVS entries can linger for up to 48 h; released in `finally`).
- **Issue entity property `sr-receipt`** on the invoice request: `{ state, invoicedCents, disputedCents, heldLines, summaryMd, updatedAt }` (`summaryMd` is capped at 8,000 characters: totals plus the first 20 flagged lines; a property holds at most 32,768 characters), indexed by `jira:entityProperty` as `srState`, `srDisputedCents`, `srHeldLines`. The request-create property (key = app UUID) carries `{ draftId }`. A draft is an `invoices` row in state `DRAFT` with `issue_key` NULL and `created_by` set to the resolver's `context.accountId`; `on-issue-created` binds it only when the request's reporter is that account. App pages read SQL, never JQL. Any user who can edit the issue can overwrite an issue property by REST, so no gate or money decision reads it.

## 5. Manifest plan

`app.runtime.name: nodejs24.x`, `licensing.enabled: false`, distribution "Sharing". Omit `app.rovo` until `forge lint` accepts it. Every module carries its required props (`title` on panels and pages, `icon` on `jira:issuePanel`, both `icons` on `graph:connector`). `scripts/check-manifest.ts` runs the `@forge/manifest` validator offline, because `forge lint` needs a login and a registered app id.

| Module | Key | Function (handler) | Variant |
|---|---|---|---|
| `sql` | `main` | none | core |
| `jira:issuePanel` | `sr-panel` | `res-panel` (`resolvers/panel`) | core |
| `jira:projectPage` | `sr-record` | `res-record` | core |
| `jira:adminPage` | `sr-admin` | `res-admin` | core |
| `jira:workflowValidator` | `sr-gate` | `gate` (`index.gate`, from `validators/gate.ts`), `projectTypes` both | core |
| `jira:entityProperty` | `sr-receipt-index` | none | core |
| `jiraServiceManagement:portalRequestCreatePropertyPanel` | `sr-portal-create` | `res-portal`, `unlicensedAccess: [customer, unlicensed]` | core, OPTIONAL at runtime |
| `jiraServiceManagement:portalRequestDetail` | `sr-portal-detail` | `res-portal`, same access, `title` required | core, OPTIONAL at runtime |
| `consumer` x3 | queues `match-q`, `seed-q`, `migrate-q` | `match-worker`, `seed-worker`, `migrate`, each 900 s; event bodies carry ids only (100 KB per event at this timeout) | core |
| `trigger` | `on-installed` (`avi:forge:installed:app`, `avi:forge:upgraded:app`), `on-issue-created` (`avi:jira:created:issue`), `on-attachment` (`avi:jira:created:attachment`), `on-issue-updated` (`avi:jira:updated:issue`) | same-named handlers, 25 s each, so they only queue or do one short write | core |
| `scheduledTrigger` | `hourly` | `migrate-guard` (re-queues migration) | core |
| `graph:connector` | `sr-receipts` (`atlassian:document`) | `graph-conn` | full (`graph` overlay), OPTIONAL |
| `action` x4 | `get-receipt`, `billed-for`, `vendor-scorecard` (GET), `run-match` (TRIGGER) | `optional/actions.*` | full, OPTIONAL |
| `rovo:agent` | `checkweigher-qa` | actions above | full (`rovo` overlay, with the actions and MCP), OPTIONAL |
| `rovo:mcp` | `sr-mcp` | three GET actions | full, OPTIONAL |
| `rovo:agentConnector` + `endpoint` + `remotes` | `checkweigher`, `a2a-json-rpc`, `agent-remote` | none (relay) | full (`agent` overlay), OPTIONAL |
| `llm` | `llm` (`claude`) | `optional/llm`: vendor-note phrasing, ticket-key suggestions; model from `list()`, no `temperature` or `top_p` | full (`llm` overlay), OPTIONAL, off by default |

**Scopes, core:** `read:jira-work`, `write:jira-work`, `read:jira-user`, `manage:jira-configuration`, `manage:jira-project`, `read:servicedesk-request`, `write:servicedesk-request`, `storage:app`. **Full adds:** `write:object:jira`, `read:object:jira`, `delete:object:jira`, `read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:pull-request:external`, `read:graph:user:atlassian` (authors and reviewers are a hop, and a missing hop scope returns empty rows without an error), `read:app-system-token`, `read:app-user-token`.

Graph scopes need an org admin at install, so they exist only in the full variant.

**Flows.**
- **Ingest:** portal create panel (paste CSV, preview, `view.submit` of `draftId`), native CSV attachment, panel paste, or demo controls. All call `ingestInvoice(issueKey, csv, source)`, which evaluates SUBMIT, stores the source and pushes `{ body: { invoiceId } }` to `match-q`. The vendor is never taken from the file: it is the `vendor_contacts` entry of the request's reporter, and the `vendor` column is only cross-checked (mismatch is `HEADER_MISMATCH`). Pasted text is limited to 256 KB before `invoke` (the bridge limit is 500 KB), and larger attachments are refused by size before download. Re-ingest with the same `csv_sha256` is a no-op; a different file for the same invoice number replaces the lines only while nothing has been released, contested or credited, and is refused with a message otherwise. An invoice refused by SUBMIT is stored as `BLOCKED_ARREARS` and is queued automatically once `arrears` shows the vendor owes nothing.
- **Match worker:** `jira/evidence.ts` builds `RuleContext` `asApp` (JQL search, worklogs, bulk changelog, one count per milestone; attachment download retries with `?redirect=false`); then `matchInvoice`, upserts, `sr-receipt`. `POST /rest/api/3/search/jql` returns no total, so a milestone count pages keys with `nextPageToken` up to 1,000 issues and is `null` beyond that or on a JQL error. Jira-sourced Fair-Pay items are computed here, for flagged lines only, so the SHORT_PAY gate never depends on someone having opened a modal.
- **Gate:** setup adds statuses `In review`, `Short-pay approved` and `Invoice closed`, each reached by a global transition, with the validator on the last two. It maps `transition.to.id` to SHORT_PAY or CLOSE using the status ids in KVS `setup`, reads nothing else but SQL, and always returns `{result, errorMessage}` from inside try/catch. It also allows when that gate action is already recorded for the invoice, so a repeat is harmless. One use case, `applyGate(invoiceId, gate, actor)`, re-evaluates the gate, applies the line events and writes the audit rows; it is idempotent. Native transition: the validator (read-only) passes, then `on-issue-updated` reads the request's current status with one `GET /rest/api/3/issue/{id}?fields=status` and calls `applyGate`; it does not rely on a changelog inside the event payload, which the platform notes do not document. If that re-check refuses because something changed in between, nothing moves, `sr-receipt.state` becomes `OUT_OF_SYNC`, and the panel says why and offers "Move back to In review". Panel buttons call `applyGate` first and then move the request `asApp` when the statuses exist; that transition comes back as an event and is a no-op.
- **Validator attach:** `jira/workflow.ts` takes the rule ARI from `capabilities.forgeRules` (never hardcoded), uses `ruleKey: forge:expression-validator`, sends the whole workflow back and retries on 409. Before writing it saves the workflow it read in `seed_objects.payload`, strips each status to `id, name, statusCategory, statusReference, description`, calls `/workflows/update/validation`, and skips the write when its own rule ARI is already on the transition. If the workflow is used by projects other than the invoice project, it stops and asks the admin to confirm the list.
- **Resolver authorisation:** resolvers trust only `context` (`accountId`, `accountType`, `extension`), never an id from the payload. Portal: the request key comes from `context.extension.request.key`; the caller must be its reporter or a participant (checked `asApp`) and a contact of the invoice's vendor; `accountType: anonymous` is refused. The create panel renders nothing unless `extension.portal.id` and `extension.request.typeId` are the configured invoice request type, and the detail panel renders nothing for a request without an invoice; otherwise both would appear on every request of every service desk on the site. Agent side: the issue comes from `context.extension.issue`, and a resolver that moves money first confirms with one `asUser` read that the caller can see the issue. The project and admin pages check the caller's permission on the project the same way.
- **Recheck:** while a milestone line is flagged, the panel's 5 s poll asks the resolver to re-count, at most once per invoice per 5 s (`invoices.recheck_at`). `on-issue-updated` also queues a recheck (`concurrency: { key: invoiceId, limit: 1 }`, 5 s delay) when an open invoice has a flagged milestone line. The judge path depends only on the poll.
- **Graph (full):** after each match `optional/graph.ts` upserts one Document per invoice (whitelisted summary, see below; `issueIdOrKeys` = the request plus billed tickets) with the stored `connectionId`. Fair-Pay reads `jiraWorkItemLinkedExternalPullRequests` and `jiraWorkItemComments` `asUser` from the panel resolver (operation names `svcreceipt_xxxx`). A chip shows "Graph" or "Jira". The Document text is a whitelist: invoice number, period, line counts per state and rule names. No amounts, rates, person names or vendor notes, because the Document is readable by the whole workspace (`ATLASSIAN_WORKSPACE`) and connectors must not carry regulated financial data. `issueIdOrKeys` is capped at 500. Graph reads run only when a Fair-Pay modal is opened, for that one line (the read API has no app-level access and is reported to throttle near 128 calls in 20 s), 25 rows a page, checking `errors` as well as `data`. Graph items share ids with Jira items for the same evidence, so on the demo data the graph can change the chip but not the number of items.
- **Actions and MCP (full):** each action reads the issue `asUser` first and refuses on failure, then reads SQL. The issue key comes from `payload.context.jira.issueKey` when present and the caller from `context.principal.accountId`, never from an LLM-supplied input. `run-match` (TRIGGER) is on the agent only; the MCP module lists the three GET actions.
- **Agent:** the relay verifies the FIT (issuer, audience = this app id, expiry), answers `SendMessage` with a WORKING task, reads `sr-receipt` on `GetTask` with the user token, posts `summaryMd` as one comment with the system token and completes. It keeps no state: the task id is an HMAC-signed `{cloudId, issueId, createdAt}`; the comment is posted once, by writing the task id to the issue property `sr-agent-task` first and skipping when it is already there; a task older than 10 minutes completes with a link to the panel. A chat invocation without an issue gets a one-line reply naming the panel. Request bodies are never logged. It holds no logic; the match itself runs in Forge when the request is created or moves to `In review`.

## 6. Surfaces and components

| Surface | Components | Empty | Loading | Error |
|---|---|---|---|---|
| Issue panel | `ReceiptHeader` (money tiles), `LineTable` (DynamicTable, Lozenge per status), `VerdictDetail` with evidence links, `FairPayModal`, `ContestReview`, `ReleaseBar`, `GateNotice`, `ExportList`, `DemoControls` | "No invoice on this request", paste-CSV, template link | lines show PENDING; poll 1.5 s while MATCHING, 5 s while a milestone line is flagged | `SectionMessage` with retry and the failed step |
| Portal create | `CsvPaste`, `PreSubmitReceipt`, `SkippedRows`, `ArrearsNotice` | template and example | spinner on preview | per-row skip reasons; never blocks native submit |
| Portal detail | `VendorLineList`, `ContestForm`, `AcceptCredit`, `ArrearsNotice` | "All lines clean" | `Spinner` (UI Kit has no skeleton component) | retry; read-only text |
| Project page | `TwoSidedRecord`, `LedgerSearch`, `ExportHistory` | "No invoices yet", own-data button | table `isLoading` | message with retry |
| Admin page | tabs Setup, Preflight, SOW and rates, Own data, Settings | first-run checklist | step progress bar | failed step, "Retry step", manual instruction |

Status is always text plus a design-token colour. Demo controls appear only in demo mode.

## 7. Seeding, solo-judge mode, preflight

- **Seed plan:** ordered idempotent steps, each under 15 s, recorded in `seed_objects`: JSM project "Vendor Invoices" (template request type reused), software project "Checkout" (`-classic` template), workflow statuses and validator, about 40 tickets with backdated worklog `started`, eight open Sev-1 bugs, then app data (vendor, SOW, roster, rates, milestone, October invoice with its ledger and one open contest). On a site without Jira Service Management the invoice container falls back to a company-managed business project, and the portal rows in Preflight read "not available". If a project key is taken, the next free one is used and stored in `setup`.
- **Runner:** `seed-worker` executes steps `asApp`. If a step returns 401/403, the Admin page drives the same steps one `invoke` at a time `asUser`. The admin who clicks "Set up demo" is passed to the worker in the event body (`actorAccountId`): a consumer has no user, and the project lead, the demo vendor contact and the reporter of demo requests must be that person. "Vendor submits" in demo controls creates the request `asUser` from the resolver for the same reason, so the judge is the reporter and can open the request in the portal.
- **Honesty:** the period is a rolling 30 days ending on install day. Vendor people are roster entries. A person with an `accountId` is matched only by account (worklog, comment and changelog author, assignee); only demo-seeded people (alias, no account) are matched by alias in worklog text, comments and labels. Every footprint and worklog carries `matchedBy`, and every verdict and Fair-Pay item says how the person was matched (DECISIONS.md ATTR-1). No users or customers are created and nothing is emailed.
- **Reset** deletes rows where `demo = 1` and re-seeds app data. **Cleanup** also deletes the Jira objects in `seed_objects`, after a typed confirmation, and nothing else.
- **Solo-judge mode:** `DemoControls` offers "Vendor submits November invoice", "Vendor adds worklog" (fires `lateEvidence` on a genuine `created`), "Vendor contests line 30", "Vendor accepts credit". They call the portal resolvers with `actor_type = simulated`, shown in the audit trail.
- **Preflight:** one row per check with a lozenge and a fix link: schema, queue round-trip, projects, gate mode (native or panel-only), portal access, time tracking, variant, Rovo, graph connection and index status, relay, LLM. The header states the active path, for example "Core + Portal".
- **Own data:** the admin page's "Try it on your own project" (DECISIONS.md OWN-1) reads a project's worklogs as the app (at most 300, 12 s budget, only for a project the admin can browse), builds the roster from worklog authors by account, drafts the invoice with `invoiceFromWorklogs` under its own vendor `own-data-check` (demo = 0, no Jira request), queues the normal match and shows a receipt summary. "Clear own-data check" deletes that vendor's rows. The earlier idea (release, generate again, see `billedTwice`) was not built: each check replaces the last.

## 8. Milestones

| | Scope | Verified by |
|---|---|---|
| **M1** | All of `src/core`, fixtures, tests, trap suite, CI, `npm run demo` printing the receipt | `npm test` green with no Atlassian login and no network after `npm ci`, on Node 22.12+, 24 or this machine's 26.8.2 (`engines` is `^22.12.0 || ^24.0.0 || >=26.0.0`, vitest's own range; only the Forge CLI needs 24); CI runs `npm test` and never `forge lint`; golden figures match the event script in section 1 |
| **M2** | Core manifest, migrations, repo, match queue, issue panel with paste-CSV | dev site: paste the fixture CSV, 34 lines colour |
| **M3** | Seeder, reset, cleanup, preflight, validator, gates, release, export, Fair-Pay (Jira search), contest, arrears, demo controls | seven-step judge path on a fresh site without the portal; REST transition returns 400 with the refusal |
| **M4** | Portal panels, attachment ingest, project page, entity property | a customer-only account submits and contests, on a production install with distribution set to "Sharing" (with "Not sharing", customers get an access dialog they cannot complete) |
| **M5** | Own-data path, full overlay: graph write and read, actions, `rovo:agent`, MCP, relay, LLM | each optional feature off leaves M3 results unchanged |
| **M6** | Accessibility pass, two production deploys, three fresh-site installs, generated JUDGES.md, claims-to-code-to-test table | an outside tester reaches step 7 unaided |

## 9. Live-site spikes and fallbacks

| Question | Fallback |
|---|---|
| Does `asApp` hold admin rights to create projects, workflows and issues? | Step-wise seeding `asUser` from the Admin page |
| Can the Workflows API add statuses, global transitions and the validator to a template JSM workflow? | Guided three-click setup; gate runs panel-only and preflight says so |
| What does Jira do when a function validator throws or times out? | Handler never throws; SQL-only reads; fails closed with a plain message |
| Do portal panels render and `invoke` for a customer-only account? | Native CSV attachment plus demo controls |
| Is an API-created request type visible on the portal? | Reuse the template's built-in type; identify invoices by property or CSV |
| Can the ERP CSV be attached by multipart from Forge? | Show it in a `CodeBlock` with copy, stored in `export_batches` |
| Is the "Trigger agent" rule available in a JSM workflow? | Assign Checkweigher in the Agents picker or @mention it; "Run match" always works |
| Does the graph Document index (ECO-1679), and do curated queries return PR and comment edges? | Chip reads back `getObjectByExternalId`; Fair-Pay uses Jira search and the chip says "Jira" |
| Does `forge lint` accept `app.rovo`, and does the Rovo overlay install where Rovo is off? | Omit the block; keep Rovo modules in the full variant only |
| Can a link-shared app also be a Marketplace listing? | Register a separate app id for the listing |
| Does `avi:jira:updated:issue` arrive within seconds of a transition, including the app's own? | Panel buttons apply the gate directly; the trigger serves only the native-transition path |
| Does the app install cleanly on a site without Jira Service Management? | Business-project container; if the install itself fails, move the portal modules and service desk scopes into a `portal` overlay |
| Does a Forge SQL `UPDATE` report affected rows? | The per-invoice KVS lock is the guard the design relies on |
| Does a Cloudflare Worker verify the FIT inside the free CPU limit, and how often does Jira poll `GetTask`? | Small container host; return the summary on the first `GetTask` |
| Can `asApp` delete seeded projects, and is the key free afterwards? | Cleanup lists what it could not delete, with links; setup picks the next free key |
| Do external MCP calls made `asUser` work (consent problem, note 03 bug 1)? | JUDGES.md tells the tester to run each tool once in Rovo chat first; the Rovo Studio route is the one shown |

## 10. Review notes (2026-12-03)

**Changed in this pass**

1. **Judge path made replayable.** Step 7 needed a second release that was not written down. The event script in section 1 now fixes the events and the four money totals after each step; the golden test and JUDGES.md both come from it. Month names are test labels only, because the live period is rolling.
2. **Credit rows fixed.** `SHORT_PAY` and `ACCEPT_CREDIT` added to `credited` without reducing `held`, which broke `released + held + credited = invoiced`. `RECHECK` now also covers CONTESTED and REJECTED lines.
3. **Types completed.** The single date-or-time string type is split into `IsoDate` and `IsoInstant`; `LineResult`, `GateDecision`, `ArrearsState`, `OpenItem`, `Refusal`, `Release`, `InvoiceState`, `FairPayKind`, `ImportWarning`, `CounterEvidenceInput`, `Period` and `RealWorklog` are defined; `InvoiceHeader` has `invoiceId`; the parser receives `vendorId` and `submittedAt` instead of inventing them; `releaseUndisputed` takes `seq`. Skip reasons, `lateEvidence`, `billedTwice` self-exclusion, arrears and count semantics are written out.
4. **Platform corrections.** Milestone counts page `search/jql` (it returns no total). `summaryMd` is capped under the 32,768-character property limit. The trigger reads the status by REST instead of trusting an undocumented payload. KVS locks carry their own expiry. Portal panels render only for the invoice request type. `read:graph:user:atlassian` added. Trigger event names, required module props and the 25 s trigger limit are stated. UI Kit has no skeleton component.
5. **Gate honesty.** `applyGate` is the single idempotent writer; the validator stays read-only; a failed re-check ends in `OUT_OF_SYNC`, not a silent mismatch. Panel-only mode is named for what it is.
6. **Authorisation.** Vendor identity comes from the reporter's contact record, not the CSV. Resolvers take ids from `context` only. Drafts are bound to their creator.
7. **No-login M1.** Use cases sit behind `src/ports.ts`; adapter tests alias `@forge/*`; the manifest is checked offline; `test/live` is separate; the variant is a generated constant, not a Forge variable.
8. **Seeding.** The acting admin's account id travels in the job body. Demo requests are raised `asUser`. A non-JSM fallback exists. The own-data duplicate demo now says the first invoice must be released.
9. **Optional features.** `llm`, graph, Rovo and the agent are four separate overlays. The graph Document is a whitelist without amounts or names. The relay is stateless with a signed task id, a once-only comment and a cutoff.
10. **Tests added:** invoice machine, ids, receipt, scorecard, worklog round trip, use-case races and retries, authorisation, manifest limits, relay.
11. **M1 code review (DECISIONS.md REV-1..REV-18).** Overrides the rows above where they differ. A line with an OPEN contest is never SETTLED, and `rateDrift` compares amounts, so a $0 flag holds nothing. `noFootprint` counts only evidence made by the `lateEvidence` cutoff. SUBMIT orders invoices by `submittedAt`, and the parser refuses a period that ends after the submission day or spans more than 92 days. A milestone billed above its SOW fee is PARTIAL for the excess (`acceptanceNotMet`). `rateDrift` caps the billed role's card at the person's roster role card. Rates are own-property lookups. An unterminated quote skips its row as COLUMNS and reading resumes on the next line. Person, role and milestone keys are NFC. Ids upper-case ASCII letters only. Core refuses negative amounts. `GateDecision` names its gate and invoice, and the machines refuse a decision for another gate. `Release` carries per-line `parts`, so an interrupted release can be finished from the post-release state. CI is `ci/service-receipt.yml`.

**Still risky**

- **Validator attach is the headline and rests on third-party evidence**: the rule key for function validators, `asApp` workflow writes, and a full-replace update of a JSM template workflow with new statuses and global transitions. If it fails, the claim on screen becomes "the panel refuses", which is weaker. Spike this first.
- **`asApp` admin rights are unverified** for project, workflow and issue creation. The `asUser` driver roughly doubles seeding code and needs the admin to keep the page open.
- **No transactions.** The write order and lock make interrupted writes recoverable, not impossible. The interrupted-release and double-click tests are the ones that must not be skipped.
- **Portal for real customers** works only on a "Sharing" production install, and UI Kit rendering for customer accounts is verified by docs, not by us. The judge path does not need it.
- **Fair-Pay in the seeded demo is Jira-only.** Demo sites have no connected dev tool, so PR edges are empty and the graph chip will usually say "Jira". The Teamwork Graph bonus rests on the Document push, which has an open indexing bug (ECO-1679).
- **Seeded evidence is thin by construction.** No users are created, so every comment and worklog is authored by the app and people are matched by alias in text. A judge who inspects the tickets will see that; JUDGES.md should say it first.
- **Agent bonus needs an external host, a production deploy and Rovo credits**, and the "Trigger agent" workflow rule may not exist in JSM workflows. Changing the remote URL is a major version.
- **`app.rovo`** is rejected by CLI 16.0.0 and required for deploys from 5 Jan 2027. The last full-variant deploy must happen before that date or with a newer CLI.
- **Similarity to The Advocate.** Fair-Pay is the same move as The Advocate's gate. Keep it a supporting feature here; see `docs/SHARED.md` section 12.
- **Scope.** Six milestones for this app alone, with a second app in parallel. M5 is the first thing to cut.
