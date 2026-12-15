import { NextRequest, NextResponse } from 'next/server';
import { buildPromptPayQrUrl } from '@/lib/promptpay';
import { getServerSession } from '@/lib/server/session';

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const id = request.nextUrl.searchParams.get('id');
  const amount = request.nextUrl.searchParams.get('amount');
  const targetUrl = buildPromptPayQrUrl(id, amount);

  if (!targetUrl) {
    return NextResponse.json({ error: 'Invalid PromptPay ID or amount' }, { status: 400 });
  }

  try {
    const upstream = await fetch(targetUrl, {
      signal: AbortSignal.timeout(8000),
    });
    if (!upstream.ok) {
      return NextResponse.json({ error: 'Failed to generate QR' }, { status: 502 });
    }
    const arrayBuffer = await upstream.arrayBuffer();
    return new NextResponse(arrayBuffer, {
      headers: {
        'Content-Type': upstream.headers.get('content-type') || 'image/png',
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch (err) {
    console.error('[api/qr]', err);
    return NextResponse.json({ error: 'QR service unavailable' }, { status: 502 });
  }
}
