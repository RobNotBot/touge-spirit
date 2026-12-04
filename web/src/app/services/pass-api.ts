/** Contrato entre la web y el backend del pase (Supabase o la simulación de desarrollo). */
export interface PassSeason {
  name: string;
  startsOn: string;
  endsOn: string | null;
}

export interface PassRoute {
  id: string;
  title: string;
  kind: 'ruta' | 'quedada' | 'evento';
  date: string;
  points: number;
  opens: string;
  closes: string;
}

export interface PassProfile {
  alias: string;
  isPublic: boolean;
  isAdmin?: boolean;
  /** Puede validar asistencias en las rutas (los admins también). */
  isOrganizer?: boolean;
}

export interface MyPass {
  points: number;
  routes: { title: string; kind: string; date: string; points: number }[];
}

export interface RankRow {
  alias: string;
  points: number;
  routes: number;
  isMe: boolean;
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

export type AuthEvent = 'signed-in' | 'signed-out' | 'recovery';

/** Reseña de un taller afiliado (ver talleres.config.ts). */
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
  /** Solo para el autor: un administrador la ha ocultado. */
  isHidden: boolean;
  media: ReviewMedia[];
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

/** Foto de un coche de cuenta: src "u/<usuario>/<uuid>" (almacenamiento) o "img/garage/…" (la web). */
export interface CarPhoto {
  src: string;
  w: number;
  h: number;
  color: string;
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

export type SimpleResult = { ok: true; id?: string; photos?: CarPhoto[] } | { ok: false; error: string };

export interface PassApi {
  /** Id del usuario con sesión, o null. */
  currentUser(): Promise<string | null>;
  onAuth(cb: (event: AuthEvent, userId: string | null) => void): void;
  signUp(email: string, password: string, alias: string): Promise<{ needsConfirmation: boolean }>;
  signIn(email: string, password: string): Promise<void>;
  signOut(): Promise<void>;
  sendReset(email: string): Promise<void>;
  setPassword(password: string): Promise<void>;
  aliasAvailable(alias: string): Promise<boolean>;
  season(): Promise<PassSeason | null>;
  routes(): Promise<PassRoute[]>;
  leaderboard(limit: number): Promise<RankRow[]>;
  profile(userId: string): Promise<PassProfile | null>;
  setPublic(userId: string, value: boolean): Promise<void>;
  myPass(): Promise<MyPass>;
  /** Mi QR de asistencia (cambia cada 30 s). */
  checkinToken(): Promise<{ token: string; expiresIn: number }>;
  // Organizadores
  organizerCheckin(routeId: string, token: string | null, alias: string | null): Promise<AttendResult>;
  organizerUndo(routeId: string, alias: string): Promise<SimpleResult>;
  routeAttendance(routeId: string): Promise<AttendRow[]>;
  organizerFind(q: string): Promise<string[]>;
  reviews(): Promise<Review[]>;
  saveReview(input: ReviewInput): Promise<ReviewResult>;
  deleteReview(workshopId: string): Promise<ReviewResult>;

  // Mi garaje
  /** URL de una foto en uno de sus tamaños. */
  photoUrl(src: string, size: 640 | 1400): string;
  publicCars(): Promise<PublicCar[]>;
  myCars(): Promise<MyCar[]>;
  /** Sube una foto ya procesada (matrícula tapada) en sus dos tamaños. Devuelve su src ("u/…" garaje, "r/…" reseñas). */
  uploadPhoto(userId: string, sizes: { 640: Blob; 1400: Blob }, kind?: 'garage' | 'reviews'): Promise<string>;
  /** Sube un vídeo de reseña tal cual. Devuelve su src ("r/<usuario>/<uuid>.mp4"). */
  uploadVideo(userId: string, file: File): Promise<string>;
  videoUrl(src: string): string;
  /** Borra fotos y vídeos subidos (de cualquiera de los dos almacenes). */
  removePhotos(srcs: string[]): Promise<void>;
  saveCar(id: string | null, car: CarInput): Promise<SimpleResult>;
  deleteCar(id: string): Promise<SimpleResult>;
  adminQueue(): Promise<AdminItem[]>;
  adminDecide(id: string, approve: boolean, note: string | null): Promise<SimpleResult>;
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
  if (m.includes('failed to fetch') || m.includes('network')) return 'No hay conexión con el servidor. Inténtalo de nuevo.';
  return 'Algo ha fallado. Inténtalo de nuevo en un momento.';
}
