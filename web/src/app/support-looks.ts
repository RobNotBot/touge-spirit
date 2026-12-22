import { SUPPORTER_RANKS } from './pass.config';

export const parts = [
  {key:'cover', label:'Banner'}, {key:'ring', label:'Marco'},
  {key:'pin', label:'Medalla'}, {key:'name', label:'Letras con brillo'}
] as const;
export type Part = typeof parts[number]['key'];
export type Looks = Partial<Record<Part,string>>;
export function unlocked(rank?:string|null) {
  return SUPPORTER_RANKS.slice(0, SUPPORTER_RANKS.findIndex(r=>r.rank===rank)+1);
}
export function appearance(rank?:string|null, saved?:Looks|null) {
  const available = unlocked(rank);
  const pick = (part:Part) => available.find(r=>r.rank===saved?.[part]);
  return {cover:pick('cover'),ring:pick('ring'),pin:pick('pin'),name:pick('name')};
}
