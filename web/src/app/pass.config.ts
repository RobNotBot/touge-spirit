/**
 * Pase de temporada de Touge Spirit: niveles y recompensas.
 * Los puntos se ganan asistiendo a rutas, quedadas y eventos (cada uno da
 * los puntos que el organizador le ponga en Supabase, normalmente 100).
 * Nunca por velocidad ni por llegar el primero.
 *
 * Edita aquí los niveles y las recompensas. Los premios físicos que aún no
 * estén decididos se quedan como "Por anunciar".
 */
export type RewardType = 'insignia' | 'premio' | 'ventaja';

export interface Reward {
  type: RewardType;
  text: string;
}

export interface PassLevel {
  level: number;
  name: string;
  jp: string;
  points: number;
  rewards: Reward[];
}

export const PASS_LEVELS: PassLevel[] = [
  { level: 1, name: 'Novato', jp: '初心者', points: 0, rewards: [{ type: 'insignia', text: 'Insignia Novato' }] },
  { level: 2, name: 'Rookie', jp: 'ルーキー', points: 100, rewards: [{ type: 'insignia', text: 'Insignia Rookie' }] },
  {
    level: 3, name: 'Street', jp: 'ストリート', points: 300, rewards: [
      { type: 'insignia', text: 'Insignia Street' },
      { type: 'premio', text: 'Premio físico · Por anunciar' },
    ],
  },
  {
    level: 4, name: 'Touge Runner', jp: '峠ランナー', points: 500, rewards: [
      { type: 'insignia', text: 'Insignia Touge Runner' },
      { type: 'ventaja', text: 'Eliges tu posición de salida en una ruta' },
    ],
  },
  {
    level: 5, name: 'Ace', jp: 'エース', points: 800, rewards: [
      { type: 'insignia', text: 'Insignia Ace' },
      { type: 'premio', text: 'Premio físico · Por anunciar' },
    ],
  },
  {
    level: 6, name: 'Leyenda del puerto', jp: '峠の伝説', points: 1200, rewards: [
      { type: 'insignia', text: 'Insignia Leyenda del puerto' },
      { type: 'premio', text: 'Premio físico · Por anunciar' },
      { type: 'ventaja', text: 'Plaza reservada en quedadas y eventos' },
    ],
  },
];

export const REWARD_LABEL: Record<RewardType, string> = {
  insignia: 'Insignia',
  premio: 'Premio',
  ventaja: 'Ventaja',
};

/** Nivel actual y progreso hacia el siguiente según los puntos. */
export function levelFor(points: number) {
  let current = PASS_LEVELS[0];
  for (const l of PASS_LEVELS) if (points >= l.points) current = l;
  const next = PASS_LEVELS.find((l) => l.points > points) ?? null;
  const progress = next ? Math.round(((points - current.points) / (next.points - current.points)) * 100) : 100;
  return { current, next, progress, missing: next ? next.points - points : 0 };
}
