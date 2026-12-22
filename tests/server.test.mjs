import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { PLAYER_LIVES, startLanServer } from '../server/lan-server.js';

class TestClient {
  constructor(ws) {
    this.ws = ws;
    this.queue = [];
    this.waiters = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      const index = this.waiters.findIndex((w) => w.predicate(msg));
      if (index >= 0) {
        const waiter = this.waiters.splice(index, 1)[0];
        clearTimeout(waiter.timer);
        waiter.resolve(msg);
      } else {
        this.queue.push(msg);
      }
    });
  }

  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((resolve, reject) => {
      ws.once('open', resolve);
      ws.once('error', reject);
    });
    return new TestClient(ws);
  }

  send(payload) {
    this.ws.send(JSON.stringify(payload));
  }

  next(predicate = () => true, timeout = 3000) {
    const index = this.queue.findIndex(predicate);
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { predicate, resolve: null, timer: null };
      waiter.timer = setTimeout(() => {
        const i = this.waiters.indexOf(waiter);
        if (i >= 0) this.waiters.splice(i, 1);
        reject(new Error(`Timed out waiting for websocket message. Queued: ${JSON.stringify(this.queue).slice(0, 800)}`));
      }, timeout);
      waiter.resolve = (msg) => {
        clearTimeout(waiter.timer);
        resolve(msg);
      };
      this.waiters.push(waiter);
    });
  }

  close() {
    this.ws.close();
  }
}

const isRoom = (roomPredicate = () => true) => (msg) => msg.type === 'room' && roomPredicate(msg.room);

