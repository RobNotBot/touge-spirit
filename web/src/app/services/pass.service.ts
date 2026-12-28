import { Injectable, computed, inject, isDevMode, signal } from '@angular/core';
import { CONFIG } from '../config';
import { ScrollService } from './scroll.service';
import { PassApi, type UploadKind } from './pass-rpc';
import {
  type AdminItem, type AttendResult, type AttendRow, type CarInput, type CarPhoto, type MyCar, type MyProfile, type Notice, type Ok,
  type PublicCar, type RankRow, type Review, type RouteSignupSummary, type RoutePeople, type ReviewInput, type SeasonInfo, type Workshop, authErrorText,
} from './pass-api';

export type PassStatus = 'closed' | 'loading' | 'ready' | 'error';

/**
 * Estado de las cuentas del club: pase, perfil, ranking, reseñas, talleres,
 * Mi garaje y avisos. El cliente de Supabase se descarga solo en el navegador
 * y solo cuando hace falta (no pesa en la carga inicial).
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
  /** Mi perfil completo (nivel, misiones, recompensas…), o null sin sesión. */
  readonly titles = signal<string[] | null>(null);
  async saveTitles(titles: string[]) {
    const id = this.userId();
    if (!id || !this.api || titles.length > 5 || titles.some(t => !this.profile()?.inventory.titles.includes(t))) return false;
    try {
      await this.api.writeTitles(titles);
      if (id !== this.userId()) return false;
      this.titles.set(titles);
      if ((titles[0] ?? null) !== this.profile()?.title) {
        const error = await this.setProfile({ title: titles[0] ?? null });
        if (error) return false;
      }
      return true;
    } catch { return false; }
  }
  readonly badge = signal<string | null>(null);
  async setBadge(key: string | null) {
    const id = this.userId();
    if (!id || !this.api) return false;
    try {
      await this.api.writeBadge(key);
      if (id !== this.userId()) return false;
      this.badge.set(key);
      return true;
    } catch { return false; }
  }

  readonly banner = signal<string | null>(null);
  async setBanner(key: string) {
    const id = this.userId();
    if (!id || !this.api) return false;
    try {
      await this.api.writeBanner(key);
      if (id !== this.userId()) return false;
      this.banner.set(key);
      return true;
    } catch { return false; }
  }

  readonly profile = signal<MyProfile | null>(null);
  /** Temporada activa, sus niveles, actividades y misiones. */
  readonly info = signal<SeasonInfo | null>(null);
  readonly season = computed(() => this.info()?.season ?? null);
  readonly routes = computed(() => this.info()?.routes ?? []);
  readonly levels = computed(() => this.info()?.levels ?? []);
  readonly ranking = signal<RankRow[]>([]);
  /** Inscripciones: cuántos van a cada actividad y si voy yo (y en qué convoy). */
  readonly signups = signal<RouteSignupSummary[]>([]);
  readonly recovering = signal(false);
  /** Reseñas de los talleres afiliados (usan las mismas cuentas que el pase). */
  readonly reviews = signal<Review[]>([]);
  /** Fichas de los talleres (editables por su propietario). */
  readonly workshops = signal<Workshop[]>([]);
  /** Coches aprobados de las cuentas (se mezclan en El Garaje). */
  readonly publicCars = signal<PublicCar[]>([]);
  /** Mis coches, con su estado de revisión. */
  readonly myCars = signal<MyCar[]>([]);
  /** Solo admins: coches pendientes de revisión. */
  readonly adminQueue = signal<AdminItem[]>([]);
  /** Avisos de la campana. */
  readonly notices = signal<Notice[]>([]);
  readonly unread = computed(() => this.notices().filter((n) => !n.read).length);
  readonly isAdmin = computed(() => !!this.profile()?.is_admin);
  /** Puede validar asistencias (admins y organizadores). */
  readonly isOrganizer = computed(() => !!(this.profile()?.is_admin || this.profile()?.is_organizer));
  /** Nivel actual, máximo y progreso (para la barra). */
  /** Nivel, XP y progreso hacia el siguiente nivel (para la barra). */
  readonly level = computed(() => {
    const p = this.profile();
    const max = this.season()?.levels ?? 25;
    const level = p?.level ?? 0;
    const xp = p?.xp ?? 0;
    const start = p?.level_start ?? 0;
    const nextAt = p?.next_at ?? null;
    const next = this.levels().find((l) => l.level === level + 1) ?? null;
    const progress = nextAt ? Math.round(((xp - start) / (nextAt - start)) * 100) : 100;
    return { level, max, xp, start, nextAt, next, missing: nextAt ? nextAt - xp : 0, progress };
  });

  /** Reclamar la recompensa de un nivel o de una misión (con foto si la pide). */
  async claim(kind: 'nivel' | 'mision', ref: { level?: number; track?: 'free' | 'premium'; code?: string }, photo: CarPhoto | null = null) {
    const r = kind === 'nivel'
      ? await this.call<{ digital: boolean; name: string }>('claim_reward', { p_level: ref.level, p_track: ref.track, p_photo: photo })
      : await this.call<{ digital: boolean; name: string }>('claim_mission', { p_code: ref.code, p_photo: photo });
    if (r.ok) await Promise.all([this.refreshUser(), this.refreshRanking(), this.refreshNotices()]);
    return r;
  }

  /** Arranca la conexión (se llama cuando una sección que la usa se acerca a la pantalla). */
  async start() {
    if (this.started || !this.isBrowser) return;
    const demo = isDevMode() && new URLSearchParams(location.search).has('pase-demo');
    if (this.status() === 'closed' && !demo) return;
    this.started = true;
    this.demo.set(demo);
    this.status.set('loading');
    try {
      if (demo) {
        const { DevTransport } = await import('./transport-dev');
        this.api = new PassApi(new DevTransport());
      } else {
        const { SupabaseTransport } = await import('./transport-supabase');
        this.api = new PassApi(new SupabaseTransport(CONFIG.supabase.url, CONFIG.supabase.anonKey));
      }
      this.api.onAuth((event, id) => {
        if (event === 'recovery') this.recovering.set(true);
        if (id !== this.userId()) {
          this.myCars.set([]);
          this.userId.set(id);
          // El ranking también cambia: marca "(tú)" y muestra a quien está oculto solo para sí mismo.
          void Promise.all([this.refreshUser(), this.refreshRanking(), this.refreshReviews(), this.refreshWorkshops(), this.refreshSignups()])
            .then(() => Promise.all([this.refreshGarage(), this.refreshNotices()]));
        }
      });
      this.userId.set(await this.api.currentUser());
      this.info.set(await this.api.seasonInfo());
      await Promise.all([this.refreshUser(), this.refreshRanking(), this.refreshReviews(), this.refreshPublicCars(), this.refreshWorkshops(), this.refreshSignups()]);
      await Promise.all([this.refreshGarage(), this.refreshNotices()]);
      this.status.set('ready');
      const checkAlerts=()=>{if(!document.hidden&&this.userId())void this.refreshAlerts()};
      setInterval(checkAlerts,60_000);
      document.addEventListener('visibilitychange',checkAlerts);
    } catch (e) {
      console.error('[pase]', e);
      this.status.set('error');
    }
  }

  private async refreshUser() {
    if (!this.api) return;
    const id = this.userId();
    const [profile, banner, badge, titles] = id ? await Promise.all([this.api.myProfile(), this.api.readBanner().catch(() => null), this.api.readBadge().catch(() => null), this.api.readTitles().catch(() => null)]) : [null, null, null, null];
    if (id === this.userId()) {
      this.titles.set(titles);
      this.badge.set(badge);
      this.banner.set(banner);
      this.profile.set(profile);
    }
  }

  private async refreshRanking() {
    if (this.api) this.ranking.set(await this.api.leaderboard(200));
  }

  async refreshSignups() {
    if (!this.api) return;
    try {
      this.signups.set((await this.api.rpc<RouteSignupSummary[]>('routes_signups')) ?? []);
    } catch (e) {
      console.error('[pase]', e); // sin el SQL nuevo todavía: la lista sale sin inscripciones
    }
  }

  /** Apuntarme a una actividad (o cambiar coche y nota). */
  async signupRoute(routeId: string, car: { id: string | null; text: string | null }, note: string) {
    const r = await this.call<{ new: boolean; count: number }>('route_signup', { p_route: routeId, p_car: car.id, p_car_text: car.text, p_note: note, p_spot: null });
    if (r.ok) await this.refreshSignups();
    return r;
  }

  async unsignupRoute(routeId: string) {
    const r = await this.call<{ count: number }>('route_unsignup', { p_route: routeId });
    if (r.ok) await this.refreshSignups();
    return r;
  }

  /** Quién va a una actividad (solo con sesión). Los perfiles privados llegan sin apodo, foto ni coche. */
  async routePeople(routeId: string) {
    const r = await this.call<RoutePeople>('route_people', { p_route: routeId });
    if (r.ok) {
      let n = 0;
      r.people = r.people.map((p) => (p.hidden ? { ...p, alias: `Perfil privado${++n > 1 ? ` ${n}` : ''}` } : p));
    }
    return r;
  }

  /** URL temporales de las fotos de los reclamos (almacén privado; solo admins). */
  async signedPhotos(srcs: string[], seconds = 3600) {
    try {
      return (await this.api?.signedPhotos(srcs, seconds)) ?? {};
    } catch (e) {
      console.error('[reclamos]', e);
      return {};
    }
  }

  /** Organizadores: mete a alguien en un convoy (null = sin convoy) y marca si lo lidera. */
  setConvoy(routeId: string, alias: string, convoy: string | null, leader: boolean) {
    return this.call('organizer_convoy', { p_route: routeId, p_alias: alias, p_convoy: convoy, p_leader: leader });
  }

  async refreshInfo() {
    if (this.api) this.info.set(await this.api.seasonInfo());
  }

  private async refreshPublicCars() {
    if (this.api) this.publicCars.set(await this.api.publicCars());
  }

  async refreshWorkshops() {
    if (this.api) this.workshops.set(await this.api.workshops());
  }

  async refreshAlerts() {
    const id=this.userId(), previous=this.profile();
    if(!id||!this.api)return;
    await Promise.allSettled([this.refreshNotices(),this.api.myProfile().then(p=>{
      if(p&&id===this.userId()&&this.profile()===previous){
        if(!previous||JSON.stringify([p.missions,p.track,p.premium,p.supporter,p.frame])!==JSON.stringify([previous.missions,previous.track,previous.premium,previous.supporter,previous.frame])){this.profile.set(p);if(p.frame!==previous?.frame)void this.refreshRanking();}
      }
    })]);
  }

  async refreshNotices() {
    if (!this.api) return;
    const id=this.userId();
    const notices=id?await this.api.notifications():[];
    if(id===this.userId())this.notices.set(notices);
  }

  async readNotices() {
    if (!this.api || !this.unread()) return;
    await this.api.readNotifications();
    this.notices.update((list) => list.map((n) => ({ ...n, read: true })));
  }

  /** Mis coches y, si soy admin, la cola de revisión. */
  async refreshGarage() {
    if (!this.api) return;
    if (!this.userId()) {
      this.myCars.set([]);
      this.adminQueue.set([]);
      return;
    }
    const accountId = this.userId();
    const [mine, queue] = await Promise.all([this.api.myCars(), this.isAdmin() ? this.api.adminQueue() : Promise.resolve([])]);
    if (accountId !== this.userId()) return;
    this.myCars.set(mine);
    this.adminQueue.set(queue);
  }

  async refreshReviews() {
    if (this.api) this.reviews.set(await this.api.reviews());
  }

  /** Llamada a una función SQL con el error ya traducido (panel de admin, talleres…). */
  radioClient() { return this.api?.radioClient(); }

  async call<T extends object = object>(fn: string, args?: Record<string, unknown>): Promise<Ok<T>> {
    if (!this.api) return { ok: false, error: 'No disponible.' };
    try {
      return (await this.api.rpc<Ok<T>>(fn, args)) ?? ({ ok: true } as Ok<T>);
    } catch (e) {
      console.error('[pase]', fn, e);
      return { ok: false, error: authErrorText(e instanceof Error ? e.message : String(e)) };
    }
  }

  /** Cambia mi foto, título o visibilidad. Devuelve un error legible o null. */
  async setProfile(changes: { avatar?: CarPhoto | null; title?: string | null; frame?: string | null; is_public?: boolean }) {
    if (!this.api || !this.userId()) return 'Tienes que iniciar sesión.';
    const old = this.profile()?.avatar?.src;
    const r = await this.call('set_profile', { p_changes: changes });
    if (!r.ok) return r.error;
    // La foto anterior, si era una subida: el almacenamiento la conserva si aún la usa un coche
    if ('avatar' in changes && old?.startsWith('u/') && old !== changes.avatar?.src) void this.removePhotos([old]);
    await Promise.all([this.refreshUser(), this.refreshRanking(), this.refreshReviews()]);
    return null;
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

  setPublic(value: boolean) {
    return this.setProfile({ is_public: value });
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

  isNovato(name?: string | null): boolean {
    return /^(?:t[ií]tulo\s*:\s*)?novato$/i.test(name?.trim() ?? '');
  }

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
  async uploadPhoto(sizes: { 640: Blob; 1400: Blob }, kind: UploadKind = 'garage'): Promise<{ src?: string; error?: string }> {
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
      // Fotos del borrador y de la versión publicada
      const left = await this.removePhotos([...new Set((r.photos ?? []).map((p) => p.src))]);
      await Promise.all([this.refreshGarage(), this.refreshPublicCars()]);
      return { ok: true, message: left ? 'Coche borrado. Alguna foto no se ha borrado: puede que la uses en tu perfil o en un anuncio.' : 'Coche borrado.' };
    } catch (e) {
      console.error('[garaje]', e);
      return { ok: false, message: authErrorText(e instanceof Error ? e.message : String(e)) };
    }
  }

  async adminDecide(id: string, approve: boolean, note: string | null, seen: string): Promise<{ ok: boolean; message: string }> {
    if (!this.api) return { ok: false, message: 'No disponible.' };
    try {
      const r = await this.api.adminDecide(id, approve, note, seen);
      if (!r.ok) {
        if (r.changed) await this.refreshGarage(); // que el admin vea la versión nueva
        return { ok: false, message: r.error };
      }
      if (r.removed?.length) await this.removePhotos(r.removed); // fotos de la versión anterior
      await Promise.all([this.refreshGarage(), this.refreshPublicCars()]);
      return { ok: true, message: approve ? 'Aprobado: ya sale en El Garaje.' : 'Rechazado. El dueño verá el motivo.' };
    } catch (e) {
      console.error('[garaje]', e);
      return { ok: false, message: authErrorText(e instanceof Error ? e.message : String(e)) };
    }
  }
}
