import '@angular/compiler';
import { PassService } from './services/pass.service';
import { Injector, runInInjectionContext } from '@angular/core';
import { it, expect, vi, afterEach } from 'vitest';
import { Cards, rules } from './cards';
import { GarageService } from './services/garage.service';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});
function createGame() {
  return runInInjectionContext(
    Injector.create({
      providers: [
        {
          provide: PassService,
          useValue: { userId: () => null, myCars: () => [] },
        },
        { provide: GarageService, useValue: new GarageService() },
      ],
    }),
    () => new Cards(),
  );
}
it('entrega una sola carta por victoria y recupera la colección', () => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => saved.get(key),
    setItem: (key: string, s: string) => saved.set(key, s),
  });
  const game = createGame();
  expect(game.collection()).toHaveLength(7);
  game.start();
  expect(new Set([...game.hand, ...game.opponents])).toHaveLength(12);
  for (let i = 0; i < 5; i++) {
    game.rule = rules[0];
    game.opponents[i] = { ...game.opponents[i], cv: 0 };
    game.play(game.hand[0]);
    game.play(game.hand[0]);
    game.next();
  }
  expect(game.wins).toBe(5);
  expect(game.mode()).toBe('end');
  expect(createGame().collection()).toHaveLength(8);
});
it('mantiene el juego sin almacenamiento y no premia derrotas', () => {
  vi.stubGlobal('localStorage', undefined);
  const game = createGame();
  game.start();
  for (let i = 0; i < 5; i++) {
    game.rule = rules[0];
    game.opponents[i] = { ...game.opponents[i], cv: 99999 };
    game.play(game.hand[0]);
    game.next();
  }
  expect(game.local).toBe(false);
  expect(game.collection()).toHaveLength(7);
});
it('ordena independientemente de las fotos', () => {
  const garage = new GarageService();
  garage.setSort('cv');
  const cv = garage.filtered().map((c) => c.cv || 0);
  expect(cv).toEqual([...cv].sort((a, b) => b - a));
  garage.setSort('classic');
  const years = garage.filtered().map((c) => c.year || 9999);
  expect(years).toEqual([...years].sort((a, b) => a - b));
  garage.setSort('brand');
  const brands = garage.filtered().map((c) => c.brand);
  expect(brands).toEqual([...brands].sort((a, b) => a.localeCompare(b, 'es')));
});
it('descarta enlaces abandonados y respeta los límites del filtro', () => {
  vi.stubGlobal('location', { hash: '#coche/late' });
  const g = new GarageService();
  g.open('late', true);
  location.hash = '#inicio';
  g.setAccountCars([{ ...g.cars()[0], id: 'late' }]);
  expect(g.selectedId()).toBeNull();
  g.open(g.cars()[0].id);
  g.toggleBrand(g.cars().find((c) => c.brand !== g.cars()[0].brand)!.brand);
  g.step(1);
  expect(g.selectedId()).toBe(g.cars()[0].id);
});
it('documenta las cartas estáticas, también sin foto', () => {
  const game = createGame();
  const cars = game.garage.staticCars().filter((c) => c.type === 'coche');
  expect(game.all.map((c) => c.id)).toEqual(cars.map((c) => c.id));
  expect(game.all.filter((c) => !c.source).map((c) => c.name)).toEqual([]);
  expect(game.all.find((c) => c.name === 'Hyundai i20 N')?.rarity).toBe('Épica');
  expect(game.all.find((c) => c.name === 'Toyota GR Yaris')?.tier).toBeGreaterThan(
    game.all.find((c) => c.name === 'Toyota Yaris GR Sport')!.tier,
  );
});
it('incluye una sola vez cada coche aprobado aunque llegue después del álbum', () => {
  const garage = new GarageService();
  const game = runInInjectionContext(
    Injector.create({
      providers: [
        { provide: GarageService, useValue: garage },
        {
          provide: PassService,
          useValue: {
            userId: () => 'A',
            myCars: () =>
              ['a', 'b'].map((id) => ({
                id,
                isPublished: true,
                isHidden: false,
              })),
          },
        },
      ],
    }),
    () => new Cards(),
  );
  expect(game.collection().length).toBe(7);
  const base = garage.cars()[0];
  garage.setAccountCars([
    { ...base, publicCarId: 'a' },
    { ...base, id: 'u-b', publicCarId: 'b', photos: [] },
  ]);
  expect(
    game
      .collection()
      .filter((c) => game.isMine(c))
      .map((c) => c.id),
  ).toEqual([base.id, 'u-b']);
  expect(game.collection().filter((c) => c.id === base.id)).toHaveLength(1);
  game.start();
  expect(game.hand[0].id).toBe(base.id);
  expect(game.opponents.some((c) => c.id === base.id)).toBe(false);
});
import { sampleFor, sampleLabel } from './engine-audio';
import { deck } from './cards';
it('aplica XP solo a los cinco coches usados tras un duelo completo', () => {
  const data = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k),
    setItem: (k: string, v: string) => data.set(k, v),
  });
  const game = createGame();
  game.start();
  const used = game.hand.slice(0, 5).map((c) => c.id);
  for (let i = 0; i < 5; i++) {
    game.play(game.hand[0]);
    expect(game.collection().every((c) => !c.xp)).toBe(true);
    game.next();
  }
  const after = createGame().collection();
  for (const c of after) expect(c.xp).toBe(used.includes(c.id) ? 1 : 0);
  expect(after.filter((c) => c.installed.includes(2))).toHaveLength(5);
});
it('las mejoras anteriores no evitan los desbloqueos', () => {
  const game = createGame();
  const c = game.garage.cars()[0];
  const at = (xp: number) => deck([c], new Map([[c.id, xp]]))[0];
  expect(at(0).installed).toEqual([]);
  expect(at(2).installed).not.toContain(1);
  expect(at(3).installed).toContain(1);
  expect(at(3).cv).toBe(c.cv);
  expect(at(3).speed - at(2).speed).toBe(4);
  expect(at(3).acc - at(2).acc).toBe(6);
});
it('Stage 2 depende del motor y sustituye automáticamente a Stage 1', () => {
  const game = createGame();
  const list = deck(game.garage.cars(), new Map(game.all.map((c) => [c.id, 15])));
  for (const c of list) {
    expect(c.installed).toEqual(
      expect.arrayContaining([5, 8, 11, 12, ...(c.engine.turbo ? [6, 7] : [17, 9])]),
    );
    expect(c.installed).not.toContain(1);
    expect(c.installed).not.toContain(2);
    expect(Math.max(c.acc, c.grip, c.speed)).toBeLessThanOrEqual(100);
  }
});
it('usa solo grabaciones e identifica las prestadas sin alterar la ficha', () => {
  const list = createGame().all;
  for (const c of list) {
    const sample = sampleFor(c);
    expect(sample.id).toBeGreaterThan(0);
    expect(sampleLabel(c)).toContain(sample.name);
    if (c.recording) expect(sample.name).toBe(c.recording.name);
  }
  const i20 = list.find((c) => c.name === 'Hyundai i20 N')!;
  expect(sampleFor(i20)).toEqual({ id: 9, name: 'Hyundai i30 N', borrowed: true });
  expect(i20.recording).toBeUndefined();
  expect(sampleFor(list.find((c) => c.name === 'BMW 116d')!).name).toBe('M57');
});
it('conserva el mismo final para reintentar un fallo de red sin duplicar experiencia', async () => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k),
    setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k),
  });
  const garage = new GarageService();
  const ids = garage
    .cars()
    .filter((c) => c.type === 'coche')
    .slice(0, 7)
    .map((c) => c.id);
  const call = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, ids, xp: {} })
    .mockResolvedValueOnce({ ok: false })
    .mockResolvedValueOnce({ ok: true, ids, xp: { [ids[0]]: 1 } });
  const game = runInInjectionContext(
    Injector.create({
      providers: [
        { provide: GarageService, useValue: garage },
        {
          provide: PassService,
          useValue: {
            radioClient: () => ({}),
            userId: () => 'account',
            myCars: () => [],
            call,
          },
        },
      ],
    }),
    () => new Cards(),
  );
  await Promise.resolve();
  game.start();
  for (let i = 0; i < 5; i++) {
    game.play(game.hand[0]);
    game.next();
  }
  await Promise.resolve();
  expect(game.failed()).toBe(true);
  expect(game.current()!.xp).toBe(0);
  await game.sync();
  expect(call.mock.calls[2][1].p_match).toBe(call.mock.calls[1][1].p_match);
  expect(game.current()!.xp).toBe(1);
  expect(game.failed()).toBe(false);
});
import { finish, fresh, wear, items } from './season';
it('el pase desbloquea diseños y el primer duelo UTC duplica la entrega solo una vez', () => {
  const first = finish(fresh());
  expect(first.coins).toBe(50);
  expect(first.owned).toContain('ice');
  const second = finish(first);
  expect(second.coins).toBe(75);
  const check = items.find((i) => i.id === 'check')!;
  expect(wear(first, check)).toBe(first);
  const equipped = wear(second, check);
  expect(equipped.coins).toBe(0);
  expect(equipped.gear.sleeve).toBe('check');
  expect(wear(equipped, check).coins).toBe(0);
});
it('las tácticas especiales agotan energía y no se reutilizan', () => {
  const g = createGame();
  g.start();
  g.choose(2);
  expect(g.bonus(g.hand[0])).toBe(3 * g.die);
  g.play(g.hand[0]);
  g.next();
  g.choose(2);
  expect(g.action).toBe(0);
  expect(g.energy).toBe(1);
  g.choose(3);
  expect(g.action).toBe(0);
  g.play(g.hand[0]);
  g.next();
  expect(g.energy).toBe(2);
});
it('asocia grabaciones solo a modelos o motores documentados', () => {
  const list = createGame().all;
  expect(list.find((c) => c.name === 'Honda S2000')!.recording?.name).toBe('Honda S2000');
  expect(list.find((c) => c.name === 'Hyundai i20 N')!.recording).toBeUndefined();
  expect(list.filter((c) => !c.recording && !c.video).map((c) => c.name)).toEqual([]);
});

