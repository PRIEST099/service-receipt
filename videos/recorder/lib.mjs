// Live screen recorder for the demo videos.
// It attaches to a plain Chrome window the owner signed in to (start-chrome.sh) and drives the real Jira Cloud site.
// Frames come from the browser's own screencast (CDP Page.startScreencast), so the recording is sharp and contains
// only the browser page, never the rest of the screen. A drawn cursor shows every move and click.
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const PROFILE = join(HERE, '.chrome'); // the signed-in Chrome profile: never commit or share this folder
export const OUT = resolve(HERE, '..', 'public', 'rec');
export const SITE = 'https://one-atlas-varf.atlassian.net';
export const VIEW = { width: 1280, height: 720 }; // shown at 1.5x, so the 1920x1080 video reads like a zoomed screen

const CURSOR = `(() => {
  if (window.top !== window || document.getElementById('__rec_cursor')) return;
  const add = () => {
    const c = document.createElement('div');
    c.id = '__rec_cursor';
    c.style.cssText = 'position:fixed;left:0;top:0;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;' +
      'background:rgba(255,255,255,0.35);border:3px solid #0C66E4;box-shadow:0 2px 8px rgba(0,0,0,.35);' +
      'z-index:2147483647;pointer-events:none;transition:transform .12s ease;transform:translate(-100px,-100px)';
    document.documentElement.appendChild(c);
    let x = -100, y = -100;
    addEventListener('mousemove', (e) => { x = e.clientX; y = e.clientY; c.style.transform = 'translate(' + x + 'px,' + y + 'px)'; }, true);
    addEventListener('mousedown', () => { c.style.transform = 'translate(' + x + 'px,' + y + 'px) scale(0.7)'; c.style.background = 'rgba(12,102,228,.45)'; }, true);
    addEventListener('mouseup', () => { c.style.transform = 'translate(' + x + 'px,' + y + 'px)'; c.style.background = 'rgba(255,255,255,.35)'; }, true);
  };
  if (document.documentElement) add(); else addEventListener('DOMContentLoaded', add);
  // Browser extensions in the recording profile (for example Grammarly) must not draw on the recorded page.
  try {
    const hide = document.createElement('style');
    hide.textContent = 'grammarly-extension, grammarly-desktop-integration, grammarly-mirror, grammarly-popups, #shadow-host-companion, [data-grammarly-shadow-root] { display: none !important; }';
    const put = () => (document.head || document.documentElement).appendChild(hide);
    if (document.head || document.documentElement) put(); else addEventListener('DOMContentLoaded', put);
  } catch {}
  const quiet = (root) => {
    for (const el of root.querySelectorAll ? root.querySelectorAll('textarea, input, [contenteditable]') : []) {
      el.setAttribute('data-gramm', 'false'); el.setAttribute('data-gramm_editor', 'false'); el.setAttribute('data-enable-grammarly', 'false');
    }
    for (const el of root.querySelectorAll ? root.querySelectorAll('*') : []) if (el.tagName.startsWith('GRAMMARLY')) el.remove();
  };
  if (document.documentElement) new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
    if (n.nodeType !== 1) return;
    if (n.tagName.startsWith('GRAMMARLY')) { n.remove(); return; }
    if (/^(TEXTAREA|INPUT)$/.test(n.tagName)) quiet(n.parentNode || n); else quiet(n);
  }))).observe(document.documentElement, { childList: true, subtree: true });
  // Hide extension widgets drawn on the page (Grammarly, other helpers) every 300 ms, whatever their own styles say.
  setInterval(() => {
    for (const el of document.querySelectorAll('grammarly-extension, grammarly-desktop-integration, grammarly-mirror, grammarly-popups, #shadow-host-companion, [data-grammarly-shadow-root]')) {
      el.style.setProperty('display', 'none', 'important');
      el.style.setProperty('visibility', 'hidden', 'important');
    }
  }, 300);
})();`;

/**
 * Privacy: the signed-in owner's display name shown as "Demo admin" (and each part of it as "Demo") in EVERY frame,
 * embedded chat frames and open shadow roots included. The name is read from Jira at run time by open() and passed in
 * memory only; it is never written to this project.
 */
function redactScript(name) {
  return `(() => {
  const name = ${JSON.stringify(name)};
  const parts = name.split(/\\s+/).filter((w) => w.length >= 3);
  if (!parts.length) return;
  const swap = (s) => parts.reduce((acc, w) => acc.split(w).join('Demo'), s.split(name).join('Demo admin'));
  const has = (s) => !!s && parts.some((w) => s.includes(w));
  const seen = new WeakSet();
  const rep = (n) => {
    if (!n) return;
    if (n.nodeType === 3) { if (has(n.nodeValue)) n.nodeValue = swap(n.nodeValue); return; }
    if (n.nodeType !== 1 && n.nodeType !== 11) return;
    if (n.nodeType === 1) {
      for (const a of ['aria-label', 'title', 'alt', 'placeholder']) { const v = n.getAttribute(a); if (has(v)) n.setAttribute(a, swap(v)); }
      if (n.shadowRoot && !seen.has(n.shadowRoot)) { seen.add(n.shadowRoot); watch(n.shadowRoot); }
    }
    for (const c of n.childNodes) rep(c);
  };
  const watch = (root) => {
    rep(root);
    new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'characterData') rep(m.target); else m.addedNodes.forEach(rep); } })
      .observe(root, { childList: true, subtree: true, characterData: true });
  };
  const start = () => watch(document.documentElement);
  if (document.documentElement) start(); else addEventListener('DOMContentLoaded', start);
  setInterval(() => rep(document.documentElement), 500);
})();`;
}

