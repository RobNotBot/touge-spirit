import type { engineProfile } from './tuning';
type SoundCar = {
  engine: ReturnType<typeof engineProfile>;
  cv: number;
  installed: number[];
};
export type Clip = 'motor' | 'pops';

// Pulso de encendido, resonancia de escape, ruido de admisión y retención.
// Los perfiles son efectos de juego, no grabaciones de fábrica.
export function synth(car: SoundCar, clip: Clip, rate: number) {
  const { tone, rotary, diesel, cylinders, turbo } = car.engine;
  const has = (i: number) => car.installed.includes(i);
  const full = has(8),
    exhaust = has(9) || has(6);
  const duration = clip === 'motor' ? 3.45 : 2.1;
  const pcm = new Float32Array(Math.round(rate * duration));
  const lift = clip === 'motor' ? 2.15 : 0.54;
  const peak =
    (rotary ? 8300 : diesel ? 4350 : 5900 + Math.min(car.cv, 400) * 2) +
    (full ? 450 : has(1) ? 200 : 0) +
    tone * 350;
  const idle = 780 + tone * 145;
  const pops =
    clip === 'pops'
      ? [0.04, 0.15, 0.35, 0.68, 0.78, 1.1]
      : exhaust
        ? [0.06, 0.22, 0.46]
        : [];
  if (full) pops.push(0.27, 0.88);
  let phase = 0,
    whistle = 0,
    air = 0,
    body = 0;
  const tau = 2 * Math.PI;
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate,
      coast = t - lift;
    const throttle =
      coast > 0
        ? Math.exp(-2.2 * coast)
        : clip === 'pops'
          ? 0.52 + t * 0.78
          : t < 0.24
            ? 0
            : t < 1.38
              ? (t - 0.24) * 0.83
              : t < 1.54
                ? 0.95 - (t - 1.38) * 1.95
                : 0.64 + (t - 1.54) * 0.58;
    const rpm =
      (idle + (peak - idle) * throttle) *
      (1 + 0.009 * Math.sin(t * 46) + 0.005 * Math.sin(t * 89));
    phase += (((tau * rpm) / 60) * (rotary ? 2 : cylinders / 2)) / rate;
    whistle += (tau * (620 + throttle * 1390)) / rate;
    const noise = Math.random() * 2 - 1;
    air += 0.35 * (noise - air);
    const load = (0.36 + 0.64 * throttle) * (coast > 0 ? 0.6 : 1);
    const rumble =
      Math.sin(phase * 0.5) * (0.24 + tone * 0.18) +
      Math.sin(phase) +
      0.45 * Math.sin(2 * phase + tone) +
      (rotary ? 0.57 : 0.25) * Math.sin(3 * phase) +
      0.13 * Math.sin(5 * phase);
    const hiss =
      (has(5) ? 0.35 : 0.16) * throttle * air +
      (turbo ? 0.07 * Math.sin(whistle) * throttle ** 2 : 0);
    const vent = turbo && coast > 0 ? air * Math.exp(-6 * coast) * 0.62 : 0;
    body += 0.21 * (rumble - body);
    let sample =
      load *
        (body +
          (exhaust ? 0.39 : 0.13) * rumble +
          (diesel ? 0.19 : 0.06) * air) +
      hiss +
      vent;
    if (coast > 0)
      for (const at of pops) {
        const d = coast - at;
        if (d >= 0 && d < 0.16)
          sample +=
            (exhaust ? 2.1 : 1.35) *
            (noise + 0.7 * Math.sin(tau * (155 - 440 * d) * d)) *
            Math.exp(-d * (30 + at * 15)) *
            Math.min(1, d * 900);
      }
    pcm[i] = 0.42 * Math.tanh(sample) * Math.min(1, t * 20, (duration - t) * 7);
  }
  return pcm;
}

export class EngineAudio {
  private ctx?: AudioContext;
  private node?: AudioBufferSourceNode;
  private revision = 0;
  stop() {
    this.revision++;
    this.node?.stop();
    this.node?.disconnect();
    this.node = undefined;
  }
  async play(car: SoundCar, clip: Clip, done: () => void) {
    this.stop();
    const token = this.revision;
    const ctx = (this.ctx ??= new AudioContext());
    await ctx.resume();
    if (token !== this.revision) return;
    const samples = synth(car, clip, ctx.sampleRate);
    const buffer = ctx.createBuffer(1, samples.length, ctx.sampleRate);
    buffer.getChannelData(0).set(samples);
    const node = (this.node = ctx.createBufferSource());
    node.buffer = buffer;
    node.connect(ctx.destination);
    node.onended = () => {
      node.disconnect();
      if (token === this.revision) {
        this.node = undefined;
        done();
      }
    };
    node.start();
  }
  close() {
    this.stop();
    void this.ctx?.close();
  }
}
