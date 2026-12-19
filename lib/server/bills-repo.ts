import {
  BillAccess,
  BillListItem,
  BillState,
  BillStatus,
  Item,
  Person,
  PublicBillOption,
  Session,
} from '@/lib/types';
import {
  compareBillsByDateDesc,
  isBillCollectionOpen,
  resolveAutoBillStatus,
} from '@/lib/bill-helpers';
import { checkBillSavePermission, getBillAccess } from '@/lib/rbac';
import { formatSupabaseError, getServerSupabase } from '@/lib/server/supabase';

const VALID_STATUSES: BillStatus[] = ['draft', 'calculated', 'sent', 'pending', 'paid'];

function asBillStatus(value: unknown): BillStatus {
  return VALID_STATUSES.includes(value as BillStatus) ? (value as BillStatus) : 'draft';
}

export async function listPublicBillOptions(): Promise<PublicBillOption[]> {
  const supabase = getServerSupabase();
  const { data, error } = await supabase
    .from('bills')
    .select('id, name, event_date, created_at')
    .order('event_date', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(formatSupabaseError(error, 'ไม่สามารถดึงรายการบิลได้'));
  }

  return (data ?? [])
    .slice()
    .sort((a, b) =>
      compareBillsByDateDesc(
        { event_date: a.event_date ? String(a.event_date) : null, created_at: String(a.created_at || '') },
        { event_date: b.event_date ? String(b.event_date) : null, created_at: String(b.created_at || '') }
      )
    )
    .map((row) => ({
      id: String(row.id),
      name: String(row.name || 'ไม่ระบุชื่อบิล'),
      eventDate: row.event_date ? String(row.event_date) : null,
    }));
}

export async function listBillsForSession(session: Session): Promise<BillListItem[]> {
  const supabase = getServerSupabase();
  const { data, error } = await supabase
    .from('bills')
    .select('id, name, event_date, created_at, data, owner_name, status, promptpay_number')
    .order('event_date', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false });

  if (error) {
    throw new Error(formatSupabaseError(error, 'ไม่สามารถดึงรายการบิลได้'));
  }

  const rows = data ?? [];
  const result: BillListItem[] = [];

  for (const row of rows) {
    const access = getBillAccess(session, row);
    if (!access.canView) continue;

    result.push({
      id: String(row.id),
      name: String(row.name || 'ไม่ระบุชื่อรายการ'),
      event_date: row.event_date ? String(row.event_date) : null,
      created_at: String(row.created_at),
      owner_name: row.owner_name ? String(row.owner_name) : row.data?.ownerName || null,
      status: asBillStatus(row.status || row.data?.status),
      is_collection_open: isBillCollectionOpen(row.data as BillState | null),
      promptpay_number: row.promptpay_number
        ? String(row.promptpay_number)
        : row.data?.promptPayNumber || null,
      data: (row.data as BillState | null) ?? null,
      access,
    });
  }

  result.sort(compareBillsByDateDesc);
  return result;
}

