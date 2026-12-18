import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isBillCollectionOpen } from '@/lib/bill-helpers';
import { calculateBill } from '@/lib/calc';
import {
  canReviewPaymentSlip,
  canUploadPaymentSlip,
  canViewPaymentSlip,
  extractBillOwnerName,
} from '@/lib/rbac';
import { BillState, PaymentSlipRecord, Session, SlipStatus } from '@/lib/types';
import { getBillDetailForSession } from '@/lib/server/bills-repo';
import { dispatchNotificationToMember } from '@/lib/server/notifications-store';
import { formatSupabaseError, getServerSupabase } from '@/lib/server/supabase';

const LOCAL_SLIPS_INDEX_PATH = path.join(process.cwd(), '.data', 'slips.json');
const LOCAL_SLIPS_DIR = path.join(process.cwd(), '.data', 'slips');
const STORAGE_BUCKET = 'payment-slips';

const ALLOWED_MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
};

const MAX_SLIP_BYTES = 5 * 1024 * 1024;

interface StoredSlipRow {
  id: string;
  billId: string;
  personLegacyId: string;
  personName: string;
  uploadedByName: string;
  amount: number;
  storagePath: string;
  mimeType: string;
  note?: string;
  status: SlipStatus;
  createdAt: string;
  reviewedAt?: string | null;
}

function isMissingTableOrBucket(error: { code?: string; message?: string; statusCode?: string | number } | null): boolean {
  if (!error) return false;
  const msg = error.message || '';
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    msg.includes('Could not find the table') ||
    msg.includes('Bucket not found') ||
    msg.includes('row-level security') ||
    msg.includes('not found')
  );
}

function toPublicRecord(row: StoredSlipRow): PaymentSlipRecord {
  return {
    ...row,
    imageUrl: `/api/slips/${encodeURIComponent(row.id)}/image`,
  };
}

async function readLocalSlips(): Promise<StoredSlipRow[]> {
  try {
    const raw = await fs.readFile(LOCAL_SLIPS_INDEX_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as StoredSlipRow[]) : [];
  } catch {
    return [];
  }
}

async function writeLocalSlips(items: StoredSlipRow[]): Promise<void> {
  await fs.mkdir(path.dirname(LOCAL_SLIPS_INDEX_PATH), { recursive: true });
  await fs.writeFile(LOCAL_SLIPS_INDEX_PATH, JSON.stringify(items, null, 2), 'utf8');
}

async function storeSlipBinary(
  slipId: string,
  billId: string,
  buffer: Buffer,
  mimeType: string
): Promise<string> {
  const ext = ALLOWED_MIME_EXT[mimeType] || 'jpg';
  const objectPath = `${billId}/${slipId}.${ext}`;
  const supabase = getServerSupabase();

  const uploadRes = await supabase.storage
    .from(STORAGE_BUCKET)
    .upload(objectPath, buffer, { contentType: mimeType, upsert: true });

  if (!uploadRes.error) {
    return `supabase:${objectPath}`;
  }

  // Fallback to local filesystem when Storage bucket or RLS policy is not set up yet
  await fs.mkdir(LOCAL_SLIPS_DIR, { recursive: true });
  const localFileName = `${slipId}.${ext}`;
  await fs.writeFile(path.join(LOCAL_SLIPS_DIR, localFileName), buffer);
  return `local:${localFileName}`;
}

async function readSlipBinary(storagePath: string): Promise<Buffer | null> {
  if (storagePath.startsWith('supabase:')) {
    const objectPath = storagePath.slice('supabase:'.length);
    const supabase = getServerSupabase();
    const { data, error } = await supabase.storage.from(STORAGE_BUCKET).download(objectPath);
    if (error || !data) return null;
    const arrayBuffer = await data.arrayBuffer();
    return Buffer.from(arrayBuffer);
  }

  if (storagePath.startsWith('local:')) {
    const fileName = path.basename(storagePath.slice('local:'.length));
    try {
      return await fs.readFile(path.join(LOCAL_SLIPS_DIR, fileName));
    } catch {
      return null;
    }
  }

  return null;
}

