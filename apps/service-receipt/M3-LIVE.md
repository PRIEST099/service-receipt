# M3 live verification: Service Receipt (Dec 3 2026, one-atlas-varf)

## Set up demo (admin page)
All 7 steps ran as the background job `seed-q`. Log: `seed-worker: done` at 14:56:35Z.
- **Projects:** service project **SRVI** "Vendor Invoices (demo)" (company-managed ITSM template) and software project **CHK** "Checkout (demo)".
- **Issues:** 55 (3 epics, 33 November tickets, 11 October tickets, 8 critical bugs labelled `sev-1`), with 117 worklogs, `started` backdated into each period.
- **Comment:** the Fair-Pay comment on CHK-14.
- **Workflow:** "In review" reused the site's existing "In Review"; "Short-pay approved" and "Invoice closed" were added with global transitions; the `sr-gate` validator is on the last two.
- **App data:** the demo vendor, the SOW (scope CHK, milestone JQL `project = CHK AND labels = "sev-1" AND statusCategory != Done`), the October invoice BL-20261118 with its ledger and one open contest.
- **Page summary:** "Invoices arrive in SRVI; the vendor's work is in CHK (55 issues, 117 worklogs)."

## Judge path on SRVI-1
"Vendor submits the November invoice" created SRVI-1, with the admin as reporter, and ingested the CSV. Every figure matches ARCHITECTURE.md section 1:

| Step | Live result |
|---|---|
| 3 | In review: Invoiced $86,400.00, Disputed $9,120.00, CLEAN 30, FLAGGED 4 (lines 9, 17, 30, 34). Line 9 is "No footprint" on CHK-12. |
| 4 | "Released $77,280.00 to the vendor." Held $9,120. |
| 5 | Line 17 "Billed twice": "Tomas Silva on CHK-20 was already billed … Already paid on invoice BL-20261118". |
| 6 | Demo control closed CHK-48, CHK-49, CHK-50. The first recheck saw no change because Jira search lagged the transitions (fixed afterwards: the control now waits until the search reflects the closure). "Re-check against Jira" then gave "1 line(s) changed"; Disputed $6,720. |
| 7a | **"Approve short-pay" → "Jira refused: Service Receipt cannot approve the short-pay yet. Short-pay is on hold: the contest on invoice BL-20261118 (period ending 2026-11-18) line 12 has no answer."** A real 400 from Jira's transition (the sr-gate validator); nothing was credited. "Uphold" on BL-20261118 line 12 gave "Answered … upheld"; short-pay was then blocked by "Fair-Pay evidence on line 9 has been neither dismissed nor conceded." |
| 7b | Line 9 Fair-Pay: "Commented on a related ticket: Leo Martin commented on CHK-14, in the same epic as CHK-12." "Concede: pay this line" → Disputed $5,280. |
| 7c | "Vendor contests (demo)" on line 30 → CONTESTED; "Uphold: the vendor is right" → Disputed $4,800. |
| 7d | "Approve short-pay" → Jira allowed it; request status **Short-pay approved**; Credited $4,800, Held $4,320. |
| 7e | "Released $4,320.00 to the vendor." Paid $81,600, SETTLED 34. |
| 7f | "Close invoice" → status **Invoice closed**; "Paid $81,600.00, credited $4,800.00. Every line has an answer." |

## Other evidence
- **Trigger:** after each Jira transition, `on-issue-updated SRVI-1: SHORT_PAY applied (0)` and `CLOSE applied (0)`. The panel had already applied each action, so the repeat changed nothing.
- **Logs:** no errors.
- **Fixes after the run (redeployed):**
  - Invoice numbers instead of internal ids, and people's names instead of roster keys, in findings, evidence and Fair-Pay.
  - Plain-English evidence tags.
  - The demo bug-closing control waits for Jira search to catch up.
- **Offline:** 931 tests. New: the judge path through the use cases on in-memory storage; the seed runner against a fake Jira (fresh, interrupted then resumed, idempotent re-run); the validator and trigger; and the panel actions, including Jira's refusal shown word for word.
- **M3 DONE criterion (seven-step judge path on a fresh site without the portal; REST transition returns 400 with the refusal): met.**

