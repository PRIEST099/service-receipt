// Debug helper: open a URL in the recording profile, wait, save a screenshot and print the visible buttons.
// node probe.mjs <url> [waitMs] [out.png]
import { open, pause } from './lib.mjs';

const [url, wait = '8000', out = '/tmp/probe.png'] = process.argv.slice(2);
const { ctx, page } = await open();
await page.goto(url);
await pause(+wait);
await page.screenshot({ path: out });
const buttons = await page.locator('button:visible').allInnerTexts();
console.log(JSON.stringify({ url: page.url(), title: await page.title(), buttons: buttons.map((b) => b.trim()).filter(Boolean).slice(0, 80) }, null, 1));
await ctx.close();
