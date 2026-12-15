import { seasonPin } from '../founder-badge/season-pins';
import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { PassService } from '../../services/pass.service';
import type { CarPhoto } from '../../services/pass-api';
import { FounderBadge } from '../founder-badge/founder-badge';
import { Avatar } from '../avatar/avatar';
import { Icon } from '../icon/icon';

type Medal = { name: string; season: string; earned_on?: string };
type Collection = { founder: boolean; badges: Medal[]; selected: string | null };
type Pin = Medal & { key: string; image?: string; dragon: boolean };
type Pilot = { alias: string; avatar: CarPhoto | null; title?: string | null; level?: number };

@Component({
  selector: 'app-pin-case',
  imports: [NgTemplateOutlet, FounderBadge, Avatar, Icon],
  templateUrl: './pin-case.html',
  styleUrl: './pin-case.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PinCase {
  protected readonly seasonPin = seasonPin;
  readonly visitor = input(false);
  private readonly pass = inject(PassService);
  private readonly profileDialog = viewChild.required<ElementRef<HTMLDialogElement>>('profileDialog');
  protected readonly pilot = signal<Pilot | null>(null);
  protected readonly remote = signal<Collection | null>(null);
  protected readonly loading = signal(false);
  protected readonly saving = signal(false);
  protected readonly error = signal('');
  protected readonly inspecting = signal<Pin | null>(null);
  private request = 0;
  protected readonly opening = signal(false);

  protected async openCase(cabinet: HTMLDialogElement) {
    if (this.opening() || cabinet.open) return;
    this.error.set('');
    this.opening.set(true);
    try {
      // Prepare every pin before the first frame of the lid animation.
      const images = Array.from(cabinet.querySelectorAll('img'));
      await Promise.allSettled(images.map(image => image.decode()));
      if (!cabinet.isConnected || (this.visitor() && !this.profileDialog().nativeElement.open)) return;
      cabinet.showModal();
    } finally {
      this.opening.set(false);
    }
  }

  async visit(pilot: Pilot) {
    const id = ++this.request;
    this.pilot.set(pilot);
    this.remote.set(null);
    this.loading.set(true);
    this.profileDialog().nativeElement.showModal();
    const result = await this.pass.call<Collection>('ts_pin_case', {p_alias:pilot.alias});
    if (id !== this.request) return;
    if (result.ok && Array.isArray(result.badges)) this.remote.set(result);
    this.loading.set(false);
  }

  protected readonly collection = computed<Collection | null>(() => {
    if (this.visitor()) return this.remote();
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
    if (this.visitor() || this.saving()) return;
    this.error.set('');
    this.saving.set(true);
    try {
      const ok = await this.pass.setBadge(this.featured()?.key === pin.key ? 'none' : pin.key);
      if (!ok) this.error.set('No se pudo guardar. Vuelve a intentarlo.');
    } finally { this.saving.set(false); }
  }
}
