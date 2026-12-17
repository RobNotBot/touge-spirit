import { GarageAudio } from './garage-audio';
import { TableAudio } from './table-audio';
import { Circuit, plans, piece, venues, Venue } from './circuit';
import { CircuitBoard } from './circuit-board';
import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { GarageService } from './services/garage.service';
import { Car, photoUrl } from './models';

import { computed } from '@angular/core';
import { PassService } from './services/pass.service';
import { items, types, Wallet, finish, wear, fresh, today } from './season';
import { DomSanitizer } from '@angular/platform-browser';
import { recording, videos } from './recordings';
import { edition } from './edition';

import { kits, progression, stats, engineProfile } from './tuning';
import { sampleFor, sampleLabel, type Clip } from './engine-audio';

export function deck(cars: Car[], experience: ReadonlyMap<string, number> = new Map()) {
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
        recording: recording(c),
        video: videos[c.brand + ' ' + c.model],
        brand: c.brand,
        origin: c.origin,
        id: c.id,
        publicCarId: c.publicCarId,
        owner: c.owner,
        name: c.brand + ' ' + c.model,
        cv: c.cv ?? 0,
        year: c.year ?? 0,
        image: c.photos.length ? photoUrl(c.photos[0], 640) : 'img/logo-mark-240.webp',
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
  imports: [CircuitBoard],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './cards.html',
  styleUrl: './cards.css',
})
export class Cards {
  readonly wallet = signal(fresh());
  readonly items = items;
  readonly types = types;
  readonly tab = signal<'play' | 'pass' | 'shop'>('play');
  readonly notice = signal('');
  readonly today = today;
  readonly lineup = signal<string[]>([]);
  nameOf(id: string) {
    return this.collection().find((c) => c.id === id)?.name ?? 'No disponible';
  }
  unpin(id: string) {
    this.lineup.update((ids) => ids.filter((x) => x !== id));
    try {
      localStorage.setItem(this.key + '.lineup', JSON.stringify(this.lineup()));
    } catch {
      this.local = false;
    }
  }
  pin(id: string) {
    const c = this.collection().find((x) => x.id === id);
    if (c && !this.lineup().includes(id)) this.toggle(c);
  }
  toggle(c: Card) {
    this.lineup.update((ids) =>
      ids.includes(c.id) ? ids.filter((id) => id !== c.id) : ids.length < 7 ? [...ids, c.id] : ids,
    );
    try {
      localStorage.setItem(this.key + '.lineup', JSON.stringify(this.lineup()));
    } catch {
      this.local = false;
    }
  }
  async customize(item: (typeof items)[number]) {
    if (this.syncing() || this.failed()) return;
    const w = this.wallet();
    this.notice.set('');
    if (this.owner) {
      this.syncing.set(true);
      try {
        const r = await this.pass.call<{ wallet: Wallet }>('arcade_wear', {
          p_owner: this.owner,
          p_item: item.id,
          p_equip: w.gear[item.kind] !== item.id,
        });
        if (!r.ok || !r.wallet) {
          this.notice.set('No se pudo aplicar. Actualiza el saldo antes de reintentar.');
          return;
        }
        this.wallet.set(r.wallet);
      } finally {
        this.syncing.set(false);
      }
    } else this.saveWallet(wear(w, item));
    this.notice.set(
      item.name + (this.wallet().gear[item.kind] === item.id ? ' equipado' : ' retirado'),
    );
  }
  private saveWallet(w: Wallet) {
    this.wallet.set(w);
    try {
      localStorage.setItem(this.key + '.season1', JSON.stringify(w));
    } catch {
      this.local = false;
    }
  }
  energy = 3;
  die = 0;
  action = 0;
  previous?: Card;
  spent: number[] = [];
  readonly tactics = [
    {
      name: 'Reservar',
      cost: 0,
      text: 'Recupera 1 de energía al acabar el tramo.',
    },
    { name: 'Rebufo', cost: 1, text: 'Suma 6 puntos de rendimiento.' },
    {
      name: 'A todo gas',
      cost: 2,
      text: 'Suma 3 veces el resultado del dado.',
    },
    {
      name: 'Trazada interior',
      cost: 3,
      text: 'Compite por agarre en este tramo.',
    },
  ];
  choose(i: number) {
    if (this.result || this.spent.includes(i) || this.tactics[i].cost > this.energy) return;
    this.action = i;
  }
  get activeRule() {
    return this.action === 3 ? rules[3] : this.rule;
  }
  bonus(c: Card) {
    const combo =
      this.previous && this.previous.origin === c.origin && c.origin !== 'OTROS' ? 4 : 0;
    return combo + (this.action === 1 ? 6 : this.action === 2 ? 3 * this.die : 0);
  }
  private readonly sanitizer = inject(DomSanitizer, { optional: true });
  readonly videoId = signal('');
  readonly frame = computed(() => {
    const id = this.videoId();
    if (
      !/^[a-zA-Z0-9_-]{11}$/.test(id) ||
      (id !== this.current()?.video &&
        !(this.current()?.name === 'Hyundai i20 N' && id === 'Oxw6Up1vgNY'))
    )
      return null;
    return this.sanitizer?.bypassSecurityTrustResourceUrl(
      'https://www.youtube-nocookie.com/embed/' + id + '?rel=0',
    );
  });
  readonly garage = inject(GarageService);
  readonly pass = inject(PassService);
  readonly kits = kits;
  private player?: HTMLAudioElement;
  readonly sourceNote = signal('');
  readonly sampleLabel = sampleLabel;
  readonly playing = signal('');
  readonly soundError = signal(false);
  stop() {
    this.ownSource?.stop();
    this.ownSource = undefined;
    if (this.player) {
      this.player.pause();
      this.player.removeAttribute('src');
      this.player.load();
      this.player = undefined;
    }
    this.sourceNote.set('');
    this.videoId.set('');

    this.playing.set('');
  }
  async listen(c: Card, clip: Clip) {
    const token = c.id + ':' + clip;
    if (this.playing() === token) {
      this.stop();
      return;
    }
    this.stop();
    this.playing.set(token);
    this.soundError.set(false);
    try {
      const take = this.takes.get(c.id, clip);
      if (take) {
        const ctx = (this.personal ??= new AudioContext());
        await ctx.resume();
        if (this.playing() !== token) return;
        const node = (this.ownSource = ctx.createBufferSource());
        const b = ctx.createBuffer(1, take.length, GarageAudio.rate);
        b.getChannelData(0).set(take);
        node.buffer = b;
        node.connect(ctx.destination);
        node.onended = () => {
          node.disconnect();
          if (this.ownSource === node) {
            this.ownSource = undefined;
            this.stop();
          }
        };
        this.sourceNote.set(c.name + ' · Grabación propia');
        node.start();
        return;
      }
      const r = c.recording;
      const sample = sampleFor(c);
      const play = async (local: boolean) => {
        const player = (this.player = new Audio());
        player.volume = 0.55;
        const second = clip === 'pops';
        const start = local || !r ? (second ? 1.25 : 0) : r.at[second ? 1 : 0];
        const end = start + (local ? 1.25 : 4);
        const stop = () => {
          if (player === this.player) this.stop();
        };
        player.ontimeupdate = () => {
          if (player.currentTime >= end) stop();
        };
        player.onended = stop;
        player.onpause = () => {
          if (player.currentTime >= end - 0.05) stop();
        };
        const url =
          local || !r
            ? '/sfx/' + sample.id + '.mp3'
            : player.canPlayType('audio/ogg; codecs="opus"')
              ? r.path
              : r.path.replace('/commons/', '/commons/transcoded/') +
                '/' +
                r.path.split('/').pop() +
                '.mp3';
        player.src = url + '#t=' + start + ',' + end;
        this.sourceNote.set(
          local || !r ? sampleLabel(c) : r.name + ' · ' + r.author + ' · Wikimedia Commons',
        );
        await player.play();
        player.onerror = () => {
          if (this.player === player) {
            stop();
            this.soundError.set(true);
          }
        };
      };
      if (r) {
        try {
          await play(false);
          return;
        } catch {
          if (this.playing() !== token) return;
        }
      }
      await play(true);
    } catch {
      if (this.playing() === token) {
        this.stop();
        this.soundError.set(true);
      }
    }
  }
  stopAndShow(id: string) {
    this.stop();
    this.videoId.set(id);
  }
  select(id: string) {
    this.stop();
    this.selected.set(id);
  }
  ngOnDestroy() {
    this.takes.close();
    void this.personal?.close();
    this.stop();
    this.mixer?.close();
    this.mixer = undefined;
  }
  private readonly owner = this.pass.radioClient?.() ? this.pass.userId() : null;
  readonly cloud = !!this.owner;
  private readonly key = 'touge.cards.v1' + (this.pass.userId() ? '.' + this.pass.userId() : '');
  readonly takes = new GarageAudio(this.key);
  private personal?: AudioContext;
  private ownSource?: AudioBufferSourceNode;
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
  readonly levels = ['Común', 'Rara', 'Épica', 'Legendaria'];
  readonly minimum = [0, 9, 13, 19];
  readonly grade = signal(-1);
  readonly goal = signal('');
  readonly missing = computed(() => {
    const owned = new Set(this.collection().map((c) => c.id));
    return this.all
      .filter((c) => !owned.has(c.id))
      .sort((a, b) => a.tier - b.tier || a.name.localeCompare(b.name));
  });
  readonly pool = computed(() => {
    const locked = this.missing(),
      count = this.collection().length;
    const available = locked.filter((c) => this.minimum[c.tier] <= count);
    // Los catálogos pequeños también deben poder completarse.
    return available.length ? available : locked.filter((c) => c.tier === locked[0]?.tier);
  });
  readonly target = computed(() => this.pool().find((c) => c.id === this.goal()));
  readonly visibleOwned = computed(() =>
    this.collection().filter((c) => this.grade() < 0 || c.tier === this.grade()),
  );
  readonly visibleLocked = computed(() =>
    this.missing().filter((c) => this.grade() < 0 || c.tier === this.grade()),
  );
  aim(c: Card) {
    if (!this.pool().includes(c) || this.mode() === 'game') return;
    this.goal.set(this.target()?.id === c.id ? '' : c.id);
    try {
      localStorage.setItem(this.key + '.goal', this.goal());
    } catch {
      this.local = false;
    }
  }
  selected = signal('');
  readonly current = computed(
    () => this.collection().find((c) => c.id === this.selected()) ?? this.collection()[0],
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
      this.goal.set(localStorage.getItem(this.key + '.goal') || '');
      const picks = JSON.parse(localStorage.getItem(this.key + '.lineup') || '[]');
      if (Array.isArray(picks))
        this.lineup.set(
          [...new Set<string>(picks.filter((id) => typeof id === 'string'))].slice(0, 7),
        );
      if (!this.owner) {
        const w = JSON.parse(localStorage.getItem(this.key + '.season1') || 'null');
        if (w && Array.isArray(w.owned) && w.gear && Number.isInteger(w.coins)) this.wallet.set(w);
      }
    } catch {
      this.local = false;
    }
    try {
      const data: unknown = JSON.parse(localStorage.getItem(this.key) || '[]');
      if (Array.isArray(data)) ids = [...new Set(data.filter((x) => typeof x === 'string'))];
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
          JSON.parse(localStorage.getItem(this.key + '.pending') || 'null') ?? undefined;
    } catch {
      this.local = false;
    }
    const available = this.all.filter((c) => ids.includes(c.id)).length;
    const add = shuffle(this.all.filter((c) => !ids.includes(c.id) && !this.isMine(c)))
      .sort((a, b) => a.tier - b.tier)
      .slice(0, Math.max(0, 7 - available));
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
        wallet: Wallet;
      }>('arcade_progress', {
        p_owner: this.owner,
        p_seed: this.ids(),
        p_match: job?.match ?? null,
        p_played: job?.played ?? [],
        p_prize: job?.prize ?? null,
      });
      if (!data.ok || !Array.isArray(data.ids)) throw Error('Arcade');
      if (data.wallet) this.wallet.set(data.wallet);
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
            c.name + ' · ' + c.xp + '/15 XP' + (unlocked.length ? ' · ' + unlocked.join(' + ') : '')
          );
        }),
    );
    try {
      localStorage.setItem(this.key + '.xp', JSON.stringify(Object.fromEntries(values)));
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
  readonly plans = plans;
  readonly venues = venues;
  location: Venue = venues[0];
  plan = 0;
  profile(c: Card) {
    const p = piece(c);
    return p.cost + ' ⛽ · ' + p.atk + '/' + p.hp + ' · ' + p.info;
  }
  board?: Circuit;
  mixer?: TableAudio;
  recap = '';
  launch() {
    if (
      this.mode() === 'game' ||
      this.collection().length < 7 ||
      this.all.length < 12 ||
      this.failed() ||
      this.syncing()
    )
      return;
    this.start();
    this.board = new Circuit(
      this.hand.slice(0, 5),
      this.opponents,
      this.plan,
      this.location.runs <= this.wallet().runs ? this.location : venues[0],
    );
    this.mixer = new TableAudio(this.takes);
    this.mixer.unlock();
    this.mixer.preload([
      ...this.board.me.pool,
      ...this.board.me.hand,
      ...this.board.ai.pool,
      ...this.board.ai.hand,
    ]);
    this.focusGame();
  }
  openAlbum() {
    this.tab.set('play');
    this.mode.set(this.mode() === 'album' ? 'home' : 'album');
    if (this.mode() === 'album')
      requestAnimationFrame(() =>
        document.getElementById('arena-album')?.scrollIntoView({ block: 'start' }),
      );
    else this.focusGame();
  }
  focusWorkshopCard() {
    requestAnimationFrame(() =>
      document.querySelector('.arena .workshop')?.scrollIntoView({ block: 'start' }),
    );
  }
  focusGame() {
    if (typeof document !== 'undefined')
      requestAnimationFrame(() =>
        document.querySelector('app-cards')?.scrollIntoView({ block: 'start' }),
      );
  }
  quit() {
    this.mixer?.close();
    this.mixer = undefined;
    this.board = undefined;
    this.mode.set('home');
    this.focusGame();
  }
  settle() {
    const b = this.board;
    if (!b || b.phase !== 'over' || this.mode() !== 'game') return;
    this.played = this.hand.slice(0, 5).map((c) => c.id);
    this.mixer?.close();
    this.mixer = undefined;
    this.wins = b.me.life;
    this.losses = b.ai.life;
    this.recap = 'Vida final · Vuelta ' + b.turn;
    this.board = undefined;
    this.reward();
    this.focusGame();
  }
  start() {
    this.recap = 'Tramos';
    if (this.syncing() || this.failed() || this.mode() === 'game') return;
    this.energy = 3;
    this.spent = [];
    this.previous = undefined;
    this.notice.set('');
    this.played = [];
    this.gains.set([]);
    this.stop();
    this.round = this.wins = this.losses = 0;
    this.prize = undefined;
    this.result = '';
    const first = this.current();
    if (!first || this.collection().length < 7 || this.all.length < 12) return;
    const lineup = this.lineup()
      .map((id) => this.collection().find((c) => c.id === id))
      .filter((c): c is Card => !!c);
    const fixed = lineup.length === 7 || lineup.includes(first) ? lineup : [...lineup, first];
    this.hand = [...fixed, ...shuffle(this.collection().filter((c) => !fixed.includes(c)))].slice(
      0,
      7,
    );
    this.opponents = shuffle(this.all.filter((c) => !this.hand.some((h) => h.id === c.id))).slice(
      0,
      5,
    );
    this.pickRule();
    this.mode.set('game');
  }
  stat(c: Card) {
    const score = this.activeRule.score(c);
    return this.activeRule === rules[0] ? score + ' CV' : score + ' pts';
  }
  pickRule() {
    this.action = 0;
    this.die = 1 + Math.floor(Math.random() * 6);
    this.rule = rules[1 + Math.floor(Math.random() * 3)];
  }
  play(c: Card) {
    this.stop();
    if (this.result || !this.hand.slice(0, 3).includes(c)) return;
    this.played.push(c.id);
    const score = this.activeRule.score(c) + this.bonus(c);
    const rival = this.activeRule.score(this.opponents[this.round]);
    const diff = score - rival;
    this.energy = Math.min(
      5,
      this.energy - this.tactics[this.action].cost + (this.action === 0 ? 1 : 0),
    );
    if (this.action) this.spent.push(this.action);
    this.previous = c;
    if (diff > 0) this.wins++;
    if (diff < 0) this.losses++;
    this.result =
      c.name +
      ' · ' +
      score +
      ' contra ' +
      rival +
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
    this.reward();
  }
  private reward() {
    if (this.wins > this.losses) {
      this.prize = this.target() ?? shuffle(this.pool())[0];
    }
    if (this.owner) {
      this.pending = {
        match: crypto.randomUUID(),
        played: this.played,
        prize: this.prize?.id ?? null,
      };
      try {
        localStorage.setItem(this.key + '.pending', JSON.stringify(this.pending));
      } catch {
        this.local = false;
      }
      void this.sync();
    } else {
      this.saveWallet(finish(this.wallet()));
      const values = new Map(this.experience());
      for (const id of this.played) values.set(id, Math.min(15, (values.get(id) ?? 0) + 1));
      this.apply(this.prize ? [this.prize.id, ...this.ids()] : this.ids(), values, this.played);
    }
    this.mode.set('end');
  }
}
