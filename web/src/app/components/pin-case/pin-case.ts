import { RankMedal } from '../pin-case/rank-medal';
import { seasonPin } from '../founder-badge/season-pins';
import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { PassService } from '../../services/pass.service';
import { FounderBadge } from '../founder-badge/founder-badge';
import { Icon } from '../icon/icon';

export type Medal = { name: string; season: string; earned_on?: string };
export type Collection = { founder: boolean; badges: Medal[]; selected: string | null };
type Pin = Medal & { key: string; image?: string; dragon: boolean; rank?: string };

@Component({
  selector: 'app-pin-case',
  imports: [RankMedal, NgTemplateOutlet, FounderBadge, Icon],
  templateUrl: './pin-case.html',
  styleUrl: './pin-case.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PinCase {
  protected readonly seasonPin = seasonPin;
  /** A collection supplied by another member is strictly read-only. */
  readonly visitor = input(false);
  readonly publicCollection = input<Collection | null>(null);
  readonly rankMedal = input<string | null>(null);
  private readonly pass = inject(PassService);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly inspecting = signal<Pin | null>(null);
  protected readonly opening = signal(false);

  protected async openCase(cabinet: HTMLDialogElement) {
    if (this.opening() || cabinet.open) return;
    this.error.set('');
    this.opening.set(true);
    try {
      // Prepare every pin before the first frame of the lid animation.
      const images = Array.from(cabinet.querySelectorAll('img'));
      await Promise.allSettled(images.map(image => image.decode()));
      if (!cabinet.isConnected) return;
      cabinet.showModal();
    } finally {
      this.opening.set(false);
    }
  }

  protected readonly collection = computed<Collection | null>(() => {
    if (this.visitor()) return this.publicCollection();
    const me = this.pass.profile();
    if (!me) return null;
    return {
      founder: me.title === 'Fundador' || me.inventory.titles.includes('Fundador') ||
        (me.is_admin && me.alias.toLowerCase() === 'ghosty'),
      badges: me.inventory.badges, selected: this.pass.badge()
    };
  });

  protected readonly pins = computed(() => {
    const data = this.collection();
    const pins: Pin[] = [];
    if (!data) return pins;
    const me=this.pass.profile();
    const rank=this.visitor()?this.rankMedal():me?.supporter.pending?null:me?.supporter.rank;
    if(rank&&['SUPPORTER','BOOSTER','BEATER'].includes(rank)){
      pins.push({key:'rank:'+rank,name:rank,season:'Rango de colaborador',dragon:false,rank,image:'/img/ranks/medal-'+rank.toLowerCase()+'.webp'});
    }
    if (data.founder) pins.push({key:'founder', dragon:true, name:'Fundador', season:'Nº 001'});
    const images = new Map<string,string>();
    for (const l of this.pass.profile()?.track ?? this.pass.levels()) {
      for (const r of [l.free,l.premium]) {
        if (r?.type === 'insignia' && r.image?.src) images.set(r.name,this.pass.photoUrl(r.image.src,640));
      }
    }
    for (const b of data.badges) {
      pins.push({...b, key:JSON.stringify([b.season,b.name]), dragon:false,
        image:b.season === this.pass.season()?.name ? images.get(b.name) : undefined});
    }
    return pins;
  });
  protected readonly hasWinterPins = computed(() => this.pins().some(p => [5,10,15].includes(seasonPin(p.name,p.season)?.level ?? 99)));
  protected readonly hasGoldPin = computed(() => this.pins().some(p => seasonPin(p.name,p.season)?.level === 20));
  protected readonly featured = computed(() => {
    const key = this.collection()?.selected;
    if (key === 'none') return undefined;
    return this.pins().find(p => p.key === key) ?? this.pins().find(p => p.dragon);
  });

  protected async choose(pin: Pin) {
    if (this.visitor() || this.saving() || pin.rank) return;
    this.error.set('');
    this.saving.set(true);
    try {
      const ok = await this.pass.setBadge(this.featured()?.key === pin.key ? 'none' : pin.key);
      if (!ok) this.error.set('No se pudo guardar. Vuelve a intentarlo.');
    } finally { this.saving.set(false); }
  }
}
