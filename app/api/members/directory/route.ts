import { NextResponse } from 'next/server';
import { listKnownMembers } from '@/lib/server/members-store';
import { getServerSession } from '@/lib/server/session';

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  try {
    const { members } = await listKnownMembers();
    return NextResponse.json({
      names: members.map((m) => ({
        name: m.name,
        pushEnabled: (m.pushEnabledCount ?? 0) > 0,
        promptPayNumber: m.promptPayNumber ?? null,
      })),
    });
  } catch (err) {
    console.error('[members/directory/GET]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถโหลดรายชื่อสมาชิกได้' },
      { status: 500 }
    );
  }
}
