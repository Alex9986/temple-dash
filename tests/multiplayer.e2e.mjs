// Two real Chrome pages play one LAN coin-arena match against the actual Node server.
// Run with: npm run test:e2e   (set CHROME_PATH to override Chrome discovery)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { startLanServer } from '../server/lan-server.js';
import { ARENA_LIVES } from '../src/config.js';
import { paletteFor } from '../src/online.js';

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

const countdownMs = 1_800;
const server = await startLanServer({
  host: '0.0.0.0',
  port: 0,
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
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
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
  assert.match(await host.page.textContent('#arenaBtn'), /局域网金币竞技/);

  await host.page.click('#arenaBtn');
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
  assert.equal(await host.page.isDisabled('#startArenaBtn'), true, 'a lone host cannot start');
  assert.match(await host.page.textContent('#lobbyRoundText'), /无终点/);
  console.log(`room ${code}; invite link ${invite}`);

  // Open the exact invitation URL, as a second PC on the LAN would.
  await guest.page.goto(invite, { waitUntil: 'commit', timeout: 60_000 });
  await guest.page.waitForFunction(() => window.__templeDash?.mode === 'lobby', undefined, { timeout: 30_000 });
  await guest.page.waitForFunction(
    () => document.querySelector('#lobbyConnectStatus').classList.contains('is-ready'),
    undefined,
    { timeout: 10_000 },
  );
  assert.equal(await guest.page.inputValue('#roomCodeInput'), code);
  assert.equal(await guest.page.isHidden('#createRoomBtn'), true, 'invite flow hides create-room');
  assert.match(await guest.page.textContent('#lobbyEntryTitle'), /金币竞技/);
  await guest.page.fill('#playerName', '小满');
  await guest.page.click('#joinRoomBtn');
  await guest.page.waitForSelector('#lobbyRoom:not(.hidden)', { timeout: 5_000 });
  await host.page.waitForFunction(
    () => document.querySelector('#lobbyPlayerCount').textContent === '2',
    undefined,
    { timeout: 5_000 },
  );
  assert.equal(await guest.page.isHidden('#startArenaBtn'), true, 'only the host sees Start');
  assert.equal(await host.page.isDisabled('#startArenaBtn'), false, 'host can start with two players');
  assert.deepEqual(
    await host.page.locator('#lobbyPlayers .lobby-player-name').allTextContents(),
    ['阿古', '小满'],
  );
  await host.page.screenshot({ path: path.join(outputDir, '02-lobby.png') });

  await host.page.click('#startArenaBtn');
  await Promise.all([
    host.page.waitForFunction(() => window.__templeDash.mode === 'countdown', undefined, { timeout: 4_000 }),
    guest.page.waitForFunction(() => window.__templeDash.mode === 'countdown', undefined, { timeout: 4_000 }),
  ]);

  // Random hazards would make input/screenshot timing flaky under CI load.
  // Give both pages debug i-frames while testing networking/rendering; the
  // i-frames are explicitly cleared around each forced knockdown below.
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

  // The arena must keep running for everyone even if P is pressed.
  await host.page.keyboard.press('KeyP');
  await host.page.waitForTimeout(120);
  assert.equal(await host.page.evaluate(() => window.__templeDash.mode), 'playing');
  assert.equal(await host.page.isHidden('#pauseScreen'), true);

  // Jump first, then move from the balanced left lane into the host's centre
  // lane: both inputs travel to the other PC and drive the visible teammate.
  await guest.page.keyboard.press('ArrowUp');
  await host.page.waitForFunction(
    () =>
      window.__templeDash.arena.room.players.find((p) => p.id !== window.__templeDash.arena.selfId).y > 0.35,
    undefined,
    { timeout: 2_500 },
  );
  assert.equal(await guest.page.evaluate(() => window.__templeDash.state.targetLane), -1, 'guest starts in the balanced left lane');
  await guest.page.keyboard.press('ArrowRight');
  await host.page.waitForFunction(
    () => window.__templeDash.arena.remotes[0]?.lane === 0,
    undefined,
    { timeout: 2_000 },
  );

  await Promise.all([
    host.page.waitForFunction(() => window.__templeDash.arena.elapsed > 0.7, undefined, { timeout: 3_000 }),
    guest.page.waitForFunction(() => window.__templeDash.arena.elapsed > 0.7, undefined, { timeout: 3_000 }),
  ]);
  const hostArena = await host.page.evaluate(() => window.__templeDash.arena);
  const guestArena = await guest.page.evaluate(() => window.__templeDash.arena);
  assert.equal(hostArena.room.status, 'racing');
  assert.equal(guestArena.room.status, 'racing');
  assert.equal(hostArena.roundSeed, guestArena.roundSeed);
  assert.equal(hostArena.room.seed, hostArena.roundSeed);
  assert.equal(hostArena.room.endedAt, null, 'there is no finish line / end timestamp while racing');
  assert.equal(hostArena.room.maxLives, ARENA_LIVES);
  assert.equal(guestArena.room.maxLives, ARENA_LIVES);
  assert.ok(hostArena.room.players.every((p) => p.lives === 2 && p.eliminated === false));
  assert.equal('distance' in hostArena.room, false, 'room no longer has one shared distance');
  assert.equal('teamScore' in hostArena.room, false, 'room no longer has a cooperative team score');
  assert.equal(hostArena.remotes.length, 1);
  assert.equal(guestArena.remotes.length, 1);
  assert.equal(hostArena.remotes[0].name, '小满');
  assert.equal(guestArena.remotes[0].name, '阿古');
  assert.equal(hostArena.remotes[0].color, 1);
  assert.equal(guestArena.remotes[0].color, 0);
  const hostSelf = hostArena.room.players.find((p) => p.id === hostArena.selfId);
  const guestSelf = guestArena.room.players.find((p) => p.id === guestArena.selfId);
  assert.equal(hostSelf.color, 0);
  assert.equal(guestSelf.color, 1);
  assert.equal(hostArena.localShirt, paletteFor(0).shirt, 'host local runner is teal');
  assert.equal(guestArena.localShirt, paletteFor(1).shirt, 'guest local runner is coral');
  assert.equal(hostArena.remotes[0].shirt, paletteFor(1).shirt, 'host sees coral guest');
  assert.equal(guestArena.remotes[0].shirt, paletteFor(0).shirt, 'guest sees teal host');
  assert.equal(hostArena.remotes[0].connected, true);
  assert.equal(hostArena.remotes[0].lives, 2);
  assert.equal(hostArena.remotes[0].lane, 0, 'guest moved into the host lane');
  assert.ok(hostArena.remotes[0].offset >= 0, 'cosmetic lateral offset is always non-negative');
  assert.equal(hostArena.visibleLabels, 1);
  assert.equal(guestArena.visibleLabels, 1);
  assert.equal(hostArena.remotes[0].labelStatus, '');
  assert.ok(hostArena.elapsed > 0.5 && guestArena.elapsed > 0.5, 'race clock is running');
  assert.ok(Math.abs(hostArena.elapsed - guestArena.elapsed) < 0.25, 'clocks are in step');
  assert.equal(await host.page.textContent('#scoreLabel'), '金币 · COINS');
  assert.equal(await host.page.textContent('#livesHearts'), '♥♥');
  assert.equal(await host.page.isVisible('#arenaPanel'), true);
  assert.match(await host.page.textContent('#arenaPanel .arena-live'), /金币排行榜/);
  assert.equal(await host.page.textContent('#lobbyRoundText'), '无终点 · 2 条命');
  assert.equal(await host.page.locator('#arenaRank .arena-rank-row').count(), 2);

  // The HUD big number is coins in arena mode, while each local runner keeps
  // its own s. The server's per-player distance follows that player's own s.
  const hostLocal = await host.page.evaluate(() => {
    const td = window.__templeDash;
    const own = td.arena.room.players.find((p) => p.id === td.arena.selfId);
    return {
      s: td.state.s,
      coins: td.state.coins,
      hudCoins: Number(document.querySelector('#score').textContent.replaceAll(',', '')),
      serverDistance: own.distance,
      serverCoins: own.coins,
      hearts: document.querySelector('#livesHearts').textContent,
      panelVisible: !document.querySelector('#arenaPanel').classList.contains('hidden'),
    };
  });
  const guestLocal = await guest.page.evaluate(() => {
    const td = window.__templeDash;
    const own = td.arena.room.players.find((p) => p.id === td.arena.selfId);
    return {
      s: td.state.s,
      coins: td.state.coins,
      hudCoins: Number(document.querySelector('#score').textContent.replaceAll(',', '')),
      serverDistance: own.distance,
      serverCoins: own.coins,
      hearts: document.querySelector('#livesHearts').textContent,
      panelVisible: !document.querySelector('#arenaPanel').classList.contains('hidden'),
    };
  });
  assert.ok(hostLocal.s > 0.5 && guestLocal.s > 0.5);
  assert.equal(hostLocal.hudCoins, hostLocal.coins);
  assert.equal(guestLocal.hudCoins, guestLocal.coins);
  assert.equal(hostLocal.hearts, '♥♥');
  assert.equal(guestLocal.hearts, '♥♥');
  assert.equal(hostLocal.panelVisible, true);
  assert.equal(guestLocal.panelVisible, true);
  assert.ok(Math.abs(hostLocal.serverDistance - hostLocal.s) <= 4, 'host server progress tracks host own s');
  assert.ok(Math.abs(guestLocal.serverDistance - guestLocal.s) <= 4, 'guest server progress tracks guest own s');
  const selfDistances = [...hostArena.room.players].map((p) => p.distance);
  assert.ok(selfDistances.every((d) => d > 0));

  // Both browsers generated the identical seeded course, despite independent s.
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
  assert.equal(hostCourse.seed, hostArena.roundSeed);
  assert.ok(hostCourse.sections.length >= 2 && hostCourse.entities.length >= 20);

  await host.page.screenshot({ path: path.join(outputDir, '04-gameplay-host.png') });
  await guest.page.screenshot({ path: path.join(outputDir, '05-gameplay-guest.png') });

  // -------- Invincible speed burst: local effect + teammate relay --------
  await host.page.evaluate(() => {
    const td = window.__templeDash;
    td.state.invuln = 0;
    td.giveBoost();
  });
  await host.page.waitForSelector('#boostChip:not(.hidden)', { timeout: 2_000 });
  assert.equal(await host.page.isVisible('#boostChip'), true);
  await guest.page.waitForFunction(
    () => window.__templeDash.arena.remotes[0]?.boost > 0 && window.__templeDash.arena.remotes[0]?.boosting === true,
    undefined,
    { timeout: 2_500 },
  );
  await host.page.waitForFunction(
    () => window.__templeDash.state.boostT < 2 && window.__templeDash.state.speed > 22,
    undefined,
    { timeout: 3_000 },
  );
  await host.page.waitForFunction(() => window.__templeDash.state.boostT === 0, undefined, { timeout: 6_000 });
  await host.page.waitForFunction(
    () => document.querySelector('#boostChip').classList.contains('hidden'),
    undefined,
    { timeout: 2_000 },
  );
  assert.equal(await host.page.isHidden('#boostChip'), true);
  await host.page.evaluate(() => {
    window.__templeDash.state.invuln = 999;
  });

  // -------- Life 1 of guest: knocked down -> stops in place -> recovers --------
  const guestFirstHit = await guest.page.evaluate(() => {
    const td = window.__templeDash;
    td.state.invuln = 0;
    td.knockdown('low');
    return {
      s: td.state.s,
      lives: td.arena.lives,
      alive: td.arena.alive,
      eliminated: td.arena.eliminated,
      downT: td.arena.downT,
    };
  });
  assert.equal(guestFirstHit.lives, 1);
  assert.equal(guestFirstHit.alive, false);
  assert.equal(guestFirstHit.eliminated, false);
  assert.ok(guestFirstHit.downT > 0);
  await guest.page.waitForFunction(() => document.querySelector('#livesHearts').textContent === '♥♡', undefined, { timeout: 2_000 });
  await host.page.waitForFunction(
    () => {
      const r = window.__templeDash.arena.remotes[0];
      return r?.alive === false && r?.ghost === true && r?.lives === 1 && r?.labelStatus === '倒地中';
    },
    undefined,
    { timeout: 2_500 },
  );

  const hostAtGuestHit = await host.page.evaluate(() => window.__templeDash.state.s);
  await host.page.waitForFunction(
    (start) => window.__templeDash.state.s > start + 3,
    hostAtGuestHit,
    { timeout: 2_500 },
  );
  await guest.page.waitForTimeout(250);
  const guestWhileDown = await guest.page.evaluate(() => {
    const td = window.__templeDash;
    return { s: td.state.s, alive: td.arena.alive, eliminated: td.arena.eliminated, lives: td.arena.lives };
  });
  assert.equal(guestWhileDown.lives, 1);
  assert.equal(guestWhileDown.alive, false);
  assert.ok(Math.abs(guestWhileDown.s - guestFirstHit.s) < 0.1, 'stunned guest must not advance their own progress');
  assert.ok((await host.page.evaluate(() => window.__templeDash.state.s)) > guestWhileDown.s + 2, 'host keeps running independently');
  await guest.page.screenshot({ path: path.join(outputDir, '06-knockdown.png') });

  await guest.page.waitForFunction(
    () => window.__templeDash.mode === 'playing' && window.__templeDash.arena.alive && window.__templeDash.arena.lives === 1,
    undefined,
    { timeout: 8_000 },
  );
  const guestRecovered = await guest.page.evaluate(() => {
    const td = window.__templeDash;
    return { s: td.state.s, invuln: td.state.invuln, alive: td.arena.alive, lives: td.arena.lives, eliminated: td.arena.eliminated };
  });
  assert.equal(guestRecovered.alive, true);
  assert.equal(guestRecovered.eliminated, false);
  assert.ok(guestRecovered.invuln > 0, 'recovery grants brief invulnerability');
  await guest.page.waitForFunction(
    (start) => window.__templeDash.state.s > start + 2,
    guestFirstHit.s,
    { timeout: 2_500 },
  );
  const [hostAfterRecovery, guestAfterRecovery] = await Promise.all([
    host.page.evaluate(() => window.__templeDash.state.s),
    guest.page.evaluate(() => window.__templeDash.state.s),
  ]);
  assert.ok(guestAfterRecovery > guestFirstHit.s + 2, 'guest continues from their own stopped progress');
  assert.ok(hostAfterRecovery > hostAtGuestHit, 'host progress kept increasing while guest recovered');

  // -------- Guest last life with 7 coins: eliminated, host keeps going --------
  const guestOut = await guest.page.evaluate(() => {
    const td = window.__templeDash;
    td.state.coins = 7;
    td.state.invuln = 0;
    td.knockdown('low');
    return {
      s: Number(td.state.s.toFixed(2)),
      lives: td.arena.lives,
      alive: td.arena.alive,
      eliminated: td.arena.eliminated,
      coins: td.state.coins,
    };
  });
  assert.equal(guestOut.coins, 7);
  assert.equal(guestOut.lives, 0);
  assert.equal(guestOut.alive, false);
  assert.equal(guestOut.eliminated, true);
  await guest.page.waitForFunction(
    () =>
      !document.querySelector('#arenaOut').classList.contains('hidden') &&
      document.querySelector('#livesHearts').textContent === '♡♡' &&
      Number(document.querySelector('#score').textContent.replaceAll(',', '')) === 7,
    undefined,
    { timeout: 3_000 },
  );
  assert.match(await guest.page.textContent('#arenaOut'), /你已出局/);
  await host.page.waitForFunction(
    () => {
      const td = window.__templeDash;
      const other = td.arena.room.players.find((p) => p.id !== td.arena.selfId);
      const remote = td.arena.remotes[0];
      return (
        other?.coins === 7 && other?.eliminated === true && other?.lives === 0 && remote?.labelStatus === '已出局' && remote?.ghost === false
      );
    },
    undefined,
    { timeout: 2_500 },
  );
  assert.equal(await host.page.locator('#arenaRank .arena-rank-row.is-out').count(), 1);
  const outRowText = await host.page.locator('#arenaRank .arena-rank-row.is-out').textContent();
  assert.match(outRowText, /小满/);
  assert.match(outRowText, /7/);
  assert.match(outRowText, /♡♡/);

  // Eliminated guest now spectates the still-running host; own s stays frozen.
  await guest.page.waitForFunction(
    () => window.__templeDash.arena.spectating && window.__templeDash.arena.spectateTargetName === '阿古',
    undefined,
    { timeout: 3_000 },
  );
  assert.equal(await guest.page.isVisible('#spectatorBar'), true);
  assert.match(await guest.page.textContent('#arenaOut'), /正在观战 阿古/);
  await guest.page.waitForTimeout(300);
  const spectateCamera = await guest.page.evaluate(() => {
    const td = window.__templeDash;
    const target = td.arena.remotes.find((r) => r.id === td.arena.spectateTargetId);
    return target
      ? { dx: td.camera.position.x - target.x, dz: td.camera.position.z - target.z }
      : null;
  });
  assert.ok(spectateCamera, 'guest has a remote runner to watch');
  assert.ok(
    Math.hypot(spectateCamera.dx, spectateCamera.dz) < 14,
    'spectator camera trails the watched runner rather than the frozen one',
  );
  await guest.page.keyboard.press('ArrowLeft');
  await guest.page.waitForTimeout(80);
  assert.equal(
    await guest.page.evaluate(() => window.__templeDash.arena.spectateTargetName),
    '阿古',
    'rotation stays on the only watchable player',
  );

  const guestOutS = guestOut.s;
  await host.page.waitForTimeout(500);
  assert.ok(Math.abs((await guest.page.evaluate(() => window.__templeDash.state.s)) - guestOutS) < 0.1, 'eliminated player never advances');
  const hostStillRacing = await host.page.evaluate(() => {
    const td = window.__templeDash;
    return { mode: td.mode, status: td.arena.room.status, endedAt: td.arena.room.endedAt, eliminated: td.arena.eliminated };
  });
  assert.equal(hostStillRacing.mode, 'playing');
  assert.equal(hostStillRacing.status, 'racing', 'one eliminated player does not end an endless arena');
  assert.equal(hostStillRacing.endedAt, null);
  assert.equal(hostStillRacing.eliminated, false);
  // The guest is frozen for good now; let the still-running host pass them so
  // the later coin-ranking assertion compares against a real distance lead.
  await host.page.waitForFunction(
    (guestS) => window.__templeDash.state.s > guestS + 5,
    guestOutS,
    { timeout: 15_000 },
  );

  // -------- Host life 1 with 3 coins: knocked down while guest is out --------
  const hostFirstHit = await host.page.evaluate(() => {
    const td = window.__templeDash;
    td.state.invuln = 0;
    td.state.coins = 3;
    td.knockdown('low');
    return { s: td.state.s, lives: td.arena.lives, alive: td.arena.alive, eliminated: td.arena.eliminated, coins: td.state.coins };
  });
  assert.equal(hostFirstHit.lives, 1);
  assert.equal(hostFirstHit.alive, false);
  assert.equal(hostFirstHit.eliminated, false);
  assert.equal(hostFirstHit.coins, 3);
  assert.equal(await host.page.textContent('#livesHearts'), '♥♡');
  await guest.page.waitForFunction(
    () => {
      const td = window.__templeDash;
      const remote = td.arena.remotes[0];
      const me = td.arena.room.players.find((p) => p.id === td.arena.selfId);
      const other = td.arena.room.players.find((p) => p.id !== td.arena.selfId);
      return remote?.lives === 1 && remote?.alive === false && remote?.labelStatus === '倒地中' && me?.eliminated === true && other?.coins === 3;
    },
    undefined,
    { timeout: 3_000 },
  );
  await host.page.waitForFunction(
    () => {
      const td = window.__templeDash;
      const me = td.arena.room.players.find((p) => p.id === td.arena.selfId);
      const other = td.arena.room.players.find((p) => p.id !== td.arena.selfId);
      return me?.coins === 3 && other?.coins === 7 && other?.eliminated === true && me?.alive === false && me?.lives === 1;
    },
    undefined,
    { timeout: 2_500 },
  );

  // Coin leaderboard: guest (7 coins, already out, shorter distance) is first;
  // host (3 coins, further, still has a life) is second on both screens.
  const hostRank = await host.page.locator('#arenaRank .arena-rank-row').evaluateAll((rows) =>
    rows.map((row) => ({
      name: row.querySelector('.arena-rank-name').textContent,
      coins: row.querySelector('.arena-rank-coins').textContent,
      hearts: row.querySelector('.arena-rank-hearts').textContent,
      out: row.classList.contains('is-out'),
      self: row.classList.contains('is-self'),
    })),
  );
  assert.equal(hostRank.length, 2);
  assert.match(hostRank[0].name, /小满/);
  assert.equal(hostRank[0].coins, '7');
  assert.equal(hostRank[0].hearts, '♡♡');
  assert.equal(hostRank[0].out, true);
  assert.equal(hostRank[0].self, false);
  assert.match(hostRank[1].name, /阿古.*你/);
  assert.equal(hostRank[1].coins, '3');
  assert.equal(hostRank[1].hearts, '♥♡');
  assert.equal(hostRank[1].self, true);
  assert.equal(await host.page.textContent('#arenaMyCoins'), '3');
  assert.equal(await guest.page.textContent('#arenaMyCoins'), '7');
  assert.equal(await host.page.locator('#arenaRank .arena-rank-row').first().textContent().then((t) => t.includes('7')), true);
  const guestRank = await guest.page.locator('#arenaRank .arena-rank-row').evaluateAll((rows) =>
    rows.map((row) => ({
      name: row.querySelector('.arena-rank-name').textContent,
      coins: row.querySelector('.arena-rank-coins').textContent,
      self: row.classList.contains('is-self'),
    })),
  );
  assert.match(guestRank[0].name, /小满.*你/);
  assert.equal(guestRank[0].coins, '7');
  assert.equal(guestRank[0].self, true);
  assert.match(guestRank[1].name, /阿古/);
  assert.equal(guestRank[1].coins, '3');
  const hostDistanceNow = hostFirstHit.s;
  const guestDistanceNow = guestOutS;
  assert.ok(hostDistanceNow > guestDistanceNow, 'coin leader is not the distance leader');
  assert.ok(Number((await host.page.textContent('#score')).replaceAll(',', '')) === 3);
  assert.ok(Number((await guest.page.textContent('#score')).replaceAll(',', '')) === 7);

  // -------- Host last life: everyone out -> automatic final coin ranking --------
  await host.page.waitForFunction(
    () => window.__templeDash.mode === 'playing' && window.__templeDash.arena.alive && window.__templeDash.arena.lives === 1,
    undefined,
    { timeout: 8_000 },
  );
  const hostFinalHit = await host.page.evaluate(() => {
    const td = window.__templeDash;
    td.state.coins = 3;
    td.state.invuln = 0;
    td.knockdown('low');
    return { lives: td.arena.lives, alive: td.arena.alive, eliminated: td.arena.eliminated, coins: td.state.coins };
  });
  assert.equal(hostFinalHit.lives, 0);
  assert.equal(hostFinalHit.alive, false);
  assert.equal(hostFinalHit.eliminated, true);
  assert.equal(hostFinalHit.coins, 3);
  assert.equal(await host.page.textContent('#livesHearts'), '♡♡');

  await Promise.all([
    host.page.waitForFunction(() => window.__templeDash.mode === 'results', undefined, { timeout: 5_000 }),
    guest.page.waitForFunction(() => window.__templeDash.mode === 'results', undefined, { timeout: 5_000 }),
  ]);
  const elapsedWall = Date.now() - playedAt;
  assert.ok(elapsedWall > countdownMs + 2_000, `match was played for ${elapsedWall}ms`);

  const hostResult = await host.page.evaluate(() => window.__templeDash.arena);
  const guestResult = await guest.page.evaluate(() => window.__templeDash.arena);
  assert.equal(hostResult.room.status, 'results');
  assert.equal(guestResult.room.status, 'results');
  assert.equal(hostResult.room.seed, hostArena.roundSeed);
  assert.ok(hostResult.room.endedAt !== null && hostResult.room.endedAt >= hostResult.room.startAt);
  assert.equal(hostResult.room.elapsedMs, hostResult.room.endedAt - hostResult.room.startAt);
  assert.equal(hostResult.room.players.length, 2);
  assert.ok(hostResult.room.players.every((p) => p.lives === 0 && p.eliminated === true));
  const finalGuest = hostResult.room.players.find((p) => p.name === '小满');
  const finalHost = hostResult.room.players.find((p) => p.name === '阿古');
  assert.equal(finalGuest.coins, 7);
  assert.equal(finalHost.coins, 3);
  assert.equal(finalGuest.distance, guestOutS);
  assert.ok(finalHost.distance > finalGuest.distance, 'host ran further but guest won on coins');
  assert.equal(await host.page.textContent('#arenaTopCoins'), '7');
  assert.match(await host.page.textContent('#arenaWinner'), /金币王：小满 · 7 枚/);
  assert.match(await host.page.locator('#arenaResultList .arena-result-row').first().textContent(), /小满/);
  assert.equal(await host.page.locator('#arenaResultList .arena-result-row').count(), 2);
  assert.equal(await host.page.locator('#arenaResultList .arena-result-row').first().locator('.arena-result-score').textContent(), '7');
  assert.equal(await host.page.locator('#arenaResultList .arena-result-row').nth(1).locator('.arena-result-score').textContent(), '3');
  assert.equal(
    await host.page.locator('#arenaResultList .arena-result-row.is-self .arena-result-name').textContent(),
    '阿古（你）',
  );
  assert.equal(
    await guest.page.locator('#arenaResultList .arena-result-row.is-self .arena-result-name').textContent(),
    '小满（你）',
  );
  assert.match(await host.page.locator('#arenaResultList .arena-result-row').first().textContent(), /距离 .* m/);
  assert.equal(await host.page.isVisible('#arenaRematchBtn'), true);
  assert.equal(await host.page.isDisabled('#arenaRematchBtn'), false);
  assert.equal(await guest.page.isHidden('#arenaRematchBtn'), true);
  assert.equal(await guest.page.isVisible('#arenaWaitHost'), true);
  await host.page.screenshot({ path: path.join(outputDir, '07-results-host.png') });
  await guest.page.screenshot({ path: path.join(outputDir, '08-results-guest.png') });

  // Rematch starts a fresh endless run: new seed, both players back to two lives.
  await host.page.click('#arenaRematchBtn');
  await Promise.all([
    host.page.waitForFunction(
      (oldSeed) => {
        const td = window.__templeDash;
        return td.mode === 'countdown' && td.arena.room.round === 2 && td.arena.roundSeed !== oldSeed;
      },
      hostArena.roundSeed,
      { timeout: 5_000 },
    ),
    guest.page.waitForFunction(
      () => {
        const td = window.__templeDash;
        return td.mode === 'countdown' && td.arena.room.round === 2;
      },
      undefined,
      { timeout: 5_000 },
    ),
  ]);
  const hostRematch = await host.page.evaluate(() => window.__templeDash.arena);
  const guestRematch = await guest.page.evaluate(() => window.__templeDash.arena);
  assert.equal(hostRematch.roundSeed, guestRematch.roundSeed);
  assert.notEqual(hostRematch.roundSeed, hostArena.roundSeed);
  assert.equal(hostRematch.room.endedAt, null);
  assert.deepEqual(
    hostRematch.room.players.map((p) => p.lives),
    [2, 2],
  );
  assert.ok(hostRematch.room.players.every((p) => p.coins === 0 && p.distance === 0 && !p.eliminated && p.alive));
  assert.equal(await host.page.textContent('#livesHearts'), '♥♥');
  await host.page.screenshot({ path: path.join(outputDir, '03-countdown.png') });
  console.log(`rematch seed changed ${hostArena.roundSeed} -> ${hostRematch.roundSeed}`);

  // Leave the arena through the HUD and verify the original solo mode is clean.
  await host.page.waitForFunction(() => window.__templeDash.mode === 'playing', undefined, { timeout: 10_000 });

  // -------- Room-wide events and linked power-ups --------
  await host.page.click('#arenaLinkBtn');
  await host.page.waitForFunction(
    () => document.querySelector('#arenaEvents').textContent.includes('金币雨'),
    undefined,
    { timeout: 3_000 },
  );
  await guest.page.waitForFunction(
    () => document.querySelector('#arenaEvents').textContent.includes('金币雨'),
    undefined,
    { timeout: 3_000 },
  );
  assert.equal(await host.page.isDisabled('#arenaRescueBtn'), true, 'linked power-ups share a cooldown');

  await host.page.click('#arenaSideLeaveBtn');
  await host.page.waitForFunction(
    () => window.__templeDash.mode === 'title' && window.__templeDash.arena.room === null && window.__templeDash.arena.connected === false,
    undefined,
    { timeout: 5_000 },
  );
  await host.page.click('#startBtn');
  await host.page.waitForFunction(
    () => window.__templeDash.mode === 'playing' && window.__templeDash.world.seed === null,
    undefined,
    { timeout: 5_000 },
  );
  assert.equal(await host.page.textContent('#scoreLabel'), '分数 · SCORE');
  assert.equal(await host.page.isHidden('#arenaPanel'), true, 'arena panel must not leak into solo mode');
  assert.equal(await host.page.isHidden('#livesPill'), true, 'lives pill must not leak into solo mode');
  assert.equal(await host.page.isHidden('#arenaOut'), true);
  assert.equal(await host.page.evaluate(() => document.body.classList.contains('arena-mode')), false);

  // -------- Dynamic BGM and new power-ups --------
  assert.equal(await host.page.evaluate(() => window.__templeDash.audio.musicMode), 'play');
  assert.equal(await host.page.textContent('#zoneLabel'), '黄昏神庙');
  await host.page.evaluate(() => {
    window.__templeDash.state.invuln = 999;
    window.__templeDash.givePower('double');
    window.__templeDash.givePower('jump2');
    window.__templeDash.givePower('slowmo');
  });
  await host.page.waitForSelector('#doubleChip:not(.hidden)', { timeout: 2_000 });
  await host.page.waitForSelector('#jump2Chip:not(.hidden)', { timeout: 2_000 });
  await host.page.waitForSelector('#slowmoChip:not(.hidden)', { timeout: 2_000 });
  await host.page.evaluate(() => window.__templeDash.giveBoost());
  await host.page.waitForFunction(
    () => window.__templeDash.audio.musicMode === 'boost',
    undefined,
    { timeout: 2_000 },
  );

  // -------- Configurable lives (2/3/5/10) and shoulder-bump shove --------
  const host2 = await makePlayer('host2');
  const guest2 = await makePlayer('guest2');
  await host2.page.goto(baseUrl, { waitUntil: 'commit', timeout: 60_000 });
  await host2.page.waitForFunction(() => window.__templeDash?.mode === 'title', undefined, { timeout: 30_000 });
  await host2.page.click('#arenaBtn');
  await host2.page.waitForFunction(
    () => document.querySelector('#lobbyConnectStatus').classList.contains('is-ready'),
    undefined,
    { timeout: 10_000 },
  );
  await host2.page.fill('#playerName', '大牛');
  await host2.page.click('#createRoomBtn');
  await host2.page.waitForSelector('#lobbyRoom:not(.hidden)', { timeout: 5_000 });
  assert.equal(await host2.page.textContent('#lobbyRoundText'), '无终点 · 2 条命');
  await host2.page.click('#lobbyLivesOptions button[data-lives="5"]');
  await host2.page.waitForFunction(
    () => document.querySelector('#lobbyRoundText').textContent === '无终点 · 5 条命',
    undefined,
    { timeout: 3_000 },
  );
  assert.equal(await host2.page.getAttribute('#lobbyLivesOptions button[data-lives="5"]', 'aria-pressed'), 'true');

  const invite2 = await host2.page.inputValue('#inviteLink');
  await guest2.page.goto(invite2, { waitUntil: 'commit', timeout: 60_000 });
  await guest2.page.waitForFunction(() => window.__templeDash?.mode === 'lobby', undefined, { timeout: 30_000 });
  await guest2.page.fill('#playerName', '二狗');
  await guest2.page.click('#joinRoomBtn');
  await guest2.page.waitForSelector('#lobbyRoom:not(.hidden)', { timeout: 5_000 });
  await guest2.page.waitForFunction(
    () => document.querySelector('#lobbyRoundText').textContent === '无终点 · 5 条命',
    undefined,
    { timeout: 3_000 },
  );
  assert.equal(await guest2.page.isDisabled('#lobbyLivesOptions button[data-lives="10"]'), true, 'only host changes lives');

  await host2.page.click('#lobbyLivesOptions button[data-lives="10"]');
  await guest2.page.waitForFunction(
    () => document.querySelector('#lobbyRoundText').textContent === '无终点 · 10 条命',
    undefined,
    { timeout: 3_000 },
  );
  await host2.page.click('#startArenaBtn');
  await Promise.all([
    host2.page.waitForFunction(() => window.__templeDash.mode === 'countdown', undefined, { timeout: 4_000 }),
    guest2.page.waitForFunction(() => window.__templeDash.mode === 'countdown', undefined, { timeout: 4_000 }),
  ]);
  // Start both runners on the same lane: the spawn buffer is clear of hazards
  // for the first 24 m, so the opening metres give a clean shoulder-bump test.
  await Promise.all([
    host2.page.evaluate(() => {
      window.__templeDash.state.targetLane = 0;
      window.__templeDash.state.laneValue = 0;
    }),
    guest2.page.evaluate(() => {
      window.__templeDash.state.targetLane = 0;
      window.__templeDash.state.laneValue = 0;
    }),
  ]);
  await Promise.all([
    host2.page.waitForFunction(() => window.__templeDash.mode === 'playing', undefined, { timeout: 10_000 }),
    guest2.page.waitForFunction(() => window.__templeDash.mode === 'playing', undefined, { timeout: 10_000 }),
  ]);
  await Promise.all([
    host2.page.waitForFunction(
      () => window.__templeDash.arena.bumpT > 0 || window.__templeDash.state.targetLane !== 0,
      undefined,
      { timeout: 3_000 },
    ),
    guest2.page.waitForFunction(
      () => window.__templeDash.arena.bumpT > 0 || window.__templeDash.state.targetLane !== 0,
      undefined,
      { timeout: 3_000 },
    ),
  ]);
  const afterBump = await Promise.all([
    host2.page.evaluate(() => ({
      arena: window.__templeDash.arena,
      targetLane: window.__templeDash.state.targetLane,
    })),
    guest2.page.evaluate(() => ({
      arena: window.__templeDash.arena,
      targetLane: window.__templeDash.state.targetLane,
    })),
  ]);
  assert.notEqual(afterBump[0].targetLane, 0, 'host was shoved off the centre lane');
  assert.notEqual(afterBump[0].targetLane, afterBump[1].targetLane, 'bumps separate the two runners');
  assert.equal(afterBump[0].arena.lives, 10, 'shoulder bump itself does not deduct a life');
  assert.equal(afterBump[1].arena.lives, 10, 'shoulder bump itself does not deduct a life');
  assert.equal(afterBump[0].arena.room.maxLives, 10);
  assert.equal(await host2.page.textContent('#livesHearts'), '♥'.repeat(10));
  assert.equal(await guest2.page.textContent('#livesHearts'), '♥'.repeat(10));
  assert.match(await host2.page.textContent('#arenaPanel .arena-rule'), /每人 10 条命/);

  assert.deepEqual(problems, [], 'browser console/page errors');
  console.log(`E2E PASS: room=${code}, two Chrome pages, independent progress, 2 lives, coin leaderboard, results, rematch, BGM, events, link power-ups, 10-life room, shoulder bumps`);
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
            lives: td.state.lives,
            eliminated: td.state.eliminated,
            coins: td.state.coins,
            invuln: td.state.invuln,
          },
          arena: td.arena,
          toast: document.querySelector('#toast')?.textContent,
          hearts: document.querySelector('#livesHearts')?.textContent,
          out: !document.querySelector('#arenaOut')?.classList.contains('hidden'),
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
