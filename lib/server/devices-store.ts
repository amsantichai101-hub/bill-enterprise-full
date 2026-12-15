import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MemberDeviceRecord, PushSubscriptionJSON } from '@/lib/types';
import { normalizeMemberName } from '@/lib/rbac';
import { formatSupabaseError, getServerSupabase } from '@/lib/server/supabase';

const LOCAL_DEVICES_PATH = path.join(process.cwd(), '.data', 'devices.json');

function isMissingTableOrColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    error.code === '42703' ||
    (error.message?.includes('Could not find the table') ?? false)
  );
}

async function readLocalDevices(): Promise<MemberDeviceRecord[]> {
  try {
    const raw = await fs.readFile(LOCAL_DEVICES_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as MemberDeviceRecord[]) : [];
  } catch {
    return [];
  }
}

async function writeLocalDevices(items: MemberDeviceRecord[]): Promise<void> {
  await fs.mkdir(path.dirname(LOCAL_DEVICES_PATH), { recursive: true });
  await fs.writeFile(LOCAL_DEVICES_PATH, JSON.stringify(items, null, 2), 'utf8');
}

export function isValidPushSubscription(value: unknown): value is PushSubscriptionJSON {
  if (!value || typeof value !== 'object') return false;
  const sub = value as Record<string, unknown>;
  if (typeof sub.endpoint !== 'string' || !sub.endpoint.startsWith('https://')) return false;
  if (!sub.keys || typeof sub.keys !== 'object') return false;
  const keys = sub.keys as Record<string, unknown>;
  return typeof keys.p256dh === 'string' && keys.p256dh.length > 0 && typeof keys.auth === 'string' && keys.auth.length > 0;
}

export async function upsertMemberDevice(input: {
  memberDisplayName: string;
  memberNormalizedName?: string;
  deviceKey: string;
  pushSubscription?: PushSubscriptionJSON | null;
  userAgent?: string | null;
}): Promise<{ device: MemberDeviceRecord; storage: 'supabase' | 'local' }> {
  const memberDisplayName = input.memberDisplayName.trim();
  const memberNormalizedName = input.memberNormalizedName || normalizeMemberName(memberDisplayName);
  const deviceKey = input.deviceKey.trim();
  const now = new Date().toISOString();

  if (!memberNormalizedName || !deviceKey) {
    throw new Error('ข้อมูลชื่อสมาชิกหรือ Device Key ไม่ครบถ้วน');
  }

  const supabase = getServerSupabase();
  const payload: Record<string, unknown> = {
    member_normalized_name: memberNormalizedName,
    member_display_name: memberDisplayName,
    device_key: deviceKey,
    user_agent: input.userAgent ?? null,
    updated_at: now,
  };
  if (input.pushSubscription !== undefined) {
    payload.push_subscription = input.pushSubscription;
  }

  const { data, error } = await supabase
    .from('member_devices')
    .upsert(payload, { onConflict: 'device_key' })
    .select('*')
    .single();

  if (!error && data) {
    return {
      storage: 'supabase',
      device: {
        id: String(data.id),
        memberNormalizedName: String(data.member_normalized_name),
        memberDisplayName: String(data.member_display_name),
        deviceKey: String(data.device_key),
        pushSubscription: (data.push_subscription as PushSubscriptionJSON | null) ?? null,
        userAgent: data.user_agent ? String(data.user_agent) : null,
        createdAt: String(data.created_at || now),
        updatedAt: String(data.updated_at || now),
      },
    };
  }

  if (!isMissingTableOrColumn(error)) {
    throw new Error(formatSupabaseError(error, 'ไม่สามารถบันทึกข้อมูลอุปกรณ์ได้'));
  }

  const current = await readLocalDevices();
  const existingIndex = current.findIndex((item) => item.deviceKey === deviceKey);
  const existing = existingIndex >= 0 ? current[existingIndex] : null;

  const nextRecord: MemberDeviceRecord = {
    id: existing?.id || crypto.randomUUID(),
    memberNormalizedName,
    memberDisplayName,
    deviceKey,
    pushSubscription:
      input.pushSubscription !== undefined
        ? input.pushSubscription
        : existing?.pushSubscription ?? null,
    userAgent: input.userAgent ?? existing?.userAgent ?? null,
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  if (existingIndex >= 0) {
    current[existingIndex] = nextRecord;
  } else {
    current.push(nextRecord);
  }
  await writeLocalDevices(current);

  return { storage: 'local', device: nextRecord };
}

export async function listAllDevices(): Promise<MemberDeviceRecord[]> {
  const supabase = getServerSupabase();
  const { data, error } = await supabase
    .from('member_devices')
    .select('*')
    .order('updated_at', { ascending: false });

  if (!error && data) {
    return data.map((row) => ({
      id: String(row.id),
      memberNormalizedName: String(row.member_normalized_name),
      memberDisplayName: String(row.member_display_name),
      deviceKey: String(row.device_key),
      pushSubscription: (row.push_subscription as PushSubscriptionJSON | null) ?? null,
      userAgent: row.user_agent ? String(row.user_agent) : null,
      createdAt: String(row.created_at || ''),
      updatedAt: String(row.updated_at || ''),
    }));
  }

  if (isMissingTableOrColumn(error)) {
    return readLocalDevices();
  }

  throw new Error(formatSupabaseError(error, 'ไม่สามารถโหลดข้อมูลอุปกรณ์ได้'));
}

export async function listDevicesForMembers(
  normalizedNames: string[]
): Promise<MemberDeviceRecord[]> {
  const targets = Array.from(new Set(normalizedNames.map((n) => normalizeMemberName(n)).filter(Boolean)));
  if (targets.length === 0) return [];

  const supabase = getServerSupabase();
  const { data, error } = await supabase
    .from('member_devices')
    .select('*')
    .in('member_normalized_name', targets);

  if (!error && data) {
    return data.map((row) => ({
      id: String(row.id),
      memberNormalizedName: String(row.member_normalized_name),
      memberDisplayName: String(row.member_display_name),
      deviceKey: String(row.device_key),
      pushSubscription: (row.push_subscription as PushSubscriptionJSON | null) ?? null,
      userAgent: row.user_agent ? String(row.user_agent) : null,
      createdAt: String(row.created_at || ''),
      updatedAt: String(row.updated_at || ''),
    }));
  }

  if (isMissingTableOrColumn(error)) {
    const local = await readLocalDevices();
    const set = new Set(targets);
    return local.filter((d) => set.has(d.memberNormalizedName));
  }

  throw new Error(formatSupabaseError(error, 'ไม่สามารถค้นหาอุปกรณ์สมาชิกได้'));
}

export async function clearStalePushSubscription(deviceKey: string): Promise<void> {
  const supabase = getServerSupabase();
  const { error } = await supabase
    .from('member_devices')
    .update({ push_subscription: null, updated_at: new Date().toISOString() })
    .eq('device_key', deviceKey);

  if (!error) return;
  if (!isMissingTableOrColumn(error)) return;

  const local = await readLocalDevices();
  const next = local.map((item) =>
    item.deviceKey === deviceKey
      ? { ...item, pushSubscription: null, updatedAt: new Date().toISOString() }
      : item
  );
  await writeLocalDevices(next);
}
