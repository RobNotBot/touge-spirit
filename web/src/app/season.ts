export type Gear = 'skin' | 'sleeve' | 'die';
export interface Wallet {
  runs: number;
  coins: number;
  owned: string[];
  gear: Record<Gear, string>;
  daily?: string;
}
export const fresh = (): Wallet => ({
  runs: 0,
  coins: 0,
  owned: [],
  gear: { skin: '', sleeve: '', die: '' },
});
export const items: {
  id: string;
  name: string;
  kind: Gear;
  level: number;
  cost: number;
}[] = [
  { id: 'ice', name: 'Hielo', kind: 'skin', level: 1, cost: 0 },
  { id: 'wave', name: 'Marea', kind: 'sleeve', level: 3, cost: 0 },
  { id: 'jade', name: 'Jade', kind: 'die', level: 5, cost: 0 },
  { id: 'sun', name: 'Sol naciente', kind: 'sleeve', level: 8, cost: 0 },
  { id: 'prism', name: 'Prisma', kind: 'skin', level: 12, cost: 0 },
  { id: 'ember', name: 'Magma', kind: 'skin', level: 0, cost: 100 },
  { id: 'check', name: 'Podio', kind: 'sleeve', level: 0, cost: 75 },
  { id: 'gold', name: 'Oro', kind: 'die', level: 0, cost: 125 },
];
export const types = { skin: 'Skin', sleeve: 'Funda', die: 'Dado' };
export const today = () => new Date().toISOString().slice(0, 10);
export function finish(w: Wallet): Wallet {
  const runs = w.runs + 1;
  return {
    ...w,
    runs,
    coins: w.coins + 25 + (today() === w.daily ? 0 : 25),
    daily: today(),
    owned: [
      ...w.owned,
      ...items.filter((x) => x.level === runs).map((x) => x.id),
    ],
  };
}
export function wear(w: Wallet, item: (typeof items)[number]): Wallet {
  const have = w.owned.includes(item.id);
  if (!have && (item.level || item.cost > w.coins)) return w;
  return {
    ...w,
    owned: have ? w.owned : [...w.owned, item.id],
    coins: w.coins - (have ? 0 : item.cost),
    gear: {
      ...w.gear,
      [item.kind]: w.gear[item.kind] === item.id ? '' : item.id,
    },
  };
}
