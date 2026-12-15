import { createClient, SupabaseClient } from '@supabase/supabase-js';

let cachedClient: SupabaseClient | null = null;

export function getServerSupabase(): SupabaseClient {
  if (cachedClient) return cachedClient;

  const supabaseUrl = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const supabaseKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    ''
  );

  if (!supabaseUrl) {
    throw new Error('SUPABASE_URL or NEXT_PUBLIC_SUPABASE_URL is missing');
  }

  if (!supabaseKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_ANON_KEY is missing');
  }

  cachedClient = createClient(supabaseUrl, supabaseKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });

  return cachedClient;
}

export function formatSupabaseError(error: { message?: string; code?: string } | null | undefined, fallback: string): string {
  const msg = error?.message || '';
  if (!msg) return fallback;
  if (msg.includes('<!DOCTYPE html>') || msg.includes('hibernation-pool') || msg.includes('Error code 526')) {
    return 'ไม่สามารถเชื่อมต่อฐานข้อมูล Supabase ได้ (โปรเจกต์ Supabase อาจถูก Pause อยู่ กรุณา Restore ใน Supabase Dashboard หรือตรวจค่าใน .env.local)';
  }
  return msg;
}
