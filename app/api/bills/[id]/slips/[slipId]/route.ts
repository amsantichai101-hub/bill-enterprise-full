import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from '@/lib/server/session';
import { reviewSlipForSession } from '@/lib/server/slips-store';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string; slipId: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  const { id, slipId } = await context.params;
  let body: { decision?: string };
  try {
    body = (await request.json()) as { decision?: string };
  } catch {
    return NextResponse.json({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, { status: 400 });
  }

  if (body.decision !== 'verified' && body.decision !== 'rejected') {
    return NextResponse.json({ error: 'กรุณาระบุสถานะ verified หรือ rejected' }, { status: 400 });
  }

  try {
    const res = await reviewSlipForSession({
      session,
      billId: id,
      slipId,
      decision: body.decision,
    });
    if (res.status !== 200) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }
    return NextResponse.json({ slip: res.slip, bill: res.bill });
  } catch (err) {
    console.error('[bills/:id/slips/:slipId/PATCH]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถอัปเดตสถานะสลิปได้' },
      { status: 500 }
    );
  }
}
