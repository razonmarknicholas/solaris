// Every sound is click, body, weight and tail, mixed into one compressor. Gun bodies are recordings; the rest is synthesised.
import rifle1 from './sfx/rifle1.mp3';
import rifle2 from './sfx/rifle2.mp3';
import pistol1 from './sfx/pistol1.mp3';
import pistol2 from './sfx/pistol2.mp3';
import smg1 from './sfx/smg1.mp3';
import smg2 from './sfx/smg2.mp3';
import shotgun1 from './sfx/shotgun1.mp3';
import shotgun2 from './sfx/shotgun2.mp3';
import sniper1 from './sfx/sniper1.mp3';
import sniper2 from './sfx/sniper2.mp3';
import s_step0 from './sfx/step0.mp3';
import s_step1 from './sfx/step1.mp3';
import s_step2 from './sfx/step2.mp3';
import s_step3 from './sfx/step3.mp3';
import s_step4 from './sfx/step4.mp3';
import s_step5 from './sfx/step5.mp3';
import s_mag_out from './sfx/mag-out.mp3';
import s_mag_in from './sfx/mag-in.mp3';
import s_slide from './sfx/slide.mp3';
import s_equip from './sfx/equip.mp3';
import s_drop from './sfx/drop.mp3';
import s_buy from './sfx/buy.mp3';
import s_sell from './sfx/sell.mp3';
import s_refuse from './sfx/refuse.mp3';
import s_tick from './sfx/tick.mp3';
import s_pick from './sfx/pick.mp3';
import s_hit from './sfx/hit.mp3';
import s_head from './sfx/head.mp3';
import s_kill0 from './sfx/kill0.mp3';
import s_kill1 from './sfx/kill1.mp3';
import s_kill2 from './sfx/kill2.mp3';
import s_kill3 from './sfx/kill3.mp3';
import s_kill4 from './sfx/kill4.mp3';
import s_rifle_far from './sfx/rifle-far.mp3';
import s_pistol_far from './sfx/pistol-far.mp3';
import s_smg_far from './sfx/smg-far.mp3';
import s_shotgun_far from './sfx/shotgun-far.mp3';
import s_sniper_far from './sfx/sniper-far.mp3';

/** Two takes per weapon, in WEAPONS order. */
const TAKES = [[rifle1, rifle2], [pistol1, pistol2], [smg1, smg2], [shotgun1, shotgun2], [sniper1, sniper2]];
/** Everything else that is recorded, or made by scripts/make-sounds.py. */
const CLIPS: Record<string, Uint8Array<ArrayBuffer>> = { 'step0': s_step0, 'step1': s_step1, 'step2': s_step2, 'step3': s_step3, 'step4': s_step4, 'step5': s_step5, 'mag-out': s_mag_out, 'mag-in': s_mag_in, 'slide': s_slide, 'equip': s_equip, 'drop': s_drop, 'buy': s_buy, 'sell': s_sell, 'refuse': s_refuse, 'tick': s_tick, 'pick': s_pick, 'hit': s_hit, 'head': s_head, 'kill0': s_kill0, 'kill1': s_kill1, 'kill2': s_kill2, 'kill3': s_kill3, 'kill4': s_kill4, 'rifle-far': s_rifle_far, 'pistol-far': s_pistol_far, 'smg-far': s_smg_far, 'shotgun-far': s_shotgun_far, 'sniper-far': s_sniper_far };
const FAR = ['rifle-far', 'pistol-far', 'smg-far', 'shotgun-far', 'sniper-far'];

export class Sound {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private noise!: AudioBuffer;
  private level = 0.7;
  /** Where new sounds are routed; swapped briefly by `from`. */
  private bus!: AudioNode;

  /** Must first be called from a click or tap. */
  start(): void {
    if (!this.ctx) {
      try { this.ctx = new AudioContext({ latencyHint: 'interactive' }); } catch { return; }
      const c = this.ctx, squash = c.createDynamicsCompressor();
      squash.threshold.value = -16; squash.ratio.value = 6; squash.attack.value = 0.002; squash.release.value = 0.12;
      this.out = c.createGain();
      this.out.connect(squash).connect(c.destination);
      this.noise = c.createBuffer(1, c.sampleRate, c.sampleRate);
      const d = this.noise.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this.bus = this.out;
      this.space(c);
      void this.load(c);
      this.setVolume(this.level);
    }
    void this.ctx.resume();
  }

