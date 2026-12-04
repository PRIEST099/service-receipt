// Motion helpers for The Advocate's scenes: a moving camera, smooth state blends, highlight sweeps, pulses and
// drawn connectors. Everything is a pure function of the frame (no toggles), so nothing flickers.
import React from 'react';
import { AbsoluteFill, Easing, Img, interpolate, useCurrentFrame } from 'remotion';
import { clamp, useSpring } from '../components/motion';
import { C, fontFamily } from '../lib/theme';
import { phraseAt, type SceneTiming } from '../lib/timing';
import type { Cue } from '../Video';
import narration from '../../narration/adv.json';

/**
 * cue(i, phrase) for one scene, placed on the words the voice actually reads (the narration's `say`, with spelled-out
 * numbers), so a cue such as 'forty-one' works even when the timed lines only carry the caption text.
 */
export function cueFor(id: string, lines: SceneTiming['lines']): Cue {
  const said = (narration as { scenes: { id: string; lines: { say?: string; cap: string }[] }[] }).scenes.find((s) => s.id === id)?.lines ?? [];
  return (i, phrase, nth = 0) => {
    const l = lines[i];
    if (!l) throw new Error(`scene ${id} has no line ${i}`);
    const say = l.say ?? said[i]?.say ?? l.cap;
    return Math.round(l.from + phraseAt(say, phrase, nth) * l.frames);
  };
}

const inOut = Easing.bezier(0.45, 0, 0.2, 1);

/** 0 → 1 over `dur` frames from `at`, eased in and out. */
export function useT(at: number, dur = 12): number {
  const frame = useCurrentFrame();
  return interpolate(frame, [at, at + dur], [0, 1], { ...clamp, easing: inOut });
}

/** 1 while on, fading in at `at` and out at `out` (each over `dur` frames). */
export function useOn(at: number, out = Infinity, dur = 10): number {
  const frame = useCurrentFrame();
  const a = interpolate(frame, [at, at + dur], [0, 1], { ...clamp, easing: inOut });
  const b = out === Infinity ? 1 : interpolate(frame, [out, out + dur], [1, 0], { ...clamp, easing: inOut });
  return a * b;
}

/** A short emphasis bump: 1 → 1 + amp → 1 over `dur` frames from `at`. */
export function usePulse(at: number, amp = 0.08, dur = 22): number {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, at + dur], [0, 1], clamp);
  return 1 + amp * Math.sin(Math.PI * p);
}

/** Several pulses (one per frame in `ats`). */
export function usePulses(ats: number[], amp = 0.08, dur = 22): number {
  const frame = useCurrentFrame();
  let v = 1;
  for (const at of ats) {
    const p = interpolate(frame, [at, at + dur], [0, 1], clamp);
    v += amp * Math.sin(Math.PI * p);
  }
  return v;
}

const hex = (c: string): [number, number, number] => {
  const h = c.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
/** Blend two hex colours (t = 0 → a, 1 → b), with optional alpha. */
export function mix(a: string, b: string, t: number, alpha = 1): string {
  const x = hex(a), y = hex(b);
  const k = Math.max(0, Math.min(1, t));
  const ch = (i: number) => Math.round(x[i]! + (y[i]! - x[i]!) * k);
  return `rgba(${ch(0)},${ch(1)},${ch(2)},${alpha})`;
}
/** Hex colour with alpha. */
export const alpha = (c: string, a: number): string => mix(c, c, 0, a);

export type CamKey = { at: number; x?: number; y?: number; s?: number; dur?: number };

/**
 * A stage that moves like a camera: eased moves to each key (x, y in px, s = zoom), plus a slow continuous drift
 * so the picture never sits still between beats.
 */
export const CamStage: React.FC<{ keys?: CamKey[]; drift?: number; children: React.ReactNode; style?: React.CSSProperties }> = ({ keys = [], drift = 1, children, style }) => {
  const frame = useCurrentFrame();
  let x = 0, y = 0, s = 1;
  for (const k of keys) {
    const p = interpolate(frame, [k.at, k.at + (k.dur ?? 24)], [0, 1], { ...clamp, easing: inOut });
    if (k.x !== undefined) x += (k.x - x) * p;
    if (k.y !== undefined) y += (k.y - y) * p;
    if (k.s !== undefined) s += (k.s - s) * p;
  }
  // Slow drift: a gentle figure-of-eight pan and a soft breathing zoom.
  const dx = Math.sin(frame / 46) * 16 * drift;
  const dy = Math.cos(frame / 61) * 10 * drift;
  const ds = 1 + 0.018 * drift * Math.sin(frame / 70);
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', fontFamily, color: C.text, paddingBottom: 90, transform: `translate(${x + dx}px, ${y + dy}px) scale(${s * ds})`, ...style }}>
      {children}
    </AbsoluteFill>
  );
};

