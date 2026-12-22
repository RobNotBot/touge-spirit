import { AirFreshener } from '../air-freshener/air-freshener';
import { seasonPin } from '../founder-badge/season-pins';
import { FounderBadge } from '../founder-badge/founder-badge';
import { TitleInfo } from '../title-info/title-info';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { CONFIG } from '../../config';
import { DEFAULT_LEVELS, DEFAULT_SEASON, KIND_LABEL, PREMIUM_PRICE, REWARD_TYPE, SUPPORTER_COLOR, rankLook, rewardIcon, bannerForFrame } from '../../pass.config';
import type { CarPhoto, PassLevel, PassRoute, RankRow, Reward, RewardType } from '../../services/pass-api';
import { type Car, photoUrl, srcset } from '../../models';
import { GarageService } from '../../services/garage.service';
import { RevealDirective } from '../../directives/reveal.directive';
import { AccountGarageService } from '../../services/account-garage.service';
import { PassService } from '../../services/pass.service';
import { ScrollService } from '../../services/scroll.service';
import { Attendance } from '../attendance/attendance';
import { Avatar } from '../avatar/avatar';
import { CheckinQr } from '../checkin-qr/checkin-qr';
import { Icon } from '../icon/icon';
import { MyProfile } from '../my-profile/my-profile';
import { PublicProfile } from '../public-profile/public-profile';
import { AdminPanel } from '../admin-panel/admin-panel';
import { PlateTool, type ProcessedPhoto } from '../plate-tool/plate-tool';
import { RewardCard } from '../reward-card/reward-card';
import { RouteSheet } from '../route-sheet/route-sheet';

type Mode = 'signin' | 'signup' | 'reset';
interface Msg { ok: boolean; text: string }

const dayFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' });
const longFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });

/**
 * Pase de temporada: cabecera con coches del club, cuenta, pestañas (pase,
 * misiones, todas las recompensas), ranking y actividades con inscripción.
 */
