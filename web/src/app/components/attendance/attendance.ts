import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewEncapsulation, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import type { AttendRow } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { Icon } from '../icon/icon';

interface Result { ok: boolean; title: string; sub?: string }
type Jsqr = (data: Uint8ClampedArray, w: number, h: number, o?: { inversionAttempts?: 'dontInvert' }) => { data: string } | null;

const timeFmt = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });

/**
 * Panel del organizador: elige la ruta, escanea con la cámara el QR de cada
 * asistente (o lo marca por su apodo) y ve la lista de quién ha venido.
 */
@Component({
  selector: 'app-attendance',
  imports: [Icon],
  templateUrl: './attendance.html',
  styleUrl: './attendance.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Attendance implements OnDestroy {
  readonly open = input(false);
  readonly closed = output<void>();

  protected readonly pass = inject(PassService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('video');

  /** Rutas con el check-in abierto ahora mismo. */
  protected readonly openRoutes = computed(() => {
    const now = Date.now();
    return this.pass.routes().filter((r) => now >= +new Date(r.opens) && now <= +new Date(r.closes));
  });
  protected readonly routeId = signal<string | null>(null);
  protected readonly route = computed(() => this.openRoutes().find((r) => r.id === this.routeId()) ?? null);

  protected readonly scanning = signal(false);
  protected readonly cameraError = signal<string | null>(null);
  protected readonly result = signal<Result | null>(null);
  protected readonly busy = signal(false);
  protected readonly list = signal<AttendRow[]>([]);
  protected readonly query = signal('');
  protected readonly suggestions = signal<string[]>([]);

  private stream: MediaStream | null = null;
  private frame = 0;
  private lastCode = '';
  private lastAt = 0;
  private jsqr: Jsqr | null = null;
  private findTimer?: ReturnType<typeof setTimeout>;
  private readonly work = document.createElement('canvas');

  constructor() {
    effect(() => {
      const open = this.open();
      const d = this.dialog().nativeElement;
      untracked(() => {
        if (open) {
          if (!d.open) d.showModal();
          if (!this.route()) this.routeId.set(this.openRoutes()[0]?.id ?? null);
          void this.loadList();
        } else {
          this.stopCamera();
          if (d.open) d.close();
        }
      });
    });
  }

  protected pickRoute(id: string) {
    this.routeId.set(id);
    this.result.set(null);
    void this.loadList();
  }

  private async loadList() {
    const id = this.routeId();
    this.list.set(id ? await this.pass.routeAttendance(id) : []);
  }

  // ------------------------------------------------------------ Cámara

  protected async startCamera() {
    this.cameraError.set(null);
    try {
      this.jsqr ??= ((await import('jsqr')) as unknown as { default: Jsqr }).default;
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      this.scanning.set(true);
      // Espera a que se pinte el <video> (aparece al activar "scanning")
      for (let i = 0; i < 20 && !this.video(); i++) await new Promise((r) => setTimeout(r, 50));
      const v = this.video()?.nativeElement;
      if (!v || !this.stream) return;
      v.srcObject = this.stream;
      await v.play().catch(() => undefined);
      this.loop();
    } catch (e) {
      console.error('[asistencia]', e);
      this.cameraError.set(
        e instanceof DOMException && e.name === 'NotAllowedError'
          ? 'No hay permiso para usar la cámara. Actívalo en los ajustes del navegador o marca por apodo.'
          : 'No se ha podido abrir la cámara. Marca a la gente por su apodo.',
      );
      this.stopCamera();
    }
  }

  protected stopCamera() {
    cancelAnimationFrame(this.frame);
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.scanning.set(false);
  }

  private loop() {
    let last = 0;
    const step = (t: number) => {
      this.frame = requestAnimationFrame(step);
      if (t - last < 200 || this.busy()) return; // ~5 lecturas por segundo
      last = t;
      const v = this.video()?.nativeElement;
      if (!v || v.readyState < 2 || !this.jsqr) return;
      const scale = Math.min(1, 640 / v.videoWidth);
      const w = (this.work.width = Math.round(v.videoWidth * scale));
      const h = (this.work.height = Math.round(v.videoHeight * scale));
      const ctx = this.work.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(v, 0, 0, w, h);
      const code = this.jsqr(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
      if (!code?.data) return;
      // El mismo QR delante de la cámara no se envía otra vez hasta pasados 4 s
      if (code.data === this.lastCode && Date.now() - this.lastAt < 4000) return;
      this.lastCode = code.data;
      this.lastAt = Date.now();
      void this.submit(code.data, null);
    };
    this.frame = requestAnimationFrame(step);
  }

  // ------------------------------------------------------------ Validar

  protected async submit(token: string | null, alias: string | null) {
    const id = this.routeId();
    if (!id) return;
    this.busy.set(true);
    try {
      const r = await this.pass.organizerCheckin(id, token, alias);
      if (r.ok) {
        navigator.vibrate?.(r.already ? [40, 60, 40] : 120);
        this.result.set({
          ok: true,
          title: r.already ? `${r.alias} ya estaba validado` : `✔ ${r.alias}${this.route()?.counts && this.route()?.xp ? " · +" + this.route()!.xp + " XP" : " · asistencia registrada"}`,
          sub: r.cars ? `Comprueba que es quien tienes delante: ${r.cars}` : 'Comprueba que es quien tienes delante.',
        });
        this.query.set('');
        this.suggestions.set([]);
        await this.loadList();
      } else {
        navigator.vibrate?.([200]);
        this.result.set({ ok: false, title: r.error });
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected onQuery(e: Event) {
    const q = (e.target as HTMLInputElement).value;
    this.query.set(q);
    clearTimeout(this.findTimer);
    this.findTimer = setTimeout(async () => this.suggestions.set(await this.pass.organizerFind(q)), 250);
  }

  protected markByAlias(e: Event) {
    e.preventDefault();
    if (this.query().trim()) void this.submit(null, this.query().trim());
  }

  protected async undo(row: AttendRow) {
    const id = this.routeId();
    if (!id || !confirm(`¿Quitar a ${row.alias} de esta ruta? Perderá sus puntos de la ruta.`)) return;
    const r = await this.pass.organizerUndo(id, row.alias);
    this.result.set(r.ok ? { ok: true, title: `${row.alias} quitado de la lista.` } : { ok: false, title: r.error });
    await this.loadList();
  }

  protected time(iso: string) {
    return timeFmt.format(new Date(iso));
  }

  protected close() {
    this.stopCamera();
    this.closed.emit();
  }

  ngOnDestroy() {
    this.stopCamera();
    clearTimeout(this.findTimer);
  }
}