test('LAN server runs an endless arena with individual progress, coins, two lives and final settlement', async () => {
  const server = await startLanServer({
    host: '127.0.0.1',
    port: 0,
    countdownMs: 140,
    tickMs: 10,
    broadcastMs: 15,
    logger: null,
  });
  const httpBase = `http://127.0.0.1:${server.port}`;
  const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
  const clients = [];
  try {
    const info = await (await fetch(`${httpBase}/api/info`)).json();
    assert.equal(info.maxPlayers, 8);
    assert.equal(info.maxLives, PLAYER_LIVES);
    assert.equal(info.maxLives, 2);
    assert.equal(info.countdownMs, 140);
    assert.equal(info.boostSeconds, 4);
    assert.equal('roundMs' in info, false, 'there is no round-length/finish timer');

    const html = await (await fetch(`${httpBase}/`)).text();
    assert.match(html, /Temple Dash/);
    assert.match(html, /lobbyScreen/);
    assert.match(html, /金币排行榜/);
    assert.equal((await fetch(`${httpBase}/api/missing`)).status, 404);

    const host = await TestClient.connect(wsUrl);
    const guest = await TestClient.connect(wsUrl);
    clients.push(host, guest);

    host.send({ type: 'create', name: '阿古' });
    const hostWelcome = await host.next((m) => m.type === 'welcome');
    const lobbyOne = await host.next(isRoom((r) => r.players.length === 1));
    const code = lobbyOne.room.code;
    assert.match(code, /^[A-Z]{4}$/);
    assert.equal(lobbyOne.room.hostId, hostWelcome.selfId);
    assert.equal(lobbyOne.room.maxLives, 2);
    assert.equal(lobbyOne.room.status, 'lobby');

    guest.send({ type: 'join', name: '小满', code: code.toLowerCase() });
    const guestWelcome = await guest.next((m) => m.type === 'welcome');
    assert.equal(guestWelcome.roomCode, code);
    const lobbyGuest = await guest.next(isRoom((r) => r.players.length === 2));
    const lobbyHost = await host.next(isRoom((r) => r.players.length === 2));
    assert.deepEqual(
      lobbyHost.room.players.map((p) => p.name),
      ['阿古', '小满'],
    );
    assert.deepEqual(
      lobbyHost.room.players.map((p) => p.color),
      [0, 1],
    );
    assert.equal(lobbyGuest.room.hostId, hostWelcome.selfId);
    assert.equal(lobbyHost.room.players[0].host, true);

    guest.send({ type: 'start' });
    assert.equal((await guest.next((m) => m.type === 'error')).code, 'NOT_HOST');

    host.send({ type: 'start' });
    const countdown = await host.next(isRoom((r) => r.status === 'countdown'));
    const guestCountdown = await guest.next(isRoom((r) => r.status === 'countdown'));
    const seed = countdown.room.seed;
    assert.ok(Number.isInteger(seed));
    assert.equal(guestCountdown.room.seed, seed);
    assert.equal(countdown.room.endedAt, null);
    assert.deepEqual(
      countdown.room.players.map((p) => p.lane),
      [0, -1],
      'the starting formation spreads the host and guest across lanes',
    );
    assert.ok(countdown.room.players.every((p) => p.lives === 2 && p.coins === 0 && p.distance === 0));

    const racing = await host.next(isRoom((r) => r.status === 'racing'));
    assert.equal(racing.room.seed, seed);
    assert.equal(racing.room.endedAt, null);
    assert.ok(racing.room.elapsedMs > 0 && racing.room.elapsedMs < 500);

    // Each client reports its OWN distance, coins and lives. They are not on a shared s.
    host.send({ type: 'progress', coins: 5, distance: 42.5, lives: 2, eliminated: false, lane: -1, y: 1.2, sliding: false, alive: true, boost: 3.2 });
    guest.send({ type: 'progress', coins: 2, distance: 10.25, lives: 1, eliminated: false, lane: 1, y: 0, sliding: true, alive: false, boost: 0 });
    const live = await host.next(
      isRoom((r) => r.players.some((p) => p.id === hostWelcome.selfId && p.coins === 5) && r.players.some((p) => p.id === guestWelcome.selfId && p.coins === 2)),
    );
    const liveHost = live.room.players.find((p) => p.id === hostWelcome.selfId);
    const liveGuest = live.room.players.find((p) => p.id === guestWelcome.selfId);
    assert.equal(live.room.status, 'racing', 'one player losing a life must not end the arena');
    assert.equal(liveHost.distance, 42.5);
    assert.equal(liveGuest.distance, 10.25);
    assert.notEqual(liveHost.distance, liveGuest.distance, 'everyone keeps their own progress');
    assert.equal(liveHost.lives, 2);
    assert.equal(liveGuest.lives, 1);
    assert.equal(liveGuest.eliminated, false);
    assert.equal(liveGuest.alive, false);
    assert.equal(liveGuest.sliding, true);
    assert.equal(liveGuest.lane, 1);
    assert.equal(liveHost.boost, 3.2, 'speed-burst state is relayed to teammates');
    assert.equal(liveGuest.boost, 0);
    assert.equal(live.room.maxLives, 2);

    // There is no clock finish line: waiting does not end the round.
    await new Promise((resolve) => setTimeout(resolve, 160));
    assert.equal(server.rooms.get(code).status, 'racing');

    // Lives can only decrease during a round, even if a client reports more.
    host.send({ type: 'progress', coins: 5, distance: 46, lives: 1, eliminated: false, alive: false });
    await host.next(isRoom((r) => r.players.some((p) => p.id === hostWelcome.selfId && p.lives === 1)));
    host.send({ type: 'progress', coins: 5, distance: 46, lives: 2, eliminated: false, alive: true });
    const afterBogusRestore = await host.next(
      isRoom((r) => r.players.some((p) => p.id === hostWelcome.selfId && p.distance === 46)),
    );
    assert.equal(afterBogusRestore.room.players.find((p) => p.id === hostWelcome.selfId).lives, 1);

    // Guest's second hit eliminates them, while host continues independently.
    guest.send({ type: 'progress', coins: 2, distance: 13, lives: 0, eliminated: true, alive: false });
    const guestOut = await host.next(isRoom((r) => r.players.some((p) => p.id === guestWelcome.selfId && p.eliminated)));
    assert.equal(guestOut.room.status, 'racing');
    const outGuest = guestOut.room.players.find((p) => p.id === guestWelcome.selfId);
    assert.equal(outGuest.lives, 0);
    assert.equal(outGuest.alive, false);
    assert.equal(outGuest.distance, 13);

    host.send({ type: 'progress', coins: 9, distance: 70, lives: 1, eliminated: false, alive: true, lane: 1 });
    const hostContinues = await host.next(
      isRoom((r) => r.players.some((p) => p.id === hostWelcome.selfId && p.distance === 70)),
    );
    assert.equal(hostContinues.room.status, 'racing');
    const hostLater = hostContinues.room.players.find((p) => p.id === hostWelcome.selfId);
    const guestLater = hostContinues.room.players.find((p) => p.id === guestWelcome.selfId);
    assert.equal(hostLater.lives, 1);
    assert.equal(guestLater.distance, 13, 'eliminated player stops advancing');
    assert.equal(guestLater.coins, 2);
    assert.equal(hostLater.coins, 9);

    // Host's last life is lost -> every connected player is out -> automatic results.
    host.send({ type: 'progress', coins: 9, distance: 70, lives: 0, eliminated: true, alive: false });
    const results = await host.next(isRoom((r) => r.status === 'results'), 2000);
    const guestResults = await guest.next(isRoom((r) => r.status === 'results'), 2000);
    assert.equal(results.room.seed, seed);
    assert.equal(guestResults.room.status, 'results');
    assert.ok(results.room.endedAt >= results.room.startAt);
    assert.equal(results.room.elapsedMs, results.room.endedAt - results.room.startAt);
    const finalHost = results.room.players.find((p) => p.id === hostWelcome.selfId);
    const finalGuest = results.room.players.find((p) => p.id === guestWelcome.selfId);
    assert.equal(finalHost.coins, 9);
    assert.equal(finalGuest.coins, 2);
    assert.equal(finalHost.distance, 70);
    assert.equal(finalGuest.distance, 13);
    assert.equal(finalHost.lives, 0);
    assert.equal(finalGuest.lives, 0);
    assert.ok(finalHost.coins > finalGuest.coins, 'host leads the coin leaderboard');
    assert.ok(results.room.endedAt < results.room.startAt + 3000, 'round ends from lives, not a timer');

    guest.send({ type: 'rematch' });
    assert.equal((await guest.next((m) => m.type === 'error')).code, 'NOT_HOST');

    host.send({ type: 'rematch' });
    const rematch = await host.next(isRoom((r) => r.status === 'countdown' && r.round === 2));
    const rematchGuest = await guest.next(isRoom((r) => r.status === 'countdown' && r.round === 2));
    assert.notEqual(rematch.room.seed, seed);
    assert.equal(rematchGuest.room.seed, rematch.room.seed);
    assert.equal(rematch.room.endedAt, null);
    assert.deepEqual(
      rematch.room.players.map((p) => p.lane),
      [0, -1],
    );
    assert.ok(
      rematch.room.players.every((p) => p.lives === 2 && p.coins === 0 && p.distance === 0 && !p.eliminated && p.alive && p.boost === 0),
    );

    host.close();
    const promoted = await guest.next(isRoom((r) => r.hostId === guestWelcome.selfId), 2500);
    assert.equal(promoted.room.players.find((p) => p.id === hostWelcome.selfId).connected, false);
    assert.equal(promoted.room.players.find((p) => p.id === guestWelcome.selfId).host, true);

    guest.close();
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(server.rooms.size, 0);
  } finally {
    for (const client of clients) client.close();
    await server.close();
  }
});

