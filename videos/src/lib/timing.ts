// Turns the generated narration (one WAV per caption line, with its length) into frame timings.
// A scene lasts as long as its lines, plus a breath between lines and a short tail, so the visuals for each
// sentence ("beats") start exactly when that sentence starts.
export const FPS = 30;
export const TRANSITION = 14; // frames two scenes overlap during a transition
const LEAD = 10; // frames of silence before the first line of a scene
const GAP = 9; // frames between two lines
const TAIL = 26; // frames after the last line (covers the transition into the next scene)

export interface NarrationLine {
  file: string;
  seconds: number;
  cap: string;
  /** What the voice reads (spelled-out numbers); used to place cues inside the sentence. */
  say?: string;
}

export interface Narration {
  id: string;
  voice: string;
  scenes: { id: string; lines: NarrationLine[] }[];
}

export interface LineTiming extends NarrationLine {
  /** Start frame inside the scene. */
  from: number;
  frames: number;
}

export interface SceneTiming {
  id: string;
  /** Start frame in the whole video. */
  start: number;
  frames: number;
  lines: LineTiming[];
  /** Start frame of each line inside the scene: the scene's beats. */
  beats: number[];
}

export function sceneTimings(n: Narration, extra: Record<string, number> = {}): { scenes: SceneTiming[]; total: number } {
  const scenes: SceneTiming[] = [];
  let cursor = 0;
  for (const s of n.scenes) {
    let t = LEAD;
    const lines: LineTiming[] = s.lines.map((l) => {
      const frames = Math.ceil(l.seconds * FPS);
      const line = { ...l, from: t, frames };
      t += frames + GAP;
      return line;
    });
    const frames = t - GAP + TAIL + (extra[s.id] ?? 0);
    scenes.push({ id: s.id, start: cursor, frames, lines, beats: lines.map((l) => l.from) });
    cursor += frames - TRANSITION;
  }
  return { scenes, total: cursor + TRANSITION };
}

/**
 * Where a phrase starts inside a spoken line, as a fraction of the line (0..1). Kokoro reads at an even pace, so the
 * position is estimated from the text: letters and digits weigh 1, a space 0.5, and punctuation weighs the pause it
 * makes (comma 3, colon or semicolon 4, full stop, question or exclamation mark 6). Accurate to a few tenths of a
 * second, which is enough to land a visual on the word that introduces it.
 */
export function phraseAt(say: string, phrase: string, nth = 0): number {
  const lower = say.toLowerCase();
  const target = phrase.toLowerCase();
  let idx = -1;
  for (let k = 0, from = 0; k <= nth; k++) {
    idx = lower.indexOf(target, from);
    if (idx < 0) break;
    from = idx + 1;
  }
  if (idx < 0) throw new Error(`cue "${phrase}" not found in: ${say}`);
  const w = (c: string): number => (/[a-z0-9]/i.test(c) ? 1 : c === ' ' ? 0.5 : c === ',' ? 3 : /[;:]/.test(c) ? 4 : /[.?!]/.test(c) ? 6 : 0.3);
  let before = 0, total = 0;
  for (let i = 0; i < say.length; i++) {
    const x = w(say[i]!);
    total += x;
    if (i < idx) before += x;
  }
  return total ? before / total : 0;
}

/** Frame (inside the scene) at which `phrase` is spoken in line `i` of a timed scene. */
export function cueFrame(scene: SceneTiming, i: number, phrase: string, nth = 0): number {
  const l = scene.lines[i];
  if (!l) throw new Error(`scene ${scene.id} has no line ${i}`);
  return Math.round(l.from + phraseAt(l.say ?? l.cap, phrase, nth) * l.frames);
}
