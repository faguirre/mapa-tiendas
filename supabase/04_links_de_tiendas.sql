-- Links de la tienda (Instagram, TikTok, página web, etc.), hasta 5.
alter table public.tiendas add column links text[] not null default '{}'
  check (cardinality(links) <= 5);
