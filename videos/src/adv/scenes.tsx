// The Advocate: one component per narration scene. `b` holds each sentence's start frame and `cue(i, 'phrase')` the
// frame where that phrase is spoken, so every element lands on the word that introduces it. Wording and figures come
// from the live judge path (apps/advocate/M2-LIVE.md) and the engine's demo replay (CLM-1: E3 vs E4, 78%).
// Motion rules: things arrive on their word, a slow camera keeps the picture moving between beats, and every state
// change is blended over several frames (no hard toggles), so nothing flickers.
import React from 'react';
import { interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Badge, Btn, Card, ChatBubble, Counter, Cursor, Icon, Pill, Pop, Refusal, Stamp, Typewriter, clamp, useProgress, useSpring } from '../components/motion';
import type { Cue } from '../Video';
import type { SceneTiming } from '../lib/timing';
import { C, fontFamily, monoFamily } from '../lib/theme';
import { CamStage, Cross, cueFor, Fill, Glow, Mark, Scan, ShotRow, Strike, Tick, Under, Wire, alpha, mix, useOn, usePulse, usePulses, useT } from './fx';

export type SceneProps = { b: number[]; frames: number; cue: Cue; lines: SceneTiming['lines'] };
const P = C.purple;
const NEVER = 1e6;
const gbp = (n: number) => `£${Math.round(n).toLocaleString('en-GB')}`;
/** Evenly spaced frames from a to b (n of them, a and b included). */
const spread = (a: number, b: number, n: number): number[] => Array.from({ length: n }, (_, i) => Math.round(a + (n > 1 ? ((b - a) * i) / (n - 1) : 0)));

const EDITIONS = [
  { e: 'E1', from: '2021' },
  { e: 'E2', from: '2022' },
  { e: 'E3', from: '2023' },
  { e: 'E4', from: '2024' },
];

/** A heading in the scene's own words. */
const Head: React.FC<{ at: number; children: React.ReactNode; size?: number; color?: string; out?: number }> = ({ at, children, size = 36, color = C.text, out }) => (
  <Pop at={at} y={24} out={out}>
    <div style={{ fontSize: size, fontWeight: 800, color, letterSpacing: -0.5, textAlign: 'center' }}>{children}</div>
  </Pop>
);

/** Absolutely placed box, horizontally centred on x (px from the left of the frame). */
const At: React.FC<{ x?: number; y: number; children: React.ReactNode; style?: React.CSSProperties; left?: number }> = ({ x = 960, y, children, style, left }) => (
  <div style={{ position: 'absolute', top: y, width: 'max-content', ...(left !== undefined ? { left } : { left: x, transform: 'translateX(-50%)' }), ...style }}>{children}</div>
);

