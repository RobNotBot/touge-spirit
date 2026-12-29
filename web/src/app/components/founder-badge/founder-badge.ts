import { PassService } from '../../services/pass.service';
import { seasonPin, type SeasonPin } from './season-pins';
import { ChangeDetectionStrategy, Component, computed, input, inject } from '@angular/core';

@Component({
  selector: 'app-founder-badge',
  templateUrl: './founder-badge.html',
  styleUrl: './founder-badge.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FounderBadge {
  readonly pin = input<SeasonPin>();
  readonly preview = input(false);
  readonly owned = input(false);
  readonly earned = input<string>();
  private readonly pass = inject(PassService);
  protected readonly status = computed(() => {
    const pin = this.pin();
    if (!pin) return '';
    const medal = this.owned() ? null : this.pass.profile()?.inventory.badges.find(b => seasonPin(b.name,b.season) === pin);
    const date = this.earned() ?? medal?.earned_on;
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) return 'Conseguida el ' + date.split('-').reverse().join('/');
    return this.owned() || medal ? 'Conseguida · Fecha no disponible' : pin.level < -1 ? 'Insignia exclusiva del equipo' : pin.level === -1 ? 'Lidera un convoy en una ruta oficial' : pin.level === 0 ? 'Asiste a 10 actividades durante la temporada' : 'Pase de temporada · ' + (pin.level === 20 ? 'Premium' : 'Gratis');
  });

  private pointer: number | null = null;
  protected onBackdrop(e: MouseEvent, dialog: HTMLDialogElement) {
    if (e.target === dialog) dialog.close();
  }

  protected start(e: PointerEvent) {
    if (!e.isPrimary || e.button !== 0) return;
    this.pointer = e.pointerId;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    this.move(e);
  }

  protected move(e: PointerEvent) {
    if (e.pointerId !== this.pointer) return;
    const stage = e.currentTarget as HTMLElement;
    const box = stage.getBoundingClientRect();
    this.tilt(stage, (e.clientX - box.left) / box.width);
  }

  protected tilt(stage: HTMLElement, value: number) {
    const x = Math.min(1, Math.max(0, value));
    stage.classList.add('active');
    stage.style.setProperty('--angle', (x - .5) * 52 + 'deg');
    stage.style.setProperty('--light', x * 100 + '%');
  }

  protected reset(stage: HTMLElement) {
    this.pointer = null;
    stage.classList.remove('active');
    stage.style.removeProperty('--angle');
    stage.style.removeProperty('--light');
  }
}
