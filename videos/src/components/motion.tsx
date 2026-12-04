// Motion primitives shared by both videos. Everything is driven by the current frame, so renders are deterministic.
import React from 'react';
import { AbsoluteFill, Easing, Img, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { C, fontFamily } from '../lib/theme';

export const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const;

/** 0 → 1 spring that starts at frame `at`. */
export function useSpring(at: number, config: { damping?: number; stiffness?: number; mass?: number } = {}): number {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  return spring({ frame: frame - at, fps, config: { damping: 14, stiffness: 120, mass: 0.8, ...config } });
}

/** Linear 0 → 1 between two frames, eased. */
export function useProgress(from: number, dur: number, ease = Easing.bezier(0.33, 1, 0.68, 1)): number {
  const frame = useCurrentFrame();
  return interpolate(frame, [from, from + dur], [0, 1], { ...clamp, easing: ease });
}

/** Fades, rises and scales its children in at `at`. */
export const Pop: React.FC<{ at: number; children: React.ReactNode; y?: number; x?: number; scale?: number; style?: React.CSSProperties; out?: number }> = ({ at, children, y = 40, x = 0, scale = 0.92, style, out }) => {
  const frame = useCurrentFrame();
  const s = useSpring(at);
  const o = out !== undefined ? interpolate(frame, [out, out + 10], [1, 0], clamp) : 1;
  return (
    <div style={{ opacity: Math.min(1, s * 1.4) * o, transform: `translate(${(1 - s) * x}px, ${(1 - s) * y}px) scale(${scale + (1 - scale) * s})`, ...style }}>{children}</div>
  );
};

/** Animated backdrop: deep gradient, drifting glows and a faint grid. */
export const Backdrop: React.FC<{ glow: string; glow2?: string }> = ({ glow, glow2 = 'rgba(76,154,255,0.28)' }) => {
  const frame = useCurrentFrame();
  const a = frame / 90;
  return (
    <AbsoluteFill style={{ background: `radial-gradient(120% 90% at 50% 0%, ${C.bg1} 0%, ${C.bg0} 70%)`, overflow: 'hidden' }}>
      <div style={{ position: 'absolute', width: 1100, height: 1100, borderRadius: '50%', left: 1150 + Math.sin(a) * 120, top: -420 + Math.cos(a * 0.8) * 90, background: `radial-gradient(circle, ${glow} 0%, transparent 65%)`, filter: 'blur(20px)' }} />
      <div style={{ position: 'absolute', width: 1000, height: 1000, borderRadius: '50%', left: -380 + Math.cos(a * 0.7) * 120, top: 420 + Math.sin(a * 0.9) * 80, background: `radial-gradient(circle, ${glow2} 0%, transparent 65%)`, filter: 'blur(20px)' }} />
      <AbsoluteFill
        style={{
          backgroundImage: 'linear-gradient(rgba(255,255,255,0.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.035) 1px, transparent 1px)',
          backgroundSize: '64px 64px',
          backgroundPosition: `${(frame * 0.4) % 64}px ${(frame * 0.25) % 64}px`,
          maskImage: 'radial-gradient(ellipse at center, black 30%, transparent 80%)',
        }}
      />
    </AbsoluteFill>
  );
};

export const Card: React.FC<{ children: React.ReactNode; style?: React.CSSProperties; glow?: string }> = ({ children, style, glow }) => (
  <div
    style={{
      background: 'linear-gradient(180deg, rgba(255,255,255,0.09), rgba(255,255,255,0.04))',
      border: `1px solid ${C.line}`,
      borderRadius: 24,
      boxShadow: `0 30px 80px rgba(0,0,0,0.45)${glow ? `, 0 0 60px ${glow}` : ''}`,
      backdropFilter: 'blur(8px)',
      padding: 32,
      color: C.text,
      fontFamily,
      ...style,
    }}
  >
    {children}
  </div>
);

/** A word-by-word headline. */
export const Headline: React.FC<{ text: string; at: number; size?: number; color?: string; weight?: number; style?: React.CSSProperties; highlight?: Record<string, string> }> = ({ text, at, size = 72, color = C.text, weight = 800, style, highlight = {} }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const words = text.split(' ');
  return (
    <div style={{ fontFamily, fontSize: size, fontWeight: weight, color, lineHeight: 1.12, letterSpacing: -1.5, textAlign: 'center', ...style }}>
      {words.map((w, i) => {
        const s = spring({ frame: frame - at - i * 3, fps, config: { damping: 16, stiffness: 140 } });
        const key = w.replace(/[^\p{L}\p{N}$%,.-]/gu, '');
        return (
          <span key={i} style={{ display: 'inline-block', opacity: s, transform: `translateY(${(1 - s) * 30}px)`, marginRight: size * 0.26, color: highlight[key] ?? undefined }}>
            {w}
          </span>
        );
      })}
    </div>
  );
};

export const Label: React.FC<{ children: React.ReactNode; color?: string; style?: React.CSSProperties }> = ({ children, color = C.sub, style }) => (
  <div style={{ fontFamily, fontSize: 22, fontWeight: 700, letterSpacing: 3, textTransform: 'uppercase', color, ...style }}>{children}</div>
);

export const Pill: React.FC<{ children: React.ReactNode; color: string; style?: React.CSSProperties; solid?: boolean }> = ({ children, color, style, solid }) => (
  <span
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: 10,
      padding: '8px 18px',
      borderRadius: 999,
      fontFamily,
      fontWeight: 700,
      fontSize: 24,
      color: solid ? '#0B1020' : color,
      background: solid ? color : `${color}22`,
      border: `2px solid ${color}88`,
      ...style,
    }}
  >
    {children}
  </span>
);

