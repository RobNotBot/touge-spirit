import { DOCUMENT, Injectable, PLATFORM_ID, effect, inject, signal } from '@angular/core';
import { isPlatformBrowser } from '@angular/common';

/**
 * Navegación dentro de la página:
 * - Lleva cada enlace "#seccion" a que la sección quede justo bajo la cabecera.
 * - Mientras salta, la cabecera no se esconde; al terminar corrige la posición
 *   por si se cargaron fotos o fuentes por el camino.
 */
@Injectable({ providedIn: 'root' })
export class ScrollService {
  private readonly doc = inject(DOCUMENT);
  private header: HTMLElement | null = null;
  private jumpId = 0;
  readonly isBrowser = isPlatformBrowser(inject(PLATFORM_ID));
  readonly reduceMotion = this.isBrowser && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /** true mientras hay un salto en curso (la cabecera no debe esconderse) */
  readonly jumping = signal(false);
  readonly passTab = signal<'pase' | 'misiones' | 'recompensas'>('pase');
  readonly profilePage = signal(false);
  readonly serviceId = signal<string | null>(null);
  readonly galleryId = signal<string | null>(null);
  readonly memberAlias = signal<string | null>(null);
  readonly routeRequest = signal<string | null>(null);
  readonly returnHash = signal('#inicio');
  readonly menuOpen = signal(false);

  constructor() {
    if (!this.isBrowser) return; // al prerenderizar no hay navegador
    const initialService = /^#servicio\/([a-z0-9-]+)$/i.exec(location.hash)?.[1];
    if (initialService) this.serviceId.set(initialService);
    const initialAlbum = /^#album\/([0-9a-f-]{36})$/i.exec(location.hash)?.[1];
    if (initialAlbum) this.galleryId.set(initialAlbum);
    window.addEventListener('hashchange', () => {
      if (this.profilePage() || this.serviceId() || this.galleryId() || location.hash.startsWith('#album/') || location.hash.startsWith('#servicio/') || location.hash.startsWith('#perfil/') || location.hash.startsWith('#ruta-') || this.routeRequest() || ['#perfil', '#misiones', '#pase'].includes(location.hash)) this.goTo(location.hash || '#inicio', false);
    });
    this.doc.addEventListener('click', (e) => this.onClick(e));
    // Con el menú móvil abierto, la página de debajo no hace scroll
    effect(() => this.doc.body.classList.toggle('menu-open', this.menuOpen()));
    // Al abrir la web con #seccion, colocarla bien cuando todo haya cargado
    const restoreHash = () => {
      const hash = location.hash;
      if (hash && !hash.startsWith('#coche/')) setTimeout(() => this.goTo(hash, false), 50);
    };
    if (this.doc.readyState === 'complete') restoreHash();
    else window.addEventListener('load', restoreHash, { once: true });
  }

  registerHeader(el: HTMLElement) {
    this.header = el;
  }

  private targetTop(el: HTMLElement) {
    const offset = this.header?.offsetHeight ?? 0;
    return Math.max(0, Math.round(el.getBoundingClientRect().top + window.scrollY - offset));
  }

  visitProfile(alias: string) {
    return this.goTo('#perfil/' + encodeURIComponent(alias));
  }

  goTo(hash: string, push = true): boolean {
    let target: string;
    try { target = decodeURIComponent(hash.slice(1)); }
    catch { return false; }
    const alias = target.startsWith('perfil/') ? target.slice(7) : null;
    const route = /^ruta-([0-9a-f-]{36})$/i.exec(target)?.[1] ?? null;
    const serviceId = /^servicio\/([a-z0-9-]+)$/i.exec(target)?.[1] ?? null;
    const albumId = /^album\/([0-9a-f-]{36})$/i.exec(target)?.[1] ?? null;
    const el = target ? this.doc.getElementById(alias ? 'perfil' : route ? 'pase' : serviceId ? 'talleres' : albumId ? 'rutas' : target) : null;
    if (!el) return false;
    if (hash === '#misiones') this.passTab.set('misiones');
    if (hash === '#pase' || route) this.passTab.set('pase');
    this.routeRequest.set(route);
    const profile = hash === '#perfil' || !!alias;
    if (this.profilePage() && !profile && this.doc.getElementById('perfil')?.contains(el)) {
      el.scrollIntoView();
      return true;
    }
    if (profile !== this.profilePage() || (profile && this.memberAlias() !== alias) || this.serviceId() !== serviceId || this.galleryId() !== albumId) {
      if (profile && !this.profilePage()) this.returnHash.set(location.hash && !location.hash.startsWith('#perfil') && (this.serviceId() || this.galleryId() || this.doc.getElementById(location.hash.slice(1))) ? location.hash : '#inicio');
      if (push && location.hash !== hash) history.pushState(null, '', hash);
      this.memberAlias.set(profile ? alias : null);
      this.profilePage.set(profile);
      this.serviceId.set(serviceId);
      this.galleryId.set(albumId);
      const transition = ++this.jumpId;
      this.jumping.set(true);
      requestAnimationFrame(() => {
        if (transition !== this.jumpId) return;
        window.scrollTo({ top: profile || serviceId || albumId ? 0 : this.targetTop(el), behavior: 'instant' });
        el.focus({ preventScroll: true });
        this.jumping.set(false);
      });
      return true;
    }
    if (push && location.hash !== hash) history.pushState(null, '', hash);
    // Cada salto anula el anterior: así no queda ningún "fin de scroll" pendiente
    // que luego devuelva la página a una sección vieja al hacer scroll a mano.
    const id = ++this.jumpId;
    let tries = 0;
    let done = false;
    const finish = () => {
      done = true;
      window.removeEventListener('scrollend', onEnd);
      clearTimeout(safety);
      setTimeout(() => id === this.jumpId && this.jumping.set(false), 150);
    };
    const settle = () => {
      if (done || id !== this.jumpId) return finish();
      const top = this.targetTop(el);
      if (Math.abs(window.scrollY - top) > 2 && tries++ < 3) {
        window.scrollTo({ top, behavior: 'instant' });
        setTimeout(settle, 120);
      } else {
        finish();
      }
    };
    const onEnd = () => settle();
    const safety = setTimeout(settle, 2500); // por si el navegador no avisa del final

    this.jumping.set(true);
    window.addEventListener('scrollend', onEnd);
    window.scrollTo({ top: this.targetTop(el), behavior: this.reduceMotion ? 'instant' : 'smooth' });
    if (!('onscrollend' in window)) setTimeout(settle, this.reduceMotion ? 50 : 900);
    // Si el salto fue instantáneo o ya estábamos en el sitio, no habrá "scrollend"
    requestAnimationFrame(() => {
      if (!done && Math.abs(window.scrollY - this.targetTop(el)) < 2) settle();
    });
    el.setAttribute('tabindex', '-1');
    el.focus({ preventScroll: true });
    return true;
  }

  private onClick(e: MouseEvent) {
    const a = (e.target as Element | null)?.closest?.('a[href^="#"]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const hash = a.getAttribute('href') || '';
    if (hash === '#' || hash.startsWith('#coche/')) return;
    e.preventDefault();
    if (this.menuOpen()) {
      // Primero se cierra el menú (con él abierto el body no hace scroll)
      this.menuOpen.set(false);
      requestAnimationFrame(() => this.goTo(hash));
    } else {
      this.goTo(hash);
    }
  }
}
