import { describe, expect, it, vi } from 'vitest';
import { playDiscarsCue, type DiscarsCue } from './sound';

function fakeContext(state: AudioContextState = 'running') {
  const oscillators: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn>; onended?: () => void }[] = [];
  const levels: number[] = [];
  const context = {
    state, currentTime: 2,
    createGain: () => ({
      connect: vi.fn(), disconnect: vi.fn(),
      gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: (level: number) => levels.push(level), exponentialRampToValueAtTime: vi.fn() },
    }),
    createOscillator: () => {
      const o = { type: 'sine', frequency: { setValueAtTime: vi.fn() }, start: vi.fn(), stop: vi.fn(), disconnect: vi.fn(), connect: (target: AudioNode) => target };
      oscillators.push(o);
      return o;
    },
  };
  return { context: context as unknown as AudioContext, oscillators, levels };
}
const destination = {} as AudioNode;

describe('Discars local cues', () => {
  it('creates no oscillators with sound off, an invalid volume, or suspended audio', () => {
    const { context, oscillators } = fakeContext();
    expect(playDiscarsCue(context, destination, 'connect', 0)).toEqual(0);
    expect(playDiscarsCue(context, destination, 'connect', NaN)).toEqual(0);
    expect(oscillators).toHaveLength(0);
    const paused = fakeContext('suspended');
    expect(playDiscarsCue(paused.context, destination, 'connect', 40)).toEqual(0);
    expect(paused.oscillators).toHaveLength(0);
  });
  it('keeps every event short and every note quiet, even with an out-of-range volume', () => {
    const cues: DiscarsCue[] = ['connect','arrive','depart','micOn','micOff','deaf','restore','exit'];
    for (const cue of cues) {
      const { context, oscillators, levels } = fakeContext();
      const duration = playDiscarsCue(context, destination, cue, 500);
      expect(duration).toBeGreaterThan(0);
      expect(duration).toBeLessThan(500);
      expect(oscillators.length).toBeGreaterThan(0);
      expect(levels.every(level => level <= .075)).toBe(true);
      for (const o of oscillators) {
        expect(o.start).toHaveBeenCalledOnce();
        expect(o.stop).toHaveBeenCalledOnce();
        expect(o.stop.mock.calls[0][0]).toBeGreaterThan(o.start.mock.calls[0][0]);
      }
    }
  });
  it('scales sound effect amplitude independently', () => {
    const a = fakeContext(), b = fakeContext();
    playDiscarsCue(a.context, destination, 'arrive', 25);
    playDiscarsCue(b.context, destination, 'arrive', 50);
    expect(b.levels[0]).toBeCloseTo(a.levels[0]*2);
  });
});
