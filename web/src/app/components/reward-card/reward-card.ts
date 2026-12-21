import { AirFreshener } from '../air-freshener/air-freshener';
import { FounderBadge } from '../founder-badge/founder-badge';
import type { SeasonPin } from '../founder-badge/season-pins';
import { TitleInfo } from '../title-info/title-info';
import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { REWARD_STATE, REWARD_TYPE, rewardIcon } from '../../pass.config';
import type { Reward } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { Icon } from '../icon/icon';

/** Recompensa del pase: imagen (o icono de su tipo), nombre, estado y botón de reclamar. */
@Component({
  selector: 'app-reward-card',
  imports: [AirFreshener, TitleInfo, Icon, FounderBadge],
  template: `
    @if (reward(); as r) {
      <span class="rw__img reward-surface" [class.is-premium]="premium()" [class.is-ready]="claimable() && !noPremium()" [class.is-done]="r.state === 'done'">
        @if (m3()) { <video class="pass-film m3-t1" aria-hidden="true" muted [muted]="true" autoplay loop playsinline preload="metadata" poster="/img/recompensas/m3-t1.webp" src="/img/recompensas/m3-t1.mp4"></video> } @else if (moon()) { <video class="pass-film luna-t1" aria-hidden="true" muted [muted]="true" autoplay loop playsinline preload="metadata" poster="/img/recompensas/luna-t1.webp" src="/img/recompensas/luna-t1.mp4"></video> } @else if (r.type === 'banner') { <video class="pass-film navidad-t1" aria-hidden="true" muted [muted]="true" autoplay loop playsinline preload="metadata" poster="/img/recompensas/navidad-t1.webp" src="/img/recompensas/navidad-t1.mp4"></video> } @else if (r.type === 'titulo') { <app-title-info [name]="r.name" /> } @else if (r.type === 'marco' && r.name === 'Marco Trazo Polar') { <div class="polar-sample" aria-hidden="true"></div> } @else if (pin(); as medal) { <app-founder-badge class="reward-pin" [pin]="medal" /> } @else if (r.name.trim().toLowerCase() === 'ambientador') { <app-air-freshener /> } @else if (r.image) { <img [src]="img()" alt="" loading="lazy"> } @else { <i [appIcon]="icon()"></i> }
        <span class="rw__state" [attr.title]="state().label" aria-hidden="true">{{ lockedPremium() ? '⭐' : state().emoji }}</span>
      </span>
      <span class="rw__name">{{ moon() ? 'Puerto de Luna' : (pin()?.name ?? name()) }}</span>
      <span class="rw__type">{{ m3() ? 'Marco + banner BMW M3 CS Touring' : moon() ? '◆ Banner épico' : r.type === 'banner' ? '» Banner raro' : type().label }}@if (r.photo) { · con foto }</span>
      <span class="visually-hidden">{{ lockedPremium() ? 'Solo premium' : state().label }}</span>
      @if (claimable()) {
        <button class="rw__claim" type="button" [disabled]="busy()" (click)="claim.emit()">{{ claimLabel() }}</button>
      } @else if (r.state === 'pending') {
        <span class="rw__chip rw__chip--pending">Pendiente</span>
      } @else if (r.state === 'done') {
        <span class="rw__chip rw__chip--done">{{ type().digital ? 'En tu perfil' : 'Entregada' }}</span>
      } @else if (lockedPremium()) {
        <span class="rw__chip">Premium</span>
      }
    } @else {
      <span class="rw__empty" aria-hidden="true">—</span>
    }
  `,
  host: {
    class: 'rw',
    '[class.rw--premium]': 'premium()',
    '[class.rw--locked]': "reward()?.state === 'locked'",
    '[class.rw--available]': "reward()?.state === 'available'",
    '[class.rw--done]': "reward()?.state === 'done' || reward()?.state === 'pending'",
    '[class.rw--none]': '!reward()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RewardCard {
  protected readonly pass = inject(PassService);
  readonly reward = input<Reward | null>(null);
  readonly pin = input<SeasonPin>();
  readonly moon = input(false);
  readonly m3 = input(false);
  readonly premium = input(false);
  /** El usuario no tiene el pase premium (para mostrar el candado de premium). */
  readonly noPremium = input(false);
  readonly mine = input(false);
  readonly busy = input(false);
  readonly claimLabel = input('Reclamar');
  readonly claim = output<void>();

  protected readonly type = computed(() => REWARD_TYPE[this.reward()?.type ?? 'objeto']);
  protected readonly icon = computed(() => rewardIcon(this.reward()));
  protected readonly state = computed(() => REWARD_STATE[this.reward()?.state ?? 'locked']);
  protected readonly name = computed(() => (this.reward()?.name ?? '').replace(/^T[ií]tulo:\s*/, '«').replace(/^«(.*)$/, '«$1»'));
  protected readonly img = computed(() => (this.reward()?.image ? this.pass.photoUrl(this.reward()!.image!.src, 640) : ''));
  protected readonly lockedPremium = computed(() => this.premium() && this.noPremium() && this.reward()?.state === 'locked');
  protected readonly claimable = computed(() => this.mine() && this.reward()?.state === 'available');
}
