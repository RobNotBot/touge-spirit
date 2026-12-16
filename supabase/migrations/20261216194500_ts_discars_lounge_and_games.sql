create table ts_radio.games(person uuid primary key references public.profiles(id) on delete cascade, games text[] not null);
create table ts_radio.lounge(person uuid primary key references public.profiles(id) on delete cascade,
 num int not null check(num between 1 and 3), token uuid unique not null, stream_id uuid not null default gen_random_uuid(),
 seen timestamptz not null default now(), mic boolean not null default false, deaf boolean not null default false);
alter table ts_radio.games enable row level security;
alter table ts_radio.lounge enable row level security;
revoke all on ts_radio.games,ts_radio.lounge from public,anon,authenticated;
create function ts_radio.lounge_allowed(t text,writing boolean) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from ts_radio.lounge a join ts_radio.lounge b using(num)
 where a.person=auth.uid() and 'discars:'||b.stream_id=t and least(a.seen,b.seen)>now()-interval '32 seconds' and (not writing or a.person=b.person))
$$;
revoke all on function ts_radio.lounge_allowed(text,boolean) from public,anon;
grant execute on function ts_radio.lounge_allowed(text,boolean) to authenticated;
create policy discars_listen on realtime.messages for select to authenticated using
 (extension='broadcast' and ts_radio.lounge_allowed((select realtime.topic()),false));
create policy discars_transmit on realtime.messages for insert to authenticated with check
 (extension='broadcast' and ts_radio.lounge_allowed((select realtime.topic()),true));

create function public.ts_discars(p_action text,p_num integer default null,p_token uuid default null,p_games text[] default null,p_mic boolean default false,p_deaf boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); old_room int; selected text[]; slots jsonb; members jsonb;
begin
 if uid is null or not exists(select from public.profiles where id=uid) then raise exception 'Inicia sesión'; end if;
 if p_action='people' then
  select jsonb_agg(jsonb_build_object('alias',p.alias,'avatar',p.avatar,'games',coalesce(g.games,'{}')) order by lower(p.alias)) into members
  from public.profiles p left join ts_radio.games g on g.person=p.id where p.is_public and p.id<>uid and nullif(trim(p.alias),'') is not null;
  return jsonb_build_object('ok',true,'people',coalesce(members,'[]'::jsonb));
 end if;
 if p_action='save' then
  if p_games is null or cardinality(p_games)>60 or array_position(p_games,null) is not null or not (p_games <@ array['Minecraft','R.E.P.O.','Counter-Strike 2','VALORANT','Overwatch 2','Genshin Impact','Wuthering Waves','Fortnite','League of Legends','Rocket League','Grand Theft Auto V','Assetto Corsa','Assetto Corsa Competizione','Forza Horizon 5','BeamNG.drive','CarX Drift Racing Online','Euro Truck Simulator 2','Need for Speed Heat','Need for Speed Unbound','F1 25','iRacing','The Crew Motorfest','Apex Legends','PUBG','Rainbow Six Siege','Call of Duty Warzone','Marvel Rivals','Rust','Dead by Daylight','Lethal Company','Phasmophobia','Among Us','Peak','Fall Guys','Roblox','Terraria','Stardew Valley','Palworld','ARK Survival Ascended','Elden Ring','Baldur’s Gate 3','Helldivers 2','Dota 2','World of Warcraft','Warframe','Sea of Thieves','DayZ','Project Zomboid','Left 4 Dead 2','Garry’s Mod','Los Sims 4','Monster Hunter Wilds','Dying Light 2','Battlefield 2042','Borderlands 3','VRChat']) then raise exception 'Selección no válida'; end if;
  insert into ts_radio.games values(uid,array(select distinct unnest(p_games))) on conflict(person) do update set games=excluded.games;
 end if;
 if p_action in ('save','init','rooms') then
  select games into selected from ts_radio.games where person=uid;
  select jsonb_agg((select count(*) from ts_radio.lounge where num=i and seen>now()-interval '32 seconds') order by i) into slots from generate_series(1,3) i;
  return jsonb_build_object('ok',true,'games',selected,'slots',slots);
 end if;
 if p_token is null then raise exception 'Falta sesión'; end if;
 perform pg_advisory_xact_lock(190624,337);
 with expired as (delete from ts_radio.lounge where seen<=now()-interval '32 seconds' returning num)
 update ts_radio.lounge set stream_id=gen_random_uuid() where num in(select num from expired) and seen>now()-interval '32 seconds';
 if p_action in ('join','leave') then
  delete from ts_radio.lounge where person=uid and (p_action='join' or token=p_token) returning num into old_room;
  update ts_radio.lounge set stream_id=gen_random_uuid() where num=old_room;
  if p_action='leave' then return jsonb_build_object('ok',true); end if;
  if (select count(*) from ts_radio.lounge where num=p_num)>=10 then return jsonb_build_object('ok',false,'error','Sala completa. Elige otra.'); end if;
  insert into ts_radio.lounge(person,num,token) values(uid,p_num,p_token);
 elsif p_action='pulse' then
  update ts_radio.lounge set seen=now(),mic=p_mic,deaf=p_deaf where person=uid and token=p_token and num=p_num;
  if not found then return jsonb_build_object('ok',false,'error','Sesión caducada'); end if;
 else raise exception 'Acción desconocida'; end if;
 select jsonb_agg(jsonb_build_object('alias',p.alias,'token',l.token,'topic','discars:'||l.stream_id,'mic',l.mic,'deaf',l.deaf) order by lower(p.alias))
 into members from ts_radio.lounge l join public.profiles p on p.id=l.person where l.num=p_num;
 return jsonb_build_object('ok',true,'peers',members,'team',p_num::text);
end $$;
revoke all on function public.ts_discars(text,integer,uuid,text[],boolean,boolean) from public,anon;
grant execute on function public.ts_discars(text,integer,uuid,text[],boolean,boolean) to authenticated;