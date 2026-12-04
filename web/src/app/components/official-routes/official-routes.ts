import { ChangeDetectionStrategy, Component } from '@angular/core';
import { CONFIG } from '../../config';
import { RevealDirective } from '../../directives/reveal.directive';
import { OFFICIAL_ROUTES, type OfficialRoute } from '../../rutas.config';
import { Icon } from '../icon/icon';

const dayFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
const shortFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

/** Fecha de hoy en España (AAAA-MM-DD). */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' });

/** Próxima ruta oficial (destacada, con cartel) y las que ya hemos hecho. */
@Component({
  selector: 'app-official-routes',
  imports: [Icon, RevealDirective],
  templateUrl: './official-routes.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OfficialRoutes {
  protected readonly whatsapp = CONFIG.whatsappCommunity;
  private readonly now = today();
  /** La más cercana de hoy en adelante. */
  protected readonly next: OfficialRoute | null =
    OFFICIAL_ROUTES.filter((r) => r.date && r.date >= this.now).sort((a, b) => a.date!.localeCompare(b.date!))[0] ?? null;
  /** Hechas: sin fecha o con fecha pasada, de la más reciente a la primera. */
  protected readonly done = OFFICIAL_ROUTES.filter((r) => !r.date || r.date < this.now).sort((a, b) => b.n - a.n);

  protected long(iso: string) {
    const s = dayFmt.format(new Date(`${iso}T12:00:00`));
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  protected short(iso: string) {
    return shortFmt.format(new Date(`${iso}T12:00:00`));
  }

  protected isToday(iso: string) {
    return iso === this.now;
  }
}
