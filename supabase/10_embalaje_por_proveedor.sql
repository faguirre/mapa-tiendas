-- Unidades por embalaje de cada producto en cada proveedor (cada uno trabaja con sus fábricas).
-- Es texto porque puede ser "20" o "20-30" (el embalaje viene en uno de esos formatos).
alter table public.tienda_productos add column embalaje text
  check (embalaje is null or length(embalaje) <= 40);
