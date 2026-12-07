-- Órdenes de compra: cada una va anexada a una tarea (que le da la fecha) y es de un solo proveedor.
-- Estados: abierta, pagada, retirada. Al borrar la tarea o el proveedor, se borra la orden.
create table public.ordenes (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tarea_id bigint not null unique references public.tareas (id) on delete cascade,
  tienda_id bigint not null references public.tiendas (id) on delete cascade,
  estado text not null default 'abierta' check (estado in ('abierta', 'pagada', 'retirada')),
  creada timestamptz not null default now()
);
create index ordenes_user_idx on public.ordenes (user_id);
create index ordenes_tienda_idx on public.ordenes (tienda_id);

-- Productos de la orden, con su cantidad y el costo unitario al momento de la orden.
-- Un producto que está en alguna orden no se puede borrar de la tabla de productos.
create table public.orden_items (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  orden_id bigint not null references public.ordenes (id) on delete cascade,
  producto_id bigint not null references public.productos (id) on delete restrict,
  cantidad numeric not null check (cantidad > 0),
  precio numeric check (precio is null or precio >= 0),
  unique (orden_id, producto_id)
);
create index orden_items_user_idx on public.orden_items (user_id);
create index orden_items_producto_idx on public.orden_items (producto_id);

alter table public.ordenes enable row level security;
alter table public.orden_items enable row level security;

create policy "cada usuario ve y cambia sus ordenes" on public.ordenes for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.tareas t where t.id = tarea_id and t.user_id = (select auth.uid()))
    and exists (select 1 from public.tiendas t where t.id = tienda_id and t.user_id = (select auth.uid()))
  );

create policy "cada usuario ve y cambia los productos de sus ordenes" on public.orden_items for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (select 1 from public.ordenes o where o.id = orden_id and o.user_id = (select auth.uid()))
    and exists (select 1 from public.productos p where p.id = producto_id and p.user_id = (select auth.uid()))
  );
