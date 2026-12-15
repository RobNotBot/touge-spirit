begin;
create table if not exists public.ts_tables (
 code text primary key, host uuid not null references public.profiles(id) on delete cascade,
 opened timestamptz not null default now(), closed timestamptz, label text not null,
 menu text[] not null default '{}'
);
create table if not exists public.ts_seats (
 room text references public.ts_tables(code) on delete cascade,
 pilot uuid references public.profiles(id) on delete cascade,
 pos int not null, primary key(room,pilot), unique(room,pos) deferrable initially deferred
);
create table if not exists public.ts_orders (
 room text, pilot uuid, ticket uuid, created timestamptz default clock_timestamp(),
 items jsonb not null, sent boolean not null default false,
 primary key(room,pilot,ticket), foreign key(room,pilot) references public.ts_seats(room,pilot) on delete cascade
);
alter table public.ts_tables enable row level security;
alter table public.ts_seats enable row level security;
alter table public.ts_orders enable row level security;
revoke all on public.ts_tables,public.ts_seats,public.ts_orders from public,anon,authenticated;

create or replace function public.ts_mesa(op text,code_in text default '',payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 u uuid:=auth.uid(); c text:=upper(trim(code_in)); t public.ts_tables;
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
       'manager',p.alias,'joined',exists(select 1 from public.ts_seats where room=m.code and pilot=u),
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
   insert into public.ts_tables(code,host,label) values(c,u,trim(payload->>'label'));
 end if;
 select * into t from public.ts_tables where code=c  for update;
 if not found or (t.closed is not null and op is distinct from 'read') then return jsonb_build_object('ok',false,'error','Mesa cerrada o código incorrecto.'); end if;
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
 if op='close' then
   update public.ts_tables set closed=now() where code=c;
   return jsonb_build_object('ok',true);
 elsif op='swap' then
   a:=(payload->>'a')::int; b:=(payload->>'b')::int;
   if a between 1 and n and b between 1 and n and (t.host=u or exists(select 1 from public.ts_seats where room=c and pilot=u and pos in(a,b))) then
     update public.ts_seats set pos=case when pos=a then b else a end where room=c and pos in(a,b);
   else return jsonb_build_object('ok',false,'error','Elige tu sitio y el de otro miembro.'); end if;
 elsif op='menu' then
   item:=trim(payload->>'name');
   if length(item) between 1 and 60 and cardinality(t.menu)<60 and not (item=any(t.menu)) then
     update public.ts_tables set menu=array_append(menu,item) where code=c returning * into t;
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
   'people',(select jsonb_agg(jsonb_build_object('pos',s.pos,'name',p.alias,'me',s.pilot=u,'owner',s.pilot=t.host) order by s.pos)
     from public.ts_seats s join public.profiles p on p.id=s.pilot where s.room=c),
   'orders',(select coalesce(jsonb_agg(jsonb_build_object('pos',s.pos,'ticket',o.ticket,'items',o.items,'sent',o.sent,'at',o.created) order by o.created),'[]')
     from public.ts_orders o join public.ts_seats s using(room,pilot) where o.room=c and
     (t.host=u or o.pilot=u or (t.closed is null and o.created=(select max(z.created) from public.ts_orders z where z.room=c and z.pilot=o.pilot)))));
end $$;
revoke all on function public.ts_mesa(text,text,jsonb) from public,anon;
grant execute on function public.ts_mesa(text,text,jsonb) to authenticated;
commit;
