-- Cosmetic account awards only: no permissions or admin roles are granted.
begin;
create table if not exists ts_titles.badge_awards (
 person uuid references public.profiles(id) on delete cascade,
 badge text not null check (badge in ('Desarrollador web','Administrador')),
 earned_on date not null default ((now() at time zone 'Europe/Madrid')::date),
 primary key(person,badge)
);
alter table ts_titles.badge_awards enable row level security;
revoke all on ts_titles.badge_awards from public,anon,authenticated;
-- Refuse ambiguous aliases rather than award a badge to a wrong account.
do $verify$
declare alias_name text;
begin
 foreach alias_name in array array['ghosty','rob','kino'] loop
  if (select count(*) from public.profiles where lower(trim(alias))=alias_name) <> 1 then
   raise exception 'Expected exactly one profile for badge recipient %', alias_name;
  end if;
 end loop;
end;
$verify$;
insert into ts_titles.badge_awards(person,badge)
select p.id,v.badge from (values
 ('ghosty','Desarrollador web'),('rob','Desarrollador web'),
 ('ghosty','Administrador'),('rob','Administrador'),('kino','Administrador')
) v(alias,badge) join public.profiles p on lower(trim(p.alias))=v.alias
on conflict do nothing;
CREATE OR REPLACE FUNCTION public.member_inventory(p_user uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with lv as (
    select c.season_id, c.level, c.track, s.name as season, (c.claimed_at at time zone 'Europe/Madrid')::date as earned_on,
           case when c.track = 'free' then l.free_reward else l.premium_reward end as name,
           case when c.track = 'free' then l.free_type else l.premium_type end as type
      from public.reward_claims c
      join public.season_levels l on l.season_id = c.season_id and l.level = c.level
      join public.seasons s on s.id = c.season_id
     where c.user_id = p_user),
  ms as (
    select m.reward as name, m.reward_type as type, s.name as season, (mc.claimed_at at time zone 'Europe/Madrid')::date as earned_on
      from public.mission_claims mc join public.missions m on m.id = mc.mission_id join public.seasons s on s.id = mc.season_id
     where mc.user_id = p_user and m.reward is not null)
  select json_build_object(
    'titles', (select coalesce(json_agg(distinct regexp_replace(name, '^T[ií]tulo:\s*', '')), '[]'::json) from (select name from lv where type='titulo' union all select title from ts_titles.awards where person=p_user) earned),
    'badges', (select coalesce(json_agg(json_build_object('name', name, 'season', season, 'earned_on', earned_on)), '[]'::json)
                 from (select name, season, earned_on from lv where type = 'insignia' union all select name, season, earned_on from ms where type = 'insignia' union all select badge, 'Equipo Touge Spirit', earned_on from ts_titles.badge_awards where person=p_user) b),
    'banners', (select coalesce(json_agg(season_id || ':' || level || ':' || track), '[]'::json) from lv where type='banner'),
    'frames', (select coalesce(json_agg(json_build_object('key', season_id || ':' || level || ':' || track, 'name', name, 'level', level, 'season', season)
                                        order by season_id, level), '[]'::json) from lv where type = 'marco'));
$function$
;
commit;
