import '@angular/compiler';
import { PassService } from './services/pass.service';
import { Injector, runInInjectionContext } from '@angular/core';
import { it, expect, vi, afterEach } from 'vitest';
import { Cards, rules } from './cards';
import { GarageService } from './services/garage.service';

afterEach(() => {
  vi.unstubAllGlobals();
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
  let saved = '';
  vi.stubGlobal('localStorage', {
    getItem: () => saved,
    setItem: (_: string, s: string) => (saved = s),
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
  expect(game.all.find((c) => c.name === 'Hyundai i20 N')?.rarity).toBe(
    'Épica',
  );
  expect(
    game.all.find((c) => c.name === 'Toyota GR Yaris')?.tier,
  ).toBeGreaterThan(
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
it('Stage 1 suma 6 y 4 sin acumular ni cambiar los CV y persiste', () => {
  const data = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => data.get(k),
    setItem: (k: string, v: string) => data.set(k, v),
  });
  const game = createGame();
  const base = game.current()!;
  game.equip(1);
  game.equip(1);
  const after = createGame().current()!;
  expect(after.id).toBe(base.id);
  expect(after.cv).toBe(base.cv);
  expect(after.speed).toBe(base.speed + 4);
  expect(after.acc).toBe(base.acc + 6);
  expect(after.grip).toBe(base.grip);
  game.equip(0);
  expect(game.current()).toEqual(base);
});

import { synth } from './engine-audio';
import { change, normalize } from './tuning';
it('Stage 2 sustituye Stage 1 y se retira si falta una pieza del paquete', () => {
  expect(new Set(change([1], 8, true))).toEqual(new Set([5, 6, 7, 8]));
  expect(new Set(change([1], 8, false))).toEqual(new Set([5, 17, 9, 8]));
  expect(normalize([5, 7, 8], true)).toEqual([5, 7]);
  expect(normalize([6, 7, 9, 8], false)).toEqual([9]);
  expect(normalize(1, true)).toEqual([1]);
});
it('combina piezas, sustituye incompatibles y limita cada atributo', () => {
  const game = createGame();
  for (const id of [1, 8, 2, 12, 10, 11, 3, 13, 16]) game.equip(id);
  const c = game.current()!;
  expect(c.installed).toEqual(expect.arrayContaining([8, 12, 11, 3, 13, 16]));
  for (const old of [1, 2, 10]) expect(c.installed).not.toContain(old);
  expect(Math.max(c.acc, c.grip, c.speed)).toBeLessThanOrEqual(100);
  game.remove(5);
  expect(game.current()!.installed).not.toContain(8);
  game.equip(0);
  expect(game.current()!.installed).toEqual([]);
});
it('genera dos clips acotados, sin silencio ni saturación, para distintas mecánicas', () => {
  const game = createGame();
  for (const model of [
    'Hyundai i20 N',
    'Mazda RX7 FD3S',
    'Nissan 350Z',
    'BMW 116d',
  ]) {
    const card = game.all.find((c) => c.name === model)!;
    for (const clip of ['motor', 'pops'] as const) {
      const data = synth(card, clip, 24000);
      expect(data.every((x) => Number.isFinite(x) && Math.abs(x) < 0.43)).toBe(
        true,
      );
      expect(data.some((x) => Math.abs(x) > 0.2)).toBe(true);
      expect(Math.abs(data[data.length - 1])).toBeLessThan(0.001);
    }
  }
});
