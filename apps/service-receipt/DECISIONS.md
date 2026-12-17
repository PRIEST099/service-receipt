# Decisions (append-only)

Decisions taken where ARCHITECTURE.md is silent or ambiguous. Each entry names what it
decides and why. Work packages append under their own heading at the end; never edit or
delete an earlier entry (supersede it with a new one instead).

## Scaffold (M1 start, 2026-12-03)

- **D-001 Imports.** Relative imports are extensionless (`'./types'`) under
  `moduleResolution: Bundler`; tsx, vitest and the Forge bundler all resolve them.
- **D-002 Helper exports beyond the architecture signatures.** Every signature in section 3 is
  kept exactly. Added: `money.ts` `cents`, `sumCents`, `addCents`, `subCents`, `minCents`,
  `parseMoneyCents`, `parseHoursToMinutes`, `formatCents`, `centsToDecimal`, `minutesToHours`;
  `ids.ts` `sha256Hex`, `hashId`, `releaseId`, `fairPayItemId`; `csv.ts` `CSV_COLUMNS`,
  `MAX_LINES`, `MAX_BYTES`, `JIRA_KEY_RE`, `serializeInvoiceCsv` (needed by the
  parse(serialize(x)) property), `csvCell` (one escape for ERP and generated CSVs);
  `lineMachine.ts` `pendingLine`; `receipt.ts` `summaryMd`, `SUMMARY_MD_MAX`;
  `rules/index.ts` `RULES`, `ALL_RULE_IDS`, `defaultEnabledRules`.
- **D-003 Named types.** `types.ts` names some shapes the architecture writes inline
  (`Worklog`, `LineKind`, `FairPayState`, `ContestState`, `GateName`, `LineEventType`,
  `LineEventResult`, `InvoiceEventResult`, `SkippedRow`, `ParseCsvOptions`, `ParseCsvResult`,
  `ReleaseResult`, `Scorecard`, `InvoiceTotals`, `ReceiptFormat`). They are structurally
  identical to the inline shapes. `ParseCsvOptions` keeps the literal types `maxLines: 200` and
  `maxBytes: 262144` exactly as written. `types.ts` is frozen for the work packages.
- **D-004 Invoice events.** The architecture names invoice states and transitions but no
  events. `InvoiceEvent`: `SUBMIT{gate}` DRAFT -> RECEIVED when `gate.allowed`, else
  BLOCKED_ARREARS (that is the one gate refusal that is a transition, not a Refusal);
  `ARREARS_CLEARED{gate}` BLOCKED_ARREARS -> RECEIVED, refused with GATE_REFUSED unless
  `gate.allowed`; `START_MATCH` RECEIVED or MATCH_FAILED -> MATCHING; `MATCH_FAILED`
  MATCHING -> MATCH_FAILED; `MATCH_DONE` MATCHING -> IN_REVIEW; `CLOSE{gate}` IN_REVIEW ->
  CLOSED, GATE_REFUSED unless `gate.allowed`. Anything else is ILLEGAL_TRANSITION. CLOSED is
  terminal.
- **D-005 PENDING lines hold their money.** `pendingLine` gives held = invoiced and every
  other bucket 0, so `released + held + credited = invoiced` holds from ingest, not only after
  MATCHED. MATCHED still sets held = invoiced as the table says.
- **D-006 `totals.ts`.** New module with `invoiceTotals` and `lineInvariantHolds`, because the
  golden test, the receipt, the gates and the demo all need the same four sums.
- **D-007 Disabled rules.** Each rule returns `null` itself when its id is not in
  `ctx.enabled` (the per-rule "disabled" test case), and `matchInvoice` does not filter again.
- **D-008 Prior lines.** `matchInvoice` passes `priorLines = lines[0..i-1]` in the given order.
  `capOverrun` reads it (so a shuffle can change only cap verdicts); `billedTwice` compares
  against earlier lines by lower `lineNo`, independent of order, as its table row says.
- **D-009 Arrears period filter.** `evaluateGate` filters `vendorOwes` to invoices whose
  `periodEnd` is before the snapshot's `periodStart` (SUBMIT). `buyerOwes` is every OPEN
  contest on another invoice of the vendor, without a period filter (its definition says "any
  other invoice"); items on the snapshot's own invoice are the OPEN_CONTEST check instead.
- **D-010 Gate precedence.** When several blockers apply, the first in this order is the code:
  NOT_READY, MATCH_RUNNING, then for SUBMIT VENDOR_ARREARS; for SHORT_PAY BUYER_ARREARS,
  OPEN_CONTEST, OPEN_FAIR_PAY; for CLOSE BUYER_ARREARS, OPEN_EXCEPTIONS (a line not SETTLED).
  Step 7a of the event script needs BUYER_ARREARS while line 9 still has an open Fair-Pay
  item, so buyer arrears comes before Fair-Pay. SUBMIT is evaluable in DRAFT and
  BLOCKED_ARREARS; RELEASE, SHORT_PAY and CLOSE need IN_REVIEW (MATCHING gives
  MATCH_RUNNING, anything else NOT_READY).
- **D-011 Open Fair-Pay counts only where short-pay would act.** OPEN_FAIR_PAY counts OPEN
  items on FLAGGED or REJECTED lines of this invoice.
- **D-012 Who attaches Fair-Pay items.** No `LineEvent` attaches items, so the caller (the
  match worker in M2, the golden harness in M1) sets `line.fairPay = findCounterEvidence(...)`
  on lines that are FLAGGED after MATCHED or RECHECK, keeping the state of items whose id
  already exists.
- **D-013 RELEASE.** Legal from any state except PENDING and SETTLED when held > disputed;
  otherwise refused with NOTHING_TO_RELEASE. `releaseUndisputed` skips lines with nothing to
  release; when no line qualifies it returns a release of 0 cents with no lines and no ledger
  rows (the use case refuses with NOTHING_TO_RELEASE before calling it).
- **D-014 Demo periods.** Line 17 is billed twice through a person+ticket ledger row with an
  overlapping period, and step 7a needs the October contest to count as buyer arrears. With
  D-009 both hold when the fixture's October invoice period overlaps the November one (for
  example a mid-month October cycle). The fixture package chooses the exact dates and records
  them below.

## Package decisions

(Each work package appends a `### <package name>` section here.)

### trap-suite

- **TS-1 Trap inputs.** Every trap parses with `vendorId = 'vendor-trap'` and a fixed
  `submittedAt` (`2026-12-01T09:00:00.000Z`; T10 uses `2026-12-05T10:00:00.000Z` so the grace
  day, not the submit instant, is the binding cutoff). The period is 2026-11-01..2026-11-30.
  `test/traps/context.ts` builds each RuleContext from plain data (no demo fixture) and receives
  the parsed header, so the `invoiceId` and `submittedAt` the rules see are the parser's.
- **TS-2 What `rules` means.** `expected.json` lists the rules with a non-SUPPORTED verdict
  (rules also return SUPPORTED verdicts as evidence). A line is SUPPORTED exactly when that list
  is empty, and then disputes 0.
- **TS-3 Skipped `row`.** Follows parse-money-ids: the 1-based record number with the column
  header as row 1, so the first data row is row 2. The test also checks each skip's `raw` is
  that source line.
- **TS-4 Scope in trap SOWs.** In-scope tickets are project CHK under epic CHK-100 and the SOW
  lists both, so they are in scope under any reading of "project/epic outside SOW scope".
