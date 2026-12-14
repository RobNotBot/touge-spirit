import { Injectable, signal } from '@angular/core';

export interface LightboxImage {
  src: string;
  alt: string;
  caption: string;
}

/** Piezas de interfaz compartidas: aviso flotante (toast) y visor de fotos. */
@Injectable({ providedIn: 'root' })
export class UiService {
  readonly accountOpen = signal(false);
  readonly toastMessage = signal('');
  readonly toastVisible = signal(false);
  readonly lightbox = signal<LightboxImage | null>(null);
  private toastTimer?: ReturnType<typeof setTimeout>;

  toast(message: string) {
    this.toastMessage.set(message);
    this.toastVisible.set(true);
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.toastVisible.set(false), 2600);
  }

  openLightbox(img: LightboxImage) {
    this.lightbox.set(img);
  }
  closeLightbox() {
    this.lightbox.set(null);
  }
}