test('room-wide events and linked power-ups are broadcast and rate-limited', async () => {
  const server = await startLanServer({
    host: '127.0.0.1',
    port: 0,
    countdownMs: 60,
    tickMs: 10,
    broadcastMs: 15,
    logger: null,
  });
  const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
  const clients = [];
  try {
    const host = await TestClient.connect(wsUrl);
    const guest = await TestClient.connect(wsUrl);
    clients.push(host, guest);
    host.send({ type: 'create', name: '阿古' });
    const hostWelcome = await host.next((m) => m.type === 'welcome');
    const lobby = await host.next(isRoom((r) => r.players.length === 1));
    const code = lobby.room.code;
    guest.send({ type: 'join', name: '小满', code });
    const guestWelcome = await guest.next((m) => m.type === 'welcome');
    await host.next(isRoom((r) => r.players.length === 2));
    host.send({ type: 'start' });
    await host.next(isRoom((r) => r.status === 'racing'));
    await guest.next(isRoom((r) => r.status === 'racing'));

    // Losing a life emits a server-authoritative room event.
    host.send({ type: 'progress', coins: 1, distance: 12, lives: 1, alive: false });
    const hit = await guest.next((m) => m.type === 'event' && m.event.kind === 'hit');
    assert.match(hit.event.text, /阿古/);
    assert.equal(hit.event.playerId, hostWelcome.selfId);

    // Client-declared events are validated and rate-limited per player.
    guest.send({ type: 'event', kind: 'boost' });
    const boost = await host.next((m) => m.type === 'event' && m.event.kind === 'boost');
    assert.match(boost.event.text, /小满/);
    guest.send({ type: 'event', kind: 'magnet' });
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(server.rooms.get(code).events.some((e) => e.kind === 'magnet'), false);
    guest.send({ type: 'event', kind: 'forged' });
    assert.equal((await guest.next((m) => m.type === 'error')).code, 'BAD_KIND');

    // Linked power-up: coin rain reaches everyone and is subject to a cooldown.
    host.send({ type: 'link', kind: 'coinRain' });
    const rain = await guest.next((m) => m.type === 'event' && m.event.kind === 'coinRain');
    assert.equal(rain.event.link, true);
    assert.match(rain.event.text, /金币雨/);
    const withEffect = await guest.next(isRoom((r) => r.linkEffect?.kind === 'coinRain'));
    assert.equal(withEffect.room.linkEffect.until > withEffect.now, true);
    host.send({ type: 'link', kind: 'rescue' });
    assert.equal((await host.next((m) => m.type === 'error')).code, 'LINK_COOLDOWN');

    // Losing the final life emits an "out" event; rematch clears the feed.
    host.send({ type: 'progress', coins: 1, distance: 12, lives: 0, eliminated: true, alive: false });
    const out = await guest.next((m) => m.type === 'event' && m.event.kind === 'out');
    assert.match(out.event.text, /观战/);
    guest.send({ type: 'progress', coins: 1, distance: 20, lives: 0, eliminated: true, alive: false });
    await host.next(isRoom((r) => r.status === 'results'));
    host.send({ type: 'rematch' });
    const next = await host.next(isRoom((r) => r.status === 'countdown' && r.round === 2));
    assert.deepEqual(next.room.events, []);
    assert.equal(next.room.linkEffect, null);
    assert.equal(guestWelcome.roomCode, code);
  } finally {
    for (const client of clients) client.close();
    await server.close();
  }
});

