import { ChangeDetectionStrategy, Component, ElementRef, viewChild, effect, inject, signal } from '@angular/core';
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
    .done-routes__list > li { display:block; min-width:0; padding:0; border-radius:12px; }
    .done-routes__list > li.active { border-color:var(--accent-hi); }
    .route-toggle { display:grid; grid-template-columns:auto 1fr auto; text-align:left; align-items:center; gap:1rem; width:100%; padding:1rem; color:inherit; border-radius:12px; }
    .route-toggle:hover { background:#ffffff08; }
    .route-toggle strong { font-size:1.2rem; }
    .route-toggle small { color:var(--muted); font-size:.8rem; }
    .route-action { font:700 .8rem var(--font-tech); color:#ff989c; }
    .attendance { margin:0 1rem; padding:1rem 0; border-top:1px solid var(--line); font-size:.9rem; }
    .attendance a, .attendance button { color:#ffa1a5; text-decoration:underline; }
    .lineup-head { display:flex; align-items:center; justify-content:space-between; gap:.4rem; }
    .lineup-head strong { font:700 .85rem var(--font-tech); }
    .lineup-head b { color:#ff999b; margin-left:.25rem; }
    .lineup-head nav { display:flex; gap:.35rem; }
    .lineup-head button { display:grid; place-items:center; width:40px; height:40px; border-radius:50%; border:1px solid #ffffff30; background:#ffffff0b; color:white; text-decoration:none; }
    .lineup-head button:disabled { opacity:.32; cursor:default; }
    .lineup-head button:enabled:hover { background:#a52230; }
    .lineup { display:flex; gap:10px; overflow-x:auto; overscroll-behavior-x:contain; scroll-snap-type:x mandatory; scrollbar-width:thin; scrollbar-color:#e54851 #ffffff10; margin:.6rem 0 0; padding:0 0 .7rem; cursor:grab; user-select:none; }
    .lineup.dragging { cursor:grabbing; scroll-snap-type:none; }
    .lineup > div { flex:0 0 min(78%,152px); min-width:0; scroll-snap-align:start; border-radius:12px; border:1px solid #ffffff20; padding:.8rem; background:radial-gradient(ellipse at top left,#80233466,transparent 74%),#17171d; overflow-wrap:anywhere; }
    .lineup dt { font:italic 800 1.08rem/1.15 var(--font-display); }
    .lineup dt span { display:block; font:700 .72rem var(--font-tech); color:#ff989c; letter-spacing:.1em; margin-bottom:.65rem; }
    .lineup dd { margin:.3rem 0 0; color:#d5d4db; font-size:.8rem; }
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

  private readonly rail = viewChild<ElementRef<HTMLElement>>('lineup');
  protected readonly left = signal(false);
  protected readonly right = signal(false);
  private drag: { id: number; x: number; start: number } | null = null;

  protected measure(el: HTMLElement) {
    this.left.set(el.scrollLeft > 1);
    this.right.set(el.scrollWidth - el.clientWidth - el.scrollLeft > 1);
  }

  protected step(el: HTMLElement, dir: number) {
    const [first, second] = [el.children.item(0), el.children.item(1)];
    if (!first || !second) return;
    const width = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
    const page = width > 0 ? Math.max(1, Math.floor((el.clientWidth + 1) / width)) * width : el.clientWidth;
    el.scrollBy({left: dir * page, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }

  protected grab(e: PointerEvent, el: HTMLElement) {
    if (e.pointerType !== 'mouse' || e.button !== 0 || el.scrollWidth <= el.clientWidth) return;
    this.drag = {id:e.pointerId, x:e.clientX, start:el.scrollLeft};
    el.setPointerCapture(e.pointerId);
    el.classList.add('dragging');
  }

  protected move(e: PointerEvent, el: HTMLElement) {
    if (this.drag?.id === e.pointerId) el.scrollLeft = this.drag.start + this.drag.x - e.clientX;
  }

  protected release(el: HTMLElement) {
    this.drag = null;
    el.classList.remove('dragging');
  }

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
    effect(cleanup => {
      const el = this.rail()?.nativeElement;
      if (!el || typeof ResizeObserver === 'undefined') return;
      const observer = new ResizeObserver(() => this.measure(el));
      observer.observe(el);
      this.measure(el);
      cleanup(() => { observer.disconnect(); this.release(el); });
    });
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
