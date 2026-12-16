import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { chromium } = require('/Users/mac/.hermes/hermes-agent/node_modules/playwright');
const here = path.dirname(fileURLToPath(import.meta.url));
const out = (n) => path.join(here, '..', 'screenshots', n);
const exe = process.env.HOME + '/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--use-angle=metal'] });
const errors = [];
const attach = (p) => {
  p.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  p.on('console', (m) => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
};

const AUTOPILOT = () => {
  window.__autoStats = { jumps: 0, slides: 0, laneChanges: 0, frames: 0 };
  const press = (code) => window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
  window.__autoFn = () => {
    const t = window.__templeDash;
    if (!t || t.mode !== 'playing') return;
    const G = t.state;
    const sec = t.world.sections[G.secIndex];
    if (!sec) return;
    window.__autoStats.frames++;
    const ents = t.world.entities;
    for (let i = G.nextEntity; i < ents.length && ents[i].s < G.s + 45; i++) {
      const e = ents[i];
      if (e.collected || e.kind !== 'obstacle') continue;
      const dist = e.s - G.s;
      if (dist < 0) continue;
      if (e.type === 'swing') {
        const tCross = dist / Math.max(G.speed, 1);
        const ang = e.swing.amp * Math.sin(e.swing.freq * (t.time + tCross) + e.swing.phase);
        const swingLane = (Math.sin(ang) * e.swing.L) / 2.1;
        if (Math.abs(swingLane - G.targetLane) < 0.66) {
          let far = null;
          for (const l of [-1, 0, 1]) {
            if (far === null || Math.abs(l - swingLane) > Math.abs(far - swingLane)) far = l;
          }
          if (far !== null && far !== G.targetLane) {
            window.__autoStats.laneChanges++;
            press(far < G.targetLane ? 'ArrowLeft' : 'ArrowRight');
          }
        }
        break;
      }
      if (!e.lanes.some((l) => Math.abs(l - G.targetLane) < 0.56)) continue;
      if (e.type === 'low' || e.type === 'spikes') {
        if (dist < G.speed * 0.26 + 0.2 && G.grounded) { window.__autoStats.jumps++; press('ArrowUp'); }
      } else if (e.type === 'high') {
        if (dist < G.speed * 0.36 && G.slideT <= 0) { window.__autoStats.slides++; press('ArrowDown'); }
      } else if (dist < 16) {
        let best = null;
        for (const l of [-1, 0, 1]) {
          if (e.lanes.includes(l)) continue;
          if (best === null || Math.abs(l - G.targetLane) < Math.abs(best - G.targetLane)) best = l;
        }
        if (best !== null) { window.__autoStats.laneChanges++; press(best < G.targetLane ? 'ArrowLeft' : 'ArrowRight'); }
      }
      break;
    }
  };
  window.__auto = setInterval(window.__autoFn, 20);
};

// ---------------------------------------------------------------- desktop
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
attach(page);
await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
await page.waitForTimeout(1300);
await page.screenshot({ path: out('title.png') });
await page.click('#startBtn');
await page.evaluate(AUTOPILOT);

await page.waitForFunction(() => window.__templeDash.mode === 'playing' && window.__templeDash.state.s > 100, null, { timeout: 30000 });
await page.screenshot({ path: out('gameplay.png') });
console.log('gameplay captured at', await page.evaluate(() => Math.round(__templeDash.state.s)));

// corner capture: freeze just before an automatic bend
await page.waitForFunction(() => {
  const t = __templeDash;
  if (t.mode !== 'playing') return false;
  const sec = t.world.sections[t.state.secIndex];
  return sec.endS - t.state.s < 20;
}, null, { timeout: 30000 });
await page.evaluate(() => {
  __templeDash.togglePause();
  document.getElementById('pauseScreen').classList.add('hidden');
});
await page.screenshot({ path: out('corner.png') });
console.log('corner captured:', await page.evaluate(() => {
  const t = __templeDash; const sec = t.world.sections[t.state.secIndex];
  return { s: Math.round(t.state.s), remain: +(sec.endS - t.state.s).toFixed(1), turn: sec.turn, mode: t.mode };
}));
await page.evaluate(() => __templeDash.togglePause());

// shield portrait
await page.waitForFunction(() => __templeDash.mode === 'playing' && __templeDash.state.s > 260, null, { timeout: 30000 });
await page.evaluate(() => { __templeDash.state.shieldT = 12; });
await page.waitForTimeout(250);
await page.screenshot({ path: out('shield.png') });
console.log('shield captured at', await page.evaluate(() => Math.round(__templeDash.state.s)));

// deterministic game over (miss the next corner)
await page.evaluate(() => {
  clearInterval(window.__auto);
  const t = __templeDash, G = t.state, w = t.world;
  let i = -1;
  for (let k = 0; k < w.entities.length; k++) {
    const en = w.entities[k];
    if (en.kind === 'obstacle' && en.type !== 'swing' && !en.collected && en.s > G.s + 1) { i = k; break; }
  }
  const e = w.entities[i];
  const si = w.sections.findIndex((sec) => e.s >= sec.startS && e.s < sec.endS);
  Object.assign(G, {
    s: e.s - 1, secIndex: si,
    targetLane: e.lanes[0], laneValue: e.lanes[0],
    y: 0, vy: 0, grounded: true, slideT: 0, nextEntity: i,
    shieldT: 0, magnetT: 0, invuln: 0, slideQueued: false,
  });
});
await page.waitForTimeout(1500);
console.log('gameover state:', await page.evaluate(() => ({ mode: __templeDash.mode, reason: __templeDash.state.deathReason, shown: !document.getElementById('overScreen').classList.contains('hidden') })));
await page.screenshot({ path: out('gameover.png') });
await page.click('#retryBtn');
await page.waitForTimeout(220);
await page.keyboard.press('p');
await page.waitForTimeout(200);
await page.screenshot({ path: out('pause.png') });
await page.click('#pauseHomeBtn');
await page.waitForTimeout(250);
console.log('back at title:', await page.evaluate(() => __templeDash.mode));
await page.close();

// ---------------------------------------------------------------- mobile
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const mp = await ctx.newPage();
attach(mp);
await mp.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
await mp.waitForTimeout(1000);
await mp.screenshot({ path: out('mobile-title.png') });
await mp.tap('#startBtn');
await mp.evaluate(AUTOPILOT);
await mp.waitForFunction(() => __templeDash.mode === 'playing' && __templeDash.state.s > 80, null, { timeout: 30000 });
await mp.screenshot({ path: out('mobile-gameplay.png') });
console.log('mobile captured at', await mp.evaluate(() => Math.round(__templeDash.state.s)));
await ctx.close();

console.log('errors:', errors.length ? errors.join('\n') : 'none');
await browser.close();
