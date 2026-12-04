-- Un producto que está en alguna tienda no se puede borrar (antes se borraba
-- en cascada de todas sus tiendas). Primero hay que sacarlo de las tiendas.
alter table public.tienda_productos drop constraint tienda_productos_producto_id_fkey;
alter table public.tienda_productos add constraint tienda_productos_producto_id_fkey
  foreign key (producto_id) references public.productos (id) on delete restrict;
