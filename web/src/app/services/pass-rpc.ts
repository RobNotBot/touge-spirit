import type {
  AdminItem, AttendResult, AttendRow, AuthEvent, CarInput, CarPhoto, MyCar, MyProfile, Notice, Ok, PublicCar, RankRow, Review,
  ReviewInput, ReviewResult, SeasonInfo, SimpleResult, Transport, TreasurySummary, Workshop,
} from './pass-api';

type Row = Record<string, unknown>;
/** Fila de la base de datos (snake_case) a datos de un coche. */
const toInput = (r: Row): CarInput => ({
  type: (r['type'] as CarInput['type']) ?? 'coche', brand: String(r['brand'] ?? ''), model: String(r['model'] ?? ''),
  year: (r['year'] as number | null) ?? null, engine: String(r['engine'] ?? ''), cv: (r['cv'] as number | null) ?? null,
  mods: String(r['mods'] ?? ''), instagram: (r['instagram'] as string | null) ?? null, catalogId: (r['catalog_id'] as string | null) ?? null,
  claimCarId: (r['claim_car_id'] as string | null) ?? null, photos: (r['photos'] as CarPhoto[]) ?? [],
});

/** Almacenes de archivos según el prefijo del src. */
const BUCKETS: Record<string, string> = { u: 'garage', r: 'reviews', w: 'workshops', c: 'claims', p: 'rewards' };
export type UploadKind = 'garage' | 'reviews' | 'workshops' | 'claims' | 'rewards';
const PREFIX: Record<UploadKind, string> = { garage: 'u', reviews: 'r', workshops: 'w', claims: 'c', rewards: 'p' };
const isVideo = (path: string) => /\.(mp4|webm|mov)$/.test(path);

/** Todo lo que la web pide a la base de datos de las cuentas. */
export class PassApi {
  constructor(private readonly t: Transport) {}

  /** Llamada directa a una función SQL (la usa el panel de admin). */
  radioClient() { return this.t.radioClient?.(); }

  rpc<T = unknown>(fn: string, args?: Record<string, unknown>) {
    return this.t.rpc<T>(fn, args);
  }

  // ------------------------------------------------------------ Cuenta
  async readTitles() { return this.t.readTitles?.() ?? null; }
  async writeTitles(titles: string[]) {
    if (!this.t.writeTitles) throw new Error('Títulos no disponibles en modo demo');
    await this.t.writeTitles(titles);
  }
  async readBadge() { return this.t.readBadge?.() ?? null; }
  async writeBadge(key: string | null) {
    if (!this.t.writeBadge) throw new Error('Insignia no disponible en modo demo');
    await this.t.writeBadge(key);
  }
  async readBanner() { return this.t.readBanner?.() ?? null; }
  async writeBanner(key: string) {
    if (!this.t.writeBanner) throw new Error('Banner no disponible en modo demo');
    await this.t.writeBanner(key);
  }
  currentUser() { return this.t.currentUser(); }
  onAuth(cb: (e: AuthEvent, id: string | null) => void) { this.t.onAuth(cb); }
  signUp(email: string, password: string, alias: string) { return this.t.signUp(email, password, alias); }
  signIn(email: string, password: string) { return this.t.signIn(email, password); }
  signOut() { return this.t.signOut(); }
  sendReset(email: string) { return this.t.sendReset(email); }
  setPassword(password: string) { return this.t.setPassword(password); }
  async aliasAvailable(alias: string) { return (await this.t.rpc<boolean>('alias_available', { p_alias: alias })) === true; }

  // ------------------------------------------------------------ Temporada, perfil y ranking
  seasonInfo() { return this.t.rpc<SeasonInfo>('season_info'); }
  async myProfile() {
    const p = await this.t.rpc<Ok<MyProfile>>('my_profile');
    if (!p.ok) throw new Error(p.error);
    return p as MyProfile;
  }
  setProfile(changes: { avatar?: CarPhoto | null; title?: string | null; frame?: string | null; is_public?: boolean }) {
    return this.t.rpc<Ok>('set_profile', { p_changes: changes });
  }
  async leaderboard(limit: number) { return (await this.t.rpc<RankRow[]>('leaderboard', { p_limit: limit })) ?? []; }

