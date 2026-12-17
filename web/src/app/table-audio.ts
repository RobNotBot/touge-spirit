import { hitTime, signature } from './signature';
import { GarageAudio } from './garage-audio';
import { signal } from '@angular/core';
import type { Piece, Racer } from './circuit';
import { sampleFor, sampleLabel } from './engine-audio';

type Cue =
  | 'slide'
  | 'deal'
  | 'place'
  | 'fuel'
  | 'block'
  | 'attack'
  | 'hit'
  | 'wreck'
  | 'turn'
  | 'win'
  | 'seize'
  | 'lose'
  | 'tie'
  | NonNullable<Piece['action']>;
type Layer = [number, number, number, number, number, number?];
// Inicio, duración, frecuencia inicial y final, amplitud y ancho de ruido.
// Pequeños transitorios de papel y metal sobre una capa de baja frecuencia.
const paper: Layer[] = [
  [0, 0.095, 1700, 5300, 0.22, 1],
  [0.036, 0.07, 5100, 1600, 0.11, 1],
  [0.084, 0.044, 320, 140, 0.13],
];
const lock: Layer[] = [
  [0, 0.038, 1770, 810, 0.25, 1],
  [0.019, 0.06, 475, 185, 0.24],
  [0.055, 0.052, 3300, 2400, 0.14, 1],
];
const slam: Layer[] = [
  [0, 0.16, 158, 53, 0.54],
  [0, 0.07, 1300, 220, 0.45, 1],
  [0.014, 0.06, 312, 87, 0.3],
];
const cues: Record<Cue, Layer[]> = {
  slide: paper,
  deal: [...paper, ...paper.map(([t, ...rest]) => [t + 0.09, ...rest] as Layer)],
  place: [...slam, [0.023, 0.1, 4210, 1000, 0.19, 1]],
  block: [...lock, [0.025, 0.23, 870, 560, 0.18]],
  fuel: [...lock, [0.09, 0.12, 520, 720, 0.16], [0.16, 0.22, 940, 1020, 0.14]],
  attack: [
    [0, 0.32, 300, 4800, 0.31, 1],
    [0.16, 0.19, 140, 75, 0.38],
  ],
  hit: [...slam, [0.015, 0.23, 95, 35, 0.52], [0.04, 0.28, 4700, 220, 0.28, 1]],
  wreck: [
    [0, 0.37, 960, 90, 0.5, 1],
    [0.04, 0.28, 140, 38, 0.51],
    ...Array.from({ length: 10 }, (_, i): Layer => [
      0.07 + i * 0.034,
      0.06,
      1100 + ((i * 1791) % 4850),
      440,
      0.22 - i * 0.015,
      1,
    ]),
  ],
  turn: [...lock, [0.085, 0.15, 740, 740, 0.11], [0.145, 0.24, 1109, 1109, 0.1]],
  boost: [
    [0, 0.38, 340, 3300, 0.25, 1],
    [0.02, 0.37, 670, 2010, 0.09],
    [0.29, 0.19, 4500, 850, 0.24, 1],
  ],
  guard: [[0, 0.38, 282, 590, 0.15], [0, 0.25, 880, 1180, 0.12], ...lock],
  brake: [
    [0, 0.34, 1630, 670, 0.13],
    [0, 0.36, 2600, 690, 0.34, 1],
  ],
  tow: [...lock, [0.08, 0.24, 170, 290, 0.24], [0.29, 0.14, 340, 160, 0.2]],
  cancel: [[0, 0.16, 412, 276, 0.15], [0.17, 0.23, 310, 174, 0.17], ...lock],
  draft: [...paper, [0.04, 0.12, 980, 980, 0.1], [0.12, 0.13, 1468, 1468, 0.1]],
  win: [...slam, ...[294, 440, 587, 740, 880].map((n, i): Layer => [i * 0.108, 0.67, n, n, 0.18])],
  seize: [
    [0, 0.31, 3900, 490, 0.38, 1],
    [0.1, 0.19, 2200, 240, 0.3, 1],
    [0.34, 0.59, 130, 33, 0.52],
    [0.35, 0.67, 690, 65, 0.4, 1],
    [0.37, 0.32, 1770, 1760, 0.11],
    [0.38, 0.42, 2760, 2730, 0.06],
  ],
  lose: [...slam, [0, 0.64, 330, 294, 0.15], [0.24, 0.84, 220, 110, 0.21]],
  tie: [
    [0, 0.44, 330, 330, 0.18],
    [0.16, 0.54, 440, 440, 0.14],
  ],
};
export function texture(key: Cue, rate = 24000) {
  return renderLayers(cues[key], rate);
}
function renderLayers(layers: Layer[], rate: number) {
  const out = new Float32Array(Math.ceil(rate * Math.max(...layers.map(([t, d]) => t + d))));
  for (const [start, d, a, b, level, noise] of layers) {
    let phase = 0,
      lo = 0,
      low = 0;
    for (let i = 0; i < Math.floor(d * rate); i++) {
      const k = i / (d * rate),
        hz = a * (b / a) ** k;
      phase += (Math.PI * 2 * hz) / rate;
      const rand = Math.random() * 2 - 1;
      lo += (rand - lo) * (1 - Math.exp((-7 * hz) / rate));
      low += (lo - low) * (1 - Math.exp((-2 * hz) / rate));
      const wave = noise ? (lo - low) * 2 : Math.sin(phase) + 0.23 * Math.sin(phase * 2.01);
      out[Math.floor(start * rate) + i] +=
        level * wave * Math.min(1, i / (0.002 * rate)) * (1 - k) ** 2;
    }
  }
  return out;
}

