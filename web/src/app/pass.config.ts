/**
 * Pase de temporada de Touge Spirit (v2).
 * Cada actividad validada con QR da experiencia (XP): 100 XP = un nivel,
 * 50 = medio. Niveles 1-20 = pase (gratis + premium en 5, 10, 15 y 20),
 * 21-25 = sobrepase (títulos de temporada).
 *
 * Los niveles y recompensas de verdad se editan desde el panel de admin
 * (tabla season_levels). Estos de aquí solo se ven mientras la web conecta
 * o si las cuentas no están configuradas.
 */
import type { ActivityKind, PassLevel, Reward, RewardState, RewardType } from './services/pass-api';
import type { IconName } from './components/icon/icon';

export const DEFAULT_SEASON = { name: 'Temporada 1', starts_on: '2026-12-01', ends_on: '2027-06-30', levels: 25, main_levels: 20 };

const R = (name: string, type: RewardType, photo = false): Reward => ({ name, type, photo, image: null, state: 'locked' });
const L = (level: number, free: Reward, premium: Reward | null = null): PassLevel =>
  ({ level, title: `Nivel ${level}`, xp: 100, cum: level * 100, overpass: level > 20, free, premium });
export const DEFAULT_LEVELS: PassLevel[] = [
  L(1, R('Bolsita de chuches', 'objeto')), L(2, R('Título: Novato', 'titulo')), L(3, R('Insignia de temporada', 'insignia')),
  L(4, R('Pegatina TS', 'objeto')), L(5, R('Insignia especial', 'insignia'), R('Ambientador', 'objeto')),
  L(6, R('Marco de perfil', 'marco')), L(7, R('Sticker personalizado', 'objeto', true)), L(8, R('Título: Copiloto', 'titulo')),
  L(9, R('Pegatina de temporada', 'objeto')), L(10, R('Pegatina TS', 'objeto'), R('Pegatina premium', 'objeto')),
  L(11, R('Bolsita de chuches', 'objeto')), L(12, R('Insignia de veterano', 'insignia')), L(13, R('Foto aleatoria', 'objeto')),
  L(14, R('Título: Espíritu del Touge', 'titulo')), L(15, R('Pegatina', 'objeto'), R('Llavero exclusivo', 'objeto')),
  L(16, R('Marco de perfil especial', 'marco')), L(17, R('Foto aleatoria', 'objeto')), L(18, R('Ventaja en detailing', 'ventaja')),
  L(19, R('Insignia de élite', 'insignia')), L(20, R('Camiseta de temporada', 'objeto'), R('Reconocimiento de temporada 1', 'objeto')),
  L(21, R('Título: Recién llegado a Touge Spirit', 'titulo')), L(22, R('Título: Novato de Temporada 1', 'titulo')),
  L(23, R('Título: Espíritu Navideño', 'titulo')), L(24, R('Título: Leyenda navideña', 'titulo')), L(25, R('Título: As de Temporada 1', 'titulo')),
];

/** Precio provisional del pase premium (se paga a un admin; ver sección Apoya). */
export const PREMIUM_PRICE = 35;

export const KIND_LABEL: Record<ActivityKind, string> = {
  ruta: 'Ruta', quedada: 'Quedada', evento: 'Evento', benefico: 'Benéfico', exposicion: 'Exposición', solidaria: 'Solidaria', otro: 'Otro',
};

export const REWARD_TYPE: Record<RewardType, { label: string; icon: IconName; digital: boolean }> = {
  titulo: { label: 'Título', icon: 'flag-checkered', digital: true },
  insignia: { label: 'Insignia', icon: 'medal', digital: true },
  marco: { label: 'Marco de perfil', icon: 'user', digital: true },
  ventaja: { label: 'Ventaja', icon: 'star', digital: false },
  objeto: { label: 'Objeto', icon: 'gift', digital: false },
};

export const REWARD_STATE: Record<RewardState, { label: string; emoji: string }> = {
  locked: { label: 'Bloqueada', emoji: '🔒' },
  available: { label: 'Disponible para reclamar', emoji: '🔓' },
  pending: { label: 'Pendiente de entrega', emoji: '📦' },
  done: { label: 'Reclamada', emoji: '✅' },
};

/** Estilo del marco de perfil según su nivel (los de nivel alto, más especiales). */
export const frameClass = (key: string | null | undefined) => {
  if (!key) return '';
  const level = Number(key.split(':')[1] ?? 0);
  return level >= 15 ? 'frame--gold' : level >= 10 ? 'frame--xmas' : 'frame--silver';
};

/** Rangos de colaborador (aportaciones acumuladas). */
export const SUPPORTER_RANKS = [
  { rank: 'SUPPORTER', amount: 15, tier: 'Bronce', color: '#d08a4e' },
  { rank: 'BOOSTER', amount: 25, tier: 'Plata', color: '#c9d1dc' },
  { rank: 'BEATER', amount: 40, tier: 'Oro', color: '#ffc83d' },
] as const;
export const SUPPORTER_COLOR: Record<string, string> = Object.fromEntries(SUPPORTER_RANKS.map((r) => [r.rank, r.color]));
