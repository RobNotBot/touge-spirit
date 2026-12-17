import type { Racer } from './circuit';
import { clips } from './race-clips';

export type Clip = 'motor' | 'pops';

// La referencia solo determina qué muestra se reproduce. No modifica la ficha.
export function sampleFor(car: Racer) {
  const name = car.recording?.name;
  if (name && clips[name]) return { id: clips[name], name, borrowed: false };
  const engine = car.engine;
  const cv = car.cv ?? 0;
  let source: string;
  if (engine?.diesel) source = 'M57';
  else if (engine?.rotary) source = 'Mazda RX-7';
  else if (/hyundai i20 n/i.test(car.name)) source = 'Hyundai i30 N';
  else if (engine && engine.cylinders >= 6) source = cv > 300 ? 'Nissan 370Z Nismo' : 'Nissan 350Z';
  else if (engine?.turbo)
    source = cv > 250 ? 'Ford Focus ST' : cv >= 175 ? 'Volkswagen Golf GTI' : 'Audi A3';
  else source = cv >= 180 ? 'Honda S2000' : cv > 115 ? 'Mazda MX-5 Miata' : 'Mazda 2';
  return { id: clips[source], name: source, borrowed: true };
}

export function sampleLabel(car: Racer) {
  const sample = sampleFor(car);
  return (sample.borrowed ? 'Audio de otro motor · ' : 'Grabación de referencia · ') + sample.name;
}
