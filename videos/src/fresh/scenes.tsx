// The fresh-install video: the production install link walked end to end on a brand-new site under a second
// Atlassian account (Dec 8 2026). Most scenes are the real screen recording, one clip per scene, built by
// scripts/fresh-clips.py from the raw recording and timed to the narration; the first and last scenes are cards.
import React from 'react';
import { AbsoluteFill, Easing, OffthreadVideo, interpolate, staticFile, useCurrentFrame } from 'remotion';
import type { SceneComponent } from '../Video';
import { Backdrop, Badge, Headline, Icon, Label, Pill, Pop, clamp, useSpring, type IconName } from '../components/motion';
import { ACCENT, C, fontFamily } from '../lib/theme';

const ACC = C.purple;

/** A card without backdrop-filter: headless Chrome drops parts of blurred cards in single frames (seen as blips). */
const Card: React.FC<{ children: React.ReactNode; style?: React.CSSProperties; glow?: string }> = ({ children, style, glow }) => (
  <div style={{ background: 'linear-gradient(180deg, #1A2547, #131C38)', border: `1px solid ${C.line}`, borderRadius: 24, boxShadow: `0 30px 80px rgba(0,0,0,0.45)${glow ? `, 0 0 60px ${glow}` : ''}`, padding: 32, color: C.text, fontFamily, ...style }}>
    {children}
  </div>
);

/** A scene that is the real screen: the scene's clip, framed, with a slow camera move. */
const clipScene = (id: string, label: string, focus = '40% 35%'): SceneComponent => {
  const Scene: SceneComponent = ({ frames }) => {
    const frame = useCurrentFrame();
    const s = useSpring(2, { damping: 16, stiffness: 120 });
    // The label fades in after the incoming transition (TRANSITION = 14 frames) and out before the outgoing one, so two
    // scenes' labels are never on screen together.
    const lo = interpolate(frame, [10, 18, frames - 20, frames - 12], [0, 1, 1, 0], clamp);
    const z = interpolate(frame, [0, frames], [1, 1.03], { ...clamp, easing: Easing.inOut(Easing.sin) });
    return (
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', paddingBottom: 150 }}>
        <Backdrop glow={ACCENT.adv.glow} />
        {/* position: relative: at opacity 1 a static element paints under the absolutely positioned Backdrop */}
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 14, marginBottom: 8, fontFamily, fontWeight: 800, fontSize: 22, letterSpacing: 3, color: C.text, opacity: lo }}>
          <div style={{ width: 13, height: 13, borderRadius: '50%', background: C.red, opacity: 0.6 + 0.4 * Math.sin(frame / 9) }} />
          REAL SCREEN RECORDING · NEW SITE, SECOND ACCOUNT · SPED UP
        </div>
        <div style={{ position: 'relative', marginBottom: 12, fontFamily, fontSize: 28, fontWeight: 700, color: C.sub, opacity: lo }}>{label}</div>
        <div style={{ transform: `translateY(${(1 - s) * 30}px)`, borderRadius: 14, overflow: 'hidden', boxShadow: `0 40px 100px rgba(0,0,0,0.6), 0 0 0 3px ${ACC}66`, background: '#fff', width: 1360, height: 765 }}>
          <div style={{ width: 1360, height: 765, transformOrigin: focus, transform: `scale(${z})` }}>
            <OffthreadVideo src={staticFile(`rec/fresh/${id}.mp4`)} muted style={{ width: 1360, height: 765, display: 'block' }} />
          </div>
        </div>
      </AbsoluteFill>
    );
  };
  return Scene;
};

