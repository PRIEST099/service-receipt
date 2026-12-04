// Prints each video's timeline as JSON: scene start/end and line start/end in seconds, for scripts/idle.mjs.
import sr from '../src/generated/sr.json';
import adv from '../src/generated/adv.json';
import { sceneTimings, type Narration } from '../src/lib/timing';
import { liveFrames, withLive, type LiveShot } from '../src/Video';
import { TRANSITION } from '../src/lib/timing';
import { ADV_EXTRA, ADV_LIVES, SR_EXTRA, SR_LIVES } from '../src/config';

const out: Record<string, unknown> = {};
for (const [id, n, extra, lives] of [['ServiceReceipt', sr, SR_EXTRA, SR_LIVES], ['Advocate', adv, ADV_EXTRA, ADV_LIVES]] as const) {
  const t = sceneTimings(n as Narration, withLive(extra, lives));
  out[id] = {
    seconds: t.total / 30,
    scenes: t.scenes.map((s) => {
      const shot = (lives as Record<string, LiveShot>)[s.id];
      const clipStart = shot ? (s.start + s.frames - liveFrames(shot) - TRANSITION) / 30 : null;
      return { id: s.id, start: s.start / 30, end: (s.start + s.frames) / 30, live: !!shot, clipStart, clipEnd: shot ? clipStart! + liveFrames(shot) / 30 : null, lines: s.lines.map((l, i) => ({ i, start: (s.start + l.from) / 30, end: (s.start + l.from + l.frames) / 30, cap: l.cap })) };
    }),
  };
}
console.log(JSON.stringify(out));
