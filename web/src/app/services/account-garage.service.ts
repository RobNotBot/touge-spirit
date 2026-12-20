import { Injectable, effect, inject, signal, untracked } from '@angular/core';
import { type Catalog, loadCatalog } from '../catalog';
import type { Car } from '../models';
import { GarageService } from './garage.service';
import { CONFIG } from '../config';
import type { CarInput, PublicCar } from './pass-api';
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
  readonly editId = signal<string | null>(null);
  readonly newRequested = signal(false);

  constructor() {
    effect(() => {
      const list = this.pass.publicCars();
      untracked(() => void this.publish(list));
    });
  }

  show(claimId: string | null = null, newCar = false) {
    this.newRequested.set(newCar);
    this.editId.set(null);
    this.claim.set(claimId);
    this.open.set(true);
    void this.pass.start();
  }

  edit(id: string) {
    this.newRequested.set(false);
    this.claim.set(null);
    this.editId.set(id);
    this.open.set(true);
    void this.pass.start();
  }

  /** Id con el que sale en El Garaje un coche de cuenta (#coche/<id>). */
  publicId(c: { id: string; claimCarId: string | null }) {
    return c.claimCarId ?? `u-${c.id.slice(0, 8)}`;
  }

  /**
   * Anuncio para el grupo de WhatsApp, con la plantilla del canal THE GARAGE.
   * La última línea (enlace a la ficha) sirve también para que `npm run sync`
   * no vuelva a crear este coche desde el chat: ya está en la web por su cuenta.
   */
  announcement(c: CarInput & { id: string }, owner: string, _update = false) {
    const url = `${location.origin}/#coche/${this.publicId(c)}`;
    const mods = c.mods.split('\n').map((m) => m.trim()).filter(Boolean);
    const or = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));
    return [
      `↳ Dueño / Apodo: ${or(owner)}`,
      `↳ Marca: ${or(c.brand)}`,
      `↳ Modelo: ${or(c.model)}`,
      `↳ Año: ${or(c.year)}`,
      `↳ Motor: ${or(c.engine)}`,
      `↳ Potencia (CV): ${c.cv ? `${c.cv}cv` : '—'}`,
      `↳ Modificaciones: ${mods.length ? mods.join(', ') : 'De serie'}`,
      `↳ Instagram: ${c.instagram ? `https://instagram.com/${c.instagram}` : '—'}`,
      '',
      `Ficha en la web: ${url}`,
    ].join('\n');
  }

  /**
   * WhatsApp no deja publicar en un grupo desde una web: se copia el anuncio y se abre
   * el grupo para pegarlo. Devuelve si se pudo copiar.
   */
  async shareToGroup(text: string) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(text);
      copied = true;
    } catch {
      /* sin permiso de portapapeles: queda el botón de compartir */
    }
    window.open(CONFIG.garageGroup, '_blank', 'noopener');
    return copied;
  }

  /** Alternativa: el menú de compartir de WhatsApp con el texto ya escrito (eliges tú el chat). */
  shareUrl(text: string) {
    return `https://wa.me/?text=${encodeURIComponent(text)}`;
  }

  /** ¿Algún miembro ya ha reclamado (o publicado) este coche? */
  isClaimed(carId: string) {
    return this.pass.publicCars().some((p) => p.claim === carId);
  }

  private revision = 0;

  private async publish(list: PublicCar[]) {
    const revision = ++this.revision;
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
    if (revision !== this.revision) return;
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
      publicCarId: p.uid,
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
