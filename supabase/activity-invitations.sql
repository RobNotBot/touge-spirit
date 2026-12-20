-- Información pública opcional para invitaciones y ficha de actividad.
-- Las horas de salida no modifican el horario del QR ni las plazas.
begin;
alter table public.routes
  add column if not exists destination text check (char_length(destination) <= 120),
  add column if not exists meeting_point text check (char_length(meeting_point) <= 160),
  add column if not exists meeting_time text check (meeting_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  add column if not exists description text check (char_length(description) <= 600);

CREATE OR REPLACE FUNCTION public.admin_save_activity(p jsonb)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_id     uuid := nullif(p ->> 'id', '')::uuid;
  v_title  text := trim(coalesce(p ->> 'title', ''));
  v_kind   text := coalesce(nullif(p ->> 'kind', ''), 'ruta');
  v_xp     int;
  v_layout int;
  v_old    int;
  v_destination text := nullif(trim(coalesce(p ->> 'destination', '')), '');
  v_meeting_point text := nullif(trim(coalesce(p ->> 'meeting_point', '')), '');
  v_meeting_time text := nullif(trim(coalesce(p ->> 'meeting_time', '')), '');
  v_description text := nullif(trim(coalesce(p ->> 'description', '')), '');
  v_date   date;
  v_opens  timestamptz;
  v_closes timestamptz;
  v_season int := (select id from public.seasons where is_active limit 1);
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if v_season is null then return json_build_object('ok', false, 'error', 'No hay ninguna temporada activa.'); end if;
  begin
    v_date := (p ->> 'date')::date;
    v_opens := (p ->> 'opens')::timestamptz;
    v_closes := (p ->> 'closes')::timestamptz;
    v_xp := coalesce(nullif(p ->> 'xp', '')::int, 100);
    v_layout := nullif(p ->> 'layout_id', '')::int;
  exception when others then
    return json_build_object('ok', false, 'error', 'Revisa la fecha, las horas del check-in y la XP.');
  end;
  if char_length(v_title) not between 3 and 80 then return json_build_object('ok', false, 'error', 'El nombre tiene que tener entre 3 y 80 caracteres.'); end if;
  if char_length(v_destination) > 120 or char_length(v_meeting_point) > 160 or char_length(v_description) > 600
      or (v_meeting_time is not null and v_meeting_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$') then
    return json_build_object('ok', false, 'error', 'Revisa el destino, punto de encuentro, hora y descripción.');
  end if;
  if v_kind not in ('ruta', 'quedada', 'evento', 'benefico', 'exposicion', 'solidaria', 'otro') then return json_build_object('ok', false, 'error', 'Tipo de actividad no válido.'); end if;
  if v_xp not between 0 and 1000 then return json_build_object('ok', false, 'error', 'La XP tiene que estar entre 0 y 1000.'); end if;
  if v_date is null or v_opens is null or v_closes is null or v_closes <= v_opens then
    return json_build_object('ok', false, 'error', 'El check-in tiene que cerrarse después de abrirse.');
  end if;
  if v_layout is not null and not exists (select 1 from public.meeting_layouts where id = v_layout) then
    return json_build_object('ok', false, 'error', 'Ese punto de encuentro no existe.');
  end if;
  if v_id is null then
    insert into public.routes (season_id, title, kind, date, points, xp, counts, checkin_opens, checkin_closes, layout_id, destination, meeting_point, meeting_time, description)
    values (v_season, v_title, v_kind, v_date, 0, v_xp, v_xp > 0, v_opens, v_closes, v_layout, v_destination, v_meeting_point, v_meeting_time, v_description)
    returning id into v_id;
  else
    select layout_id into v_old from public.routes where id = v_id;
    update public.routes set title = v_title, kind = v_kind, date = v_date, xp = v_xp, counts = v_xp > 0,
           checkin_opens = v_opens, checkin_closes = v_closes, layout_id = v_layout,
           destination = case when p ? 'destination' then v_destination else destination end,
           meeting_point = case when p ? 'meeting_point' then v_meeting_point else meeting_point end,
           meeting_time = case when p ? 'meeting_time' then v_meeting_time else meeting_time end,
           description = case when p ? 'description' then v_description else description end
     where id = v_id;
    if not found then return json_build_object('ok', false, 'error', 'Esa actividad no existe.'); end if;
    -- Si cambia el punto de encuentro, las plazas elegidas ya no valen
    if v_old is distinct from v_layout then
      update public.route_signups set spot = null, convoy = case when spot is not null then null else convoy end,
             is_leader = case when spot is not null then false else is_leader end
       where route_id = v_id;
    end if;
  end if;
  return json_build_object('ok', true, 'id', v_id);
end;
$function$;

CREATE OR REPLACE FUNCTION public.admin_activities()
 RETURNS json
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if not public.is_organizer() then return json_build_object('ok', false, 'error', 'Solo para organizadores.'); end if;
  return json_build_object('ok', true, 'items', (
    select coalesce(json_agg(json_build_object('id', r.id, 'title', r.title, 'kind', r.kind, 'date', r.date, 'counts', r.counts, 'xp', r.xp,
             'opens', r.checkin_opens, 'closes', r.checkin_closes, 'layout_id', r.layout_id,
             'destination', r.destination, 'meeting_point', r.meeting_point, 'meeting_time', r.meeting_time, 'description', r.description,
             'attendees', (select count(*) from public.checkins c where c.route_id = r.id),
             'signups', (select count(*) from public.route_signups x where x.route_id = r.id)) order by r.date desc), '[]'::json)
      from public.routes r join public.seasons s on s.id = r.season_id and s.is_active));
end;
$function$;

CREATE OR REPLACE FUNCTION public.season_info()
 RETURNS json
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select json_build_object(
    'season', (select json_build_object('id', s.id, 'name', s.name, 'starts_on', s.starts_on, 'ends_on', s.ends_on,
                                        'levels', s.levels, 'main_levels', s.main_levels)
                 from public.seasons s where s.is_active),
    'levels', (select public.pass_track(null, s.id) from public.seasons s where s.is_active),
    'routes', (select coalesce(json_agg(json_build_object('id', r.id, 'title', r.title, 'kind', r.kind, 'date', r.date, 'xp', r.xp,
                                                          'counts', r.counts, 'opens', r.checkin_opens, 'closes', r.checkin_closes,
                                                          'destination', r.destination, 'meeting_point', r.meeting_point, 'meeting_time', r.meeting_time, 'description', r.description)
                                        order by r.date), '[]'::json)
                 from public.routes r join public.seasons s on s.id = r.season_id and s.is_active),
    'missions', (select coalesce(json_agg(json_build_object('code', m.code, 'title', m.title, 'description', m.description,
                                                            'target', m.target, 'reward', m.reward, 'reward_type', m.reward_type,
                                                            'needs_photo', m.needs_photo, 'kind', m.kind) order by m.sort, m.id), '[]'::json)
                   from public.missions m where m.is_active));
$function$;

-- Mantener los permisos de las funciones existentes.
revoke all on function public.admin_save_activity(jsonb), public.admin_activities() from public, anon;
grant execute on function public.admin_save_activity(jsonb), public.admin_activities() to authenticated;
revoke all on function public.season_info() from public;
grant execute on function public.season_info() to anon, authenticated;
commit;
