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
  if exists (select 1 from public.seasons where id = v_route.season_id and ends_on < current_date) then
    return json_build_object('ok', false, 'error', 'La temporada ha terminado: ya no se suma experiencia.');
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
revoke all on function public.admin_decide(uuid, boolean, text, timestamptz) from public;
revoke all on function public.admin_set_hidden(uuid, boolean) from public;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.my_cars() to authenticated;
grant execute on function public.save_my_car(uuid, jsonb) to authenticated;
grant execute on function public.delete_my_car(uuid) to authenticated;
grant execute on function public.garage_public() to anon, authenticated;
grant execute on function public.admin_queue() to authenticated;
grant execute on function public.admin_decide(uuid, boolean, text, timestamptz) to authenticated;
grant execute on function public.admin_set_hidden(uuid, boolean) to authenticated;

-- Fotos: bucket público "garage" (WebP o JPEG, máx. 3 MB). Cada cuenta sube y
-- borra solo en su carpeta (<id de usuario>/...). Nadie puede listar el bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('garage', 'garage', true, 3145728, array['image/webp', 'image/jpeg'])
on conflict (id) do update
  set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;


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

-- (Los niveles y recompensas de la Temporada 1 se cargan más abajo, en PASE v2.)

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

revoke all on function public.active_season() from public;
revoke all on function public.member_avatar(uuid) from public;
revoke all on function public.member_activities(uuid, int) from public;
revoke all on function public.supporter_rank(uuid) from public;
revoke all on function public.member_streak(uuid, int) from public;

-- ------------------------------------------------ Funciones públicas

-- Mi perfil completo
drop function if exists public.my_pass();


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

do $$
declare f text;
begin
  foreach f in array array[
    'my_notifications()', 'read_notifications()', 'admin_set_organizer(text, boolean)', 'admin_activities()',
    'admin_delete_activity(uuid)', 'admin_missions()',
    'admin_save_mission(jsonb)', 'admin_grant_mission(text, text, int)', 'admin_set_premium(text, boolean, numeric, text)',
    'admin_add_contribution(text, numeric, text, text, date)', 'admin_delete_contribution(int)', 'admin_finance()',
    'admin_treasury_add(text, numeric, text, text, date)', 'admin_treasury_delete(int)', 'treasury_summary()',
    'admin_activate_season(int)']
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

-- En las citas, los enlaces solo pueden ser https
create or replace function private.only_https_links(p_text text)
returns boolean language sql immutable set search_path = ''
as $$
  select regexp_replace(coalesce(p_text, ''), 'https://[^[:space:]]+', '', 'gi')
         !~* '(://|\mwww\.|\m(javascript|vbscript|data|file|blob):)';
$$;
revoke all on function private.only_https_links(text) from public;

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
  if not private.only_https_links(p ->> 'booking') then return json_build_object('ok', false, 'error', 'Los enlaces para pedir cita tienen que empezar por https://.'); end if;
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

-- =====================================================================
-- PASE v2 · Experiencia (XP), 25 niveles con sobrepase y recompensas
--           que se reclaman
-- ---------------------------------------------------------------------
--   · Cada actividad da la XP que diga el admin (100 = un nivel, 50 =
--     medio). Cada nivel pide su XP (100 por defecto). Los admins también
--     pueden sumar o quitar XP (desafíos especiales, correcciones…).
--   · Niveles 1-20: pase (gratis + premium en 5, 10, 15 y 20).
--     Niveles 21-25: sobrepase (títulos de temporada).
--   · Cada recompensa tiene nombre, tipo, imagen y estado:
--     bloqueada → disponible para reclamar → pendiente de entrega → entregada.
--     Títulos, insignias y marcos van al perfil al reclamarlos (y se
--     conservan al acabar la temporada). Lo físico (objetos y ventajas)
--     queda pendiente hasta que un admin lo entrega. Algunas recompensas
--     piden adjuntar una foto (p. ej. un sticker personalizado de tu coche).
--   · Al terminar la temporada (ends_on) ya no se suma experiencia.
-- =====================================================================

alter table public.seasons add column if not exists main_levels int not null default 20;
alter table public.routes add column if not exists xp int not null default 100 check (xp between 0 and 1000);
grant select (xp) on public.routes to anon, authenticated;
alter table public.season_levels add column if not exists xp int not null default 100 check (xp between 1 and 10000);
alter table public.season_levels add column if not exists free_type text check (free_type in ('titulo', 'insignia', 'marco', 'ventaja', 'objeto'));
alter table public.season_levels add column if not exists premium_type text check (premium_type in ('titulo', 'insignia', 'marco', 'ventaja', 'objeto'));
alter table public.season_levels add column if not exists free_image jsonb;
alter table public.season_levels add column if not exists premium_image jsonb;
alter table public.season_levels add column if not exists free_photo boolean not null default false;      -- pide adjuntar foto
alter table public.season_levels add column if not exists premium_photo boolean not null default false;
alter table public.missions add column if not exists reward_type text check (reward_type in ('titulo', 'insignia', 'marco', 'ventaja', 'objeto'));
alter table public.missions add column if not exists needs_photo boolean not null default false;
alter table public.missions add column if not exists xp int not null default 0 check (xp between 0 and 1000);  -- XP al reclamarla
alter table public.profiles add column if not exists frame text;   -- marco elegido: "<temporada>:<nivel>:<free|premium>"

create table if not exists public.xp_adjustments (
  id          serial primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  season_id   int not null references public.seasons (id) on delete cascade,
  amount      int not null check (amount between -10000 and 10000 and amount <> 0),
  reason      text,
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);
create table if not exists public.reward_claims (
  user_id       uuid not null references public.profiles (id) on delete cascade,
  season_id     int not null references public.seasons (id) on delete cascade,
  level         int not null,
  track         text not null check (track in ('free', 'premium')),
  photo         jsonb,
  claimed_at    timestamptz not null default now(),
  delivered_at  timestamptz,
  delivered_by  uuid references public.profiles (id) on delete set null,
  primary key (user_id, season_id, level, track)
);
create table if not exists public.mission_claims (
  user_id       uuid not null references public.profiles (id) on delete cascade,
  season_id     int not null references public.seasons (id) on delete cascade,
  mission_id    int not null references public.missions (id) on delete cascade,
  photo         jsonb,
  claimed_at    timestamptz not null default now(),
  delivered_at  timestamptz,
  delivered_by  uuid references public.profiles (id) on delete set null,
  primary key (user_id, season_id, mission_id)
);
alter table public.xp_adjustments enable row level security;
alter table public.reward_claims  enable row level security;
alter table public.mission_claims enable row level security;
revoke all on public.xp_adjustments, public.reward_claims, public.mission_claims from anon, authenticated;
drop table if exists public.reward_deliveries;   -- (sustituida por reward_claims)

