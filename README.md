# Service Receipt (Codegeist 2026, Apps for Business Teams)

An Atlassian Forge app that checks every line of a vendor's invoice against the work actually left in Jira, pays what nobody disputes the same day, and lets Jira itself refuse a short-pay while either side still owes the other an answer. It runs entirely on Atlassian (no outside services).

- **Try it:** [apps/service-receipt/JUDGES.md](apps/service-receipt/JUDGES.md) (install link and a 3-minute path).
- **The write-up:** [apps/service-receipt/SUBMISSION.md](apps/service-receipt/SUBMISSION.md).
- **How it is built:** [ARCHITECTURE.md](apps/service-receipt/ARCHITECTURE.md), [DECISIONS.md](apps/service-receipt/DECISIONS.md), live run log [M3-LIVE.md](apps/service-receipt/M3-LIVE.md).
- **Code and tests:** `apps/service-receipt` (TypeScript, UI Kit; `npm test`). Deploy with `../../forge deploy` (the `forge` wrapper runs the pinned Forge CLI).
- **Demo video source:** `videos/` (Remotion and Kokoro narration; the project renders both this app's video and its sibling's, The Advocate). `videos/recorder` records the live screen of the judge path.
- **Sources** for the figures in the write-up: [13-external-evidence.md](13-external-evidence.md).

Privacy: [PRIVACY.md](PRIVACY.md).
