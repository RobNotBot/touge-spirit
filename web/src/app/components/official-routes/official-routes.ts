import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { PassService } from '../../services/pass.service';
import { CONFIG } from '../../config';
import { OFFICIAL_ROUTES, type OfficialRoute } from '../../rutas.config';
import { Icon } from '../icon/icon';

const dayFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
const shortFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

/** Fecha de hoy en España (AAAA-MM-DD). */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' });

/** Próxima ruta oficial (destacada, con cartel) y las que ya hemos hecho. */
@Component({
  selector: 'app-official-routes',
  imports: [Icon],
  templateUrl: './official-routes.html',
  styles: [`
    .done-routes__list { grid-template-columns: repeat(auto-fit,minmax(min(100%,290px),1fr)); align-items:start; gap:1rem; }
    .done-routes__list > li { display:block; padding:0; border-radius:12px; }
    .done-routes__list > li.active { border-color:var(--accent-hi); }
    .route-toggle { display:grid; grid-template-columns:auto 1fr auto; text-align:left; align-items:center; gap:1rem; width:100%; padding:1rem; color:inherit; border-radius:12px; }
    .route-toggle:hover { background:#ffffff08; }
    .route-toggle strong { font-size:1.2rem; }
    .route-toggle small { color:var(--muted); font-size:.8rem; }
    .route-action { font:700 .8rem var(--font-tech); color:#ff989c; }
    .attendance { margin:0 1rem; padding:1rem 0; border-top:1px solid var(--line); font-size:.9rem; }
    .attendance a, .attendance button { color:#ffa1a5; text-decoration:underline; }
    .attendance dl { margin:.5rem 0; }
    .attendance dl div { display:flex; flex-wrap:wrap; justify-content:space-between; gap:.3rem 1rem; padding:.65rem 0; border-bottom:1px solid var(--line); overflow-wrap:anywhere; }
    .attendance dd { margin:0; color:var(--muted); }
    .attendance small { color:var(--muted); }
  `],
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

  protected readonly pass = inject(PassService);
  protected readonly selected = signal<OfficialRoute | null>(null);
  protected readonly roster = signal<{ alias: string; car: string | null }[]>([]);
  protected readonly state = signal<'loading' | 'error' | 'missing' | 'ready'>('loading');
  protected readonly retry = signal(0);

  protected toggle(route: OfficialRoute) {
    this.selected.update(current => current === route ? null : route);
    if (this.selected()) void this.pass.start();
  }

  protected readonly partial = signal(false);

  private async attendees(id: string, organizer: boolean) {
    const args = { p_route: id };
    if (organizer) {
      // La inscripción es opcional: solo aporta el coche, nunca determina quién vino.
      const [checkins, signup] = await Promise.all([
        this.pass.call<{items: {alias: string}[]}>('route_attendance', args),
        this.pass.routePeople(id).catch(() => null),
      ]);
      if (!checkins.ok || !Array.isArray(checkins.items)) throw new Error('Asistencias no disponibles');
      const cars = new Map((signup?.ok ? signup.people : []).map(p => [p.alias, p.car] as const));
      return { rows: checkins.items.map(p => ({ alias: p.alias, car: cars.get(p.alias)?.trim() || null })), partial: false };
    }
    const roster = await this.pass.call<{items: {alias: string; car: string | null}[]}>('completed_route_roster', args);
    if (roster.ok && Array.isArray(roster.items)) return { rows: roster.items, partial: false };
    // Compatibilidad con instalaciones anteriores a completed_route_roster.
    const signup = await this.pass.routePeople(id);
    if (!signup.ok || !Array.isArray(signup.people)) throw new Error('Asistencias no disponibles');
    return { rows: signup.people.filter(p => p.checked === true)
      .map(p => ({alias: p.alias, car: p.car?.trim() || null})), partial: true };
  }

  constructor() {
    effect((cleanup) => {
      const route = this.selected();
      this.retry();
      this.roster.set([]);
      this.state.set('loading');
      if (!route || this.pass.status() !== 'ready' || !this.pass.userId()) return;
      const candidates = this.pass.routes().filter(r => r.kind === 'ruta' && r.date === route.date);
      const matches = candidates.filter(r => r.title.toLowerCase().includes(route.title.toLowerCase()));
      const activity = matches.length === 1 ? matches[0] : undefined;
      if (!activity) { this.state.set('missing'); return; }
      let cancelled = false;
      cleanup(() => { cancelled = true; });
      void this.attendees(activity.id, this.pass.isOrganizer()).then(({rows, partial}) => {
        if (cancelled) return;
        this.partial.set(partial);
        this.roster.set(rows.sort((a,b) => a.alias.localeCompare(b.alias, 'es')));
        this.state.set('ready');
      }).catch(() => { if (!cancelled) this.state.set('error'); });
    });
  }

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
