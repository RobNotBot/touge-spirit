-- =====================================================================
-- Touge Spirit · Seguridad del almacenamiento y privacidad
-- ---------------------------------------------------------------------
-- Antes: ejecuta supabase/diagnostico-seguridad.sql (solo lee) y revísalo.
-- Después: publica la web de esta misma rama. La web antigua no puede
-- aprobar coches ni entrar en mesas desde la lista con esta migración.
--
-- No borra filas ni archivos. Va en una sola transacción: si algo no
-- cuadra, se para con un error y no cambia nada. Se puede repetir.
-- =====================================================================
begin;

-- ------------------------------------------------ 0. Comprobaciones previas
do $$
declare v_mal text;
begin
  -- Si se ha pegado con las tildes rotas, la eñe no es una eñe
  if 'ñ' <> chr(241) then
    raise exception 'El script se ha pegado con las tildes rotas (codificacion). No se ha cambiado nada.';
  end if;
  select string_agg(format('«%s»', alias), ', ' order by alias) into v_mal
    from public.profiles where alias !~ '^[A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ._ -]{3,24}$';
  if v_mal is not null then
    raise exception 'Hay apodos que no cumplen el formato: %. Cámbialos antes. No se ha cambiado nada.', v_mal;
  end if;
  -- Las funciones que se sustituyen enteras tienen que ser las del repositorio (o ya las de esta migración):
  -- si alguien las ha cambiado directamente en Supabase, no se pisan. Los espacios no cuentan.
  select string_agg(distinct f.proname, ', ') into v_mal
    from pg_proc f
    join (values ('admin_decide',  '39dc403caf62a00278e368ca367bdf4c', 'p_seen'),
                 ('delete_my_car', '4f5860c7216508e12539bc955637eeb6', 'v_row.published'),
                 ('route_people',  '630170cc8965dddff0f7f26225ef1a5a', 's.visible')) as e(fn, conocida, nueva) on e.fn = f.proname
   where f.pronamespace = 'public'::regnamespace
     and md5(regexp_replace(f.prosrc, '\s+', '', 'g')) <> e.conocida and position(e.nueva in f.prosrc) = 0;
  if v_mal is not null then
    raise exception 'Estas funciones se han cambiado en Supabase y no están en el repositorio: %. No se ha cambiado nada.', v_mal;
  end if;
end $$;

-- ------------------------------------------------ 5. Formato de los apodos
alter table public.profiles drop constraint if exists alias_format;
alter table public.profiles add constraint alias_format check (alias ~ '^[A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ._ -]{3,24}$');

-- ------------------------------------------------ 3 y 4. Subidas y borrados
-- [almacenamiento]
-- Esquema aparte: la API no lo expone, y las políticas pueden usar sus funciones.
create schema if not exists ts_storage;
revoke all on schema ts_storage from public;
grant usage on schema ts_storage to authenticated;

-- Archivos por usuario y almacén. Cada foto son 2 archivos (640 y 1400 px).
create table if not exists ts_storage.limits (
  bucket      text primary key,
  max_files   int not null,            -- guardados a la vez
  max_day     int not null,            -- subidos en 24 horas
  max_videos  int not null default 0
);
insert into ts_storage.limits (bucket, max_files, max_day, max_videos) values
  ('garage',    300, 120, 0),          -- 5 coches de 6 fotos (borrador y publicado), perfil y anuncios
  ('reviews',    80,  40, 6),
  ('workshops', 160,  80, 0),
  ('claims',     40,  12, 0),
  ('rewards',   600, 200, 0)
on conflict (bucket) do nothing;

-- Rutas de fotos que ya se han enviado a revisión o se han aprobado: no se vuelven a usar.
create table if not exists ts_storage.locked (
  bucket  text not null,
  base    text not null,               -- <usuario>/<foto>, sin tamaño
  at      timestamptz not null default now(),
  primary key (bucket, base)
);
alter table ts_storage.limits enable row level security;
alter table ts_storage.locked enable row level security;
revoke all on ts_storage.limits, ts_storage.locked from public, anon, authenticated;

