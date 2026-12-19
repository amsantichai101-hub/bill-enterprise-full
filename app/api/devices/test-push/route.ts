import { NextRequest, NextResponse } from 'next/server';
import { sendTestPushForSession } from '@/lib/server/notifications-store';
import { getServerSession } from '@/lib/server/session';

export async function POST(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  let deviceKey: string | undefined;
  try {
    const body = (await request.json()) as { deviceKey?: string };
    if (typeof body?.deviceKey === 'string' && body.deviceKey.trim()) {
      deviceKey = body.deviceKey.trim();
    }
  } catch {
    // optional body
  }

  try {
    const result = await sendTestPushForSession(session, deviceKey);
    if (result.status !== 200) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json(result);
  } catch (err) {
    console.error('[devices/test-push/POST]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ส่งแจ้งเตือนทดสอบไม่สำเร็จ' },
      { status: 500 }
    );
  }
}
