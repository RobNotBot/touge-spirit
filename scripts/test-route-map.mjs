import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const db=new PGlite();
const org='11111111-1111-4111-8111-111111111111',leader='22222222-2222-4222-8222-222222222222',member='33333333-3333-4333-8333-333333333333',outsider='44444444-4444-4444-8444-444444444444';
const route='aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaaa',past='aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
await db.exec(`
create role anon;
create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid; $$;
grant usage on schema auth to authenticated,anon;
create table public.profiles(id uuid primary key,is_admin boolean not null default false,is_organizer boolean not null default false);
create table public.routes(id uuid primary key, kind text,date date);
create table public.route_signups(route_id uuid references routes(id),user_id uuid references profiles(id),convoy text,is_leader boolean,primary key(route_id,user_id));
insert into profiles values ('${org}',true,false),('${leader}',false,false),('${member}',false,false),('${outsider}',false,false);
insert into routes values ('${route}','ruta',(now() at time zone 'Europe/Madrid')::date),('${past}','ruta',(now() at time zone 'Europe/Madrid')::date-1);
insert into route_signups values ('${route}','${leader}','1',true),('${route}','${member}','1',false),('${past}','${leader}','1',true);
`);
await db.exec(await readFile(new URL('../supabase/route-map.sql',import.meta.url),'utf8'));
async function as(id){await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${id}',false);`);}
async function rpc(name,args){let r=await db.query('select public.'+name+'('+args+') as data');return r.rows[0].data;}
const rid="'"+route+"'";
await as(outsider);assert.equal((await rpc('ts_map_get',rid)).ok,false);
assert.equal((await rpc('ts_map_live',rid)).ok,false);
assert.equal((await rpc('ts_map_ping',rid+',36.84,-2.43,10')).ok,false);
await as(member);assert.equal((await rpc('ts_map_ping',rid+',36.84,-2.43,10')).ok,false);
assert.equal((await rpc('ts_map_save',rid+",'{\"points\":[[36.84,-2.43],[36.85,-2.44]],\"anchors\":[],\"source\":\"gpx\"}'")).ok,false);
await as(org);assert.equal((await rpc('ts_map_save',rid+",'{\"points\":[[36.84,-2.43],[36.85,-2.44]],\"anchors\":[],\"source\":\"gpx\"}'")).ok,true);
assert.equal((await rpc('ts_map_save',rid+",'{\"points\":[[360,-2.43],[36.85,-2.44]],\"anchors\":[],\"source\":\"gpx\"}'")).ok,false);
await as(member);const plan=(await rpc('ts_map_get',rid)).plan;assert.equal(plan.points[0][0],36.84);
await as(leader);assert.equal((await rpc('ts_map_ping',"'"+past+"',36.84,-2.43,10")).ok,false);
assert.equal((await rpc('ts_map_ping',rid+',36.84,-2.43,10')).ok,true);
// The previous three-second throttle must not block a normal 1 Hz GPS update.
await db.exec("reset role; update ts_route_map.positions set updated_at=now()-interval '1 second'");
await as(leader);assert.equal((await rpc('ts_map_ping',rid+',36.841,-2.431,10')).ok,true);
await as(member);const positions=(await rpc('ts_map_live',rid)).positions;assert.equal(positions.length,1);assert.equal(positions[0].convoy,'1');assert.equal(positions[0].lat,36.841);assert.equal(positions[0].leader_id,undefined);
await as(outsider);assert.equal((await rpc('ts_map_live',rid)).ok,false);
await as(leader);assert.equal((await rpc('ts_map_stop',rid)).ok,true);
await as(member);assert.equal((await rpc('ts_map_live',rid)).positions.length,0);
await as(leader);await rpc('ts_map_ping',rid+',36.84,-2.43,10');
await db.exec("reset role; update ts_route_map.positions set updated_at=now()-interval '1 minute'");
await as(member);assert.equal((await rpc('ts_map_live',rid)).positions.length,0);
await db.exec("reset role; set role anon;");
await assert.rejects(()=>rpc('ts_map_get',rid));
await db.exec("reset role; set role authenticated;");
await assert.rejects(()=>db.query('select * from ts_route_map.positions'));
console.log('PASS: permissions, saved geometry, GPS leader-only, opt-out, stale expiry, private table and activity day.');
await db.close();
