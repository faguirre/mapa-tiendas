-- Lista de tareas, con o sin proveedor. Si se borra el proveedor, la tarea queda sin proveedor.
create table public.tareas (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  texto text not null check (length(btrim(texto)) > 0),
  fecha date not null default current_date,
  tienda_id bigint references public.tiendas (id) on delete set null,
  hecha boolean not null default false,
  creada timestamptz not null default now()
);
create index tareas_user_fecha_idx on public.tareas (user_id, fecha);
create index tareas_tienda_idx on public.tareas (tienda_id);

alter table public.tareas enable row level security;
create policy "cada usuario ve y cambia sus tareas" on public.tareas for all to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and (tienda_id is null or exists (
      select 1 from public.tiendas t where t.id = tienda_id and t.user_id = (select auth.uid())
    ))
  );
