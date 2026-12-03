import type { AdminItem, AuthEvent, CarInput, CheckInResult, MyCar, MyPass, PassApi, PassProfile, PassRoute, PassSeason, PublicCar, RankRow, Review, ReviewInput, ReviewResult, SimpleResult } from './pass-api';

type MockCar = MyCar & { owner: string; published: Omit<CarInput, 'claimCarId'> | null; firstApproved: string | null };

/**
 * Simulación del backend para probar el pase en desarrollo (npm run dev y
 * abrir /?pase-demo). No se usa nunca en la web publicada. Código de prueba: DEMO1.
 */
export class MockPassApi implements PassApi {
  private user: string | null = null;
  private profiles = new Map<string, PassProfile>();
  private mine: { title: string; kind: string; date: string; points: number }[] = [];
  private listeners: ((e: AuthEvent, id: string | null) => void)[] = [];
  private readonly today = new Date().toISOString().slice(0, 10);
  private readonly routeList: (PassRoute & { code: string })[] = [
    { title: 'Ruta de prueba pasada', kind: 'ruta', date: '2026-11-08', points: 100, opens: '2026-11-08T08:00:00Z', closes: '2026-11-08T20:00:00Z', code: 'VIEJA' },
    { title: 'Ruta de prueba abierta', kind: 'ruta', date: this.today, points: 100, opens: new Date(Date.now() - 3600e3).toISOString(), closes: new Date(Date.now() + 3600e3 * 5).toISOString(), code: 'DEMO1' },
    { title: 'Quedada de prueba', kind: 'quedada', date: '2027-01-10', points: 50, opens: '2027-01-10T09:00:00Z', closes: '2027-01-10T21:00:00Z', code: 'QUEDA' },
  ];
  private readonly others: RankRow[] = [
    { alias: 'Piloto demo 1', points: 300, routes: 3, isMe: false },
    { alias: 'Piloto demo 2', points: 200, routes: 2, isMe: false },
    { alias: 'Piloto demo 3', points: 50, routes: 1, isMe: false },
  ];
  private reviewList: (Review & { owner: string })[] = [
    { id: 'r1', workshopId: 'cda-sport-service', alias: 'Piloto demo 1', owner: 'demo1', car: 'Honda Civic EK', service: 'suspension', rating: 5,
      body: 'Reseña de prueba: montaje de coilovers y alineado. Trato muy bueno y lo tuvieron en el día.', visitedOn: '2026-10-01',
      createdAt: '2026-10-20T10:00:00Z', updatedAt: '2026-10-20T10:00:00Z', isMine: false, isHidden: false },
    { id: 'r2', workshopId: 'cda-sport-service', alias: 'Piloto demo 2', owner: 'demo2', car: 'Mazda MX-5 NB', service: 'mantenimiento', rating: 4,
      body: 'Reseña de prueba: revisión completa con aceite y filtros. Buen precio, hubo que esperar un par de días a la cita.', visitedOn: null,
      createdAt: '2026-11-02T10:00:00Z', updatedAt: '2026-11-02T10:00:00Z', isMine: false, isHidden: false },
  ];
  private wait = () => new Promise((r) => setTimeout(r, 250));

  async currentUser() { return this.user; }
  onAuth(cb: (e: AuthEvent, id: string | null) => void) { this.listeners.push(cb); }
  private emit(e: AuthEvent) { this.listeners.forEach((cb) => cb(e, this.user)); }

