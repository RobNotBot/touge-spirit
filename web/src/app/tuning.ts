import { Car, fold } from './models';

export function engineProfile(car: Car) {
  const name = fold(car.brand + ' ' + car.model + ' ' + car.engine);
  const diesel =
    /diesel|tdi|hdi|crdi|cdi|\d+d\b|\d+cd\b|\d+xd\b|m57|b47|n47|sdi|s40|grand cherokee|e46 compact|corsa.*1[.]7/.test(
      name,
    );
  const rotary = /rx[- ]?7|13b/.test(name);
  const cylinders = /gr yaris|juke|civic fk6|yaris.*hybrid/.test(name)
    ? 3
    : /grand cherokee/.test(name)
      ? 5
      : /v8|8 cil/.test(name)
        ? 8
        : /v6|\b6l\b|6 cil|m57|330|320ci|s54|is ?200|350z|370z|e39|mustang/.test(
              name,
            )
          ? 6
          : 4;
  const turbo =
    /turbo|tgdi|t-gdi|tsi|tfsi|tdi|hdi|crdi|cdi|m57|b47|n47|rx7|i[23]0 n|gr yaris|juke|focus.*st|megane rs|golf.*gti|civic fk6|bmw.*(420|f36|118|116|330[dxc]|320td)|grand cherokee|c250|s40|e46 compact|golf mk7|scirocco|320td/.test(
      name,
    );
  const tone =
    Array.from(car.id).reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 997, 0) /
    997;
  return {
    diesel,
    rotary,
    cylinders,
    turbo,
    tone,
    label: rotary
      ? 'Rotativo'
      : cylinders +
        ' cilindros' +
        (diesel ? ' diésel' : '') +
        (turbo ? ' turbo' : ''),
  };
}

export const groups = ['Motor', 'Chasis', 'Transmisión', 'Aerodinámica'];
// Los índices 0–4 corresponden a los guardados del taller original.
function part(
  name: string,
  group: number,
  slot: string,
  acc: number,
  speed: number,
  grip: number,
) {
  return { name, group, slot, acc, speed, grip };
}
export const kits = [
  part('De serie', -1, '', 0, 0, 0),
  part('ECU Stage 1', 0, 'ecu', 6, 4, 0),
  part('Neumáticos deportivos', 1, 'tyres', 2, 0, 8),
  part('Cambio corto', 2, 'gear', 10, -3, 0),
  part('Alerón ajustable', 3, 'aero', -1, 7, 3),
  part('Admisión deportiva', 0, 'intake', 2, 1, 0),
  part('Downpipe', 0, 'pipe', 2, 2, 0),
  part('Intercooler', 0, 'cooler', 2, 1, 0),
  part('ECU Stage 2', 0, 'ecu', 10, 7, 0),
  part('Escape deportivo', 0, 'exhaust', 1, 2, 0),
  part('Suspensión deportiva', 1, 'suspension', 0, 0, 5),
  part('Suspensión roscada', 1, 'suspension', -1, 0, 8),
  part('Neumáticos semislick', 1, 'tyres', 4, -2, 12),
  part('Diferencial autoblocante', 2, 'diff', 3, 0, 4),
  part('Relación larga', 2, 'gear', -3, 9, 0),
  part('Difusor', 3, 'aero', 0, 2, 6),
  part('Aligeramiento', 1, 'weight', 4, 0, 2),
  part('Colectores deportivos', 0, 'headers', 2, 2, 0),
];
export const required = (turbo: boolean) => (turbo ? [5, 6, 7] : [5, 17, 9]);
export function compatible(i: number, turbo: boolean) {
  return turbo ? i !== 17 : i !== 6 && i !== 7;
}
export function normalize(raw: unknown, turbo: boolean) {
  const bySlot = new Map<string, number>();
  for (const i of Array.isArray(raw) ? raw : [raw]) {
    if (Number.isInteger(i) && i > 0 && kits[i] && compatible(i, turbo))
      bySlot.set(kits[i].slot, i);
  }
  if (
    bySlot.get('ecu') === 8 &&
    !required(turbo).every((i) => bySlot.has(kits[i].slot))
  )
    bySlot.delete('ecu');
  return [...bySlot.values()];
}
export function change(ids: number[], i: number, turbo: boolean) {
  if (!i) return [];
  if (!kits[i] || !compatible(i, turbo)) return ids;
  if (i === 8) return normalize([...ids, ...required(turbo), 8], turbo);
  return normalize([...ids, i], turbo);
}
export function stats(
  ids: number[],
  base: { acc: number; speed: number; grip: number },
) {
  const delta = (key: keyof typeof base) =>
    Math.min(
      100 - base[key],
      ids.reduce((sum, id) => sum + kits[id][key], 0),
    );
  return { acc: delta('acc'), speed: delta('speed'), grip: delta('grip') };
}

// Umbrales de duelos terminados con este coche. Las piezas superiores sustituyen las previas.
export function progression(
  engine: ReturnType<typeof engineProfile>,
  cv: number,
  xp: number,
) {
  const road = engine.diesel || cv < 165;
  const steps = [
    { at: 1, items: [2] },
    { at: 2, items: [10] },
    { at: 3, items: [1] },
    { at: 4, items: [5] },
    { at: 5, items: [road ? 3 : 14] },
    { at: 6, items: [13] },
    { at: 7, items: [9] },
    { at: 8, items: [engine.turbo ? 6 : 17] },
    { at: 9, items: engine.turbo ? [7, 16] : [16] },
    { at: 10, items: [8] },
    { at: 12, items: [11, 12] },
    { at: 15, items: [road ? 15 : 4] },
  ];
  const installed = normalize(
    steps.filter((s) => s.at <= xp).flatMap((s) => s.items),
    engine.turbo,
  );
  return { steps, installed, nextStep: steps.find((s) => s.at > xp) };
}