/* ---------- 1. hook ---------- */
export const Hook: React.FC<SceneProps> = ({ cue }) => {
  const cDecl = cue(0, 'declined');
  const cLetter = cue(0, 'The letter says');
  const c47 = cue(0, 'clause four');
  const cGrad = cue(0, 'Gradual leaks');
  const cNot = cue(0, 'not covered');
  const cBought = cue(1, 'you agreed to');
  const c47b = cue(1, 'clause four');
  const cExist = cue(1, 'did not exist');
  const slide = useSpring(2, { damping: 18 });
  const title = useSpring(cDecl - 3, { damping: 13 });
  const body = useSpring(cLetter - 2, { damping: 16 });
  const aside = useSpring(cBought - 8, { damping: 18, stiffness: 90 });
  const pol = useSpring(cBought, { damping: 16 });
  const pulse47 = usePulses([c47, cExist], 0.12);
  const notCov = useSpring(cNot - 2, { damping: 12 });
  const slot = useSpring(c47b - 2, { damping: 14 });
  const gone = useT(cExist + 4, 10);
  const frame = useCurrentFrame();
  return (
    <CamStage keys={[{ at: cLetter, s: 1.05, y: 10, dur: 40 }, { at: c47, s: 1.09, x: -30, dur: 30 }, { at: cBought - 8, s: 1, x: 0, y: 0, dur: 30 }, { at: cExist, s: 1.04, x: 30, dur: 40 }]}>
      <div style={{ position: 'absolute', left: 470 - aside * 360, top: 230, transform: `translateY(${(1 - slide) * 700}px) rotate(${-2 + slide - aside * 0.6}deg) scale(${1 - aside * 0.14})`, transformOrigin: 'left top' }}>
        <div style={{ width: 980, background: C.paper, borderRadius: 10, padding: '46px 56px', color: C.ink, fontFamily, boxShadow: '0 50px 120px rgba(0,0,0,0.55)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 24, color: '#778' }}>
            <span>Claims department</span>
            <span style={{ fontFamily: monoFamily }}>Claim CLM-1</span>
          </div>
          <div style={{ fontSize: 50, fontWeight: 900, margin: '24px 0 18px', opacity: Math.min(1, title * 1.4), transform: `translateY(${(1 - title) * 24}px) scale(${0.94 + 0.06 * title})`, transformOrigin: 'left center' }}>Your claim has been declined</div>
          <div style={{ fontSize: 32, lineHeight: 1.5, opacity: Math.min(1, body * 1.4), transform: `translateY(${(1 - body) * 20}px)` }}>
            Damage caused by <Under at={cGrad} color={C.red} thick={4}>gradual leakage</Under> over a period of time is excluded under{' '}
            <span style={{ display: 'inline-block', fontWeight: 800, transform: `scale(${pulse47})` }}>
              <Mark at={c47} color="#FFC233" strength={0.55}>
                <Strike at={cExist} color={C.red}>clause 4.7</Strike>
              </Mark>
            </span>
            .
          </div>
          <div style={{ marginTop: 22, height: 50, opacity: Math.min(1, notCov * 1.4), transform: `translateX(${(1 - notCov) * -30}px)` }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, padding: '8px 20px', borderRadius: 999, background: alpha(C.red, 0.12), border: `2px solid ${C.red}`, color: '#C23B3B', fontWeight: 800, fontSize: 28 }}>
              <Icon name="x" size={26} color="#C23B3B" stroke={2.6} /> Not covered
            </span>
          </div>
        </div>
      </div>
      <div style={{ position: 'absolute', left: 1010, top: 250, width: 640, opacity: Math.min(1, pol * 1.4), transform: `translateX(${(1 - pol) * 280}px) rotate(${(1 - pol) * 5 + 1}deg)` }}>
        <div style={{ background: '#EEF1F8', borderRadius: 10, padding: '36px 42px', color: C.ink, fontFamily, boxShadow: '0 40px 100px rgba(0,0,0,0.5)' }}>
          <div style={{ fontSize: 40, fontWeight: 900, marginBottom: 22 }}>The policy you bought</div>
          {[92, 78, 86, 64].map((w, k) => {
            const d = interpolate(frame, [cBought + 6 + k * 5, cBought + 18 + k * 5], [0, 1], clamp);
            return <div key={k} style={{ height: 13, width: `${w * d}%`, background: '#CCD3E2', borderRadius: 7, marginBottom: 16 }} />;
          })}
          <div style={{ marginTop: 22, display: 'flex', alignItems: 'center', gap: 18, border: `3px dashed ${mix('#8A93A8', C.red, gone)}`, borderRadius: 12, padding: '16px 20px', opacity: Math.min(1, slot * 1.4), transform: `scale(${0.9 + 0.1 * slot})` }}>
            <span style={{ fontSize: 32, fontWeight: 800, color: mix('#1D2433', '#8A93A8', gone) }}>
              <Strike at={cExist} color={C.red}>clause 4.7</Strike>
            </span>
            <Cross at={cExist} size={46} />
            <span style={{ fontSize: 30, fontWeight: 800, color: '#C23B3B', opacity: useT(cExist + 6, 10) }}>did not exist</span>
          </div>
        </div>
      </div>
      <div style={{ position: 'absolute', left: 300, top: 690 }}>
        <Stamp text="Not in your policy" at={cExist + 8} color={C.red} rotate={-6} size={46} />
      </div>
    </CamStage>
  );
};

/* ---------- 2. problem ---------- */
type TimelineProps = { at: number; boxAts: number[]; waveAt?: number; agreedAt?: number; agreedOut?: number; webAt?: number; webOut?: number; citedAt?: number; exclAt?: number; notAt?: number; width?: number };
export const Timeline: React.FC<TimelineProps> = ({ at, boxAts, waveAt = NEVER, agreedAt = NEVER, agreedOut, webAt = NEVER, webOut, citedAt = NEVER, exclAt = NEVER, notAt = NEVER, width = 1400 }) => {
  const frame = useCurrentFrame();
  const step = width / (EDITIONS.length - 1);
  const draw = interpolate(frame, [at, Math.max(at + 10, boxAts[3]! + 6)], [0, 1], clamp);
  const g = useT(agreedAt, 12);
  const w = useT(webAt, 12);
  const r = useT(citedAt, 12);
  const ex = useSpring(exclAt, { damping: 16 });
  const exMove = useT(exclAt + 8, Math.max(10, notAt - exclAt - 4));
  const exOut = useOn(0, notAt + 24, 12);
  const bounce = interpolate(frame, [notAt, notAt + 8, notAt + 18], [0, 1, 0], clamp);
  return (
    <div style={{ position: 'relative', width, height: 260 }}>
      <div style={{ position: 'absolute', top: 120, left: 0, height: 6, width: width * draw, background: `linear-gradient(90deg, ${C.blue}, ${P})`, borderRadius: 3 }} />
      {EDITIONS.map((e, i) => {
        const s = useSpring(boxAts[i]!);
        const wave = usePulse(waveAt + i * 5, 0.1, 18);
        const color = e.e === 'E3' ? mix(C.text, C.green, g) : e.e === 'E4' ? (r > 0 ? mix(C.blue, C.red, r) : mix(C.text, C.blue, w)) : C.text;
        const lit = e.e === 'E3' ? g : e.e === 'E4' ? Math.max(w, r) : 0;
        return (
          <div key={e.e} style={{ position: 'absolute', left: i * step - 70, top: 70, width: 140, textAlign: 'center', opacity: Math.min(1, s * 1.4), transform: `scale(${(0.7 + 0.3 * s) * wave})` }}>
            <div style={{ width: 104, height: 104, margin: '0 auto', borderRadius: 26, background: C.cardSolid, border: `3px solid ${color}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 40, fontWeight: 900, color, boxShadow: `0 0 ${40 * lit}px ${alpha(e.e === 'E3' ? C.green : r > 0 ? C.red : C.blue, 0.55 * lit)}` }}>
              {e.e}
            </div>
            <div style={{ fontSize: 28, color: C.sub, marginTop: 12 }}>from {e.from}</div>
          </div>
        );
      })}
      <div style={{ position: 'absolute', left: 2 * step - 170, top: -46, width: 340, textAlign: 'center' }}>
        <Pop at={agreedAt} out={agreedOut}>
          <Pill color={C.green} solid style={{ fontSize: 28, whiteSpace: 'nowrap' }}>
            You agreed to this one
          </Pill>
        </Pop>
      </div>
      <div style={{ position: 'absolute', left: 3 * step - 170, top: -46, width: 340, textAlign: 'center' }}>
        <Pop at={webAt} out={webOut}>
          <Pill color={C.blue} solid style={{ fontSize: 28, whiteSpace: 'nowrap' }}>
            <Icon name="search" size={26} color="#0B1020" stroke={2.4} /> Website today
          </Pill>
        </Pop>
      </div>
      <div style={{ position: 'absolute', left: 3 * step - 190, top: 234, width: 380, textAlign: 'center' }}>
        <Pop at={citedAt}>
          <Pill color={C.red} solid style={{ fontSize: 28, whiteSpace: 'nowrap' }}>
            The decline quotes this one
          </Pill>
        </Pop>
      </div>
      <div style={{ position: 'absolute', top: -40, left: 3 * step - 90 - exMove * (step - 60) - bounce * -30, opacity: Math.min(1, ex * 1.4) * exOut, transform: `scale(${0.8 + 0.2 * ex})` }}>
        <Pill color={C.red} style={{ fontSize: 28, whiteSpace: 'nowrap' }}>exclusion</Pill>
      </div>
      <div style={{ position: 'absolute', left: 2 * step + 30, top: 50 }}>
        <Cross at={notAt} size={50} />
      </div>
    </div>
  );
};

export const Problem: React.FC<SceneProps> = ({ cue }) => {
  const cPol = cue(0, 'Policy wording');
  const cTime = cue(0, 'changes over time');
  const cEach = cue(0, 'Each version');
  const cEd = cue(0, 'an edition');
  const cBinds = cue(1, 'What binds you');
  const cAgreed = cue(1, 'you agreed to');
  const cWeb = cue(1, 'website today');
  const cHappens = cue(2, 'It really happens');
  const cFos = cue(2, 'Financial Ombudsman');
  const cRuled = cue(2, 'decision');
  const cDecl = cue(2, 'In one');
  const cExcl = cue(2, 'decision');
  const cNotIn = cue(2, 'the insurer');
  const cInsurer = cue(2, 'the insurer admitted');
  const cWrong = cue(2, 'quoted the wrong');
  const cYear = cue(3, 'In twenty');
  const cUpheld = cue(3, 'upheld');
  const c41 = cue(3, 'forty-one');
  const cBuild = cue(3, 'buildings insurance');
  const cEachCase = cue(3, 'each case');
  const cUpTo = cue(3, 'up to');
  const c680 = cue(3, 'six hundred');
  const cFees = cue(3, 'in fees');
  const cRedress = cue(3, 'in fees') + 24;

  const headOut = useT(cHappens, 14);
  const tl = useSpring(cHappens - 2, { damping: 18, stiffness: 90 });
  const tlOut = useT(cYear - 4, 14);
  const fos = useSpring(cFos - 4, { damping: 15 });
  const fosUp = useSpring(cYear - 4, { damping: 18, stiffness: 90 });
  const ruled = usePulse(cRuled, 0.16, 24);
  const quote = useT(cInsurer, 12);
  const year = useSpring(cYear + 4, { damping: 13 });
  const s1 = useSpring(cUpheld - 4, { damping: 15 });
  const s2 = useSpring(cEachCase - 4, { damping: 15 });
  const ring = useProgress(c41 - 4, 26);
  const p41 = usePulse(c41 + 24, 0.08, 22);
  const p680 = usePulse(c680 + 26, 0.08, 22);
  return (
    <CamStage
      keys={[
        { at: cTime, s: 1.04, dur: 60 },
        { at: cAgreed, x: -60, s: 1.07, dur: 30 },
        { at: cWeb, x: -160, dur: 30 },
        { at: cHappens, x: 0, y: 0, s: 1, dur: 30 },
        { at: cDecl, y: 120, s: 1.08, dur: 30 },
        { at: cInsurer - 6, y: -40, s: 1.05, dur: 30 },
        { at: cYear, y: 0, s: 1, dur: 30 },
        { at: cUpheld, x: 160, s: 1.05, dur: 36 },
        { at: cEachCase, x: -160, dur: 40 },
        { at: cRedress - 6, x: 0, s: 1.02, dur: 36 },
      ]}
    >
      <At y={110} style={{ opacity: 1 - headOut, transform: `translateX(-50%) translateY(${-50 * headOut}px)` }}>
        <Head at={cPol} size={58}>
          Policy wording <Mark at={cTime} color={C.blue} strength={0.35}>changes over time</Mark>.
        </Head>
      </At>
      <div style={{ position: 'absolute', left: 260, top: 400 - tl * 200 - tlOut * 80, opacity: 1 - tlOut, transform: `scale(${1 - tl * 0.28})`, transformOrigin: 'center top' }}>
        <Timeline at={cTime} boxAts={spread(cEach, cEd, 4)} waveAt={cEd + 6} agreedAt={cAgreed} agreedOut={cHappens} webAt={cWeb} webOut={cHappens} citedAt={cDecl} exclAt={cExcl} notAt={cNotIn} />
      </div>
      <At y={500 - fosUp * 370} style={{ opacity: Math.min(1, fos * 1.4), transform: `translateX(-50%) translateY(${(1 - fos) * 60}px) scale(${1 - fosUp * 0.14})`, transformOrigin: 'center top' }}>
        <Card style={{ width: 1120, display: 'flex', alignItems: 'center', gap: 26 }}>
          <div style={{ transform: `scale(${ruled}) rotate(${(ruled - 1) * -40}deg)` }}>
            <Badge icon="scale" color={C.amber} size={90} />
          </div>
          <div>
            <div style={{ fontSize: 28, color: C.sub }}>Financial Ombudsman decision DRN7270146</div>
            <div style={{ fontSize: 40, fontWeight: 900, lineHeight: 1.25, opacity: quote, transform: `translateY(${(1 - quote) * 14}px)`, minHeight: 50 }}>
              The insurer <Mark at={cWrong} color={C.amber} strength={0.35}>"quoted the wrong policy"</Mark>
            </div>
          </div>
        </Card>
      </At>
      <At y={330} style={{ opacity: Math.min(1, year * 1.4), transform: `translateX(-50%) scale(${0.6 + 0.4 * year})` }}>
        <Pill color={C.amber} solid style={{ fontSize: 30 }}>
          <Icon name="calendar" size={28} color="#0B1020" stroke={2.2} /> 2024/25
        </Pill>
      </At>
      <div style={{ position: 'absolute', top: 420, left: 280, display: 'flex', gap: 40 }}>
        <div style={{ opacity: Math.min(1, s1 * 1.4), transform: `translateY(${(1 - s1) * 60}px)` }}>
          <Card style={{ width: 640, height: 300, display: 'flex', alignItems: 'center', gap: 30 }} glow={alpha(C.red, 0.15)}>
            <svg width={170} height={170} viewBox="0 0 170 170" style={{ flexShrink: 0, transform: `scale(${p41})` }}>
              <circle cx={85} cy={85} r={70} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth={22} />
              <circle cx={85} cy={85} r={70} fill="none" stroke={C.red} strokeWidth={22} strokeLinecap="round" pathLength={100} strokeDasharray="100" strokeDashoffset={100 - 41 * ring} transform="rotate(-90 85 85)" />
            </svg>
            <div>
              <div style={{ fontSize: 30, fontWeight: 800, color: C.red, letterSpacing: 2, textTransform: 'uppercase' }}>upheld</div>
              <div style={{ fontSize: 92, fontWeight: 900, lineHeight: 1, transform: `scale(${p41})`, transformOrigin: 'left center' }}>
                <Counter from={0} to={41} at={c41 - 4} dur={26} fmt={(n) => `${Math.round(n)}%`} />
              </div>
              <div style={{ fontSize: 26, color: C.sub, marginTop: 10, opacity: useT(cBuild, 12) }}>buildings-insurance complaints, FOS 2024/25</div>
            </div>
          </Card>
        </div>
        <div style={{ opacity: Math.min(1, s2 * 1.4), transform: `translateY(${(1 - s2) * 60}px)` }}>
          <Card style={{ width: 640, height: 300, display: 'flex', alignItems: 'center', gap: 30 }} glow={alpha(C.amber, 0.15)}>
            <div style={{ transform: `scale(${p680})` }}>
              <Badge icon="money" color={C.amber} size={120} />
            </div>
            <div>
              <div style={{ fontSize: 30, fontWeight: 800, color: C.amber, letterSpacing: 2, textTransform: 'uppercase', opacity: useT(cUpTo - 4, 10) }}>up to</div>
              <div style={{ fontSize: 92, fontWeight: 900, lineHeight: 1, transform: `scale(${p680})`, transformOrigin: 'left center' }}>
                <Counter from={0} to={680} at={c680 - 4} dur={28} fmt={(n) => gbp(n)} />
              </div>
              <div style={{ fontSize: 26, color: C.sub, marginTop: 10, opacity: useT(cFees, 12) }}>case fee per complaint, 2026/27</div>
            </div>
          </Card>
        </div>
      </div>
      <At x={1300} y={750}>
        <Pop at={cRedress}>
          <Pill color={C.amber} style={{ fontSize: 28 }}>before any redress</Pill>
        </Pop>
      </At>
    </CamStage>
  );
};

/* ---------- 3. intro ---------- */
export const Logo: React.FC<{ at: number; size?: number }> = ({ at, size = 1 }) => {
  const frame = useCurrentFrame();
  const draw = useProgress(at, 40);
  const s = useSpring(at + 10);
  const sheen = 0.5 + 0.5 * Math.sin((frame - at) / 22);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 36 * size }}>
      <div style={{ width: 170 * size, height: 170 * size, borderRadius: 44 * size, background: `linear-gradient(135deg, ${P}, #5a49c8)`, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `scale(${s}) rotate(${(1 - s) * -30}deg)`, boxShadow: `0 0 ${60 + 40 * sheen}px ${P}77` }}>
        <Icon name="shield" size={110 * size} color="#fff" stroke={1.6} draw={draw} />
      </div>
      <div style={{ fontSize: 120 * size, fontWeight: 900, letterSpacing: -3, opacity: s, transform: `translateX(${(1 - s) * -40}px)` }}>The Advocate</div>
    </div>
  );
};
export const Intro: React.FC<SceneProps> = ({ b, cue }) => {
  const cJira = cue(0, 'Jira');
  const cConf = cue(0, 'Confluence');
  const cBefore = cue(1, 'Before a claim');
  const cBuilds = cue(1, 'it builds');
  const cStrong = cue(1, 'strongest');
  const cHonest = cue(1, 'honest');
  const cCust = cue(1, 'for the customer');
  const cAnd = cue(2, 'And Jira');
  const cNotLet = cue(2, 'will not let');
  const cOut = cue(2, 'go out');
  const cPerson = cue(2, 'a person');
  const cEvery = cue(2, 'answered every argument');
  const up = useSpring(cBefore - 6, { damping: 18, stiffness: 90 });
  const c1 = useSpring(cBefore, { damping: 16 });
  const c1in = useT(cBuilds - 2, 12);
  const c2 = useSpring(cNotLet - 4, { damping: 16 });
  const pUser = usePulse(cCust, 0.14);
  const pLock = usePulse(cOut, 0.16);
  const lockDraw = useProgress(cOut - 6, 20);
  return (
    <CamStage keys={[{ at: -1, s: 1.04, dur: 1 }, { at: cBefore - 6, s: 1, dur: 30 }, { at: cAnd, x: -40, dur: 40 }]}>
      <At y={300 - up * 190} style={{ transform: `translateX(-50%) scale(${1 - up * 0.3})`, transformOrigin: 'center top' }}>
        <Logo at={b[0]! + 2} />
        <div style={{ display: 'flex', gap: 22, justifyContent: 'center', marginTop: 34 }}>
          <Pop at={cJira - 3}>
            <Pill color={C.blue} style={{ fontSize: 32 }}>
              <Icon name="ticket" size={30} color={C.blue} /> Jira
            </Pill>
          </Pop>
          <Pop at={cConf - 3}>
            <Pill color={C.teal} style={{ fontSize: 32 }}>
              <Icon name="doc" size={30} color={C.teal} /> Confluence
            </Pill>
          </Pop>
        </div>
      </At>
      <div style={{ position: 'absolute', left: 300, top: 420, opacity: Math.min(1, c1 * 1.4), transform: `translateX(${(1 - c1) * -80}px)` }}>
        <Card style={{ width: 580, height: 300, padding: 32 }} glow={alpha(C.green, 0.12 * c1in)}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
            <div style={{ transform: `scale(${pUser * (0.6 + 0.4 * c1in)})`, opacity: c1in }}>
              <Badge icon="user" color={C.green} size={76} />
            </div>
            <div style={{ fontSize: 34, fontWeight: 800, lineHeight: 1.25, opacity: c1in }}>
              Builds the <Mark at={cStrong} color={C.green} strength={0.3}>customer’s case</Mark>
            </div>
          </div>
          <div style={{ marginTop: 34, display: 'flex', flexDirection: 'column', gap: 20 }}>
            {[cBuilds, cStrong, cHonest].map((a, k) => (
              <div key={k} style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                <Tick at={a + 12} size={34} />
                <Fill at={a} dur={16} color={C.green} width={420} height={12} />
              </div>
            ))}
          </div>
        </Card>
      </div>
      <Wire x1={900} y1={570} x2={1030} y2={570} at={cAnd} dur={14} color={C.dim} width={5} />
      <div style={{ position: 'absolute', left: 1040, top: 420, opacity: Math.min(1, c2 * 1.4), transform: `translateX(${(1 - c2) * 80}px)` }}>
        <Card style={{ width: 580, height: 300, padding: 32 }} glow={alpha(C.red, 0.12 * c2)}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 20 }}>
            <div style={{ transform: `scale(${pLock})`, width: 76, height: 76, borderRadius: 24, background: alpha(C.red, 0.13), border: `2px solid ${alpha(C.red, 0.47)}`, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <Icon name="lock" size={42} color={C.red} draw={lockDraw} />
            </div>
            <div style={{ fontSize: 34, fontWeight: 800, lineHeight: 1.3 }}>
              Jira blocks the decline <Mark at={cEvery} color={C.amber} strength={0.3}>until every point is answered</Mark>
            </div>
          </div>
          <div style={{ marginTop: 26, display: 'flex', alignItems: 'center', gap: 16 }}>
            <Pop at={cPerson - 2} x={-30} y={0}>
              <Pill color={C.blue} style={{ fontSize: 28 }}>
                <Icon name="user" size={28} color={C.blue} /> a person
              </Pill>
            </Pop>
            <Tick at={cEvery + 10} size={46} />
          </div>
        </Card>
      </div>
    </CamStage>
  );
};

/* ---------- 4. terms ---------- */
export const Terms: React.FC<SceneProps> = ({ cue }) => {
  const frame = useCurrentFrame();
  const cTerms = cue(0, 'the terms');
  const cWord = cue(0, 'The policy wording');
  const cConf = cue(0, 'Confluence');
  const cEdit = cue(0, 'every edit');
  const cHist = cue(0, 'page history');
  const cReads = cue(1, 'reads that history');
  const cFour = cue(1, 'four editions');
  const cE1 = cue(1, 'E one');
  const cE4 = cue(1, 'E four');
  const cDate = cue(1, 'each with the date');
  const cEff = cue(1, 'took effect');
  const backAts = spread(cEdit, cHist - 4, 4);
  const eAts = spread(cE1 - 2, cE4, 4);
  const dAts = spread(cDate, cEff + 6, 4);
  const pConf = usePulse(cConf, 0.12);
  const pHist = usePulse(cHist + 4, 0.1);
  return (
    <CamStage keys={[{ at: -1, x: 380, s: 1.0, dur: 1 }, { at: cTerms - 6, s: 1.07, dur: Math.max(30, cEdit - cTerms) }, { at: cEdit, x: 360, s: 1.11, y: 30, dur: 50 }, { at: cReads - 4, x: 0, y: 0, s: 1, dur: 34 }, { at: cDate, x: -40, s: 1.03, dur: 50 }]}>
      <div style={{ position: 'absolute', left: 300, top: 120, width: 560 }}>
        <Head at={cTerms - 2} size={40}>The terms</Head>
      </div>
      <div style={{ position: 'absolute', left: 300, top: 200, width: 560, height: 560 }}>
        {[4, 3, 2, 1].map((i) => {
          const s = useSpring(backAts[i - 1]!, { damping: 16 });
          return (
            <div key={i} style={{ position: 'absolute', left: i * 22 * s, top: i * 22 * s, opacity: Math.min(1, s * 2) }}>
              <div style={{ width: 460, height: 460, borderRadius: 18, background: '#dcd9d0', boxShadow: '0 20px 50px rgba(0,0,0,0.4)', position: 'relative' }}>
                <div style={{ position: 'absolute', right: 18, bottom: 14, fontSize: 22, color: '#8a8577', fontWeight: 700, opacity: s }}>v{5 - i}</div>
              </div>
            </div>
          );
        })}
        <div style={{ position: 'absolute', left: 0, top: 0 }}>
          <Pop at={cTerms + 2} y={80}>
            <div style={{ width: 460, height: 460, borderRadius: 18, background: C.paper, boxShadow: '0 20px 50px rgba(0,0,0,0.4)', padding: 30, color: C.ink, fontFamily, position: 'relative', overflow: 'hidden' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: C.blueDeep, fontWeight: 800, fontSize: 28, transform: `scale(${pConf})`, transformOrigin: 'left center', opacity: useT(cConf - 4, 10) }}>
                <Icon name="doc" size={34} color={C.blueDeep} /> Confluence
              </div>
              <div style={{ fontSize: 36, fontWeight: 900, margin: '16px 0', opacity: useT(cWord - 4, 10) }}>Home Plus policy wording</div>
              {[90, 75, 85, 60, 80].map((w, k) => {
                const d = interpolate(frame, [cWord + 4 + k * 4, cWord + 16 + k * 4], [0, 1], clamp);
                return <div key={k} style={{ height: 12, width: `${w * d}%`, background: '#d8d4ca', borderRadius: 6, marginBottom: 14 }} />;
              })}
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: '#556', fontSize: 28, fontWeight: 700, marginTop: 14, opacity: useT(cHist - 4, 10), transform: `scale(${pHist})`, transformOrigin: 'left center' }}>
                <Icon name="history" size={32} color="#556" /> Page history: <Counter from={1} to={5} at={cHist} dur={18} fmt={(n) => `${Math.round(n)} versions`} />
              </div>
              <Scan at={cReads} dur={Math.max(20, cFour - cReads + 16)} h={460} color={P} />
            </div>
          </Pop>
        </div>
      </div>
      <div style={{ position: 'absolute', left: 930, top: 190, display: 'flex', flexDirection: 'column', gap: 22 }}>
        <Pop at={cFour - 4} y={20}>
          <div style={{ fontSize: 34, fontWeight: 800, color: P }}>
            Read into <Counter from={0} to={4} at={cFour} dur={20} fmt={(n) => String(Math.round(n))} /> editions
          </div>
        </Pop>
        {[
          ['E1', 'in force from 2021-01-01'],
          ['E2', 'in force from 2022-04-01'],
          ['E3', 'in force from 2023-04-01'],
          ['E4', 'in force from 2024-04-01 · adds clause 4.7'],
        ].map(([e, t], i) => {
          const d = useT(dAts[i]!, 12);
          return (
            <Pop key={e} at={eAts[i]!} x={60} y={0}>
              <Card style={{ width: 780, padding: 20, display: 'flex', alignItems: 'center', gap: 22 }}>
                <div style={{ width: 72, height: 72, borderRadius: 18, background: `${P}33`, border: `2px solid ${P}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 32, fontWeight: 900, color: P, flexShrink: 0 }}>{e}</div>
                <div style={{ fontSize: 28, opacity: d, transform: `translateX(${(1 - d) * 24}px)` }}>
                  <Icon name="calendar" size={26} color={C.sub} /> {t}
                </div>
              </Card>
            </Pop>
          );
        })}
      </div>
    </CamStage>
  );
};

/* ---------- 5. propose ---------- */
/** Jira's status steps; the active one is blended in over 10 frames (no hard switch). */
export const StatusFlow: React.FC<{ steps: string[]; activeAt: number[]; colors: string[]; tryAt?: number; blockAt?: number }> = ({ steps, activeAt, colors, tryAt = NEVER, blockAt = NEVER }) => {
  const frame = useCurrentFrame();
  const tryP = interpolate(frame, [tryAt, tryAt + 10], [0, 1], clamp) * (1 - interpolate(frame, [blockAt, blockAt + 14], [0, 1], clamp));
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
      {steps.map((s, i) => {
        const a = activeAt[i]!;
        const n = activeAt[i + 1];
        const on = interpolate(frame, [a, a + 10], [0, 1], clamp) * (n !== undefined ? interpolate(frame, [n, n + 10], [1, 0], clamp) : 1);
        const last = i === steps.length - 1;
        const tr = last ? tryP : 0;
        const c = colors[i]!;
        return (
          <React.Fragment key={s}>
            <div style={{ position: 'relative', padding: '14px 26px', borderRadius: 12, fontSize: 30, fontWeight: 800, background: `linear-gradient(${alpha(c, on)}, ${alpha(c, on)}), rgba(255,255,255,0.06)`, color: mix(C.sub, '#0B1020', on), border: `2px solid ${mix('#39445E', c, Math.max(on, tr))}`, transform: `scale(${1 + 0.06 * on + 0.04 * tr})`, boxShadow: `0 0 30px ${alpha(c, 0.45 * on)}` }}>
              {s}
              {last && blockAt < NEVER ? (
                <div style={{ position: 'absolute', right: -18, top: -18 }}>
                  <Cross at={blockAt} size={40} />
                </div>
              ) : null}
            </div>
            {i < steps.length - 1 ? <div style={{ color: C.dim, fontSize: 34 }}>→</div> : null}
          </React.Fragment>
        );
      })}
    </div>
  );
};
export const Propose: React.FC<SceneProps> = ({ cue }) => {
  const cClaim = cue(0, 'claim C L M');
  const cWater = cue(0, 'Water damage');
  const cAmt = cue(0, 'twelve thousand');
  const cPounds = cue(0, 'forty-five pounds');
  const cHandler = cue(0, 'A handler');
  const cDecline = cue(0, 'proposes to decline');
  const cRev = cue(1, 'reviews it');
  const cOnce = cue(1, 'at once');
  const cE3 = cue(1, 'edition E three');
  const cE4 = cue(1, 'quotes E four');
  const title = useT(cWater - 4, 12);
  const pDoc = usePulse(cWater, 0.14);
  const pAmt = usePulse(cPounds + 8, 0.06);
  const neq = useSpring(cE4 + 14, { damping: 11 });
  return (
    <CamStage keys={[{ at: -1, y: 200, s: 1.1, dur: 1 }, { at: cDecline - 10, y: 150, s: 1.12, dur: 30 }, { at: cRev - 6, y: 0, s: 1, dur: 34 }, { at: cE4, x: -40, dur: 40 }]}>
      <At y={140}>
        <Pop at={cClaim - 6}>
          <Card style={{ width: 1200, padding: 36, position: 'relative', overflow: 'hidden' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontFamily: monoFamily, color: C.sub, fontSize: 28, minHeight: 36 }}>
                  <Typewriter text="Claims / CLM-1" at={cClaim} cps={30} cursor={false} />
                </div>
                <div style={{ fontSize: 48, fontWeight: 900, marginTop: 6, opacity: title, transform: `translateY(${(1 - title) * 16}px)` }}>
                  Escape of water claim,{' '}
                  <span style={{ display: 'inline-block', transform: `scale(${pAmt})`, color: mix(C.text, C.amber, useT(cAmt, 10) * (1 - useT(cPounds + 30, 20))) }}>
                    <Counter from={0} to={12845} at={cAmt} dur={Math.max(16, cPounds - cAmt + 10)} fmt={gbp} />
                  </span>
                </div>
              </div>
              <div style={{ transform: `scale(${pDoc})` }}>
                <Badge icon="doc" color={C.blue} size={84} />
              </div>
            </div>
            <div style={{ marginTop: 30, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <StatusFlow steps={['Open', 'Decline proposed', 'Declined']} activeAt={[-20, cDecline + 4, NEVER]} colors={[C.blue, C.amber, C.red]} />
              <Pop at={cHandler - 4} x={40} y={0}>
                <Pill color={C.amber} style={{ fontSize: 28 }}>
                  <Icon name="user" size={28} color={C.amber} /> A handler
                </Pill>
              </Pop>
            </div>
            <Scan at={cRev - 2} dur={Math.max(20, cOnce - cRev + 14)} h={300} color={P} />
          </Card>
        </Pop>
      </At>
      <At y={482}>
        <Pop at={cRev - 6} y={20}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
            <Icon name="shield" size={40} color={P} />
            <div style={{ fontSize: 30, fontWeight: 800, color: P }}>The Advocate reviews it</div>
            <Fill at={cRev} dur={Math.max(12, cOnce - cRev + 8)} color={P} width={300} height={10} />
            <Tick at={cOnce + 6} size={40} color={P} />
          </div>
        </Pop>
      </At>
      <div style={{ position: 'absolute', top: 560, left: 380, display: 'flex', gap: 80, alignItems: 'center' }}>
        <Pop at={cE3 - 4}>
          <Card style={{ width: 540, textAlign: 'center', borderColor: `${C.green}88` }} glow={alpha(C.green, 0.15)}>
            <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: 2, textTransform: 'uppercase', color: C.green }}>Customer agreed to</div>
            <div style={{ fontSize: 96, fontWeight: 900, color: C.green }}>E3</div>
            <div style={{ fontSize: 26, color: C.sub }}>renewed 2023-09-14</div>
          </Card>
        </Pop>
        <Pop at={cE4 - 4}>
          <Card style={{ width: 540, textAlign: 'center', borderColor: `${C.red}88` }} glow={alpha(C.red, 0.15)}>
            <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: 2, textTransform: 'uppercase', color: C.red }}>The decline quotes</div>
            <div style={{ fontSize: 96, fontWeight: 900, color: C.red }}>E4</div>
            <div style={{ fontSize: 26, color: C.sub }}>clause 4.7, gradual leakage</div>
          </Card>
        </Pop>
      </div>
      <div style={{ position: 'absolute', top: 630, left: 916, width: 88, textAlign: 'center', fontSize: 84, fontWeight: 900, color: C.amber, opacity: Math.min(1, neq * 1.4), transform: `scale(${neq})` }}>≠</div>
    </CamStage>
  );
};

/* ---------- 6. arguments ---------- */
const Gauge: React.FC<{ at: number; dur: number; value: number; pulseAt?: number }> = ({ at, dur, value, pulseAt = NEVER }) => {
  const p = useProgress(at, dur);
  const pulse = usePulse(pulseAt, 0.08, 24);
  const v = value * p;
  const r = 150;
  const circ = Math.PI * r;
  return (
    <div style={{ position: 'relative', width: 360, height: 230, transform: `scale(${pulse})` }}>
      <svg width={360} height={200} viewBox="0 0 360 200">
        <path d={`M 30 180 A ${r} ${r} 0 0 1 330 180`} fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth={26} strokeLinecap="round" />
        <path d={`M 30 180 A ${r} ${r} 0 0 1 330 180`} fill="none" stroke={C.red} strokeWidth={26} strokeLinecap="round" strokeDasharray={circ} strokeDashoffset={circ * (1 - v / 100)} />
      </svg>
      <div style={{ position: 'absolute', top: 92, width: '100%', textAlign: 'center', fontSize: 78, fontWeight: 900 }}>
        {Math.round(v)}
        <span style={{ fontSize: 32, color: C.sub }}>/100</span>
      </div>
      <div style={{ textAlign: 'center', fontSize: 28, color: C.sub, marginTop: -4 }}>overturn risk score</div>
    </div>
  );
};
type Arg = { n: number; kind: string; decisive: boolean; text: (m: number[]) => React.ReactNode };
const ARGS: Arg[] = [
  {
    n: 1,
    kind: 'Clause not in the agreed wording',
    decisive: true,
    text: (m) => (
      <>
        <Mark at={m[0] ?? NEVER}>Clause 4.7</Mark> <Mark at={m[1] ?? NEVER}>was not part of edition E3</Mark>, the terms in force when the customer agreed. It was first added in E4.
      </>
    ),
  },
  {
    n: 2,
    kind: 'Similar cases went the other way',
    decisive: false,
    text: (m) => (
      <>
        <Mark at={m[0] ?? NEVER}>3 earlier cases</Mark> on clause 4.7 in this category were <Mark at={m[1] ?? NEVER} color={C.green}>overturned or conceded</Mark>.
      </>
    ),
  },
  {
    n: 3,
    kind: 'Evidence the decline needs is missing',
    decisive: false,
    text: (m) => (
      <>
        The decision asserts <Mark at={m[0] ?? NEVER}>“leak-gradual”</Mark> but <Mark at={m[1] ?? NEVER} color={C.red}>no plumber report is on file</Mark>.
      </>
    ),
  },
];
export const ArgumentCard: React.FC<{ a: Arg; at: number; marks?: number[]; decisiveAt?: number; concAt?: number; rebAt?: number; width?: number; extra?: React.ReactNode }> = ({ a, at, marks = [], decisiveAt, concAt = NEVER, rebAt = NEVER, width = 1060, extra }) => {
  const conc = useT(concAt, 12);
  const reb = useT(rebAt, 12);
  const base = a.decisive ? C.amber : P;
  const color = conc > 0 ? mix(base, C.green, conc) : mix(base, C.blue, reb);
  const done = Math.max(conc, reb);
  const pDone = usePulse(Math.min(concAt, rebAt), 0.04, 20);
  return (
    <Pop at={at} x={80} y={0}>
      <Card style={{ width, minHeight: 168, padding: 24, display: 'flex', gap: 22, alignItems: 'flex-start', borderColor: color, transform: `scale(${pDone})`, boxShadow: `0 30px 80px rgba(0,0,0,0.45), 0 0 ${40 * done}px ${alpha(conc > 0 ? C.green : C.blue, 0.35 * done)}` }}>
        <div style={{ width: 58, height: 58, borderRadius: 16, background: color.replace(/[\d.]+\)$/, '0.2)'), border: `2px solid ${color}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 30, fontWeight: 900, color, flexShrink: 0 }}>{a.n}</div>
        <div style={{ flex: 1 }}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ fontSize: 30, fontWeight: 800 }}>{a.kind}</span>
            {a.decisive ? (
              <Pop at={decisiveAt ?? at} y={0} scale={0.5}>
                <Pill color={C.amber} style={{ fontSize: 22, padding: '4px 14px' }}>Decisive</Pill>
              </Pop>
            ) : null}
            <span style={{ display: 'grid' }}>
              <span style={{ gridArea: '1 / 1', opacity: 1 - done }}>
                <Pill color={C.dim} style={{ fontSize: 22, padding: '4px 14px' }}>Unanswered</Pill>
              </span>
              <span style={{ gridArea: '1 / 1', opacity: done, transform: `scale(${0.7 + 0.3 * done})` }}>
                <Pill color={conc > 0 ? C.green : C.blue} solid style={{ fontSize: 22, padding: '4px 14px' }}>{conc > 0 ? 'Conceded' : 'Rebutted'}</Pill>
              </span>
            </span>
            {extra}
          </div>
          <div style={{ fontSize: 26, color: C.sub, marginTop: 8, lineHeight: 1.42 }}>{a.text(marks)}</div>
        </div>
      </Card>
    </Pop>
  );
};
export const Arguments: React.FC<SceneProps> = ({ b, cue }) => {
  const cThree = cue(0, 'three arguments');
  const cCust = cue(0, 'for the customer');
  const cRisk = cue(0, 'overturn risk');
  const c78 = cue(0, 'seventy-eight');
  const cHund = cue(0, 'out of a hundred');
  const c47 = cue(1, 'Clause four');
  const cNotIn = cue(1, 'not in the wording');
  const cDec = cue(1, 'decisive');
  const cEarl = cue(2, 'Three earlier');
  const cWay = cue(2, "went the customer's way");
  const cGrad = cue(2 + 1, 'leak was gradual');
  const cPlumb = cue(3, "no plumber's report");
  const slots = spread(cThree - 4, cThree + 14, 3);
  const cases = spread(cWay - 6, cWay + 10, 3);
  return (
    <CamStage keys={[{ at: -1, s: 1.06, y: 30, dur: 1 }, { at: 4, s: 1, y: 0, dur: Math.max(30, cRisk - 10) }, { at: cRisk - 6, x: 60, s: 1.04, dur: 34 }, { at: b[1]! - 6, x: -40, y: 70, s: 1.04, dur: 34 }, { at: b[2]! - 6, y: 0, dur: 34 }, { at: b[3]! - 6, y: -70, dur: 34 }]}>
      <div style={{ display: 'flex', gap: 60, alignItems: 'center' }}>
        <div style={{ textAlign: 'center', width: 360 }}>
          <Head at={cCust - 4} size={30} color={P}>CASE FOR THE CUSTOMER</Head>
          <div style={{ height: 24 }} />
          <Pop at={cRisk - 10}>
            <Gauge at={cRisk} dur={Math.max(20, c78 - cRisk + 12)} value={78} pulseAt={cHund} />
          </Pop>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          {ARGS.map((a, i) => {
            const sl = useSpring(slots[i]!, { damping: 15 });
            const fill = useT(b[i + 1]!, 10);
            const marks = i === 0 ? [c47, cNotIn] : i === 1 ? [cEarl, cWay] : [cGrad, cPlumb];
            const extra =
              i === 1 ? (
                <span style={{ display: 'inline-flex', gap: 8 }}>
                  {cases.map((c, k) => (
                    <Tick key={k} at={c} size={34} color={C.green} />
                  ))}
                </span>
              ) : i === 2 ? (
                <Cross at={cPlumb + 6} size={34} />
              ) : null;
            return (
              <div key={a.n} style={{ position: 'relative', width: 1060, minHeight: 168 }}>
                <div style={{ position: 'absolute', inset: 0, borderRadius: 24, border: `3px dashed ${alpha(P, 0.6)}`, background: alpha(P, 0.08), opacity: Math.min(1, sl * 1.4) * (1 - fill), transform: `scale(${0.94 + 0.06 * sl})`, display: 'flex', alignItems: 'center', paddingLeft: 28, fontSize: 40, fontWeight: 900, color: alpha(P, 0.7) }}>{a.n}</div>
                <ArgumentCard a={a} at={b[i + 1]!} marks={marks} decisiveAt={i === 0 ? cDec - 2 : undefined} extra={extra} />
              </div>
            );
          })}
        </div>
      </div>
    </CamStage>
  );
};

/* ---------- 7. diff ---------- */
export const Diff: React.FC<SceneProps> = ({ cue }) => {
  const cClick = cue(0, 'One click');
  const cProof = cue(0, 'shows the proof');
  const cAgreed = cue(0, 'The agreed wording');
  const cQuoted = cue(0, 'the quoted wording');
  const clickAt = Math.max(16, cClick + 8);
  const hl = useT(cQuoted + 12, 14);
  const hl2 = useT(cAgreed + 18, 14);
  const btn = useSpring(0, { damping: 16 });
  return (
    <CamStage keys={[{ at: -1, s: 1.06, y: 60, dur: 1 }, { at: cProof - 4, s: 1, y: 0, dur: 30 }, { at: cQuoted + 10, x: -60, s: 1.05, y: -20, dur: 50 }]}>
      <At y={130} style={{ opacity: Math.min(1, btn * 1.4) }}>
        <Btn color={P} pressAt={clickAt}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}>
            <Icon name="copy" size={28} color="#fff" /> View diff · clause 4.7
          </span>
        </Btn>
      </At>
      <div style={{ position: 'absolute', top: 250, left: 183, display: 'flex', gap: 34 }}>
        <Pop at={cAgreed - 4} y={-60}>
          <Card style={{ width: 760, minHeight: 540, borderColor: `${C.green}88` }}>
            <Pill color={C.green} solid style={{ fontSize: 28 }}>
              Agreed wording · E3
            </Pill>
            <div style={{ marginTop: 26, display: 'flex', flexDirection: 'column', gap: 16, fontSize: 26, color: C.sub }}>
              <div><b style={{ color: C.text }}>4.5 The installation itself.</b> We do not cover the cost of repairing the installation…</div>
              <div><b style={{ color: C.text }}>4.6 Failed seals and grout.</b> We do not cover damage caused by water getting past failed seals…</div>
              <Glow at={cQuoted + 16} color={C.green} radius={12}>
                <div style={{ border: `2px dashed ${C.green}`, borderRadius: 12, padding: 18, color: C.green, fontSize: 30, fontWeight: 700, opacity: hl2, transform: `scale(${0.9 + 0.1 * hl2})` }}>No clause 4.7 in this edition.</div>
              </Glow>
            </div>
          </Card>
        </Pop>
        <Pop at={cQuoted - 4} y={-60}>
          <Card style={{ width: 760, minHeight: 540, borderColor: `${C.red}88` }}>
            <Pill color={C.red} solid style={{ fontSize: 28 }}>
              Quoted wording · E4
            </Pill>
            <div style={{ marginTop: 26, display: 'flex', flexDirection: 'column', gap: 16, fontSize: 26, color: C.sub }}>
              <div><b style={{ color: C.text }}>4.5 The installation itself.</b> We do not cover the cost of repairing the installation…</div>
              <div><b style={{ color: C.text }}>4.6 Failed seals and grout.</b> We do not cover damage caused by water getting past failed seals…</div>
              <div style={{ background: alpha(C.red, 0.16 * hl), borderLeft: `6px solid ${alpha(C.red, hl)}`, borderRadius: 8, padding: '14px 18px', color: C.text, lineHeight: 1.45 }}>
                <b>4.7 Gradual leakage.</b> We do not cover loss or damage caused by gradual leakage: water that has escaped slowly or repeatedly over a period of weeks or months, whether or not it could be seen.
              </div>
            </div>
          </Card>
        </Pop>
      </div>
      <div style={{ position: 'absolute', inset: 0, opacity: 1 - useT(clickAt + 24, 12) }}>
        <Cursor fromX={1400} fromY={820} x={1010} y={165} at={0} clickAt={clickAt} />
      </div>
    </CamStage>
  );
};

/* ---------- 8. gate ---------- */
export const Gate: React.FC<SceneProps> = ({ cue }) => {
  const cTries = cue(0, 'the handler tries');
  const cAnyway = cue(0, 'decline anyway');
  const cRef = cue(0, 'Jira itself refuses');
  const cThree = cue(1, 'Three arguments');
  const cUnans = cue(1, 'unanswered');
  const cRebut = cue(1, 'rebutted');
  const cReason = cue(1, 'with a reason');
  const cConc = cue(1, 'or conceded');
  const pressAt = cAnyway + 4;
  const chips = spread(cThree - 4, cUnans + 4, 3);
  return (
    <CamStage keys={[{ at: -1, s: 1.08, y: 120, dur: 1 }, { at: cRef - 4, s: 1.02, y: 40, dur: 30 }, { at: cThree - 6, s: 1, y: -30, dur: 34 }, { at: cConc, x: -40, dur: 40 }]}>
      <At y={130}>
        <Pop at={0}>
          <StatusFlow steps={['Open', 'Decline proposed', 'Declined']} activeAt={[-40, -20, NEVER]} colors={[C.blue, C.amber, C.red]} tryAt={pressAt} blockAt={cRef} />
        </Pop>
      </At>
      <At y={250}>
        <Pop at={cTries - 8}>
          <Btn color={C.red} pressAt={pressAt}>
            Move to Declined
          </Btn>
        </Pop>
      </At>
      <At y={360}>
        <div style={{ height: 180 }}>
          <Refusal at={cRef - 2} title="Jira refused the transition" text="The Advocate: this decline cannot go out yet. 3 arguments unanswered (1, 2, 3). Rebut or concede each one." />
        </div>
      </At>
      <At y={580}>
        <div style={{ display: 'flex', gap: 22 }}>
          {[1, 2, 3].map((n, i) => (
            <Pop key={n} at={chips[i]!} y={30}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 18px', borderRadius: 14, background: 'rgba(255,255,255,0.06)', border: `2px solid ${alpha(P, 0.6)}` }}>
                <div style={{ width: 44, height: 44, borderRadius: 12, border: `2px solid ${P}`, color: P, fontWeight: 900, fontSize: 26, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{n}</div>
                <span style={{ fontSize: 28, fontWeight: 700, color: C.sub }}>Unanswered</span>
              </div>
            </Pop>
          ))}
        </div>
      </At>
      <At y={690}>
        <Pop at={cRebut - 8}>
          <div style={{ display: 'flex', gap: 26, alignItems: 'center' }}>
            <Glow at={cRebut} out={cConc - 12} color={C.blue} radius={10}>
              <Btn ghost>Rebut</Btn>
            </Glow>
            <Pop at={cReason - 2} x={-20} y={0}>
              <Pill color={C.blue} style={{ fontSize: 28 }}>
                <Icon name="comment" size={28} color={C.blue} /> with a reason
              </Pill>
            </Pop>
            <span style={{ fontSize: 30, color: C.dim, fontWeight: 700 }}>or</span>
            <Glow at={cConc - 12} color={C.green} radius={10}>
              <Btn ghost>Concede</Btn>
            </Glow>
          </div>
        </Pop>
      </At>
      <Cursor fromX={1500} fromY={980} x={1000} y={285} at={cTries - 6} clickAt={pressAt} />
    </CamStage>
  );
};

/* ---------- 9. settle ---------- */
export const Settle: React.FC<SceneProps> = ({ cue }) => {
  const cChecks = cue(0, 'checks');
  const cConc = cue(0, 'concedes argument one');
  const cNot = cue(0, 'really was not there');
  const cBlocked = cue(1, 'is blocked');
  const cRest = cue(1, 'cannot rest');
  const cNever = cue(1, 'never agreed to');
  const cSettled = cue(2, 'is settled');
  const cDrafts = cue(2, 'drafts the letter');
  const cPlain = cue(2, 'in plain words');
  const pBlock = usePulses([cBlocked + 4, cNever], 0.1);
  return (
    <CamStage keys={[{ at: -1, x: 400, s: 1.06, dur: 1 }, { at: cBlocked - 6, x: 400, y: -20, s: 1.08, dur: 30 }, { at: cSettled - 8, x: 0, y: 0, s: 1, dur: 30 }, { at: cPlain - 10, x: -60, s: 1.03, dur: 40 }]}>
      <div style={{ position: 'absolute', left: 170, top: 200, display: 'flex', flexDirection: 'column', gap: 22 }}>
        <div style={{ position: 'relative' }}>
          <ArgumentCard a={ARGS[0]!} at={0} marks={[NEVER, cNot]} concAt={cConc + 4} width={760} />
          <div style={{ position: 'absolute', inset: 0, borderRadius: 24, overflow: 'hidden', pointerEvents: 'none' }}>
            <Scan at={cChecks - 2} dur={Math.max(20, cConc - cChecks + 4)} h={230} color={C.blue} />
          </div>
        </div>
        <Pop at={cChecks - 4} y={20}>
          <div style={{ display: 'flex', gap: 18, alignItems: 'center' }}>
            <Btn ghost>Rebut</Btn>
            <Glow at={cConc} color={C.green} radius={10}>
              <Btn color={C.green} pressAt={cConc + 2}>Concede</Btn>
            </Glow>
          </div>
        </Pop>
        <Pop at={cBlocked - 4}>
          <Card style={{ width: 760, padding: 22, borderColor: `${C.red}88`, display: 'flex', gap: 18, alignItems: 'center' }}>
            <div style={{ transform: `scale(${pBlock})` }}>
              <Icon name="block" size={50} color={C.red} />
            </div>
            <div style={{ fontSize: 28, lineHeight: 1.4 }}>
              <b style={{ color: C.red }}>Decline refused:</b> <Mark at={cRest} color={C.red} strength={0.25}>1 decisive argument conceded (1)</Mark>. Settle, or correct the cited clause.
            </div>
          </Card>
        </Pop>
        <Pop at={cSettled - 6}>
          <div style={{ display: 'flex', gap: 20, alignItems: 'center' }}>
            <Btn color={C.green} pressAt={cSettled + 2}>
              Settle in the customer’s favour
            </Btn>
            <Stamp text="Settled" at={cSettled + 8} color={C.green} size={40} />
          </div>
        </Pop>
      </div>
      <div style={{ position: 'absolute', left: 990, top: 200 }}>
        <Pop at={cDrafts - 10} x={80} y={0}>
          <Glow at={cPlain} color={C.green} radius={12}>
            <div style={{ width: 760, background: C.paper, color: C.ink, borderRadius: 12, padding: '30px 36px', fontFamily, boxShadow: '0 40px 100px rgba(0,0,0,0.5)', minHeight: 520 }}>
              <div style={{ fontSize: 24, color: '#778', marginBottom: 14 }}>Letter to the customer · drafted by The Advocate</div>
              <div style={{ fontSize: 27, lineHeight: 1.5 }}>
                <Typewriter
                  at={cDrafts - 2}
                  cps={95}
                  text="We have looked again at your claim CLM-1 against the policy wording that applied when you took out or last renewed your cover (edition E3). We have decided to settle your claim for £12,845.00. In reaching this decision we accepted the following: Clause 4.7 was not part of edition E3, the terms in force when you agreed."
                />
              </div>
            </div>
          </Glow>
        </Pop>
      </div>
    </CamStage>
  );
};

/* ---------- 10. fair ---------- */
export const Fair: React.FC<SceneProps> = ({ cue }) => {
  const cNot = cue(0, 'It is not');
  const cNever = cue(0, 'never decline button');
  const cNext = cue(0, 'On the next claim');
  const cRebuts = cue(0, 'rebuts every');
  const cReason = cue(0, 'with a reason');
  const cAns = cue(1, 'Every argument is answered');
  const cOut = cue(1, 'go out');
  const cGate = cue(1, 'The gate asks');
  const cAnswers = cue(1, 'for answers');
  const cPart = cue(1, 'not a particular outcome');
  const nev = useSpring(cNot - 6, { damping: 13 });
  const nevOut = useT(cNext - 4, 14);
  const rebAts = spread(cRebuts, cReason + 4, 3);
  return (
    <CamStage keys={[{ at: -1, s: 1.08, dur: 1 }, { at: cNext - 6, s: 1, dur: 30 }, { at: cAns - 6, x: -60, dur: 34 }, { at: cGate - 6, x: 0, y: -10, s: 1.03, dur: 34 }]}>
      <At y={380} style={{ opacity: Math.min(1, nev * 1.4) * (1 - nevOut), transform: `translateX(-50%) translateY(${-80 * nevOut}px) scale(${(0.7 + 0.3 * nev) * (1 - 0.2 * nevOut)})` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 26 }}>
          <div style={{ fontFamily, fontWeight: 900, fontSize: 52, padding: '24px 46px', borderRadius: 18, color: '#fff', background: C.red, boxShadow: `0 16px 50px ${alpha(C.red, 0.4)}` }}>
            <Strike at={cNever + 6} color="#0B1020">Never decline</Strike>
          </div>
          <Cross at={cNever + 10} size={84} />
        </div>
      </At>
      <At y={160}>
        <Head at={cNext - 2} size={34} color={C.sub}>Claim CLM-2 · the other side</Head>
      </At>
      <div style={{ position: 'absolute', left: 120, top: 280, display: 'flex', flexDirection: 'column', gap: 18 }}>
        {['Clause not in the agreed wording', 'Similar cases went the other way', 'Customer may be vulnerable'].map((k, i) => {
          const d = useT(rebAts[i]!, 12);
          return (
            <Pop key={k} at={cNext + i * 6} x={-60} y={0}>
              <Card style={{ width: 860, padding: 20, display: 'flex', alignItems: 'center', gap: 18, borderColor: mix('#39445E', C.blue, d) }}>
                <div style={{ width: 52, height: 52, borderRadius: 14, border: `2px solid ${mix(C.dim, C.blue, d)}`, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 900, fontSize: 26, color: mix(C.dim, C.blue, d) }}>{i + 1}</div>
                <div style={{ flex: 1, fontSize: 28, fontWeight: 700 }}>{k}</div>
                <div style={{ opacity: d, transform: `scale(${0.7 + 0.3 * d})` }}>
                  <Pill color={C.blue} solid style={{ fontSize: 22, padding: '4px 14px' }}>Rebutted, with a reason</Pill>
                </div>
              </Card>
            </Pop>
          );
        })}
      </div>
      <div style={{ position: 'absolute', left: 1020, top: 270 }}>
        <Pop at={cAns - 6}>
          <Card style={{ width: 700, textAlign: 'center', borderColor: `${C.blue}99` }}>
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <Tick at={cAns} size={90} />
            </div>
            <div style={{ fontSize: 36, fontWeight: 800, margin: '14px 0 20px' }}>Every argument answered</div>
            <div style={{ display: 'flex', justifyContent: 'center' }}>
              <StatusFlow steps={['Decline proposed', 'Declined']} activeAt={[-20, cOut]} colors={[C.amber, C.red]} />
            </div>
          </Card>
        </Pop>
      </div>
      <At y={690}>
        <Pop at={cGate - 4}>
          <div style={{ fontSize: 40, fontWeight: 700, color: C.sub, whiteSpace: 'nowrap' }}>
            The gate asks for <Mark at={cAnswers} color={C.green} strength={0.3}><span style={{ color: C.text }}>answers</span></Mark>, <Under at={cPart} color={C.amber}>not a particular outcome</Under>.
          </div>
        </Pop>
      </At>
    </CamStage>
  );
};

/* ---------- 11. outcomes ---------- */
export const Outcomes: React.FC<SceneProps> = ({ cue }) => {
  const frame = useCurrentFrame();
  const cFO = cue(0, 'Fair Outcomes');
  const cWhole = cue(0, 'the whole picture');
  const cLean = cue(0, 'Which clauses');
  const cEnd = cue(0, 'how they end');
  const cBT = cue(1, 'A backtest');
  const cRe = cue(1, 're-runs');
  const cTime = cue(1, 'at the time');
  // The screen says the labels are seeded; the line itself is short now, so these beats follow it.
  const cDemo = cue(1, 'at the time') + 12;
  const c8 = cue(1, 'at the time') + 22;
  const cOver = cue(1, 'at the time') + 34;
  const cClick = cue(2, 'one click');
  const cPub = cue(2, 'publishes');
  const cConf = cue(2, 'to Confluence');
  const cells = [...Array.from({ length: 8 }, () => 'TP'), 'FN', 'FP', 'FP', ...Array.from({ length: 10 }, () => 'TN')];
  const color: Record<string, string> = { TP: C.green, FN: C.red, FP: C.amber, TN: '#5B6684' };
  const cellAts = spread(cRe, cTime + 10, cells.length);
  const tp = usePulse(c8 + 4, 0.18, 24);
  const missOn = useOn(cOver, NEVER, 12);
  const tiles = [
    { l: 'Open', n: 1, a: 3121, c: C.blue, g: cEnd + 10 },
    { l: 'Declined', n: 14, a: 38509, c: C.red, g: cLean },
    { l: 'Settled', n: 15, a: 124068, c: C.green, g: cEnd },
  ];
  return (
    <CamStage keys={[{ at: -1, y: 190, s: 1.1, dur: 1 }, { at: cBT - 6, y: 40, s: 1, dur: 34 }, { at: c8 - 6, y: 30, s: 1.04, dur: 30 }, { at: cClick - 6, y: 10, s: 1.03, dur: 30 }]}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <Head at={cFO - 4} size={40}>
          <Icon name="scale" size={38} color={P} /> Fair Outcomes
        </Head>
        <div style={{ display: 'flex', gap: 30, marginTop: 26 }}>
          {tiles.map((t, i) => (
            <Pop key={t.l} at={cFO + 6 + i * 6}>
              <Glow at={t.g} out={cBT} color={t.c} radius={24}>
                <Card style={{ width: 340, padding: 24 }}>
                  <div style={{ fontSize: 28, fontWeight: 800, letterSpacing: 2, textTransform: 'uppercase', color: t.c }}>{t.l}</div>
                  <div style={{ fontSize: 64, fontWeight: 900 }}>
                    <Counter from={0} to={t.n} at={cWhole + i * 6} dur={24} fmt={(n) => String(Math.round(n))} />
                  </div>
                  <div style={{ fontSize: 28, color: C.sub }}>
                    <Counter from={0} to={t.a} at={cWhole + 4 + i * 6} dur={30} fmt={gbp} />
                  </div>
                </Card>
              </Glow>
            </Pop>
          ))}
        </div>
        <Pop at={cBT - 4}>
          <Card style={{ width: 1100, marginTop: 30, padding: 28 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: 34, fontWeight: 800 }}>
                Backtest: <Mark at={c8} color={C.green} strength={0.3}>8 of 9 overturned flagged</Mark>
              </div>
              <Pop at={cDemo - 2} y={0} scale={0.6}>
                <Pill color={C.amber} style={{ fontSize: 22 }}>seeded demo labels</Pill>
              </Pop>
            </div>
            <div style={{ display: 'flex', gap: 10, marginTop: 22, flexWrap: 'wrap' }}>
              {cells.map((c, i) => {
                const on = interpolate(frame, [cellAts[i]!, cellAts[i]! + 8], [0, 1], clamp);
                const sc = 0.6 + 0.4 * on;
                // The 'caught' cells glow on "eight of the nine" (a scale pulse here made Chrome drop tiles in full-HD renders).
                const glow = c === 'TP' ? (tp - 1) / 0.18 : 0;
                const miss = c === 'FN' ? missOn : 0;
                return (
                  <div key={i} style={{ width: 40, height: 40, borderRadius: 10, background: `linear-gradient(${alpha(color[c]!, on)}, ${alpha(color[c]!, on)}), rgba(255,255,255,0.05)`, transform: sc === 1 ? 'none' : `scale(${sc})`, boxShadow: `0 0 0 ${4 * miss}px ${alpha('#FFFFFF', 0.85 * miss)}, 0 0 ${24 * miss}px ${alpha(C.red, miss)}, 0 0 ${glow * 22}px ${alpha(C.green, glow)}` }} />
                );
              })}
            </div>
            <div style={{ display: 'flex', gap: 26, marginTop: 16, fontSize: 24, color: C.sub }}>
              <span style={{ color: C.green }}>■ caught</span>
              <span style={{ color: C.red }}>■ missed</span>
              <span style={{ color: C.amber }}>■ false alarm</span>
              <span>■ correctly quiet</span>
            </div>
          </Card>
        </Pop>
        <Pop at={cClick - 8}>
          <div style={{ marginTop: 30, display: 'flex', gap: 20, alignItems: 'center', height: 70 }}>
            <Btn pressAt={cClick + 4}>Generate board pack</Btn>
            <Pop at={cPub + 2} x={-40} y={0}>
              <Glow at={cConf} color={C.blue} radius={999}>
                <Pill color={C.blue} style={{ fontSize: 28 }}>
                  <Icon name="doc" size={28} color={C.blue} /> Published to Confluence
                </Pill>
              </Glow>
            </Pop>
          </div>
        </Pop>
      </div>
    </CamStage>
  );
};

/* ---------- 11b. proof: the sealed outside tests ---------- */
export const Proof: React.FC<SceneProps> = ({ cue }) => {
  const frame = useCurrentFrame();
  const cBlind = cue(0, 'tested it');
  const c72 = cue(0, 'seventy-two');
  const cReal = cue(0, 'real ombudsman');
  const cSealed = cue(0, 'sealed and committed');
  const cBefore = cue(0, 'before the engine ran');
  const cWording = cue(1, 'On wording disputes');
  const c5of7 = cue(1, 'five of the seven');
  const cThresh = cue(1, 'three of them');
  const cAll = cue(1, 'Across all');
  const cEvery = cue(1, 'Every case');
  const cMisses = cue(1, 'misses and false alarms');
  const steps = [
    { icon: 'lock' as const, label: 'Sealed', sub: 'cases and hashes', at: cSealed, c: C.blue },
    { icon: 'gauge' as const, label: 'Predicted', sub: 'engine run, committed', at: cBefore, c: P },
    { icon: 'check' as const, label: 'Scored', sub: 'against the sealed labels', at: cBefore + 18, c: C.green },
  ];
  const dots = ['hit', 'hit', 'hit', 'hit', 'hit', 'miss', 'miss'];
  return (
    <CamStage keys={[{ at: -1, s: 1.05, y: 40, dur: 1 }, { at: 2, s: 1, y: 0, dur: 50 }, { at: cWording - 6, y: -40, s: 1.03, dur: 34 }, { at: cEvery - 4, y: -20, s: 1.02, dur: 40 }]}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <Head at={cBlind - 4} size={44}>
          <Icon name="scale" size={40} color={P} /> Tested on real decisions it had never seen
        </Head>
        <div style={{ display: 'flex', alignItems: 'center', gap: 60, marginTop: 34 }}>
          <Pop at={c72 - 4}>
            <Card style={{ width: 430, padding: 30, textAlign: 'center' }} glow={alpha(P, 0.18)}>
              <div style={{ fontSize: 120, fontWeight: 900, lineHeight: 1 }}>
                <Counter from={0} to={72} at={c72 - 2} dur={22} fmt={(n) => String(Math.round(n))} />
              </div>
              <div style={{ fontSize: 28, color: C.sub, marginTop: 10, opacity: useT(cReal - 2, 10) }}>published Financial Ombudsman decisions</div>
            </Card>
          </Pop>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
            {steps.map((st, i) => (
              <React.Fragment key={st.label}>
                {i > 0 ? <div style={{ width: 50, height: 4, borderRadius: 2, background: alpha(C.text, 0.25 * useT(st.at - 6, 10)) }} /> : null}
                <Pop at={st.at - 4}>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, width: 220, textAlign: 'center' }}>
                    <Badge icon={st.icon} color={st.c} size={84} />
                    <div style={{ fontSize: 32, fontWeight: 800 }}>{st.label}</div>
                    <div style={{ fontSize: 22, color: C.sub }}>{st.sub}</div>
                  </div>
                </Pop>
              </React.Fragment>
            ))}
          </div>
        </div>
        <Pop at={cWording - 4}>
          <Card style={{ marginTop: 40, width: 1300, padding: 30, display: 'flex', alignItems: 'center', gap: 34 }}>
            <div style={{ fontSize: 32, fontWeight: 800, width: 360 }}>Wording disputes the ombudsman overturned</div>
            <div style={{ display: 'flex', gap: 14 }}>
              {dots.map((k, i) => {
                const on = interpolate(frame, [c5of7 - 6 + i * 5, c5of7 + 2 + i * 5], [0, 1], clamp);
                const col = k === 'hit' ? C.green : C.red;
                return (
                  <div key={i} style={{ width: 58, height: 58, borderRadius: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', background: `linear-gradient(${alpha(col, on)}, ${alpha(col, on)}), rgba(255,255,255,0.06)` }}>
                    {on > 0.5 ? <Icon name={k === 'hit' ? 'check' : 'x'} size={34} color="#0B1020" stroke={3} /> : null}
                  </div>
                );
              })}
            </div>
            <div style={{ fontSize: 40, fontWeight: 900, opacity: useT(c5of7 + 26, 10) }}>5 of 7 flagged<div style={{ fontSize: 24, fontWeight: 600, color: C.sub, marginTop: 6, opacity: useT(cThresh - 2, 10) }}>3 right at the threshold</div></div>
          </Card>
        </Pop>
        <Pop at={cAll - 4}>
          <Pill color={P} style={{ fontSize: 30, marginTop: 30 }}>All 72: 7 of 24 overturns flagged · 0 false alarms in round 3</Pill>
        </Pop>
        <div style={{ display: 'flex', gap: 22, marginTop: 24 }}>
          <Pop at={cEvery - 4}>
            <Pill color={C.blue} style={{ fontSize: 28 }}><Icon name="doc" size={28} color={C.blue} /> every case published</Pill>
          </Pop>
          <Pop at={cMisses - 4}>
            <Pill color={C.amber} style={{ fontSize: 28 }}>misses and false alarms included</Pill>
          </Pop>
        </div>
      </div>
    </CamStage>
  );
};

/* ---------- 12. rovo ---------- */
const Node: React.FC<{ at: number; icon: Parameters<typeof Badge>[0]['icon']; color: string; label: React.ReactNode; sub?: React.ReactNode; pulseAt?: number }> = ({ at, icon, color, label, sub, pulseAt = NEVER }) => {
  const p = usePulse(pulseAt, 0.14, 24);
  return (
    <Pop at={at} y={30}>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, width: 380, textAlign: 'center' }}>
        <div style={{ transform: `scale(${p})` }}>
          <Badge icon={icon} color={color} size={88} />
        </div>
        <div style={{ fontSize: 30, fontWeight: 800 }}>{label}</div>
        {sub}
      </div>
    </Pop>
  );
};
export const Rovo: React.FC<SceneProps> = ({ cue }) => {
  const frame = useCurrentFrame();
  const cAsk = cue(1, 'just ask');
  const cAgent = cue(1, 'Rovo agent');
  const cAnswers = cue(1, 'It answers');
  const cAdmin = cue(0, 'An admin');
  const cConn = cue(0, 'connects it once');
  const cReview = cue(0, 'each review');
  const cGraph = cue(0, 'into the Teamwork Graph');
  const cVis = cue(0, 'visible only');
  const cPeople = cue(0, 'the people on the case');
  const cPanel = cue(0, 'the panel checks');
  const cAnsw = cue(0, 'the person who answered');
  const cInd = cue(0, 'independent');
  const cProp = cue(0, 'the proposer');
  // The graph part leaves as the agent part arrives; the chat card then holds the centre until the real clip.
  const graphOut = 1 - useT(cAsk - 16, 12);
  const chatIn = useSpring(cAsk - 12, { damping: 18, stiffness: 90 });
  const pAgent = usePulse(cAgent, 0.12);
  const fly = useT(cReview, Math.max(14, cGraph - cReview + 10));
  const flyOn = useOn(cReview - 2, cGraph + 12, 8);
  const flyIn = useSpring(cReview - 2, { damping: 14 });
  // A dot that travels back and forth along the check, while the panel checks.
  const chk = useOn(cInd, NEVER, 12);
  const dot = 0.5 - 0.5 * Math.cos((frame - cInd) / 14);
  return (
    <CamStage keys={[{ at: -1, s: 1.04, y: 30, dur: 1 }, { at: 2, s: 1, y: 0, dur: 40 }, { at: cPanel - 6, s: 1.02, dur: 34 }, { at: cAsk - 12, s: 1.04, dur: 40 }]}>
      <At y={260 - chatIn * 60} style={{ transform: `translateX(-50%) scale(${0.9 + chatIn * 0.1})`, transformOrigin: 'center top', opacity: chatIn }}>
        <Card style={{ width: 1300, padding: 36 }} glow={`${P}22`}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 26 }}>
            <Badge icon="chat" color={P} size={60} />
            <div style={{ fontSize: 34, fontWeight: 800 }}>The Advocate</div>
            <div style={{ transform: `scale(${pAgent})` }}>
              <Pill color={P} style={{ fontSize: 28 }}>Rovo agent</Pill>
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
            <ChatBubble at={cAsk - 8} who="user">
              <Typewriter text="What changed in the clause the decline cites?" at={cAsk - 4} cps={40} cursor={false} />
            </ChatBubble>
            <ChatBubble at={cAnswers - 10} who="agent" name="THE ADVOCATE" width={1100}>
              <Typewriter text="Clause 4.7, which the decline cites, does not exist in the edition the customer agreed to (E3). It was first introduced in edition E4." at={cAnswers - 4} cps={45} />
            </ChatBubble>
          </div>
        </Card>
      </At>
      <div style={{ position: 'absolute', inset: 0, opacity: graphOut }}>
      <div style={{ position: 'absolute', left: 210, top: 330 }}>
        <Node at={cAdmin - 4} icon="user" color={C.teal} label="An admin" sub={<div style={{ fontSize: 26, color: C.sub, opacity: useT(cConn, 10) }}>connects it once</div>} />
      </div>
      <Wire x1={462} y1={374} x2={898} y2={374} at={cConn} dur={16} color={C.teal} width={5} />
      <div style={{ position: 'absolute', left: 770, top: 330 }}>
        <Node at={cConn + 4} icon="board" color={P} label="Teamwork Graph" pulseAt={cGraph + 8} sub={<Pop at={cGraph + 8} y={10}><Pill color={P} style={{ fontSize: 24 }}><Icon name="doc" size={24} color={P} /> Case review CLM-1</Pill></Pop>} />
      </div>
      <Wire x1={1022} y1={374} x2={1458} y2={374} at={cVis} dur={16} color={C.blue} width={5} />
      <div style={{ position: 'absolute', left: 1330, top: 330 }}>
        <Node at={cVis - 2} icon="lock" color={C.blue} label="visible to the people on the case" pulseAt={cPeople} />
      </div>
      <div style={{ position: 'absolute', left: 820, top: 305 + fly * 60, opacity: Math.min(1, flyIn * 1.4) * flyOn, transform: `scale(${1 - fly * 0.4})` }}>
        <Pill color={P} solid style={{ fontSize: 24 }}>
          <Icon name="doc" size={24} color="#0B1020" /> each review
        </Pill>
      </div>
      <At y={590}>
        <Pop at={cPanel - 6}>
          <Card style={{ width: 1240, padding: 26, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <Pop at={cAnsw - 2} x={-30} y={0}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <Badge icon="user" color={C.green} size={70} />
                <div style={{ fontSize: 28, fontWeight: 800, width: 250 }}>the person who answered</div>
              </div>
            </Pop>
            <div style={{ position: 'relative', width: 300, height: 90, opacity: chk }}>
              <div style={{ position: 'absolute', top: 62, left: 0, right: 0, height: 4, background: `repeating-linear-gradient(90deg, ${C.amber} 0 12px, transparent 12px 22px)` }} />
              <div style={{ position: 'absolute', top: 52, left: dot * 276, width: 24, height: 24, borderRadius: '50%', background: C.amber, boxShadow: `0 0 20px ${C.amber}` }} />
              <div style={{ position: 'absolute', top: 0, width: '100%', textAlign: 'center', fontSize: 28, fontWeight: 800, color: C.amber }}>independent?</div>
            </div>
            <Pop at={cProp - 2} x={30} y={0}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{ fontSize: 28, fontWeight: 800, textAlign: 'right' }}>the proposer</div>
                <Badge icon="user" color={C.amber} size={70} />
              </div>
            </Pop>
          </Card>
        </Pop>
      </At>
      <At y={770}>
        <Pop at={cProp + 14} y={20}>
          <Pill color={C.green} style={{ fontSize: 26 }}>
            <Icon name="user" size={26} color={C.green} /> their teams, from the graph
          </Pill>
        </Pop>
      </At>
      </div>
    </CamStage>
  );
};

/* ---------- 13. live ---------- */
const ADV_SHOTS = [
  { src: 'shots/adv-panel.png', label: 'Jira refuses a decline with unanswered arguments', w: 580, h: 422 },
  { src: 'shots/adv-teams.png', label: 'Teams from the Teamwork Graph (name blurred)', w: 272, h: 280 },
  { src: 'shots/adv-outcomes.png', label: 'Fair Outcomes backtest', w: 760, h: 630 },
  { src: 'shots/adv-rovo.png', label: 'The Advocate in Rovo Chat', w: 494, h: 600 },
];
export const Live: React.FC<SceneProps> = ({ b, frames, cue }) => {
  const frame = useCurrentFrame();
  const cCloud = cue(0, 'Jira Cloud');
  const cConf = cue(0, 'Confluence');
  const ats = spread(b[0]! + 4, Math.min(frames - 120, b[0]! + 170), 4);
  const offs = [-634, -233, 169, 633];
  return (
    <CamStage drift={0.6} keys={[{ at: -1, s: 1.02, dur: 1 }, ...ats.map((a, i) => ({ at: a, x: -offs[i]! * 0.04, dur: 40 })), { at: ats[3]! + 50, x: 0, s: 1.04, dur: Math.max(40, frames - ats[3]! - 70) }]}>
      <At y={56}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 30, fontWeight: 800, letterSpacing: 1 }}>
          <div style={{ width: 18, height: 18, borderRadius: '50%', background: C.red, opacity: 0.7 + 0.3 * Math.sin(frame / 16) }} />
          <span>
            Live on <Mark at={cCloud} color={C.blue}>Jira Cloud</Mark> and <Mark at={cConf} color={C.teal}>Confluence</Mark> · real screens
          </span>
        </div>
      </At>
      <div style={{ marginTop: 40 }}>
        <ShotRow shots={ADV_SHOTS.map((s) => ({ ...s, src: staticFile(s.src) }))} ats={ats} height={590} gap={30} />
      </div>
    </CamStage>
  );
};

/* ---------- 14. tech ---------- */
const TECH: { icon: Parameters<typeof Icon>[0]['name']; label: string; color: string; cue: [number, string] }[] = [
  { icon: 'flow', label: 'Jira workflow gate', color: C.red, cue: [0, 'Jira workflow gate'] },
  { icon: 'history', label: 'Confluence page history', color: C.teal, cue: [0, 'Confluence page history'] },
  { icon: 'search', label: 'JQL fields + risk field', color: C.amber, cue: [0, 'J Q L fields'] },
  { icon: 'board', label: 'Teamwork Graph connector', color: P, cue: [0, 'the Teamwork Graph'] },
  { icon: 'chat', label: 'Rovo agent + MCP', color: P, cue: [0, 'Rovo with'] },
  { icon: 'bolt', label: 'Atlassian Forge', color: C.blue, cue: [0, 'Atlassian Forge'] },
  { icon: 'db', label: 'Forge SQL', color: C.teal, cue: [0, 'Atlassian Forge'] },
  { icon: 'test', label: '1,100+ automated tests', color: C.green, cue: [1, 'eleven hundred'] },
];
export const Tech: React.FC<SceneProps> = ({ cue }) => {
  const cHood = cue(0, 'Under the hood');
  const cMcp = cue(0, 'with M C P');
  const cForge = cue(0, 'Atlassian Forge');
  const cAI = cue(1, 'No A I');
  const cRules = cue(1, 'Plain, published rules');
  const cTests = cue(1, 'eleven hundred');
  const cSource = cue(1, 'every argument shows');
  return (
    <CamStage keys={[{ at: -1, s: 1.04, y: 40, dur: 1 }, { at: 2, s: 1, y: 0, dur: 60 }, { at: cHood + 40, s: 1.03, dur: Math.max(60, cForge - cHood) }, { at: cAI - 6, y: -60, s: 1.03, dur: 34 }, { at: cSource, x: -30, dur: 40 }]}>
      <Head at={cHood - 4} size={40}>
        <Icon name="flow" size={36} color={C.sub} /> Under the hood
      </Head>
      <Glow at={cForge + 10} color={C.blue} radius={28} style={{ marginTop: 34, padding: 18 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 400px)', gap: 30 }}>
          {TECH.map((t, i) => {
            const at = cue(t.cue[0], t.cue[1]) - 4 + (t.label === 'Forge SQL' ? 8 : 0);
            const p = usePulses(t.label === 'Rovo agent + MCP' ? [cMcp] : t.label.startsWith('1,100') ? [cTests + 30] : [], 0.08);
            return (
              <Pop key={t.label} at={at}>
                <Card style={{ display: 'flex', alignItems: 'center', gap: 22, padding: 26, transform: `scale(${p})` }}>
                  <Badge icon={t.icon} color={t.color} size={74} />
                  <div style={{ fontSize: 30, fontWeight: 700 }}>
                    {t.label.startsWith('1,100') ? (
                      <>
                        <Counter from={0} to={1100} at={cTests} dur={30} fmt={(n) => Math.round(n).toLocaleString('en-GB')} />+ automated tests
                      </>
                    ) : (
                      t.label
                    )}
                  </div>
                </Card>
              </Pop>
            );
          })}
        </div>
      </Glow>
      <div style={{ marginTop: 46, display: 'flex', gap: 24 }}>
        <Pop at={cAI - 4}>
          <Pill color={C.green} style={{ fontSize: 28 }}>No AI decides a claim</Pill>
        </Pop>
        <Pop at={cRules - 4}>
          <Pill color={P} style={{ fontSize: 28 }}>Plain, published argument rules</Pill>
        </Pop>
        <Pop at={cSource - 4}>
          <Pill color={C.blue} style={{ fontSize: 28 }}>Every argument shows its source</Pill>
        </Pop>
      </div>
    </CamStage>
  );
};

/* ---------- 15. outro ---------- */
export const Outro: React.FC<SceneProps> = ({ b, cue, frames }) => {
  const cHear = cue(0, 'Hear the customer');
  const cBefore = cue(0, 'before you say no');
  return (
    <CamStage keys={[{ at: -1, s: 0.98, dur: 1 }, { at: 0, s: 1.06, dur: frames }]}>
      <Logo at={b[0]! - 4} size={0.9} />
      <div style={{ marginTop: 50, fontSize: 50, color: C.text, textAlign: 'center', fontWeight: 600, display: 'flex', gap: 16 }}>
        <Pop at={cHear - 4} y={24}>
          <span>Hear the customer’s side</span>
        </Pop>
        <Pop at={cBefore - 4} y={24}>
          <Under at={cBefore + 6} color={P} thick={6}>
            before you say no.
          </Under>
        </Pop>
      </div>
      <Pop at={cBefore + 24}>
        <div style={{ marginTop: 50 }}>
          <Pill color={P} style={{ fontSize: 28 }}>Jira · Confluence · Teamwork Graph · Rovo, on Atlassian Forge</Pill>
        </div>
      </Pop>
    </CamStage>
  );
};

/** Each scene gets cues placed on the spoken words (see cueFor). */
const withCues = (id: string, Scene: React.FC<SceneProps>): React.FC<SceneProps> => {
  const Wrapped: React.FC<SceneProps> = (p) => <Scene {...p} cue={cueFor(id, p.lines)} />;
  return Wrapped;
};

export const ADV_SCENES: Record<string, React.FC<SceneProps>> = Object.fromEntries(
  Object.entries({
    hook: Hook,
    problem: Problem,
    intro: Intro,
    terms: Terms,
    propose: Propose,
    arguments: Arguments,
    diff: Diff,
    gate: Gate,
    settle: Settle,
    fair: Fair,
    outcomes: Outcomes,
    proof: Proof,
    rovo: Rovo,
    live: Live,
    tech: Tech,
    outro: Outro,
  }).map(([id, Scene]) => [id, withCues(id, Scene)]),
);
