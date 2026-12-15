-- ==========================================
-- Database Schema for Bill Enterprise
-- ==========================================

-- 1. Table: bills (เก็บข้อมูลหัวบิล)
create table public.bills (
  id uuid not null default gen_random_uuid (),
  name text not null,
  event_date date null,
  data jsonb null,
  created_at timestamp with time zone not null default now(),
  updated_at timestamp with time zone not null default now(),
  owner_name text null,
  status text null default 'draft'::text,
  promptpay_number text null,
  constraint bills_pkey primary key (id)
) TABLESPACE pg_default;

-- Trigger function สำหรับอัปเดต updated_at อัตโนมัติ
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create trigger trg_bills_updated_at BEFORE
update on bills for EACH row
execute FUNCTION public.set_updated_at ();


-- 2. Table: bill_people (เก็บข้อมูลสมาชิกร่วมบิล)
create table public.bill_people (
  id uuid not null default gen_random_uuid (),
  legacy_id text null,
  bill_id uuid not null,
  name text not null,
  drink_tier text null,
  is_active boolean not null default true,
  is_paid boolean not null default false, -- [NEW] เก็บสถานะการจ่ายเงิน
  note text null,
  created_at timestamp with time zone not null default now(),
  constraint bill_people_pkey primary key (id),
  constraint bill_people_bill_id_fkey foreign KEY (bill_id) references bills (id) on delete CASCADE
) TABLESPACE pg_default;

create index IF not exists ix_bill_people_bill_id on public.bill_people using btree (bill_id) TABLESPACE pg_default;


-- 3. Table: bill_items (เก็บข้อมูลรายการอาหาร/เครื่องดื่ม)
create table public.bill_items (
  id uuid not null default gen_random_uuid (),
  legacy_id text null,
  bill_id uuid not null,
  name text not null,
  category text null,
  qty integer not null default 1,
  unit_price numeric(18, 2) not null default 0,
  discount_percent numeric(5, 2) not null default 0,
  split_mode text null,
  owner_person_id uuid null,
  note text null,
  created_at timestamp with time zone not null default now(),
  constraint bill_items_pkey primary key (id),
  constraint bill_items_bill_id_fkey foreign KEY (bill_id) references bills (id) on delete CASCADE
) TABLESPACE pg_default;

create index IF not exists ix_bill_items_bill_id on public.bill_items using btree (bill_id) TABLESPACE pg_default;


-- 4. Table: bill_item_participants (เก็บข้อมูลการจับคู่คนกับรายการอาหาร)
create table public.bill_item_participants (
  id uuid not null default gen_random_uuid (),
  bill_id uuid not null,
  item_id uuid not null,
  person_id uuid not null,
  created_at timestamp with time zone not null default now(),
  constraint bill_item_participants_pkey primary key (id),
  constraint bill_item_participants_bill_id_fkey foreign KEY (bill_id) references bills (id) on delete CASCADE,
  constraint bill_item_participants_item_id_fkey foreign KEY (item_id) references bill_items (id) on delete CASCADE,
  constraint bill_item_participants_person_id_fkey foreign KEY (person_id) references bill_people (id) on delete CASCADE
) TABLESPACE pg_default;

create index IF not exists ix_bill_item_participants_bill_id on public.bill_item_participants using btree (bill_id) TABLESPACE pg_default;
create index IF not exists ix_bill_item_participants_item_id on public.bill_item_participants using btree (item_id) TABLESPACE pg_default;
create index IF not exists ix_bill_item_participants_person_id on public.bill_item_participants using btree (person_id) TABLESPACE pg_default;