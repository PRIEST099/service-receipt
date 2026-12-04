// Records the Service Receipt judge path live on one-atlas-varf, as one continuous screen recording with marks:
// public/rec/sr.mp4 + sr.json. Run: node record-sr.mjs  (the signed-in Chrome from start-chrome.sh must be open).
// It first replays the demo (not recorded), then records: vendor submits → match → release → line 17 → close bugs →
// Jira's own refusal of the short-pay → answer October → Fair-Pay + Teamwork Graph on line 9 → vendor contests
// line 30 → short-pay, release, close → Rovo Search finds the receipt Document.
import { open, record, click, show, reveal, pause, SITE } from './lib.mjs';

const ADMIN = `${SITE}/jira/settings/apps/5b867793-6c39-43a6-9e52-25c929e62b3a/f578a677-86f1-4d56-95d8-8bf8e4906eec`;
const SHOT = process.env.SHOT_DIR || '/tmp';
const { ctx, page } = await open();
page.setDefaultTimeout(45000);
const btn = (name) => page.getByRole('button', { name, exact: true }).first();
const text = (t) => page.getByText(t).first();
const row = (n) => page.locator('tr').filter({ has: page.locator('td:first-child', { hasText: new RegExp(`^${n}$`) }) }).first();
let rec = null;

async function collapseSidebar() {
  const b = page.getByRole('button', { name: 'Collapse sidebar' });
  if (await b.count()) await b.first().click().catch(() => {});
}