- **TS-5 T05 role typo.** A role with no card rate is checked against the card rate of the
  person's roster role (rateDrift's documented fallback). This is the reading of "card rate for
  the role" that neither lets a typo escape the card nor punishes a harmless typo: alice billed
  as `devv` at the dev rate is clean; carol billed as `devv` at $150 drifts by $240 against dev.
  NOT_ON_ROSTER stays person-only, as the rule table says.
- **TS-6 T12 unknown ticket.** A ticket absent from the evidence, one Jira reports as not
  existing, and one in a project outside the SOW each give OUT_OF_SCOPE only. NO_FOOTPRINT,
  LATE_EVIDENCE and ACCEPTED_BEFORE_PERIOD are not applicable to a ticket with no evidence, so one
  fact is not reported twice (the rules' documented choice).
- **TS-7 T17 roster.** "Active in the period" is an overlap of at least one inclusive day: a
  person starting on the period's last day is active; one starting the day after, or leaving the
  day before it starts, is not.
- **TS-8 T20 resubmission after credit.** After a credit the ingest flow refuses a different
  file under the same invoice number, so the resubmission has a new number (INV-T20-R). A credit
  writes no ledger row, so re-billing the credited work is clean; re-billing the work paid on
  the original invoice is BILLED_TWICE. Line 3 carries a ledger row with INV-T20-R's own id (a
  RECHECK after RELEASE re-runs the match) and stays clean; the test shows the same row under
  another invoice id would flag it.
- **TS-9 Boundaries chosen.** T06: resolved at 23:59:59.999Z the day before the period fires,
  resolved at 00:00:00.000Z on the first day does not. T09: a worklog created at the submit
  millisecond is on time, one created 999 ms later in the same second is late (instants compare
  at millisecond precision, "later" is strict). T08: cap reached exactly is clean, and the test
  shows one cent less of cap gives a 1-cent PARTIAL on the crossing line.
- No expectation was changed to make an implementation pass. T05's expectation was written
  after reading rateDrift's fallback and is justified in TS-5. The only failure on the first run
  was in the trap data itself (an unquoted comma in a T11.csv description); the CSV was fixed and
  the expectation left as it was.

### rules-match-fairpay

- **RMF-1 SUPPORTED verdicts.** A rule returns `null` only when it is disabled or not applicable
  (wrong line kind, or the data it needs is absent). When it applies and passes it returns a
  `SUPPORTED` verdict with `atIssueCents = 0` and its evidence, so the panel can show why a line is
  clean. `status` and `disputedCents` ignore SUPPORTED verdicts, exactly as section 3 says.
- **RMF-2 Applicability.** Missing data that is the rule's own subject fires; anything else is
  `null`. `outOfScope` fires for a T&M line whose ticket is absent from `ctx.tickets`, has
  `exists: false`, or has no key. `lateEvidence`, `noFootprint` and `acceptedBeforePeriod` return
  `null` for such tickets (outOfScope already reports them). `acceptanceNotMet` treats an absent
  count like `null` and fires for a milestone not in the SOW. Milestone lines are checked only by
  `billedTwice`, `capOverrun` and `acceptanceNotMet`; `notOnRoster` needs a `personKey`.
- **RMF-3 billedTwice and order.** `matchInvoice` passes the full line list to rules as an extra
  context field `invoiceLines` (`InvoiceLinesContext`, exported from `rules/billedTwice.ts`;
  `types.ts` is frozen). `billedTwice` compares against lines with a lower `lineNo` from that list,
  falling back to `ctx.priorLines` when called directly. Without it, a shuffle could hide a
  duplicate, breaking the "shuffle changes only cap verdicts" property (D-008). Earlier invoice
  lines and paid ledger rows are both cited as `ledgerLine` evidence (ref = line id). Milestones
  match by `milestoneId` regardless of period; person+ticket needs an inclusive period overlap.
- **RMF-4 notOnRoster.** "Active in the period" means a roster entry for the person whose
  `[activeFrom, activeTo ?? open]` overlaps the invoice period on at least one inclusive day.
- **RMF-5 rateDrift card.** Card rate is `sow.rates[line.role]`; when the line's role is not on the
  card (role typo), the rate of the person's roster role. With no card rate at all the card is 0,
  so the whole amount is at issue. At issue is clamped to `[0, invoiced]`. Lines without
  `minutes` or `rateCents` are not applicable.
- **RMF-6 outOfScope scope.** In scope when the project is in `scope.projects` and, if
  `scope.epics` is non-empty, the epic is in `scope.epics`. An empty list does not restrict its
  axis. Keys compare trimmed and upper-cased.
- **RMF-7 capOverrun totals.** The ledger total excludes rows of this invoice (as `billedTwice`
  does), so a re-import does not count its own released money twice. Prior lines count at their
  invoiced amount whatever their verdicts. Reaching the cap exactly passes; a zero-amount line
  never fires.
- **RMF-8 lateEvidence.** Instants are compared as UTC milliseconds via `Date.parse` (no clock).
  Backing worklogs: same person, on the line's ticket, `started` in
  `[periodStart 00:00:00.000Z, periodEnd 23:59:59.999Z]`. Late is strictly after the cutoff, so a
  worklog created at exactly `submittedAt` is on time. Negative `graceDays` count as 0.
- **RMF-9 acceptanceNotMet amount.** "Full fee" is the line's `invoicedCents`.
- **RMF-10 acceptedBeforePeriod.** "Before the period" is `resolvedAt` strictly before
  `periodStart 00:00:00.000Z`; an unresolved ticket passes.
- **RMF-11 noFootprint.** A footprint by the person counts at any time (no period filter), and a
  worklog by the person in `ticket.worklogs` counts as a worklog footprint.
- **RMF-12 Fair-Pay granularity and ids.** `findCounterEvidence` returns `[]` unless a verdict is
  not SUPPORTED, and for lines without a ticket. One item per: PR review on the line's ticket
  (`REVIEWED_LINKED_PR`, graph `prReviewers`); sibling ticket the person commented on
  (`COMMENTED_ON_SIBLING`, Jira comment footprints or graph `comments`, first ref = the sibling
  ticket); the line's own ticket where the person appears in a comment (`MENTIONED_ON_TICKET`,
  same sources, first ref = the ticket); reopened ticket (`REOPENED_IN_PERIOD`, Jira); linked page
  the person worked on (`LINKED_PAGE`). Because the first ref is the ticket or page, graph and Jira
  finding the same thing (even different comments on it) give the same `fairPayItemId`; the merged
  item takes the union of evidence and `source: 'graph'` if the graph found it (the chip changes,
  the count does not). Items are sorted by kind order, then first ref.
- **RMF-13 Linked pages input.** `CounterEvidenceInput` (frozen) has no field for pages, so
  `fairpay.ts` declares `FairPayInput extends CounterEvidenceInput` with optional
  `linkedPages: Record<ticketKey, LinkedPage[]>` (`pageId`, `title`, `personKeys`, `source`).
  Callers passing a plain `CounterEvidenceInput` still type-check; without it no `LINKED_PAGE`
  item is produced. M2's `jira/evidence.ts` fills it from remote links.
- **RMF-14 Exports beyond the signatures.** `match.ts` exports `worstStatus`; `fairpay.ts` exports
  `FairPayInput` and `LinkedPage`; `rules/billedTwice.ts` exports `InvoiceLinesContext`.

