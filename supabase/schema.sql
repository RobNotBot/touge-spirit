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

-- Ranking de la temporada activa: solo apodo, puntos y nº de rutas.
create or replace function public.leaderboard(p_limit int default 50)
returns table (alias text, points int, routes int, is_me boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select p.alias,
         coalesce(sum(r.points), 0)::int as points,
         count(c.route_id)::int as routes,
         p.id = auth.uid() as is_me
    from public.profiles p
    join public.checkins c on c.user_id = p.id
    join public.routes r on r.id = c.route_id
    join public.seasons s on s.id = r.season_id and s.is_active
   where p.is_public or p.id = auth.uid()
   group by p.id, p.alias
   order by points desc, routes desc, min(c.created_at) asc
   limit least(greatest(p_limit, 1), 200);
$$;

-- Mi pase: puntos de la temporada activa y rutas completadas.
create or replace function public.my_pass()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select json_build_object(
    'points', coalesce(sum(r.points), 0),
    'routes', coalesce(json_agg(json_build_object('title', r.title, 'kind', r.kind, 'date', r.date, 'points', r.points)
                                order by r.date desc) filter (where r.id is not null), '[]'::json)
  )
  from public.checkins c
  join public.routes r on r.id = c.route_id
  join public.seasons s on s.id = r.season_id and s.is_active
  where c.user_id = auth.uid();
$$;

revoke all on function public.alias_available(text) from public;
revoke all on function public.leaderboard(int) from public;
revoke all on function public.my_pass() from public;
revoke all on function public.is_organizer() from public;
revoke all on function public.my_checkin_token() from public;
revoke all on function public.organizer_checkin(uuid, text, text) from public;
revoke all on function public.organizer_undo(uuid, text) from public;
revoke all on function public.route_attendance(uuid) from public;
revoke all on function public.organizer_find(text) from public;
grant execute on function public.alias_available(text) to anon, authenticated;
grant execute on function public.leaderboard(int) to anon, authenticated;
grant execute on function public.my_pass() to authenticated;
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
