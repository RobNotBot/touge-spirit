import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const db=new PGlite();
const user='11111111-1111-1111-1111-111111111111';
await db.exec(`
create role anon; create role authenticated;
create schema private; create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.user',true),'')::uuid $$;
create table public.profiles(id uuid primary key, frame text);
create table private.support_grants(user_id uuid primary key references public.profiles,tier text);
create table public.contributions(user_id uuid references public.profiles,amount numeric);
create table public.notifications(user_id uuid,text text,link text,read_at timestamptz);
create function public.notify(p_user uuid,p_text text,p_link text) returns void language sql as $$ insert into public.notifications values(p_user,p_text,p_link,null) $$;
create function public.supporter_rank(p_user uuid) returns text language sql stable as $$
 select case when paid>=40 or tier='BEATER' then 'BEATER' when paid>=25 or tier='BOOSTER' then 'BOOSTER' when paid>=15 or tier='SUPPORTER' then 'SUPPORTER' end
 from (select coalesce(sum(amount),0) paid from public.contributions where user_id=p_user)c
 left join private.support_grants g on g.user_id=p_user $$;
create function public.member_inventory(uuid) returns json language sql stable as $$ select '{"frames":[{"key":"1:3:free"}]}'::json $$;
create function public.my_profile() returns json language plpgsql stable as $$ declare v_user uuid:=auth.uid(); begin
 return json_build_object('supporter',json_build_object('rank', public.supporter_rank(v_user), 'total', 0)); end $$;
create function public.ts_member_profile(p_alias text) returns jsonb language plpgsql stable as $$ declare target public.profiles; meta jsonb:='{"ts_looks":{"ring":"SUPPORTER","cover":"BOOSTER","name":"BEATER"}}'; begin
 select * into target from public.profiles where id=auth.uid();
 return jsonb_build_object('looks',(select jsonb_object_agg(k,meta->'ts_looks'->>k)
 from unnest(array['cover','ring','pin','name']) as keys(k)
 where array_position(array['SUPPORTER','BOOSTER','BEATER'],meta->'ts_looks'->>k)
 <= array_position(array['SUPPORTER','BOOSTER','BEATER'],public.supporter_rank(target.id)))); end $$;
insert into public.profiles values('${user}','1:3:free');
select set_config('app.user','${user}',false);
`);
await db.exec(await readFile(new URL('../../supabase/support-rank-rewards.sql',import.meta.url),'utf8'));
const get=async sql=>(await db.query(sql)).rows[0];
const value=async sql=>Object.values(await get(sql))[0];
const profile=()=>value('select public.my_profile()');
const frame=()=>value(`select public.member_frame('${user}')`);
const claim=()=>value('select public.claim_support_rank()');
const notices=()=>value('select count(*)::int from public.notifications');
await db.exec(`insert into public.contributions values('${user}',15)`);
assert.equal((await profile()).supporter.pending,'SUPPORTER');
assert.equal(await frame(),'1:3:free');
assert.equal((await claim()).rank,'SUPPORTER');
assert.equal(await frame(),'rank:SUPPORTER');
assert.equal((await claim()).ok,false);
await db.exec(`insert into private.support_grants values('${user}','BOOSTER')`);
assert.equal((await profile()).supporter.pending,'BOOSTER');
assert.equal(await frame(),'1:3:free');
assert.equal((await claim()).rank,'BOOSTER');
assert.equal(await frame(),'rank:BOOSTER');
assert.deepEqual((await value("select public.ts_member_profile('x')")).looks,{cover:'BOOSTER'});
await db.exec(`insert into public.contributions values('${user}',25)`);
assert.equal((await profile()).supporter.pending,'BEATER');
assert.equal(await frame(),'1:3:free');
assert.equal((await claim()).rank,'BEATER');
assert.equal(await frame(),'rank:BEATER');
assert.deepEqual((await value("select public.ts_member_profile('x')")).looks,{name:'BEATER'});
assert.equal(await notices(),3);
await db.exec(`update private.support_grants set tier='SUPPORTER' where user_id='${user}'`);
assert.equal(await notices(),3);
assert.equal((await value('select public.set_support_rank_style(false)')).ok,true);
assert.equal(await frame(),'1:3:free');
assert.equal((await value('select public.set_support_rank_style(true)')).ok,true);
assert.equal(await frame(),'rank:BEATER');
await db.exec(`delete from public.contributions where amount=25`);
assert.equal((await profile()).supporter.pending,'SUPPORTER');
assert.equal(await frame(),'1:3:free');
assert.equal((await value('select public.set_support_rank_style(true)')).ok,false);
assert.equal((await claim()).rank,'SUPPORTER');
assert.equal(await notices(),4);
await db.exec("select set_config('app.user','',false)");
assert.equal((await claim()).ok,false);
await db.close();
console.log('Support rank upgrades, claim-once, exclusive cosmetics, fallback and authorization passed.');
