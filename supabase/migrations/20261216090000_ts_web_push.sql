create extension if not exists pg_net with schema extensions;
create schema ts_push;
revoke all on schema ts_push from public, anon, authenticated;
create table ts_push.signing (id int primary key check(id=1), pair jsonb not null);
create table ts_push.tickets (token uuid primary key default gen_random_uuid(), created timestamptz default now());
create table ts_push.devices (
 id uuid primary key default gen_random_uuid(),
 person uuid not null references auth.users(id) on delete cascade,
 endpoint text unique not null, keys jsonb not null, registered timestamptz default now(),
 cursor_id bigint not null default 0, snapshot jsonb not null default '{}',
 pending jsonb, attempts int not null default 0, retry timestamptz not null default now()
);
create index ts_push_person on ts_push.devices(person);
alter table ts_push.devices enable row level security;
alter table ts_push.signing enable row level security;
alter table ts_push.tickets enable row level security;
revoke all on all tables in schema ts_push from public,anon,authenticated;

create function ts_push.rewards(person uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce(jsonb_object_agg(k,v),'{}'::jsonb) from (
 select s.id||':m:'||(m->>'code') k,jsonb_build_object('name',m->>'reward','link','#misiones') v
 from public.seasons s cross join lateral json_array_elements(public.member_missions(person,s.id)) m
 where s.is_active and m->>'state'='available' and m->>'reward' is not null
 union all
 select s.id||':'||track||':'||(l->>'level'),jsonb_build_object('name','Nivel '||(l->>'level')||' · '||(l->track->>'name'),'link','#pase')
 from public.seasons s cross join lateral json_array_elements(public.pass_track(person,s.id)) l
 cross join unnest(array['free','premium']) track
 where s.is_active and l->track->>'state'='available'
 ) r
$$;

create function ts_push.wake() returns bigint language plpgsql set search_path='' as $$
declare ticket uuid;
begin
 delete from ts_push.tickets where created<now()-interval '2 minutes';
 insert into ts_push.tickets default values returning token into ticket;
 return net.http_post(url:='https://lrpshtsygwowxzcolexa.supabase.co/functions/v1/ts-web-push',
 body:=jsonb_build_object('ticket',ticket),timeout_milliseconds:=25000);
end $$;

create function public.ts_push_device(p_action text,p_endpoint text default '',p_keys jsonb default null)
 returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid:=auth.uid(); pub text; prizes jsonb; last_id bigint; previous timestamptz;
begin
 if me is null then raise exception 'Inicia sesión';end if;
 select pair->>'publicKey' into pub from ts_push.signing;
 if p_action='status' then return jsonb_build_object('ok',true,'key',pub,'active',
  exists(select from ts_push.devices where person=me and endpoint=p_endpoint));end if;
 if p_action='remove' then
 delete from ts_push.devices where person=me and endpoint=p_endpoint;
 return jsonb_build_object('ok',true);
 end if;
 if p_action not in ('add','test') or p_action is null or pub is null then raise exception 'Acción no disponible'; end if;
 select registered into previous from ts_push.devices where person=me and endpoint=p_endpoint;
 if p_action='test' and previous is null then raise exception 'Activa los avisos';end if;
 if previous>now()-interval '20 seconds' then raise exception 'Espera 20 segundos antes de repetir';end if;
 if p_action='add' then
 if length(p_endpoint)>1800 or p_endpoint !~ '^https://(fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com|web[.]push[.]apple[.]com|[a-z0-9.-]+[.]notify[.]windows[.]com)/[a-zA-Z0-9_:/?=.%&+-]+$'
 or not coalesce((p_keys->>'p256dh') ~ '^B[a-zA-Z0-9_-]{86}$' and (p_keys->>'auth') ~ '^[a-zA-Z0-9_-]{22}$',false) then raise exception 'Suscripción no admitida';end if;
 if previous is null and (select count(*) from ts_push.devices where person=me)>=10 then raise exception 'Límite de dispositivos';end if;
 prizes:=ts_push.rewards(me);
 select coalesce(max(id),0) into last_id from public.notifications where user_id=me;
 insert into ts_push.devices(person,endpoint,keys,cursor_id,snapshot)
 values(me,p_endpoint,jsonb_build_object('p256dh',p_keys->>'p256dh','auth',p_keys->>'auth'),last_id,prizes)
 on conflict(endpoint) do update set person=me,keys=excluded.keys,cursor_id=last_id,snapshot=prizes,id=gen_random_uuid();
 end if;
 update ts_push.devices set registered=now(),attempts=0,retry=now(),pending=jsonb_build_object('id',gen_random_uuid(),'title','Touge Spirit','body','Avisos activados en este dispositivo.','link','#perfil') where person=me and endpoint=p_endpoint;
 perform ts_push.wake();
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.ts_push_device(text,text,jsonb) from public,anon;
grant execute on function public.ts_push_device(text,text,jsonb) to authenticated;

create function ts_push.tick() returns void language plpgsql set search_path='' as $$
declare d ts_push.devices; prizes jsonb; n bigint; num int; first_item jsonb; notice_link text; msg text;
begin
 for d in select * from ts_push.devices where pending is null for update skip locked loop
 prizes:=ts_push.rewards(d.person);
 select count(*),(jsonb_agg(value order by key))->0 into num,first_item from jsonb_each(prizes) where not (d.snapshot ? key);
 select id,link into n,notice_link from public.notifications where user_id=d.person and id>d.cursor_id and read_at is null order by id desc limit 1;
 if num>0 or n is not null then
 msg:=case when num>1 then 'Tienes '||num||' recompensas nuevas por reclamar.' when num=1 then 'Ya puedes reclamar '||(first_item->>'name')||'.' else 'Tienes novedades en la campana de Touge Spirit.' end;
 update ts_push.devices set snapshot=prizes,cursor_id=coalesce(n,d.cursor_id),attempts=0,retry=now(),
 pending=jsonb_build_object('id',gen_random_uuid(),'title',case when num>0 then 'Recompensa disponible' else 'Touge Spirit' end,'body',left(msg,160),'link',coalesce(first_item->>'link',notice_link,'#perfil')) where id=d.id;
 elsif prizes<>d.snapshot then update ts_push.devices set snapshot=prizes where id=d.id;end if;
 end loop;
 if exists(select from ts_push.devices where pending is not null and retry<=now()) then perform ts_push.wake();end if;
end $$;

create function public.ts_push_batch(p_ticket uuid,p_pair jsonb) returns jsonb language plpgsql security definer set search_path='' as $$
declare items jsonb;
begin
 delete from ts_push.tickets where token=p_ticket and created>now()-interval '2 minutes';
 if not found then return null;end if;
 insert into ts_push.signing values(1,p_pair) on conflict do nothing;
 with batch as (select id from ts_push.devices where pending is not null and retry<=now() order by retry limit 40 for update skip locked),
 sent as (update ts_push.devices d set attempts=attempts+1,retry=now()+interval '90 seconds' from batch b where d.id=b.id returning d.id,d.endpoint,d.keys,d.pending)
 select coalesce(jsonb_agg(to_jsonb(sent)),'[]'::jsonb) into items from sent;
 return jsonb_build_object('pair',(select pair from ts_push.signing),'items',items);
end $$;
create function public.ts_push_finish(p_device uuid,p_event text,p_status int) returns void language plpgsql security definer set search_path='' as $$
begin
 if p_status in (404,410) then delete from ts_push.devices where id=p_device and pending->>'id'=p_event;
 else update ts_push.devices set pending=null where id=p_device and pending->>'id'=p_event and (p_status between 200 and 299 or attempts>=5);end if;
end $$;
revoke all on function public.ts_push_batch(uuid,jsonb), public.ts_push_finish(uuid,text,int) from public,anon,authenticated;
grant execute on function public.ts_push_batch(uuid,jsonb), public.ts_push_finish(uuid,text,int) to service_role;
revoke all on all functions in schema ts_push from public,anon,authenticated;