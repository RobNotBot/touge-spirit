create table ts_radio.fixed_members (
 person uuid primary key references public.profiles(id) on delete cascade,
 num integer not null check(num between 1 and 7)
);
create table ts_radio.fixed_live (
 person uuid primary key references public.profiles(id) on delete cascade,
 num integer not null check(num between 1 and 7),
 token uuid not null unique, seen timestamptz not null default now(),
 stream_id uuid not null default gen_random_uuid()
);
alter table ts_radio.fixed_members enable row level security;
alter table ts_radio.fixed_live enable row level security;
create view ts_radio.fixed_online as
 select l.*,p.alias,p.is_admin,'tsfixed:'||l.stream_id as topic
 from ts_radio.fixed_live l join public.profiles p on p.id=l.person
 left join ts_radio.fixed_members m on m.person=l.person
 where (p.is_admin or m.num=l.num) and l.seen>now()-interval '28 seconds';
revoke all on ts_radio.fixed_members,ts_radio.fixed_live,ts_radio.fixed_online from public,anon,authenticated;

create function ts_radio.fixed_allowed(t text,writing boolean) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from ts_radio.fixed_online a join ts_radio.fixed_online b using(num)
 where a.person=auth.uid() and b.topic=t and (not writing or a.person=b.person))
$$;
revoke all on function ts_radio.fixed_allowed(text,boolean) from public,anon;
grant execute on function ts_radio.fixed_allowed(text,boolean) to authenticated;
create policy fixed_listen on realtime.messages for select to authenticated using
 (extension='broadcast' and ts_radio.fixed_allowed((select realtime.topic()),false));
create policy fixed_transmit on realtime.messages for insert to authenticated with check
 (extension='broadcast' and ts_radio.fixed_allowed((select realtime.topic()),true));

create function public.ts_fixed_radio(p_action text,p_num integer default null,p_token uuid default null,p_member uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); admin_ok boolean; assigned integer; old_num integer; members jsonb; channels jsonb;
begin
 select is_admin into admin_ok from public.profiles where id=uid;
 if not found then raise exception 'Inicia sesión'; end if;
 if p_action='leave' then
  delete from ts_radio.fixed_live where person=uid and token=p_token;
  return jsonb_build_object('ok',true);
 end if;
 if p_action='assign' then
  if admin_ok is not true then raise exception 'Solo administración'; end if;
  perform 1 from public.profiles where id=p_member and is_admin is not true for update;
  if not found then raise exception 'Selecciona un miembro'; end if;
  select num into old_num from ts_radio.fixed_members where person=p_member;
  if old_num is distinct from p_num then
   delete from ts_radio.fixed_members where person=p_member;
   delete from ts_radio.fixed_live where person=p_member;
   update ts_radio.fixed_live set stream_id=gen_random_uuid() where num=old_num;
   if p_num is not null then insert into ts_radio.fixed_members values(p_member,p_num); end if;
  end if;
 end if;
 select num into assigned from ts_radio.fixed_members where person=uid;
 if p_action in ('list','assign') then
  if admin_ok then
   select jsonb_agg(jsonb_build_object('id',p.id,'alias',coalesce(nullif(p.alias,''),'Sin alias'),'num',m.num) order by lower(p.alias),p.id)
   into members from public.profiles p left join ts_radio.fixed_members m on m.person=p.id where p.is_admin is not true;
  end if;
  select jsonb_agg(jsonb_build_object('num',n,'count',(select count(*) from ts_radio.fixed_online where num=n)) order by n)
   into channels from generate_series(1,7) n where admin_ok or n=assigned;
  return jsonb_build_object('ok',true,'channels',coalesce(channels,'[]'::jsonb),'members',coalesce(members,'[]'::jsonb));
 end if;
 if p_num is null or p_num not between 1 and 7 or p_token is null or (admin_ok is not true and assigned is distinct from p_num)
 then return jsonb_build_object('ok',false,'error','Canal no asignado'); end if;
 if p_action='join' then
  insert into ts_radio.fixed_live(person,num,token) values(uid,p_num,p_token)
  on conflict(person) do update set num=p_num,token=p_token,seen=now(),stream_id=gen_random_uuid();
 elsif p_action='pulse' then
  update ts_radio.fixed_live set seen=now() where person=uid and token=p_token and num=p_num and seen>now()-interval '28 seconds';
  if not found then return jsonb_build_object('ok',false,'error','Sesión caducada'); end if;
 else raise exception 'Acción desconocida'; end if;
 return jsonb_build_object('ok',true,'team',p_num::text,'peers',coalesce((select jsonb_agg(jsonb_build_object('token',token,'topic',topic,'alias',alias,'role',case when is_admin then 'Admin' else 'Piloto' end) order by is_admin desc,alias) from ts_radio.fixed_online where num=p_num),'[]'::jsonb));
end $$;
revoke all on function public.ts_fixed_radio(text,integer,uuid,uuid) from public,anon;
grant execute on function public.ts_fixed_radio(text,integer,uuid,uuid) to authenticated;