import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { AdminItem, AuthEvent, CarInput, CarPhoto, AttendResult, AttendRow, MyCar, MyPass, PassApi, PassProfile, PassRoute, PassSeason, PublicCar, RankRow, Review, ReviewInput, ReviewResult, SimpleResult } from './pass-api';

type Row = Record<string, unknown>;
/** Fila de la base de datos (snake_case) a datos de la web. */
const toInput = (r: Row): CarInput => ({
  type: (r['type'] as CarInput['type']) ?? 'coche', brand: String(r['brand'] ?? ''), model: String(r['model'] ?? ''),
  year: (r['year'] as number | null) ?? null, engine: String(r['engine'] ?? ''), cv: (r['cv'] as number | null) ?? null,
  mods: String(r['mods'] ?? ''), instagram: (r['instagram'] as string | null) ?? null, catalogId: (r['catalog_id'] as string | null) ?? null,
  claimCarId: (r['claim_car_id'] as string | null) ?? null, photos: (r['photos'] as CarPhoto[]) ?? [],
});
/** Almacenes de fotos: "u/…" → garage (Mi garaje), "r/…" → reviews (reseñas). */
const BUCKETS: Record<string, string> = { u: 'garage', r: 'reviews' };
const splitSrc = (src: string) => ({ bucket: BUCKETS[src.slice(0, 1)], path: src.slice(2) });

/** Backend real del pase: Supabase (se carga solo en el navegador y solo si está configurado). */
export class SupabasePassApi implements PassApi {
  private readonly db: SupabaseClient;

