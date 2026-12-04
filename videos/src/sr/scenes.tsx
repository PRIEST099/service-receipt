// Service Receipt: one component per narration scene. `b` holds the start frame of each sentence in the scene and
// `cue(i, 'phrase')` the frame where that phrase is spoken, so every visual lands on the word that introduces it.
// Figures and wording come from the live judge path (apps/service-receipt/M3-LIVE.md) and the engine's demo replay.
// Motion rules (owner's brief): something meaningful moves at least every second, nothing blinks or jumps, things
// that leave fade or slide out, and the bottom band stays clear for captions.
import React from 'react';
import { AbsoluteFill, Easing, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Badge, Btn, Card, ChatBubble, Counter, Icon, Label, Pill, Pop, Refusal, Stage, Stamp, Typewriter, clamp, money, useProgress, useSpring } from '../components/motion';
import type { Cue } from '../Video';
import type { SceneTiming } from '../lib/timing';
import { C, fontFamily, monoFamily } from '../lib/theme';
import { Cam, DrawCheck, DrawIcon, Fill, Line, Mark, Pointer, Say, Stream, Swap, WaitClock, Wall, Wipe, makeAt, mix, track, useLeave, usePulse, useRamp } from './fx';

export type SceneProps = { b: number[]; frames: number; cue: Cue; lines: SceneTiming['lines'] };

const FLAGGED = new Set([9, 17, 30, 34]);
const LINES = [
  ['Checkout flow architecture review', 'Priya', '24.00', 3600],
  ['Cart API pagination', 'Tomas', '16.00', 1920],
  ['Address form validation', 'Mei', '32.00', 3840],
  ['Regression suite: cart', 'Jonas', '20.00', 1800],
  ['Promo code service', 'Ada', '12.00', 1440],
  ['Exploratory testing: guest checkout', 'Leo', '28.00', 2520],
  ['Payment provider abstraction', 'Priya', '32.00', 4800],
  ['Order summary component', 'Tomas', '24.00', 2880],
] as const;

const Abs: React.FC<{ x: number; y: number; w?: number; children: React.ReactNode; style?: React.CSSProperties; center?: boolean }> = ({ x, y, w, children, style, center }) => (
  <div style={{ position: 'absolute', left: x, top: y, width: w, transform: center ? 'translate(-50%, -50%)' : undefined, ...style }}>{children}</div>
);

/** A short arrow that draws itself, then keeps a soft travelling dash. */
const Arrow: React.FC<{ at: number; color: string; width?: number }> = ({ at, color, width = 70 }) => {
  const frame = useCurrentFrame();
  const p = useRamp(at, 14);
  return (
    <svg width={width} height={30} viewBox={`0 0 ${width} 30`} style={{ overflow: 'visible' }}>
      <line x1={0} y1={15} x2={(width - 10) * p} y2={15} stroke={color} strokeWidth={4} strokeLinecap="round" strokeDasharray="10 8" strokeDashoffset={-Math.max(0, frame - at) * 1.2} />
      <path d={`M${width - 20} 5 L${width - 6} 15 L${width - 20} 25`} fill="none" stroke={color} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" opacity={interpolate(p, [0.7, 1], [0, 1], clamp)} />
    </svg>
  );
};

/* ---------- 1. hook ---------- */
export const Hook: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const frame = useCurrentFrame();
  const at = makeAt(cue, b);
  const tMonth = at(0, 'Every month');
  const tComp = at(0, 'companies');
  const tPay = at(0, 'pay outside');
  const tAg = at(0, 'outside agencies');
  const tWork = at(0, 'for work');
  const tInv = at(0, 'from an invoice');
  const tList = at(1, 'long list');
  const tWho = at(1, 'who worked');
  const tWhat = at(1, 'on what');
  const tHours = at(1, 'how many hours');
  const tQ = at(2, 'who actually');
  const tEach = at(2, 'each line');

  // The "companies pay agencies" strip docks to the top right when the invoice arrives.
  const dock = useSpring(tInv, { damping: 20 });
  const slide = useSpring(tInv, { damping: 18 });
  const tilt = interpolate(frame, [tInv, tInv + 220], [-3, -1], clamp);
  // Which column is being described: a soft tint glides between them.
  const who = useRamp(tWho, 10) * (1 - useRamp(tWhat, 10));
  const what = useRamp(tWhat, 10) * (1 - useRamp(tHours, 10));
  const hours = useRamp(tHours, 10) * (1 - useRamp(tQ, 12));
  const chipsOut = useLeave(tQ - 4, 14, -20);
  const pipe = useRamp(tPay, 18);
  const stripDim = interpolate(frame, [tQ, tQ + 14], [0, 0.45], clamp);
  // "each line": a scanner walks down the rows.
  const scan = interpolate(frame, [tEach - 6, tEach + 60], [0, 7], { ...clamp, easing: Easing.inOut(Easing.sin) });
  const scanO = interpolate(frame, [tEach - 6, tEach + 4], [0, 1], clamp);
  const q = useSpring(tQ);
  const ring = (frame - tQ) * 0.8;

  const tint = (c: number) => (c === 1 ? what : c === 2 ? who : c === 3 ? hours : 0);
  const tintColor = (c: number) => (c === 1 ? C.purple : c === 2 ? C.blue : C.teal);
  const cell = (c: number): React.CSSProperties => ({ background: `${tintColor(c)}${Math.round(tint(c) * 80).toString(16).padStart(2, '0')}`, borderRadius: 6, padding: '0 6px' });

  return (
    <Cam frames={frames} keys={[[0, 1.04, 0, 30], [tInv, 1, 0, 0], [tQ, 1.02, -20, 0], [frames, 1.03, -30, 0]]}>
      {/* companies → (pay) → outside agencies, every month */}
      <div style={{ position: 'absolute', left: 960, top: 430, transform: `translate(-50%, -50%) translate(${dock * 440}px, ${dock * -300}px) scale(${1 - dock * 0.45})`, opacity: 1 - stripDim }}>
        <div style={{ position: 'relative', width: 1100, height: 330 }}>
          <Abs x={550} y={20} center>
            <Pop at={tMonth} y={20}>
              <Pill color={C.amber} style={{ fontSize: 34, padding: '10px 26px' }}>
                <DrawIcon at={tMonth} name="calendar" size={34} color={C.amber} /> Every month
              </Pill>
            </Pop>
          </Abs>
          <Abs x={130} y={190} center>
            <Pop at={tComp}>
              <div style={{ textAlign: 'center' }}>
                <Badge icon="board" color={C.blue} size={150} />
                <div style={{ fontSize: 36, fontWeight: 800, marginTop: 14 }}>Companies</div>
              </div>
            </Pop>
          </Abs>
          <div style={{ position: 'absolute', left: 250, top: 186, width: 600, height: 8 }}>
            <div style={{ position: 'absolute', inset: 0, borderRadius: 4, background: `linear-gradient(90deg, ${C.blue}, ${C.green})`, transformOrigin: 'left', transform: `scaleX(${pipe})`, opacity: 0.7 }} />
            <div style={{ position: 'absolute', left: 0, top: 4 }}>
              <Stream at={tPay + 8} length={600} icon="money" color={C.green} count={5} period={50} size={46} wave={8} />
            </div>
          </div>
          <Abs x={550} y={262} center>
            <Pop at={tWork} y={16}>
              <div style={{ fontSize: 34, fontWeight: 700, color: C.sub, whiteSpace: 'nowrap' }}>pay … for work</div>
            </Pop>
          </Abs>
          <Abs x={970} y={190} center>
            <Pop at={tAg}>
              <div style={{ textAlign: 'center' }}>
                <Badge icon="user" color={C.green} size={150} />
                <div style={{ fontSize: 36, fontWeight: 800, marginTop: 14, whiteSpace: 'nowrap' }}>Outside agencies</div>
              </div>
            </Pop>
          </Abs>
        </div>
      </div>

      {/* the invoice */}
      <div style={{ position: 'absolute', left: 150, top: 250, transform: `translateY(${(1 - slide) * 800}px) rotate(${tilt}deg)`, opacity: Math.min(1, slide * 2) }}>
        <div style={{ position: 'relative', width: 860, background: C.paper, borderRadius: 10, padding: '30px 40px', color: C.ink, fontFamily, boxShadow: '0 50px 120px rgba(0,0,0,0.55)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
            <div style={{ fontSize: 42, fontWeight: 900, letterSpacing: 2 }}>INVOICE</div>
            <div style={{ fontFamily: monoFamily, fontSize: 22, color: '#667' }}>BL-20261203</div>
          </div>
          <div style={{ fontSize: 22, color: '#667', marginBottom: 14 }}>Brightline Digital · November</div>
          <div style={{ position: 'relative' }}>
            <div style={{ position: 'absolute', left: -12, right: -12, top: scan * 46 - 2, height: 46, borderRadius: 8, border: `3px solid ${C.amber}`, background: `${C.amber}22`, opacity: scanO }} />
            {LINES.map(([d, who_, h, amt], i) => (
              <Pop key={i} at={tList + i * 5} y={14} scale={1}>
                <div style={{ display: 'flex', gap: 14, fontSize: 22, height: 46, alignItems: 'center', borderBottom: '1px solid #e4e1d8' }}>
                  <span style={{ width: 30, color: '#99a' }}>{i + 1}</span>
                  <span style={{ flex: 1, ...cell(1) }}>{d}</span>
                  <span style={{ width: 84, color: '#445', ...cell(2) }}>{who_}</span>
                  <span style={{ width: 76, textAlign: 'right', color: '#445', ...cell(3) }}>{h}h</span>
                  <span style={{ width: 100, textAlign: 'right', fontWeight: 700 }}>{money(amt)}</span>
                </div>
              </Pop>
            ))}
          </div>
          <Pop at={tList + 44} y={10}>
            <div style={{ fontSize: 22, color: '#99a', padding: '10px 0 0 44px' }}>… 26 more lines</div>
          </Pop>
        </div>
      </div>

      {/* what each line says */}
      <div style={{ position: 'absolute', left: 1110, top: 360, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 26, ...chipsOut }}>
        {[
          { t: tWho, label: 'who worked', color: C.blue, icon: 'user' as const },
          { t: tWhat, label: 'on what', color: C.purple, icon: 'ticket' as const },
          { t: tHours, label: 'how many hours', color: C.teal, icon: 'clock' as const },
        ].map((c) => (
          <Pop key={c.label} at={c.t} x={-40} y={0}>
            <Pill color={c.color} style={{ fontSize: 40, padding: '12px 30px' }}>
              <Icon name={c.icon} size={38} color={c.color} /> {c.label}
            </Pill>
          </Pop>
        ))}
      </div>

      {/* who checks? */}
      <div style={{ position: 'absolute', left: 1440, top: 560, transform: `translate(-50%, -50%) scale(${0.6 + 0.4 * q}) rotate(${(1 - q) * 20}deg)`, opacity: Math.min(1, q * 1.5), textAlign: 'center' }}>
        <div style={{ position: 'relative', width: 240, height: 240, margin: '0 auto' }}>
          <svg width={240} height={240} style={{ position: 'absolute', inset: 0, transform: `rotate(${ring}deg)` }}>
            <circle cx={120} cy={120} r={112} fill="none" stroke={C.amber} strokeWidth={8} strokeDasharray="40 18" />
          </svg>
          <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 160, fontWeight: 900, color: C.amber, fontFamily, textShadow: `0 0 50px ${C.amber}88` }}>?</div>
        </div>
        <div style={{ marginTop: 26, whiteSpace: 'nowrap' }}>
          <Say text="Who actually checks" from={tQ} to={tQ + 26} size={52} />
        </div>
        <div>
          <Say text="each line?" from={tEach} to={tEach + 8} size={52} color={C.amber} />
        </div>
      </div>
    </Cam>
  );
};

