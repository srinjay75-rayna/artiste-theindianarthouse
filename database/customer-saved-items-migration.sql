-- Customer cart and wishlist persist independently of the browser session.
-- Only the server's service-role API reads and writes these arrays; no client
-- table policy is exposed. Saved item availability is rechecked live on read.
create table if not exists public.customer_saved_items (
  user_id uuid primary key references auth.users(id) on delete cascade,
  cart_items jsonb not null default '[]'::jsonb check (jsonb_typeof(cart_items) = 'array'),
  wishlist_items jsonb not null default '[]'::jsonb check (jsonb_typeof(wishlist_items) = 'array'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.customer_saved_items enable row level security;
revoke all on public.customer_saved_items from public, anon, authenticated;
grant all on public.customer_saved_items to service_role;
