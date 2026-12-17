// Original, short interface cues. No audio is sent to another pilot.
export type DiscarsCue = 'connect'|'arrive'|'depart'|'micOn'|'micOff'|'deaf'|'restore'|'exit';

type Note = [frequency: number, offset: number, duration: number, shape?: OscillatorType];
const cues: Record<DiscarsCue, Note[]> = {
  connect: [[392,0,.13],[587,.09,.16],[784,.19,.24]],
  arrive: [[660,0,.09],[880,.085,.16]],
  depart: [[587,0,.09],[392,.085,.16]],
  micOn: [[520,0,.08],[780,.07,.13]],
  micOff: [[520,0,.08],[330,.07,.12]],
  deaf: [[440,0,.08],[294,.08,.15]],
  restore: [[294,0,.08],[440,.08,.15]],
  exit: [[784,0,.10],[523,.085,.13],[330,.18,.16]],
};

export function playDiscarsCue(context: AudioContext, destination: AudioNode, cue: DiscarsCue, volume: number): number {
  if (context.state !== 'running' || !Number.isFinite(volume) || volume <= 0) return 0;
  const level = Math.min(1, volume / 100) * .075;
  const start = context.currentTime + .008;
  let end = 0;
  for (const [hz, offset, duration, type = 'sine'] of cues[cue]) {
    const oscillator = context.createOscillator(), envelope = context.createGain();
    const at = start + offset;
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(hz, at);
    envelope.gain.setValueAtTime(0, at);
    envelope.gain.linearRampToValueAtTime(level, at + .014);
    envelope.gain.exponentialRampToValueAtTime(.0001, at + duration);
    oscillator.connect(envelope).connect(destination);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
    oscillator.start(at);
    oscillator.stop(at + duration + .008);
    end = Math.max(end, offset + duration + .016);
  }
  return end * 1000;
}
