-- Touge Spirit · Fotos del almacén «garage» que ya no usa nadie
-- SOLO LEE: no borra nada. Una fila por foto (cada foto son 2 archivos: 640 y 1400 px).
-- No salen las que usa un coche (borrador o publicado), una foto de perfil o un anuncio del
-- Dealer (también vendido u oculto), ni las subidas en las últimas 24 horas (pueden estar a medias).
with usadas as (
  select substr(e ->> 'src', 3) as base from public.user_cars c,
         jsonb_array_elements(coalesce(c.photos, '[]') || coalesce(c.published -> 'photos', '[]')) e where e ->> 'src' like 'u/%'
  union select substr(avatar ->> 'src', 3) from public.profiles where avatar ->> 'src' like 'u/%'
  union select substr(f, 3) from public.ts_dealer d, jsonb_array_elements_text(d.car -> 'photos') f where f like 'u/%'
), fotos as (
  select regexp_replace(name, '-(640|1400)\.webp$', '') as base, count(*) as archivos,
         round(sum(coalesce((metadata ->> 'size')::numeric, 0)) / 1024) as kb, min(created_at) as subida,
         (array_agg(name order by name desc))[1] as pequena      -- «…-640» va detrás de «…-1400»
    from storage.objects where bucket_id = 'garage' group by 1
)
select row_number() over (order by lower(p.alias) nulls last, f.subida) as n,
       coalesce(p.alias, '(cuenta borrada)') as apodo, f.archivos, f.kb,
       to_char(f.subida at time zone 'Europe/Madrid', 'DD/MM/YYYY HH24:MI') as subida,
       'https://lrpshtsygwowxzcolexa.supabase.co/storage/v1/object/public/garage/' || f.pequena as ver
  from fotos f
  left join usadas u on u.base = f.base
  left join public.profiles p on p.id::text = split_part(f.base, '/', 1)
 where u.base is null and f.subida < now() - interval '24 hours'
 order by n;
