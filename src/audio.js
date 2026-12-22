// Tiny procedural sound engine — no audio files needed.
// All SFX and the layered adaptive BGM are synthesised with WebAudio.

const PENTATONIC = [146.83, 174.61, 196.0, 220.0, 261.63, 293.66, 349.23, 392.0, 440.0, 523.25];
const MELODY_A = [5, -1, 7, 8, -1, 7, 5, -1, 3, -1, 5, 7, -1, 5, 3, -1];
const MELODY_B = [7, -1, 8, 9, -1, 8, 7, 5, -1, 3, 5, -1, 7, 5, 3, -1];
const MUSIC_LEVELS = { off: 0, title: 0.22, play: 0.34, boost: 0.44, spectate: 0.18, results: 0.2 };

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.musicBus = null;
    this.sfxBus = null;
    this.noiseBuffer = null;
    this.muted = false;
    this.ambientStarted = false;
    this.musicMode = 'off';
    this.musicTimer = null;
    this.nextStepTime = 0;
    this.step = 0;
    this.bpm = 104;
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
      if (this.musicMode !== 'off') this._startMusicTimer();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.6;
      this.master.connect(this.ctx.destination);
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = MUSIC_LEVELS[this.musicMode] ?? 0.34;
      this.musicBus.connect(this.master);
      this.sfxBus = this.ctx.createGain();
      this.sfxBus.gain.value = 1;
      this.sfxBus.connect(this.master);
      this.noiseBuffer = this._makeNoiseBuffer(1);
      this.startAmbient();
      if (this.musicMode !== 'off') this._startMusicTimer();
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

  _makeNoiseBuffer(seconds) {
    const length = Math.floor(this.ctx.sampleRate * seconds);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }

  /** Briefly lower the music bed so coin / hit SFX stay crisp. */
  _duckMusic() {
    if (!this.musicBus || !this.ctx || this.musicMode === 'off') return;
    const now = this.ctx.currentTime;
    const level = MUSIC_LEVELS[this.musicMode] ?? 0.34;
    const g = this.musicBus.gain;
    g.cancelScheduledValues(now);
    g.setTargetAtTime(level * 0.45, now, 0.015);
    g.setTargetAtTime(level, now + 0.14, 0.12);
  }

  tone(freq, dur, { type = 'sine', gain = 0.15, slideTo = null, delay = 0, attack = 0.008, bus = null } = {}) {
    if (!this.ctx || this.muted) return;
    if (!bus) {
      this._duckMusic();
      bus = this.sfxBus;
    }
    const t0 = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    osc.connect(g).connect(bus);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  noise(dur, { gain = 0.15, filter = 'lowpass', freq = 800, freqTo = null, delay = 0, q = 1, bus = null } = {}) {
    if (!this.ctx || this.muted) return;
    if (!bus) {
      this._duckMusic();
      bus = this.sfxBus;
    }
    const t0 = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = filter;
    f.Q.value = q;
    f.frequency.setValueAtTime(freq, t0);
    if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, t0 + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(bus);
    src.start(t0, Math.random() * 0.4, dur + 0.04);
    src.stop(t0 + dur + 0.05);
  }

  /** Low jungle wind bed; the rhythmic layers live in the BGM sequencer. */
  startAmbient() {
    if (this.ambientStarted || !this.ctx) return;
    this.ambientStarted = true;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 320;
    const g = ctx.createGain();
    g.gain.value = 0.045;
    src.connect(f).connect(g).connect(this.master);
    src.start();
  }

  // ------------------------------------------------------------- adaptive BGM

  setMusicMode(mode) {
    if (!(mode in MUSIC_LEVELS)) return;
    if (this.musicMode === mode) return;
    this.musicMode = mode;
    if (!this.ctx) return;
    const level = MUSIC_LEVELS[mode];
    this.musicBus.gain.setTargetAtTime(level, this.ctx.currentTime, 0.08);
    if (mode === 'off') this._stopMusicTimer();
    else this._startMusicTimer();
  }

  setMusicSpeed(speed, boosting = false) {
    const s = Number.isFinite(speed) ? speed : 16;
    this.bpm = Math.max(96, Math.min(148, 96 + (s - 16) * 2.1 + (boosting ? 18 : 0)));
  }

  _startMusicTimer() {
    if (this.musicTimer || !this.ctx) return;
    this.nextStepTime = this.ctx.currentTime + 0.06;
    this.musicTimer = setInterval(() => this._scheduleMusic(), 25);
  }

  _stopMusicTimer() {
    if (!this.musicTimer) return;
    clearInterval(this.musicTimer);
    this.musicTimer = null;
  }

  _scheduleMusic() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || this.musicMode === 'off') return;
    const stepDur = 60 / this.bpm / 4; // sixteenth notes
    if (this.nextStepTime < ctx.currentTime - 0.5) this.nextStepTime = ctx.currentTime + 0.04;
    while (this.nextStepTime < ctx.currentTime + 0.14) {
      this._scheduleStep(this.step, this.nextStepTime, stepDur);
      this.step = (this.step + 1) % 32;
      this.nextStepTime += stepDur;
    }
  }

  _scheduleStep(step, t, stepDur) {
    const bus = this.musicBus;
    const mode = this.musicMode;
    const active = mode === 'play' || mode === 'boost';
    const b = step % 16;
    const bar = Math.floor(step / 16);
    const melody = bar === 0 ? MELODY_A : MELODY_B;

    const voice = (freq, dur, opts = {}) =>
      this.tone(freq, dur, { ...opts, delay: t - this.ctx.currentTime, bus });
    const hit = (dur, opts = {}) =>
      this.noise(dur, { ...opts, delay: t - this.ctx.currentTime, bus });

    // Deep frame drum on the downbeats; boost adds a driving offbeat kick.
    if (b === 0 || b === 8 || (mode === 'boost' && b === 14)) {
      voice(96, 0.17, { type: 'sine', gain: active ? 0.3 : 0.16, slideTo: 42 });
    }
    // Hand-drum syncopation.
    if (b === 4 || b === 12 || (active && (b === 7 || b === 10))) {
      voice(168, 0.1, { type: 'triangle', gain: active ? 0.13 : 0.07, slideTo: 96 });
      if (active) hit(0.06, { gain: 0.055, filter: 'bandpass', freq: 760, q: 1.2 });
    }
    // Shaker sixteenths during a run.
    if (active && b % 2 === 1) {
      hit(0.04, { gain: mode === 'boost' ? 0.05 : 0.032, filter: 'highpass', freq: 5200 });
    }
    if (mode === 'boost' && b % 4 === 3) {
      hit(0.07, { gain: 0.07, filter: 'bandpass', freq: 2100, q: 0.9 });
    }

    // Bass pulse in D minor pentatonic.
    if (b === 0 || b === 6 || b === 8 || b === 14) {
      const bass = b >= 8 ? PENTATONIC[2] : PENTATONIC[0];
      voice(bass / 2, stepDur * 3.2, { type: 'triangle', gain: active ? 0.15 : 0.08, attack: 0.012 });
    }

    // Plucked melody. Sparse on title / spectate / results.
    const note = melody[b];
    if (note >= 0) {
      const sparse = !active && (b === 0 || b === 8);
      if (active || sparse) {
        const freq = PENTATONIC[note] * (mode === 'boost' && b % 4 === 0 ? 2 : 1);
        voice(freq, stepDur * (active ? 2.6 : 4.5), {
          type: 'triangle',
          gain: active ? 0.11 : 0.06,
          attack: 0.01,
        });
        if (active) {
          voice(freq * 2, stepDur * 1.2, { type: 'sine', gain: 0.035, attack: 0.005 });
        }
      }
    }
  }

  // ------- game sounds -------
  coin(streak = 0) {
    const base = 880 + Math.min(streak, 12) * 45;
    this.tone(base, 0.09, { type: 'triangle', gain: 0.11 });
    this.tone(base * 1.5, 0.16, { type: 'sine', gain: 0.07, delay: 0.035 });
  }

  nearMiss() {
    this.noise(0.12, { gain: 0.08, filter: 'bandpass', freq: 2400, freqTo: 800, q: 1.1 });
    this.tone(740, 0.08, { type: 'triangle', gain: 0.08, slideTo: 1180 });
    this.tone(1180, 0.1, { type: 'sine', gain: 0.06, delay: 0.06 });
  }

  crumble() {
    this.noise(0.3, { gain: 0.2, filter: 'lowpass', freq: 1400, freqTo: 180 });
    this.tone(120, 0.26, { type: 'sawtooth', gain: 0.08, slideTo: 46 });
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

  /** Shoulder-to-shoulder bump with a teammate (no life loss on its own). */
  bump() {
    this.noise(0.16, { gain: 0.16, filter: 'lowpass', freq: 900, freqTo: 260 });
    this.tone(150, 0.16, { type: 'triangle', gain: 0.14, slideTo: 75 });
    this.tone(230, 0.09, { type: 'square', gain: 0.045, slideTo: 110, delay: 0.02 });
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
