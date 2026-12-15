import { NextResponse } from 'next/server';
import { listPublicBillOptions } from '@/lib/server/bills-repo';

export async function GET() {
  try {
    const bills = await listPublicBillOptions();
    return NextResponse.json({ bills });
  } catch (err) {
    console.error('[auth/public-bills]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'ไม่สามารถโหลดรายชื่อบิลได้' },
      { status: 500 }
    );
  }
}
