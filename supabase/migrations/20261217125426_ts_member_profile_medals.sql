-- Public community profile, with a whitelist of fields. Private metadata and
-- draft/hidden cars never leave the database. Only a signed-in club member may read.
create or replace function public.ts_member_profile(p_alias text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $profile$
declare
  target public.profiles;
  active_season int;
  xp int;
  inv jsonb;
  meta jsonb;
  garage jsonb;
  banner text;
  titles jsonb;
  main_title text;
  founder boolean;
  chosen text;
begin
  if auth.uid() is null or not exists(select 1 from public.profiles where id=auth.uid()) then
    return jsonb_build_object('ok',false,'error','Inicia sesión para ver los perfiles de la comunidad.');
  end if;
  select p.* into target from public.profiles p where p.is_public and p.alias=p_alias;
  if target.id is null then
    return jsonb_build_object('ok',false,'error','Perfil no disponible o privado.');
  end if;
  select s.id into active_season from public.seasons s where s.is_active limit 1;
  xp := coalesce(public.member_xp(target.id,active_season),0);
  inv := public.member_inventory(target.id)::jsonb;
  main_title := public.member_title(target.id);
  select u.raw_user_meta_data into meta from auth.users u where u.id=target.id;
  select coalesce(jsonb_agg(c.published || jsonb_build_object('uid',c.id,'owner',target.alias,'claim',c.claim_car_id,
       'joined',(c.first_approved_at at time zone 'Europe/Madrid')::date) order by c.first_approved_at desc),'[]'::jsonb)
    into garage from public.user_cars c where c.user_id=target.id and c.published is not null and not c.is_hidden;
  banner := meta->>'ts_banner';
  if banner like 'car:%' then
    if not exists(select 1 from jsonb_array_elements(garage) c cross join lateral jsonb_array_elements(coalesce(c->'photos','[]'::jsonb)) ph where 'car:'||(ph->>'src')=banner) then banner := null; end if;
  elsif banner not in ('night','sunset','jade','ice','neon','gold','luna-t1','navidad-t1') then
    banner := null;
  end if;
  if jsonb_typeof(meta->'ts_titles')='array' then
    select coalesce(jsonb_agg(item order by n),'[]'::jsonb) into titles
      from (select item,min(n) as n from jsonb_array_elements_text(meta->'ts_titles') with ordinality t(item,n)
       where n<=5 and (inv->'titles') ? item group by item order by min(n) limit 5) picked;
  else
    titles := case when main_title is not null and (inv->'titles') ? main_title then jsonb_build_array(main_title) else '[]'::jsonb end;
  end if;
  founder := coalesce(target.is_admin and lower(target.alias)='ghosty',false) or coalesce((inv->'titles') ? 'Fundador',false);
  chosen := meta->>'ts_badge';
  if chosen is not null and chosen <> 'none' and not (founder and chosen='founder') then
    select '['||to_jsonb(b->>'season')::text||','||to_jsonb(b->>'name')::text||']' into chosen
      from jsonb_array_elements(coalesce(inv->'badges','[]'::jsonb)) b
      where chosen='['||to_jsonb(b->>'season')::text||','||to_jsonb(b->>'name')::text||']'
      limit 1;
  end if;
  return jsonb_build_object(
    'ok',true,'alias',target.alias,'avatar',public.member_avatar(target.id),'frame',public.member_frame(target.id),
    'is_admin',target.is_admin,'is_organizer',target.is_organizer,
    'title',main_title,'equipped',titles,'banner',banner,
    'inventory',jsonb_build_object('titles',inv->'titles','frames',inv->'frames','banners',inv->'banners'),
    'medals',jsonb_build_object('founder',founder,'badges',coalesce(inv->'badges','[]'::jsonb),'selected',chosen),
    'games',coalesce((select to_jsonb(g.games) from ts_radio.games g where g.person=target.id),'[]'::jsonb),
    'cars',garage,'xp',xp,'level',coalesce(public.level_for_xp(active_season,xp),0),
    'activities',coalesce(public.member_activities(target.id,active_season),0),
    'streak',public.member_streak(target.id,active_season)->'current',
    'premium',exists(select 1 from public.season_passes sp where sp.user_id=target.id and sp.season_id=active_season),
    'supporter',public.supporter_rank(target.id));
end
$profile$;
revoke all on function public.ts_member_profile(text) from public,anon;
grant execute on function public.ts_member_profile(text) to authenticated;
