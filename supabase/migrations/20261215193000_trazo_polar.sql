do $$
begin
 update public.season_levels set free_reward='Marco Trazo Polar',free_type='marco',free_image=null,free_photo=false
 where season_id=1 and level=3 and free_type='insignia' and free_reward='Insignia de Temporada 1';
 if not found then raise exception 'Revisar el nivel 3 de la temporada 1'; end if;
end $$;