-- Cambios de una sola vez (para no pisar lo que los admins editen después)
create table if not exists private.migrations (name text primary key, at timestamptz not null default now());
revoke all on private.migrations from public;
do $$
begin
  if not exists (select 1 from private.migrations where name = 'pase-v2-t1') then
    delete from public.season_levels where season_id in (select id from public.seasons where name = 'Temporada 1');
    insert into public.season_levels (season_id, level, title, xp, free_reward, free_type, free_photo, premium_reward, premium_type)
    select s.id, v.level, 'Nivel ' || v.level, 100, v.free, v.free_type, v.photo, v.premium, v.premium_type
      from public.seasons s,
           (values
             (1,  'Bolsita de chuches',              'objeto',   false, null::text,                        null::text),
             (2,  'Título: Novato',                  'titulo',   false, null,                              null),
             (3,  'Insignia de temporada',           'insignia', false, null,                              null),
             (4,  'Pegatina TS',                     'objeto',   false, null,                              null),
             (5,  'Insignia especial',               'insignia', false, 'Ambientador',                     'objeto'),
             (6,  'Marco de perfil',                 'marco',    false, null,                              null),
             (7,  'Sticker personalizado',           'objeto',   true,  null,                              null),
             (8,  'Título: Copiloto',                'titulo',   false, null,                              null),
             (9,  'Pegatina de temporada',           'objeto',   false, null,                              null),
             (10, 'Pegatina TS',                     'objeto',   false, 'Pegatina premium',                'objeto'),
             (11, 'Bolsita de chuches',              'objeto',   false, null,                              null),
             (12, 'Insignia de veterano',            'insignia', false, null,                              null),
             (13, 'Foto aleatoria',                  'objeto',   false, null,                              null),
             (14, 'Título: Espíritu del Touge',      'titulo',   false, null,                              null),
             (15, 'Pegatina',                        'objeto',   false, 'Llavero exclusivo',               'objeto'),
             (16, 'Marco de perfil especial',        'marco',    false, null,                              null),
             (17, 'Foto aleatoria',                  'objeto',   false, null,                              null),
             (18, 'Ventaja en detailing',            'ventaja',  false, null,                              null),
             (19, 'Insignia de élite',               'insignia', false, null,                              null),
             (20, 'Camiseta de temporada',           'objeto',   false, 'Reconocimiento de temporada 1',   'objeto'),
             (21, 'Título: Recién llegado a Touge Spirit', 'titulo', false, null,                          null),
             (22, 'Título: Novato de Temporada 1',   'titulo',   false, null,                              null),
             (23, 'Título: Espíritu Navideño',       'titulo',   false, null,                              null),
             (24, 'Título: Leyenda navideña',        'titulo',   false, null,                              null),
             (25, 'Título: As de Temporada 1',       'titulo',   false, null,                              null)
           ) as v(level, free, free_type, photo, premium, premium_type)
     where s.name = 'Temporada 1';
    update public.seasons set levels = 25, main_levels = 20 where name = 'Temporada 1';
    update public.missions set reward_type = 'insignia' where code in ('constancia', 'veterano', 'solidario', 'lider', 'explorador');
    update public.missions set reward_type = 'objeto', reward_physical = true where code = 'incondicional';
    update public.missions set description = 'Lidera un convoy en una ruta oficial (lo marca un organizador).' where code = 'lider';
    update public.missions set description = 'Propón una ruta que acabe siendo oficial (lo marca un organizador).' where code = 'explorador';
    insert into public.missions (code, title, description, kind, target, reward, reward_type, reward_physical, needs_photo, sort)
    values ('sticker', 'Tu coche en sticker', 'Asiste a 3 rutas oficiales y pide un sticker personalizado de tu coche (adjunta una foto).',
            'asistencias', 3, 'Sticker personalizado de tu coche', 'objeto', true, true, 35)
    on conflict (code) do nothing;
    insert into private.migrations (name) values ('pase-v2-t1');
  end if;
end $$;

-- ------------------------------------------------ Funciones internas
create or replace function public.member_xp(p_user uuid, p_season int)
returns int language sql stable security definer set search_path = ''
as $$
  select (coalesce((select sum(r.xp) from public.checkins c join public.routes r on r.id = c.route_id
                     where c.user_id = p_user and r.season_id = p_season and r.counts), 0)
        + coalesce((select sum(amount) from public.xp_adjustments where user_id = p_user and season_id = p_season), 0)
        + coalesce((select sum(m.xp) from public.mission_claims mc join public.missions m on m.id = mc.mission_id
                     where mc.user_id = p_user and mc.season_id = p_season), 0))::int;
$$;

-- Nivel por XP: niveles cuya XP acumulada ya se ha alcanzado
create or replace function public.level_for_xp(p_season int, p_xp int)
returns int language sql stable security definer set search_path = ''
as $$
  select count(*)::int from (select sum(xp) over (order by level) as cum from public.season_levels where season_id = p_season) x
   where x.cum <= greatest(p_xp, 0);
$$;

create or replace function public.member_level(p_user uuid, p_season int)
returns int language sql stable security definer set search_path = ''
as $$ select public.level_for_xp(p_season, public.member_xp(p_user, p_season)); $$;

create or replace function public.reward_state(p_reached boolean, p_type text, p_claimed timestamptz, p_delivered timestamptz)
returns text language sql immutable
as $$
  select case when p_claimed is not null and (p_delivered is not null or p_type in ('titulo', 'insignia', 'marco')) then 'done'
              when p_claimed is not null then 'pending'
              when p_reached then 'available'
              else 'locked' end;
$$;

-- Inventario permanente: títulos, insignias y marcos reclamados (todas las temporadas)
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

