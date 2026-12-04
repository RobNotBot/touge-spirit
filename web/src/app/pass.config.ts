/**
 * Pase de temporada de Touge Spirit.
 * Cada actividad validada con QR (rutas, quedadas, eventos benéficos,
 * exposiciones… las que marque la administración) sube UN nivel.
 *
 * Los niveles y recompensas de verdad se editan desde el panel de admin
 * (tabla season_levels). Estos de aquí solo se ven mientras la web conecta
 * o si las cuentas no están configuradas.
 */
import type { ActivityKind, LevelRow } from './services/pass-api';

export const DEFAULT_SEASON = { name: 'Temporada 1', starts_on: '2026-12-01', ends_on: '2027-06-30', levels: 20 };

const T = (level: number, title: string, free: string | null, premium: string | null = null): LevelRow => ({ level, title, free, premium });
export const DEFAULT_LEVELS: LevelRow[] = [
  T(1, 'Novato', 'Insignia Novato'), T(2, 'Rookie', 'Insignia Rookie'), T(3, 'Aprendiz', 'Insignia Aprendiz'),
  T(4, 'Callejero', 'Insignia Callejero'), T(5, 'Piloto de puerto', 'Título «Piloto de puerto»', 'Pegatina exclusiva'),
  T(6, 'Trazada', 'Insignia Trazada'), T(7, 'Ápex', 'Insignia Ápex'), T(8, 'Contravolante', 'Eliges tu posición de salida en una ruta'),
  T(9, 'Punta-tacón', 'Insignia Punta-tacón'), T(10, 'Touge Runner', 'Título «Touge Runner»', 'Llavero personalizado'),
  T(11, 'Convoy', 'Insignia Convoy'), T(12, 'Montaña', 'Plaza reservada en quedadas y eventos'), T(13, 'Nocturno', 'Insignia Nocturno'),
  T(14, 'Kaidō', 'Insignia Kaidō'), T(15, 'Ace', 'Título «Ace»', 'Ambientador o accesorio'), T(16, 'Veterano', 'Insignia Veterano'),
  T(17, 'Maestro', 'Insignia Maestro'), T(18, 'Leyenda local', 'Insignia Leyenda local'), T(19, 'Espíritu touge', 'Insignia Espíritu touge'),
  T(20, 'Leyenda del puerto', 'Título «Leyenda del puerto»', 'Camiseta exclusiva de temporada'),
];

/** Precio provisional del pase premium (se paga a un admin; ver sección Apoya). */
export const PREMIUM_PRICE = 35;

export const KIND_LABEL: Record<ActivityKind, string> = {
  ruta: 'Ruta', quedada: 'Quedada', evento: 'Evento', benefico: 'Benéfico', exposicion: 'Exposición', solidaria: 'Solidaria', otro: 'Otro',
};

/** Rangos de colaborador (aportaciones acumuladas). */
export const SUPPORTER_RANKS = [
  { rank: 'SUPPORTER', amount: 15, tier: 'Bronce', color: '#d08a4e' },
  { rank: 'BOOSTER', amount: 25, tier: 'Plata', color: '#c9d1dc' },
  { rank: 'BEATER', amount: 40, tier: 'Oro', color: '#ffc83d' },
] as const;
export const SUPPORTER_COLOR: Record<string, string> = Object.fromEntries(SUPPORTER_RANKS.map((r) => [r.rank, r.color]));