export const money = (n: number, cur = '$'): string => `${cur}${Math.round(n).toLocaleString('en-US')}`;

/** A number that counts from `from` to `to`, starting at `at`. */
export const Counter: React.FC<{ from: number; to: number; at: number; dur?: number; fmt?: (n: number) => string; style?: React.CSSProperties }> = ({ from, to, at, dur = 40, fmt = (n) => money(n), style }) => {
  const p = useProgress(at, dur, Easing.out(Easing.cubic));
  return <span style={{ fontVariantNumeric: 'tabular-nums', ...style }}>{fmt(from + (to - from) * p)}</span>;
};

/** A rubber stamp that slams in. */
export const Stamp: React.FC<{ text: string; at: number; color: string; rotate?: number; size?: number }> = ({ text, at, color, rotate = -8, size = 54 }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const s = spring({ frame: frame - at, fps, config: { damping: 9, stiffness: 180, mass: 0.6 } });
  if (frame < at) return null;
  return (
    <div
      style={{
        fontFamily,
        fontWeight: 900,
        fontSize: size,
        letterSpacing: 4,
        color,
        border: `6px solid ${color}`,
        borderRadius: 14,
        padding: '10px 28px',
        transform: `rotate(${rotate}deg) scale(${2.2 - 1.2 * s})`,
        opacity: Math.min(1, s * 2),
        textTransform: 'uppercase',
        boxShadow: `0 0 40px ${color}55`,
        background: 'rgba(7,13,28,0.55)',
        whiteSpace: 'nowrap',
      }}
    >
      {text}
    </div>
  );
};

/** Text that types itself out from `at`. */
export const Typewriter: React.FC<{ text: string; at: number; cps?: number; style?: React.CSSProperties; cursor?: boolean }> = ({ text, at, cps = 45, style, cursor = true }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const n = Math.max(0, Math.floor(((frame - at) / fps) * cps));
  const done = n >= text.length;
  return (
    <span style={style}>
      {text.slice(0, n)}
      {cursor && !done && frame >= at ? <span style={{ opacity: 0.85 }}>▍</span> : null}
    </span>
  );
};

