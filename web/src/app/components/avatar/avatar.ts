import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { frameClass, rankLook } from '../../pass.config';
import type { CarPhoto } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';

/** Foto de perfil de un miembro (por defecto, la de su coche) o sus iniciales. */
@Component({
  selector: 'app-avatar',
  template: `
    @if (rankLook(frame())) { <i class="rank-halo" aria-hidden="true"></i><i class="rank-metalwork" aria-hidden="true"></i><i class="rank-orbit" aria-hidden="true"></i> }
    @if (previewPhoto(); as src) {
      <img [src]="src" alt="" loading="lazy" decoding="async">
    } @else if (photo(); as p) {
      <img [src]="url()" alt="" [style.background]="p.color" loading="lazy" decoding="async">
    } @else {
      <span aria-hidden="true">{{ initials() }}</span>
    }
    @if (rankLook(frame())) { <i class="rank-sparks" aria-hidden="true"></i> }
  `,
  host: { '[class]': 'hostClass()', '[attr.title]': 'alias()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Avatar {
  protected readonly rankLook = rankLook;
  private readonly pass = inject(PassService);
  readonly previewPhoto = input<string | null>(null);
  readonly photo = input<CarPhoto | null | undefined>(null);
  readonly alias = input('');
  readonly size = input<'sm' | 'md' | 'lg'>('md');
  /** Marco de perfil reclamado ("temporada:nivel:pista"). */
  readonly frame = input<string | null | undefined>(null);
  protected readonly hostClass = computed(() => `avatar avatar--${this.size()} ${frameClass(this.frame())}`.trim());
  protected readonly url = computed(() => (this.photo() ? this.pass.photoUrl(this.photo()!.src, 640) : ''));
  protected readonly initials = computed(() => this.alias().trim().slice(0, 2).toUpperCase() || '?');
}
