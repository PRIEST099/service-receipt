// Service Receipt motion helpers: a slow camera, cue lookup that never throws, highlight sweeps, emphasis pulses,
// smooth fades and loops that never jump. Everything is a pure function of the frame (no random, no clock).
import React from 'react';
import { AbsoluteFill, Easing, Img, interpolate, useCurrentFrame } from 'remotion';
import { clamp, Icon, useSpring, type IconName } from '../components/motion';
import type { Cue } from '../Video';
import { C, fontFamily } from '../lib/theme';

/** `at(i, phrase | [phrases], offset)`: the frame where the first phrase found is spoken in sentence i (falls back to b[i]). */
export function makeAt(cue: Cue, b: number[]) {
  return (i: number, phrases: string | string[], off = 0): number => {
    for (const p of Array.isArray(phrases) ? phrases : [phrases]) {
      try {
        return cue(i, p) + off;
      } catch {
        /* try the next spelling */
      }
    }
    return (b[i] ?? 0) + off;
  };
}

const ease = Easing.inOut(Easing.sin);

/** Eased value along keyframes [[frame, value], ...]; holds the ends. */
export function track(frame: number, keys: [number, number][]): number {
  if (frame <= keys[0]![0]) return keys[0]![1];
  for (let k = 0; k < keys.length - 1; k++) {
    const [f0, v0] = keys[k]!;
    const [f1, v1] = keys[k + 1]!;
    if (frame <= f1) return v0 + (v1 - v0) * ease(f1 === f0 ? 1 : (frame - f0) / (f1 - f0));
  }
  return keys[keys.length - 1]![1];
}

/**
 * A slow camera over the whole scene: it always drifts (a gentle push-in across the scene), and can glide toward
 * what is being discussed with `keys` = [frame, scale, x, y]. The bottom caption band stays clear because the
 * push-in is anchored above it.
 */
export const Cam: React.FC<{ frames: number; keys?: [number, number, number, number][]; children: React.ReactNode; push?: number; drift?: number }> = ({ frames, keys = [], children, push = 0.03, drift = 24 }) => {
  const frame = useCurrentFrame();
  const all: [number, number, number, number][] = keys.length ? keys : [[0, 1, 0, 0]];
  const s = track(frame, all.map((k) => [k[0], k[1]]));
  const x = track(frame, all.map((k) => [k[0], k[2]]));
  const y = track(frame, all.map((k) => [k[0], k[3]]));
  const p = interpolate(frame, [0, frames], [0, 1], clamp);
  const base = 1 + push * p;
  const dx = Math.sin(p * Math.PI * 1.3) * drift;
  return (
    <AbsoluteFill style={{ transform: `translate(${x + dx}px, ${y}px) scale(${s * base})`, transformOrigin: '50% 44%', fontFamily, color: C.text }}>{children}</AbsoluteFill>
  );
};

/** 1 → 1+amt → 1 around frame `at` (an emphasis beat on a spoken figure). */
export function usePulse(at: number, amt = 0.08, dur = 22): number {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [at, at + dur], [0, 1], clamp);
  return 1 + amt * Math.sin(t * Math.PI);
}

/** 0 → 1 eased between two frames. */
export function useRamp(from: number, dur = 16, e = Easing.bezier(0.33, 1, 0.68, 1)): number {
  const frame = useCurrentFrame();
  return interpolate(frame, [from, from + dur], [0, 1], { ...clamp, easing: e });
}

/** Smoothly leaves (fade and slide) from `at` over `dur` frames; returns style. */
export function useLeave(at: number | undefined, dur = 14, dy = -30): React.CSSProperties {
  const frame = useCurrentFrame();
  if (at === undefined) return {};
  const t = interpolate(frame, [at, at + dur], [0, 1], { ...clamp, easing: ease });
  return { opacity: 1 - t, transform: `translateY(${t * dy}px)` };
}