async function updatePersonPaidInBill(
  bill: BillState,
  personId: string,
  paid: boolean,
  paymentStatus: 'unpaid' | 'paid_by_slip' | 'verified'
): Promise<BillState> {
  const billId = bill.id;
  if (!billId) return bill;

  const now = new Date().toISOString();
  const updatedPeople = bill.people.map((p) =>
    p.id === personId
      ? {
          ...p,
          isPaid: paid,
          paymentStatus,
          paidAt: paid ? p.paidAt || now : undefined,
        }
      : p
  );

  const nextBill: BillState = {
    ...bill,
    people: updatedPeople,
  };

  const calc = calculateBill(nextBill);
  const allOwedPaid = calc.rows
    .filter((r) => r.total > 0)
    .every((r) => Boolean(updatedPeople.find((p) => p.id === r.personId)?.isPaid));

  if (allOwedPaid && calc.rows.some((r) => r.total > 0)) {
    nextBill.status = 'paid';
  } else if (!paid && nextBill.status === 'paid') {
    nextBill.status = 'pending';
  }

  const supabase = getServerSupabase();
  const { error: billErr } = await supabase
    .from('bills')
    .update({
      status: nextBill.status || 'pending',
      data: nextBill,
    })
    .eq('id', billId);

  if (billErr) {
    throw new Error(formatSupabaseError(billErr, 'ไม่สามารถอัปเดตสถานะการจ่ายเงินในบิลได้'));
  }

  // Also sync bill_people.is_paid on Supabase (ignore missing new columns gracefully)
  await supabase
    .from('bill_people')
    .update({ is_paid: paid })
    .eq('bill_id', billId)
    .eq('legacy_id', personId);

  return nextBill;
}

export async function uploadPaymentSlipForSession(input: {
  session: Session;
  billId: string;
  personId: string;
  buffer: Buffer;
  mimeType: string;
  note?: string;
}): Promise<
  | { status: 201; slip: PaymentSlipRecord; bill: BillState; ownerNotified: boolean }
  | { status: 400 | 403 | 404; error: string }