import { Circuit, piece, venues } from './circuit';
function match(plan = 0) {
  const cards = createGame().all;
  return new Circuit(cards.slice(0, 5), cards.slice(5, 10), plan);
}
it('reparte 15 coches, 9 órdenes y 3 lugares y protege la salida en el cambio', () => {
  for (const plan of [0, 1, 2]) {
    const m = match(plan),
      head = m.me.hand.slice(0, 3);
    m.mulligan();
    const deck = [...m.me.pool, ...m.me.hand];
    expect(new Set(deck).size).toBe(27);
    expect(deck.filter((c) => c.racer)).toHaveLength(15);
    expect(deck.filter((c) => c.place)).toHaveLength(3);
    expect(m.me.hand.slice(0, 3)).toEqual(head);
    expect(m.redraw).toBe(false);
  }
});
it('exige desplegar, esperar y ocupar antes de atacar la base', () => {
  const m = match(),
    card = m.me.hand[0];
  card.trait = 'Relevo';
  expect(m.execute({ card })).toBe(true);
  expect(m.execute({ card, lane: 1 })).toBe(false);
  m.pass();
  m.pass();
  expect(m.me.fuel).toBe(5);
  expect(m.execute({ card })).toBe(false);
  expect(m.execute({ card, lane: 1 })).toBe(true);
  expect(m.me.fuel).toBe(5 - card.operation);
  expect(m.execute({ card })).toBe(false);
  m.pass();
  m.pass();
  expect(m.execute({ card })).toBe(true);
  expect(m.ai.life).toBe(20 - m.power(card));
});
it('resuelve el choque simultáneo y mantiene las heridas al conquistar', () => {
  const m = match(),
    [card, other] = m.me.hand.splice(0, 2),
    target = m.ai.hand.shift()!;
  card.hp = 5;
  card.special = target.special = '';
  card.atk = 4;
  target.hp = 2;
  target.atk = 2;
  m.me.field.push(card, other);
  m.ai.field.push(target);
  target.lane = 2;
  expect(m.execute({ card, lane: 2 })).toBe(false);
  expect(m.execute({ card, target })).toBe(true);
  expect(m.ai.discard).toContain(target);
  expect(card.lane).toBe(2);
  expect(m.execute({ card: other, lane: 2 })).toBe(false);
  m.pass();
  m.pass();
  m.me.fuel = 0;
  expect(m.armor(card)).toBe(3);
  expect(m.execute({ card })).toBe(true);
});
it('respeta Guardia y la bandera solo anula una vez', () => {
  const m = match(),
    card = m.me.hand.shift()!,
    target = m.ai.hand.shift()!;
  m.me.field = [card];
  m.ai.field = [target];
  card.lane = 0;
  target.lane = 1;
  target.trait = 'Guardia';
  expect(m.execute({ card })).toBe(false);
  m.pass();
  const flag = piece(undefined, 'cancel');
  m.ai.hand.push(flag);
  m.execute({ card: flag });
  m.pass();
  expect(m.execute({ card, target })).toBe(true);
  expect(m.ai.trap).toBe(false);
  expect(target.damage).toBe(0);
});
it('aplica los cinco lugares y limita su selección por partidas', () => {
  const game = createGame();
  game.location = venues[4];
  game.launch();
  expect(game.board!.me.hand[2].place).toBe(venues[0]);
  for (const place of venues) {
    const m = match(),
      a = m.me.hand.shift()!,
      card = piece(undefined, undefined, place);
    m.me.hand.push(card);
    m.me.field.push(a);
    a.lane = 1;
    a.spent = true;
    a.damage = 2;
    m.me.life = 15;
    expect(m.execute({ card })).toBe(true);
    expect(m.me.discard).toContain(card);
    switch (place.id) {
      case 'estadio':
        expect(m.me.bonus).toBe(2);
        break;
      case 'parking':
        expect(a.damage).toBe(0);
        break;
      case 'vicar':
        expect(m.me.life).toBe(17);
        expect(m.me.hand.length).toBe(7);
        break;
      case 'velefique':
        expect(a.shield).toBe(2);
        break;
      case 'calar':
        expect(a.spent).toBe(false);
        break;
    }
  }
});
it('la IA completa los turnos con órdenes válidas y el duelo termina', () => {
  const m = match();
  while (m.phase !== 'over' && m.turn < 25) {
    m.pass();
    let order,
      steps = 0;
    while ((order = m.nextOrder())) {
      expect(++steps).toBeLessThan(30);
      expect(m.execute(order)).toBe(true);
      expect(m.ai.fuel).toBeGreaterThanOrEqual(0);
    }
    m.pass();
  }
  expect(m.phase).toBe('over');
});
it('cierra una partida de mesa y recompensa exactamente una vez', () => {
  const game = createGame();
  game.launch();
  const m = game.board!;
  m.ai.life = 0;
  m.phase = 'over';
  game.settle();
  game.settle();
  expect(game.mode()).toBe('end');
  expect(game.gains()).toHaveLength(5);
  expect(game.wallet().runs).toBe(1);
});
it('cerrar el tablero sin acabar no concede premios', () => {
  const game = createGame();
  game.launch();
  game.quit();
  expect(game.wallet().runs).toBe(0);
});

