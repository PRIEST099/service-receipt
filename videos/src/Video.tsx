// One narrated video: scenes in a TransitionSeries (fade + slight slide), the voice lines placed on the global
// timeline at each sentence's start, and the matching caption over everything.
import React from 'react';
import { AbsoluteFill, Audio, Easing, Img, OffthreadVideo, Sequence, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { TransitionSeries, linearTiming } from '@remotion/transitions';
import { fade } from '@remotion/transitions/fade';
import { Backdrop, Caption, clamp, useSpring } from './components/motion';
import { TRANSITION, cueFrame, sceneTimings, type Narration, type SceneTiming } from './lib/timing';
import { C, fontFamily } from './lib/theme';

/**
 * A scene. `b[i]` is the frame where sentence i starts; `cue(i, 'phrase')` is the frame where that phrase is spoken
 * inside sentence i, so a visual can land on the exact word (see `phraseAt`).
 */
export type Cue = (i: number, phrase: string, nth?: number) => number;
export type SceneComponent = React.FC<{ b: number[]; frames: number; cue: Cue; lines: SceneTiming['lines'] }>;

/**
 * The real screen that ends a scene (the animation explains, the screen proves): a clip of the live screen recording
 * (`clip`, seconds into `src`, played at `rate`) or, for older shots, a still image (`w` x `h`).
 */
export interface LiveShot {
  src: string;
  label: string;
  w?: number;
  h?: number;
  clip?: { from: number; to: number; rate?: number };
  /** Several trimmed parts of the recording played back to back: [from s, to s, rate]. Overrides `clip`. */
  parts?: Part[];
  /** Where the slow zoom over a clip heads (CSS transform-origin), for example '30% 40%'. */
  focus?: string;
  /** Base zoom over the recording (default 1), for pages whose text is small at full width. */
  zoom?: number;
  /** Overrides the 'LIVE ON JIRA CLOUD' tag, for footage that is not Jira (for example the public repo). */
  tag?: string;
}
/** One trimmed part of a recording: [from s, to s, rate], optionally from another recording than the shot's `src`. */
export type Part = [number, number, number] | [number, number, number, string];
const partsOf = (shot: LiveShot): Part[] =>
  shot.parts ?? (shot.clip ? [[shot.clip.from, shot.clip.to, shot.clip.rate ?? 1]] : []);
const partFrames = ([a, b, r]: Part): number => Math.round(((b - a) / r) * 30);
export const LIVE_FRAMES = 96;
/** Frames a live moment lasts: a still holds LIVE_FRAMES, a clip lasts as long as it plays. */
export const liveFrames = (shot: LiveShot): number =>
  partsOf(shot).length ? partsOf(shot).reduce((n, p) => n + partFrames(p), 0) : LIVE_FRAMES;
/** How much of a live moment plays over the scene's own narration (the rest extends the scene). */
export const liveOverlap = (shot: LiveShot): number => (partsOf(shot).length ? Math.min(300, Math.round(liveFrames(shot) * 0.8)) : 30);

const LiveCut: React.FC<{ shot: LiveShot; from: number; accent: string }> = ({ shot, from, accent }) => {
  const frame = useCurrentFrame();
  const dur = liveFrames(shot);
  const o = interpolate(frame, [from, from + 10], [0, 1], clamp);
  const s = useSpring(from + 4, { damping: 16, stiffness: 120 });
  if (frame < from) return null;
  const parts = partsOf(shot);
  if (parts.length) {
    const rate = Math.max(...parts.map((p) => p[2]));
    let at = from;
    const seqs = parts.map((p, i) => {
      const n = partFrames(p);
      const el = (
        <Sequence key={i} from={at} durationInFrames={n + (i === parts.length - 1 ? 2 : 0)} layout="none">
          <OffthreadVideo src={staticFile(p[3] ?? shot.src)} startFrom={Math.round(p[0] * 30)} endAt={Math.round(p[1] * 30) + 2} playbackRate={p[2]} muted style={{ width: 1440, height: 810, display: 'block' }} />
        </Sequence>
      );
      at += n;
      return el;
    });
    return (
      <AbsoluteFill style={{ opacity: o, background: 'rgba(7,13,28,0.96)', alignItems: 'center', justifyContent: 'center', paddingBottom: 110 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 10, fontFamily, fontWeight: 800, fontSize: 24, letterSpacing: 3, color: C.text }}>
          <div style={{ width: 14, height: 14, borderRadius: '50%', background: C.red, opacity: 0.6 + 0.4 * Math.sin(frame / 9) }} />
          {shot.tag ?? 'LIVE ON JIRA CLOUD · REAL SCREEN RECORDING'}{rate > 1.05 ? ' · SPED UP' : ''}
        </div>
        {/* The label sits above the recording, so the narration captions never cover it. */}
        <div style={{ marginBottom: 14, fontFamily, fontSize: 28, fontWeight: 700, color: C.sub }}>{shot.label}</div>
        <div style={{ transform: `translateY(${(1 - s) * 30}px)`, borderRadius: 14, overflow: 'hidden', boxShadow: `0 40px 100px rgba(0,0,0,0.6), 0 0 0 3px ${accent}66`, background: '#fff', width: 1440, height: 810 }}>
          {/* A slow camera move over the recording, so the picture keeps moving while the real page waits on Jira. */}
          <div style={{ width: 1440, height: 810, transformOrigin: shot.focus ?? '38% 40%', transform: `scale(${(shot.zoom ?? 1) * interpolate(frame, [from, from + dur], [1, 1.16], { ...clamp, easing: Easing.inOut(Easing.sin) })}) translateY(${interpolate(frame, [from, from + dur], [0, -10], clamp)}px)` }}>
            {seqs}
          </div>
        </div>
      </AbsoluteFill>
    );
  }
  const z = interpolate(frame, [from, from + dur], [1, 1.04], clamp);
  const w = shot.w ?? 800, h = shot.h ?? 450;
  const scale = Math.min(1.7, 700 / h, 1300 / w);
  return (
    <AbsoluteFill style={{ opacity: o, background: 'rgba(7,13,28,0.94)', alignItems: 'center', justifyContent: 'center', paddingBottom: 100 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 22, fontFamily, fontWeight: 800, fontSize: 24, letterSpacing: 3, color: C.text }}>
        <div style={{ width: 14, height: 14, borderRadius: '50%', background: C.red, opacity: 0.6 + 0.4 * Math.sin(frame / 9) }} />
        LIVE ON JIRA CLOUD · REAL SCREEN
      </div>
      <div style={{ transform: `translateY(${(1 - s) * 40}px) scale(${z})`, borderRadius: 14, overflow: 'hidden', boxShadow: `0 40px 100px rgba(0,0,0,0.6), 0 0 0 3px ${accent}66`, background: '#fff' }}>
        <Img src={staticFile(shot.src)} style={{ display: 'block', width: w * scale, height: h * scale }} />
      </div>
      <div style={{ marginTop: 22, fontFamily, fontSize: 30, fontWeight: 700, color: C.sub }}>{shot.label}</div>
    </AbsoluteFill>
  );
};

const Progress: React.FC<{ total: number; color: string }> = ({ total, color }) => {
  const frame = useCurrentFrame();
  return (
    <div style={{ position: 'absolute', left: 0, bottom: 0, height: 6, width: `${(frame / total) * 100}%`, background: color, opacity: 0.85 }} />
  );
};

const Brand: React.FC<{ name: string; color: string; total: number }> = ({ name, color, total }) => {
  const frame = useCurrentFrame();
  const o = interpolate(frame, [60, 90, total - 120, total - 90], [0, 0.85, 0.85, 0], clamp);
  return (
    <div style={{ position: 'absolute', top: 34, left: 44, display: 'flex', alignItems: 'center', gap: 12, opacity: o, fontFamily, fontWeight: 700, fontSize: 22, color: C.sub, letterSpacing: 1 }}>
      <div style={{ width: 12, height: 12, borderRadius: 3, background: color }} />
      {name}
    </div>
  );
};

export const NarratedVideo: React.FC<{ narration: Narration; scenes: Record<string, SceneComponent>; glow: string; accent: string; brand: string; extra?: Record<string, number>; lives?: Record<string, LiveShot> }> = ({ narration, scenes, glow, accent, brand, extra, lives = {} }) => {
  const { scenes: timed, total } = sceneTimings(narration, withLive(extra, lives));
  return (
    <AbsoluteFill style={{ backgroundColor: C.bg0 }}>
      <Backdrop glow={glow} />
      <TransitionSeries>
        {timed.flatMap((s, i) => {
          const Scene = scenes[s.id];
          const items = [
            <TransitionSeries.Sequence key={s.id} durationInFrames={s.frames}>
              {Scene ? <Scene b={s.beats} frames={s.frames} cue={(i, p, n) => cueFrame(s, i, p, n)} lines={s.lines} /> : <AbsoluteFill />}
              {/* The clip ends with the scene, so it is still playing under the fade (an empty inset would flash white). */}
              {lives[s.id] ? <LiveCut shot={lives[s.id]!} from={s.frames - liveFrames(lives[s.id]!)} accent={accent} /> : null}
            </TransitionSeries.Sequence>,
          ];
          if (i < timed.length - 1) items.push(<TransitionSeries.Transition key={`${s.id}-t`} presentation={fade()} timing={linearTiming({ durationInFrames: TRANSITION })} />);
          return items;
        })}
      </TransitionSeries>
      {timed.flatMap((s) =>
        s.lines.map((l) => (
          <Sequence key={l.file} from={s.start + l.from} durationInFrames={l.frames + 6}>
            <Audio src={staticFile(l.file)} />
            <Caption text={l.cap} frames={l.frames} />
          </Sequence>
        )),
      )}
      <Brand name={brand} color={accent} total={total} />
      <Progress total={total} color={accent} />
    </AbsoluteFill>
  );
};

/** Scenes that end on a real screen get LIVE_FRAMES more, after their narration. */
export function withLive(extra: Record<string, number> = {}, lives: Record<string, LiveShot> = {}): Record<string, number> {
  const out = { ...extra };
  // The real screen overlaps the end of the scene's narration; the rest of it extends the scene.
  for (const [id, shot] of Object.entries(lives)) out[id] = (out[id] ?? 0) + liveFrames(shot) - liveOverlap(shot);
  return out;
}

export function totalFrames(n: Narration, extra?: Record<string, number>, lives?: Record<string, LiveShot>): number {
  return sceneTimings(n, withLive(extra, lives)).total;
}
