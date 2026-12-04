// Records the Teamwork Graph proof for each app as its own short clip: Rovo Search, the app's connector filter, and
// the Document the app wrote. public/rec/<app>-search.mp4 + .json.  Run: node record-search.mjs [sr|adv ...]
import { open, record, click, show, pause, SITE } from './lib.mjs';

const APPS = {
  sr: { q: 'Receipt invoice BL-20261203', connector: 'Service Receipt receipts', doc: /^Receipt: invoice BL-20261203/ },
  adv: { q: 'Case review CLM-1', connector: 'The Advocate case reviews', doc: /^Case review: CLM-1$/ },
};
const which = process.argv.slice(2).length ? process.argv.slice(2) : ['sr', 'adv'];
const SHOT = process.env.SHOT_DIR || '/tmp';
const { ctx, page } = await open();
page.setDefaultTimeout(45000);
try {
  for (const id of which) {
    const a = APPS[id];
    await page.goto(`${SITE}/jira/rovo-search?text=${encodeURIComponent(a.q)}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.getByText(/Search results/).first().waitFor({ timeout: 60000 });
    await pause(2500);
    const rec = await record(ctx, page, `${id}-search`);
    rec.mark('results');
    await pause(1200);
    const facet = page.getByText(a.connector, { exact: true }).first();
    await click(page, facet, { before: 700, after: 1500 });
    rec.mark('filter');
    const doc = page.getByText(a.doc).first();
    await doc.waitFor({ timeout: 60000 });
    await show(doc, 600);
    const box = await doc.boundingBox();
    if (box) await page.mouse.move(box.x + box.width * 0.6, box.y + box.height / 2, { steps: 30 });
    rec.mark('doc');
    await pause(5000);
    await page.screenshot({ path: `${SHOT}/${id}-search.png` });
    rec.mark('end');
    await rec.stop();
  }
  console.log('DONE');
} catch (e) {
  console.error('FAILED:', e.message.split('\n')[0]);
  await page.screenshot({ path: `${SHOT}/search-fail.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await ctx.close();
}
