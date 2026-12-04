import { Injectable, computed, inject, isDevMode, signal } from '@angular/core';
import { CONFIG } from '../config';
import { levelFor } from '../pass.config';
import { ScrollService } from './scroll.service';
import { type MyPass, type PassApi, type PassProfile, type PassRoute, type PassSeason, type RankRow, type Review, type ReviewInput, type AdminItem, type AttendResult, type AttendRow, type CarInput, type MyCar, type PublicCar, authErrorText } from './pass-api';

export type PassStatus = 'closed' | 'loading' | 'ready' | 'error';

/**
 * Estado del pase de temporada. El cliente de Supabase se descarga solo en
 * el navegador y solo cuando hace falta (no pesa en la carga inicial).
 */
@Injectable({ providedIn: 'root' })
export class PassService {
  private readonly isBrowser = inject(ScrollService).isBrowser;
  private api: PassApi | null = null;
  private started = false;

  /** 'closed': sin Supabase configurado (la sección muestra el sistema y "abre pronto"). */
  readonly status = signal<PassStatus>(CONFIG.supabase.url && CONFIG.supabase.anonKey ? 'loading' : 'closed');
  readonly demo = signal(false);
  readonly userId = signal<string | null>(null);
  readonly profile = signal<PassProfile | null>(null);
  readonly season = signal<PassSeason | null>(null);
  readonly routes = signal<PassRoute[]>([]);
  readonly ranking = signal<RankRow[]>([]);
  readonly mine = signal<MyPass>({ points: 0, routes: [] });
  readonly recovering = signal(false);
  /** Reseñas de los talleres afiliados (usan las mismas cuentas que el pase). */
  readonly reviews = signal<Review[]>([]);
  /** Coches aprobados de las cuentas (se mezclan en El Garaje). */
  readonly publicCars = signal<PublicCar[]>([]);
  /** Mis coches, con su estado de revisión. */
  readonly myCars = signal<MyCar[]>([]);
  /** Solo admins: coches pendientes de revisión. */
  readonly adminQueue = signal<AdminItem[]>([]);
  readonly isAdmin = computed(() => !!this.profile()?.isAdmin);
  /** Puede validar asistencias (admins y organizadores). */
  readonly isOrganizer = computed(() => !!(this.profile()?.isAdmin || this.profile()?.isOrganizer));

  readonly level = computed(() => levelFor(this.mine().points));

  /** Arranca la conexión (se llama cuando la sección se acerca a la pantalla). */
  async start() {
    if (this.started || !this.isBrowser) return;
    const demo = isDevMode() && new URLSearchParams(location.search).has('pase-demo');
    if (this.status() === 'closed' && !demo) return;
    this.started = true;
    this.demo.set(demo);
    this.status.set('loading');
    try {
      if (demo) {
        const { MockPassApi } = await import('./pass-mock');
        this.api = new MockPassApi();
      } else {
        const { SupabasePassApi } = await import('./pass-supabase');
        this.api = new SupabasePassApi(CONFIG.supabase.url, CONFIG.supabase.anonKey);
      }
      this.api.onAuth((event, id) => {
        if (event === 'recovery') this.recovering.set(true);
        if (id !== this.userId()) {
          this.userId.set(id);
          // El ranking también cambia: marca "(tú)" y muestra a quien está oculto solo para sí mismo.
          void Promise.all([this.refreshUser(), this.refreshRanking(), this.refreshReviews()]).then(() => this.refreshGarage());
        }
      });
      this.userId.set(await this.api.currentUser());
      const [season, routes] = await Promise.all([this.api.season(), this.api.routes()]);
      this.season.set(season);
      this.routes.set(routes);
      await Promise.all([this.refreshUser(), this.refreshRanking(), this.refreshReviews(), this.refreshPublicCars()]);
      await this.refreshGarage();
      this.status.set('ready');
    } catch (e) {
      console.error('[pase]', e);
      this.status.set('error');
    }
  }

  private async refreshUser() {
    const id = this.userId();
    if (!this.api) return;
    if (!id) {
      this.profile.set(null);
      this.mine.set({ points: 0, routes: [] });
      return;
    }
    const [profile, mine] = await Promise.all([this.api.profile(id), this.api.myPass()]);
    this.profile.set(profile);
    this.mine.set(mine);
  }

  private async refreshRanking() {
    if (this.api) this.ranking.set(await this.api.leaderboard(50));
  }

  private async refreshPublicCars() {
    if (this.api) this.publicCars.set(await this.api.publicCars());
  }

  /** Mis coches y, si soy admin, la cola de revisión. */
  async refreshGarage() {
    if (!this.api) return;
    if (!this.userId()) {
      this.myCars.set([]);
      this.adminQueue.set([]);
      return;
    }
    const [mine, queue] = await Promise.all([this.api.myCars(), this.isAdmin() ? this.api.adminQueue() : Promise.resolve([])]);
    this.myCars.set(mine);
    this.adminQueue.set(queue);
  }

