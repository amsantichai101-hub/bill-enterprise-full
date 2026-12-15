import { NextRequest, NextResponse } from 'next/server';
import {
  isValidPushSubscription,
  listDevicesForMembers,
  upsertMemberDevice,
} from '@/lib/server/devices-store';
import { getPublicVapidKey } from '@/lib/server/notifications-store';
import { getServerSession } from '@/lib/server/session';

export async function GET() {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  try {
    const memberKey = session.role === 'admin' ? 'admin' : session.normalizedName;
    const devices = await listDevicesForMembers([memberKey]);
    return NextResponse.json({
      vapidPublicKey: getPublicVapidKey(),
      devices: devices.map((d) => ({
        id: d.id,
        deviceKey: d.deviceKey,
        hasPush: Boolean(d.pushSubscription),
        updatedAt: d.updatedAt,
      })),
    });
  } catch (err) {
    console.error('[devices/GET]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลอุปกรณ์ได้' },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  let body: { deviceKey?: string; pushSubscription?: unknown };
  try {
    body = (await request.json()) as { deviceKey?: string; pushSubscription?: unknown };
  } catch {
    return NextResponse.json({ error: 'รูปแบบข้อมูลไม่ถูกต้อง' }, { status: 400 });
  }

  const deviceKey = typeof body.deviceKey === 'string' ? body.deviceKey.trim() : '';
  if (!deviceKey || deviceKey.length < 8 || deviceKey.length > 128) {
    return NextResponse.json({ error: 'Device Key ไม่ถูกต้อง' }, { status: 400 });
  }

  let pushSubscription = undefined;
  if (body.pushSubscription === null) {
    pushSubscription = null;
  } else if (body.pushSubscription !== undefined) {
    if (!isValidPushSubscription(body.pushSubscription)) {
      return NextResponse.json({ error: 'ข้อมูล Push Subscription ไม่ถูกต้อง' }, { status: 400 });
    }
    pushSubscription = body.pushSubscription;
  }

  try {
    const memberDisplayName = session.role === 'admin' ? 'Admin' : session.displayName;
    const memberNormalizedName = session.role === 'admin' ? 'admin' : session.normalizedName;
    const result = await upsertMemberDevice({
      memberDisplayName,
      memberNormalizedName,
      deviceKey,
      pushSubscription,
      userAgent: request.headers.get('user-agent'),
    });

    return NextResponse.json({
      device: {
        id: result.device.id,
        deviceKey: result.device.deviceKey,
        hasPush: Boolean(result.device.pushSubscription),
        updatedAt: result.device.updatedAt,
      },
      storage: result.storage,
    });
  } catch (err) {
    console.error('[devices/POST]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถบันทึกอุปกรณ์ได้' },
      { status: 500 }
    );
  }
}