/** Text revealed left to right (as it is said) by a soft wipe. */
export const Wipe: React.FC<{ at: number; dur?: number; children: React.ReactNode; style?: React.CSSProperties }> = ({ at, dur = 24, children, style }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, at + dur], [0, 1], { ...clamp, easing: Easing.out(Easing.quad) });
  return (
    <div style={{ position: 'relative', ...style }}>
      <div style={{ clipPath: `inset(-20% ${(1 - p) * 100}% -20% 0)`, opacity: Math.min(1, p * 3) }}>{children}</div>
    </div>
  );
};

/** A highlighter stroke that sweeps across a phrase when it is said. */
export const Mark: React.FC<{ at: number; color: string; dur?: number; children: React.ReactNode; style?: React.CSSProperties; under?: boolean }> = ({ at, color, dur = 18, children, style, under }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, at + dur], [0, 1], { ...clamp, easing: Easing.out(Easing.cubic) });
  return (
    <span style={{ position: 'relative', display: 'inline-block', ...style }}>
      <span style={{ position: 'absolute', left: -6, bottom: under ? -6 : '8%', height: under ? 6 : '84%', width: `calc(${p * 100}% + ${12 * p}px)`, background: under ? color : `${color}38`, borderRadius: 6 }} />
      <span style={{ position: 'relative' }}>{children}</span>
    </span>
  );
};

/** A check mark that draws itself. */
export const DrawCheck: React.FC<{ at: number; size?: number; color?: string; stroke?: number }> = ({ at, size = 36, color = C.green, stroke = 3 }) => {
  const d = useRamp(at, 14);
  return <Icon name="check" size={size} color={color} stroke={stroke} draw={d} />;
};

/** An icon that draws itself. */
export const DrawIcon: React.FC<{ at: number; name: IconName; size?: number; color?: string; stroke?: number; dur?: number }> = ({ at, name, size = 40, color = C.text, stroke = 1.8, dur = 22 }) => {
  const d = useRamp(at, dur);
  return <Icon name={name} size={size} color={color} stroke={stroke} draw={d} />;
};

/** A connector line that draws from left to right (or along a path). */
export const Line: React.FC<{ at: number; x1: number; y1: number; x2: number; y2: number; color: string; dur?: number; width?: number; dash?: boolean }> = ({ at, x1, y1, x2, y2, color, dur = 18, width = 4, dash }) => {
  const p = useRamp(at, dur);
  return (
    <svg style={{ position: 'absolute', left: 0, top: 0, overflow: 'visible', pointerEvents: 'none' }} width={1} height={1}>
      <line x1={x1} y1={y1} x2={x1 + (x2 - x1) * p} y2={y1 + (y2 - y1) * p} stroke={color} strokeWidth={width} strokeLinecap="round" strokeDasharray={dash ? '10 12' : undefined} opacity={p > 0 ? 0.9 : 0} />
    </svg>
  );
};

/**
 * Icons travelling along a line, looping seamlessly: each one fades in and out at the ends (sin envelope), and the
 * whole stream fades in from `at` and out from `stop`, so nothing ever jumps.
 */
export const Stream: React.FC<{ at: number; stop?: number; length: number; count?: number; period?: number; icon: IconName; color: string; size?: number; wave?: number; vertical?: boolean }> = ({ at, stop, length, count = 6, period = 60, icon, color, size = 48, wave = 10, vertical }) => {
  const frame = useCurrentFrame();
  const env = interpolate(frame, [at, at + 14], [0, 1], clamp) * (stop === undefined ? 1 : interpolate(frame, [stop, stop + 14], [1, 0], clamp));
  if (env <= 0) return null;
  return (
    <>
      {Array.from({ length: count }).map((_, i) => {
        const t = (((frame - at) / period + i / count) % 1 + 1) % 1;
        const along = t * length;
        const off = Math.sin(t * Math.PI * 2) * wave;
        return (
          <div key={i} style={{ position: 'absolute', left: vertical ? off : along, top: vertical ? -along : off, opacity: Math.sin(t * Math.PI) * env, transform: 'translate(-50%, -50%)' }}>
            <Icon name={icon} size={size} color={color} />
          </div>
        );
      })}
    </>
  );
};

