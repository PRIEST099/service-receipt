// Records The Advocate judge path live on one-atlas-varf as one continuous screen recording with marks:
// public/rec/adv.mp4 + adv.json. Run: node record-adv.mjs  (the signed-in Chrome from start-chrome.sh must be open).
// Not recorded: Replay the demo. Recorded: CLM-1 to Decline proposed with Jira's status button → review (78/100) →
// clause diff → Jira refuses Declined → concede argument 1 → Jira refuses again → settle + customer letter;
// CLM-2 → 75/100 → three rebuttals → "A decline would be allowed" + independence check → Declined goes through;
// Rovo Search finds the case review Document.
import { open, record, click, show, reveal, pause, SITE } from './lib.mjs';

const ADMIN = `${SITE}/jira/settings/apps/2f229906-37a4-43bd-8f60-4980aec7405c/b8fd0a02-cc6b-4803-845b-8be122b58b19`;
const SHOT = process.env.SHOT_DIR || '/tmp';
const { ctx, page } = await open();
page.setDefaultTimeout(45000);
const btn = (name, scope = page) => scope.getByRole('button', { name, exact: true }).first();
const dialog = () => page.getByRole('dialog').last();
const STATUS = 'issue-field-status.ui.status-view.status-button.status-button';
let rec = null;

async function collapseSidebar() {
  const b = page.getByRole('button', { name: 'Collapse sidebar' });
  if (await b.count()) await b.first().click().catch(() => {});
}

/** Jira's own status button → the transition whose target is `to`. */
async function moveTo(to) {
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await pause(1000);
  await click(page, page.getByTestId(STATUS).first(), { after: 1100 });
  const item = page.getByRole('menuitem', { name: new RegExp(to) }).or(page.getByRole('option', { name: new RegExp(to) })).first();
  await click(page, item, { after: 600 });
}

/** Waits for Jira's refusal text, holds it on screen, then dismisses Jira's error. */
async function refused(re, label) {
  await page.getByText(re).first().waitFor({ timeout: 30000 });
  await pause(4500);
  await page.screenshot({ path: `${SHOT}/${label}.png` });
  const d = page.getByRole('dialog');
  if (await d.count()) {
    const c = d.last().getByRole('button', { name: /Cancel|Close|OK/ }).first();
    if (await c.count()) await click(page, c, { after: 600 });
    else await page.keyboard.press('Escape');
  }
  await pause(700);
}

/** Waits for the panel's review (the panel refreshes itself on Jira's change event); reloads once if it does not. */
async function reviewed(locator) {
  try {
    await reveal(page, locator, { wait: 2500 });
  } catch {
    await page.reload();
    await page.getByTestId(STATUS).first().waitFor({ timeout: 60000 });
    await pause(2500);
    await reveal(page, locator, { wait: 2500 });
  }
}