test('LAN server validates joins, enforces the 8-seat limit and transfers host', async () => {
  const server = await startLanServer({
    host: '127.0.0.1',
    port: 0,
    countdownMs: 100,
    logger: null,
  });
  const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
  const clients = [];
  try {
    const probe = await TestClient.connect(wsUrl);
    clients.push(probe);
    probe.send({ type: 'create', name: '   ' });
    assert.equal((await probe.next((m) => m.type === 'error')).code, 'NAME_REQUIRED');
    probe.send({ type: 'join', name: '路人', code: 'ZZZZ' });
    assert.equal((await probe.next((m) => m.type === 'error')).code, 'ROOM_NOT_FOUND');
    probe.close();

    const host = await TestClient.connect(wsUrl);
    clients.push(host);
    host.send({ type: 'create', name: '房主' });
    const hostWelcome = await host.next((m) => m.type === 'welcome');
    const first = await host.next(isRoom((r) => r.players.length === 1));
    const code = first.room.code;

    const guest = await TestClient.connect(wsUrl);
    clients.push(guest);
    guest.send({ type: 'join', name: '成员', code });
    const guestWelcome = await guest.next((m) => m.type === 'welcome');
    await guest.next(isRoom((r) => r.players.length === 2));

    const duplicate = await TestClient.connect(wsUrl);
    clients.push(duplicate);
    duplicate.send({ type: 'join', name: '成员', code });
    assert.equal((await duplicate.next((m) => m.type === 'error')).code, 'NAME_TAKEN');

    host.close();
    const promoted = await guest.next(isRoom((r) => r.players.length === 1 && r.hostId === guestWelcome.selfId));
    assert.equal(promoted.room.players[0].name, '成员');
    assert.equal(promoted.room.players[0].host, true);
    assert.notEqual(promoted.room.hostId, hostWelcome.selfId);

    for (let i = 2; i <= 8; i++) {
      const member = await TestClient.connect(wsUrl);
      clients.push(member);
      member.send({ type: 'join', name: `成员${i}`, code });
      await member.next((m) => m.type === 'welcome');
    }
    const full = await guest.next(isRoom((r) => r.players.length === 8));
    assert.equal(full.room.players.length, 8);
    assert.equal(new Set(full.room.players.map((p) => p.color)).size, 8);
    assert.ok(full.room.players.every((p) => p.lives === 2));

    const late = await TestClient.connect(wsUrl);
    clients.push(late);
    late.send({ type: 'join', name: '第九人', code });
    assert.equal((await late.next((m) => m.type === 'error')).code, 'ROOM_FULL');
  } finally {
    for (const client of clients) client.close();
    await server.close();
  }
});

