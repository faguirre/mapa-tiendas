-- Tablas de Mapa de tiendas en Supabase.
-- Cada fila lleva el usuario dueño (user_id) y las reglas (RLS) hacen que cada
-- cuenta vea y cambie solo lo suyo, aunque la clave pública esté en la página.

create table public.tiendas (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nombre text not null,
  direccion text not null,
  lat double precision not null,
  lng double precision not null,
  tags text[] not null default '{}',
  creada timestamptz not null default now()
);

create table public.productos (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  nombre text not null,
  -- minúsculas, sin tildes ni espacios dobles: "Silla Gamer" = "silla gamer"
  nombre_normalizado text not null,
  creado timestamptz not null default now(),
  unique (user_id, nombre_normalizado)
);

create table public.tienda_productos (
  tienda_id bigint not null references public.tiendas (id) on delete cascade,
  producto_id bigint not null references public.productos (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  costo numeric check (costo is null or costo >= 0),
  -- el día en que el producto se agregó a esa tienda (lo usa el filtro de fechas)
  agregado timestamptz not null default now(),
  primary key (tienda_id, producto_id)
);

create index tiendas_user_idx on public.tiendas (user_id);
create index productos_user_idx on public.productos (user_id);
create index tienda_productos_user_idx on public.tienda_productos (user_id);
create index tienda_productos_producto_idx on public.tienda_productos (producto_id);

alter table public.tiendas enable row level security;
alter table public.productos enable row level security;
alter table public.tienda_productos enable row level security;

create policy "cada usuario ve y cambia sus tiendas" on public.tiendas
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "cada usuario ve y cambia sus productos" on public.productos
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "cada usuario ve y cambia sus productos por tienda" on public.tienda_productos
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.tiendas t where t.id = tienda_id and t.user_id = (select auth.uid()))
    and exists (select 1 from public.productos p where p.id = producto_id and p.user_id = (select auth.uid()))
  );
