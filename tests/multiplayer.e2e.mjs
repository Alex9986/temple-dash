// Two real Chrome pages play one LAN co-op round against the actual Node server.
// Run with: npm run test:e2e   (set CHROME_PATH to override Chrome discovery)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startLanServer } from '../server/lan-server.js';
import { COOP_DOWN_PENALTY, distanceAtElapsed } from '../src/config.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const outputDir = path.resolve(here, '../test-results');
await fsp.mkdir(outputDir, { recursive: true });

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter(Boolean);
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('找不到 Chrome/Edge，请用 CHROME_PATH 指向浏览器可执行文件');
  return found;
}

// Headless screenshots take almost a second each, so leave generous headroom.
const roundMs = 16_000;
const countdownMs = 2_500;
const server = await startLanServer({
  host: '0.0.0.0',
  port: 0,
  roundMs,
  countdownMs,
  tickMs: 15,
  broadcastMs: 40,
  logger: null,
});
const baseUrl = `http://127.0.0.1:${server.port}`;
// Playwright's default headless Chromium forces SwiftShader; with two WebGL
// pages that is far too slow for real-time gameplay. Use the installed
// browser's GPU by default. E2E_HEADLESS=1 is available for CI with a GPU.
const browser = await chromium.launch({
  headless: process.env.E2E_HEADLESS === '1',
  executablePath: findChrome(),
  args: [
    '--no-proxy-server',
    '--ignore-gpu-blocklist',
    '--window-size=1320,880',
    '--window-position=40,40',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
  ],
});

