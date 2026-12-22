// Browser-side WebSocket client and arena appearance helpers.
// The Node server only needs each player's colour INDEX, so the palette lives
// here while the server uses the same fixed number of colour slots.

export const PLAYER_COLORS = [
  { shirt: '#2fb7a4', shirtDark: '#1f776c', scarf: '#ffe4a6' }, // teal
  { shirt: '#ff695e', shirtDark: '#b43e39', scarf: '#ffe0b0' }, // coral
  { shirt: '#f2c94c', shirtDark: '#9b7b22', scarf: '#fff7d6' }, // gold
  { shirt: '#9b7bff', shirtDark: '#5e48b0', scarf: '#ffe2a1' }, // violet
  { shirt: '#3e9fff', shirtDark: '#2764ad', scarf: '#e6f5ff' }, // blue
  { shirt: '#ff76b7', shirtDark: '#b23d7a', scarf: '#ffe3ef' }, // pink
  { shirt: '#93d64f', shirtDark: '#5a8d2d', scarf: '#ffefb0' }, // lime
  { shirt: '#ff9f43', shirtDark: '#b36622', scarf: '#fff1c7' }, // orange
];

export const MAX_PLAYERS = PLAYER_COLORS.length;

export function paletteFor(index) {
  return PLAYER_COLORS[((Number(index) || 0) % PLAYER_COLORS.length + PLAYER_COLORS.length) % PLAYER_COLORS.length];
}

export function sanitizeRoomCode(value) {
  return String(value ?? '')
    .toUpperCase()
    .replace(/[^A-Z]/g, '')
    .slice(0, 4);
}

function defaultSocketUrl() {
  const scheme = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${scheme}//${window.location.host}/ws`;
}

/**
 * Tiny protocol client. It also estimates the server clock with ping/pong
 * samples (the lowest-RTT samples win) so all PCs compute nearly the same
 * shared progress and countdown.
 */
export class LanClient {
  constructor(url = defaultSocketUrl()) {
    this.url = url;
    this.socket = null;
    this.connected = false;
    this.manualClose = false;
    this.selfId = null;
    this.roomCode = null;
    this.room = null;
    this.lanUrls = [];
    this.clockOffset = 0;
    this.clockSamples = [];
    this.pingTimer = null;
    this.onRoom = null;
    this.onWelcome = null;
    this.onError = null;
    this.onClose = null;
    this.onOpen = null;
    this.onEvent = null;
  }

  connect() {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) return Promise.resolve();
    if (this.socket) {
      this.manualClose = true;
      this.socket.close();
    }
    this.manualClose = false;
    this.clockSamples = [];
    this.clockOffset = 0;
    const socket = new WebSocket(this.url);
    this.socket = socket;

    return new Promise((resolve, reject) => {
      let opened = false;
      socket.onopen = () => {
        if (this.socket !== socket) return;
        opened = true;
        this.connected = true;
        this.sendPing();
        clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => this.sendPing(), 2000);
        this.onOpen?.();
        resolve();
      };
      socket.onmessage = (event) => {
        if (this.socket !== socket) return;
        this.handleMessage(event.data);
      };
      socket.onerror = () => {
        if (!opened) reject(new Error('无法连接到主机'));
      };
      socket.onclose = () => {
        // Always settle a pending connect (e.g. the user clicked Back while
        // the handshake was still in flight), even if this socket is stale.
        if (!opened) reject(new Error('连接已取消'));
        if (this.socket !== socket) return;
        clearInterval(this.pingTimer);
        this.pingTimer = null;
        this.connected = false;
        this.socket = null;
        if (opened && !this.manualClose) this.onClose?.();
      };
    });
  }

  close() {
    this.manualClose = true;
    clearInterval(this.pingTimer);
    this.pingTimer = null;
    this.connected = false;
    const socket = this.socket;
    this.socket = null;
    try {
      socket?.close();
    } catch {
      /* already closed */
    }
  }

  send(payload) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(payload));
    return true;
  }

  sendPing() {
    this.send({ type: 'ping', t0: Date.now() });
  }

  create(name, maxLives = null) {
    return this.send({ type: 'create', name, maxLives });
  }

  setLives(maxLives) {
    return this.send({ type: 'setLives', maxLives });
  }

  join(code, name) {
    return this.send({ type: 'join', code, name });
  }

  start() {
    return this.send({ type: 'start' });
  }

  rematch() {
    return this.send({ type: 'rematch' });
  }

  leave() {
    return this.send({ type: 'leave' });
  }

  sendProgress(state) {
    return this.send({ type: 'progress', ...state });
  }

  sendEvent(kind, detail = '') {
    return this.send({ type: 'event', kind, detail });
  }

  sendLink(kind) {
    return this.send({ type: 'link', kind });
  }

  /** Best-estimate current server wall-clock time in ms. */
  serverNow() {
    return Date.now() + this.clockOffset;
  }

  handleMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'pong') {
      if (!Number.isFinite(msg.t0) || !Number.isFinite(msg.t1)) return;
      const received = Date.now();
      const rtt = received - msg.t0;
      if (rtt < 0 || rtt > 5000) return;
      this.clockSamples.push({
        rtt,
        offset: msg.t1 - (msg.t0 + received) / 2,
        at: received,
      });
      this.clockSamples = this.clockSamples.filter((s) => received - s.at < 30_000).slice(-12);
      const best = [...this.clockSamples].sort((a, b) => a.rtt - b.rtt).slice(0, 3);
      const offsets = best.map((s) => s.offset).sort((a, b) => a - b);
      const middle = Math.floor(offsets.length / 2);
      this.clockOffset = offsets.length % 2 ? offsets[middle] : (offsets[middle - 1] + offsets[middle]) / 2;
      return;
    }

    if (msg.type === 'welcome') {
      this.selfId = msg.selfId;
      this.roomCode = msg.roomCode;
      this.onWelcome?.(msg);
      return;
    }

    if (msg.type === 'room') {
      // Before the first pong arrives, a snapshot timestamp is a useful rough
      // estimate; once ping samples exist they take over.
      if (this.clockSamples.length === 0 && Number.isFinite(msg.now)) {
        this.clockOffset = msg.now - Date.now();
      }
      this.room = msg.room;
      this.lanUrls = Array.isArray(msg.lanUrls) ? msg.lanUrls : [];
      this.onRoom?.(msg.room);
      return;
    }

    if (msg.type === 'event' && msg.event) {
      this.onEvent?.(msg.event);
      return;
    }

    if (msg.type === 'error') {
      this.onError?.(msg);
    }
  }
}