  // ------------------------------------------------------------ Asistencia con QR
  async checkinToken() {
    const d = await this.t.rpc<Ok<{ token: string; expires_in: number }>>('my_checkin_token');
    if (!d.ok) throw new Error(d.error);
    return { token: d.token, expiresIn: Number(d.expires_in) };
  }
  organizerCheckin(routeId: string, token: string | null, alias: string | null) {
    return this.t.rpc<AttendResult>('organizer_checkin', { p_route: routeId, p_token: token, p_alias: alias });
  }
  organizerUndo(routeId: string, alias: string) { return this.t.rpc<SimpleResult>('organizer_undo', { p_route: routeId, p_alias: alias }); }
  async routeAttendance(routeId: string) {
    const d = await this.t.rpc<Ok<{ items: AttendRow[] }>>('route_attendance', { p_route: routeId });
    if (!d.ok) throw new Error(d.error);
    return d.items;
  }
  async organizerFind(q: string) { return (await this.t.rpc<string[]>('organizer_find', { p_q: q })) ?? []; }

  // ------------------------------------------------------------ Talleres y reseñas
  async workshops() { return (await this.t.rpc<Workshop[]>('workshops_public')) ?? []; }
  claimWorkshop(id: string, message: string) { return this.t.rpc<Ok>('claim_workshop', { p_workshop: id, p_message: message }); }
  updateWorkshop(id: string, data: Partial<Workshop>) { return this.t.rpc<Ok>('owner_update_workshop', { p_workshop: id, p: data }); }

  async reviews(): Promise<Review[]> {
    const data = (await this.t.rpc<Row[]>('workshop_reviews')) ?? [];
    return data.map((r) => ({
      id: r['id'], workshopId: r['workshop_id'], alias: r['alias'], car: r['car'], service: r['service'],
      rating: r['rating'], body: r['body'], visitedOn: r['visited_on'], createdAt: r['created_at'],
      updatedAt: r['updated_at'], isMine: r['is_mine'], isHidden: r['is_hidden'], media: r['media'] ?? [],
      avatar: r['avatar'] ?? null, supporter: r['supporter'] ?? null, reply: r['reply'] ?? null, repliedAt: r['replied_at'] ?? null,
      helpful: Number(r['helpful'] ?? 0), voted: !!r['voted'],
    }) as Review);
  }
  saveReview(i: ReviewInput) {
    return this.t.rpc<ReviewResult>('save_review', {
      p_workshop: i.workshopId, p_car: i.car, p_service: i.service, p_rating: i.rating, p_body: i.body,
      p_visited: i.visitedOn, p_media: i.media,
    });
  }
  deleteReview(workshopId: string) { return this.t.rpc<ReviewResult>('delete_review', { p_workshop: workshopId }); }
  voteReview(id: string) { return this.t.rpc<Ok<{ voted: boolean }>>('vote_review', { p_review: id }); }
  replyReview(id: string, text: string | null) { return this.t.rpc<Ok>('owner_reply', { p_review: id, p_text: text }); }

  // ------------------------------------------------------------ Mi garaje
  async publicCars(): Promise<PublicCar[]> {
    return ((await this.t.rpc<Row[]>('garage_public')) ?? []).map((r) => {
      const { claimCarId: _c, ...input } = toInput(r);
      return { ...input, uid: String(r['uid']), claim: (r['claim'] as string | null) ?? null, owner: String(r['owner']), joined: String(r['joined']) };
    });
  }
  async myCars(): Promise<MyCar[]> {
    return ((await this.t.rpc<Row[]>('my_cars')) ?? []).map((r) => ({
      ...toInput(r), id: String(r['id']), status: r['status'] as MyCar['status'], adminNote: (r['admin_note'] as string | null) ?? null,
      isPublished: !!r['is_published'], isHidden: !!r['is_hidden'], updatedAt: String(r['updated_at']),
    }));
  }
  saveCar(id: string | null, c: CarInput) {
    return this.t.rpc<SimpleResult>('save_my_car', {
      p_id: id,
      p_car: {
        type: c.type, brand: c.brand, model: c.model, year: c.year, engine: c.engine, cv: c.cv, mods: c.mods,
        instagram: c.instagram, catalog_id: c.catalogId, claim_car_id: c.claimCarId, photos: c.photos,
      },
    });
  }
  deleteCar(id: string) { return this.t.rpc<SimpleResult>('delete_my_car', { p_id: id }); }
  async adminQueue(): Promise<AdminItem[]> {
    const d = await this.t.rpc<Ok<{ items: Row[] }>>('admin_queue');
    if (!d.ok) throw new Error(d.error);
    return d.items.map((r) => ({
      ...toInput(r), id: String(r['id']), alias: String(r['alias']), updatedAt: String(r['updated_at']),
      published: r['published'] ? (({ claimCarId: _c, ...x }) => x)(toInput(r['published'] as Row)) : null,
    }));
  }
  /** `seen` es el updated_at de la versión que el admin tiene delante: si el dueño la ha cambiado, no se decide. */
  adminDecide(id: string, approve: boolean, note: string | null, seen: string) {
    return this.t.rpc<SimpleResult>('admin_decide', { p_id: id, p_approve: approve, p_note: note, p_seen: seen });
  }

