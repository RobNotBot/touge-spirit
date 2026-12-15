alter table public.season_levels drop constraint season_levels_free_type_check,
 add constraint season_levels_free_type_check check (free_type in ('titulo','insignia','marco','ventaja','objeto','banner'));
CREATE OR REPLACE FUNCTION public.admin_save_level(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_s     int := (select id from public.seasons where is_active limit 1);
  v_level int := nullif(p ->> 'level', '')::int;
  v_xp    int := coalesce(nullif(p ->> 'xp', '')::int, 100);
  t       text;
  v_r     jsonb;
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if v_level is null or v_level not between 1 and 100 then return json_build_object('ok', false, 'error', 'Nivel no válido.'); end if;
  if v_xp not between 1 and 10000 then return json_build_object('ok', false, 'error', 'La XP del nivel tiene que estar entre 1 y 10000.'); end if;
  foreach t in array array['free', 'premium'] loop
    v_r := p -> t;
    if v_r ->> 'type' = 'banner' and (v_s <> 1 or v_level <> 4 or t <> 'free') then
      return json_build_object('ok',false,'error','Este banner solo está disponible en el nivel 4 de la primera temporada.');
    end if;
    if v_r is not null and jsonb_typeof(v_r) = 'object' and nullif(trim(coalesce(v_r ->> 'name', '')), '') is not null then
      if coalesce(v_r ->> 'type', '') not in ('titulo', 'insignia', 'marco', 'banner', 'ventaja', 'objeto') then
        return json_build_object('ok', false, 'error', 'Elige el tipo de cada recompensa.');
      end if;
      if v_r -> 'image' is not null and jsonb_typeof(v_r -> 'image') = 'object'
         and not ((v_r -> 'image' ->> 'src') ~ '^(p/[0-9a-f-]{36}/[0-9a-f-]{36}|/img/recompensas/[a-z0-9/-]{1,80})$'
                  and coalesce(jsonb_typeof(v_r -> 'image' -> 'gallery'), 'array') = 'array'
                  and not exists (select 1 from jsonb_array_elements_text(coalesce(v_r -> 'image' -> 'gallery', '[]')) g
                                   where g !~ '^(p/[0-9a-f-]{36}/[0-9a-f-]{36}|/img/recompensas/[a-z0-9/-]{1,80})$')) then
        return json_build_object('ok', false, 'error', 'La imagen no es válida.');
      end if;
    end if;
  end loop;
  insert into public.season_levels (season_id, level, title, xp, free_reward, free_type, free_image, free_photo,
                                    premium_reward, premium_type, premium_image, premium_photo)
  values (v_s, v_level, coalesce(nullif(trim(coalesce(p ->> 'title', '')), ''), 'Nivel ' || v_level), v_xp,
          nullif(trim(coalesce(p -> 'free' ->> 'name', '')), ''), nullif(p -> 'free' ->> 'type', ''),
          case when jsonb_typeof(p -> 'free' -> 'image') = 'object' then p -> 'free' -> 'image' end, coalesce((p -> 'free' ->> 'photo')::boolean, false),
          nullif(trim(coalesce(p -> 'premium' ->> 'name', '')), ''), nullif(p -> 'premium' ->> 'type', ''),
          case when jsonb_typeof(p -> 'premium' -> 'image') = 'object' then p -> 'premium' -> 'image' end, coalesce((p -> 'premium' ->> 'photo')::boolean, false))
  on conflict (season_id, level) do update
     set title = excluded.title, xp = excluded.xp, free_reward = excluded.free_reward, free_type = excluded.free_type,
         free_image = excluded.free_image, free_photo = excluded.free_photo, premium_reward = excluded.premium_reward,
         premium_type = excluded.premium_type, premium_image = excluded.premium_image, premium_photo = excluded.premium_photo;
  return json_build_object('ok', true);
end;
$function$;
CREATE OR REPLACE FUNCTION public.claim_reward(p_level integer, p_track text, p_photo jsonb DEFAULT NULL::jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
          case when v_type in ('titulo', 'insignia', 'marco', 'banner') then now() end)
  on conflict do nothing;
  if not found then return json_build_object('ok', false, 'error', 'Ya la habías reclamado.'); end if;
  if v_type not in ('titulo', 'insignia', 'marco', 'banner') then
    perform public.notify_admins((select alias from public.profiles where id = v_user) || ' ha reclamado «' || v_name || '» (nivel ' || p_level || '). Entrégasela.', '#pase');
  end if;
  return json_build_object('ok', true, 'digital', v_type in ('titulo', 'insignia', 'marco', 'banner'), 'name', v_name);
end;
$function$;
CREATE OR REPLACE FUNCTION public.member_inventory(p_user uuid)
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    'titles', (select coalesce(json_agg(distinct regexp_replace(name, '^T[ií]tulo:\s*', '')), '[]'::json) from lv where type = 'titulo'),
    'badges', (select coalesce(json_agg(json_build_object('name', name, 'season', season)), '[]'::json)
                 from (select name, season from lv where type = 'insignia' union all select name, season from ms where type = 'insignia') b),
    'banners', (select coalesce(json_agg(season_id || ':' || level || ':' || track), '[]'::json) from lv where type='banner'),
    'frames', (select coalesce(json_agg(json_build_object('key', season_id || ':' || level || ':' || track, 'name', name, 'level', level, 'season', season)
                                        order by season_id, level), '[]'::json) from lv where type = 'marco'));
$function$;
CREATE OR REPLACE FUNCTION public.reward_state(p_reached boolean, p_type text, p_claimed timestamp with time zone, p_delivered timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
AS $function$
  select case when p_claimed is not null and (p_delivered is not null or p_type in ('titulo', 'insignia', 'marco', 'banner')) then 'done'
              when p_claimed is not null then 'pending'
              when p_reached then 'available'
              else 'locked' end;
$function$;
do $$
begin
 update public.season_levels set free_reward='Un Minecraft navideño',free_type='banner',free_image=null,free_photo=false
 where season_id=1 and level=4 and premium_reward is null and free_type='marco' and free_reward='Marco de Perfil';
 if not found then raise exception 'Revisar nivel 4'; end if;
end $$;