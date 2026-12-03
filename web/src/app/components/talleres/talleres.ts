import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { RevealDirective } from '../../directives/reveal.directive';
import { GarageService } from '../../services/garage.service';
import type { Review } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { REVIEW_SERVICES, WORKSHOPS, type Workshop } from '../../talleres.config';
import { Icon } from '../icon/icon';

interface Msg { shop: string; ok: boolean; text: string }

const monthFmt = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric' });
const dayFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
const avgFmt = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
/** Reseñas que se ven de cada taller antes de pulsar "Ver todas". */
const PREVIEW = 3;

/** Talleres afiliados: contacto y reseñas de los miembros (con la cuenta del pase). */
@Component({
  selector: 'app-talleres',
  imports: [RevealDirective, Icon],
  templateUrl: './talleres.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Talleres {
  protected readonly pass = inject(PassService);
  private readonly garage = inject(GarageService);
  private readonly host = inject(ElementRef<HTMLElement>);

  protected readonly shops = WORKSHOPS;
  protected readonly services = REVIEW_SERVICES;
  protected readonly serviceLabel = Object.fromEntries(REVIEW_SERVICES.map((s) => [s.id, s.label]));
  protected readonly stars = [1, 2, 3, 4, 5];
  protected readonly preview = PREVIEW;
  /** Hasta este mes se puede elegir la visita (AAAA-MM). */
  protected readonly maxMonth = new Date().toISOString().slice(0, 7);

  protected readonly openForm = signal<string | null>(null);
  protected readonly expanded = signal<string[]>([]);
  protected readonly busy = signal(false);
  protected readonly msg = signal<Msg | null>(null);
  protected readonly rating = signal(0);
  protected readonly bodyLen = signal(0);

  /** Sugerencias para el campo "Tu coche": los coches del garaje. */
  protected readonly carNames = computed(() =>
    [...new Set(this.garage.cars().map((c) => `${c.brand} ${c.model}`.trim()))].sort((a, b) => a.localeCompare(b, 'es')),
  );

  protected readonly byShop = computed(() => {
    const map: Record<string, { list: Review[]; avg: number; count: number; mine: Review | null }> = {};
    for (const s of this.shops) {
      const list = this.pass.reviews().filter((r) => r.workshopId === s.id);
      const visible = list.filter((r) => !r.isHidden);
      const avg = visible.length ? visible.reduce((t, r) => t + r.rating, 0) / visible.length : 0;
      map[s.id] = { list, avg, count: visible.length, mine: list.find((r) => r.isMine) ?? null };
    }
    return map;
  });

  constructor() {
    // Las reseñas viven en el mismo backend que el pase: se conecta al acercarse.
    afterNextRender(() => {
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          void this.pass.start();
        }
      }, { rootMargin: '800px 0px' });
      io.observe(this.host.nativeElement);
    });
  }

  protected avgText(n: number) {
    return avgFmt.format(n);
  }

  protected mapsUrl(s: Workshop) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.mapsQuery)}`;
  }

  protected telUrl(s: Workshop) {
    return `tel:+34${(s.phone ?? '').replace(/\D/g, '')}`;
  }

  protected whenText(r: Review) {
    return r.visitedOn ? `Visita: ${monthFmt.format(new Date(`${r.visitedOn}T12:00:00`))}` : dayFmt.format(new Date(r.createdAt));
  }

  protected edited(r: Review) {
    return +new Date(r.updatedAt) - +new Date(r.createdAt) > 60_000;
  }

  protected shown(id: string) {
    const list = this.byShop()[id].list;
    return this.expanded().includes(id) ? list : list.slice(0, PREVIEW);
  }

  protected toggleAll(id: string) {
    this.expanded.update((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));
  }

  protected toggleForm(id: string) {
    if (this.openForm() === id) {
      this.openForm.set(null);
      return;
    }
    const mine = this.byShop()[id].mine;
    this.rating.set(mine?.rating ?? 0);
    this.bodyLen.set(mine?.body.length ?? 0);
    this.msg.set(null);
    this.openForm.set(id);
  }

  protected async onSubmit(e: Event, shop: string) {
    e.preventDefault();
    const data = new FormData(e.target as HTMLFormElement);
    const get = (k: string) => String(data.get(k) ?? '').trim();
    if (!this.rating()) {
      this.msg.set({ shop, ok: false, text: 'Elige una nota de 1 a 5 estrellas.' });
      return;
    }
    const month = get('visited');
    this.busy.set(true);
    try {
      const r = await this.pass.saveReview({
        workshopId: shop,
        car: get('car'),
        service: get('service'),
        rating: this.rating(),
        body: get('body'),
        visitedOn: month ? `${month}-01` : null,
      });
      this.msg.set({ shop, ok: r.ok, text: r.message });
      if (r.ok) this.openForm.set(null);
    } finally {
      this.busy.set(false);
    }
  }

  protected async onDelete(shop: string) {
    if (!confirm('¿Borrar tu reseña de este taller? No se puede deshacer.')) return;
    this.busy.set(true);
    try {
      const r = await this.pass.deleteReview(shop);
      this.msg.set({ shop, ok: r.ok, text: r.message });
      if (r.ok) this.openForm.set(null);
    } finally {
      this.busy.set(false);
    }
  }
}