create or replace function ts_storage.lock_car_photos()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into ts_storage.locked (bucket, base)
  select distinct 'garage', substr(e ->> 'src', 3)
    from jsonb_array_elements(coalesce(new.photos, '[]'::jsonb) || coalesce(new.published -> 'photos', '[]'::jsonb)) e
   where e ->> 'src' like 'u/%'
  on conflict do nothing;
  return new;
end;
$$;
drop trigger if exists user_cars_lock_photos on public.user_cars;
create trigger user_cars_lock_photos after insert or update of photos, published on public.user_cars
  for each row execute function ts_storage.lock_car_photos();
-- Los coches que ya existen
insert into ts_storage.locked (bucket, base)
select distinct 'garage', substr(e ->> 'src', 3)
  from public.user_cars c,
       jsonb_array_elements(coalesce(c.photos, '[]'::jsonb) || coalesce(c.published -> 'photos', '[]'::jsonb)) e
 where e ->> 'src' like 'u/%'
on conflict do nothing;

-- ¿Puedo subir este archivo? Mi carpeta, nombre correcto, ruta sin usar y dentro del límite.
create or replace function ts_storage.can_upload(p_bucket text, p_name text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_lim   ts_storage.limits;
  v_video boolean := false;
  v_all   int;
  v_day   int;
  v_vid   int;
begin
  if v_user is null then return false; end if;
  select * into v_lim from ts_storage.limits where bucket = p_bucket;
  if v_lim.bucket is null then return false; end if;
  if p_name !~ ('^' || v_user::text || '/[0-9a-f-]{36}-(640|1400)\.webp$') then
    v_video := p_bucket = 'reviews' and p_name ~ ('^' || v_user::text || '/[0-9a-f-]{36}\.(mp4|webm|mov)$');
    if not v_video then return false; end if;
  end if;
  if p_bucket = 'rewards' and not public.is_admin() then return false; end if;
  if p_bucket = 'workshops' and not public.is_admin()
     and not exists (select 1 from public.workshops where owner_id = v_user) then return false; end if;
  if exists (select 1 from ts_storage.locked
              where bucket = p_bucket and base = regexp_replace(p_name, '-(640|1400)\.webp$', '')) then return false; end if;
  select count(*), count(*) filter (where created_at > now() - interval '24 hours'),
         count(*) filter (where name !~ '\.webp$')
    into v_all, v_day, v_vid
    from storage.objects where bucket_id = p_bucket and name like v_user::text || '/%';
  return v_all < v_lim.max_files and v_day < v_lim.max_day and (not v_video or v_vid < v_lim.max_videos);
end;
$$;

-- ¿Puedo borrarlo? Es mío (o soy admin, en garaje y talleres) y ya no se usa en ningún sitio.
create or replace function ts_storage.can_delete(p_bucket text, p_name text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_base text := regexp_replace(p_name, '-(640|1400)\.webp$', '');
  v_src  text;
  v_ref  jsonb;
begin
  if v_user is null or p_bucket not in ('garage', 'reviews', 'workshops') then return false; end if;
  if split_part(p_name, '/', 1) <> v_user::text
     and not (p_bucket in ('garage', 'workshops') and public.is_admin()) then return false; end if;
  v_src := case p_bucket when 'garage' then 'u/' when 'reviews' then 'r/' else 'w/' end || v_base;
  v_ref := jsonb_build_array(jsonb_build_object('src', v_src));
  if p_bucket = 'garage' then
    if exists (select 1 from public.user_cars where photos @> v_ref or published -> 'photos' @> v_ref) then return false; end if;
    if exists (select 1 from public.profiles where avatar ->> 'src' = v_src) then return false; end if;
    if to_regclass('public.ts_dealer') is not null then
      if exists (select 1 from public.ts_dealer where car -> 'photos' ? v_src) then return false; end if;
    end if;
  elsif p_bucket = 'reviews' then
    if exists (select 1 from public.reviews where media @> v_ref) then return false; end if;
  else
    if exists (select 1 from public.workshops where photos @> v_ref) then return false; end if;
  end if;
  return true;
end;
$$;
revoke all on function ts_storage.lock_car_photos() from public;
revoke all on function ts_storage.can_upload(text, text) from public;
revoke all on function ts_storage.can_delete(text, text) from public;
grant execute on function ts_storage.can_upload(text, text), ts_storage.can_delete(text, text) to authenticated;

-- 1. Fotos de los reclamos: privadas
update storage.buckets set public = false where id = 'claims';

-- Políticas. Las que permiten se suman entre sí: si quedara una antigua, se saltaría los límites.
do $$
declare p record;
begin
  for p in select policyname from pg_policies
            where schemaname = 'storage' and tablename = 'objects'
              and (policyname in ('reseñas: subir a mi carpeta', 'reseñas: borrar de mi carpeta',
                                  'garaje: subir a mi carpeta', 'garaje: borrar de mi carpeta',
                                  'negocios: subir a mi carpeta', 'negocios: borrar de mi carpeta',
                                  'recompensas: subir (admins)', 'reclamar: subir a mi carpeta',
                                  'archivos: subir', 'archivos: ver los míos', 'archivos: borrar los míos', 'reclamos: ver (admins)')
                   -- 5. Las duplicadas con la eñe rota («rese» + Ã + ±)
                   or policyname like 'rese' || chr(195) || chr(177) || 'as:%')
  loop
    execute format('drop policy %I on storage.objects', p.policyname);
  end loop;
end $$;
create policy "archivos: subir" on storage.objects for insert to authenticated
  with check (ts_storage.can_upload(bucket_id, name));
-- Sin poder leer la fila, Supabase no borra el archivo (y no da ningún error).
create policy "archivos: ver los míos" on storage.objects for select to authenticated
  using (bucket_id in ('garage', 'reviews', 'workshops')
         and ((storage.foldername(name))[1] = (select auth.uid()::text)
              or (bucket_id in ('garage', 'workshops') and (select public.is_admin()))));
create policy "archivos: borrar los míos" on storage.objects for delete to authenticated
  using (ts_storage.can_delete(bucket_id, name));
create policy "reclamos: ver (admins)" on storage.objects for select to authenticated
  using (bucket_id = 'claims' and (select public.is_admin()));
-- [/almacenamiento]

-- Borrar uno de mis coches. Devuelve sus fotos (borrador y publicadas) para borrarlas del almacenamiento.
create or replace function public.delete_my_car(p_id uuid)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.user_cars;
begin
  if auth.uid() is null then
    return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.');
  end if;
  delete from public.user_cars where id = p_id and user_id = auth.uid() returning * into v_row;
  if v_row.id is null then
    return json_build_object('ok', false, 'error', 'No encontramos ese coche en tu garaje.');
  end if;
  return json_build_object('ok', true, 'photos', (
    select coalesce(jsonb_agg(distinct e), '[]'::jsonb)
      from jsonb_array_elements(v_row.photos || coalesce(v_row.published -> 'photos', '[]'::jsonb)) e));
end;
$$;

-- ------------------------------------------------ 6. Aprobar solo lo que se ha visto
-- ADMIN: aprobar (se publica tal cual) o rechazar (con motivo para el dueño).
-- p_seen es el updated_at del coche que el admin tenía en pantalla: si el dueño lo ha cambiado, no se decide.
drop function if exists public.admin_decide(uuid, boolean, text);
create or replace function public.admin_decide(p_id uuid, p_approve boolean, p_note text default null, p_seen timestamptz default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_row  public.user_cars;
begin
  if not public.is_admin() then
    return json_build_object('ok', false, 'error', 'Solo para administradores.');
  end if;
  select * into v_row from public.user_cars where id = p_id for update;
  if v_row.id is null or v_row.status <> 'pendiente' then
    return json_build_object('ok', false, 'changed', true, 'error', 'Ese coche ya no está pendiente.');
  end if;
  if p_approve and p_seen is null then
    return json_build_object('ok', false, 'error', 'Recarga la página para revisar la última versión de este coche.');
  end if;
  if p_seen is not null and p_seen <> v_row.updated_at then
    return json_build_object('ok', false, 'changed', true, 'error', 'El dueño ha cambiado este coche mientras lo revisabas. Míralo otra vez antes de decidir.');
  end if;
  if not p_approve then
    if v_note is null or char_length(v_note) > 300 then
      return json_build_object('ok', false, 'error', 'Escribe el motivo del rechazo (máximo 300 caracteres).');
    end if;
    update public.user_cars set status = 'rechazado', admin_note = v_note where id = p_id;
    return json_build_object('ok', true);
  end if;
  update public.user_cars
     set status = 'aprobado', admin_note = null, approved_at = now(),
         first_approved_at = coalesce(first_approved_at, now()),
         published = jsonb_build_object('catalog_id', catalog_id, 'type', type, 'brand', brand, 'model', model,
                       'year', year, 'engine', engine, 'cv', cv, 'mods', mods, 'instagram', instagram, 'photos', photos)
   where id = p_id;
  -- Fotos de la versión anterior que ya no salen: el panel las borra del almacenamiento
  return json_build_object('ok', true, 'removed', (
    select coalesce(jsonb_agg(e -> 'src'), '[]'::jsonb)
      from jsonb_array_elements(coalesce(v_row.published -> 'photos', '[]'::jsonb)) e
     where e ->> 'src' like 'u/%'
       and not v_row.photos @> jsonb_build_array(jsonb_build_object('src', e ->> 'src'))));
end;
$$;
revoke all on function public.admin_decide(uuid, boolean, text, timestamptz) from public;
grant execute on function public.admin_decide(uuid, boolean, text, timestamptz) to authenticated;

-- ------------------------------------------------ 7. Quién va: respetar los perfiles privados
-- Quién va (solo miembros con cuenta) y el mapa de plazas. Los organizadores ven además la nota.
-- De un perfil privado, los demás solo ven que hay alguien (convoy y plaza), no quién es.
create or replace function public.route_people(p_route uuid)
returns json language plpgsql stable security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_org  boolean := public.is_organizer();
  v_r    public.routes;
begin
  if v_user is null then
    return json_build_object('ok', false, 'error', 'Entra con tu cuenta para ver quién va.');
  end if;
  select * into v_r from public.routes where id = p_route;
  if v_r.id is null then
    return json_build_object('ok', false, 'error', 'No existe esa actividad.');
  end if;
  return json_build_object('ok', true,
    'open', public.signup_open(p_route),
    'organizer', v_org,
    'layout', (select json_build_object('id', l.id, 'name', l.name, 'spots', l.spots) from public.meeting_layouts l where l.id = v_r.layout_id),
    'me', (select json_build_object('car_id', x.car_id, 'car_text', x.car_text, 'note', x.note, 'convoy', x.convoy, 'leader', x.is_leader, 'spot', x.spot)
             from public.route_signups x where x.route_id = p_route and x.user_id = v_user),
    'people', (select coalesce(json_agg(json_build_object(
                 'alias', case when s.visible then p.alias end,
                 'avatar', case when s.visible then public.member_avatar(p.id) end,
                 'frame', case when s.visible then public.member_frame(p.id) end,
                 'title', case when s.visible then public.member_title(p.id) end,
                 'car', case when s.visible then public.signup_car(x.car_id, x.car_text) end,
                 'hidden', not s.visible,
                 'convoy', x.convoy, 'leader', x.is_leader, 'spot', x.spot, 'is_me', p.id = v_user,
                 'checked', exists (select 1 from public.checkins c where c.route_id = p_route and c.user_id = p.id),
                 'note', case when v_org then nullif(x.note, '') end)
               order by x.convoy::int nulls last, x.is_leader desc, x.created_at), '[]'::json)
                 from public.route_signups x join public.profiles p on p.id = x.user_id
                      cross join lateral (select v_org or p.is_public or p.id = v_user as visible) s
                where x.route_id = p_route));
end;
$$;

-- ------------------------------------------------ QR de asistencia: el mensaje de error tenía las tildes rotas
create or replace function public.my_checkin_token()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_now  bigint := floor(extract(epoch from now()))::bigint;
  v_win  bigint := v_now / 30;
begin
  if v_user is null then
    return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.');
  end if;
  return json_build_object('ok', true,
    'token', 'TS1.' || v_user || '.' || v_win || '.' || private.sign(v_user::text || '.' || v_win),
    'expires_in', 30 - (v_now % 30));
end;
$$;

-- ------------------------------------------------ 8. Citas de los talleres: enlaces solo https
create or replace function private.only_https_links(p_text text)
returns boolean language sql immutable set search_path = ''
as $$
  select regexp_replace(coalesce(p_text, ''), 'https://[^[:space:]]+', '', 'gi')
         !~* '(://|\mwww\.|\m(javascript|vbscript|data|file|blob):)';
$$;
revoke all on function private.only_https_links(text) from public;

-- Se cambia solo la línea necesaria sobre la función que hay instalada, sin pisar el resto.
do $$
declare
  v_def  text := pg_get_functiondef('public.owner_update_workshop(text, jsonb)'::regprocedure);
  v_line text := 'if jsonb_typeof(v_ph) <> ''array'' or jsonb_array_length(v_ph) > 8 then';
begin
  if v_def like '%only_https_links%' then return; end if;
  if (length(v_def) - length(replace(v_def, v_line, ''))) / length(v_line) <> 1 then
    raise exception 'owner_update_workshop no es la esperada. No se ha cambiado nada.';
  end if;
  execute replace(v_def, v_line,
    'if not private.only_https_links(p ->> ''booking'') then return json_build_object(''ok'', false, ''error'', ''Los enlaces para pedir cita tienen que empezar por https://.''); end if;'
    || chr(10) || '  ' || v_line);
end $$;

-- ------------------------------------------------ 2. Mesas: el código no sale en la lista
do $$
declare
  v_def text;
  v_old text := 'jsonb_build_object(''code'',m.code,''label'',m.label,';
begin
  if to_regprocedure('public.ts_mesa(text, text, jsonb)') is null then return; end if;   -- modo demo
  v_def := pg_get_functiondef('public.ts_mesa(text, text, jsonb)'::regprocedure);
  if v_def like '%/* codigo privado */%' then return; end if;
  if (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 then
    raise exception 'ts_mesa no es la esperada. No se ha cambiado nada.';
  end if;
  execute replace(v_def, v_old,
    'jsonb_build_object(''code'',case /* codigo privado */ when m.host=u or coalesce(public.is_admin(),false)'
    || ' or exists(select 1 from public.ts_seats q where q.room=m.code and q.pilot=u) then m.code end,''label'',m.label,');
end $$;

commit;

-- Resultado: tiene que salir «true» en todo, «ninguna» en las tildes y solo las 4 políticas nuevas
select 'claims es privado' as comprobacion, (select not public from storage.buckets where id = 'claims')::text as resultado
union all select 'formato de los apodos', (select (pg_get_constraintdef(oid) like '%' || chr(241) || '._ -%')::text from pg_constraint where conname = 'alias_format')
union all select 'admin_decide pide la versión vista', (to_regprocedure('public.admin_decide(uuid, boolean, text, timestamptz)') is not null
                                                        and to_regprocedure('public.admin_decide(uuid, boolean, text)') is null)::text
union all select 'el código de mesa no sale en la lista', (select bool_and(prosrc like '%codigo privado%')::text from pg_proc where proname = 'ts_mesa')
union all select 'citas solo https', (select bool_and(prosrc like '%only_https_links%')::text from pg_proc where proname = 'owner_update_workshop')
union all select 'funciones con tildes rotas', coalesce(string_agg(proname, ', '), 'ninguna') from pg_proc where pronamespace = 'public'::regnamespace and position(chr(195) in prosrc) > 0
union all select 'política · ' || cmd, policyname from pg_policies where schemaname = 'storage' and tablename = 'objects'
order by 1, 2;
