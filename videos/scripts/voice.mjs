// Generates the narration with Kokoro (voice from narration/<id>.json, af_heart by default): one WAV per caption
// line under public/voice/<id>/, plus src/generated/<id>.json with each line's duration, so scenes and captions
// are timed to the real audio. Lines whose text and voice did not change are reused.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { KokoroTTS } from 'kokoro-js';

const ids = process.argv.slice(2).length ? process.argv.slice(2) : ['sr', 'adv'];
const tts = await KokoroTTS.from_pretrained('onnx-community/Kokoro-82M-v1.0-ONNX', { dtype: 'fp32', device: 'cpu' });

for (const id of ids) {
  const script = JSON.parse(readFileSync(`narration/${id}.json`, 'utf8'));
  const dir = `public/voice/${id}`;
  mkdirSync(dir, { recursive: true });
  mkdirSync('src/generated', { recursive: true });
  const cachePath = `${dir}/cache.json`;
  const cache = existsSync(cachePath) ? JSON.parse(readFileSync(cachePath, 'utf8')) : {};
  const out = { id, voice: script.voice, scenes: [] };
  for (const scene of script.scenes) {
    const lines = [];
    for (const [i, line] of scene.lines.entries()) {
      const file = `voice/${id}/${scene.id}-${i + 1}.wav`;
      const hash = createHash('sha256').update(`${script.voice}|1.05|${line.say}`).digest('hex').slice(0, 16);
      let seconds = cache[file]?.hash === hash && existsSync(`public/${file}`) ? cache[file].seconds : null;
      if (seconds === null) {
        const audio = await tts.generate(line.say, { voice: script.voice, speed: 1.05 });
        await audio.save(`public/${file}`);
        seconds = audio.audio.length / audio.sampling_rate;
        cache[file] = { hash, seconds };
        console.log(`${file} ${seconds.toFixed(2)}s`);
      }
      lines.push({ file, seconds, cap: line.cap, say: line.say });
    }
    out.scenes.push({ id: scene.id, lines });
  }
  writeFileSync(cachePath, JSON.stringify(cache, null, 2));
  writeFileSync(`src/generated/${id}.json`, JSON.stringify(out, null, 2));
  const total = out.scenes.flatMap((s) => s.lines).reduce((a, l) => a + l.seconds, 0);
  console.log(`${id}: ${out.scenes.length} scenes, ${total.toFixed(1)} s of speech`);
}
