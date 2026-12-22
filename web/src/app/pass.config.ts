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
/** La camiseta de la Temporada 1 (fotos de la propia web, en public/img/recompensas). */
const SHIRT_T1 = ['espalda', 'delante', 'puesta-espalda', 'puesta-delante', 'doblada', 'manga-izquierda', 'manga-derecha'].map((v) => `/img/recompensas/camiseta-t1/${v}`);
const L = (level: number, free: Reward, premium: Reward | null = null): PassLevel =>
  ({ level, title: `Nivel ${level}`, xp: 100, cum: level * 100, overpass: level > 20, free, premium });
export const DEFAULT_LEVELS: PassLevel[] = [
  L(1, R('Bolsita de chuches', 'objeto')), L(2, R('Título: Novato', 'titulo')), L(3, R('Marco Trazo Polar', 'marco')),
  L(4, R('Un Minecraft navideño', 'banner')), L(5, R('Insignia especial', 'insignia'), R('Ambientador', 'objeto')),
  L(6, R('Marco de perfil', 'marco')), L(7, R('Sticker personalizado', 'objeto', true)), L(8, R('Título: Copiloto', 'titulo')),
  L(9, R('Pegatina de temporada', 'objeto')), L(10, R('Pegatina TS', 'objeto'), R('Pegatina premium', 'objeto')),
  L(11, R('Bolsita de chuches', 'objeto')), L(12, R('Insignia de veterano', 'insignia')), L(13, R('Foto aleatoria', 'objeto')),
  L(14, R('Título: Espíritu del Touge', 'titulo')), L(15, R('Pegatina', 'objeto'), R('Llavero exclusivo', 'objeto')),
  L(16, R('Marco de perfil especial', 'marco')), L(17, R('Foto aleatoria', 'objeto')), L(18, R('Ventaja en detailing', 'ventaja')),
  L(19, R('Insignia de élite', 'insignia')), L(20, { ...R('Camiseta de temporada', 'objeto'), image: { src: SHIRT_T1[0], w: 1400, h: 1400, color: '#0b0b0d', gallery: SHIRT_T1 } }, R('Reconocimiento de temporada 1', 'objeto')),
  L(21, R('Título: Recién llegado a Touge Spirit', 'titulo')), L(22, R('Título: Novato de Temporada 1', 'titulo')),
  L(23, R('Título: Espíritu Navideño', 'titulo')), L(24, R('Título: Leyenda navideña', 'titulo')), L(25, R('Título: As de Temporada 1', 'titulo')),
];

/** Precio provisional del pase premium (se paga a un admin; ver sección Apoya). */
export const PREMIUM_PRICE = 35;

export const KIND_LABEL: Record<ActivityKind, string> = {
  ruta: 'Ruta', quedada: 'Quedada', evento: 'Evento', benefico: 'Benéfico', exposicion: 'Exposición', solidaria: 'Solidaria', otro: 'Otro',
};

export const REWARD_TYPE: Record<RewardType, { label: string; icon: IconName; digital: boolean }> = {
  titulo: { label: 'Título', icon: 'tag', digital: true },
  insignia: { label: 'Insignia', icon: 'medal', digital: true },
  banner: { label: 'Banner de perfil', icon: 'image', digital: true },
  marco: { label: 'Marco de perfil', icon: 'image', digital: true },
  ventaja: { label: 'Ventaja', icon: 'wrench', digital: false },
  objeto: { label: 'Objeto', icon: 'gift', digital: false },
};

/** Icono de una recompensa sin imagen: por lo que es (chuches, pegatina, llavero…) o, si no, por su tipo. */
const REWARD_ICONS: [RegExp, IconName][] = [
  [/chuche|caramelo|dulce/i, 'candy-cane'], [/pegatina|sticker/i, 'note-sticky'], [/llavero/i, 'key'], [/foto/i, 'camera'],
  [/camiseta|sudadera/i, 'shirt'], [/ambientador/i, 'wind'], [/reconocimiento|trofeo/i, 'award'], [/detailing|lavado/i, 'wrench'],
];
export const rewardIcon = (r: Pick<Reward, 'name' | 'type'> | null | undefined): IconName =>
  !r ? 'gift' : (REWARD_ICONS.find(([re]) => re.test(r.name))?.[1] ?? REWARD_TYPE[r.type]?.icon ?? 'gift');

export const REWARD_STATE: Record<RewardState, { label: string; emoji: string }> = {
  locked: { label: 'Bloqueada', emoji: '🔒' },
  available: { label: 'Disponible para reclamar', emoji: '🔓' },
  pending: { label: 'Pendiente de entrega', emoji: '📦' },
  done: { label: 'Reclamada', emoji: '✅' },
};

/** Estilo del marco de perfil según su nivel (los de nivel alto, más especiales). */
export const frameClass = (key: string | null | undefined) => {
  if (!key) return '';
  if (rankLook(key)) return 'frame--rank rank-' + rankLook(key);
  const level = Number(key.split(':')[1] ?? 0);
  if (level === 3 && key.split(':')[0] === '1') return 'frame--polar';
  return level >= 15 ? 'frame--gold' : level >= 10 ? 'frame--xmas' : 'frame--silver';
};

/** Rangos de colaborador (aportaciones acumuladas). */
export const SUPPORTER_RANKS = [
  { rank: 'SUPPORTER', amount: 15, tier: 'Plata', color: '#d9e3ed' },
  { rank: 'BOOSTER', amount: 25, tier: 'Oro', color: '#f5cb75' },
  { rank: 'BEATER', amount: 40, tier: 'Iridiscente', color: '#b8a1ff' },
] as const;
export const SUPPORTER_COLOR: Record<string, string> = Object.fromEntries(SUPPORTER_RANKS.map((r) => [r.rank, r.color]));

/** El marco reclamado acredita también su banner, incluso en temporadas anteriores. */
export const bannerForFrame = (level: number, seasonId = 1) =>
  level === 3 || (level === 6 && seasonId === 1) ? null :
  level >= 15 ? { key: 'gold', label: 'Cumbre dorada' } :
  level >= 6 ? { key: 'neon', label: 'Neón' } :
  { key: 'ice', label: 'Sierra azul' };

/** Only server-issued rank frame keys activate rank cosmetics. */
export const rankLook = (key: string | null | undefined) => ['rank:SUPPORTER','rank:BOOSTER','rank:BEATER'].includes(key ?? '') ? key!.slice(5) : '';