/** A pointer that glides to (x, y) and clicks at `clickAt`. */
export const Cursor: React.FC<{ fromX: number; fromY: number; x: number; y: number; at: number; clickAt: number }> = ({ fromX, fromY, x, y, at, clickAt }) => {
  const frame = useCurrentFrame();
  const p = useProgress(at, clickAt - at - 4);
  const click = interpolate(frame, [clickAt, clickAt + 4, clickAt + 10], [1, 0.8, 1], clamp);
  const ring = interpolate(frame, [clickAt, clickAt + 18], [0, 1], clamp);
  if (frame < at) return null;
  const cx = fromX + (x - fromX) * p;
  const cy = fromY + (y - fromY) * p;
  return (
    <>
      {frame >= clickAt ? <div style={{ position: 'absolute', left: x - 40 * ring, top: y - 40 * ring, width: 80 * ring, height: 80 * ring, borderRadius: '50%', border: `3px solid rgba(255,255,255,${1 - ring})` }} /> : null}
      <svg width={44} height={44} viewBox="0 0 24 24" style={{ position: 'absolute', left: cx - 6, top: cy - 4, transform: `scale(${click})`, filter: 'drop-shadow(0 4px 8px rgba(0,0,0,0.6))' }}>
        <path d="M5 3l14 8-6 1.5L10.5 19z" fill="#fff" stroke="#111" strokeWidth={1.2} strokeLinejoin="round" />
      </svg>
    </>
  );
};

/** A fake button that depresses when clicked. */
export const Btn: React.FC<{ children: React.ReactNode; color?: string; pressAt?: number; style?: React.CSSProperties; ghost?: boolean }> = ({ children, color = C.blueDeep, pressAt, style, ghost }) => {
  const frame = useCurrentFrame();
  const press = pressAt !== undefined ? interpolate(frame, [pressAt, pressAt + 3, pressAt + 9], [1, 0.94, 1], clamp) : 1;
  return (
    <div
      style={{
        display: 'inline-block',
        fontFamily,
        fontWeight: 700,
        fontSize: 26,
        padding: '14px 26px',
        borderRadius: 10,
        color: ghost ? C.text : '#fff',
        background: ghost ? 'rgba(255,255,255,0.08)' : color,
        border: ghost ? `1px solid ${C.line}` : 'none',
        transform: `scale(${press})`,
        boxShadow: ghost ? 'none' : `0 8px 24px ${color}55`,
        ...style,
      }}
    >
      {children}
    </div>
  );
};

/** Jira's own refusal, shown the way the panel shows it. */
export const Refusal: React.FC<{ at: number; title: string; text: string; width?: number }> = ({ at, title, text, width = 1180 }) => {
  const frame = useCurrentFrame();
  const s = useSpring(at, { damping: 11, stiffness: 160 });
  const shake = frame >= at && frame < at + 14 ? Math.sin((frame - at) * 2.2) * (14 - (frame - at)) * 1.2 : 0;
  if (frame < at) return null;
  return (
    <div style={{ width, opacity: s, transform: `translateX(${shake}px) scale(${0.9 + 0.1 * s})` }}>
      <div style={{ display: 'flex', gap: 22, alignItems: 'flex-start', background: 'rgba(255,92,92,0.12)', border: `2px solid ${C.red}`, borderRadius: 18, padding: '26px 30px', boxShadow: `0 0 50px rgba(255,92,92,0.35)` }}>
        <Icon name="block" size={52} color={C.red} />
        <div style={{ fontFamily }}>
          <div style={{ color: C.red, fontWeight: 800, fontSize: 30, marginBottom: 8 }}>{title}</div>
          <div style={{ color: C.text, fontSize: 28, lineHeight: 1.4 }}>
            <Typewriter text={text} at={at + 8} cps={70} />
          </div>
        </div>
      </div>
    </div>
  );
};

/** Captions: the sentence being spoken, bottom centre. */
export const Caption: React.FC<{ text: string; frames: number }> = ({ text, frames }) => {
  const frame = useCurrentFrame();
  const o = interpolate(frame, [0, 6, frames - 4, frames + 4], [0, 1, 1, 0], clamp);
  return (
    <AbsoluteFill style={{ justifyContent: 'flex-end', alignItems: 'center', paddingBottom: 46, pointerEvents: 'none' }}>
      <div
        style={{
          opacity: o,
          maxWidth: 1500,
          textAlign: 'center',
          fontFamily,
          fontSize: 36,
          fontWeight: 600,
          lineHeight: 1.35,
          color: '#fff',
          background: 'rgba(5,9,20,0.78)',
          padding: '14px 30px',
          borderRadius: 14,
          border: '1px solid rgba(255,255,255,0.08)',
        }}
      >
        {text}
      </div>
    </AbsoluteFill>
  );
};

