import { NextRequest, NextResponse } from 'next/server';
import { isBillCollectionOpen } from '@/lib/bill-helpers';
import { calculateBill } from '@/lib/calc';
import { extractBillOwnerName, normalizeMemberName } from '@/lib/rbac';
import { getBillDetailForSession } from '@/lib/server/bills-repo';
import { dispatchNotificationToMember } from '@/lib/server/notifications-store';
import { getServerSession } from '@/lib/server/session';
import { formatSupabaseError, getServerSupabase } from '@/lib/server/supabase';
import { BillState, NotifyBillResult } from '@/lib/types';

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  const { id } = await context.params;
  let body: { kind?: 'bill_sent' | 'follow_up'; targetNames?: string[] };
  try {
    body = (await request.json()) as { kind?: 'bill_sent' | 'follow_up'; targetNames?: string[] };
  } catch {
    return NextResponse.json({ error: 'รูปแบบคำขอไม่ถูกต้อง' }, { status: 400 });
  }

  const kind = body.kind === 'follow_up' ? 'follow_up' : 'bill_sent';
  const targetFilter = Array.isArray(body.targetNames)
    ? new Set(body.targetNames.map((n) => normalizeMemberName(n)).filter(Boolean))
    : null;

  try {
    const billRes = await getBillDetailForSession(session, id);
    if (billRes.status !== 200) {
      return NextResponse.json({ error: billRes.error }, { status: billRes.status });
    }
    if (!billRes.access.canEdit) {
      return NextResponse.json(
        { error: 'ส่งแจ้งเตือนได้เฉพาะเจ้าของบิลหรือแอดมินเท่านั้น' },
        { status: 403 }
      );
    }

    const bill = billRes.bill;
    if (!isBillCollectionOpen(bill)) {
      return NextResponse.json(
        { error: 'บิลนี้ปิดรับยอดชั่วคราวอยู่ (ยังไม่พร้อมเก็บ) กรุณาเปิดรับยอดก่อนส่งแจ้งเตือน' },
        { status: 400 }
      );
    }
    const ownerNorm = normalizeMemberName(extractBillOwnerName(bill));
    const calc = calculateBill(bill);
    const now = new Date().toISOString();

    const targets = calc.rows.filter((row) => {
      if (row.total <= 0) return false;
      const person = bill.people.find((p) => p.id === row.personId);
      if (!person || !person.active) return false;
      const pNorm = normalizeMemberName(person.name);
      if (!pNorm) return false;
      if (ownerNorm && pNorm === ownerNorm) return false;
      if (kind === 'follow_up' && person.isPaid) return false;
      if (targetFilter && targetFilter.size > 0 && !targetFilter.has(pNorm)) return false;
      return true;
    });

    if (targets.length === 0) {
      return NextResponse.json(
        {
          error:
            kind === 'follow_up'
              ? 'ไม่มีสมาชิกที่ค้างจ่ายในบิลนี้แล้ว'
              : 'ไม่พบสมาชิกที่ต้องส่งแจ้งเตือนในบิลนี้',
        },
        { status: 400 }
      );
    }

    let pushSentCount = 0;
    let pushFailedCount = 0;
    const recipients: string[] = [];

    for (const row of targets) {
      const amountLabel = row.total.toLocaleString(undefined, {
        minimumFractionDigits: 0,
        maximumFractionDigits: 2,
      });
      const title =
        kind === 'follow_up'
          ? `แจ้งเตือนค้างชำระ: ${bill.name}`
          : `บิลใหม่จาก ${extractBillOwnerName(bill) || session.displayName}: ${bill.name}`;
      const messageBody =
        kind === 'follow_up'
          ? `ยอดค้างของคุณคือ ฿${amountLabel} กดเปิดเพื่อสแกน QR และแนบสลิป`
          : `ยอดของคุณคือ ฿${amountLabel} กดเปิดเพื่อดูรายละเอียดและสแกน QR จ่ายเงิน`;

      const res = await dispatchNotificationToMember({
        recipientDisplayName: row.name,
        senderName: session.displayName,
        billId: id,
        type: kind,
        title,
        body: messageBody,
        url: `/bill/${id}/view`,
      });
      pushSentCount += res.pushSent;
      pushFailedCount += res.pushFailed;
      recipients.push(row.name);
    }

    // Persist sent status / lastRemindedAt on bills.data
    const targetPersonIds = new Set(targets.map((t) => t.personId));
    const nextStatus =
      kind === 'bill_sent' && (bill.status === 'draft' || bill.status === 'calculated' || !bill.status)
        ? 'sent'
        : bill.status || 'sent';

    const nextBill: BillState = {
      ...bill,
      status: nextStatus,
      sentAt: kind === 'bill_sent' ? now : bill.sentAt,
      people: bill.people.map((p) =>
        targetPersonIds.has(p.id) ? { ...p, lastRemindedAt: now } : p
      ),
    };

    const supabase = getServerSupabase();
    const { error: updateErr } = await supabase
      .from('bills')
      .update({ status: nextStatus, data: nextBill })
      .eq('id', id);

    if (updateErr) {
      throw new Error(formatSupabaseError(updateErr, 'ส่งแจ้งเตือนแล้วแต่อัปเดตสถานะบิลไม่สำเร็จ'));
    }

    const result: NotifyBillResult = {
      notifiedCount: recipients.length,
      pushSentCount,
      pushFailedCount,
      recipients,
      billStatus: nextStatus,
    };

    return NextResponse.json(result);
  } catch (err) {
    console.error('[bills/:id/notify]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถส่งแจ้งเตือนได้' },
      { status: 500 }
    );
  }
}