create or replace function public.member_frame(p_user uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select p.frame from public.profiles p
   where p.id = p_user and p.frame is not null
     and exists (select 1 from json_array_elements(public.member_inventory(p_user) -> 'frames') f where f ->> 'key' = p.frame);
$$;

-- Misiones con progreso y estado de su recompensa
create or replace function public.member_missions(p_user uuid, p_season int)
returns json language plpgsql stable security definer set search_path = ''
as $$
declare
  v_level int := public.member_level(p_user, p_season);
  v_acts  int := public.member_activities(p_user, p_season);
  v_best  int := (public.member_streak(p_user, p_season) ->> 'best')::int;
  v_solid int := (select count(*)::int from public.checkins c join public.routes r on r.id = c.route_id
                   where c.user_id = p_user and r.season_id = p_season and r.kind in ('benefico', 'solidaria'));
begin
  return (
    select coalesce(json_agg(json_build_object(
             'code', m.code, 'title', m.title, 'description', m.description, 'kind', m.kind, 'target', m.target,
             'reward', m.reward, 'reward_type', m.reward_type, 'physical', m.reward_physical, 'needs_photo', m.needs_photo, 'xp', m.xp,
             'progress', least(m.target, p.v), 'done', p.v >= m.target,
             'state', public.reward_state(p.v >= m.target, case when m.reward_physical then 'objeto' else coalesce(m.reward_type, 'insignia') end,
                                          mc.claimed_at, mc.delivered_at)) order by m.sort, m.id), '[]'::json)
      from public.missions m
      cross join lateral (select case m.kind
                                   when 'racha' then v_best
                                   when 'asistencias' then v_acts
                                   when 'nivel' then v_level
                                   when 'solidaria' then v_solid
                                   else coalesce((select g.progress from public.mission_grants g
                                                   where g.mission_id = m.id and g.user_id = p_user and g.season_id = p_season), 0)
                                 end as v) p
      left join public.mission_claims mc on mc.mission_id = m.id and mc.user_id = p_user and mc.season_id = p_season
     where m.is_active);
end;
$$;

-- El pase completo de un miembro: cada nivel con sus dos recompensas y su estado
create or replace function public.pass_track(p_user uuid, p_season int)
returns json language plpgsql stable security definer set search_path = ''
as $$
declare
  v_level   int := case when p_user is null then 0 else public.member_level(p_user, p_season) end;
  v_premium boolean := p_user is not null and exists (select 1 from public.season_passes where user_id = p_user and season_id = p_season);
  v_main    int := coalesce((select main_levels from public.seasons where id = p_season), 20);
begin
  return (
    select coalesce(json_agg(json_build_object(
             'level', l.level, 'title', l.title, 'xp', l.xp, 'cum', l.cum, 'overpass', l.level > v_main,
             'free', case when l.free_reward is null then null else json_build_object(
                       'name', l.free_reward, 'type', l.free_type, 'image', l.free_image, 'photo', l.free_photo,
                       'state', public.reward_state(v_level >= l.level, l.free_type, cf.claimed_at, cf.delivered_at)) end,
             'premium', case when l.premium_reward is null then null else json_build_object(
                       'name', l.premium_reward, 'type', l.premium_type, 'image', l.premium_image, 'photo', l.premium_photo,
                       'state', public.reward_state(v_level >= l.level and v_premium, l.premium_type, cp.claimed_at, cp.delivered_at)) end
           ) order by l.level), '[]'::json)
      from (select *, sum(xp) over (order by level) as cum from public.season_levels where season_id = p_season) l
      left join public.reward_claims cf on cf.user_id = p_user and cf.season_id = p_season and cf.level = l.level and cf.track = 'free'
      left join public.reward_claims cp on cp.user_id = p_user and cp.season_id = p_season and cp.level = l.level and cp.track = 'premium');
end;
$$;

do $$
declare f text;
begin
  foreach f in array array['member_xp(uuid, int)', 'level_for_xp(int, int)', 'member_level(uuid, int)', 'member_inventory(uuid)',
    'member_title(uuid)', 'member_frame(uuid)', 'member_missions(uuid, int)', 'pass_track(uuid, int)']
  loop
    execute format('revoke all on function public.%s from public', f);
  end loop;
end $$;
drop function if exists public.member_title(uuid, int);
drop function if exists public.member_rewards(uuid, int);

-- ------------------------------------------------ Funciones públicas

-- Temporada activa: niveles con recompensas, actividades (con su XP) y misiones
create or replace function public.season_info()
returns json language sql stable security definer set search_path = ''
as $$
  select json_build_object(
    'season', (select json_build_object('id', s.id, 'name', s.name, 'starts_on', s.starts_on, 'ends_on', s.ends_on,
                                        'levels', s.levels, 'main_levels', s.main_levels)
                 from public.seasons s where s.is_active),
    'levels', (select public.pass_track(null, s.id) from public.seasons s where s.is_active),
    'routes', (select coalesce(json_agg(json_build_object('id', r.id, 'title', r.title, 'kind', r.kind, 'date', r.date, 'xp', r.xp,
                                                          'counts', r.counts, 'opens', r.checkin_opens, 'closes', r.checkin_closes)
                                        order by r.date), '[]'::json)
                 from public.routes r join public.seasons s on s.id = r.season_id and s.is_active),
    'missions', (select coalesce(json_agg(json_build_object('code', m.code, 'title', m.title, 'description', m.description,
                                                            'target', m.target, 'reward', m.reward, 'reward_type', m.reward_type,
                                                            'needs_photo', m.needs_photo, 'kind', m.kind) order by m.sort, m.id), '[]'::json)
                   from public.missions m where m.is_active));
$$;

-- Ranking por experiencia
drop function if exists public.leaderboard(int);
create or replace function public.leaderboard(p_limit int default 50)
returns table (alias text, level int, xp int, activities int, is_me boolean, avatar jsonb, title text, supporter text, premium boolean, frame text)
language sql stable security definer set search_path = ''
as $$
  with s as (select * from public.seasons where is_active limit 1),
  t as (
    select p.id, p.alias, public.member_xp(p.id, (select id from s)) as xp,
           public.member_activities(p.id, (select id from s)) as acts,
           (select max(c.created_at) from public.checkins c where c.user_id = p.id) as last_at
      from public.profiles p
     where p.is_public or p.id = auth.uid())
  select t.alias, public.level_for_xp((select id from s), t.xp), t.xp, t.acts,
         coalesce(t.id = auth.uid(), false), public.member_avatar(t.id), public.member_title(t.id),
         public.supporter_rank(t.id),
         exists (select 1 from public.season_passes sp where sp.user_id = t.id and sp.season_id = (select id from s)),
         public.member_frame(t.id)
    from t
   where t.xp > 0
   order by t.xp desc, t.last_at asc nulls last
   limit least(greatest(p_limit, 1), 200);
$$;

-- Mi perfil completo
create or replace function public.my_profile()
returns json language plpgsql stable security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_s    public.seasons;
  v_p    public.profiles;
  v_xp   int;
  v_lv   int;
begin
  if v_user is null then
    return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.');
  end if;
  select * into v_p from public.profiles where id = v_user;
  select * into v_s from public.seasons where is_active limit 1;
  v_xp := public.member_xp(v_user, v_s.id);
  v_lv := public.level_for_xp(v_s.id, v_xp);
  return json_build_object(
    'ok', true,
    'alias', v_p.alias, 'is_public', v_p.is_public, 'is_admin', v_p.is_admin, 'is_organizer', v_p.is_organizer,
    'avatar', public.member_avatar(v_user), 'avatar_custom', v_p.avatar is not null,
    'title', public.member_title(v_user), 'frame', public.member_frame(v_user),
    'inventory', public.member_inventory(v_user),
    'xp', v_xp, 'level', v_lv, 'activities', public.member_activities(v_user, v_s.id),
    'level_start', coalesce((select sum(xp) from public.season_levels where season_id = v_s.id and level <= v_lv), 0),
    'next_at', (select sum(xp) from public.season_levels where season_id = v_s.id and level <= v_lv + 1
                 having max(level) = v_lv + 1),
    'premium', exists (select 1 from public.season_passes where user_id = v_user and season_id = v_s.id),
    'season_over', v_s.ends_on < current_date,
    'history', (select coalesce(json_agg(json_build_object('title', r.title, 'kind', r.kind, 'date', r.date, 'counts', r.counts, 'xp', r.xp)
                                         order by r.date desc), '[]'::json)
                  from public.checkins c join public.routes r on r.id = c.route_id
                 where c.user_id = v_user and r.season_id = v_s.id),
    'streak', public.member_streak(v_user, v_s.id),
    'missions', public.member_missions(v_user, v_s.id),
    'track', public.pass_track(v_user, v_s.id),
    'supporter', json_build_object('rank', public.supporter_rank(v_user),
                                   'total', (select coalesce(sum(amount), 0) from public.contributions where user_id = v_user)));
end;
$$;

-- Reclamar la recompensa de un nivel (gratis o premium)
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

-- Reclamar la recompensa de una misión completada
create or replace function public.claim_mission(p_code text, p_photo jsonb default null)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_s    int := (select id from public.seasons where is_active limit 1);
  v_m    public.missions := (select m from public.missions m where code = p_code and is_active);
  v_done boolean;
  v_phys boolean;
begin
  if v_user is null then return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.'); end if;
  if v_m.id is null then return json_build_object('ok', false, 'error', 'Esa misión no existe.'); end if;
  select (x ->> 'done')::boolean into v_done from json_array_elements(public.member_missions(v_user, v_s)) x where x ->> 'code' = p_code;
  if not coalesce(v_done, false) then return json_build_object('ok', false, 'error', 'Todavía no has completado esta misión.'); end if;
  if v_m.needs_photo and not coalesce(jsonb_typeof(p_photo) = 'object' and (p_photo ->> 'src') ~ ('^c/' || v_user::text || '/[0-9a-f-]{36}$'), false) then
    return json_build_object('ok', false, 'error', 'Esta recompensa necesita que adjuntes una foto.');
  end if;
  v_phys := v_m.reward_physical or coalesce(v_m.reward_type, 'insignia') in ('objeto', 'ventaja');
  insert into public.mission_claims (user_id, season_id, mission_id, photo, delivered_at)
  values (v_user, v_s, v_m.id, case when v_m.needs_photo then p_photo end, case when v_phys then null else now() end)
  on conflict do nothing;
  if not found then return json_build_object('ok', false, 'error', 'Ya la habías reclamado.'); end if;
  if v_phys then
    perform public.notify_admins((select alias from public.profiles where id = v_user) || ' ha reclamado «' || coalesce(v_m.reward, v_m.title) || '» (misión ' || v_m.title || ').', '#pase');
  end if;
  return json_build_object('ok', true, 'digital', not v_phys, 'name', coalesce(v_m.reward, v_m.title));
end;
$$;

-- Cambiar mi foto, título, marco o visibilidad
create or replace function public.set_profile(p_changes jsonb)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_a    jsonb := p_changes -> 'avatar';
begin
  if v_user is null then return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.'); end if;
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
  if p_changes ? 'title' then update public.profiles set title = nullif(trim(p_changes ->> 'title'), '') where id = v_user; end if;
  if p_changes ? 'frame' then update public.profiles set frame = nullif(trim(p_changes ->> 'frame'), '') where id = v_user; end if;
  if p_changes ? 'is_public' then update public.profiles set is_public = coalesce((p_changes ->> 'is_public')::boolean, true) where id = v_user; end if;
  return json_build_object('ok', true);
end;
$$;

-- ------------------------------------------------ Administración (pase v2)

create or replace function public.admin_members(p_q text default '')
returns json language plpgsql stable security definer set search_path = ''
as $$
declare v_s int := (select id from public.seasons where is_active limit 1);
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  return json_build_object('ok', true, 'items', (
    select coalesce(json_agg(json_build_object(
             'alias', p.alias, 'is_admin', p.is_admin, 'is_organizer', p.is_organizer,
             'xp', public.member_xp(p.id, v_s), 'level', public.member_level(p.id, v_s),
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

-- Progreso detallado de un miembro (XP, ajustes, recompensas e historial)
create or replace function public.admin_member(p_alias text)
returns json language plpgsql stable security definer set search_path = ''
as $$
declare
  v_user uuid := (select id from public.profiles where lower(alias) = lower(trim(p_alias)));
  v_s    int := (select id from public.seasons where is_active limit 1);
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if v_user is null then return json_build_object('ok', false, 'error', 'No hay nadie con ese apodo.'); end if;
  return json_build_object('ok', true, 'alias', (select alias from public.profiles where id = v_user),
    'xp', public.member_xp(v_user, v_s), 'level', public.member_level(v_user, v_s),
    'adjustments', (select coalesce(json_agg(json_build_object('amount', a.amount, 'reason', a.reason, 'at', a.created_at, 'by', p.alias)
                      order by a.created_at desc), '[]'::json)
                      from public.xp_adjustments a left join public.profiles p on p.id = a.created_by
                     where a.user_id = v_user and a.season_id = v_s),
    'history', (select coalesce(json_agg(json_build_object('title', r.title, 'date', r.date, 'xp', case when r.counts then r.xp else 0 end)
                  order by r.date desc), '[]'::json)
                  from public.checkins c join public.routes r on r.id = c.route_id where c.user_id = v_user and r.season_id = v_s),
    'track', public.pass_track(v_user, v_s), 'missions', public.member_missions(v_user, v_s));
end;
$$;

-- Sumar o quitar experiencia (desafíos especiales, correcciones…)
create or replace function public.admin_add_xp(p_alias text, p_amount int, p_reason text default null)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select id from public.profiles where lower(alias) = lower(trim(p_alias)));
  v_s    public.seasons := (select s from public.seasons s where is_active limit 1);
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if v_user is null then return json_build_object('ok', false, 'error', 'No hay nadie con ese apodo.'); end if;
  if coalesce(p_amount, 0) = 0 or abs(p_amount) > 10000 then return json_build_object('ok', false, 'error', 'Cantidad de XP no válida.'); end if;
  if v_s.ends_on < current_date then return json_build_object('ok', false, 'error', 'La temporada ha terminado: ya no se suma experiencia.'); end if;
  insert into public.xp_adjustments (user_id, season_id, amount, reason, created_by)
  values (v_user, v_s.id, p_amount, nullif(trim(coalesce(p_reason, '')), ''), auth.uid());
  if p_amount > 0 then
    perform public.notify(v_user, '+' || p_amount || ' XP' || coalesce(': ' || nullif(trim(coalesce(p_reason, '')), ''), '') || '.', '#pase');
  end if;
  return json_build_object('ok', true, 'xp', public.member_xp(v_user, v_s.id), 'level', public.member_level(v_user, v_s.id));
end;
$$;

create or replace function public.admin_save_activity(p jsonb)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_id     uuid := nullif(p ->> 'id', '')::uuid;
  v_title  text := trim(coalesce(p ->> 'title', ''));
  v_kind   text := coalesce(nullif(p ->> 'kind', ''), 'ruta');
  v_xp     int;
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
  exception when others then
    return json_build_object('ok', false, 'error', 'Revisa la fecha, las horas del check-in y la XP.');
  end;
  if char_length(v_title) not between 3 and 80 then return json_build_object('ok', false, 'error', 'El nombre tiene que tener entre 3 y 80 caracteres.'); end if;
  if v_kind not in ('ruta', 'quedada', 'evento', 'benefico', 'exposicion', 'solidaria', 'otro') then return json_build_object('ok', false, 'error', 'Tipo de actividad no válido.'); end if;
  if v_xp not between 0 and 1000 then return json_build_object('ok', false, 'error', 'La XP tiene que estar entre 0 y 1000.'); end if;
  if v_date is null or v_opens is null or v_closes is null or v_closes <= v_opens then
    return json_build_object('ok', false, 'error', 'El check-in tiene que cerrarse después de abrirse.');
  end if;
  if v_id is null then
    insert into public.routes (season_id, title, kind, date, points, xp, counts, checkin_opens, checkin_closes)
    values (v_season, v_title, v_kind, v_date, 0, v_xp, v_xp > 0, v_opens, v_closes)
    returning id into v_id;
  else
    update public.routes set title = v_title, kind = v_kind, date = v_date, xp = v_xp, counts = v_xp > 0,
           checkin_opens = v_opens, checkin_closes = v_closes
     where id = v_id;
    if not found then return json_build_object('ok', false, 'error', 'Esa actividad no existe.'); end if;
  end if;
  return json_build_object('ok', true, 'id', v_id);
end;
$$;

-- Editar un nivel: XP necesaria y recompensas (nombre, tipo, imagen, si pide foto)
drop function if exists public.admin_save_level(int, text, text, text);
create or replace function public.admin_save_level(p jsonb)
returns json language plpgsql security definer set search_path = ''
as $$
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
    if v_r is not null and jsonb_typeof(v_r) = 'object' and nullif(trim(coalesce(v_r ->> 'name', '')), '') is not null then
      if coalesce(v_r ->> 'type', '') not in ('titulo', 'insignia', 'marco', 'ventaja', 'objeto') then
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
$$;

-- Recompensas físicas: pendientes de entrega e historial
create or replace function public.admin_rewards()
returns json language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  return json_build_object('ok', true, 'items', (
    select coalesce(json_agg(x order by x.delivered_at nulls first, x.claimed_at desc), '[]'::json) from (
      select 'nivel' as kind, p.alias, c.season_id as season, s.name as season_name, c.level || ':' || c.track as ref,
             case when c.track = 'free' then l.free_reward else l.premium_reward end as text,
             'Nivel ' || c.level || case when c.track = 'premium' then ' (premium)' else '' end as source,
             c.photo, c.claimed_at, c.delivered_at, d.alias as delivered_by
        from public.reward_claims c
        join public.profiles p on p.id = c.user_id
        join public.seasons s on s.id = c.season_id
        join public.season_levels l on l.season_id = c.season_id and l.level = c.level
        left join public.profiles d on d.id = c.delivered_by
       where (case when c.track = 'free' then l.free_type else l.premium_type end) in ('objeto', 'ventaja')
      union all
      select 'mision', p.alias, mc.season_id, s.name, m.code, coalesce(m.reward, m.title), 'Misión ' || m.title,
             mc.photo, mc.claimed_at, mc.delivered_at, d.alias
        from public.mission_claims mc
        join public.missions m on m.id = mc.mission_id
        join public.profiles p on p.id = mc.user_id
        join public.seasons s on s.id = mc.season_id
        left join public.profiles d on d.id = mc.delivered_by
       where m.reward_physical or coalesce(m.reward_type, 'insignia') in ('objeto', 'ventaja')
      limit 500) x));
end;
$$;

drop function if exists public.admin_deliver(text, text, text, boolean);
create or replace function public.admin_deliver(p_kind text, p_alias text, p_season int, p_ref text, p_delivered boolean default true)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := (select id from public.profiles where lower(alias) = lower(trim(p_alias)));
  v_by   uuid := case when p_delivered then auth.uid() end;
  v_at   timestamptz := case when p_delivered then now() end;
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if v_user is null then return json_build_object('ok', false, 'error', 'No hay nadie con ese apodo.'); end if;
  if p_kind = 'nivel' then
    update public.reward_claims set delivered_at = v_at, delivered_by = v_by
     where user_id = v_user and season_id = p_season and level = split_part(p_ref, ':', 1)::int and track = split_part(p_ref, ':', 2);
  elsif p_kind = 'mision' then
    update public.mission_claims set delivered_at = v_at, delivered_by = v_by
     where user_id = v_user and season_id = p_season and mission_id = (select id from public.missions where code = p_ref);
  else
    return json_build_object('ok', false, 'error', 'Tipo no válido.');
  end if;
  if not found then return json_build_object('ok', false, 'error', 'No se ha encontrado esa recompensa.'); end if;
  if p_delivered then perform public.notify(v_user, '¡Recompensa entregada! Ya la tienes en tu perfil.', '#pase'); end if;
  return json_build_object('ok', true);
end;
$$;

-- Temporadas
create or replace function public.admin_seasons()
returns json language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  return json_build_object('ok', true, 'items', (select coalesce(json_agg(json_build_object('id', id, 'name', name, 'starts_on', starts_on,
    'ends_on', ends_on, 'levels', levels, 'main_levels', main_levels, 'active', is_active) order by starts_on desc), '[]'::json) from public.seasons));
end;
$$;

drop function if exists public.admin_new_season(text, date, date, int, boolean);
create or replace function public.admin_new_season(p_name text, p_starts date, p_ends date, p_activate boolean default false)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_old public.seasons := (select s from public.seasons s where is_active limit 1);
  v_new int;
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if char_length(trim(coalesce(p_name, ''))) not between 3 and 40 or p_starts is null or p_ends is null or p_ends <= p_starts then
    return json_build_object('ok', false, 'error', 'Pon un nombre y unas fechas válidas.');
  end if;
  insert into public.seasons (name, starts_on, ends_on, levels, main_levels)
  values (trim(p_name), p_starts, p_ends, coalesce(v_old.levels, 25), coalesce(v_old.main_levels, 20))
  returning id into v_new;
  insert into public.season_levels (season_id, level, title, xp, free_reward, free_type, free_image, free_photo,
                                    premium_reward, premium_type, premium_image, premium_photo)
  select v_new, level, title, xp, free_reward, free_type, free_image, free_photo, premium_reward, premium_type, premium_image, premium_photo
    from public.season_levels where season_id = v_old.id;
  if p_activate then
    update public.seasons set is_active = false where is_active;
    update public.seasons set is_active = true where id = v_new;
  end if;
  return json_build_object('ok', true, 'id', v_new);
end;
$$;

-- Cambiar nombre, fechas o nº de niveles de una temporada
create or replace function public.admin_update_season(p_id int, p_name text, p_starts date, p_ends date, p_main_levels int default 20)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if char_length(trim(coalesce(p_name, ''))) not between 3 and 40 or p_starts is null or p_ends is null or p_ends <= p_starts then
    return json_build_object('ok', false, 'error', 'Pon un nombre y unas fechas válidas.');
  end if;
  update public.seasons set name = trim(p_name), starts_on = p_starts, ends_on = p_ends,
         main_levels = greatest(1, least(100, coalesce(p_main_levels, 20))),
         levels = greatest(coalesce((select max(level) from public.season_levels where season_id = p_id), 0), coalesce(p_main_levels, 20))
   where id = p_id;
  return json_build_object('ok', found);
end;
$$;

-- Imágenes de las recompensas (las sube un admin) y fotos para reclamar (las sube cada miembro)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('rewards', 'rewards', true, 3145728, array['image/webp', 'image/jpeg']),
       ('claims', 'claims', false, 3145728, array['image/webp', 'image/jpeg'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

do $$
declare f text;
begin
  foreach f in array array['my_profile()', 'set_profile(jsonb)', 'claim_reward(int, text, jsonb)', 'claim_mission(text, jsonb)',
    'admin_members(text)', 'admin_member(text)', 'admin_add_xp(text, int, text)', 'admin_save_activity(jsonb)', 'admin_save_level(jsonb)',
    'admin_rewards()', 'admin_deliver(text, text, int, text, boolean)', 'admin_seasons()', 'admin_new_season(text, date, date, boolean)',
    'admin_update_season(int, text, date, date, int)']
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke all on function public.season_info() from public;
revoke all on function public.leaderboard(int) from public;
grant execute on function public.season_info() to anon, authenticated;
grant execute on function public.leaderboard(int) to anon, authenticated;

-- =====================================================================
-- INSCRIPCIONES A LAS ACTIVIDADES, CONVOYES Y PLAZAS
-- ---------------------------------------------------------------------
--   · Cada miembro con cuenta se apunta a una actividad (con qué coche
--     viene y una nota para el organizador) y se puede desapuntar.
--   · La lista (apodo y coche) la ven los miembros con cuenta; sin cuenta
--     solo se ve cuántos van. La nota solo la ven los organizadores.
--   · Convoyes numerados (1, 2, 3…). Los organizadores reparten a la gente
--     y marcan quién lidera cada uno; al miembro le llega un aviso.
--   · Puntos de encuentro: el admin pega las plazas del aparcamiento
--     (convoy, plaza y coordenadas de Google Maps) y cada actividad usa uno.
--     Entonces cada miembro elige su plaza en el mapa, y la plaza decide su
--     convoy. Las plazas de líder solo las asigna un organizador.
-- =====================================================================
create table if not exists public.meeting_layouts (
  id          serial primary key,
  name        text not null check (char_length(name) between 3 and 60),
  -- [{id: "1-101", convoy: 1, plaza: "101", leader: true, lat: 36.83956, lng: -2.43323}, …]
  spots       jsonb not null default '[]' check (jsonb_typeof(spots) = 'array' and jsonb_array_length(spots) <= 300),
  created_at  timestamptz not null default now()
);
alter table public.meeting_layouts enable row level security;
revoke all on public.meeting_layouts from anon, authenticated;
alter table public.routes add column if not exists layout_id int references public.meeting_layouts (id) on delete set null;

create table if not exists public.route_signups (
  route_id    uuid not null references public.routes (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  car_id      uuid references public.user_cars (id) on delete set null,
  car_text    text check (char_length(car_text) <= 60),           -- si no tiene el coche en Mi garaje
  note        text not null default '' check (char_length(note) <= 200),
  convoy      text,
  is_leader   boolean not null default false,
  spot        text check (spot ~ '^[0-9]{1,2}-[0-9A-Za-z]{1,8}$'),   -- plaza del punto de encuentro ("1-101")
  created_at  timestamptz not null default now(),
  primary key (route_id, user_id)
);
alter table public.route_signups add column if not exists spot text check (spot ~ '^[0-9]{1,2}-[0-9A-Za-z]{1,8}$');
-- Convoyes con número (antes eran letras A-H)
alter table public.route_signups drop constraint if exists route_signups_convoy_check;
update public.route_signups set convoy = (ascii(convoy) - 64)::text where convoy ~ '^[A-H]$';
alter table public.route_signups add constraint route_signups_convoy_check check (convoy ~ '^[1-9][0-9]?$');
create index if not exists route_signups_user on public.route_signups (user_id);
-- Cada plaza, de una sola persona
create unique index if not exists route_signups_spot on public.route_signups (route_id, spot) where spot is not null;
alter table public.route_signups enable row level security;
revoke all on public.route_signups from anon, authenticated;

-- Coche con el que viene: el de Mi garaje (marca y modelo) o el texto que escribió
create or replace function public.signup_car(p_car uuid, p_text text)
returns text language sql stable security definer set search_path = ''
as $$
  select coalesce((select coalesce(c.published ->> 'brand', c.brand) || ' ' || coalesce(c.published ->> 'model', c.model)
                     from public.user_cars c where c.id = p_car),
                  nullif(trim(coalesce(p_text, '')), ''));
$$;

-- ¿Se puede apuntar? Actividad de la temporada activa que aún no ha pasado
create or replace function public.signup_open(p_route uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.routes r join public.seasons s on s.id = r.season_id and s.is_active
                  where r.id = p_route and r.date >= (now() at time zone 'Europe/Madrid')::date
                    and now() < r.checkin_closes);
$$;

-- Una plaza del punto de encuentro de la actividad (o null si no existe)
create or replace function public.route_spot(p_route uuid, p_spot text)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select s from public.routes r join public.meeting_layouts l on l.id = r.layout_id,
         jsonb_array_elements(l.spots) s
   where r.id = p_route and s ->> 'id' = p_spot
   limit 1;
$$;

-- Inscripción y cambios de coche o nota. Solo organizer_spot asigna plazas.
drop function if exists public.route_signup(uuid, uuid, text, text);
create or replace function public.route_signup(p_route uuid, p_car uuid default null, p_car_text text default null,
                                               p_note text default '', p_spot text default null)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_new    boolean;
  v_old    public.route_signups;
  v_requires_car boolean := (select kind = 'ruta' from public.routes where id = p_route);
begin
  if v_user is null then
    return json_build_object('ok', false, 'error', 'Entra con tu cuenta para apuntarte.');
  end if;
  if not public.signup_open(p_route) then
    return json_build_object('ok', false, 'error', 'Las inscripciones de esta actividad están cerradas.');
  end if;
  if v_requires_car and p_car is null then
    return json_build_object('ok', false, 'error', 'Elige un coche aprobado de Mi garaje para apuntarte a la ruta.');
  end if;
  if p_car is not null then
    perform 1 from public.user_cars
     where id = p_car and user_id = v_user
       and case when v_requires_car then published is not null and not is_hidden
                else status <> 'rechazado' end
       for share;
    if not found then
      return json_build_object('ok', false, 'error', 'Ese coche no está disponible en tu garaje.');
    end if;
  end if;
  if char_length(coalesce(p_car_text, '')) > 60 or char_length(coalesce(p_note, '')) > 200 then
    return json_build_object('ok', false, 'error', 'El coche o la nota son demasiado largos.');
  end if;
  select * into v_old from public.route_signups where route_id = p_route and user_id = v_user;
  v_new := v_old.user_id is null;
  -- Los clientes antiguos envían '' al guardar sin plaza. Nunca borrar la asignación.
  if nullif(p_spot, '') is not null then
    return json_build_object('ok', false, 'error', 'La organización asigna las plazas por escrito.');
  end if;
  insert into public.route_signups (route_id, user_id, car_id, car_text, note)
  values (p_route, v_user, p_car, case when p_car is null then nullif(trim(coalesce(p_car_text, '')), '') end, trim(coalesce(p_note, '')))
  on conflict (route_id, user_id) do update
    set car_id = excluded.car_id, car_text = excluded.car_text, note = excluded.note;
  return json_build_object('ok', true, 'new', v_new,
    'count', (select count(*)::int from public.route_signups where route_id = p_route));
end;
$$;

create or replace function public.route_unsignup(p_route uuid)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then
    return json_build_object('ok', false, 'error', 'Tienes que iniciar sesión.');
  end if;
  if not public.signup_open(p_route) then
    return json_build_object('ok', false, 'error', 'Esta actividad ya ha pasado.');
  end if;
  delete from public.route_signups where route_id = p_route and user_id = auth.uid();
  return json_build_object('ok', true, 'count', (select count(*)::int from public.route_signups where route_id = p_route));
end;
$$;

-- Resumen para la lista de actividades: cuántos van y, con sesión, si voy yo, mi convoy y mi plaza
create or replace function public.routes_signups()
returns json language sql stable security definer set search_path = ''
as $$
  select coalesce(json_agg(json_build_object(
           'id', r.id,
           'count', (select count(*)::int from public.route_signups x where x.route_id = r.id),
           'open', public.signup_open(r.id),
           'layout', r.layout_id is not null,
           'me', (auth.uid() is not null and exists (select 1 from public.route_signups x where x.route_id = r.id and x.user_id = auth.uid())),
           'convoy', (select x.convoy from public.route_signups x where x.route_id = r.id and x.user_id = auth.uid()),
           'leader', coalesce((select x.is_leader from public.route_signups x where x.route_id = r.id and x.user_id = auth.uid()), false),
           'spot', (select public.route_spot(r.id, x.spot) ->> 'plaza' from public.route_signups x where x.route_id = r.id and x.user_id = auth.uid()))
         order by r.date), '[]'::json)
    from public.routes r join public.seasons s on s.id = r.season_id and s.is_active;
$$;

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

-- Organizador: mete a alguien en un convoy (o lo saca, con null) y marca si lo lidera
create or replace function public.organizer_convoy(p_route uuid, p_alias text, p_convoy text, p_leader boolean default false)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user   uuid;
  v_old    public.route_signups;
  v_title  text;
  v_convoy text := nullif(trim(coalesce(p_convoy, '')), '');
  v_leader boolean := coalesce(p_leader, false) and nullif(trim(coalesce(p_convoy, '')), '') is not null;
begin
  if not public.is_organizer() then
    return json_build_object('ok', false, 'error', 'Solo los organizadores pueden organizar convoyes.');
  end if;
  if v_convoy is not null and (v_convoy !~ '^[0-9]{1,2}$' or v_convoy::int not between 1 and 20) then
    return json_build_object('ok', false, 'error', 'Los convoyes van del 1 al 20.');
  end if;
  v_convoy := v_convoy::int::text;
  select id into v_user from public.profiles where lower(alias) = lower(trim(p_alias));
  select * into v_old from public.route_signups where route_id = p_route and user_id = v_user;
  if v_old.user_id is null then
    return json_build_object('ok', false, 'error', 'Esa persona no está apuntada.');
  end if;
  -- Un líder por convoy
  if v_leader then
    update public.route_signups set is_leader = false
     where route_id = p_route and convoy = v_convoy and user_id <> v_user and is_leader;
  end if;
  update public.route_signups set convoy = v_convoy, is_leader = v_leader
   where route_id = p_route and user_id = v_user;
  if v_convoy is not null and (v_old.convoy is distinct from v_convoy or v_old.is_leader <> v_leader) then
    select title into v_title from public.routes where id = p_route;
    perform public.notify(v_user, format('«%s»: vas en el convoy %s%s.', v_title, v_convoy,
                                         case when v_leader then ' y lo lideras tú' else '' end), '#pase');
  end if;
  return json_build_object('ok', true);
end;
$$;

-- Organizador: pone a alguien en una plaza (también las de líder) o se la quita ('')
create or replace function public.organizer_spot(p_route uuid, p_alias text, p_spot text)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user  uuid;
  v_old   public.route_signups;
  v_spot  jsonb;
  v_owner text;
  v_title text;
begin
  if not public.is_organizer() then
    return json_build_object('ok', false, 'error', 'Solo los organizadores pueden repartir plazas.');
  end if;
  select id into v_user from public.profiles where lower(alias) = lower(trim(p_alias));
  select * into v_old from public.route_signups where route_id = p_route and user_id = v_user;
  if v_old.user_id is null then
    return json_build_object('ok', false, 'error', 'Esa persona no está apuntada.');
  end if;
  if nullif(p_spot, '') is null then
    update public.route_signups set spot = null, convoy = null, is_leader = false where route_id = p_route and user_id = v_user;
    return json_build_object('ok', true);
  end if;
  v_spot := public.route_spot(p_route, p_spot);
  if v_spot is null then
    return json_build_object('ok', false, 'error', 'Esa plaza no existe en el punto de encuentro de esta actividad.');
  end if;
  select p.alias into v_owner from public.route_signups x join public.profiles p on p.id = x.user_id
   where x.route_id = p_route and x.spot = p_spot and x.user_id <> v_user;
  if v_owner is not null then
    return json_build_object('ok', false, 'error', format('La plaza %s ya la tiene %s: quítasela primero.', v_spot ->> 'plaza', v_owner));
  end if;
  update public.route_signups
     set spot = p_spot, convoy = v_spot ->> 'convoy', is_leader = coalesce((v_spot ->> 'leader')::boolean, false)
   where route_id = p_route and user_id = v_user;
  if v_old.spot is distinct from p_spot then
    select title into v_title from public.routes where id = p_route;
    perform public.notify(v_user, format('«%s»: tu plaza es la %s (convoy %s)%s.', v_title, v_spot ->> 'plaza', v_spot ->> 'convoy',
                                         case when coalesce((v_spot ->> 'leader')::boolean, false) then ' y lideras el convoy' else '' end), '#pase');
  end if;
  return json_build_object('ok', true);
end;
$$;

-- Admin: puntos de encuentro (plazas pegadas desde Google Maps)
create or replace function public.admin_layouts()
returns json language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_organizer() then return json_build_object('ok', false, 'error', 'Solo para organizadores.'); end if;
  return json_build_object('ok', true, 'items', (
    select coalesce(json_agg(json_build_object('id', l.id, 'name', l.name, 'spots', l.spots,
             'routes', (select count(*)::int from public.routes r where r.layout_id = l.id)) order by l.name), '[]'::json)
      from public.meeting_layouts l));
end;
$$;

create or replace function public.admin_save_layout(p_id int, p_name text, p_spots jsonb)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_clean jsonb;
  v_bad   int;
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  if char_length(trim(coalesce(p_name, ''))) not between 3 and 60 then
    return json_build_object('ok', false, 'error', 'Ponle un nombre (entre 3 y 60 caracteres).');
  end if;
  if jsonb_typeof(p_spots) <> 'array' or jsonb_array_length(p_spots) = 0 or jsonb_array_length(p_spots) > 300 then
    return json_build_object('ok', false, 'error', 'No se ha encontrado ninguna plaza (máximo 300).');
  end if;
  select count(*) into v_bad from jsonb_array_elements(p_spots) s
   where coalesce(s ->> 'convoy', '') !~ '^[0-9]{1,2}$' or (s ->> 'convoy')::int not between 1 and 20
      or coalesce(s ->> 'plaza', '') !~ '^[0-9A-Za-z]{1,8}$'
      or coalesce(s ->> 'lat', '') !~ '^-?[0-9]{1,2}(\.[0-9]+)?$' or coalesce(s ->> 'lng', '') !~ '^-?[0-9]{1,3}(\.[0-9]+)?$'
      or abs((s ->> 'lat')::numeric) > 90 or abs((s ->> 'lng')::numeric) > 180;
  if v_bad > 0 then
    return json_build_object('ok', false, 'error', 'Hay plazas con el convoy, el número o las coordenadas mal.');
  end if;
  select jsonb_agg(jsonb_build_object('id', ((s ->> 'convoy')::int)::text || '-' || (s ->> 'plaza'), 'convoy', ((s ->> 'convoy')::int)::text,
                                      'plaza', s ->> 'plaza', 'leader', coalesce((s ->> 'leader')::boolean, false),
                                      'lat', round((s ->> 'lat')::numeric, 8), 'lng', round((s ->> 'lng')::numeric, 8)))
    into v_clean from jsonb_array_elements(p_spots) s;
  if (select count(distinct x ->> 'id') from jsonb_array_elements(v_clean) x) <> jsonb_array_length(v_clean) then
    return json_build_object('ok', false, 'error', 'Hay una plaza repetida en el mismo convoy.');
  end if;
  if p_id is null then
    insert into public.meeting_layouts (name, spots) values (trim(p_name), v_clean) returning id into p_id;
  else
    update public.meeting_layouts set name = trim(p_name), spots = v_clean where id = p_id;
    if not found then return json_build_object('ok', false, 'error', 'Ese punto de encuentro no existe.'); end if;
    -- Quien tenía una plaza que ya no existe, la pierde (y se queda sin convoy)
    update public.route_signups x set spot = null, convoy = null, is_leader = false
      from public.routes r
     where r.id = x.route_id and r.layout_id = p_id and x.spot is not null
       and not exists (select 1 from jsonb_array_elements(v_clean) s where s ->> 'id' = x.spot);
  end if;
  return json_build_object('ok', true, 'id', p_id, 'spots', jsonb_array_length(v_clean));
end;
$$;

create or replace function public.admin_delete_layout(p_id int)
returns json language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'error', 'Solo para administradores.'); end if;
  update public.route_signups x set spot = null
    from public.routes r where r.id = x.route_id and r.layout_id = p_id;
  delete from public.meeting_layouts where id = p_id;
  return json_build_object('ok', true);
end;
$$;

-- Actividades: ahora también con su punto de encuentro (y la XP en la lista del panel)
create or replace function public.admin_activities()
returns json language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_organizer() then return json_build_object('ok', false, 'error', 'Solo para organizadores.'); end if;
  return json_build_object('ok', true, 'items', (
    select coalesce(json_agg(json_build_object('id', r.id, 'title', r.title, 'kind', r.kind, 'date', r.date, 'counts', r.counts, 'xp', r.xp,
             'opens', r.checkin_opens, 'closes', r.checkin_closes, 'layout_id', r.layout_id,
             'attendees', (select count(*) from public.checkins c where c.route_id = r.id),
             'signups', (select count(*) from public.route_signups x where x.route_id = r.id)) order by r.date desc), '[]'::json)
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
  v_xp     int;
  v_layout int;
  v_old    int;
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
  if v_kind not in ('ruta', 'quedada', 'evento', 'benefico', 'exposicion', 'solidaria', 'otro') then return json_build_object('ok', false, 'error', 'Tipo de actividad no válido.'); end if;
  if v_xp not between 0 and 1000 then return json_build_object('ok', false, 'error', 'La XP tiene que estar entre 0 y 1000.'); end if;
  if v_date is null or v_opens is null or v_closes is null or v_closes <= v_opens then
    return json_build_object('ok', false, 'error', 'El check-in tiene que cerrarse después de abrirse.');
  end if;
  if v_layout is not null and not exists (select 1 from public.meeting_layouts where id = v_layout) then
    return json_build_object('ok', false, 'error', 'Ese punto de encuentro no existe.');
  end if;
  if v_id is null then
    insert into public.routes (season_id, title, kind, date, points, xp, counts, checkin_opens, checkin_closes, layout_id)
    values (v_season, v_title, v_kind, v_date, 0, v_xp, v_xp > 0, v_opens, v_closes, v_layout)
    returning id into v_id;
  else
    select layout_id into v_old from public.routes where id = v_id;
    update public.routes set title = v_title, kind = v_kind, date = v_date, xp = v_xp, counts = v_xp > 0,
           checkin_opens = v_opens, checkin_closes = v_closes, layout_id = v_layout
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
$$;

do $$
declare f text;
begin
  foreach f in array array['route_signup(uuid, uuid, text, text, text)', 'route_unsignup(uuid)', 'route_people(uuid)',
                           'organizer_convoy(uuid, text, text, boolean)', 'organizer_spot(uuid, text, text)',
                           'admin_layouts()', 'admin_save_layout(int, text, jsonb)', 'admin_delete_layout(int)',
                           'admin_activities()', 'admin_save_activity(jsonb)']
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
revoke all on function public.signup_car(uuid, text) from public;
revoke all on function public.signup_open(uuid) from public;
revoke all on function public.route_spot(uuid, text) from public;
revoke all on function public.routes_signups() from public;
grant execute on function public.routes_signups() to anon, authenticated;

-- El aparcamiento de salida de los convoyes (las plazas que pasó Moche), listo para usar
do $$
begin
  if not exists (select 1 from private.migrations where name = 'plazas-salida') then
    insert into public.meeting_layouts (name, spots)
    select 'Parking de salida (7 convoyes)', jsonb_agg(jsonb_build_object('id', v.c || '-' || v.p, 'convoy', v.c::text, 'plaza', v.p,
             'leader', v.l, 'lat', v.lat, 'lng', v.lng) order by v.c, v.l desc, v.n)
      from (values
        (1, '101', true, 36.8395607, -2.4332350, 1), (1, '99', false, 36.8395414, -2.4332336, 2), (1, '97', false, 36.8395229, -2.4332400, 3),
        (1, '95', false, 36.8394987, -2.4332373, 4), (1, '93', false, 36.8394767, -2.4332246, 5),
        (2, '89', true, 36.8394311, -2.4332206, 1), (2, '87', false, 36.8394110, -2.4332229, 2), (2, '85', false, 36.8393863, -2.4332192, 3),
        (2, '83', false, 36.8393635, -2.4332182, 4), (2, '81', false, 36.8393388, -2.4332145, 5),
        (3, '102', true, 36.8395607, -2.4332990, 1), (3, '100', false, 36.8395411, -2.4332967, 2), (3, '98', false, 36.8395180, -2.4332930, 3),
        (3, '96', false, 36.8394952, -2.4332869, 4), (3, '94', false, 36.8394705, -2.4332869, 5),
        (4, '90', true, 36.83942750, -2.43328403, 1), (4, '88', false, 36.83940619, -2.43327894, 2), (4, '86', false, 36.83938365, -2.43327894, 3),
        (4, '84', false, 36.83936165, -2.43327491, 4), (4, '82', false, 36.83933911, -2.43327424, 5),
        (5, '97', true, 36.83955374, -2.43341903, 1), (5, '95', false, 36.83952959, -2.43341903, 2), (5, '93', false, 36.83950866, -2.43341567, 3),
        (5, '91', false, 36.83948719, -2.43341165, 4), (5, '89', false, 36.83946250, -2.43340830, 5),
        (6, '85', true, 36.83942225, -2.43340494, 1), (6, '83', false, 36.83939972, -2.43340427, 2), (6, '81', false, 36.83937557, -2.43340092, 3),
        (6, '79', false, 36.83935249, -2.43339690, 4), (6, '77', false, 36.83933049, -2.43339489, 5),
        (7, '98', true, 36.83954889, -2.43347578, 1), (7, '96', false, 36.83952689, -2.43347310, 2), (7, '94', false, 36.83950435, -2.43346908, 3),
        (7, '92', false, 36.83948181, -2.43346707, 4), (7, '90', false, 36.83946142, -2.43346573, 5)
      ) as v(c, p, l, lat, lng, n);
    insert into private.migrations (name) values ('plazas-salida');
  end if;
end $$;

-- La camiseta de la Temporada 1 como imagen del nivel 20 (fotos de la propia web)
do $$
begin
  if not exists (select 1 from private.migrations where name = 'camiseta-t1') then
    update public.season_levels l
       set free_image = jsonb_build_object('src', '/img/recompensas/camiseta-t1/espalda', 'w', 1400, 'h', 1400, 'color', '#0b0b0d',
                                           'gallery', (select jsonb_agg('/img/recompensas/camiseta-t1/' || v) from unnest(array['espalda', 'delante', 'puesta-espalda',
                                                       'puesta-delante', 'doblada', 'manga-izquierda', 'manga-derecha']) v))
      from public.seasons s
     where s.id = l.season_id and s.name = 'Temporada 1' and l.level = 20 and l.free_image is null;
    insert into private.migrations (name) values ('camiseta-t1');
  end if;
end $$;

-- Historial de rutas cerradas. Mostrar solo el alias público y el coche de la inscripción.
-- No se incluyen la hora, el organizador, las notas ni identificadores personales.
create or replace function public.completed_route_roster(p_route uuid)
returns json language sql stable security definer set search_path = ''
as $$
  select json_build_object('ok', true, 'items', coalesce(json_agg(
    json_build_object('alias', p.alias, 'car', public.signup_car(x.car_id, x.car_text))
    order by p.alias), '[]'::json))
  from public.checkins c
  join public.routes r on r.id = c.route_id
  join public.profiles p on p.id = c.user_id
  left join public.route_signups x on x.route_id = c.route_id and x.user_id = c.user_id
  where auth.uid() is not null and c.route_id = p_route
    and r.kind = 'ruta' and r.checkin_closes < now()
    and (p.is_public or p.id = auth.uid());
$$;
revoke all on function public.completed_route_roster(uuid) from public, anon;
grant execute on function public.completed_route_roster(uuid) to authenticated;

-- =====================================================================
-- ALMACENAMIENTO · quién sube, qué se puede borrar y límites por usuario
-- (igual que en migrations/20261228120000_storage_y_privacidad.sql)
-- =====================================================================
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
