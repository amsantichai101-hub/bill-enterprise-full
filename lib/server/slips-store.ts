import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isBillCollectionOpen, resolveAutoBillStatus } from '@/lib/bill-helpers';
import { calculateBill } from '@/lib/calc';
import {
  canReviewPaymentSlip,
  canUploadPaymentSlip,
  canViewPaymentSlip,
  extractBillOwnerName,
} from '@/lib/rbac';
import { parseSlipNote, parseThaiSlipQr, serializeSlipNote } from '@/lib/slip-qr';
import {
  BillState,
  PaymentSlipRecord,
  Session,
  SlipQrVerification,
  SlipStatus,
} from '@/lib/types';
import { getBillDetailForSession } from '@/lib/server/bills-repo';
import { dispatchNotificationToMember } from '@/lib/server/notifications-store';
import { analyzeSlipBufferWithOcr } from '@/lib/server/slip-ocr-server';
import {
  decodeSlipQrFromBuffer,
  verifySlipWithExternalApiIfConfigured,
} from '@/lib/server/slip-qr-server';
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
  qrVerification?: SlipQrVerification | null;
}

function isMissingTableOrBucket(
  error: { code?: string; message?: string; statusCode?: string | number } | null
): boolean {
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

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    (error.message?.includes('Could not find the') ?? false)
  );
}

function mapSupabaseSlipRow(row: Record<string, unknown>): StoredSlipRow {
  const parsedNote = parseSlipNote(row.note ? String(row.note) : '');
  const colQrRef = row.qr_ref ? String(row.qr_ref) : '';
  const colBankCode = row.sending_bank_code ? String(row.sending_bank_code) : '';
  const colBankName = row.sending_bank_name ? String(row.sending_bank_name) : '';
  const colMode = row.verification_mode ? String(row.verification_mode) : '';

  const qrVerification: SlipQrVerification | null =
    parsedNote.qrVerification ??
    (colQrRef
      ? {
          verified: true,
          mode: colMode === 'api' ? 'api' : 'qr_ref',
          sendingBankCode: colBankCode || undefined,
          sendingBankName: colBankName || undefined,
          transRef: colQrRef,
          verifiedAt: row.reviewed_at ? String(row.reviewed_at) : String(row.created_at || ''),
        }
      : null);

  return {
    id: String(row.id),
    billId: String(row.bill_id),
    personLegacyId: String(row.person_legacy_id),
    personName: String(row.person_name),
    uploadedByName: String(row.uploaded_by_name),
    amount: Number(row.amount ?? 0),
    storagePath: String(row.storage_path),
    mimeType: String(row.mime_type || 'image/jpeg'),
    note: parsedNote.note,
    status: (row.status as SlipStatus) || 'submitted',
    createdAt: String(row.created_at || ''),
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
    qrVerification,
  };
}

