import { revalidatePath } from 'next/cache';
import { NextRequest, NextResponse } from 'next/server';
import { BillState } from '@/lib/types';
import { listBillsForSession, saveBillForSession } from '@/lib/server/bills-repo';
import { getServerSession } from '@/lib/server/session';

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  try {
    const bills = await listBillsForSession(session);
    return NextResponse.json({ bills, session });
  } catch (err) {
    console.error('[bills/GET]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถโหลดรายการบิลได้' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  let body: BillState;
  try {
    body = (await request.json()) as BillState;
  } catch {
    return NextResponse.json({ error: 'รูปแบบข้อมูลบิลไม่ถูกต้อง' }, { status: 400 });
  }

  try {
    const result = await saveBillForSession(session, { ...body, id: undefined });
    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    revalidatePath('/history');
    revalidatePath('/report');
    revalidatePath('/combine');
    return NextResponse.json({ id: result.id, bill: result.bill, access: result.access }, { status: 201 });
  } catch (err) {
    console.error('[bills/POST]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถสร้างบิลได้' },
      { status: 500 }
    );
  }
}