/** A marker highlight that sweeps across inline text at `at` (also across line breaks). */
export const Mark: React.FC<{ at: number; color?: string; dur?: number; children: React.ReactNode; strength?: number }> = ({ at, color = C.amber, dur = 14, children, strength = 0.3 }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, at + dur], [0, 1], { ...clamp, easing: inOut });
  const c = alpha(color, strength);
  return (
    <span style={{ backgroundImage: `linear-gradient(${c}, ${c})`, backgroundRepeat: 'no-repeat', backgroundSize: `${p * 100}% 88%`, backgroundPosition: '0 55%', borderRadius: 6, padding: '0 4px', margin: '0 -4px' }}>{children}</span>
  );
};

/** An underline that draws under inline text at `at`. */
export const Under: React.FC<{ at: number; color?: string; dur?: number; children: React.ReactNode; thick?: number }> = ({ at, color = C.amber, dur = 14, children, thick = 5 }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, at + dur], [0, 1], { ...clamp, easing: inOut });
  return (
    <span style={{ position: 'relative', display: 'inline-block' }}>
      {children}
      <span style={{ position: 'absolute', left: 0, bottom: -4, height: thick, width: `${p * 100}%`, background: color, borderRadius: thick }} />
    </span>
  );
};

/** A strike-through that draws across inline text at `at`. */
export const Strike: React.FC<{ at: number; color?: string; dur?: number; children: React.ReactNode }> = ({ at, color = C.red, dur = 16, children }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, at + dur], [0, 1], { ...clamp, easing: inOut });
  return (
    <span style={{ position: 'relative', display: 'inline-block' }}>
      {children}
      <span style={{ position: 'absolute', left: -4, top: '50%', height: 6, marginTop: -3, width: `calc(${p * 100}% + ${p * 8}px)`, background: color, borderRadius: 3 }} />
    </span>
  );
};

/** A straight connector that draws from (x1, y1) to (x2, y2), with an optional arrow head. */
export const Wire: React.FC<{ x1: number; y1: number; x2: number; y2: number; at: number; dur?: number; color?: string; width?: number; head?: boolean; dash?: boolean }> = ({ x1, y1, x2, y2, at, dur = 18, color = C.dim, width = 4, head = true, dash = false }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, at + dur], [0, 1], { ...clamp, easing: inOut });
  const len = Math.hypot(x2 - x1, y2 - y1);
  const ang = Math.atan2(y2 - y1, x2 - x1);
  const ex = x1 + (x2 - x1) * p, ey = y1 + (y2 - y1) * p;
  const minX = Math.min(x1, x2) - 20, minY = Math.min(y1, y2) - 20;
  const w = Math.abs(x2 - x1) + 40, h = Math.abs(y2 - y1) + 40;
  const hp = interpolate(frame, [at + dur - 4, at + dur + 4], [0, 1], clamp);
  return (
    <svg width={w} height={h} style={{ position: 'absolute', left: minX, top: minY, overflow: 'visible', pointerEvents: 'none' }}>
      <line x1={x1 - minX} y1={y1 - minY} x2={ex - minX} y2={ey - minY} stroke={color} strokeWidth={width} strokeLinecap="round" strokeDasharray={dash ? '10 10' : undefined} opacity={p > 0 ? 1 : 0} />
      {head && len > 0 ? (
        <path
          d="M -16 -10 L 0 0 L -16 10"
          fill="none"
          stroke={color}
          strokeWidth={width}
          strokeLinecap="round"
          strokeLinejoin="round"
          opacity={hp}
          transform={`translate(${x2 - minX}, ${y2 - minY}) rotate(${(ang * 180) / Math.PI})`}
        />
      ) : null}
    </svg>
  );
};

/** A soft glow ring that grows around its children at `at` and stays, breathing gently. */
export const Glow: React.FC<{ at: number; color: string; radius?: number; children: React.ReactNode; out?: number; style?: React.CSSProperties }> = ({ at, color, radius = 24, children, out, style }) => {
  const frame = useCurrentFrame();
  const on = useOn(at, out ?? Infinity, 12);
  const breathe = 0.75 + 0.25 * Math.sin((frame - at) / 14);
  return (
    <div style={{ borderRadius: radius, boxShadow: on > 0 ? `0 0 0 ${3 * on}px ${alpha(color, 0.9 * on)}, 0 0 ${50 * on * breathe}px ${alpha(color, 0.45 * on)}` : 'none', ...style }}>{children}</div>
  );
};