/* ---------- 2. problem ---------- */
export const Problem: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const frame = useCurrentFrame();
  const at = makeAt(cue, b);
  const tNobody = at(0, 'nobody can');
  const tCheck = at(0, 'Checking one invoice');
  const tHand = at(0, 'by hand');
  const tOpen = at(0, 'opening dozens');
  const tSheets = at(0, 'timesheets');
  const tPaid = at(1, 'paid as they are');
  const tMist = at(1, 'mistakes');
  const tFrozen = at(2, 'frozen');
  const tDoubt = at(2, 'one doubtful line');
  const tWaits = at(2, 'vendor waits');
  const tWeeks = at(2, 'weeks');
  const tFive = at(3, 'one in five');
  const tSupp = at(3, 'supplier invoices');
  const tExc = at(3, 'exception');
  const tAP = at(3, 'accounts payable');
  const tLate = at(3, 'late payment');
  const tCost = at(3, 'costs businesses');
  const tAlmost = at(3, 'almost');
  const tYear = at(3, 'a year');

  // Phase A (hand-checking) compresses to the top when the two outcomes arrive, then leaves for the figures.
  const squeeze = useSpring(b[1]!, { damping: 20 });
  const aOut = useLeave(b[3]! - 6, 16, -40);
  const headOut = useLeave(b[1]! - 4, 14, -30);
  const cardsOut = useLeave(b[3]! - 6, 16, 60);
  const fan = useProgress(tOpen - 4, 40);
  // A highlight walks across the opened cards: checking them one by one, by hand.
  const look = interpolate(frame, [tOpen + 10, b[1]! + 60], [0, 12], clamp);
  const day = Math.min(34, Math.max(1, Math.floor(interpolate(frame, [tWeeks, tWeeks + 70], [1, 34], clamp))));
  const dayO = useRamp(tWeeks - 4, 10);
  const pct = usePulse(tExc, 0.06, 24);
  const bn = usePulse(tAlmost + 30, 0.07, 24);
  const hit = useRamp(tExc + 4, 12);
  const divider = useRamp(tAP, 60);
  const srcA = useRamp(tAP, 14);
  const srcB = useRamp(tAlmost, 14);
  const bnO = useRamp(tLate, 10);
  const moneyEnv = interpolate(frame, [tPaid + 4, tPaid + 18], [0, 1], clamp);

  return (
    <Cam frames={frames} keys={[[0, 1.03, 0, 20], [b[1]!, 1, 0, 0], [b[3]!, 1.02, 0, -10], [frames, 1.03, 0, -10]]}>
      <AbsoluteFill style={{ ...aOut }}>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 70, ...headOut }}>
          <Say text="Usually, nobody can." from={tNobody} to={tNobody + 20} size={70} marks={{ nobody: C.red }} />
        </div>
        <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 700, transformOrigin: '50% 0%', transform: `translateY(${squeeze * -40}px) scale(${1 - squeeze * 0.45})`, opacity: 1 - squeeze * 0.45 }}>
          <div style={{ position: 'absolute', top: 250, left: 0, right: 0, display: 'flex', justifyContent: 'center' }}>
            {Array.from({ length: 13 }).map((_, i) => {
              const sheet = i % 2 === 1;
              const k = sheet ? (i - 1) / 2 : i / 2;
              const t0 = sheet ? tSheets + k * 4 : tOpen + k * 5;
              const s = useSpring(t0, { damping: 16 });
              const a = (i - 6) * 6.5 * fan;
              const near = Math.max(0, 1 - Math.abs(look - i));
              return (
                <div key={i} style={{ position: 'absolute', transform: `rotate(${a}deg) translateY(${-Math.abs(i - 6) * 6 * fan - near * 26}px) scale(${(0.7 + 0.3 * s) * (1 + near * 0.1)})`, transformOrigin: '50% 1100px', opacity: Math.min(1, s * 1.5) }}>
                  <div style={{ width: 160, height: 100, borderRadius: 12, background: C.cardSolid, border: `2px solid ${mix('#2a3656', C.amber, near)}`, padding: 14, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                      <Icon name={sheet ? 'clock' : 'ticket'} size={24} color={sheet ? C.teal : C.blue} />
                      <span style={{ fontFamily: monoFamily, fontSize: 16, color: C.sub }}>{sheet ? 'timesheet' : `CHK-${101 + i}`}</span>
                    </div>
                    <div style={{ height: 8, borderRadius: 4, background: 'rgba(255,255,255,0.12)', width: '90%' }} />
                    <div style={{ height: 8, borderRadius: 4, background: 'rgba(255,255,255,0.08)', width: '60%' }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div style={{ position: 'absolute', top: 560, left: 0, right: 0, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 30 }}>
            <Pop at={tCheck}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
                <Badge icon="receipt" color={C.text} size={120} />
                <div>
                  <div style={{ fontSize: 46, fontWeight: 800 }}>One invoice</div>
                  <Pop at={tHand} y={10}>
                    <div style={{ fontSize: 38, color: C.amber, fontWeight: 700 }}>by hand</div>
                  </Pop>
                </div>
              </div>
            </Pop>
          </div>
        </div>
      </AbsoluteFill>

      <div style={{ position: 'absolute', top: 420, left: 0, right: 0, display: 'flex', justifyContent: 'center', gap: 80, ...cardsOut }}>
        <Pop at={tPaid}>
          <Card style={{ width: 620, height: 330, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16 }} glow="rgba(255,92,92,0.15)">
            <div style={{ position: 'relative', width: 400, height: 90 }}>
              {[0, 1, 2, 3, 4].map((i) => {
                const t = ((((frame - tPaid) / 46 + i * 0.37) % 1) + 1) % 1;
                return (
                  <div key={i} style={{ position: 'absolute', left: 30 + i * 70, top: 40 - t * 60, opacity: Math.sin(t * Math.PI) * moneyEnv }}>
                    <Icon name="money" size={50} color={i === 2 ? C.red : C.green} />
                  </div>
                );
              })}
            </div>
            <div style={{ fontSize: 52, fontWeight: 800 }}>Paid as is</div>
            <div style={{ fontSize: 36, color: C.red, fontWeight: 700 }}>
              <Mark at={tMist + 8} color={C.red} under>
                <Wipe at={tMist - 4} dur={16}>
                  mistakes and all
                </Wipe>
              </Mark>
            </div>
          </Card>
        </Pop>
        <Pop at={tFrozen}>
          <Card style={{ width: 620, height: 330, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14 }} glow="rgba(76,154,255,0.15)">
            <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
              <DrawIcon at={tFrozen} name="lock" size={70} color={C.blue} />
              <div style={{ fontSize: 52, fontWeight: 800 }}>Frozen</div>
            </div>
            <Pop at={tDoubt} y={10}>
              <Pill color={C.amber} style={{ fontSize: 30 }}>
                over one doubtful line
              </Pill>
            </Pop>
            <Wipe at={tWaits} dur={30}>
              <div style={{ fontSize: 32, color: C.blue, fontWeight: 600 }}>the vendor waits for weeks</div>
            </Wipe>
            <div style={{ display: 'flex', alignItems: 'center', gap: 20, opacity: dayO }}>
              <WaitClock size={52} color={C.blue} from={tWeeks} speed={6} />
              <div style={{ fontFamily: monoFamily, fontSize: 48, fontWeight: 600, color: C.text }}>Day {day}</div>
            </div>
          </Card>
        </Pop>
      </div>

      <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', paddingBottom: 110 }}>
        <Pop at={tFive - 4}>
          <Card style={{ width: 1420, display: 'flex', gap: 40, alignItems: 'center', padding: '44px 40px', background: 'rgba(14,26,54,0.97)' }} glow={`${C.amber}33`}>
            <div style={{ textAlign: 'center', flex: 1 }}>
              <div style={{ display: 'flex', justifyContent: 'center', gap: 16, marginBottom: 18 }}>
                {[0, 1, 2, 3, 4].map((i) => (
                  <Pop key={i} at={tFive + i * 4} y={20}>
                    <div style={{ transform: `scale(${i === 2 ? 1 + 0.15 * hit : 1})` }}>
                      <Icon name="receipt" size={58} color={i === 2 ? mix(C.sub, C.amber, hit) : C.sub} stroke={i === 2 ? 1.8 + 0.8 * hit : 1.8} />
                    </div>
                  </Pop>
                ))}
              </div>
              <div style={{ fontSize: 104, fontWeight: 900, color: C.amber, transform: `scale(${pct})` }}>
                <Counter from={0} to={18.4} at={tFive} dur={44} fmt={(n) => `${n.toFixed(1)}%`} />
              </div>
              <Wipe at={tSupp} dur={40}>
                <div style={{ fontSize: 30, color: C.text }}>
                  of supplier invoices hit an <Mark at={tExc} color={C.amber}>exception</Mark>
                </div>
              </Wipe>
              <div style={{ fontSize: 20, color: C.dim, marginTop: 10, opacity: srcA }}>Ardent Partners, Jan 2026</div>
            </div>
            <div style={{ width: 3, alignSelf: 'stretch', background: C.line, transformOrigin: 'top', transform: `scaleY(${divider})` }} />
            <div style={{ textAlign: 'center', flex: 1 }}>
              <Pop at={tLate - 6} y={20}>
                <div style={{ display: 'flex', justifyContent: 'center', gap: 16, marginBottom: 18, alignItems: 'center' }}>
                  <WaitClock size={58} color={C.red} from={tLate} speed={5} />
                  <Icon name="money" size={58} color={C.red} />
                </div>
              </Pop>
              <div style={{ fontSize: 104, fontWeight: 900, color: C.red, transform: `scale(${bn})`, opacity: bnO }}>
                <Counter from={0} to={11} at={tCost} dur={50} fmt={(n) => `£${Math.round(n)}bn`} />
              </div>
              <Wipe at={tLate} dur={40}>
                <div style={{ fontSize: 30, color: C.text }}>
                  <Mark at={tYear} color={C.red}>a year</Mark>: the cost of late payment in the UK
                </div>
              </Wipe>
              <div style={{ fontSize: 20, color: C.dim, marginTop: 10, opacity: srcB }}>London Economics for the UK government, Jul 2025</div>
            </div>
          </Card>
        </Pop>
      </div>
    </Cam>
  );
};

/* ---------- 3. insight ---------- */
const ORBIT: { icon: Parameters<typeof Icon>[0]['name']; label: string; color: string; phrase: string }[] = [
  { icon: 'ticket', label: 'Tickets', color: C.blue, phrase: 'ticket' },
  { icon: 'clock', label: 'Hours logged', color: C.teal, phrase: 'hour logged' },
  { icon: 'comment', label: 'Comments', color: C.purple, phrase: 'comment' },
  { icon: 'bug', label: 'Bugs', color: C.red, phrase: 'bug' },
];
export const Insight: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const frame = useCurrentFrame();
  const at = makeAt(cue, b);
  const tTeam = at(0, 'your team');
  const tJira = at(0, 'works in Jira');
  const tProof = at(0, 'the proof');
  const hub = useSpring(tJira);
  const merge = useProgress(tJira + 4, 22, Easing.inOut(Easing.cubic));
  const glow = 0.5 + 0.5 * Math.sin((frame - tJira) / 22);
  const teamOut = useLeave(tJira + 6, 12, 20);
  const ringIn = useRamp(b[0]! + 2, 44);
  return (
    <Cam frames={frames} keys={[[0, 1.05, 0, 30], [tJira, 1, 0, 0], [frames, 1.02, 0, 0]]}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 70 }}>
        <Say text="The proof is already in Jira." from={tProof} to={tProof + 34} size={66} colors={{ Jira: C.blue }} marks={{ already: C.green }} />
      </div>
      <div style={{ position: 'absolute', left: 460, top: 190, width: 1000, height: 720 }}>
        {ORBIT.map((o, i) => {
          const t = at(1, o.phrase);
          const s = useSpring(t);
          const pulse = usePulse(t, 0.12, 20);
          const ang = (i / ORBIT.length) * Math.PI * 2 + (frame - tJira) / 150 - Math.PI / 4;
          const r = 320 * s;
          const x = 500 + Math.cos(ang) * r;
          const y = 360 + Math.sin(ang) * r * 0.68;
          return (
            <React.Fragment key={o.label}>
              <svg style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible' }} width={1} height={1}>
                <line x1={500} y1={360} x2={x} y2={y} stroke={o.color} strokeWidth={3} strokeDasharray="8 10" strokeDashoffset={-frame * 0.8} opacity={0.6 * Math.min(1, s)} />
              </svg>
              <div style={{ position: 'absolute', left: x - 120, top: y - 70, width: 240, opacity: Math.min(1, s * 1.4), display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, transform: `scale(${pulse})` }}>
                <Badge icon={o.icon} color={o.color} size={100} />
                <div style={{ fontSize: 32, fontWeight: 800 }}>{o.label}</div>
              </div>
            </React.Fragment>
          );
        })}
        {/* "Here is the thing": a ring draws where the proof lives, then Jira fills it */}
        <svg width={380} height={380} style={{ position: 'absolute', left: 310, top: 170, overflow: 'visible', transform: `rotate(${frame * 0.6}deg)` }}>
          <circle cx={190} cy={190} r={182} fill="none" stroke={C.blue} strokeWidth={5} pathLength={1000} opacity={0.75 * ringIn} style={{ strokeDasharray: `${ringIn * 1000} 1000` }} />
        </svg>
        <div style={{ position: 'absolute', left: 350, top: 210, width: 300, height: 300, borderRadius: '50%', background: `radial-gradient(circle, ${C.blueDeep}, #0a3aa0)`, transform: `scale(${hub})`, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `0 0 ${80 + 60 * glow}px ${C.blue}88` }}>
          <div style={{ fontSize: 70, fontWeight: 900, color: '#fff', letterSpacing: -1 }}>Jira</div>
        </div>
        {/* your team: three people who then work inside Jira */}
        {[0, 1, 2].map((i) => {
          const s = useSpring(tTeam + i * 5);
          const x = 500 + (i - 1) * 190 * (1 - merge);
          return (
            <div key={i} style={{ position: 'absolute', left: x - 55, top: 305 + (1 - s) * 40, opacity: Math.min(1, s * 1.4) * (1 - merge), transform: `scale(${1 - merge * 0.6})` }}>
              <Badge icon="user" color={C.green} size={110} />
            </div>
          );
        })}
        <div style={{ position: 'absolute', left: 0, right: 0, top: 450, textAlign: 'center', ...teamOut }}>
          <Pop at={tTeam + 4} y={14}>
            <div style={{ fontSize: 40, fontWeight: 800, color: C.green }}>your team</div>
          </Pop>
        </div>
      </div>
    </Cam>
  );
};

/* ---------- 4. intro ---------- */
export const Logo: React.FC<{ at: number; size?: number }> = ({ at, size = 1 }) => {
  const frame = useCurrentFrame();
  const draw = useProgress(at, 40);
  const s = useSpring(at + 10);
  const bob = Math.sin((frame - at) / 26) * 4 * size;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 36 * size }}>
      <div style={{ width: 170 * size, height: 170 * size, borderRadius: 44 * size, background: `linear-gradient(135deg, ${C.green}, #1a8f63)`, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `translateY(${bob}px) scale(${s}) rotate(${(1 - s) * -30}deg)`, boxShadow: `0 0 90px ${C.green}77` }}>
        <Icon name="receipt" size={110 * size} color="#fff" stroke={1.6} draw={draw} />
      </div>
      <div style={{ fontSize: 110 * size, fontWeight: 900, letterSpacing: -3, opacity: s, transform: `translateX(${(1 - s) * -40}px)` }}>Service Receipt</div>
    </div>
  );
};
export const Intro: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const at = makeAt(cue, b);
  const tApp = at(0, 'an app');
  const tJira = at(0, 'for Jira');
  const tProof = at(1, 'reads that proof');
  const tLine = at(1, 'checks every invoice line');
  const tAgainst = at(1, 'against it');
  const tPays = at(1, 'before anyone pays');
  const lift = useSpring(tProof - 6, { damping: 20 });
  const pays = usePulse(tPays + 12, 0.08);
  return (
    <Cam frames={frames} keys={[[0, 1.05, 0, 20], [tApp, 1, 0, 0], [frames, 1.03, 0, -10]]}>
      <Stage>
        <div style={{ transform: `translateY(${-lift * 50}px)`, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
          <Logo at={b[0]! + 4} />
          <div style={{ height: 40 }} />
          <Pop at={tApp} y={20}>
            <div style={{ fontSize: 46, fontWeight: 700, color: C.sub }}>
              an app for{' '}
              <Mark at={tJira} color={C.blue}>
                <span style={{ color: C.blue, fontWeight: 900 }}>Jira</span>
              </Mark>
            </div>
          </Pop>
          <div style={{ height: 60 }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
            <Pop at={tProof}>
              <Pill color={C.blue} style={{ fontSize: 36, padding: '12px 26px' }}>
                <DrawIcon at={tProof} name="search" size={34} color={C.blue} /> Jira proof
              </Pill>
            </Pop>
            <Arrow at={tProof + 16} color={C.blue} />
            <Pop at={tLine}>
              <Pill color={C.amber} style={{ fontSize: 36, padding: '12px 26px' }}>
                <Swap at={tAgainst} dur={8} a={<Icon name="receipt" size={34} color={C.amber} />} b={<DrawCheck at={tAgainst} size={34} color={C.amber} />} /> every invoice line
              </Pill>
            </Pop>
            <Arrow at={tLine + 20} color={C.amber} />
            <Pop at={tPays}>
              <Pill color={C.green} solid style={{ fontSize: 36, padding: '12px 26px', transform: `scale(${pays})` }}>
                before anyone pays
              </Pill>
            </Pop>
          </div>
        </div>
      </Stage>
    </Cam>
  );
};

/* ---------- 5. submit ---------- */
export const Submit: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const frame = useCurrentFrame();
  const at = makeAt(cue, b);
  const tWatch = at(0, 'watch it work');
  const tVendor = at(0, 'The vendor');
  const tBright = at(0, 'Brightline');
  const tSends = at(0, 'sends');
  const tNov = at(0, 'November invoice');
  const tLines = at(1, 'Thirty-four lines');
  const tAmt = at(1, ['eighty-six', '$86,400']);
  const tArr = at(1, 'It arrives');
  const tReq = at(1, 'as a request');
  const tJira = at(1, 'in Jira');
  const out = useSpring(tSends, { damping: 18 });
  const fly = useProgress(tArr, 30, Easing.inOut(Easing.cubic));
  const land = useSpring(tReq - 4);
  const spin = Math.max(0, frame - tJira) * 6;
  const linesO = useRamp(tLines - 4, 8);
  const amtO = useRamp(tAmt - 4, 8);
  const amtP = usePulse(tAmt + 30, 0.1);
  return (
    <Cam frames={frames} keys={[[0, 1.04, 60, 0], [tSends, 1, 0, 0], [tArr, 1.02, -60, 0], [frames, 1.03, -80, 0]]}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 100 }}>
        <Say text="Let's watch it work." from={tWatch} to={tWatch + 18} size={58} color={C.sub} />
      </div>
      <Abs x={140} y={330}>
        <Pop at={tVendor} x={-60} y={0}>
          <div style={{ textAlign: 'center', width: 300 }}>
            <Badge icon="user" color={C.green} size={150} />
            <div style={{ fontSize: 30, fontWeight: 700, color: C.sub, marginTop: 14 }}>The vendor</div>
            <Wipe at={tBright} dur={18}>
              <div style={{ fontSize: 36, fontWeight: 800 }}>Brightline Digital</div>
            </Wipe>
          </div>
        </Pop>
      </Abs>
      <div style={{ position: 'absolute', left: 300 + out * 180 + fly * 760, top: 290 - fly * 30, transform: `scale(${(0.5 + 0.5 * out) * (1 - fly * 0.45)}) rotate(${fly * 8}deg)`, transformOrigin: '0% 50%', opacity: Math.min(1, out * 2) * (1 - fly * 0.9) }}>
        <Card style={{ width: 620, background: C.paper, color: C.ink, border: 'none' }}>
          <div style={{ fontSize: 42, fontWeight: 900 }}>Invoice BL-20261203</div>
          <div style={{ fontSize: 28, color: '#556', margin: '8px 0 18px' }}>
            Brightline Digital · <Mark at={tNov} color={C.amber}>4 Nov – 3 Dec</Mark>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 18, width: 556 }}>
            {Array.from({ length: 34 }).map((_, i) => (
              <div key={i} style={{ width: 27, height: 10, borderRadius: 3, background: '#2a3550', opacity: interpolate(frame, [tLines + i * 1.6, tLines + i * 1.6 + 6], [0.08, 0.7], clamp) }} />
            ))}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 36, alignItems: 'baseline' }}>
            <span style={{ opacity: linesO }}>
              <Counter from={0} to={34} at={tLines} dur={54} fmt={(n) => `${Math.round(n)} lines`} />
            </span>
            <b style={{ display: 'inline-block', transform: `scale(${amtP})`, opacity: amtO }}>
              <Counter from={0} to={86400} at={tAmt} dur={34} />
            </b>
          </div>
        </Card>
      </div>
      <div style={{ position: 'absolute', left: 1160, top: 300, opacity: Math.min(1, land * 1.4), transform: `scale(${0.85 + 0.15 * land})` }}>
        <Card style={{ width: 640 }} glow={`${C.blue}33`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 18 }}>
            <div style={{ width: 34, height: 34, borderRadius: 8, background: C.blueDeep }} />
            <span style={{ fontFamily: monoFamily, color: C.sub, fontSize: 26 }}>Vendor Invoices / SRVI-1</span>
          </div>
          <div style={{ fontSize: 36, fontWeight: 800, lineHeight: 1.2 }}>Invoice BL-20261203 from Brightline Digital</div>
          <div style={{ marginTop: 22, display: 'flex', gap: 14 }}>
            <Pop at={tJira}>
              <Pill color={C.blue} style={{ fontSize: 28 }}>Request in Jira</Pill>
            </Pop>
            <Pop at={tJira + 10}>
              <Pill color={C.amber} style={{ fontSize: 28 }}>
                <svg width={26} height={26} viewBox="0 0 24 24" style={{ transform: `rotate(${spin}deg)` }}>
                  <circle cx={12} cy={12} r={9} fill="none" stroke={C.amber} strokeWidth={3} strokeDasharray="30 30" strokeLinecap="round" />
                </svg>
                Checking…
              </Pill>
            </Pop>
          </div>
        </Card>
      </div>
    </Cam>
  );
};

