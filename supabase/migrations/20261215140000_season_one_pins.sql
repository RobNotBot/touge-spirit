-- Conservar las reclamaciones históricas y publicar solo el día local.
-- Aplicar sobre las definiciones del esquema de este proyecto.
begin;
create or replace function public.member_inventory(p_user uuid)
returns json language sql stable security definer set search_path = ''
as $$
  with lv as (
    select c.season_id, c.level, c.track, c.claimed_at, s.name as season,
           case when c.track = 'free' then l.free_reward else l.premium_reward end as name,
           case when c.track = 'free' then l.free_type else l.premium_type end as type
      from public.reward_claims c
      join public.season_levels l on l.season_id = c.season_id and l.level = c.level
      join public.seasons s on s.id = c.season_id
     where c.user_id = p_user),
  ms as (
    select mc.claimed_at, m.reward as name, m.reward_type as type, s.name as season
      from public.mission_claims mc join public.missions m on m.id = mc.mission_id join public.seasons s on s.id = mc.season_id
     where mc.user_id = p_user and m.reward is not null)
  select json_build_object(
    'titles', (select coalesce(json_agg(distinct regexp_replace(name, '^T[ií]tulo:\s*', '')), '[]'::json) from (select name from lv where type = 'titulo' and lower(trim(regexp_replace(name, '^T[ií]tulo:\s*', '', 'i'))) <> 'fundador'
       union all select 'Fundador' from public.ts_founder where user_id = p_user) titles),
    'badges', (select coalesce(json_agg(json_build_object('name', name, 'season', season,
                 'earned_on', (claimed_at at time zone 'Europe/Madrid')::date)), '[]'::json)
                 from (select name, season, claimed_at from lv where type = 'insignia' union all select name, season, claimed_at from ms where type = 'insignia') b),
    'frames', (select coalesce(json_agg(json_build_object('key', season_id || ':' || level || ':' || track, 'name', name, 'level', level, 'season', season)
                                        order by season_id, level), '[]'::json) from lv where type = 'marco'));
$$;

create or replace function public.claim_reward(p_level int, p_track text, p_photo jsonb default null)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_s    int := (select id from public.seasons where is_active limit 1);
  v_l    public.season_levels;
  v_name text;
  v_type text;
  v_need boolean;
begin
  if v_user is null then return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.'); end if;
  select * into v_l from public.season_levels where season_id = v_s and level = p_level;
  if v_l.level is null or p_track not in ('free', 'premium') then return json_build_object('ok', false, 'error', 'Esa recompensa no existe.'); end if;
  if p_track = 'free' then v_name := v_l.free_reward; v_type := v_l.free_type; v_need := v_l.free_photo;
  else v_name := v_l.premium_reward; v_type := v_l.premium_type; v_need := v_l.premium_photo; end if;
  if p_level = 3 and p_track = 'free' and lower(trim(v_name)) in ('insignia de temporada','insignia de temporada 1')
     and exists (select 1 from public.seasons where id = v_s and lower(trim(name)) = 'temporada 1') then
    return json_build_object('ok',false,'error','Esta insignia ya no está disponible.');
  end if;
  if v_name is null then return json_build_object('ok', false, 'error', 'Ese nivel no tiene recompensa ' || case when p_track = 'free' then 'gratis.' else 'premium.' end); end if;
  if public.member_level(v_user, v_s) < p_level then return json_build_object('ok', false, 'error', 'Todavía no has llegado a ese nivel.'); end if;
  if p_track = 'premium' and not exists (select 1 from public.season_passes where user_id = v_user and season_id = v_s) then
    return json_build_object('ok', false, 'error', 'Es una recompensa del pase premium.');
  end if;
  if v_need and not coalesce(jsonb_typeof(p_photo) = 'object' and (p_photo ->> 'src') ~ ('^c/' || v_user::text || '/[0-9a-f-]{36}$'), false) then
    return json_build_object('ok', false, 'error', 'Esta recompensa necesita que adjuntes una foto.');
  end if;
  insert into public.reward_claims (user_id, season_id, level, track, photo,
                                    delivered_at)
  values (v_user, v_s, p_level, p_track, case when v_need then p_photo end,
          case when v_type in ('titulo', 'insignia', 'marco') then now() end)
  on conflict do nothing;
  if not found then return json_build_object('ok', false, 'error', 'Ya la habías reclamado.'); end if;
  if v_type not in ('titulo', 'insignia', 'marco') then
    perform public.notify_admins((select alias from public.profiles where id = v_user) || ' ha reclamado «' || v_name || '» (nivel ' || p_level || '). Entrégasela.', '#pase');
  end if;
  return json_build_object('ok', true, 'digital', v_type in ('titulo', 'insignia', 'marco'), 'name', v_name);
end;
$$;
commit;
