import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { Icon } from '../icon/icon';
import { OfficialRoutes } from '../official-routes/official-routes';
import { RevealDirective } from '../../directives/reveal.directive';
import { ScrollService } from '../../services/scroll.service';
import { UiService } from '../../services/ui.service';

type CarState = '' | 'hazard' | 'gone' | 'staged';
const CIRC = 2 * Math.PI * 52;

/** Así rodamos: demostración de la salida escalonada y galería de fotos del grupo. */
@Component({
  selector: 'app-routes-section',
  imports: [Icon, RevealDirective, OfficialRoutes],
  templateUrl: './routes-section.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RoutesSection {
  protected readonly ui = inject(UiService);
  private readonly scroll = inject(ScrollService);

  protected readonly running = signal(false);
  protected readonly car1 = signal<CarState>('');
  protected readonly car2 = signal<CarState>('');
  protected readonly timer = signal('10');
  protected readonly timerLabel = signal('segundos');
  protected readonly ringOffset = signal(0);
  private run = 0;

  protected readonly gallery = [
    { cls: 'gallery__item--tall', full: 'img/hero-1152.webp', thumb: 'img/hero-900.webp', w: 900, h: 1125, caption: 'Night touge', alt: 'Coches de la comunidad reunidos de noche en un puerto de montaña' },
    { cls: '', full: 'img/ruta-alboloduy-1152.webp', thumb: 'img/ruta-alboloduy-700.webp', w: 700, h: 933, caption: 'Ruta Alboloduy', alt: 'Coches de la ruta aparcados de noche en Alboloduy con luces de neón' },
    { cls: 'gallery__item--wide', full: 'img/navidad-celica-i20n-1300.webp', thumb: 'img/navidad-celica-i20n-700.webp', w: 700, h: 528, caption: 'Navidad · Celica & i20 N', alt: 'Toyota Celica y Hyundai i20 N decorados con luces navideñas' },
    { cls: '', full: 'img/gr-yaris-1200.webp', thumb: 'img/gr-yaris-700.webp', w: 700, h: 930, caption: 'Toyota GR Yaris', alt: 'Toyota GR Yaris gris aparcado' },
    { cls: '', full: 'img/i20n-900.webp', thumb: 'img/i20n-700.webp', w: 700, h: 1244, caption: 'Ruta al alto de Velelfique', alt: 'Hyundai i20 N junto a otros coches de la comunidad al anochecer' },
  ];

  private wait(ms: number, run: number) {
    return new Promise<void>((ok, ko) => setTimeout(() => (run === this.run ? ok() : ko()), ms));
  }

  private countdown(run: number) {
    return new Promise<void>((ok, ko) => {
      const t0 = performance.now();
      const tick = (t: number) => {
        if (run !== this.run) return ko();
        const left = Math.max(0, 10 - (t - t0) / 1000);
        this.timer.set(String(Math.ceil(left)));
        this.ringOffset.set(CIRC * (1 - left / 10));
        if (left > 0) requestAnimationFrame(tick);
        else ok();
      };
      requestAnimationFrame(tick);
    });
  }

  private reset() {
    this.car1.set('');
    this.car2.set('');
    this.running.set(false);
    this.timer.set('10');
    this.timerLabel.set('segundos');
    this.ringOffset.set(0);
  }

  protected async toggleDemo() {
    if (this.running()) {
      this.run++;
      this.reset();
      return;
    }
    const run = ++this.run;
    this.reset();
    this.running.set(true);
    try {
      for (const [car, label] of [[this.car1, 'coche 1'], [this.car2, 'coche 2']] as const) {
        this.timerLabel.set(label);
        car.set('hazard');
        await this.countdown(run);
        this.timer.set('GO');
        car.set('gone');
        await this.wait(1200, run);
        if (car === this.car1) {
          this.car2.set('staged');
          await this.wait(this.scroll.reduceMotion ? 300 : 1700, run);
        }
      }
      await this.wait(1500, run);
      this.reset();
    } catch {
      /* demostración detenida */
    }
  }
}
