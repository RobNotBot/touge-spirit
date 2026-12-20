import { ChangeDetectionStrategy, Component, ElementRef, OnDestroy, ViewEncapsulation, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { encode } from 'uqr';
import { PassService } from '../../services/pass.service';
import { Icon } from '../icon/icon';
import { RewardCard } from '../reward-card/reward-card';
import { seasonPin } from '../founder-badge/season-pins';
import { PlateTool, type ProcessedPhoto } from '../plate-tool/plate-tool';
import type { CarPhoto, MyProfile } from '../../services/pass-api';
import { checkinUnlock, type LevelUnlock, type RewardRef } from './checkin-unlock';

/**
 * "Mi QR de asistencia": el miembro lo enseña en la ruta y un organizador lo
 * escanea. Cambia cada 30 s (una captura enviada a otro no sirve) y, mientras
 * está abierto, la web comprueba sola si ya le han validado.
 */
@Component({
  selector: 'app-checkin-qr',
  imports: [Icon, RewardCard, PlateTool],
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

  protected readonly unlock = signal<LevelUnlock | null>(null);
  protected readonly claimBusy = signal(false);
  protected readonly claimMessage = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly photoTarget = signal<RewardRef | null>(null);
  protected readonly photoFile = signal<File | null>(null);
  protected readonly rewards = computed(() => {
    const profile = this.pass.profile();
    return (this.unlock()?.rewards ?? []).flatMap(ref => {
      const reward = profile?.track.find(t => t.level === ref.level)?.[ref.track];
      return reward && (ref.track === 'free' || profile?.premium) ? [{ ...ref, reward }] : [];
    });
  });
  protected readonly pin = seasonPin;
  protected readonly rewardIndex = signal(0);
  protected readonly announcement = signal(true);
  protected readonly openingGift = signal(false);
  protected readonly giftOpened = signal(false);
  protected readonly currentReward = computed(() => this.rewards()[this.rewardIndex()] ?? null);
  protected readonly hasNextReward = computed(() => this.rewardIndex() + 1 < this.rewards().length);
  protected readonly sparks = Array.from({ length: 32 }, (_, i) => {
    const angle = i * 2.399963, radius = 12 + (i * 19 % 45);
    return { x: `${50 + Math.cos(angle) * radius}%`, y: `${50 + Math.sin(angle) * radius}%`, size: `${2 + i % 4}px`, color: i % 3 === 0 ? '#f4faff' : '#56a9ff', dx: `${Math.cos(angle) * 85}px`, dy: `${Math.sin(angle) * 100}px`, delay: `${i % 5 * 22}ms` };
  });
  private revealTimer?: ReturnType<typeof setTimeout>;

  private tick?: ReturnType<typeof setInterval>;
  private poll?: ReturnType<typeof setInterval>;
  private previous: MyProfile | null = null;
  private generation = 0;
  private accountId: string | null = null;
  private seasonId: number | undefined;
  private polling = false;
  private loading = false;
  private wakeLock: { release(): Promise<void> } | null = null;

  constructor() {
    effect(() => {
      const open = this.open();
      const d = this.dialog().nativeElement;
      untracked(() => (open ? void this.start(d) : this.stop(d)));
    });
  }

  private active(generation: number) {
    return generation === this.generation && this.open() && this.accountId === this.pass.userId() && this.seasonId === this.pass.season()?.id;
  }

  private async start(d: HTMLDialogElement) {
    const generation = ++this.generation;
    this.accountId = this.pass.userId();
    this.seasonId = this.pass.season()?.id;
    this.previous = this.pass.profile();
    this.validated.set(null);
    this.unlock.set(null);
    this.rewardIndex.set(0);
    this.announcement.set(true);
    this.openingGift.set(false);
    this.giftOpened.set(false);
    clearTimeout(this.revealTimer);
    this.claimBusy.set(false);
    this.claimMessage.set(null);
    this.photoTarget.set(null);
    this.photoFile.set(null);
    this.polling = this.loading = false;
    this.seconds.set(0);
    this.error.set(null);
    if (!d.open) d.showModal();
    await this.load(generation);
    if (!this.active(generation)) return;
    this.tick = setInterval(() => {
      const s = this.seconds() - 1;
      if (s <= 0) void this.load(generation);
      else this.seconds.set(s);
    }, 1000);
    // Only poll while the QR is visible. Serialize requests on slow connections.
    this.poll = setInterval(() => void this.checkValidation(generation), 3000);
    void this.checkValidation(generation);
    try {
      const lock = await (navigator as Navigator & { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } })
        .wakeLock?.request('screen') ?? null;
      if (this.active(generation) && !this.unlock()) this.wakeLock = lock;
      else await lock?.release();
    } catch { /* Wake lock is optional. */ }
  }

  private async checkValidation(generation: number) {
    if (!this.active(generation) || this.polling || this.unlock()) return;
    this.polling = true;
    try {
      await this.pass.refreshMine();
      if (!this.active(generation)) return;
      const profile = this.pass.profile();
      const before = this.previous;
      if (!profile) return;
      this.previous = profile;
      if (!before || profile.history.length <= before.history.length) return;
      const attendance = profile.history.find(h => !before.history.some(old => old.title === h.title && old.date === h.date && old.kind === h.kind)) ?? profile.history[0];
      this.validated.set(`«${attendance.title}»${attendance.counts && attendance.xp ? ' · +' + attendance.xp + ' XP' : ''}`);
      const unlocked = checkinUnlock(before, profile);
      if (unlocked) {
        this.unlock.set(unlocked);
        this.stopTimers();
      }
      navigator.vibrate?.(unlocked ? [100, 70, 100] : 120);
    } catch { /* Keep polling after temporary network failures. */ }
    finally { if (generation === this.generation) this.polling = false; }
  }

  private stopTimers() {
    clearInterval(this.tick);
    clearInterval(this.poll);
    void this.wakeLock?.release().catch(() => undefined);
    this.wakeLock = null;
  }

  private stop(d: HTMLDialogElement) {
    ++this.generation;
    clearTimeout(this.revealTimer);
    if (this.openingGift()) { try { navigator.vibrate?.(0); } catch { /* Optional. */ } }
    this.stopTimers();
    if (d.open) d.close();
  }

  private async load(generation: number) {
    if (!this.active(generation) || this.loading || this.unlock()) return;
    this.loading = true;
    try {
      const t = await this.pass.checkinToken();
      if (!this.active(generation) || this.unlock()) return;
      if (!t) {
        this.error.set('No se ha podido generar tu QR. Revisa la conexión.');
        this.seconds.set(5);
        return;
      }
      this.error.set(null);
      this.seconds.set(Math.max(1, t.expiresIn));
      this.draw(t.token);
    } finally { if (generation === this.generation) this.loading = false; }
  }

  protected continueAnnouncement() {
    if (!this.currentReward()) { this.close(); return; }
    this.announcement.set(false);
  }

  protected openGift() {
    if (this.announcement() || this.openingGift() || this.giftOpened() || !this.currentReward() || !this.active(this.generation)) return;
    this.openingGift.set(true);
    const generation = this.generation;
    const reveal = () => {
      if (!this.active(generation)) return;
      this.openingGift.set(false);
      this.giftOpened.set(true);
    };
    // Four haptic beats, synchronized with the four 270 ms visual shakes.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) reveal();
    else {
      try { navigator.vibrate?.([85, 185, 85, 185, 85, 185, 140]); } catch { /* Optional on supported mobile browsers. */ }
      this.revealTimer = setTimeout(reveal, 1500);
    }
  }

  protected nextReward() {
    if (this.claimBusy()) return;
    if (!this.hasNextReward()) { this.close(); return; }
    this.rewardIndex.update(index => index + 1);
    this.giftOpened.set(false);
    this.openingGift.set(false);
    this.claimMessage.set(null);
    this.photoFile.set(null);
    this.photoTarget.set(null);
  }

  protected async claim(ref: RewardRef) {
    if (this.claimBusy() || this.photoTarget() || !this.active(this.generation)) return;
    const reward = this.rewards().find(r => r.level === ref.level && r.track === ref.track)?.reward;
    if (reward?.state !== 'available') return;
    this.claimMessage.set(null);
    if (reward.photo) { this.photoTarget.set(ref); return; }
    await this.submitClaim(ref, null);
  }

  protected choosePhoto(event: Event) {
    const input = event.target as HTMLInputElement;
    this.photoFile.set(input.files?.[0] ?? null);
    input.value = '';
  }

  protected cancelPhoto() {
    if (this.claimBusy()) return;
    this.photoFile.set(null);
    this.photoTarget.set(null);
  }

  protected async onPhoto(photo: ProcessedPhoto) {
    const target = this.photoTarget();
    const generation = this.generation;
    if (!target || this.claimBusy() || !this.active(generation)) return;
    this.claimBusy.set(true);
    this.photoFile.set(null);
    this.claimMessage.set(null);
    try {
      const uploaded = await this.pass.uploadPhoto({ 640: photo[640], 1400: photo[1400] }, 'claims');
      if (!this.active(generation)) return;
      if (!uploaded.src) {
        this.claimMessage.set({ ok: false, text: uploaded.error ?? 'No se ha podido subir la foto.' });
        return;
      }
      await this.submitClaim(target, { src: uploaded.src, w: photo.w, h: photo.h, color: photo.color });
    } catch { if (this.active(generation)) this.claimMessage.set({ok: false, text: 'No se ha podido subir la foto. Inténtalo de nuevo.'}); }
    finally { if (this.active(generation)) this.claimBusy.set(false); }
  }

  private async submitClaim(ref: RewardRef, photo: CarPhoto | null) {
    const generation = this.generation;
    this.claimBusy.set(true);
    this.claimMessage.set(null);
    try {
      const result = await this.pass.claim('nivel', ref, photo);
      if (!this.active(generation)) return;
      if (result.ok) {
        this.photoTarget.set(null);
        this.claimMessage.set({ ok: true, text: result.digital ? '¡Recompensa añadida a tu perfil!' : '¡Recompensa reclamada! Un administrador te la entregará en una próxima actividad.' });
      } else {
        this.claimMessage.set({ ok: false, text: result.error });
      }
    } catch {
      if (this.active(generation)) this.claimMessage.set({ ok: false, text: 'No se pudo actualizar la recompensa. Revisa el pase antes de volver a intentarlo.' });
    } finally { if (this.active(generation)) this.claimBusy.set(false); }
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
    if (!this.claimBusy()) this.closed.emit();
  }

  protected cancelDialog(event: Event) {
    event.preventDefault();
    this.close();
  }

  ngOnDestroy() {
    ++this.generation;
    clearTimeout(this.revealTimer);
    if (this.openingGift()) { try { navigator.vibrate?.(0); } catch { /* Optional. */ } }
    this.stopTimers();
  }
}
