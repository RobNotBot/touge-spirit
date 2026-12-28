-- Touge Spirit · Diagnóstico previo a 20261228120000_storage_y_privacidad.sql
-- SOLO LEE: no cambia nada. Ejecútalo entero y copia la tabla que sale.
with refs as (
  select 'garage' as bucket, substr(e ->> 'src', 3) as base from public.user_cars c,
         jsonb_array_elements(coalesce(c.photos, '[]') || coalesce(c.published -> 'photos', '[]')) e where e ->> 'src' like 'u/%'
  union select 'garage', substr(avatar ->> 'src', 3) from public.profiles where avatar ->> 'src' like 'u/%'
  union select 'garage', substr(f, 3) from public.ts_dealer d, jsonb_array_elements_text(d.car -> 'photos') f where f like 'u/%'
  union select 'reviews', substr(e ->> 'src', 3) from public.reviews r, jsonb_array_elements(r.media) e
  union select 'workshops', substr(e ->> 'src', 3) from public.workshops w, jsonb_array_elements(w.photos) e
  union select 'claims', substr(photo ->> 'src', 3) from public.reward_claims where photo is not null
  union select 'claims', substr(photo ->> 'src', 3) from public.mission_claims where photo is not null
), files as (
  select bucket_id as bucket, name, regexp_replace(name, '-(640|1400)\.webp$', '') as base,
         split_part(name, '/', 1) as uid, created_at from storage.objects
   where bucket_id in ('garage', 'reviews', 'workshops', 'claims', 'rewards')
), per_user as (
  select bucket, uid, count(*) as n from files group by bucket, uid
), day_user as (
  select bucket, uid, date_trunc('day', created_at) as d, count(*) as n from files group by 1, 2, 3
), esperadas(fn, md5) as (values
  ('admin_decide', '39dc403caf62a00278e368ca367bdf4c'), ('delete_my_car', '4f5860c7216508e12539bc955637eeb6'), ('route_people', '630170cc8965dddff0f7f26225ef1a5a')
)
select '1 · apodos que no cumplen el formato' as apartado, coalesce(string_agg(format('«%s»', alias), ', ' order by alias), 'ninguno') as resultado
  from public.profiles where alias !~ ('^[A-Za-z0-9' || chr(193) || chr(201) || chr(205) || chr(211) || chr(218) || chr(220) || chr(209)
       || chr(225) || chr(233) || chr(237) || chr(243) || chr(250) || chr(252) || chr(241) || '._ -]{3,24}$')
union all select '2 · alias_format instalado', coalesce((select pg_get_constraintdef(oid) from pg_constraint where conname = 'alias_format'), 'no existe')
union all select '3 · política ' || cmd, policyname || '  →  ' || coalesce(qual, with_check) from pg_policies where schemaname = 'storage' and tablename = 'objects'
union all select '4 · almacén ' || id, case when public then 'público' else 'privado' end from storage.buckets
union all select '5 · archivos de quien más tiene, ' || p.bucket, max(p.n) || ' en total · ' || (select max(n) from day_user d where d.bucket = p.bucket) || ' en un día' from per_user p group by p.bucket
union all select '6 · archivos que no usa nadie, ' || f.bucket, count(*) filter (where r.base is null) || ' de ' || count(*)
            from files f left join refs r on r.bucket = f.bucket and r.base = f.base where f.bucket <> 'rewards' group by f.bucket
union all select '7 · ' || e.fn, case when p.oid is null then 'NO EXISTE'
              when md5(regexp_replace(p.prosrc, '\s+', '', 'g')) = e.md5 then 'igual que en el repositorio' else 'DISTINTA de la del repositorio' end
            from esperadas e left join pg_proc p on p.proname = e.fn and p.pronamespace = 'public'::regnamespace
union all select '8 · ts_mesa se puede modificar', coalesce((select ((length(prosrc) - length(replace(prosrc, m, ''))) / length(m) = 1)::text
            from pg_proc, (values ('jsonb_build_object(''code'',m.code,''label'',m.label,')) v(m) where proname = 'ts_mesa'), 'NO EXISTE')
union all select '8 · owner_update_workshop se puede modificar', coalesce((select ((length(prosrc) - length(replace(prosrc, m, ''))) / length(m) = 1)::text
            from pg_proc, (values ('if jsonb_typeof(v_ph) <> ''array'' or jsonb_array_length(v_ph) > 8 then')) v(m) where proname = 'owner_update_workshop'), 'NO EXISTE')
union all select '9 · funciones con tildes rotas', coalesce(string_agg(proname, ', ' order by proname), 'ninguna')
            from pg_proc where pronamespace = 'public'::regnamespace and position(chr(195) in prosrc) > 0
union all select '10 · citas de talleres con enlace que no es https', coalesce(string_agg(id, ', '), 'ninguna') from public.workshops
           where regexp_replace(coalesce(booking, ''), 'https://[^[:space:]]+', '', 'gi') ~* '(://|\mwww\.|\m(javascript|vbscript|data|file|blob):)'
union all select '11 · el propietario puede contar archivos', rolbypassrls::text from pg_roles where rolname = 'postgres'
order by 1, 2;
