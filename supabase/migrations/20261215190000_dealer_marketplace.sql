create table public.ts_dealer(
 id uuid primary key default gen_random_uuid(),
 seller uuid not null references public.profiles(id) on delete cascade,
 car jsonb not null, state text not null default 'active' check(state in ('active','sold','hidden')),
 created timestamptz not null default now(), updated timestamptz not null default now()
);
create index ts_dealer_seller on public.ts_dealer(seller);
create index ts_dealer_active on public.ts_dealer(created desc) where state='active';
alter table public.ts_dealer enable row level security;
revoke all on public.ts_dealer from public,anon,authenticated;

create function public.ts_dealer_api(op text,p jsonb default '{}') returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare
 u uuid:=auth.uid(); target uuid; v jsonb:=p->'car'; f text; own boolean;
begin

 if op='list' then
   return jsonb_build_object('ok',true,'ads',(
     select coalesce(jsonb_agg(d.car||jsonb_build_object('id',d.id,'mine',coalesce(d.seller=u,false),
       'alias',pr.alias,'state',d.state,'created',d.created) order by d.created desc),'[]'::jsonb)
     from public.ts_dealer d join public.profiles pr on pr.id=d.seller
     where d.state='active' or d.seller=u));
 end if;
 if u is null or not exists(select from public.profiles where id=u) then
   return jsonb_build_object('ok',false,'error','Inicia sesión para publicar.');
 end if;
 target:=(p->>'id')::uuid;
 if target is not null then
   select seller=u into own from public.ts_dealer where id=target for update;
   if not found or not coalesce(own,false) then
     return jsonb_build_object('ok',false,'error','No puedes cambiar este anuncio.');
   end if;
 end if;
 if op in ('sold','hidden','active') and target is not null then
   update public.ts_dealer set state=op,updated=now() where id=target;
 elsif op='save' then
   if jsonb_typeof(v) is distinct from 'object' or length(v::text)>9000 then
     return jsonb_build_object('ok',false,'error','Revisa los datos del vehículo.');
   end if;
   foreach f in array array['brand','model','city','fuel','gear','contact','kind'] loop
     if jsonb_typeof(v->f) is distinct from 'string' or coalesce(length(trim(v->>f)),0) not between 1 and 65 then
       return jsonb_build_object('ok',false,'error','Faltan datos del anuncio.');
     end if;
   end loop;
   if coalesce(v->>'category','') not in ('Vehículos','Piezas') or (v->>'kind') not in ('Particular','Profesional')
     or coalesce(v->>'contact','') !~ '^([+][0-9]{8,15}|[67][0-9]{8}|@[A-Za-z0-9_.]{1,30})$'
     or coalesce(v->>'price','') !~ '^[1-9][0-9]{0,7}$'
     or ((v->>'category')='Vehículos' and (coalesce(v->>'km','') !~ '^[0-9]{1,7}$'
     or coalesce(v->>'year','') !~ '^[0-9]{4}$'
     or (v->>'year')::int not between 1886 and extract(year from now())+1
     or coalesce(v->>'power','') !~ '^([1-9][0-9]{0,3})?$'
     
     ))
     or ((v->>'category')='Piezas' and (v->>'gear') not in ('Nueva','Usada','Reacondicionada'))
     or jsonb_typeof(v->'description') <> 'string' or jsonb_typeof(v->'business') <> 'string' or length(v->>'description')>2000 or length(v->>'business')>70 then
     return jsonb_build_object('ok',false,'error','Revisa precio, año, kilómetros y contacto.');
   end if;
   if jsonb_typeof(v->'photos') is distinct from 'array' or jsonb_array_length(v->'photos') not between 1 and 8 then
     return jsonb_build_object('ok',false,'error','Añade de 1 a 8 fotos.');
   end if;
   for f in select jsonb_array_elements_text(v->'photos') loop
     if f is null or f !~ ('^u/'||u::text||'/[0-9a-f-]{36}$') or not exists(
       select from storage.objects where bucket_id='garage' and name=substr(f,3)||'-1400.webp') then
       return jsonb_build_object('ok',false,'error','No se ha podido validar la foto.');
     end if;
   end loop;
   select jsonb_object_agg(key,value) into v from jsonb_each(v) where key in
    ('category','brand','model','city','year','fuel','gear','power','price','km','description','contact','kind','business','photos');
   if target is null then
     insert into public.ts_dealer(seller,car) values(u,v) returning id into target;
   else
     update public.ts_dealer set car=v,updated=now() where id=target;
   end if;
 else return jsonb_build_object('ok',false,'error','Operación desconocida.'); end if;
 return jsonb_build_object('ok',true,'id',target);
end $fn$;
revoke all on function public.ts_dealer_api(text,jsonb) from public;
grant execute on function public.ts_dealer_api(text,jsonb) to authenticated,anon;