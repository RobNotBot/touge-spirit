import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { type Catalog, loadCatalog } from '../catalog';
import type { Car } from '../models';
import { GarageService } from './garage.service';
import type { PublicCar } from './pass-api';
import { PassService } from './pass.service';

/**
 * Une las cuentas con El Garaje: convierte los coches aprobados en fichas
 * (con los datos del catálogo) y guarda el estado del diálogo "Mi garaje".
 */
@Injectable({ providedIn: 'root' })
export class AccountGarageService {
  private readonly pass = inject(PassService);
  private readonly garage = inject(GarageService);

  /** Diálogo "Mi garaje" abierto. */
  readonly open = signal(false);
  /** Coche de El Garaje que se quiere reclamar al abrir el diálogo. */
  readonly claim = signal<string | null>(null);

  constructor() {
    effect(() => {
      const list = this.pass.publicCars();
      untracked(() => void this.publish(list));
    });
  }

  show(claimId: string | null = null) {
    this.claim.set(claimId);
    this.open.set(true);
    void this.pass.start();
  }

  /** ¿Algún miembro ya ha reclamado (o publicado) este coche? */
  isClaimed(carId: string) {
    return this.pass.publicCars().some((p) => p.claim === carId);
  }

  private async publish(list: PublicCar[]) {
    if (!list.length) {
      this.garage.setAccountCars([]);
      return;
    }
    let cat: Catalog | null = null;
    try {
      cat = await loadCatalog();
    } catch (e) {
      console.error('[garaje]', e); // sin catálogo salen igual, sin curiosidades ni ficha
    }
    const statics = new Map(this.garage.staticCars().map((c) => [c.id, c]));
    this.garage.setAccountCars(list.map((p) => this.toCar(p, cat, statics.get(p.claim ?? ''))));
  }

  private toCar(p: PublicCar, cat: Catalog | null, old: Car | undefined): Car {
    const v = cat?.get(p.catalogId);
    const fromCatalog = v && v.brand === p.brand;
    const base = { brand: p.brand, model: p.model, engine: p.engine, year: p.year, type: p.type };
    const where = fromCatalog ? { madeIn: v.madeIn, origin: v.origin } : cat?.madeIn(p.brand, p.model, p.engine, p.year) ?? { madeIn: '', origin: 'OTROS' as const };
    const info = fromCatalog
      ? { factory: v.factory, facts: v.facts, tech: v.tech, search: v.search, resources: v.resources }
      : cat?.trivia(base) ?? { factory: '', facts: [], tech: [], search: `${p.brand} ${p.model}`, resources: [] };
    const mods = p.mods.split('\n').map((m) => m.trim()).filter(Boolean);
    return {
      id: p.claim ?? `u-${p.uid.slice(0, 8)}`,
      owner: p.owner,
      alias: '',
      role: old?.role,
      brand: p.brand,
      model: p.model,
      ...where,
      ...info,
      spec: fromCatalog ? v.spec : undefined,
      type: p.type,
      year: p.year,
      engine: p.engine,
      cv: p.cv,
      cvApprox: false,
      powerText: p.cv ? `${p.cv} CV` : '',
      stock: !mods.length,
      mods,
      modsText: '',
      instagram: p.instagram ? [p.instagram] : [],
      tiktok: old?.tiktok ?? [],
      joined: old?.joined ?? p.joined,
      photos: p.photos.map((ph) => ({ ...ph, urls: { 640: this.pass.photoUrl(ph.src, 640), 1400: this.pass.photoUrl(ph.src, 1400) } })),
    };
  }
}
