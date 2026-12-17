import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

// Exercise the existing production migration in an isolated database. No real
// accounts, assignments, sessions or Realtime subscriptions are touched.
const db=new PGlite();
const admin='11111111-1111-4111-8111-111111111111';
const pilot='22222222-2222-4222-8222-222222222222';
const other='33333333-3333-4333-8333-333333333333';
const token='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const otherToken='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const newToken='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
try{
 await db.exec(`
 create role anon;
 create role authenticated;
 create schema auth;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid; $$;
 grant usage on schema auth to authenticated,anon;
 create schema realtime;
 create table realtime.messages(extension text);
 create function realtime.topic() returns text language sql stable as $$ select ''::text; $$;
 alter table realtime.messages enable row level security;
 create schema ts_radio;
 revoke all on schema ts_radio from public,anon,authenticated;
 grant usage on schema ts_radio to authenticated;
 create table public.profiles(id uuid primary key, alias text, is_admin boolean not null default false);
 insert into public.profiles values ('${admin}','Admin',true),('${pilot}','Piloto',false),('${other}','Otro',false);
 `);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261216193500_ts_fixed_radio_channels.sql',import.meta.url),'utf8'));
 async function as(id){await db.exec(`reset role; set role authenticated; select set_config('request.jwt.claim.sub','${id}',false);`);}
 async function rpc(action,num=null,session=null,member=null){
  return (await db.query('select public.ts_fixed_radio($1,$2,$3,$4) as data',[action,num,session,member])).rows[0].data;
 }
 await as(admin);
 const directory=await rpc('list');
 assert.deepEqual(directory.channels.map(c=>c.num),[1,2,3,4,5,6,7]);
 assert.deepEqual(directory.members.map(m=>m.id).sort(),[pilot,other].sort());
 await as(pilot);
 assert.deepEqual(await rpc('list'),{ok:true,channels:[],members:[]});
 await assert.rejects(()=>rpc('assign',3,null,pilot),/Solo administración/);
 await assert.rejects(()=>db.query('select * from ts_radio.fixed_members'));
 await as(admin);
 await rpc('assign',3,null,pilot);
 await rpc('assign',3,null,other);
 await as(pilot);
 assert.deepEqual((await rpc('list')).channels.map(c=>c.num),[3]);
 assert.deepEqual((await rpc('list')).members,[]);
 assert.equal((await rpc('join',2,token)).ok,false);
 assert.equal((await rpc('join',3,token)).ok,true);
 await as(other);
 const joined=await rpc('join',3,otherToken);
 const oldTopic=joined.peers.find(p=>p.token===token).topic;
 assert.equal((await db.query('select ts_radio.fixed_allowed($1,false) as ok',[oldTopic])).rows[0].ok,true);
 await as(admin);
 assert.equal((await rpc('assign',3,null,pilot)).ok,true); // unchanged assignments leave the call alone
 await assert.rejects(()=>rpc('assign',8,null,pilot),/check constraint/);
 await as(pilot);
 assert.equal((await rpc('pulse',3,token)).ok,true);
 await as(admin);
 await rpc('assign',7,null,pilot);
 await as(pilot);
 assert.deepEqual((await rpc('list')).channels.map(c=>c.num),[7]);
 assert.equal((await rpc('pulse',3,token)).ok,false);
 assert.equal((await rpc('join',3,newToken)).ok,false);
 assert.equal((await rpc('join',7,newToken)).ok,true);
 await as(other);
 assert.equal((await db.query('select ts_radio.fixed_allowed($1,false) as ok',[oldTopic])).rows[0].ok,false);
 await as(admin);
 await rpc('assign',null,null,pilot);
 await as(pilot);
 assert.equal((await rpc('pulse',7,newToken)).ok,false);
 assert.deepEqual((await rpc('list')).channels,[]);
 await db.exec('reset role; set role anon;');
 await assert.rejects(()=>rpc('list'));
 console.log('PASS: admin directory, member-only channel access, assignment, move, remove, no auto-join, old topic revocation, unauthorised assignment/read rejected.');
}finally{await db.close()}
