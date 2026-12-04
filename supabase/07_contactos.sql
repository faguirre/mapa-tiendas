-- Varios teléfonos por tienda, cada uno con un nombre de contacto opcional (hasta 5):
-- [{"telefono": "+56 9 1234 5678", "nombre": "Juan"}, ...]
-- La columna "telefono" queda con el primero, para las copias viejas de la app.
alter table public.tiendas add column contactos jsonb not null default '[]'
  check (jsonb_typeof(contactos) = 'array' and jsonb_array_length(contactos) <= 5);

update public.tiendas
set contactos = jsonb_build_array(jsonb_build_object('telefono', telefono, 'nombre', ''))
where telefono is not null and btrim(telefono) <> '';
