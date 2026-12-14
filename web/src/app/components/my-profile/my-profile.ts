import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, inject, signal } from '@angular/core';
import { KIND_LABEL, REWARD_TYPE, SUPPORTER_COLOR, frameClass } from '../../pass.config';
import type { CarPhoto } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { Avatar } from '../avatar/avatar';
import { Icon } from '../icon/icon';
import { PlateTool, type ProcessedPhoto } from '../plate-tool/plate-tool';

const dayFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

/** Mi perfil: foto (por defecto la de mi coche), título, racha, historial, misiones y recompensas. */
@Component({
  selector: 'app-my-profile',
  imports: [Icon, Avatar, PlateTool],
  templateUrl: './my-profile.html',
  styleUrl: './my-profile.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MyProfile {
  protected readonly pass = inject(PassService);
  protected readonly themes = [
    { key: 'night', label: 'Medianoche' },
    { key: 'sunset', label: 'Atardecer' },
    { key: 'jade', label: 'Jade' },
  ];
  protected readonly rank = computed(() => this.pass.ranking().findIndex(r => r.is_me) + 1);
  protected readonly cover = computed(() => this.carPhotos().find(ph => 'car:' + ph.src === this.pass.banner()));
  protected readonly theme = computed(() => this.cover() ? 'car' : this.themes.find(t => t.key === this.pass.banner())?.key ?? 'night');
  protected readonly kindLabel = KIND_LABEL;
  protected readonly supporterColor = SUPPORTER_COLOR;
  protected readonly p = this.pass.profile;
  protected readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly busy = signal(false);
  protected readonly picking = signal(false);
  protected readonly file = signal<File | null>(null);

  /** Fotos de mis coches para elegir como foto de perfil. */
  protected readonly carPhotos = computed(() => this.pass.myCars().flatMap((c) => c.photos).slice(0, 12));
  /** Recompensas físicas reclamadas: pendientes de entrega y ya entregadas (del pase y de misiones). */
  private readonly physical = computed(() => {
    const p = this.p();
    if (!p) return [];
    const levels = p.track.flatMap((l) => [l.free, l.premium].filter((r) => !!r && !REWARD_TYPE[r.type].digital)
      .map((r) => ({ name: r!.name, from: `Nivel ${l.level}`, state: r!.state })));
    const missions = p.missions.filter((m) => m.physical || (m.reward_type && !REWARD_TYPE[m.reward_type].digital))
      .map((m) => ({ name: m.reward || m.title, from: `Misión ${m.title}`, state: m.state }));
    return [...levels, ...missions];
  });
  protected readonly pending = computed(() => this.physical().filter((r) => r.state === 'pending'));
  protected readonly delivered = computed(() => this.physical().filter((r) => r.state === 'done'));
  protected readonly available = computed(() => (this.p()?.track ?? []).reduce((n, l) =>
    n + (l.free?.state === 'available' ? 1 : 0) + (l.premium?.state === 'available' ? 1 : 0), 0));
  protected readonly frameClass = frameClass;

  protected async chooseBanner(key: string) {
    this.busy.set(true);
    const ok = await this.pass.setBanner(key);
    this.msg.set({ ok, text: ok ? 'Banner actualizado.' : 'No se pudo guardar el banner. Vuelve a intentarlo.' });
    this.busy.set(false);
  }

  protected day(iso: string) {
    return dayFmt.format(new Date(iso.length === 10 ? `${iso}T12:00:00` : iso));
  }

  protected thumb(ph: CarPhoto) {
    return this.pass.photoUrl(ph.src, 640);
  }

  private async save(changes: Parameters<PassService['setProfile']>[0], ok: string) {
    this.busy.set(true);
    try {
      const error = await this.pass.setProfile(changes);
      this.msg.set(error ? { ok: false, text: error } : { ok: true, text: ok });
      if (!error) this.picking.set(false);
    } catch {
      this.msg.set({ ok: false, text: "No se pudo actualizar el perfil. Inténtalo de nuevo." });
    } finally {
      this.busy.set(false);
    }
  }

  protected useCarPhoto(ph: CarPhoto) {
    void this.save({ avatar: { src: ph.src, w: ph.w, h: ph.h, color: ph.color } }, 'Foto de perfil cambiada.');
  }

  protected resetAvatar() {
    void this.save({ avatar: null }, 'Vuelves a tener la foto de tu coche.');
  }

  protected onFile(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (f) this.file.set(f);
  }

  protected async onProcessed(ph: ProcessedPhoto) {
    this.busy.set(true);
    try {
      const r = await this.pass.uploadPhoto({ 640: ph[640], 1400: ph[1400] }, 'garage');
      if (!r.src) {
        this.msg.set({ ok: false, text: r.error ?? 'No se ha podido subir la foto.' });
        return;
      }
      this.file.set(null);
      await this.save({ avatar: { src: r.src, w: ph.w, h: ph.h, color: ph.color } }, 'Foto de perfil cambiada.');
    } finally {
      this.busy.set(false);
    }
  }

  protected onTitle(e: Event) {
    const v = (e.target as HTMLSelectElement).value;
    void this.save({ title: v || null }, 'Título cambiado.');
  }

  protected setFrame(key: string | null) {
    void this.save({ frame: key }, key ? 'Marco puesto.' : 'Marco quitado.');
  }
}
