import { BillState } from '@/lib/types';
import { supabase } from '@/lib/supabase';

export async function getBills() {
  return supabase
    .from('bills')
    .select('id, name, event_date, created_at, data, owner_name, status, promptpay_number')
    .order('created_at', { ascending: false });
}

export async function getBillDetail(id: string) {
  const billRes = await supabase
    .from('bills')
    .select('*')
    .eq('id', id)
    .single();

  if (billRes.error || !billRes.data) {
    return { data: null, error: billRes.error };
  }

  const peopleRes = await supabase
    .from('bill_people')
    .select('*')
    .eq('bill_id', id);

  const itemsRes = await supabase
    .from('bill_items')
    .select('*')
    .eq('bill_id', id);

  const participantsRes = await supabase
    .from('bill_item_participants')
    .select('*')
    .eq('bill_id', id);

  const people = peopleRes.data || [];
  const items = itemsRes.data || [];
  const participants = participantsRes.data || [];

  const mappedPeople = people.map((p: any) => ({
    id: p.legacy_id || p.id,
    name: p.name,
    active: p.is_active ?? true,
    drinkTier: p.drink_tier || 'mid',
    note: p.note || '',
    isPaid: p.is_paid ?? false, // [NEW] ดึงสถานะการจ่ายเงินจาก Database
  }));

  const personDbIdToLegacyId = Object.fromEntries(
    people.map((p: any) => [p.id, p.legacy_id || p.id])
  );

  const participantMap = participants.reduce((acc: Record<string, string[]>, row: any) => {
    const personLegacyId = personDbIdToLegacyId[row.person_id];
    if (!personLegacyId) return acc;

    if (!acc[row.item_id]) {
      acc[row.item_id] = [];
    }

    acc[row.item_id].push(personLegacyId);
    return acc;
  }, {});

  const mappedItems = items.map((item: any) => ({
    id: item.legacy_id || item.id,
    name: item.name,
    category: item.category || 'food',
    qty: item.qty ?? 1,
    unitPrice: Number(item.unit_price ?? 0),
    discountPercent: Number(item.discount_percent ?? 0),
    splitMode: item.split_mode || 'all',
    participantIds: participantMap[item.id] || [],
    ownerId: item.owner_person_id
      ? personDbIdToLegacyId[item.owner_person_id] || undefined
      : undefined,
    note: item.note || '',
  }));

  const snapshot = billRes.data.data;

  const finalState: BillState = snapshot
    ? {
        ...snapshot,
        id: billRes.data.id,
        name: billRes.data.name,
        eventDate: billRes.data.event_date || snapshot.eventDate,
      }
    : {
        id: billRes.data.id,
        name: billRes.data.name || '',
        eventDate: billRes.data.event_date || '',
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

  if (!finalState.ownerName) finalState.ownerName = billRes.data.owner_name || '';
  if (!finalState.status) finalState.status = billRes.data.status || 'draft';
  if (!finalState.promptPayNumber) finalState.promptPayNumber = billRes.data.promptpay_number || '';

  if (!finalState.people || finalState.people.length === 0) {
    finalState.people = mappedPeople;
  }

  if (!finalState.items || finalState.items.length === 0) {
    finalState.items = mappedItems;
  }

  return {
    data: finalState,
    error: peopleRes.error || itemsRes.error || participantsRes.error || null,
  };
}

export async function saveBill(state: BillState) {
  // 1. เตรียมข้อมูลบิล
  const billPayload = {
    name: state.name || 'Untitled Bill',
    event_date: state.eventDate || new Date().toISOString().slice(0, 10),
    owner_name: state.ownerName || null,
    status: state.status || 'draft',
    promptpay_number: state.promptPayNumber || null,
    data: state, 
  };

  let billId = state.id;

  // 2. Insert หรือ Update บิลหลัก
  if (billId) {
    const { error } = await supabase
      .from('bills')
      .update(billPayload)
      .eq('id', billId);

    if (error) throw new Error(`[Update Bill] ${error.message || JSON.stringify(error)}`);

    // ล้างข้อมูลความสัมพันธ์เก่าทิ้งทั้งหมดก่อนสร้างใหม่
    await supabase.from('bill_item_participants').delete().eq('bill_id', billId);
    await supabase.from('bill_items').delete().eq('bill_id', billId);
    await supabase.from('bill_people').delete().eq('bill_id', billId);
  } else {
    const { data, error } = await supabase
      .from('bills')
      .insert(billPayload)
      .select('id')
      .single();

    if (error) throw new Error(`[Insert Bill] ${error.message || JSON.stringify(error)}`);
    if (!data) throw new Error('[Insert Bill] No ID returned from database');
    billId = data.id;
  }

  // 3. จัดการข้อมูลคน (People) - ทำเฉพาะเมื่อมีคน
  let peopleMap: Record<string, any> = {};
  if (state.people && state.people.length > 0) {
    const peopleRows = state.people.map((p: any) => ({
      legacy_id: p.id,
      bill_id: billId,
      name: p.name || 'Unnamed',
      drink_tier: p.drinkTier || 'mid',
      is_active: p.active ?? true,
      is_paid: p.isPaid ?? false, // [NEW] บันทึกสถานะการจ่ายเงินลง Database
      note: p.note || null,
    }));

    const { data: insertedPeople, error: peopleError } = await supabase
      .from('bill_people')
      .insert(peopleRows)
      .select('id, legacy_id');

    if (peopleError) throw new Error(`[Insert People] ${peopleError.message || JSON.stringify(peopleError)}`);

    peopleMap = Object.fromEntries(
      (insertedPeople || []).map((p: any) => [p.legacy_id, p.id])
    );
  }

  // 4. จัดการข้อมูลรายการบิล (Items) - ทำเฉพาะเมื่อมีรายการ
  let itemMap: Record<string, any> = {};
  if (state.items && state.items.length > 0) {
    const itemRows = state.items.map((item) => ({
      legacy_id: item.id,
      bill_id: billId,
      name: item.name || 'Unnamed Item',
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

    if (itemError) throw new Error(`[Insert Items] ${itemError.message || JSON.stringify(itemError)}`);

    itemMap = Object.fromEntries(
      (insertedItems || []).map((i: any) => [i.legacy_id, i.id])
    );
  }

  // 5. จัดการความสัมพันธ์คนกับรายการ (Participants)
  if (state.items && state.items.length > 0) {
    const participantRows = state.items
      .flatMap((item) =>
        (item.participantIds || []).map((personId) => ({
          bill_id: billId,
          item_id: itemMap[item.id],
          person_id: peopleMap[personId],
        }))
      )
      // กรองเอาเฉพาะข้อมูลที่มี id ตรงกันจริงๆ เพื่อป้องกัน Foreign Key Error
      .filter((x) => x.item_id != null && x.person_id != null);

    // Insert เฉพาะเมื่อมี Array ไม่ใช่ค่าว่าง
    if (participantRows.length > 0) {
      const { error: partError } = await supabase
        .from('bill_item_participants')
        .insert(participantRows);

      if (partError) throw new Error(`[Insert Participants] ${partError.message || JSON.stringify(partError)}`);
    }
  }

  return billId;
}