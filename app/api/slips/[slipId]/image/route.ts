import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from '@/lib/server/session';
import { getSlipImageForSession } from '@/lib/server/slips-store';

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ slipId: string }> }
) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'กรุณาเข้าสู่ระบบก่อน' }, { status: 401 });
  }

  const { slipId } = await context.params;
  try {
    const res = await getSlipImageForSession(session, slipId);
    if (res.status !== 200) {
      return NextResponse.json({ error: res.error }, { status: res.status });
    }
    return new NextResponse(new Uint8Array(res.buffer), {
      status: 200,
      headers: {
        'Content-Type': res.mimeType,
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('[slips/:slipId/image]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถโหลดภาพสลิปได้' },
      { status: 500 }
    );
  }
}
