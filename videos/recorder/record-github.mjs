// Records the public repo's proof of order for the sealed tests: the commit list (seal, then predictions, then score),
// then test 2's RESULTS.md. public/rec/adv-proof.mp4. Run: node record-github.mjs
import { open, record, pause } from './lib.mjs';

const REPO = 'https://github.com/PRIEST099/the-advocate';
const SHOT = process.env.SHOT_DIR || '/tmp';
const { ctx, page } = await open({ site: false });
page.setDefaultTimeout(45000);
const smooth = (y) => page.evaluate((v) => window.scrollTo({ top: v, behavior: 'smooth' }), y);
try {
  await page.goto(`${REPO}/commits/main`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await page.getByText(/Seal FOS test 2/).first().waitFor({ timeout: 60000 });
  await pause(1500);
  // Put the test-2 commits in view before recording.
  const y = await page.getByText(/Seal FOS test 2/).first().evaluate((el) => el.getBoundingClientRect().top + window.scrollY - 330);
  await page.evaluate((v) => window.scrollTo(0, v), y);
  await pause(800);
  const rec = await record(ctx, page, 'adv-proof');
  rec.mark('commits');
  await pause(2500);
  await smooth(y + 380);
  await pause(3500);
  rec.mark('results');
  await page.goto(`${REPO}/blob/main/apps/advocate/evaluation/fos2/RESULTS.md`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const table = page.getByRole('heading', { name: 'Results' }).first();
  await table.waitFor({ timeout: 60000 });
  await pause(1200);
  const ty = await table.evaluate((el) => el.getBoundingClientRect().top + window.scrollY - 120);
  await smooth(ty);
  await pause(4500);
  const both = page.getByRole('heading', { name: 'Both sealed tests together' }).first();
  const by = await both.evaluate((el) => el.getBoundingClientRect().top + window.scrollY - 120);
  await smooth(by);
  await pause(4500);
  rec.mark('end');
  await page.screenshot({ path: `${SHOT}/adv-proof.png` });
  await rec.stop();
  console.log('DONE');
} catch (e) {
  console.error('FAILED:', e.message.split('\n')[0]);
  await page.screenshot({ path: `${SHOT}/adv-proof-fail.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await ctx.close();
}
