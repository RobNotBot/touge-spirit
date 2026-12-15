alter table public.ts_tables add column unit_prices jsonb, add column pay_phone text, add column menu_prices jsonb not null default '{}', add column suggested jsonb not null default '{}';
create table public.ts_dues(
 room text, pilot uuid, ref text not null unique, cents bigint not null check(cents>=0),
 status text not null default 'pending', method text, receipt bytea, fingerprint bytea,
 flags text, updated timestamptz not null default now(), version int not null default 0,
 primary key(room,pilot),foreign key(room,pilot) references public.ts_seats(room,pilot) on delete cascade
);
alter table public.ts_dues enable row level security;
revoke all on public.ts_dues from public,anon,authenticated;
create extension if not exists pg_cron;
select cron.schedule('ts-receipt-expiry','5 * * * *',$job$
 update public.ts_dues set receipt=null,flags=null,status='pending',version=version+1
 where receipt is not null and updated < now()-interval '7 days';
$job$);
CREATE OR REPLACE FUNCTION public.ts_mesa(op text, code_in text DEFAULT ''::text, payload jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 u uuid:=auth.uid(); c text:=upper(trim(code_in)); t public.ts_tables;
 due public.ts_dues; photo bytea;
 bar text; remembered jsonb; dishes text[];
 allowed boolean; n int; a int; b int; item text; cleaned jsonb:='{}'; qty int;
begin
 if u is null or not exists(select 1 from public.profiles where id=u) then
   return jsonb_build_object('error','Inicia sesión con tu perfil.','ok',false);
 end if;
 allowed:=coalesce(public.is_admin(),false) or exists(
   select 1 from public.route_signups rs join public.routes r on r.id=rs.route_id
   where rs.user_id=u and rs.is_leader and r.date=(now() at time zone 'Europe/Madrid')::date);
 if op='list' then
   return jsonb_build_object('ok',true,'allowed',allowed,'tables',(
     select coalesce(jsonb_agg(jsonb_build_object('code',m.code,'label',m.label,'opened',m.opened,'closed',m.closed,
       'billing',m.unit_prices is not null,'manager',p.alias,'joined',exists(select 1 from public.ts_seats where room=m.code and pilot=u),
       'total',(select count(*) from public.ts_seats where room=m.code)) order by m.opened desc),'[]')
       from public.ts_tables m join public.profiles p on p.id=m.host));
 end if;
 if op='create' then
   if not allowed or coalesce(length(trim(payload->>'label')),0) not between 1 and 50 then
     return jsonb_build_object('ok',false,'error','Necesitas permiso y un nombre de mesa.');
   end if;
   if (select count(*) from public.ts_tables where host=u and closed is null)>=3 then
     return jsonb_build_object('error','Ya tienes tres mesas abiertas.','ok',false);
   end if;
   c:=upper(left(replace(gen_random_uuid()::text,'-',''),10));
   bar:=regexp_replace(trim(payload->>'label'),'[[:space:]]+',' ','g');
   select coalesce(jsonb_object_agg(dish,price) filter(where price is not null),'{}'),coalesce(array_agg(dish order by dish),'{}')
     into remembered,dishes from (
       select distinct on (lower(z.dish)) z.dish,coalesce(m.unit_prices->z.dish,m.menu_prices->z.dish) price
       from public.ts_tables m cross join lateral (
         select unnest(m.menu) dish union select jsonb_object_keys(m.unit_prices)
       ) z where lower(regexp_replace(trim(m.label),'[[:space:]]+',' ','g'))=lower(bar)
       order by lower(z.dish), (coalesce(m.unit_prices->z.dish,m.menu_prices->z.dish) is not null) desc nulls last,m.closed desc nulls first,m.opened desc
     ) saved;
   insert into public.ts_tables(code,host,label,menu,suggested) values(c,u,bar,dishes,remembered);
 end if;
 select * into t from public.ts_tables where code=c  for update;
 if not found or (t.closed is not null and op is distinct from 'read') then return jsonb_build_object('ok',false,'error','Mesa cerrada o código incorrecto.'); end if;
 if t.unit_prices is not null and op in ('join','order','swap','menu','sent') then return jsonb_build_object('ok',false,'error','Mesa en cobro.'); end if;
 select count(*) into n from public.ts_seats where room=c;
 if op in ('join','create') and not exists(select 1 from public.ts_seats where room=c and pilot=u) then
   if n>=40 then return jsonb_build_object('ok',false,'error','Mesa completa.'); end if;
   insert into public.ts_seats values(c,u,n+1);
 end if;
 if not exists(select 1 from public.ts_seats where room=c and pilot=u) then
   return jsonb_build_object('ok',false,'error','Únete con el código de la mesa.');
 end if;
 if op in ('menu','sent','close') and t.host<>u then
   return jsonb_build_object('ok',false,'error','Solo para el responsable.');
 end if;
 if op in ('bill','confirm','reject','proof','reopen') and t.host<>u then
   return jsonb_build_object('ok',false,'error','Solo el responsable puede hacerlo.');
 end if;
 if op='bill' then
   if t.unit_prices is not null or exists(select from public.ts_orders where room=c and not sent)
     or not exists(select from public.ts_orders where room=c) or jsonb_typeof(payload->'prices') is distinct from 'object'
     or coalesce(payload->>'phone','') !~ '^([67][0-9]{8})?$'
     or exists(select from public.ts_orders o cross join lateral jsonb_object_keys(o.items) k where o.room=c and coalesce(payload->'prices'->>k,'') !~ '^(0|[1-9][0-9]{0,5})$')
     or (select count(*) from public.ts_orders where room=c) is distinct from (payload->>'count')::int then
     return jsonb_build_object('ok',false,'error','Revisa precios, teléfono y pedidos pendientes. Actualiza la mesa antes de cobrar.');
   end if;
   update public.ts_tables set unit_prices=payload->'prices',pay_phone=nullif(payload->>'phone','') where code=c returning * into t;
   insert into public.ts_dues(room,pilot,ref,cents,status)
    select c,o.pilot,'TS-'||upper(left(replace(gen_random_uuid()::text,'-',''),10)),
      sum(x.value::bigint*(t.unit_prices->>x.key)::int),case when o.pilot=t.host then 'own' when sum(x.value::bigint*(t.unit_prices->>x.key)::int)=0 then 'paid' else 'pending' end
    from public.ts_orders o cross join lateral jsonb_each_text(o.items) x where o.room=c group by o.pilot;
 elsif op='reopen' then
   if exists(select from public.ts_dues where room=c and (version>0 or (status='paid' and cents>0))) then
      return jsonb_build_object('ok',false,'error','Ya se han registrado pagos.');
   end if;
   delete from public.ts_dues where room=c;
   update public.ts_tables set unit_prices=null,pay_phone=null where code=c returning * into t;
 elsif op in ('proof','confirm','reject','submit') then
   select * into due from public.ts_dues where room=c and ref=payload->>'ref' and (op<>'submit' or pilot=u);
   if not found or due.status in ('own','paid') or due.version is distinct from (payload->>'version')::int then
     return jsonb_build_object('ok',false,'error','El pago ha cambiado. Actualiza la mesa.');
   end if;
   if op='proof' then
     return jsonb_build_object('ok',true,'image',replace(encode(due.receipt,'base64'),chr(10),''));
   elsif op='submit' then
     if due.status<>'pending' or coalesce(payload->>'method','') not in ('bizum','cash') then
       return jsonb_build_object('ok',false,'error','Pago en revisión.');
     end if;
     if payload->>'method'='bizum' then
       if t.pay_phone is null or coalesce(length(payload->>'image'),0) not between 100 and 1100000 then
         return jsonb_build_object('ok',false,'error','Falta el justificante o es demasiado grande.');
       end if;
       photo:=decode(payload->>'image','base64');
       if left(encode(photo,'hex'),6)<>'ffd8ff' then return jsonb_build_object('ok',false,'error','Imagen inválida.'); end if;
       if exists(select from public.ts_dues where room=c and pilot<>u and fingerprint=sha256(photo)) then
          return jsonb_build_object('ok',false,'error','Este justificante ya figura en la mesa.');
       end if;
     end if;
     update public.ts_dues set method=payload->>'method',receipt=photo,fingerprint=sha256(photo),
       flags=left(payload->>'flags',130),status='review',version=version+1,updated=now() where room=c and pilot=u;
   else
     if op='reject' and due.status<>'review' then return jsonb_build_object('ok',false,'error','Pago no presentado.'); end if;
     update public.ts_dues set status=case when op='confirm' then 'paid' else 'pending' end,
       method=case when op='reject' then null else coalesce(method,'cash') end,
       receipt=null,flags=null,fingerprint=case when op='confirm' then fingerprint end,
       version=version+1,updated=now() where room=c and ref=due.ref;
   end if;
 end if;
 if op='close' and exists(select from public.ts_dues where room=c and status in ('pending','review')) then
    return jsonb_build_object('ok',false,'error','Aún quedan pagos pendientes.');
 end if;
 if op='close' then
   update public.ts_tables set closed=now(),pay_phone=null where code=c;
   return jsonb_build_object('ok',true);
 elsif op='swap' then
   a:=(payload->>'a')::int; b:=(payload->>'b')::int;
   if a between 1 and n and b between 1 and n and (t.host=u or exists(select 1 from public.ts_seats where room=c and pilot=u and pos in(a,b))) then
     update public.ts_seats set pos=case when pos=a then b else a end where room=c and pos in(a,b);
   else return jsonb_build_object('ok',false,'error','Elige tu sitio y el de otro miembro.'); end if;
 elsif op='menu' then
   item:=trim(payload->>'name');
   if length(item) between 1 and 60 and cardinality(t.menu)<60 and not (item=any(t.menu)) then
     update public.ts_tables set menu=array_append(menu,item), menu_prices=case when (payload->>'price') ~ '^[0-9]{1,6}$' then t.menu_prices||jsonb_build_object(item,(payload->>'price')::int) else t.menu_prices end where code=c returning * into t;
   else return jsonb_build_object('ok',false,'error','Opción repetida o carta completa.'); end if;
 elsif op='order' then
   if jsonb_typeof(payload->'items') is distinct from 'object' or length(payload::text)>4000 then
     return jsonb_build_object('ok',false,'error','Pedido inválido.');
   end if;
   for item,qty in select key,value::int from jsonb_each_text(payload->'items') loop
     if length(trim(item)) not between 1 and 60 or qty is null or qty not between 1 and 30 then
       return jsonb_build_object('ok',false,'error','Revisa las cantidades.');
     end if;
     if lower(regexp_replace(item,'[[:space:]-]','','g')) ~ '^(coca)?cola(zero|cero|0)$' then item:='Coca-Cola Zero'; end if;
     cleaned:=cleaned||jsonb_build_object(item,coalesce((cleaned->>item)::int,0)+qty);
   end loop;
   if cleaned='{}' or (select count(*) from public.ts_orders where room=c and pilot=u)>=60 then
     return jsonb_build_object('ok',false,'error','Pedido vacío o límite alcanzado.');
   end if;
   insert into public.ts_orders(room,pilot,ticket,items) values(c,u,(payload->>'ticket')::uuid,cleaned) on conflict(room,pilot,ticket) do nothing;
 elsif op='sent' then
   update public.ts_orders set sent=true where room=c and (payload->'tickets') ? ticket::text;
 end if;
 return jsonb_build_object('ok',true,'code',c,'label',t.label,'closed',t.closed,'host',u=t.host,'menu',t.menu,
   'phone',case when t.closed is null and (u=t.host or exists(select from public.ts_dues where room=c and pilot=u and status in ('pending','review'))) then t.pay_phone end,
   'prices',t.unit_prices,'suggested',t.suggested,
   'dues',(select coalesce(jsonb_agg(jsonb_build_object('ref',d.ref,'pos',s.pos,'cents',d.cents,'method',d.method,'status',d.status,'version',d.version,'flags',d.flags) order by s.pos),'[]') from public.ts_dues d join public.ts_seats s using(room,pilot) where d.room=c and (d.pilot=u or t.host=u)),
   'people',(select jsonb_agg(jsonb_build_object('pos',s.pos,'name',p.alias,'me',s.pilot=u,'owner',s.pilot=t.host) order by s.pos)
     from public.ts_seats s join public.profiles p on p.id=s.pilot where s.room=c),
   'orders',(select coalesce(jsonb_agg(jsonb_build_object('pos',s.pos,'ticket',o.ticket,'items',o.items,'sent',o.sent,'at',o.created) order by o.created),'[]')
     from public.ts_orders o join public.ts_seats s using(room,pilot) where o.room=c and
     (t.host=u or o.pilot=u or (t.closed is null and o.created=(select max(z.created) from public.ts_orders z where z.room=c and z.pilot=o.pilot)))));
end $function$
;