# M2 live verification: Service Receipt (Dec 3 2026)

- **App:** `ari:cloud:ecosystem::app/5b867793-6c39-43a6-9e52-25c929e62b3a`, environment `development` (version 2.0.0), installed on one-atlas-varf.atlassian.net in Jira.
- **Install:** `migrate: ran 18 migration(s)` at 11:45:12Z.
- **Issue panel on SPK-1 (a throwaway spike issue):** empty state "No invoice on this request". "Load demo vendor and SOW" → "Demo vendor and SOW loaded (period ending 2026-12-03)", vendor Brightline Digital. "Insert demo invoice" then Preview → "Invoice BL-20261203, 34 lines, $86,400.00, period 2026-11-04 to 2026-12-03".
- **Submit → background match:** the panel showed live progress ("Checking line 20 of 34 against the work in Jira"), then state In review. Result: **34 of 34 lines coloured**: 1 CLEAN, 33 FLAGGED; Invoiced $86,400.00, Released $0.00, Held $86,400.00, Disputed $84,000.00, Credited $0.00. Log: `match-worker: DONE`, no errors.
- **Why 33 flagged:** the demo invoice bills tickets (CHK-101 and others) that the M3 seeder creates; on a site without them the engine correctly finds no footprint. The clean line is the $2,400 milestone, whose acceptance count (open critical bugs ≤ 5) passes on an empty project. The golden 30 clean / 4 flagged result is the M3 acceptance test.
- **M2 DONE criterion: met** (34 lines colour from the real engine against the real site).
- **Created on the site:** app SQL data (demo vendor, SOW, October invoice, November invoice on SPK-1). Removal: uninstall the app.
