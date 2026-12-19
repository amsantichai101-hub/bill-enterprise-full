import { NextRequest, NextResponse } from 'next/server';
import { canManageMembers } from '@/lib/rbac';
import {
  addRosterMember,
  listKnownMembers,
  removeRosterMember,
  updateMemberProfile,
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
    const body = (await request.json()) as {
      name?: string;
      pin?: string;
      promptPayNumber?: string;
    };
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const pin = typeof body?.pin === 'string' ? body.pin.trim() : undefined;
    const promptPayNumber =
      typeof body?.promptPayNumber === 'string' ? body.promptPayNumber.trim() : undefined;

    if (!name) {
      return NextResponse.json({ error: 'กรุณาระบุชื่อสมาชิก' }, { status: 400 });
    }
    const member = await addRosterMember(name, pin, promptPayNumber);
    return NextResponse.json({ member }, { status: 201 });
  } catch (err) {
    console.error('[members/POST]', err);
    const msg = err instanceof Error ? err.message : 'ไม่สามารถเพิ่มรายชื่อสมาชิกได้';
    const isClientErr =
      msg.includes('PIN') || msg.includes('พร้อมเพย์') || msg.includes('ชื่อเล่น');
    return NextResponse.json({ error: msg }, { status: isClientErr ? 400 : 500 });
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }
  if (!canManageMembers(session)) {
    return NextResponse.json({ error: 'เฉพาะแอดมินเท่านั้นที่แก้ไขข้อมูลสมาชิกได้' }, { status: 403 });
  }

  try {
    const body = (await request.json()) as {
      targetName?: string;
      name?: string;
      pin?: string;
      clearPin?: boolean;
      promptPayNumber?: string | null;
    };

    const targetName = typeof body?.targetName === 'string' ? body.targetName.trim() : '';
    if (!targetName) {
      return NextResponse.json({ error: 'กรุณาระบุสมาชิกที่ต้องการแก้ไข' }, { status: 400 });
    }

    const result = await updateMemberProfile({
      targetName,
      nextName: typeof body.name === 'string' ? body.name : undefined,
      nextPin: typeof body.pin === 'string' ? body.pin : undefined,
      clearPin: Boolean(body.clearPin),
      promptPayNumber:
        body.promptPayNumber === null || typeof body.promptPayNumber === 'string'
          ? body.promptPayNumber
          : undefined,
      requireCurrentPin: false,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({ member: result.member, renamed: result.renamed });
  } catch (err) {
    console.error('[members/PATCH]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถแก้ไขข้อมูลสมาชิกได้' },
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
