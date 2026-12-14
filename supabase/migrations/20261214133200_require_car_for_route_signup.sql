-- Exige un coche de la cuenta que ya haya pasado revisión para inscribirse a una ruta.
create or replace function public.route_signup(p_route uuid, p_car uuid default null, p_car_text text default null,
                                               p_note text default '', p_spot text default null)
returns json language plpgsql security definer set search_path = ''
as $$
declare
  v_user   uuid := auth.uid();
  v_new    boolean;
  v_old    public.route_signups;
  v_layout int := (select layout_id from public.routes where id = p_route);
  v_requires_car boolean := (select kind = 'ruta' from public.routes where id = p_route);
  v_spot   jsonb;
  v_owner  text;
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
  if v_layout is not null and nullif(p_spot, '') is not null and p_spot is distinct from v_old.spot then
    v_spot := public.route_spot(p_route, p_spot);
    if v_spot is null then
      return json_build_object('ok', false, 'error', 'Esa plaza no existe.');
    end if;
    if coalesce((v_spot ->> 'leader')::boolean, false) and not public.is_organizer() then
      return json_build_object('ok', false, 'error', 'Las plazas de líder las asigna un organizador.');
    end if;
    select p.alias into v_owner from public.route_signups x join public.profiles p on p.id = x.user_id
     where x.route_id = p_route and x.spot = p_spot and x.user_id <> v_user;
    if v_owner is not null then
      return json_build_object('ok', false, 'error', format('La plaza %s ya la tiene %s.', v_spot ->> 'plaza', v_owner));
    end if;
  end if;
  begin
    insert into public.route_signups (route_id, user_id, car_id, car_text, note)
    values (p_route, v_user, p_car, case when p_car is null then nullif(trim(coalesce(p_car_text, '')), '') end, trim(coalesce(p_note, '')))
    on conflict (route_id, user_id) do update
      set car_id = excluded.car_id, car_text = excluded.car_text, note = excluded.note;
    -- La plaza decide el convoy (y si lidera)
    if v_layout is not null and p_spot is not null then
      if p_spot = '' then
        update public.route_signups set spot = null, convoy = null, is_leader = false where route_id = p_route and user_id = v_user;
      elsif p_spot is distinct from v_old.spot then
        update public.route_signups
           set spot = p_spot, convoy = v_spot ->> 'convoy', is_leader = coalesce((v_spot ->> 'leader')::boolean, false)
         where route_id = p_route and user_id = v_user;
      end if;
    end if;
  exception when unique_violation then
    return json_build_object('ok', false, 'error', 'Alguien acaba de coger esa plaza. Elige otra.');
  end;
  return json_build_object('ok', true, 'new', v_new,
    'count', (select count(*)::int from public.route_signups where route_id = p_route));
end;
$$;
