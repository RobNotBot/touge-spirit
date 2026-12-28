/**
 * Contrato entre la web y la base de datos de las cuentas del club.
 * Todo pasa por funciones SQL (rpc) de supabase/schema.sql; el "transporte"
 * es Supabase en la web publicada o la misma base de datos ejecutándose en el
 * navegador (PGlite) en el modo demo de desarrollo.
 */

/** Cómo se habla con la base de datos, la autenticación y el almacenamiento de fotos. */
export interface Transport {
  radioClient?(): import('@supabase/supabase-js').SupabaseClient;
  readBanner?(): Promise<string | null>;
  readTitles?(): Promise<string[] | null>;
  writeTitles?(titles: string[]): Promise<void>;
  readBadge?(): Promise<string | null>;
  writeBadge?(key: string | null): Promise<void>;
  writeBanner?(key: string): Promise<void>;
  rpc<T = unknown>(fn: string, args?: Record<string, unknown>): Promise<T>;
  currentUser(): Promise<string | null>;
  onAuth(cb: (event: AuthEvent, userId: string | null) => void): void;
  signUp(email: string, password: string, alias: string): Promise<{ needsConfirmation: boolean }>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  sendReset(email: string): Promise<void>;
  setPassword(password: string): Promise<void>;
  upload(bucket: string, path: string, file: Blob, contentType: string): Promise<void>;
  /** Borra archivos y dice cuántos ha borrado de verdad (Supabase no da error si no puede). */
  remove(bucket: string, paths: string[]): Promise<number>;
  /** URL temporales de archivos de un almacén privado (ruta → URL). */
  signedUrls(bucket: string, paths: string[], seconds: number): Promise<Record<string, string>>;
  /** URL pública de un archivo subido. */
  publicUrl(bucket: string, path: string): string;
}

export type AuthEvent = 'signed-in' | 'signed-out' | 'recovery';
export type Ok<T = object> = ({ ok: true } & T) | { ok: false; error: string };

// ------------------------------------------------------------ Temporada y pase

export type ActivityKind = 'ruta' | 'quedada' | 'evento' | 'benefico' | 'exposicion' | 'solidaria' | 'otro';

export interface PassRoute {
  id: string;
  title: string;
  kind: ActivityKind;
  date: string;
  /** Experiencia que da (100 = un nivel, 50 = medio). */
  xp: number;
  /** Sube experiencia en el pase. */
  counts: boolean;
  opens: string;
  closes: string;
  destination?: string | null;
  meeting_point?: string | null;
  meeting_time?: string | null;
  description?: string | null;
}

export type RewardType = 'banner' | 'titulo' | 'insignia' | 'marco' | 'ventaja' | 'objeto';
/** bloqueada → disponible para reclamar → pendiente de entrega → reclamada (y entregada) */
export type RewardState = 'locked' | 'available' | 'pending' | 'done';

export interface Reward {
  name: string;
  type: RewardType;
  image: RewardImage | null;
  /** Hay que adjuntar una foto al reclamarla. */
  photo: boolean;
  state: RewardState;
}

export interface PassLevel {
  level: number;
  title: string;
  /** XP que pide este nivel y XP acumulada para alcanzarlo. */
  xp: number;
  cum: number;
  /** Sobrepase (21-25). */
  overpass: boolean;
  free: Reward | null;
  premium: Reward | null;
}

export interface MissionDef {
  code: string;
  title: string;
  description: string;
  target: number;
  reward: string | null;
  reward_type: RewardType | null;
  needs_photo: boolean;
  kind: 'racha' | 'asistencias' | 'nivel' | 'solidaria' | 'manual';
}

export interface SeasonInfo {
  season: { id: number; name: string; starts_on: string; ends_on: string | null; levels: number; main_levels: number } | null;
  levels: PassLevel[];
  routes: PassRoute[];
  missions: MissionDef[];
}

export interface Mission extends MissionDef {
  physical: boolean;
  xp: number;
  progress: number;
  done: boolean;
  state: RewardState;
}

export type SupporterRank = 'SUPPORTER' | 'BOOSTER' | 'BEATER' | null;

export interface Inventory {
  banners?: string[];
  titles: string[];
  badges: { name: string; season: string; earned_on?: string }[];
  frames: { key: string; name: string; level: number; season: string }[];
}