> {
  const { session, billId, personId, buffer, mimeType, note } = input;

  if (!ALLOWED_MIME_EXT[mimeType]) {
    return { status: 400, error: 'รองรับเฉพาะไฟล์ภาพ JPG, PNG, WEBP หรือ HEIC เท่านั้น' };
  }
  if (buffer.length === 0 || buffer.length > MAX_SLIP_BYTES) {
    return { status: 400, error: 'ขนาดไฟล์สลิปต้องไม่เกิน 5 MB' };
  }

  const billRes = await getBillDetailForSession(session, billId);
  if (billRes.status !== 200) {
    return { status: billRes.status, error: billRes.error };
  }

  const bill = billRes.bill;
  if (!isBillCollectionOpen(bill) && !billRes.access.canEdit) {
    return {
      status: 400,
      error: 'บิลนี้ยังปิดรับยอดอยู่ กรุณารอเจ้าของบิลเปิดรับยอดก่อนแนบสลิป',
    };
  }
  const person = bill.people.find((p) => p.id === personId);
  if (!person) {
    return { status: 404, error: 'ไม่พบรายชื่อผู้เข้าร่วมในบิลนี้' };
  }

  if (!canUploadPaymentSlip(session, bill, person.name)) {
    return { status: 403, error: 'คุณสามารถอัปโหลดสลิปได้เฉพาะยอดของตัวเองเท่านั้น' };
  }

  const calc = calculateBill(bill);
  const row = calc.rows.find((r) => r.personId === person.id);
  const amount = row ? row.total : 0;

  const slipId = crypto.randomUUID();
  const storagePath = await storeSlipBinary(slipId, billId, buffer, mimeType);
  const now = new Date().toISOString();

  const rowToStore: StoredSlipRow = {
    id: slipId,
    billId,
    personLegacyId: person.id,
    personName: person.name,
    uploadedByName: session.displayName,
    amount,
    storagePath,
    mimeType,
    note: note?.trim() || '',
    status: 'submitted',
    createdAt: now,
    reviewedAt: null,
  };

  const supabase = getServerSupabase();
  const insertRes = await supabase
    .from('payment_slips')
    .insert({
      id: slipId,
      bill_id: billId,
      person_legacy_id: person.id,
      person_name: person.name,
      uploaded_by_name: session.displayName,
      amount,
      storage_path: storagePath,
      mime_type: mimeType,
      note: rowToStore.note || null,
      status: 'submitted',
    })
    .select('id')
    .single();

  if (insertRes.error) {
    if (isMissingTableOrBucket(insertRes.error)) {
      const local = await readLocalSlips();
      await writeLocalSlips([rowToStore, ...local]);
    } else {
      throw new Error(formatSupabaseError(insertRes.error, 'ไม่สามารถบันทึกข้อมูลสลิปได้'));
    }
  }

  const updatedBill = await updatePersonPaidInBill(bill, person.id, true, 'paid_by_slip');

  const ownerName = extractBillOwnerName(bill);
  let ownerNotified = false;
  if (ownerName) {
    await dispatchNotificationToMember({
      recipientDisplayName: ownerName,
      senderName: session.displayName,
      billId,
      type: 'slip_uploaded',
      title: `ได้รับสลิปโอนเงินจาก ${person.name}`,
      body: `${person.name} แนบหลักฐานการโอนยอด ฿${amount.toLocaleString()} ในบิล "${bill.name}" (อัปเดตจ่ายแล้วอัตโนมัติ)`,
      url: `/bill/${billId}`,
    }).catch((err) => console.error('[slip notify owner]', err));
    ownerNotified = true;
  }

  return {
    status: 201,
    slip: toPublicRecord(rowToStore),
    bill: updatedBill,
    ownerNotified,
  };
}

export async function listSlipsForBill(
  session: Session,
  bill: BillState
): Promise<PaymentSlipRecord[]> {
  if (!bill.id) return [];
  const supabase = getServerSupabase();
  const { data, error } = await supabase
    .from('payment_slips')
    .select('*')
    .eq('bill_id', bill.id)
    .order('created_at', { ascending: false });

  let rows: StoredSlipRow[] = [];
  if (!error && data) {
    rows = data.map((row) => ({
      id: String(row.id),
      billId: String(row.bill_id),
      personLegacyId: String(row.person_legacy_id),
      personName: String(row.person_name),
      uploadedByName: String(row.uploaded_by_name),
      amount: Number(row.amount ?? 0),
      storagePath: String(row.storage_path),
      mimeType: String(row.mime_type || 'image/jpeg'),
      note: row.note ? String(row.note) : '',
      status: (row.status as SlipStatus) || 'submitted',
      createdAt: String(row.created_at || ''),
      reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
    }));
  } else if (isMissingTableOrBucket(error)) {
    const local = await readLocalSlips();
    rows = local.filter((s) => s.billId === bill.id);
  } else {
    throw new Error(formatSupabaseError(error, 'ไม่สามารถโหลดหลักฐานการโอนได้'));
  }

  return rows
    .filter((row) => canViewPaymentSlip(session, bill, row.personName, row.uploadedByName))
    .map(toPublicRecord);
}

async function findSlipById(slipId: string): Promise<StoredSlipRow | null> {
  const supabase = getServerSupabase();
  const { data, error } = await supabase
    .from('payment_slips')
    .select('*')
    .eq('id', slipId)
    .maybeSingle();

  if (!error && data) {
    return {
      id: String(data.id),
      billId: String(data.bill_id),
      personLegacyId: String(data.person_legacy_id),
      personName: String(data.person_name),
      uploadedByName: String(data.uploaded_by_name),
      amount: Number(data.amount ?? 0),
      storagePath: String(data.storage_path),
      mimeType: String(data.mime_type || 'image/jpeg'),
      note: data.note ? String(data.note) : '',
      status: (data.status as SlipStatus) || 'submitted',
      createdAt: String(data.created_at || ''),
      reviewedAt: data.reviewed_at ? String(data.reviewed_at) : null,
    };
  }

  if (isMissingTableOrBucket(error)) {
    const local = await readLocalSlips();
    return local.find((s) => s.id === slipId) ?? null;
  }

  throw new Error(formatSupabaseError(error, 'ไม่พบหลักฐานการโอน'));
}

