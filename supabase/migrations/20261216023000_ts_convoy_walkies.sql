create schema if not exists ts_radio;
revoke all on schema ts_radio from public,anon,authenticated;
create table ts_radio.live (
 person uuid primary key references auth.users(id) on delete cascade,
 route uuid not null references public.routes(id) on delete cascade,
 team text not null, token uuid not null unique, seen timestamptz not null default now()
);
create table ts_radio.tail (
 route uuid references public.routes(id) on delete cascade, team text,
 person uuid not null references auth.users(id) on delete cascade, primary key(route,team)
);
alter table ts_radio.live enable row level security;
alter table ts_radio.tail enable row level security;
create index live_route_team on ts_radio.live(route,team);

create view ts_radio.roster as
select l.*,s.is_leader,p.alias,
 'tswalk:'||l.token::text||':'||md5((select string_agg(a.user_id::text,',' order by a.user_id)
 from public.route_signups a where a.route_id=l.route and a.convoy=l.team)) as channel
from ts_radio.live l join public.route_signups s on s.route_id=l.route and s.user_id=l.person and s.convoy=l.team
join public.profiles p on p.id=l.person
join public.routes r on r.id=l.route
where l.seen>now()-interval '28 seconds' and r.date >= (now() at time zone 'Europe/Madrid')::date-1;

create function ts_radio.permitted(topic_name text, sending boolean) returns boolean language sql stable security definer set search_path=''
as $$
 select exists(select 1 from ts_radio.roster sender join ts_radio.roster listener
 on listener.route=sender.route and listener.team=sender.team
 where listener.person=auth.uid() and sender.channel=topic_name and (not sending or sender.person=listener.person))
$$;
revoke all on function ts_radio.permitted(text,boolean) from public;
grant usage on schema ts_radio to authenticated;
grant execute on function ts_radio.permitted(text,boolean) to authenticated;
revoke all on all tables in schema ts_radio from public,anon,authenticated;
create policy ts_walk_listen on realtime.messages for select to authenticated
 using (extension='broadcast' and ts_radio.permitted((select realtime.topic()),false));
create policy ts_walk_speak on realtime.messages for insert to authenticated
 with check (extension='broadcast' and ts_radio.permitted((select realtime.topic()),true));

create function public.ts_walk(p_action text, p_route uuid default null, p_token uuid default null, p_tail uuid default null)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare me uuid:=auth.uid(); grp text; chief boolean; peers jsonb;
begin
 if me is null then raise exception 'Inicia sesión'; end if;
 if p_action='list' then
 return jsonb_build_object('ok',true,'rooms',coalesce((select jsonb_agg(jsonb_build_object('id',r.id,'name',r.title,'day',r.date,'team',s.convoy) order by r.date)
 from public.route_signups s join public.routes r on r.id=s.route_id where s.user_id=me and nullif(trim(s.convoy),'') is not null and r.date >= (now() at time zone 'Europe/Madrid')::date-1),'[]'::jsonb));
 end if;
 if p_action='leave' then
 delete from ts_radio.live where person=me and token=p_token;
 return jsonb_build_object('ok',true);
 end if;
 select s.convoy,s.is_leader into grp,chief from public.route_signups s join public.routes r on r.id=s.route_id
 where s.user_id=me and s.route_id=p_route and r.date >= (now() at time zone 'Europe/Madrid')::date-1;
 if nullif(trim(grp),'') is null or p_token is null then raise exception 'Convoy no asignado'; end if;
 if p_action='join' then
 delete from ts_radio.live where seen<now()-interval '2 minutes';
 insert into ts_radio.live(person,route,team,token) values(me,p_route,grp,p_token)
 on conflict(person) do update set route=excluded.route,team=excluded.team,token=excluded.token,seen=now();
 elsif p_action in ('pulse','tail') then
 update ts_radio.live set seen=now() where person=me and route=p_route and team=grp and token=p_token;
 if not found then return jsonb_build_object('ok',false,'error','La sesión ha cambiado. Vuelve a entrar.'); end if;
 if p_action='tail' then
 if not coalesce(chief,false) then raise exception 'Solo el líder'; end if;
 if p_tail is null then delete from ts_radio.tail where route=p_route and team=grp;
 else
 insert into ts_radio.tail(route,team,person) select p_route,grp,x.person from ts_radio.roster x
 where x.route=p_route and x.team=grp and x.token=p_tail and not x.is_leader
 on conflict(route,team) do update set person=excluded.person;
 if not found then raise exception 'Miembro desconectado'; end if;
 end if;
 end if;
 else raise exception 'Acción desconocida'; end if;
 select jsonb_agg(jsonb_build_object('token',x.token,'topic',x.channel,'alias',x.alias,'role',case when x.is_leader then 'Líder' when t.person=x.person then 'Cierre' else 'Piloto' end) order by x.is_leader desc,x.alias)
 into peers from ts_radio.roster x left join ts_radio.tail t on t.route=x.route and t.team=x.team
 where x.route=p_route and x.team=grp;
 return jsonb_build_object('ok',true,'peers',coalesce(peers,'[]'::jsonb),'team',grp);
end
$$;
revoke all on function public.ts_walk(text,uuid,uuid,uuid) from public,anon;
grant execute on function public.ts_walk(text,uuid,uuid,uuid) to authenticated;