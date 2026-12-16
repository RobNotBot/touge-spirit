import {
  Component,
  inject,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import { GarageService } from './services/garage.service';
import { Car, photoUrl } from './models';

import { computed } from '@angular/core';
import { PassService } from './services/pass.service';
import { edition } from './edition';

export const kits = [
  { name: 'De serie', acc: 0, speed: 0, grip: 0 },
  { name: 'Reprogramación Stage 1', acc: 6, speed: 4, grip: 0 },
  { name: 'Neumáticos deportivos', acc: 2, speed: 0, grip: 8 },
  { name: 'Cambio corto', acc: 10, speed: 0, grip: 0 },
  { name: 'Aerodinámica', acc: 0, speed: 7, grip: 3 },
];
export function deck(
  cars: Car[],
  parts: ReadonlyMap<string, number> = new Map(),
) {
  return cars
    .filter((c) => c.type === 'coche')
    .map((c) => {
      const kit = kits[parts.get(c.id) ?? 0] ?? kits[0];
      // Escalas ficticias de arcade. Nunca se escriben en la ficha del vehículo.
      const power = Math.min(1, Math.sqrt((c.cv || 100) / 500));
      const modern = Math.min(1, Math.max(0, ((c.year || 2000) - 1980) / 50));
      return {
        ...edition(c),
        id: c.id,
        publicCarId: c.publicCarId,
        owner: c.owner,
        name: c.brand + ' ' + c.model,
        cv: c.cv ?? 0,
        year: c.year ?? 0,
        image: c.photos.length
          ? photoUrl(c.photos[0], 640)
          : 'img/logo-mark-240.webp',
        kit,
        acc: Math.round(20 + 60 * power + 10 * modern) + kit.acc,
        speed: Math.round(25 + 65 * power) + kit.speed,
        grip: Math.round(48 + 32 * modern + 10 * power) + kit.grip,
      };
    });
}
type Card = ReturnType<typeof deck>[number];
function shuffle(list: Card[]) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
export const rules = [
  { title: 'Más potencia', score: (c: Card) => c.cv },
  { title: 'Aceleración', score: (c: Card) => c.acc },
  { title: 'Velocidad', score: (c: Card) => c.speed },
  { title: 'Agarre', score: (c: Card) => c.grip },
  { title: 'Más clásico', score: (c: Card) => (c.year ? -c.year : -9999) },
  { title: 'Más moderno', score: (c: Card) => c.year },
];
@Component({
  selector: 'app-cards',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './cards.html',
  styleUrl: './cards.css',
})
export class Cards {
  readonly garage = inject(GarageService);
  readonly pass = inject(PassService);
  readonly kits = kits;
  private readonly key =
    'touge.cards.v1' + (this.pass.userId() ? '.' + this.pass.userId() : '');
  private readonly parts = signal(new Map<string, number>());
  private readonly ids = signal<string[]>([]);
  readonly stock = computed(() => deck(this.garage.cars()));
  get all() {
    return this.stock();
  }
  readonly mine = computed(
    () =>
      new Set(
        this.pass
          .myCars()
          .filter((c) => c.isPublished && !c.isHidden)
          .map((c) => c.id),
      ),
  );
  readonly collection = computed(() => {
    const list = deck(this.garage.cars(), this.parts());
    const own = list.filter((c) => this.isMine(c));
    const byId = new Map(list.map((c) => [c.id, c]));
    const earned = this.ids()
      .map((id) => byId.get(id))
      .filter((c): c is Card => !!c && !this.isMine(c));
    return [...own, ...earned];
  });
  isMine(c: Card) {
    return !!c.publicCarId && this.mine().has(c.publicCarId);
  }
  selected = signal('');
  readonly current = computed(
    () =>
      this.collection().find((c) => c.id === this.selected()) ??
      this.collection()[0],
  );
  equip(i: number) {
    const c = this.current();
    if (!c || !kits[i] || this.mode() === 'game') return;
    this.parts.update((old) => new Map(old).set(c.id, i));
    try {
      localStorage.setItem(
        this.key + '.kits',
        JSON.stringify([...this.parts()]),
      );
    } catch {
      this.local = false;
    }
  }
  readonly mode = signal<'home' | 'game' | 'album' | 'end'>('home');
  hand: Card[] = [];
  opponents: Card[] = [];
  round = 0;
  wins = 0;
  losses = 0;
  rule = rules[0];
  result = '';
  prize?: Card;
  local = true;
  constructor() {
    let ids: string[] = [];
    try {
      const data: unknown = JSON.parse(localStorage.getItem(this.key) || '[]');
      if (Array.isArray(data))
        ids = [...new Set(data.filter((x) => typeof x === 'string'))];
      const saved: unknown = JSON.parse(
        localStorage.getItem(this.key + '.kits') || '[]',
      );
      if (Array.isArray(saved))
        this.parts.set(
          new Map(
            saved.filter(
              (x) =>
                Array.isArray(x) &&
                typeof x[0] === 'string' &&
                Number.isInteger(x[1]) &&
                kits[x[1]],
            ),
          ),
        );
    } catch {
      this.local = false;
    }
    const available = this.all.filter((c) => ids.includes(c.id)).length;
    const add = shuffle(
      this.all.filter((c) => !ids.includes(c.id) && !this.isMine(c)),
    ).slice(0, Math.max(0, 7 - available));
    this.save([...ids, ...add.map((c) => c.id)]);
  }
  save(ids: string[]) {
    this.ids.set(ids);
    try {
      localStorage.setItem(this.key, JSON.stringify(ids));
    } catch {
      this.local = false;
    }
  }
  start() {
    this.round = this.wins = this.losses = 0;
    this.prize = undefined;
    this.result = '';
    const first = this.current();
    if (!first || this.collection().length < 7 || this.all.length < 12) return;
    this.hand = [
      first,
      ...shuffle(this.collection().filter((c) => c.id !== first.id)).slice(
        0,
        6,
      ),
    ];
    this.opponents = shuffle(
      this.all.filter((c) => !this.hand.some((h) => h.id === c.id)),
    ).slice(0, 5);
    this.pickRule();
    this.mode.set('game');
  }
  stat(c: Card) {
    if (this.rule === rules[0]) return c.cv ? c.cv + ' CV' : 'Sin CV';
    if (this.rule === rules[4] || this.rule === rules[5])
      return c.year || 'Sin año';
    return this.rule.score(c) + ' pts';
  }
  pickRule() {
    this.rule = rules[Math.floor(Math.random() * rules.length)];
  }
  play(c: Card) {
    if (this.result || !this.hand.slice(0, 3).includes(c)) return;
    const diff =
      this.rule.score(c) - this.rule.score(this.opponents[this.round]);
    if (diff > 0) this.wins++;
    if (diff < 0) this.losses++;
    this.result =
      c.name +
      ' · ' +
      (diff > 0 ? 'Ganas la ronda' : diff < 0 ? 'Pierdes la ronda' : 'Empate');
    this.hand = this.hand.filter((x) => x !== c);
  }
  next() {
    if (!this.result) return;
    this.result = '';
    if (++this.round < 5) {
      this.pickRule();
      return;
    }
    if (this.wins > this.losses) {
      this.prize = shuffle(
        this.all.filter((c) => !this.collection().some((h) => h.id === c.id)),
      )[0];
      if (this.prize) this.save([this.prize.id, ...this.ids()]);
    }
    this.mode.set('end');
  }
}
