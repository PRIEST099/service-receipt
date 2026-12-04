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
export const ADV_EXTRA = { diff: 30, rovo: 60, live: 150, outro: 30 };
// Each key scene ends on a clip of the live screen recording of that same step (public/rec/adv.mp4, recorded on
// one-atlas-varf on Dec 4 after Replay by videos/recorder/record-adv.mjs; times in seconds, from public/rec/adv.json).
export const ADV_LIVES: Record<string, LiveShot> = {
  arguments: { src: 'rec/adv.mp4', parts: [[0.5, 17.9, 2.4]], label: "Jira's status button: CLM-1 to Decline proposed, reviewed at once (78/100)" },
  diff: { src: 'rec/adv.mp4', parts: [[17.9, 25.3, 1.2]], label: 'The clause diff, read from Confluence page history' },
  gate: { src: 'rec/adv.mp4', parts: [[27.1, 37.5, 1.5]], label: 'Jira refuses the decline, word for word' },
  settle: { src: 'rec/adv.mp4', parts: [[40, 61.6, 4], [63, 76.4, 2.4]], label: 'Concede, refused again, settled with the letter to the customer' },
  fair: { src: 'rec/adv.mp4', parts: [[92, 99, 2], [160, 169.9, 1.6]], label: 'CLM-2: every argument answered, so Jira lets the decline go out' },
  rovo: { src: 'rec/adv.mp4', parts: [[150, 160, 1.6]], label: 'Teamwork Graph independence check (four-eyes)' },
  tech: { src: 'rec/adv-search.mp4', parts: [[0, 11.4, 1.4]], label: 'Rovo Search finds the case review the connector wrote to the Teamwork Graph' },
};
