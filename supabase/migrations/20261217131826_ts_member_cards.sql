-- Compact member-search cards. Only the selected public photo, banner artwork,
-- earned frame and equipped badge are exposed, not private account metadata.
create or replace function public.ts_member_cards()
returns jsonb language plpgsql stable security definer set search_path=''
as $cards$
declare
  viewer uuid:=auth.uid();
  active_season int;
  people jsonb;
begin
  if viewer is null or not exists(select 1 from public.profiles where id=viewer) then
    return jsonb_build_object('ok',false,'error','Inicia sesión para consultar la comunidad.');
  end if;
  select s.id into active_season from public.seasons s where s.is_active limit 1;
  with public_members as materialized (
    select p.id,p.alias,p.is_admin,u.raw_user_meta_data->>'ts_banner' as banner,
           u.raw_user_meta_data->>'ts_badge' as chosen,
           public.member_inventory(p.id)::jsonb as inv
      from public.profiles p join auth.users u on u.id=p.id
     where p.is_public and p.id<>viewer and nullif(trim(p.alias),'') is not null
  ), choices as materialized (
    select m.*,
           coalesce(m.is_admin and lower(m.alias)='ghosty',false) or coalesce((m.inv->'titles') ? 'Fundador',false) as founder,
           (select ph from public.user_cars c
              cross join lateral jsonb_array_elements(coalesce(c.published->'photos','[]'::jsonb)) ph
             where c.user_id=m.id and c.published is not null and not c.is_hidden
               and 'car:'||(ph->>'src')=m.banner
             limit 1) as banner_photo,
           (select b from jsonb_array_elements(coalesce(m.inv->'badges','[]'::jsonb)) b
             where m.chosen='['||to_jsonb(b->>'season')::text||','||to_jsonb(b->>'name')::text||']' limit 1) as selected_medal
      from public_members m
  )
  select coalesce(jsonb_agg(jsonb_build_object(
        'alias',m.alias,'avatar',public.member_avatar(m.id),'frame',public.member_frame(m.id),
        'title',public.member_title(m.id),
        'level',coalesce(public.level_for_xp(active_season,coalesce(public.member_xp(m.id,active_season),0)),0),
        'games',coalesce(to_jsonb(g.games),'[]'::jsonb),
        'banner',case when m.banner_photo is not null or m.banner in ('night','sunset','jade','ice','neon','gold','luna-t1','navidad-t1') then m.banner else null end,
        'banner_photo',m.banner_photo,
        'inventory',jsonb_build_object('frames',coalesce(m.inv->'frames','[]'::jsonb),'banners',coalesce(m.inv->'banners','[]'::jsonb)),
        'badge',case
          when m.chosen='none' then null
          when m.selected_medal is not null then m.selected_medal||jsonb_build_object('dragon',false)
          when m.founder then jsonb_build_object('name','Fundador','season','Nº 001','dragon',true)
          else null end
      ) order by lower(m.alias)),'[]'::jsonb)
    into people from choices m left join ts_radio.games g on g.person=m.id;
  return jsonb_build_object('ok',true,'people',people);
end
$cards$;
revoke all on function public.ts_member_cards() from public,anon;
grant execute on function public.ts_member_cards() to authenticated;
