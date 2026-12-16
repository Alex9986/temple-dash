import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('/Users/mac/.hermes/hermes-agent/node_modules/playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const out = (n) => path.join(here, '..', 'screenshots', n);
const exe = process.env.HOME + '/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on('pageerror', (e) => console.log('pageerror:', e.message));
await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
await page.waitForTimeout(500);
await page.click('#startBtn');

for (const type of ['swing', 'spikes']) {
  await page.evaluate((type) => {
    const t = window.__templeDash, w = t.world, G = t.state;
    t.startRun();
    w.ensureAhead(0, 2200);
    let idx = -1;
    for (let i = 0; i < w.entities.length; i++) {
      const e = w.entities[i];
      if (e.kind === 'obstacle' && e.type === type && e.s > 300 && e.s < 1800) { idx = i; break; }
    }
    const e = w.entities[idx];
    let si = -1;
    for (let j = 0; j < w.sections.length; j++) {
      const ss = w.sections[j];
      if (e.s >= ss.startS && e.s < ss.endS) { si = j; break; }
    }
    const lead = type === 'swing' ? 26 : 30;
    Object.assign(G, {
      secIndex: si, s: e.s - lead, targetLane: 0, laneValue: 0,
      y: 0, vy: 0, grounded: true, slideT: 0, slideQueued: false,
      nextEntity: idx, shieldT: 0, magnetT: 0, invuln: 0,
    });
    window.__shotTarget = { type, s: e.s };
  }, type);
  await page.waitForTimeout(650);
  await page.evaluate(() => {
    window.__templeDash.togglePause();
    document.getElementById('pauseScreen').classList.add('hidden');
  });
  const snap = await page.evaluate(() => ({ type: window.__shotTarget.type, mode: __templeDash.mode, s: Math.round(__templeDash.state.s), target: Math.round(window.__shotTarget.s), remain: Math.round(window.__shotTarget.s - __templeDash.state.s) }));
  console.log('capture', JSON.stringify(snap));
  await page.screenshot({ path: out(type + '.png') });
  await page.evaluate(() => __templeDash.togglePause());
  await page.waitForTimeout(100);
}
await browser.close();
