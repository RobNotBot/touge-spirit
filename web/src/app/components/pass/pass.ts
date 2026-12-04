import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { CONFIG } from '../../config';
import { DEFAULT_LEVELS, DEFAULT_SEASON, KIND_LABEL, PREMIUM_PRICE, SUPPORTER_COLOR } from '../../pass.config';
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

type Mode = 'signin' | 'signup' | 'reset';
interface Msg { ok: boolean; text: string }

const dayFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' });
const longFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });

/** Pase de temporada: 20 niveles, cuenta, perfil, misiones, ranking y actividades. */
@Component({
  selector: 'app-pass',
  imports: [RevealDirective, Icon, Avatar, CheckinQr, Attendance, MyProfile, AdminPanel],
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
  protected readonly showAllLevels = signal(false);

  /** Temporada y niveles: los de la base de datos o, mientras tanto, los de serie. */
  protected readonly season = computed(() => this.pass.season() ?? { ...DEFAULT_SEASON, id: 0 });
  protected readonly levels = computed(() => (this.pass.levels().length ? this.pass.levels() : DEFAULT_LEVELS));
  protected readonly myLevel = computed(() => this.pass.profile()?.level ?? 0);
  /** Por defecto se ven los niveles alrededor del tuyo (o los 6 primeros) y los que tienen premio premium. */
  protected readonly shownLevels = computed(() => {
    if (this.showAllLevels()) return this.levels();
    const lv = this.myLevel();
    return this.levels().filter((l) => Math.abs(l.level - Math.max(lv, 3)) <= 2 || !!l.premium);
  });
  protected readonly seasonDates = computed(() => {
    const s = this.season();
    const f = (d: string) => longFmt.format(new Date(`${d}T12:00:00`));
    return s.ends_on ? `${f(s.starts_on)} – ${f(s.ends_on)}` : `desde el ${f(s.starts_on)}`;
  });
  protected readonly missions = computed(() => {
    const mine = this.pass.profile()?.missions;
    return mine ?? (this.pass.info()?.missions ?? []).map((m) => ({ ...m, progress: 0, done: false, physical: false, kind: 'manual' as const }));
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
}