/* ---------- 6. match ---------- */
export const LineGrid: React.FC<{ popAt: number; scanAt: number; scanEnd: number; greenFrom: number; greenStep: number; waveAt: number; ringAt: number; flagAt: number; whyAt: number }> = ({ popAt, scanAt, scanEnd, greenFrom, greenStep, waveAt, ringAt, flagAt, whyAt }) => {
  const frame = useCurrentFrame();
  const cols = 9;
  const cell = 140;
  const scanX = interpolate(frame, [scanAt, scanEnd], [0, 1], { ...clamp, easing: Easing.inOut(Easing.sin) });
  const scanO = interpolate(frame, [scanAt, scanAt + 8, scanEnd - 8, scanEnd], [0, 1, 1, 0], clamp);
  let k = 0;
  return (
    <div style={{ position: 'relative', display: 'grid', gridTemplateColumns: `repeat(${cols}, ${cell}px)`, gap: 16 }}>
      {Array.from({ length: 34 }).map((_, i) => {
        const n = i + 1;
        const col = i % cols;
        const flagged = FLAGGED.has(n);
        const gAt = flagged ? 99999 : greenFrom + k++ * greenStep;
        const g = interpolate(frame, [gAt, gAt + 10], [0, 1], clamp);
        const a = flagged ? interpolate(frame, [flagAt, flagAt + 12], [0, 1], clamp) : 0;
        const ringP = flagged ? interpolate(frame, [ringAt, ringAt + 10, ringAt + 24], [0, 1, 0.4], clamp) : 0;
        const pop = useSpring(popAt + i);
        const whyS = useSpring(whyAt + Math.max(0, [9, 17, 30, 34].indexOf(n)) * 6);
        const why = flagged ? whyS : 0;
        const wave = interpolate(frame, [waveAt + col * 2, waveAt + col * 2 + 8, waveAt + col * 2 + 16], [0, 1, 0], clamp) * g;
        const passing = Math.max(0, 1 - Math.abs(scanX * cols - (col + 0.5)) / 1.2) * scanO;
        const base = '#56607a';
        const color = flagged ? mix(base, C.amber, a) : mix(base, C.green, g);
        const lit = Math.max(g, a);
        return (
          <div
            key={n}
            style={{
              position: 'relative',
              height: 78,
              borderRadius: 14,
              border: `2px solid ${color}`,
              background: `${color}${Math.round(10 + lit * 28).toString(16).padStart(2, '0')}`,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              fontFamily: monoFamily,
              fontSize: 30,
              fontWeight: 600,
              color: mix('#a9b6d3', color, lit),
              opacity: Math.min(1, pop * 1.4),
              transform: `scale(${(0.8 + 0.2 * pop) * (1 + 0.1 * wave + 0.06 * passing + 0.1 * ringP)})`,
              boxShadow: `0 0 ${24 * Math.max(passing, a * 0.8, ringP)}px ${passing > Math.max(a, ringP) ? C.blue : C.amber}`,
            }}
          >
            {!flagged ? <DrawCheck at={gAt} size={26} color={C.green} stroke={3} /> : null}
            {n}
            {flagged ? (
              <div style={{ position: 'absolute', right: -12, top: -16, opacity: Math.min(1, why * 1.4), transform: `scale(${why})` }}>
                <div style={{ width: 40, height: 40, borderRadius: 12, background: C.amber, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="comment" size={26} color="#1a1300" stroke={2.2} />
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
      <div style={{ position: 'absolute', top: -24, bottom: -24, left: `calc(${scanX * 100}% - 3px)`, width: 6, background: C.blue, boxShadow: `0 0 40px 12px ${C.blue}88`, borderRadius: 3, opacity: scanO }} />
    </div>
  );
};
export const Match: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const at = makeAt(cue, b);
  const tEach = at(0, 'checks each line');
  const tAgainst = at(0, 'against the work');
  const tThirty = at(1, 'Thirty lines');
  const tExact = at(1, 'exactly');
  const tGreen = at(1, 'turn green');
  const tFour = at(2, "Four don't");
  const tAmber = at(2, 'turn amber');
  const tWhy = at(2, 'says why');
  const step = Math.max(1.5, (tGreen - tThirty) / 30);
  return (
    <Cam frames={frames} keys={[[0, 1.04, 0, 20], [tEach, 1, 0, 0], [tGreen, 1.03, 0, 0], [frames, 1.03, 0, 0]]}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 90 }}>
        <Say text="Every line, checked against Jira" from={b[0]!} to={tAgainst + 20} size={58} colors={{ Jira: C.blue }} />
      </div>
      <Abs x={960} y={470} center>
        <LineGrid popAt={tEach - 6} scanAt={tAgainst - 4} scanEnd={b[1]! + 4} greenFrom={tThirty} greenStep={step} waveAt={tGreen} ringAt={tFour} flagAt={tAmber} whyAt={tWhy} />
      </Abs>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 790, display: 'flex', justifyContent: 'center', gap: 30 }}>
        <Pop at={tThirty}>
          <Pill color={C.green} style={{ fontSize: 36, padding: '12px 28px' }}>
            <Icon name="check" size={32} color={C.green} stroke={3} />
            <Counter from={0} to={30} at={tThirty} dur={Math.max(20, tGreen - tThirty)} fmt={(n) => `${Math.round(n)}`} />
            <Mark at={tExact} color={C.green} under>
              match the work
            </Mark>
          </Pill>
        </Pop>
        <Pop at={tFour}>
          <Pill color={C.amber} style={{ fontSize: 36, padding: '12px 28px' }}>
            4 flagged,{' '}
            <Mark at={tWhy} color={C.amber} under>
              each with a reason
            </Mark>
          </Pill>
        </Pop>
      </div>
    </Cam>
  );
};

/* ---------- 7. flags ---------- */
const FLAG_CARDS: { n: number; title: string; reason: string; amt: number; icon: Parameters<typeof Icon>[0]['name']; cues: [string, string] }[] = [
  { n: 17, title: '3-D Secure challenge flow', reason: 'Already paid on October’s invoice: billed twice', amt: 4800, icon: 'copy', cues: ['already paid', 'Billed twice'] },
  { n: 30, title: 'Loyalty points balance widget', reason: 'Outside the scope agreed in the statement of work', amt: 480, icon: 'doc', cues: ['work outside', 'agreed scope'] },
  { n: 9, title: 'Accessibility audit: checkout', reason: 'No comment, worklog or change by this person on the ticket', amt: 1440, icon: 'search', cues: ['person billed', 'left no trace'] },
  { n: 34, title: 'Milestone: at most 5 open Sev-1 bugs', reason: 'Too many critical bugs are still open', amt: 2400, icon: 'bug', cues: ['milestone fee', 'critical bugs'] },
];
export const Flags: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const frame = useCurrentFrame();
  const at = makeAt(cue, b);
  const tNot = at(3, 'They are not');
  const tDue = at(3, 'due only once');
  // Which card is being read: it stays bright, the others step back a little; the camera leans toward it.
  const focus = track(frame, [[b[0]!, 0], [b[1]! - 6, 0], [b[1]! + 6, 1], [b[2]! - 6, 1], [b[2]! + 6, 2], [b[3]! - 6, 2], [b[3]! + 6, 3]]);
  const fx = track(frame, [[b[0]!, -1], [b[1]! - 6, -1], [b[1]! + 14, 1], [b[2]! - 6, 1], [b[2]! + 14, -1], [b[3]! - 6, -1], [b[3]! + 14, 1]]);
  const fy = track(frame, [[b[0]!, -1], [b[2]! - 6, -1], [b[2]! + 14, 1]]);
  return (
    <Cam frames={frames} keys={[[0, 1.05, 0, 0], [b[0]! + 24, 1.03, -fx * 36, -fy * 28], [frames, 1.03, -fx * 36, -fy * 28]]}>
      <Stage>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 34 }}>
          {FLAG_CARDS.map((f, i) => {
            const t1 = at(i, f.cues[0]);
            const t2 = at(i, f.cues[1]);
            const near = Math.max(0, 1 - Math.abs(focus - i));
            const started = frame >= b[i]! ? 1 : 0;
            const step = started ? 0.5 + 0.5 * near : 1;
            const pulse = usePulse(t2, 0.1, 22);
            const ghostR = useRamp(t2, 16);
            const searchR = useRamp(t2, 8);
            const ghost = i === 0 ? ghostR : 0;
            const rot = f.icon === 'search' ? Math.sin((frame - t2) / 8) * 10 * searchR : 0;
            return (
              <Pop key={f.n} at={b[i]!} y={50}>
                <div style={{ position: 'relative', opacity: step, transform: `scale(${0.97 + 0.03 * near})` }}>
                  {i === 0 ? <div style={{ position: 'absolute', inset: 0, borderRadius: 24, border: `2px dashed ${C.amber}`, transform: `translate(${ghost * 18}px, ${ghost * 18}px)`, opacity: ghost * 0.7 }} /> : null}
                  <Card style={{ width: 780, minHeight: 236, display: 'flex', gap: 26, alignItems: 'flex-start', borderColor: mix('#3d3a33', C.amber, near), background: 'rgba(16,28,56,0.96)' }} glow={`${C.amber}22`}>
                    <div style={{ transform: `scale(${pulse}) rotate(${rot}deg)` }}>
                      <Badge icon={f.icon} color={C.amber} size={90} />
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontFamily: monoFamily, fontSize: 30, color: C.amber, fontWeight: 700 }}>Line {f.n}</span>
                        <span style={{ fontSize: 34, fontWeight: 800, display: 'inline-block', transform: `scale(${pulse})` }}>{money(f.amt)}</span>
                      </div>
                      <div style={{ fontSize: 30, fontWeight: 700, margin: '6px 0 10px' }}>{f.title}</div>
                      <Wipe at={t1} dur={Math.max(24, Math.min(70, t2 - t1 + 10))}>
                        <div style={{ fontSize: 28, color: C.text, lineHeight: 1.35 }}>{f.reason}</div>
                      </Wipe>
                      {i === 3 ? (
                        <div style={{ marginTop: 12, display: 'flex', gap: 14, alignItems: 'center' }}>
                          <Pop at={tDue} y={10}>
                            <Fill from={tDue} to={tNot} color={C.amber} width={300} height={10} />
                          </Pop>
                          <Pop at={tNot}>
                            <Pill color={C.red} style={{ fontSize: 26 }}>not, yet</Pill>
                          </Pop>
                        </div>
                      ) : null}
                    </div>
                  </Card>
                </div>
              </Pop>
            );
          })}
        </div>
      </Stage>
    </Cam>
  );
};

