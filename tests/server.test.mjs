import test from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { COOP_DOWN_PENALTY, distanceAtElapsed } from '../src/config.js';
import { startLanServer } from '../server/lan-server.js';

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

test('LAN server runs a shared-clock round, ranks the team and rematches', async () => {
  const server = await startLanServer({
    host: '127.0.0.1',
    port: 0,
    roundMs: 550,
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
    assert.equal(info.roundMs, 550);
    assert.ok(Array.isArray(info.lanUrls));

    const html = await (await fetch(`${httpBase}/`)).text();
    assert.match(html, /Temple Dash/);
    assert.match(html, /lobbyScreen/);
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
    assert.equal(lobbyOne.room.players[0].host, true);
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
    const notHost = await guest.next((m) => m.type === 'error');
    assert.equal(notHost.code, 'NOT_HOST');

    host.send({ type: 'start' });
    const countdown = await host.next(isRoom((r) => r.status === 'countdown'));
    const guestCountdown = await guest.next(isRoom((r) => r.status === 'countdown'));
    const seed = countdown.room.seed;
    assert.ok(Number.isInteger(seed));
    assert.equal(guestCountdown.room.seed, seed);
    assert.equal(countdown.room.players.length, 2);
    assert.equal(countdown.room.teamScore, 0);
    assert.deepEqual(
      countdown.room.players.map((p) => p.lane),
      [0, -1],
      'the starting formation spreads the host and guest across lanes',
    );

    const racing = await host.next(isRoom((r) => r.status === 'racing'));
    assert.equal(racing.room.seed, seed);
    assert.equal(racing.room.distance, 0);

    host.send({ type: 'progress', coins: 3, downs: 0, lane: -1, y: 2.5, sliding: false, alive: true });
    guest.send({ type: 'progress', coins: 1, downs: 2, lane: 0, y: 0, sliding: true, alive: false });
    const live = await host.next(isRoom((r) => r.players.some((p) => p.id === guestWelcome.selfId && p.downs === 2)));
    const liveHost = live.room.players.find((p) => p.id === hostWelcome.selfId);
    const liveGuest = live.room.players.find((p) => p.id === guestWelcome.selfId);
    assert.equal(liveHost.lane, -1);
    assert.equal(liveHost.y, 2.5);
    assert.equal(liveHost.alive, true);
    assert.equal(liveGuest.sliding, true);
    assert.equal(liveGuest.alive, false);
    assert.equal(liveHost.score, Math.max(0, live.room.distance + 3 * 10));
    assert.equal(liveGuest.score, Math.max(0, live.room.distance + 1 * 10 - 2 * COOP_DOWN_PENALTY));
    assert.equal(live.room.teamScore, liveHost.score + liveGuest.score);

    const results = await host.next(isRoom((r) => r.status === 'results'), 4000);
    const guestResults = await guest.next(isRoom((r) => r.status === 'results'), 4000);
    assert.equal(results.room.seed, seed);
    assert.equal(results.room.durationMs, 550);
    assert.equal(results.room.distance, Math.floor(distanceAtElapsed(550 / 1000)));
    assert.equal(guestResults.room.distance, results.room.distance);
    assert.ok(results.room.endsAt > results.room.startAt);
    const finalHost = results.room.players.find((p) => p.id === hostWelcome.selfId);
    const finalGuest = results.room.players.find((p) => p.id === guestWelcome.selfId);
    assert.equal(finalHost.score, Math.max(0, results.room.distance + 30));
    assert.equal(finalGuest.score, Math.max(0, results.room.distance + 10 - 50));
    assert.equal(results.room.teamScore, finalHost.score + finalGuest.score);
    assert.ok(finalHost.score > finalGuest.score);

    guest.send({ type: 'rematch' });
    assert.equal((await guest.next((m) => m.type === 'error')).code, 'NOT_HOST');

    host.send({ type: 'rematch' });
    const rematch = await host.next(isRoom((r) => r.status === 'countdown' && r.round === 2));
    const rematchGuest = await guest.next(isRoom((r) => r.status === 'countdown' && r.round === 2));
    assert.notEqual(rematch.room.seed, seed);
    assert.equal(rematchGuest.room.seed, rematch.room.seed);
    assert.ok(rematch.room.players.every((p) => p.score === 0 && p.coins === 0 && p.downs === 0 && p.alive));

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

test('LAN server validates joins, enforces the 8-seat limit and transfers host', async () => {
  const server = await startLanServer({
    host: '127.0.0.1',
    port: 0,
    roundMs: 5000,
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

    const late = await TestClient.connect(wsUrl);
    clients.push(late);
    late.send({ type: 'join', name: '第九人', code });
    assert.equal((await late.next((m) => m.type === 'error')).code, 'ROOM_FULL');
  } finally {
    for (const client of clients) client.close();
    await server.close();
  }
});