async function loadRawBillDetail(id: string): Promise<BillState | null> {
  const supabase = getServerSupabase();
  const billRes = await supabase.from('bills').select('*').eq('id', id).maybeSingle();

  if (billRes.error) {
    throw new Error(formatSupabaseError(billRes.error, 'ไม่สามารถโหลดข้อมูลบิลได้'));
  }
  if (!billRes.data) {
    return null;
  }

  const [peopleRes, itemsRes, participantsRes] = await Promise.all([
    supabase.from('bill_people').select('*').eq('bill_id', id),
    supabase.from('bill_items').select('*').eq('bill_id', id),
    supabase.from('bill_item_participants').select('*').eq('bill_id', id),
  ]);

  if (peopleRes.error) throw new Error(formatSupabaseError(peopleRes.error, 'ไม่สามารถโหลดรายชื่อคนในบิลได้'));
  if (itemsRes.error) throw new Error(formatSupabaseError(itemsRes.error, 'ไม่สามารถโหลดรายการในบิลได้'));
  if (participantsRes.error) throw new Error(formatSupabaseError(participantsRes.error, 'ไม่สามารถโหลดผู้ร่วมหารได้'));

  const people = peopleRes.data ?? [];
  const items = itemsRes.data ?? [];
  const participants = participantsRes.data ?? [];

  const mappedPeople: Person[] = people.map((p) => ({
    id: String(p.legacy_id || p.id),
    name: String(p.name || ''),
    active: p.is_active ?? true,
    drinkTier: p.drink_tier || 'mid',
    note: p.note || '',
    isPaid: p.is_paid ?? false,
  }));

  const personDbIdToLegacyId = Object.fromEntries(
    people.map((p) => [String(p.id), String(p.legacy_id || p.id)])
  );

  const participantMap = participants.reduce<Record<string, string[]>>((acc, row) => {
    const personLegacyId = personDbIdToLegacyId[String(row.person_id)];
    if (!personLegacyId) return acc;
    const itemKey = String(row.item_id);
    if (!acc[itemKey]) acc[itemKey] = [];
    acc[itemKey].push(personLegacyId);
    return acc;
  }, {});

  const mappedItems: Item[] = items.map((item) => ({
    id: String(item.legacy_id || item.id),
    name: String(item.name || ''),
    category: item.category || 'food',
    qty: Number(item.qty ?? 1),
    unitPrice: Number(item.unit_price ?? 0),
    discountPercent: Number(item.discount_percent ?? 0),
    splitMode: item.split_mode || 'all',
    participantIds: participantMap[String(item.id)] ?? [],
    ownerId: item.owner_person_id ? personDbIdToLegacyId[String(item.owner_person_id)] : undefined,
    note: item.note || '',
  }));

  const snapshot = billRes.data.data as BillState | null;
  const finalState: BillState = snapshot
    ? {
        ...snapshot,
        id: String(billRes.data.id),
        name: String(billRes.data.name || snapshot.name || ''),
        eventDate: billRes.data.event_date || snapshot.eventDate || '',
        ownerName: billRes.data.owner_name || snapshot.ownerName || '',
        status: asBillStatus(billRes.data.status || snapshot.status),
        isCollectionOpen: isBillCollectionOpen(snapshot),
        promptPayNumber: billRes.data.promptpay_number || snapshot.promptPayNumber || '',
        people: snapshot.people?.length ? snapshot.people : mappedPeople,
        items: snapshot.items?.length ? snapshot.items : mappedItems,
      }
    : {
        id: String(billRes.data.id),
        name: String(billRes.data.name || ''),
        eventDate: billRes.data.event_date ? String(billRes.data.event_date) : '',
        ownerName: billRes.data.owner_name ? String(billRes.data.owner_name) : '',
        status: asBillStatus(billRes.data.status),
        isCollectionOpen: true,
        promptPayNumber: billRes.data.promptpay_number ? String(billRes.data.promptpay_number) : '',
        people: mappedPeople,
        items: mappedItems,
        settings: {
          taxPercent: 0,
          servicePercent: 0,
          overallDiscount: 0,
          sharedPool: 0,
          currency: 'THB',
        },
      };

  return finalState;
}

export async function getBillDetailForSession(
  session: Session,
  id: string
): Promise<
  | { status: 200; bill: BillState; access: BillAccess }
  | { status: 403; error: string }
  | { status: 404; error: string }
> {
  const bill = await loadRawBillDetail(id);
  if (!bill) {
    return { status: 404, error: 'ไม่พบบิลนี้ในระบบ' };
  }

  const access = getBillAccess(session, bill);
  if (!access.canView) {
    return {
      status: 403,
      error: 'คุณไม่มีสิทธิ์เข้าดูบิลนี้ (ต้องมีชื่อเป็นผู้จ่ายหรือผู้เข้าร่วมในบิล)',
    };
  }

  return { status: 200, bill, access };
}

export function validateBillInput(state: BillState): string | null {
  if (!state || typeof state !== 'object') {
    return 'ข้อมูลบิลไม่ถูกต้อง';
  }
  if (!state.name || !state.name.trim()) {
    return 'กรุณาระบุชื่อบิล';
  }
  if (!Array.isArray(state.people) || state.people.length === 0) {
    return 'กรุณาเพิ่มรายชื่อคนอย่างน้อย 1 คน';
  }
  if (state.people.some((p) => !p.name || !p.name.trim())) {
    return 'กรุณาระบุชื่อคนให้ครบทุกรายการ';
  }
  if (!Array.isArray(state.items) || state.items.length === 0) {
    return 'กรุณาเพิ่มรายการอย่างน้อย 1 รายการ';
  }
  if (state.items.some((it) => !it.name || !it.name.trim())) {
    return 'กรุณาระบุชื่อรายการให้ครบทุกรายการ';
  }
  if (state.attachedImage && state.attachedImage.length > 2_500_000) {
    return 'รูปแนบมีขนาดใหญ่เกิน 2MB กรุณาย่อรูปก่อนบันทึก';
  }
  return null;
}