  private async refreshReviews() {
    if (this.api) this.reviews.set(await this.api.reviews());
  }

  /** Ejecuta una acción y devuelve un mensaje de error legible (o null si fue bien). */
  private async run(action: (api: PassApi) => Promise<unknown>): Promise<string | null> {
    if (!this.api) return 'El pase todavía no está disponible.';
    try {
      await action(this.api);
      return null;
    } catch (e) {
      console.error('[pase]', e);
      return authErrorText(e instanceof Error ? e.message : String(e));
    }
  }

  async signUp(email: string, password: string, alias: string): Promise<{ error: string | null; needsConfirmation?: boolean }> {
    if (!/^[A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ._ -]{3,24}$/.test(alias)) return { error: 'El apodo debe tener entre 3 y 24 caracteres (letras, números, espacios, punto, guion o guion bajo).' };
    if (password.length < 8) return { error: 'La contraseña tiene que tener al menos 8 caracteres.' };
    let needsConfirmation = false;
    const error = await this.run(async (api) => {
      if (!(await api.aliasAvailable(alias))) throw new Error('profiles_alias_key');
      needsConfirmation = (await api.signUp(email, password, alias)).needsConfirmation;
    });
    return { error, needsConfirmation };
  }

  signIn(email: string, password: string) {
    return this.run((api) => api.signIn(email, password));
  }

  signOut() {
    return this.run((api) => api.signOut());
  }

  sendReset(email: string) {
    return this.run((api) => api.sendReset(email));
  }

  async setPassword(password: string) {
    if (password.length < 8) return 'La contraseña tiene que tener al menos 8 caracteres.';
    const error = await this.run((api) => api.setPassword(password));
    if (!error) this.recovering.set(false);
    return error;
  }

  async setPublic(value: boolean) {
    const id = this.userId();
    if (!id) return 'Tienes que iniciar sesión.';
    const error = await this.run((api) => api.setPublic(id, value));
    if (!error) {
      this.profile.update((p) => (p ? { ...p, isPublic: value } : p));
      await this.refreshRanking();
    }
    return error;
  }

  // ------------------------------------------------------------ Asistencia con QR

  /** Mi QR de asistencia (o null si no se pudo pedir). */
  async checkinToken(): Promise<{ token: string; expiresIn: number } | null> {
    if (!this.api || !this.userId()) return null;
    try {
      return await this.api.checkinToken();
    } catch (e) {
      console.error('[pase]', e);
      return null;
    }
  }

  /** Recarga mis puntos y el ranking (p. ej. tras validarme un organizador). */
  async refreshMine() {
    await Promise.all([this.refreshUser(), this.refreshRanking()]);
  }

  private fail(e: unknown) {
    console.error('[pase]', e);
    return { ok: false as const, error: authErrorText(e instanceof Error ? e.message : String(e)) };
  }

  async organizerCheckin(routeId: string, token: string | null, alias: string | null): Promise<AttendResult> {
    if (!this.api) return { ok: false, error: 'El pase no está disponible.' };
    try {
      const r = await this.api.organizerCheckin(routeId, token, alias);
      if (r.ok) void this.refreshMine();
      return r;
    } catch (e) {
      return this.fail(e);
    }
  }

  async organizerUndo(routeId: string, alias: string) {
    if (!this.api) return { ok: false as const, error: 'El pase no está disponible.' };
    try {
      const r = await this.api.organizerUndo(routeId, alias);
      if (r.ok) void this.refreshMine();
      return r;
    } catch (e) {
      return this.fail(e);
    }
  }

  async routeAttendance(routeId: string): Promise<AttendRow[]> {
    try {
      return this.api ? await this.api.routeAttendance(routeId) : [];
    } catch (e) {
      console.error('[pase]', e);
      return [];
    }
  }

  async organizerFind(q: string): Promise<string[]> {
    try {
      return this.api ? await this.api.organizerFind(q) : [];
    } catch {
      return [];
    }
  }

  async saveReview(input: ReviewInput): Promise<{ ok: boolean; message: string }> {
    if (!this.api || !this.userId()) return { ok: false, message: 'Entra con tu cuenta del club para opinar.' };
    try {
      const r = await this.api.saveReview(input);
      if (!r.ok) return { ok: false, message: r.error };
      await this.refreshReviews();
      return { ok: true, message: r.created === false ? 'Reseña actualizada.' : 'Reseña publicada. ¡Gracias por contarlo!' };
    } catch (e) {
      console.error('[reseñas]', e);
      return { ok: false, message: authErrorText(e instanceof Error ? e.message : String(e)) };
    }
  }

