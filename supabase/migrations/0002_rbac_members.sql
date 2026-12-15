-- ==========================================
-- Migration 0002: RBAC Admin Member Roster
-- ==========================================
-- Non-destructive migration: creates public.members so admin-created
-- member names persist in Supabase across restarts/deployments.

create table if not exists public.members (
  id uuid not null default gen_random_uuid (),
  name text not null,
  normalized_name text not null,
  created_at timestamp with time zone not null default now(),
  constraint members_pkey primary key (id),
  constraint members_normalized_name_key unique (normalized_name)
) TABLESPACE pg_default;

create index if not exists ix_members_normalized_name
  on public.members using btree (normalized_name) TABLESPACE pg_default;

-- Optional hardening (apply once SUPABASE_SERVICE_ROLE_KEY is set on the server):
-- alter table public.bills enable row level security;
-- alter table public.bill_people enable row level security;
-- alter table public.bill_items enable row level security;
-- alter table public.bill_item_participants enable row level security;
-- alter table public.members enable row level security;
