# Service Receipt: judge guide

**In one sentence:** before a vendor is paid, Service Receipt checks every invoice line against the work that vendor actually left in Jira. Clean lines are paid the same day. Lines that don't match are held, and the vendor gets a fair chance to answer before anything is cut.

**Why it matters:** companies pay agencies and contractors from invoices nobody can check line by line. The evidence (tickets, worklogs, comments, bug counts) already sits in Jira. Service Receipt reads it, and Jira's own workflow enforces the outcome: a short-pay is refused while the buyer still owes the vendor an answer.

## Install

- **Install link:** [Install Service Receipt](https://developer.atlassian.com/console/install/5b867793-6c39-43a6-9e52-25c929e62b3a?signature=AYABeC0AIrQmXefTx2PwIjPUSzcAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucB1%2FgCg9z8T9UK1%2F%2Bhfww2gQAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDFdNZU6OS2Eh4T9XagIBEIA7BrQVtnhHBOIlV8rU6%2BjcaVj8q1BTqMcLh4FWJ8VhmPZ58dY25%2BYU%2FRm6%2F7LiB%2Bwxq1GKSD6u7mXVLxEAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgFhOwtlVomzHLvMb2UeZ%2B1zAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMpjOvlY7MZ0ItLXmMAgEQgDv2C2HHhUnpYLlcOsGGA%2FtuDA8RybbarkwJBu%2FQmcUKWCBKfYTLhZ%2Fd1JpVL4rlsuH321aBEnpvvEFU%2FAAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEATicrQ1inm1tNhj7mJLfqsQAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzJXhVD%2F2PAH6OudKcCARCAO%2FXsN%2F3xDtkry81MDX59yqhG%2BEk3vdjKeMAKUldGj2sSnQeSEIF0cQqCe41lQjLZ0IDEFt7FDQJudVG9AgAAAAAMAAAQAAAAAAAAAAAAAAAAAJ4laUcMic0V4gjjMf%2BJSJL%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADIn7W7citawJFVasuL2Dh1ht%2FgOdsbxKD9iANKbbaLVIoMTFsI6xbdwQ4FhYSeZHijikE4bEGVx8bzSrYNrEa5%2FgGQ%3D&product=jira). Pick your site and approve the permissions.
- **Site needs:** Jira with **Jira Service Management** (the demo creates a service project for invoices). Rovo is needed only for the Checkweigher agent.
- **Who installs:** an **organization admin**, because the Teamwork Graph scopes require one. The app asks for Jira, service desk and Teamwork Graph scopes plus app storage (each one is explained below). It calls no outside service.
- **Teamwork Graph (optional, one click):** Atlassian Administration → **Connectors** → **Add connector** → "Service Receipt receipts" (under *Other*) → **Next** → give it a name → **Connect**. Nothing is written to the graph before this. Once an organization admin clicks Connect, each receipt is written to the graph as a Document linked to its request and every billed ticket, visible to the request's reporter and the people who acted on it. **Verified live on Dec 4:** connected on one-atlas-varf, the SRVI-3 receipt (BL-20261203) was accepted and is found in Rovo Search as "Receipt: invoice BL-20261203 (Brightline Digital (demo vendor))".

## 3-minute path

1. **Jira settings → Apps → Service Receipt → Set up demo.** Wait about a minute. Expect "Invoices arrive in SRVI; the vendor's work is in CHK (55 issues, 117 worklogs)."
2. **"Vendor submits the November invoice"**, then open the request it links. The Service Receipt panel shows **34 lines, $86,400 invoiced: 30 clean, 4 flagged, $9,120 disputed.**
3. **Release undisputed:** "Released **$77,280.00** to the vendor." Clean lines don't wait for the argument.
4. **Approve short-pay:** Jira itself refuses the transition: "Service Receipt cannot approve the short-pay yet. Short-pay is on hold: the contest on invoice BL-… line 12 has no answer."
5. **Open line 17:** "billed twice", **$4,800**, already paid on the October invoice BL-…, with a link to that line.

The full path below finishes the invoice: **$81,600** paid, **$4,800** credited, invoice closed.

## Full path (about ten minutes)

1. **Jira settings → Apps → Service Receipt → Set up demo.** A checklist runs on its own (about a minute). It creates two projects: **SRVI** (vendor invoices, a service project) and **CHK** (the "Checkout" software project the vendor worked on: 55 work items and 117 worklogs for 6 people), plus a vendor, a statement of work, and the October invoice that was already paid. **The demo creates no users**, so every worklog and comment is written by the installing user and names the person in its text. The panel says so on every line: "matched by name in the demo data".
2. **"Vendor submits the November invoice"** on the same page. This opens a request in SRVI with a 34-line, $86,400 invoice. Open it.
3. **On the request, the Service Receipt panel:** 30 lines turn clean and 4 are flagged, with **$9,120** disputed. Each flagged line says why in plain English, says how the person was matched, and links the Jira evidence.
4. **Release undisputed:** **$77,280** is paid the same day.
5. **Open line 17:** that work was already paid on the October invoice ("billed twice").
6. **Close three critical bugs** (demo control): the milestone on line 34 pays only when "at most 5 open Sev-1 bugs" remain, and there are 8. The panel re-checks Jira, finds 5 open, and the milestone becomes payable: disputed drops to **$6,720**. Jira's search can take up to a minute to see the closed bugs; meanwhile the panel says "Waiting for Jira's search to catch up…" and re-checks every 5 seconds on its own.
7. **Approve short-pay:** Jira itself refuses the transition: "Service Receipt cannot approve the short-pay yet. Short-pay is on hold: the contest on invoice BL-… line 12 has no answer." The buyer owes the vendor an answer from last month.
8. **Answer it (Uphold)**, then open **line 9**: **Fair-Pay** found something that may support the line ("A comment on CHK-14, in the same epic as CHK-12, names Leo Martin (matched by name in the demo data)"). It is a prompt for the buyer, not proof of hours. Concede it.
9. **Line 30 → Vendor contests (demo)** → **Uphold**: the vendor wins that one.
10. **Approve short-pay** now succeeds (status "Short-pay approved", **$4,800** credited). **Release undisputed** pays **$4,320**. **Close invoice**: **$81,600** paid in total, status "Invoice closed".

**Watch it again:** on the admin page, **Replay the demo from the start** reopens the three bugs and resets both invoices, then "Vendor submits the November invoice" opens a fresh request.

## Try it on your own project (own-data check)

On the admin page, **Try it on your own project**: enter the key of any project with worklogs, a period (default the last 30 days) and an hourly rate, then **Check an invoice from these worklogs**.

- The app reads that project's worklogs as the app (at most 300, with a time budget). It does this only for a project you can browse.
- It builds the roster from the worklog authors **by Atlassian account**, with names from Jira. It drafts an invoice with one line per person per ticket, under its own vendor "Your team (own-data check)".
- It runs the same rules against the same Jira evidence as the demo.
- The page shows the receipt summary: lines per state, flagged lines with their reasons and ticket links, and the first clean lines with how they were attributed, for example "Ana Real left 5 footprint(s) on OPS-1 (matched by Atlassian account)."
- Nothing is written to Jira, and the demo is not touched. **Clear own-data check** deletes it.

**What it shows and what it does not:** the invoice is drafted from the same worklogs it is checked against, so the contract rules (roster, rate, scope, cap) pass by construction. It shows the engine and the account-based attribution working on your own data. It is not an audit of your team. A line is flagged only when Jira disagrees by the time of the match, for example when a ticket was deleted.

## How people are matched

- **Real people** (an Atlassian account on the roster) are matched **only by account**: worklog author, comment author, the author of a status change, and the assignee. A comment by someone else that names them never counts.
- **Demo people** (seeded, no account) are matched by their alias in the text of worklogs and comments, and by labels.
- Every verdict and Fair-Pay item says which method was used: "matched by Atlassian account" or "matched by name in the demo data". When nothing is found, it says how the person was looked for.

## Teamwork Graph

- **Read (works without the connection):** in any flagged line's Details, **Look around <ticket> in the Teamwork Graph** walks the ticket, its epic and the epic's other tickets. It looks for the billed person's own comments and pull requests (by account), and for comments that name them, which it labels as mentions. Only evidence from before the invoice's cutoff counts. This read was verified live.
- **Write (once connected):** once an organization admin clicks Connect, each receipt is written to the graph as a Document. It carries the invoice number, period, status and open questions, never amounts or names. Until then the admin page's **3. Teamwork Graph** section shows "Not connected", and nothing is pushed. After Connect, **Push receipts now** writes the demo receipts at once (each change also pushes on its own). The October invoice is seeded payment history with no Jira request, so it has no Document; the page says so. Verified live on Dec 4: the SRVI-3 receipt was accepted and appears in Rovo Search (search "Receipt invoice BL-20261203").

**Rovo (optional):** on the invoice request, open Rovo Chat, switch the agent to **Checkweigher**, and ask "Where does this invoice stand, and what did we pay for CHK-14?" or "How does this vendor usually bill?". The same three read-only tools are exposed as the Rovo MCP server **Service Receipt**.

## Why each permission

| Scope | What it is for | Needed by |
|---|---|---|
| `read:jira-work` | Read tickets, worklogs, comments, change history and bug counts (the evidence); read the own-data project's worklogs | Core |
| `write:jira-work` | Move the invoice request to "Short-pay approved" / "Invoice closed" as the user, so Jira's validator decides. Demo: create CHK tickets, worklogs and comments, and close or reopen the three bugs | Core (transitions) and demo seeding |
| `read:jira-user` | Check that each person who can see a receipt Document can still browse the request | Teamwork Graph write |
| `manage:jira-configuration` | Add the two invoice statuses and attach the `sr-gate` validator to the SRVI workflow | Demo seeding ("Set up demo") |
| `manage:jira-project` | Create the SRVI and CHK projects | Demo seeding only |
| `read:servicedesk-request` | Find the SRVI service desk and its invoice request type | Demo seeding only |
| `write:servicedesk-request` | "Vendor submits the November invoice" raises the request as you | Demo control only |
| `storage:app` | Forge SQL (invoices, lines, verdicts, ledger) and app storage (settings, setup progress) | Core |
| `write:object:jira`, `read:object:jira`, `delete:object:jira` | Write, read and delete the receipt Documents of the "Service Receipt receipts" connector | Teamwork Graph write (only after Connect) |
| `read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:pull-request:external`, `read:graph:user:atlassian` | Fair-Pay's "Look around in the Teamwork Graph": parent and sibling tickets, their comments, linked pull requests, and the people on them | Teamwork Graph read |

Five of the fifteen scopes exist mainly for the demo: `manage:jira-project`, `manage:jira-configuration`, `read:servicedesk-request`, `write:servicedesk-request`, and the seeding half of `write:jira-work`. A production build without "Set up demo" would drop them. The graph scopes are why an organization admin must install the app.

## Honest limits

- **The demo data is seeded.** The vendor's six people are not Jira users. Every worklog and comment is written by the installing user and names the person in its text, so on the demo, people are matched by name. The panel says so on every line. Real sites match only by Atlassian account, and the own-data check shows that on your data.
- **The vendor side is simulated.** "Vendor contests (demo)" and "Vendor submits" are demo buttons: in the demo the buyer plays both parts. Vendor portal panels are not built.
- **Install needs an organization admin**, because of the Teamwork Graph scopes. A site admin alone cannot install it.
- **Fair-Pay evidence is a prompt for the buyer, not proof of hours.** A comment on a sibling ticket shows the person was around the work. It does not show that the billed hours were worked. The buyer decides.
- **The Teamwork Graph write needs an organization admin to click Connect** on each site. It is verified live on our site (Dec 4: Document accepted and found in Rovo Search), as is the graph read.
- **Own-data check:** the invoice is built from the same worklogs, so most rules pass by construction (see above). It reads at most 300 worklogs, and the invoice holds at most 200 lines.

## What is under the hood

- **Forge only:** UI Kit issue panel and admin page, Forge SQL (18 tables), async event queues for matching and setup, a **Jira workflow validator** that gates "Short-pay approved" and "Invoice closed", an issue-updated trigger, Rovo agent, actions and MCP, and a **Teamwork Graph connector** plus graph reads for Fair-Pay.
- **A deterministic engine:** integer cents, no floats; every rule is a pure function with a written reason and evidence links. No LLM decides money.
- **Tests:** 974 automated tests: unit, property-based with fast-check, a 20-trap CSV suite, the golden judge path replayed end to end, an adversarial review suite, attribution tests with both kinds of people, and the own-data check against a fake Jira.
- **Fair to both sides:** the buyer cannot short-pay while it owes the vendor an answer, and the vendor cannot invoice again while it owes the buyer one. Fair-Pay looks for counter-evidence before anything is cut.

## Remove the demo

Uninstall the app, then delete projects SRVI and CHK. The own-data check creates nothing in Jira; **Clear own-data check** removes its app data.
