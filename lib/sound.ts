'use client';

// Every sound is synthesised with the Web Audio API: no audio files, no licensing.
// Only the phone with sound turned on plays anything (normally the host's, on a speaker).

export type SoundMode = 'off' | 'sfx' | 'beat';

const KEY = 'sipsy:sound';

export function loadSoundMode(): SoundMode {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === 'sfx' || v === 'beat' ? v : 'off';
  } catch {
    return 'off';
  }
}

export function saveSoundMode(mode: SoundMode) {
  try {
    window.localStorage.setItem(KEY, mode);
  } catch {
    /* private mode – the setting just won't stick */
  }
}

interface ToneOpts {
  type?: OscillatorType;
  gain?: number;
  at?: number;
  to?: number;
  attack?: number;
}

interface NoiseOpts {
  gain?: number;
  at?: number;
  freq?: number;
  to?: number;
  filter?: BiquadFilterType;
}

const BASS = [55, 0, 0, 55, 0, 0, 65.41, 0, 55, 0, 0, 55, 0, 73.42, 0, 0];

class Synth {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private beatTimer: ReturnType<typeof setInterval> | null = null;
  private nextNote = 0;
  private step = 0;
  private intensity: () => number = () => 0;

  get ready(): boolean {
    return this.ctx?.state === 'running';
  }

