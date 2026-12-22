-- Rank rewards are exclusive. A grant is an entitlement; appearance activates only on opening.
-- Existing rank owners keep their benefits. Future rank changes create an inbox reward.
create table if not exists private.support_rank_rewards (
 user_id uuid primary key references public.profiles(id) on delete cascade,
 tier text not null check (tier in ('SUPPORTER','BOOSTER','BEATER')),
 claimed_at timestamptz,
 enabled boolean not null default true,
 created_at timestamptz not null default now()
);
alter table private.support_rank_rewards enable row level security;
revoke all on private.support_rank_rewards from public, anon, authenticated;
insert into private.support_rank_rewards(user_id,tier,claimed_at)
select id,public.supporter_rank(id),now() from public.profiles where public.supporter_rank(id) is not null
on conflict(user_id) do nothing;

create or replace function private.sync_support_rank_reward(p_user uuid, p_force boolean default false)
returns void language plpgsql security definer set search_path='' as $$
declare current_tier text; old_tier text; old_claim timestamptz;
begin
 if p_user is null then return; end if;
 perform 1 from public.profiles where id=p_user for update;
 if not found then return; end if;
 current_tier:=public.supporter_rank(p_user);
 select tier,claimed_at into old_tier,old_claim from private.support_rank_rewards where user_id=p_user;
 if current_tier is null then
   delete from private.support_rank_rewards where user_id=p_user;
 elsif current_tier is distinct from old_tier or (p_force and old_claim is not null) then
   insert into private.support_rank_rewards(user_id,tier,claimed_at,enabled,created_at)
   values(p_user,current_tier,null,true,now())
   on conflict(user_id) do update set tier=excluded.tier,claimed_at=null,enabled=true,created_at=now();
   perform public.notify(p_user,'¡Nuevo rango desbloqueado! Toca para abrir tu caja de '||current_tier||'.','#support-rank');
 end if;
end $$;
revoke all on function private.sync_support_rank_reward(uuid,boolean) from public,anon,authenticated;

create or replace function private.support_rank_reward_changed()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='DELETE' then perform private.sync_support_rank_reward(old.user_id); return old; end if;
 if tg_op='UPDATE' and old.user_id is distinct from new.user_id then perform private.sync_support_rank_reward(old.user_id); end if;
 perform private.sync_support_rank_reward(new.user_id); return new;
end $$;
revoke all on function private.support_rank_reward_changed() from public,anon,authenticated;
create trigger support_rank_reward_contribution after insert or update or delete on public.contributions
for each row execute function private.support_rank_reward_changed();
create trigger support_rank_reward_grant after insert or update or delete on private.support_grants
for each row execute function private.support_rank_reward_changed();

create or replace function private.support_rank_style(p_user uuid) returns text
language sql stable security definer set search_path='' as $$
 select tier from private.support_rank_rewards where user_id=p_user
 and claimed_at is not null and enabled and tier=public.supporter_rank(p_user);
$$;
revoke all on function private.support_rank_style(uuid) from public,anon,authenticated;
create or replace function private.support_rank_pending(p_user uuid) returns text
language sql stable security definer set search_path='' as $$
 select tier from private.support_rank_rewards where user_id=p_user
 and claimed_at is null and tier=public.supporter_rank(p_user);
$$;
revoke all on function private.support_rank_pending(uuid) from public,anon,authenticated;

create or replace function public.claim_support_rank() returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); r text;
begin
 if u is null then return jsonb_build_object('ok',false,'error','Inicia sesión.'); end if;
 perform 1 from public.profiles where id=u for update;
 update private.support_rank_rewards set claimed_at=now(),enabled=true
 where user_id=u and claimed_at is null and tier=public.supporter_rank(u) returning tier into r;
 if r is null then return jsonb_build_object('ok',false,'error','No tienes una caja pendiente.'); end if;
 update public.notifications set read_at=coalesce(read_at,now()) where user_id=u and link='#support-rank';
 return jsonb_build_object('ok',true,'rank',r);
end $$;
revoke all on function public.claim_support_rank() from public,anon;
grant execute on function public.claim_support_rank() to authenticated;

create or replace function public.set_support_rank_style(p_enabled boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or p_enabled is null then return jsonb_build_object('ok',false,'error','Inicia sesión.'); end if;
 update private.support_rank_rewards set enabled=p_enabled
 where user_id=auth.uid() and claimed_at is not null and tier=public.supporter_rank(auth.uid());
 if not found then return jsonb_build_object('ok',false,'error','Primero abre tu caja de rango.'); end if;
 return jsonb_build_object('ok',true);
end $$;
revoke all on function public.set_support_rank_style(boolean) from public,anon;
grant execute on function public.set_support_rank_style(boolean) to authenticated;

-- The existing rank administrator RPC is preserved; its grant now triggers the inbox gift.
-- Frames used by public cards, route attendees, ranking and profiles are derived from the
-- active server entitlement, never from client metadata. Normal season cosmetics remain intact.
create or replace function public.member_frame(p_user uuid) returns text
language sql stable security definer set search_path='' as $$
 select coalesce('rank:'||private.support_rank_style(p_user),
 (select p.frame from public.profiles p where p.id=p_user and p.frame is not null
 and exists (select 1 from json_array_elements(public.member_inventory(p_user)->'frames') f where f->>'key'=p.frame)));
$$;

-- Extend the current profile RPC without replacing unrelated live features.
do $$
declare d text; revised text;
begin
 d:=pg_get_functiondef('public.my_profile()'::regprocedure);
 revised:=replace(d,'''rank'', public.supporter_rank(v_user),','''rank'', public.supporter_rank(v_user), ''pending'', private.support_rank_pending(v_user), ''style'', private.support_rank_style(v_user),');
 if revised=d then raise exception 'Unexpected my_profile definition'; end if;
 execute revised;
 d:=pg_get_functiondef('public.ts_member_profile(text)'::regprocedure);
 revised:=replace(d,'where array_position(array[''SUPPORTER'',''BOOSTER'',''BEATER''],meta->''ts_looks''->>k)', 'where array_position(array[''SUPPORTER'',''BOOSTER'',''BEATER''],meta->''ts_looks''->>k)');
 revised:=replace(revised,'<= array_position(array[''SUPPORTER'',''BOOSTER'',''BEATER''],public.supporter_rank(target.id))','= array_position(array[''SUPPORTER'',''BOOSTER'',''BEATER''],private.support_rank_style(target.id))');
 if revised=d then raise exception 'Unexpected public profile definition'; end if;
 execute revised;
end $$;