/** A browser window around a real screenshot, with slow push-in. */
export const BrowserShot: React.FC<{ src: string; at: number; width: number; url: string; zoomTo?: number; originX?: number; originY?: number; dur?: number }> = ({ src, at, width, url, zoomTo = 1.08, originX = 50, originY = 40, dur = 150 }) => {
  const s = useSpring(at);
  const z = useProgress(at, dur, Easing.inOut(Easing.quad));
  return (
    <div style={{ width, opacity: s, transform: `translateY(${(1 - s) * 60}px) scale(${0.94 + 0.06 * s})`, borderRadius: 18, overflow: 'hidden', boxShadow: '0 40px 100px rgba(0,0,0,0.6)', border: `1px solid ${C.line}`, background: '#fff' }}>
      <div style={{ height: 46, background: '#1B2540', display: 'flex', alignItems: 'center', gap: 10, padding: '0 18px' }}>
        {['#FF5F57', '#FEBC2E', '#28C840'].map((c) => (
          <div key={c} style={{ width: 13, height: 13, borderRadius: '50%', background: c }} />
        ))}
        <div style={{ marginLeft: 18, flex: 1, height: 28, borderRadius: 8, background: 'rgba(255,255,255,0.08)', color: C.sub, fontFamily, fontSize: 17, display: 'flex', alignItems: 'center', padding: '0 14px' }}>{url}</div>
      </div>
      <div style={{ overflow: 'hidden' }}>
        <Img src={src} style={{ width: '100%', display: 'block', transform: `scale(${1 + (zoomTo - 1) * z})`, transformOrigin: `${originX}% ${originY}%` }} />
      </div>
    </div>
  );
};

export const ChatBubble: React.FC<{ at: number; who: 'user' | 'agent'; name?: string; children: React.ReactNode; color?: string; width?: number }> = ({ at, who, name, children, color = C.purple, width = 900 }) => {
  const s = useSpring(at);
  const user = who === 'user';
  return (
    <div style={{ display: 'flex', justifyContent: user ? 'flex-end' : 'flex-start', opacity: s, transform: `translateY(${(1 - s) * 30}px)` }}>
      <div style={{ maxWidth: width, fontFamily, fontSize: 28, lineHeight: 1.45, color: C.text, padding: '20px 26px', borderRadius: 22, borderBottomRightRadius: user ? 6 : 22, borderBottomLeftRadius: user ? 22 : 6, background: user ? 'rgba(76,154,255,0.22)' : 'rgba(255,255,255,0.07)', border: `1px solid ${user ? 'rgba(76,154,255,0.5)' : C.line}` }}>
        {name ? <div style={{ fontWeight: 800, color, fontSize: 22, marginBottom: 6, letterSpacing: 1 }}>{name}</div> : null}
        {children}
      </div>
    </div>
  );
};

type IconName = 'receipt' | 'ticket' | 'clock' | 'comment' | 'bug' | 'check' | 'x' | 'block' | 'doc' | 'search' | 'lock' | 'scale' | 'shield' | 'bolt' | 'db' | 'flow' | 'chat' | 'test' | 'user' | 'money' | 'calendar' | 'history' | 'gauge' | 'board' | 'copy' | 'star';