/** A pointer that fades in, glides to (x, y) and clicks at `clickAt`, then fades away after `leave`. */
export const Pointer: React.FC<{ fromX: number; fromY: number; x: number; y: number; at: number; clickAt: number; leave?: number }> = ({ fromX, fromY, x, y, at, clickAt, leave }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [at, clickAt - 4], [0, 1], { ...clamp, easing: Easing.bezier(0.33, 1, 0.68, 1) });
  const o = interpolate(frame, [at, at + 8], [0, 1], clamp) * (leave === undefined ? 1 : interpolate(frame, [leave, leave + 12], [1, 0], clamp));
  const click = interpolate(frame, [clickAt, clickAt + 4, clickAt + 10], [1, 0.8, 1], clamp);
  const ring = interpolate(frame, [clickAt, clickAt + 20], [0, 1], clamp);
  if (o <= 0) return null;
  const cx = fromX + (x - fromX) * p;
  const cy = fromY + (y - fromY) * p;
  return (
    <div style={{ position: 'absolute', left: 0, top: 0, opacity: o }}>
      <div style={{ position: 'absolute', left: x - 44 * ring, top: y - 44 * ring, width: 88 * ring, height: 88 * ring, borderRadius: '50%', border: `3px solid rgba(255,255,255,${(1 - ring) * 0.9})` }} />
      <svg width={46} height={46} viewBox="0 0 24 24" style={{ position: 'absolute', left: cx - 6, top: cy - 4, transform: `scale(${click})`, filter: 'drop-shadow(0 4px 8px rgba(0,0,0,0.6))' }}>
        <path d="M5 3l14 8-6 1.5L10.5 19z" fill="#fff" stroke="#111" strokeWidth={1.2} strokeLinejoin="round" />
      </svg>
    </div>
  );
};

/** A clock whose hand keeps turning: waiting. */
export const WaitClock: React.FC<{ size?: number; color?: string; from?: number; speed?: number }> = ({ size = 64, color = C.amber, from = 0, speed = 4 }) => {
  const frame = useCurrentFrame();
  const a = Math.max(0, frame - from) * speed;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round">
      <circle cx={12} cy={12} r={9} />
      <line x1={12} y1={12} x2={12} y2={6.5} transform={`rotate(${a} 12 12)`} />
      <line x1={12} y1={12} x2={15} y2={12} transform={`rotate(${a / 12} 12 12)`} />
    </svg>
  );
};

