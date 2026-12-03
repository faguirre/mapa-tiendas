-- Paso 2 de 02_telefono_y_direcciones.sql, con la app nueva ya publicada.

-- Por si se creó alguna tienda con la versión anterior mientras se publicaba la nueva.
insert into public.direcciones (tienda_id, user_id, direccion, lat, lng, orden)
select t.id, t.user_id, t.direccion, t.lat, t.lng, 0
from public.tiendas t
where t.direccion is not null and t.lat is not null and t.lng is not null
  and not exists (select 1 from public.direcciones d where d.tienda_id = t.id);

alter table public.tiendas drop column direccion, drop column lat, drop column lng;