  async signUp(email: string, _password: string, alias: string) {
    await this.wait();
    this.user = email;
    this.profiles.set(email, { alias, isPublic: true, isAdmin: true });
    this.emit('signed-in');
    return { needsConfirmation: false };
  }
  async signIn(email: string, password: string) {
    await this.wait();
    if (password.length < 8) throw new Error('Invalid login credentials');
    this.user = email;
    if (!this.profiles.has(email)) this.profiles.set(email, { alias: email.split('@')[0], isPublic: true, isAdmin: true });
    this.emit('signed-in');
  }
  async signOut() { this.user = null; this.mine = []; this.emit('signed-out'); }
  async sendReset() { await this.wait(); }
  async setPassword() { await this.wait(); }
  async aliasAvailable(alias: string) { return !this.others.some((o) => o.alias.toLowerCase() === alias.toLowerCase()); }
  async season(): Promise<PassSeason> { return { name: 'Temporada 1 (demo)', startsOn: '2026-11-01', endsOn: null }; }
  async routes() { await this.wait(); return this.routeList.map(({ code: _c, ...r }) => r); }
  async leaderboard(limit: number) {
    const me = this.user ? this.profiles.get(this.user) : null;
    const rows = [...this.others];
    if (me && this.mine.length) rows.push({ alias: me.alias, points: this.total(), routes: this.mine.length, isMe: true });
    // Como en Supabase: uno siempre se ve a sí mismo, aunque esté oculto para los demás.
    return rows.sort((a, b) => b.points - a.points).slice(0, limit);
  }
  async profile(id: string) { return this.profiles.get(id) ?? null; }
  async setPublic(id: string, v: boolean) { const p = this.profiles.get(id); if (p) p.isPublic = v; }
  private total() { return this.mine.reduce((s, r) => s + r.points, 0); }
  async myPass(): Promise<MyPass> { return { points: this.total(), routes: [...this.mine] }; }
  async checkIn(code: string): Promise<CheckInResult> {
    await this.wait();
    const r = this.routeList.find((x) => x.code === code.trim().toUpperCase() && Date.now() >= +new Date(x.opens) && Date.now() <= +new Date(x.closes));
    if (!r) return { ok: false, error: 'Código no válido o fuera de plazo.' };
    if (this.mine.some((m) => m.title === r.title)) return { ok: false, error: 'Esta ruta ya estaba en tu pase.' };
    this.mine.unshift({ title: r.title, kind: r.kind, date: r.date, points: r.points });
    return { ok: true, route: r.title, points: r.points, total: this.total() };
  }

