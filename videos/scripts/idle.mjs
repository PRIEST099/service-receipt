// Finds stretches where the picture does not change for more than a second ("idle"), and says which scene and
// sentence each one is in. The owner's rule: the screen never sits still for more than one second.
//
//   node scripts/idle.mjs ServiceReceipt                 render a low-res cut of the whole video, then check it
//   node scripts/idle.mjs Advocate --scene=gate          only that scene (fast while reworking one scene)
//   node scripts/idle.mjs ServiceReceipt --file=out/service-receipt.mp4   check an existing render instead
//
// Exit code 1 when any idle stretch is found. Options: --max=1.0 (seconds), --noise=-50 (dB; lower = stricter).
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(3).map((a) => a.replace(/^--/, '').split('=')));
const comp = process.argv[2];
if (!['ServiceReceipt', 'Advocate'].includes(comp)) throw new Error('usage: node scripts/idle.mjs ServiceReceipt|Advocate [--scene=id] [--file=path]');
const max = Number(args.max ?? 1.0);
const noise = Number(args.noise ?? -50);

const tsx = join(ROOT, '..', 'apps', 'advocate', 'node_modules', '.bin', 'tsx');
const timeline = JSON.parse(execFileSync(tsx, [join(ROOT, 'scripts', 'timeline.ts')], { cwd: ROOT, encoding: 'utf8' }))[comp];

let file = args.file;
let offset = 0;
if (!file) {
  mkdirSync(join(ROOT, 'out', 'check'), { recursive: true });
  file = join(ROOT, 'out', 'check', `${comp}${args.scene ? '-' + args.scene : ''}-low.mp4`);
  const extra = [];
  if (args.scene) {
    const s = timeline.scenes.find((x) => x.id === args.scene);
    if (!s) throw new Error(`no scene ${args.scene}; scenes: ${timeline.scenes.map((x) => x.id).join(', ')}`);
    const a = Math.round(s.start * 30), b = Math.round(s.end * 30) - 1;
    extra.push(`--frames=${a}-${b}`);
    offset = a / 30;
  }
  console.log(`rendering ${comp}${args.scene ? ` scene ${args.scene}` : ''} at low resolution…`);
  execFileSync('npx', ['remotion', 'render', 'src/index.ts', comp, file, '--scale=0.34', '--muted', '--log=error', ...extra], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
}

const err = execFileSync('sh', ['-c', `ffmpeg -hide_banner -i "${file}" -vf "scale=480:-2,freezedetect=n=${noise}dB:d=${max}" -an -f null - 2>&1 || true`], { encoding: 'utf8' });
const starts = [...err.matchAll(/freeze_start: ([\d.]+)/g)].map((m) => +m[1] + offset);
const durs = [...err.matchAll(/freeze_duration: ([\d.]+)/g)].map((m) => +m[1]);
const where = (t) => {
  const s = timeline.scenes.filter((x) => x.start <= t + 0.01).at(-1);
  if (!s) return '?';
  const l = s.lines.filter((x) => x.start <= t + 0.01).at(-1);
  const inLive = s.live && s.clipStart !== null && t >= s.clipStart - 0.05 ? ' [live clip]' : '';
  return `${s.id}${l ? ` · line ${l.i + 1}: "${l.cap.slice(0, 70)}${l.cap.length > 70 ? '…' : ''}"` : ' · before the first line'}${inLive}`;
};
const fmt = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const items = starts.map((t, i) => ({ t, d: durs[i] ?? +(timeline.seconds - t).toFixed(2) }));
for (const x of items) console.log(`IDLE ${fmt(x.t)}  ${x.d.toFixed(1)}s  ${where(x.t)}`);
const total = items.reduce((a, x) => a + x.d, 0);
const anim = items.filter((x) => !where(x.t).includes('[live clip]'));
console.log(`animation (scene) idle: ${anim.length}; live-clip idle: ${items.length - anim.length}`);
console.log(`${comp}${args.scene ? ` · ${args.scene}` : ''}: ${items.length} idle stretch(es) over ${max}s, ${total.toFixed(1)}s in all${items.length ? `, longest ${Math.max(...items.map((x) => x.d)).toFixed(1)}s` : ''}.`);
process.exitCode = items.length ? 1 : 0;
