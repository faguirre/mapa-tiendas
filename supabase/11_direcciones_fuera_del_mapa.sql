-- Cada dirección puede dejarse fuera del mapa (por ejemplo, una bodega lejana que agranda
-- demasiado el área). Por defecto todas se muestran.
alter table public.direcciones add column en_mapa boolean not null default true;
