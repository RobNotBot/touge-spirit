import { ChangeDetectionStrategy, Component, ElementRef, ViewEncapsulation, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { KIND_LABEL } from '../../pass.config';
import type { PassRoute, RoutePeople, RoutePerson } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { Avatar } from '../avatar/avatar';
import { Icon } from '../icon/icon';

const CONVOYS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];
const dayFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

interface Msg { ok: boolean; text: string }

/**
 * Ficha de una actividad: apuntarse (con qué coche y una nota), quién va y
 * los convoyes. Los organizadores reparten a la gente en convoyes y marcan
 * quién lidera cada uno; pueden copiar la lista para el grupo de WhatsApp.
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

  protected readonly convoys = CONVOYS;
  protected readonly kindLabel = KIND_LABEL;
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
  protected readonly myCars = computed(() => this.pass.myCars().filter((c) => c.status !== 'rechazado'));
  /** Gente agrupada: un bloque por convoy con gente y, al final, quien aún no tiene convoy. */
  protected readonly groups = computed(() => {
    const people = this.data()?.people ?? [];
    const groups = CONVOYS.map((c) => ({ convoy: c as string | null, people: people.filter((p) => p.convoy === c) })).filter((g) => g.people.length);
    const loose = people.filter((p) => !p.convoy);
    if (loose.length) groups.push({ convoy: null, people: loose });
    return groups;
  });
  protected readonly isOrganizer = computed(() => !!this.data()?.organizer);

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
    const res = await this.pass.routePeople(r.id);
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
      this.carChoice.set(me?.car_id ?? (me?.car_text ? 'otro' : cars.length === 1 ? cars[0].id : ''));
      this.carText.set(me?.car_text ?? '');
      this.note.set(me?.note ?? '');
    }
  }

  protected async signup() {
    const r = this.route();
    if (!r) return;
    const choice = this.carChoice();
    const car = choice === 'otro' ? { id: null, text: this.carText().trim() || null } : { id: choice || null, text: null };
    this.busy.set(true);
    const res = await this.pass.signupRoute(r.id, car, this.note().trim());
    this.busy.set(false);
    this.msg.set(res.ok
      ? { ok: true, text: res.new ? '¡Apuntado! El organizador te dirá en qué convoy vas.' : 'Cambios guardados.' }
      : { ok: false, text: res.error });
    if (res.ok) await this.load();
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

  /** Reparte en convoyes de N coches, por orden de inscripción, a quien aún no tenga. */
  protected async autoFill(size: number) {
    const r = this.route();
    const d = this.data();
    if (!r || !d) return;
    const counts = new Map(CONVOYS.map((c) => [c, d.people.filter((p) => p.convoy === c).length]));
    this.busy.set(true);
    for (const p of d.people.filter((x) => !x.convoy)) {
      const c = CONVOYS.find((k) => (counts.get(k) ?? 0) < size);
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
    const lines = [`🏁 *${r.title.toUpperCase()}* · ${this.day()}`, ''];
    for (const g of this.groups()) {
      lines.push(g.convoy ? `🚗 *Convoy ${g.convoy}*` : '⏳ *Sin convoy todavía*');
      for (const p of g.people) lines.push(`${p.leader ? '⭐' : '•'} ${p.alias}${p.leader ? ' (líder)' : ''}${p.car ? ` · ${p.car}` : ''}`);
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
