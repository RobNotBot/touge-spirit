-- Ejecutar una vez en instalaciones existentes. No asigna el título por alias.
-- Distinción única. Solo se asigna desde el editor SQL al UUID verificado del fundador.
create table if not exists public.ts_founder (
  singleton boolean primary key default true check (singleton),
  user_id uuid unique not null references public.profiles(id) on delete cascade
);
alter table public.ts_founder enable row level security;
revoke all on public.ts_founder from public, anon, authenticated;

create or replace function public.member_inventory(p_user uuid)
returns json language sql stable security definer set search_path = ''
as $$
  with lv as (
    select c.season_id, c.level, c.track, s.name as season,
           case when c.track = 'free' then l.free_reward else l.premium_reward end as name,
           case when c.track = 'free' then l.free_type else l.premium_type end as type
      from public.reward_claims c
      join public.season_levels l on l.season_id = c.season_id and l.level = c.level
      join public.seasons s on s.id = c.season_id
     where c.user_id = p_user),
  ms as (
    select m.reward as name, m.reward_type as type, s.name as season
      from public.mission_claims mc join public.missions m on m.id = mc.mission_id join public.seasons s on s.id = mc.season_id
     where mc.user_id = p_user and m.reward is not null)
  select json_build_object(
    'titles', (select coalesce(json_agg(distinct regexp_replace(name, '^T[ií]tulo:\s*', '')), '[]'::json) from (select name from lv where type = 'titulo' and lower(trim(regexp_replace(name, '^T[ií]tulo:\s*', '', 'i'))) <> 'fundador'
       union all select 'Fundador' from public.ts_founder where user_id = p_user) titles),
    'badges', (select coalesce(json_agg(json_build_object('name', name, 'season', season)), '[]'::json)
                 from (select name, season from lv where type = 'insignia' union all select name, season from ms where type = 'insignia') b),
    'frames', (select coalesce(json_agg(json_build_object('key', season_id || ':' || level || ':' || track, 'name', name, 'level', level, 'season', season)
                                        order by season_id, level), '[]'::json) from lv where type = 'marco'));
$$;

-- Título que se muestra: el elegido (si lo tiene) o el último que reclamó
create or replace function public.member_title(p_user uuid)
returns text language plpgsql stable security definer set search_path = ''
as $$
declare
  v_pick   text := (select title from public.profiles where id = p_user);
  v_titles json := public.member_inventory(p_user) -> 'titles';
begin
  if v_pick is not null and exists (select 1 from json_array_elements_text(v_titles) t where t = v_pick) then
    return v_pick;
  end if;
  return (select regexp_replace(case when c.track = 'free' then l.free_reward else l.premium_reward end, '^T[ií]tulo:\s*', '')
            from public.reward_claims c join public.season_levels l on l.season_id = c.season_id and l.level = c.level
           where c.user_id = p_user and lower(trim(regexp_replace(case when c.track = 'free' then l.free_reward else l.premium_reward end, '^T[ií]tulo:\s*', '', 'i'))) <> 'fundador'
             and (case when c.track = 'free' then l.free_type else l.premium_type end) = 'titulo'
           order by c.claimed_at desc limit 1);
end;
$$;

-- Tras verificar el UUID en Authentication, sustituir el marcador y ejecutar el bloque:
-- begin;
-- insert into public.ts_founder(user_id) values ('<UUID>');
-- update public.profiles set title='Fundador' where id=(select user_id from public.ts_founder);
-- commit;
