import { NextRequest, NextResponse } from 'next/server';
import {
  listNotificationsForSession,
  markNotificationsReadForSession,
} from '@/lib/server/notifications-store';
import { getServerSession } from '@/lib/server/session';

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  try {
    const data = await listNotificationsForSession(session);
    return NextResponse.json(data);
  } catch (err) {
    console.error('[notifications/GET]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถโหลดการแจ้งเตือนได้' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  let ids: string[] | undefined;
  try {
    const body = (await request.json().catch(() => ({}))) as { ids?: unknown };
    if (Array.isArray(body.ids)) {
      ids = body.ids.filter((id): id is string => typeof id === 'string' && id.length > 0);
    }
  } catch {
    ids = undefined;
  }

  try {
    await markNotificationsReadForSession(session, ids);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[notifications/PATCH]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถอัปเดตการแจ้งเตือนได้' },
      { status: 500 }
    );
  }
}
