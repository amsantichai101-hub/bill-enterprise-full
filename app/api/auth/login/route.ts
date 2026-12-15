import { NextRequest, NextResponse } from 'next/server';
import { normalizeMemberName } from '@/lib/rbac';
import {
  buildAdminSession,
  buildGuestSession,
  buildMemberSession,
  verifyAdminPassword,
} from '@/lib/server/auth-token';
import { listPublicBillOptions } from '@/lib/server/bills-repo';
import { upsertMemberDevice } from '@/lib/server/devices-store';
import { registerOrSignInMember } from '@/lib/server/members-store';
import { setSessionCookie } from '@/lib/server/session';

type LoginBody =
  | { mode: 'admin'; password?: string }
  | { mode: 'member'; name?: string; pin?: string; deviceKey?: string }
  | { mode: 'guest'; name?: string; billIds?: string[] };

export async function POST(request: NextRequest) {
  let body: LoginBody;
  try {
    body = (await request.json()) as LoginBody;
  } catch {
    return NextResponse.json({ error: 'รูปแบบคำขอไม่ถูกต้อง' }, { status: 400 });
  }

  try {
    if (body.mode === 'admin') {
      const password = typeof body.password === 'string' ? body.password : '';
      if (!verifyAdminPassword(password)) {
        return NextResponse.json({ error: 'รหัสผ่านแอดมินไม่ถูกต้อง' }, { status: 401 });
      }
      const session = buildAdminSession();
      const res = NextResponse.json({ session });
      setSessionCookie(res, session, request);
      return res;
    }

    if (body.mode === 'member') {
      const rawName = typeof body.name === 'string' ? body.name.trim() : '';
      const rawPin = typeof body.pin === 'string' ? body.pin.trim() : '';
      const rawDeviceKey = typeof body.deviceKey === 'string' ? body.deviceKey.trim() : '';

      const result = await registerOrSignInMember(rawName, rawPin || undefined);
      if (!result.ok) {
        return NextResponse.json(
          { code: result.code, error: result.error },
          { status: result.status }
        );
      }

      if (rawDeviceKey) {
        await upsertMemberDevice({
          memberDisplayName: result.member.name,
          memberNormalizedName: result.member.normalizedName,
          deviceKey: rawDeviceKey,
          userAgent: request.headers.get('user-agent'),
        }).catch((err) => console.error('[auth/login device upsert]', err));
      }

      const session = buildMemberSession(
        result.member.name,
        result.member.normalizedName,
        Date.now(),
        rawDeviceKey || undefined
      );
      const res = NextResponse.json({ session, isNew: result.isNew });
      setSessionCookie(res, session, request);
      return res;
    }

    if (body.mode === 'guest') {
      const rawName = typeof body.name === 'string' ? body.name.trim() : '';
      if (!rawName) {
        return NextResponse.json({ error: 'กรุณากรอกชื่อของคุณ' }, { status: 400 });
      }

      const requestedIds = Array.isArray(body.billIds)
        ? body.billIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : [];

      if (requestedIds.length === 0) {
        return NextResponse.json(
          { error: 'กรุณาเลือกบิลที่คุณเข้าร่วมอย่างน้อย 1 บิล' },
          { status: 400 }
        );
      }

      const validBills = await listPublicBillOptions();
      const validSet = new Set(validBills.map((b) => b.id));
      const matchedIds = Array.from(new Set(requestedIds.filter((id) => validSet.has(id))));

      if (matchedIds.length === 0) {
        return NextResponse.json({ error: 'ไม่พบบิลที่เลือกในระบบ' }, { status: 400 });
      }

      const session = buildGuestSession(rawName, normalizeMemberName(rawName), matchedIds);
      const res = NextResponse.json({ session });
      setSessionCookie(res, session, request);
      return res;
    }

    return NextResponse.json({ error: 'โหมดการเข้าสู่ระบบไม่ถูกต้อง' }, { status: 400 });
  } catch (err) {
    console.error('[auth/login]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'เกิดข้อผิดพลาดระหว่างเข้าสู่ระบบ' },
      { status: 500 }
    );
  }
}
