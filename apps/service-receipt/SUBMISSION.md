# Service Receipt: Devpost submission draft

**Category:** Apps for Business Teams
**Tagline:** Pay vendors for the work that happened, checked line by line against Jira, and argue only about what is really in doubt.
**Video:** https://youtu.be/N211AVyJ97g (4:36, public; file `videos/out/service-receipt.mp4`)
**Install link:** [Install Service Receipt](https://developer.atlassian.com/console/install/5b867793-6c39-43a6-9e52-25c929e62b3a?signature=AYABeC0AIrQmXefTx2PwIjPUSzcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB1%2FgCg9z8T9UK1%2F%2Bhfww2gQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDFdNZU6OS2Eh4T9XagIBEIA7BrQVtnhHBOIlV8rU6%2BjcaVj8q1BTqMcLh4FWJ8VhmPZ58dY25%2BYU%2FRm6%2F7LiB%2Bwxq1GKSD6u7mXVLxEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFhOwtlVomzHLvMb2UeZ%2B1zAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMpjOvlY7MZ0ItLXmMAgEQgDv2C2HHhUnpYLlcOsGGA%2FtuDA8RybbarkwJBu%2FQmcUKWCBKfYTLhZ%2Fd1JpVL4rlsuH321aBEnpvvEFU%2FAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEATicrQ1inm1tNhj7mJLfqsQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzJXhVD%2F2PAH6OudKcCARCAO%2FXsN%2F3xDtkry81MDX59yqhG%2BEk3vdjKeMAKUldGj2sSnQeSEIF0cQqCe41lQjLZ0IDEFt7FDQJudVG9AgAAAAAMAAAQAAAAAAAAAAAAAAAAAJ4laUcMic0V4gjjMf%2BJSJL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIn7W7citawJFVasuL2Dh1ht%2FgOdsbxKD9iANKbbaLVIoMTFsI6xbdwQ4FhYSeZHijikE4bEGVx8bzSrYNrEa5%2FgGQ%3D&product=jira) (Jira; an organization admin installs it)
**Code:** https://github.com/PRIEST099/service-receipt
**Judge guide:** [JUDGES.md](JUDGES.md) (a 3-minute path, the full path, the own-data check, why each permission, honest limits)

## Inspiration
Companies pay agencies and contractors from invoices that nobody can check line by line. The check would mean opening every ticket and timesheet, so invoices either get paid as they are, mistakes included, or the whole invoice is frozen over one doubtful line and the vendor waits weeks. Yet when the vendor works in the buyer's Jira, the proof is already there: tickets, logged hours, comments, bugs.

**The cost is real:**
- Nearly 1 in 5 supplier invoices (18.4%) hits an exception in accounts payable ([Ardent Partners, Jan 2026](https://payablesplace.ardentpartners.com/2026/01/state-of-epayables-part-nine-ap-benchmarks-and-best-in-class-performance/)).
- Late payment costs the UK economy almost £11bn a year, and firms that chase it spend an average of 86 staff hours a year doing so ([London Economics for the UK government, Jul 2025](https://assets.publishing.service.gov.uk/media/688a089a6478525675738ff9/late_payments_research_impact_on_uk_economy.pdf)).
- Billing that nobody checked against delivered work is a known failure: in the UK electronic-tagging case, Serco repaid £68.5m and G4S £108.9m for monitoring that had ended or never happened (National Audit Office, 2013).
Sources and verification notes: `13-external-evidence.md`.

## What it does
Service Receipt checks every line of a vendor invoice against the vendor's real work in Jira before anyone pays.
- **Line by line:** nine plain rules: billed twice, not on the roster, rate drift, out of scope, cap overrun, late evidence, milestone acceptance, and no footprint on the ticket, plus an optional accepted-before-the-period check that is off by default. Each flagged line says why in plain English, says how the person was matched, and links the evidence.
- **People are matched by account:** on a real site, a person counts only through their own Atlassian account: their worklogs, comments, status changes and assignments. A comment by someone else that names them does not count. The demo's seeded people are not Jira users, so the demo matches them by name and says "matched by name in the demo data" on every line.
- **Clean lines are paid the same day:** "Release undisputed" pays everything nobody disputes, so the vendor is never held hostage by one line.
- **Milestones follow Jira:** a milestone fee due "when there are at most 5 open critical bugs" becomes payable once the bugs are closed and Jira is re-checked; nobody has to edit the invoice.
- **Fair to both sides:** before a cut, **Fair-Pay** looks for evidence that a flagged line may be legitimate, as a prompt for the buyer. The vendor can contest a line (a demo button for now). A **Jira workflow validator** refuses the short-pay or the close while the buyer still owes the vendor an answer, and the vendor cannot invoice again while it owes the buyer one.
- **Try it on your own project:** the admin page builds an invoice from any project's recent worklogs, with people taken from the worklog authors by account. It runs the same rules against the same Jira evidence and shows the receipt. It writes nothing to Jira.
- **Teamwork Graph:** Fair-Pay reads the graph live. It walks a flagged ticket's epic and sibling tickets for the billed person's own comments and pull requests, and for comments that name them (labelled as mentions), up to the invoice's evidence cutoff. The app also ships a `graph:connector`. Once an organization admin connects it, each receipt is written as a Document linked to its request and every billed ticket. The Document holds the invoice, period, status and open questions, never amounts or names, and only the people who work the invoice can see it. Until someone connects it, nothing is written. Both are verified live: the read finds the comment that names the billed person, and after Connect the SRVI-3 receipt was written and is found in Rovo Search.
- **Ask it:** the Rovo agent **Checkweigher**, also exposed as an MCP server, answers "where does this invoice stand?", "what did we pay for CHK-14?" and "how does this vendor usually bill?" from the receipt.

## How it differs
- **From timesheet invoicing (Tempo-style billing):** those tools turn the vendor's own hours into an invoice. Service Receipt works from the buyer's side. It takes an invoice someone else wrote and checks each line against what happened in the buyer's Jira, including work the timesheet does not show: who commented, who moved the ticket, and whether a milestone's bug count passed.
- **From legal e-billing review tools:** those check invoice lines against billing guidelines (rates, task codes, block billing). Service Receipt checks them against the work itself, using the work items, worklogs and comments in Jira. It also uses Jira's own workflow to stop the payment step.
- **From two-party sign-off apps:** those record that both sides approved. Service Receipt decides line by line with written reasons. It pays the clean part at once. It makes each side answer the other before the next step: the buyer cannot short-pay while it owes an answer, and the vendor cannot invoice again while it owes one.

## How we built it
Entirely on Atlassian Forge: UI Kit issue panel and admin page, Forge SQL (18 tables, guarded updates, integer cents), async queues for matching and setup, a function workflow validator plus an issue-updated trigger, Rovo agent, actions and MCP, and a Teamwork Graph connector with curated graph reads. The engine is pure TypeScript with no clock, randomness or I/O. It is tested by 974 automated tests: unit tests, fast-check properties, a 20-trap CSV suite, the golden judge path replayed end to end, adversarial review tests, attribution tests with both kinds of people, and the own-data check against a fake Jira. "Set up demo" builds a realistic site in about a minute: a service project for invoices and a Checkout project with 55 issues and 117 backdated worklogs. "Replay the demo from the start" resets it for the next viewer.

## Claims → code → test

| Claim | Code | Test |
|---|---|---|
| 30 clean, 4 flagged, $9,120 disputed; $77,280 released; $81,600 paid, $4,800 credited | `src/core/fixtures/demo.ts`, `src/usecases/runMatch.ts`, `src/usecases/release.ts` | `test/golden/demo34.test.ts` ("step 3: 30 CLEAN and exactly lines 9, 17, 30, 34 FLAGGED…"); `test/usecases/judgePathUseCases.test.ts` ("reproduces every figure of the event script…") |
| Jira itself refuses the short-pay while the buyer owes an answer | `src/validators/gate.ts`, `src/core/gates.ts` | `test/adapters/gateValidator.test.ts` ("refuses Short-pay approved with the BUYER_ARREARS reason while October is unanswered"); `test/adapters/panelActions.test.ts` ("Approve short-pay shows Jira's own refusal word for word…") |
| Real people are matched only by account; demo people by name, and every message says which | `src/jira/evidence.ts` (`personMatcher`), `src/core/attribution.ts`, `src/core/rules/noFootprint.ts`, `src/core/fairpay.ts` | `test/adapters/attribution.test.ts` ("records written by someone else that name a real person give that person nothing", "NO_FOOTPRINT flags a real person who is only named in text…") |
| The engine runs on your own project's worklogs, by account, without writing to Jira | `src/usecases/ownDataCheck.ts`, `src/core/worklogInvoice.ts`, `src/resolvers/admin.ts` | `test/usecases/ownDataCheck.test.ts` ("drafts the invoice by account, runs the real rules on real evidence…", "never touches the demo vendor…") |
| No floats: integer cents, round half up | `src/core/money.ts` | `test/core/money.test.ts`; `test/property/money.property.test.ts` |
| Core is pure: no clock, randomness or I/O | `src/core/*` | `test/core/purity.test.ts` ("core imports only core modules and node:crypto") |
| Clean lines release once even with two actors or an interruption | `src/usecases/release.ts` | `test/usecases/release.test.ts` ("two actors releasing at once release the money once", "finishes a release interrupted…") |
| A milestone becomes payable when Jira's bug count passes, even if Jira's search lags | `src/core/rules/acceptanceNotMet.ts`, `src/resolvers/panel.ts` (`milestonePending`) | `test/core/rules/acceptanceNotMet.test.ts`; `test/adapters/panelActions.test.ts` ("recheck tells the panel a milestone still waits on Jira…") |
| Fair-Pay graph read counts authorship by account only; mentions are labelled | `src/graph/fairPayGraph.ts` | `test/graph/graph.test.ts` ("counts authorship only by account; a name in the text is a mention…") |
| The receipt Document carries no amounts or names | `src/graph/receiptDoc.ts` | `test/graph/graph.test.ts` ("is linked to the request and every billed ticket, and carries no amounts or people") |
| Checkweigher answers from the receipt and hides invoices the caller cannot see | `src/rovo/actions.ts` | `test/rovo/actions.test.ts` ("billed-for lists the lines that billed a ticket, and hides invoices the caller cannot see") |

## Criterion → evidence

| Criterion | Where to look |
|---|---|
| **Technological implementation** | Forge-native throughout: SQL, queues, a workflow validator that makes Jira return the refusal, a trigger, Rovo agent and MCP, a graph connector and graph reads. A pure engine with 974 tests. The own-data check runs the same pipeline on a real project. The live run log is in M3-LIVE.md. |
| **Design** | One panel on the invoice request: totals, a line table, plain-English reasons with evidence links, and the gates explained before they are pressed. The admin page has a setup checklist, demo controls, a replay, the graph status and the own-data check. Loading, error and empty states are on every path. |
| **Potential impact** | Accounts payable for agencies and contractors who work in the buyer's Jira. Same-day payment of the clean part, and disputes narrowed to named lines. The own-data check shows it on a judge's own project in a minute. |
| **Innovation** | It checks invoices against the work in Jira, not against the vendor's timesheet. Jira's own workflow enforces fairness to both sides, and Fair-Pay looks for the vendor's side before a cut. |
| **Presentation** | JUDGES.md: a 3-minute path with expected figures, a full path, why each permission, and honest limits. Then the video. |

## Honest limits
- **The demo data is seeded.** Its six people are not Jira users. Every worklog and comment is written by the installing user and names the person, so the demo matches people by name, and the panel says so. Real sites match by account only. The own-data check shows that on the judge's data, but its invoice is drafted from the same worklogs, so most rules pass by construction.
- **The vendor side is simulated.** "Vendor contests (demo)" and "Vendor submits" are demo buttons. In the demo the buyer plays both parts. Vendor portal panels are not built.
- **Install needs an organization admin**, because of the Teamwork Graph scopes. Five scopes exist mainly for "Set up demo"; JUDGES.md lists them.
- **Fair-Pay evidence is a prompt, not proof of hours.** A comment near the work does not show the hours were worked. The buyer decides.
- **The graph write needs an organization admin to click Connect** on each site. On our site it is connected and verified live (Dec 4): the receipt Document is written and Rovo Search finds it. The graph read is verified too.
- **One site, one author.** Every live check ran on one development site. There is no outside run yet.

## Challenges
- The workflow validator also gates the app's own transitions and fails closed, so it must answer fast and never throw.
- Jira's search index can lag transitions by up to a minute. The panel now says it is waiting and re-checks every 5 seconds until the milestone moves.
- Status names are global on a site, so the setup reuses existing statuses instead of creating duplicates.

## Accomplishments
The full judge path runs live on a real Jira Cloud site and matches the golden figures exactly: 30 clean and 4 flagged lines, $77,280 paid the same day, Jira's own refusal of the short-pay, then $4,800 credited and $81,600 paid, every dollar tied to work. With the connector connected, the closed receipt is written to the Teamwork Graph and Rovo Search finds it.

## What we learned
Fairness is a product feature. A tool that only says "cut this" gets ignored; one that also shows the vendor's side, and makes the buyer answer too, gets used.

## What's next
Vendor-side portal panels, ERP export of each release, and richer receipt Documents for Rovo Chat (for example the open questions per line).

## Built with
Atlassian Forge, Jira, Jira Service Management, Forge SQL, Rovo, TypeScript, React (UI Kit), Vitest, fast-check. No external services: eligible for Runs on Atlassian.