  constructor(private readonly url: string, anonKey: string) {
    this.db = createClient(url, anonKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
    });
  }

  private static fail(error: { message: string } | null) {
    if (error) throw new Error(error.message);
  }

  async currentUser() {
    const { data } = await this.db.auth.getSession();
    return data.session?.user.id ?? null;
  }

  onAuth(cb: (event: AuthEvent, userId: string | null) => void) {
    this.db.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') cb('recovery', session?.user.id ?? null);
      else if (event === 'SIGNED_OUT') cb('signed-out', null);
      else if (event === 'SIGNED_IN' || event === 'INITIAL_SESSION' || event === 'USER_UPDATED') cb(session ? 'signed-in' : 'signed-out', session?.user.id ?? null);
    });
  }

  async signUp(email: string, password: string, alias: string) {
    const { data, error } = await this.db.auth.signUp({
      email,
      password,
      options: { data: { alias }, emailRedirectTo: `${location.origin}/#pase` },
    });
    SupabasePassApi.fail(error);
    return { needsConfirmation: !data.session };
  }

  async signIn(email: string, password: string) {
    const { error } = await this.db.auth.signInWithPassword({ email, password });
    SupabasePassApi.fail(error);
  }

  async signOut() {
    const { error } = await this.db.auth.signOut();
    SupabasePassApi.fail(error);
  }

  async sendReset(email: string) {
    const { error } = await this.db.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/#pase` });
    SupabasePassApi.fail(error);
  }

  async setPassword(password: string) {
    const { error } = await this.db.auth.updateUser({ password });
    SupabasePassApi.fail(error);
  }

  async aliasAvailable(alias: string) {
    const { data, error } = await this.db.rpc('alias_available', { p_alias: alias });
    SupabasePassApi.fail(error);
    return data === true;
  }

  async season(): Promise<PassSeason | null> {
    const { data, error } = await this.db.from('seasons').select('name, starts_on, ends_on').eq('is_active', true).maybeSingle();
    SupabasePassApi.fail(error);
    return data ? { name: data.name, startsOn: data.starts_on, endsOn: data.ends_on } : null;
  }

  async routes(): Promise<PassRoute[]> {
    const { data: season } = await this.db.from('seasons').select('id').eq('is_active', true).maybeSingle();
    if (!season) return [];
    const { data, error } = await this.db
      .from('routes')
      .select('id, title, kind, date, points, checkin_opens, checkin_closes')
      .eq('season_id', season.id)
      .order('date', { ascending: true });
    SupabasePassApi.fail(error);
    return (data ?? []).map((r) => ({ id: r.id, title: r.title, kind: r.kind, date: r.date, points: r.points, opens: r.checkin_opens, closes: r.checkin_closes }));
  }

  async leaderboard(limit: number): Promise<RankRow[]> {
    const { data, error } = await this.db.rpc('leaderboard', { p_limit: limit });
    SupabasePassApi.fail(error);
    return (data ?? []).map((r: { alias: string; points: number; routes: number; is_me: boolean }) => ({
      alias: r.alias, points: r.points, routes: r.routes, isMe: r.is_me,
    }));
  }

  async profile(userId: string): Promise<PassProfile | null> {
    const { data, error } = await this.db.from('profiles').select('alias, is_public, is_admin, is_organizer').eq('id', userId).maybeSingle();
    SupabasePassApi.fail(error);
    return data ? { alias: data.alias, isPublic: data.is_public, isAdmin: data.is_admin, isOrganizer: data.is_organizer } : null;
  }

  async setPublic(userId: string, value: boolean) {
    const { error } = await this.db.from('profiles').update({ is_public: value }).eq('id', userId);
    SupabasePassApi.fail(error);
  }

  async myPass(): Promise<MyPass> {
    const { data, error } = await this.db.rpc('my_pass');
    SupabasePassApi.fail(error);
    return { points: data?.points ?? 0, routes: data?.routes ?? [] };
  }

  async checkinToken() {
    const { data, error } = await this.db.rpc('my_checkin_token');
    SupabasePassApi.fail(error);
    if (!data?.ok) throw new Error(data?.error ?? 'my_checkin_token');
    return { token: String(data.token), expiresIn: Number(data.expires_in) };
  }

  async organizerCheckin(routeId: string, token: string | null, alias: string | null): Promise<AttendResult> {
    const { data, error } = await this.db.rpc('organizer_checkin', { p_route: routeId, p_token: token, p_alias: alias });
    SupabasePassApi.fail(error);
    return data as AttendResult;
  }

  async organizerUndo(routeId: string, alias: string): Promise<SimpleResult> {
    const { data, error } = await this.db.rpc('organizer_undo', { p_route: routeId, p_alias: alias });
    SupabasePassApi.fail(error);
    return data as SimpleResult;
  }

  async routeAttendance(routeId: string): Promise<AttendRow[]> {
    const { data, error } = await this.db.rpc('route_attendance', { p_route: routeId });
    SupabasePassApi.fail(error);
    if (!data?.ok) throw new Error(data?.error ?? 'route_attendance');
    return data.items as AttendRow[];
  }

  async organizerFind(q: string): Promise<string[]> {
    const { data, error } = await this.db.rpc('organizer_find', { p_q: q });
    SupabasePassApi.fail(error);
    return (data ?? []) as string[];
  }

  async reviews(): Promise<Review[]> {
    const { data, error } = await this.db.rpc('workshop_reviews');
    SupabasePassApi.fail(error);
    return (data ?? []).map((r: Record<string, string | number | boolean | null>) => ({
      id: r['id'], workshopId: r['workshop_id'], alias: r['alias'], car: r['car'], service: r['service'],
      rating: r['rating'], body: r['body'], visitedOn: r['visited_on'], createdAt: r['created_at'],
      updatedAt: r['updated_at'], isMine: r['is_mine'], isHidden: r['is_hidden'], media: r['media'] ?? [],
    }) as Review);
  }

  async saveReview(i: ReviewInput): Promise<ReviewResult> {
    const { data, error } = await this.db.rpc('save_review', {
      p_workshop: i.workshopId, p_car: i.car, p_service: i.service, p_rating: i.rating, p_body: i.body, p_visited: i.visitedOn,
      p_media: i.media,
    });
    SupabasePassApi.fail(error);
    return data as ReviewResult;
  }

  async deleteReview(workshopId: string): Promise<ReviewResult> {
    const { data, error } = await this.db.rpc('delete_review', { p_workshop: workshopId });
    SupabasePassApi.fail(error);
    return data as ReviewResult;
  }

  // ------------------------------------------------------------ Mi garaje

  photoUrl(src: string, size: 640 | 1400) {
    return `${this.storageUrl(src)}-${size}.webp`;
  }

  videoUrl(src: string) {
    return this.storageUrl(src);
  }

  private storageUrl(src: string) {
    const { bucket, path } = splitSrc(src);
    return /^[ur]\//.test(src) ? `${this.url}/storage/v1/object/public/${bucket}/${path}` : src;
  }

  async publicCars(): Promise<PublicCar[]> {
    const { data, error } = await this.db.rpc('garage_public');
    SupabasePassApi.fail(error);
    return ((data ?? []) as Row[]).map((r) => {
      const { claimCarId: _c, ...input } = toInput(r);
      return { ...input, uid: String(r['uid']), claim: (r['claim'] as string | null) ?? null, owner: String(r['owner']), joined: String(r['joined']) };
    });
  }

  async myCars(): Promise<MyCar[]> {
    const { data, error } = await this.db.rpc('my_cars');
    SupabasePassApi.fail(error);
    return ((data ?? []) as Row[]).map((r) => ({
      ...toInput(r), id: String(r['id']), status: r['status'] as MyCar['status'], adminNote: (r['admin_note'] as string | null) ?? null,
      isPublished: !!r['is_published'], isHidden: !!r['is_hidden'], updatedAt: String(r['updated_at']),
    }));
  }

  async uploadPhoto(userId: string, sizes: { 640: Blob; 1400: Blob }, kind: 'garage' | 'reviews' = 'garage') {
    const name = crypto.randomUUID();
    for (const size of [640, 1400] as const) {
      const { error } = await this.db.storage.from(kind).upload(`${userId}/${name}-${size}.webp`, sizes[size], {
        contentType: sizes[size].type || 'image/webp', cacheControl: '31536000', upsert: false,
      });
      SupabasePassApi.fail(error);
    }
    return `${kind === 'garage' ? 'u' : 'r'}/${userId}/${name}`;
  }

  async uploadVideo(userId: string, file: File) {
    const ext = file.type === 'video/webm' ? 'webm' : file.type === 'video/quicktime' ? 'mov' : 'mp4';
    const name = `${crypto.randomUUID()}.${ext}`;
    const { error } = await this.db.storage.from('reviews').upload(`${userId}/${name}`, file, {
      contentType: file.type || 'video/mp4', cacheControl: '31536000', upsert: false,
    });
    SupabasePassApi.fail(error);
    return `r/${userId}/${name}`;
  }

  async removePhotos(srcs: string[]) {
    // Fotos: sus dos tamaños; vídeos (con extensión): el archivo tal cual. Si falla, solo queda un archivo huérfano.
    for (const bucket of Object.keys(BUCKETS)) {
      const paths = srcs.filter((s) => s.startsWith(`${bucket}/`)).flatMap((s) => {
        const { path } = splitSrc(s);
        return /\.(mp4|webm|mov)$/.test(path) ? [path] : [`${path}-640.webp`, `${path}-1400.webp`];
      });
      if (paths.length) await this.db.storage.from(BUCKETS[bucket]).remove(paths);
    }
  }

  async saveCar(id: string | null, c: CarInput): Promise<SimpleResult> {
    const { data, error } = await this.db.rpc('save_my_car', {
      p_id: id,
      p_car: {
        type: c.type, brand: c.brand, model: c.model, year: c.year, engine: c.engine, cv: c.cv, mods: c.mods,
        instagram: c.instagram, catalog_id: c.catalogId, claim_car_id: c.claimCarId, photos: c.photos,
      },
    });
    SupabasePassApi.fail(error);
    return data as SimpleResult;
  }

  async deleteCar(id: string): Promise<SimpleResult> {
    const { data, error } = await this.db.rpc('delete_my_car', { p_id: id });
    SupabasePassApi.fail(error);
    return data as SimpleResult;
  }

  async adminQueue(): Promise<AdminItem[]> {
    const { data, error } = await this.db.rpc('admin_queue');
    SupabasePassApi.fail(error);
    if (!data?.ok) throw new Error(data?.error ?? 'admin_queue');
    return (data.items as Row[]).map((r) => ({
      ...toInput(r), id: String(r['id']), alias: String(r['alias']), updatedAt: String(r['updated_at']),
      published: r['published'] ? (({ claimCarId: _c, ...x }) => x)(toInput(r['published'] as Row)) : null,
    }));
  }

  async adminDecide(id: string, approve: boolean, note: string | null): Promise<SimpleResult> {
    const { data, error } = await this.db.rpc('admin_decide', { p_id: id, p_approve: approve, p_note: note });
    SupabasePassApi.fail(error);
    return data as SimpleResult;
  }
}