try {
  // ---- Not recorded: put the demo back at the start.
  await page.goto(ADMIN, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await btn('Vendor submits the November invoice').or(btn('Show the demo invoice')).waitFor();
  await collapseSidebar();
  if (await btn('Replay the demo from the start').count()) {
    await btn('Replay the demo from the start').click();
    await text('The demo is back at the start').waitFor({ timeout: 120000 });
  }
  await page.reload();
  await btn('Vendor submits the November invoice').waitFor();
  await pause(1500);

  // ---- Recorded from here.
  rec = await record(ctx, page, 'sr');
  rec.mark('submit:start');
  await show(btn('Vendor submits the November invoice'));
  await click(page, btn('Vendor submits the November invoice'));
  const created = page.getByText(/Request SRVI-\d+ created/).first();
  await created.waitFor({ timeout: 120000 });
  const key = (await created.innerText()).match(/SRVI-\d+/)[0];
  await pause(2500);
  rec.mark('submit:end');
  console.log('request', key);

  rec.mark('match:start');
  await page.goto(`${SITE}/browse/${key}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await collapseSidebar();
  await pause(2500);
  // A new request shows the app once its icon in the request's toolbar is pressed, as a judge would.
  await click(page, page.getByRole('button', { name: 'Service Receipt', exact: true }).first(), { after: 1200 });
  const header = page.getByText(/^Invoice BL-20261203$/).first();
  await reveal(page, header, { wait: 800 });
  // Let the viewer see the match progress, then the result.
  await page.getByText(/Release undisputed/).first().waitFor({ timeout: 180000 });
  await show(page.getByText('Disputed', { exact: true }).first(), 2500);
  rec.mark('match:end');

  rec.mark('release:start');
  await show(btn('Release undisputed'));
  await click(page, btn('Release undisputed'));
  await page.getByText(/Released \$77,280\.00/).first().waitFor({ timeout: 60000 });
  await pause(2800);
  rec.mark('release:end');

  rec.mark('line17:start');
  await show(row(17), 900);
  await click(page, row(17).getByRole('button', { name: 'Details' }));
  await page.getByRole('dialog').getByText(/BL-20261118/).first().waitFor();
  await pause(4000);
  rec.mark('line17:end');
  await click(page, page.getByRole('dialog').getByRole('button', { name: 'Close' }).first(), { after: 700 });

  rec.mark('bugs:start');
  await show(btn('Close three critical bugs'));
  await click(page, btn('Close three critical bugs'));
  await page.getByText(/became payable/).first().waitFor({ timeout: 150000 });
  await show(page.getByText('Disputed', { exact: true }).first(), 2800);
  rec.mark('bugs:end');

  // Jira's own status menu: the workflow validator refuses the short-pay.
  rec.mark('gate:start');
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await pause(1200);
  const status = page.getByTestId('issue-field-status.ui.status-view.status-button.status-button').first();
  await click(page, status, { after: 1200 });
  await click(page, page.getByRole('menuitem', { name: /Short-pay approved/ }).or(page.getByRole('option', { name: /Short-pay approved/ })).first(), { after: 500 });
  const refusal = page.getByText(/owe|answer/i).filter({ hasText: /BL-20261118|earlier invoice|still owe/i }).first();
  await refusal.waitFor({ timeout: 30000 });
  await pause(4500);
  await page.screenshot({ path: `${SHOT}/sr-gate.png` });
  rec.mark('gate:end');
  // Dismiss Jira's error (dialog or flag).
  const dlg = page.getByRole('dialog');
  if (await dlg.count()) {
    const closeBtn = dlg.getByRole('button', { name: /Cancel|Close|OK/ }).first();
    if (await closeBtn.count()) await click(page, closeBtn, { after: 600 });
    else await page.keyboard.press('Escape');
  }
  await pause(800);

  rec.mark('answer:start');
  const uphold = btn('Uphold');
  await show(uphold);
  await click(page, uphold);
  await page.getByText(/Answered BL-20261118 line \d+: upheld/).first().waitFor({ timeout: 60000 });
  await pause(2500);
  rec.mark('answer:end');

  rec.mark('fairpay:start');
  await show(row(9), 900);
  await click(page, row(9).getByRole('button', { name: 'Details' }));
  const look = page.getByRole('dialog').getByRole('button', { name: /Look around .* in the Teamwork Graph/ }).first();
  await look.waitFor();
  await show(look, 900);
  await pause(1500);
  await click(page, look);
  await page.getByRole('dialog').getByText(/Teamwork Graph found|Named in a comment|names Leo/).first().waitFor({ timeout: 60000 });
  await show(page.getByRole('dialog').getByText(/names Leo|Named in a comment/).first(), 4500);
  rec.mark('fairpay:graph');
  await click(page, page.getByRole('dialog').getByRole('button', { name: 'Concede: pay this line' }));
  await page.getByText(/Line conceded/).first().waitFor({ timeout: 60000 });
  await pause(2200);
  rec.mark('fairpay:end');

  rec.mark('contest:start');
  await show(row(30), 900);
  await click(page, row(30).getByRole('button', { name: 'Details' }));
  await click(page, page.getByRole('dialog').getByRole('button', { name: 'Vendor contests (demo)' }));
  await page.getByText(/The vendor contested the line/).first().waitFor({ timeout: 60000 });
  await pause(1500);
  await show(row(30), 900);
  await click(page, row(30).getByRole('button', { name: 'Details' }));
  await click(page, page.getByRole('dialog').getByRole('button', { name: 'Uphold: the vendor is right' }));
  await page.getByText(/Contest upheld/).first().waitFor({ timeout: 60000 });
  await pause(2200);
  rec.mark('contest:end');

  rec.mark('close:start');
  await show(btn('Approve short-pay'));
  await click(page, btn('Approve short-pay'));
  await page.getByText(/Short-pay applied/).first().waitFor({ timeout: 60000 });
  await pause(1800);
  await show(btn('Release undisputed'));
  await click(page, btn('Release undisputed'));
  await page.getByText(/Released \$4,320\.00/).first().waitFor({ timeout: 60000 });
  await pause(1800);
  await show(btn('Close invoice'));
  await click(page, btn('Close invoice'));
  await page.getByText('Invoice closed.').first().waitFor({ timeout: 60000 });
  await pause(1500);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await pause(3500);
  rec.mark('close:end');

  // Rovo Search finds the receipt the connector wrote to the Teamwork Graph.
  rec.mark('search:start');
  await page.goto(`${SITE}/jira/rovo-search?text=${encodeURIComponent('Receipt invoice BL-20261203')}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const doc = page.getByText(/^Receipt: invoice BL-20261203/).first();
  await doc.waitFor({ timeout: 60000 });
  await show(doc, 900);
  await page.mouse.move(400, 300, { steps: 10 });
  const box = await doc.boundingBox();
  if (box) await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 30 });
  await pause(5000);
  rec.mark('search:end');

  await rec.stop();
  console.log('DONE', key);
} catch (e) {
  console.error('FAILED:', e.message.split('\n')[0]);
  await page.screenshot({ path: `${SHOT}/sr-fail.png` }).catch(() => {});
  if (rec) await rec.stop().catch(() => {});
  process.exitCode = 1;
} finally {
  await ctx.close();
}
