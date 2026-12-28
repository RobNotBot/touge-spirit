-- =====================================================================
-- Touge Spirit · Plano de aparcamiento: respetar los perfiles privados
-- ---------------------------------------------------------------------
-- Los apuntados a una ruta veían el apodo y el coche de todos, también de
-- los perfiles privados. Ahora de esos solo ven la plaza y el color del
-- coche («Privado»). Los organizadores y la propia persona sí lo ven.
-- Los invitados que añade un admin no tienen cuenta y salen como siempre.
--
-- Solo cambia esta función: no toca ningún dato. Se puede repetir.
-- No hace falta publicar la web.
-- =====================================================================
begin;

do $$
begin
  if 'ñ' <> chr(241) then
    raise exception 'El script se ha pegado con las tildes rotas (codificacion). No se ha cambiado nada.';
  end if;
  -- Si alguien la ha cambiado directamente en Supabase, no se pisa. Los espacios no cuentan.
  if not exists (select 1 from pg_proc where oid = to_regprocedure('public.route_parking(uuid)')
                  and (md5(regexp_replace(prosrc, '\s+', '', 'g')) = '0ec865c71adc8b7a54613b2400fe1962' or position('v.visible' in prosrc) > 0)) then
    raise exception 'route_parking no es la del repositorio. No se ha cambiado nada.';
  end if;
end $$;

create or replace function public.route_parking(p_route uuid)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare
  me uuid:=auth.uid();
  admin boolean:=public.is_admin();
  organizer boolean:=public.is_organizer();
  r public.routes;
  plan public.route_parking_plans;
  lay public.meeting_layouts;
  people jsonb;
  is_participant boolean;
begin
  if me is null then return jsonb_build_object('ok',false,'error','Inicia sesión.'); end if;
  select * into r from public.routes where id=p_route;
  if r.id is null or r.kind<>'ruta' then return jsonb_build_object('ok',false,'error','No es una ruta.'); end if;
  select exists(select 1 from public.route_signups where route_id=p_route and user_id=me) into is_participant;
  select * into plan from public.route_parking_plans where route_id=p_route;
  if not admin and (not is_participant or plan.route_id is null) then
    return jsonb_build_object('ok',true,'available',false);
  end if;
  select * into lay from public.meeting_layouts
    where id=coalesce(plan.layout_id,r.layout_id,(select id from public.meeting_layouts where name='Parking de salida (7 convoyes)' order by id limit 1));
  if lay.id is null then return jsonb_build_object('ok',true,'available',false); end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id',case when admin then p.id::text when v.visible then p.alias else 'oculto-'||x.spot end,
      'alias',case when v.visible then p.alias else 'Privado' end,
      'car',case when v.visible then public.signup_car(x.car_id,x.car_text) end,
      'hidden',not v.visible,
      'car_id',case when admin then x.car_id else null end,
      'spot',case when plan.route_id is not null and x.spot=plan.assignments->p.id::text->>'spot' then x.spot when plan.route_id is null then x.spot else null end,
      'color',plan.assignments->p.id::text->>'color','is_me',p.id=me)
      order by v.visible desc,case when v.visible then lower(p.alias) end,x.spot),'[]'::jsonb)
    into people from public.route_signups x join public.profiles p on p.id=x.user_id
      cross join lateral (select coalesce(admin or organizer or p.is_public or p.id=me,false) as visible) v
    where x.route_id=p_route and lower(p.alias)<>'ghosty'
      and (admin or (plan.assignments ? p.id::text and x.spot=plan.assignments->p.id::text->>'spot'));
  people:=people||coalesce(plan.guests,'[]'::jsonb);
  return jsonb_build_object('ok',true,'available',true,'published',plan.route_id is not null,
    'editable',admin and r.checkin_closes>=now() and exists(select 1 from public.seasons where id=r.season_id and is_active),
    'revision',coalesce(plan.revision,0),
    'layout',jsonb_build_object('id',lay.id,'name',lay.name,'spots',lay.spots),
    'reference',jsonb_build_object('spot',plan.reference_spot,'color',coalesce(plan.reference_color,'blanco')),
    'people',people);
end
$$;
revoke all on function public.route_parking(uuid) from public,anon,authenticated;
grant execute on function public.route_parking(uuid) to authenticated;

commit;

-- Resultado: tiene que salir «true»
select 'route_parking respeta los perfiles privados' as comprobacion,
       (position('v.visible' in prosrc) > 0 and not has_function_privilege('anon', oid, 'execute'))::text as resultado
  from pg_proc where oid = to_regprocedure('public.route_parking(uuid)');