### state-gates-release

- **SGR-1 CONTEST `openedAt`.** `LineEvent` CONTEST carries no instant, `types.ts` is frozen and
  core reads no clock. `applyLineEvent` (the architecture signature, unchanged) writes the fixed
  placeholder `CONTEST_OPENED_AT_UNSET = '1970-01-01T00:00:00.000Z'`. `lineMachine.ts` also
  exports `applyLineEventAt(line, ev, at)`, identical except that CONTEST records `at`; the use
  cases call it with the instant they write to `audit_events` and `contests.opened_at`, so the
  placeholder never reaches a stored row. Other events ignore `at`; UPHOLD/REJECT/CONCEDE/RECHECK
  keep the contest's original `openedAt`.
- **SGR-2 Refusal codes per event.** Any event on a SETTLED line is ILLEGAL_TRANSITION (SETTLED is
  absorbing). RELEASE on PENDING is ILLEGAL_TRANSITION; on any other non-SETTLED state with
  `held <= disputed` it is NOTHING_TO_RELEASE (D-013). SHORT_PAY checks the state first
  (ILLEGAL_TRANSITION), then `gate.allowed` (GATE_REFUSED, carrying the gate and its message).
  DISMISS_FAIR_PAY checks the state, then the item: an id not on the line is UNKNOWN_ITEM; an item
  already DISMISSED or CONCEDED is ILLEGAL_TRANSITION. MATCHED/RECHECK with a `result.lineId`
  that is not the line's id are ILLEGAL_TRANSITION.
- **SGR-3 MATCHED money.** `held = invoiced - released - credited`, which is `invoiced` for every
  PENDING line built by `pendingLine` (D-005) and can never create or destroy money. A SUPPORTED
  result gives `disputed = 0` whatever `result.disputedCents` says; otherwise `disputed =
  clamp(result.disputedCents, 0, held)`. RECHECK uses the same clamp against the current held, so
  money already released is never clawed back (section 10: a verdict found after release moves
  nothing); the new verdicts are still recorded.
- **SGR-4 A CLEAN line holding nothing is SETTLED.** MATCHED, RECHECK, CONCEDE and UPHOLD that
  would leave a line CLEAN with `held = 0` leave it SETTLED instead, the same "SETTLED if held
  reaches 0" rule the RELEASE and credit rows state. Only a zero-amount line (trap "zero-hour
  line") reaches this; without it the line would sit in CLEAN, RELEASE would refuse it
  (NOTHING_TO_RELEASE) and CLOSE could never pass.
- **SGR-5 Credits.** ACCEPT_CREDIT and SHORT_PAY with `disputed = 0` are legal from FLAGGED or
  REJECTED and only move the line to CLEAN (or SETTLED when nothing is held). They leave Fair-Pay
  items as they are. CONCEDE marks OPEN items CONCEDED and leaves DISMISSED ones; it closes an
  OPEN contest as UPHELD and leaves a REJECTED contest REJECTED.
- **SGR-6 SUBMIT refused for a reason other than VENDOR_ARREARS** (in practice NOT_READY) is a
  GATE_REFUSED refusal in `applyInvoiceEvent`, not a move to BLOCKED_ARREARS: BLOCKED_ARREARS is
  the state that clears when the vendor answers, which a NOT_READY refusal would never do.
- **SGR-7 Arrears items.** `since` is the invoice's `submittedAt` for vendor items (a flagged line
  has no instant of its own) and the contest's `openedAt` for buyer items. `contestId` is left
  out: `LineRecord.contest` has no id; the adapter's `arrears` projection adds the `contests.id`.
  Items keep input order (invoices, then lines). `buyerOwes` keys on `contest.state === 'OPEN'`
  whatever the line state.
- **SGR-8 Gate details.** `blockers` lists only the items behind the returned code. SHORT_PAY and
  CLOSE drop `buyerOwes` items on the snapshot's own invoice (D-009) and read this invoice's open
  contests from `snap.lines`, not from the arrears. Blockers for OPEN_CONTEST use the contest's
  `openedAt`; for OPEN_FAIR_PAY and OPEN_EXCEPTIONS the invoice's `submittedAt`. Messages name the
  decision ("Short-pay is on hold: ..."), the invoice number, its period end and line numbers,
  never a person, and list at most five line numbers ("and N more"). An unknown gate name is
  NOT_READY, like an unknown state. An invoice with zero lines in IN_REVIEW passes CLOSE.
- **SGR-9 ERP CSV.** Columns `release_id, invoice_number, vendor, period_start, period_end,
  line_no, line_id, ticket, person, milestone, description, amount`; one row per released line
  in `release.lineIds` order, amount as a plain decimal (`centsToDecimal`), every cell through
  `csvCell`, CRLF rows with a trailing CRLF, no total row (it would double the sum). A `Release`
  does not store per-line amounts and a line can be released in several releases, so `toErpCsv`
  takes the snapshot the release was computed from (the input of `releaseUndisputed`) and
  recomputes the amounts. If that snapshot does not reproduce the release exactly (id, line ids,
  total), it throws instead of exporting figures that disagree with the money moved. The use case
  builds the export in the same call as the release and stores it in `export_batches`.
- **SGR-10 `releaseUndisputed`** does not look at the invoice state (the RELEASE gate does);
  lines it does not release are returned as the same objects. `Release.seq` is whatever the
  caller passes; a 0-cent release still gets `releaseId(invoiceId, seq)` (D-013).

### parse-money-ids

- **PMI-1 Money parsing.** `parseMoneyCents` accepts `-?\$?` then digits (either plain, or
  groups of exactly three after commas) and at most two decimals; it builds the cent value from
  the digit string, so no float is ever involved, and returns null past 2^53 - 1 cents rather
  than rounding. "1,234" is a thousands comma (123,400 c); "12,50", "1,5" and "1.234,56" do not
  parse. `-0.00` is 0. `$-5` and `+5` do not parse.
- **PMI-2 Hours.** `parseHoursToMinutes` reads hundredths of an hour as an integer and returns
  `floor((6 * hundredths + 5) / 10)`: half up, once, on the decimal string. `minutesToHours`
  writes `floor((10 * minutes + 3) / 6)` hundredths; because two decimals of an hour are within
  0.3 min of the true value, `parseHoursToMinutes(minutesToHours(m)) = m` for every m (property
  tested), which is what makes `serializeInvoiceCsv` round-trip.
- **PMI-3 mulRate** computes `floor((m * r + 30) / 60)` with `x - x % 60` instead of float
  division, and throws RangeError when an input is negative, fractional or the product (or
  product + 30) is not a safe integer. `cents()` throws RangeError on any non-safe-integer and
  normalises -0. `sumCents/addCents/subCents` check every intermediate.
