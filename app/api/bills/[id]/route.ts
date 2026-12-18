import { revalidatePath } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import { BillState } from '@/lib/types';
import {
  deleteBillForSession,
  getBillDetailForSession,
  saveBillForSession,
  setBillCollectionOpenForSession,
} from '@/lib/server/bills-repo';
import { getServerSession } from '@/lib/server/session';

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
    const result = await getBillDetailForSession(session, id);
    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ bill: result.bill, access: result.access, session });
  } catch (err) {
    console.error('[bills/:id/GET]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถโหลดบิลได้' },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  const { id } = await context.params;
  let body: BillState;
  try {
    body = (await request.json()) as BillState;
  } catch {
    return NextResponse.json({ error: 'รูปแบบข้อมูลบิลไม่ถูกต้อง' }, { status: 400 });
  }

  try {
    const result = await saveBillForSession(session, body, id);
    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    revalidatePath('/history');
    revalidatePath('/report');
    revalidatePath('/combine');
    revalidatePath(`/bill/${id}`);
    revalidatePath(`/bill/${id}/view`);
    return NextResponse.json({ id: result.id, bill: result.bill, access: result.access });
  } catch (err) {
    console.error('[bills/:id/PUT]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถบันทึกบิลได้' },
      { status: 500 }
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  const { id } = await context.params;
  let body: { isCollectionOpen?: unknown };
  try {
    body = (await request.json()) as { isCollectionOpen?: unknown };
  } catch {
    return NextResponse.json({ error: 'รูปแบบคำขอไม่ถูกต้อง' }, { status: 400 });
  }

  if (typeof body.isCollectionOpen !== 'boolean') {
    return NextResponse.json({ error: 'กรุณาระบุสถานะ isCollectionOpen เป็น true หรือ false' }, { status: 400 });
  }

  try {
    const result = await setBillCollectionOpenForSession(session, id, body.isCollectionOpen);
    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    revalidatePath('/history');
    revalidatePath('/report');
    revalidatePath('/combine');
    revalidatePath(`/bill/${id}`);
    revalidatePath(`/bill/${id}/view`);
    return NextResponse.json({
      id: result.id,
      isCollectionOpen: result.isCollectionOpen,
      bill: result.bill,
    });
  } catch (err) {
    console.error('[bills/:id/PATCH]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถอัปเดตสถานะการรับยอดได้' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  const { id } = await context.params;
  try {
    const result = await deleteBillForSession(session, id);
    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    revalidatePath('/history');
    revalidatePath('/report');
    revalidatePath('/combine');
    revalidatePath(`/bill/${id}`);
    return NextResponse.json({ deleted: true, id });
  } catch (err) {
    console.error('[bills/:id/DELETE]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถลบบิลได้' },
      { status: 500 }
    );
  }
}
