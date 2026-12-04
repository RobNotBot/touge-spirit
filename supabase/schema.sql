-- =====================================================================
-- TOUGE SPIRIT · Pase de temporada (Supabase / PostgreSQL)
-- ---------------------------------------------------------------------
-- Pégalo entero en Supabase → SQL Editor → Run. Se puede volver a
-- ejecutar: no borra datos.
--
-- Cómo funciona:
--   · Cada miembro crea su cuenta en la web (email + contraseña + apodo).
--   · En cada ruta, cada miembro enseña su QR personal (en su pase de la
--     web; cambia cada 30 s, así una captura no sirve) y un organizador lo
--     escanea con su móvil. Así solo suma puntos quien está allí. Si a
--     alguien no le va el móvil, el organizador lo marca por su apodo.
--   · Nadie puede escribirse puntos a mano: los check-ins solo los crea
--     organizer_checkin(), que comprueba la firma del QR, la ruta y el
--     plazo, y guarda qué organizador validó cada asistencia.
--   · Organizadores: admins y quien tenga is_organizer (ver README).
--   · El ranking muestra solo apodo y puntos (y cada uno puede ocultarse).
-- =====================================================================

-- ---------------------------------------------------------------- Tablas

create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  alias       text not null,
  is_public   boolean not null default true,   -- sale en el ranking
  is_admin    boolean not null default false,  -- solo se cambia desde el panel de Supabase
  created_at  timestamptz not null default now(),
  constraint alias_format check (alias ~ '^[A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ._ -]{3,24}$')
);
create unique index if not exists profiles_alias_key on public.profiles (lower(alias));

create table if not exists public.seasons (
  id          serial primary key,
  name        text not null,
  starts_on   date not null default current_date,
  ends_on     date,
  is_active   boolean not null default false
);
create unique index if not exists one_active_season on public.seasons (is_active) where is_active;

create table if not exists public.routes (
  id              uuid primary key default gen_random_uuid(),
  season_id       int not null references public.seasons (id) on delete cascade,
  title           text not null,
  kind            text not null default 'ruta' check (kind in ('ruta', 'quedada', 'evento')),
  date            date not null,
  points          int not null default 100 check (points between 0 and 1000),
  code            text,                         -- (antiguo, ya no se usa: el check-in es por QR)
  checkin_opens   timestamptz not null,
  checkin_closes  timestamptz not null,
  created_at      timestamptz not null default now(),
  constraint checkin_window check (checkin_closes > checkin_opens)
);

create table if not exists public.checkins (
  user_id     uuid not null references public.profiles (id) on delete cascade,
  route_id    uuid not null references public.routes (id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (user_id, route_id)
);

-- Cambios sobre la primera versión (check-in con código): se pueden repetir sin problema.
alter table public.routes alter column code drop not null;
alter table public.checkins add column if not exists validated_by uuid references public.profiles (id) on delete set null;
alter table public.profiles add column if not exists is_organizer boolean not null default false;
drop function if exists public.check_in(text);
drop table if exists public.checkin_attempts;

-- ------------------------------------------------------ Permisos y RLS

alter table public.profiles         enable row level security;
alter table public.seasons          enable row level security;
alter table public.routes           enable row level security;
alter table public.checkins         enable row level security;

-- Perfiles: cada uno ve y edita el suyo (solo apodo y visibilidad).
revoke all on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (alias, is_public) on public.profiles to authenticated;
drop policy if exists "perfil propio: leer" on public.profiles;
create policy "perfil propio: leer" on public.profiles for select to authenticated using (id = auth.uid());
drop policy if exists "perfil propio: editar" on public.profiles;
create policy "perfil propio: editar" on public.profiles for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- Temporadas: lectura pública.
revoke all on public.seasons from anon, authenticated;
grant select on public.seasons to anon, authenticated;
drop policy if exists "temporadas: leer" on public.seasons;
create policy "temporadas: leer" on public.seasons for select to anon, authenticated using (true);

-- Rutas: lectura pública de todo MENOS el código.
revoke all on public.routes from anon, authenticated;
grant select (id, season_id, title, kind, date, points, checkin_opens, checkin_closes) on public.routes to anon, authenticated;
drop policy if exists "rutas: leer" on public.routes;
create policy "rutas: leer" on public.routes for select to anon, authenticated using (true);

-- Check-ins: cada uno ve los suyos; se crean solo con organizer_checkin().
revoke all on public.checkins from anon, authenticated;
grant select on public.checkins to authenticated;
drop policy if exists "checkins propios: leer" on public.checkins;
create policy "checkins propios: leer" on public.checkins for select to authenticated using (user_id = auth.uid());

-- ---------------------------------------------- Alta de perfil al registrarse

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, alias)
  values (new.id, coalesce(nullif(trim(new.raw_user_meta_data ->> 'alias'), ''), 'piloto-' || left(new.id::text, 6)));
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- --------------------------------------------------------------- Funciones

-- ¿Está libre este apodo? (se consulta antes de crear la cuenta)
create or replace function public.alias_available(p_alias text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (select 1 from public.profiles where lower(alias) = lower(trim(p_alias)));
$$;

-- ------------------------------------------- Asistencia con QR personal
-- El QR de cada miembro es "TS1.<id>.<ventana>.<firma>": la ventana cambia
-- cada 30 s y la firma usa un secreto que solo conoce la base de datos
-- (esquema "private", que la web no puede leer). Sin el secreto no se puede
-- fabricar un QR, y uno viejo (más de ~90 s) ya no vale.

create schema if not exists private;
revoke all on schema private from public;
create table if not exists private.secrets (name text primary key, value text not null);
revoke all on private.secrets from public;
insert into private.secrets (name, value)
values ('checkin', replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''))
on conflict (name) do nothing;

create or replace function private.sign(p_msg text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select left(encode(sha256(convert_to(s.value || ':' || p_msg || ':' || s.value, 'UTF8')), 'hex'), 24)
    from private.secrets s
   where s.name = 'checkin';
$$;
revoke all on function private.sign(text) from public;

-- ¿Puede validar asistencias? (admins y organizadores)
create or replace function public.is_organizer()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select is_admin or is_organizer from public.profiles where id = auth.uid()), false);
$$;

-- Mi QR de asistencia (el móvil lo pide de nuevo cada pocos segundos).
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