/* ---------- 8. release ---------- */
export const Release: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const frame = useCurrentFrame();
  const at = makeAt(cue, b);
  const tPart = at(0, 'important part');
  const tClean = at(0, 'nothing clean');
  const tArg = at(0, 'an argument');
  const tClick = at(1, 'One click');
  const tRel = at(1, 'releases');
  const tAmt = at(1, ['seventy-seven', '$77,280']);
  const tNobody = at(1, 'nobody disputes');
  const tDay = at(1, 'the same day');
  const pipe = useRamp(tPart + 10, 30);
  const got = interpolate(frame, [tRel + 20, tRel + 50], [0, 1], clamp);
  const amtP = usePulse(tAmt + 40, 0.06);
  return (
    <Cam frames={frames} keys={[[0, 1.04, 0, 30], [tClean, 1, 0, 0], [tClick - 10, 1.03, 0, 20], [frames, 1.04, 0, -10]]}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 90 }}>
        <Say text="Nothing clean waits for an argument." from={tClean} to={tArg + 6} size={62} marks={{ argument: C.amber }} />
      </div>
      <Abs x={420} y={440} center>
        <Pop at={tPart}>
          <div style={{ textAlign: 'center' }}>
            <Badge icon="user" color={C.blue} size={140} />
            <div style={{ fontSize: 34, fontWeight: 700, marginTop: 16 }}>Buyer</div>
          </div>
        </Pop>
      </Abs>
      <Abs x={1500} y={440} center>
        <Pop at={tPart + 8}>
          <div style={{ textAlign: 'center', transform: `scale(${1 + 0.06 * Math.sin(got * Math.PI)})` }}>
            <div style={{ borderRadius: 44, boxShadow: `0 0 ${60 * got}px ${C.green}` }}>
              <Badge icon="user" color={C.green} size={140} />
            </div>
            <div style={{ fontSize: 34, fontWeight: 700, marginTop: 16 }}>Vendor</div>
          </div>
        </Pop>
      </Abs>
      <div style={{ position: 'absolute', left: 530, top: 418, width: 860, height: 6, borderRadius: 3, background: `linear-gradient(90deg, ${C.blue}, ${C.green})`, opacity: 0.55, transformOrigin: 'left', transform: `scaleX(${pipe})` }} />
      <div style={{ position: 'absolute', left: 560, top: 421 }}>
        <Stream at={tRel} length={800} icon="money" color={C.green} count={7} period={40} size={54} wave={10} />
      </div>
      <Abs x={960} y={330} center>
        <Pop at={tClick - 24}>
          <Btn color={C.blueDeep} pressAt={tClick + 4} style={{ fontSize: 30 }}>
            Release undisputed
          </Btn>
        </Pop>
      </Abs>
      <Pointer fromX={1500} fromY={860} x={985} y={340} at={tClick - 26} clickAt={tClick + 4} leave={tClick + 40} />
      <Abs x={960} y={650} center>
        <Pop at={tRel}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 130, fontWeight: 900, color: C.green, letterSpacing: -3, transform: `scale(${amtP})` }}>
              <Counter from={0} to={77280} at={tAmt} dur={44} />
            </div>
            <div style={{ display: 'flex', gap: 16, justifyContent: 'center' }}>
              <Pop at={tNobody} y={14}>
                <Pill color={C.green} style={{ fontSize: 30 }}>nobody disputes</Pill>
              </Pop>
              <Pop at={tDay} y={14}>
                <Pill color={C.green} solid style={{ fontSize: 30 }}>
                  Paid the same day
                </Pill>
              </Pop>
            </div>
          </div>
        </Pop>
      </Abs>
    </Cam>
  );
};

