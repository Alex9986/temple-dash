// Deterministic check for the "swiped right but still hit the pillar" bug:
// for a two-lane block, the only free lane must be safe and a blocked lane must hit.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/Users/mac/.hermes/hermes-agent/node_modules/playwright');
const exe = process.env.HOME + '/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
page.on('pageerror', (e) => console.log('pageerror:', e.message));
await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
await page.waitForTimeout(600);

async function scenario(useFreeLane) {
  await page.evaluate(() => window.__templeDash.startRun());
  await page.waitForTimeout(100);
  const prep = await page.evaluate((useFree) => {
    const t = window.__templeDash, G = t.state, w = t.world;
    if (t.mode !== 'playing') return { error: 'not playing ' + t.mode };
    t.togglePause(); // freeze while arranging the test
    w.ensureAhead(0, 4000); // make sure a rare two-lane block exists in this seed
    const ents = w.entities;
    let idx = -1;
    for (let i = 0; i < ents.length; i++) {
      const e = ents[i];
      if (e.kind === 'obstacle' && e.type === 'block' && e.lanes.length === 2 && !e.collected) { idx = i; break; }
    }
    if (idx < 0) return { error: 'no 2-lane block found' };
    const e = ents[idx];
    const free = [-1, 0, 1].find((l) => !e.lanes.includes(l));
    const pick = useFree ? free : e.lanes[0];
    const si = w.sections.findIndex((sec) => e.s >= sec.startS && e.s < sec.endS);
    Object.assign(G, {
      secIndex: si, s: e.s - 0.9, targetLane: pick, laneValue: pick,
      y: 0, vy: 0, grounded: true, slideT: 0, nextEntity: idx,
    });
    window.__testTargetS = e.s;
    t.togglePause();
    return { idx, lanes: e.lanes, free, pick, s: e.s, secIndex: si, mode: t.mode };
  }, useFreeLane);
  if (prep.error) return prep;
  const after = await page.evaluate(() => new Promise((res) => {
    let frames = 0;
    const tick = () => {
      const t = window.__templeDash;
      if (t.mode !== 'playing' || t.state.s >= window.__testTargetS + 0.05 || ++frames > 240) return res({ mode: t.mode, s: t.state.s, target: window.__testTargetS, frames });
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }));
  return { ...prep, after };
}

const freeTest = await scenario(true);
console.log('FREE LANE ->', JSON.stringify(freeTest));
const blockedTest = await scenario(false);
console.log('BLOCKED LANE ->', JSON.stringify(blockedTest));
const ok =
  freeTest.after?.mode === 'playing' &&
  (blockedTest.after?.mode === 'dying' || blockedTest.after?.mode === 'gameover') &&
  blockedTest.lanes?.length === 2 && blockedTest.pick === blockedTest.lanes[0];
console.log(ok ? 'PASS' : 'FAIL');
if (!ok) process.exitCode = 1;
await browser.close();
