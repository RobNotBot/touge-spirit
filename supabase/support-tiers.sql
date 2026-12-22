-- Non-cash recognition. A higher paid tier always takes precedence.
create table if not exists private.support_grants (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  tier text not null check (tier in ('SUPPORTER','BOOSTER','BEATER'))
);
alter table private.support_grants enable row level security;
revoke all on private.support_grants from public, anon, authenticated;

create or replace function public.supporter_rank(p_user uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when paid >= 40 or tier='BEATER' then 'BEATER'
              when paid >= 25 or tier='BOOSTER' then 'BOOSTER'
              when paid >= 15 or tier='SUPPORTER' then 'SUPPORTER' end
  from (select coalesce(sum(amount),0) as paid from public.contributions where user_id=p_user) c
  left join private.support_grants g on g.user_id=p_user;
$$;
revoke all on function public.supporter_rank(uuid) from public, anon, authenticated;

-- Only return whitelisted cosmetic choices within the member's real rank.
do $patch$
declare
  src text := pg_get_functiondef('public.ts_member_profile(text)'::regprocedure);
  anchor text := $a$'supporter',public.supporter_rank(target.id)$a$;
begin
  if position('ts_looks' in src)>0 then return; end if;
  if position(anchor in src)=0 then raise exception 'Unexpected member profile definition'; end if;
  execute replace(src,anchor,$b$'looks', (select jsonb_object_agg(k,meta->'ts_looks'->>k)
    from unnest(array['cover','ring','pin','name']) as keys(k)
    where array_position(array['SUPPORTER','BOOSTER','BEATER'],meta->'ts_looks'->>k)
       <= array_position(array['SUPPORTER','BOOSTER','BEATER'],public.supporter_rank(target.id))),
    $b$||anchor);
end $patch$;

create or replace function public.admin_set_support_tier(p_alias text,p_tier text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare member_id uuid;
begin
  if auth.uid() is null or public.is_admin() is not true then
    return jsonb_build_object('ok',false,'error','Solo para administradores.');
  end if;
  select id into member_id from public.profiles where alias=p_alias for update;
  if member_id is null then return jsonb_build_object('ok',false,'error','Miembro no encontrado.'); end if;
  if p_tier='AUTO' then
    delete from private.support_grants where user_id=member_id;
  elsif p_tier in ('SUPPORTER','BOOSTER','BEATER') then
    insert into private.support_grants(user_id,tier) values(member_id,p_tier)
    on conflict(user_id) do update set tier=excluded.tier;
  else
    return jsonb_build_object('ok',false,'error','Rango no válido.');
  end if;
  return jsonb_build_object('ok',true,'rank',public.supporter_rank(member_id));
end $$;
revoke all on function public.admin_set_support_tier(text,text) from public, anon, authenticated;
grant execute on function public.admin_set_support_tier(text,text) to authenticated;