export interface MyProfile {
  alias: string;
  is_public: boolean;
  is_admin: boolean;
  is_organizer: boolean;
  avatar: CarPhoto | null;
  avatar_custom: boolean;
  title: string | null;
  frame: string | null;
  inventory: Inventory;
  xp: number;
  level: number;
  /** XP acumulada al empezar mi nivel actual y la que pide el siguiente (null = pase completo). */
  level_start: number;
  next_at: number | null;
  activities: number;
  premium: boolean;
  season_over: boolean;
  history: { title: string; kind: ActivityKind; date: string; counts: boolean; xp: number }[];
  streak: { current: number; best: number };
  missions: Mission[];
  track: PassLevel[];
  supporter: { rank: SupporterRank; total: number; pending?: SupporterRank; style?: SupporterRank };
}

export interface RankRow {
  alias: string;
  level: number;
  xp: number;
  frame: string | null;
  activities: number;
  is_me: boolean;
  avatar: CarPhoto | null;
  title: string | null;
  supporter: SupporterRank;
  premium: boolean;
}

/** Resultado de validar una asistencia (organizadores). */
export type AttendResult =
  | { ok: true; alias: string; cars: string | null; points: number; already: boolean }
  | { ok: false; error: string };

export interface AttendRow {
  alias: string;
  at: string;
  /** Organizador que lo validó. */
  by: string | null;
}

// ------------------------------------------------------------ Talleres y reseñas

export interface Workshop {
  id: string;
  name: string;
  area: string | null;
  address: string | null;
  maps_query: string | null;
  phone: string | null;
  whatsapp: string | null;
  instagram: string | null;
  booking: string | null;
  hours: string | null;
  services: string | null;
  about: string | null;
  offer: string | null;
  photos: CarPhoto[];
  verified: boolean;
  is_mine: boolean;
  active: boolean;
  claim_pending: boolean;
}

/** Reseña de un taller afiliado. */
export interface Review {
  id: string;
  workshopId: string;
  alias: string;
  car: string;
  service: string;
  rating: number;
  body: string;
  /** Mes de la visita (AAAA-MM-01) o null. */
  visitedOn: string | null;
  createdAt: string;
  updatedAt: string;
  isMine: boolean;
  /** Para el autor y los admins: está oculta. */
  isHidden: boolean;
  media: ReviewMedia[];
  avatar: CarPhoto | null;
  supporter: SupporterRank;
  reply: string | null;
  repliedAt: string | null;
  helpful: number;
  voted: boolean;
}

/** Foto (src "r/<usuario>/<uuid>", con tamaños 640/1400) o vídeo (src con extensión) de una reseña. */
export type ReviewMedia = { type: 'photo'; src: string; w: number; h: number; color: string } | { type: 'video'; src: string };

export interface ReviewInput {
  workshopId: string;
  car: string;
  service: string;
  rating: number;
  body: string;
  visitedOn: string | null;
  media: ReviewMedia[];
}

export type ReviewResult = { ok: true; created?: boolean; media?: ReviewMedia[] } | { ok: false; error: string };

// ------------------------------------------------------------ Mi garaje

/** Foto: src "u/…" (garaje), "r/…" (reseñas), "w/…" (negocios) o "img/garage/…" (la web). */
export interface CarPhoto {
  src: string;
  w: number;
  h: number;
  color: string;
}

/** Imagen de una recompensa: una foto y, si tiene, más vistas (la camiseta: delante, detrás, mangas). */
export interface RewardImage extends CarPhoto {
  gallery?: string[];
}

// ------------------------------------------------------------ Inscripciones y convoyes

/** Resumen de cada actividad: cuántos van y, con sesión, si voy yo y en qué convoy. */
export interface RouteSignupSummary {
  id: string;
  count: number;
  open: boolean;
  /** La actividad tiene punto de encuentro con plazas. */
  layout: boolean;
  me: boolean;
  convoy: string | null;
  leader: boolean;
  /** Número de mi plaza ("101"). */
  spot: string | null;
}

/** Plaza de un punto de encuentro (de las coordenadas de Google Maps). */
export interface Spot {
  /** "convoy-plaza", p. ej. "1-101". */
  id: string;
  convoy: string;
  plaza: string;
  leader: boolean;
  lat: number;
  lng: number;
}

