import { ChangeDetectionStrategy, Component, ElementRef, ViewEncapsulation, computed, effect, inject, input, output, signal, untracked, viewChild } from '@angular/core';
import { KIND_LABEL } from '../../pass.config';
import type { PassRoute, RoutePeople, RoutePerson } from '../../services/pass-api';
import { PassService } from '../../services/pass.service';
import { convoyColor } from '../../utils/spots';
import { Avatar } from '../avatar/avatar';
import { Icon } from '../icon/icon';
import { ParkingPlanner } from '../parking-planner/parking-planner';
import { AccountGarageService } from '../../services/account-garage.service';
import { GarageService } from '../../services/garage.service';
import { fold } from '../../models';

interface Driver extends RoutePerson { manual?: boolean }
interface Board {
  guests: Driver[];
  rows: number;
  paces: Record<string, string>;
  order: Record<string, string[]>;
}
const emptyBoard = (): Board => ({ guests: [], rows: 4, order: {}, paces: {} });
const keyOf = (p: Driver) => (p.manual ? 'guest:' : 'member:') + p.alias;
const dayFmt = new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });

interface Msg { ok: boolean; text: string }

@Component({
  selector: 'app-route-sheet',
  imports: [Icon, Avatar, ParkingPlanner],
  templateUrl: './route-sheet.html',
  styleUrl: './route-sheet.css',
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RouteSheet {
  readonly route = input<PassRoute | null>(null);
  readonly adminView = input(false);
  readonly closed = output<void>();
  readonly loginRequested = output<string>();

  protected readonly pass = inject(PassService);
  protected readonly account = inject(AccountGarageService);
  private readonly garage = inject(GarageService);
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

  protected readonly day = computed(() => {
    const r = this.route();
    return r ? dayFmt.format(new Date(`${r.date}T12:00:00`)) : '';
  });
  protected readonly requiresCar = computed(() => this.route()?.kind === 'ruta');
  protected readonly myCars = computed(() => this.pass.myCars().filter((c) =>
    this.requiresCar() ? c.isPublished && !c.isHidden : c.status !== 'rechazado',
  ));
  protected readonly selectedCar = computed(() => this.myCars().find((c) => c.id === this.carChoice()));
  protected readonly claimOpen = signal(false);
  protected readonly claimQuery = signal('');
  protected readonly claimMatches = computed(() => {
    const query = fold(this.claimQuery().trim());
    if (query.length < 2) return [];
    return this.garage.staticCars().filter(c => !this.account.isClaimed(c.id) && !this.pass.myCars().some(mc => mc.claimCarId === c.id)
      && fold([c.brand, c.model, c.owner, c.alias].join(' ')).includes(query)).slice(0, 12);
  });
  protected readonly pendingCar = computed(() => this.pass.myCars().some((c) => c.status === 'pendiente' && !c.isPublished));
  protected readonly parking = 'https://maps.app.goo.gl/RzCDmdw4m8aR1Ajb8';
  protected readonly board = signal<Board>(emptyBoard());
  protected readonly parkingMode = signal(true);
  protected readonly selected = signal<Driver | null>(null);
  protected readonly target = signal<string | null>(null);
  protected readonly feedback = signal('');
  protected readonly keyOf = keyOf;
  protected readonly boardVisible = computed(() =>
    this.adminView() && this.pass.isAdmin() && !!this.data()?.organizer);
  protected readonly managing = computed(() => this.boardVisible() && !!this.data()?.open);
  protected readonly drivers = computed<Driver[]>(() => {
    const people = this.data()?.people ?? [];
    if (!this.boardVisible()) return people;
    const members = new Set(people.map(p => p.alias.toLowerCase()));
    const leaders = new Set(people.filter(p => p.leader).map(p => p.convoy));
    const guests = this.board().guests.filter(g => !members.has(g.alias.toLowerCase()))
      .map(g => ({ ...g, leader: g.leader && !leaders.has(g.convoy) }));
    return [...people, ...guests];
  });
  protected readonly rowCount = computed(() =>
    Math.max(this.board().rows, ...this.drivers().map(p => Number(p.convoy) || 0)));
  protected readonly groups = computed(() => {
    const rows: (string | null)[] = Array.from({ length: this.rowCount() }, (_, i) => String(i + 1));
    if (this.managing()) rows.unshift(null);
    else rows.push(null);
    return rows.map(convoy => {
      const order = this.board().order[convoy ?? '0'] ?? [];
      const rank = (p: Driver) => {
        const index = order.indexOf(keyOf(p));
        return index < 0 ? order.length : index;
      };
      const people = this.drivers().filter(p => p.convoy === convoy)
        .sort((a, b) => Number(b.leader) - Number(a.leader) || rank(a) - rank(b));
      const pace = convoy ? this.board().paces[convoy] ?? '' : '';
      return { convoy, people, pace };
    }).filter(row => this.managing() || row.people.length);
  });

  private boardKey() {
    return 'ts:convoys:' + this.pass.userId() + ':' + this.route()?.id;
  }

  private readBoard() {
    try {
      const raw = localStorage.getItem(this.boardKey());
      this.board.set(raw ? { ...emptyBoard(), ...JSON.parse(raw) } : emptyBoard());
    } catch {
      this.board.set(emptyBoard());
      this.feedback.set('No se pudo leer la lista de este navegador.');
    }
  }

  private saveBoard(changes: Partial<Board>) {
    const next = { ...this.board(), ...changes };
    try {
      localStorage.setItem(this.boardKey(), JSON.stringify(next));
      this.board.set(next);
      return true;
    } catch {
      this.feedback.set('No se pudo guardar en este navegador. Comprueba el almacenamiento.');
      return false;
    }
  }

  protected readonly paceOptions = ['Lento', 'Medio', 'Rápido'];

  protected setPace(convoy: string, event: Event) {
    const select = event.target as HTMLSelectElement;
    const paces = this.board().paces;
    this.feedback.set('');
    if (!this.managing() || !this.saveBoard({ paces: { ...paces, [convoy]: select.value } })) {
      select.value = paces[convoy] ?? '';
    }
  }

  protected addRow() {
    if (this.rowCount() < 20) this.saveBoard({ rows: this.rowCount() + 1 });
  }

  protected addGuest(event: Event) {
    event.preventDefault();
    if (!this.managing() || this.busy()) return;
    const form = event.target as HTMLFormElement;
    const fields = new FormData(form);
    const alias = String(fields.get('alias') ?? '').trim();
    const car = String(fields.get('car') ?? '').trim();
    if (!alias || !car) {
      this.feedback.set('Escribe el nombre y el coche.');
      return;
    }
    if (this.drivers().some(p => p.alias.toLowerCase() === alias.toLowerCase())) {
      this.feedback.set('Ese nombre ya aparece en la lista. Usa un apodo distinto si son dos personas.');
      return;
    }
    const guest: Driver = { alias, car, manual: true, leader: false, convoy: null,
      avatar: null, frame: null, title: null, spot: null, checked: false, is_me: false, note: null };
    if (this.saveBoard({ guests: [...this.board().guests, guest] })) {
      form.reset();
      this.selected.set(guest);
      this.feedback.set('');
    }
  }

  protected removeGuest(p: Driver) {
    if (!this.managing() || !p.manual || !confirm('¿Quitar a ' + p.alias + ' de esta ruta?')) return;
    if (this.saveBoard({ guests: this.board().guests.filter(g => g.alias !== p.alias) })) {
      this.selected.set(null);
      this.feedback.set('');
    }
  }

  protected select(p: Driver) {
    this.feedback.set('');
    this.selected.set(this.selected()?.alias === p.alias ? null : p);
  }

  protected drag(event: DragEvent, p: Driver) {
    if (!this.managing() || this.busy()) return;
    event.dataTransfer?.setData('text/plain', p.alias);
    this.selected.set(p);
  }

  protected drop(event: DragEvent, convoy: string | null) {
    event.preventDefault();
    this.target.set(null);
    if (this.selected()?.alias === event.dataTransfer?.getData('text/plain')) void this.move(convoy);
  }

  protected async move(convoy: string | null) {
    const p = this.selected();
    if (p && p.convoy !== convoy) await this.assign(p, convoy, false);
    this.selected.set(null);
  }

  protected reorder(people: Driver[], index: number, step: number) {
    const other = index + step;
    if (!people[other] || people[other].leader || people[index].leader) return;
    const keys = people.map(keyOf);
    [keys[index], keys[other]] = [keys[other], keys[index]];
    const row = people[index].convoy ?? '0';
    this.saveBoard({ order: { ...this.board().order, [row]: keys } });
  }

  protected async assign(p: Driver, convoy: string | null, leader: boolean) {
    const route = this.route();
    if (!route || !this.managing() || this.busy()) return;
    this.feedback.set('');
    const previous = this.drivers().find(d => d.leader && d.convoy === convoy && d.alias !== p.alias);
    if (leader && previous && !confirm('¿Sustituir a ' + previous.alias + ' como líder?')) return;
    if (p.manual && leader && previous && !previous.manual) {
      this.feedback.set('Desmarca primero al líder de la web para elegir un líder manual.');
      return;
    }
    this.busy.set(true);
    try {
      if (!p.manual) {
        const result = await this.pass.setConvoy(route.id, p.alias, convoy, leader);
        if (!result.ok) {
          this.feedback.set(result.error);
          return;
        }
      }
      if (this.route()?.id !== route.id) return;
      if (p.manual || (leader && previous?.manual)) {
        const guests = this.board().guests.map(g => {
          if (p.manual && g.alias === p.alias) return { ...g, convoy, leader };
          return leader && g.convoy === convoy ? { ...g, leader: false } : g;
        });
        if (!this.saveBoard({ guests })) return;
      }
      this.selected.set(null);
      if (!p.manual) await Promise.all([this.load(), this.pass.refreshSignups()]);
    } finally {
      this.busy.set(false);
    }
  }

  protected async refresh() {
    this.selected.set(null);
    this.readBoard();
    await Promise.all([this.load(), this.pass.refreshSignups()]);
  }

  constructor() {
    effect(() => {
      const r = this.route();
      this.pass.userId();
      const d = this.dialog().nativeElement;
      untracked(() => {
        if (r) {
          if (!d.open) d.showModal();
          this.msg.set(null);
          this.data.set(null);
          this.feedback.set('');
          this.selected.set(null);
          this.board.set(emptyBoard());
          this.parkingMode.set(true);
          this.claimOpen.set(false); this.claimQuery.set('');
          void this.load(true);
        } else if (d.open) d.close();
      });
    });
  }

  private async load(resetForm = false) {
    const r = this.route();
    const user = this.pass.userId();
    if (!r || !user) {
      this.loading.set(false);
      this.data.set(null);
      return;
    }
    this.loading.set(true);
    const [res] = await Promise.all([
      this.pass.routePeople(r.id),
      resetForm && !this.adminView() ? this.pass.refreshGarage().catch(() => undefined) : Promise.resolve(),
    ]);
    if (this.route()?.id !== r.id || this.pass.userId() !== user) return;
    this.loading.set(false);
    if (!res.ok) {
      this.data.set(null);
      this.msg.set({ ok: false, text: res.error });
      return;
    }
    if (resetForm && this.adminView() && this.pass.isAdmin() && res.organizer) this.readBoard();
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

  protected requestLogin() {
    const r = this.route();
    if (r) this.loginRequested.emit(r.id);
  }

  protected async refreshCars() {
    await this.pass.refreshGarage();
    if (!this.selectedCar() && this.myCars().length === 1) this.carChoice.set(this.myCars()[0].id);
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

  /** Texto para pegar en el grupo de WhatsApp. */
  protected async copyForWhatsapp() {
    const r = this.route();
    if (!r) return;
    const lines = [`🏁 *${r.title.toUpperCase()}* · ${this.day()}`];
    if (this.requiresCar()) lines.push('📍 Aparcad por esta zona. Ghosty os indicará dónde colocar cada coche al llegar. ' + this.parking);
    lines.push('');
    for (const g of this.groups()) {
      if (!g.people.length) continue;
      const pace = g.pace ? ` · Ritmo ${g.pace.toLowerCase()}` : '';
      lines.push(g.convoy ? `🚗 *Convoy ${g.convoy}${pace}*` : '⏳ *Sin convoy todavía*');
      for (const p of g.people) {
        lines.push(`${p.leader ? '⭐' : '•'} ${p.alias}${p.leader ? ' (líder)' : ''}${p.car ? ` · ${p.car}` : ''}`);
      }
      lines.push('');
    }
    lines.push(`Apúntate en la web: ${location.origin}/#pase`);
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      this.feedback.set('Lista copiada para WhatsApp.');
    } catch {
      this.feedback.set('No se ha podido copiar.');
    }
  }

  protected val(e: Event) {
    return (e.target as HTMLInputElement).value;
  }

  protected close() {
    this.closed.emit();
  }
}
