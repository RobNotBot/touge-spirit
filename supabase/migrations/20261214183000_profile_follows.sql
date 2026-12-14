begin;
create table if not exists public.profile_follows (
  follower uuid not null references public.profiles(id) on delete cascade,
  followed uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower, followed),
  check (follower <> followed)
);
create index if not exists profile_follows_followed_idx on public.profile_follows(followed,follower);
alter table public.profile_follows enable row level security;
revoke all on public.profile_follows from public, anon, authenticated;

-- Solo se devuelve la relación del usuario conectado con cada piloto visible.
create or replace function public.ts_people()
returns jsonb language plpgsql stable security definer set search_path = ''
as $
declare
  me uuid := auth.uid();
begin
  if me is null or not exists(select 1 from public.profiles where id=me and is_public) then
    return jsonb_build_object('ok',false,'error','Necesitas un perfil visible.');
  end if;
  return jsonb_build_object('ok',true,'people',coalesce((
    select jsonb_agg(jsonb_build_object(
      'alias',p.alias,'avatar',public.member_avatar(p.id),
      'following',a.followed is not null,'followsMe',b.follower is not null
    ) order by lower(p.alias))
    from public.profiles p
    left join public.profile_follows a on a.follower=me and a.followed=p.id
    left join public.profile_follows b on b.follower=p.id and b.followed=me
    where p.is_public and p.id<>me
  ),'[]'::jsonb));
end;
$;

create or replace function public.ts_follow(p_alias text,p_follow boolean)
returns jsonb language plpgsql security definer set search_path = ''
as $
declare
  me uuid := auth.uid();
  target_id uuid;
begin
  if me is null or p_follow is null then raise exception 'Solicitud no válida'; end if;
  select id into target_id from public.profiles where alias=p_alias and is_public and id<>me;
  if target_id is null then return jsonb_build_object('ok',false,'error','El piloto ya no está disponible.'); end if;
  if p_follow then
    if not exists(select 1 from public.profiles where id=me and is_public) then
      return jsonb_build_object('ok',false,'error','Para seguir a otros pilotos tienes que aparecer en el ranking.');
    end if;
    insert into public.profile_follows(follower,followed) values(me,target_id) on conflict do nothing;
  else
    delete from public.profile_follows where follower=me and followed=target_id;
  end if;
  return jsonb_build_object('ok',true);
end;
$;
revoke all on function public.ts_people() from public, anon;
revoke all on function public.ts_follow(text,boolean) from public, anon;
grant execute on function public.ts_people() to authenticated;
grant execute on function public.ts_follow(text,boolean) to authenticated;
notify pgrst, 'reload schema';
commit;
