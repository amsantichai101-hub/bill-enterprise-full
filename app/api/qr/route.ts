import { NextRequest, NextResponse } from 'next/server';
import QRCode from 'qrcode';
import { buildPromptPayPayload } from '@/lib/promptpay';
import { getServerSession } from '@/lib/server/session';

export async function GET(request: NextRequest) {
  const session = await getServerSession();
  if (!session) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const id = request.nextUrl.searchParams.get('id');
  const amount = request.nextUrl.searchParams.get('amount');
  const payload = buildPromptPayPayload(id, amount);

  if (!payload) {
    return NextResponse.json({ error: 'Invalid PromptPay ID or amount' }, { status: 400 });
  }

  try {
    const pngBuffer = await QRCode.toBuffer(payload, {
      type: 'png',
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    });

    return new NextResponse(new Uint8Array(pngBuffer), {
      headers: {
        'Content-Type': 'image/png',
        'Cache-Control': 'private, max-age=3600',
      },
    });
  } catch (err) {
    console.error('[api/qr]', err);
    return NextResponse.json({ error: 'QR generation failed' }, { status: 500 });
  }
}
