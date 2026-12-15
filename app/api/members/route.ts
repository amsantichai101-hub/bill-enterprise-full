import { NextRequest, NextResponse } from 'next/server';
import { canManageMembers } from '@/lib/rbac';
import {
  addRosterMember,
  listKnownMembers,
  removeRosterMember,
} from '@/lib/server/members-store';
import { getServerSession } from '@/lib/server/session';

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }
  if (!canManageMembers(session)) {
    return NextResponse.json({ error: 'เฉพาะแอดมินเท่านั้นที่จัดการรายชื่อได้' }, { status: 403 });
  }

  try {
    const data = await listKnownMembers();
    return NextResponse.json(data);
  } catch (err) {
    console.error('[members/GET]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถโหลดรายชื่อสมาชิกได้' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }
  if (!canManageMembers(session)) {
    return NextResponse.json({ error: 'เฉพาะแอดมินเท่านั้นที่เพิ่มรายชื่อได้' }, { status: 403 });
  }

  try {
    const body = (await request.json()) as { name?: string };
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    if (!name) {
      return NextResponse.json({ error: 'กรุณาระบุชื่อสมาชิก' }, { status: 400 });
    }
    const member = await addRosterMember(name);
    return NextResponse.json({ member }, { status: 201 });
  } catch (err) {
    console.error('[members/POST]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถเพิ่มรายชื่อสมาชิกได้' },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }
  if (!canManageMembers(session)) {
    return NextResponse.json({ error: 'เฉพาะแอดมินเท่านั้นที่ลบรายชื่อได้' }, { status: 403 });
  }

  const name = request.nextUrl.searchParams.get('name')?.trim() || '';
  if (!name) {
    return NextResponse.json({ error: 'กรุณาระบุชื่อที่ต้องการลบ' }, { status: 400 });
  }

  try {
    await removeRosterMember(name);
    return NextResponse.json({ deleted: true });
  } catch (err) {
    console.error('[members/DELETE]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถลบรายชื่อสมาชิกได้' },
      { status: 500 }
    );
  }
}
