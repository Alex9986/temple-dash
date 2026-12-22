import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { ARENA_LIVES, ARENA_LIFE_OPTIONS, BOOST_TIME, NEAR_MISS_COINS } from '../src/config.js';
import {
  ARENA_EVENT_KINDS,
  LINK_KINDS,
  LINK_COOLDOWNS,
  THEME_LENGTH,
  arenaEventText,
} from '../src/mechanics.js';

export const MAX_PLAYERS = 8;
export const PLAYER_LIVES = ARENA_LIVES;
export const ALLOWED_LIVES = ARENA_LIFE_OPTIONS;
export const DEFAULT_PORT = 3000;
export const DEFAULT_COUNTDOWN_MS = 3_000;

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
// Spread the starting formation across the three lanes, host in the centre.
const START_LANES = [0, -1, 1, 0, 1, -1, 0, 1];
const MAX_NAME_LENGTH = 12;
const MAX_COINS = 99_999;
const MAX_DISTANCE = 1_000_000;
const DEFAULT_DIST_DIR = path.resolve(fileURLToPath(new URL('../dist/', import.meta.url)));

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function cleanName(value) {
  if (typeof value !== 'string') return '';
  return Array.from(
    value
      .normalize('NFKC')
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim()
      .replace(/\s+/g, ' '),
  )
    .slice(0, MAX_NAME_LENGTH)
    .join('');
}