  // ------------------------------------------------------------ Avisos y tesorería
  async notifications() { return (await this.t.rpc<Notice[]>('my_notifications')) ?? []; }
  readNotifications() { return this.t.rpc<void>('read_notifications'); }
  async treasury() {
    const d = await this.t.rpc<Ok<TreasurySummary>>('treasury_summary');
    if (!d.ok) throw new Error(d.error);
    return d as TreasurySummary;
  }

  // ------------------------------------------------------------ Archivos
  /** URL de un archivo: los subidos ("u/", "r/", "w/") al almacenamiento; el resto, de la propia web. */
  private url(src: string, suffix = '') {
    const bucket = BUCKETS[src.slice(0, 1)];
    return bucket && src[1] === '/' ? this.t.publicUrl(bucket, src.slice(2) + suffix) : src + suffix;
  }
  photoUrl(src: string, size: 640 | 1400) { return this.url(src, `-${size}.webp`); }
  videoUrl(src: string) { return this.url(src); }

  async uploadPhoto(userId: string, sizes: { 640: Blob; 1400: Blob }, kind: UploadKind = 'garage') {
    const name = crypto.randomUUID();
    for (const size of [640, 1400] as const) {
      await this.t.upload(kind, `${userId}/${name}-${size}.webp`, sizes[size], sizes[size].type || 'image/webp');
    }
    return `${PREFIX[kind]}/${userId}/${name}`;
  }
  async uploadVideo(userId: string, file: File) {
    const ext = file.type === 'video/webm' ? 'webm' : file.type === 'video/quicktime' ? 'mov' : 'mp4';
    const name = `${crypto.randomUUID()}.${ext}`;
    await this.t.upload('reviews', `${userId}/${name}`, file, file.type || 'video/mp4');
    return `r/${userId}/${name}`;
  }
  /** URL temporales de fotos de un almacén privado (los reclamos): src → URL de cada tamaño. */
  async signedPhotos(srcs: string[], seconds: number) {
    const out: Record<string, { 640: string; 1400: string }> = {};
    const list = [...new Set(srcs)].filter((s) => s.startsWith('c/'));
    if (!list.length) return out;
    const urls = await this.t.signedUrls('claims', list.flatMap((s) => [`${s.slice(2)}-640.webp`, `${s.slice(2)}-1400.webp`]), seconds);
    for (const s of list) out[s] = { 640: urls[`${s.slice(2)}-640.webp`] ?? '', 1400: urls[`${s.slice(2)}-1400.webp`] ?? '' };
    return out;
  }

  /**
   * Borra fotos (sus dos tamaños) y vídeos. Devuelve cuántos archivos no se han borrado:
   * los que siguen en uso (p. ej. de foto de perfil) o por un fallo.
   */
  async removePhotos(srcs: string[]) {
    let missing = 0;
    for (const [prefix, bucket] of Object.entries(BUCKETS)) {
      const paths = srcs.filter((s) => s.startsWith(`${prefix}/`)).flatMap((s) => {
        const path = s.slice(2);
        return isVideo(path) ? [path] : [`${path}-640.webp`, `${path}-1400.webp`];
      });
      if (paths.length) missing += paths.length - await this.t.remove(bucket, paths).catch(() => 0);
    }
    if (missing) console.warn(`[archivos] ${missing} sin borrar (siguen en uso o ha fallado)`);
    return missing;
  }
}
