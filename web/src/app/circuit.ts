import type { engineProfile } from './tuning';
export interface Racer {
  tier?: number;
  rarity?: string;
  video?: string;
  engine?: ReturnType<typeof engineProfile>;
  cv?: number;
  installed?: number[];
  recording?: { name: string };
  id: string;
  name: string;
  image: string;
  acc: number;
  grip: number;
  speed: number;
  origin: string;
  color: string;
}
const plays = {
  boost: {
    name: 'Sobrealimentación',
    cost: 1,
    info: '+3 de ataque este turno.',
  },
  guard: {
    name: 'Barrera de aire',
    cost: 1,
    info: '+3 de resistencia permanente.',
  },
  cancel: {
    name: 'Bandera amarilla',
    cost: 2,
    info: 'Anula el próximo ataque rival.',
  },
  tow: { name: 'Grúa', cost: 2, info: 'Recupera el último coche descartado.' },
  draft: { name: 'Telemetría', cost: 1, info: 'Roba dos cartas.' },
  brake: {
    name: 'Frenada tardía',
    cost: 2,
    info: 'Inmoviliza un rival en su próximo turno.',
  },
};
type Action = keyof typeof plays;
export type Piece = ReturnType<typeof piece>;
export function piece(racer?: Racer, action?: Action, place?: Venue) {
  const move = action ? plays[action] : null;
  const atk = racer ? Math.max(1, Math.floor((racer.speed + racer.acc) / 32)) : 0;
  const hp = racer ? Math.max(2, Math.floor(racer.grip / 16)) : 0;
  const trait = !racer
    ? ''
    : racer.acc >= 80
      ? 'Salida rápida'
      : racer.grip >= 78
        ? 'Guardia'
        : racer.speed >= 72
          ? 'Arrastre'
          : 'Relevo';
  const name = racer?.name.toLowerCase() || '';
  const special = /hyundai i20 n/.test(name)
    ? 'Overboost'
    : /mazda mx-?5/.test(name)
      ? 'Peso pluma'
      : /bmw (e46 m3|m3 e46)/.test(name)
        ? 'Seis en línea'
        : /golf gti/.test(name)
          ? 'Autoblocante'
          : '';
  return {
    special,
    place,
    lane: -1,
    damage: 0,
    frozen: false,
    operation: atk >= 5 ? 2 : 1,
    first: true,
    growth: 0,
    racer,
    action,
    name: racer?.name ?? place?.name ?? move!.name,
    cost: place?.cost ?? move?.cost ?? Math.min(4, Math.max(1, Math.ceil((atk + hp) / 2) - 1)),
    atk,
    hp,
    trait,
    info: place?.info ?? move?.info ?? [trait, special].filter(Boolean).join(' · '),
    spent: false,
    newcomer: false,
    plus: 0,
    shield: 0,
  };
}
function shuffled<T>(a: T[]) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
export const plans = [
  {
    name: 'Equilibrio',
    extra: ['boost', 'guard', 'cancel', 'tow', 'draft', 'brake'],
    info: 'Más robo, impulso y protección.',
  },
  {
    name: 'Presión',
    extra: ['boost', 'boost', 'boost', 'brake', 'brake', 'draft'],
    info: 'Cuatro impulsos y dos frenadas para abrir huecos.',
  },
  {
    name: 'Resistencia',
    extra: ['guard', 'guard', 'cancel', 'cancel', 'tow', 'tow'],
    info: 'Tres barreras, dos banderas y dos grúas.',
  },
] as const;
export const venues = [
  {
    id: 'estadio',
    name: 'Estadio de los Juegos Mediterráneos',
    cost: 1,
    runs: 0,
    rarity: 'Común',
    info: 'Grada local · +2 al próximo golpe a la base.',
  },
  {
    id: 'parking',
    name: 'Parking del Decathlon',
    cost: 1,
    runs: 1,
    rarity: 'Común',
    info: 'Viapark · Repara 2 de daño a cada coche propio.',
  },
  {
    id: 'vicar',
    name: 'Vícar',
    cost: 2,
    runs: 2,
    rarity: 'Rara',
    info: 'Reagrupación · Roba dos cartas y recupera 2 de base.',
  },
  {
    id: 'velefique',
    name: 'Mirador de Velefique',
    cost: 2,
    runs: 3,
    rarity: 'Épica',
    info: 'El Pedregal · Tus coches en sectores ganan 2 de resistencia.',
  },
  {
    id: 'calar',
    name: 'Calar Alto',
    cost: 3,
    runs: 5,
    rarity: 'Legendaria',
    info: 'Observatorio · Reactiva tus coches agotados en sectores.',
  },
] as const;
export type Venue = (typeof venues)[number];
function side(team: Racer[], plan: number, place: Venue) {
  const moves: Action[] = ['boost', 'guard', 'draft', ...plans[plan].extra];
  const pool = shuffled(
    [...team.slice(2), ...team, ...team]
      .map((r) => piece(r))
      .concat(
        moves.map((a) => piece(undefined, a)),
        [piece(undefined, undefined, place), piece(undefined, undefined, place)],
      ),
  );
  return {
    life: 20,
    cap: 4,
    fuel: 4,
    trap: false,
    bonus: 0,
    lastPlace: undefined as Venue | undefined,
    hand: [
      piece(team[0]),
      piece(team[1]),
      piece(undefined, undefined, place),
      ...pool.splice(0, 3),
    ],
    pool,
    field: [] as Piece[],
    discard: [] as Piece[],
  };
}
type Side = ReturnType<typeof side>;
export type Order = { card: Piece; target?: Piece; lane?: number };
export class Circuit {
  readonly me: Side;
  readonly ai: Side;
  readonly sectors = ['Interior', 'Vértice', 'Exterior'];
  phase: 'player' | 'cpu' | 'over' = 'player';
  turn = 1;
  redraw = true;
  selected?: Piece;
  log = ['Toma un sector y ataca la base rival.'];
  constructor(team: Racer[], opponents: Racer[], plan = 0, place: Venue = venues[0]) {
    this.me = side(team.slice(0, 5), plan, place);
    this.ai = side(opponents.slice(0, 5), 0, shuffled([...venues])[0]);
  }
  get active() {
    return this.phase === 'cpu' ? this.ai : this.me;
  }
  get other() {
    return this.phase === 'cpu' ? this.me : this.ai;
  }
  get hint() {
    if (this.phase === 'cpu') return 'El rival está maniobrando…';
    if (this.selected?.action) return 'Elige un coche iluminado';
    if (this.selected && this.selected.lane >= 0 && this.guards().length)
      return 'Elimina primero una Guardia ◆';
    if (this.selected)
      return this.selected.lane < 0
        ? 'Elige sector libre o rival'
        : 'Ataca una carta o la base rival';
    if (this.me.field.some((c) => this.ready(c))) return 'Toca un coche listo para mover o atacar';
    return this.me.hand.some((c) => this.can(c))
      ? 'Juega una carta de tu mano'
      : 'Pasa el turno para recargar';
  }
  index(c: Piece) {
    return [...this.me.field, ...this.ai.field].indexOf(c);
  }
  at(i: number) {
    return [...this.me.field, ...this.ai.field].find((c) => c.lane === i);
  }
  garage(s: Side) {
    return s.field.filter((c) => c.lane < 0);
  }
  power(c: Piece) {
    return (
      c.atk +
      c.growth +
      c.plus +
      (c.lane === 0 ? 1 : 0) +
      (c.first && c.special === 'Overboost' ? 2 : 0)
    );
  }
  armor(c: Piece) {
    return (
      c.hp +
      c.shield -
      c.damage +
      (c.lane === 1 ? 1 : 0) +
      (c.lane >= 0 && c.special === 'Autoblocante' ? 2 : 0)
    );
  }
  cost(c: Piece) {
    return c.lane === 2 ? 0 : c.operation;
  }
  private say(msg: string) {
    this.log.unshift((this.active === this.me ? 'Tú' : 'Rival') + ' · ' + msg);
  }
  private draw(s: Side, n = 1) {
    for (let i = 0; i < n; i++) {
      const c = s.pool.shift();
      if (!c) {
        s.life = 0;
        this.log.unshift('Mazo agotado');
        break;
      }
      if (s.hand.length < 10) s.hand.push(c);
      else s.discard.push(c);
    }
  }
  mulligan() {
    if (!this.redraw || this.phase !== 'player') return;
    const old = this.me.hand.splice(3);
    this.draw(this.me, 3);
    this.me.pool = shuffled([...this.me.pool, ...old]);
    this.redraw = false;
  }
  private ready(c: Piece) {
    return (
      this.active.field.includes(c) &&
      (c.lane >= 0 || this.active.field.filter((v) => v.lane >= 0).length < 3) &&
      !c.spent &&
      !c.newcomer &&
      this.active.fuel >= this.cost(c)
    );
  }
  private targets(c: Piece) {
    if (c.action === 'brake') return this.other.field.filter((v) => !v.frozen);
    if (c.action === 'boost' || c.action === 'guard') return this.active.field;
    return undefined;
  }
  private playable(c: Piece) {
    const s = this.active;
    if (!s.hand.includes(c) || s.fuel < c.cost) return false;
    if (c.racer) return this.garage(s).length < 5;
    if (c.action === 'cancel') return !s.trap;
    if (c.action === 'tow') return s.discard.some((v) => v.racer);
    if (c.place?.id === 'estadio') return !s.bonus;
    if (c.place?.id === 'parking') return s.field.some((v) => v.damage);
    if (c.place?.id === 'velefique') return s.field.some((v) => v.lane >= 0);
    if (c.place?.id === 'calar') return s.field.some((v) => v.lane >= 0 && v.spent);
    return !!(this.targets(c)?.length ?? 1);
  }
  reason(c: Piece) {
    if (this.phase !== 'player') return 'Turno rival';
    if (this.selected) return 'Termina la selección';
    if (c.racer) return 'Boxes llenos';
    if (c.place?.id === 'estadio') return 'Grada ya activa';
    if (c.place?.id === 'calar') return 'Necesitas un coche agotado en pista';
    if (c.place?.id === 'velefique') return 'Ocupa primero un sector';
    if (c.place?.id === 'parking') return 'No hay daños que reparar';
    if (c.action === 'cancel') return 'Bandera ya activa';
    if (c.action === 'tow') return 'No hay coches en el desguace';
    return 'Sin objetivos válidos';
  }
  can(c: Piece) {
    return this.phase === 'player' && !this.selected && this.playable(c);
  }
  private guards() {
    return this.other.field.filter((v) => v.lane >= 0 && v.trait === 'Guardia');
  }
  private legal({ card: c, target: t, lane }: Order) {
    if (this.phase === 'over') return false;
    if (this.active.hand.includes(c)) {
      const allowed = this.targets(c);
      return this.playable(c) && (allowed ? !!t && allowed.includes(t) : !t);
    }
    if (!this.ready(c)) return false;
    if (lane !== undefined)
      return c.lane < 0 && Number.isInteger(lane) && lane >= 0 && lane < 3 && !this.at(lane);
    if (t && !this.other.field.includes(t)) return false;
    if (c.lane < 0) return !!t && t.lane >= 0;
    const guards = this.guards();
    return !guards.length || (!!t && guards.includes(t));
  }
  canPick(c: Piece) {
    return (
      this.phase === 'player' &&
      (this.selected
        ? this.selected === c || this.legal({ card: this.selected, target: c })
        : this.ready(c))
    );
  }
  canAim(lane?: number) {
    return (
      this.phase === 'player' && !!this.selected?.racer && this.legal({ card: this.selected, lane })
    );
  }
  select(c: Piece) {
    if (this.phase !== 'player') return;
    if (this.selected === c) this.selected = undefined;
    else if (!this.selected && (this.ready(c) || (this.playable(c) && this.targets(c))))
      this.selected = c;
  }
  private play(c: Piece, t?: Piece) {
    const s = this.active;
    s.hand.splice(s.hand.indexOf(c), 1);
    s.fuel -= c.cost;
    this.say(c.name + (c.place ? ' · ' + c.place.info : '') + (t ? ' → ' + t.name : ''));
    if (c.racer) {
      c.newcomer = c.trait !== 'Salida rápida';
      s.field.push(c);
      return;
    }
    switch (c.action) {
      case 'guard':
        t!.shield += 3;
        break;
      case 'boost':
        t!.plus += 3;
        break;
      case 'brake':
        t!.frozen = true;
        break;
      case 'cancel':
        s.trap = true;
        break;
      case 'draft':
        this.draw(s, 2);
        break;
      case 'tow': {
        const car = [...s.discard].reverse().find((v) => v.racer)!;
        s.discard.splice(s.discard.indexOf(car), 1);
        s.hand.push(piece(car.racer));
        break;
      }
    }
    if (c.place) s.lastPlace = c.place;
    switch (c.place?.id) {
      case 'estadio':
        s.bonus = 2;
        break;
      case 'parking':
        for (const v of s.field) v.damage = Math.max(0, v.damage - 2);
        break;
      case 'vicar':
        s.life = Math.min(20, s.life + 2);
        this.draw(s, 2);
        break;
      case 'velefique':
        for (const v of s.field) if (v.lane >= 0) v.shield += 2;
        break;
      case 'calar':
        for (const v of s.field) if (v.lane >= 0) v.spent = false;
        break;
    }
    s.discard.push(c);
  }
  private hit(c: Piece, n: number) {
    if (c.special === 'Peso pluma' && c.first && n <= 4) {
      c.first = false;
      return;
    }
    c.damage += n;
  }
  private wreck(s: Side, c: Piece) {
    if (this.armor(c) > 0) return false;
    s.field.splice(s.field.indexOf(c), 1);
    s.discard.push(c);
    if (c.trait === 'Relevo') s.fuel = Math.min(s.cap, s.fuel + 1);
    return true;
  }
  private move(c: Piece, t?: Piece, lane?: number) {
    const s = this.active,
      d = this.other;
    s.fuel -= this.cost(c);
    c.spent = true;
    if (lane !== undefined) {
      c.lane = lane;
      this.say(c.name + ' → ' + this.sectors[lane]);
      return;
    }
    if (d.trap) {
      d.trap = false;
      this.say('Bandera amarilla · ataque anulado');
      return;
    }
    const n = this.power(c);
    if (c.special === 'Overboost') c.first = false;
    if (!t) {
      this.say(c.name + ' → base −' + (n + s.bonus));
      d.life -= n + s.bonus;
      s.bonus = 0;
      return;
    }
    const counter = this.power(t) - (t.first && t.special === 'Overboost' ? 2 : 0);
    this.say(c.name + ' → ' + t.name + ' · ' + n + ' / ' + counter);
    this.hit(c, counter);
    this.hit(t, n);
    const lost = this.wreck(s, c),
      won = this.wreck(d, t);
    if (won && c.trait === 'Arrastre') d.life += this.armor(t);
    if (won && !lost && c.lane < 0) c.lane = t.lane;
  }
  private end() {
    if (this.me.life <= 0 || this.ai.life <= 0) {
      this.phase = 'over';
      this.selected = undefined;
    }
  }
  execute(order: Order) {
    if (!this.legal(order)) return false;
    this.selected = undefined;
    this.redraw = false;
    const { card, target, lane } = order;
    if (this.active.hand.includes(card)) this.play(card, target);
    else this.move(card, target, lane);
    this.end();
    return true;
  }
  pass() {
    if (this.phase === 'over') return;
    this.redraw = false;
    this.selected = undefined;
    for (const c of this.active.field) c.plus = 0;
    if (this.phase === 'cpu') {
      this.turn++;
      this.phase = 'player';
      if (this.turn >= 13) for (const s of [this.me, this.ai]) s.life -= this.turn - 12;
      this.end();
      if (this.me.life <= 0 || this.ai.life <= 0) return;
    } else this.phase = 'cpu';
    const s = this.active;
    s.cap = Math.min(10, 3 + this.turn);
    s.fuel = s.cap;
    if (this.turn > 1) this.draw(s);
    for (const c of s.field) {
      c.newcomer = false;
      c.spent = c.frozen;
      c.frozen = false;
      if (c.special === 'Seis en línea') c.growth = Math.min(3, c.growth + 1);
    }
    this.end();
  }
  nextOrder(): Order | undefined {
    if (this.phase !== 'cpu') return;
    const s = this.ai;
    const options: [number, Order][] = [];
    const add = (score: number, o: Order) => {
      if (this.legal(o)) options.push([score, o]);
    };
    for (const card of s.field) {
      add(80, { card });
      for (const target of this.me.field) {
        const kills = this.power(card) >= this.armor(target);
        add(kills && this.power(target) < this.armor(card) ? 85 : kills ? 60 : 25, {
          card,
          target,
        });
      }
      for (const lane of [0, 1, 2]) add(55, { card, lane });
    }
    for (const card of s.hand) {
      const targets = this.targets(card);
      if (targets) {
        for (const target of targets) {
          if (
            card.action === 'boost' &&
            (target.lane < 0 || target.spent || s.fuel < card.cost + this.cost(target))
          )
            continue;
          add((card.action === 'boost' ? 90 : 35) + target.atk, { card, target });
        }
      } else if (!((card.action === 'draft' || card.place?.id === 'vicar') && s.pool.length < 2)) {
        add(card.place?.id === 'estadio' ? 95 : card.racer ? 42 + card.atk : 30, { card });
      }
    }
    return options.sort((a, b) => b[0] - a[0])[0]?.[1];
  }
}
