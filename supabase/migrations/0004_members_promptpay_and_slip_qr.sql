-- =====================================================================
-- Migration 0004: Member PromptPay & Payment Slip QR Verification
-- =====================================================================
-- Safe, idempotent, non-destructive migration.
-- Run in Supabase SQL Editor (optional: app also works without running this).

-- 1. Member default PromptPay number
alter table public.members
  add column if not exists promptpay_number text null;

-- 2. Slip QR reference verification metadata & duplicate guard index
alter table public.payment_slips
  add column if not exists qr_ref text null,
  add column if not exists sending_bank_code text null,
  add column if not exists sending_bank_name text null,
  add column if not exists qr_payload text null,
  add column if not exists verification_mode text null;

create index if not exists ix_payment_slips_qr_ref
  on public.payment_slips using btree (sending_bank_code, qr_ref)
  where qr_ref is not null;
