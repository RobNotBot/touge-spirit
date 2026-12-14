begin;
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
commit;
