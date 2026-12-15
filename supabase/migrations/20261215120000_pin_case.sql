-- Ejecutar una vez en el editor SQL de Supabase.
-- Solo se muestran medallas obtenidas y únicamente de perfiles públicos.
begin;
create or replace function public.ts_pin_case(p_alias text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $collection$
declare
  target_id uuid;
  founder boolean;
  earned jsonb;
  chosen text;
begin
  select p.id, (p.is_admin and lower(p.alias) = 'ghosty'), u.raw_user_meta_data ->> 'ts_badge'
    into target_id, founder, chosen
    from public.profiles p join auth.users u on u.id = p.id
   where p.is_public and p.alias = p_alias;
  if target_id is null then
    return jsonb_build_object('ok', false, 'error', 'Perfil no disponible');
  end if;
  earned := public.member_inventory(target_id)::jsonb;
  founder := coalesce(founder,false) or ((earned -> 'titles') ? 'Fundador');
  if chosen is not null and chosen <> 'none' and not (founder and chosen = 'founder') then
    select '[' || to_jsonb(b->>'season')::text || ',' || to_jsonb(b->>'name')::text || ']'
      into chosen
      from jsonb_array_elements(earned -> 'badges') b
     where chosen = '[' || to_jsonb(b->>'season')::text || ',' || to_jsonb(b->>'name')::text || ']'
     limit 1;
  end if;
  return jsonb_build_object('ok',true,'founder',founder,'badges',earned->'badges','selected',chosen);
end;
$collection$;
revoke all on function public.ts_pin_case(text) from public;
grant execute on function public.ts_pin_case(text) to authenticated, anon;
commit;
