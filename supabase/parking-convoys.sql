-- Touge Spirit: published parking plan, registered drivers and one notification per change.
-- The draft stays on the administrator's device. No notification is sent by editing it.
create table if not exists public.route_parking_plans (
  route_id uuid primary key references public.routes(id) on delete cascade,
  layout_id integer not null references public.meeting_layouts(id),
  reference_spot text not null,
  reference_color text not null,
  assignments jsonb not null default '{}'::jsonb,
  guests jsonb not null default '[]'::jsonb,
  revision integer not null default 1,
  published_at timestamptz not null default now()
);
alter table public.route_parking_plans add column if not exists guests jsonb not null default '[]'::jsonb;
alter table public.route_parking_plans enable row level security;
revoke all on public.route_parking_plans from public, anon, authenticated;

-- The only public view of the plan is for signed-in administrators or its registered participants.
-- De un perfil privado, los demás participantes solo ven su plaza y el color del coche («Privado»), no quién es.
-- Los organizadores y la propia persona sí lo ven.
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

-- Search aliases only; no email addresses or other private account information.
create or replace function public.admin_parking_members(p_route uuid,p_query text default '')
returns jsonb language plpgsql stable security definer set search_path=''
as $$
begin
  if auth.uid() is null or not public.is_admin() then return jsonb_build_object('ok',false,'error','Solo administradores.'); end if;
  if not exists(select 1 from public.routes r join public.seasons s on s.id=r.season_id and s.is_active where r.id=p_route and r.kind='ruta' and r.checkin_closes>=now()) then
    return jsonb_build_object('ok',false,'error','La ruta ya no se puede editar.');
  end if;
  return jsonb_build_object('ok',true,'items',(
    select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'alias',p.alias,
      'cars',(select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'name',public.signup_car(c.id,null)) order by c.brand,c.model),'[]'::jsonb)
                  from public.user_cars c where c.user_id=p.id and c.published is not null and not c.is_hidden and c.status='aprobado'))
      order by lower(p.alias)),'[]'::jsonb)
    from (select id,alias from public.profiles p
      where lower(p.alias)<>'ghosty' and char_length(trim(coalesce(p.alias,'')))>0
        and (trim(coalesce(p_query,''))='' or strpos(lower(p.alias),lower(trim(p_query)))>0)
        and not exists(select from public.route_signups x where x.route_id=p_route and x.user_id=p.id)
      order by lower(alias) limit 60) p));
end
$$;
revoke all on function public.admin_parking_members(uuid,text) from public,anon,authenticated;
grant execute on function public.admin_parking_members(uuid,text) to authenticated;

-- Keep the existing route_signups and rank/convoy displays consistent with the new planner.
-- An entire plan is validated and published in one transaction (no partial assignments).
create or replace function public.admin_publish_route_parking(
 p_route uuid,p_layout integer,p_reference_spot text,p_reference_color text,p_assignments jsonb,p_guests jsonb,p_revision integer)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  r public.routes;
  lay public.meeting_layouts;
  old_plan public.route_parking_plans;
  ref jsonb;
  item jsonb;
  uid uuid;
  car uuid;
  pos text;
  col text;
  spot jsonb;
  member_alias text;
  ghost uuid;
  new_plan jsonb:='{}'::jsonb;
  guests jsonb:='[]'::jsonb;
  guest_id text;
  guest_name text;
  guest_car text;
  used text[]:=array[]::text[];
  colors text[]:=array['blanco','negro','verde','azul','rojo','amarillo','gris'];
  ref_changed boolean;
  avisos integer:=0;
  revision integer;
