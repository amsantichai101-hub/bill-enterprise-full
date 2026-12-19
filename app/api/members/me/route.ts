import { NextRequest, NextResponse } from 'next/server';
import { findKnownMember, updateMemberProfile } from '@/lib/server/members-store';
import { getServerSession, setSessionCookie } from '@/lib/server/session';
import { Session } from '@/lib/types';

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }
  if (session.role !== 'member') {
    return NextResponse.json(
      { error: 'โปรไฟล์ส่วนตัวรองรับเฉพาะบัญชีสมาชิก' },
      { status: 403 }
    );
  }

  try {
    const member = await findKnownMember(session.memberName);
    return NextResponse.json({
      member: member ?? {
        name: session.memberName,
        normalizedName: session.normalizedName,
        source: 'roster',
        hasPin: false,
        promptPayNumber: null,
        deviceCount: 0,
        pushEnabledCount: 0,
      },
    });
  } catch (err) {
    console.error('[members/me/GET]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลส่วนตัวได้' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }
  if (session.role !== 'member') {
    return NextResponse.json(
      { error: 'เฉพาะสมาชิกที่เข้าสู่ระบบเท่านั้นที่แก้ไขโปรไฟล์ตัวเองได้' },
      { status: 403 }
    );
  }

  try {
    const body = (await request.json()) as {
      name?: string;
      pin?: string;
      clearPin?: boolean;
      currentPin?: string;
      promptPayNumber?: string | null;
    };

    const result = await updateMemberProfile({
      targetName: session.memberName,
      nextName: typeof body.name === 'string' ? body.name : undefined,
      nextPin: typeof body.pin === 'string' ? body.pin : undefined,
      clearPin: Boolean(body.clearPin),
      currentPin: typeof body.currentPin === 'string' ? body.currentPin : undefined,
      promptPayNumber:
        body.promptPayNumber === null || typeof body.promptPayNumber === 'string'
          ? body.promptPayNumber
          : undefined,
      requireCurrentPin: true,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    const updatedSession: Session = {
      ...session,
      memberName: result.member.name,
      normalizedName: result.member.normalizedName,
      displayName: result.member.name,
    };

    const response = NextResponse.json({
      member: result.member,
      session: updatedSession,
      renamed: result.renamed,
    });

    if (result.renamed || result.member.name !== session.memberName) {
      setSessionCookie(response, updatedSession, request);
    }

    return response;
  } catch (err) {
    console.error('[members/me/PATCH]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถบันทึกข้อมูลส่วนตัวได้' },
      { status: 500 }
    );
  }
}
