-- Teléfono (WhatsApp) por tienda y hasta 3 direcciones por tienda, cada una
-- con su "Local" opcional (para galerías). Se aplicó en dos pasos:
-- 1) esto, que copia la dirección que ya tenía cada tienda a la tabla nueva;
-- 2) con la app nueva ya publicada, 03_quitar_direccion_de_tiendas.sql.

alter table public.tiendas add column telefono text;

create table public.direcciones (
  id bigint generated always as identity primary key,
  tienda_id bigint not null references public.tiendas (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  direccion text not null,
  local text,
  lat double precision not null,
  lng double precision not null,
  orden smallint not null default 0 check (orden between 0 and 2)
);

create index direcciones_tienda_idx on public.direcciones (tienda_id);
create index direcciones_user_idx on public.direcciones (user_id);

alter table public.direcciones enable row level security;

create policy "cada usuario ve y cambia sus direcciones" on public.direcciones
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.tiendas t where t.id = tienda_id and t.user_id = (select auth.uid()))
  );

-- Máximo 3 direcciones por tienda.
create function public.limitar_direcciones() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select count(*) from public.direcciones where tienda_id = new.tienda_id) >= 3 then
    raise exception 'Máximo 3 direcciones por tienda';
  end if;
  return new;
end;
$$;

create trigger direcciones_maximo_3 before insert on public.direcciones
  for each row execute function public.limitar_direcciones();

insert into public.direcciones (tienda_id, user_id, direccion, lat, lng, orden)
select id, user_id, direccion, lat, lng, 0 from public.tiendas;

alter table public.tiendas alter column direccion drop not null;
alter table public.tiendas alter column lat drop not null;
alter table public.tiendas alter column lng drop not null;