const problems = [];
const contexts = [];
async function makePlayer(label) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    deviceScaleFactor: 1,
  });
  contexts.push(context);
  const page = await context.newPage();
  page.on('pageerror', (error) => problems.push(`${label} pageerror: ${error.stack || error.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') problems.push(`${label} console.error: ${msg.text()}`);
  });
  return { label, page };
}

let primaryError = null;
let host;
let guest;
try {
  host = await makePlayer('host');
  guest = await makePlayer('guest');

  await host.page.goto(baseUrl, { waitUntil: 'commit', timeout: 60_000 });
  await host.page.waitForFunction(() => window.__templeDash?.mode === 'title', undefined, { timeout: 30_000 });
  await host.page.screenshot({ path: path.join(outputDir, '01-title.png') });

  await host.page.click('#coopBtn');
  await host.page.waitForFunction(() => window.__templeDash.mode === 'lobby', undefined, { timeout: 5_000 });
  await host.page.waitForFunction(
    () => document.querySelector('#lobbyConnectStatus').classList.contains('is-ready'),
    undefined,
    { timeout: 10_000 },
  );
  await host.page.fill('#playerName', '阿古');
  await host.page.click('#createRoomBtn');
  await host.page.waitForSelector('#lobbyRoom:not(.hidden)', { timeout: 5_000 });
  const code = (await host.page.textContent('#lobbyRoomCode')).trim();
  const invite = await host.page.inputValue('#inviteLink');
  assert.match(code, /^[A-Z]{4}$/);
  assert.ok(invite.includes(`?room=${code}`), `invite link should carry the room code: ${invite}`);
  assert.equal(await host.page.isDisabled('#startCoopBtn'), true, 'a lone host cannot start');
  console.log(`room ${code}; invite link ${invite}`);

  // Open the exact invitation URL as a second PC would.
  await guest.page.goto(invite, { waitUntil: 'commit', timeout: 60_000 });
  await guest.page.waitForFunction(() => window.__templeDash?.mode === 'lobby', undefined, { timeout: 30_000 });
  await guest.page.waitForFunction(
    () => document.querySelector('#lobbyConnectStatus').classList.contains('is-ready'),
    undefined,
    { timeout: 10_000 },
  );
  assert.equal(await guest.page.inputValue('#roomCodeInput'), code);
  assert.equal(await guest.page.isHidden('#createRoomBtn'), true, 'invite flow hides create-room');
  await guest.page.fill('#playerName', '小满');
  await guest.page.click('#joinRoomBtn');
  await guest.page.waitForSelector('#lobbyRoom:not(.hidden)', { timeout: 5_000 });
  await host.page.waitForFunction(
    () => document.querySelector('#lobbyPlayerCount').textContent === '2',
    undefined,
    { timeout: 5_000 },
  );
  assert.equal(await guest.page.isHidden('#startCoopBtn'), true, 'only the host sees Start');
  assert.equal(await host.page.isDisabled('#startCoopBtn'), false, 'host can start with two players');
  assert.deepEqual(
    await host.page.locator('#lobbyPlayers .lobby-player-name').allTextContents(),
    ['阿古', '小满'],
  );
  await host.page.screenshot({ path: path.join(outputDir, '02-lobby.png') });

  await host.page.click('#startCoopBtn');
  await Promise.all([
    host.page.waitForFunction(() => window.__templeDash.mode === 'countdown', undefined, { timeout: 4_000 }),
    guest.page.waitForFunction(() => window.__templeDash.mode === 'countdown', undefined, { timeout: 4_000 }),
  ]);
  // Random hazards would make input/screenshot timing flaky under CI load.
  // Give both pages debug i-frames while testing networking/rendering; the
  // guest's i-frames are explicitly cleared around the forced knockdown below.
  await Promise.all([
    host.page.evaluate(() => {
      window.__templeDash.state.invuln = 999;
    }),
    guest.page.evaluate(() => {
      window.__templeDash.state.invuln = 999;
    }),
  ]);
  await Promise.all([
    host.page.waitForFunction(() => window.__templeDash.mode === 'playing', undefined, { timeout: 10_000 }),
    guest.page.waitForFunction(() => window.__templeDash.mode === 'playing', undefined, { timeout: 10_000 }),
  ]);
  const playedAt = Date.now();

  // The round must keep running for everyone even if P is pressed.
  await host.page.keyboard.press('KeyP');
  await host.page.waitForTimeout(120);
  assert.equal(await host.page.evaluate(() => window.__templeDash.mode), 'playing');
  assert.equal(await host.page.isHidden('#pauseScreen'), true);

  // Jump first, then change lane while airborne: both inputs travel to the
  // other PC and drive the visible teammate before the first hazard arrives.
  await guest.page.keyboard.press('ArrowUp');
  await host.page.waitForFunction(
    () =>
      window.__templeDash.coop.room.players.find((p) => p.id !== window.__templeDash.coop.selfId).y > 0.35,
    undefined,
    { timeout: 2_500 },
  );
  assert.equal(await guest.page.evaluate(() => window.__templeDash.state.targetLane), -1, 'guest starts in the balanced left lane');
  await guest.page.keyboard.press('ArrowRight');
  await host.page.waitForFunction(
    () => {
      const remote = window.__templeDash.coop.remotes[0];
      return remote?.lane === 0 && remote?.offset > 0.5;
    },
    undefined,
    { timeout: 2_000 },
  );

  const hostCoop = await host.page.evaluate(() => window.__templeDash.coop);
  const guestCoop = await guest.page.evaluate(() => window.__templeDash.coop);
  assert.equal(hostCoop.room.status, 'racing');
  assert.equal(guestCoop.room.status, 'racing');
  assert.equal(hostCoop.roundSeed, guestCoop.roundSeed);
  assert.equal(hostCoop.room.seed, hostCoop.roundSeed);
  assert.equal(hostCoop.remotes.length, 1);
  assert.equal(guestCoop.remotes.length, 1);
  assert.equal(hostCoop.remotes[0].name, '小满');
  assert.equal(guestCoop.remotes[0].name, '阿古');
  assert.equal(hostCoop.remotes[0].color, 1);
  assert.equal(guestCoop.remotes[0].color, 0);
  assert.equal(hostCoop.remotes[0].connected, true);
  assert.equal(hostCoop.remotes[0].lane, 0, 'guest moved into the host lane');
  assert.ok(hostCoop.remotes[0].offset > 0.5, 'same-lane teammates get a visible lateral offset');
  assert.equal(hostCoop.visibleLabels, 1);
  assert.equal(guestCoop.visibleLabels, 1);
  assert.equal(hostCoop.remotes[0].labelStatus, '');
  assert.ok(hostCoop.elapsed > 0.5 && guestCoop.elapsed > 0.5, 'shared clock is running');
  assert.ok(Math.abs(hostCoop.elapsed - guestCoop.elapsed) < 0.25, 'clocks are in step');
  // The two snapshots are read a few milliseconds apart (and each lags a
  // 40ms broadcast), so exact floor(distance) equality is not meaningful.
  assert.ok(Math.abs(hostCoop.room.distance - guestCoop.room.distance) <= 5);
  for (const snapshot of [hostCoop, guestCoop]) {
    const expected = Math.floor(distanceAtElapsed(snapshot.elapsed));
    assert.ok(Math.abs(snapshot.room.distance - expected) <= 2, 'server distance follows the shared clock');
  }

  // Both browsers must have generated the identical seeded course.
  async function courseSignature(page) {
    return page.evaluate(() => {
      const td = window.__templeDash;
      return {
        seed: td.world.seed,
        sections: td.world.sections.slice(0, 3).map((s) => `${s.length}:${s.turn}:${s.startS}`),
        entities: td.world.entities.slice(0, 40).map((e) =>
          [
            e.kind,
            e.type || e.power || '',
            e.s.toFixed(3),
            e.lane ?? '',
            (e.lanes || []).join(','),
            e.swing ? `${e.swing.amp}:${e.swing.freq}:${e.swing.phase}` : '',
          ].join('|'),
        ),
      };
    });
  }
  const [hostCourse, guestCourse] = await Promise.all([courseSignature(host.page), courseSignature(guest.page)]);
  assert.deepEqual(hostCourse, guestCourse, 'same seed must produce the same track and hazards');
  assert.equal(hostCourse.seed, hostCoop.roundSeed);
  assert.ok(hostCourse.sections.length >= 2 && hostCourse.entities.length >= 20);

  await host.page.screenshot({ path: path.join(outputDir, '04-gameplay-host.png') });

  // Knockdown: local player goes translucent, the teammate sees "归队中",
  // score loses the penalty, then both recover after two seconds.
  // Random hazards may already have knocked someone down while screenshots
  // were taken; wait for the guest to be back on their feet, then trigger the
  // normal hit path deterministically.
  await guest.page.waitForFunction(
    () => window.__templeDash.mode === 'playing' && window.__templeDash.coop.alive,
    undefined,
    { timeout: 10_000 },
  );
  await guest.page.evaluate(() => {
    window.__templeDash.state.invuln = 0;
  });
  const hitsBefore = await guest.page.evaluate(() => window.__templeDash.coop.coopHits);
  await guest.page.evaluate(() => window.__templeDash.knockdown('low'));
  const downGuest = await guest.page.evaluate(() => window.__templeDash.coop);
  assert.equal(downGuest.alive, false);
  assert.equal(downGuest.coopHits, hitsBefore + 1);
  assert.ok(downGuest.downT > 0);
  // The debug hook runs between animation frames; let the guest render one
  // frame so its HUD and _lastScore reflect the new penalty before reading them.
  await guest.page.waitForFunction(
    (penalty) => {
      const td = window.__templeDash;
      const shown = Number(document.querySelector('#score').textContent.replaceAll(',', ''));
      const expected = Math.max(
        0,
        Math.floor(td.state.s) + td.state.coins * 10 - td.coop.coopHits * penalty,
      );
      return td.mode === 'playing' && td.coop.coopHits > 0 && shown === expected;
    },
    COOP_DOWN_PENALTY,
    { timeout: 2_500 },
  );
  const guestAfterHit = await guest.page.evaluate(() => {
    const td = window.__templeDash;
    return {
      score: Number(document.querySelector('#score').textContent.replaceAll(',', '')),
      distance: td.state.s,
      coins: td.state.coins,
      hits: td.coop.coopHits,
      alive: td.coop.alive,
    };
  });
  assert.equal(guestAfterHit.alive, false);
  assert.equal(guestAfterHit.hits, hitsBefore + 1);
  // The shared distance keeps ticking and coins may arrive while down, so
  // check the formula rather than expecting the absolute score to drop.
  const scoreWithoutPenalty = Math.floor(guestAfterHit.distance) + guestAfterHit.coins * 10;
  assert.equal(
    guestAfterHit.score,
    Math.max(0, scoreWithoutPenalty - guestAfterHit.hits * COOP_DOWN_PENALTY),
    'each knockdown must take exactly 25 points off the shared-distance + coin score',
  );
  await host.page.waitForFunction(
    () => {
      const remote = window.__templeDash.coop.remotes[0];
      return remote?.alive === false && remote?.ghost === true && remote?.labelStatus === '归队中';
    },
    undefined,
    { timeout: 2_000 },
  );
  await host.page.waitForTimeout(180);
  await guest.page.screenshot({ path: path.join(outputDir, '06-knockdown.png') });
  await host.page.waitForFunction(
    () => {
      const remote = window.__templeDash.coop.remotes[0];
      return remote?.alive === true && remote?.ghost === false && remote?.labelStatus === '';
    },
    undefined,
    { timeout: 8_000 },
  );
  const recoveredGuest = await guest.page.evaluate(() => {
    const td = window.__templeDash;
    return { alive: td.coop.alive, invuln: td.state.invuln, hits: td.coop.coopHits, downT: td.coop.downT };
  });
  assert.equal(recoveredGuest.alive, true);
  assert.equal(recoveredGuest.downT, 0);
  assert.ok(recoveredGuest.invuln > 0, 'respawn grants brief invulnerability');
  assert.ok(recoveredGuest.hits >= 1);
  await guest.page.screenshot({ path: path.join(outputDir, '05-gameplay-guest.png') });

  await Promise.all([
    host.page.waitForFunction(() => window.__templeDash.mode === 'results', undefined, { timeout: 16_000 }),
    guest.page.waitForFunction(() => window.__templeDash.mode === 'results', undefined, { timeout: 16_000 }),
  ]);
  const elapsedWall = Date.now() - playedAt;
  assert.ok(elapsedWall >= roundMs - 400 && elapsedWall < roundMs + 5_000, `round wall time ${elapsedWall}ms`);

  const hostResult = await host.page.evaluate(() => window.__templeDash.coop);
  const guestResult = await guest.page.evaluate(() => window.__templeDash.coop);
  assert.equal(hostResult.room.status, 'results');
  assert.equal(guestResult.room.status, 'results');
  assert.equal(hostResult.room.seed, hostCoop.roundSeed);
  assert.equal(hostResult.room.distance, Math.floor(distanceAtElapsed(roundMs / 1000)));
  assert.equal(guestResult.room.distance, hostResult.room.distance);
  assert.equal(hostResult.room.players.length, 2);
  assert.equal(hostResult.room.teamScore, hostResult.room.players.reduce((sum, p) => sum + p.score, 0));
  for (const p of hostResult.room.players) {
    assert.equal(p.score, Math.max(0, hostResult.room.distance + p.coins * 10 - p.downs * COOP_DOWN_PENALTY));
  }
  assert.ok(hostResult.room.players.find((p) => p.name === '小满').downs >= 1);
  assert.equal(await host.page.locator('#coopResultList .coop-result-row').count(), 2);
  assert.equal(
    await host.page.locator('#coopResultList .coop-result-row.is-self .coop-result-name').textContent(),
    '阿古（你）',
  );
  assert.equal(await guest.page.locator('#coopResultList .coop-result-row.is-self .coop-result-name').textContent(), '小满（你）');
  assert.equal(await host.page.isVisible('#coopRematchBtn'), true);
  assert.equal(await host.page.isDisabled('#coopRematchBtn'), false);
  assert.equal(await guest.page.isHidden('#coopRematchBtn'), true);
  assert.equal(await guest.page.isVisible('#coopWaitHost'), true);
  await host.page.screenshot({ path: path.join(outputDir, '07-results-host.png') });
  await guest.page.screenshot({ path: path.join(outputDir, '08-results-guest.png') });

  // Rematch starts a brand-new seeded course without reloading either page.
  await host.page.click('#coopRematchBtn');
  await Promise.all([
    host.page.waitForFunction(
      (oldSeed) => {
        const td = window.__templeDash;
        return td.mode === 'countdown' && td.coop.room.round === 2 && td.coop.roundSeed !== oldSeed;
      },
      hostCoop.roundSeed,
      { timeout: 5_000 },
    ),
    guest.page.waitForFunction(
      () => {
        const td = window.__templeDash;
        return td.mode === 'countdown' && td.coop.room.round === 2;
      },
      undefined,
      { timeout: 5_000 },
    ),
  ]);
  const hostRematch = await host.page.evaluate(() => window.__templeDash.coop);
  const guestRematch = await guest.page.evaluate(() => window.__templeDash.coop);
  assert.equal(hostRematch.roundSeed, guestRematch.roundSeed);
  assert.notEqual(hostRematch.roundSeed, hostCoop.roundSeed);
  assert.ok(hostRematch.room.players.every((p) => p.score === 0));
  console.log(`rematch seed changed ${hostCoop.roundSeed} -> ${hostRematch.roundSeed}`);
  await host.page.screenshot({ path: path.join(outputDir, '03-countdown.png') });

  assert.deepEqual(problems, [], 'browser console/page errors');
  console.log(`E2E PASS: room=${code}, two Chrome pages, shared course, remote lane/jump, knockdown/respawn, results, rematch`);
  console.log(`screenshots: ${outputDir}`);
} catch (error) {
  primaryError = error;
  for (const player of [host, guest].filter(Boolean)) {
    try {
      const snapshot = await player.page.evaluate(() => {
        const td = window.__templeDash;
        return {
          mode: td.mode,
          quality: td.qualityLevel,
          state: {
            s: td.state.s,
            y: td.state.y,
            alive: td.state.alive,
            targetLane: td.state.targetLane,
            downT: td.state.downT,
            coopHits: td.state.coopHits,
          },
          coop: td.coop,
          toast: document.querySelector('#toast')?.textContent,
        };
      });
      console.error(`${player.label} diagnostic:`, JSON.stringify(snapshot));
      await player.page.screenshot({ path: path.join(outputDir, `failure-${player.label}.png`) });
    } catch (diagnosticError) {
      console.error(`could not collect ${player.label} diagnostics:`, diagnosticError.message);
    }
  }
} finally {
  await browser.close().catch(() => {});
  for (const context of contexts) await context.close().catch(() => {});
  await server.close().catch(() => {});
}

if (problems.length) {
  console.error('Browser problems:\n' + problems.join('\n'));
  if (!primaryError) primaryError = new Error('Browser reported console/page errors');
}
if (primaryError) throw primaryError;
