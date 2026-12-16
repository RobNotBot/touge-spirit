-- El arcade casual nunca concede puntos del pase ni recompensas económicas.
create table if not exists public.arcade_garages (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  cards text[] not null,
  runs integer not null default 0,
  coins integer not null default 0 check(coins>=0),
  daily date,
  owned text[] not null default '{}',
  gear jsonb not null default '{"skin":"","sleeve":"","die":""}',
  xp jsonb not null default '{}'
);
create table if not exists public.arcade_finishes (
  owner_id uuid references public.arcade_garages(owner_id) on delete cascade,
  match_id uuid not null,
  primary key (owner_id, match_id)
);
alter table public.arcade_garages enable row level security;
alter table public.arcade_finishes enable row level security;
revoke all on public.arcade_garages, public.arcade_finishes from public, anon, authenticated;

-- Importa el álbum anterior al crear la cuenta de juego. Cada final se procesa una sola vez.
create or replace function public.arcade_progress(p_owner uuid, p_seed text[], p_match uuid default null,
  p_played text[] default '{}', p_prize text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  garage public.arcade_garages;
  vehicle text;
  day_utc date := (now() at time zone 'UTC')::date;
  unlock text;
begin
  if uid is null or uid is distinct from p_owner then raise exception 'Sesión incorrecta'; end if;
  if p_seed is null or cardinality(p_seed) not between 7 and 2000
    or p_played is null or cardinality(p_played)>5
    or exists (select 1 from unnest(p_seed || p_played || array_remove(array[p_prize],null)) as t(id)
      where id is null or length(id) not between 1 and 150)
  then raise exception 'Álbum incorrecto'; end if;
  insert into public.arcade_garages(owner_id,cards)
    values (uid,array(select distinct id from unnest(p_seed) as t(id)))
    on conflict do nothing;
  select * into garage from public.arcade_garages where owner_id=uid for update;
  if p_match is not null then
    if (select count(distinct id) from unnest(p_played) t(id))<>5 then raise exception 'Duelo incompleto'; end if;
    insert into public.arcade_finishes values(uid,p_match) on conflict do nothing;
    if found then
      foreach vehicle in array p_played loop
        if not (vehicle=any(garage.cards)) and not exists(
          select 1 from public.user_cars c where c.user_id=uid and c.published is not null and not c.is_hidden
          and coalesce(c.claim_car_id,'u-'||left(c.id::text,8))=vehicle
        ) then raise exception 'Coche no disponible'; end if;
        garage.xp := jsonb_set(garage.xp,array[vehicle],to_jsonb(least(15,coalesce((garage.xp->>vehicle)::int,0)+1)));
      end loop;
      if p_prize is not null and not (p_prize=any(garage.cards)) and cardinality(garage.cards)<2000 then
        garage.cards:=array_prepend(p_prize,garage.cards);
      end if;
      garage.runs:=garage.runs+1;
      garage.coins:=garage.coins+25+case when garage.daily is distinct from day_utc then 25 else 0 end;
      garage.daily:=day_utc;
      unlock:=case garage.runs when 1 then 'ice' when 3 then 'wave' when 5 then 'jade' when 8 then 'sun' when 12 then 'prism' end;
      if unlock is not null then garage.owned:=array_append(garage.owned,unlock); end if;
      update public.arcade_garages set xp=garage.xp,cards=garage.cards,runs=garage.runs,coins=garage.coins,
        daily=day_utc,owned=garage.owned where owner_id=uid;
    end if;
  end if;
  return jsonb_build_object('ok',true,'ids',garage.cards,'xp',garage.xp,'wallet',to_jsonb(garage)-'xp'-'owner_id'-'cards');
end $$;
revoke execute on function public.arcade_progress(uuid,text[],uuid,text[],text) from public, anon;
grant execute on function public.arcade_progress(uuid,text[],uuid,text[],text) to authenticated;

-- Precios y objetos válidos definidos por el servidor. Equipar de nuevo nunca cobra dos veces.
create or replace function public.arcade_wear(p_owner uuid,p_item text,p_equip boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid:=auth.uid();
  garage public.arcade_garages;
  category text;
  cost integer;
begin
  if uid is null or uid is distinct from p_owner then raise exception 'Sesión incorrecta'; end if;
  select slot,price into category,cost from (values
    ('ice','skin',0),('wave','sleeve',0),('jade','die',0),('sun','sleeve',0),('prism','skin',0),
    ('ember','skin',100),('check','sleeve',75),('gold','die',125)
  ) catalog(item,slot,price) where item=p_item;
  if category is null or p_equip is null then raise exception 'Artículo desconocido'; end if;
  select * into strict garage from public.arcade_garages where owner_id=uid for update;
  if not (p_item=any(garage.owned)) then
    if not p_equip or cost=0 or cost>garage.coins then raise exception 'Artículo bloqueado'; end if;
    garage.coins:=garage.coins-cost;
    garage.owned:=array_append(garage.owned,p_item);
  end if;
  garage.gear:=jsonb_set(garage.gear,array[category],to_jsonb(case when p_equip then p_item else '' end));
  update public.arcade_garages set gear=garage.gear, owned=garage.owned, coins=garage.coins where owner_id=uid;
  return jsonb_build_object('ok',true,'wallet',to_jsonb(garage)-'xp'-'owner_id'-'cards');
end $$;
revoke execute on function public.arcade_wear(uuid,text,boolean) from public,anon;
grant execute on function public.arcade_wear(uuid,text,boolean) to authenticated;
