import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, viewChild } from '@angular/core';
import { Icon } from '../icon/icon';
import { RevealDirective } from '../../directives/reveal.directive';
import { Car, ORIGIN_LABEL, cvText, dateFmt, parseDay, photoUrl, srcset } from '../../models';
import { AccountGarageService } from '../../services/account-garage.service';
import { GarageService, OriginFilter, SortKey, StateFilter } from '../../services/garage.service';
import { PassService } from '../../services/pass.service';
import { UiService } from '../../services/ui.service';

const TEMPLATE = `↳ Dueño / Apodo:
↳ Marca:
↳ Modelo:
↳ Año:
↳ Motor:
↳ Potencia (CV):
↳ Modificaciones:
↳ Instagram:`;

/** The Garage: buscador, filtros, chips de marca, tarjetas y plantilla para presentar coches. */
@Component({
  selector: 'app-garage',
  imports: [Icon, RevealDirective],
  templateUrl: './garage.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Garage {
  protected readonly garage = inject(GarageService);
  protected readonly pass = inject(PassService);
  protected readonly account = inject(AccountGarageService);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly ui = inject(UiService);
  private readonly grid = viewChild.required<ElementRef<HTMLUListElement>>('grid');

  protected readonly template = TEMPLATE;
  protected readonly originLabel = ORIGIN_LABEL;
  protected readonly cvText = cvText;
  protected readonly srcset = srcset;
  protected readonly url = photoUrl;
  /** Solo se ofrecen los orígenes que tienen algún vehículo (por país de fabricación). */
  protected readonly origins = computed<{ value: OriginFilter; label: string }[]>(() => [
    { value: 'all', label: 'Todos' },
    ...this.garage.origins().map((o) => ({ value: o, label: ORIGIN_LABEL[o] })),
  ]);
  protected readonly states: { value: StateFilter; label: string }[] = [
    { value: 'all', label: 'Todos' },
    { value: 'mod', label: 'Modificados' },
    { value: 'stock', label: 'De serie' },
  ];

  protected readonly garageLabel = computed(() => {
    if (!this.garage.loaded()) return 'Cargando fichas…';
    const last = this.garage.lastEntry();
    const n = this.garage.cars().length;
    if (!n) return 'Aún no hay fichas.';
    const count = n === 1 ? '1 ficha' : `${n} fichas`;
    return last ? `${count} · Última incorporación el ${dateFmt.format(parseDay(last))}` : count;
  });
  protected readonly remaining = computed(() => this.garage.filtered().length - this.garage.visible().length);

  private searchTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    // Coches aprobados de las cuentas: se piden al acercarse al garaje (o si se abre un #coche/ directo).
    afterNextRender(() => {
      if (location.hash.startsWith('#coche/')) void this.pass.start();
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          void this.pass.start();
        }
      }, { rootMargin: '600px 0px' });
      io.observe(this.host.nativeElement);
    });
  }

  protected onSearch(e: Event) {
    const value = (e.target as HTMLInputElement).value;
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.garage.setQuery(value), 120);
  }

  protected onSort(e: Event) {
    this.garage.setSort((e.target as HTMLSelectElement).value as SortKey);
  }

  /** Flechas izquierda/derecha dentro de un grupo de opciones (patrón radiogroup). */
  protected onRadioKeys(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    const buttons = Array.from((e.currentTarget as HTMLElement).querySelectorAll('button'));
    const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = buttons[(i + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length];
    next.focus();
    next.click();
  }

  protected openCar(car: Car, e: Event) {
    this.garage.returnFocus = e.currentTarget as HTMLElement;
    this.garage.open(car.id);
  }

  protected more() {
    const from = this.garage.visible().length;
    this.garage.showMore();
    // Lleva el foco a la primera tarjeta nueva (accesibilidad con teclado)
    setTimeout(() => this.grid().nativeElement.querySelectorAll<HTMLButtonElement>('.car__btn')[from]?.focus({ preventScroll: true }));
  }

  protected async copyTemplate() {
    try {
      await navigator.clipboard.writeText(TEMPLATE);
    } catch {
      const ta = Object.assign(document.createElement('textarea'), { value: TEMPLATE });
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    }
    this.ui.toast('Plantilla copiada. ¡Pégala en THE GARAGE!');
  }
}
