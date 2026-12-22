import { RankMedal } from '../pin-case/rank-medal';
import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, computed, effect, inject, signal, untracked } from '@angular/core';
import { CONFIG } from '../../config';
import { RevealDirective } from '../../directives/reveal.directive';
import { DEFAULT_LEVELS, PREMIUM_PRICE, SUPPORTER_RANKS } from '../../pass.config';
import type { TreasurySummary } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { Avatar } from '../avatar/avatar';
import { ProfileBanner } from '../profile-banner/profile-banner';
import { Icon } from '../icon/icon';

const money = new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' });
const dayFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });
const CATEGORY: Record<string, string> = {
  aportaciones: 'Aportaciones', premium: 'Pase premium', regalos: 'Regalos', merchandising: 'Merchandising',
  eventos: 'Eventos', web: 'Web', patrocinio: 'Patrocinio', otros: 'Otros',
};

/** Apoya el proyecto: rangos de colaborador, pase premium y tesorería (solo miembros). */
@Component({
  selector: 'app-support',
  imports: [RankMedal, RevealDirective, Icon, Avatar, ProfileBanner],
  templateUrl: './support.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class Support {
  protected readonly pass = inject(PassService);
  private readonly host = inject(ElementRef<HTMLElement>);
  protected readonly ranks = SUPPORTER_RANKS;
  protected readonly premiumPrice = PREMIUM_PRICE;
  protected readonly whatsapp = CONFIG.whatsappCommunity;
  protected readonly category = CATEGORY;
  protected readonly tab = signal<'uso' | 'colabora' | 'tesoreria'>('uso');
  protected readonly uses = [
    { icon: '🎁', title: 'Recompensas del pase de batalla gratuito', text: 'Premios, merchandising y recompensas que podéis conseguir participando en las rutas oficiales y actividades. Los regalos físicos del pase gratuito se pagan con las aportaciones, según los fondos disponibles: cualquiera puede conseguirlos sin pagar nada.' },
    { icon: '🛡️', title: 'Seguros y seguridad', text: 'Seguros de responsabilidad civil para eventos benéficos, exposiciones y otras actividades que lo requieran.' },
    { icon: '❤️', title: 'Eventos benéficos', text: 'Iniciativas solidarias, cubriendo los gastos y materiales necesarios para llevarlas a cabo.' },
    { icon: '🏁', title: 'Material para la comunidad', text: 'Banderas, señalización de convoyes, carnets, pegatinas y otros elementos identificativos de Touge Spirit.' },
    { icon: '👕', title: 'Merchandising', text: 'Camisetas, pegatinas y más productos de Touge Spirit que llegarán más adelante.' },
    { icon: '🚗', title: 'Eventos especiales', text: 'Concentraciones, exposiciones, aniversarios y actividades exclusivas para la comunidad.' },
    { icon: '🌐', title: 'Mejoras de nuestra plataforma', text: 'Mantenimiento y desarrollo de la web, con nuevas funcionalidades para los miembros.' },
  ];
  protected readonly treasury = signal<TreasurySummary | null>(null);
  protected readonly treasuryError = signal<string | null>(null);
  protected readonly premiumRewards = computed(() =>
    (this.pass.levels().length ? this.pass.levels() : DEFAULT_LEVELS).filter((l) => l.premium));

  constructor() {
    afterNextRender(() => {
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          void this.pass.start();
        }
      }, { rootMargin: '600px 0px' });
      io.observe(this.host.nativeElement);
    });
    // La tesorería solo se pide con sesión iniciada
    effect(() => {
      const user = this.pass.userId();
      const ready = this.pass.status() === 'ready';
      untracked(() => void this.loadTreasury(ready && !!user));
    });
  }

  private async loadTreasury(can: boolean) {
    if (!can) {
      this.treasury.set(null);
      return;
    }
    const r = await this.pass.call<TreasurySummary>('treasury_summary');
    if (r.ok) {
      this.treasury.set(r as TreasurySummary);
      this.treasuryError.set(null);
    } else this.treasuryError.set(r.error);
  }

  protected eur(n: number | string) {
    return money.format(Number(n));
  }

  protected day(iso: string | null) {
    return iso ? dayFmt.format(new Date(iso.length === 10 ? `${iso}T12:00:00` : iso)) : '—';
  }
}