  /** Must run inside a tap/click the first time (browsers block audio until then). */
  unlock(): boolean {
    try {
      // iOS Safari: play through the speaker even with the silent switch on.
      const nav = navigator as Navigator & { audioSession?: { type: string } };
      if (nav.audioSession) nav.audioSession.type = 'playback';
      if (!this.ctx) {
        const w = window as Window & { webkitAudioContext?: typeof AudioContext };
        const Ctx = window.AudioContext ?? w.webkitAudioContext;
        if (!Ctx) return false;
        const ctx = new Ctx();
        const out = ctx.createGain();
        out.gain.value = 0.8;
        const limiter = ctx.createDynamicsCompressor();
        out.connect(limiter);
        limiter.connect(ctx.destination);
        const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
        const data = noise.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        this.ctx = ctx;
        this.out = out;
        this.noise = noise;
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return true;
    } catch {
      return false;
    }
  }

  private tone(freq: number, dur: number, o: ToneOpts = {}) {
    const ctx = this.ctx;
    const out = this.out;
    if (!ctx || !out || ctx.state !== 'running') return;
    const t = o.at ?? ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.gain ?? 0.3, t + (o.attack ?? 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g);
    g.connect(out);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  private hiss(dur: number, o: NoiseOpts = {}) {
    const ctx = this.ctx;
    const out = this.out;
    if (!ctx || !out || !this.noise || ctx.state !== 'running') return;
    const t = o.at ?? ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = o.filter ?? 'highpass';
    f.frequency.setValueAtTime(o.freq ?? 7000, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(o.to, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(o.gain ?? 0.1, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f);
    f.connect(g);
    g.connect(out);
    src.start(t);
    src.stop(t + dur + 0.05);
  }

  private get now(): number {
    return this.ctx?.currentTime ?? 0;
  }

  // ----- effects -----

  /** Countdown tick for the last seconds. */
  tick() {
    this.tone(1760, 0.06, { type: 'square', gain: 0.12 });
  }

  /** Someone locked in an answer. */
  lock() {
    const t = this.now;
    this.tone(660, 0.07, { type: 'triangle', gain: 0.28, at: t });
    this.tone(990, 0.09, { type: 'triangle', gain: 0.22, at: t + 0.05 });
  }

  /** New question: a quick rising whoosh. */
  start() {
    const t = this.now;
    this.hiss(0.45, { at: t, freq: 400, to: 5000, filter: 'bandpass', gain: 0.25 });
    this.tone(220, 0.35, { type: 'sawtooth', gain: 0.08, at: t, to: 660 });
  }

  /** Answers revealed. */
  reveal() {
    const t = this.now;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) =>
      this.tone(f, 0.22, { type: 'triangle', gain: 0.22, at: t + i * 0.07 }),
    );
  }

  /** Someone has to drink: the sad trombone. */
  horn() {
    const t = this.now;
    this.tone(311, 0.32, { type: 'sawtooth', gain: 0.12, at: t, to: 294 });
    this.tone(294, 0.32, { type: 'sawtooth', gain: 0.12, at: t + 0.3, to: 277 });
    this.tone(277, 0.7, { type: 'sawtooth', gain: 0.12, at: t + 0.6, to: 233 });
  }

  /** The closest player picked a victim. */
  evil() {
    const t = this.now;
    [392, 370, 349.23, 311.13].forEach((f, i) => this.tone(f, 0.2, { type: 'square', gain: 0.1, at: t + i * 0.12 }));
  }

  /** Debt Collector siren. */
  siren() {
    const t = this.now;
    for (let i = 0; i < 4; i++) this.tone(i % 2 ? 660 : 880, 0.22, { type: 'square', gain: 0.12, at: t + i * 0.22 });
  }

  /** Interest charged: cha-ching. */
  coin() {
    const t = this.now;
    this.tone(988, 0.08, { type: 'square', gain: 0.12, at: t });
    this.tone(1319, 0.3, { type: 'square', gain: 0.12, at: t + 0.08 });
  }

  /** A debt got paid. */
  paid() {
    const t = this.now;
    [523.25, 783.99, 1046.5].forEach((f, i) => this.tone(f, 0.3, { type: 'triangle', gain: 0.2, at: t + i * 0.09 }));
    this.hiss(0.5, { at: t, freq: 3000, gain: 0.06 });
  }

  /** Game over. */
  fanfare() {
    const t = this.now;
    [523.25, 659.25, 783.99].forEach((f, i) => this.tone(f, 0.18, { type: 'sawtooth', gain: 0.1, at: t + i * 0.14 }));
    this.tone(1046.5, 0.9, { type: 'sawtooth', gain: 0.1, at: t + 0.42 });
  }

  /** Short test sound for the settings. */
  test() {
    this.lock();
  }

  // ----- the beat: speeds up as the timer runs out -----

  startBeat(intensity: () => number) {
    this.intensity = intensity;
    if (this.beatTimer || !this.ctx) return;
    this.step = 0;
    this.nextNote = this.ctx.currentTime + 0.05;
    this.beatTimer = setInterval(() => this.schedule(), 25);
  }

  stopBeat() {
    if (this.beatTimer) clearInterval(this.beatTimer);
    this.beatTimer = null;
  }

  private schedule() {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    if (this.nextNote < ctx.currentTime) this.nextNote = ctx.currentTime + 0.02; // tab was asleep
    while (this.nextNote < ctx.currentTime + 0.12) {
      const k = Math.min(1, Math.max(0, this.intensity()));
      const sixteenth = 60 / (104 + 64 * k) / 4;
      this.playStep(this.step, this.nextNote, k);
      this.nextNote += sixteenth;
      this.step = (this.step + 1) % 16;
    }
  }

  private playStep(step: number, t: number, k: number) {
    if (step % 4 === 0) this.tone(150, 0.2, { at: t, to: 45, gain: 0.55 });
    if (step % 4 === 2 || (k > 0.55 && step % 2 === 1)) this.hiss(0.035, { at: t, gain: 0.07 + 0.07 * k, freq: 8000 });
    if (step === 4 || step === 12) this.hiss(0.1, { at: t, gain: 0.14, freq: 1500, filter: 'bandpass' });
    const bass = BASS.at(step) ?? 0;
    if (bass) this.tone(bass * 2, 0.15, { at: t, type: 'sawtooth', gain: 0.1 });
    if (k > 0.75 && step % 2 === 0)
      this.tone(step % 4 === 0 ? 880 : 932.33, 0.05, { at: t, type: 'square', gain: 0.05 });
  }
}

export const synth = new Synth();
