import { Injectable, computed, signal } from '@angular/core';
import { CONFIG } from '../config';
import { Car, GarageData, ORIGIN_LABEL, Origin, fold } from '../models';
// Datos generados por `npm run sync`; se incluyen en la web al compilar.
import garageData from '../../../public/data/garage.json';

export type OriginFilter = 'all' | Origin;
export type StateFilter = 'all' | 'mod' | 'stock';
export type SortKey = 'recent' | 'cv' | 'classic' | 'brand';

const SORTERS: Record<SortKey, (a: Car, b: Car) => number> = {
  recent: (a, b) => b.joined.localeCompare(a.joined),
  cv: (a, b) => (b.cv || -1) - (a.cv || -1),
  classic: (a, b) => (a.year || 9999) - (b.year || 9999),
  brand: (a, b) => a.brand.localeCompare(b.brand, 'es') || a.model.localeCompare(b.model, 'es'),
};

/** Estado del garaje: datos, filtros y ficha abierta. */
@Injectable({ providedIn: 'root' })
export class GarageService {
  private readonly data = garageData as GarageData;
  /** Coches del canal de WhatsApp (incluidos en la web al compilar). */
  readonly staticCars = signal<Car[]>(this.data.cars || []);
  /** Coches aprobados de las cuentas (llegan de Supabase, ver account-garage.service.ts). */
  readonly accountCars = signal<Car[]>([]);
  /** Todos: los de cuentas que reclaman un coche del canal lo sustituyen. */
  readonly cars = computed(() => {
    const extra = this.accountCars();
    if (!extra.length) return this.staticCars();
    const byId = new Map(extra.map((c) => [c.id, c]));
    const merged = this.staticCars().map((c) => byId.get(c.id) ?? c);
    const staticIds = new Set(this.staticCars().map((c) => c.id));
    return [...merged, ...extra.filter((c) => !staticIds.has(c.id))];
  });
  /** Ficha pedida por enlace (#coche/<id>) que aún no ha llegado (coche de cuenta). */
  private pendingHash: string | null = null;
  private pendingOpen: string | null = null;
  /** Fecha de alta más reciente entre las fichas visibles de ambas fuentes. */
  readonly lastEntry = computed(() => {
    let latest = '';
    for (const car of this.cars()) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(car.joined) && car.joined > latest) latest = car.joined;
    }
    return latest || null;
  });
  readonly loaded = signal(true);
  readonly error = signal(false);

  // Filtros
  readonly query = signal('');
  readonly origin = signal<OriginFilter>('all');
  readonly state = signal<StateFilter>('all');
  readonly brand = signal<string | null>(null);
  readonly sort = signal<SortKey>('recent');
  readonly shown = signal<number>(CONFIG.garagePageSize);

  // Ficha abierta (#coche/<id>)
  readonly selectedId = signal<string | null>(null);
  readonly selected = computed(() => this.cars().find((c) => c.id === this.selectedId()) ?? null);
  /** Tarjeta desde la que se abrió la ficha, para devolverle el foco al cerrar. */
  returnFocus: HTMLElement | null = null;

  private readonly searchIndex = computed(
    () =>
      new Map(
        this.cars().map((c) => [
          c.id,
          fold([c.brand, c.model, c.owner, c.alias, c.engine, c.modsText, c.year, ORIGIN_LABEL[c.origin], c.madeIn, ...(c.instagram || [])].join(' ')),
        ]),
      ),
  );

  readonly stats = computed(() => {
    const cars = this.cars();
    const withCv = cars.filter((c) => c.cv);
    return {
      cars: cars.length,
      brands: new Set(cars.map((c) => c.brand)).size,
      // Media de potencia de los vehículos que la indican en su ficha
      cv: withCv.length ? Math.round(withCv.reduce((s, c) => s + (c.cv || 0), 0) / withCv.length) : 0,
      jdm: cars.filter((c) => c.origin === 'JDM').length,
    };
  });

  /** Orígenes con al menos un vehículo, para los filtros. */
  readonly origins = computed(() => (['JDM', 'EURO', 'USA', 'KDM', 'OTROS'] as Origin[]).filter((o) => this.cars().some((c) => c.origin === o)));

  readonly maxCv = computed(() => Math.max(400, ...this.cars().map((c) => c.cv || 0)));

  readonly brands = computed(() => {
    const counts = new Map<string, number>();
    for (const c of this.cars()) counts.set(c.brand, (counts.get(c.brand) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, count]) => ({ name, count }));
  });

  readonly filtered = computed(() => {
    const terms = fold(this.query().trim()).split(/\s+/).filter(Boolean);
    const index = this.searchIndex();
    const origin = this.origin();
    const state = this.state();
    const brand = this.brand();
    return this.cars()
      .filter((c) => origin === 'all' || c.origin === origin)
      .filter((c) => state === 'all' || (state === 'stock' ? c.stock === true : c.stock === false))
      .filter((c) => !brand || c.brand === brand)
      .filter((c) => terms.every((t) => index.get(c.id)!.includes(t)))
      // Con el orden por defecto, el equipo (coches con rol) va delante; después, las fichas
      // con foto (el garaje entra por los ojos).
      .sort((a, b) =>
        (this.sort() === 'recent' ? (b.role ? 1 : 0) - (a.role ? 1 : 0) : 0)
        || (this.sort() === 'recent' ? Number(!!b.photos.length) - Number(!!a.photos.length) : 0)
        || SORTERS[this.sort()](a, b));
  });

  readonly visible = computed(() => this.filtered().slice(0, this.shown()));

  /**
   * Coches del día: 2 fichas con foto que cambian cada día (hora de España).
   * Recorren todo el garaje en un orden fijo antes de repetirse.
   */
  readonly daily = computed(() => {
    const withPhoto = this.cars().filter((c) => c.photos.length).sort((a, b) => a.id.localeCompare(b.id));
    if (withPhoto.length < 2) return withPhoto;
    // Orden fijo "barajado" (siempre el mismo), para que no salgan seguidos los de la misma marca
    let seed = 20261204;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const order = withPhoto.map((c) => ({ c, k: rnd() })).sort((a, b) => a.k - b.k).map((x) => x.c);
    const day = Math.floor(Date.parse(new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' })) / 864e5);
    const i = (day * 2) % order.length;
    return [order[i], order[(i + 1) % order.length]];
  });

  isNew(c: Car) {
    const days = (Date.now() - new Date(`${c.joined}T12:00:00`).getTime()) / 864e5;
    return days <= CONFIG.newBadgeDays;
  }

  private resetPaging() {
    this.shown.set(CONFIG.garagePageSize);
  }
  setQuery(v: string) { this.query.set(v); this.resetPaging(); }
  setOrigin(v: OriginFilter) { this.origin.set(v); this.resetPaging(); }
  setState(v: StateFilter) { this.state.set(v); this.resetPaging(); }
  setSort(v: SortKey) { this.sort.set(v); this.resetPaging(); }
  toggleBrand(name: string) { this.brand.update((b) => (b === name ? null : name)); this.resetPaging(); }
  resetFilters() {
    this.query.set('');
    this.origin.set('all');
    this.state.set('all');
    this.brand.set(null);
    this.sort.set('recent');
    this.resetPaging();
  }
  showMore() { this.shown.update((n) => n + CONFIG.garagePageSize); }

  open(id: string, fromLink = false) {
    if (!this.cars().some((c) => c.id === id)) {
      this.pendingHash = fromLink ? location.hash : null;
      this.pendingOpen = id;
      return;
    }
    this.pendingOpen = null;
    this.selectedId.set(id);
  }
  setAccountCars(cars: Car[]) {
    this.accountCars.set(cars);
    if (this.pendingHash && location.hash !== this.pendingHash) this.pendingOpen = null;
    if (this.pendingOpen && cars.some((c) => c.id === this.pendingOpen)) this.open(this.pendingOpen);
  }
  close() { this.pendingOpen = null; this.selectedId.set(null); }
  /** Pasa a la ficha anterior/siguiente dentro de los resultados filtrados. */
  step(dir: 1 | -1) {
    const list = this.filtered();
    const i = list.findIndex((c) => c.id === this.selectedId());
    if (i < 0) return;
    const next = list[i + dir];
    if (next) this.selectedId.set(next.id);
  }
  neighbours() {
    const list = this.filtered();
    const i = list.findIndex((c) => c.id === this.selectedId());
    return { hasPrev: i > 0, hasNext: i >= 0 && i < list.length - 1 };
  }
}