test('Leaving or disconnecting during a round forfeits that runner and can settle the room', async () => {
  const server = await startLanServer({ host: '127.0.0.1', port: 0, countdownMs: 40, tickMs: 10, broadcastMs: 15, logger: null });
  const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
  const clients = [];
  try {
    const host = await TestClient.connect(wsUrl);
    const guest = await TestClient.connect(wsUrl);
    clients.push(host, guest);
    host.send({ type: 'create', name: '留下的人' });
    const hostWelcome = await host.next((m) => m.type === 'welcome');
    const lobby = await host.next(isRoom((r) => r.players.length === 1));
    guest.send({ type: 'join', name: '离开的人', code: lobby.room.code });
    const guestWelcome = await guest.next((m) => m.type === 'welcome');
    await host.next(isRoom((r) => r.players.length === 2));
    host.send({ type: 'start' });
    await host.next(isRoom((r) => r.status === 'racing'));

    host.send({ type: 'progress', coins: 4, distance: 20, lives: 2, alive: true, lane: -1 });
    await host.next(isRoom((r) => r.players.some((p) => p.coins === 4 && p.distance === 20)));

    guest.close();
    const forfeited = await host.next(isRoom((r) => r.players.some((p) => p.id === guestWelcome.selfId && p.connected === false)));
    assert.equal(forfeited.room.status, 'racing');
    const ghost = forfeited.room.players.find((p) => p.id === guestWelcome.selfId);
    assert.equal(ghost.eliminated, true);
    assert.equal(ghost.lives, 0);
    assert.equal(ghost.alive, false);
    assert.equal(forfeited.room.hostId, hostWelcome.selfId);

    host.send({ type: 'progress', coins: 8, distance: 80, lives: 0, eliminated: true, alive: false });
    const results = await host.next(isRoom((r) => r.status === 'results'));
    assert.equal(results.room.players.find((p) => p.id === hostWelcome.selfId).coins, 8);
    assert.equal(results.room.players.find((p) => p.id === guestWelcome.selfId).coins, 0);
  } finally {
    for (const client of clients) client.close();
    await server.close();
  }
});

test('Host configures 2 / 3 / 5 / 10 lives before the round and it persists through rematch', async () => {
  const server = await startLanServer({ host: '127.0.0.1', port: 0, countdownMs: 40, tickMs: 10, broadcastMs: 15, logger: null });
  const wsUrl = `ws://127.0.0.1:${server.port}/ws`;
  const clients = [];
  try {
    const info = await (await fetch(`http://127.0.0.1:${server.port}/api/info`)).json();
    assert.deepEqual(info.lifeOptions, [2, 3, 5, 10]);
    assert.equal(info.maxLives, 2);

    const host = await TestClient.connect(wsUrl);
    const guest = await TestClient.connect(wsUrl);
    clients.push(host, guest);
    host.send({ type: 'create', name: '房主', maxLives: 5 });
    const hostWelcome = await host.next((m) => m.type === 'welcome');
    const lobby = await host.next(isRoom((r) => r.players.length === 1));
    assert.equal(lobby.room.maxLives, 5);
    assert.equal(lobby.room.players[0].lives, 5);

    guest.send({ type: 'join', name: '同事', code: lobby.room.code });
    const guestWelcome = await guest.next((m) => m.type === 'welcome');
    const joined = await guest.next(isRoom((r) => r.players.length === 2));
    assert.ok(joined.room.players.every((p) => p.lives === 5));

    guest.send({ type: 'setLives', maxLives: 10 });
    await guest.next((m) => m.type === 'error' && m.code === 'NOT_HOST');
    host.send({ type: 'setLives', maxLives: 999 });
    await host.next((m) => m.type === 'error' && m.code === 'BAD_LIVES');
    host.send({ type: 'setLives', maxLives: 10 });
    const updated = await guest.next(isRoom((r) => r.maxLives === 10));
    assert.ok(updated.room.players.every((p) => p.lives === 10));

    host.send({ type: 'start' });
    const racing = await host.next(isRoom((r) => r.status === 'racing'));
    assert.ok(racing.room.players.every((p) => p.lives === 10));

    host.send({ type: 'progress', coins: 1, distance: 10, lives: 6, alive: true });
    const hit = await guest.next(isRoom((r) => r.players.some((p) => p.id === hostWelcome.selfId && p.lives === 6)));
    assert.equal(hit.room.players.find((p) => p.id === hostWelcome.selfId).eliminated, false);

    host.send({ type: 'progress', coins: 1, distance: 10, lives: 0, eliminated: true, alive: false });
    guest.send({ type: 'progress', coins: 2, distance: 12, lives: 0, eliminated: true, alive: false });
    const results = await host.next(isRoom((r) => r.status === 'results'));
    assert.equal(results.room.maxLives, 10);
    assert.ok(results.room.players.every((p) => p.id === guestWelcome.selfId || p.lives === 0));

    host.send({ type: 'rematch' });
    const rematch = await host.next(isRoom((r) => r.status === 'countdown' && r.round === 2));
    assert.ok(rematch.room.players.every((p) => p.lives === 10 && !p.eliminated && p.alive));
  } finally {
    for (const client of clients) client.close();
    await server.close();
  }
});
