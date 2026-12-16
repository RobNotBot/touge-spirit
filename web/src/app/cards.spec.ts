import '@angular/compiler';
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
      providers: [{ provide: GarageService, useValue: new GarageService() }],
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
