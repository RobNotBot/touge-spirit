import { ChangeDetectionStrategy, Component, ElementRef, ViewEncapsulation, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { KIND_LABEL } from '../../pass.config';
import type { PassRoute, RoutePeople, RoutePerson, Spot } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { convoyColor } from '../../utils/spots';
import { Avatar } from '../avatar/avatar';
import { Icon } from '../icon/icon';

/** Convoyes cuando la actividad no tiene plazas (los arma el organizador a mano). */
const CONVOYS = ['1', '2', '3', '4', '5', '6', '7', '8'];
const dayFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
/** Tamaño de cada plaza en el mapa, en metros (largo × ancho de un coche aparcado). */
const SPOT_W = 4.4;
const SPOT_H = 2;
const PAD = 3;
const SCALE = 10; // unidades del SVG por metro

interface Msg { ok: boolean; text: string }
interface MapSpot extends Spot { x: number; y: number; who: RoutePerson | null }

/**
 * Ficha de una actividad: apuntarse (con qué coche, una nota y, si hay punto
 * de encuentro, la plaza en el mapa), quién va y los convoyes. Los
 * organizadores reparten plazas o convoyes y copian la lista para WhatsApp.
 */
@Component({
  selector: 'app-route-sheet',
  imports: [Icon, Avatar],
  templateUrl: './route-sheet.html',
  styleUrl: './route-sheet.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RouteSheet {
  readonly route = input<PassRoute | null>(null);
  readonly closed = output<void>();

  protected readonly pass = inject(PassService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly sanitizer = inject(DomSanitizer);

  protected readonly kindLabel = KIND_LABEL;
  protected readonly color = convoyColor;
  protected readonly spotW = SPOT_W * SCALE;
  protected readonly spotH = SPOT_H * SCALE;
  protected readonly data = signal<RoutePeople | null>(null);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly msg = signal<Msg | null>(null);
  /** Coche elegido: id de Mi garaje, 'otro' (escrito a mano) o '' (sin decir). */
  protected readonly carChoice = signal('');
  protected readonly carText = signal('');
  protected readonly note = signal('');
  /** Plaza elegida en el mapa ("1-99") o null. */
  protected readonly spotChoice = signal<string | null>(null);
  /** Plano de plazas (nuestro) o vista satélite de Google Maps (solo se carga si se pide). */
  protected readonly view = signal<'plano' | 'satelite'>('plano');

  protected readonly summary = computed(() => this.pass.signups().find((s) => s.id === this.route()?.id) ?? null);
  protected readonly day = computed(() => {
    const r = this.route();
    return r ? dayFmt.format(new Date(`${r.date}T12:00:00`)) : '';
  });
  protected readonly requiresCar = computed(() => this.route()?.kind === 'ruta');
  protected readonly myCars = computed(() => this.pass.myCars().filter((c) =>
    this.requiresCar() ? c.isPublished : c.status !== 'rechazado',
  ));
  protected readonly selectedCar = computed(() => this.myCars().find((c) => c.id === this.carChoice()));
  protected readonly pendingCar = computed(() => this.pass.myCars().some((c) => c.status === 'pendiente' && !c.isPublished));
  protected readonly layout = computed(() => this.data()?.layout ?? null);
  protected readonly isOrganizer = computed(() => !!this.data()?.organizer);
  /** Convoyes posibles: los del punto de encuentro o 1-8. */
  protected readonly convoys = computed(() => {
    const l = this.layout();
    return l ? [...new Set(l.spots.map((s) => s.convoy))].sort((a, b) => +a - +b) : CONVOYS;
  });
  /** Las plazas colocadas según sus coordenadas (norte arriba), con quién la tiene. */
  protected readonly map = computed(() => {
    const l = this.layout();
    if (!l?.spots.length) return null;
    const lat0 = l.spots.reduce((a, s) => a + s.lat, 0) / l.spots.length;
    const kx = Math.cos((lat0 * Math.PI) / 180) * 111_320;
    const ky = 110_540;
    const minLng = Math.min(...l.spots.map((s) => s.lng));
    const maxLat = Math.max(...l.spots.map((s) => s.lat));
    const byspot = new Map((this.data()?.people ?? []).filter((p) => p.spot).map((p) => [p.spot!, p]));
    const spots: MapSpot[] = l.spots.map((s) => ({
      ...s,
      x: ((s.lng - minLng) * kx + PAD) * SCALE,
      y: ((maxLat - s.lat) * ky + PAD) * SCALE,
      who: byspot.get(s.id) ?? null,
    }));
    const w = Math.max(...spots.map((s) => s.x)) + PAD * SCALE;
    const h = Math.max(...spots.map((s) => s.y)) + PAD * SCALE;
    return { spots, viewBox: `${-SPOT_W * SCALE / 2} ${-SPOT_H * SCALE} ${w + SPOT_W * SCALE} ${h + SPOT_H * SCALE * 2}` };
  });
  protected readonly chosen = computed(() => this.layout()?.spots.find((s) => s.id === this.spotChoice()) ?? null);
  /** Centro del punto de encuentro. */
  private readonly center = computed(() => {
    const spots = this.layout()?.spots ?? [];
    if (!spots.length) return null;
    return { lat: spots.reduce((a, s) => a + s.lat, 0) / spots.length, lng: spots.reduce((a, s) => a + s.lng, 0) / spots.length };
  });
  /** Punto que marca el satélite: la plaza elegida (o la mía) o el centro del parking. */
  protected readonly satPoint = computed(() => this.chosen() ?? this.center());
  /** Google Maps en satélite con un pin en ese punto (la URL se monta solo con números). */
  protected readonly satUrl = computed(() => {
    const p = this.satPoint();
    if (!p) return null;
    const q = `${Number(p.lat).toFixed(7)},${Number(p.lng).toFixed(7)}`;
    const z = this.chosen() ? 20 : 19;
    return this.sanitizer.bypassSecurityTrustResourceUrl(`https://maps.google.com/maps?q=${q}&t=k&z=${z}&hl=es&output=embed`);
  });
  /** Gente agrupada: un bloque por convoy con gente y, al final, quien aún no tiene convoy. */
  protected readonly groups = computed(() => {
    const people = this.data()?.people ?? [];
    const order = [...new Set([...this.convoys(), ...people.map((p) => p.convoy).filter((c): c is string => !!c)])];
    const groups = order.map((c) => ({ convoy: c as string | null, people: people.filter((p) => p.convoy === c) })).filter((g) => g.people.length);
    const loose = people.filter((p) => !p.convoy);
    if (loose.length) groups.push({ convoy: null, people: loose });
    return groups;
  });

  constructor() {
    effect(() => {
      const r = this.route();
      const d = this.dialog().nativeElement;
      untracked(() => {
        if (r) {
          if (!d.open) d.showModal();
          this.msg.set(null);
          void this.load(true);
        } else if (d.open) d.close();
      });
    });
  }

  private async load(resetForm = false) {
    const r = this.route();
    if (!r || !this.pass.userId()) {
      this.data.set(null);
      return;
    }
    this.loading.set(true);
    const [res] = await Promise.all([
      this.pass.routePeople(r.id),
      resetForm ? this.pass.refreshGarage().catch(() => undefined) : Promise.resolve(),
    ]);
    if (this.route()?.id !== r.id) return;
    this.loading.set(false);
    if (!res.ok) {
      this.data.set(null);
      this.msg.set({ ok: false, text: res.error });
      return;
    }
    this.data.set(res);
    if (resetForm) {
      const me = res.me;
      const cars = this.myCars();
      const saved = cars.find((c) => c.id === me?.car_id);
      this.carChoice.set(saved?.id ?? (!this.requiresCar() && me?.car_text ? 'otro' : cars.length === 1 ? cars[0].id : ''));
      this.carText.set(me?.car_text ?? '');
      this.note.set(me?.note ?? '');
      this.spotChoice.set(me?.spot ?? null);
    }
  }

  /** ¿Puedo elegir esta plaza? (libre o la mía; las de líder, solo organizadores). */
  protected canPick(s: MapSpot) {
    if (!this.data()?.open) return false;
    if (s.who && !s.who.is_me) return false;
    return !s.leader || this.isOrganizer() || !!s.who?.is_me;
  }

  protected pick(s: MapSpot) {
    if (!this.canPick(s)) return;
    this.spotChoice.set(this.spotChoice() === s.id && !s.who?.is_me ? null : s.id);
  }

  protected spotTitle(s: MapSpot) {
    const base = `Plaza ${s.plaza} · convoy ${s.convoy}${s.leader ? ' · líder' : ''}`;
    if (s.who) return `${base} · ${s.who.alias}${s.who.car ? ` (${s.who.car})` : ''}`;
    return s.leader && !this.isOrganizer() ? `${base} · la asigna un organizador` : `${base} · libre`;
  }

  protected short(alias: string) {
    return alias.length > 10 ? `${alias.slice(0, 9)}…` : alias;
  }

  protected openLink(p: { lat: number; lng: number }) {
    return `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
  }

  protected mapsLink(s: Spot) {
    return `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`;
  }

  protected plazaOf(spotId: string | null) {
    return this.layout()?.spots.find((s) => s.id === spotId) ?? null;
  }

  protected async signup() {
    const r = this.route();
    if (!r) return;
    if (this.requiresCar() && !this.selectedCar()) return;
    const car = !this.requiresCar() && this.carChoice() === 'otro'
      ? { id: null, text: this.carText().trim() || null }
      : { id: this.selectedCar()?.id ?? null, text: null };
    this.busy.set(true);
    const res = await this.pass.signupRoute(r.id, car, this.note().trim(), this.layout() ? (this.spotChoice() ?? '') : null);
    this.busy.set(false);
    const spot = this.chosen();
    this.msg.set(res.ok
      ? { ok: true, text: res.new
          ? spot ? `¡Apuntado! Tu plaza es la ${spot.plaza} (convoy ${spot.convoy}).` : '¡Apuntado! El organizador te dirá en qué convoy vas.'
          : 'Cambios guardados.' }
      : { ok: false, text: res.error });
    await this.load(!res.ok);
  }

  protected async unsignup() {
    const r = this.route();
    if (!r) return;
    this.busy.set(true);
    const res = await this.pass.unsignupRoute(r.id);
    this.busy.set(false);
    this.msg.set(res.ok ? { ok: true, text: 'Te has desapuntado.' } : { ok: false, text: res.error });
    if (res.ok) await this.load(true);
  }

  protected async setConvoy(p: RoutePerson, convoy: string | null, leader: boolean) {
    const r = this.route();
    if (!r) return;
    this.busy.set(true);
    const res = await this.pass.setConvoy(r.id, p.alias, convoy, leader && !!convoy);
    this.busy.set(false);
    if (!res.ok) this.msg.set({ ok: false, text: res.error });
    await Promise.all([this.load(), this.pass.refreshSignups()]);
  }

  protected onConvoy(p: RoutePerson, e: Event) {
    const v = (e.target as HTMLSelectElement).value || null;
    void this.setConvoy(p, v, v === p.convoy && p.leader);
  }

  protected async onSpot(p: RoutePerson, e: Event) {
    const r = this.route();
    if (!r) return;
    this.busy.set(true);
    const res = await this.pass.setSpot(r.id, p.alias, (e.target as HTMLSelectElement).value);
    this.busy.set(false);
    if (!res.ok) this.msg.set({ ok: false, text: res.error });
    await Promise.all([this.load(p.is_me), this.pass.refreshSignups()]);
  }

  /** Reparte a quien no tenga: en plazas libres (no de líder) o en convoyes de 5. */
  protected async autoFill() {
    const r = this.route();
    const d = this.data();
    if (!r || !d) return;
    this.busy.set(true);
    const l = this.layout();
    if (l) {
      const taken = new Set(d.people.map((p) => p.spot).filter(Boolean));
      const free = l.spots.filter((s) => !s.leader && !taken.has(s.id));
      for (const p of d.people.filter((x) => !x.spot)) {
        const s = free.shift();
        if (!s) break;
        await this.pass.setSpot(r.id, p.alias, s.id);
      }
    } else {
      const counts = new Map(CONVOYS.map((c) => [c, d.people.filter((p) => p.convoy === c).length]));
      for (const p of d.people.filter((x) => !x.convoy)) {
        const c = CONVOYS.find((k) => (counts.get(k) ?? 0) < 5);
        if (!c) break;
        counts.set(c, (counts.get(c) ?? 0) + 1);
        await this.pass.setConvoy(r.id, p.alias, c, false);
      }
    }
    this.busy.set(false);
    await Promise.all([this.load(), this.pass.refreshSignups()]);
  }

  /** Texto para pegar en el grupo de WhatsApp. */
  protected async copyForWhatsapp() {
    const r = this.route();
    if (!r) return;
    const lines = [`🏁 *${r.title.toUpperCase()}* · ${this.day()}`];
    if (this.layout()) lines.push(`📍 ${this.layout()!.name}`);
    lines.push('');
    for (const g of this.groups()) {
      lines.push(g.convoy ? `🚗 *Convoy ${g.convoy}*` : '⏳ *Sin convoy todavía*');
      for (const p of g.people) {
        const plaza = this.plazaOf(p.spot)?.plaza;
        lines.push(`${p.leader ? '⭐' : '•'} ${p.alias}${p.leader ? ' (líder)' : ''}${plaza ? ` · plaza ${plaza}` : ''}${p.car ? ` · ${p.car}` : ''}`);
      }
      lines.push('');
    }
    lines.push(`Apúntate y elige plaza en la web: ${location.origin}/#pase`);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      this.msg.set({ ok: true, text: 'Convoyes copiados: pégalos en el grupo.' });
    } catch {
      this.msg.set({ ok: false, text: 'No se ha podido copiar.' });
    }
  }

  protected val(e: Event) {
    return (e.target as HTMLInputElement).value;
  }

  protected close() {
    this.closed.emit();
  }
}
