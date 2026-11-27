-- journey_photos: um registro por foto (antes: um por dia).
-- Rodar no SQL Editor do Supabase ANTES de publicar o app novo.
begin;

-- Registros antigos sem local_id: recupera o id do nome do arquivo (photo_<id>.jpg)
update public.journey_photos
   set local_id = substring(photo_url from 'photo_([0-9]+)\.jpg')::bigint
 where local_id is null and photo_url is not null;

alter table public.journey_photos
  add constraint journey_photos_user_id_local_id_key unique (user_id, local_id);

alter table public.journey_photos
  drop constraint journey_photos_user_id_date_key;

commit;
