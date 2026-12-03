import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, inject, signal } from '@angular/core';
import { CONFIG } from '../../config';
import { PASS_LEVELS, REWARD_LABEL, type RewardType } from '../../pass.config';
import { RevealDirective } from '../../directives/reveal.directive';
import { AccountGarageService } from '../../services/account-garage.service';
import { PassService } from '../../services/pass.service';
import { Icon, type IconName } from '../icon/icon';

type Mode = 'signin' | 'signup' | 'reset';
interface Msg { ok: boolean; text: string }

const dayFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short' });
const KIND_LABEL: Record<string, string> = { ruta: 'Ruta', quedada: 'Quedada', evento: 'Evento' };

/** Pase de temporada: niveles, cuenta, check-in con código y ranking. */
@Component({
  selector: 'app-pass',
  imports: [RevealDirective, Icon],
  templateUrl: './pass.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Pass {
  protected readonly pass = inject(PassService);
  protected readonly account = inject(AccountGarageService);
  private readonly host = inject(ElementRef<HTMLElement>);

  protected readonly levels = PASS_LEVELS;
  protected readonly rewardLabel = REWARD_LABEL;
  protected readonly rewardIcon: Record<RewardType, IconName> = { insignia: 'medal', premio: 'gift', ventaja: 'star' };
  protected readonly kindLabel = KIND_LABEL;
  protected readonly whatsapp = CONFIG.whatsappCommunity;

  protected readonly mode = signal<Mode>('signin');
  protected readonly busy = signal(false);
  protected readonly authMsg = signal<Msg | null>(null);
  protected readonly checkMsg = signal<Msg | null>(null);

  protected readonly myRank = computed(() => {
    const i = this.pass.ranking().findIndex((r) => r.isMe);
    return i >= 0 ? i + 1 : null;
  });
  protected readonly routeRows = computed(() => {
    const now = Date.now();
    return this.pass.routes().map((r) => {
      const opens = +new Date(r.opens);
      const closes = +new Date(r.closes);
      const state = now < opens ? 'proxima' : now > closes ? 'cerrada' : 'abierta';
      return { ...r, day: dayFmt.format(new Date(`${r.date}T12:00:00`)), state };
    });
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

  protected async onCheckIn(e: Event) {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const code = String(new FormData(form).get('code') ?? '');
    const r = await this.busyWhile(() => this.pass.checkIn(code));
    this.checkMsg.set({ ok: r.ok, text: r.message });
    if (r.ok) form.reset();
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

  protected dayOf(iso: string) {
    return dayFmt.format(new Date(`${iso}T12:00:00`));
  }
}
