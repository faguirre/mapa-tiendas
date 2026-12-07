-- Una imagen por producto. El archivo va en el bucket privado "productos", en la carpeta
-- de cada usuario ("<user_id>/<producto_id>-<fecha>.jpg"); la app la muestra con enlaces firmados.
alter table public.productos add column imagen text;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('productos', 'productos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp']);

create policy "cada usuario ve sus imagenes" on storage.objects for select to authenticated
  using (bucket_id = 'productos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "cada usuario sube sus imagenes" on storage.objects for insert to authenticated
  with check (bucket_id = 'productos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "cada usuario cambia sus imagenes" on storage.objects for update to authenticated
  using (bucket_id = 'productos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "cada usuario borra sus imagenes" on storage.objects for delete to authenticated
  using (bucket_id = 'productos' and (storage.foldername(name))[1] = (select auth.uid())::text);