/* ---------- 9. bugs ---------- */
export const Bugs: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const frame = useCurrentFrame();
  const at = makeAt(cue, b);
  const tTeam = at(0, 'the team');
  const tCloses = at(0, 'three critical bugs');
  const tRe = at(0, 're-checks');
  const tMile = at(1, 'milestone');
  const tEarned = at(1, 'now earned');
  const tDispute = at(1, 'amount in dispute');
  const tDrops = at(1, 'drops from');
  const earned = interpolate(frame, [tEarned, tEarned + 14], [0, 1], clamp);
  const scan = interpolate(frame, [tRe, tRe + 50], [0, 1], { ...clamp, easing: Easing.inOut(Easing.sin) });
  const scanO = interpolate(frame, [tRe, tRe + 6, tRe + 44, tRe + 50], [0, 1, 1, 0], clamp);
  const lineColor = mix(C.amber, C.green, earned);
  const mile = usePulse(tMile, 0.04);
  const drop = usePulse(tDrops + 46, 0.07);
  return (
    <Cam frames={frames} keys={[[0, 1.04, 0, 20], [tTeam, 1, 40, 0], [tRe, 1.02, -40, 0], [frames, 1.03, -60, 0]]}>
      <Stage>
        <div style={{ display: 'flex', gap: 100, alignItems: 'center' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            <Pop at={tTeam - 8} y={10}>
              <Label style={{ fontSize: 26 }}>Critical bugs in the checkout project</Label>
            </Pop>
            {[0, 1, 2].map((i) => {
              const t = tCloses + i * 14;
              const d = interpolate(frame, [t, t + 12], [0, 1], clamp);
              const s = useSpring(t);
              return (
                <Pop key={i} at={tTeam + i * 6}>
                  <Card style={{ width: 580, padding: 24, display: 'flex', alignItems: 'center', gap: 20, borderColor: mix(C.red, C.green, d) }}>
                    <Icon name="bug" size={46} color={mix(C.red, C.dim, d)} />
                    <span style={{ position: 'relative', flex: 1, fontSize: 32, fontWeight: 600, color: mix(C.text, C.dim, d) }}>
                      Sev-1 bug #{i + 1}
                      <span style={{ position: 'absolute', left: 0, top: '52%', height: 3, width: `${d * 200}px`, background: C.dim, borderRadius: 2 }} />
                    </span>
                    <div style={{ transform: `scale(${s})`, opacity: Math.min(1, s * 1.5) }}>
                      <Pill color={C.green} solid style={{ fontSize: 26 }}>
                        <DrawCheck at={t} size={24} color="#0B1020" /> Done
                      </Pill>
                    </div>
                  </Card>
                </Pop>
              );
            })}
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 30 }}>
            <Pop at={tRe - 6}>
              <Card style={{ position: 'relative', overflow: 'hidden', width: 660, borderColor: lineColor, transform: `scale(${mile})` }} glow={`${lineColor}33`}>
                <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${scan * 100}%`, width: 8, background: C.blue, boxShadow: `0 0 30px 10px ${C.blue}88`, opacity: scanO }} />
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontFamily: monoFamily, color: lineColor, fontSize: 28, fontWeight: 600 }}>
                  <Icon name="history" size={30} color={lineColor} />
                  Line 34 · milestone · {money(2400)}
                </div>
                <div style={{ fontSize: 32, fontWeight: 700, margin: '10px 0 14px' }}>At most 5 open Sev-1 bugs</div>
                <Swap
                  at={tEarned}
                  a={
                    <Pill color={C.amber} style={{ fontSize: 28 }}>
                      Not met yet
                    </Pill>
                  }
                  b={
                    <Pill color={C.green} solid style={{ fontSize: 28 }}>
                      <DrawCheck at={tEarned + 6} size={26} color="#0B1020" /> Acceptance met: payable
                    </Pill>
                  }
                />
              </Card>
            </Pop>
            <Pop at={tDispute}>
              <div style={{ textAlign: 'center' }}>
                <Label style={{ fontSize: 26 }}>In dispute</Label>
                <div style={{ fontSize: 116, fontWeight: 900, color: C.amber, transform: `scale(${drop})` }}>
                  <Counter from={9120} to={6720} at={tDrops + 6} dur={44} />
                </div>
              </div>
            </Pop>
          </div>
        </div>
      </Stage>
    </Cam>
  );
};

/* ---------- 10. gate ---------- */
export const Gate: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const at = makeAt(cue, b);
  const tCut = at(0, 'simply cut');
  const tNot = at(0, 'Not yet');
  const tLast = at(1, 'Last month');
  const tChal = at(1, 'vendor challenged');
  const tLine = at(1, 'a line');
  const tNever = at(1, 'never answered');
  const tApp = at(2, 'approves');
  const tRef = at(2, 'Jira itself refuses');
  const arrow = useRamp(tLine, 16);
  const head = useRamp(tLine + 12, 6);
  return (
    <Cam frames={frames} keys={[[0, 1.04, 0, 40], [tCut, 1.02, 0, 20], [tLast, 1, 0, 0], [b[2]!, 1, 0, -20], [frames, 1.03, 0, -30]]}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 80, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 30 }}>
        <Say text="Can the buyer simply cut the rest?" from={b[0]! + 2} to={tNot - 14} size={56} marks={{ cut: C.red }} />
        <Pop at={tNot}>
          <Pill color={C.red} solid style={{ fontSize: 34, padding: '10px 26px' }}>
            Not yet
          </Pill>
        </Pop>
      </div>
      <div style={{ position: 'absolute', top: 210, left: 0, right: 0, display: 'flex', justifyContent: 'center', gap: 30, alignItems: 'center' }}>
        <Pop at={tLast}>
          <Card style={{ width: 560, padding: 26 }}>
            <div style={{ fontFamily: monoFamily, color: C.sub, fontSize: 26 }}>October invoice · line 12</div>
            <Wipe at={tChal} dur={26}>
              <div style={{ fontSize: 32, fontWeight: 700, marginTop: 8 }}>Vendor contested a flagged line</div>
            </Wipe>
          </Card>
        </Pop>
        <svg width={90} height={40} viewBox="0 0 90 40" style={{ overflow: 'visible' }}>
          <line x1={0} y1={20} x2={80 * arrow} y2={20} stroke={C.dim} strokeWidth={4} strokeLinecap="round" opacity={arrow > 0 ? 1 : 0} />
          <path d="M66 8 L82 20 L66 32" fill="none" stroke={C.dim} strokeWidth={4} strokeLinecap="round" opacity={head} />
        </svg>
        <Pop at={tNever - 8}>
          <Card style={{ width: 520, padding: 26, borderColor: `${C.red}88`, display: 'flex', alignItems: 'center', gap: 20 }}>
            <WaitClock size={66} color={C.red} from={tNever} speed={5} />
            <div>
              <div style={{ fontFamily: monoFamily, color: C.red, fontSize: 26 }}>Buyer</div>
              <div style={{ fontSize: 32, fontWeight: 700, marginTop: 6 }}>never answered</div>
            </div>
          </Card>
        </Pop>
      </div>
      <Abs x={960} y={470} center>
        <Pop at={b[2]! - 4}>
          <Btn pressAt={tApp + 12} color={C.blueDeep} style={{ fontSize: 30 }}>
            Approve short-pay
          </Btn>
        </Pop>
      </Abs>
      <Pointer fromX={1520} fromY={900} x={990} y={480} at={b[2]!} clickAt={tApp + 12} leave={tRef + 10} />
      <Abs x={960} y={560} style={{ transform: 'translateX(-50%)' }}>
        <Refusal
          at={tRef}
          title="Jira refused the transition"
          text="Service Receipt cannot approve the short-pay yet. Short-pay is on hold: the contest on invoice BL-20261118 (period ending 2026-11-18) line 12 has no answer."
        />
      </Abs>
    </Cam>
  );
};

/* ---------- 11. fair-pay ---------- */
const SOURCES = ['Pull request reviews', 'Comments', 'Reopens', 'Linked pages'];
export const FairPay: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const frame = useCurrentFrame();
  const at = makeAt(cue, b);
  const tBoth = at(0, 'both ways');
  const tLooks = at(0, 'looks for reasons');
  const tFlag = at(0, 'a flagged line');
  const tFine = at(0, 'might be fine');
  const tName = at(1, ['Fair-Pay', 'Fair Pay']);
  const tFound = at(1, 'a comment');
  const tLeo = at(1, 'names Leo');
  const tRel = at(1, 'related ticket');
  const tEpic = at(1, 'same epic');
  const tPays = at(1, 'buyer pays');
  const tTG = at(2, 'Teamwork Graph');
  const tWalk = at(2, 'walks the ticket');
  const tEpic2 = at(2, 'epic');
  const tFinds = at(2, 'finds a comment');
  const tNames = at(2, 'names Leo');
  const t30 = at(3, ['line 30', 'line thirty']);
  const tExpl = at(3, 'vendor explains');
  const tAgree = at(3, 'buyer agrees');
  // The search highlight sweeps the sources, then settles on Comments when Leo's comment is found.
  const wave = (f: number) => 1.5 - 1.5 * Math.cos(Math.max(0, f - tLooks) / 16);
  const settle = interpolate(frame, [tLeo - 10, tLeo + 4], [0, 1], { ...clamp, easing: Easing.inOut(Easing.sin) });
  const row = frame < tLeo - 10 ? wave(frame) : wave(tLeo - 10) + (1 - wave(tLeo - 10)) * settle;
  const rowO = interpolate(frame, [tLooks, tLooks + 8], [0, 1], clamp);
  const tiltOn = useRamp(tBoth, 10);
  const tiltOff = useRamp(tName, 30);
  const tilt = Math.sin((frame - tBoth) / 14) * 12 * tiltOn * (1 - tiltOff * 0.7);
  const nameO = useRamp(tName - 4, 10);
  const nameP = usePulse(tName, 0.12);
  const fineO = useRamp(tFine, 12);
  const leoP = usePulse(tNames + 10, 0.1);
  const rowColor = mix(C.teal, C.green, settle);
  const nodeY = 150;
  return (
    <Cam frames={frames} keys={[[0, 1.04, 0, 20], [tLooks, 1, 0, 0], [b[2]! - 10, 1, 0, 0], [tTG, 1.02, -40, 0], [b[3]!, 1.02, -40, -20], [frames, 1.03, -40, -20]]}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 66, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 24 }}>
        <Pop at={b[0]!}>
          <div style={{ transform: `rotate(${tilt}deg)` }}>
            <Badge icon="scale" color={C.teal} size={84} />
          </div>
        </Pop>
        <Say text="Fairness works both ways." from={b[0]! + 2} to={tBoth + 8} size={58} marks={{ ways: C.teal }} />
      </div>
      {/* left: Fair-Pay on line 9 */}
      <Abs x={120} y={190}>
        <Pop at={tLooks - 8}>
          <Card style={{ width: 800 }} glow={`${C.teal}22`}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 14 }}>
              <Badge icon="search" color={C.teal} size={64} />
              <div style={{ fontSize: 42, fontWeight: 900, opacity: nameO, transform: `scale(${nameP})`, transformOrigin: 'left center' }}>Fair-Pay</div>
            </div>
            <Pop at={tFlag} y={10}>
              <div style={{ fontFamily: monoFamily, fontSize: 28, color: C.amber }}>Line 9 · Accessibility audit · {money(1440)}</div>
            </Pop>
            <div style={{ position: 'relative', marginTop: 20, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ position: 'absolute', left: -6, right: -6, top: row * 70 - 4, height: 66, borderRadius: 14, border: `3px solid ${rowColor}`, opacity: rowO, boxShadow: `0 0 24px ${rowColor}66` }} />
              {SOURCES.map((t, i) => {
                const found = t === 'Comments';
                const f = found ? interpolate(frame, [tLeo, tLeo + 12], [0, 1], clamp) : 0;
                return (
                  <Pop key={t} at={tLooks + i * 6} y={12}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 28, height: 58, padding: '0 16px', borderRadius: 12, background: found ? `rgba(46,204,143,${0.04 + 0.12 * f})` : 'rgba(255,255,255,0.04)', border: `1px solid ${found ? mix('#3a4766', C.green, f) : C.line}` }}>
                      {found ? (
                        <Swap at={tLeo} dur={8} a={<Icon name="search" size={30} color={C.sub} />} b={<DrawCheck at={tLeo} size={30} color={C.green} />} />
                      ) : (
                        <Icon name="search" size={30} color={C.sub} />
                      )}
                      {found ? (
                        <Swap
                          at={tFound}
                          a={<span style={{ color: C.sub }}>{t}</span>}
                          b={
                            <span style={{ color: C.text, whiteSpace: 'nowrap', fontSize: 27 }}>
                              A comment on a{' '}
                              <Mark at={tRel} color={C.green}>
                                related ticket
                              </Mark>
                              ,{' '}
                              <Mark at={tEpic} color={C.green}>
                                same epic
                              </Mark>
                              ,{' '}
                              <Mark at={tLeo} color={C.green}>
                                names Leo
                              </Mark>
                            </span>
                          }
                        />
                      ) : (
                        <span style={{ color: C.sub }}>{t}</span>
                      )}
                    </div>
                  </Pop>
                );
              })}
            </div>
            <div style={{ marginTop: 20, display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'flex-start', opacity: fineO }}>
              <Btn color={C.amber} pressAt={tPays + 6} style={{ color: '#1a1300', fontSize: 28 }}>
                Concede: pay this line
              </Btn>
              <Pop at={tPays + 10}>
                <Pill color={C.green} style={{ fontSize: 28 }}>
                  <DrawCheck at={tPays + 10} size={28} /> the buyer pays the line
                </Pill>
              </Pop>
            </div>
          </Card>
        </Pop>
      </Abs>
      {/* right top: the Teamwork Graph walk */}
      <Abs x={960} y={190}>
        <Pop at={tTG - 4}>
          <Card style={{ width: 840, height: 370, position: 'relative', padding: 26, borderColor: `${C.purple}88` }} glow={`${C.purple}22`}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <Icon name="search" size={34} color={C.purple} />
              <span style={{ fontSize: 34, fontWeight: 800, color: C.purple }}>Teamwork Graph</span>
            </div>
            <div style={{ position: 'absolute', left: 0, top: 0 }}>
              <Line at={tEpic2} x1={170} y1={nodeY + 60} x2={420} y2={nodeY} color={C.purple} dur={16} />
              <Line at={tFinds} x1={420} y1={nodeY} x2={670} y2={nodeY + 60} color={C.purple} dur={16} />
            </div>
            {[
              { x: 170, y: nodeY + 60, id: 'CHK-12', sub: 'the ticket', t: tWalk },
              { x: 420, y: nodeY, id: 'CHK-1', sub: 'epic', t: tEpic2 },
              { x: 670, y: nodeY + 60, id: 'CHK-14', sub: 'a comment names Leo', t: tFinds },
            ].map((n) => (
              <div key={n.id} style={{ position: 'absolute', left: n.x, top: n.y, transform: 'translate(-50%, -50%)', textAlign: 'center' }}>
                <Pop at={n.t} y={10}>
                  <div style={{ display: 'inline-block', padding: '10px 20px', borderRadius: 14, background: C.cardSolid, border: `2px solid ${C.purple}`, fontFamily: monoFamily, fontSize: 30, fontWeight: 700, color: C.text, boxShadow: `0 0 24px ${C.purple}55` }}>{n.id}</div>
                  <div style={{ fontSize: 26, color: C.sub, marginTop: 8, whiteSpace: 'nowrap' }}>{n.sub}</div>
                </Pop>
              </div>
            ))}
            <div style={{ position: 'absolute', left: 670, top: nodeY + 136, transform: 'translate(-50%, 0)' }}>
              <Pop at={tNames}>
                <Pill color={C.green} solid style={{ fontSize: 28, transform: `scale(${leoP})` }}>
                  <Icon name="comment" size={28} color="#0B1020" /> Leo
                </Pill>
              </Pop>
            </div>
          </Card>
        </Pop>
      </Abs>
      {/* right bottom: line 30 */}
      <Abs x={960} y={584}>
        <Pop at={t30}>
          <Card style={{ width: 840, padding: 24 }}>
            <div style={{ fontFamily: monoFamily, fontSize: 28, color: C.amber }}>Line 30 · Loyalty points widget · {money(480)}</div>
            <div style={{ marginTop: 12 }}>
              <ChatBubble at={tExpl} who="agent" name="VENDOR CONTESTS" color={C.amber} width={780}>
                Here is why this work was needed.
              </ChatBubble>
            </div>
            <div style={{ marginTop: 12, display: 'flex', gap: 16, alignItems: 'center' }}>
              <Btn color={C.green} pressAt={tAgree + 4} style={{ fontSize: 28 }}>
                Uphold
              </Btn>
              <Pop at={tAgree + 10}>
                <Pill color={C.green} style={{ fontSize: 28 }}>Vendor wins this line</Pill>
              </Pop>
            </div>
          </Card>
        </Pop>
      </Abs>
    </Cam>
  );
};

/* ---------- 12. close ---------- */
export const Close: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const frame = useCurrentFrame();
  const at = makeAt(cue, b);
  const tAns = at(0, 'buyer answers');
  const tContest = at(0, "last month's contest");
  const tEvery = at(0, 'every question');
  const tHas = at(0, 'has an answer');
  const tThrough = at(0, 'goes through');
  const tCredit = at(0, ['Four thousand', '$4,800']);
  const tTwice = at(0, 'billed twice');
  const tRest = at(1, 'rest is released');
  const tCloses = at(1, 'invoice closes');
  const tDollar = at(1, 'every dollar');
  const answerLine = useRamp(tAns, 24);
  // The answer is shown big, then glides up to make room for every other question.
  const dock = interpolate(frame, [tContest + 18, Math.max(tContest + 50, tEvery - 2)], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });
  const answerPulse = usePulse(tContest + 30, 0.06, 26);
  const tiles = [
    { label: 'Invoiced', to: 86400, color: C.text, at: tThrough - 10 },
    { label: 'Credited back', to: 4800, color: C.amber, at: tCredit },
    { label: 'Paid', to: 81600, color: C.green, at: tRest },
  ];
  return (
    <Cam frames={frames} keys={[[0, 1.04, 0, 30], [tEvery, 1, 0, 10], [tThrough, 1.02, 0, -10], [frames, 1.03, 0, -20]]}>
      {/* the buyer's answer travels to last month's contest */}
      <div style={{ position: 'absolute', left: 0, right: 0, top: 70, display: 'flex', justifyContent: 'center', alignItems: 'center', gap: 30, transform: `translateY(${(1 - dock) * 300}px) scale(${1.3 - 0.3 * dock})` }}>
        <Pop at={tAns - 6} x={-40} y={0}>
          <div style={{ textAlign: 'center' }}>
            <Badge icon="user" color={C.blue} size={96} />
            <div style={{ fontSize: 28, fontWeight: 700, marginTop: 6 }}>Buyer</div>
          </div>
        </Pop>
        <div style={{ position: 'relative', width: 300, height: 40 }}>
          <div style={{ position: 'absolute', left: 0, right: 0, top: 18, height: 4, borderRadius: 2, background: `linear-gradient(90deg, ${C.blue}, ${C.green})`, opacity: 0.5, transformOrigin: 'left', transform: `scaleX(${answerLine})` }} />
          <div style={{ position: 'absolute', left: 10, top: 20 }}>
            <Stream at={tAns + 4} stop={tHas + 10} length={280} icon="comment" color={C.green} count={3} period={36} size={40} wave={6} />
          </div>
        </div>
        <Pop at={tContest - 6}>
          <Pill color={C.green} style={{ fontSize: 32, padding: '14px 28px', transform: `scale(${answerPulse})` }}>
            <DrawCheck at={tContest + 4} size={30} /> October line 12: buyer answered (upheld)
          </Pill>
        </Pop>
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 236, display: 'flex', justifyContent: 'center', gap: 28 }}>
        {[0, 1, 2, 3].map((i) => {
          const done = interpolate(frame, [tHas + i * 8, tHas + i * 8 + 10], [0, 1], clamp);
          const c = mix(C.amber, C.green, done);
          return (
            <Pop key={i} at={tEvery + i * 5} y={20}>
              <div style={{ width: 86, height: 86, borderRadius: 26, border: `3px solid ${c}`, background: `${c}22`, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `scale(${1 + 0.12 * Math.sin(done * Math.PI)})` }}>
                <Swap at={tHas + i * 8} dur={10} a={<span style={{ fontSize: 52, fontWeight: 900, color: C.amber, fontFamily }}>?</span>} b={<DrawCheck at={tHas + i * 8} size={50} />} style={{ placeItems: 'center' }} />
              </div>
            </Pop>
          );
        })}
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 366, display: 'flex', justifyContent: 'center', gap: 34 }}>
        {tiles.map((t) => (
          <Tile key={t.label} {...t} twiceAt={t.label === 'Credited back' ? tTwice : undefined} />
        ))}
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 676, display: 'flex', justifyContent: 'center' }}>
        <Stamp text="Invoice closed" at={tCloses} color={C.green} />
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 800, display: 'flex', justifyContent: 'center' }}>
        <Wipe at={tDollar - 20} dur={30}>
          <div style={{ fontSize: 34, color: C.sub }}>$77,280 + $4,320 released · every dollar tied to Jira work</div>
        </Wipe>
      </div>
    </Cam>
  );
};
const Tile: React.FC<{ label: string; to: number; color: string; at: number; twiceAt?: number }> = ({ label, to, color, at, twiceAt }) => {
  const pulse = usePulse(at + 40, 0.05);
  return (
    <Pop at={at}>
      <Card style={{ width: 480, textAlign: 'center', transform: `scale(${pulse})` }}>
        <Label style={{ fontSize: 26 }}>{label}</Label>
        <div style={{ fontSize: 90, fontWeight: 900, color, marginTop: 8 }}>
          <Counter from={0} to={to} at={at + 4} dur={36} />
        </div>
        {twiceAt !== undefined ? (
          <Wipe at={twiceAt} dur={18}>
            <div style={{ fontSize: 28, color: C.amber }}>for the line billed twice</div>
          </Wipe>
        ) : (
          <div style={{ height: 38 }} />
        )}
      </Card>
    </Pop>
  );
};

/* ---------- 13. rovo ---------- */
export const Rovo: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const at = makeAt(cue, b);
  const tAsk = at(0, 'just ask');
  const tCW = at(0, 'Checkweigher');
  const tAgent = at(0, 'Rovo agent');
  const tAns = at(0, 'answers from the receipt');
  const tAdmin = at(1, 'organization admin');
  const tOnce = at(1, 'connects it once');
  const tEach = at(1, 'each receipt');
  const tWritten = at(1, 'written');
  const tTG = at(1, 'Teamwork Graph');
  const tVis = at(1, 'visible only');
  const tSearch = at(1, 'Rovo Search');
  const pipe = useRamp(tWritten - 6, 20);
  return (
    <Cam frames={frames} keys={[[0, 1.03, 0, 20], [tAsk, 1, 0, 0], [b[1]!, 1.01, 0, 0], [frames, 1.02, 0, 0]]}>
      <Abs x={960} y={70} style={{ transform: 'translateX(-50%)' }}>
        <Pop at={b[0]! - 4}>
          <Card style={{ width: 1300, padding: 30 }} glow={`${C.purple}22`}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 20, height: 64 }}>
              <Badge icon="chat" color={C.purple} size={60} />
              <Wipe at={tCW} dur={14}>
                <div style={{ fontSize: 38, fontWeight: 800 }}>Checkweigher</div>
              </Wipe>
              <Pop at={tAgent}>
                <Pill color={C.purple} style={{ fontSize: 28 }}>Rovo agent</Pill>
              </Pop>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <ChatBubble at={tAsk} who="user">
                What did we pay for CHK-14?
              </ChatBubble>
              <ChatBubble at={tAns - 10} who="agent" name="CHECKWEIGHER" width={1100}>
                <Typewriter text="For ticket CHK-14 (Shipping options API), you paid a total of $2,880.00. This was billed on line 11 by Ada Okafor for 24.00 hours of work. The full amount has been released." at={tAns} cps={60} />
              </ChatBubble>
            </div>
          </Card>
        </Pop>
      </Abs>
      {/* the admin connects it once; from then on each receipt flows to the Teamwork Graph */}
      <Abs x={310} y={556}>
        <Pop at={tAdmin} x={-40} y={0}>
          <Pill color={C.blue} style={{ fontSize: 30, padding: '10px 24px' }}>
            <Icon name="user" size={30} color={C.blue} /> organization admin ·{' '}
            <Mark at={tOnce} color={C.blue}>
              connects it once
            </Mark>
          </Pill>
        </Pop>
      </Abs>
      <Abs x={310} y={630}>
        <div style={{ position: 'relative', width: 760, height: 150 }}>
          <Abs x={60} y={75} center>
            <Pop at={tEach}>
              <Badge icon="receipt" color={C.green} size={110} />
            </Pop>
          </Abs>
          <div style={{ position: 'absolute', left: 130, top: 72, width: 470, height: 6, borderRadius: 3, background: `linear-gradient(90deg, ${C.green}, ${C.purple})`, opacity: 0.5, transformOrigin: 'left', transform: `scaleX(${pipe})` }} />
          <div style={{ position: 'absolute', left: 150, top: 75 }}>
            <Stream at={tWritten} length={420} icon="receipt" color={C.green} count={4} period={44} size={40} wave={6} />
          </div>
          <Abs x={680} y={75} center>
            <Pop at={tTG - 6}>
              <Badge icon="search" color={C.purple} size={110} />
            </Pop>
          </Abs>
        </div>
      </Abs>
      <div style={{ position: 'absolute', left: 1110, top: 556, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-start' }}>
        <Pop at={tTG} x={40} y={0}>
          <Pill color={C.purple} style={{ fontSize: 28 }}>
            <Icon name="doc" size={28} color={C.purple} /> Receipt BL-20261203 → Teamwork Graph
          </Pill>
        </Pop>
        <Pop at={tTG + 16} x={40} y={0}>
          <Pill color={C.green} style={{ fontSize: 28 }}>linked to SRVI-2 and every billed ticket</Pill>
        </Pop>
        <Pop at={tVis} x={40} y={0}>
          <Pill color={C.blue} style={{ fontSize: 28 }}>
            <Icon name="lock" size={28} color={C.blue} /> visible to the invoice's people only
          </Pill>
        </Pop>
        <Pop at={tSearch} x={40} y={0}>
          <Pill color={C.purple} solid style={{ fontSize: 28 }}>
            <Icon name="search" size={28} color="#0B1020" /> Rovo Search finds it
          </Pill>
        </Pop>
      </div>
    </Cam>
  );
};

/* ---------- 14. live ---------- */
const SR_SHOTS = [
  { src: 'shots/sr-panel.png', label: 'The receipt on the request: 30 clean, 4 flagged', w: 416, h: 656 },
  { src: 'shots/sr-refusal.png', label: 'Jira refuses the short-pay, word for word', w: 416, h: 466 },
  { src: 'shots/sr-graph.png', label: 'Fair-Pay from Jira and the Teamwork Graph', w: 626, h: 508 },
  { src: 'shots/sr-rovo.png', label: 'Checkweigher in Rovo Chat', w: 484, h: 540 },
];
export const Live: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const frame = useCurrentFrame();
  const at = makeAt(cue, b);
  const tRuns = at(0, 'runs live');
  const tCloud = at(0, 'Jira Cloud');
  const tScreens = at(0, 'own screens');
  const tFlow = at(0, 'workflow');
  const arrive = [b[0]! + 4, tRuns, tCloud + 16, tScreens];
  // After the sentence, a soft focus walks across the four real screens so each one can be read.
  const end = frames - 30;
  const span = (end - tFlow) / 3;
  const focus: [number, number][] = [[tFlow, 0], [tFlow + span * 0.55, 0], [tFlow + span, 1], [tFlow + span * 1.55, 1], [tFlow + span * 2, 2], [tFlow + span * 2.55, 2], [tFlow + span * 3, 3]];
  return (
    <Cam frames={frames} push={0.02} keys={[[0, 1, 0, 0], [frames, 1.01, 0, 0]]}>
      <Stage>
        <div style={{ position: 'absolute', top: 50, display: 'flex', alignItems: 'center', gap: 16 }}>
          <div style={{ width: 18, height: 18, borderRadius: '50%', background: C.red, opacity: 0.8 + 0.2 * Math.sin(frame / 20), boxShadow: `0 0 18px ${C.red}` }} />
          <Label color={C.text} style={{ fontSize: 28 }}>
            Live on{' '}
            <Mark at={tCloud} color={C.blue}>
              Jira Cloud
            </Mark>{' '}
            · real screens
          </Label>
        </div>
        <div style={{ marginTop: 40 }}>
          <Wall shots={SR_SHOTS.map((s) => ({ ...s, src: staticFile(s.src) }))} arrive={arrive} focus={focus} height={600} gap={30} />
        </div>
      </Stage>
    </Cam>
  );
};

/* ---------- 15. tech ---------- */
const TECH: { icon: Parameters<typeof Icon>[0]['name']; label: string; color: string; phrase: string | null }[] = [
  { icon: 'bolt', label: 'Atlassian Forge', color: C.blue, phrase: 'Atlassian Forge' },
  { icon: 'flow', label: 'Jira workflow gate', color: C.red, phrase: 'workflow gate' },
  { icon: 'db', label: 'Forge SQL', color: C.teal, phrase: 'Forge SQL' },
  { icon: 'clock', label: 'Async queues', color: C.amber, phrase: null },
  { icon: 'search', label: 'Teamwork Graph connector', color: C.purple, phrase: 'Teamwork Graph connector' },
  { icon: 'chat', label: 'Rovo agent + MCP', color: C.purple, phrase: 'Rovo agent' },
  { icon: 'ticket', label: 'Jira Service Management', color: C.blue, phrase: null },
  { icon: 'test', label: '974 automated tests', color: C.green, phrase: null },
];
export const Tech: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const at = makeAt(cue, b);
  const tBuilt = at(0, 'built entirely');
  const tServer = at(0, ['M C P', 'MCP']);
  const tMoney = at(1, 'decides money');
  const tRules = at(1, 'plain rules');
  const tTests = at(1, 'automated tests');
  const tNumber = at(1, 'every number');
  const tTraced = at(1, 'traced');
  const times = TECH.map((t, i) => (t.phrase ? at(0, t.phrase) : i === 3 ? at(0, 'Forge SQL', 18) : i === 6 ? tServer + 10 : tTests - 4));
  // The first card arrives with the line itself, so the opening second is never an empty stage.
  times[0] = Math.min(times[0]!, tBuilt + 6);
  return (
    <Cam frames={frames} push={0.02} keys={[[0, 1.05, 0, 40], [tBuilt + 50, 1, 0, 0], [b[1]!, 1.01, 0, -20], [frames, 1.02, 0, -30]]}>
      <Stage>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 410px)', gap: 28 }}>
          {TECH.map((t, i) => (
            <TechCard key={t.label} t={t} at={times[i]!} tests={i === 7} />
          ))}
        </div>
        <div style={{ marginTop: 26, width: 1724 }}>
          <Pop at={tBuilt} y={10}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <span style={{ fontSize: 28, fontWeight: 700, color: C.blue, whiteSpace: 'nowrap' }}>built entirely on Atlassian Forge</span>
              <Fill from={tBuilt} to={tServer + 20} color={C.blue} width={1240} height={10} />
            </div>
          </Pop>
        </div>
        <div style={{ marginTop: 50, display: 'flex', gap: 24 }}>
          <Pop at={tMoney - 12}>
            <Pill color={C.green} style={{ fontSize: 32, padding: '10px 24px' }}>
              <Icon name="shield" size={30} color={C.green} /> No AI decides money
            </Pill>
          </Pop>
          <Pop at={tRules}>
            <Pill color={C.amber} style={{ fontSize: 32, padding: '10px 24px' }}>9 plain rules</Pill>
          </Pop>
          <Pop at={tNumber}>
            <Pill color={C.blue} style={{ fontSize: 32, padding: '10px 24px' }}>
              Integer cents, every figure{' '}
              <Mark at={tTraced} color={C.blue}>
                traceable
              </Mark>
            </Pill>
          </Pop>
        </div>
      </Stage>
    </Cam>
  );
};
const TechCard: React.FC<{ t: (typeof TECH)[number]; at: number; tests: boolean }> = ({ t, at, tests }) => {
  const pulse = usePulse(at + 6, 0.06);
  return (
    <Pop at={at}>
      <Card style={{ display: 'flex', alignItems: 'center', gap: 20, padding: 26, transform: `scale(${pulse})` }}>
        <Badge icon={t.icon} color={t.color} size={76} />
        <div style={{ fontSize: 30, fontWeight: 700 }}>
          {tests ? (
            <>
              <Counter from={0} to={974} at={at} dur={36} fmt={(n) => `${Math.round(n)}`} /> automated tests
            </>
          ) : (
            t.label
          )}
        </div>
      </Card>
    </Pop>
  );
};

/* ---------- 16. outro ---------- */
export const Outro: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const at = makeAt(cue, b);
  const tPay = at(0, 'Pay for the work');
  const tHappened = at(0, 'that happened');
  const tArgue = at(0, 'argue only');
  const tDoubt = at(0, 'really in doubt');
  return (
    <Cam frames={frames} keys={[[0, 1.05, 0, 20], [tPay, 1, 0, 0], [frames, 1.03, 0, -10]]}>
      <Stage>
        <Logo at={b[0]!} size={0.9} />
        <div style={{ marginTop: 50, textAlign: 'center' }}>
          <Say text="Pay for the work that happened." from={tPay} to={tHappened + 12} size={48} color={C.sub} weight={700} marks={{ happened: C.green }} />
          <div style={{ height: 10 }} />
          <Say text="Argue only about what is really in doubt." from={tArgue} to={tDoubt + 16} size={48} weight={800} marks={{ doubt: C.amber }} />
        </div>
        <Pop at={tDoubt + 30}>
          <div style={{ marginTop: 50 }}>
            <Pill color={C.blue} style={{ fontSize: 30 }}>Built on Atlassian Forge · Codegeist 2026</Pill>
          </div>
        </Pop>
      </Stage>
    </Cam>
  );
};

export const SR_SCENES: Record<string, React.FC<SceneProps>> = {
  hook: Hook,
  problem: Problem,
  insight: Insight,
  intro: Intro,
  submit: Submit,
  match: Match,
  flags: Flags,
  release: Release,
  bugs: Bugs,
  gate: Gate,
  fairpay: FairPay,
  close: Close,
  rovo: Rovo,
  live: Live,
  tech: Tech,
  outro: Outro,
};

export { Img };
