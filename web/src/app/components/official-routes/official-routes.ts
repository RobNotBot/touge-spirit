import { ChangeDetectionStrategy, Component, computed, ElementRef, viewChild, effect, inject, signal } from '@angular/core';
import { PassService } from '../../services/pass.service';
import { CONFIG } from '../../config';
import { OFFICIAL_ROUTES, type OfficialRoute } from '../../rutas.config';
import { albumHash } from '../route-gallery/route-gallery-utils';
import { Avatar } from '../avatar/avatar';
import { Icon } from '../icon/icon';

const dayFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
const shortFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

/** Fecha de hoy en España (AAAA-MM-DD). */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Madrid' });

/** Próxima ruta oficial (destacada, con cartel) y las que ya hemos hecho. */
@Component({
  selector: 'app-official-routes',
  imports: [Icon, Avatar],
  templateUrl: './official-routes.html',
  styles: [`
    .deck-top,.deck-top nav { display:flex; align-items:center; justify-content:space-between; gap:.6rem; flex-wrap:wrap; }
    .deck-top p { margin:0; }
    .deck-top nav { font:700 .8rem var(--font-tech); }
    .deck-top button { border-radius:50%; width:40px; height:40px; border:1px solid var(--line-2); color:white; background:var(--panel); }
    .deck-top button:disabled { opacity:.32; }
    .done-routes__list { display:grid; grid-template-columns:100%; justify-items:center; isolation:isolate; overflow:clip; padding:1rem 0; touch-action:pan-y pinch-zoom; user-select:none; }
    .done-routes__list > li { grid-area:1/1; display:block; min-width:0; padding:0; width:70%; border-radius:16px; background:linear-gradient(125deg,#2c303b,#13151c); border:1px solid #ffffff36; transform:translateX(var(--offset,0%)) scale(.9); transition:transform .32s ease; }
    .done-routes__list > li[hidden] { display:none; }
    .done-routes__list > li.front { z-index:2; transform:translateX(calc(var(--offset,0%) + var(--pull))) scale(1); background:repeating-linear-gradient(120deg,transparent 0 25px,#ffffff05 25px 27px),linear-gradient(110deg,#751725,#220f17 75%); border-color:#d94b55; box-shadow:0 6px 16px #0006; }
    .done-routes__list > li:only-child { width:100%; }
    .front.first { --offset:-20%; }
    .front.last { --offset:20%; }
    .behind-left { --offset:-26%; }
    .behind-right { --offset:26%; }
    .behind-right.first { --offset:25%; }
    .behind-left.last { --offset:-25%; }
    .route-toggle { display:grid; align-content:center; gap:.45rem; text-align:left; width:100%; height:100%; min-height:9rem; padding:clamp(.65rem,2.4vw,1.6rem); color:inherit; border-radius:inherit; background:transparent; border:0; appearance:none; cursor:grab; }
    .done-routes__list:active > li.front { transition:none; }
    .route-toggle:active { cursor:grabbing; }
    .route-toggle:focus-visible { outline:2px solid white; outline-offset:-4px; }
    .route-toggle > span { pointer-events:none; }
    .behind-right .route-toggle { text-align:right; }
    .done-routes__n { color:#ffb1b5; font-size:1.55rem; }
    .route-toggle strong { font-size:clamp(1.05rem,3vw,2rem); overflow-wrap:anywhere; }
    .route-toggle small { color:#e4cdd1; font-size:.8rem; }
    .route-action { font:700 .8rem var(--font-tech); color:#ffb8bb; }
    li:not(.front) .route-action { visibility:hidden; }
    @media(max-width:680px) { li:not(.front) .done-routes__name small { visibility:hidden; } li:not(.front) strong { font-size:.75rem; } li:not(.front) .route-toggle { padding-inline:.45rem; } }
    @media(prefers-reduced-motion:reduce) { .done-routes__list > li { transition:none; } }
    .attendance { padding:1rem; border:1px solid var(--line); border-radius:14px; background:var(--panel); font-size:.9rem; }
    .attendance a, .attendance button { color:#ffa1a5; text-decoration:underline; }
    .lineup-head { display:flex; align-items:center; justify-content:space-between; gap:.4rem; }
    .lineup-head strong { font:700 .85rem var(--font-tech); }
    .lineup-head b { color:#ff999b; margin-left:.25rem; }
    .lineup-head nav { display:flex; gap:.35rem; }
    .lineup-head button { display:grid; place-items:center; width:40px; height:40px; border-radius:50%; border:1px solid #ffffff30; background:#ffffff0b; color:white; text-decoration:none; }
    .lineup-head button:disabled { opacity:.32; cursor:default; }
    .lineup-head button:enabled:hover { background:#a52230; }
    .lineup { display:flex; gap:10px; overflow-x:auto; overscroll-behavior-x:contain; scroll-snap-type:none; scroll-behavior:auto; -webkit-overflow-scrolling:touch; scrollbar-width:thin; scrollbar-color:#e54851 #ffffff10; margin:.6rem 0 0; padding:0 0 .7rem; cursor:grab; user-select:none; }
    .lineup.dragging { cursor:grabbing; scroll-snap-type:none; }
    .lineup > div { flex:0 0 min(78%,152px); min-width:0;  border-radius:12px; border:1px solid #ffffff20; padding:.8rem; background:radial-gradient(ellipse at top left,#80233466,transparent 74%),#17171d; overflow-wrap:anywhere; }
    .lineup dt { font:italic 800 1.08rem/1.15 var(--font-display); }
    .lineup dt > div { display:flex; align-items:center; justify-content:space-between; margin:.2rem 0 .85rem; }
    .lineup app-avatar { pointer-events:none; }
    .lineup dd small { display:block; font:700 .62rem var(--font-tech); letter-spacing:.12em; color:#ffb5b8; margin:.6rem 0 .2rem; }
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

  protected readonly cards = computed(() => {
    const profiles = new Map(this.pass.ranking().map(p => [p.alias, p] as const));
    const garage = this.pass.publicCars();
    return this.roster().map(person => {
      const profile = profiles.get(person.alias);
      const cars = garage.filter(c => c.owner === person.alias)
        .sort((a,b) => Number(!!b.claim) - Number(!!a.claim));
      const names = [...new Set(cars.map(c => [c.brand, c.model].filter(Boolean).join(' ').trim()).filter(Boolean))];
      return {
        alias: person.alias,
        photo: profile?.avatar ?? cars.find(c => c.photos?.length)?.photos[0] ?? null,
        frame: profile?.frame ?? null,
        garage: names.join(' · '),
        signup: person.car
      };
    });
  });
  private readonly rail = viewChild<ElementRef<HTMLElement>>('lineup');
  protected readonly left = signal(false);
  protected readonly right = signal(false);
  private drag: { id: number; x: number; start: number; last: number; time: number; velocity: number } | null = null;

  private frame = 0;
  protected stop() {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  protected measure(el: HTMLElement) {
    this.left.set(el.scrollLeft > 1);
    this.right.set(el.scrollWidth - el.clientWidth - el.scrollLeft > 1);
  }

  protected step(el: HTMLElement, dir: number) {
    this.stop();
    const [first, second] = [el.children.item(0), el.children.item(1)];
    if (!first || !second) return;
    const width = second.getBoundingClientRect().left - first.getBoundingClientRect().left;
    const page = width > 0 ? Math.max(1, Math.floor((el.clientWidth + 1) / width)) * width : el.clientWidth;
    el.scrollBy({left: dir * page, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth'});
  }

  protected grab(e: PointerEvent, el: HTMLElement) {
    this.stop();
    if (e.pointerType !== 'mouse' || e.button !== 0 || el.scrollWidth <= el.clientWidth) return;
    this.drag = {id:e.pointerId, x:e.clientX, start:el.scrollLeft, last:e.clientX, time:e.timeStamp, velocity:0};
    el.setPointerCapture(e.pointerId);
    el.classList.add('dragging');
  }

  protected move(e: PointerEvent, el: HTMLElement) {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    if (!e.buttons) { this.release(el); return; }
    const dt = Math.max(1, e.timeStamp - d.time);
    const speed = Math.max(-3.5, Math.min(3.5, (d.last - e.clientX) / dt));
    d.velocity = dt > 80 ? speed : d.velocity * .3 + speed * .7;
    d.last = e.clientX;
    d.time = e.timeStamp;
    el.scrollLeft = d.start + d.x - e.clientX;
  }

  protected coast(e: PointerEvent, el: HTMLElement) {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    this.release(el);
    if (e.timeStamp - d.time > 90 || Math.abs(d.velocity) < .06 ||
        matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let v = d.velocity, x = el.scrollLeft, last = performance.now();
    const tick = (now: number) => {
      this.frame = 0;
      if (!el.isConnected || !el.clientWidth) return;
      const dt = Math.min(32, Math.max(0, now - last));
      last = now;
      const max = el.scrollWidth - el.clientWidth;
      x += v * dt;
      el.scrollLeft = Math.max(0, Math.min(max, x));
      v *= Math.exp(-dt / 210);
      if (x > 0 && x < max && Math.abs(v) > .025) this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  protected release(el: HTMLElement) {
    this.drag = null;
    el.classList.remove('dragging');
  }

  protected readonly front = signal(0);
  protected readonly pull = signal(0);
  private swipe?: { id:number; x:number; y:number; width:number };
  private swiped = false;

  protected deckStart(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0) return;
    this.swiped = false;
    const target = e.target as HTMLElement;
    this.swipe = {id:e.pointerId,x:e.clientX,y:e.clientY,width:(e.currentTarget as HTMLElement).clientWidth};
    target.setPointerCapture(e.pointerId);
  }
  protected deckMove(e: PointerEvent) {
    const s = this.swipe;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    if (Math.abs(dx) < 7 || Math.abs(dx) < Math.abs(e.clientY - s.y)) return;
    this.swiped = true;
    this.pull.set(Math.max(-s.width*.1,Math.min(s.width*.1,dx*.55)));
  }
  protected deckCancel() { this.swipe = undefined; this.pull.set(0); }
  protected deckEnd(e: PointerEvent) {
    const s = this.swipe;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    this.deckCancel();
    if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(e.clientY - s.y)) {
      this.swiped = true;
      this.shift(dx < 0 ? 1 : -1);
    }
  }
  protected shift(direction:number, focus = false) {
    const next = this.front() + direction;
    const route = this.done[next];
    if (!route) return;
    this.front.set(next);
    if (this.selected()) this.selected.set(route);
    if (focus) document.getElementById('route-card-' + route.n)?.focus({preventScroll:true});
  }
  protected pick(e:MouseEvent, index:number) {
    if (e.detail && this.swiped) return;
    this.front.set(index);
    this.toggle(this.done[index]);
  }

  protected toggle(route: OfficialRoute) {
    this.selected.update(current => current === route ? null : route);
    if (this.selected()) void this.pass.start();
  }

  protected readonly partial = signal(false);
  protected readonly selectedAlbum = computed(() => {
    const route = this.selected();
    if (!route) return null;
    const matches = this.pass.routes().filter(r => r.kind === 'ruta' && r.date === route.date && r.title.toLowerCase().includes(route.title.toLowerCase()) && Date.parse(r.closes) < Date.now());
    return matches.length === 1 ? albumHash(matches[0].id) : null;
  });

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
      cleanup(() => { observer.disconnect(); this.stop(); this.release(el); });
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
