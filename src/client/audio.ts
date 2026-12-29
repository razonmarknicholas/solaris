// All sound is synthesised here: click, body, weight and tail, mixed into one compressor.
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
      this.setVolume(this.level);
    }
    void this.ctx.resume();
  }

  setVolume(v: number): void { this.level = v; if (this.ctx) this.out.gain.value = v * v; }

  /** Play whatever `make` plays as heard from a distance, off to one side (pan -1..1), dulled behind walls. */
  from(distance: number, pan: number, muffled: boolean, make: () => void): void {
    const c = this.ctx;
    if (!c || distance > 60) return;
    const g = c.createGain(), p = c.createStereoPanner(), f = c.createBiquadFilter();
    g.gain.value = 1 / (1 + (distance / 9) ** 1.5);
    p.pan.value = Math.max(-0.85, Math.min(0.85, pan));
    f.type = 'lowpass'; f.frequency.value = muffled ? 900 : 16000;
    g.connect(f).connect(p).connect(this.out);
    this.bus = g;
    make();
    this.bus = this.out;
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
    this.hiss('highpass', 5600, 3200, 0.013, click);
    this.hiss(type, f0 * j, f1, bl, bg);
    this.tone('triangle', w0 * j, w1, wl, wg);
    this.hiss('bandpass', 1000, 280, tl, tg, 0.03);
  }

  buy(): void { this.click(0, 0.5); this.tone('triangle', 660, 660, 0.12, 0.2, 0.04); this.tone('triangle', 990, 990, 0.16, 0.16, 0.1); }
  sell(): void { this.click(0, 0.4); this.tone('triangle', 520, 440, 0.14, 0.18, 0.03); }
  refuse(): void { this.tone('square', 170, 150, 0.12, 0.12); }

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
    if (head) { this.tone('sine', 1900, 1750, 0.16, 0.4); this.tone('sine', 2850, 2700, 0.1, 0.2); } else this.tone('square', 520, 300, 0.05, 0.13);
  }

  kill(streak: number): void {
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
  step(): void { this.hiss('lowpass', 520 + Math.random() * 200, 140, 0.07, 0.3); }
  jump(): void { this.hiss('bandpass', 500, 900, 0.09, 0.12); }
  land(speed: number): void { this.hiss('lowpass', 480, 90, 0.13, Math.min(0.8, speed * 0.1)); }
  dry(): void { this.hiss('bandpass', 3200, 2500, 0.03, 0.4, 0, 4); }
  equip(): void { this.hiss('bandpass', 1500, 2600, 0.06, 0.25, 0.05, 3); this.click(0.2); }
  reload(seconds: number): void { this.click(seconds * 0.16); this.click(seconds * 0.58, 0.6); this.click(seconds * 0.79); this.click(seconds * 0.85, 0.55); }
  private click(delay: number, gain = 0.4): void {
    this.hiss('bandpass', 2700, 1500, 0.035, gain, delay, 3);
    this.tone('triangle', 260, 120, 0.04, gain * 0.5, delay);
  }
}
