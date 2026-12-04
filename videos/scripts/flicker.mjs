// Finds flicker: something that appears for one or two frames and vanishes again (frame A, B, A), which reads as a
// blink. Uses the low-res check render from scripts/idle.mjs (or --file=...).
//   node scripts/flicker.mjs ServiceReceipt            (uses out/check/ServiceReceipt-low.mp4)
//   node scripts/flicker.mjs Advocate --file=out/the-advocate.mp4
// A "blip" at frame t: frame t differs clearly from both t-1 and t+1 (or t+2), while t-1 and t+1 (or t+2) are
// nearly the same. Scene cuts and steady motion do not match this pattern.
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const comp = process.argv[2];
const args = Object.fromEntries(process.argv.slice(3).map((a) => a.replace(/^--/, '').split('=')));
const file = args.file ?? join(ROOT, 'out', 'check', `${comp}-low.mp4`);
const W = 128, H = 72, N = W * H;
const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-']);
const frames = [];
let buf = Buffer.alloc(0);
ff.stdout.on('data', (d) => {
  buf = Buffer.concat([buf, d]);
  while (buf.length >= N) { frames.push(buf.subarray(0, N)); buf = buf.subarray(N); }
});
await new Promise((r) => ff.on('close', r));
const diff = (a, b) => { let s = 0; for (let i = 0; i < N; i++) s += Math.abs(a[i] - b[i]); return s / N; };
const fmt = (f) => { const t = f / 30; return `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`; };
const blips = [];
for (let t = 1; t < frames.length - 2; t++) {
  const prev = frames[t - 1], cur = frames[t];
  for (const k of [1, 2]) {
    const next = frames[t + k];
    const a = diff(prev, cur), b = diff(cur, next), back = diff(prev, next);
    if (a > 2.5 && b > 2.5 && back < Math.min(a, b) * 0.3) { blips.push({ t, a, back, k }); break; }
  }
}
for (const x of blips) console.log(`BLIP ${fmt(x.t)} (frame ${x.t}) change ${x.a.toFixed(1)} vs back-to-normal ${x.back.toFixed(1)}, ${x.k} frame(s)`);
console.log(`${comp}: ${frames.length} frames, ${blips.length} flicker blip(s).`);
process.exitCode = blips.length ? 1 : 0;