# Rovo agent "Checkweigher" and MCP server, live (Dec 3 2026, app 2.4.0)

- **Agent:** "Checkweigher" appears in Rovo Chat's agent switcher on one-atlas-varf, with its description ("Explains what a vendor invoice was billed for and where it stands, line by line…").
- **On SRVI-1, "Where does this invoice stand, and what did we pay for CHK-14?":** the agent called `get-receipt` and `billed-for` and answered from the receipt: invoice closed, all 34 lines settled, invoiced **$86,400.00**, released **$81,600.00**, credited **$4,800.00**, nothing held. "For ticket CHK-14 (Shipping options API), you paid a total of $2,880.00. This was billed on line 11 by Ada Okafor for 24.00 hours of work." These match the golden judge-path figures.
- **"How does this vendor usually bill?":** `vendor-scorecard` gave a clean line rate of **91.3%**, $112,680.00 billed across both invoices, $106,920.00 released, $4,800.00 credited, and 2 contests both won by the vendor (buyer overturn rate 100%: the October line 12 and November line 30 contests were both upheld on the judge path).
- **MCP server `service-receipt-mcp`:** deployed with the same three tools. Each tool reads the work item as the caller first; `billed-for` also checks each invoice work item it reports.
- **Offline:** 938 tests (6 new Rovo action tests, manifest test updated); `forge lint` clean.

# Replay the demo, live (Dec 3 2026)

- **Admin page → "Replay the demo from the start":** "The demo is back at the start (reopened CHK-48, CHK-49, CHK-50)."
- **"Vendor submits the November invoice"** then opened **SRVI-2**: 30 clean, 4 flagged, $9,120 disputed, and the October contest on BL-20261118 line 12 open again.
- **Release undisputed:** "Released $77,280.00 to the vendor." **Close three critical bugs:** "Closed 3 critical bug(s) (CHK-48, CHK-49, CHK-50). 1 line(s) became payable." Disputed $6,720.
- **Approve short-pay:** "Jira refused: Service Receipt cannot approve the short-pay yet. Short-pay is on hold: the contest on invoice BL-20261118 (period ending 2026-11-18) line 12 has no answer."
- **Checkweigher on SRVI-2, "What still blocks the short-pay?":** named the unanswered BL-20261118 line 12 ($960.00, pending since November 21) and the 3 lines the vendor still has to answer, including line 9 (no worklogs or comments by Leo Martin on CHK-12).
- SRVI-2 is left at this point (short-pay refused) for the video screenshots; SRVI-1 keeps its Jira status "Invoice closed", but its app data was reset by the replay.
- **Offline:** 941 tests (3 new replay tests).

# Teamwork Graph (Dec 3 2026, app 3.0.0)

- **Deployed** 3.0.0 (major version: new scopes) with `graph:connector` `sr-receipts` ("Service Receipt receipts") and the read scopes; `forge install --upgrade` on one-atlas-varf listed and granted `write/read/delete:object:jira`, `read:graph:issue:jira`, `read:graph:issue-comment:jira`, `read:graph:pull-request:external`, `read:graph:user:atlassian`. "Upgrade complete".
- **Graph read, live from Forge (`api.asUser().requestTeamworkGraph`):** SRVI-2 → line 9 → Details → "Look around CHK-12 in the Teamwork Graph": lozenge "Graph: evidence found", "Teamwork Graph found 1 sign of Leo Martin's work around CHK-12." and the item "Comment on a related ticket: Leo Martin commented on CHK-14, in the same epic as CHK-12" (2026-12-03). The walk: CHK-12 → parent epic CHK-1 (`jiraWorkItemHierarchy` PARENT) → its 21 children (CHILD) → comments on those (`jiraWorkItemComments`), three requests.
- **Connector:** waiting for an organization admin to click Connect in Atlassian Administration (the admin site asked for a fresh sign-in, which only the owner can do). Until then the admin page shows "Not connected" and nothing is pushed.
- **Offline:** 958 tests (17 graph tests). After the adversarial review (3.1.0): mentions are labelled as mentions, evidence after the cutoff is ignored, GraphQL errors make the result "unavailable", the Document is visible only to the reporter and people who acted on the invoice, and contract-unknown milestone text is never echoed. Re-checked live: "Named in a comment on a related ticket: A comment on CHK-14, in the same epic as CHK-12, names Leo Martin".