begin
  if auth.uid() is null or not public.is_admin() then return jsonb_build_object('ok',false,'error','Solo administradores.'); end if;
  select r1.* into r from public.routes r1 join public.seasons s on s.id=r1.season_id and s.is_active
    where r1.id=p_route and r1.kind='ruta' and r1.checkin_closes>=now() for update of r1;
  if r.id is null then return jsonb_build_object('ok',false,'error','La ruta ya no admite cambios.'); end if;
  select * into old_plan from public.route_parking_plans where route_id=p_route;
  if p_revision is distinct from coalesce(old_plan.revision,0) then return jsonb_build_object('ok',false,'error','Otro administrador ha publicado un plano. Actualiza antes de continuar.'); end if;
  select * into lay from public.meeting_layouts where id=p_layout;
  if lay.id is null or jsonb_typeof(lay.spots)<>'array' or jsonb_typeof(p_assignments) is distinct from 'array' or jsonb_typeof(p_guests) is distinct from 'array' or jsonb_array_length(p_assignments)+jsonb_array_length(p_guests)>jsonb_array_length(lay.spots)-1 then
    return jsonb_build_object('ok',false,'error','Plano o número de plazas no válido.');
  end if;
  select p into ref from jsonb_array_elements(lay.spots) p where p->>'id'=p_reference_spot;
  if ref is null or not coalesce(p_reference_color=any(colors),false) then
    return jsonb_build_object('ok',false,'error','Coloca Fantasma en una plaza y elige su color.');
  end if;
  used:=array[p_reference_spot];
  -- The reference marker is separate so it can also be placed when Ghosty is not driving the route.
  select id into ghost from public.profiles where lower(alias)='ghosty';
  for item in select value from jsonb_array_elements(p_assignments) loop
    if coalesce(item->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return jsonb_build_object('ok',false,'error','Piloto no válido.');
    end if;
    uid:=(item->>'id')::uuid; pos:=item->>'spot'; col:=item->>'color';
    select alias into member_alias from public.profiles where id=uid;
    if member_alias is null or uid is not distinct from ghost or new_plan ? uid::text then
      return jsonb_build_object('ok',false,'error','El piloto no existe o está duplicado.');
    end if;
    select p into spot from jsonb_array_elements(lay.spots) p where p->>'id'=pos;
    if spot is null or pos=any(used) or not coalesce(col=any(colors),false) then
      return jsonb_build_object('ok',false,'error',format('Revisa la plaza y el color de %s. No puede haber dos coches en una plaza.',member_alias));
    end if;
    car:=null;
    if not exists(select 1 from public.route_signups where route_id=p_route and user_id=uid) then
      if nullif(item->>'car_id','') is not null then
        if (item->>'car_id') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
          return jsonb_build_object('ok',false,'error','Coche no válido.');
        end if;
        car:=(item->>'car_id')::uuid;
        if not exists(select from public.user_cars where id=car and user_id=uid and status='aprobado' and published is not null and not is_hidden) then
          return jsonb_build_object('ok',false,'error','Ese coche no está aprobado en el garaje de '||member_alias||'.');
        end if;
      end if;
    end if;
    used:=array_append(used,pos);
    new_plan:=new_plan||jsonb_build_object(uid::text,jsonb_build_object('spot',pos,'color',col,'car_id',car));
  end loop;
  -- Guests have no account and receive no database notification. Their locations are reserved in the same plan.
  for item in select value from jsonb_array_elements(p_guests) loop
    guest_id:=item->>'id'; guest_name:=trim(coalesce(item->>'alias','')); guest_car:=trim(coalesce(item->>'car',''));
    pos:=item->>'spot'; col:=item->>'color';
    if coalesce(guest_id,'') !~ '^guest-[0-9a-f-]{36}$' or char_length(guest_name) not between 1 and 48 or char_length(guest_car)>60 or
       lower(guest_name)='ghosty' or exists(select from public.profiles where lower(alias)=lower(guest_name)) or
       exists(select from jsonb_array_elements(guests) g where g->>'id'=guest_id or lower(g->>'alias')=lower(guest_name)) then
      return jsonb_build_object('ok',false,'error','Nombre de invitado inválido o duplicado. Si tiene cuenta, selecciónalo en los registrados.');
    end if;
    select p into spot from jsonb_array_elements(lay.spots) p where p->>'id'=pos;
    if spot is null or pos=any(used) or not coalesce(col=any(colors),false) then
      return jsonb_build_object('ok',false,'error','Revisa la plaza y el color del invitado '||guest_name||'.');
    end if;
    used:=array_append(used,pos);
    guests:=guests||jsonb_build_array(jsonb_build_object('id',guest_id,'alias',guest_name,'car',nullif(guest_car,''),'car_id',null,'spot',pos,'color',col,'is_me',false,'guest',true));
  end loop;
  if exists(select from public.route_signups x join public.profiles p on p.id=x.user_id where x.route_id=p_route and lower(p.alias)<>'ghosty' and not (new_plan ? x.user_id::text)) then
    return jsonb_build_object('ok',false,'error','Hay nuevos inscritos o algún piloto sin plaza. Actualiza y asígnalos todos.');
  end if;
  -- Clear the old slots first so swaps respect the existing unique index.
  update public.routes set layout_id=lay.id where id=p_route;
  update public.route_signups set spot=null,convoy=null,is_leader=false where route_id=p_route;
  ref_changed:=old_plan.reference_spot is distinct from p_reference_spot or old_plan.reference_color is distinct from p_reference_color or old_plan.layout_id is distinct from p_layout;
  if ghost is not null then
    update public.route_signups set spot=p_reference_spot,convoy=ref->>'convoy',is_leader=coalesce((ref->>'leader')::boolean,false)
      where route_id=p_route and user_id=ghost;
  end if;
  for uid,item in select key::uuid,value from jsonb_each(new_plan) loop
    pos:=item->>'spot'; col:=item->>'color'; car:=nullif(item->>'car_id','')::uuid;
    select p into spot from jsonb_array_elements(lay.spots) p where p->>'id'=pos;
    insert into public.route_signups(route_id,user_id,car_id,note,spot,convoy,is_leader)
      values(p_route,uid,car,'',pos,spot->>'convoy',coalesce((spot->>'leader')::boolean,false))
      on conflict(route_id,user_id) do update set spot=excluded.spot,convoy=excluded.convoy,is_leader=excluded.is_leader;
    if ref_changed or (old_plan.assignments->uid::text->>'spot') is distinct from pos or (old_plan.assignments->uid::text->>'color') is distinct from col then
      perform public.notify(uid,format('¡Convoy %s asignado! %s · Plaza %s (%s)%s. Toma como referencia a Fantasma, el Celica de Ghosty: convoy %s, plaza %s (%s). Abre tu plano para saber dónde aparcar.',
        spot->>'convoy',left(r.title,55),spot->>'plaza',col,case when coalesce((spot->>'leader')::boolean,false) then ' · eres líder' else '' end,
        ref->>'convoy',ref->>'plaza',p_reference_color),'#ruta-'||p_route);
      avisos:=avisos+1;
    end if;
  end loop;
  revision:=coalesce(old_plan.revision,0)+1;
  insert into public.route_parking_plans(route_id,layout_id,reference_spot,reference_color,assignments,guests,revision,published_at)
    values(p_route,lay.id,p_reference_spot,p_reference_color,new_plan,guests,revision,now())
    on conflict(route_id) do update set layout_id=excluded.layout_id,reference_spot=excluded.reference_spot,reference_color=excluded.reference_color,
      assignments=excluded.assignments,guests=excluded.guests,revision=excluded.revision,published_at=excluded.published_at;
  return jsonb_build_object('ok',true,'revision',revision,'notices',avisos);
end
$$;
revoke all on function public.admin_publish_route_parking(uuid,integer,text,text,jsonb,jsonb,integer) from public,anon,authenticated;
grant execute on function public.admin_publish_route_parking(uuid,integer,text,text,jsonb,jsonb,integer) to authenticated;

-- Clients may change their registration, but only admins can place a car.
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


-- Keep the existing level-reward pushes, and also deliver published convoy notices.
create or replace function ts_push.tick() returns void language plpgsql set search_path='' as $$
declare d ts_push.devices; state jsonb; sid int; old_level int; lvl int; msg text; heading text; notice public.notifications;
begin
 for d in select * from ts_push.devices where pending is null for update skip locked loop
 -- Only explicitly published parking notices, not unrelated inbox history.
 select n.* into notice from public.notifications n
 where n.user_id=d.person and n.id>d.cursor_id and n.link ~ '^#ruta-[0-9a-f-]{36}$'
   and not exists(select 1 from public.notifications newer where newer.user_id=n.user_id and newer.link=n.link and newer.id>n.id)
 order by n.id limit 1;
 if found then
   update ts_push.devices set cursor_id=notice.id,attempts=0,retry=now(),
    pending=jsonb_build_object('id',gen_random_uuid(),'title','¡Tu convoy está listo!','body',notice.text,'link',notice.link)
   where id=d.id;
   continue;
 end if;
 state:=ts_push.rewards(d.person);
 sid:=(state->>'season')::int;
 if sid is null then continue;end if;
 lvl:=(state->>'level')::int;
 old_level:=case when d.snapshot->>'season'=sid::text then (d.snapshot->>'level')::int else 0 end;
 if lvl<=old_level and d.snapshot->>'season'=sid::text then continue;end if;
 select string_agg('Nivel '||lv||' · '||names,' / ' order by lv desc) into msg from (
 select (l->>'level')::int lv,string_agg(case
 when sid=1 and (l->>'level')::int=6 and l->t->>'type'='marco' then 'Banner Puerto de Luna'
 when sid=1 and lower(l->t->>'name')='insignia lvl.5' then 'Insignia Reno de bronce'
 when sid=1 and lower(l->t->>'name')='insignia lvl.10' then 'Insignia Nariz de rubí'
 when sid=1 and lower(l->t->>'name')='insignia lvl.15' then 'Insignia Dulce Navidad'
 when sid=1 and lower(l->t->>'name')='insignia lvl.20' then 'Insignia Temporada 1'
 else l->t->>'name' end, ' + ' order by t) names
 from json_array_elements(public.pass_track(d.person,sid)) l cross join unnest(array['free','premium']) t
 where (l->>'level')::int>old_level and (l->>'level')::int<=lvl and l->t->>'state'='available'
 group by 1) eligible;
 heading:='¡Has subido al nivel '||lvl||'!';
 update ts_push.devices set snapshot=state,attempts=0,retry=now(),pending=case when msg is not null then
 jsonb_build_object('id',gen_random_uuid(),'title',heading,'body','Ya puedes reclamar · '||left(msg,160),'link','#pase') end where id=d.id;
 end loop;
 if exists(select from ts_push.devices where pending is not null and retry<=now()) then perform ts_push.wake();end if;
end $$;