  private takes: { buffer: AudioBuffer; from: number }[][] = [];
  /** Until this finishes, or if a device cannot decode it, guns use the synthesised body. */
  private async load(c: AudioContext): Promise<void> {
    try {
      this.takes = await Promise.all(TAKES.map((pair) => Promise.all(pair.map(async (bytes) => {
        const buffer = await c.decodeAudioData(bytes.slice().buffer), d = buffer.getChannelData(0);
        let i = 0; // encoders pad the start with silence, which would be felt as lag
        while (i < d.length && Math.abs(d[i]) < 0.05) i++;
        return { buffer, from: Math.max(0, i / buffer.sampleRate - 0.0005) };
      }))));
    } catch { this.takes = []; }
    await Promise.all(Object.entries(CLIPS).map(async ([name, bytes]) => {
      try { this.clips.set(name, await c.decodeAudioData(bytes.slice().buffer)); } catch { /* that one stays synthesised */ }
    }));
  }
  private clips = new Map<string, AudioBuffer>();

  /** A recording, if it has loaded. Returns false so the caller can make something up instead. */
  private clip(name: string, gain = 1, rate = 1, delay = 0): boolean {
    const c = this.ctx, b = this.clips.get(name);
    if (!c || !b) return false;
    const src = c.createBufferSource(), g = c.createGain();
    src.buffer = b; src.playbackRate.value = rate; g.gain.value = gain;
    src.connect(g).connect(this.bus);
    src.start(c.currentTime + delay);
    return true;
  }
  private lastStep = 0;
  private lastTake = 0;

  /** Stone walls answer back, and a little wind keeps silence from sounding broken. */
  private space(c: AudioContext): void {
    const len = Math.round(c.sampleRate * 0.9), ir = c.createBuffer(2, len, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = ir.getChannelData(ch);
      let low = 0;
      for (let i = 0; i < len; i++) { const t = i / c.sampleRate; low += ((Math.random() * 2 - 1) - low) * Math.max(0.12, 0.6 - t); d[i] = low * Math.exp(-t * 6.5) * (t < 0.012 ? 0 : 1); }
      for (const [at, g] of [[0.021, 0.8], [0.037, 0.55], [0.062, 0.45], [0.094, 0.3]]) d[Math.round((at + ch * 0.003) * c.sampleRate)] += g; // first walls
    }
    const room = c.createConvolver(), wet = c.createGain();
    room.buffer = ir; wet.gain.value = 0.22;
    this.out.connect(room).connect(wet).connect(c.destination);

    const wind = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain(), slow = c.createOscillator(), depth = c.createGain(), hush = c.createGain();
    wind.buffer = this.noise; wind.loop = true; wind.playbackRate.value = 0.6;
    f.type = 'bandpass'; f.frequency.value = 320; f.Q.value = 0.7; g.gain.value = 0.016;
    slow.frequency.value = 0.09; depth.gain.value = 0.008; slow.connect(depth).connect(g.gain);
    wind.connect(f).connect(g).connect(hush).connect(c.destination);
    this.air = hush;
    wind.start(); slow.start();
  }
  private air: GainNode | null = null;
  /** How far away the sound being made is; 0 for your own. */
  private distance = 0;

  setVolume(v: number): void { this.level = v; if (this.ctx) { this.out.gain.value = v * v; if (this.air) this.air.gain.value = v * v; } }

  /** Play whatever `make` plays as heard from a distance, off to one side (pan -1..1), dulled behind walls. */
  from(distance: number, pan: number, muffled: boolean, make: () => void): void {
    const c = this.ctx;
    if (!c || distance > 60) return;
    const g = c.createGain(), p = c.createStereoPanner(), f = c.createBiquadFilter();
    g.gain.value = 1 / (1 + (distance / 9) ** 1.5);
    p.pan.value = Math.max(-0.85, Math.min(0.85, pan));
    f.type = 'lowpass'; f.frequency.value = muffled ? 900 : 16000;
    g.connect(f).connect(p).connect(this.out);
    this.bus = g; this.distance = distance;
    make();
    this.bus = this.out; this.distance = 0;
    setTimeout(() => p.disconnect(), 1800);
  }