- **PMI-4 Id hashing.** `hashId` joins parts with `|` after escaping `\` as `\\` and `|` as `\|`.
  Parts without those characters hash exactly as `sha256(a|b|...)` (so the documented formula
  holds for every id the demo produces); parts with them can no longer collide
  (`['a|b','c']` vs `['a','b|c']`). `stableLineId` trims person and milestone, trims and
  upper-cases ticket and invoice number, uses `''` for absent fields, and ignores role, hours,
  rate, amount, description and line number. Occurrence and `releaseId` seq must be
  non-negative integers (RangeError otherwise).
- **PMI-5 Row numbers.** `skipped[].row` and `ImportWarning.row` are 1-based record numbers with
  the column header as row 1, i.e. spreadsheet row numbers. A quoted cell spanning lines is one
  row. `raw` is the record's source text without its line terminator. A final line terminator
  does not create a record; any other blank line is a record and is skipped as EMPTY.
- **PMI-6 Check order per data row** (the first that applies is the reason): EMPTY; OVER_LIMIT
  (the 201st non-EMPTY data row and later are not examined further; EMPTY rows do not count
  toward the 200); COLUMNS for a cell count other than 14; file refusal for a decimal comma or a
  vendor mismatch; COLUMNS for a blank invoice_number, period_start or period_end; header
  establishment or MIXED_HEADER; FORMULA; line_no (COLUMNS when blank, non-integer or 0,
  NEGATIVE when below 0); kind (COLUMNS unless TM or MILESTONE, any case); COLUMNS for a blank
  cell the kind requires (TM: person, role, ticket, hours, rate, amount; MILESTONE: milestone,
  amount); then HOURS, RATE, AMOUNT (each NEGATIVE when it parses below 0), TICKET_KEY, AMOUNT
  when the T&M amount differs from `mulRate` (or `mulRate` would exceed the 2^53 guard);
  DUPLICATE last. Cells the kind does not use (a TM row's milestone, a MILESTONE row's person,
  role, ticket, hours and rate) are ignored, not stored. All cells are trimmed.
- **PMI-7 FORMULA** covers every cell, text or numeric, whose first non-blank character is `=`,
  `+`, `-` or `@`, except a numeric cell (line_no, hours, rate, amount) that parses as a number:
  `-5` in amount is NEGATIVE, `-abc` or `=8*120` is FORMULA.
- **PMI-8 DUPLICATE** means the `line_no` of an already **accepted** line. A row skipped for
  another reason does not reserve its line number, so a corrected row after a bad one is kept.
- **PMI-9 Header.** The first data row that survives the checks before it fixes the header
  (invoice number trimmed, case kept; periods as written). That row must have an invoice number
  of at most 60 characters that is not a formula start, and two real `YYYY-MM-DD` dates with
  start <= end, otherwise the file is refused with HEADER_MISMATCH. A file with only a column
  header (or only skipped rows before any usable header cells) returns `header: null`.
- **PMI-10 MIXED_HEADER refuses the whole file.** A later row whose invoice number (compared
  trimmed and upper-cased) or period differs from the first is not a line of this invoice and
  there is no skip reason for it, so keeping or silently dropping it would bill or lose work
  under the wrong invoice. The result is `header: null`, no lines, no skips and one
  `MIXED_HEADER` warning carrying the row. (A blank header cell on a later row is COLUMNS.)
- **PMI-11 Other file refusals use HEADER_MISMATCH** (`ImportWarning.code` has no other refusal
  code and `types.ts` is frozen): a column header that is not the 14 template names in order
  (case and surrounding spaces ignored); a semicolon header (own message, delimiter not
  guessed); a decimal comma in hours, rate or amount on any examined row (own message); a
  non-blank vendor cell that is not `opts.vendorId` (case-insensitive, trimmed; a blank vendor
  cell is accepted and not cross-checked); a file over `opts.maxBytes` UTF-8 bytes (BOM
  included). Every refusal returns `header: null, lines: [], skipped: []` and exactly one
  warning. An unquoted decimal comma changes the cell count and is a COLUMNS skip, not a guess.
- **PMI-12 ROWS_SKIPPED** is one warning without a row, added whenever `skipped` is non-empty,
  with counts per reason.
- **PMI-13 serializeInvoiceCsv** writes the vendor column as `header.vendorId`, hours with
  `minutesToHours`, money with `centsToDecimal`, every cell through `csvCell`, CRLF rows with a
  trailing CRLF. `csvCell` also neutralises a cell whose first non-blank character is a formula
  start (`" =1"` becomes `"' =1"`), since spreadsheets may ignore the leading space.
- **PMI-14 invoiceFromWorklogs** keeps the architecture signature and adds an optional fourth
  argument `{ invoiceNumber?, vendor? }`. Core cannot read a clock or a counter, so it cannot
  invent "a new invoice number per generation" (section 7, Own data): the default is
  `WL-<startYYYYMMDD>-<endYYYYMMDD>` and the own-data use case passes a fresh number for each
  generation (for example the default plus `-<n>`). The vendor cell defaults to blank, which the
  parser accepts without a cross-check; the adapter's `vendorId` is applied at parse time.
  Worklogs are grouped by (ticket upper-cased, person, role) with `started` on a UTC day inside
  the inclusive period; groups that could not parse cleanly are left out instead of written as
  rows that would be skipped (no own-property card rate for the role, ticket not a Jira key,
  blank or formula-like person or role, minutes not a positive integer, amount beyond the 2^53
  guard). Lines are sorted by ticket, person, role (code-unit order), numbered from 1, capped at
  200, and described as `Worklogs on <KEY>`. An invalid period or invoice number throws
  RangeError.
- **PMI-15 Not enforced in core:** description length (the store's VARCHAR(255)) is left to the
  repo adapter; core keeps the text unchanged so that parse(serialize(x)) = x.

### fixtures-golden-receipt-demo

- **FGR-1 Demo date rule (resolves D-014).** For an anchor day `a` (the last day of the
  "November" period): November = `[a - 29, a]` (the rolling 30 days, so 2026-11-01..2026-11-30
  at the test anchor), submitted `a + 1` 09:00Z. October = `[a - 45, a - 15]` (31 days,
  2026-10-16..2026-11-15 at the test anchor), submitted `a - 14` 09:00Z, its contest opened
  `a - 12` 14:00Z. The two periods share 15 days. Line 17's 40 hours (CHK-117, tomas) were logged
  on November days 1..5, inside both periods, and October line 7 billed the same person and
  ticket: that is the billed-twice row. Every other November line bills its own ticket
  `CHK-(100 + lineNo)`, and every other October line bills `CHK-(200 + lineNo)`, so no other
  person+ticket pair is shared. All date arithmetic is integer civil-day arithmetic on the anchor
  string (`addDays`, exported for the harness and the CLI); there is no `Date` in the fixture.
  The anchor must be a real calendar day, otherwise `demoFixture` throws.
- **FGR-2 What makes each flagged line flag, and only it.** Line 9 (leo, CHK-109): the ticket
  is held by someone else and has no footprint or worklog by leo (NO_FOOTPRINT, PARTIAL). Its
  Fair-Pay counter-evidence is Jira-only: CHK-109 was reopened in the period, and leo commented on
  the same-epic sibling CHK-111 (two items, REOPENED_IN_PERIOD and COMMENTED_ON_SIBLING). Line 17:
  billed twice, as above; its epic (CHK-2) carries no comment footprints at all, so Fair-Pay finds
  nothing for it and the 7d short-pay gate is not held by OPEN_FAIR_PAY. Line 30 (mei, CHK-130):
  the ticket is in project CHK but in epic CHK-3, which is not in `sow.scope.epics`
  (OUT_OF_SCOPE). Line 34: milestone `MS-SEV1`, `<= 5` open Sev-1 bugs; `countsBefore` = 8,
  `countsAfter` = 5. Clean lines bill the card rate exactly, for rostered people (roster from
  `a - 365`, open-ended), on in-scope tickets with assignee, worklog and transition footprints
  and same-day worklogs well before submission. The cap is $750,000. The fixture test checks
  this at the test anchor and at four other anchors (year end, leap day, month boundaries).
- **FGR-3 Fixture extras.** `DemoFixture` also carries `epics` (key, name, in scope) and
  `sev1Bugs` (CHK-150..CHK-157, the eight bugs the milestone counts; step 6 closes three) for
  the M3 seeder. `counterEvidence.siblings` maps every ticket to the other tickets of its epic.
  Invoice numbers are `BL-<period end as YYYYMMDD>` (BL-20261130 and BL-20261115 at the test
  anchor), so each anchor has distinct, stable ids. The October snapshot is stored data, not a
  match result: its contested line carries a hand-written NO_FOOTPRINT verdict.
- **FGR-4 Golden harness.** `test/golden/harness.ts` submits (SUBMIT gate, START_MATCH), then
  runs the frozen script steps in order: 3 matches all lines with `countsBefore` and attaches
  Fair-Pay to FLAGGED lines (D-012); 4 and 7e call `releaseUndisputed` with `seq` = releases so
  far and fixed instants `a + 1` 10:00Z / 16:00Z; 6 re-matches with `countsAfter` against the
  current ledger (October rows plus November's own release rows, which billedTwice ignores) and
  sends RECHECK to every FLAGGED, CONTESTED or REJECTED line; 7a evaluates SHORT_PAY, tries it
  on every FLAGGED or REJECTED line (each is refused with GATE_REFUSED carrying BUYER_ARREARS),
  then answers the October contest; 7d applies SHORT_PAY to every FLAGGED or REJECTED line
  (only line 17); 7f evaluates CLOSE and moves the invoice to CLOSED. The golden test runs the
  whole script once with the October contest UPHELD and once REJECTED; the figures are the same.
  `scripts/demo.ts` is a copy of this logic (scripts import from src only) that upholds, prints
  the text receipt after each step, and exits 1 if any step disagrees with the script table.
- **FGR-5 Receipt.** One model feeds all three formats, so totals cannot disagree: title,
  vendor, period and invoice state; a totals table (Invoiced, Released, Held, Disputed,
  Credited, each `formatCents` of `invoiceTotals`); line counts per state; one row per line in
  `lineNo` order (state, description, person, ticket or milestone id, hours, the five buckets,
  and the rule ids of the verdicts that are not SUPPORTED). Free text is flattened to one line
  and cut to 120 characters (invoice number and vendor to 60). ADF is `{ type: 'doc',
  version: 1 }` with headings, paragraphs and tables and never an empty text node. Markdown
  escapes backslash, pipe, asterisk, backtick, square and angle brackets and `#`, and any
  underscore that is not between two word characters.