/** A thin progress bar that fills between two frames. */
export const Fill: React.FC<{ from: number; to: number; color: string; width: number; height?: number }> = ({ from, to, color, width, height = 8 }) => {
  const frame = useCurrentFrame();
  const p = interpolate(frame, [from, to], [0, 1], clamp);
  return (
    <div style={{ width, height, borderRadius: height, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
      <div style={{ width: `${p * 100}%`, height: '100%', background: color, borderRadius: height, boxShadow: `0 0 16px ${color}` }} />
    </div>
  );
};

/** Crossfades between two looks at `at` (no hard switch). */
export const Swap: React.FC<{ at: number; a: React.ReactNode; b: React.ReactNode; dur?: number; style?: React.CSSProperties }> = ({ at, a, b, dur = 12, style }) => {
  const frame = useCurrentFrame();
  const t = interpolate(frame, [at, at + dur], [0, 1], { ...clamp, easing: ease });
  return (
    <div style={{ display: 'grid', ...style }}>
      <div style={{ gridArea: '1 / 1', opacity: 1 - t, transform: `translateY(${-t * 10}px)` }}>{a}</div>
      <div style={{ gridArea: '1 / 1', opacity: t, transform: `translateY(${(1 - t) * 10}px)` }}>{b}</div>
    </div>
  );
};

/** Mixes two hex colours (#rrggbb) by t. */
export function mix(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const x = p(a), y = p(b);
  const k = Math.max(0, Math.min(1, t));
  return `#${x.map((v, i) => Math.round(v + (y[i]! - v) * k).toString(16).padStart(2, '0')).join('')}`;
}

/** Real screenshots in small window frames; they arrive at their own frames and a soft focus glides across them. */
export const Wall: React.FC<{ shots: { src: string; label: string; w: number; h: number }[]; arrive: number[]; focus: [number, number][]; height?: number; gap?: number }> = ({ shots, arrive, focus, height = 600, gap = 34 }) => {
  const frame = useCurrentFrame();
  const f = track(frame, focus);
  // The soft focus fades in over the first focus key, so the other shots dim gradually, never at once.
  const dimT = interpolate(frame, [focus[0]![0], focus[0]![0] + 16], [0, 1], clamp);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap }}>
      {shots.map((s, i) => {
        const sp = useSpring(arrive[i]!, { damping: 16, stiffness: 110 });
        const scale = Math.min(1.12, height / s.h, 430 / s.w);
        const near = Math.max(0, 1 - Math.abs(f - i));
        const drift = Math.sin(frame / 38 + i * 1.7) * 7;
        return (
          <div key={s.src} style={{ opacity: Math.min(1, sp * 1.3) * (1 - 0.38 * dimT * (1 - near)), transform: `translateY(${(1 - sp) * 80 + drift - near * dimT * 14}px) rotate(${(1 - sp) * (i % 2 ? 4 : -4)}deg) scale(${1 + 0.05 * near * dimT})`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
            <div style={{ borderRadius: 14, overflow: 'hidden', background: '#fff', boxShadow: `0 30px 80px rgba(0,0,0,0.55), 0 0 0 ${3 * near * dimT}px rgba(76,154,255,${0.8 * near * dimT})`, border: `1px solid ${C.line}` }}>
              <div style={{ height: 26, background: '#1B2540', display: 'flex', alignItems: 'center', gap: 7, padding: '0 12px' }}>
                {['#FF5F57', '#FEBC2E', '#28C840'].map((c) => (
                  <div key={c} style={{ width: 9, height: 9, borderRadius: '50%', background: c }} />
                ))}
              </div>
              <Img src={s.src} style={{ display: 'block', width: s.w * scale, height: s.h * scale }} />
            </div>
            <div style={{ fontFamily, fontSize: 26, fontWeight: 700, color: C.text, opacity: 1 - 0.4 * dimT * (1 - near), maxWidth: s.w * scale + 20, textAlign: 'center', lineHeight: 1.25 }}>{s.label}</div>
          </div>
        );
      })}
    </div>
  );
};

/**
 * A line of on-screen words that arrive as they are spoken: word k lands at from + (to - from) * k / n.
 * `marks` sweeps a highlighter under a word (matched without punctuation) a few frames after it lands.
 */
export const Say: React.FC<{ text: string; from: number; to: number; size?: number; color?: string; weight?: number; marks?: Record<string, string>; style?: React.CSSProperties; colors?: Record<string, string> }> = ({ text, from, to, size = 64, color = C.text, weight = 800, marks = {}, style, colors = {} }) => {
  const frame = useCurrentFrame();
  const words = text.split(' ');
  const n = Math.max(1, words.length - 1);
  return (
    <div style={{ fontFamily, fontSize: size, fontWeight: weight, color, lineHeight: 1.15, letterSpacing: -1, textAlign: 'center', ...style }}>
      {words.map((w, i) => {
        const t = from + ((to - from) * i) / n;
        const s = interpolate(frame, [t, t + 10], [0, 1], { ...clamp, easing: Easing.out(Easing.back(1.6)) });
        const o = interpolate(frame, [t, t + 6], [0, 1], clamp);
        const key = w.replace(/[^\p{L}\p{N}$%£,.'-]/gu, '').replace(/[.,]$/, '');
        const m = marks[key];
        const inner = m ? (
          <Mark at={t + 6} color={m}>
            {w}
          </Mark>
        ) : (
          w
        );
        return (
          <span key={i} style={{ display: 'inline-block', opacity: o, transform: `translateY(${(1 - s) * 26}px)`, marginRight: size * 0.26, color: colors[key] ?? undefined }}>
            {inner}
          </span>
        );
      })}
    </div>
  );
};