# Dec 4 2026: full path again (SRVI-3), own-data check, search-lag fix

- **Replay → Vendor submits → SRVI-3:** 30 clean / 4 flagged / $9,120 disputed; "Released $77,280.00 to the vendor."; line 17 "Billed twice … Already paid on invoice BL-20261118"; Jira refused the short-pay word for word; "Answered BL-20261118 line 12: upheld."; line 9 Fair-Pay + Teamwork Graph; "Line conceded"; line 30 contested then "Contest upheld"; "Short-pay applied"; "Released $4,320.00"; "Invoice closed." Totals $81,600 released, $4,800 credited; Jira status "Invoice closed". Screens in `videos/public/live/sr-*.png`.
- **Found and fixed:** "Close three critical bugs" said "No line changed" because Jira's search index lagged about a minute; a manual re-check then flipped the milestone ($6,720). The panel now keeps re-checking for up to 90 s while a milestone is still unmet ("Waiting for Jira's search to catch up…").
- **Own-data check (admin page, project CHK, 30 days, $100/h):** "Read 94 worklog(s) on 32 work item(s) by 1 people", 32 lines, $70,200.00, CLEAN 32, each line "matched by Atlassian account" (the seeded worklogs are written by the app's account, so the roster is that one account). It writes nothing to Jira.
- **Offline:** 974 tests.

# Dec 4 2026: Teamwork Graph connector connected (dev 3.5.0, prod 3.1.0)

- **Connect dialog first showed the wrong badges:** "The connector does not replicate source data permissions. Ingested data is visible to every user in your workspace" and "Does not remove existing data", from `replicatesPermissions: false` / `syncFidelity: upsert` in the manifest. Fixed before connecting (GRAPH-CAPS): the dialog then said "The connector replicates source data permissions." and "Replicates the source data (including adds, updates and deletes)".
- **Connected** in Atlassian Administration → Connectors → Add connector → "Service Receipt receipts [development]" → name "Receipts" → Connect: "Service Receipt receipts [development] by third-party is now connected!". The admin page's **3. Teamwork Graph** section then said "Connected".
- **Push receipts now:** BL-20261203 (SRVI-3) "Pushed", index status "Not indexed yet" at first; BL-20261118 has no Jira request (seeded October history), so no Document. The message used to say "1 of 2 receipt(s) accepted", which read like a failure; it now names what was written and why the other was not.
- **Rovo Search** ("Receipt invoice BL-20261203"): "Receipt: invoice BL-20261203 (Brightline Digital (demo vendor)) · Document · Updated 6 minutes ago … on Jira request SRVI-3. Status: closed. 34 lines: 34 settled".
- **Icon:** Rovo Search showed the connector icon as a broken image, because it uses the manifest string as-is (`resource:sr-assets;graph-light.svg`). The manifest now carries the same SVG inline as a data URI (GRAPH-ICON).

# Dec 17 2026: production 3.4.0, setup template fallback

- **Why:** The Advocate's Dec 8 fresh-site run found that new sites no longer offer the classic service-project template, and Service Receipt's setup used only that one (`DECISIONS.md` D17-1).
- **Deployed:** production 3.4.0. `forge eligibility -e production`: "The version of your app [3.4.0] that was just deployed to [production] is eligible for the Runs on Atlassian program." Offline: 976 tests.
- **Not yet checked live:** production 3.4.0 has not been installed on a brand-new site; the CLI account is not an admin of the Dec 9 test site, so the install there was refused (403).
