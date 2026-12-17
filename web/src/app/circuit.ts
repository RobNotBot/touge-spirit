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
    info: '+3 de ataque este combate.',
  },
  guard: {
    name: 'Barrera de aire',
    cost: 1,
    info: '+4 de resistencia este combate.',
  },
  cancel: {
    name: 'Bandera amarilla',
    cost: 2,
    info: 'Anula la última maniobra pendiente.',
  },
  tow: { name: 'Grúa', cost: 2, info: 'Recupera el último coche descartado.' },
  draft: { name: 'Telemetría', cost: 1, info: 'Roba dos cartas.' },
  brake: {
    name: 'Frenada tardía',
    cost: 2,
    info: 'Agota un rival antes del ataque.',
  },
};
type Action = keyof typeof plays;
type Phase = 'garage' | 'attack' | 'reply' | 'pit' | 'block' | 'defend' | 'over';
export type Piece = ReturnType<typeof piece>;
export function piece(racer?: Racer, action?: Action) {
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
    first: true,
    growth: 0,
    racer,
    action,
    name: racer?.name ?? move!.name,
    cost: move?.cost ?? Math.max(1, Math.ceil((atk + hp) / 2) - 1),
    atk,
    hp,
    trait,
    info: move?.info ?? [trait, special].filter(Boolean).join(' · '),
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
    info: 'Dos copias de cada maniobra.',
  },
  {
    name: 'Presión',
    extra: ['boost', 'boost', 'boost', 'brake', 'brake', 'draft'],
    info: 'Cuatro impulsos y tres frenadas para abrir huecos.',
  },
  {
    name: 'Resistencia',
    extra: ['guard', 'guard', 'cancel', 'cancel', 'tow', 'tow'],
    info: 'Tres barreras, tres anulaciones y tres grúas.',
  },
] as const;
function side(team: Racer[], plan = 0) {
  const moves: Action[] = ['boost', 'cancel', 'tow', 'draft', 'brake'];
  const pool = shuffled(
    [...team.slice(2), ...team, ...team]
      .map((c) => piece(c))
      .concat([...moves, ...plans[plan].extra].map((a) => piece(undefined, a))),
  );
  return {
    life: 20,
    fuel: 2,
    cap: 2,
    hand: [piece(team[0]), piece(team[1]), piece(undefined, 'guard'), ...pool.splice(0, 3)],
    pool,
    field: [] as Piece[],
    discard: [] as Piece[],
  };
}
type Side = ReturnType<typeof side>;
type Move = { card: Piece; side: Side; target?: Piece };
export class Circuit {
  get curves() {
    return this.turn % 2 === 0;
  }
  me: Side;
  ai: Side;
  phase: Phase = 'garage';
  turn = 1;
  converted = false;
  redraw = true;
  selected?: Piece;
  target?: Piece;
  attackers: Piece[] = [];
  blocks = new Map<Piece, Piece>();
  stack: Move[] = [];
  log: string[] = ['Elige un coche o convierte una carta en combustible.'];
  constructor(team: Racer[], enemy: Racer[], plan = 0) {
    this.me = side(team, plan);
    this.ai = side(enemy);
  }
  get main() {
    return this.phase === 'garage' || this.phase === 'pit';
  }
  get response() {
    return this.phase === 'reply' || this.phase === 'defend';
  }
  get defending() {
    return this.phase === 'defend' || this.phase === 'block';
  }
  get own() {
    return this.defending ? this.ai : this.me;
  }
  get other() {
    return this.defending ? this.me : this.ai;
  }
  get stage() {
    return {
      garage: 'Preparación',
      attack: 'Declara el ataque',
      reply: 'Respuestas',
      pit: 'Después del ataque',
      block: 'Asigna bloqueos',
      defend: 'Última respuesta',
      over: 'Final',
    }[this.phase];
  }
  get button() {
    return {
      garage: 'Preparar ataque',
      attack: this.attackers.length ? 'Confirmar ataque' : 'No atacar',
      reply: 'Resolver combate',
      pit: 'Terminar turno',
      block: 'Confirmar defensa',
      defend: 'Resolver defensa',
      over: 'Ver resultado',
    }[this.phase];
  }
  get hint() {
    if (this.selected)
      return this.selected.action === 'brake'
        ? 'Elige un coche rival disponible.'
        : 'Elige un coche de tu pista.';
    if (this.main)
      return this.phase === 'pit'
        ? 'Juega más cartas o guarda combustible para defender.'
        : 'Juega cartas de tu mano. Puedes convertir una por turno para aumentar tu depósito.';
    if (this.phase === 'attack')
      return 'Marca los coches que atacarán. Los agotados no podrán bloquear.';
    if (this.phase === 'block')
      return this.target
        ? 'Elige tu defensor para ' + this.target.name + '.'
        : 'Toca un atacante y después tu defensor. Sin bloqueo, pierdes vida.';
    if (this.response) return 'Juega respuestas o resuelve. La última maniobra se aplica primero.';
    return 'Duelo terminado.';
  }
  note(s: string) {
    this.log = [s, ...this.log].slice(0, 18);
  }
  private draw(s: Side, n = 1) {
    for (let i = 0; i < n; i++) {
      const card = s.pool.shift();
      if (card) s.hand.push(card);
      else {
        s.life = 0;
        this.note('Mazo agotado.');
        this.phase = 'over';
        break;
      }
    }
  }
  mulligan() {
    if (!this.redraw) return;
    this.me.pool.push(...shuffled(this.me.hand.splice(0)));
    this.draw(this.me, 6);
    this.redraw = false;
  }
  private pay(s: Side, c: Piece) {
    s.hand.splice(s.hand.indexOf(c), 1);
    s.fuel -= c.cost;
    if (s === this.me) this.redraw = false;
  }
  convert(c: Piece) {
    if (!this.main || this.converted || !this.me.hand.includes(c) || this.me.cap >= 8) return;
    this.me.hand.splice(this.me.hand.indexOf(c), 1);
    this.me.cap++;
    this.me.fuel++;
    this.converted = true;
    this.redraw = false;
    this.selected = undefined;
    this.note(c.name + ' se convierte en depósito permanente.');
  }
  can(c: Piece) {
    if (!this.me.hand.includes(c) || this.me.fuel < c.cost) return false;
    if (c.racer) return this.main && this.me.field.length < 5;
    switch (c.action) {
      case 'tow':
        return this.main && this.me.discard.some((x) => x.racer);
      case 'brake':
        return this.main && this.ai.field.some((x) => !x.spent);
      case 'draft':
        return this.main;
      case 'cancel':
        return this.response && this.stack.length > 0;
      default:
        return this.response && this.me.field.length > 0;
    }
  }
  private deploy(s: Side, c: Piece) {
    this.pay(s, c);
    c.spent = false;
    c.first = true;
    c.newcomer = c.trait !== 'Salida rápida';
    s.field.push(c);
    this.note((s === this.me ? 'En pista · ' : 'Rival · ') + c.name);
  }
  use(c: Piece) {
    if (!this.can(c)) return;
    if (this.selected === c) {
      this.selected = undefined;
      return;
    }
    this.selected = undefined;
    if (c.racer) return this.deploy(this.me, c);
    if (['boost', 'guard', 'brake'].includes(c.action!)) {
      this.selected = c;
      return;
    }
    if (c.action === 'cancel') return this.queue(this.me, c);
    this.pay(this.me, c);
    if (c.action === 'draft') this.draw(this.me, 2);
    if (c.action === 'tow') {
      const v = [...this.me.discard].reverse().find((x) => x.racer)!;
      this.me.discard.splice(this.me.discard.indexOf(v), 1);
      this.me.hand.push(v);
    }
    this.me.discard.push(c);
  }
  canPick(c: Piece) {
    const mine = this.me.field.includes(c);
    if (this.selected) return this.selected.action === 'brake' ? !mine && !c.spent : mine;
    if (this.phase === 'attack') return mine && !c.spent && !c.newcomer;
    if (this.phase === 'block')
      return mine ? !!this.target && !c.spent : this.attackers.includes(c);
    return false;
  }
  pick(c: Piece) {
    if (!this.canPick(c)) return;
    if (this.selected) {
      const play = this.selected;
      this.selected = undefined;
      if (play.action === 'brake') {
        this.pay(this.me, play);
        c.spent = true;
        this.me.discard.push(play);
        this.note(c.name + ' queda agotado.');
      } else this.queue(this.me, play, c);
    } else if (this.phase === 'attack') {
      this.attackers = this.attackers.includes(c)
        ? this.attackers.filter((x) => x !== c)
        : [...this.attackers, c];
    } else if (this.me.field.includes(c) && this.target) {
      for (const [a, b] of this.blocks) if (b === c) this.blocks.delete(a);
      this.blocks.set(this.target, c);
      this.target = undefined;
    } else {
      this.blocks.delete(c);
      this.target = this.target === c ? undefined : c;
    }
  }
  blocker(c: Piece) {
    return [...this.blocks].find(([, b]) => b === c)?.[0];
  }
  private queue(s: Side, c: Piece, target?: Piece) {
    this.pay(s, c);
    this.stack.push({ side: s, card: c, target });
  }
  private respond() {
    const target = this.defending ? this.attackers[0] : [...this.blocks.values()][0];
    if (!target) return;
    const move = this.ai.hand.find(
      (c) => c.action === (this.defending ? 'boost' : 'guard') && c.cost <= this.ai.fuel,
    );
    if (move) this.queue(this.ai, move, target);
  }
  power(c: Piece) {
    return (
      c.atk +
      c.plus +
      c.growth +
      (c.first && c.special === 'Overboost' && this.attackers.includes(c) ? 2 : 0)
    );
  }
  armor(c: Piece) {
    return c.hp + c.shield + (c.special === 'Autoblocante' && this.curves ? 2 : 0);
  }
  private resolve() {
    while (this.stack.length) {
      const { side, card, target } = this.stack.pop()!;
      side.discard.push(card);
      if (card.action === 'cancel') {
        const canceled = this.stack.pop();
        if (canceled) {
          canceled.side.discard.push(canceled.card);
          this.note('Anulada · ' + canceled.card.name);
        }
      } else if (target) {
        if (card.action === 'boost') target.plus += 3;
        else target.shield += 4;
        this.note(card.name + ' · ' + target.name);
      }
    }
    const active = this.own,
      defender = this.other;
    const lost = new Set<Piece>();
    let damage = 0;
    for (const a of this.attackers) {
      const b = this.blocks.get(a);
      a.spent = a.trait !== 'Guardia';
      const power = this.power(a);
      if (a.special === 'Overboost') a.first = false;
      if (!b) {
        damage += power;
        continue;
      }
      const dodge = b.special === 'Peso pluma' && b.first && power <= 4;
      if (b.special === 'Peso pluma') b.first = false;
      if (!dodge && power >= this.armor(b)) lost.add(b);
      if (dodge) this.note('Peso pluma · esquiva de ' + b.name);
      if (this.power(b) >= this.armor(a)) lost.add(a);
      if (a.trait === 'Arrastre') damage += Math.max(0, power - this.armor(b));
    }
    defender.life = Math.max(0, defender.life - damage);
    for (const team of [active, defender]) {
      for (const v of team.field) {
        v.plus = v.shield = 0;
        if (lost.has(v)) {
          v.growth = 0;
          team.discard.push(v);
          if (v.trait === 'Relevo') team.fuel = Math.min(team.cap, team.fuel + 1);
        }
      }
      team.field = team.field.filter((x) => !lost.has(x));
    }
    this.note(
      (active === this.me ? 'Tu ataque' : 'Ataque rival') +
        ' · ' +
        damage +
        ' de daño · ' +
        lost.size +
        ' bajas',
    );
    this.clear();
    if (!defender.life) this.phase = 'over';
  }
  private clear() {
    this.attackers = [];
    this.blocks.clear();
    this.target = undefined;
    this.selected = undefined;
  }
  private refresh(s: Side) {
    s.fuel = s.cap;
    for (const c of s.field) {
      c.spent = false;
      if (c.special === 'Seis en línea') c.growth = Math.min(3, c.growth + 1);
      c.newcomer = false;
    }
    this.draw(s);
  }
  private aiTurn() {
    this.refresh(this.ai);
    if (!this.ai.life) return;
    const s = this.ai;
    if (s.cap < 6 && s.hand.length > 2) {
      const fuel =
        s.hand.find((x) => !x.racer && x.action !== 'boost' && x.action !== 'guard') ??
        s.hand[s.hand.length - 1];
      s.hand.splice(s.hand.indexOf(fuel), 1);
      s.fuel++;
      s.cap++;
    }
    const draw = s.hand.find((c) => c.action === 'draft');
    if (draw && s.fuel && s.pool.length > 2) {
      this.pay(s, draw);
      s.discard.push(draw);
      this.draw(s, 2);
    }
    const recovery = s.hand.find((c) => c.action === 'tow');
    const wreck = [...s.discard].reverse().find((c) => c.racer);
    if (recovery && wreck && s.fuel >= 2 && !s.hand.some((c) => c.racer)) {
      this.pay(s, recovery);
      s.discard.push(recovery);
      s.discard.splice(s.discard.indexOf(wreck), 1);
      s.hand.push(wreck);
    }
    for (const c of [...s.hand].sort((a, b) => b.atk - a.atk)) {
      if (c.racer && c.cost <= s.fuel && s.field.length < 5) this.deploy(s, c);
    }
    const brake = s.hand.find((c) => c.action === 'brake');
    const guard = this.me.field.filter((c) => !c.spent).sort((a, b) => b.hp - a.hp)[0];
    if (brake && guard && s.fuel >= brake.cost && s.field.some((x) => !x.newcomer)) {
      this.pay(s, brake);
      s.discard.push(brake);
      guard.spent = true;
      this.note('Frenada rival · ' + guard.name + ' queda agotado.');
    }
    this.attackers = s.field.filter((c) => !c.spent && !c.newcomer);
    if (!this.attackers.length) {
      this.begin();
      return;
    }
    this.phase = 'block';
  }
  private begin() {
    this.clear();
    this.turn++;
    this.converted = false;
    this.phase = 'garage';
    this.refresh(this.me);
    if (this.turn > 12) {
      const fatigue = this.turn - 12;
      this.me.life = Math.max(0, this.me.life - fatigue);
      this.ai.life = Math.max(0, this.ai.life - fatigue);
      this.note('Desgaste · ambos pierden ' + fatigue + ' de vida.');
      if (!this.me.life || !this.ai.life) this.phase = 'over';
    }
  }
  advance() {
    if (this.selected || this.phase === 'over') return;
    this.redraw = false;
    switch (this.phase) {
      case 'garage':
        this.phase = 'attack';
        break;
      case 'attack': {
        if (!this.attackers.length) {
          this.phase = 'pit';
          break;
        }
        const free = this.ai.field.filter((c) => !c.spent);
        for (const a of [...this.attackers].sort((a, b) => b.atk - a.atk)) {
          const b = free
            .sort((x, y) => Number(y.hp > a.atk) - Number(x.hp > a.atk) || y.atk - x.atk)
            .shift();
          if (b) this.blocks.set(a, b);
        }
        this.phase = 'reply';
        this.respond();
        break;
      }
      case 'reply':
        this.resolve();
        if (this.ai.life) this.phase = 'pit';
        break;
      case 'pit':
        this.aiTurn();
        break;
      case 'block':
        this.target = undefined;
        this.phase = 'defend';
        this.respond();
        break;
      case 'defend':
        this.resolve();
        if (this.me.life) this.begin();
        break;
    }
  }
}