/** Scrolls an element to the middle of the view with the page's own smooth scroll, so the motion is recorded. */
export async function show(locator, wait = 1100) {
  await locator.evaluate((el) => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await pause(wait);
}

/**
 * Attaches to the plain Chrome window the owner signed in to (started by start-chrome.sh with
 * --remote-debugging-port=9333 and its own profile in .chrome). Google refuses sign-in in a browser Playwright
 * launches itself, so the recorder never launches one: it opens a new tab in that window, sets a 1280x720 view at
 * 1.5x, and closes only its own tab at the end.
 */
export async function open() {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
  const ctx = browser.contexts()[0];
  await ctx.addInitScript(CURSOR);
  const page = await ctx.newPage();
  // Read the owner's display name once (in memory only) and redact it in every frame from now on.
  await page.goto(`${SITE}/rest/api/3/myself`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  let displayName = '';
  try { displayName = JSON.parse(await page.locator('body').innerText()).displayName ?? ''; } catch {}
  if (!displayName) throw new Error('could not read the display name to redact; not recording');
  await ctx.addInitScript({ content: redactScript(displayName) });
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: VIEW.width, height: VIEW.height, deviceScaleFactor: 1.5, mobile: false });
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  await page.bringToFront();
  const handle = { close: async () => { await page.close().catch(() => {}); await browser.close().catch(() => {}); } };
  // browser.close() on a connectOverCDP browser only disconnects; the signed-in window stays open.
  return { ctx: Object.assign(Object.create(ctx), { close: handle.close, newCDPSession: (p) => ctx.newCDPSession(p) }), page };
}

/** True when the attached window holds an Atlassian session for the site (cookie names only, never values). */
export async function signedIn() {
  try {
    const browser = await chromium.connectOverCDP('http://127.0.0.1:9333');
    const names = (await browser.contexts()[0].cookies(SITE)).map((c) => c.name);
    await browser.close();
    return names.some((n) => /session\.token/.test(n));
  } catch {
    return false;
  }
}

/** Starts a screencast of `page`; returns { mark, stop }. stop() writes public/rec/<name>.mp4 and <name>.json (marks). */
export async function record(ctx, page, name) {
  const dir = join(HERE, '.frames', name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  mkdirSync(OUT, { recursive: true });
  const cdp = await ctx.newCDPSession(page);
  const frames = [];
  const t0 = Date.now() / 1000;
  cdp.on('Page.screencastFrame', async (f) => {
    const file = join(dir, `${String(frames.length).padStart(6, '0')}.jpg`);
    writeFileSync(file, Buffer.from(f.data, 'base64'));
    frames.push({ file, t: f.metadata.timestamp ?? Date.now() / 1000 });
    try { await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); } catch {}
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
  const marks = [];
  const mark = (label) => { marks.push({ label, t: +(Date.now() / 1000 - t0).toFixed(2) }); console.log(`  [${name}] ${marks.at(-1).t}s ${label}`); };
  const stop = async () => {
    await new Promise((r) => setTimeout(r, 800));
    await cdp.send('Page.stopScreencast').catch(() => {});
    const end = Date.now() / 1000;
    if (!frames.length) throw new Error('no frames captured');
    // ffconcat with real durations, then a constant 30 fps H.264 file at 1920x1080.
    const lines = ['ffconcat version 1.0'];
    frames.forEach((f, i) => {
      const next = i + 1 < frames.length ? frames[i + 1].t : end;
      lines.push(`file '${f.file}'`, `duration ${Math.max(0.001, next - f.t).toFixed(3)}`);
    });
    lines.push(`file '${frames.at(-1).file}'`);
    const list = join(dir, 'list.txt');
    writeFileSync(list, lines.join('\n'));
    const out = join(OUT, `${name}.mp4`);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
      '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:white,fps=30',
      '-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
    // Marks are relative to the first frame, so they line up with the file.
    const first = frames[0].t;
    writeFileSync(join(OUT, `${name}.json`), JSON.stringify({ name, seconds: +(end - first).toFixed(2), marks: marks.map((m) => ({ ...m, t: +(m.t - (first - t0)).toFixed(2) })) }, null, 2));
    rmSync(dir, { recursive: true, force: true });
    console.log(`  [${name}] wrote ${out} (${frames.length} frames, ${(end - first).toFixed(1)} s)`);
    return out;
  };
  return { mark, stop };
}

export const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Moves the drawn cursor smoothly onto a locator, pauses so viewers can follow, then clicks. */
export async function click(page, locator, { before = 500, after = 900 } = {}) {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  if (!box) throw new Error('element not visible');
  // Coordinates of an element inside an iframe are already page coordinates in Playwright's boundingBox.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 25 });
  await pause(before);
  await locator.click();
  await pause(after);
}

/** Smooth scroll of the main page (or a scrollable frame) so the recording shows the motion. */
export async function scrollBy(page, dy, steps = 20) {
  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, dy / steps);
    await pause(25);
  }
  await pause(400);
}

export function profileExists() {
  return existsSync(PROFILE);
}

/**
 * Smoothly scrolls the page down until `locator` is visible (Forge panels only load once they are in view), then
 * centres it. Gives up after `maxSteps` steps of `stepPx`.
 */
export async function reveal(page, locator, { stepPx = 380, maxSteps = 24, wait = 1500, timeout = 40000 } = {}) {
  for (let i = 0; i < maxSteps; i++) {
    if (await locator.isVisible().catch(() => false)) break;
    await page.evaluate((dy) => {
      const main = [...document.querySelectorAll('*')].find((el) => el.scrollHeight > el.clientHeight + 200 && /(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.clientHeight > innerHeight * 0.5);
      (main || document.scrollingElement).scrollBy({ top: dy, behavior: 'smooth' });
    }, stepPx);
    await pause(900);
  }
  await locator.waitFor({ timeout });
  await show(locator, wait);
}