  async reviews(): Promise<Review[]> {
    await this.wait();
    return this.reviewList
      .map(({ owner, ...r }) => ({ ...r, isMine: owner === this.user, alias: owner === this.user ? this.profiles.get(owner)?.alias ?? r.alias : r.alias }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async saveReview(i: ReviewInput): Promise<ReviewResult> {
    await this.wait();
    if (!this.user) return { ok: false, error: 'Tienes que iniciar sesión.' };
    if (i.body.trim().length < 20) return { ok: false, error: 'Cuenta tu experiencia en al menos 20 caracteres (máximo 1000).' };
    const now = new Date().toISOString();
    const visitedOn = i.visitedOn ? `${i.visitedOn.slice(0, 7)}-01` : null;
    const old = this.reviewList.find((r) => r.workshopId === i.workshopId && r.owner === this.user);
    if (old) {
      Object.assign(old, { car: i.car.trim(), service: i.service, rating: i.rating, body: i.body.trim(), visitedOn, updatedAt: now });
      return { ok: true, created: false };
    }
    const alias = this.profiles.get(this.user)?.alias ?? 'yo';
    this.reviewList.push({ id: crypto.randomUUID(), workshopId: i.workshopId, alias, owner: this.user, car: i.car.trim(), service: i.service,
      rating: i.rating, body: i.body.trim(), visitedOn, createdAt: now, updatedAt: now, isMine: true, isHidden: false });
    return { ok: true, created: true };
  }
  async deleteReview(workshopId: string): Promise<ReviewResult> {
    await this.wait();
    const n = this.reviewList.length;
    this.reviewList = this.reviewList.filter((r) => !(r.workshopId === workshopId && r.owner === this.user));
    return n === this.reviewList.length ? { ok: false, error: 'No tenías reseña en este taller.' } : { ok: true };
  }

  // ------------------------------------------------------------ Mi garaje (demo: todo en memoria; la cuenta demo es admin)
  private cars: MockCar[] = [];
  private blobs = new Map<string, Record<640 | 1400, string>>();

  photoUrl(src: string, size: 640 | 1400) {
    return this.blobs.get(src)?.[size] ?? `${src}-${size}.webp`;
  }
  async publicCars(): Promise<PublicCar[]> {
    await this.wait();
    return this.cars.filter((c) => c.published && !c.isHidden).map((c) => ({
      ...c.published!, uid: c.id, claim: c.claimCarId, owner: this.profiles.get(c.owner)?.alias ?? 'demo', joined: c.firstApproved!,
    }));
  }
  async myCars(): Promise<MyCar[]> {
    await this.wait();
    return this.cars.filter((c) => c.owner === this.user).map(({ owner: _o, published: _p, firstApproved: _f, ...c }) => ({ ...c, photos: [...c.photos] }));
  }
  async uploadPhoto(userId: string, sizes: { 640: Blob; 1400: Blob }) {
    await this.wait();
    const src = `u/${userId}/${crypto.randomUUID()}`;
    this.blobs.set(src, { 640: URL.createObjectURL(sizes[640]), 1400: URL.createObjectURL(sizes[1400]) });
    return src;
  }
  async removePhotos(srcs: string[]) {
    for (const s of srcs) this.blobs.delete(s);
  }
  async saveCar(id: string | null, input: CarInput): Promise<SimpleResult> {
    await this.wait();
    if (!this.user) return { ok: false, error: 'Tienes que iniciar sesión.' };
    if (input.brand.trim().length < 2 || !input.model.trim()) return { ok: false, error: 'Indica la marca y el modelo.' };
    const now = new Date().toISOString();
    if (id) {
      const c = this.cars.find((x) => x.id === id && x.owner === this.user);
      if (!c) return { ok: false, error: 'No encontramos ese coche en tu garaje.' };
      Object.assign(c, { ...input, claimCarId: c.claimCarId, status: 'pendiente', adminNote: null, updatedAt: now });
      return { ok: true, id };
    }
    if (this.cars.filter((x) => x.owner === this.user).length >= 5) return { ok: false, error: 'Como máximo 5 vehículos por cuenta.' };
    if (input.claimCarId && this.cars.some((x) => x.claimCarId === input.claimCarId && (x.status !== 'rechazado' || x.published)))
      return { ok: false, error: 'Ese coche ya lo ha reclamado otra cuenta. Habla con un administrador.' };
    const car: MockCar = { ...input, id: crypto.randomUUID(), owner: this.user, status: 'pendiente', adminNote: null, isPublished: false,
      isHidden: false, updatedAt: now, published: null, firstApproved: null };
    this.cars.push(car);
    return { ok: true, id: car.id };
  }
  async deleteCar(id: string): Promise<SimpleResult> {
    await this.wait();
    const c = this.cars.find((x) => x.id === id && x.owner === this.user);
    if (!c) return { ok: false, error: 'No encontramos ese coche en tu garaje.' };
    this.cars = this.cars.filter((x) => x !== c);
    return { ok: true, photos: c.photos };
  }
  async adminQueue(): Promise<AdminItem[]> {
    await this.wait();
    return this.cars.filter((c) => c.status === 'pendiente').map((c) => ({
      ...c, alias: this.profiles.get(c.owner)?.alias ?? '?', published: c.published,
    }));
  }
  async adminDecide(id: string, approve: boolean, note: string | null): Promise<SimpleResult> {
    await this.wait();
    const c = this.cars.find((x) => x.id === id && x.status === 'pendiente');
    if (!c) return { ok: false, error: 'Ese coche ya no está pendiente.' };
    if (approve) {
      const { claimCarId: _c, ...input } = c;
      c.published = { type: input.type, brand: input.brand, model: input.model, year: input.year, engine: input.engine, cv: input.cv,
        mods: input.mods, instagram: input.instagram, catalogId: input.catalogId, photos: [...input.photos] };
      c.firstApproved ??= new Date().toISOString().slice(0, 10);
      Object.assign(c, { status: 'aprobado', adminNote: null, isPublished: true });
    } else {
      if (!note?.trim()) return { ok: false, error: 'Escribe el motivo del rechazo (máximo 300 caracteres).' };
      Object.assign(c, { status: 'rechazado', adminNote: note.trim() });
    }
    return { ok: true };
  }
}
