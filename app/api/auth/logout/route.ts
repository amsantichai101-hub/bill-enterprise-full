import { NextRequest, NextResponse } from 'next/server';
import { clearSessionCookie } from '@/lib/server/session';

export async function POST(request: NextRequest) {
  const res = NextResponse.json({ ok: true });
  clearSessionCookie(res, request);
  return res;
}
