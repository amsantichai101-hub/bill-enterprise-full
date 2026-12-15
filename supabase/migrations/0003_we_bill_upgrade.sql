-- =====================================================================
-- Migration 0003: We Bill Upgrade (Devices, Push, Slips, Notifications)
-- =====================================================================
-- Safe, idempotent, non-destructive migration.
-- Run in Supabase SQL Editor.

-- 1. Extend public.members (create if 0002 was not applied yet)
create table if not exists public.members (
  id uuid not null default gen_random_uuid(),
  name text not null,
  normalized_name text not null,
  created_at timestamp with time zone not null default now(),
  constraint members_pkey primary key (id),
  constraint members_normalized_name_key unique (normalized_name)
);

alter table public.members
  add column if not exists pin_hash text null,
  add column if not exists aliases text[] not null default '{}'::text[];

create index if not exists ix_members_normalized_name
  on public.members using btree (normalized_name);

-- 2. Member devices & Web Push subscriptions (1 member -> many devices)
create table if not exists public.member_devices (
  id uuid not null default gen_random_uuid(),
  member_normalized_name text not null,
  member_display_name text not null,
  device_key text not null,
  push_subscription jsonb null,
  user_agent text null,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  constraint member_devices_pkey primary key (id),
  constraint member_devices_device_key_key unique (device_key)
);

create index if not exists ix_member_devices_member
  on public.member_devices using btree (member_normalized_name);

-- 3. Extend bills & bill_people for publish/reminder/paid metadata
alter table public.bills
  add column if not exists sent_at timestamp with time zone null;

alter table public.bill_people
  add column if not exists payment_status text not null default 'unpaid',
  add column if not exists paid_at timestamp with time zone null,
  add column if not exists last_reminded_at timestamp with time zone null;

-- 4. Payment slips (proof of transfer)
create table if not exists public.payment_slips (
  id uuid not null default gen_random_uuid(),
  bill_id uuid not null references public.bills (id) on delete cascade,
  person_legacy_id text not null,
  person_name text not null,
  uploaded_by_name text not null,
  amount numeric(12, 2) not null default 0,
  storage_path text not null,
  mime_type text not null default 'image/jpeg',
  note text null,
  status text not null default 'submitted'
    check (status in ('submitted', 'verified', 'rejected')),
  created_at timestamp with time zone not null default now(),
  reviewed_at timestamp with time zone null,
  constraint payment_slips_pkey primary key (id)
);

create index if not exists ix_payment_slips_bill_id
  on public.payment_slips using btree (bill_id);

-- 5. In-app & Push notification log
create table if not exists public.notifications (
  id uuid not null default gen_random_uuid(),
  recipient_normalized_name text not null,
  recipient_display_name text not null,
  sender_name text not null,
  bill_id uuid null references public.bills (id) on delete set null,
  type text not null
    check (type in ('bill_sent', 'follow_up', 'slip_uploaded', 'slip_rejected')),
  title text not null,
  body text not null,
  url text not null default '/history',
  read_at timestamp with time zone null,
  created_at timestamp with time zone not null default now(),
  constraint notifications_pkey primary key (id)
);

create index if not exists ix_notifications_recipient
  on public.notifications using btree (recipient_normalized_name, created_at desc);

-- 6. Storage bucket for payment slips (private)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'payment-slips',
  'payment-slips',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/heic']
)
on conflict (id) do nothing;
