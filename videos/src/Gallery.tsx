// Devpost gallery images: one real screenshot from the live site per image, framed, with a plain caption.
import React from 'react';
import { AbsoluteFill, Img, staticFile } from 'remotion';
import { C, fontFamily } from './lib/theme';

export interface GalleryItem {
  app: 'sr' | 'adv';
  src: string;
  w: number;
  h: number;
  title: string;
  caption: string;
}

export const GALLERY: GalleryItem[] = [
  { app: 'sr', src: 'live/sr-01-submit.png', w: 520, h: 380, title: '1. The vendor submits', caption: 'The admin page opens a Jira Service Management request for the vendor’s 34-line, $86,400 invoice.' },
  { app: 'sr', src: 'live/sr-02-matched.png', w: 282, h: 532, title: '2. Every line checked against Jira', caption: '30 lines match the work and 4 are flagged, each with a reason. $9,120 is in dispute; nothing clean waits.' },
  { app: 'sr', src: 'live/sr-03-release.png', w: 282, h: 415, title: '3. Pay what nobody disputes, today', caption: '“Released $77,280.00 to the vendor.” The 30 clean lines are paid the same day.' },
  { app: 'sr', src: 'live/sr-04-line17.png', w: 624, h: 456, title: '4. Billed twice, with the proof', caption: 'Line 17 was already paid on the October invoice; the receipt names the earlier invoice and the ticket.' },
  { app: 'sr', src: 'live/sr-05-milestone.png', w: 282, h: 205, title: '5. Milestones follow Jira', caption: 'When three critical bugs close, the milestone becomes payable and the dispute drops to $6,720.' },
  { app: 'sr', src: 'live/sr-06-refused.png', w: 282, h: 470, title: '6. Jira itself refuses the short-pay', caption: 'The workflow validator blocks the short-pay while the buyer still owes the vendor an answer from October.' },
  { app: 'sr', src: 'live/sr-07-fairpay.png', w: 626, h: 508, title: '7. Fair-Pay, from Jira and the Teamwork Graph', caption: 'Before anything is cut, the app looks for the vendor’s side, here a comment on a sibling ticket in the same epic.' },
  { app: 'sr', src: 'live/sr-08-contest.png', w: 626, h: 508, title: '8. The vendor can contest', caption: 'Line 30 is contested; the buyer upholds it, and the vendor is paid for that line.' },
  { app: 'sr', src: 'live/sr-09-status.png', w: 530, h: 140, title: '9. Closed in Jira’s own workflow', caption: '$81,600 paid, $4,800 credited for the line billed twice; status “Invoice closed”.' },
  { app: 'sr', src: 'shots/sr-rovo.png', w: 484, h: 540, title: '10. Ask Checkweigher in Rovo', caption: 'The Rovo agent (also an MCP server) explains what still blocks the short-pay, from the receipt.' },
  { app: 'adv', src: 'live/adv-01-review.png', w: 280, h: 510, title: '1. The customer’s case, at once', caption: 'CLM-1: the customer agreed to edition E3; the decline cites E4. Three arguments, overturn risk score 78/100.' },
  { app: 'adv', src: 'live/adv-03-diff.png', w: 704, h: 390, title: '2. The proof, from Confluence history', caption: 'Clause 4.7 is not in the wording the customer agreed to; it first appears in edition E4.' },
  { app: 'adv', src: 'live/adv-02-refused.png', w: 280, h: 500, title: '3. Jira refuses the decline', caption: 'The workflow validator blocks “Declined” until every argument is rebutted with a reason, or conceded.' },
  { app: 'adv', src: 'live/adv-04-settled.png', w: 282, h: 310, title: '4. Concede, settle, write to the customer', caption: 'Conceding the decisive argument blocks this decline; settling drafts a plain-English letter.' },
  { app: 'adv', src: 'live/adv-05-independence.png', w: 282, h: 340, title: '5. Four-eyes check from the Teamwork Graph', caption: 'If the proposer, or someone in their team, rebutted an argument, the review is flagged as not independent.' },
  { app: 'adv', src: 'live/adv-06-declined.png', w: 520, h: 440, title: '6. Answers, not a set outcome', caption: 'CLM-2: every argument was answered with a reason, so Jira lets the decline go out.' },
  { app: 'adv', src: 'shots/adv-outcomes.png', w: 760, h: 630, title: '7. Fair Outcomes and the backtest', caption: 'Past decisions re-run against the wording in force at the time (seeded demo labels, shown as such).' },
  { app: 'adv', src: 'shots/adv-rovo.png', w: 494, h: 600, title: '8. Ask The Advocate in Rovo', caption: 'The Rovo agent (also an MCP server) answers from the case: what changed in the clause the decline cites.' },
];

export const GalleryImage: React.FC<{ i: number }> = ({ i }) => {
  const item = GALLERY[i] ?? GALLERY[0]!;
  const accent = item.app === 'sr' ? C.green : C.purple;
  const scale = Math.min(1.9, 640 / item.h, 1400 / item.w);
  return (
    <AbsoluteFill style={{ background: `radial-gradient(120% 90% at 50% 0%, ${C.bg1} 0%, ${C.bg0} 70%)`, fontFamily, color: C.text, alignItems: 'center', justifyContent: 'center', gap: 26 }}>
      <div style={{ position: 'absolute', top: 28, left: 40, display: 'flex', alignItems: 'center', gap: 12, fontSize: 22, fontWeight: 700, color: C.sub }}>
        <div style={{ width: 14, height: 14, borderRadius: 4, background: accent }} />
        {item.app === 'sr' ? 'Service Receipt' : 'The Advocate'} · real screen from Jira Cloud
      </div>
      <div style={{ fontSize: 44, fontWeight: 800, letterSpacing: -1, marginTop: 30 }}>{item.title}</div>
      <div style={{ borderRadius: 14, overflow: 'hidden', background: '#fff', boxShadow: `0 30px 80px rgba(0,0,0,0.55), 0 0 0 3px ${accent}66` }}>
        <Img src={staticFile(item.src)} style={{ display: 'block', width: item.w * scale, height: item.h * scale }} />
      </div>
      <div style={{ fontSize: 28, color: C.sub, maxWidth: 1300, textAlign: 'center', lineHeight: 1.35 }}>{item.caption}</div>
    </AbsoluteFill>
  );
};
