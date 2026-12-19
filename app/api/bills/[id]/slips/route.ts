import { NextRequest, NextResponse } from 'next/server';
import { getBillDetailForSession } from '@/lib/server/bills-repo';
import { getServerSession } from '@/lib/server/session';
import { listSlipsForBill, uploadPaymentSlipForSession } from '@/lib/server/slips-store';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  const { id } = await context.params;
  try {
    const billRes = await getBillDetailForSession(session, id);
    if (billRes.status !== 200) {
      return NextResponse.json({ error: billRes.error }, { status: billRes.status });
    }
    const slips = await listSlipsForBill(session, billRes.bill);
    return NextResponse.json({ slips });
  } catch (err) {
    console.error('[bills/:id/slips/GET]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถโหลดรายการสลิปได้' },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  const { id } = await context.params;
  try {
    const formData = await request.formData();
    const personId = String(formData.get('personId') || '').trim();
    const note = String(formData.get('note') || '').trim();
    const qrPayload = String(formData.get('qrPayload') || '').trim();
    const file = formData.get('file');

    if (!personId) {
      return NextResponse.json({ error: 'กรุณาระบุชื่อผู้โอนในบิล' }, { status: 400 });
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'กรุณาแนบไฟล์ภาพหลักฐานการโอน' }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const mimeType = file.type || 'image/jpeg';

    const result = await uploadPaymentSlipForSession({
      session,
      billId: id,
      personId,
      buffer,
      mimeType,
      note,
      qrPayload: qrPayload || undefined,
    });

    if (result.status !== 201) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json(
      {
        slip: result.slip,
        bill: result.bill,
        ownerNotified: result.ownerNotified,
      },
      { status: 201 }
    );
  } catch (err) {
    console.error('[bills/:id/slips/POST]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถอัปโหลดสลิปได้' },
      { status: 500 }
    );
  }
}