-- ORGANIZADORES: validar la asistencia de alguien a una ruta, escaneando su
-- QR (p_token) o, si no puede enseñarlo, por su apodo (p_alias).
create or replace function public.organizer_checkin(p_route uuid, p_token text default null, p_alias text default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_route public.routes;
  v_parts text[];
  v_win   bigint;
  v_now   bigint := floor(extract(epoch from now()))::bigint / 30;
  v_user  uuid;
  v_alias text;
  v_cars  text;
  v_new   boolean;
begin
  if not public.is_organizer() then
    return json_build_object('ok', false, 'error', 'Solo los organizadores pueden validar asistencias.');
  end if;
  select r.* into v_route
    from public.routes r
    join public.seasons s on s.id = r.season_id and s.is_active
   where r.id = p_route;
  if v_route.id is null then
    return json_build_object('ok', false, 'error', 'Esa ruta no es de la temporada activa.');
  end if;
  if now() not between v_route.checkin_opens and v_route.checkin_closes then
    return json_build_object('ok', false, 'error', 'El check-in de esta ruta está cerrado.');
  end if;

  if nullif(trim(coalesce(p_token, '')), '') is not null then
    v_parts := string_to_array(trim(p_token), '.');
    if array_length(v_parts, 1) <> 4 or v_parts[1] <> 'TS1'
       or v_parts[2] !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or v_parts[3] !~ '^[0-9]{1,12}$' then
      return json_build_object('ok', false, 'error', 'Ese QR no es de un pase de Touge Spirit.');
    end if;
    if v_parts[4] is distinct from private.sign(v_parts[2] || '.' || v_parts[3]) then
      return json_build_object('ok', false, 'error', 'QR no válido.');
    end if;
    v_win := v_parts[3]::bigint;
    if v_win < v_now - 2 or v_win > v_now + 1 then
      return json_build_object('ok', false, 'error', 'QR caducado: que lo vuelva a abrir en su móvil.');
    end if;
    v_user := v_parts[2]::uuid;
  elsif nullif(trim(coalesce(p_alias, '')), '') is not null then
    select id into v_user from public.profiles where lower(alias) = lower(trim(p_alias));
  end if;

  select alias into v_alias from public.profiles where id = v_user;
  if v_alias is null then
    return json_build_object('ok', false, 'error', 'No hay ninguna cuenta con ese QR o apodo.');
  end if;

  insert into public.checkins (user_id, route_id, validated_by) values (v_user, v_route.id, auth.uid())
  on conflict do nothing
  returning true into v_new;

  -- Coches publicados de esa persona, para que el organizador compruebe que es quien tiene delante
  select string_agg((c.published ->> 'brand') || ' ' || (c.published ->> 'model'), ', ')
    into v_cars
    from public.user_cars c
   where c.user_id = v_user and c.published is not null and not c.is_hidden;

  return json_build_object('ok', true, 'alias', v_alias, 'cars', v_cars, 'points', v_route.points,
                           'already', v_new is null);
end;
$$;

-- ORGANIZADORES: quitar una asistencia validada por error.
create or replace function public.organizer_undo(p_route uuid, p_alias text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_organizer() then
    return json_build_object('ok', false, 'error', 'Solo los organizadores pueden quitar asistencias.');
  end if;
  delete from public.checkins c
   using public.profiles p
   where c.user_id = p.id and c.route_id = p_route and lower(p.alias) = lower(trim(p_alias));
  if not found then
    return json_build_object('ok', false, 'error', 'No estaba en la lista.');
  end if;
  return json_build_object('ok', true);
end;
$$;

-- ORGANIZADORES: quién ha venido a una ruta (y quién lo validó).
create or replace function public.route_attendance(p_route uuid)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_organizer() then
    return json_build_object('ok', false, 'error', 'Solo para organizadores.');
  end if;
  return json_build_object('ok', true, 'items', (
    select coalesce(json_agg(json_build_object('alias', p.alias, 'at', c.created_at, 'by', v.alias)
                             order by c.created_at desc), '[]'::json)
      from public.checkins c
      join public.profiles p on p.id = c.user_id
      left join public.profiles v on v.id = c.validated_by
     where c.route_id = p_route));
end;
$$;

-- ORGANIZADORES: buscar miembros por apodo (para marcarlos a mano).
create or replace function public.organizer_find(p_q text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_organizer() or char_length(trim(coalesce(p_q, ''))) < 2 then
    return '[]'::json;
  end if;
  return (select coalesce(json_agg(a.alias order by a.alias), '[]'::json)
            from (select alias from public.profiles
                   where alias ilike '%' || replace(replace(trim(p_q), '%', ''), '_', '\_') || '%'
                   order by alias limit 10) a);
end;
$$;

-- (El ranking y "mi perfil" están más abajo, en TEMPORADAS: dependen de otras tablas.)

revoke all on function public.alias_available(text) from public;
revoke all on function public.is_organizer() from public;
revoke all on function public.my_checkin_token() from public;
revoke all on function public.organizer_checkin(uuid, text, text) from public;
revoke all on function public.organizer_undo(uuid, text) from public;
revoke all on function public.route_attendance(uuid) from public;
revoke all on function public.organizer_find(text) from public;
grant execute on function public.alias_available(text) to anon, authenticated;
grant execute on function public.is_organizer() to authenticated;
grant execute on function public.my_checkin_token() to authenticated;
grant execute on function public.organizer_checkin(uuid, text, text) to authenticated;
grant execute on function public.organizer_undo(uuid, text) to authenticated;
grant execute on function public.route_attendance(uuid) to authenticated;
grant execute on function public.organizer_find(text) to authenticated;

-- ------------------------------------------------------ Temporada inicial

insert into public.seasons (name, is_active)
select 'Temporada 1', true
where not exists (select 1 from public.seasons);

-- =====================================================================
-- TALLERES AFILIADOS · Reseñas
-- ---------------------------------------------------------------------
--   · Solo los miembros con cuenta pueden opinar: una reseña por taller
--     y persona (se puede editar o borrar).
--   · Las reseñas se publican al momento con el apodo del autor. Un
--     administrador puede ocultar una desde el panel:
--       update public.reviews set is_hidden = true where id = '...';
--     Al editarla, su autor no puede volver a hacerla visible.
--   · Para añadir un taller: insértalo al final (mismo id que en
--     web/src/app/talleres.config.ts).
-- =====================================================================

create table if not exists public.workshops (
  id          text primary key check (id ~ '^[a-z0-9-]{2,40}$'),
  name        text not null,
  is_active   boolean not null default true    -- false: no admite reseñas nuevas
);

create table if not exists public.reviews (
  id           uuid primary key default gen_random_uuid(),
  workshop_id  text not null references public.workshops (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  car          text not null check (char_length(car) between 2 and 60),
  service      text not null check (service in ('mantenimiento', 'reparacion', 'diagnosis', 'frenos', 'suspension',
                 'neumaticos', 'escape', 'preparacion', 'chapa', 'estetica', 'itv', 'otro')),
  rating       smallint not null check (rating between 1 and 5),
  body         text not null check (char_length(body) between 20 and 1000),
  visited_on   date,                              -- mes de la visita (día 1)
  is_hidden    boolean not null default false,    -- ocultada por un administrador
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (workshop_id, user_id)
);

alter table public.workshops enable row level security;
alter table public.reviews   enable row level security;

-- Talleres: lectura pública. Reseñas: solo mediante las funciones de abajo.
revoke all on public.workshops from anon, authenticated;
grant select on public.workshops to anon, authenticated;
drop policy if exists "talleres: leer" on public.workshops;
create policy "talleres: leer" on public.workshops for select to anon, authenticated using (true);
revoke all on public.reviews from anon, authenticated;

-- Fotos (hasta 4) y un vídeo por reseña: [{type:'photo', src, w, h, color} | {type:'video', src}]
alter table public.reviews add column if not exists media jsonb not null default '[]';

-- Reseñas visibles (y las propias aunque estén ocultas, para que su autor lo sepa).
drop function if exists public.workshop_reviews();
create or replace function public.workshop_reviews()
returns table (id uuid, workshop_id text, alias text, car text, service text, rating int, body text,
               visited_on date, created_at timestamptz, updated_at timestamptz, is_mine boolean, is_hidden boolean,
               media jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.workshop_id, p.alias, r.car, r.service, r.rating::int, r.body,
         r.visited_on, r.created_at, r.updated_at,
         coalesce(r.user_id = auth.uid(), false) as is_mine,
         coalesce(r.is_hidden and r.user_id = auth.uid(), false) as is_hidden,
         r.media
    from public.reviews r
    join public.profiles p on p.id = r.user_id
   where not r.is_hidden or r.user_id = auth.uid()
   order by r.created_at desc
   limit 1000;
$$;

-- Crear o editar mi reseña de un taller. Devuelve {ok, error}.
drop function if exists public.save_review(text, text, text, int, text, date);
create or replace function public.save_review(p_workshop text, p_car text, p_service text, p_rating int,
                                              p_body text, p_visited date default null, p_media jsonb default '[]')
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user  uuid := auth.uid();
  v_car   text := regexp_replace(trim(coalesce(p_car, '')), '\s+', ' ', 'g');
  v_body  text := trim(coalesce(p_body, ''));
  v_media jsonb := coalesce(p_media, '[]'::jsonb);
  v_clean jsonb;
  v_m     jsonb;
  v_new   boolean;
begin
  if v_user is null then
    return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.');
  end if;
  if not exists (select 1 from public.workshops where id = p_workshop and is_active) then
    return json_build_object('ok', false, 'error', 'Ese taller no admite reseñas.');
  end if;
  if char_length(v_car) not between 2 and 60 then
    return json_build_object('ok', false, 'error', 'Indica tu coche (entre 2 y 60 caracteres).');
  end if;
  if p_service is null or p_service not in ('mantenimiento', 'reparacion', 'diagnosis', 'frenos', 'suspension',
       'neumaticos', 'escape', 'preparacion', 'chapa', 'estetica', 'itv', 'otro') then
    return json_build_object('ok', false, 'error', 'Elige el tipo de servicio.');
  end if;
  if p_rating is null or p_rating not between 1 and 5 then
    return json_build_object('ok', false, 'error', 'Elige una nota de 1 a 5 estrellas.');
  end if;
  if char_length(v_body) not between 20 and 1000 then
    return json_build_object('ok', false, 'error', 'Cuenta tu experiencia en al menos 20 caracteres (máximo 1000).');
  end if;
  if p_visited is not null and (p_visited > current_date or p_visited < date '2000-01-01') then
    return json_build_object('ok', false, 'error', 'La fecha de la visita no es válida.');
  end if;
  if jsonb_typeof(v_media) <> 'array'
     or (select count(*) from jsonb_array_elements(v_media) e where e.value ->> 'type' = 'photo') > 4
     or (select count(*) from jsonb_array_elements(v_media) e where e.value ->> 'type' = 'video') > 1 then
    return json_build_object('ok', false, 'error', 'Como máximo 4 fotos y 1 vídeo por reseña.');
  end if;
  for v_m in select value from jsonb_array_elements(v_media) loop
    if jsonb_typeof(v_m) <> 'object' or not (
         (v_m ->> 'type' = 'photo'
          and coalesce(v_m ->> 'src', '') ~ ('^r/' || v_user::text || '/[0-9a-f-]{36}$')
          and coalesce(v_m ->> 'w', '') ~ '^[1-9][0-9]{0,3}$'
          and coalesce(v_m ->> 'h', '') ~ '^[1-9][0-9]{0,3}$'
          and coalesce(v_m ->> 'color', '') ~ '^rgb\(\d{1,3},\d{1,3},\d{1,3}\)$')
      or (v_m ->> 'type' = 'video'
          and coalesce(v_m ->> 'src', '') ~ ('^r/' || v_user::text || '/[0-9a-f-]{36}\.(mp4|webm|mov)$'))) then
      return json_build_object('ok', false, 'error', 'Alguna foto o vídeo no es válido. Vuelve a subirlo.');
    end if;
  end loop;
  select coalesce(jsonb_agg(case when e.value ->> 'type' = 'photo'
           then jsonb_build_object('type', 'photo', 'src', e.value ->> 'src', 'w', (e.value ->> 'w')::int,
                                   'h', (e.value ->> 'h')::int, 'color', e.value ->> 'color')
           else jsonb_build_object('type', 'video', 'src', e.value ->> 'src') end order by e.ord), '[]'::jsonb)
    into v_clean
    from jsonb_array_elements(v_media) with ordinality as e(value, ord);

  insert into public.reviews (workshop_id, user_id, car, service, rating, body, visited_on, media)
  values (p_workshop, v_user, v_car, p_service, p_rating, v_body, date_trunc('month', p_visited)::date, v_clean)
  on conflict (workshop_id, user_id) do update
     set car = excluded.car, service = excluded.service, rating = excluded.rating,
         body = excluded.body, visited_on = excluded.visited_on, media = excluded.media, updated_at = now()
  returning (xmax = 0) into v_new;

  return json_build_object('ok', true, 'created', v_new);
end;
$$;

-- Borrar mi reseña de un taller. Devuelve sus fotos/vídeos para borrarlos del almacenamiento.
create or replace function public.delete_review(p_workshop text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_media jsonb;
begin
  if auth.uid() is null then
    return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.');
  end if;
  delete from public.reviews where workshop_id = p_workshop and user_id = auth.uid() returning media into v_media;
  if v_media is not null then
    return json_build_object('ok', true, 'media', v_media);
  end if;
  return json_build_object('ok', false, 'error', 'No tenías reseña en este taller.');
end;
$$;

revoke all on function public.workshop_reviews() from public;
revoke all on function public.save_review(text, text, text, int, text, date, jsonb) from public;
revoke all on function public.delete_review(text) from public;
grant execute on function public.workshop_reviews() to anon, authenticated;
grant execute on function public.save_review(text, text, text, int, text, date, jsonb) to authenticated;
grant execute on function public.delete_review(text) to authenticated;

-- Fotos y vídeos de las reseñas: bucket público "reviews" (máx. 40 MB por archivo).
-- Cada cuenta sube y borra solo en su carpeta (<id de usuario>/...).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reviews', 'reviews', true, 41943040, array['image/webp', 'image/jpeg', 'video/mp4', 'video/webm', 'video/quicktime'])
on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "reseñas: subir a mi carpeta" on storage.objects;
create policy "reseñas: subir a mi carpeta" on storage.objects for insert to authenticated
  with check (bucket_id = 'reviews' and (storage.foldername(name))[1] = (select auth.uid()::text));
drop policy if exists "reseñas: borrar de mi carpeta" on storage.objects;
create policy "reseñas: borrar de mi carpeta" on storage.objects for delete to authenticated
  using (bucket_id = 'reviews' and (storage.foldername(name))[1] = (select auth.uid()::text));

-- Talleres afiliados
insert into public.workshops (id, name) values
  ('talleres-a-padilla', 'Talleres A. Padilla'),
  ('cda-sport-service',  'CDA Sport Service')
on conflict (id) do nothing;

-- =====================================================================
-- MI GARAJE · Coches de cada cuenta
-- ---------------------------------------------------------------------
--   · Cada miembro añade sus coches (máx. 5) desde la web, o reclama uno
--     que ya estaba en El Garaje (los del canal de WhatsApp).
--   · Nada sale en El Garaje público sin que un administrador lo apruebe.
--     Lo que se ve es la última versión aprobada ("published"); si el
--     dueño edita su coche, sigue viéndose la versión anterior hasta que
--     se apruebe la nueva.
--   · Las fotos se suben al bucket público "garage", cada una a la
--     carpeta de su dueño. La matrícula se tapa en el propio móvil antes
--     de subirla, y el admin lo comprueba al aprobar.
--   · Los admins aprueban o rechazan desde la web (Mi garaje → Revisión).
-- =====================================================================

create table if not exists public.user_cars (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references public.profiles (id) on delete cascade,
  status             text not null default 'pendiente' check (status in ('pendiente', 'aprobado', 'rechazado')),
  claim_car_id       text check (claim_car_id ~ '^[a-z0-9-]{3,80}$'),   -- coche de El Garaje que reclama
  catalog_id         text check (catalog_id ~ '^[a-z0-9-]{3,120}$'),    -- versión del catálogo (ficha técnica)
  type               text not null default 'coche' check (type in ('coche', 'moto')),
  brand              text not null check (char_length(brand) between 2 and 30),
  model              text not null check (char_length(model) between 1 and 60),
  year               int check (year between 1900 and 2100),
  engine             text not null default '' check (char_length(engine) <= 60),
  cv                 int check (cv between 1 and 2000),
  mods               text not null default '' check (char_length(mods) <= 1000),   -- una por línea
  instagram          text check (instagram ~ '^[A-Za-z0-9._]{1,30}$'),
  photos             jsonb not null default '[]' check (jsonb_typeof(photos) = 'array' and jsonb_array_length(photos) <= 6),
  admin_note         text,                    -- motivo del rechazo, para el dueño
  published          jsonb,                   -- última versión aprobada (la pública)
  first_approved_at  timestamptz,
  approved_at        timestamptz,
  is_hidden          boolean not null default false,   -- retirado de El Garaje por un admin
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create index if not exists user_cars_user on public.user_cars (user_id);
-- Un coche de El Garaje solo lo puede reclamar una cuenta.
create unique index if not exists user_cars_claim on public.user_cars (claim_car_id)
  where claim_car_id is not null and (status <> 'rechazado' or published is not null);

alter table public.user_cars enable row level security;
revoke all on public.user_cars from anon, authenticated;   -- todo pasa por las funciones de abajo

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select is_admin from public.profiles where id = auth.uid()), false);
$$;

-- Mis coches (con su estado de revisión).
create or replace function public.my_cars()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(json_agg(json_build_object(
           'id', c.id, 'status', c.status, 'claim_car_id', c.claim_car_id, 'catalog_id', c.catalog_id,
           'type', c.type, 'brand', c.brand, 'model', c.model, 'year', c.year, 'engine', c.engine, 'cv', c.cv,
           'mods', c.mods, 'instagram', c.instagram, 'photos', c.photos, 'admin_note', c.admin_note,
           'is_published', c.published is not null and not c.is_hidden, 'is_hidden', c.is_hidden,
           'created_at', c.created_at, 'updated_at', c.updated_at
         ) order by c.created_at), '[]'::json)
    from public.user_cars c
   where c.user_id = auth.uid();
$$;

-- Crear (p_id null) o editar uno de mis coches. Cualquier cambio vuelve a revisión.
create or replace function public.save_my_car(p_id uuid, p_car jsonb)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user    uuid := auth.uid();
  v_row     public.user_cars;
  v_type    text := coalesce(nullif(p_car ->> 'type', ''), 'coche');
  v_brand   text := regexp_replace(trim(coalesce(p_car ->> 'brand', '')), '\s+', ' ', 'g');
  v_model   text := regexp_replace(trim(coalesce(p_car ->> 'model', '')), '\s+', ' ', 'g');
  v_engine  text := regexp_replace(trim(coalesce(p_car ->> 'engine', '')), '\s+', ' ', 'g');
  v_mods    text := trim(coalesce(p_car ->> 'mods', ''));
  v_ig      text := nullif(regexp_replace(trim(coalesce(p_car ->> 'instagram', '')), '^@', ''), '');
  v_catalog text := nullif(trim(coalesce(p_car ->> 'catalog_id', '')), '');
  v_claim   text := nullif(trim(coalesce(p_car ->> 'claim_car_id', '')), '');
  v_photos  jsonb := coalesce(p_car -> 'photos', '[]'::jsonb);
  v_clean   jsonb;
  v_year    int;
  v_cv      int;
  v_p       jsonb;
  v_id      uuid;
begin
  if v_user is null then
    return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.');
  end if;
  if p_id is not null then
    select * into v_row from public.user_cars where id = p_id and user_id = v_user for update;
    if v_row.id is null then
      return json_build_object('ok', false, 'error', 'No encontramos ese coche en tu garaje.');
    end if;
    v_claim := v_row.claim_car_id;   -- lo que se reclama no cambia al editar
  end if;

  begin
    v_year := nullif(trim(coalesce(p_car ->> 'year', '')), '')::int;
    v_cv := nullif(trim(coalesce(p_car ->> 'cv', '')), '')::int;
  exception when others then
    return json_build_object('ok', false, 'error', 'El año y la potencia tienen que ser números.');
  end;

  if v_type not in ('coche', 'moto') then
    return json_build_object('ok', false, 'error', 'Tipo de vehículo no válido.');
  end if;
  if char_length(v_brand) not between 2 and 30 or char_length(v_model) not between 1 and 60 then
    return json_build_object('ok', false, 'error', 'Indica la marca y el modelo.');
  end if;
  if v_year is not null and v_year not between 1900 and extract(year from now())::int + 1 then
    return json_build_object('ok', false, 'error', 'El año no es válido.');
  end if;
  if v_cv is not null and v_cv not between 1 and 2000 then
    return json_build_object('ok', false, 'error', 'La potencia no es válida.');
  end if;
  if char_length(v_engine) > 60 or char_length(v_mods) > 1000 then
    return json_build_object('ok', false, 'error', 'El motor o las modificaciones son demasiado largos.');
  end if;
  if v_ig is not null and v_ig !~ '^[A-Za-z0-9._]{1,30}$' then
    return json_build_object('ok', false, 'error', 'El usuario de Instagram no es válido.');
  end if;
  if v_catalog is not null and v_catalog !~ '^[a-z0-9-]{3,120}$' then
    v_catalog := null;
  end if;
  if v_claim is not null and v_claim !~ '^[a-z0-9-]{3,80}$' then
    return json_build_object('ok', false, 'error', 'Ese coche del garaje no existe.');
  end if;

  if jsonb_typeof(v_photos) <> 'array' or jsonb_array_length(v_photos) > 6 then
    return json_build_object('ok', false, 'error', 'Como máximo 6 fotos.');
  end if;
  for v_p in select value from jsonb_array_elements(v_photos) loop
    if jsonb_typeof(v_p) <> 'object'
       or not ((v_p ->> 'src') ~ ('^u/' || v_user::text || '/[0-9a-f-]{36}$')
               or (v_claim is not null and (v_p ->> 'src') ~ '^img/garage/[a-z0-9-]{3,120}$'))
       or coalesce(v_p ->> 'w', '') !~ '^[1-9][0-9]{0,3}$'
       or coalesce(v_p ->> 'h', '') !~ '^[1-9][0-9]{0,3}$'
       or coalesce(v_p ->> 'color', '') !~ '^rgb\(\d{1,3},\d{1,3},\d{1,3}\)$' then
      return json_build_object('ok', false, 'error', 'Alguna foto no es válida. Vuelve a subirla.');
    end if;
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object('src', e.value ->> 'src', 'w', (e.value ->> 'w')::int,
                                               'h', (e.value ->> 'h')::int, 'color', e.value ->> 'color') order by e.ord), '[]'::jsonb)
    into v_clean
    from jsonb_array_elements(v_photos) with ordinality as e(value, ord);

  if p_id is null then
    if (select count(*) from public.user_cars where user_id = v_user) >= 5 then
      return json_build_object('ok', false, 'error', 'Como máximo 5 vehículos por cuenta.');
    end if;
    if v_claim is not null and exists (select 1 from public.user_cars
         where claim_car_id = v_claim and (status <> 'rechazado' or published is not null)) then
      return json_build_object('ok', false, 'error', 'Ese coche ya lo ha reclamado otra cuenta. Habla con un administrador.');
    end if;
    insert into public.user_cars (user_id, claim_car_id, catalog_id, type, brand, model, year, engine, cv, mods, instagram, photos)
    values (v_user, v_claim, v_catalog, v_type, v_brand, v_model, v_year, v_engine, v_cv, v_mods, v_ig, v_clean)
    returning id into v_id;
  else
    update public.user_cars
       set catalog_id = v_catalog, type = v_type, brand = v_brand, model = v_model, year = v_year, engine = v_engine,
           cv = v_cv, mods = v_mods, instagram = v_ig, photos = v_clean,
           status = 'pendiente', admin_note = null, updated_at = now()
     where id = p_id
    returning id into v_id;
  end if;
  return json_build_object('ok', true, 'id', v_id);
end;
$$;

-- Borrar uno de mis coches. Devuelve sus fotos para borrarlas del almacenamiento.
create or replace function public.delete_my_car(p_id uuid)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_photos jsonb;
begin
  if auth.uid() is null then
    return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.');
  end if;
  delete from public.user_cars where id = p_id and user_id = auth.uid() returning photos into v_photos;
  if v_photos is null then
    return json_build_object('ok', false, 'error', 'No encontramos ese coche en tu garaje.');
  end if;
  return json_build_object('ok', true, 'photos', v_photos);
end;
$$;

-- Coches aprobados para El Garaje público (solo la versión aprobada y el apodo del dueño).
create or replace function public.garage_public()
returns setof jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select c.published || jsonb_build_object('uid', c.id, 'claim', c.claim_car_id, 'owner', p.alias,
                                           'joined', (c.first_approved_at at time zone 'Europe/Madrid')::date)
    from public.user_cars c
    join public.profiles p on p.id = c.user_id
   where c.published is not null and not c.is_hidden
   order by c.first_approved_at desc;
$$;

-- ADMIN: coches pendientes de revisión.
create or replace function public.admin_queue()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return json_build_object('ok', false, 'error', 'Solo para administradores.');
  end if;
  return json_build_object('ok', true, 'items', (
    select coalesce(json_agg(json_build_object(
             'id', c.id, 'alias', p.alias, 'claim_car_id', c.claim_car_id, 'catalog_id', c.catalog_id,
             'type', c.type, 'brand', c.brand, 'model', c.model, 'year', c.year, 'engine', c.engine, 'cv', c.cv,
             'mods', c.mods, 'instagram', c.instagram, 'photos', c.photos, 'published', c.published,
             'updated_at', c.updated_at
           ) order by c.updated_at), '[]'::json)
      from public.user_cars c
      join public.profiles p on p.id = c.user_id
     where c.status = 'pendiente'));
end;
$$;

-- ADMIN: aprobar (se publica tal cual) o rechazar (con motivo para el dueño).
create or replace function public.admin_decide(p_id uuid, p_approve boolean, p_note text default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then
    return json_build_object('ok', false, 'error', 'Solo para administradores.');
  end if;
  if p_approve then
    update public.user_cars
       set status = 'aprobado', admin_note = null, approved_at = now(),
           first_approved_at = coalesce(first_approved_at, now()),
           published = jsonb_build_object('catalog_id', catalog_id, 'type', type, 'brand', brand, 'model', model,
                         'year', year, 'engine', engine, 'cv', cv, 'mods', mods, 'instagram', instagram, 'photos', photos)
     where id = p_id and status = 'pendiente';
  else
    if v_note is null or char_length(v_note) > 300 then
      return json_build_object('ok', false, 'error', 'Escribe el motivo del rechazo (máximo 300 caracteres).');
    end if;
    update public.user_cars set status = 'rechazado', admin_note = v_note where id = p_id and status = 'pendiente';
  end if;
  if not found then
    return json_build_object('ok', false, 'error', 'Ese coche ya no está pendiente.');
  end if;
  return json_build_object('ok', true);
end;
$$;

-- ADMIN: retirar un coche de El Garaje (o volver a mostrarlo).
create or replace function public.admin_set_hidden(p_id uuid, p_hidden boolean)
returns json
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return json_build_object('ok', false, 'error', 'Solo para administradores.');
  end if;
  update public.user_cars set is_hidden = p_hidden where id = p_id;
  return json_build_object('ok', found);
end;
$$;

revoke all on function public.is_admin() from public;
revoke all on function public.my_cars() from public;
revoke all on function public.save_my_car(uuid, jsonb) from public;
revoke all on function public.delete_my_car(uuid) from public;
revoke all on function public.garage_public() from public;
revoke all on function public.admin_queue() from public;
revoke all on function public.admin_decide(uuid, boolean, text) from public;
revoke all on function public.admin_set_hidden(uuid, boolean) from public;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.my_cars() to authenticated;
grant execute on function public.save_my_car(uuid, jsonb) to authenticated;
grant execute on function public.delete_my_car(uuid) to authenticated;
grant execute on function public.garage_public() to anon, authenticated;
grant execute on function public.admin_queue() to authenticated;
grant execute on function public.admin_decide(uuid, boolean, text) to authenticated;
grant execute on function public.admin_set_hidden(uuid, boolean) to authenticated;

-- Fotos: bucket público "garage" (WebP o JPEG, máx. 3 MB). Cada cuenta sube y
-- borra solo en su carpeta (<id de usuario>/...). Nadie puede listar el bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('garage', 'garage', true, 3145728, array['image/webp', 'image/jpeg'])
on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "garaje: subir a mi carpeta" on storage.objects;
create policy "garaje: subir a mi carpeta" on storage.objects for insert to authenticated
  with check (bucket_id = 'garage' and (storage.foldername(name))[1] = (select auth.uid()::text));
drop policy if exists "garaje: borrar de mi carpeta" on storage.objects;
create policy "garaje: borrar de mi carpeta" on storage.objects for delete to authenticated
  using (bucket_id = 'garage' and (storage.foldername(name))[1] = (select auth.uid()::text));

-- =====================================================================
-- TEMPORADAS · Pase de 20 niveles, actividades, misiones y perfil
-- ---------------------------------------------------------------------
--   · Cada actividad validada con QR sube UN nivel (máx. el de la
--     temporada, 20). Cuentan rutas, quedadas, eventos, benéficos,
--     exposiciones… si el admin las marca con counts = true.
--   · Niveles y recompensas (gratis y premium) en season_levels.
--   · Misiones: automáticas (racha, asistencias, nivel, solidarias) o
--     manuales (las concede un admin: líder de convoy, explorador…).
--   · Perfil: foto (por defecto, la de su coche publicado), título
--     elegido entre los desbloqueados, racha, historial y recompensas.
-- =====================================================================

-- Temporada 1: del 1 de diciembre de 2026 al 30 de junio de 2027, 20 niveles
alter table public.seasons add column if not exists levels int not null default 20 check (levels between 1 and 100);
update public.seasons set starts_on = date '2026-12-01', ends_on = date '2027-06-30'
 where name = 'Temporada 1' and (starts_on <> date '2026-12-01' or ends_on is distinct from date '2027-06-30');

-- Tipos de actividad y si cuentan para el pase
alter table public.routes drop constraint if exists routes_kind_check;
alter table public.routes add constraint routes_kind_check
  check (kind in ('ruta', 'quedada', 'evento', 'benefico', 'exposicion', 'solidaria', 'otro'));
alter table public.routes add column if not exists counts boolean not null default true;   -- sube nivel
grant select (counts) on public.routes to anon, authenticated;

-- Perfil: foto y título elegidos
alter table public.profiles add column if not exists avatar jsonb;          -- {src, w, h, color} o null = la de su coche
alter table public.profiles add column if not exists title text;            -- título elegido (null = el último desbloqueado)

create table if not exists public.season_levels (
  season_id       int not null references public.seasons (id) on delete cascade,
  level           int not null check (level >= 1),
  title           text not null,
  free_reward     text,
  premium_reward  text,
  primary key (season_id, level)
);
alter table public.season_levels enable row level security;
revoke all on public.season_levels from anon, authenticated;
grant select on public.season_levels to anon, authenticated;
drop policy if exists "niveles: leer" on public.season_levels;
create policy "niveles: leer" on public.season_levels for select to anon, authenticated using (true);

-- Niveles por defecto de la Temporada 1 (se pueden cambiar desde el panel de admin)
insert into public.season_levels (season_id, level, title, free_reward, premium_reward)
select s.id, v.level, v.title, v.free_reward, v.premium_reward
  from public.seasons s,
       (values
         (1, 'Novato',             'Insignia Novato',                         null),
         (2, 'Rookie',             'Insignia Rookie',                         null),
         (3, 'Aprendiz',           'Insignia Aprendiz',                       null),
         (4, 'Callejero',          'Insignia Callejero',                      null),
         (5, 'Piloto de puerto',   'Título «Piloto de puerto»',               'Pegatina exclusiva'),
         (6, 'Trazada',            'Insignia Trazada',                        null),
         (7, 'Ápex',               'Insignia Ápex',                           null),
         (8, 'Contravolante',      'Eliges tu posición de salida en una ruta', null),
         (9, 'Punta-tacón',        'Insignia Punta-tacón',                    null),
         (10, 'Touge Runner',      'Título «Touge Runner»',                   'Llavero personalizado'),
         (11, 'Convoy',            'Insignia Convoy',                         null),
         (12, 'Montaña',           'Plaza reservada en quedadas y eventos',   null),
         (13, 'Nocturno',          'Insignia Nocturno',                       null),
         (14, 'Kaidō',             'Insignia Kaidō',                          null),
         (15, 'Ace',               'Título «Ace»',                            'Ambientador o accesorio'),
         (16, 'Veterano',          'Insignia Veterano',                       null),
         (17, 'Maestro',           'Insignia Maestro',                        null),
         (18, 'Leyenda local',     'Insignia Leyenda local',                  null),
         (19, 'Espíritu touge',    'Insignia Espíritu touge',                 null),
         (20, 'Leyenda del puerto','Título «Leyenda del puerto»',             'Camiseta exclusiva de temporada')
       ) as v(level, title, free_reward, premium_reward)
 where s.name = 'Temporada 1'
on conflict (season_id, level) do nothing;

create table if not exists public.missions (
  id               serial primary key,
  code             text not null unique check (code ~ '^[a-z0-9-]{2,40}$'),
  title            text not null,
  description      text not null,
  kind             text not null check (kind in ('racha', 'asistencias', 'nivel', 'solidaria', 'manual')),
  target           int not null default 1 check (target between 1 and 100),
  reward           text,
  reward_physical  boolean not null default false,   -- hay que entregarla en mano
  is_active        boolean not null default true,
  sort             int not null default 0
);
alter table public.missions enable row level security;
revoke all on public.missions from anon, authenticated;
grant select on public.missions to anon, authenticated;
drop policy if exists "misiones: leer" on public.missions;
create policy "misiones: leer" on public.missions for select to anon, authenticated using (true);

insert into public.missions (code, title, description, kind, target, reward, reward_physical, sort) values
  ('constancia',    'Constancia',    'Asiste a 4 rutas oficiales seguidas.',                 'racha',       4,  'Insignia Constancia',   false, 10),
  ('veterano',      'Veterano',      'Asiste a 10 actividades durante la temporada.',       'asistencias', 10, 'Insignia Veterano',     false, 20),
  ('solidario',     'Solidario',     'Participa en una actividad benéfica o solidaria.',    'solidaria',   1,  'Insignia Solidaria',    false, 30),
  ('lider',         'Líder',         'Lidera un convoy en una ruta oficial.',                'manual',      1,  'Insignia Líder',        false, 40),
  ('explorador',    'Explorador',    'Propón una ruta que acabe siendo oficial.',            'manual',      1,  'Insignia Explorador',   false, 50),
  ('incondicional', 'Incondicional', 'Completa los 20 niveles del pase.',                    'nivel',       20, 'Recompensa por anunciar', true, 60)
on conflict (code) do nothing;

-- Misiones manuales concedidas por un admin (progress suma; se completa al llegar a target)
create table if not exists public.mission_grants (
  mission_id  int not null references public.missions (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  season_id   int not null references public.seasons (id) on delete cascade,
  progress    int not null default 1 check (progress >= 0),
  granted_by  uuid references public.profiles (id) on delete set null,
  updated_at  timestamptz not null default now(),
  primary key (mission_id, user_id, season_id)
);
alter table public.mission_grants enable row level security;
revoke all on public.mission_grants from anon, authenticated;

-- Recompensas físicas entregadas (premium por nivel o misiones)
create table if not exists public.reward_deliveries (
  user_id       uuid not null references public.profiles (id) on delete cascade,
  season_id     int not null references public.seasons (id) on delete cascade,
  source        text not null check (source in ('nivel', 'mision')),
  ref           text not null,             -- nº de nivel o código de misión
  delivered_at  timestamptz not null default now(),
  delivered_by  uuid references public.profiles (id) on delete set null,
  primary key (user_id, season_id, source, ref)
);
alter table public.reward_deliveries enable row level security;
revoke all on public.reward_deliveries from anon, authenticated;

-- Pase premium por temporada (lo activa un admin cuando se ha pagado)
create table if not exists public.season_passes (
  user_id        uuid not null references public.profiles (id) on delete cascade,
  season_id      int not null references public.seasons (id) on delete cascade,
  amount         numeric(8, 2) not null default 0 check (amount >= 0),
  method         text,                     -- bizum, efectivo…
  paid_on        date not null default current_date,
  registered_by  uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now(),
  primary key (user_id, season_id)
);
alter table public.season_passes enable row level security;
revoke all on public.season_passes from anon, authenticated;

-- Aportaciones voluntarias (las registra un admin). Rangos acumulativos.
create table if not exists public.contributions (
  id             serial primary key,
  user_id        uuid references public.profiles (id) on delete set null,
  amount         numeric(8, 2) not null check (amount > 0),
  method         text,
  note           text,
  paid_on        date not null default current_date,
  registered_by  uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now()
);
alter table public.contributions enable row level security;
revoke all on public.contributions from anon, authenticated;

-- Movimientos de tesorería (gastos e ingresos que no son aportaciones ni pases)
create table if not exists public.treasury (
  id             serial primary key,
  kind           text not null check (kind in ('ingreso', 'gasto')),
  amount         numeric(10, 2) not null check (amount > 0),
  concept        text not null check (char_length(concept) between 2 and 120),
  category       text not null default 'otros'
                 check (category in ('regalos', 'merchandising', 'eventos', 'web', 'patrocinio', 'otros')),
  moved_on       date not null default current_date,
  registered_by  uuid references public.profiles (id) on delete set null,
  created_at     timestamptz not null default now()
);
alter table public.treasury enable row level security;
revoke all on public.treasury from anon, authenticated;

-- ------------------------------------------------ Funciones internas
create or replace function public.active_season()
returns public.seasons
language sql stable security definer set search_path = ''
as $$ select * from public.seasons where is_active limit 1; $$;

-- Foto de perfil: la elegida o, si no, la primera de su coche publicado
create or replace function public.member_avatar(p_user uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select avatar from public.profiles where id = p_user),
    (select c.published -> 'photos' -> 0 from public.user_cars c
      where c.user_id = p_user and c.published is not null and not c.is_hidden
        and jsonb_array_length(c.published -> 'photos') > 0
      order by c.first_approved_at limit 1));
$$;

-- Actividades que suben nivel en una temporada
create or replace function public.member_activities(p_user uuid, p_season int)
returns int
language sql stable security definer set search_path = ''
as $$
  select count(*)::int from public.checkins c join public.routes r on r.id = c.route_id
   where c.user_id = p_user and r.season_id = p_season and r.counts;
$$;

create or replace function public.supporter_rank(p_user uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select case when t >= 40 then 'BEATER' when t >= 25 then 'BOOSTER' when t >= 15 then 'SUPPORTER' end
    from (select coalesce(sum(amount), 0) as t from public.contributions where user_id = p_user) x;
$$;

-- Título que se muestra: el elegido (si lo tiene desbloqueado) o el de su nivel
create or replace function public.member_title(p_user uuid, p_season int)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_level int := least(public.member_activities(p_user, p_season),
                       coalesce((select levels from public.seasons where id = p_season), 20));
  v_pick  text := (select title from public.profiles where id = p_user);
begin
  if v_pick is not null and exists (select 1 from public.season_levels
       where season_id = p_season and level <= v_level and title = v_pick) then
    return v_pick;
  end if;
  return (select title from public.season_levels where season_id = p_season and level <= v_level
           order by level desc limit 1);
end;
$$;

-- Racha de rutas oficiales seguidas (actual y mejor) hasta hoy
create or replace function public.member_streak(p_user uuid, p_season int)
returns json
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_cur int := 0;
  v_best int := 0;
  v_run int := 0;
  r record;
begin
  for r in
    select exists (select 1 from public.checkins c where c.user_id = p_user and c.route_id = ro.id) as went
      from public.routes ro
     where ro.season_id = p_season and ro.kind = 'ruta' and ro.counts and ro.date <= current_date
     order by ro.date, ro.created_at
  loop
    if r.went then v_run := v_run + 1; else v_run := 0; end if;
    v_best := greatest(v_best, v_run);
  end loop;
  v_cur := v_run;
  return json_build_object('current', v_cur, 'best', v_best);
end;
$$;

-- Progreso de cada misión para un miembro
create or replace function public.member_missions(p_user uuid, p_season int)
returns json
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_level  int := least(public.member_activities(p_user, p_season),
                        coalesce((select levels from public.seasons where id = p_season), 20));
  v_acts   int := public.member_activities(p_user, p_season);
  v_best   int := (public.member_streak(p_user, p_season) ->> 'best')::int;
  v_solid  int := (select count(*)::int from public.checkins c join public.routes r on r.id = c.route_id
                    where c.user_id = p_user and r.season_id = p_season and r.kind in ('benefico', 'solidaria'));
begin
  return (
    select coalesce(json_agg(json_build_object(
             'code', m.code, 'title', m.title, 'description', m.description, 'kind', m.kind,
             'target', m.target, 'reward', m.reward, 'physical', m.reward_physical,
             'progress', least(m.target, p.v), 'done', p.v >= m.target) order by m.sort, m.id), '[]'::json)
      from public.missions m
      cross join lateral (select case m.kind
                                   when 'racha' then v_best
                                   when 'asistencias' then v_acts
                                   when 'nivel' then v_level
                                   when 'solidaria' then v_solid
                                   else coalesce((select g.progress from public.mission_grants g
                                                   where g.mission_id = m.id and g.user_id = p_user
                                                     and g.season_id = p_season), 0)
                                 end as v) p
     where m.is_active);
end;
$$;

-- Recompensas físicas: conseguidas (premium por nivel y misiones físicas) y entregadas
create or replace function public.member_rewards(p_user uuid, p_season int)
returns json
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_level   int := least(public.member_activities(p_user, p_season),
                         coalesce((select levels from public.seasons where id = p_season), 20));
  v_premium boolean := exists (select 1 from public.season_passes where user_id = p_user and season_id = p_season);
  v_all     json;
begin
  select coalesce(json_agg(x order by x.ord), '[]'::json) into v_all
    from (
      select 'nivel' as source, l.level::text as ref, l.premium_reward as text, l.level as ord,
             d.delivered_at
        from public.season_levels l
        left join public.reward_deliveries d
               on d.user_id = p_user and d.season_id = p_season and d.source = 'nivel' and d.ref = l.level::text
       where v_premium and l.season_id = p_season and l.level <= v_level and l.premium_reward is not null
      union all
      select 'mision', m->>'code', m->>'reward', 1000, d.delivered_at
        from json_array_elements(public.member_missions(p_user, p_season)) m
        left join public.reward_deliveries d
               on d.user_id = p_user and d.season_id = p_season and d.source = 'mision' and d.ref = m->>'code'
       where (m->>'done')::boolean and (m->>'physical')::boolean
    ) x;
  return v_all;
end;
$$;

revoke all on function public.active_season() from public;
revoke all on function public.member_avatar(uuid) from public;
revoke all on function public.member_activities(uuid, int) from public;
revoke all on function public.supporter_rank(uuid) from public;
revoke all on function public.member_title(uuid, int) from public;
revoke all on function public.member_streak(uuid, int) from public;
revoke all on function public.member_missions(uuid, int) from public;
revoke all on function public.member_rewards(uuid, int) from public;

-- ------------------------------------------------ Funciones públicas

-- Temporada activa, sus niveles y sus actividades (sin códigos ni datos privados)
create or replace function public.season_info()
returns json
language sql stable security definer set search_path = ''
as $$
  select json_build_object(
    'season', (select json_build_object('id', s.id, 'name', s.name, 'starts_on', s.starts_on, 'ends_on', s.ends_on, 'levels', s.levels)
                 from public.seasons s where s.is_active),
    'levels', (select coalesce(json_agg(json_build_object('level', l.level, 'title', l.title, 'free', l.free_reward,
                                                          'premium', l.premium_reward) order by l.level), '[]'::json)
                 from public.season_levels l join public.seasons s on s.id = l.season_id and s.is_active),
    'routes', (select coalesce(json_agg(json_build_object('id', r.id, 'title', r.title, 'kind', r.kind, 'date', r.date,
                                                          'counts', r.counts, 'opens', r.checkin_opens, 'closes', r.checkin_closes)
                                        order by r.date), '[]'::json)
                 from public.routes r join public.seasons s on s.id = r.season_id and s.is_active),
    'missions', (select coalesce(json_agg(json_build_object('code', m.code, 'title', m.title, 'description', m.description,
                                                            'target', m.target, 'reward', m.reward) order by m.sort, m.id), '[]'::json)
                   from public.missions m where m.is_active));
$$;

-- Ranking de la temporada activa: nivel (= actividades), foto, título y distintivo de colaborador
drop function if exists public.leaderboard(int);
create or replace function public.leaderboard(p_limit int default 50)
returns table (alias text, level int, activities int, is_me boolean, avatar jsonb, title text, supporter text, premium boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with s as (select * from public.seasons where is_active limit 1),
  t as (
    select p.id, p.alias, count(*)::int as acts, min(c.created_at) as first_at, max(c.created_at) as last_at
      from public.profiles p
      join public.checkins c on c.user_id = p.id
      join public.routes r on r.id = c.route_id and r.counts
      join s on s.id = r.season_id
     where p.is_public or p.id = auth.uid()
     group by p.id, p.alias)
  select t.alias, least(t.acts, (select levels from s)) as level, t.acts,
         coalesce(t.id = auth.uid(), false) as is_me,
         public.member_avatar(t.id), public.member_title(t.id, (select id from s)),
         public.supporter_rank(t.id),
         exists (select 1 from public.season_passes sp where sp.user_id = t.id and sp.season_id = (select id from s))
    from t
   order by t.acts desc, t.last_at asc
   limit least(greatest(p_limit, 1), 200);
$$;

-- Mi perfil completo
drop function if exists public.my_pass();
create or replace function public.my_profile()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_s    public.seasons;
  v_p    public.profiles;
  v_acts int;
begin
  if v_user is null then
    return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.');
  end if;
  select * into v_p from public.profiles where id = v_user;
  select * into v_s from public.seasons where is_active limit 1;
  v_acts := coalesce(public.member_activities(v_user, v_s.id), 0);
  return json_build_object(
    'ok', true,
    'alias', v_p.alias, 'is_public', v_p.is_public, 'is_admin', v_p.is_admin, 'is_organizer', v_p.is_organizer,
    'avatar', public.member_avatar(v_user), 'avatar_custom', v_p.avatar is not null,
    'title', public.member_title(v_user, v_s.id),
    'titles', (select coalesce(json_agg(l.title order by l.level), '[]'::json) from public.season_levels l
                where l.season_id = v_s.id and l.level <= least(v_acts, v_s.levels)),
    'level', least(v_acts, coalesce(v_s.levels, 20)), 'activities', v_acts,
    'premium', exists (select 1 from public.season_passes where user_id = v_user and season_id = v_s.id),
    'history', (select coalesce(json_agg(json_build_object('title', r.title, 'kind', r.kind, 'date', r.date, 'counts', r.counts)
                                         order by r.date desc), '[]'::json)
                  from public.checkins c join public.routes r on r.id = c.route_id
                 where c.user_id = v_user and r.season_id = v_s.id),
    'streak', public.member_streak(v_user, v_s.id),
    'missions', public.member_missions(v_user, v_s.id),
    'rewards', public.member_rewards(v_user, v_s.id),
    'supporter', json_build_object('rank', public.supporter_rank(v_user),
                                   'total', (select coalesce(sum(amount), 0) from public.contributions where user_id = v_user)));
end;
$$;

-- Cambiar mi foto de perfil (null = volver a la de mi coche), mi título o mi visibilidad
create or replace function public.set_profile(p_changes jsonb)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_a    jsonb := p_changes -> 'avatar';
begin
  if v_user is null then
    return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.');
  end if;
  if p_changes ? 'avatar' then
    if v_a is null or jsonb_typeof(v_a) = 'null' then
      update public.profiles set avatar = null where id = v_user;
    elsif jsonb_typeof(v_a) = 'object'
          and ((v_a ->> 'src') ~ ('^u/' || v_user::text || '/[0-9a-f-]{36}$') or (v_a ->> 'src') ~ '^img/garage/[a-z0-9-]{3,120}$')
          and coalesce(v_a ->> 'w', '') ~ '^[1-9][0-9]{0,3}$' and coalesce(v_a ->> 'h', '') ~ '^[1-9][0-9]{0,3}$'
          and coalesce(v_a ->> 'color', '') ~ '^rgb\(\d{1,3},\d{1,3},\d{1,3}\)$' then
      update public.profiles
         set avatar = jsonb_build_object('src', v_a ->> 'src', 'w', (v_a ->> 'w')::int, 'h', (v_a ->> 'h')::int, 'color', v_a ->> 'color')
       where id = v_user;
    else
      return json_build_object('ok', false, 'error', 'Esa foto no es válida.');
    end if;
  end if;
  if p_changes ? 'title' then
    update public.profiles set title = nullif(trim(p_changes ->> 'title'), '') where id = v_user;
  end if;
  if p_changes ? 'is_public' then
    update public.profiles set is_public = coalesce((p_changes ->> 'is_public')::boolean, true) where id = v_user;
  end if;
  return json_build_object('ok', true);
end;
$$;

revoke all on function public.season_info() from public;
revoke all on function public.leaderboard(int) from public;
revoke all on function public.my_profile() from public;
revoke all on function public.set_profile(jsonb) from public;
grant execute on function public.season_info() to anon, authenticated;
grant execute on function public.leaderboard(int) to anon, authenticated;
grant execute on function public.my_profile() to authenticated;
grant execute on function public.set_profile(jsonb) to authenticated;

-- =====================================================================
-- ADMINISTRACIÓN · actividades, niveles, misiones, miembros, premium,
-- aportaciones, tesorería, entregas y temporadas (solo is_admin)
-- =====================================================================

-- Avisos dentro de la web (la campana)
create table if not exists public.notifications (
  id          bigserial primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  text        text not null,
  link        text,
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index if not exists notifications_user on public.notifications (user_id, created_at desc);
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;

create or replace function public.notify(p_user uuid, p_text text, p_link text default null)
returns void language sql security definer set search_path = ''
as $$ insert into public.notifications (user_id, text, link) select p_user, left(p_text, 300), p_link where p_user is not null; $$;

create or replace function public.notify_admins(p_text text, p_link text default null)
returns void language sql security definer set search_path = ''
as $$ insert into public.notifications (user_id, text, link) select id, left(p_text, 300), p_link from public.profiles where is_admin; $$;
revoke all on function public.notify(uuid, text, text) from public;
revoke all on function public.notify_admins(text, text) from public;

create or replace function public.my_notifications()
returns json language sql stable security definer set search_path = ''
as $$
  select coalesce(json_agg(json_build_object('id', n.id, 'text', n.text, 'link', n.link, 'at', n.created_at, 'read', n.read_at is not null)
                           order by n.created_at desc), '[]'::json)
    from (select * from public.notifications where user_id = auth.uid() order by created_at desc limit 30) n;
$$;

create or replace function public.read_notifications()
returns void language sql security definer set search_path = ''
as $$ update public.notifications set read_at = now() where user_id = auth.uid() and read_at is null; $$;

-- Avisos automáticos de Mi garaje
create or replace function public.notify_user_cars()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'pendiente' and (tg_op = 'INSERT' or old.status is distinct from 'pendiente') then
    perform public.notify_admins('Hay un coche pendiente de revisar: ' || new.brand || ' ' || new.model || '.', '#garaje');
  elsif tg_op = 'UPDATE' and new.status = 'aprobado' and old.status = 'pendiente' then
    perform public.notify(new.user_id, 'Tu ' || new.brand || ' ' || new.model || ' ya está publicado en El Garaje.', '#garaje');
  elsif tg_op = 'UPDATE' and new.status = 'rechazado' and old.status = 'pendiente' then
    perform public.notify(new.user_id, 'Tu ' || new.brand || ' ' || new.model || ' no se ha publicado: ' || coalesce(new.admin_note, 'revisa los datos') || '.', '#garaje');
  end if;
  return new;
end;
$$;
drop trigger if exists user_cars_notify on public.user_cars;
create trigger user_cars_notify after insert or update of status on public.user_cars
  for each row execute function public.notify_user_cars();

-- Miembros (búsqueda para el panel)
create or replace function public.admin_members(p_q text default '')
returns json language plpgsql stable security definer set search_path = ''
as $$
declare v_s int := (select id from public.seasons where is_active limit 1);
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  return json_build_object('ok', true, 'items', (
    select coalesce(json_agg(json_build_object(
             'alias', p.alias, 'is_admin', p.is_admin, 'is_organizer', p.is_organizer,
             'level', least(public.member_activities(p.id, v_s), coalesce((select levels from public.seasons where id = v_s), 20)),
             'premium', exists (select 1 from public.season_passes sp where sp.user_id = p.id and sp.season_id = v_s),
             'supporter', public.supporter_rank(p.id),
             'missions', (select coalesce(json_agg(json_build_object('code', m.code, 'progress', g.progress)), '[]'::json)
                            from public.mission_grants g join public.missions m on m.id = g.mission_id
                           where g.user_id = p.id and g.season_id = v_s)
           ) order by lower(p.alias)), '[]'::json)
      from (select * from public.profiles
             where trim(coalesce(p_q, '')) = '' or alias ilike '%' || replace(replace(trim(p_q), '%', ''), '_', '\_') || '%'
             order by lower(alias) limit 60) p));
end;
$$;

create or replace function public.admin_set_organizer(p_alias text, p_value boolean)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  update public.profiles set is_organizer = p_value where lower(alias) = lower(trim(p_alias));
  if not found then return json_build_object('ok', false, 'error', 'No hay nadie con ese apodo.'); end if;
  return json_build_object('ok', true);
end;
$$;

-- Actividades de la temporada activa (crear/editar/borrar y asistentes)
create or replace function public.admin_activities()
returns json language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_organizer() then return json_build_object('ok', false, 'error', 'Solo para organizadores.'); end if;
  return json_build_object('ok', true, 'items', (
    select coalesce(json_agg(json_build_object('id', r.id, 'title', r.title, 'kind', r.kind, 'date', r.date, 'counts', r.counts,
             'opens', r.checkin_opens, 'closes', r.checkin_closes,
             'attendees', (select count(*) from public.checkins c where c.route_id = r.id)) order by r.date desc), '[]'::json)
      from public.routes r join public.seasons s on s.id = r.season_id and s.is_active));
end;
$$;

create or replace function public.admin_save_activity(p jsonb)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_id     uuid := nullif(p ->> 'id', '')::uuid;
  v_title  text := trim(coalesce(p ->> 'title', ''));
  v_kind   text := coalesce(nullif(p ->> 'kind', ''), 'ruta');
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
  exception when others then
    return json_build_object('ok', false, 'error', 'Revisa la fecha y las horas del check-in.');
  end;
  if char_length(v_title) not between 3 and 80 then return json_build_object('ok', false, 'error', 'El nombre tiene que tener entre 3 y 80 caracteres.'); end if;
  if v_kind not in ('ruta', 'quedada', 'evento', 'benefico', 'exposicion', 'solidaria', 'otro') then return json_build_object('ok', false, 'error', 'Tipo de actividad no válido.'); end if;
  if v_date is null or v_opens is null or v_closes is null or v_closes <= v_opens then
    return json_build_object('ok', false, 'error', 'El check-in tiene que cerrarse después de abrirse.');
  end if;
  if v_id is null then
    insert into public.routes (season_id, title, kind, date, points, counts, checkin_opens, checkin_closes)
    values (v_season, v_title, v_kind, v_date, 0, coalesce((p ->> 'counts')::boolean, true), v_opens, v_closes)
    returning id into v_id;
  else
    update public.routes set title = v_title, kind = v_kind, date = v_date, counts = coalesce((p ->> 'counts')::boolean, true),
           checkin_opens = v_opens, checkin_closes = v_closes
     where id = v_id;
    if not found then return json_build_object('ok', false, 'error', 'Esa actividad no existe.'); end if;
  end if;
  return json_build_object('ok', true, 'id', v_id);
end;
$$;

create or replace function public.admin_delete_activity(p_id uuid)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if exists (select 1 from public.checkins where route_id = p_id) then
    return json_build_object('ok', false, 'error', 'Esta actividad ya tiene asistentes: quítalos antes de borrarla.');
  end if;
  delete from public.routes where id = p_id;
  return json_build_object('ok', found);
end;
$$;

-- Niveles y recompensas de la temporada activa
create or replace function public.admin_save_level(p_level int, p_title text, p_free text, p_premium text)
returns json language plpgsql security definer set search_path = ''
as $$
declare v_s public.seasons := (select s from public.seasons s where is_active limit 1);
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if v_s.id is null or p_level not between 1 and v_s.levels then return json_build_object('ok', false, 'error', 'Nivel no válido.'); end if;
  if char_length(trim(coalesce(p_title, ''))) not between 2 and 40 then return json_build_object('ok', false, 'error', 'El título tiene que tener entre 2 y 40 caracteres.'); end if;
  insert into public.season_levels (season_id, level, title, free_reward, premium_reward)
  values (v_s.id, p_level, trim(p_title), nullif(trim(coalesce(p_free, '')), ''), nullif(trim(coalesce(p_premium, '')), ''))
  on conflict (season_id, level) do update
     set title = excluded.title, free_reward = excluded.free_reward, premium_reward = excluded.premium_reward;
  return json_build_object('ok', true);
end;
$$;

-- Misiones
create or replace function public.admin_missions()
returns json language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  return json_build_object('ok', true, 'items', (select coalesce(json_agg(json_build_object(
    'code', code, 'title', title, 'description', description, 'kind', kind, 'target', target, 'reward', reward,
    'physical', reward_physical, 'active', is_active) order by sort, id), '[]'::json) from public.missions));
end;
$$;

create or replace function public.admin_save_mission(p jsonb)
returns json language plpgsql security definer set search_path = ''
as $$
declare v_code text := lower(trim(coalesce(p ->> 'code', '')));
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if v_code !~ '^[a-z0-9-]{2,40}$' then return json_build_object('ok', false, 'error', 'El código solo admite minúsculas, números y guiones.'); end if;
  if char_length(trim(coalesce(p ->> 'title', ''))) not between 2 and 40 or char_length(trim(coalesce(p ->> 'description', ''))) not between 5 and 200 then
    return json_build_object('ok', false, 'error', 'Pon un título (2-40) y una descripción (5-200).');
  end if;
  if coalesce(p ->> 'kind', '') not in ('racha', 'asistencias', 'nivel', 'solidaria', 'manual') then
    return json_build_object('ok', false, 'error', 'Tipo de misión no válido.');
  end if;
  insert into public.missions (code, title, description, kind, target, reward, reward_physical, is_active, sort)
  values (v_code, trim(p ->> 'title'), trim(p ->> 'description'), p ->> 'kind', greatest(1, least(100, coalesce((p ->> 'target')::int, 1))),
          nullif(trim(coalesce(p ->> 'reward', '')), ''), coalesce((p ->> 'physical')::boolean, false),
          coalesce((p ->> 'active')::boolean, true), coalesce((select max(sort) + 10 from public.missions), 10))
  on conflict (code) do update
     set title = excluded.title, description = excluded.description, kind = excluded.kind, target = excluded.target,
         reward = excluded.reward, reward_physical = excluded.reward_physical, is_active = excluded.is_active;
  return json_build_object('ok', true);
end;
$$;

-- Sumar progreso en una misión manual (delta negativo para quitar)
create or replace function public.admin_grant_mission(p_code text, p_alias text, p_delta int default 1)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_m    public.missions := (select m from public.missions m where code = p_code);
  v_user uuid := (select id from public.profiles where lower(alias) = lower(trim(p_alias)));
  v_s    int := (select id from public.seasons where is_active limit 1);
  v_p    int;
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if v_m.id is null or v_m.kind <> 'manual' then return json_build_object('ok', false, 'error', 'Esa misión no es manual.'); end if;
  if v_user is null then return json_build_object('ok', false, 'error', 'No hay nadie con ese apodo.'); end if;
  insert into public.mission_grants (mission_id, user_id, season_id, progress, granted_by)
  values (v_m.id, v_user, v_s, greatest(0, p_delta), auth.uid())
  on conflict (mission_id, user_id, season_id) do update
     set progress = greatest(0, public.mission_grants.progress + p_delta), granted_by = auth.uid(), updated_at = now()
  returning progress into v_p;
  if v_p >= v_m.target and p_delta > 0 then
    perform public.notify(v_user, '¡Misión completada: ' || v_m.title || '!', '#pase');
  end if;
  return json_build_object('ok', true, 'progress', v_p);
end;
$$;

-- Pase premium (pagado a mano: lo activa un admin)
create or replace function public.admin_set_premium(p_alias text, p_on boolean, p_amount numeric default 35, p_method text default null)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select id from public.profiles where lower(alias) = lower(trim(p_alias)));
  v_s    int := (select id from public.seasons where is_active limit 1);
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if v_user is null then return json_build_object('ok', false, 'error', 'No hay nadie con ese apodo.'); end if;
  if p_on then
    insert into public.season_passes (user_id, season_id, amount, method, registered_by)
    values (v_user, v_s, greatest(0, coalesce(p_amount, 0)), nullif(trim(coalesce(p_method, '')), ''), auth.uid())
    on conflict (user_id, season_id) do update set amount = excluded.amount, method = excluded.method, registered_by = auth.uid();
    perform public.notify(v_user, 'Tu pase premium de esta temporada está activado. ¡Gracias por apoyar Touge Spirit!', '#pase');
  else
    delete from public.season_passes where user_id = v_user and season_id = v_s;
  end if;
  return json_build_object('ok', true);
end;
$$;

-- Aportaciones
create or replace function public.admin_add_contribution(p_alias text, p_amount numeric, p_method text default null, p_note text default null, p_paid_on date default current_date)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select id from public.profiles where lower(alias) = lower(trim(coalesce(p_alias, ''))));
  v_before text;
  v_after text;
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if coalesce(p_amount, 0) <= 0 or p_amount > 10000 then return json_build_object('ok', false, 'error', 'Cantidad no válida.'); end if;
  if nullif(trim(coalesce(p_alias, '')), '') is not null and v_user is null then
    return json_build_object('ok', false, 'error', 'No hay nadie con ese apodo (déjalo vacío si es anónima).');
  end if;
  v_before := public.supporter_rank(v_user);
  insert into public.contributions (user_id, amount, method, note, paid_on, registered_by)
  values (v_user, p_amount, nullif(trim(coalesce(p_method, '')), ''), nullif(trim(coalesce(p_note, '')), ''), coalesce(p_paid_on, current_date), auth.uid());
  v_after := public.supporter_rank(v_user);
  if v_user is not null then
    perform public.notify(v_user, 'Gracias por tu aportación de ' || p_amount || ' €' ||
      case when v_after is distinct from v_before and v_after is not null then '. Ahora eres ' || v_after || '.' else '.' end, '#apoya');
  end if;
  return json_build_object('ok', true, 'rank', v_after);
end;
$$;

create or replace function public.admin_delete_contribution(p_id int)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  delete from public.contributions where id = p_id;
  return json_build_object('ok', found);
end;
$$;

create or replace function public.admin_finance()
returns json language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  return json_build_object('ok', true,
    'contributions', (select coalesce(json_agg(json_build_object('id', c.id, 'alias', p.alias, 'amount', c.amount, 'method', c.method,
                        'note', c.note, 'paid_on', c.paid_on) order by c.paid_on desc, c.id desc), '[]'::json)
                        from public.contributions c left join public.profiles p on p.id = c.user_id),
    'passes', (select coalesce(json_agg(json_build_object('alias', p.alias, 'amount', sp.amount, 'method', sp.method, 'paid_on', sp.paid_on)
                 order by sp.paid_on desc), '[]'::json)
                 from public.season_passes sp join public.profiles p on p.id = sp.user_id
                 join public.seasons s on s.id = sp.season_id and s.is_active),
    'treasury', (select coalesce(json_agg(json_build_object('id', t.id, 'kind', t.kind, 'amount', t.amount, 'concept', t.concept,
                   'category', t.category, 'moved_on', t.moved_on) order by t.moved_on desc, t.id desc), '[]'::json)
                   from public.treasury t));
end;
$$;

create or replace function public.admin_treasury_add(p_kind text, p_amount numeric, p_concept text, p_category text default 'otros', p_moved_on date default current_date)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if p_kind not in ('ingreso', 'gasto') or coalesce(p_amount, 0) <= 0 then return json_build_object('ok', false, 'error', 'Revisa el tipo y la cantidad.'); end if;
  if char_length(trim(coalesce(p_concept, ''))) not between 2 and 120 then return json_build_object('ok', false, 'error', 'Escribe el concepto.'); end if;
  if coalesce(p_category, '') not in ('regalos', 'merchandising', 'eventos', 'web', 'patrocinio', 'otros') then
    return json_build_object('ok', false, 'error', 'Categoría no válida.');
  end if;
  insert into public.treasury (kind, amount, concept, category, moved_on, registered_by)
  values (p_kind, p_amount, trim(p_concept), p_category, coalesce(p_moved_on, current_date), auth.uid());
  return json_build_object('ok', true);
end;
$$;

create or replace function public.admin_treasury_delete(p_id int)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  delete from public.treasury where id = p_id;
  return json_build_object('ok', found);
end;
$$;

-- Tesorería para los miembros con cuenta: saldo, totales y movimientos (sin nombres de quien aporta)
create or replace function public.treasury_summary()
returns json language plpgsql stable security definer set search_path = ''
as $$
declare
  v_contrib numeric := (select coalesce(sum(amount), 0) from public.contributions);
  v_passes  numeric := (select coalesce(sum(amount), 0) from public.season_passes);
  v_in      numeric := (select coalesce(sum(amount), 0) from public.treasury where kind = 'ingreso');
  v_out     numeric := (select coalesce(sum(amount), 0) from public.treasury where kind = 'gasto');
begin
  if auth.uid() is null then return json_build_object('ok', false, 'error', 'Entra con tu cuenta del club para ver la tesorería.'); end if;
  return json_build_object('ok', true,
    'balance', v_contrib + v_passes + v_in - v_out,
    'income', v_contrib + v_passes + v_in, 'contributions', v_contrib, 'passes', v_passes, 'other_income', v_in,
    'expenses', v_out,
    'gifts', (select coalesce(sum(amount), 0) from public.treasury where kind = 'gasto' and category in ('regalos', 'merchandising')),
    'updated', greatest((select max(created_at) from public.contributions), (select max(created_at) from public.season_passes),
                        (select max(created_at) from public.treasury)),
    'movements', (select coalesce(json_agg(x order by x.date desc), '[]'::json) from (
        select moved_on as date, kind, amount, concept, category from public.treasury
        union all select paid_on, 'ingreso', amount, 'Aportación de un miembro', 'aportaciones' from public.contributions
        union all select paid_on, 'ingreso', amount, 'Pase premium', 'premium' from public.season_passes
        order by 1 desc limit 100) x));
end;
$$;

-- Recompensas físicas pendientes de entregar (todos los miembros) y marcarlas
create or replace function public.admin_rewards()
returns json language plpgsql stable security definer set search_path = ''
as $$
declare v_s int := (select id from public.seasons where is_active limit 1);
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  return json_build_object('ok', true, 'items', (
    select coalesce(json_agg(json_build_object('alias', p.alias, 'source', r->>'source', 'ref', r->>'ref', 'text', r->>'text',
                                               'delivered_at', r->>'delivered_at') order by (r->>'delivered_at') nulls first, p.alias), '[]'::json)
      from public.profiles p
      cross join lateral json_array_elements(public.member_rewards(p.id, v_s)) r));
end;
$$;

create or replace function public.admin_deliver(p_alias text, p_source text, p_ref text, p_delivered boolean default true)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select id from public.profiles where lower(alias) = lower(trim(p_alias)));
  v_s    int := (select id from public.seasons where is_active limit 1);
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if v_user is null or p_source not in ('nivel', 'mision') then return json_build_object('ok', false, 'error', 'Datos no válidos.'); end if;
  if p_delivered then
    insert into public.reward_deliveries (user_id, season_id, source, ref, delivered_by) values (v_user, v_s, p_source, p_ref, auth.uid())
    on conflict do nothing;
  else
    delete from public.reward_deliveries where user_id = v_user and season_id = v_s and source = p_source and ref = p_ref;
  end if;
  return json_build_object('ok', true);
end;
$$;

-- Temporadas: crear una nueva (copia los niveles de la activa) y activarla
create or replace function public.admin_new_season(p_name text, p_starts date, p_ends date, p_levels int default 20, p_activate boolean default false)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_old int := (select id from public.seasons where is_active limit 1);
  v_new int;
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if char_length(trim(coalesce(p_name, ''))) not between 3 and 40 or p_starts is null or p_ends is null or p_ends <= p_starts then
    return json_build_object('ok', false, 'error', 'Pon un nombre y unas fechas válidas.');
  end if;
  insert into public.seasons (name, starts_on, ends_on, levels) values (trim(p_name), p_starts, p_ends, greatest(1, least(100, coalesce(p_levels, 20))))
  returning id into v_new;
  insert into public.season_levels (season_id, level, title, free_reward, premium_reward)
  select v_new, level, title, free_reward, premium_reward from public.season_levels where season_id = v_old and level <= coalesce(p_levels, 20);
  if p_activate then
    update public.seasons set is_active = false where is_active;
    update public.seasons set is_active = true where id = v_new;
  end if;
  return json_build_object('ok', true, 'id', v_new);
end;
$$;

create or replace function public.admin_activate_season(p_id int)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if not exists (select 1 from public.seasons where id = p_id) then return json_build_object('ok', false, 'error', 'Esa temporada no existe.'); end if;
  update public.seasons set is_active = false where is_active;
  update public.seasons set is_active = true where id = p_id;
  return json_build_object('ok', true);
end;
$$;

create or replace function public.admin_seasons()
returns json language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  return json_build_object('ok', true, 'items', (select coalesce(json_agg(json_build_object('id', id, 'name', name, 'starts_on', starts_on,
    'ends_on', ends_on, 'levels', levels, 'active', is_active) order by starts_on desc), '[]'::json) from public.seasons));
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'my_notifications()', 'read_notifications()', 'admin_members(text)', 'admin_set_organizer(text, boolean)', 'admin_activities()',
    'admin_save_activity(jsonb)', 'admin_delete_activity(uuid)', 'admin_save_level(int, text, text, text)', 'admin_missions()',
    'admin_save_mission(jsonb)', 'admin_grant_mission(text, text, int)', 'admin_set_premium(text, boolean, numeric, text)',
    'admin_add_contribution(text, numeric, text, text, date)', 'admin_delete_contribution(int)', 'admin_finance()',
    'admin_treasury_add(text, numeric, text, text, date)', 'admin_treasury_delete(int)', 'treasury_summary()', 'admin_rewards()',
    'admin_deliver(text, text, text, boolean)', 'admin_new_season(text, date, date, int, boolean)', 'admin_activate_season(int)',
    'admin_seasons()']
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- =====================================================================
-- TALLERES · ficha editable, propietarios verificados, respuestas y votos
-- ---------------------------------------------------------------------
--   · La ficha de cada taller vive aquí (contacto, horario, servicios,
--     ofertas y fotos). La web trae unos datos de serie por si no carga.
--   · Un propietario pide la ficha con «¿Eres el propietario?»; un admin
--     lo verifica y desde entonces puede editarla y responder reseñas
--     (no puede editarlas ni borrarlas).
--   · Los miembros marcan reseñas como útiles. Avisos en la web cuando
--     llega una reseña (al propietario) y cuando responde (al autor).
-- =====================================================================

alter table public.workshops add column if not exists area       text;
alter table public.workshops add column if not exists address    text;
alter table public.workshops add column if not exists maps_query text;
alter table public.workshops add column if not exists phone      text;
alter table public.workshops add column if not exists whatsapp   text;
alter table public.workshops add column if not exists instagram  text;
alter table public.workshops add column if not exists booking    text;
alter table public.workshops add column if not exists hours      text;
alter table public.workshops add column if not exists services   text;
alter table public.workshops add column if not exists about      text;
alter table public.workshops add column if not exists offer      text;    -- oferta para miembros de Touge Spirit
alter table public.workshops add column if not exists photos     jsonb not null default '[]';
alter table public.workshops add column if not exists owner_id   uuid references public.profiles (id) on delete set null;
alter table public.workshops add column if not exists sort       int not null default 0;
alter table public.workshops add column if not exists updated_at timestamptz not null default now();

-- Datos de serie de los talleres afiliados (solo rellena lo vacío)
update public.workshops set area = coalesce(area, 'Almería'), maps_query = coalesce(maps_query, 'Talleres A. Padilla Almería'),
       phone = coalesce(phone, '653 99 72 94'), booking = coalesce(booking, 'Pide cita por teléfono.'), sort = 10
 where id = 'talleres-a-padilla' and maps_query is null;
update public.workshops set area = coalesce(area, 'Huércal de Almería'),
       address = coalesce(address, 'Calle el Olivo, 4 · 04230 Huércal de Almería'),
       maps_query = coalesce(maps_query, 'Calle el Olivo 4, 04230 Huércal de Almería'),
       phone = coalesce(phone, '661 54 53 12'), whatsapp = coalesce(whatsapp, '34661545312'), instagram = coalesce(instagram, 'cda_sport_service'),
       booking = coalesce(booking, 'Pide cita por mensaje directo en Instagram o por WhatsApp.'), sort = 20
 where id = 'cda-sport-service' and maps_query is null;

create table if not exists public.workshop_claims (
  id           serial primary key,
  workshop_id  text not null references public.workshops (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  message      text not null check (char_length(message) between 10 and 600),
  status       text not null default 'pendiente' check (status in ('pendiente', 'aprobada', 'rechazada')),
  admin_note   text,
  created_at   timestamptz not null default now()
);
create unique index if not exists workshop_claims_one_pending on public.workshop_claims (workshop_id, user_id) where status = 'pendiente';
alter table public.workshop_claims enable row level security;
revoke all on public.workshop_claims from anon, authenticated;

-- Ficha pública (sin el id del propietario: solo si está verificado)
create or replace function public.workshops_public()
returns json language sql stable security definer set search_path = ''
as $$
  select coalesce(json_agg(json_build_object(
           'id', w.id, 'name', w.name, 'area', w.area, 'address', w.address, 'maps_query', w.maps_query, 'phone', w.phone,
           'whatsapp', w.whatsapp, 'instagram', w.instagram, 'booking', w.booking, 'hours', w.hours, 'services', w.services,
           'about', w.about, 'offer', w.offer, 'photos', w.photos, 'verified', w.owner_id is not null,
           'is_mine', coalesce(w.owner_id = auth.uid(), false), 'active', w.is_active,
           'claim_pending', exists (select 1 from public.workshop_claims c where c.workshop_id = w.id and c.user_id = auth.uid() and c.status = 'pendiente')
         ) order by w.sort, w.name), '[]'::json)
    from public.workshops w;
$$;


-- «¿Eres el propietario de este negocio?»
create or replace function public.claim_workshop(p_workshop text, p_message text)
returns json language plpgsql security definer set search_path = ''
as $$
declare v_name text := (select name from public.workshops where id = p_workshop);
begin
  if auth.uid() is null then return json_build_object('ok', false, 'error', 'Entra con tu cuenta para reclamar el negocio.'); end if;
  if v_name is null then return json_build_object('ok', false, 'error', 'Ese negocio no existe.'); end if;
  if exists (select 1 from public.workshops where id = p_workshop and owner_id = auth.uid()) then
    return json_build_object('ok', false, 'error', 'Ya eres el propietario verificado.');
  end if;
  if char_length(trim(coalesce(p_message, ''))) not between 10 and 600 then
    return json_build_object('ok', false, 'error', 'Cuéntanos quién eres y cómo comprobarlo (10-600 caracteres).');
  end if;
  insert into public.workshop_claims (workshop_id, user_id, message) values (p_workshop, auth.uid(), trim(p_message))
  on conflict do nothing;
  if not found then return json_build_object('ok', false, 'error', 'Ya tienes una solicitud pendiente para este negocio.'); end if;
  perform public.notify_admins('Solicitud de propiedad de «' || v_name || '». Revísala en el panel de admin.', '#talleres');
  return json_build_object('ok', true);
end;
$$;

create or replace function public.admin_workshop_claims()
returns json language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  return json_build_object('ok', true, 'items', (
    select coalesce(json_agg(json_build_object('id', c.id, 'workshop', w.name, 'workshop_id', w.id, 'alias', p.alias,
             'message', c.message, 'created_at', c.created_at, 'current_owner', o.alias) order by c.created_at), '[]'::json)
      from public.workshop_claims c
      join public.workshops w on w.id = c.workshop_id
      join public.profiles p on p.id = c.user_id
      left join public.profiles o on o.id = w.owner_id
     where c.status = 'pendiente'));
end;
$$;

create or replace function public.admin_decide_claim(p_id int, p_approve boolean, p_note text default null)
returns json language plpgsql security definer set search_path = ''
as $$
declare v_c public.workshop_claims := (select c from public.workshop_claims c where id = p_id and status = 'pendiente');
        v_name text;
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if v_c.id is null then return json_build_object('ok', false, 'error', 'Esa solicitud ya no está pendiente.'); end if;
  v_name := (select name from public.workshops where id = v_c.workshop_id);
  if p_approve then
    update public.workshops set owner_id = v_c.user_id, updated_at = now() where id = v_c.workshop_id;
    update public.workshop_claims set status = 'aprobada' where id = p_id;
    update public.workshop_claims set status = 'rechazada', admin_note = 'Otra persona ha sido verificada como propietaria.'
     where workshop_id = v_c.workshop_id and status = 'pendiente';
    perform public.notify(v_c.user_id, 'Ya eres el propietario verificado de «' || v_name || '». Puedes editar la ficha y responder reseñas.', '#talleres');
  else
    update public.workshop_claims set status = 'rechazada', admin_note = nullif(trim(coalesce(p_note, '')), '') where id = p_id;
    perform public.notify(v_c.user_id, 'Tu solicitud de «' || v_name || '» no se ha aprobado' ||
      coalesce(': ' || nullif(trim(coalesce(p_note, '')), ''), '') || '.', '#talleres');
  end if;
  return json_build_object('ok', true);
end;
$$;

-- El propietario (o un admin) edita la ficha
create or replace function public.owner_update_workshop(p_workshop text, p jsonb)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_ph   jsonb := coalesce(p -> 'photos', '[]'::jsonb);
  v_x    jsonb;
  v_max  int;
  f      text;
begin
  if v_user is null or not exists (select 1 from public.workshops where id = p_workshop and (owner_id = v_user or public.is_admin())) then
    return json_build_object('ok', false, 'error', 'Solo el propietario verificado puede editar este negocio.');
  end if;
  foreach f in array array['area', 'address', 'maps_query', 'phone', 'booking', 'hours', 'services', 'about', 'offer'] loop
    v_max := 300;
    if f in ('about', 'services') then v_max := 1000; end if;
    if char_length(coalesce(p ->> f, '')) > v_max then
      return json_build_object('ok', false, 'error', 'Algún campo es demasiado largo.');
    end if;
  end loop;
  if coalesce(p ->> 'whatsapp', '') !~ '^([0-9]{9,15})?$' then return json_build_object('ok', false, 'error', 'El WhatsApp tiene que ir con prefijo y solo números (p. ej. 34600000000).'); end if;
  if coalesce(p ->> 'instagram', '') !~ '^([A-Za-z0-9._]{1,30})?$' then return json_build_object('ok', false, 'error', 'El usuario de Instagram no es válido.'); end if;
  if jsonb_typeof(v_ph) <> 'array' or jsonb_array_length(v_ph) > 8 then return json_build_object('ok', false, 'error', 'Como máximo 8 fotos.'); end if;
  for v_x in select value from jsonb_array_elements(v_ph) loop
    if not ((v_x ->> 'src') ~ '^w/[0-9a-f-]{36}/[0-9a-f-]{36}$'
            and coalesce(v_x ->> 'w', '') ~ '^[1-9][0-9]{0,3}$' and coalesce(v_x ->> 'h', '') ~ '^[1-9][0-9]{0,3}$'
            and coalesce(v_x ->> 'color', '') ~ '^rgb\(\d{1,3},\d{1,3},\d{1,3}\)$') then
      return json_build_object('ok', false, 'error', 'Alguna foto no es válida.');
    end if;
  end loop;
  update public.workshops set
    area = nullif(trim(coalesce(p ->> 'area', '')), ''), address = nullif(trim(coalesce(p ->> 'address', '')), ''),
    maps_query = nullif(trim(coalesce(p ->> 'maps_query', '')), ''), phone = nullif(trim(coalesce(p ->> 'phone', '')), ''),
    whatsapp = nullif(p ->> 'whatsapp', ''), instagram = nullif(p ->> 'instagram', ''),
    booking = nullif(trim(coalesce(p ->> 'booking', '')), ''), hours = nullif(trim(coalesce(p ->> 'hours', '')), ''),
    services = nullif(trim(coalesce(p ->> 'services', '')), ''), about = nullif(trim(coalesce(p ->> 'about', '')), ''),
    offer = nullif(trim(coalesce(p ->> 'offer', '')), ''),
    photos = (select coalesce(jsonb_agg(jsonb_build_object('src', e.value ->> 'src', 'w', (e.value ->> 'w')::int, 'h', (e.value ->> 'h')::int,
                                                           'color', e.value ->> 'color') order by e.ord), '[]'::jsonb)
                from jsonb_array_elements(v_ph) with ordinality as e(value, ord)),
    updated_at = now()
   where id = p_workshop;
  return json_build_object('ok', true);
end;
$$;

-- ADMIN: añadir un negocio nuevo o quitar su propietario
create or replace function public.admin_save_workshop(p_id text, p_name text, p_active boolean default true)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if coalesce(p_id, '') !~ '^[a-z0-9-]{2,40}$' or char_length(trim(coalesce(p_name, ''))) not between 2 and 60 then
    return json_build_object('ok', false, 'error', 'Pon un id (minúsculas y guiones) y un nombre.');
  end if;
  insert into public.workshops (id, name, is_active, sort) values (p_id, trim(p_name), coalesce(p_active, true),
                                                                   coalesce((select max(sort) + 10 from public.workshops), 10))
  on conflict (id) do update set name = excluded.name, is_active = excluded.is_active, updated_at = now();
  return json_build_object('ok', true);
end;
$$;

create or replace function public.admin_remove_owner(p_workshop text)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  update public.workshops set owner_id = null, updated_at = now() where id = p_workshop;
  return json_build_object('ok', found);
end;
$$;

-- Respuestas del propietario y votos «útil»
alter table public.reviews add column if not exists reply      text check (reply is null or char_length(reply) between 2 and 1000);
alter table public.reviews add column if not exists replied_at timestamptz;

create table if not exists public.review_votes (
  review_id  uuid not null references public.reviews (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  primary key (review_id, user_id)
);
alter table public.review_votes enable row level security;
revoke all on public.review_votes from anon, authenticated;

create or replace function public.owner_reply(p_review uuid, p_text text)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_r    public.reviews := (select r from public.reviews r where id = p_review);
  v_text text := nullif(trim(coalesce(p_text, '')), '');
  v_name text;
begin
  if v_r.id is null then return json_build_object('ok', false, 'error', 'Esa reseña no existe.'); end if;
  if not exists (select 1 from public.workshops where id = v_r.workshop_id and owner_id = auth.uid()) then
    return json_build_object('ok', false, 'error', 'Solo el propietario verificado puede responder.');
  end if;
  if v_text is not null and char_length(v_text) not between 2 and 1000 then
    return json_build_object('ok', false, 'error', 'La respuesta tiene que tener entre 2 y 1000 caracteres.');
  end if;
  update public.reviews set reply = v_text, replied_at = case when v_text is null then null else now() end where id = p_review;
  v_name := (select name from public.workshops where id = v_r.workshop_id);
  if v_text is not null then
    perform public.notify(v_r.user_id, '«' || v_name || '» ha respondido a tu reseña.', '#talleres');
  end if;
  return json_build_object('ok', true);
end;
$$;

create or replace function public.vote_review(p_review uuid)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then return json_build_object('ok', false, 'error', 'Entra con tu cuenta para votar.'); end if;
  if exists (select 1 from public.reviews where id = p_review and user_id = auth.uid()) then
    return json_build_object('ok', false, 'error', 'No puedes votar tu propia reseña.');
  end if;
  if not exists (select 1 from public.reviews where id = p_review and not is_hidden) then
    return json_build_object('ok', false, 'error', 'Esa reseña no existe.');
  end if;
  delete from public.review_votes where review_id = p_review and user_id = auth.uid();
  if not found then
    insert into public.review_votes (review_id, user_id) values (p_review, auth.uid());
    return json_build_object('ok', true, 'voted', true);
  end if;
  return json_build_object('ok', true, 'voted', false);
end;
$$;

-- ADMIN: ocultar o volver a mostrar una reseña
create or replace function public.admin_hide_review(p_review uuid, p_hidden boolean)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  update public.reviews set is_hidden = p_hidden where id = p_review;
  return json_build_object('ok', found);
end;
$$;

-- Aviso al propietario cuando llega una reseña nueva
create or replace function public.notify_new_review()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare v_w public.workshops := (select w from public.workshops w where id = new.workshop_id);
begin
  if v_w.owner_id is not null and v_w.owner_id <> new.user_id then
    perform public.notify(v_w.owner_id, 'Nueva reseña de ' || new.rating || ' estrellas en «' || v_w.name || '».', '#talleres');
  end if;
  return new;
end;
$$;
drop trigger if exists reviews_notify on public.reviews;
create trigger reviews_notify after insert on public.reviews for each row execute function public.notify_new_review();

-- Reseñas con foto del autor, distintivo, respuesta del taller y votos
drop function if exists public.workshop_reviews();
create or replace function public.workshop_reviews()
returns table (id uuid, workshop_id text, alias text, car text, service text, rating int, body text,
               visited_on date, created_at timestamptz, updated_at timestamptz, is_mine boolean, is_hidden boolean,
               media jsonb, avatar jsonb, supporter text, reply text, replied_at timestamptz, helpful int, voted boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.workshop_id, p.alias, r.car, r.service, r.rating::int, r.body,
         r.visited_on, r.created_at, r.updated_at,
         coalesce(r.user_id = auth.uid(), false) as is_mine,
         coalesce(r.is_hidden and (r.user_id = auth.uid() or public.is_admin()), false) as is_hidden,
         r.media, public.member_avatar(r.user_id), public.supporter_rank(r.user_id),
         r.reply, r.replied_at,
         (select count(*)::int from public.review_votes v where v.review_id = r.id),
         exists (select 1 from public.review_votes v where v.review_id = r.id and v.user_id = auth.uid())
    from public.reviews r
    join public.profiles p on p.id = r.user_id
   where not r.is_hidden or r.user_id = auth.uid() or public.is_admin()
   order by r.created_at desc
   limit 1000;
$$;

-- Fotos de los negocios: bucket "workshops" (carpeta del propietario)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('workshops', 'workshops', true, 3145728, array['image/webp', 'image/jpeg'])
on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "negocios: subir a mi carpeta" on storage.objects;
create policy "negocios: subir a mi carpeta" on storage.objects for insert to authenticated
  with check (bucket_id = 'workshops' and (storage.foldername(name))[1] = (select auth.uid()::text));
drop policy if exists "negocios: borrar de mi carpeta" on storage.objects;
create policy "negocios: borrar de mi carpeta" on storage.objects for delete to authenticated
  using (bucket_id = 'workshops' and (storage.foldername(name))[1] = (select auth.uid()::text));

do $$
declare f text;
begin
  foreach f in array array['claim_workshop(text, text)', 'admin_workshop_claims()', 'admin_decide_claim(int, boolean, text)',
    'owner_update_workshop(text, jsonb)', 'admin_save_workshop(text, text, boolean)', 'admin_remove_owner(text)',
    'owner_reply(uuid, text)', 'vote_review(uuid)', 'admin_hide_review(uuid, boolean)']
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke all on function public.workshops_public() from public;
revoke all on function public.workshop_reviews() from public;
grant execute on function public.workshops_public() to anon, authenticated;
grant execute on function public.workshop_reviews() to anon, authenticated;
