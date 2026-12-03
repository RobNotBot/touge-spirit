import { Directive, ElementRef, inject } from '@angular/core';

/** Inclinación 3D de la imagen interior siguiendo el ratón (solo con ratón y sin movimiento reducido). */
@Directive({
  selector: '[appTilt]',
  host: {
    '(pointermove)': 'move($event)',
    '(pointerleave)': 'reset()',
  },
})
export class TiltDirective {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private get enabled() {
    return !matchMedia('(prefers-reduced-motion: reduce)').matches && matchMedia('(hover: hover) and (pointer: fine)').matches;
  }

  private get img() {
    return this.el.querySelector('img');
  }

  move(e: PointerEvent) {
    if (!this.enabled || !this.img) return;
    const r = this.el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    this.img.style.setProperty('--ry', `${x * 8}deg`);
    this.img.style.setProperty('--rx', `${-y * 8}deg`);
  }

  reset() {
    this.img?.style.setProperty('--ry', '0deg');
    this.img?.style.setProperty('--rx', '0deg');
  }
}
