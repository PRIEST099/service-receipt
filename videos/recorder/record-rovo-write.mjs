// Records The Advocate's one write through Rovo (action answer-argument): on CLM-1, the handler asks the agent to rebut
// argument 3 with their own reason, confirms, and the panel shows the argument answered. public/rec/adv-rovo-write.mp4.
// Not recorded: Replay the demo, then CLM-1 to Decline proposed (reviewed at 78/100). Run: node record-rovo-write.mjs
// Set SKIP_SETUP=1 to reuse a CLM-1 that is already proposed and reviewed.
import { open, record, click, show, reveal, pause, SITE } from './lib.mjs';

const ADMIN = `${SITE}/jira/settings/apps/2f229906-37a4-43bd-8f60-4980aec7405c/b8fd0a02-cc6b-4803-845b-8be122b58b19`;
const SHOT = process.env.SHOT_DIR || '/tmp';
const STATUS = 'issue-field-status.ui.status-view.status-button.status-button';
const ASK = "Rebut argument 3 because the plumber's report is now on file: it says a pipe joint failed suddenly on 2 March, so the leak was not gradual. Evidence: report PR-2231.";
const { ctx, page } = await open();
page.setDefaultTimeout(45000);
const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first();
const shot = (n) => page.screenshot({ path: `${SHOT}/${n}.png` }).catch(() => {});

async function collapseSidebar() {
  const b = page.getByRole('button', { name: 'Collapse sidebar' });
  if (await b.count()) await b.first().click().catch(() => {});
}
async function openCase(key) {
  await page.goto(`${SITE}/browse/${key}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await collapseSidebar();
  await page.getByTestId(STATUS).first().waitFor({ timeout: 60000 });
  await pause(2500);
  const icon = page.getByRole('button', { name: /^(The Advocate|Case for the customer)$/ }).first();
  if ((await icon.count()) && !(await page.getByText('Case for the customer').count())) await click(page, icon, { after: 1200 });
}
async function moveTo(to) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await pause(1000);
  await click(page, page.getByTestId(STATUS).first(), { after: 1100 });
  const item = page.getByRole('menuitem', { name: new RegExp(to) }).or(page.getByRole('option', { name: new RegExp(to) })).first();
  await click(page, item, { after: 600 });
}

let rec = null;
try {
  if (!process.env.SKIP_SETUP) {
    await page.goto(ADMIN, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await collapseSidebar();
    await page.getByRole('tab', { name: 'Terms' }).click();
    await btn('Replay the demo from the start').click({ timeout: 60000 });
    await page.getByText('The demo starts again').first().waitFor({ timeout: 120000 });
    console.log('replayed; waiting out the review hold');
    await pause(130000);
    await openCase('CLM-1');
    await moveTo('Decline proposed');
    await page.getByText(/Overturn risk score: 78\/100/).first().waitFor({ timeout: 90000 });
    console.log('CLM-1 reviewed at 78');
  }
  await openCase('CLM-1');
  await reveal(page, page.getByText(/Overturn risk score/).first(), { wait: 1500 });
  rec = await record(ctx, page, 'adv-rovo-write');
  rec.mark('start');
  await click(page, page.getByRole('button', { name: /Ask Rovo/ }).first(), { after: 3000 });
  await click(page, page.getByRole('button', { name: /Change agent/ }).first(), { after: 1200 });
  await click(page, page.getByPlaceholder('Search agents'), { after: 300 });
  await page.keyboard.insertText('Advocate');
  await pause(2000);
  const sb = await page.getByPlaceholder('Search agents').boundingBox();
  const br = await page.getByText('Browse agents').first().boundingBox();
  const all = page.getByText('The Advocate', { exact: true });
  let idx = -1;
  for (let i = 0; i < (await all.count()); i++) {
    const bb = await all.nth(i).boundingBox();
    if (bb && bb.y > sb.y + sb.height && bb.y < br.y && bb.x > sb.x - 20) { idx = i; break; }
  }
  if (idx < 0) throw new Error('agent result not found');
  await click(page, all.nth(idx), { after: 2500 });
  rec.mark('agent');
  await click(page, page.locator('[contenteditable="true"]').last(), { after: 400 });
  await page.keyboard.insertText(ASK);
  await pause(1500);
  await page.keyboard.press('Enter');
  rec.mark('asked');
  // Rovo asks before running an UPDATE action: wait for its confirm control.
  const confirm = page.getByRole('button', { name: /^(Confirm|Yes|Approve|Allow|Run|Continue|Proceed)\b/i }).last();
  await confirm.waitFor({ timeout: 120000 });
  await pause(2500);
  await shot('adv-rovo-write-confirm');
  rec.mark('confirm');
  await click(page, confirm, { after: 1000 });
  const done = page.getByText(/rebutted|recorded/i).last();
  await done.waitFor({ timeout: 120000 });
  await pause(5000);
  rec.mark('answered');
  await shot('adv-rovo-write-answer');
  // Close Rovo and show the panel with argument 3 answered.
  const closeRovo = page.getByRole('button', { name: /^Close/ }).last();
  if (await closeRovo.count()) await click(page, closeRovo, { after: 1500 });
  const reb = page.getByText(/Rebutted/).first();
  try { await reveal(page, reb, { wait: 4000 }); } catch { await page.reload(); await page.getByTestId(STATUS).first().waitFor({ timeout: 60000 }); await pause(3000); await reveal(page, reb, { wait: 4000 }); }
  rec.mark('panel');
  await shot('adv-rovo-write-panel');
  await rec.stop();
  console.log('DONE');
} catch (e) {
  console.error('FAILED:', e.message.split('\n')[0]);
  await shot('adv-rovo-write-fail');
  if (rec) await rec.stop().catch(() => {});
  process.exitCode = 1;
} finally {
  await ctx.close();
}