export interface MeetingLayout {
  id: number;
  name: string;
  spots: Spot[];
}

export interface RoutePerson {
  alias: string;
  avatar: CarPhoto | null;
  frame: string | null;
  title: string | null;
  car: string | null;
  convoy: string | null;
  leader: boolean;
  spot: string | null;
  is_me: boolean;
  /** Perfil privado: solo se sabe que alguien va (el alias es un texto de relleno). */
  hidden?: boolean;
  /** Ya validado en la actividad. */
  checked: boolean;
  /** Solo la ven los organizadores. */
  note: string | null;
}

export interface RoutePeople {
  open: boolean;
  organizer: boolean;
  me: { car_id: string | null; car_text: string | null; note: string; convoy: string | null; leader: boolean; spot: string | null } | null;
  layout: MeetingLayout | null;
  people: RoutePerson[];
}

/** Datos que el dueño rellena de su coche. */
export interface CarInput {
  type: 'coche' | 'moto';
  brand: string;
  model: string;
  year: number | null;
  engine: string;
  cv: number | null;
  /** Una modificación por línea; vacío = de serie. */
  mods: string;
  instagram: string | null;
  catalogId: string | null;
  claimCarId: string | null;
  photos: CarPhoto[];
}

export type CarStatus = 'pendiente' | 'aprobado' | 'rechazado';

export interface MyCar extends CarInput {
  id: string;
  status: CarStatus;
  adminNote: string | null;
  /** Hay una versión aprobada en El Garaje. */
  isPublished: boolean;
  isHidden: boolean;
  updatedAt: string;
}

/** Coche aprobado tal y como sale en El Garaje. */
export interface PublicCar extends Omit<CarInput, 'claimCarId'> {
  uid: string;
  claim: string | null;
  owner: string;
  joined: string;
}

export interface AdminItem extends CarInput {
  id: string;
  alias: string;
  published: Omit<CarInput, 'claimCarId'> | null;
  updatedAt: string;
}

export type SimpleResult = { ok: true; id?: string; photos?: CarPhoto[]; removed?: string[] } | { ok: false; error: string; changed?: boolean };

// ------------------------------------------------------------ Avisos y tesorería

export interface Notice {
  id: number;
  text: string;
  link: string | null;
  at: string;
  read: boolean;
}

export interface TreasurySummary {
  balance: number;
  income: number;
  contributions: number;
  passes: number;
  other_income: number;
  expenses: number;
  gifts: number;
  updated: string | null;
  movements: { date: string; kind: 'ingreso' | 'gasto'; amount: number; concept: string; category: string }[];
}

/** Traduce los mensajes de error de Supabase Auth más habituales. */
export function authErrorText(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'Email o contraseña incorrectos.';
  if (m.includes('email not confirmed')) return 'Tienes que confirmar tu email antes de entrar (revisa tu correo).';
  if (m.includes('already registered') || m.includes('already been registered')) return 'Ya hay una cuenta con ese email. Prueba a entrar.';
  if (m.includes('password should be') || m.includes('weak password')) return 'La contraseña es demasiado débil. Usa al menos 8 caracteres.';
  // Límite de envío de emails de Supabase (confirmación de cuenta, recuperar contraseña): no es culpa del usuario
  if (m.includes('email rate limit') || m.includes('over_email_send_rate_limit') || m.includes('error sending'))
    return 'Ahora mismo no podemos enviar el email de confirmación. Inténtalo más tarde y avisa a un administrador por el grupo.';
  if (m.includes('rate limit') || m.includes('too many')) return 'Demasiados intentos seguidos. Espera un poco y vuelve a probar.';
  if (m.includes('alias_format') || m.includes('profiles_alias_key') || m.includes('database error saving new user'))
    return 'Ese apodo no es válido o ya está cogido.';
  if (m.includes('row-level security') || m.includes('unauthorized'))
    return 'No se ha podido subir. Puede que hayas llegado al límite de archivos: borra los que no uses o prueba mañana.';
  if (m.includes('failed to fetch') || m.includes('network')) return 'No hay conexión con el servidor. Inténtalo de nuevo.';
  return 'Algo ha fallado. Inténtalo de nuevo en un momento.';
}
