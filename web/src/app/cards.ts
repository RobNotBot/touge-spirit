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

import { kits, progression, stats, engineProfile } from './tuning';
import { EngineAudio, Clip } from './engine-audio';

export function deck(
  cars: Car[],
  experience: ReadonlyMap<string, number> = new Map(),
) {
  return cars
    .filter((c) => c.type === 'coche')
    .map((c) => {
      const engine = engineProfile(c);
      const xp = experience.get(c.id) ?? 0;
      const { installed, nextStep, steps } = progression(engine, c.cv ?? 0, xp);
      // Escalas ficticias de arcade. Nunca se escriben en la ficha del vehículo.
      const power = Math.min(1, Math.sqrt((c.cv || 100) / 500));
      const modern = Math.min(1, Math.max(0, ((c.year || 2000) - 1980) / 50));
      const base = {
        acc: Math.round(20 + 60 * power + 10 * modern),
        speed: Math.round(25 + 65 * power),
        grip: Math.round(48 + 32 * modern + 10 * power),
      };
      const kit = stats(installed, base);
      return {
        engine,
        installed,
        xp,
        nextStep,
        steps,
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
        acc: base.acc + kit.acc,
        speed: base.speed + kit.speed,
        grip: base.grip + kit.grip,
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
  private readonly audio = new EngineAudio();
  readonly playing = signal('');
  readonly soundError = signal(false);
  stop() {
    this.audio.stop();
    this.playing.set('');
  }
  async listen(c: Card, clip: Clip) {
    const token = c.id + ':' + clip;
    if (this.playing() === token) {
      this.stop();
      return;
    }
    this.playing.set(token);
    this.soundError.set(false);
    try {
      await this.audio.play(c, clip, () => this.playing.set(''));
    } catch {
      if (this.playing() === token) {
        this.stop();
        this.soundError.set(true);
      }
    }
  }
  select(id: string) {
    this.stop();
    this.selected.set(id);
  }
  ngOnDestroy() {
    this.audio.close();
  }
  private readonly owner = this.pass.radioClient?.()
    ? this.pass.userId()
    : null;
  readonly cloud = !!this.owner;
  private readonly key =
    'touge.cards.v1' + (this.pass.userId() ? '.' + this.pass.userId() : '');
  private readonly experience = signal(new Map<string, number>());
  readonly syncing = signal(false);
  readonly failed = signal(false);
  private played: string[] = [];
  private pending?: { match: string; played: string[]; prize: string | null };
  readonly gains = signal<string[]>([]);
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
    const list = deck(this.garage.cars(), this.experience());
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
      const saved = JSON.parse(localStorage.getItem(this.key + '.xp') || '{}');
      this.experience.set(
        new Map(
          Object.entries(saved).filter(
            (entry): entry is [string, number] =>
              typeof entry[1] === 'number' &&
              Number.isInteger(entry[1]) &&
              entry[1] >= 0 &&
              entry[1] <= 15,
          ),
        ),
      );
      if (this.owner)
        this.pending =
          JSON.parse(localStorage.getItem(this.key + '.pending') || 'null') ??
          undefined;
    } catch {
      this.local = false;
    }
    const available = this.all.filter((c) => ids.includes(c.id)).length;
    const add = shuffle(
      this.all.filter((c) => !ids.includes(c.id) && !this.isMine(c)),
    ).slice(0, Math.max(0, 7 - available));
    this.save([...ids, ...add.map((c) => c.id)]);
    if (this.owner) void this.sync();
  }
  async sync() {
    if (!this.owner || this.syncing()) return;
    this.syncing.set(true);
    this.failed.set(false);
    const job = this.pending;
    try {
      const data = await this.pass.call<{
        ids: string[];
        xp: Record<string, number>;
      }>('arcade_progress', {
        p_owner: this.owner,
        p_seed: this.ids(),
        p_match: job?.match ?? null,
        p_played: job?.played ?? [],
        p_prize: job?.prize ?? null,
      });
      if (!data.ok || !Array.isArray(data.ids)) throw Error('Arcade');
      this.pending = undefined;
      this.apply(data.ids, new Map(Object.entries(data.xp)), job?.played ?? []);
      try {
        localStorage.removeItem(this.key + '.pending');
      } catch {
        this.local = false;
      }
    } catch {
      this.failed.set(true);
    } finally {
      this.syncing.set(false);
    }
  }
  private apply(ids: string[], values: Map<string, number>, played: string[]) {
    const previous = this.experience();
    this.experience.set(values);
    this.save(ids);
    this.gains.set(
      this.collection()
        .filter((c) => played.includes(c.id))
        .map((c) => {
          const before = previous.get(c.id) ?? 0;
          const unlocked = c.steps
            .filter((step) => step.at > before && step.at <= c.xp)
            .flatMap((step) => step.items.map((i) => kits[i].name));
          return (
            c.name +
            ' · ' +
            c.xp +
            '/15 XP' +
            (unlocked.length ? ' · ' + unlocked.join(' + ') : '')
          );
        }),
    );
    try {
      localStorage.setItem(
        this.key + '.xp',
        JSON.stringify(Object.fromEntries(values)),
      );
    } catch {
      this.local = false;
    }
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
    if (this.syncing() || this.failed() || this.mode() === 'game') return;
    this.played = [];
    this.gains.set([]);
    this.stop();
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
    this.stop();
    if (this.result || !this.hand.slice(0, 3).includes(c)) return;
    this.played.push(c.id);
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
    this.stop();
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
    }
    if (this.owner) {
      this.pending = {
        match: crypto.randomUUID(),
        played: this.played,
        prize: this.prize?.id ?? null,
      };
      try {
        localStorage.setItem(
          this.key + '.pending',
          JSON.stringify(this.pending),
        );
      } catch {
        this.local = false;
      }
      void this.sync();
    } else {
      const values = new Map(this.experience());
      for (const id of this.played)
        values.set(id, Math.min(15, (values.get(id) ?? 0) + 1));
      this.apply(
        this.prize ? [this.prize.id, ...this.ids()] : this.ids(),
        values,
        this.played,
      );
    }
    this.mode.set('end');
  }
}
