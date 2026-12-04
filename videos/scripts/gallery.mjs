// Renders every Devpost gallery image (src/Gallery.tsx) to out/gallery/<app>-NN.png.
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { bundle } from '@remotion/bundler';
import { renderStill, selectComposition } from '@remotion/renderer';

const serveUrl = await bundle({ entryPoint: path.resolve('src/index.ts') });
mkdirSync('out/gallery', { recursive: true });
const { GALLERY } = await import(path.resolve('src/Gallery.tsx')).catch(() => ({ GALLERY: null }));
const count = GALLERY ? GALLERY.length : Number(process.argv[2] ?? 18);
const n = { sr: 0, adv: 0 };
for (let i = 0; i < count; i++) {
  const composition = await selectComposition({ serveUrl, id: 'Gallery', inputProps: { i }, chromeMode: 'chrome-for-testing' });
  const app = GALLERY ? GALLERY[i].app : i < 10 ? 'sr' : 'adv';
  n[app] += 1;
  const output = `out/gallery/${app}-${String(n[app]).padStart(2, '0')}.png`;
  await renderStill({ serveUrl, composition, inputProps: { i }, output, chromeMode: 'chrome-for-testing' });
  console.log(output);
}
