import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewEncapsulation, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { encode } from 'uqr';
import { PassService } from '../../services/pass.service';
import { Icon } from '../icon/icon';

/**
 * "Mi QR de asistencia": el miembro lo enseña en la ruta y un organizador lo
 * escanea. Cambia cada 30 s (una captura enviada a otro no sirve) y, mientras
 * está abierto, la web comprueba sola si ya le han validado.
 */
@Component({
  selector: 'app-checkin-qr',
  imports: [Icon],
  templateUrl: './checkin-qr.html',
  styleUrl: './checkin-qr.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CheckinQr implements OnDestroy {
  readonly open = input(false);
  readonly closed = output<void>();

  protected readonly pass = inject(PassService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');

  protected readonly seconds = signal(0);
  protected readonly error = signal<string | null>(null);
  protected readonly validated = signal<string | null>(null);

  private tick?: ReturnType<typeof setInterval>;
  private poll?: ReturnType<typeof setInterval>;
  private routesAtOpen = 0;
  private wakeLock: { release(): Promise<void> } | null = null;

  constructor() {
    effect(() => {
      const open = this.open();
      const d = this.dialog().nativeElement;
      untracked(() => (open ? this.start(d) : this.stop(d)));
    });
  }

  private async start(d: HTMLDialogElement) {
    if (!d.open) d.showModal();
    this.validated.set(null);
    this.routesAtOpen = this.pass.profile()?.history.length ?? 0;
    await this.load();
    clearInterval(this.tick);
    this.tick = setInterval(() => {
      const s = this.seconds() - 1;
      if (s <= 0) void this.load();
      else this.seconds.set(s);
    }, 1000);
    // ¿Ya me han validado? (el organizador lo ha escaneado)
    clearInterval(this.poll);
    this.poll = setInterval(async () => {
      await this.pass.refreshMine();
      const history = this.pass.profile()?.history ?? [];
      if (history.length > this.routesAtOpen) {
        this.validated.set(`«${history[0].title}»${history[0].counts && history[0].xp ? ' · +' + history[0].xp + ' XP' : ''}`);
        this.routesAtOpen = history.length;
        navigator.vibrate?.(120);
      }
    }, 5000);
    try {
      this.wakeLock = await (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } })
        .wakeLock?.request('screen') ?? null; // que la pantalla no se apague mientras lo enseñas
    } catch {
      this.wakeLock = null;
    }
  }

  private stop(d: HTMLDialogElement) {
    clearInterval(this.tick);
    clearInterval(this.poll);
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
    if (d.open) d.close();
  }

  private async load() {
    const t = await this.pass.checkinToken();
    if (!t) {
      this.error.set('No se ha podido generar tu QR. Revisa la conexión.');
      this.seconds.set(5); // reintenta en 5 s
      return;
    }
    this.error.set(null);
    this.seconds.set(Math.max(1, t.expiresIn));
    this.draw(t.token);
  }

  private draw(token: string) {
    const c = this.canvas()?.nativeElement;
    if (!c) return;
    const { data } = encode(token, { ecc: 'M', border: 2 });
    const n = data.length;
    const scale = 8;
    c.width = c.height = n * scale;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#000';
    data.forEach((row, y) => row.forEach((on, x) => on && ctx.fillRect(x * scale, y * scale, scale, scale)));
  }

  protected close() {
    this.closed.emit();
  }

  ngOnDestroy() {
    clearInterval(this.tick);
    clearInterval(this.poll);
    void this.wakeLock?.release().catch(() => undefined);
  }
}
