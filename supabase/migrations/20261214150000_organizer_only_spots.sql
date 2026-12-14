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
