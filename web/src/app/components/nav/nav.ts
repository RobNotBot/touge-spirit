import { Discars } from '../discars/discars';
import { Walkies } from '../walkies/walkies';
import { Members } from '../members/members';
import { Mesas } from '../mesas/mesas';
import { output, ChangeDetectionStrategy, Component, ElementRef, afterNextRender, effect, inject, signal, viewChild } from '@angular/core';
import { JOIN_LINK } from '../../config';
import { ScrollService } from '../../services/scroll.service';
import { Icon } from '../icon/icon';
import { Bell } from '../bell/bell';

const LINKS = [
  { href: '#garaje', label: 'Garaje', icon: 'car-side' as const },
  { href: '#cartas', label: 'Cartas', icon: 'bullseye' as const },
  { href: '#rutas', label: 'Rutas', icon: 'route' as const },
  { href: '#pase', label: 'Pase', icon: 'crown' as const },
  { href: '#talleres', label: 'Servicios', icon: 'wrench' as const },
  { href: '#comunidad', label: 'Comunidad', icon: 'comments' as const },
];

/** Cabecera fija, barra de progreso y menú móvil. */
@Component({
  selector: 'app-nav',
  imports: [Discars, Walkies, Members, Bell, Icon, Mesas],
  templateUrl: './nav.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(window:scroll)': 'onScroll()',
    '(document:keydown.escape)': 'onEscape()',
  },
})
export class Nav {
  readonly discRequest=signal(0);
  openDisc(){this.discRequest.update(n=>n+1)}
  readonly openDealer = output<void>();
  protected readonly scroll = inject(ScrollService);
  protected readonly links = LINKS;
  protected readonly menuLinks = [
    ...LINKS.map(link => link.href === '#talleres' ? { ...link, label: 'Servicios afiliados' } : link),
    { href: '#preparaciones', label: 'Preparaciones', icon: 'wrench' as const },
    { href: '#reglamento', label: 'Reglamento', icon: 'book' as const },
    { href: '#misiones', label: 'Misiones', icon: 'bullseye' as const },
    { href: '#apoya', label: 'Apoya el proyecto', icon: 'gift' as const },
    { href: '#nosotros', label: 'Nosotros', icon: 'users' as const },
  ];
  protected readonly join = JOIN_LINK;

  protected readonly progress = signal(0);
  protected readonly scrolled = signal(false);
  protected readonly hidden = signal(false);
  protected readonly active = signal('');
  /** El menú se oculta del todo (atributo hidden) un poco después de cerrarse, para que se vea el fundido. */
  protected readonly menuMounted = signal(false);
  protected readonly menuVisible = signal(false);

  private readonly header = viewChild.required<ElementRef<HTMLElement>>('header');
  private readonly burger = viewChild.required<ElementRef<HTMLButtonElement>>('burger');
  private readonly menuFirstLink = viewChild<ElementRef<HTMLButtonElement>>('firstLink');
  private lastY = 0;
  private ticking = false;
  private hideTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    afterNextRender(() => {
      this.scroll.registerHeader(this.header().nativeElement);
      this.update();
      // Enlace activo según la sección que está en el centro de la pantalla
      const io = new IntersectionObserver(
        (entries) => entries.forEach((e) => e.isIntersecting && this.active.set(`#${e.target.id}`)),
        { rootMargin: '-45% 0px -50% 0px' },
      );
      document.querySelectorAll('main section[id]').forEach((s) => io.observe(s));
      window.matchMedia('(min-width: 961px)').addEventListener('change', (e) => e.matches && this.scroll.menuOpen.set(false));
    });

    effect(() => {
      const open = this.scroll.menuOpen();
      if (!this.scroll.isBrowser) return;
      clearTimeout(this.hideTimer);
      this.hidden.set(false);
      if (open) {
        this.menuMounted.set(true);
        requestAnimationFrame(() => {
          this.menuVisible.set(true);
          this.menuFirstLink()?.nativeElement.focus({ preventScroll: true });
        });
      } else {
        this.menuVisible.set(false);
        this.hideTimer = setTimeout(() => this.menuMounted.set(false), 350);
      }
    });
  }

  protected onScroll() {
    if (this.ticking) return;
    this.ticking = true;
    requestAnimationFrame(() => this.update());
  }

  private update() {
    const y = window.scrollY;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    this.progress.set(max > 0 ? y / max : 0);
    this.scrolled.set(y > 24);
    const canHide = !this.scroll.jumping() && !this.scroll.menuOpen() && y > window.innerHeight * 0.9;
    if (canHide && y > this.lastY + 4) this.hidden.set(true);
    if (y < this.lastY - 4 || this.scroll.jumping()) this.hidden.set(false);
    this.lastY = y;
    this.ticking = false;
  }

  protected toggleMenu() {
    this.scroll.menuOpen.update((v) => !v);
  }

  protected onEscape() {
    if (!this.scroll.menuOpen()) return;
    this.scroll.menuOpen.set(false);
    this.burger().nativeElement.focus();
  }
}
