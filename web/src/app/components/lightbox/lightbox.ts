import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, untracked, viewChild } from '@angular/core';
import { Icon } from '../icon/icon';
import { ScrollService } from '../../services/scroll.service';
import { UiService } from '../../services/ui.service';

/** Visor de fotos de la galería. */
@Component({
  selector: 'app-lightbox',
  imports: [Icon],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog class="lightbox" #dialog aria-label="Imagen ampliada" (close)="onClosed()" (click)="onClick($event)">
      <button class="icon-btn lightbox__close" type="button" aria-label="Cerrar" (click)="dialog.close()"><i appIcon="xmark"></i></button>
      @if (ui.lightbox(); as img) {
        <figure>
          <img [src]="img.src" [alt]="img.alt">
          <figcaption>{{ img.caption }}</figcaption>
        </figure>
      }
    </dialog>
  `,
})
export class Lightbox {
  protected readonly ui = inject(UiService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private returnFocus: HTMLElement | null = null;
  private readonly isBrowser = inject(ScrollService).isBrowser;

  constructor() {
    effect(() => {
      const img = this.ui.lightbox();
      const dialog = this.dialog().nativeElement;
      if (!this.isBrowser) return;
      untracked(() => {
        if (img && !dialog.open) {
          this.returnFocus = document.activeElement as HTMLElement | null;
          dialog.showModal();
        } else if (!img && dialog.open) {
          dialog.close();
        }
      });
    });
  }

  protected onClick(e: MouseEvent) {
    const t = e.target as HTMLElement;
    if (t === this.dialog().nativeElement || t.tagName === 'FIGURE') this.dialog().nativeElement.close();
  }

  protected onClosed() {
    this.ui.closeLightbox();
    this.returnFocus?.focus({ preventScroll: true });
  }
}
