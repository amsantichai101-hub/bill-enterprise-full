import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from '@/lib/server/session';
import {
  reverifyExistingSlipAutomaticallyForSession,
  reviewSlipForSession,
  verifyExistingSlipByQrForSession,
} from '@/lib/server/slips-store';

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string; slipId: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  const { id, slipId } = await context.params;
  let body: { decision?: string; action?: string; qrPayload?: string };
  try {
    body = (await request.json()) as { decision?: string; action?: string; qrPayload?: string };
  } catch {
    return NextResponse.json({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, { status: 400 });
  }

  if (body.action === 'auto_verify') {
    try {
      const res = await reverifyExistingSlipAutomaticallyForSession({
        session,
        billId: id,
        slipId,
      });
      if (res.status !== 200) {
        return NextResponse.json({ error: res.error }, { status: res.status });
      }
      return NextResponse.json({ slip: res.slip, bill: res.bill });
    } catch (err) {
      console.error('[bills/:id/slips/:slipId/PATCH auto_verify]', err);
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'ไม่สามารถตรวจสอบสลิปอัตโนมัติได้' },
        { status: 500 }
      );
    }
  }

  if (body.action === 'verify_qr') {
    const qrPayload = typeof body.qrPayload === 'string' ? body.qrPayload.trim() : '';
    if (!qrPayload) {
      return NextResponse.json({ error: 'กรุณาระบุรหัส QR อ้างอิงจากสลิป' }, { status: 400 });
    }

    try {
      const res = await verifyExistingSlipByQrForSession({
        session,
        billId: id,
        slipId,
        qrPayload,
      });
      if (res.status !== 200) {
        return NextResponse.json({ error: res.error }, { status: res.status });
      }
      return NextResponse.json({ slip: res.slip, bill: res.bill });
    } catch (err) {
      console.error('[bills/:id/slips/:slipId/PATCH verify_qr]', err);
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'ไม่สามารถตรวจสอบ QR อ้างอิงได้' },
        { status: 500 }
      );
    }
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
