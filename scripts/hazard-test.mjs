// Deterministic checks for the v4 hazards and lane-preserving corner arcs.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('/Users/mac/.hermes/hermes-agent/node_modules/playwright');
const exe = process.env.HOME + '/Library/Caches/ms-playwright/chromium-1208/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const browser = await chromium.launch({ headless: true, executablePath: exe, args: ['--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const failures = [];
page.on('pageerror', (e) => failures.push(e.message));
await page.goto('http://127.0.0.1:4173', { waitUntil: 'networkidle' });
await page.waitForTimeout(500);

async function arrangeAndWait(kind, swingMode) {
  await page.evaluate(() => window.__templeDash.startRun());
  const info = await page.evaluate(({ kind, swingMode }) => {
    const t = window.__templeDash, w = t.world, G = t.state;
    w.ensureAhead(0, 3000);
    const idx = w.entities.findIndex((e) => e.kind === 'obstacle' && e.type === kind);
    if (idx < 0) return { error: 'none' };
    const e = w.entities[idx];
    let si = -1;
    for (let j = 0; j < w.sections.length; j++) {
      const ss = w.sections[j];
      if (e.s >= ss.startS && e.s < ss.endS) { si = j; break; }
    }
    let lane = e.lanes[0];
    if (kind === 'swing') {
      const tCross = (e.s - (e.s - 0.02)) / Math.max(G.speed, 1);
      const ang = e.swing.amp * Math.sin(e.swing.freq * (t.time + tCross) + e.swing.phase);
      const sl = (Math.sin(ang) * e.swing.L) / 2.1;
      if (swingMode === 'hit') lane = Math.max(-1, Math.min(1, Math.round(sl)));
      else {
        lane = sl < 0 ? 1 : -1;
        // if the swing is near the opposite extreme, the nearest far lane is fine
        if (Math.abs(lane - sl) < 0.9) lane = -lane;
      }
    }
    Object.assign(G, {
      secIndex: si, s: e.s - 0.02, targetLane: lane, laneValue: lane,
      y: 0, vy: 0, grounded: true, slideT: 0, slideQueued: false,
      nextEntity: idx, shieldT: 0, magnetT: 0, invuln: 0,
    });
    return { s: e.s, lane, lanes: e.lanes, secIndex: si };
  }, { kind, swingMode });
  if (info.error) return info;
  await page.waitForFunction((s) => {
    const t = window.__templeDash;
    return t.mode !== 'playing' || t.state.s > s + 0.5;
  }, info.s, { timeout: 5000 }).catch(() => {});
  const after = await page.evaluate(() => ({ mode: window.__templeDash.mode, death: window.__templeDash.state.deathReason }));
  return { ...info, ...after };
}

const spikeHit = await arrangeAndWait('spikes');
console.log('spikes (stand in lane, no jump):', JSON.stringify(spikeHit));
const swingHit = await arrangeAndWait('swing', 'hit');
console.log('swing (stand in mace lane):', JSON.stringify(swingHit));
const swingSafe = await arrangeAndWait('swing', 'safe');
console.log('swing (sidestep):', JSON.stringify(swingSafe));

// lane continuity / preservation across a bend
const laneCheck = await page.evaluate(() => {
  const t = window.__templeDash, w = t.world;
  let worstStep = 0;
  let worstLaneShift = 0;
  for (const sec of w.sections.slice(0, -1)) {
    if (sec.turn === 0) continue;
    const H = 3.45, sB = sec.endS;
    for (const lane of [-1, 0, 1]) {
      let prev = null;
      for (let s = sB - H - 1; s <= sB + H + 1; s += 0.05) {
        const p = w.lanePointAt(s, lane, t.camera.position.clone());
        if (prev) worstStep = Math.max(worstStep, Math.hypot(p.x - prev.x, p.z - prev.z));
        prev = p.clone();
      }
      // after the bend the lane offset from the new centre line must be the same
      const post = w.pointAt(sB + H + 1, t.camera.position.clone());
      const laneP = w.lanePointAt(sB + H + 1, lane, t.camera.position.clone());
      const nsec = w.sectionAt(sB + H + 1);
      const off = (laneP.x - post.x) * nsec.right.x + (laneP.z - post.z) * nsec.right.z;
      worstLaneShift = Math.max(worstLaneShift, Math.abs(off - lane * 2.1));
    }
  }
  return { worstStep: +worstStep.toFixed(3), worstLaneShift: +worstLaneShift.toFixed(3), sections: w.sections.length };
});
console.log('lane arc:', JSON.stringify(laneCheck));

// actual in-game run: stay in the left lane through a bend, lane must survive
await page.evaluate(() => window.__templeDash.startRun());
const laneStart = await page.evaluate(() => {
  const t = window.__templeDash, w = t.world, G = t.state;
  const sec = w.sections[0];
  const sB = sec.endS;
  window.__laneBoundary = sB;
  Object.assign(G, {
    secIndex: 0, s: sB - 3.45 - 8, targetLane: -1, laneValue: -1,
    y: 0, vy: 0, grounded: true, slideT: 0, slideQueued: false,
    nextEntity: w.entities.findIndex((e) => e.s > sB + 3.45 + 6),
    shieldT: 0, magnetT: 0, invuln: 0,
  });
  return { sB, s: G.s };
});
await page.waitForFunction(() => window.__templeDash.state.s > window.__laneBoundary + 3.45 + 3, { timeout: 8000 });
const laneAfter = await page.evaluate(() => {
  const t = window.__templeDash, w = t.world, G = t.state;
  const sec = w.sections[G.secIndex];
  const p = w.lanePointAt(G.s, G.laneValue, t.camera.position.clone());
  const c = w.pointAt(G.s, t.camera.position.clone());
  const off = ((p.x - c.x) * sec.right.x + (p.z - c.z) * sec.right.z) / 2.1;
  return { mode: t.mode, targetLane: G.targetLane, laneValue: +G.laneValue.toFixed(2), lateralLanes: +off.toFixed(2), s: Math.round(G.s) };
});
console.log('lane through a bend:', JSON.stringify({ start: laneStart, after: laneAfter }));

const ok =
  spikeHit.mode !== 'playing' &&
  swingHit.mode !== 'playing' &&
  swingSafe.mode === 'playing' &&
  laneCheck.worstStep < 0.09 &&
  laneCheck.worstLaneShift < 0.01 &&
  laneAfter.mode === 'playing' &&
  laneAfter.targetLane === -1 &&
  Math.abs(laneAfter.laneValue + 1) < 0.05 &&
  Math.abs(laneAfter.lateralLanes + 1) < 0.05;
console.log(ok ? 'PASS' : 'FAIL', failures.length ? failures.slice(0, 3) : '');
if (!ok) process.exitCode = 1;
await browser.close();