export async function getSlipImageForSession(
  session: Session,
  slipId: string
): Promise<
  | { status: 200; buffer: Buffer; mimeType: string }
  | { status: 403 | 404; error: string }
> {
  const slip = await findSlipById(slipId);
  if (!slip) {
    return { status: 404, error: 'ไม่พบหลักฐานการโอนนี้' };
  }

  const billRes = await getBillDetailForSession(session, slip.billId);
  if (billRes.status !== 200) {
    return { status: billRes.status, error: billRes.error };
  }

  if (!canViewPaymentSlip(session, billRes.bill, slip.personName, slip.uploadedByName)) {
    return { status: 403, error: 'คุณไม่มีสิทธิ์ดูหลักฐานการโอนนี้' };
  }

  const buffer = await readSlipBinary(slip.storagePath);
  if (!buffer) {
    return { status: 404, error: 'ไม่พบไฟล์ภาพหลักฐานการโอน' };
  }

  return { status: 200, buffer, mimeType: slip.mimeType };
}

export async function reviewSlipForSession(input: {
  session: Session;
  billId: string;
  slipId: string;
  decision: 'verified' | 'rejected';
}): Promise<
  | { status: 200; slip: PaymentSlipRecord; bill: BillState }
  | { status: 403 | 404; error: string }
> {
  const { session, billId, slipId, decision } = input;
  const billRes = await getBillDetailForSession(session, billId);
  if (billRes.status !== 200) {
    return { status: billRes.status, error: billRes.error };
  }

  if (!canReviewPaymentSlip(session, billRes.bill)) {
    return { status: 403, error: 'ตรวจสอบสลิปได้เฉพาะเจ้าของบิลหรือแอดมินเท่านั้น' };
  }

  const slip = await findSlipById(slipId);
  if (!slip || slip.billId !== billId) {
    return { status: 404, error: 'ไม่พบสลิปในบิลนี้' };
  }

  const now = new Date().toISOString();
  const supabase = getServerSupabase();
  const { error } = await supabase
    .from('payment_slips')
    .update({ status: decision, reviewed_at: now })
    .eq('id', slipId);

  if (error) {
    if (isMissingTableOrBucket(error)) {
      const local = await readLocalSlips();
      const next = local.map((item) =>
        item.id === slipId ? { ...item, status: decision, reviewedAt: now } : item
      );
      await writeLocalSlips(next);
    } else {
      throw new Error(formatSupabaseError(error, 'ไม่สามารถอัปเดตสถานะสลิปได้'));
    }
  }

  const updatedBill = await updatePersonPaidInBill(
    billRes.bill,
    slip.personLegacyId,
    decision === 'verified',
    decision === 'verified' ? 'verified' : 'unpaid'
  );

  if (decision === 'rejected') {
    await dispatchNotificationToMember({
      recipientDisplayName: slip.personName,
      senderName: session.displayName,
      billId,
      type: 'slip_rejected',
      title: `เจ้าของบิลแจ้งตรวจสอบสลิปอีกครั้ง`,
      body: `สลิปในบิล "${billRes.bill.name}" ถูกย้อนสถานะเป็นยังไม่จ่าย กรุณาตรวจสอบและแนบใหม่อีกครั้ง`,
      url: `/bill/${billId}/view`,
    }).catch((err) => console.error('[slip reject notify]', err));
  }

  return {
    status: 200,
    slip: toPublicRecord({ ...slip, status: decision, reviewedAt: now }),
    bill: updatedBill,
  };
}
