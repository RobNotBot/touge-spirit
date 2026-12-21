-- Galerías públicas de rutas finalizadas. Solo cuentas autenticadas pueden publicar en su carpeta.
-- Los nombres de autor proceden del perfil autenticado, nunca del formulario.
create table if not exists public.route_album_photos (
  id uuid primary key default gen_random_uuid(),
  route_id uuid not null references public.routes(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  author_alias text not null,
  width integer not null check (width between 1 and 2560),
  height integer not null check (height between 1 and 2560),
  public_consent boolean not null check (public_consent),
  created_at timestamptz not null default now(),
  storage_path text generated always as (route_id::text || '/' || author_id::text || '/' || id::text || '.jpg') stored
);
create index if not exists route_album_photos_route_created_idx on public.route_album_photos(route_id, created_at desc, id);
create index if not exists route_album_photos_author_idx on public.route_album_photos(author_id);

alter table public.route_album_photos enable row level security;
revoke all on public.route_album_photos from anon, authenticated;
grant select (id, route_id, author_alias, width, height, storage_path, created_at) on public.route_album_photos to anon, authenticated;
grant insert (id, route_id, width, height, public_consent) on public.route_album_photos to authenticated;
grant delete on public.route_album_photos to authenticated;

create or replace function public.route_album_fill_alias()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if (select auth.uid()) is null or new.author_id <> (select auth.uid()) then
    raise exception 'Se requiere una cuenta de Touge Spirit';
  end if;
  select p.alias into new.author_alias from public.profiles p where p.id = (select auth.uid());
  if new.author_alias is null then raise exception 'Completa tu perfil antes de subir fotos'; end if;
  return new;
end;
$$;
revoke all on function public.route_album_fill_alias() from public, anon, authenticated;
drop trigger if exists route_album_author on public.route_album_photos;
create trigger route_album_author before insert on public.route_album_photos
  for each row execute function public.route_album_fill_alias();

drop policy if exists "album fotos: ver rutas cerradas" on public.route_album_photos;
create policy "album fotos: ver rutas cerradas" on public.route_album_photos for select to anon, authenticated
  using (exists (select 1 from public.routes r where r.id = route_id and r.kind = 'ruta' and r.checkin_closes < now()));
drop policy if exists "album fotos: publicar propias" on public.route_album_photos;
create policy "album fotos: publicar propias" on public.route_album_photos for insert to authenticated
  with check (author_id = (select auth.uid()) and public_consent and
    exists (select 1 from public.routes r where r.id = route_id and r.kind = 'ruta' and r.checkin_closes < now()));
drop policy if exists "album fotos: borrar propias o admin" on public.route_album_photos;
create policy "album fotos: borrar propias o admin" on public.route_album_photos for delete to authenticated
  using (author_id = (select auth.uid()) or (select public.is_admin()));

-- Los archivos son públicos porque se comparten por enlace. Solo JPG ya procesados, máximo 6 MB.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('route-albums', 'route-albums', true, 6291456, array['image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "album archivos: subir propios" on storage.objects;
create policy "album archivos: subir propios" on storage.objects for insert to authenticated
  with check (bucket_id = 'route-albums'
    and (storage.foldername(name))[2] = (select auth.uid()::text)
    and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[0-9a-f-]{36}(-thumb)?[.]jpg$'
    and exists (select 1 from public.routes r where r.id::text = (storage.foldername(name))[1]
                and r.kind = 'ruta' and r.checkin_closes < now()));
drop policy if exists "album archivos: seleccionar propios o admin" on storage.objects;
create policy "album archivos: seleccionar propios o admin" on storage.objects for select to authenticated
  using (bucket_id = 'route-albums' and ((storage.foldername(name))[2] = (select auth.uid()::text) or (select public.is_admin())));
drop policy if exists "album archivos: borrar propios o admin" on storage.objects;
create policy "album archivos: borrar propios o admin" on storage.objects for delete to authenticated
  using (bucket_id = 'route-albums' and ((storage.foldername(name))[2] = (select auth.uid()::text) or (select public.is_admin())));
