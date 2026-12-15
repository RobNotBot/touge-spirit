import { ChangeDetectionStrategy, Component } from '@angular/core';

@Component({
  selector: 'app-founder-badge',
  templateUrl: './founder-badge.html',
  styleUrl: './founder-badge.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FounderBadge {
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