function toPublicRecord(row: StoredSlipRow): PaymentSlipRecord {
  return {
    id: row.id,
    billId: row.billId,
    personLegacyId: row.personLegacyId,
    personName: row.personName,
    uploadedByName: row.uploadedByName,
    amount: row.amount,
    storagePath: row.storagePath,
    mimeType: row.mimeType,
    note: row.note,
    status: row.status,
    createdAt: row.createdAt,
    reviewedAt: row.reviewedAt,
    qrVerification: row.qrVerification ?? null,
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

async function findDuplicateSlipByQrRef(
  sendingBankCode: string,
  transRef: string,
  excludeSlipId?: string
): Promise<StoredSlipRow | null> {
  const targetRef = transRef.trim().toUpperCase();
  const targetBank = sendingBankCode.trim();
  if (!targetRef) return null;

  const matches = (row: StoredSlipRow) => {
    if (excludeSlipId && row.id === excludeSlipId) return false;
    if (row.status === 'rejected') return false;
    const qr = row.qrVerification;
    if (!qr?.transRef) return false;
    const refSame = qr.transRef.trim().toUpperCase() === targetRef;
    const bankSame = !targetBank || !qr.sendingBankCode || qr.sendingBankCode === targetBank;
    return refSame && bankSame;
  };

  // Check Supabase payment_slips
  const supabase = getServerSupabase();
  const { data, error } = await supabase
    .from('payment_slips')
    .select('*')
    .neq('status', 'rejected')
    .order('created_at', { ascending: false })
    .limit(500);

  if (!error && data) {
    for (const raw of data) {
      const mapped = mapSupabaseSlipRow(raw as Record<string, unknown>);
      if (matches(mapped)) return mapped;
    }
  }

  // Also check local slips index
  const local = await readLocalSlips();
  for (const row of local) {
    if (matches(row)) return row;
  }

  return null;
}

async function findDuplicateSlipByImageHash(
  imageHash: string,
  excludeSlipId?: string
): Promise<StoredSlipRow | null> {
  const target = imageHash.trim().toLowerCase();
  if (!target) return null;

  const matches = (row: StoredSlipRow) => {
    if (excludeSlipId && row.id === excludeSlipId) return false;
    if (row.status === 'rejected') return false;
    return row.qrVerification?.imageHash?.trim().toLowerCase() === target;
  };

  const supabase = getServerSupabase();
  const { data, error } = await supabase
    .from('payment_slips')
    .select('*')
    .neq('status', 'rejected')
    .order('created_at', { ascending: false })
    .limit(500);

  if (!error && data) {
    for (const raw of data) {
      const mapped = mapSupabaseSlipRow(raw as Record<string, unknown>);
      if (matches(mapped)) return mapped;
    }
  }

  const local = await readLocalSlips();
  for (const row of local) {
    if (matches(row)) return row;
  }

  return null;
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
  nextBill.status = resolveAutoBillStatus(nextBill);

  const supabase = getServerSupabase();
  const { error: billErr } = await supabase
    .from('bills')
    .update({
      status: nextBill.status,
      data: nextBill,
    })
    .eq('id', billId);

  if (billErr) {
    throw new Error(formatSupabaseError(billErr, 'ไม่สามารถอัปเดตสถานะการจ่ายเงินในบิลได้'));
  }

  // Also sync bill_people.is_paid on Supabase
  await supabase
    .from('bill_people')
    .update({ is_paid: paid })
    .eq('bill_id', billId)
    .eq('legacy_id', personId);

  return nextBill;
}

function formatBahtPlain(amount: number): string {
  return `฿${amount.toLocaleString('th-TH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

async function verifySlipAutomatically(input: {
  buffer?: Buffer | null;
  mimeType?: string;
  rawQrPayload?: string | null;
  expectedAmount: number;
  expectedPromptPay?: string | null;
  excludeSlipId?: string;
}): Promise<
  | { ok: true; verification: SlipQrVerification; autoVerified: boolean; markPaid: boolean; effectiveQrPayload: string }
  | { ok: false; status: 400 | 409; error: string }
> {
  const imageHash = input.buffer
    ? crypto.createHash('sha256').update(input.buffer).digest('hex').slice(0, 32)
    : undefined;

  if (imageHash) {
    const duplicateImage = await findDuplicateSlipByImageHash(imageHash, input.excludeSlipId);
    if (duplicateImage) {
      return {
        ok: false,
        status: 409,
        error: `สลิปซ้ำ! ภาพสลิปนี้ถูกใช้ยืนยันไปแล้วโดย ${duplicateImage.personName}`,
      };
    }
  }

  // 1. Extract Mini-QR (prefer server decode from image buffer, fallback to client-decoded payload)
  const serverDecodedQr =
    input.buffer && input.mimeType
      ? decodeSlipQrFromBuffer(input.buffer, input.mimeType)
      : null;
  const effectiveQrPayload = (serverDecodedQr || input.rawQrPayload || '').trim();
  const parsed = effectiveQrPayload ? parseThaiSlipQr(effectiveQrPayload) : null;

  if (parsed) {
    const duplicate = await findDuplicateSlipByQrRef(
      parsed.sendingBankCode,
      parsed.transRef,
      input.excludeSlipId
    );
    if (duplicate) {
      return {
        ok: false,
        status: 409,
        error: `สลิปซ้ำ! เลขอ้างอิง ${parsed.transRef} (${parsed.sendingBankName}) ถูกใช้ยืนยันไปแล้วโดย ${duplicate.personName}`,
      };
    }

    // 2. Authoritative Bank API check when configured (SlipOK / EasySlip)
    const apiResult = await verifySlipWithExternalApiIfConfigured({
      qrPayload: parsed.rawPayload,
      expectedAmount: input.expectedAmount,
      expectedPromptPay: input.expectedPromptPay,
    });

    if (apiResult.configured && !apiResult.verified) {
      return {
        ok: false,
        status: 400,
        error: apiResult.error || 'ตรวจสอบสลิปผ่านระบบธนาคารไม่ผ่าน กรุณาตรวจสอบยอดโอนและบัญชีผู้รับ',
      };
    }

    if (apiResult.configured && apiResult.verified) {
      const now = new Date().toISOString();
      return {
        ok: true,
        autoVerified: true,
        markPaid: true,
        effectiveQrPayload: parsed.rawPayload,
        verification: {
          verified: true,
          mode: 'api',
          sendingBankCode: parsed.sendingBankCode,
          sendingBankName: parsed.sendingBankName,
          transRef: parsed.transRef,
          verifiedAmount: apiResult.amount ?? input.expectedAmount,
          amountMatched: true,
          receiverMatched: true,
          imageHash,
          verifiedAt: now,
          message: `ตรวจสลิปอัตโนมัติผ่านธนาคารสำเร็จ (${parsed.sendingBankName} · ${parsed.transRef})`,
        },
      };
    }
  }

  // 3. Automatic server-side OCR on the slip image (reads amount & PromptPay suffix with zero user input)
  const ocr =
    input.buffer && input.mimeType
      ? await analyzeSlipBufferWithOcr({
          buffer: input.buffer,
          mimeType: input.mimeType,
          expectedAmount: input.expectedAmount,
          expectedPromptPay: input.expectedPromptPay,
        })
      : null;

  const now = new Date().toISOString();

  // Case A: OCR explicitly detected monetary amount(s) that DO NOT match expected bill amount -> hold for review
  if (ocr && ocr.amountMatched === false && input.expectedAmount > 0) {
    const detectedStr =
      ocr.primaryDetectedAmount !== null ? formatBahtPlain(ocr.primaryDetectedAmount) : 'ไม่ระบุ';
    return {
      ok: true,
      autoVerified: false,
      markPaid: false,
      effectiveQrPayload,
      verification: {
        verified: false,
        mode: 'none',
        sendingBankCode: parsed?.sendingBankCode,
        sendingBankName: parsed?.sendingBankName,
        transRef: parsed?.transRef,
        verifiedAmount: ocr.primaryDetectedAmount,
        ocrAmounts: ocr.nonZeroAmounts,
        amountMatched: false,
        receiverMatched: ocr.receiverMatched,
        imageHash,
        message: `ยอดเงินที่อ่านจากสลิป (${detectedStr}) ไม่ตรงกับยอดที่ต้องชำระ (${formatBahtPlain(input.expectedAmount)}) · รอเจ้าของบิลตรวจสอบ`,
      },
    };
  }

  // Case B: Valid Mini-QR + OCR confirmed exact amount -> strongest local auto-verification
  if (parsed && ocr?.amountMatched === true) {
    const ppSuffix = ocr.receiverMatched ? ' · ตรงเลขพร้อมเพย์' : '';
    return {
      ok: true,
      autoVerified: true,
      markPaid: true,
      effectiveQrPayload: parsed.rawPayload,
      verification: {
        verified: true,
        mode: 'qr_ocr',
        sendingBankCode: parsed.sendingBankCode,
        sendingBankName: parsed.sendingBankName,
        transRef: parsed.transRef,
        verifiedAmount: ocr.matchedAmount ?? input.expectedAmount,
        ocrAmounts: ocr.nonZeroAmounts,
        amountMatched: true,
        receiverMatched: ocr.receiverMatched,
        imageHash,
        verifiedAt: now,
        message: `ตรวจสลิปอัตโนมัติผ่านครบ (ยอดตรง ${formatBahtPlain(ocr.matchedAmount ?? input.expectedAmount)} · ${parsed.sendingBankName} · ${parsed.transRef}${ppSuffix})`,
      },
    };
  }

  // Case C: No Mini-QR (e.g. cropped/low-res QR), but OCR confirmed exact amount + slip/PromptPay signals
  if (!parsed && ocr?.amountMatched === true && (ocr.receiverMatched === true || ocr.hasSlipSignals)) {
    const ppSuffix = ocr.receiverMatched ? ' · ตรงเลขพร้อมเพย์' : '';
    return {
      ok: true,
      autoVerified: true,
      markPaid: true,
      effectiveQrPayload,
      verification: {
        verified: true,
        mode: 'ocr',
        verifiedAmount: ocr.matchedAmount ?? input.expectedAmount,
        ocrAmounts: ocr.nonZeroAmounts,
        amountMatched: true,
        receiverMatched: ocr.receiverMatched,
        imageHash,
        verifiedAt: now,
        message: `อ่านรายการในสลิปอัตโนมัติผ่าน (ยอดโอนตรง ${formatBahtPlain(ocr.matchedAmount ?? input.expectedAmount)}${ppSuffix})`,
      },
    };
  }

  // Case D: Valid Mini-QR, but OCR could not read text from image (e.g. stylized font / timeout)
  if (parsed) {
    return {
      ok: true,
      autoVerified: true,
      markPaid: true,
      effectiveQrPayload: parsed.rawPayload,
      verification: {
        verified: true,
        mode: 'qr_ref',
        sendingBankCode: parsed.sendingBankCode,
        sendingBankName: parsed.sendingBankName,
        transRef: parsed.transRef,
        verifiedAmount: null,
        ocrAmounts: ocr?.nonZeroAmounts,
        amountMatched: null,
        receiverMatched: ocr?.receiverMatched ?? null,
        imageHash,
        verifiedAt: now,
        message: `ตรวจเลขอ้างอิง QR อัตโนมัติสำเร็จ (${parsed.sendingBankName} · ${parsed.transRef})`,
      },
    };
  }

  // Case E: Neither Mini-QR nor OCR could verify the slip -> store for owner review without false auto-verify
  return {
    ok: true,
    autoVerified: false,
    markPaid: false,
    effectiveQrPayload,
    verification: {
      verified: false,
      mode: 'none',
      ocrAmounts: ocr?.nonZeroAmounts,
      amountMatched: ocr?.amountMatched ?? null,
      receiverMatched: ocr?.receiverMatched ?? null,
      imageHash,
      message: 'ไม่สามารถอ่านยอดเงินหรือ Mini-QR จากภาพสลิปได้ชัดเจน (รอเจ้าของบิลตรวจสอบ)',
    },
  };
}

export async function uploadPaymentSlipForSession(input: {
  session: Session;
  billId: string;
  personId: string;
  buffer: Buffer;
  mimeType: string;
  note?: string;
  qrPayload?: string;
}): Promise<
  | { status: 201; slip: PaymentSlipRecord; bill: BillState; ownerNotified: boolean }
  | { status: 400 | 403 | 404 | 409; error: string }
> {
  const { session, billId, personId, buffer, mimeType, note, qrPayload } = input;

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

  const autoCheck = await verifySlipAutomatically({
    buffer,
    mimeType,
    rawQrPayload: qrPayload,
    expectedAmount: amount,
    expectedPromptPay: bill.promptPayNumber,
  });

  if (!autoCheck.ok) {
    return { status: autoCheck.status, error: autoCheck.error };
  }

  const effectiveQrPayload = autoCheck.effectiveQrPayload;
  const slipId = crypto.randomUUID();
  const storagePath = await storeSlipBinary(slipId, billId, buffer, mimeType);
  const now = new Date().toISOString();
  const initialStatus: SlipStatus = autoCheck.autoVerified ? 'verified' : 'submitted';
  const cleanUserNote = note?.trim() || '';
  const encodedNote = serializeSlipNote(cleanUserNote, autoCheck.verification);

  const rowToStore: StoredSlipRow = {
    id: slipId,
    billId,
    personLegacyId: person.id,
    personName: person.name,
    uploadedByName: session.displayName,
    amount,
    storagePath,
    mimeType,
    note: cleanUserNote,
    status: initialStatus,
    createdAt: now,
    reviewedAt: autoCheck.autoVerified ? now : null,
    qrVerification: autoCheck.verification,
  };

  const supabase = getServerSupabase();
  const baseInsert = {
    id: slipId,
    bill_id: billId,
    person_legacy_id: person.id,
    person_name: person.name,
    uploaded_by_name: session.displayName,
    amount,
    storage_path: storagePath,
    mime_type: mimeType,
    note: encodedNote || null,
    status: initialStatus,
    reviewed_at: autoCheck.autoVerified ? now : null,
  };

  let insertRes = await supabase
    .from('payment_slips')
    .insert({
      ...baseInsert,
      qr_ref: autoCheck.verification.transRef ?? null,
      sending_bank_code: autoCheck.verification.sendingBankCode ?? null,
      sending_bank_name: autoCheck.verification.sendingBankName ?? null,
      qr_payload: effectiveQrPayload || null,
      verification_mode: autoCheck.verification.mode,
    })
    .select('id')
    .single();

  if (insertRes.error && isMissingColumnError(insertRes.error)) {
    insertRes = await supabase
      .from('payment_slips')
      .insert(baseInsert)
      .select('id')
      .single();
  }

  if (insertRes.error) {
    if (isMissingTableOrBucket(insertRes.error)) {
      const local = await readLocalSlips();
      await writeLocalSlips([rowToStore, ...local]);
    } else {
      throw new Error(formatSupabaseError(insertRes.error, 'ไม่สามารถบันทึกข้อมูลสลิปได้'));
    }
  }

  const updatedBill = autoCheck.markPaid
    ? await updatePersonPaidInBill(
        bill,
        person.id,
        true,
        autoCheck.autoVerified ? 'verified' : 'paid_by_slip'
      )
    : bill;

  const ownerName = extractBillOwnerName(bill);
  let ownerNotified = false;
  if (ownerName) {
    const detailText = autoCheck.autoVerified
      ? ` • ${autoCheck.verification.message || 'ตรวจสลิปอัตโนมัติผ่านแล้ว'}`
      : autoCheck.verification.amountMatched === false
        ? ` • ${autoCheck.verification.message || 'ยอดไม่ตรงกับบิล รอตรวจสอบ'}`
        : ' (รอเจ้าของบิลตรวจสอบ)';
    await dispatchNotificationToMember({
      recipientDisplayName: ownerName,
      senderName: session.displayName,
      billId,
      type: 'slip_uploaded',
      title: autoCheck.autoVerified
        ? `ได้รับสลิปยืนยันอัตโนมัติจาก ${person.name}`
        : `ได้รับสลิปรอตรวจสอบจาก ${person.name}`,
      body: `${person.name} แนบหลักฐานการโอนยอด ฿${amount.toLocaleString()} ในบิล "${bill.name}"${detailText}`,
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
    rows = data.map((row) => mapSupabaseSlipRow(row as Record<string, unknown>));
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
    return mapSupabaseSlipRow(data as Record<string, unknown>);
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

export async function reverifyExistingSlipAutomaticallyForSession(input: {
  session: Session;
  billId: string;
  slipId: string;
}): Promise<
  | { status: 200; slip: PaymentSlipRecord; bill: BillState }
  | { status: 400 | 403 | 404 | 409; error: string }
> {
  const { session, billId, slipId } = input;
  const billRes = await getBillDetailForSession(session, billId);
  if (billRes.status !== 200) {
    return { status: billRes.status, error: billRes.error };
  }

  const slip = await findSlipById(slipId);
  if (!slip || slip.billId !== billId) {
    return { status: 404, error: 'ไม่พบสลิปในบิลนี้' };
  }

  const allowed =
    canReviewPaymentSlip(session, billRes.bill) ||
    canUploadPaymentSlip(session, billRes.bill, slip.personName);
  if (!allowed) {
    return { status: 403, error: 'คุณไม่มีสิทธิ์ตรวจสลิปนี้' };
  }

  const buffer = await readSlipBinary(slip.storagePath);
  if (!buffer) {
    return { status: 404, error: 'ไม่พบไฟล์ภาพสลิปสำหรับตรวจสอบอัตโนมัติ' };
  }

  const autoCheck = await verifySlipAutomatically({
    buffer,
    mimeType: slip.mimeType,
    expectedAmount: slip.amount,
    expectedPromptPay: billRes.bill.promptPayNumber,
    excludeSlipId: slipId,
  });

  if (!autoCheck.ok) {
    return { status: autoCheck.status, error: autoCheck.error };
  }

  const now = new Date().toISOString();
  const nextStatus: SlipStatus = autoCheck.autoVerified ? 'verified' : 'submitted';
  const encodedNote = serializeSlipNote(slip.note, autoCheck.verification);
  const supabase = getServerSupabase();

  let updateRes = await supabase
    .from('payment_slips')
    .update({
      status: nextStatus,
      reviewed_at: autoCheck.autoVerified ? now : null,
      note: encodedNote || null,
      qr_ref: autoCheck.verification.transRef ?? null,
      sending_bank_code: autoCheck.verification.sendingBankCode ?? null,
      sending_bank_name: autoCheck.verification.sendingBankName ?? null,
      qr_payload: autoCheck.effectiveQrPayload || null,
      verification_mode: autoCheck.verification.mode,
    })
    .eq('id', slipId);

  if (updateRes.error && isMissingColumnError(updateRes.error)) {
    updateRes = await supabase
      .from('payment_slips')
      .update({
        status: nextStatus,
        reviewed_at: autoCheck.autoVerified ? now : null,
        note: encodedNote || null,
      })
      .eq('id', slipId);
  }

  if (updateRes.error) {
    if (isMissingTableOrBucket(updateRes.error)) {
      const local = await readLocalSlips();
      const next = local.map((item) =>
        item.id === slipId
          ? {
              ...item,
              status: nextStatus,
              reviewedAt: autoCheck.autoVerified ? now : null,
              qrVerification: autoCheck.verification,
            }
          : item
      );
      await writeLocalSlips(next);
    } else {
      throw new Error(formatSupabaseError(updateRes.error, 'ไม่สามารถบันทึกผลการตรวจสลิปได้'));
    }
  }

  const updatedBill = autoCheck.markPaid
    ? await updatePersonPaidInBill(billRes.bill, slip.personLegacyId, true, 'verified')
    : billRes.bill;

  return {
    status: 200,
    slip: toPublicRecord({
      ...slip,
      status: nextStatus,
      reviewedAt: autoCheck.autoVerified ? now : null,
      qrVerification: autoCheck.verification,
    }),
    bill: updatedBill,
  };
}

export async function verifyExistingSlipByQrForSession(input: {
  session: Session;
  billId: string;
  slipId: string;
  qrPayload: string;
}): Promise<
  | { status: 200; slip: PaymentSlipRecord; bill: BillState }
  | { status: 400 | 403 | 404 | 409; error: string }
> {
  const { session, billId, slipId, qrPayload } = input;
  const billRes = await getBillDetailForSession(session, billId);
  if (billRes.status !== 200) {
    return { status: billRes.status, error: billRes.error };
  }

  const slip = await findSlipById(slipId);
  if (!slip || slip.billId !== billId) {
    return { status: 404, error: 'ไม่พบสลิปในบิลนี้' };
  }

  const allowed =
    canReviewPaymentSlip(session, billRes.bill) ||
    canUploadPaymentSlip(session, billRes.bill, slip.personName);
  if (!allowed) {
    return { status: 403, error: 'คุณไม่มีสิทธิ์ตรวจสลิปนี้' };
  }

  const parsed = parseThaiSlipQr(qrPayload);
  if (!parsed) {
    return {
      status: 400,
      error: 'รหัส QR อ้างอิงไม่ถูกต้อง (ต้องเป็นข้อมูล Mini-QR มาตรฐานสลิปธนาคารไทยพร้อม CRC ครบถ้วน)',
    };
  }

  const buffer = await readSlipBinary(slip.storagePath);
  const qrCheck = await verifySlipAutomatically({
    buffer,
    mimeType: slip.mimeType,
    rawQrPayload: parsed.rawPayload,
    expectedAmount: slip.amount,
    expectedPromptPay: billRes.bill.promptPayNumber,
    excludeSlipId: slipId,
  });

  if (!qrCheck.ok) {
    return { status: qrCheck.status, error: qrCheck.error };
  }

  const now = new Date().toISOString();
  const nextStatus: SlipStatus = qrCheck.autoVerified ? 'verified' : 'submitted';
  const encodedNote = serializeSlipNote(slip.note, qrCheck.verification);
  const supabase = getServerSupabase();

  let updateRes = await supabase
    .from('payment_slips')
    .update({
      status: nextStatus,
      reviewed_at: qrCheck.autoVerified ? now : null,
      note: encodedNote || null,
      qr_ref: qrCheck.verification.transRef ?? null,
      sending_bank_code: qrCheck.verification.sendingBankCode ?? null,
      sending_bank_name: qrCheck.verification.sendingBankName ?? null,
      qr_payload: parsed.rawPayload,
      verification_mode: qrCheck.verification.mode,
    })
    .eq('id', slipId);

  if (updateRes.error && isMissingColumnError(updateRes.error)) {
    updateRes = await supabase
      .from('payment_slips')
      .update({
        status: nextStatus,
        reviewed_at: qrCheck.autoVerified ? now : null,
        note: encodedNote || null,
      })
      .eq('id', slipId);
  }

  if (updateRes.error) {
    if (isMissingTableOrBucket(updateRes.error)) {
      const local = await readLocalSlips();
      const next = local.map((item) =>
        item.id === slipId
          ? {
              ...item,
              status: nextStatus,
              reviewedAt: qrCheck.autoVerified ? now : null,
              qrVerification: qrCheck.verification,
            }
          : item
      );
      await writeLocalSlips(next);
    } else {
      throw new Error(formatSupabaseError(updateRes.error, 'ไม่สามารถบันทึกผลการตรวจ QR ได้'));
    }
  }

  const updatedBill = qrCheck.markPaid
    ? await updatePersonPaidInBill(billRes.bill, slip.personLegacyId, true, 'verified')
    : billRes.bill;

  return {
    status: 200,
    slip: toPublicRecord({
      ...slip,
      status: nextStatus,
      reviewedAt: qrCheck.autoVerified ? now : null,
      qrVerification: qrCheck.verification,
    }),
    bill: updatedBill,
  };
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
