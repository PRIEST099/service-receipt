// Per-video settings: extra frames per scene, and the live screen recording (or still) that ends a scene.
import type { LiveShot } from './Video';

export const SR_EXTRA = { rovo: 60, live: 150, outro: 30 };
// Each key scene ends on a clip of the live screen recording of that same step (public/rec/sr.mp4, recorded on
// one-atlas-varf on Dec 4 by videos/recorder/record-sr.mjs; times in seconds, from public/rec/sr.json marks).
export const SR_LIVES: Record<string, LiveShot> = {
  submit: { src: 'rec/sr.mp4', parts: [[1.5, 8.4, 1.25]], label: 'The vendor submits: request SRVI-6 opens' },
  match: { src: 'rec/sr.mp4', parts: [[9.5, 13, 1.5], [13, 27.9, 3]], label: 'All 34 lines checked against Jira: 30 clean, 4 flagged' },
  flags: { src: 'rec/sr.mp4', parts: [[38.3, 46, 1.3]], label: 'Line 17: billed twice, with the earlier invoice named' },
  release: { src: 'rec/sr.mp4', parts: [[27.9, 38.2, 1.6]], label: 'One click: $77,280.00 released to the vendor' },
  bugs: { src: 'rec/sr.mp4', parts: [[47.8, 52, 1.4], [52, 68.7, 3.5]], label: 'Three critical bugs closed: the dispute drops to $6,720' },
  gate: { src: 'rec/sr.mp4', parts: [[68.8, 80, 1.5]], label: "Jira's own status menu: the short-pay is refused" },
  fairpay: { src: 'rec/sr.mp4', parts: [[90, 109.4, 2.5]], label: 'Fair-Pay on line 9: the Teamwork Graph finds the vendor\'s side' },
  close: { src: 'rec/sr.mp4', parts: [[109.5, 126.3, 3.2], [126.3, 153.4, 3.2]], label: 'Line 30 upheld, short-pay, release, invoice closed' },
  rovo: { src: 'rec/sr-search.mp4', parts: [[0, 10, 1.3]], label: 'Rovo Search finds the receipt the connector wrote to the Teamwork Graph' },
};
export const ADV_EXTRA = { outro: 0 };
// Each key scene ends on a clip of the live screen recording of that same step (public/rec/adv.mp4, recorded on
// one-atlas-varf on Dec 4 after Replay by videos/recorder/record-adv.mjs; times in seconds, from public/rec/adv.json).
export const ADV_LIVES: Record<string, LiveShot> = {
  propose: { src: 'rec/adv-letter.mp4', parts: [[4.3, 13.2, 1.4], [13.2, 19.6, 1.6]], focus: '30% 45%', label: 'The decline letter, read: the quoted words are in E4, not in E3' },
  arguments: { src: 'rec/adv.mp4', parts: [[0.5, 6, 1.5], [6, 22.5, 2.6]], label: "Jira's status button: CLM-1 to Decline proposed, reviewed at once (78/100)" },
  diff: { src: 'rec/adv.mp4', parts: [[22.5, 24.5, 1.5], [30.4, 32.2, 0.6]], label: 'The clause diff, read from Confluence page history' },
  gate: { src: 'rec/adv.mp4', parts: [[32.9, 44.1, 1.5]], label: 'Jira refuses the decline, word for word' },
  settle: { src: 'rec/adv.mp4', parts: [[46, 68.9, 3.6], [70, 85.6, 2.4]], label: 'Concede, refused again, settled with the letter to the customer' },
  fair: { src: 'rec/adv.mp4', parts: [[99, 106, 2.5], [164.6, 174.3, 2]], label: 'CLM-2: every argument answered, so Jira lets the decline go out' },
  outcomes: { src: 'rec/adv-outcomes.mp4', parts: [[0.5, 21, 2.6]], focus: '12% 18%', zoom: 1.35, label: 'Fair Outcomes, live: outcomes, clauses, the backtest and the board pack' },
  proof: { src: 'rec/adv-proof.mp4', parts: [[0.5, 6.4, 2.4], [13, 21.5, 3.6]], focus: '50% 25%', tag: 'LIVE ON GITHUB · THE PUBLIC REPO', label: 'Seal, then predictions, then score; every case in RESULTS.md' },
  rovo: { src: 'rec/adv-rovo-write.mp4', parts: [[14, 26.5, 3.2], [26.5, 29, 1], [29, 34.4, 3], [39.5, 45.4, 1.5]], focus: '80% 45%', label: "Rovo Chat: the handler's rebuttal, confirmed, then recorded on CLM-1" },
};
