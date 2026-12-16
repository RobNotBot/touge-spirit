import {
  Component,
  inject,
  signal,
  ChangeDetectionStrategy,
} from '@angular/core';
import { GarageService } from './services/garage.service';
import { Car, photoUrl } from './models';

const key = 'touge.cards.v1';
export function deck(cars: Car[]) {
  return cars
    .filter((c) => c.type === 'coche' && c.photos.length && c.cv && c.year)
    .map((c) => {
      // La edición depende del identificador, no del orden de llegada de las fichas.
      const roll =
        Array.from(c.id).reduce(
          (n, s) => (Math.imul(n, 31) + s.charCodeAt(0)) >>> 0,
          7,
        ) % 100;
      const tier = roll < 5 ? 3 : roll < 20 ? 2 : roll < 50 ? 1 : 0;
      return {
        id: c.id,
        name: c.brand + ' ' + c.model,
        cv: c.cv!,
        year: c.year!,
        image: photoUrl(c.photos[0], 640),
        tier,
        rarity: ['Común', 'Rara', 'Épica', 'Legendaria'][tier],
        color: ['#c9d2e3', '#71caff', '#d197ff', '#ffd26a'][tier],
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
  { title: 'Más clásico', score: (c: Card) => -c.year },
  { title: 'Más moderno', score: (c: Card) => c.year },
];
@Component({
  selector: 'app-cards',
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './cards.html',
  styleUrl: './cards.css',
})
export class Cards {
  readonly all = deck(inject(GarageService).staticCars());
  readonly collection = signal<Card[]>([]);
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
    let owned: Card[] = [];
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(ids))
        owned = this.all.filter((c) => ids.includes(c.id));
    } catch {
      this.local = false;
    }
    const missing = shuffle(this.all.filter((c) => !owned.includes(c)));
    this.save([...owned, ...missing.slice(0, Math.max(0, 7 - owned.length))]);
  }
  save(cards: Card[]) {
    this.collection.set(cards);
    try {
      localStorage.setItem(key, JSON.stringify(cards.map((c) => c.id)));
    } catch {
      this.local = false;
    }
  }
  start() {
    this.round = this.wins = this.losses = 0;
    this.prize = undefined;
    this.result = '';
    this.hand = shuffle(this.collection()).slice(0, 7);
    this.opponents = shuffle(
      this.all.filter((c) => !this.hand.includes(c)),
    ).slice(0, 5);
    this.pickRule();
    this.mode.set('game');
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
        this.all.filter((c) => !this.collection().includes(c)),
      )[0];
      if (this.prize) this.save([this.prize, ...this.collection()]);
    }
    this.mode.set('end');
  }
}
