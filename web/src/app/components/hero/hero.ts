import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { Icon } from '../icon/icon';
import { JOIN_LINK } from '../../config';
import { numberFmt } from '../../models';
import { GarageService } from '../../services/garage.service';
import { ScrollService } from '../../services/scroll.service';

type StatKey = 'cars' | 'brands' | 'cv' | 'jdm';

/** Portada: foto de noche, logo, lema, botones, cifras del garaje y cinta de lemas. */
@Component({
  selector: 'app-hero',
  imports: [Icon],
  templateUrl: './hero.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Hero {
  private readonly garage = inject(GarageService);
  private readonly scroll = inject(ScrollService);
  protected readonly join = JOIN_LINK;
  protected readonly stats: { key: StatKey; label: string }[] = [
    { key: 'cars', label: 'Vehículos' },
    { key: 'brands', label: 'Marcas' },
    { key: 'cv', label: 'CV de media' },
    { key: 'jdm', label: 'JDM' },
  ];
  protected readonly shown = signal<Record<StatKey, string>>({ cars: '—', brands: '—', cv: '—', jdm: '—' });
  protected readonly mottos = ['No races. Just drives.', 'Respect the road', 'Drive together. Arrive together.', 'Every car has a story', 'Talk cars. Share passion.'];

  constructor() {
    // Cuenta hasta las cifras reales cuando se cargan los datos del garaje
    effect(() => {
      if (!this.scroll.isBrowser || !this.garage.loaded()) return;
      const target = this.garage.stats();
      if (this.scroll.reduceMotion) return this.shown.set(this.format(target, 1));
      setTimeout(() => {
        const t0 = performance.now();
        const step = (t: number) => {
          const p = Math.min(1, (t - t0) / 1400);
          this.shown.set(this.format(target, 1 - Math.pow(1 - p, 4)));
          if (p < 1) requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }, 500);
    });
  }

  private format(t: Record<StatKey, number>, k: number): Record<StatKey, string> {
    const f = (n: number) => numberFmt.format(Math.round(n * k));
    return { cars: f(t.cars), brands: f(t.brands), cv: f(t.cv), jdm: f(t.jdm) };
  }
}