export async function saveBillForSession(
  session: Session,
  input: BillState,
  explicitBillId?: string
): Promise<
  | { status: 200; id: string; bill: BillState; access: BillAccess }
  | { status: 400 | 401 | 403 | 404; error: string }
> {
  const targetId = explicitBillId || input.id;
  const existing = targetId ? await loadRawBillDetail(targetId) : null;

  if (targetId && !existing) {
    return { status: 404, error: 'ไม่พบบิลที่ต้องการแก้ไข' };
  }

  const perm = checkBillSavePermission(session, existing);
  if (!perm.allowed) {
    return { status: perm.status, error: perm.reason };
  }

  const sanitized: BillState = {
    ...input,
    id: targetId || undefined,
    name: input.name.trim(),
    eventDate: input.eventDate || new Date().toISOString().slice(0, 10),
    ownerName:
      session.role === 'member'
        ? session.memberName
        : (input.ownerName ?? '').trim(),
    promptPayNumber: (input.promptPayNumber ?? '').trim(),
    status: asBillStatus(input.status),
    isCollectionOpen: input.isCollectionOpen !== false,
    people: (input.people ?? []).map((p) => ({
      ...p,
      name: p.name.trim(),
    })),
    items: (input.items ?? []).map((it) => ({
      ...it,
      name: it.name.trim(),
    })),
  };

  const validationError = validateBillInput(sanitized);
  if (validationError) {
    return { status: 400, error: validationError };
  }

  // Automatically update bill status to 'paid' ('เก็บเงินเรียบร้อยแล้ว') when everyone owing has paid
  sanitized.status = resolveAutoBillStatus(sanitized);

  const supabase = getServerSupabase();
  const billPayload = {
    name: sanitized.name,
    event_date: sanitized.eventDate,
    owner_name: sanitized.ownerName || null,
    status: sanitized.status,
    promptpay_number: sanitized.promptPayNumber || null,
    data: sanitized,
  };

  let billId = targetId;

  if (billId) {
    const updateRes = await supabase.from('bills').update(billPayload).eq('id', billId);
    if (updateRes.error) {
      throw new Error(`[Update Bill] ${formatSupabaseError(updateRes.error, 'อัปเดตบิลไม่สำเร็จ')}`);
    }

    const delPart = await supabase.from('bill_item_participants').delete().eq('bill_id', billId);
    if (delPart.error) throw new Error(`[Delete Participants] ${formatSupabaseError(delPart.error, 'ลบผู้ร่วมหารไม่สำเร็จ')}`);

    const delItems = await supabase.from('bill_items').delete().eq('bill_id', billId);
    if (delItems.error) throw new Error(`[Delete Items] ${formatSupabaseError(delItems.error, 'ลบรายการเดิมไม่สำเร็จ')}`);

    const delPeople = await supabase.from('bill_people').delete().eq('bill_id', billId);
    if (delPeople.error) throw new Error(`[Delete People] ${formatSupabaseError(delPeople.error, 'ลบรายชื่อคนเดิมไม่สำเร็จ')}`);
  } else {
    const insertRes = await supabase
      .from('bills')
      .insert(billPayload)
      .select('id')
      .single();

    if (insertRes.error || !insertRes.data?.id) {
      throw new Error(`[Insert Bill] ${formatSupabaseError(insertRes.error, 'No ID returned')}`);
    }
    billId = String(insertRes.data.id);
    sanitized.id = billId;

    await supabase.from('bills').update({ data: sanitized }).eq('id', billId);
  }

  let peopleMap: Record<string, string> = {};
  if (sanitized.people.length > 0) {
    const peopleRows = sanitized.people.map((p) => ({
      legacy_id: p.id,
      bill_id: billId,
      name: p.name,
      drink_tier: p.drinkTier || 'mid',
      is_active: p.active ?? true,
      is_paid: p.isPaid ?? false,
      note: p.note || null,
    }));

    const { data: insertedPeople, error: peopleError } = await supabase
      .from('bill_people')
      .insert(peopleRows)
      .select('id, legacy_id');

    if (peopleError) {
      throw new Error(`[Insert People] ${formatSupabaseError(peopleError, 'บันทึกรายชื่อคนไม่สำเร็จ')}`);
    }

    peopleMap = Object.fromEntries(
      (insertedPeople ?? []).map((p) => [String(p.legacy_id), String(p.id)])
    );
  }

  let itemMap: Record<string, string> = {};
  if (sanitized.items.length > 0) {
    const itemRows = sanitized.items.map((item) => ({
      legacy_id: item.id,
      bill_id: billId,
      name: item.name,
      category: item.category || 'food',
      qty: item.qty || 1,
      unit_price: item.unitPrice || 0,
      discount_percent: item.discountPercent || 0,
      split_mode: item.splitMode || 'all',
      owner_person_id: item.ownerId ? peopleMap[item.ownerId] ?? null : null,
      note: item.note || null,
    }));

    const { data: insertedItems, error: itemError } = await supabase
      .from('bill_items')
      .insert(itemRows)
      .select('id, legacy_id');

    if (itemError) {
      throw new Error(`[Insert Items] ${formatSupabaseError(itemError, 'บันทึกรายการไม่สำเร็จ')}`);
    }

    itemMap = Object.fromEntries(
      (insertedItems ?? []).map((i) => [String(i.legacy_id), String(i.id)])
    );
  }

  if (sanitized.items.length > 0) {
    const participantRows = sanitized.items
      .flatMap((item) =>
        (item.participantIds ?? []).map((personId) => ({
          bill_id: billId,
          item_id: itemMap[item.id],
          person_id: peopleMap[personId],
        }))
      )
      .filter((row) => Boolean(row.item_id && row.person_id));

    if (participantRows.length > 0) {
      const { error: partError } = await supabase
        .from('bill_item_participants')
        .insert(participantRows);

      if (partError) {
        throw new Error(`[Insert Participants] ${formatSupabaseError(partError, 'บันทึกผู้ร่วมหารไม่สำเร็จ')}`);
      }
    }
  }

  const access = getBillAccess(session, sanitized);
  return { status: 200, id: billId, bill: sanitized, access };
}

