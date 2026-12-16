create or replace function ts_push.rewards(person uuid) returns jsonb language sql stable set search_path='' as $$
 select coalesce((select jsonb_build_object('season',s.id,'level',public.member_level(person,s.id))
 from public.seasons s where is_active limit 1),'{}'::jsonb)
$$;
create or replace function public.ts_push_device(p_action text,p_endpoint text default '',p_keys jsonb default null)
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
 if p_action='test' and previous>now()-interval '20 seconds' then raise exception 'Espera 20 segundos antes de repetir';end if;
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
 if p_action='test' then
 update ts_push.devices set registered=now(),attempts=0,retry=now(),pending=jsonb_build_object('id',gen_random_uuid(),'title','Touge Spirit','body','Avisos activados en este dispositivo.','link','#perfil') where person=me and endpoint=p_endpoint;
 perform ts_push.wake();
 else
 update ts_push.devices set registered=now()-interval '21 seconds',pending=null,attempts=0 where person=me and endpoint=p_endpoint;
 end if;
 return jsonb_build_object('ok',true);
end $$;

create or replace function ts_push.tick() returns void language plpgsql set search_path='' as $$
declare d ts_push.devices; state jsonb; sid int; old_level int; lvl int; msg text; heading text;
begin
 for d in select * from ts_push.devices where pending is null for update skip locked loop
 state:=ts_push.rewards(d.person);
 sid:=(state->>'season')::int;
 if sid is null then continue;end if;
 lvl:=(state->>'level')::int;
 old_level:=case when d.snapshot->>'season'=sid::text then (d.snapshot->>'level')::int else 0 end;
 if lvl<=old_level and d.snapshot->>'season'=sid::text then continue;end if;
 select string_agg('Nivel '||lv||' · '||names,' / ' order by lv desc) into msg from (
 select (l->>'level')::int lv,string_agg(case
 when sid=1 and (l->>'level')::int=6 and l->t->>'type'='marco' then 'Banner Puerto de Luna'
 when sid=1 and lower(l->t->>'name')='insignia lvl.5' then 'Insignia Reno de bronce'
 when sid=1 and lower(l->t->>'name')='insignia lvl.10' then 'Insignia Nariz de rubí'
 when sid=1 and lower(l->t->>'name')='insignia lvl.15' then 'Insignia Dulce Navidad'
 when sid=1 and lower(l->t->>'name')='insignia lvl.20' then 'Insignia Temporada 1'
 else l->t->>'name' end, ' + ' order by t) names
 from json_array_elements(public.pass_track(d.person,sid)) l cross join unnest(array['free','premium']) t
 where (l->>'level')::int>old_level and (l->>'level')::int<=lvl and l->t->>'state'='available'
 group by 1) eligible;
 heading:='¡Has subido al nivel '||lvl||'!';
 update ts_push.devices set snapshot=state,attempts=0,retry=now(),pending=case when msg is not null then
 jsonb_build_object('id',gen_random_uuid(),'title',heading,'body','Ya puedes reclamar · '||left(msg,160),'link','#pase') end where id=d.id;
 end loop;
 if exists(select from ts_push.devices where pending is not null and retry<=now()) then perform ts_push.wake();end if;
end $$;
update ts_push.devices set snapshot=ts_push.rewards(person),pending=null;
select cron.schedule('ts_web_push','* * * * *','select ts_push.tick();');