import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { CONFIG } from '../../config';
import { DEFAULT_LEVELS, DEFAULT_SEASON, KIND_LABEL, PREMIUM_PRICE, REWARD_TYPE, SUPPORTER_COLOR } from '../../pass.config';
import type { CarPhoto, PassLevel } from '../../services/pass-api';
import { RevealDirective } from '../../directives/reveal.directive';
import { AccountGarageService } from '../../services/account-garage.service';
import { PassService } from '../../services/pass.service';
import { UiService } from '../../services/ui.service';
import { Attendance } from '../attendance/attendance';
import { Avatar } from '../avatar/avatar';
import { CheckinQr } from '../checkin-qr/checkin-qr';
import { Icon } from '../icon/icon';
import { MyProfile } from '../my-profile/my-profile';
import { AdminPanel } from '../admin-panel/admin-panel';
import { PlateTool, type ProcessedPhoto } from '../plate-tool/plate-tool';
import { RewardCard } from '../reward-card/reward-card';

type Mode = 'signin' | 'signup' | 'reset';
interface Msg { ok: boolean; text: string }

const dayFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' });
const longFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });

/** Pase de temporada: 20 niveles, cuenta, perfil, misiones, ranking y actividades. */
@Component({
  selector: 'app-pass',
  imports: [RevealDirective, Icon, Avatar, CheckinQr, Attendance, MyProfile, AdminPanel, RewardCard, PlateTool],
  templateUrl: './pass.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Pass {
  protected readonly pass = inject(PassService);
  protected readonly account = inject(AccountGarageService);
  protected readonly ui = inject(UiService);
  private readonly host = inject(ElementRef<HTMLElement>);

  protected readonly kindLabel = KIND_LABEL;
  protected readonly whatsapp = CONFIG.whatsappCommunity;
  protected readonly premiumPrice = PREMIUM_PRICE;
  protected readonly supporterColor = SUPPORTER_COLOR;

  protected readonly mode = signal<Mode>('signin');
  protected readonly busy = signal(false);
  protected readonly authMsg = signal<Msg | null>(null);
  protected readonly checkMsg = signal<Msg | null>(null);
  protected readonly qrOpen = signal(false);
  protected readonly attOpen = signal(false);
  protected readonly profileOpen = signal(false);
  protected readonly adminOpen = signal(false);
  /** Recompensa que se está reclamando y necesita foto. */
  protected readonly claimTarget = signal<{ kind: 'nivel' | 'mision'; level?: number; track?: 'free' | 'premium'; code?: string; name: string } | null>(null);
  protected readonly claimFile = signal<File | null>(null);
  protected readonly claimMsg = signal<Msg | null>(null);
  protected readonly rewardType = REWARD_TYPE;

  /** Temporada y niveles: los de la base de datos o, mientras tanto, los de serie. */
  protected readonly season = computed(() => this.pass.season() ?? { ...DEFAULT_SEASON, id: 0 });
  /** El pase con el estado de cada recompensa (el mío) o, sin sesión, el de la temporada. */
  protected readonly track = computed<PassLevel[]>(() =>
    this.pass.profile()?.track ?? (this.pass.levels().length ? this.pass.levels() : DEFAULT_LEVELS));
  protected readonly mainLevels = computed(() => this.season().main_levels ?? 20);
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
  protected readonly missions = computed(() => {
    const mine = this.pass.profile()?.missions;
    return mine ?? (this.pass.info()?.missions ?? []).map((m) => ({ ...m, progress: 0, done: false, physical: false, xp: 0, state: 'locked' as const }));
  });

  protected readonly myRank = computed(() => {
    const i = this.pass.ranking().findIndex((r) => r.is_me);
    return i >= 0 ? i + 1 : null;
  });
  protected readonly routeRows = computed(() => {
    const now = Date.now();
    return this.pass.routes().map((r) => {
      const opens = +new Date(r.opens);
      const closes = +new Date(r.closes);
      const state = now < opens ? 'proxima' : now > closes ? 'cerrada' : 'abierta';
      return { ...r, day: dayFmt.format(new Date(`${r.date}T12:00:00`)), state };
    }).sort((a, b) => b.date.localeCompare(a.date));
  });

  constructor() {
    // Conecta con el backend cuando la sección se acerca a la pantalla.
    afterNextRender(() => {
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          void this.pass.start();
        }
      }, { rootMargin: '800px 0px' });
      io.observe(this.host.nativeElement);
      if (location.hash === '#pase') void this.pass.start();
    });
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

  /** Lleva la fila del pase hasta mi nivel. */
  protected scrollToMe(el: HTMLElement) {
    const col = el.querySelector<HTMLElement>(`[data-level="${Math.max(1, this.myLevel())}"]`);
    if (col) el.scrollTo({ left: col.offsetLeft - el.clientWidth / 3, behavior: 'smooth' });
  }
}
