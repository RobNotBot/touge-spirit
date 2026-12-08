import { ChangeDetectionStrategy, Component, ElementRef, inject, signal } from '@angular/core';
import { PassService } from '../../services/pass.service';
import { Icon } from '../icon/icon';

const timeFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Campana de avisos (solo con sesión): coche aprobado, misión completada, respuesta a tu reseña… */
@Component({
  selector: 'app-bell',
  imports: [Icon],
  template: `
    @if (pass.userId()) {
      <button class="bell__btn" type="button" [attr.aria-expanded]="open()" aria-controls="bell-list"
              [attr.aria-label]="pass.unread() ? pass.unread() + ' avisos sin leer' : 'Avisos'" (click)="toggle()">
        <i appIcon="bullhorn"></i>@if (pass.unread()) { <span class="bell__count">{{ pass.unread() }}</span> }
      </button>
      @if (open()) {
        <div class="bell__panel" id="bell-list" role="region" aria-label="Avisos">
          <p class="bell__title">Avisos</p>
          @if (pass.notices().length) {
            <ul>
              @for (n of pass.notices(); track n.id) {
                <li [class.is-new]="!n.read">
                  @if (n.link) { <a [href]="n.link" (click)="open.set(false)">{{ n.text }}</a> } @else { <span>{{ n.text }}</span> }
                  <small>{{ when(n.at) }}</small>
                </li>
              }
            </ul>
          } @else {
            <p class="bell__empty">No tienes avisos.</p>
          }
        </div>
      }
    }
  `,
  host: { class: 'bell', '(document:keydown.escape)': 'open.set(false)', '(document:click)': 'outside($event)', '(window:scroll)': 'onScroll()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Bell {
  protected readonly pass = inject(PassService);
  private readonly host = inject(ElementRef<HTMLElement>);
  protected readonly open = signal(false);
  private openedAt = 0;

  protected async toggle() {
    const next = !this.open();
    this.open.set(next);
    this.openedAt = scrollY;
    if (next) {
      await this.pass.refreshNotices();
      void this.pass.readNotices();
    }
  }

  protected outside(e: MouseEvent) {
    if (this.open() && !this.host.nativeElement.contains(e.target as Node)) this.open.set(false);
  }

  /** Si se desplaza la página, la barra se esconde: el panel se cierra con ella. */
  protected onScroll() {
    if (this.open() && Math.abs(scrollY - this.openedAt) > 60) this.open.set(false);
  }

  protected when(iso: string) {
    return timeFmt.format(new Date(iso));
  }
}