  async deleteReview(workshopId: string): Promise<{ ok: boolean; message: string }> {
    if (!this.api) return { ok: false, message: 'Las reseñas todavía no están disponibles.' };
    try {
      const r = await this.api.deleteReview(workshopId);
      if (!r.ok) return { ok: false, message: r.error };
      await this.removePhotos((r.media ?? []).map((m) => m.src));
      await this.refreshReviews();
      return { ok: true, message: 'Reseña borrada.' };
    } catch (e) {
      console.error('[reseñas]', e);
      return { ok: false, message: authErrorText(e instanceof Error ? e.message : String(e)) };
    }
  }

  // ------------------------------------------------------------ Mi garaje

  photoUrl(src: string, size: 640 | 1400) {
    return this.api ? this.api.photoUrl(src, size) : `${src}-${size}.webp`;
  }

  videoUrl(src: string) {
    return this.api ? this.api.videoUrl(src) : src;
  }

  /** Sube un vídeo de reseña. Devuelve su src o un error legible. */
  async uploadVideo(file: File): Promise<{ src?: string; error?: string }> {
    const id = this.userId();
    if (!this.api || !id) return { error: 'Entra con tu cuenta para subir vídeos.' };
    try {
      return { src: await this.api.uploadVideo(id, file) };
    } catch (e) {
      console.error('[reseñas]', e);
      const m = e instanceof Error ? e.message : String(e);
      return { error: /size|too large|exceeded|413/i.test(m) ? 'El vídeo pesa demasiado (máximo 40 MB).' : /mime|type/i.test(m) ? 'Formato de vídeo no admitido (usa MP4, WebM o MOV).' : authErrorText(m) };
    }
  }

  /** Sube una foto ya procesada. Devuelve su src o un error legible. */
  async uploadPhoto(sizes: { 640: Blob; 1400: Blob }, kind: 'garage' | 'reviews' = 'garage'): Promise<{ src?: string; error?: string }> {
    const id = this.userId();
    if (!this.api || !id) return { error: 'Entra con tu cuenta para subir fotos.' };
    try {
      return { src: await this.api.uploadPhoto(id, sizes, kind) };
    } catch (e) {
      console.error('[garaje]', e);
      const m = e instanceof Error ? e.message : String(e);
      return { error: /size|too large|exceeded/i.test(m) ? 'La foto pesa demasiado.' : authErrorText(m) };
    }
  }

  removePhotos(srcs: string[]) {
    return this.api?.removePhotos(srcs).catch((e) => console.error('[garaje]', e));
  }

  async saveCar(id: string | null, input: CarInput): Promise<{ ok: boolean; message: string }> {
    if (!this.api || !this.userId()) return { ok: false, message: 'Entra con tu cuenta del club.' };
    try {
      const r = await this.api.saveCar(id, input);
      if (!r.ok) return { ok: false, message: r.error };
      await this.refreshGarage();
      return { ok: true, message: id ? 'Cambios enviados. Un admin los revisará; mientras, sigue saliendo la versión aprobada.' : 'Enviado. Saldrá en El Garaje cuando un admin lo revise.' };
    } catch (e) {
      console.error('[garaje]', e);
      return { ok: false, message: authErrorText(e instanceof Error ? e.message : String(e)) };
    }
  }

  async deleteCar(id: string): Promise<{ ok: boolean; message: string }> {
    if (!this.api) return { ok: false, message: 'No disponible.' };
    try {
      const r = await this.api.deleteCar(id);
      if (!r.ok) return { ok: false, message: r.error };
      // Fotos del borrador y de la versión publicada (cada foto es de un solo coche)
      const published = this.publicCars().find((p) => p.uid === id)?.photos ?? [];
      await this.removePhotos([...new Set([...(r.photos ?? []), ...published].map((p) => p.src))]);
      await Promise.all([this.refreshGarage(), this.refreshPublicCars()]);
      return { ok: true, message: 'Coche borrado.' };
    } catch (e) {
      console.error('[garaje]', e);
      return { ok: false, message: authErrorText(e instanceof Error ? e.message : String(e)) };
    }
  }

  async adminDecide(id: string, approve: boolean, note: string | null): Promise<{ ok: boolean; message: string }> {
    if (!this.api) return { ok: false, message: 'No disponible.' };
    try {
      const r = await this.api.adminDecide(id, approve, note);
      if (!r.ok) return { ok: false, message: r.error };
      await Promise.all([this.refreshGarage(), this.refreshPublicCars()]);
      return { ok: true, message: approve ? 'Aprobado: ya sale en El Garaje.' : 'Rechazado. El dueño verá el motivo.' };
    } catch (e) {
      console.error('[garaje]', e);
      return { ok: false, message: authErrorText(e instanceof Error ? e.message : String(e)) };
    }
  }
}