function normalizeCode(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function clampInt(value, min, max, fallback = 0) {
  if (!Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function send(ws, payload) {
  if (ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    /* socket went away between the check and the send */
  }
}

function sendError(ws, code, message) {
  send(ws, { type: 'error', code, message });
}

function localAddressScore(name, address) {
  let score = 0;
  if (address.startsWith('192.168.')) score += 4;
  else if (address.startsWith('10.')) score += 3;
  else if (/^172\.(1[6-9]|2\d|3[01])\./.test(address)) score += 2;

  if (/wi-?fi|wlan|无线/i.test(name)) score += 5;
  else if (/ethernet|以太网/i.test(name)) score += 2;
  if (/vethernet|hyper-v|wsl|virtual|vmware|vbox|virtualbox|tailscale|zerotier|docker|loopback|bluetooth/i.test(name)) {
    score -= 10;
  }
  return score;
}

/** LAN URLs ordered so the physical Wi-Fi/Ethernet adapter is shown first. */
export function listLanUrls(port) {
  const candidates = [];
  for (const [name, addresses] of Object.entries(os.networkInterfaces())) {
    for (const info of addresses || []) {
      if (info.family !== 'IPv4' || info.internal) continue;
      if (info.address.startsWith('169.254.')) continue;
      candidates.push({
        name,
        address: info.address,
        score: localAddressScore(name, info.address),
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return candidates.map(({ address }) => `http://${address}:${port}`);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function sendText(res, status, text) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

/**
 * Starts the room server and optionally serves the built game from dist/.
 * Each player runs their own endless track in the browser and sends progress.
 * The server owns rooms, seeds, the start clock, lives, coins and the moment
 * when every player has run out of lives.
 */
export async function startLanServer(options = {}) {
  const host = options.host ?? process.env.HOST ?? '0.0.0.0';
  const requestedPort = options.port ?? Number(process.env.PORT || DEFAULT_PORT);
  const envCountdownSeconds = Number(process.env.COUNTDOWN_SECONDS);
  const countdownMs =
    options.countdownMs ??
    Math.max(0, (Number.isFinite(envCountdownSeconds) && envCountdownSeconds >= 0 ? envCountdownSeconds : DEFAULT_COUNTDOWN_MS / 1000) * 1000);
  const broadcastMs = options.broadcastMs ?? 50;
  const tickMs = options.tickMs ?? 20;
  const distDir = path.resolve(options.distDir ?? DEFAULT_DIST_DIR);
  const logger = options.logger ?? console;
  const rooms = new Map();
  let actualPort = requestedPort;

  function lanUrls() {
    return listLanUrls(actualPort);
  }

  function roomCode() {
    let code;
    do {
      code = Array.from({ length: 4 }, () => ROOM_ALPHABET[randomBytes(1)[0] % ROOM_ALPHABET.length]).join('');
    } while (rooms.has(code));
    return code;
  }

  function newSeed(previous = null) {
    let seed;
    do {
      seed = randomBytes(4).readUInt32LE(0);
    } while (seed === previous);
    return seed;
  }

  function connectedPlayers(room) {
    return [...room.players.values()].filter((p) => p.connected);
  }

  function roomPlayer(ws) {
    if (!ws.roomCode || !ws.playerId) return null;
    const room = rooms.get(ws.roomCode);
    const player = room?.players.get(ws.playerId);
    return room && player ? { room, player } : null;
  }

  function emitEvent(room, player, kind, detail = '') {
    if (!ARENA_EVENT_KINDS.has(kind)) return null;
    const text = arenaEventText(kind, player.name, detail);
    if (!text) return null;
    const event = {
      id: ++room.eventSeq,
      kind,
      text,
      playerId: player.id,
      name: player.name,
      at: Date.now(),
      link: LINK_KINDS.has(kind),
    };
    room.events.push(event);
    if (room.events.length > 8) room.events.splice(0, room.events.length - 8);
    for (const p of room.players.values()) {
      if (p.connected && p.ws) send(p.ws, { type: 'event', event });
    }
    return event;
  }

  function snapshot(room) {
    const now = Date.now();
    let elapsedMs = 0;
    if (room.startAt !== null) {
      const end = room.status === 'results' && room.endedAt !== null ? room.endedAt : now;
      elapsedMs = Math.max(0, end - room.startAt);
    }
    const players = [...room.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      host: p.id === room.hostId,
      connected: p.connected,
      coins: p.coins,
      distance: p.distance,
      lives: p.lives,
      eliminated: p.eliminated,
      lane: p.lane,
      y: p.y,
      sliding: p.sliding,
      alive: p.alive,
      boost: p.boost,
    }));
    return {
      type: 'room',
      now,
      lanUrls: lanUrls(),
      room: {
        code: room.code,
        status: room.status,
        hostId: room.hostId,
        seed: room.seed,
        startAt: room.startAt,
        endedAt: room.endedAt,
        elapsedMs,
        countdownMs: room.countdownMs,
        maxLives: room.maxLives,
        round: room.round,
        events: room.events.slice(-8),
        linkEffect: room.linkEffect && room.linkEffect.until > now ? room.linkEffect : null,
        players,
      },
    };
  }

  function broadcastRoom(room) {
    if (!rooms.has(room.code)) return;
    const payload = snapshot(room);
    for (const p of room.players.values()) {
      if (p.ws) send(p.ws, payload);
    }
  }

  function assignHost(room) {
    if (room.hostId && connectedPlayers(room).some((p) => p.id === room.hostId)) return;
    const next = connectedPlayers(room)[0];
    room.hostId = next?.id ?? null;
  }

  function addPlayer(ws, room, name) {
    const usedColors = new Set([...room.players.values()].map((p) => p.color));
    let color = 0;
    while (usedColors.has(color) && color < MAX_PLAYERS) color++;
    if (color >= MAX_PLAYERS) return null;
    const id = randomUUID();
    const player = {
      id,
      name,
      color,
      connected: true,
      ws,
      coins: 0,
      distance: 0,
      lives: room.maxLives,
      eliminated: false,
      lane: 0,
      y: 0,
      sliding: false,
      alive: true,
      boost: 0,
      lastEventAt: 0,
    };
    room.players.set(id, player);
    if (!room.hostId) room.hostId = id;
    ws.roomCode = room.code;
    ws.playerId = id;
    return player;
  }

  function resetPlayerForRound(player, index, maxLives) {
    player.coins = 0;
    player.distance = 0;
    player.lives = maxLives;
    player.eliminated = false;
    player.alive = true;
    player.lane = START_LANES[index % START_LANES.length];
    player.y = 0;
    player.sliding = false;
    player.boost = 0;
  }

  function startRound(room) {
    if (room.status === 'results') {
      for (const [id, player] of room.players) {
        if (!player.connected) room.players.delete(id);
      }
      assignHost(room);
    }
    const ready = connectedPlayers(room);
    if (ready.length < 2) return { code: 'NOT_ENOUGH_PLAYERS', message: '至少需要 2 位同事才能开始金币竞技' };

    const now = Date.now();
    room.round += 1;
    room.seed = newSeed(room.seed);
    room.status = 'countdown';
    room.startAt = now + room.countdownMs;
    room.endedAt = null;
    room.lastBroadcastAt = 0;
    room.events = [];
    room.linkEffect = null;
    room.lastLinkAt = 0;
    let index = 0;
    for (const player of room.players.values()) {
      resetPlayerForRound(player, index++, room.maxLives);
      player.lastEventAt = 0;
    }
    broadcastRoom(room);
    return null;
  }

  function finishRound(room) {
    if (room.status !== 'racing') return;
    room.status = 'results';
    room.endedAt = Date.now();
    room.lastBroadcastAt = 0;
    broadcastRoom(room);
  }

  /** Endless race: the finish trigger is every connected player losing both lives. */
  function maybeFinishRound(room) {
    if (room.status !== 'racing') return false;
    const connected = connectedPlayers(room);
    if (connected.length > 0 && connected.every((p) => p.eliminated)) {
      finishRound(room);
      return true;
    }
    return false;
  }

  function leaveRoom(ws) {
    const session = roomPlayer(ws);
    ws.roomCode = null;
    ws.playerId = null;
    if (!session) return;
    const { room, player } = session;
    if (room.status === 'lobby' || room.status === 'results') {
      room.players.delete(player.id);
      assignHost(room);
      if (connectedPlayers(room).length === 0) {
        rooms.delete(room.code);
        return;
      }
      broadcastRoom(room);
      return;
    }

    // Countdown/racing: a closed tab forfeits the run but keeps its coin count
    // visible to the remaining players. If it was the last active runner, the
    // round can now settle.
    player.connected = false;
    player.ws = null;
    player.alive = false;
    player.eliminated = true;
    player.lives = 0;
    assignHost(room);
    if (connectedPlayers(room).length === 0) {
      rooms.delete(room.code);
      return;
    }
    if (!maybeFinishRound(room)) broadcastRoom(room);
  }

  function handleMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return sendError(ws, 'BAD_MESSAGE', '消息格式不正确');
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'ping') {
      send(ws, { type: 'pong', t0: msg.t0, t1: Date.now() });
      return;
    }

    if (msg.type === 'create') {
      if (ws.roomCode) return sendError(ws, 'ALREADY_IN_ROOM', '你已经在一个房间里了');
      const name = cleanName(msg.name);
      if (!name) return sendError(ws, 'NAME_REQUIRED', '请先输入昵称');
      const room = {
        code: roomCode(),
        status: 'lobby',
        hostId: null,
        seed: null,
        startAt: null,
        endedAt: null,
        countdownMs,
        maxLives: ALLOWED_LIVES.includes(msg.maxLives) ? msg.maxLives : PLAYER_LIVES,
        round: 0,
        lastBroadcastAt: 0,
        eventSeq: 0,
        events: [],
        linkEffect: null,
        lastLinkAt: 0,
        createdAt: Date.now(),
        players: new Map(),
      };
      rooms.set(room.code, room);
      const player = addPlayer(ws, room, name);
      send(ws, { type: 'welcome', selfId: player.id, roomCode: room.code });
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'join') {
      if (ws.roomCode) return sendError(ws, 'ALREADY_IN_ROOM', '你已经在一个房间里了');
      const name = cleanName(msg.name);
      if (!name) return sendError(ws, 'NAME_REQUIRED', '请先输入昵称');
      const code = normalizeCode(msg.code);
      const room = rooms.get(code);
      if (!room) return sendError(ws, 'ROOM_NOT_FOUND', '找不到这个房间，请检查房间码');
      if (room.status !== 'lobby') return sendError(ws, 'ROUND_IN_PROGRESS', '本局已经开始，请等房主开下一局后再加入');
      if ([...room.players.values()].some((p) => p.name.toLowerCase() === name.toLowerCase())) {
        return sendError(ws, 'NAME_TAKEN', '这个昵称已有人使用，换一个吧');
      }
      if (room.players.size >= MAX_PLAYERS) return sendError(ws, 'ROOM_FULL', '房间已满（最多 8 人）');
      const player = addPlayer(ws, room, name);
      if (!player) return sendError(ws, 'ROOM_FULL', '房间已满（最多 8 人）');
      send(ws, { type: 'welcome', selfId: player.id, roomCode: room.code });
      broadcastRoom(room);
      return;
    }

    const session = roomPlayer(ws);
    if (!session) {
      if (msg.type === 'start' || msg.type === 'rematch' || msg.type === 'progress') {
        sendError(ws, 'NOT_IN_ROOM', '你还没有加入房间');
      }
      return;
    }
    const { room, player } = session;

    if (msg.type === 'setLives') {
      if (room.hostId !== player.id) return sendError(ws, 'NOT_HOST', '只有房主可以调整生命数');
      if (room.status !== 'lobby') return sendError(ws, 'BAD_STATE', '本局已开始，下一局前才能调整生命数');
      if (!ALLOWED_LIVES.includes(msg.maxLives)) return sendError(ws, 'BAD_LIVES', '生命数只能是 2 / 3 / 5 / 10');
      if (room.maxLives === msg.maxLives) return;
      room.maxLives = msg.maxLives;
      for (const p of room.players.values()) p.lives = room.maxLives;
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'start') {
      if (room.hostId !== player.id) return sendError(ws, 'NOT_HOST', '只有房主可以开始');
      if (room.status !== 'lobby') return sendError(ws, 'BAD_STATE', '本局已经开始了');
      const error = startRound(room);
      if (error) return sendError(ws, error.code, error.message);
      return;
    }

    if (msg.type === 'rematch') {
      if (room.hostId !== player.id) return sendError(ws, 'NOT_HOST', '只有房主可以再来一局');
      if (room.status !== 'results') return sendError(ws, 'BAD_STATE', '本局还没有结束');
      const error = startRound(room);
      if (error) return sendError(ws, error.code, error.message);
      return;
    }

    if (msg.type === 'progress') {
      if (room.status !== 'racing' || !player.connected) return;
      player.coins = clampInt(msg.coins, 0, MAX_COINS, player.coins);
      if (Number.isFinite(msg.distance)) {
        player.distance = Math.round(Math.max(0, Math.min(MAX_DISTANCE, msg.distance)) * 100) / 100;
      }
      if (msg.lane === -1 || msg.lane === 0 || msg.lane === 1) player.lane = msg.lane;
      if (Number.isFinite(msg.y)) player.y = Math.max(0, Math.min(6, msg.y));
      if (typeof msg.sliding === 'boolean') player.sliding = msg.sliding;
      if (typeof msg.alive === 'boolean') player.alive = msg.alive;
      if (Number.isFinite(msg.boost)) {
        player.boost = Math.round(Math.max(0, Math.min(BOOST_TIME, msg.boost)) * 100) / 100;
      }
      // Lives only ever go down within a round, no matter what a client sends.
      const prevLives = player.lives;
      if (Number.isFinite(msg.lives)) {
        player.lives = Math.min(player.lives, clampInt(msg.lives, 0, room.maxLives, player.lives));
      }
      if (player.lives === 0 || msg.eliminated === true) {
        player.eliminated = true;
        player.lives = 0;
        player.alive = false;
      }
      if (player.eliminated) player.alive = false;
      if (player.lives < prevLives) {
        emitEvent(room, player, player.eliminated ? 'out' : 'hit');
      }
      maybeFinishRound(room);
      return;
    }

    if (msg.type === 'event') {
      if (room.status !== 'racing' || !player.connected) return;
      if (!ARENA_EVENT_KINDS.has(msg.kind) || LINK_KINDS.has(msg.kind)) {
        return sendError(ws, 'BAD_KIND', '未知事件类型');
      }
      const now = Date.now();
      if (now - player.lastEventAt < 700) return;
      player.lastEventAt = now;
      const detail = typeof msg.detail === 'string' ? msg.detail.slice(0, 16) : '';
      emitEvent(room, player, msg.kind, detail);
      return;
    }

    if (msg.type === 'link') {
      if (room.status !== 'racing' || !player.connected) {
        return sendError(ws, 'BAD_STATE', '本局进行中才能使用联动道具');
      }
      if (!LINK_KINDS.has(msg.kind)) return sendError(ws, 'BAD_KIND', '未知联动道具');
      const now = Date.now();
      const cooldown = LINK_COOLDOWNS[msg.kind] ?? 12_000;
      if (now - room.lastLinkAt < cooldown) {
        return sendError(ws, 'LINK_COOLDOWN', '联动道具冷却中，请稍后再试');
      }
      if (msg.kind === 'coinRain') {
        room.lastLinkAt = now;
        room.linkEffect = { kind: 'coinRain', at: now, until: now + 8000 };
        emitEvent(room, player, 'coinRain');
        broadcastRoom(room);
        return;
      }
      const targets = connectedPlayers(room).filter((p) => !p.eliminated && p.id !== player.id);
      if (targets.length === 0) return sendError(ws, 'NO_TARGET', '当前没有可补给的同事');
      targets.sort((a, b) => a.coins - b.coins || a.distance - b.distance);
      room.lastLinkAt = now;
      room.linkEffect = { kind: 'rescue', at: now, until: now + 4000, targetId: targets[0].id };
      emitEvent(room, player, 'rescue');
      broadcastRoom(room);
      return;
    }

    if (msg.type === 'leave') {
      leaveRoom(ws);
      send(ws, { type: 'left' });
    }
  }

  async function serveStatic(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return sendText(res, 405, 'Method Not Allowed');
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      return sendText(res, 400, 'Bad Request');
    }
    if (pathname === '/') pathname = '/index.html';
    const filePath = path.resolve(distDir, `.${pathname}`);
    if (filePath !== distDir && !filePath.startsWith(distDir + path.sep)) return sendText(res, 403, 'Forbidden');

    let stat;
    try {
      stat = await fs.promises.stat(filePath);
    } catch {
      return sendText(res, 404, 'Not Found');
    }
    if (!stat.isFile()) return sendText(res, 404, 'Not Found');
    const headers = {
      'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': pathname === '/index.html' ? 'no-store' : 'public, max-age=0, must-revalidate',
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath)
      .on('error', () => res.destroy())
      .pipe(res);
  }

  const httpServer = http.createServer((req, res) => {
    let pathname = '';
    try {
      pathname = new URL(req.url, 'http://localhost').pathname;
    } catch {
      return sendText(res, 400, 'Bad Request');
    }
    if (pathname === '/api/info') {
      return sendJson(res, 200, {
        name: '古庙狂奔 · 局域网金币竞技',
        lanUrls: lanUrls(),
        countdownMs,
        maxPlayers: MAX_PLAYERS,
        maxLives: PLAYER_LIVES,
        lifeOptions: ALLOWED_LIVES,
        boostSeconds: BOOST_TIME,
        nearMissCoins: NEAR_MISS_COINS,
        themeLength: THEME_LENGTH,
        linkCooldowns: LINK_COOLDOWNS,
      });
    }
    serveStatic(req, res).catch((error) => {
      logger?.error?.('[temple-dash] static file error', error);
      if (!res.headersSent) sendText(res, 500, 'Internal Server Error');
      else res.destroy();
    });
  });

  const wss = new WebSocketServer({ server: httpServer, path: '/ws', maxPayload: 16 * 1024 });
  wss.on('connection', (ws) => {
    ws.isAlive = true;
    ws.roomCode = null;
    ws.playerId = null;
    ws.on('pong', () => {
      ws.isAlive = true;
    });
    ws.on('message', (raw) => {
      try {
        handleMessage(ws, raw);
      } catch (error) {
        logger?.error?.('[temple-dash] websocket message error', error);
      }
    });
    ws.on('close', () => leaveRoom(ws));
    ws.on('error', () => {});
  });

  const tickTimer = setInterval(() => {
    const now = Date.now();
    for (const room of [...rooms.values()]) {
      if (room.status === 'countdown' && now >= room.startAt) {
        room.status = 'racing';
        room.lastBroadcastAt = 0;
        broadcastRoom(room);
      }
      if (room.status === 'racing' && now - room.lastBroadcastAt >= broadcastMs) {
        room.lastBroadcastAt = now;
        broadcastRoom(room);
      }
    }
  }, Math.max(5, tickMs));

  const heartbeatTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      try {
        ws.ping();
      } catch {
        /* ignore */
      }
    }
  }, 15_000);
  unrefTimers(tickTimer, heartbeatTimer);

  await new Promise((resolve, reject) => {
    const onError = (error) => {
      httpServer.off('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      httpServer.off('error', onError);
      resolve();
    };
    httpServer.once('error', onError);
    httpServer.once('listening', onListening);
    httpServer.listen(requestedPort, host);
  });
  actualPort = httpServer.address().port;

  return {
    server: httpServer,
    wss,
    rooms,
    port: actualPort,
    host,
    countdownMs,
    get lanUrls() {
      return lanUrls();
    },
    async close() {
      clearInterval(tickTimer);
      clearInterval(heartbeatTimer);
      for (const ws of wss.clients) ws.terminate();
      httpServer.closeAllConnections?.();
      await new Promise((resolve) => wss.close(() => resolve()));
      await new Promise((resolve) => httpServer.close(() => resolve()));
    },
  };
}

function unrefTimers(...timers) {
  for (const timer of timers) timer.unref?.();
}