export class TableAudio {
  private ctx?: AudioContext;
  private master?: GainNode;
  private cache = new Map<string, AudioBuffer>();
  private requests = new AbortController();
  readonly volume = signal(68);
  readonly motors = signal(85);
  readonly error = signal(false);
  private last = 0;
  constructor(private library?: GarageAudio) {
    try {
      const data = JSON.parse(localStorage.getItem('ts.table.mix') || 'null');
      if (data)
        for (const k of ['volume', 'motors'] as const)
          if (Number.isFinite(data[k])) this[k].set(Math.max(0, Math.min(100, data[k])));
    } catch {}
  }
  change(key: 'volume' | 'motors', level: number) {
    this[key].set(level);
    if (!level) {
      this.revision++;
      this.activeMotor?.stop();
    }
    if (this.master && this.ctx)
      this.master.gain.setTargetAtTime(this.volume() / 100, this.ctx.currentTime, 0.01);
    try {
      localStorage.setItem(
        'ts.table.mix',
        JSON.stringify({ volume: this.volume(), motors: this.motors() }),
      );
    } catch {}
  }
  unlock() {
    if (typeof AudioContext === 'undefined') {
      this.error.set(true);
      return;
    }
    try {
      if (!this.ctx) {
        const ctx = (this.ctx = new AudioContext({ latencyHint: 'interactive' }));
        this.master = ctx.createGain();
        this.master.gain.value = this.volume() / 100;
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -10;
        limiter.ratio.value = 8;
        limiter.attack.value = 0.003;
        this.master.connect(limiter).connect(ctx.destination);
      }
      if (this.ctx.state !== 'running')
        void this.ctx
          .resume()
          .then(() => this.error.set(false))
          .catch(() => this.error.set(true));
    } catch {
      this.error.set(true);
    }
  }
  private readonly pending = new Map<number, Promise<AudioBuffer | undefined>>();
  private revision = 0;
  private activeMotor?: AudioBufferSourceNode;
  preload(cards: Piece[]) {
    for (const card of cards) if (card.racer) void this.load(sampleFor(card.racer).id);
  }
  private load(id: number) {
    const ctx = this.ctx;
    if (!ctx || this.requests.signal.aborted) return;
    const cached = this.pending.get(id);
    if (cached) return cached;
    const request = fetch('/sfx/' + id + '.mp3', { signal: this.requests.signal })
      .then((r) => {
        if (!r.ok) throw Error('Audio no disponible');
        return r.arrayBuffer();
      })
      .then((raw) => ctx.decodeAudioData(raw))
      .catch(() => {
        this.pending.delete(id);
        return undefined;
      });
    this.pending.set(id, request);
    return request;
  }
  source(r: Racer) {
    const motor = this.library?.get(r.id, 'motor'),
      pops = this.library?.get(r.id, 'pops');
    if (motor && pops) return 'Motor y petardeos · Tus grabaciones';
    return [motor ? 'Motor propio' : pops ? 'Petardeos propios' : '', sampleLabel(r)]
      .filter(Boolean)
      .join(' · ');
  }
  private buffer(key: string, make: () => Float32Array) {
    let b = this.cache.get(key);
    if (!b) {
      const data = make();
      b = this.ctx!.createBuffer(1, data.length, 24000);
      b.getChannelData(0).set(data);
      this.cache.set(key, b);
    }
    return b;
  }
  private play(
    b: AudioBuffer,
    pan: number,
    delay: number,
    level: number,
    rate = 1,
    offset = 0,
    length = b.duration,
  ) {
    const ctx = this.ctx!;
    const s = ctx.createBufferSource(),
      g = ctx.createGain(),
      p = ctx.createStereoPanner();
    const t = ctx.currentTime + delay;
    s.buffer = b;
    s.playbackRate.value = rate;
    p.pan.value = pan;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + Math.min(0.005, length * 0.1));
    g.gain.setValueAtTime(level, t + (length / rate) * 0.82);
    g.gain.linearRampToValueAtTime(0, t + length / rate);
    s.connect(g).connect(p).connect(this.master!);
    s.onended = () => {
      s.disconnect();
      g.disconnect();
      p.disconnect();
    };
    s.start(t, offset, length);
    return s;
  }
  cue(key: Cue, pan = 0, delay = 0) {
    if (!this.ctx || !this.master || !this.volume()) return;
    if (key === 'slide') {
      if (performance.now() - this.last < 95) return;
      this.last = performance.now();
    }
    const rate = ['win', 'lose', 'tie', 'turn'].includes(key) ? 1 : 0.94 + 0.12 * Math.random();
    this.play(
      this.buffer(key, () => texture(key)),
      pan,
      delay,
      0.87,
      rate,
    );
  }
  private readonly turns = new Map<string, number>();
  attack(r: Racer, pan: number, blocked: boolean, duel = false) {
    const { kind, seed } = signature(r);
    const variant = ((this.turns.get(r.id) ?? seed) + 1) % 3;
    this.turns.set(r.id, variant);
    void this.engine(r, true, pan, 0, variant);
    if (!this.ctx || !this.master || !this.volume()) return;
    if (blocked) {
      this.cue('block', pan, hitTime);
      return;
    }
    const key = duel ? 'block' : 'hit';
    this.play(
      this.buffer(key, () => texture(key)),
      pan,
      hitTime,
      0.66,
      [0.91, 1, 1.08][variant],
    );
    // Texturas de pista separadas de la grabación del motor, que conserva su tono.
    const beats = [2, 1, 6, 3, 2, 1, 3][kind];
    const end = [240, 1350, 440, 900, 1700, 180, 800][kind];
    const keyFx = 'track-' + kind + '-' + variant;
    const fx = this.buffer(keyFx, () => {
      const layers: Layer[] = [[0, hitTime, 350 + variant * 150, 2400 + end, 0.19, 1]];
      for (let i = 0; i < beats; i++)
        layers.push([
          hitTime + i * (0.048 + variant * 0.011),
          kind === 1 ? 0.36 : 0.105,
          3600 + (seed % 800),
          end,
          0.36 - i * 0.034,
          1,
        ]);
      return renderLayers(layers, 24000);
    });
    this.play(fx, -pan, 0, 0.76);
  }
  async engine(r?: Racer, attack = false, pan = 0, delay = 0, variant = 0) {
    if (!this.ctx || !this.master || !this.volume() || !this.motors() || !r) return;
    const version = ++this.revision;
    await this.library?.ready;
    if (!this.ctx || version !== this.revision) return;
    const take = this.library?.get(r.id, attack ? 'pops' : 'motor');
    const clip = take
      ? this.ctx.createBuffer(1, take.length, GarageAudio.rate)
      : await this.load(sampleFor(r).id);
    if (take && clip) clip.getChannelData(0).set(take);
    if (!this.ctx || version !== this.revision || !this.volume() || !this.motors()) return;
    if (!clip) {
      this.error.set(true);
      return;
    }
    this.activeMotor?.stop();
    this.activeMotor = this.play(
      clip,
      pan,
      delay,
      this.motors() / 100,
      1,
      attack && !take ? [1.25, 1.37, 1.48][variant] : 0,
      take ? clip.duration : attack ? [1.24, 1.04, 0.94][variant] : 1.24,
    );
  }
  visibility(hidden: boolean) {
    if (this.ctx) {
      if (hidden) void this.ctx.suspend().catch(() => {});
      else this.unlock();
    }
  }
  close() {
    this.revision++;
    this.pending.clear();
    this.requests.abort();
    this.cache.clear();
    void this.ctx?.close();
    this.ctx = undefined;
  }
}