  private hiss(type: BiquadFilterType, from: number, to: number, len: number, gain: number, delay = 0, q = 0.8): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + delay, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
    src.buffer = this.noise;
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(from, t); f.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0005, t + len);
    src.connect(f).connect(g).connect(this.bus);
    src.start(t, Math.random() * 0.5, len);
  }

  private tone(type: OscillatorType, from: number, to: number, len: number, gain: number, delay = 0): void {
    const c = this.ctx;
    if (!c) return;
    const t = c.currentTime + delay, o = c.createOscillator(), g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.0005, t + len);
    o.connect(g).connect(this.bus);
    o.start(t); o.stop(t + len);
  }

  /** `weapon` is an index into WEAPONS. */
  shot(weapon: number): void {
    const j = 0.94 + Math.random() * 0.12;
    // [click, body filter, body from, to, length, gain, weight from, to, length, gain, tail length, gain]
    const [click, type, f0, f1, bl, bg, w0, w1, wl, wg, tl, tg] = ([
      [0.9, 'lowpass', 4200, 420, 0.13, 1.1, 170, 46, 0.12, 0.95, 0.42, 0.16],
      [0.8, 'bandpass', 2300, 600, 0.1, 1.3, 230, 70, 0.09, 0.7, 0.3, 0.1],
      [0.7, 'bandpass', 3100, 900, 0.07, 1.1, 260, 90, 0.06, 0.5, 0.22, 0.08],
      [1, 'lowpass', 2600, 180, 0.24, 1.6, 120, 34, 0.22, 1.3, 0.6, 0.24],
      [1.2, 'lowpass', 6000, 260, 0.26, 1.6, 140, 30, 0.3, 1.4, 1.2, 0.3],
    ] as const)[weapon];
    const c = this.ctx, take = this.takes[weapon]?.[(this.lastTake ^= 1)];
    // Far away the crack is gone and the walls answer: a recording made at a distance, with the near one fading out.
    const far = Math.max(0, Math.min(1, (this.distance - 10) / 14));
    if (far > 0) this.clip(FAR[weapon], far * [2.6, 2.4, 2.2, 2.8, 3][weapon] * (1 + this.distance / 25), 0.97 + Math.random() * 0.06);
    if (c && take && far < 1) {
      const src = c.createBufferSource(), g = c.createGain();
      src.buffer = take.buffer; src.playbackRate.value = [1.06, 1.1, 1.18, 1, 0.94][weapon] * (0.98 + Math.random() * 0.04);
      g.gain.value = [1.25, 1.1, 0.95, 1.5, 1.6][weapon] * (1 - far);
      src.connect(g).connect(this.bus);
      src.start(0, take.from);
      this.hiss('highpass', 5600, 3200, 0.01, click * 0.35);
      if (!this.distance) { this.tone('triangle', w0 * j, w1, wl, wg * 0.7); this.tone('sine', 62, 38, 0.16, 0.55); } // weight in your own hands
      return;
    }
    if (take) return;
    this.hiss('highpass', 5600, 3200, 0.013, click);
    this.hiss(type, f0 * j, f1, bl, bg);
    this.tone('triangle', w0 * j, w1, wl, wg);
    this.hiss('bandpass', 1000, 280, tl, tg, 0.03);
  }

  buy(): void { if (!this.clip('buy', 0.5)) { this.click(0, 0.5); this.tone('triangle', 660, 660, 0.12, 0.2, 0.04); this.tone('triangle', 990, 990, 0.16, 0.16, 0.1); } }
  sell(): void { if (!this.clip('sell', 0.5)) { this.click(0, 0.4); this.tone('triangle', 520, 440, 0.14, 0.18, 0.03); } }
  refuse(): void { if (!this.clip('refuse', 0.35)) this.tone('square', 170, 150, 0.12, 0.12); }
  /** Interface: moving over and choosing. */
  tick(): void { this.clip('tick', 0.35); }
  pick(): void { this.clip('pick', 0.45); }

  /** A skill leaving the hand. */
  skill(kind: string): void {
    switch (kind) {
      case 'dash': this.hiss('bandpass', 700, 3600, 0.22, 0.9); this.tone('sine', 220, 90, 0.18, 0.4); break;
      case 'overdrive': this.tone('sawtooth', 110, 440, 0.5, 0.16); this.hiss('bandpass', 500, 4000, 0.5, 0.4); break;
      case 'eclipse': this.tone('sine', 160, 42, 1.4, 0.8); this.tone('triangle', 233, 110, 1.2, 0.22); this.hiss('lowpass', 900, 90, 1.4, 0.5); break;
      case 'mend': [523, 659, 880].forEach((f, i) => this.tone('sine', f, f, 0.5, 0.2, i * 0.09)); break;
      case 'revive': [330, 440, 554, 659, 880].forEach((f, i) => this.tone('triangle', f, f, 0.8, 0.22, i * 0.12)); break;
      case 'barrier': this.tone('sine', 90, 60, 0.4, 0.9); this.hiss('bandpass', 380, 1500, 0.3, 0.7, 0, 2); break;
      case 'sunfall': this.tone('sine', 1200, 300, 1.4, 0.2); break;
      default: this.hiss('bandpass', 900, 2200, 0.12, 0.5); this.click(0.02, 0.3);
    }
  }
  /** A thrown or placed skill going off. */
  burst(kind: string): void {
    switch (kind) {
      case 'flash': this.hiss('highpass', 5000, 1800, 0.16, 1.3); this.tone('sine', 3100, 2900, 0.5, 0.22); break;
      case 'smoke': this.hiss('lowpass', 1700, 200, 0.9, 0.8); break;
      case 'fire': this.hiss('lowpass', 2600, 300, 1.6, 0.9); this.tone('sine', 110, 50, 0.3, 0.7); break;
      case 'radar': for (let i = 0; i < 3; i++) this.tone('sine', 1480, 1470, 0.35, 0.3, i * 0.8); break;
      case 'shock': this.tone('square', 95, 38, 0.6, 0.5); this.hiss('bandpass', 2200, 300, 0.5, 0.9, 0, 3); break;
      case 'sunfall': this.hiss('lowpass', 3200, 160, 2.4, 1.3); this.tone('sawtooth', 70, 48, 2.2, 0.5); break;
    }
  }
  shatter(): void { this.hiss('highpass', 4200, 1500, 0.4, 0.8); this.tone('triangle', 900, 200, 0.3, 0.3); }

  hit(head: boolean): void {
    if (head) { if (!this.clip('head', 0.55, 0.98 + Math.random() * 0.04)) { this.tone('sine', 1900, 1750, 0.16, 0.4); this.tone('sine', 2850, 2700, 0.1, 0.2); } }
    else if (!this.clip('hit', 0.45, 0.95 + Math.random() * 0.1)) this.tone('square', 520, 300, 0.05, 0.13);
  }

  kill(streak: number): void {
    if (this.clip(`kill${Math.min(5, streak) - 1}`, 0.75)) return;
    const root = 392 * 2 ** ([0, 2, 4, 7, 9, 12][Math.min(5, streak - 1)] / 12);
    this.tone('triangle', root, root, 0.34, 0.34, 0.04);
    this.tone('triangle', root * 1.5, root * 1.5, 0.42, 0.24, 0.1);
  }

  beep(): void { this.tone('sine', 1320, 1300, 0.09, 0.5); this.tone('sine', 2640, 2600, 0.05, 0.12); }
  planting(): void { for (let i = 0; i < 5; i++) this.click(0.1 + i * 0.55, 0.35); }
  planted(): void { this.tone('triangle', 330, 330, 0.5, 0.3); this.tone('triangle', 220, 220, 0.7, 0.3, 0.18); }
  hurt(): void { this.hiss('lowpass', 900, 200, 0.1, 0.8); this.tone('sine', 140, 60, 0.12, 0.7); }
  explode(): void { this.hiss('lowpass', 2400, 60, 1.6, 1.6); this.tone('sine', 90, 28, 1.3, 1.4); this.hiss('highpass', 3000, 900, 0.25, 0.7); }
  chime(won: boolean): void { (won ? [523, 659, 784] : [392, 349, 262]).forEach((f, i) => this.tone('triangle', f, f, 0.5, 0.26, i * 0.13)); }
  /** Heel, then sole, on stone. */
  step(): void {
    this.lastStep = (this.lastStep + 1 + Math.floor(Math.random() * 2)) % 6;
    if (this.clip(`step${this.lastStep}`, 0.85, 0.9 + Math.random() * 0.2)) { this.hiss('bandpass', 900, 500, 0.05, 0.05, 0.01); return; } // a little cloth with each step
    const j = 0.85 + Math.random() * 0.3; this.hiss('bandpass', 1500 * j, 700, 0.022, 0.22, 0, 1.4); this.hiss('lowpass', 520 * j, 130, 0.075, 0.34, 0.006); this.tone('sine', 120 * j, 62, 0.05, 0.16); this.hiss('highpass', 2600 * j, 1900, 0.05, 0.035, 0.045); }
  jump(): void { this.hiss('bandpass', 500, 900, 0.09, 0.12); }
  land(speed: number): void { this.hiss('lowpass', 480, 90, 0.13, Math.min(0.8, speed * 0.1)); }
  drop(): void { this.clip('drop', 0.5, 0.9 + Math.random() * 0.2); }
  dry(): void { this.hiss('bandpass', 3200, 2500, 0.03, 0.4, 0, 4); }
  equip(): void { if (this.clip('equip', 0.6)) return; this.hiss('bandpass', 1500, 2600, 0.06, 0.25, 0.05, 3); this.click(0.2); }
  reload(seconds: number): void {
    if (this.clip('mag-out', 0.6, 1, seconds * 0.16)) { this.clip('mag-in', 0.7, 1, seconds * 0.56); this.clip('slide', 0.7, 1, seconds * 0.8); return; }
    this.click(seconds * 0.16); this.click(seconds * 0.58, 0.6); this.click(seconds * 0.79); this.click(seconds * 0.85, 0.55); }
  private click(delay: number, gain = 0.4): void {
    this.hiss('bandpass', 2700, 1500, 0.035, gain, delay, 3);
    this.tone('triangle', 260, 120, 0.04, gain * 0.5, delay);
  }
}
