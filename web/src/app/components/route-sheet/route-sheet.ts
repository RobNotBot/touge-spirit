import { ChangeDetectionStrategy, Component, ElementRef, ViewEncapsulation, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { KIND_LABEL } from '../../pass.config';
import type { PassRoute, RoutePeople, RoutePerson } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { convoyColor } from '../../utils/spots';
import { Avatar } from '../avatar/avatar';
import { Icon } from '../icon/icon';

/** Convoyes cuando la actividad no tiene plazas (los arma el organizador a mano). */
const CONVOYS = ['1', '2', '3', '4', '5', '6', '7', '8'];
const dayFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

interface Msg { ok: boolean; text: string }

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

  protected readonly kindLabel = KIND_LABEL;
  protected readonly color = convoyColor;
  protected readonly data = signal<RoutePeople | null>(null);
  protected readonly loading = signal(false);
  protected readonly busy = signal(false);
  protected readonly msg = signal<Msg | null>(null);
  /** Coche elegido: id de Mi garaje, 'otro' (escrito a mano) o '' (sin decir). */
  protected readonly carChoice = signal('');
  protected readonly carText = signal('');
  protected readonly note = signal('');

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
  /** Convoyes posibles: los del punto de encuentro o 1-8. */
  protected readonly convoys = computed(() => {
    const l = this.layout();
    return l ? [...new Set(l.spots.map((s) => s.convoy))].sort((a, b) => +a - +b) : CONVOYS;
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
    }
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
    const res = await this.pass.signupRoute(r.id, car, this.note().trim());
    this.busy.set(false);
    this.msg.set(res.ok
      ? { ok: true, text: res.new ? '¡Apuntado!' : 'Cambios guardados.' }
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

  /** Agrupa de cinco en cinco solo las actividades sin plazas. */
  protected async autoFill() {
    const r = this.route();
    const d = this.data();
    if (!r || !d || this.layout()) return;
    this.busy.set(true);
    const counts = new Map(CONVOYS.map((c) => [c, d.people.filter((p) => p.convoy === c).length]));
    for (const p of d.people.filter((x) => !x.convoy)) {
      const c = CONVOYS.find((k) => (counts.get(k) ?? 0) < 5);
      if (!c) break;
      counts.set(c, (counts.get(c) ?? 0) + 1);
      await this.pass.setConvoy(r.id, p.alias, c, false);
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
    lines.push(`Apúntate en la web: ${location.origin}/#pase`);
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
