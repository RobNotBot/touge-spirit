import { Directive, ElementRef, OnDestroy, afterNextRender, inject } from '@angular/core';

/**
 * Aparición suave al entrar en pantalla. Se aplica a cualquier elemento con
 * la clase "reveal" (la animación está en styles.css, bajo html.js).
 */
@Directive({ selector: '.reveal' })
export class RevealDirective implements OnDestroy {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private observer?: IntersectionObserver;

  constructor() {
    afterNextRender(() => this.observe());
  }

  private observe() {
    const siblings = Array.from(this.el.parentElement?.children ?? []).filter((n) => n.classList.contains('reveal'));
    const i = siblings.indexOf(this.el);
    if (i > 0) this.el.style.setProperty('--d', `${Math.min(i, 5) * 0.08}s`);
    this.observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          this.el.classList.add('is-in');
          this.observer?.disconnect();
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
    );
    this.observer.observe(this.el);
  }

  ngOnDestroy() {
    this.observer?.disconnect();
  }
}