- **FGR-6 summaryMd.** "Flagged" in the summary means an open exception: a line in FLAGGED,
  CONTESTED or REJECTED, listed by `lineNo` (state, disputed of invoiced, objecting rules,
  description cut to 80). At most 20 are listed; the budget check reserves room for the
  "_and N more flagged lines_" footer, so the result is always at most 8,000 characters (a final
  slice guards the bound even if that arithmetic were wrong).
- **FGR-7 Scorecard definitions.** The caller passes one vendor's invoices.
  `vendorCleanLineRate` = matched lines (state not PENDING) whose latest verdicts contain no
  objection (all SUPPORTED, or none) / matched lines. A conceded or credited line keeps its
  finding and is not clean; a milestone line that passes on recheck is clean.
  `buyerOverturnRate` = contests UPHELD / contests answered (UPHELD + REJECTED); OPEN contests
  are not yet decided and are left out. Both are fractions in [0, 1], unrounded; a zero
  denominator gives 0, never NaN. On the finished demo (October upheld): clean 42 / 46,
  overturn 2 / 2.

### integration (M1)

- **INT-1 Type changes applied to `types.ts`.** The packages recorded three changes they could
  not make while `types.ts` was frozen; the integration made them, all additive and optional so
  every architecture signature still type-checks unchanged:
  `RuleContext.invoiceLines?: readonly InvoiceLine[]` (RMF-3; `matchInvoice` always sets it,
  `billedTwice` reads it directly, `InvoiceLinesContext` stays as a deprecated alias);
  `LinkedPage` and `CounterEvidenceInput.linkedPages?` (RMF-13; `FairPayInput` is now an alias
  of `CounterEvidenceInput`); and `{ type: 'CONTEST'; at?: IsoInstant }` in `LineEvent`
  (SGR-1). `applyLineEvent` records `ev.at` as `contest.openedAt`, so the architecture's own
  signature can now stamp a real instant; `applyLineEventAt` still exists and its `at` wins.
  `CONTEST_OPENED_AT_UNSET` is written only when neither is given. PMI-11 (refusals reuse
  HEADER_MISMATCH) is left as it is: section 3 itself names HEADER_MISMATCH for semicolons,
  decimal commas and vendor mismatch, so no new warning code was added.
- **INT-2 One replay for the golden test and the demo.** FGR-4 had the event-script replay
  twice (test/golden/harness.ts and a copy in scripts/demo.ts). It now lives once in
  `src/core/fixtures/replay.ts` (pure: every instant derives from the anchor), with
  `judgePath(replay)` reading the prose figures of the judge path (30 clean / 4 flagged /
  $86,400; $77,280; line 17 $4,800 linked to October; line 34 $2,400 payable; BUYER_ARREARS;
  $1,440; $480; $4,320; paid $81,600, credited $4,800, close allowed) off the engine's state.
  `src/core/fixtures/demoScript.ts` holds the step table and `JUDGE_PATH_EXPECTED` for the
  demo and the M6 JUDGES.md generator; `test/golden/script.ts` keeps its independent
  normative copy and `test/golden/judgePath.test.ts` asserts the two are equal, that the
  engine produces the figures (both contest answers, five anchors), and that
  `npm run demo` exits 0 and prints them (and exits 1 on a bad anchor). Step 7c now passes the
  contest instant (`a + 1` 13:00Z), so no placeholder appears in the replay.
- **INT-3 Purity guard.** `test/core/purity.test.ts` scans `src/core` (comments stripped) for
  `@forge/*` imports, `Date.now()`, a zero-argument `new Date()`, randomness, `process.`,
  "not implemented" stubs, and imports leaving `src/core` other than `node:crypto`.
  `lateEvidence`'s `new Date(ms).toISOString()` formats an instant derived from its inputs and
  reads no clock, so it is allowed.
- **INT-4 Test matrix coverage (section 3).** Every M1 row has named tests:
  money -> `test/core/money.test.ts`; csv (and the added csv rows) -> `test/core/csv.test.ts`;
  rules 9 x 6 -> `test/core/rules/<rule>.test.ts` (fires / does not fire / boundary / missing
  data / disabled / evidence refs in each); match, fairpay, lineMachine, gates, arrears,
  release, ids, invoiceMachine, receipt, scorecard, worklogInvoice -> same-named files under
  `test/core`; golden -> `test/golden/demo34.test.ts` and `judgePath.test.ts`; property rows ->
  `test/property/*` (conservation, release, match shuffle, re-import, csv and money round
  trips); traps -> `test/traps/traps.test.ts` (one named case per T01..T20). The worklog row
  "`parseInvoiceCsv(invoiceFromWorklogs(x))` matches clean" was only checked as "parses clean";
  `worklogInvoice.test.ts` now matches the parsed invoice against the same worklogs (every line
  SUPPORTED) and shows a second generation after release is BILLED_TWICE (section 7, Own
  data). The rows `usecases/*`, `adapters/*`, `manifest/*` and `relay/*` test code that M1
  does not contain (section 8: use cases, repo, validator, seeder and manifest are M2 to M5);
  their tests are written with that code, not as placeholders now.

