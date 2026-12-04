// Extra live clips for The Advocate (Dec 4 evening): the decline-letter reader on CLM-1 and the Fair Outcomes page.
// public/rec/adv-letter.mp4 and public/rec/adv-outcomes.mp4 (+ .json marks). Run after Replay so CLM-1 is open.
//   node record-adv-extra.mjs [letter] [outcomes]
import { open, record, click, show, reveal, pause, SITE } from './lib.mjs';

const which = process.argv.slice(2).length ? process.argv.slice(2) : ['letter', 'outcomes'];
const SHOT = process.env.SHOT_DIR || '/tmp';
const OUTCOMES = `${SITE}/jira/servicedesk/projects/CLM/apps/2f229906-37a4-43bd-8f60-4980aec7405c/b8fd0a02-cc6b-4803-845b-8be122b58b19`;
const LETTER = `Dear Ms Rowe,

Thank you for your claim for water damage to your kitchen. We are sorry, but we are unable to pay it because the damage was caused by water leaking slowly over several weeks.

Your policy says, at clause 4.7: "We do not cover loss or damage caused by gradual leakage: water that has escaped slowly or repeatedly over a period of weeks or months".

Yours sincerely,
Claims team`;

const { ctx, page } = await open();
page.setDefaultTimeout(45000);
const collapse = async () => {
  const b = page.getByRole('button', { name: 'Collapse sidebar' });
  if (await b.count()) await b.first().click().catch(() => {});
};
try {
  if (which.includes('letter')) {
    await page.goto(`${SITE}/browse/CLM-1`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await collapse();
    await page.getByTestId('issue-field-status.ui.status-view.status-button.status-button').first().waitFor({ timeout: 60000 });
    await pause(2500);
    const box = page.getByRole('textbox', { name: /Decline letter/ }).or(page.locator('#letter')).first();
    await reveal(page, box, { wait: 800 });
    const rec = await record(ctx, page, 'adv-letter');
    rec.mark('start');
    await show(box, 900);
    await click(page, box, { after: 400 });
    await box.fill(LETTER);
    await pause(1600);
    rec.mark('pasted');
    await click(page, page.getByRole('button', { name: 'Read the letter' }).first(), { after: 600 });
    const finding = page.getByText(/in edition E4 but not in E3/).first();
    await finding.waitFor({ timeout: 60000 });
    await show(finding, 4000);
    rec.mark('finding');
    const use = page.getByRole('button', { name: /Use these facts/ }).first();
    await click(page, use, { after: 1200 });
    await show(page.getByRole('textbox', { name: /Clause cited/ }).or(page.locator('#clause')).first(), 3000);
    rec.mark('filled');
    await page.screenshot({ path: `${SHOT}/adv-letter.png` });
    await rec.stop();
  }
  if (which.includes('outcomes')) {
    await page.goto(OUTCOMES, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await collapse();
    await page.getByRole('tab', { name: 'Backtest' }).first().waitFor({ timeout: 90000 });
    await pause(2500);
    const rec = await record(ctx, page, 'adv-outcomes');
    rec.mark('outcomes');
    await pause(3500);
    await click(page, page.getByRole('tab', { name: 'Clauses' }).first(), { after: 3500 });
    rec.mark('clauses');
    await click(page, page.getByRole('tab', { name: 'Backtest' }).first(), { after: 1200 });
    await page.getByText(/overturned flagged/).first().waitFor({ timeout: 60000 });
    await pause(3500);
    rec.mark('backtest');
    await click(page, page.getByRole('tab', { name: 'Board pack' }).first(), { after: 3500 });
    rec.mark('boardpack');
    await page.screenshot({ path: `${SHOT}/adv-outcomes-rec.png` });
    await rec.stop();
  }
  console.log('DONE');
} catch (e) {
  console.error('FAILED:', e.message.split('\n')[0]);
  await page.screenshot({ path: `${SHOT}/adv-extra-fail.png` }).catch(() => {});
  process.exitCode = 1;
} finally {
  await ctx.close();
}
