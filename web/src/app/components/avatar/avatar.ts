import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { frameClass } from '../../pass.config';
import type { CarPhoto } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';

/** Foto de perfil de un miembro (por defecto, la de su coche) o sus iniciales. */
@Component({
  selector: 'app-avatar',
  template: `
    @if (photo(); as p) {
      <img [src]="url()" alt="" [style.background]="p.color" loading="lazy" decoding="async">
    } @else {
      <span aria-hidden="true">{{ initials() }}</span>
    }
  `,
  host: { '[class]': 'hostClass()', '[attr.title]': 'alias()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Avatar {
  private readonly pass = inject(PassService);
  readonly photo = input<CarPhoto | null | undefined>(null);
  readonly alias = input('');
  readonly size = input<'sm' | 'md' | 'lg'>('md');
  /** Marco de perfil reclamado ("temporada:nivel:pista"). */
  readonly frame = input<string | null | undefined>(null);
  protected readonly hostClass = computed(() => `avatar avatar--${this.size()} ${frameClass(this.frame())}`.trim());
  protected readonly url = computed(() => (this.photo() ? this.pass.photoUrl(this.photo()!.src, 640) : ''));
  protected readonly initials = computed(() => this.alias().trim().slice(0, 2).toUpperCase() || '?');
}
