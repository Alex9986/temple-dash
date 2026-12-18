// Tiny procedural sound engine — no audio files needed.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.ambientStarted = false;
    try {
      this.muted = localStorage.getItem('temple-dash-muted') === '1';
    } catch {
      /* ignore */
    }
  }

  get ready() {
    return !!this.ctx;
  }

  /** Must be called from a user gesture (click / key). */
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.6;
      this.master.connect(this.ctx.destination);
      this.startAmbient();
    } catch {
      this.ctx = null;
    }
  }

  setMuted(muted) {
    this.muted = muted;
    try {
      localStorage.setItem('temple-dash-muted', muted ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (this.master) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.6, this.ctx.currentTime, 0.05);
    }
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  tone(freq, dur, { type = 'sine', gain = 0.15, slideTo = null, delay = 0, attack = 0.008 } = {}) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(this.master);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  noise(dur, { gain = 0.15, filter = 'lowpass', freq = 800, freqTo = null, delay = 0, q = 1 } = {}) {
    if (!this.ctx || this.muted) return;
    const t0 = this.ctx.currentTime + delay;
    const length = Math.floor(this.ctx.sampleRate * dur);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const f = this.ctx.createBiquadFilter();
    f.type = filter;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t0);
    if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.05);
  }

  /** Low jungle wind + distant drum heartbeat, kept very quiet. */
  startAmbient() {
    if (this.ambientStarted || !this.ctx) return;
    this.ambientStarted = true;
    const ctx = this.ctx;

    const length = ctx.sampleRate * 3;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = (Math.random() * 2 - 1) * 0.6;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 320;
    const g = ctx.createGain();
    g.gain.value = 0.045;
    src.connect(f).connect(g).connect(this.master);
    src.start();

    // slow heartbeat drum
    const drum = () => {
      if (!this.ctx) return;
      this.tone(58, 0.22, { type: 'sine', gain: 0.09, slideTo: 34 });
      this.tone(52, 0.2, { type: 'sine', gain: 0.055, slideTo: 30, delay: 0.28 });
    };
    this.drumTimer = setInterval(() => {
      if (!this.muted && this.ctx && this.ctx.state === 'running') drum();
    }, 2400);
  }

  // ------- game sounds -------
  coin(streak = 0) {
    const base = 880 + Math.min(streak, 12) * 45;
    this.tone(base, 0.09, { type: 'triangle', gain: 0.11 });
    this.tone(base * 1.5, 0.16, { type: 'sine', gain: 0.07, delay: 0.035 });
  }

  jump() {
    this.tone(250, 0.18, { type: 'sine', gain: 0.12, slideTo: 520 });
    this.noise(0.12, { gain: 0.035, filter: 'highpass', freq: 1200 });
  }

  slide() {
    this.noise(0.32, { gain: 0.13, filter: 'bandpass', freq: 1600, freqTo: 350, q: 0.8 });
  }

  lane() {
    this.noise(0.08, { gain: 0.045, filter: 'bandpass', freq: 900, freqTo: 1500, q: 0.6 });
  }

  turn() {
    this.tone(420, 0.14, { type: 'triangle', gain: 0.1, slideTo: 640 });
    this.noise(0.2, { gain: 0.06, filter: 'bandpass', freq: 700, freqTo: 1800, q: 0.7 });
  }

  wrong() {
    this.tone(170, 0.14, { type: 'square', gain: 0.05, slideTo: 110 });
  }

  hit() {
    this.noise(0.35, { gain: 0.3, filter: 'lowpass', freq: 900, freqTo: 120 });
    this.tone(90, 0.4, { type: 'sine', gain: 0.28, slideTo: 38 });
    this.tone(180, 0.2, { type: 'sawtooth', gain: 0.08, slideTo: 60 });
  }

  powerup() {
    const notes = [523, 659, 784, 1047];
    notes.forEach((n, i) => this.tone(n, 0.16, { type: 'triangle', gain: 0.11, delay: i * 0.07 }));
  }

  shieldBreak() {
    this.noise(0.25, { gain: 0.18, filter: 'highpass', freq: 600, freqTo: 2400 });
    this.tone(700, 0.25, { type: 'triangle', gain: 0.1, slideTo: 200 });
  }

  boost() {
    this.tone(220, 0.55, { type: 'sawtooth', gain: 0.09, slideTo: 880 });
    this.tone(440, 0.42, { type: 'triangle', gain: 0.1, slideTo: 1320, delay: 0.04 });
    this.noise(0.5, { gain: 0.11, filter: 'bandpass', freq: 500, freqTo: 3200, q: 0.7 });
  }

  start() {
    this.tone(392, 0.18, { type: 'triangle', gain: 0.12 });
    this.tone(523, 0.18, { type: 'triangle', gain: 0.12, delay: 0.11 });
    this.tone(784, 0.32, { type: 'triangle', gain: 0.13, delay: 0.22 });
  }

  gameover() {
    this.tone(330, 0.28, { type: 'triangle', gain: 0.1, slideTo: 196 });
    this.tone(262, 0.32, { type: 'triangle', gain: 0.09, slideTo: 131, delay: 0.2 });
  }

  record() {
    const notes = [523, 659, 784, 1047, 1319];
    notes.forEach((n, i) => this.tone(n, 0.24, { type: 'triangle', gain: 0.09, delay: i * 0.09 }));
  }
}