### M1 review fixes (2026-12-03)

The M1 review left failing tests under `test/adversarial/`. Each finding was reproduced before it
was fixed. The adversarial tests stay as regression tests and now assert the fixed behaviour.
Where an entry supersedes an earlier one, the earlier one is named. ARCHITECTURE.md section 3
(Arrears, Gates, the RELEASE row) and section 8 (M1 row) were updated to match, and section 10
item 11 lists these changes.

- **REV-1 No line is SETTLED with an OPEN contest; a $0 rate flag no longer exists.** Reproduced:
  0.02 h at $120.01 against a $120.00 card rounds to the same $2.00. rateDrift returned PARTIAL
  with 0 at issue, so the line was FLAGGED. CONTEST then RELEASE settled it with the contest still
  OPEN. UPHOLD and REJECT were then refused, and BUYER_ARREARS held every other invoice of the
  vendor for good. Fixes: (a) RELEASE leaves a line whose contest is OPEN in CONTESTED with held 0.
  UPHOLD, CONCEDE or a passing RECHECK then settle it through the "CLEAN with held 0 is SETTLED"
  rule (SGR-4), and REJECT leaves it REJECTED, where a 0-cent credit settles it. (b) rateDrift
  compares amounts: `invoiced - mulRate(minutes, card)`, and an excess of 0 is SUPPORTED.
  (c) computeArrears skips OPEN contests on SETTLED lines, so stale rows stored before this fix
  cannot block forever (this supersedes SGR-7's "whatever the line state"). (d) CLOSE on the
  invoice itself is refused while the contest is open, because the line is not SETTLED
  (OPEN_EXCEPTIONS). Other rules can still produce a flag whose amount at issue rounds to 0, for
  example lateEvidence on a tiny rate. Such a line stays FLAGGED (the vendor is still asked) and
  the line machine handles it. The conservation property now also checks that no SETTLED line
  carries an OPEN contest. G3 and the specCompliance probe now build that zero flag directly,
  because the CSV row no longer produces one.
- **REV-2 noFootprint counts only evidence made by the cutoff** (supersedes RMF-11's "any
  time"). Reproduced: a comment, or a 1-minute worklog, added after submission cleared a $1,440
  NO_FOOTPRINT on RECHECK. A footprint counts only when its `at` is no later than the lateEvidence
  cutoff, `min(submittedAt, end of periodEnd + graceDays)`, now shared in
  `rules/evidenceCutoff.ts`. A worklog counts only when its `created` is no later than that
  cutoff. An unparseable instant does not count. The vendor answers a NO_FOOTPRINT flag by
  contesting it.
- **REV-3 SUBMIT orders invoices by `submittedAt`, and the parser bounds the period** (supersedes
  D-009's period filter for vendorOwes). Reproduced: moving `period_start` back one day, or to
  1900, hid every unanswered flagged line, and a past `period_end` of 2099 exempted an invoice
  for good. vendorOwes now counts FLAGGED lines on any other invoice of the vendor submitted no
  later than this one. Both instants are written by the adapter, and an unparseable instant
  counts as earlier, so the gate fails closed. `OpenItem.invoiceSubmittedAt` was added (optional,
  additive). The parser also refuses, with HEADER_MISMATCH, a period that ends after the UTC day
  of `submittedAt` or spans more than `MAX_PERIOD_DAYS = 92` days. 92 days is one quarter, so
  quarterly billing still works; the review's example was 62. The demo is unchanged: October is
  submitted at a - 14 and November at a + 1. FGR-1 still holds.
- **REV-4 buyerOwes means "any other invoice of the vendor".** Section 3's Gates text said "an
  earlier invoice", while D-009 and the definitions said "any other". The broad reading is kept.
  An unanswered contest is something the buyer owes whatever its date. The demo's two periods
  overlap (FGR-1), and the buyer controls when it answers. ARCHITECTURE.md now says "any other".
- **REV-5 Milestone fee cap.** Reproduced: a milestone with a $2,400 fee, billed at $24,000 with
  acceptance met, was SUPPORTED. acceptanceNotMet now returns PARTIAL with `invoiced - feeCents`
  at issue when acceptance is met and the line is billed above the fee. When acceptance fails,
  the full amount is already at issue. A fee that is not a safe non-negative integer does not
  cap. RMF-9 ("full fee" = invoiced) is unchanged for the failing case.
- **REV-6 Role upgrade** (supersedes RMF-5 and the reading in TS-5). Reproduced: alice, rostered
  as dev ($120), billed as lead ($200), was SUPPORTED. The card rate is now the billed role's card
  rate, capped by the card rate of the person's roster role. If several roster entries are active
  in the period, the cap is the dearest of their rates, so a promotion inside the period is not
  penalised. If the billed role is not on the card, the roster role's rate is used (the T05
  behaviour is unchanged). With no card rate at all, the card is 0. Trap T05 still passes.
- **REV-7 Rates are own-property lookups.** Reproduced: the roles `constructor`, `__proto__`,
  `toString`, `valueOf` and `hasOwnProperty` made matchInvoice throw a RangeError for the whole
  invoice. `rateDrift.cardRate` uses `hasOwnProperty` and requires a safe non-negative integer,
  so such a role is simply a role with no card rate. worklogInvoice already did the same.
- **REV-8 GateDecision names its gate and invoice.** Reproduced: a RELEASE decision authorised a
  short-pay that the SHORT_PAY gate refused. `GateDecision.gate` and `.invoiceId` were added
  (optional, additive), and evaluateGate always sets both. The line machine refuses SHORT_PAY
  with GATE_REFUSED unless `gate === 'SHORT_PAY'`. The invoice machine requires SUBMIT for SUBMIT
  and ARREARS_CLEARED, and CLOSE for CLOSE. `LineRecord` has no invoice id, so comparing
  `decision.invoiceId` with the line's invoice is the M2 `applyGate` use case's job, written with
  its test.
- **REV-9 An unbalanced quote never swallows rows.** Reproduced: a description starting with `"`
  and never closed absorbed the following rows, and the file still parsed with no skip and no
  warning. readRecords now marks a record broken when its quote is still open at the end of
  input, or when a quoted cell runs over a physical line holding a whole template row (13 or more
  commas). A broken record keeps only its first physical line, is skipped as COLUMNS (visible to
  both sides), and reading resumes on the next physical line. Known cost: a real multi-line
  quoted description whose continuation line has 13 or more commas is also skipped as COLUMNS.
  It is visible and never silent.
- **REV-10 Ids upper-case ASCII letters only.** Reproduced: `'ınv-7'` (dotless i) and `'INV-7'`
  had the same invoiceId, so a second invoice hid behind the first one's paid ledger.
  `asciiUpper` is used for invoice numbers (invoiceId, stableLineId, the MIXED_HEADER check) and
  ticket keys. M2 ingest must look up invoices by `invoiceId`, never by the raw number.
- **REV-11 Core refuses negative amounts.** Reproduced: `pendingLine` built a line with held < 0,
  and a negative line lowered capOverrun's running total. pendingLine and matchInvoice now throw
  RangeError for an `invoicedCents` that is negative or not a safe integer, as mulRate already
  does (PMI-3), and `disputedCents` is clamped to `[0, invoiced]`. The original adversarial test
  asked for both a throw and a returned line with held >= 0 in the same test. Both cannot hold,
  so the test now asserts the throw only. The parser still reports negatives as NEGATIVE.
- **REV-12 Person, role and milestone keys are NFC.** Reproduced: a vendor-typed NFD `José`
  failed NOT_ON_ROSTER and NO_FOOTPRINT against the NFC roster. The parser normalises those
  cells to NFC. The rules compare keys exactly, so the M2 adapters that build the roster,
  footprints, worklogs and ledger rows must also apply `.normalize('NFC')`. That is an M2
  acceptance criterion.
- **REV-13 CI and engines.** M1 includes CI (section 8), but none existed.
  `ci/service-receipt.yml` is a GitHub Actions workflow: `npm ci`, `npm run typecheck`,
  `npm test`, on Node 22.12.0, 24 and 26, with no Forge CLI, no secrets and read-only
  permissions. GitHub reads workflows only from `<repo root>/.github/workflows/`, and this
  package may not write outside `apps/service-receipt/`. The file is therefore kept here, and
  whoever owns the repo root installs it by copying it unchanged to
  `.github/workflows/service-receipt.yml`. Its paths are already relative to the root.
  `test/ci/ci.test.ts` checks the steps, the order, the working directory, the matrix and the
  absence of the Forge CLI. `npm run ci` runs the same two commands locally. `engines.node` is
  now `^22.12.0 || ^24.0.0 || >=26.0.0`, the range vitest 5.1.2 declares, because Node
  22.0-22.11 cannot run `npm test`. README and section 8 say the same.
- **REV-14 lateEvidence fails closed.** A backing worklog whose `created` does not parse counts
  as late. A worklog by the person on the ticket whose `started` does not parse counts as
  backing, not dropped.
- **REV-15 Release parts** (supersedes SGR-9's "pass the pre-release snapshot"). Reproduced: after
  an interruption between the line update and the ledger write, only post-release lines remain,
  and core could rebuild neither the ledger rows nor the ERP export. `Release.parts`
  (`{ lineId, amountCents }[]` in `lineIds` order) was added (optional, additive), and
  releaseUndisputed always sets it. The adapter stores the parts with the PENDING `releases` row.
  `releaseLedger(release, snap)` and `toErpCsv(release, snap)` rebuild the rows from the parts
  and either snapshot. Each still throws if the id, the line ids and their order, or the total
  disagree. A release without parts falls back to recomputing from the pre-release snapshot.
- **REV-16 Test-quality findings.** Stricter purity patterns are now in
  `test/core/purity.test.ts`, each with a sample it must catch: `Date()` without `new`, `new Date`
  without parentheses, `performance.`, `getRandomValues`, `randomFillSync`, dynamic `import(`,
  `require(`, `globalThis` process access, and timers or fetch. MATCHED and RECHECK with a
  SUPPORTED result and a non-zero `disputedCents` are pinned in `test/core/lineMachine.test.ts`
  (SGR-3). The ERP line-id order check is pinned in `test/core/release.test.ts`. maxBytes with
  emoji at exactly the limit and one byte over, and with a lone surrogate, is pinned in
  `test/core/csv.test.ts`. The "documents:" tests in `test/adversarial/testquality-gaps.test.ts`
  that pinned the old behaviour now assert the fixed behaviour.
- **REV-17 Use-case, adapter, manifest and relay test rows stay with their code** (confirms
  INT-4). `src/usecases` does not exist in M1, so there is nothing to test yet. These are M2
  acceptance criteria. As soon as `src/usecases` exists, and before any adapter code, the
  interrupted-release test (which can now use REV-15's parts) and the two-actors-releasing test
  are written against in-memory ports. Section 10 says these two must not be skipped. The M2 use
  cases must also check `GateDecision.invoiceId` (REV-8) and NFC-normalise the keys the adapters
  read (REV-12).
- **REV-18 Small cleanups.** The outer `Math.min` in rateDrift was dead code and is gone with
  REV-1's rewrite. The KNOWN_STATES check in gates is kept as a fail-closed guard, and its
  specific message for an unknown state is now tested. worklogInvoice keeps the validated rate in
  the group record instead of casting a second lookup (`as Cents`).

### M5-1 Rovo agent "Checkweigher" and MCP server (2026-12-03)
The core manifest now carries `rovo:agent` checkweigher, `rovo:mcp` service-receipt-mcp and three GET actions
(`get-receipt`, `billed-for`, `vendor-scorecard`). They add no scopes, so they are not a major version change.
Each action reads the work item as the caller before answering, takes the key from the agent's Jira context
first, and writes nothing. `billed-for` also checks that the caller can see each invoice work item it reports.
graph, llm and the assignable agent stay out. The manifest test now checks the Rovo modules instead of their absence.

### M5-2 Teamwork Graph connector in the same app (2026-12-03)
The owner chose to ship the graph inside the existing app rather than a separate "full" variant: one install link,
but installing now needs an organization admin (Teamwork Graph scopes). Added `graph:connector` `sr-receipts`
(one Document per invoice receipt, linked by `issueIdOrKeys` to the request and every billed ticket, whitelist text
with no amounts or names, `ATLASSIAN_WORKSPACE` visibility) and the read scopes for Fair-Pay from the graph
(`jiraWorkItemHierarchy`, `jiraWorkItemComments`, `jiraWorkItemLinkedExternalPullRequests`, verified live on
one-atlas-varf). The push is best-effort after each match and each receipt-changing panel call (4 s cap); the graph
read runs only when a buyer asks on a line. Without a connection nothing is pushed and the core path is unchanged.

### M5-3 Teamwork Graph review fixes (2026-12-03)
Two adversarial reviews. The receipt Document is visible only to named accounts (the request's reporter and the
people who acted on it through the panel), and every push re-checks each one with Jira's permission check
(BROWSE_PROJECTS on the request); anyone who lost access is dropped for good, and a failed check skips the push.
A deleted request deletes its Document (`avi:jira:deleted:issue`). The sequence number is taken before the data is
read and always grows. Milestone text is echoed only for contract milestones with an id-like name. The graph read
labels mentions as mentions (authorship needs the person's account), ignores evidence after the invoice's cutoff,
and reports "unavailable" on any GraphQL error instead of "nothing found".

### ATTR-1 Real-site attribution by account only, and every message says how (2026-12-04)
Judges' critique: on the demo, all worklogs are written by the installing user and people are matched by name in
text, so the 30/4 result proves the demo path, not attribution on a real site. What the adapter did before: it
matched by `accountId` first, but fell back to alias-in-text for every person with an alias, including people who
also had an account. Now `personMatcher` (src/jira/evidence.ts) keeps two disjoint sets: a person with an account
is matched only by account (worklog author, comment author, changelog author, assignee); only a person with an
alias and no account (demo-seeded) is matched by alias in worklog comments, comments and labels. A comment by
someone else that names a real person gives that person nothing.
`Footprint` and `Worklog` gain an optional `matchedBy: 'account' | 'name'` (additive change to the frozen
core types; records built before it fall back to the roster: an account on the roster entry means 'account').
New pure module `src/core/attribution.ts` holds the wording. NO_FOOTPRINT and LATE_EVIDENCE messages and evidence
labels now say "matched by Atlassian account" or "matched by name in the demo data", and a NO_FOOTPRINT that found
nothing says how the person was looked for. Fair-Pay (Jira-sourced) calls an account-matched comment the person's
own ("X commented on CHK-14 …") and a name-matched one a mention ("A comment on CHK-14 … names X"). Fair-Pay item
ids depend only on the first evidence ref, so existing items keep their ids and states. `findCounterEvidence`
takes the SOW as an optional fourth argument for the fallback. The Teamwork Graph read (fairPayGraph.ts) already
counted authorship by account only and labelled name matches as mentions; it is unchanged. Tests:
test/adapters/attribution.test.ts (both kinds of people, through the real adapter and the rules).
The live site still shows the old wording until the next deploy.

### OWN-1 Own-data check on the admin page (2026-12-04)
"Try it on your own project": project key, period (default 30 days, 1 to 90) and one hourly rate. The resolver
(admin-only guard, plus a BROWSE_PROJECTS check as the user on that project) reads the worklogs as the app with a
JQL search (`worklogDate` in the period, paged) and each issue's worklog list (embedded when complete, else the
worklog endpoint filtered by start time, paged). It stops at 300 worklogs or a 12 s budget, inside the 25 s
resolver limit, and says so. Roster = worklog authors by account (`personKey` = account id when it fits the
80-character column, else a hash; names from Jira). Vendor `own-data-check` "Your team (own-data check)", SOW
`own-data-sow` scoped to the project, one role and rate, cap = the invoice total, no milestones, demo = 0. The
invoice is drafted by `invoiceFromWorklogs` (one line per person per ticket, number `OWN-<KEY>-<YYYYMMDD>`) and
stored like any invoice but with `issue_key` NULL and source `own-data`. The normal `match-q` worker then runs every
rule against real Jira evidence; the admin page polls a summary (counts per state, flagged lines with reasons and
ticket links, the first clean lines with how they were attributed). Each check replaces the last;
"Clear own-data check" calls `resetVendorData('own-data-check')`. Nothing is written to Jira. The demo vendor is
untouched, and the admin is not added as a contact of the new vendor, so demo ingest attribution is unchanged.
The graph push skips it (no request), and Rovo `billed-for` skips it (no work item to check).
Rules that assume seeded data: none read demo-only fields, but on own data the roster, rates, scope and cap are
built from the same worklogs, so NOT_ON_ROSTER, RATE_DRIFT, OUT_OF_SCOPE (unless a ticket disappears before the
match) and CAP_OVERRUN pass by construction, and LATE_EVIDENCE cannot fire because the period ends today and the
cutoff is the submission instant. BILLED_TWICE cannot fire because the ledger is empty. The check demonstrates the
pipeline and account attribution on real data; it is not an audit, and the page and JUDGES.md say so.
The admin resolver now passes `payload` to handlers (it passed only `context` before). The meta record is KVS
`own-data`. No scope was added. Tests: test/usecases/ownDataCheck.test.ts.

### PANEL-LAG Re-check waits for Jira's search index (2026-12-04)
Seen live on SRVI-3: "Close three critical bugs" said "No line changed." because Jira's search lagged the
transitions by more than the resolver's ~15 s wait. A manual re-check a minute later worked. `recheck` and
`demoCloseBugs` now also return `milestonePending` (an open milestone line still has a non-SUPPORTED
ACCEPTANCE_NOT_MET verdict). When a call reports no change while a milestone is pending, the panel shows "Waiting
for Jira's search to catch up…" and calls `recheck` every 5 s for up to 90 s. It stops as soon as a line changes,
then shows the usual message. If the index still has not caught up, it adds a hint to re-check again in a minute.
Each call stays a short resolver call. The same applies to the plain "Re-check against Jira" button. Test:
test/adapters/panelActions.test.ts.

### GRAPH-COPY Teamwork Graph copy is conditional (2026-12-04)
The admin page's "3. Teamwork Graph" section said "Each receipt is written to the Teamwork Graph…" even when the
connector was not connected. It now says "Once an organization admin connects it, each receipt is written… Until
then nothing is written to the graph" when not connected, and the old wording only when connected. JUDGES.md and
SUBMISSION.md now say the same: graph read verified live, Documents written only after Connect ("Teamwork Graph,
both ways" was removed).

### DOCS-1 Judge-facing docs (2026-12-04)
JUDGES.md has a 3-minute path (5 steps with expected figures) above the full path. It also covers the own-data
check, how people are matched, a "Why each permission" table (five scopes are mainly for the demo seeding), and an
"Honest limits" section. SUBMISSION.md has "How it differs", "Claims → code → test", "Criterion → evidence" and
"Honest limits". Test count is 974.


### GRAPH-CAPS Connector capabilities match what the code does (2026-12-04)
The admin Connect dialog showed "The connector does not replicate source data permissions. Ingested data is visible
to every user in your workspace" and "Does not remove existing data", because the manifest declared
`replicatesPermissions: false` and `syncFidelity: upsert`. Both were wrong: every receipt Document carries USER
principals for the people who can browse the request (re-checked with Jira before each push), and the Document is
deleted when the request is deleted (`avi:jira:deleted:issue`). The manifest now declares
`replicatesPermissions: true` and `syncFidelity: mirror`, fixed before the connector was first connected.

### GRAPH-ICON Connector icons inline (2026-12-04)
Rovo Search rendered the connector icon of a receipt Document as `<img src="resource:sr-assets;graph-light.svg">`, a broken
image: it uses the manifest's `icons` strings as-is, and Atlassian's manifest reference shows URLs there. With no public
host (and no wish to add one), the manifest now carries the same SVGs inline as `data:image/svg+xml;base64,…` URIs.
`forge lint` accepts them; the files in `assets/` stay the source.

### GRAPH-PUSH-NOTE Push result names what was written (2026-12-04)
"1 of 2 receipt(s) accepted" read like a failure, but the October invoice is seeded history with no Jira request, so it
can never have a Document. `pushReceipts` now returns each invoice number with its result; the admin page says
"Written to the Teamwork Graph: BL-20261203. Not written (no Jira request, seeded as payment history): BL-20261118." and
the status row for such an invoice says the same instead of "Not pushed yet". The connect instruction now follows the
real admin path (Connectors → Add connector), verified live.

## Dec 17 2026

- **D17-1 "Set up demo" falls back through the service templates a site offers.** The Advocate's fresh-site run on
Dec 8 showed that sites created now no longer offer `simplified-it-service-management`; Service Receipt created SRVI
from that one template, so on a new site setup would stop at step 1. `createProject` now takes a template list
(`SERVICE_TEMPLATES`, the same order The Advocate uses; `SOFTWARE_TEMPLATES` for CHK) and, when Jira answers "The
project template specified does not exist", retries the same key with the next template; any other 400 still moves on
to the next key. When none exists the step names the cause ("Is Jira Service Management installed?") instead of a
raw Jira message. Two tests in `test/seed/jiraSeed.test.ts`; 976 tests. Deployed as production 3.4.0 (eligible for
Runs on Atlassian). Not yet walked on a brand-new site.