export async function setBillCollectionOpenForSession(
  session: Session,
  id: string,
  isCollectionOpen: boolean
): Promise<
  | { status: 200; id: string; isCollectionOpen: boolean; bill: BillState }
  | { status: 403 | 404; error: string }
> {
  const existing = await loadRawBillDetail(id);
  if (!existing) {
    return { status: 404, error: 'ไม่พบบิลที่ต้องการอัปเดต' };
  }

  const access = getBillAccess(session, existing);
  if (!access.canEdit) {
    return { status: 403, error: 'เปลี่ยนสถานะการรับยอดได้เฉพาะเจ้าของบิลหรือแอดมินเท่านั้น' };
  }

  const nextBill: BillState = {
    ...existing,
    isCollectionOpen,
  };

  const supabase = getServerSupabase();
  const { error } = await supabase
    .from('bills')
    .update({ data: nextBill })
    .eq('id', id);

  if (error) {
    throw new Error(`[Toggle Bill Collection] ${formatSupabaseError(error, 'ไม่สามารถอัปเดตสถานะการรับยอดได้')}`);
  }

  return { status: 200, id, isCollectionOpen, bill: nextBill };
}

export async function deleteBillForSession(
  session: Session,
  id: string
): Promise<{ status: 200 } | { status: 403 | 404; error: string }> {
  const existing = await loadRawBillDetail(id);
  if (!existing) {
    return { status: 404, error: 'ไม่พบบิลที่ต้องการลบ' };
  }

  const access = getBillAccess(session, existing);
  if (!access.canDelete) {
    return { status: 403, error: 'ลบได้เฉพาะเจ้าของบิลหรือแอดมินเท่านั้น' };
  }

  const supabase = getServerSupabase();

  // Best-effort cleanup of uploaded payment slip binaries in Supabase Storage before cascade delete
  try {
    const { data: slipRows } = await supabase
      .from('payment_slips')
      .select('storage_path')
      .eq('bill_id', id);
    const storagePaths = (slipRows ?? [])
      .map((r) => String(r.storage_path || ''))
      .filter((p) => p.startsWith('supabase:'))
      .map((p) => p.slice('supabase:'.length));
    if (storagePaths.length > 0) {
      await supabase.storage.from('payment-slips').remove(storagePaths);
    }
  } catch {
    // Ignore storage cleanup error if payment_slips table/bucket is unavailable
  }

  const { data: deletedRows, error } = await supabase
    .from('bills')
    .delete()
    .eq('id', id)
    .select('id');

  if (error) {
    throw new Error(`[Delete Bill] ${formatSupabaseError(error, 'ลบบิลไม่สำเร็จ')}`);
  }

  if (!deletedRows || deletedRows.length === 0) {
    throw new Error('ไม่สามารถลบบิลออกจากฐานข้อมูลได้ (กรุณาตรวจสอบสิทธิ์หรือ SUPABASE_SERVICE_ROLE_KEY)');
  }

  return { status: 200 };
}
