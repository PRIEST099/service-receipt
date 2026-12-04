// Renders review stills for several frames with one bundle: node scripts/stills.mjs <CompositionId> <frame> [<frame>...]
import path from 'node:path';
import { bundle } from '@remotion/bundler';
import { renderStill, selectComposition } from '@remotion/renderer';

const [id, ...frames] = process.argv.slice(2);
const serveUrl = await bundle({ entryPoint: path.resolve('src/index.ts') });
const composition = await selectComposition({ serveUrl, id, chromeMode: 'chrome-for-testing' });
for (const f of frames) {
  const output = `out/stills/${id}-${f}.png`;
  await renderStill({ serveUrl, composition, frame: Number(f), output, chromeMode: 'chrome-for-testing', scale: 0.5 });
  console.log(output);
}
