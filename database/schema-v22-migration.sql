-- Artiste V22 additive migration.
-- Safe to run on an existing V21 database: this file only adds new schema objects
-- and an optional column. It does not update, delete, truncate, rename or rewrite
-- any existing application rows, payment records, ledger entries, COAs or RLS policies.

-- Creative Call attachments: paths are stored in the existing creative_entries table.
alter table public.creative_entries
  add column if not exists media_urls jsonb not null default '[]'::jsonb;


-- Atomic server-side Founding Application lock. A unique artist_id prevents
-- concurrent requests from creating duplicate applications. The application
-- API releases the row only when submission fails before an application row
-- is created; successful submissions retain the lock.
create table if not exists public.artist_application_submission_locks (
  artist_id uuid primary key references public.artists(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.artist_application_submission_locks enable row level security;
revoke all on public.artist_application_submission_locks from public, anon, authenticated;
grant all on public.artist_application_submission_locks to service_role;

-- New collector reviews. One customer may maintain one editable review per artwork.
create table if not exists public.artwork_reviews (
  id uuid primary key default gen_random_uuid(),
  artwork_id uuid not null references public.paintings(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null default 'Collector',
  rating smallint not null check (rating between 1 and 5),
  review text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint artwork_reviews_artwork_user_unique unique (artwork_id, user_id)
);

create index if not exists artwork_reviews_artwork_created_idx
  on public.artwork_reviews (artwork_id, created_at desc);

alter table public.artwork_reviews enable row level security;
revoke all on public.artwork_reviews from public, anon, authenticated;
grant select on public.artwork_reviews to anon, authenticated;
grant insert, update on public.artwork_reviews to authenticated;
grant all on public.artwork_reviews to service_role;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'artwork_reviews'
      and policyname = 'artwork_reviews_public_read'
  ) then
    create policy artwork_reviews_public_read on public.artwork_reviews
      for select using (true);
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'artwork_reviews'
      and policyname = 'artwork_reviews_customer_insert'
  ) then
    create policy artwork_reviews_customer_insert on public.artwork_reviews
      for insert to authenticated
      with check (user_id = auth.uid());
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'artwork_reviews'
      and policyname = 'artwork_reviews_customer_update'
  ) then
    create policy artwork_reviews_customer_update on public.artwork_reviews
      for update to authenticated
      using (user_id = auth.uid())
      with check (user_id = auth.uid());
  end if;
end
$$;

-- Deletion feedback has no auth.users foreign key so the audit note survives a
-- Supabase Auth soft-delete of the submitting account.
create table if not exists public.account_deletion_feedback (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  account_type text not null check (account_type in ('customer', 'artist')),
  feedback text not null,
  created_at timestamptz not null default now()
);

create index if not exists account_deletion_feedback_user_created_idx
  on public.account_deletion_feedback (user_id, created_at desc);

alter table public.account_deletion_feedback enable row level security;
revoke all on public.account_deletion_feedback from public, anon, authenticated;
grant all on public.account_deletion_feedback to service_role;

-- Private storage for Creative Call media. Do not modify a bucket if it already exists.
do $$
begin
  if not exists (select 1 from storage.buckets where id = 'creative-entries') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values (
      'creative-entries',
      'creative-entries',
      false,
      20971520,
      array['image/*', 'video/*']::text[]
    );
  end if;
end
$$;