/** A tick that draws itself inside a circle. */
export const Tick: React.FC<{ at: number; color?: string; size?: number }> = ({ at, color = C.green, size = 44 }) => {
  const s = useSpring(at, { damping: 12, stiffness: 150 });
  const d = useT(at + 4, 12);
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', background: alpha(color, 0.18), border: `2px solid ${color}`, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `scale(${s})`, opacity: Math.min(1, s * 1.5), flexShrink: 0 }}>
      <svg width={size * 0.62} height={size * 0.62} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 12l5 5L20 6" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - d} />
      </svg>
    </div>
  );
};

/** A cross that draws itself inside a circle. */
export const Cross: React.FC<{ at: number; color?: string; size?: number }> = ({ at, color = C.red, size = 44 }) => {
  const s = useSpring(at, { damping: 12, stiffness: 150 });
  const d = useT(at + 4, 12);
  return (
    <div style={{ width: size, height: size, borderRadius: '50%', background: alpha(color, 0.18), border: `2px solid ${color}`, display: 'flex', alignItems: 'center', justifyContent: 'center', transform: `scale(${s})`, opacity: Math.min(1, s * 1.5), flexShrink: 0 }}>
      <svg width={size * 0.56} height={size * 0.56} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={3} strokeLinecap="round">
        <path d="M6 6l12 12M18 6L6 18" pathLength={1} strokeDasharray={1} strokeDashoffset={1 - d} />
      </svg>
    </div>
  );
};

/** A thin bar that fills from `at` over `dur` frames (a steady sign that something is working). */
export const Fill: React.FC<{ at: number; dur: number; color: string; width: number; height?: number; to?: number }> = ({ at, dur, color, width, height = 8, to = 1 }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, at + dur], [0, to], clamp);
  return (
    <div style={{ width, height, borderRadius: height, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
      <div style={{ width: `${p * 100}%`, height: '100%', background: color, borderRadius: height }} />
    </div>
  );
};

/** A vertical scan beam that sweeps down a box of `h` px between `at` and `at + dur`. */
export const Scan: React.FC<{ at: number; dur: number; h: number; color?: string }> = ({ at, dur, h, color = C.purple }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, at + dur], [0, 1], { ...clamp, easing: inOut });
  const o = interpolate(frame, [at, at + 6, at + dur - 6, at + dur + 4], [0, 1, 1, 0], clamp);
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top: p * (h - 40), height: 40, opacity: o, background: `linear-gradient(180deg, transparent, ${alpha(color, 0.45)}, transparent)`, borderTop: `2px solid ${alpha(color, 0.9)}`, pointerEvents: 'none' }} />
  );
};

/** Real screenshots that arrive one by one at the given frames; the newest is in focus, the camera eases along. */
export const ShotRow: React.FC<{ shots: { src: string; label: string; w: number; h: number }[]; ats: number[]; height: number; gap?: number }> = ({ shots, ats, height, gap = 34 }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap }}>
      {shots.map((s, i) => {
        const at = ats[i]!;
        const next = ats[i + 1] ?? Infinity;
        const sp = useSpring(at, { damping: 15, stiffness: 110 });
        const focus = interpolate(frame, [at, at + 12], [0, 1], clamp) * (next === Infinity ? 1 : interpolate(frame, [next, next + 14], [1, 0], clamp));
        const scale = Math.min(1.12, height / s.h, 430 / s.w);
        const bob = Math.sin((frame - at) / 34 + i * 1.7) * 8;
        return (
          <div key={s.src} style={{ opacity: Math.min(1, sp * 1.3), transform: `translateY(${(1 - sp) * 80 + bob * sp}px) rotate(${(1 - sp) * (i % 2 ? 4 : -4)}deg) scale(${1 + 0.04 * focus})`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
            <div style={{ borderRadius: 14, overflow: 'hidden', background: '#fff', boxShadow: `0 30px 80px rgba(0,0,0,0.55), 0 0 0 ${3 * focus}px rgba(255,255,255,${0.55 * focus})`, border: `1px solid ${C.line}` }}>
              <div style={{ height: 26, background: '#1B2540', display: 'flex', alignItems: 'center', gap: 7, padding: '0 12px' }}>
                {['#FF5F57', '#FEBC2E', '#28C840'].map((c) => (
                  <div key={c} style={{ width: 9, height: 9, borderRadius: '50%', background: c }} />
                ))}
              </div>
              <Img src={s.src} style={{ display: 'block', width: s.w * scale, height: s.h * scale }} />
            </div>
            <div style={{ fontFamily, fontSize: 24, fontWeight: 700, color: mix(C.sub, C.text, focus), maxWidth: s.w * scale, textAlign: 'center' }}>{s.label}</div>
          </div>
        );
      })}
    </div>
  );
};