const Intro: SceneComponent = ({ b }) => {
  const items: { icon: IconName; title: string; sub: string }[] = [
    { icon: 'user', title: 'A second Atlassian account', sub: 'not the account that built the app' },
    { icon: 'board', title: 'A brand-new site', sub: 'Jira, Confluence, Jira Service Management' },
    { icon: 'bolt', title: 'The production install link', sub: 'the one in our judge guide' },
  ];
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', paddingBottom: 120, gap: 46 }}>
      <Backdrop glow={ACCENT.adv.glow} />
      <Pop at={b[0]! - 6}>
        <Label color={ACC}>Dec 8 2026 · fresh-install test · production install link</Label>
      </Pop>
      <Headline text="Does it work for someone who has never seen it?" at={b[0]!} size={76} style={{ maxWidth: 1500 }} highlight={{ never: ACC }} />
      <div style={{ display: 'flex', gap: 34, marginTop: 10 }}>
        {items.map((it, i) => (
          <Pop key={it.title} at={b[1]! + 14 + i * 26}>
            <Card style={{ width: 440, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, textAlign: 'center' }} glow={i === 2 ? `${ACC}55` : undefined}>
              <Badge icon={it.icon} color={ACC} />
              <div style={{ fontSize: 32, fontWeight: 800 }}>{it.title}</div>
              <div style={{ fontSize: 24, color: C.sub }}>{it.sub}</div>
            </Card>
          </Pop>
        ))}
      </div>
    </AbsoluteFill>
  );
};

const Outro: SceneComponent = ({ b }) => {
  const checks = [
    'Installed on a new site: Jira and Confluence',
    'Preflight: 20 of 20 engine self-test cases',
    'Setup: finished on 3.6.0 (step 4 had stopped on 3.5.0)',
    'CLM-1: 78/100, decline refused, settled',
    'CLM-2: 75/100, declined once every point was answered',
    'Fair Outcomes and the board pack: figures match',
  ];
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', paddingBottom: 130, gap: 30 }}>
      <Backdrop glow={ACCENT.adv.glow} />
      <Headline text="Every figure matched the judge guide" at={b[0]! - 4} size={64} highlight={{ matched: C.green }} />
      <Card style={{ width: 1320, display: 'flex', flexDirection: 'column', gap: 14, padding: '28px 40px' }}>
        {checks.map((c, i) => (
          <Pop key={c} at={b[0]! + 12 + i * 12} x={-30} y={0}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 18, fontSize: 30, fontWeight: 600 }}>
              <Icon name="check" size={34} color={C.green} stroke={2.6} />
              {c}
            </div>
          </Pop>
        ))}
        <Pop at={b[0]! + 150} x={-30} y={0}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18, fontSize: 30, fontWeight: 600, color: C.amber, marginTop: 6 }}>
            <Icon name="clock" size={34} color={C.amber} stroke={2.4} />
            Not yet checked on this site: the Rovo agent (Rovo there means usage billing)
          </div>
        </Pop>
      </Card>
      <Pop at={b[1]!}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          <Pill color={ACC} solid>JUDGES.md</Pill>
          <span style={{ fontFamily, fontSize: 34, fontWeight: 700, color: C.text }}>has the production install link. Try it yourself.</span>
        </div>
      </Pop>
    </AbsoluteFill>
  );
};

export const FRESH_SCENES: Record<string, SceneComponent> = {
  intro: Intro,
  site: clipScene('site', 'A new site under the second account: advocate-fresh-install', '50% 40%'),
  install: clipScene('install', 'The production install link: pick the site, tick Confluence, Install', '30% 30%'),
  setup: clipScene('setup', 'Preflight, then "Set up demo terms" in Jira admin settings', '35% 40%'),
  bug: clipScene('bug', 'Step 4 stopped on production 3.5.0; on 3.6.0 setup finishes', '35% 45%'),
  clm1: clipScene('clm1', 'CLM-1: proposed decline, 78/100, refused, conceded, settled', '45% 35%'),
  clm2: clipScene('clm2', 'CLM-2: 75/100, all three points rebutted, then declined', '45% 35%'),
  outcomes: clipScene('outcomes', 'Fair Outcomes: totals (CLM-2 shows 0/100: every point answered), backtest, board pack', '35% 30%'),
  outro: Outro,
};
