import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const db = new PGlite(),
  u = crypto.randomUUID(),
  v = crypto.randomUUID();
const mig = readFileSync(
  new URL(
    '../supabase/migrations/20261216123000_arcade_progress.sql',
    import.meta.url,
  ),
  'utf8',
);
await db.exec(`create role anon;create role authenticated;create schema auth;
create table auth.users(id uuid primary key);insert into auth.users values ('${u}'),('${v}');
create function auth.uid() returns uuid language sql as $$select current_setting('request.jwt.claim.sub')::uuid$$;
create table public.user_cars(id uuid,user_id uuid,published jsonb,is_hidden boolean,claim_car_id text);
${mig}
set role authenticated; set request.jwt.claim.sub='${u}';`);
const call = async (id, match = null, played = [], prize = null) =>
  (
    await db.query('select public.arcade_progress($1,$2,$3,$4,$5) as data', [
      id,
      ['a', 'b', 'c', 'd', 'e', 'f', 'g'],
      match,
      played,
      prize,
    ])
  ).rows[0].data;
const m = crypto.randomUUID(),
  cards = ['a', 'b', 'c', 'd', 'e'];
assert.equal((await call(u)).ids.length, 7);
assert.equal((await call(u, m, cards, 'h')).ids.length, 8);
assert.equal((await call(u, m, cards, 'h')).xp.a, 1);
const wear=async(item,equip=true)=>(await db.query('select public.arcade_wear($1,$2,$3) as data',[u,item,equip])).rows[0].data.wallet;
assert.equal((await call(u)).wallet.coins,50);
assert.equal((await wear('ice')).gear.skin,'ice');
await assert.rejects(wear('prism'));
await assert.rejects(wear('check'));
await assert.rejects(wear('unknown'));
assert.equal((await call(u,crypto.randomUUID(),cards)).wallet.coins,75);
assert.equal((await wear('check')).coins,0);
assert.equal((await wear('check')).coins,0);
assert.equal((await wear('check',false)).gear.sleeve,'');
assert.equal((await call(u,crypto.randomUUID(),cards)).wallet.owned.includes('wave'),true);
await assert.rejects(call(v));
await assert.rejects(call(u, crypto.randomUUID(), ['a', 'b', 'c', 'd', 'd']));
await assert.rejects(db.query('select * from public.arcade_garages'));
await db.exec(`set request.jwt.claim.sub='${v}'`);
assert.deepEqual((await call(v)).xp, {});
console.log(
  'OK: import, rewards, replay, ownership, incomplete match, grants, isolation',
);
await db.close();
