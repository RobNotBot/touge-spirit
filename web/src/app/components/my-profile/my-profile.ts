import { appearance, parts, unlocked, type Part } from '../../support-looks';
import { ProfileBanner } from '../profile-banner/profile-banner';
import { ProfileGames } from '../profile-games/profile-games';
import { ScrollService } from '../../services/scroll.service';
import { GarageDoor } from '../garage-door/garage-door';
import { PinCase } from '../pin-case/pin-case';
import { TitleInfo } from '../title-info/title-info';
import { ChangeDetectionStrategy, Component, ViewEncapsulation, computed, effect, inject, signal, untracked } from '@angular/core';
import { KIND_LABEL, SUPPORTER_COLOR, bannerForFrame } from '../../pass.config';
import type { CarPhoto } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { Avatar } from '../avatar/avatar';
import { Icon } from '../icon/icon';
import { PlateTool, type ProcessedPhoto } from '../plate-tool/plate-tool';

interface Pilot { alias: string; avatar: CarPhoto | null; following: boolean; followsMe: boolean }
const dayFmt = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric' });

/** Mi perfil: foto (por defecto la de mi coche), título, racha, historial, misiones y recompensas. */
@Component({
  selector: 'app-my-profile',
  imports: [ProfileBanner, ProfileGames, GarageDoor, PinCase, TitleInfo, Icon, Avatar, PlateTool],
  templateUrl: './my-profile.html',
  styleUrl: './my-profile.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MyProfile {
  protected readonly pass = inject(PassService);
  protected readonly scroll = inject(ScrollService);
  // El panel se activa únicamente si la función de la base de datos está instalada.
  protected readonly pilots = signal<Pilot[] | null>(null);
  protected readonly peopleTab = signal<'followers' | 'following' | 'all' | null>(null);
  protected readonly following = computed(() => this.pilots()?.filter(p => p.following).length ?? 0);
  protected readonly followers = computed(() => this.pilots()?.filter(p => p.followsMe).length ?? 0);
  protected readonly searchPilot = signal('');
  protected readonly followBusy = signal(false);
  protected readonly followError = signal('');
  private request = 0;
  protected readonly shown = computed(() => {
    const tab = this.peopleTab(), query = this.searchPilot().trim().toLowerCase();
    return (this.pilots() ?? []).filter(p => (tab === 'all' || (tab === 'following' ? p.following : p.followsMe))
      && p.alias.toLowerCase().includes(query));
  });
  constructor() {
    effect(() => {
      const id = this.pass.userId();
      const visible = this.pass.profile()?.is_public;
      untracked(() => {
        this.request++;
        this.pilots.set(null);
        this.peopleTab.set(null);
        if (id && visible) void this.loadPeople();
      });
    });
  }
  private async loadPeople() {
    const n = ++this.request;
    const result = await this.pass.call<{people: Pilot[]}>('ts_people');
    if (n !== this.request) return;
    if (result.ok && Array.isArray(result.people)) this.pilots.set(result.people);
    else if (this.pilots()) this.followError.set('No se pudo actualizar la lista.');
  }
  protected openPeople(tab: 'followers' | 'following' | 'all') {
    this.searchPilot.set('');
    this.followError.set('');
    this.peopleTab.update(t => t === tab ? null : tab);
    if (this.peopleTab()) void this.loadPeople();
  }
  protected async follow(p: Pilot) {
    if (this.followBusy()) return;
    this.followBusy.set(true);
    this.followError.set('');
    const result = await this.pass.call('ts_follow', {p_alias:p.alias, p_follow:!p.following});
    if (result.ok) await this.loadPeople();
    else this.followError.set(result.error);
    this.followBusy.set(false);
  }
  protected readonly editing = signal(false);
  protected readonly themes = [
    { key: 'night', label: 'Medianoche' },
    { key: 'sunset', label: 'Atardecer' },
    { key: 'jade', label: 'Jade' },
  ];
  protected readonly bonus = computed(() => {
    const owned = new Set((this.pass.profile()?.inventory.frames ?? []).map(f => bannerForFrame(f.level, Number(f.key.split(':')[0]))?.key));
    const choices = new Map<string, { key: string; label: string; level: number; owned: boolean }>();
    for (const l of this.pass.profile()?.track ?? []) {
      if (l.free?.type !== 'marco' && l.premium?.type !== 'marco') continue;
      const theme = bannerForFrame(l.level, this.pass.season()?.id);
      if (!theme) continue;
      if (!choices.has(theme.key)) choices.set(theme.key, { ...theme, level: l.level, owned: owned.has(theme.key) });
    }
    for (const f of this.pass.profile()?.inventory.frames ?? []) {
      const theme = bannerForFrame(f.level, Number(f.key.split(':')[0]));
      if (!theme) continue;
      if (!choices.has(theme.key)) choices.set(theme.key, { ...theme, level: f.level, owned: true });
    }
    const moon = this.pass.profile()?.inventory.frames.some(f => f.key === '1:6:free') ?? false;
    if (moon || (this.pass.season()?.id === 1 && this.pass.profile()?.track.some(l => l.level === 6 && l.free?.type === 'marco'))) {
      choices.set('luna-t1', {key:'luna-t1',label:'Puerto de Luna',level:6,owned:moon});
    }
    const m3 = this.pass.profile()?.inventory.frames.some(f => f.key === '1:16:free') ?? false;
    if (m3 || (this.pass.season()?.id === 1 && this.pass.profile()?.track.some(l => l.level === 16 && l.free?.type === 'marco'))) {
      choices.set('m3-t1', {key:'m3-t1',label:'BMW M3 CS Touring',level:16,owned:m3});
    }
    const christmas = this.pass.profile()?.inventory.banners?.includes('1:4:free') ?? false;
    if (christmas || this.pass.profile()?.track.some(l => l.level === 4 && l.free?.type === 'banner')) {
      choices.set('navidad-t1', {key:'navidad-t1',label:'Un Minecraft navideño',level:4,owned:christmas});
    }
    return [...choices.values()].sort((a,b)=>a.level-b.level);
  });
  protected toggleEdit() {
    this.editing.update(value => !value);
    this.picking.set(false);
    this.file.set(null);
    this.msg.set(null);
  }

  protected readonly rank = computed(() => this.pass.ranking().findIndex(r => r.is_me) + 1);
  protected readonly cover = computed(() => this.carPhotos().find(ph => 'car:' + ph.src === this.pass.banner()));
  protected readonly theme = computed(() => this.cover() ? 'car' : [...this.themes, ...this.bonus().filter(t => t.owned)].find(t => t.key === this.pass.banner())?.key ?? 'night');
  protected readonly kindLabel = KIND_LABEL;
  protected readonly supporterColor = SUPPORTER_COLOR;
  protected readonly p = this.pass.profile;
  protected readonly msg = signal<{ ok: boolean; text: string } | null>(null);
  protected readonly busy = signal(false);
  protected readonly picking = signal(false);
  protected readonly file = signal<File | null>(null);

  /** Fotos de mis coches para elegir como foto de perfil. */
  protected readonly carPhotos = computed(() => this.pass.myCars().flatMap((c) => c.photos).slice(0, 12));
  protected readonly parts = parts;
  protected readonly tiers = computed(()=>unlocked(this.p()?.supporter.rank));
  protected readonly look = computed(()=>appearance(this.p()?.supporter.rank,this.pass.looks()));
  protected async equip(part:Part, rank:string) {
    if (rank && !this.tiers().some(t=>t.rank===rank)) return;
    this.busy.set(true);
    const ok = await this.pass.saveLooks({...this.pass.looks(),[part]:rank});
    this.msg.set({ok,text:ok?'Diseño actualizado.':'No se pudo guardar el diseño.'});
    this.busy.set(false);
  }

  protected async chooseBanner(key: string) {
    this.busy.set(true);
    let ok = await this.pass.setBanner(key);
    if (ok && this.look().cover) ok = await this.pass.saveLooks({...this.pass.looks(),cover:''});
    this.msg.set({ ok, text: ok ? 'Banner actualizado.' : 'No se pudo guardar el banner. Vuelve a intentarlo.' });
    this.busy.set(false);
  }

  protected day(iso: string) {
    return dayFmt.format(new Date(iso.length === 10 ? `${iso}T12:00:00` : iso));
  }

  protected thumb(ph: CarPhoto) {
    return this.pass.photoUrl(ph.src, 640);
  }

  private async save(changes: Parameters<PassService['setProfile']>[0], ok: string) {
    this.busy.set(true);
    try {
      let error = await this.pass.setProfile(changes);
      if (!error && 'frame' in changes && this.look().ring && !(await this.pass.saveLooks({...this.pass.looks(),ring:''}))) {
        error = 'Desactiva el marco de colaborador para ver este cambio.';
      }
      this.msg.set(error ? { ok: false, text: error } : { ok: true, text: ok });
      if (!error) this.picking.set(false);
    } catch {
      this.msg.set({ ok: false, text: "No se pudo actualizar el perfil. Inténtalo de nuevo." });
    } finally {
      this.busy.set(false);
    }
  }

  protected useCarPhoto(ph: CarPhoto) {
    void this.save({ avatar: { src: ph.src, w: ph.w, h: ph.h, color: ph.color } }, 'Foto de perfil cambiada.');
  }

  protected resetAvatar() {
    void this.save({ avatar: null }, 'Vuelves a tener la foto de tu coche.');
  }

  protected onFile(e: Event) {
    const f = (e.target as HTMLInputElement).files?.[0];
    (e.target as HTMLInputElement).value = '';
    if (f) this.file.set(f);
  }

  protected async onProcessed(ph: ProcessedPhoto) {
    this.busy.set(true);
    try {
      const r = await this.pass.uploadPhoto({ 640: ph[640], 1400: ph[1400] }, 'garage');
      if (!r.src) {
        this.msg.set({ ok: false, text: r.error ?? 'No se ha podido subir la foto.' });
        return;
      }
      this.file.set(null);
      await this.save({ avatar: { src: r.src, w: ph.w, h: ph.h, color: ph.color } }, 'Foto de perfil cambiada.');
    } finally {
      this.busy.set(false);
    }
  }

  protected isDriving(t: string) {
    return /^(novat[oa]|copiloto|principiante|aprendiz|intermedi[oa]|avanzad[oa]|experto|profesional|piloto|maestro|as de temporada|nivel de pilotaje)\b/i.test(t.trim());
  }
  protected readonly equipped = computed(() => {
    const me = this.p();
    if (!me) return [];
    const owned = me.inventory.titles;
    const valid: string[] = [];
    const saved = this.pass.titles() ?? (me.title ? [me.title] : []);
    const initial = me.title === 'Fundador' && !saved.includes(me.title) ? [me.title, ...saved] : saved;
    for (const t of initial) {
      if (!owned.includes(t) || valid.includes(t) || (this.isDriving(t) && valid.some(v => this.isDriving(v)))) continue;
      valid.push(t);
    }
    return valid.slice(0,5);
  });
  protected async toggleTitle(t: string) {
    const old = this.equipped();
    const next = [...old];
    const index = old.indexOf(t);
    const driving = this.isDriving(t) ? old.findIndex(v => this.isDriving(v)) : -1;
    if (index >= 0) next.splice(index, 1);
    else if (driving >= 0) next[driving] = t;
    else if (old.length < 5) next.push(t);
    else return this.msg.set({ok:false, text:'Quita un título antes de añadir otro.'});
    this.busy.set(true);
    const ok = await this.pass.saveTitles(next);
    this.busy.set(false);
    this.msg.set({ok, text: ok ? 'Títulos actualizados.' : 'No se pudieron guardar todos los cambios.'});
  }




  protected setFrame(key: string | null) {
    void this.save({ frame: key }, key ? 'Marco puesto.' : 'Marco quitado.');
  }
}