const PATHS: Record<IconName, string> = {
  receipt: 'M6 2h12v20l-3-2-3 2-3-2-3 2zM9 7h6M9 11h6M9 15h4',
  ticket: 'M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4zM14 5v14',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 3',
  comment: 'M4 5h16v11H9l-5 4zM8 9h8M8 12h5',
  bug: 'M8 9h8v7a4 4 0 0 1-8 0zM9 9a3 3 0 0 1 6 0M4 12h4M16 12h4M5 18l3-2M19 18l-3-2M5 7l3 2M19 7l-3 2',
  check: 'M4 12l5 5L20 6',
  x: 'M6 6l12 12M18 6L6 18',
  block: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM5.6 5.6l12.8 12.8',
  doc: 'M6 2h9l5 5v15H6zM14 2v6h6M9 13h8M9 17h8',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4',
  lock: 'M6 11h12v10H6zM8 11V8a4 4 0 0 1 8 0v3',
  scale: 'M12 3v18M5 21h14M4 8h16M7 8l-3 7h6zM17 8l-3 7h6z',
  shield: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z',
  bolt: 'M13 2L4 14h7l-1 8 9-12h-7z',
  db: 'M4 6c0-2 16-2 16 0v12c0 2-16 2-16 0zM4 6c0 2 16 2 16 0M4 12c0 2 16 2 16 0',
  flow: 'M4 5h6v5H4zM14 14h6v5h-6zM7 10v4h10',
  chat: 'M4 4h16v12H8l-4 4z',
  test: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3',
  user: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 21a8 8 0 0 1 16 0',
  money: 'M3 6h18v12H3zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM6 9v6M18 9v6',
  calendar: 'M4 6h16v15H4zM4 10h16M8 3v5M16 3v5',
  history: 'M3 12a9 9 0 1 0 3-6.7M3 4v5h5M12 8v4l3 2',
  gauge: 'M4 16a8 8 0 1 1 16 0M12 16l4-5',
  board: 'M4 4h16v16H4zM9 4v16M15 4v16',
  copy: 'M8 8h12v12H8zM4 4h12v4',
  star: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z',
};

export const Icon: React.FC<{ name: IconName; size?: number; color?: string; stroke?: number; draw?: number }> = ({ name, size = 40, color = C.text, stroke = 1.8, draw }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
    <path d={PATHS[name]} pathLength={1} strokeDasharray={draw === undefined ? undefined : 1} strokeDashoffset={draw === undefined ? undefined : 1 - draw} />
  </svg>
);

export type { IconName };

/** A round icon badge. */
export const Badge: React.FC<{ icon: IconName; color: string; size?: number }> = ({ icon, color, size = 84 }) => (
  <div style={{ width: size, height: size, borderRadius: size / 3.2, background: `${color}22`, border: `2px solid ${color}77`, display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: `0 0 30px ${color}33` }}>
    <Icon name={icon} size={size * 0.55} color={color} />
  </div>
);

/** Real screenshots, shown close to 1:1 in small window frames that arrive one by one and drift gently. */
export const ShotWall: React.FC<{ shots: { src: string; label: string; w: number; h: number }[]; at: number; every: number; height?: number; gap?: number }> = ({ shots, at, every, height = 600, gap = 34 }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap }}>
      {shots.map((s, i) => {
        const start = at + i * every;
        const sp = useSpring(start, { damping: 15, stiffness: 110 });
        const scale = Math.min(1.12, height / s.h, 430 / s.w);
        const drift = Math.sin((frame - start) / 40 + i) * 6;
        const focus = frame >= start && frame < start + every + 20;
        return (
          <div key={s.src} style={{ opacity: Math.min(1, sp * 1.3), transform: `translateY(${(1 - sp) * 80 + drift}px) rotate(${(1 - sp) * (i % 2 ? 4 : -4)}deg) scale(${focus ? 1.03 : 1})`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
            <div style={{ borderRadius: 14, overflow: 'hidden', background: '#fff', boxShadow: `0 30px 80px rgba(0,0,0,0.55)${focus ? ', 0 0 0 3px rgba(255,255,255,0.5)' : ''}`, border: `1px solid ${C.line}` }}>
              <div style={{ height: 26, background: '#1B2540', display: 'flex', alignItems: 'center', gap: 7, padding: '0 12px' }}>
                {['#FF5F57', '#FEBC2E', '#28C840'].map((c) => (
                  <div key={c} style={{ width: 9, height: 9, borderRadius: '50%', background: c }} />
                ))}
              </div>
              <Img src={s.src} style={{ display: 'block', width: s.w * scale, height: s.h * scale }} />
            </div>
            <div style={{ fontFamily, fontSize: 24, fontWeight: 700, color: focus ? C.text : C.sub, maxWidth: s.w * scale, textAlign: 'center' }}>{s.label}</div>
          </div>
        );
      })}
    </div>
  );
};

/** Scene wrapper: full frame, centred, with an exit fade handled by the transition. */
export const Stage: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
  <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', fontFamily, color: C.text, paddingBottom: 90, ...style }}>{children}</AbsoluteFill>
);
