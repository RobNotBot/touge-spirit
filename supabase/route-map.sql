-- Touge Spirit: fixed activity traces + opt-in convoy GPS.
-- Apply only after reviewing the feature branch. Existing club data is not changed.
-- Private schema (not added to PostgREST exposed schemas). Tables have no client grants.
begin;
create schema if not exists ts_route_map;
revoke all on schema ts_route_map from public, anon, authenticated;
grant usage on schema ts_route_map to authenticated;

create table if not exists ts_route_map.plans (
  route_id uuid primary key references public.routes(id) on delete cascade,
  plan jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists ts_route_map.positions (
  route_id uuid not null references public.routes(id) on delete cascade,
  convoy text not null check (convoy ~ '^[1-9][0-9]?$'),
  leader_id uuid not null references public.profiles(id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy double precision not null check (accuracy between 0 and 250),
  updated_at timestamptz not null default now(),
  primary key (route_id, convoy)
);
create index if not exists ts_positions_expiration on ts_route_map.positions(updated_at);
alter table ts_route_map.plans enable row level security;
alter table ts_route_map.positions enable row level security;
revoke all on all tables in schema ts_route_map from public, anon, authenticated;

-- These helpers access existing protected signup records. A private definer
-- rechecks the caller's authenticated identity and current assignment each call.
create or replace function ts_route_map.is_org()
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.profiles p where p.id=auth.uid() and (p.is_admin or p.is_organizer)
  );
$$;
create or replace function ts_route_map.can_view(p_route uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select auth.uid() is not null and exists (
    select 1 from public.routes r where r.id=p_route and r.kind='ruta'
      and (ts_route_map.is_org() or exists (
        select 1 from public.route_signups s where s.route_id=p_route and s.user_id=auth.uid()
      ))
  );
$$;
create or replace function ts_route_map.active_day(p_route uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.routes r where r.id=p_route and r.kind='ruta'
    and r.date=(now() at time zone 'Europe/Madrid')::date);
$$;

create or replace function ts_route_map.valid_coords(p jsonb, min_len integer, max_len integer)
returns boolean language plpgsql immutable set search_path = ''
as $$
declare pt jsonb;
begin
  if p is null or jsonb_typeof(p) <> 'array' then return false; end if;
  if jsonb_array_length(p) < min_len or jsonb_array_length(p) > max_len then return false; end if;
  for pt in select value from jsonb_array_elements(p) loop
    if jsonb_typeof(pt)<>'array' then return false; end if;
    if jsonb_array_length(pt)<>2 or jsonb_typeof(pt->0)<>'number' or jsonb_typeof(pt->1)<>'number' then return false; end if;
    if (pt->>0)::numeric not between -90 and 90 or (pt->>1)::numeric not between -180 and 180 then return false; end if;
  end loop;
  return true;
end;
$$;

create or replace function ts_route_map.get_plan(p_route uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  if not ts_route_map.can_view(p_route) then return jsonb_build_object('ok',false,'error','Solo los inscritos y organizadores pueden ver esta actividad.'); end if;
  return jsonb_build_object('ok',true,'plan',(select plan from ts_route_map.plans where route_id=p_route));
end;
$$;
create or replace function ts_route_map.save_plan(p_route uuid,p_plan jsonb)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not ts_route_map.is_org() or not ts_route_map.can_view(p_route) then
    return jsonb_build_object('ok',false,'error','Solo un organizador puede publicar la ruta.');
  end if;
  if p_plan is null or jsonb_typeof(p_plan)<>'object' or octet_length(p_plan::text)>1000000
     or coalesce(p_plan->>'source','') not in ('manual','carretera','gpx')
     or not ts_route_map.valid_coords(p_plan->'points',2,10000)
     or not ts_route_map.valid_coords(p_plan->'anchors',0,50) then
    return jsonb_build_object('ok',false,'error','Trazado no válido.');
  end if;
  insert into ts_route_map.plans(route_id,plan,updated_at)
  values(p_route,jsonb_build_object('points',p_plan->'points','anchors',p_plan->'anchors','source',p_plan->>'source'),now())
  on conflict(route_id) do update set plan=excluded.plan,updated_at=now();
  return jsonb_build_object('ok',true);
end;
$$;

create or replace function ts_route_map.ping(p_route uuid,p_lat double precision,p_lng double precision,p_accuracy double precision)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_convoy text; v_uid uuid:=auth.uid();
begin
  if v_uid is null or not ts_route_map.active_day(p_route) then
    return jsonb_build_object('ok',false,'error','La ubicación solo se comparte el día de la actividad.');
  end if;
  select s.convoy into v_convoy from public.route_signups s
    where s.route_id=p_route and s.user_id=v_uid and s.is_leader and s.convoy is not null;
  if v_convoy is null then return jsonb_build_object('ok',false,'error','No eres el líder asignado a este convoy.'); end if;
  if p_lat is null or p_lng is null or p_accuracy is null
     or not(p_lat between -90 and 90 and p_lng between -180 and 180 and p_accuracy between 0 and 250) then
    return jsonb_build_object('ok',false,'error','Posición GPS inválida o imprecisa.');
  end if;
  -- No historial: conservar solo la última posición reciente de cada convoy.
  delete from ts_route_map.positions where updated_at<now()-interval '45 seconds';
  delete from ts_route_map.positions where route_id=p_route and leader_id=v_uid and convoy<>v_convoy;
  insert into ts_route_map.positions as x(route_id,convoy,leader_id,lat,lng,accuracy,updated_at)
  values(p_route,v_convoy,v_uid,p_lat,p_lng,p_accuracy,now())
  on conflict(route_id,convoy) do update
    set leader_id=excluded.leader_id,lat=excluded.lat,lng=excluded.lng,accuracy=excluded.accuracy,updated_at=now()
    where x.updated_at<now()-interval '3 seconds' or x.leader_id<>v_uid;
  return jsonb_build_object('ok',true);
end;
$$;

create or replace function ts_route_map.stop(p_route uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then return jsonb_build_object('ok',false,'error','Inicia sesión.'); end if;
  delete from ts_route_map.positions where route_id=p_route and leader_id=auth.uid();
  return jsonb_build_object('ok',true);
end;
$$;
create or replace function ts_route_map.live(p_route uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
begin
  if not ts_route_map.can_view(p_route) or not ts_route_map.active_day(p_route) then
    return jsonb_build_object('ok',false,'error','Ubicaciones no disponibles.');
  end if;
  delete from ts_route_map.positions where updated_at<now()-interval '45 seconds';
  return jsonb_build_object('ok',true,'positions',coalesce((
    select jsonb_agg(jsonb_build_object('convoy',p.convoy,'lat',p.lat,'lng',p.lng,
      'accuracy',p.accuracy,'updated_at',p.updated_at) order by p.convoy::int)
    from ts_route_map.positions p
    where p.route_id=p_route and p.updated_at>=now()-interval '45 seconds'
      and exists (select 1 from public.route_signups s where s.route_id=p.route_id
        and s.user_id=p.leader_id and s.convoy=p.convoy and s.is_leader)
  ),'[]'::jsonb));
end;
$$;

-- Revoke default execution access; only scoped entry points callable.
revoke execute on all functions in schema ts_route_map from public, anon, authenticated;
grant execute on function ts_route_map.get_plan(uuid),ts_route_map.save_plan(uuid,jsonb),
  ts_route_map.ping(uuid,double precision,double precision,double precision),ts_route_map.stop(uuid),ts_route_map.live(uuid)
  to authenticated;

-- Public RPCs intentionally use SECURITY INVOKER. Internal privileged functions
-- live outside the exposed schema and perform the authorization checks above.
create or replace function public.ts_map_get(p_route uuid) returns jsonb
language sql stable security invoker set search_path='' as $$ select ts_route_map.get_plan(p_route); $$;
create or replace function public.ts_map_save(p_route uuid,p_plan jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select ts_route_map.save_plan(p_route,p_plan); $$;
create or replace function public.ts_map_ping(p_route uuid,p_lat double precision,p_lng double precision,p_accuracy double precision) returns jsonb
language sql security invoker set search_path='' as $$ select ts_route_map.ping(p_route,p_lat,p_lng,p_accuracy); $$;
create or replace function public.ts_map_stop(p_route uuid) returns jsonb
language sql security invoker set search_path='' as $$ select ts_route_map.stop(p_route); $$;
create or replace function public.ts_map_live(p_route uuid) returns jsonb
language sql security invoker set search_path='' as $$ select ts_route_map.live(p_route); $$;
revoke execute on function public.ts_map_get(uuid),public.ts_map_save(uuid,jsonb),
  public.ts_map_ping(uuid,double precision,double precision,double precision),public.ts_map_stop(uuid),public.ts_map_live(uuid)
  from public,anon,authenticated;
grant execute on function public.ts_map_get(uuid),public.ts_map_save(uuid,jsonb),
  public.ts_map_ping(uuid,double precision,double precision,double precision),public.ts_map_stop(uuid),public.ts_map_live(uuid)
  to authenticated;

-- If pg_cron is already installed, remove expired positions even when no one
-- has the map open. No extension or production scheduler is enabled implicitly.
do $$
begin
  if exists (select 1 from pg_extension where extname='pg_cron') then
    perform cron.schedule('ts-route-map-expiry','* * * * *',
      'delete from ts_route_map.positions where updated_at < now() - interval ''45 seconds''');
  end if;
end;
$$;
notify pgrst,'reload schema';
commit;
