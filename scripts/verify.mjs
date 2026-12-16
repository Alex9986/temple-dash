// Regression run after the collision/visual fixes.
// - autoplay for ~40s on the GPU-backed Chrome
// - every multi-lane "block" obstacle must draw one stump per blocked lane
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/Users/mac/.hermes/hermes-agent/node_modules/playwright');
const exe = process.env.HOME + '/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const failures = [];
page.on('pageerror', (e) => failures.push('pageerror: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error') failures.push('console error: ' + m.text()); });
await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
await page.waitForTimeout(500);

await page.evaluate(() => {
  window.__autoStats = { jumps: 0, slides: 0, laneChanges: 0 };
  window.__seenLens = new Set();
  const press = (code) => window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
  window.__autoFn = () => {
    const t = window.__templeDash;
    if (!t || t.mode !== 'playing') return;
    const G = t.state;
    const sec = t.world.sections[G.secIndex];
    if (!sec) return;
    window.__seenLens.add(sec.length);
    const ents = t.world.entities;
    for (let i = G.nextEntity; i < ents.length && ents[i].s < G.s + 45; i++) {
      const e = ents[i];
      if (e.collected || e.kind !== 'obstacle') continue;
      const dist = e.s - G.s;
      if (dist < 0) continue;
      if (e.type === 'swing') {
        // predict where the mace will be when we reach its s; sidestep if needed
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
});

await page.click('#startBtn');
const t0 = Date.now();
let lastLog = 0;
let badGeometry = 0;
let minLeadSeen = Infinity;
let distinctLengths = 0;
while (Date.now() - t0 < 40000) {
  await page.waitForTimeout(1000);
  const snap = await page.evaluate(() => {
    const t = window.__templeDash;
    const mult = t.world.entities.filter((e) => e.kind === 'obstacle' && e.type === 'block' && e.lanes.length > 1 && !e.collected);
    let bad = 0;
    for (const e of mult) {
      const xs = e.mesh.children.map((c) => Math.round((c.position.x / 2.1) * 100) / 100).sort((a, b) => a - b);
      const exp = [...e.lanes].sort((a, b) => a - b);
      if (JSON.stringify(xs) !== JSON.stringify(exp)) bad++;
    }
    let minLead = Infinity;
    for (const e of t.world.entities) {
      if (e.kind !== 'obstacle' || e.collected || e.s < t.state.s) continue;
      const sec = t.world.sections.find((sc) => e.s >= sc.startS && e.s < sc.endS);
      if (sec && sec.index > 0) minLead = Math.min(minLead, e.s - sec.startS);
    }
    return {
      mode: t.mode, s: Math.round(t.state.s), coins: t.state.coins,
      auto: { ...window.__autoStats }, multiBlockChecked: mult.length, bad,
      quality: t.qualityLevel, minLead: minLead === Infinity ? null : +minLead.toFixed(1),
      distinctLengths: window.__seenLens.size,
      lens: [...window.__seenLens].sort((a, b) => a - b),
    };
  });
  if (snap.bad) badGeometry += snap.bad;
  if (snap.minLead !== null) minLeadSeen = Math.min(minLeadSeen, snap.minLead);
  distinctLengths = Math.max(distinctLengths, snap.distinctLengths || 0);
  if (Date.now() - lastLog > 3500) {
    lastLog = Date.now();
    console.log('t+' + Math.round((Date.now() - t0) / 1000) + 's', JSON.stringify(snap));
  }
  if (snap.mode !== 'playing') break;
}
const end = await page.evaluate(() => ({ mode: window.__templeDash.mode, s: Math.round(window.__templeDash.state.s), death: window.__templeDash.state.deathReason, quality: window.__templeDash.qualityLevel }));
console.log('END', JSON.stringify(end));
console.log('badGeometry:', badGeometry, 'minLeadAfterCorner:', minLeadSeen, 'distinctLengths:', distinctLengths, 'failures:', failures.length ? failures.join('\n') : 'none');
if (end.mode !== 'playing' || badGeometry > 0 || minLeadSeen < 23 || distinctLengths < 5 || failures.length) process.exitCode = 1;
await browser.close();