@Component({
  selector: 'app-pass',
  styles: ['.driver-head .own-profile-link{margin-left:auto;font-size:.8rem;color:#a6c6ff;flex:none}@media(max-width:520px){.driver-head{flex-wrap:wrap;gap:.55rem!important}.driver-head .own-profile-link{margin-left:auto}.driver-head h1{padding-left:.65rem;font-size:1rem}} .pin-level{justify-self:start;background:#ffffff0b;border:1px solid #ffffff40;color:white;border-radius:6px;padding:6px 9px;font:700 12px var(--font-display);cursor:pointer}.pin-level:hover,.pin-level[aria-expanded=true]{border-color:var(--tone)}'],
  imports: [AirFreshener, FounderBadge, TitleInfo, NgTemplateOutlet, RevealDirective, Icon, Avatar, CheckinQr, Attendance, MyProfile, PublicProfile, AdminPanel, RewardCard, PlateTool, RouteSheet],
  templateUrl: './pass.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Pass {
  protected pinFor(name?: string | null) { return seasonPin(name, this.season().name); }
  protected readonly pass = inject(PassService);
  protected readonly account = inject(AccountGarageService);
  protected readonly scroll = inject(ScrollService);
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly garage = inject(GarageService);

  protected readonly kindLabel = KIND_LABEL;
  protected readonly whatsapp = CONFIG.whatsappCommunity;
  protected readonly premiumPrice = PREMIUM_PRICE;
  protected readonly rankLook=rankLook;
  protected readonly supporterColor = SUPPORTER_COLOR;

  protected readonly mode = signal<Mode>('signin');
  protected readonly busy = signal(false);
  protected readonly authMsg = signal<Msg | null>(null);
  protected readonly checkMsg = signal<Msg | null>(null);
  protected readonly qrOpen = signal(false);
  protected readonly attOpen = signal(false);
  protected readonly adminOpen = signal(false);
  /** Recompensa que se está reclamando y necesita foto. */
  protected readonly claimTarget = signal<{ kind: 'nivel' | 'mision'; level?: number; track?: 'free' | 'premium'; code?: string; name: string } | null>(null);
  protected readonly claimFile = signal<File | null>(null);
  protected readonly claimMsg = signal<Msg | null>(null);
  protected readonly rewardType = REWARD_TYPE;
  protected readonly tab = this.scroll.passTab;
  private readonly miniRail = viewChild<ElementRef<HTMLElement>>('miniRail');
  protected readonly miniLevels = computed(() => this.track().map(l => ({
    level: l.level, xp: l.cum,
    rewards: [l.free, l.premium].flatMap((rw, index) => rw ? [{
      level: l.level, premium: index === 1, rw,
      ready: rw.state === 'available' && (index === 0 || !!this.pass.profile()?.premium)
    }] : [])
  })).filter(l => l.rewards.length));
  protected readonly miniProgress = signal(0);
  protected readonly miniEnd = signal(false);
  // Touch and trackpads use the browser's own momentum; mouse drags use this.
  private drag?: { el: HTMLElement; pointer: number; x: number; lastX: number; time: number; velocity: number; moved: boolean };
  private railFrame = 0;

  protected railProgress(el: HTMLElement) {
    const max = el.scrollWidth - el.clientWidth;
    this.miniProgress.set(max > 0 ? Math.max(0, Math.min(1, el.scrollLeft / max)) : 0);
    this.miniEnd.set(max - el.scrollLeft < 2);
  }

  protected railStep(el: HTMLElement, dir: number) {
    this.railStop();
    const origin = el.getBoundingClientRect().left;
    const offsets = Array.from(el.children, card => card.getBoundingClientRect().left - origin);
    const step = dir > 0 ? offsets.find(x => x > 2) : offsets.reverse().find(x => x < -2);
    el.scrollBy({left: step ?? dir * el.clientWidth, behavior: this.scroll.reduceMotion ? 'instant' : 'smooth'});
  }

  protected railStop() {
    if (this.railFrame) cancelAnimationFrame(this.railFrame);
    this.railFrame = 0;
  }

  protected railDown(e: PointerEvent, el: HTMLElement) {
    this.railStop();
    if (e.pointerType !== 'mouse' || e.button !== 0 || !e.isPrimary) return;
    this.drag = {el, pointer:e.pointerId, x:e.clientX, lastX:e.clientX, time:e.timeStamp, velocity:0, moved:false};
  }

  protected railMove(e: PointerEvent, el: HTMLElement) {
    const d = this.drag;
    if (!d || d.el !== el || d.pointer !== e.pointerId) return;
    if (!e.buttons) { this.railUp(e, el, false); return; }
    if (!d.moved) {
      if (Math.abs(e.clientX - d.x) < 5) return;
      d.moved = true;
      el.setPointerCapture(e.pointerId);
      el.classList.add('is-dragging');
    }
    e.preventDefault();
    const delta = d.lastX - e.clientX;
    const dt = Math.max(1, e.timeStamp - d.time);
    const speed = Math.max(-3.5, Math.min(3.5, delta / dt));
    d.velocity = dt > 80 ? speed : d.velocity * 0.3 + speed * 0.7;
    d.lastX = e.clientX;
    d.time = e.timeStamp;
    el.scrollLeft += delta;
  }

  protected railLeave(e: PointerEvent, el: HTMLElement) {
    if (!el.hasPointerCapture(e.pointerId)) this.railUp(e, el, false);
  }

  protected railUp(e: PointerEvent, el: HTMLElement, coast = true) {
    const d = this.drag;
    if (!d || d.el !== el || d.pointer !== e.pointerId) return;
    this.drag = undefined;
    el.classList.remove('is-dragging');
    if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
    if (!coast || !d.moved || this.scroll.reduceMotion || e.timeStamp - d.time > 90) return;
    let velocity = d.velocity;
    if (Math.abs(velocity) < 0.06) return;
    let position = el.scrollLeft;
    let previous = performance.now();
    const tick = (now: number) => {
      if (!el.isConnected || !el.clientWidth || this.scroll.reduceMotion) { this.railFrame = 0; return; }
      const dt = Math.min(32, Math.max(0, now - previous));
      previous = now;
      const max = Math.max(0, el.scrollWidth - el.clientWidth);
      position += velocity * dt;
      el.scrollLeft = Math.max(0, Math.min(max, position));
      velocity *= Math.exp(-dt / 210);
      this.railFrame = position <= 0 || position >= max || Math.abs(velocity) < 0.025 ? 0 : requestAnimationFrame(tick);
    };
    this.railFrame = requestAnimationFrame(tick);
  }

  protected frameReward(l: PassLevel) {
    return l.free?.type === 'marco' ? l.free : l.premium?.type === 'marco' ? l.premium : null;
  }
  protected readonly bannerForFrame = bannerForFrame;
  /** Nivel elegido en la tira (null = el que toca: lo que puedo reclamar o el siguiente). */
  protected readonly selectedPremium = signal(false);
  protected selectReward(level: number, premium: boolean) {
    const close = this.selected() === level && this.selectedPremium() === premium;
    this.selectedPremium.set(premium);
    this.selected.set(close ? null : level);
    this.mediaIndex.set(0);
  }
  protected readonly selected = signal<number | null>(null);
  /** Vista elegida de la galería del nivel (la camiseta: delante, detrás…). */
  protected readonly mediaIndex = signal(0);
  /** Actividad abierta (inscripción, quién va y convoyes). */
  protected readonly routeOpen = signal<PassRoute | null>(null);
  protected readonly slide = signal(0);
  protected readonly laurel = [-150, -128, -106, -84, -62, -40];

  /** Temporada y niveles: los de la base de datos o, mientras tanto, los de serie. */
  protected readonly season = computed(() => this.pass.season() ?? { ...DEFAULT_SEASON, id: 0 });
  /** El pase con el estado de cada recompensa (el mío) o, sin sesión, el de la temporada. */
  protected readonly track = computed<PassLevel[]>(() =>
    (this.pass.profile()?.track ?? (this.pass.levels().length ? this.pass.levels() : DEFAULT_LEVELS)));
  protected readonly mainLevels = computed(() => this.season().main_levels ?? 20);
  protected readonly seasonShort = computed(() => {
    const s = this.season();
    const f = (d: string) => shortFmt.format(new Date(`${d}T12:00:00`));
    return s.ends_on ? `${f(s.starts_on)} – ${f(s.ends_on)}` : `desde el ${f(s.starts_on)}`;
  });
  /** Coches de la cabecera: los del staff y los coches del día, con foto. */
  protected readonly heroCars = computed<Car[]>(() => {
    const withPhoto = this.garage.cars().filter((c) => c.photos.length);
    const picked = [...withPhoto.filter((c) => c.role), ...this.garage.daily()];
    return [...new Map(picked.map((c) => [c.id, c])).values()].slice(0, 6);
  });
  protected readonly selLevel = computed(() => {
    const chosen = this.selected();
    if (chosen) return chosen;
    const t = this.track();
    const claim = t.find((l) => this.claimable(l));
    if (claim) return claim.level;
    return Math.min(Math.max(1, this.myLevel() + 1), t.length || 1);
  });
  protected readonly selected$ = computed(() => this.track().find((l) => l.level === this.selLevel()) ?? null);
  protected readonly myLevel = computed(() => this.pass.profile()?.level ?? 0);
  protected readonly daysLeft = computed(() => {
    const end = this.season().ends_on;
    if (!end) return null;
    return Math.max(0, Math.ceil((new Date(`${end}T23:59:59`).getTime() - Date.now()) / 864e5));
  });
  protected readonly seasonDates = computed(() => {
    const s = this.season();
    const f = (d: string) => longFmt.format(new Date(`${d}T12:00:00`));
    return s.ends_on ? `${f(s.starts_on)} – ${f(s.ends_on)}` : `desde el ${f(s.starts_on)}`;
  });
  /** Recompensas físicas reclamadas: pendientes de entrega y ya entregadas (del pase y de misiones). */
  private readonly physical = computed(() => {
    const p = this.pass.profile();
    if (!p) return [];
    const levels = p.track.flatMap((l) => [l.free, l.premium].filter((r) => !!r && !REWARD_TYPE[r.type].digital)
      .map((r) => ({ name: r!.name, from: `Nivel ${l.level}`, state: r!.state })));
    const missions = p.missions.filter((m) => m.physical || (m.reward_type && !REWARD_TYPE[m.reward_type].digital))
      .map((m) => ({ name: m.reward || m.title, from: `Misión ${m.title}`, state: m.state }));
    return [...levels, ...missions];
  });
  protected readonly pending = computed(() => this.physical().filter((r) => r.state === 'pending'));
  protected readonly delivered = computed(() => this.physical().filter((r) => r.state === 'done'));
  protected readonly missions = computed(() => {
    const mine = this.pass.profile()?.missions;
    return mine ?? (this.pass.info()?.missions ?? []).map((m) => ({ ...m, progress: 0, done: false, physical: false, xp: 0, state: 'locked' as const }));
  });

  // ------------------------------------------------------------ Ranking (pestañas, podio y páginas)
  protected readonly rankTab = signal<'xp' | 'asistencias' | 'cerca'>('xp');
  protected readonly rankQuery = signal('');
  protected readonly rankPage = signal(0);
  protected readonly rankSize = 8;
  /** Todos con su puesto, según la pestaña: por XP (como viene) o por asistencias. */
  private readonly rankSorted = computed<(RankRow & { pos: number })[]>(() => {
    const rows = this.pass.ranking();
    const sorted = this.rankTab() === 'asistencias'
      ? [...rows].sort((a, b) => b.activities - a.activities || b.xp - a.xp)
      : rows;
    return sorted.map((r, i) => ({ ...r, pos: i + 1 }));
  });
  /** Podio: los 3 primeros por XP (solo en «Clasificación» y sin buscar). */
  protected readonly podium = computed(() =>
    this.rankTab() === 'xp' && !this.rankQuery().trim() ? this.rankSorted().slice(0, 3) : []);
  private readonly rankList = computed(() => {
    const all = this.rankSorted();
    const q = this.rankQuery().trim().toLowerCase();
    if (q) return all.filter((r) => r.alias.toLowerCase().includes(q));
    if (this.rankTab() === 'cerca') {
      const i = all.findIndex((r) => r.is_me);
      return i < 0 ? [] : all.slice(Math.max(0, i - 4), i + 5);
    }
    return this.rankTab() === 'xp' ? all.slice(3) : all;
  });
  protected readonly rankPages = computed(() =>
    this.rankTab() === 'cerca' && !this.rankQuery().trim() ? 1 : Math.max(1, Math.ceil(this.rankList().length / this.rankSize)));
  protected readonly rankRows = computed(() => {
    const list = this.rankList();
    if (this.rankTab() === 'cerca' && !this.rankQuery().trim()) return list;
    const page = Math.min(this.rankPage(), this.rankPages() - 1);
    return list.slice(page * this.rankSize, (page + 1) * this.rankSize);
  });
  protected setRankTab(t: 'xp' | 'asistencias' | 'cerca') {
    this.rankTab.set(t);
    this.rankPage.set(0);
  }
  protected onRankSearch(e: Event) {
    this.rankQuery.set((e.target as HTMLInputElement).value);
    this.rankPage.set(0);
  }
  /** Va a la página donde salgo yo. */
  protected goToMe() {
    this.rankQuery.set('');
    const all = this.rankSorted();
    const i = all.findIndex((r) => r.is_me);
    if (i < 0) return;
    if (this.rankTab() === 'cerca') return;
    const offset = this.rankTab() === 'xp' ? 3 : 0;
    this.rankPage.set(i < offset ? 0 : Math.floor((i - offset) / this.rankSize));
  }

  protected readonly myRank = computed(() => {
    const i = this.pass.ranking().findIndex((r) => r.is_me);
    return i >= 0 ? i + 1 : null;
  });
  protected readonly routeRows = computed(() => {
    const now = Date.now();
    const signups = new Map(this.pass.signups().map((s) => [s.id, s]));
    return this.pass.routes().map((r) => {
      const opens = +new Date(r.opens);
      const closes = +new Date(r.closes);
      const state = now < opens ? 'proxima' : now > closes ? 'cerrada' : 'abierta';
      return { ...r, day: dayFmt.format(new Date(`${r.date}T12:00:00`)), state, signup: signups.get(r.id) ?? null };
    // Primero lo que viene (de más cercano a más lejano), luego lo pasado
    }).sort((a, b) => (a.state === 'cerrada' ? 1 : 0) - (b.state === 'cerrada' ? 1 : 0)
      || (a.state === 'cerrada' ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date)));
  });

  constructor() {
    effect(cleanup => {
      const rail = this.miniRail()?.nativeElement;
      if (!rail || typeof ResizeObserver === 'undefined') return;
      this.pass.userId();
      this.pass.status();
      let placed = false;
      const observer = new ResizeObserver(() => {
        if (!rail.clientWidth) return;
        if (!placed) {
          const cards = this.miniLevels();
          let i = cards.findIndex(l => l.rewards.some(c => c.ready));
          if (i < 0) i = cards.findIndex(c => c.level > this.myLevel());
          const target = rail.children[i < 0 ? cards.length - 1 : i];
          if (target) {
            rail.scrollLeft = target.getBoundingClientRect().left - rail.getBoundingClientRect().left + rail.scrollLeft;
            placed = true;
          }
        }
        this.railProgress(rail);
      });
      observer.observe(rail);
      cleanup(() => observer.disconnect());
    });
    effect(() => {
      if (this.pass.recovering()) untracked(() => this.scroll.goTo('#perfil'));
    });
    effect(() => {
      if (this.scroll.profilePage()) untracked(() => void this.pass.start());
    });
    effect(() => {
      const id=this.scroll.routeRequest(),routes=this.pass.routes();
      if(!id)return;
      untracked(()=>{void this.pass.start(); const r=routes.find(item=>item.id===id); if(r)this.routeOpen.set(r);});
    });
    effect(() => {
      const profile = this.pass.profile(), routes = this.pass.routes();
      if (!profile || !routes.length) return;
      untracked(() => {
        try {
          const id = localStorage.getItem('ts:activity-return');
          if (!id) return;
          localStorage.removeItem('ts:activity-return');
          if (routes.some(r => r.id === id && Date.parse(r.closes) > Date.now())) this.scroll.goTo('#ruta-' + id);
        } catch {}
      });
    });
    // Al cambiar de nivel, la galería vuelve a la primera vista
    effect(() => {
      this.selLevel();
      this.mediaIndex.set(0);
    });
    // Los coches de la cabecera pasan solos (salvo si se pide menos movimiento)
    const timer = setInterval(() => {
      if (typeof matchMedia !== 'undefined' && !matchMedia('(prefers-reduced-motion: reduce)').matches && !document.hidden) this.moveSlide(1);
    }, 6000);
    inject(DestroyRef).onDestroy(() => { clearInterval(timer); this.railStop(); });
    // Conecta con el backend cuando la sección se acerca a la pantalla.
    afterNextRender(() => {
      if (location.hash === '#perfil' || location.hash.startsWith('#perfil/') || location.hash.startsWith('#ruta-')) this.scroll.goTo(location.hash, false);
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          void this.pass.start();
        }
      }, { rootMargin: '800px 0px' });
      io.observe(this.host.nativeElement);
      if (location.hash === '#misiones') this.tab.set('misiones');
      if (location.hash === '#pase' || location.hash === '#misiones') void this.pass.start();
    });
  }

  protected loginForActivity(id: string) {
    try { localStorage.setItem('ts:activity-return', id); } catch {}
    this.routeOpen.set(null);
    this.scroll.goTo('#perfil');
  }

  protected closeRoute() {
    this.routeOpen.set(null);
    if(this.scroll.routeRequest())this.scroll.goTo('#pase');
  }

  protected setMode(m: Mode) {
    this.mode.set(m);
    this.authMsg.set(null);
  }

  private fields(e: Event) {
    e.preventDefault();
    const data = new FormData(e.target as HTMLFormElement);
    const get = (k: string) => String(data.get(k) ?? '').trim();
    return { email: get('email'), password: String(data.get('password') ?? ''), alias: get('alias') };
  }

  private async busyWhile<T>(work: () => Promise<T>): Promise<T> {
    this.busy.set(true);
    try {
      return await work();
    } finally {
      this.busy.set(false);
    }
  }

  protected async onSignIn(e: Event) {
    const { email, password } = this.fields(e);
    const error = await this.busyWhile(() => this.pass.signIn(email, password));
    this.authMsg.set(error ? { ok: false, text: error } : null);
  }

  protected async onSignUp(e: Event) {
    const { email, password, alias } = this.fields(e);
    const r = await this.busyWhile(() => this.pass.signUp(email, password, alias));
    if (r.error) this.authMsg.set({ ok: false, text: r.error });
    else if (r.needsConfirmation) this.authMsg.set({ ok: true, text: 'Cuenta creada. Te hemos enviado un email: confírmalo y luego entra aquí.' });
    else this.authMsg.set(null);
  }

  protected async onReset(e: Event) {
    const { email } = this.fields(e);
    const error = await this.busyWhile(() => this.pass.sendReset(email));
    this.authMsg.set(error ? { ok: false, text: error } : { ok: true, text: 'Si hay una cuenta con ese email, te llegará un enlace para cambiar la contraseña.' });
  }

  protected async onNewPassword(e: Event) {
    const { password } = this.fields(e);
    const error = await this.busyWhile(() => this.pass.setPassword(password));
    this.authMsg.set(error ? { ok: false, text: error } : { ok: true, text: 'Contraseña cambiada.' });
  }

  protected async onTogglePublic(e: Event) {
    const value = (e.target as HTMLInputElement).checked;
    const error = await this.pass.setPublic(value);
    if (error) {
      (e.target as HTMLInputElement).checked = !value;
      this.checkMsg.set({ ok: false, text: error });
    }
  }

  protected async onSignOut() {
    await this.busyWhile(() => this.pass.signOut());
    this.checkMsg.set(null);
    this.setMode('signin');
  }

  // ------------------------------------------------------------ Reclamar recompensas
  protected async claim(kind: 'nivel' | 'mision', ref: { level?: number; track?: 'free' | 'premium'; code?: string }, name: string, needsPhoto: boolean) {
    this.claimMsg.set(null);
    if (needsPhoto) {
      this.claimTarget.set({ kind, ...ref, name });
      this.claimFile.set(null);
      return;
    }
    await this.doClaim(kind, ref, name, null);
  }

  private async doClaim(kind: 'nivel' | 'mision', ref: { level?: number; track?: 'free' | 'premium'; code?: string }, name: string, photo: CarPhoto | null) {
    const r = await this.busyWhile(() => this.pass.claim(kind, ref, photo));
    this.claimMsg.set(r.ok
      ? { ok: true, text: r.digital ? `¡«${r.name}» ya está en tu perfil!` : `¡«${r.name}» reclamada! Un admin te la entregará en la próxima ruta.` }
      : { ok: false, text: r.error });
    if (r.ok) this.claimTarget.set(null);
  }

  protected onClaimFile(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (f) this.claimFile.set(f);
  }

  protected async onClaimPhoto(ph: ProcessedPhoto) {
    const t = this.claimTarget();
    if (!t) return;
    const up = await this.busyWhile(() => this.pass.uploadPhoto({ 640: ph[640], 1400: ph[1400] }, 'claims'));
    if (!up.src) return this.claimMsg.set({ ok: false, text: up.error ?? 'No se ha podido subir la foto.' });
    this.claimFile.set(null);
    await this.doClaim(t.kind, { level: t.level, track: t.track, code: t.code }, t.name, { src: up.src, w: ph.w, h: ph.h, color: ph.color });
  }

  // ------------------------------------------------------------ Cabecera
  protected moveSlide(d: number) {
    const n = this.heroCars().length;
    if (n) this.slide.update((i) => (i + d + n) % n);
  }
  protected goSlide(i: number) {
    this.slide.set(i);
  }
  protected carUrl(c: Car, size: 640 | 1400) {
    return photoUrl(c.photos[0], size);
  }
  protected carSrcset(c: Car) {
    return srcset(c.photos[0]);
  }
  protected openCar(id: string) {
    this.garage.open(id);
  }

  // ------------------------------------------------------------ Tira de niveles
  protected headline(l: PassLevel): Reward | null {
    return this.selectedPremium() ? l.premium ?? l.free : l.free ?? l.premium;
  }
  protected claimable(l: PassLevel) {
    const prem = !!this.pass.profile()?.premium;
    return l.free?.state === 'available' || (prem && l.premium?.state === 'available');
  }
  protected tileState(l: PassLevel) {
    if (!this.pass.profile()) return '';
    if (this.claimable(l)) return '🔓';
    const rs = [l.free, l.premium].filter((r): r is Reward => !!r && (r === l.free || !!this.pass.profile()?.premium));
    if (rs.some((r) => r.state === 'pending')) return '📦';
    if (rs.length && rs.every((r) => r.state === 'done')) return '✅';
    return this.myLevel() >= l.level ? '' : '🔒';
  }
  protected iconOf(r: { name: string; type: RewardType } | null | undefined) {
    return rewardIcon(r);
  }
  /** «Título: Novato» → «Novato» (entre comillas latinas). */
  protected display(name: string | null | undefined) {
    return this.pinFor(name)?.name ?? (name ?? '').replace(/^T[ií]tulo:\s*(.*)$/, '«$1»');
  }
  /** Imagen grande del detalle: la vista elegida de la galería o la imagen de la recompensa. */
  protected mediaSrc(l: PassLevel) {
    const im = this.headline(l)?.image;
    if (!im) return null;
    return im.gallery?.[this.mediaIndex()] ?? im.src;
  }
}