async function openCase(key) {
  await page.goto(`${SITE}/browse/${key}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await collapseSidebar();
  await page.getByTestId(STATUS).first().waitFor({ timeout: 60000 });
  await pause(2500);
  // Show the app's panel if this work item does not show it yet (its toolbar icon).
  const icon = page.getByRole('button', { name: /^(The Advocate|Case for the customer)$/ }).first();
  if ((await icon.count()) && !(await page.getByText('Case for the customer').count())) await click(page, icon, { after: 1200 });
}

/** Types visibly, slowly enough for the panel's controlled field; if a keystroke was still lost, sets the exact text. */
async function typeInto(box, text) {
  await box.click();
  await box.pressSequentially(text, { delay: 45 });
  await pause(300);
  if ((await box.inputValue()) !== text) await box.fill(text);
}

async function answer(kind, reason, evidence) {
  const b = page.getByRole('button', { name: kind, exact: true }).first(); // first open argument
  await show(b);
  await click(page, b, { after: 800 });
  const d = dialog();
  if (reason) await typeInto(d.getByRole('textbox').first(), reason);
  if (evidence) await typeInto(d.getByRole('textbox').nth(1), evidence);
  await pause(500);
  await click(page, btn(kind, d), { after: 900 });
  await d.waitFor({ state: 'detached', timeout: 30000 }).catch(() => {});
  await pause(1200);
}

try {
  // ---- Not recorded: put CLM-1 to CLM-3 back where setup left them.
  await page.goto(ADMIN, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await collapseSidebar();
  await page.getByRole('tab', { name: 'Terms' }).click();
  await btn('Replay the demo from the start').click({ timeout: 60000 });
  await page.getByText('The demo starts again').first().waitFor({ timeout: 120000 });
  await pause(130000); // the replay holds review triggers for two minutes; wait it out so the proposal is reviewed at once

  await openCase('CLM-1');
  rec = await record(ctx, page, 'adv');

  rec.mark('propose:start');
  await moveTo('Decline proposed');
  const score = page.getByText(/Overturn risk score: 78\/100/).first();
  await reviewed(score);
  await show(page.getByText(/^1\.$/).first(), 3500);
  rec.mark('propose:end');

  rec.mark('diff:start');
  await click(page, btn('View diff'), { after: 1200 });
  await dialog().getByText(/Clause 4\.7: cited E4 against agreed E3/).waitFor();
  await pause(5000);
  rec.mark('diff:end');
  await click(page, btn('Close', dialog()), { after: 800 });

  rec.mark('gate:start');
  await moveTo('Declined');
  await refused(/cannot go out yet|unanswered/, 'adv-gate');
  rec.mark('gate:end');

  rec.mark('concede:start');
  await answer('Concede', 'The customer agreed to edition E3, which has no clause 4.7.');
  await moveTo('Declined');
  await refused(/decisive argument conceded/, 'adv-gate2');
  rec.mark('concede:end');

  rec.mark('settle:start');
  const settle = btn("Settle in the customer's favour");
  await show(settle);
  await click(page, settle, { after: 1500 });
  const letter = page.getByText(/We have looked again at your claim CLM-1/).first();
  await letter.waitFor({ timeout: 60000 });
  await show(letter, 5000);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await pause(2500);
  rec.mark('settle:end');

  rec.mark('clm2:start');
  await openCase('CLM-2');
  await moveTo('Decline proposed');
  const s2 = page.getByText(/Overturn risk score: 75\/100/).first();
  await reviewed(s2);
  rec.mark('clm2:review');
  await answer('Rebut', 'The renewal schedule shows the customer moved to edition E4 in 2024.', 'RENEWAL-SCHEDULE-2024');
  await answer('Rebut', 'Those earlier cases turned on a different leak cause from this claim.');
  await answer('Rebut', 'Spoke to the customer; no vulnerability indicators were found on the call.');
  const allowed = page.getByText('A decline would be allowed').first();
  await allowed.waitFor({ timeout: 60000 });
  await show(allowed, 2500);
  const indep = page.getByText(/Not an independent review/).first();
  await indep.waitFor({ timeout: 60000 });
  await show(indep, 4000);
  rec.mark('clm2:independence');
  await moveTo('Declined');
  await page.getByTestId(STATUS).filter({ hasText: 'Declined' }).first().waitFor({ timeout: 60000 });
  await pause(4000);
  rec.mark('clm2:end');

  rec.mark('search:start');
  await page.goto(`${SITE}/jira/rovo-search?text=${encodeURIComponent('Case review CLM-1')}`, { waitUntil: 'domcontentloaded', timeout: 90000 });
  const doc = page.getByText(/^Case review: CLM-1$/).first();
  await doc.waitFor({ timeout: 60000 });
  await show(doc, 900);
  const box = await doc.boundingBox();
  if (box) await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 30 });
  await pause(5000);
  rec.mark('search:end');

  await rec.stop();
  console.log('DONE');
} catch (e) {
  console.error('FAILED:', e.message.split('\n')[0]);
  await page.screenshot({ path: `${SHOT}/adv-fail.png` }).catch(() => {});
  if (rec) await rec.stop().catch(() => {});
  process.exitCode = 1;
} finally {
  await ctx.close();
}
