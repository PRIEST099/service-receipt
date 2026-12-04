// Records The Advocate's Rovo agent checking a decline letter on CLM-1 (action check-letter): public/rec/adv-rovo.mp4.
import { open, record, click, pause, SITE } from './lib.mjs';

const SHOT = process.env.SHOT_DIR || '/tmp';
const QUESTION = 'Check this decline letter for CLM-1: "We are unable to pay your claim because of clause 4.7 of your policy: We do not cover loss or damage caused by gradual leakage: water that has escaped slowly or repeatedly over a period of weeks or months."';
const { ctx, page } = await open();
page.setDefaultTimeout(45000);
try {
  await page.goto(`${SITE}/browse/CLM-1`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const collapse = page.getByRole('button', { name: 'Collapse sidebar' });
  await pause(6000);
  if (await collapse.count()) await collapse.first().click().catch(() => {});
  await pause(1500);
  const rec = await record(ctx, page, 'adv-rovo');
  rec.mark('start');
  await click(page, page.getByRole('button', { name: /Ask Rovo/ }).first(), { after: 3500 });
  // Pick The Advocate agent.
  await click(page, page.getByRole('button', { name: /Change agent/ }).first(), { after: 1200 });
  await click(page, page.getByPlaceholder('Search agents'), { after: 300 });
  await page.keyboard.insertText('Advocate');
  await pause(2000);
  await page.screenshot({ path: `${SHOT}/adv-rovo-search.png` });
  // The result row has no menu role; take the "The Advocate" text that sits between the search box and "Browse agents".
  const sb = await page.getByPlaceholder('Search agents').boundingBox();
  const br = await page.getByText('Browse agents').first().boundingBox();
  const all = page.getByText('The Advocate', { exact: true });
  let idx = -1;
  for (let i = 0; i < await all.count(); i++) {
    const bb = await all.nth(i).boundingBox();
    if (bb && bb.y > sb.y + sb.height && bb.y < br.y && bb.x > sb.x - 20) { idx = i; break; }
  }
  if (idx < 0) throw new Error('agent result not found');
  const pick = all.nth(idx);
  await click(page, pick, { after: 2500 });
  rec.mark('agent');
  const input = page.locator('[contenteditable="true"]').last();
  await click(page, input, { after: 400 });
  await page.keyboard.insertText(QUESTION);
  await pause(1200);
  await page.keyboard.press('Enter');
  rec.mark('asked');
  // Wait for the agent's answer that reports the quote check.
  const answer = page.getByText(/Decline allowed|until edition E4|not in the wording the customer agreed/i).last();
  await answer.waitFor({ timeout: 120000 });
  await pause(6000);
  rec.mark('answered');
  await page.screenshot({ path: `${SHOT}/adv-rovo-rec.png` });
  await rec.stop();
  console.log('DONE');
} catch (e) {
  console.error('FAILED:', e.message.split('\n')[0]);
  await page.screenshot({ path: `${SHOT}/adv-rovo-fail.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await ctx.close();
}
