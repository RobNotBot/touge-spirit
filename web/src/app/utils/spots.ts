import type { Spot } from '../services/pass-api';

/**
 * Lee las plazas tal y como las pasa un organizador desde Google Maps:
 *
 *   Convoy 1
 *   Líder - Plaza 101: 36.8395607, -2.4332350
 *   Plaza 99: 36.8395414, -2.4332336
 *
 * Devuelve las plazas encontradas y las líneas que no se han entendido.
 */
export function parseSpots(text: string): { spots: Omit<Spot, 'id'>[]; errors: string[] } {
  const spots: Omit<Spot, 'id'>[] = [];
  const errors: string[] = [];
  let convoy: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const c = /^convoy\s*(\d{1,2})\b/i.exec(line);
    if (c) {
      convoy = String(Number(c[1]));
      continue;
    }
    const m = /^(?:(l[ií]der)\s*[-–—:]?\s*)?plaza\s*([0-9a-z]{1,8})\s*[:\-–]?\s*(-?\d{1,2}(?:[.,]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.,]\d+)?)\s*$/i.exec(line);
    if (m && convoy) {
      const num = (s: string) => Number(s.replace(',', '.'));
      spots.push({ convoy, plaza: m[2].toUpperCase(), leader: !!m[1], lat: num(m[3]), lng: num(m[4]) });
    } else {
      errors.push(convoy ? line : `${line} (falta «Convoy N» antes)`);
    }
  }
  return { spots, errors };
}

/** El texto de vuelta (para editar un punto de encuentro ya guardado). */
export function spotsToText(spots: Spot[]): string {
  const byConvoy = new Map<string, Spot[]>();
  for (const s of spots) byConvoy.set(s.convoy, [...(byConvoy.get(s.convoy) ?? []), s]);
  return [...byConvoy.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([c, list]) => [`Convoy ${c}`, ...list.map((s) => `${s.leader ? 'Líder - ' : ''}Plaza ${s.plaza}: ${s.lat}, ${s.lng}`)].join('\n'))
    .join('\n\n');
}

/** Colores de los convoyes (los mismos en el mapa y en las listas). */
export const CONVOY_COLORS = ['#e0393e', '#4d7cff', '#2fb36b', '#f4c14f', '#8b5cff', '#2ec4d6', '#ff7ab6', '#a3d94b', '#ff9a3d', '#c9d1dc'];
export const convoyColor = (convoy: string | null | undefined) =>
  convoy ? CONVOY_COLORS[(Number(convoy) - 1) % CONVOY_COLORS.length] : '#6b6a73';