import { texture } from './table-audio';
it('genera efectos audibles con margen y duración acotada', () => {
  for (const key of [
    'slide',
    'deal',
    'place',
    'fuel',
    'attack',
    'block',
    'hit',
    'wreck',
    'turn',
    'boost',
    'draft',
    'tow',
    'brake',
    'guard',
    'cancel',
    'win',
    'seize',
    'lose',
    'tie',
  ] as const) {
    const data = texture(key);
    const peak = data.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
    expect(peak).toBeGreaterThan(0.03);
    expect(peak).toBeLessThan(2);
    expect(data.length).toBeLessThan(32000);
  }
});
it('activa Overboost solo en el primer ataque de cada salida', () => {
  const m = match(),
    a = piece({ ...m.me.hand[0].racer!, name: 'Hyundai i20 N' });
  m.me.field = [a];
  a.lane = 1;
  expect(m.power(a)).toBe(a.atk + 2);
  m.execute({ card: a });
  expect(m.ai.life).toBe(18 - a.atk);
  expect(m.power(a)).toBe(a.atk);
});

it('reserva las rarezas superiores y permite elegir un premio sin duplicados', () => {
  const game = createGame();
  expect(game.collection().every((c) => c.tier === 0)).toBe(true);
  for (const [count, max] of [
    [7, 0],
    [9, 1],
    [13, 2],
    [19, 3],
  ]) {
    game.save(
      [...game.all]
        .sort((a, b) => a.tier - b.tier)
        .slice(0, count)
        .map((c) => c.id),
    );
    expect(Math.max(...game.pool().map((c) => c.tier))).toBe(max);
  }
  const prize = game.pool().find((c) => c.tier === 3)!;
  game.aim(prize);
  game.launch();
  game.board!.ai.life = 0;
  game.board!.phase = 'over';
  game.settle();
  expect(game.prize?.id).toBe(prize.id);
  expect(game.target()).toBeUndefined();
  expect(game.collection().filter((c) => c.id === prize.id)).toHaveLength(1);
});

import { signature } from './signature';
import { TableAudio } from './table-audio';
it('personaliza el ataque por modelo y conserva la firma de cada carta', () => {
  const racer = match().me.hand[0].racer!;
  const styles = ['Hyundai i20 N', 'Mazda MX-5', 'BMW E46 M3', 'Volkswagen Golf GTI'].map((name) =>
    signature({ ...racer, name }),
  );
  expect(new Set(styles.map((v) => v.kind)).size).toBe(4);
  expect(signature({ ...racer, name: 'Hyundai i20 N' })).toEqual(styles[0]);
  expect(signature({ ...racer, tier: 3 }).rays).toBeGreaterThan(
    signature({ ...racer, tier: 0 }).rays,
  );
});
it('alterna tres cortes por coche sin cambiar el tono del motor', () => {
  const audio = new TableAudio(),
    racer = match().me.hand[0].racer!;
  const engine = vi.spyOn(audio, 'engine').mockResolvedValue(undefined);
  for (let i = 0; i < 4; i++) audio.attack(racer, 0, false);
  const cuts = engine.mock.calls.map((args) => args[4]);
  expect(new Set(cuts.slice(0, 3)).size).toBe(3);
  expect(cuts[3]).toBe(cuts[0]);
});
