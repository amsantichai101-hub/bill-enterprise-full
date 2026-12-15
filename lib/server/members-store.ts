import fs from 'node:fs/promises';
import path from 'node:path';
import { MemberRecord } from '@/lib/types';
import { extractBillOwnerName, extractBillParticipantNames, normalizeMemberName } from '@/lib/rbac';
import { hashMemberPin, verifyMemberPin } from '@/lib/server/auth-token';
import { listAllDevices } from '@/lib/server/devices-store';
import { formatSupabaseError, getServerSupabase } from '@/lib/server/supabase';

const LOCAL_ROSTER_PATH = path.join(process.cwd(), '.data', 'members.json');

interface StoredMember {
  name: string;
  normalizedName: string;
  pinHash?: string | null;
  createdAt: string;
}

function isMissingTableOrColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    error.code === '42703' ||
    (error.message?.includes('Could not find the table') ?? false) ||
    (error.message?.includes('Could not find the') ?? false)
  );
}

async function readLocalRoster(): Promise<StoredMember[]> {
  try {
    const raw = await fs.readFile(LOCAL_ROSTER_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is StoredMember =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as StoredMember).name === 'string' &&
        typeof (item as StoredMember).normalizedName === 'string'
    );
  } catch {
    return [];
  }
}

async function writeLocalRoster(items: StoredMember[]): Promise<void> {
  await fs.mkdir(path.dirname(LOCAL_ROSTER_PATH), { recursive: true });
  await fs.writeFile(LOCAL_ROSTER_PATH, JSON.stringify(items, null, 2), 'utf8');
}

async function readRosterRecords(): Promise<{ records: StoredMember[]; storage: 'supabase' | 'local' }> {
  const supabase = getServerSupabase();
  let res = await supabase
    .from('members')
    .select('name, normalized_name, pin_hash, created_at')
    .order('name', { ascending: true });

  if (res.error && res.error.code === '42703') {
    const fallbackRes = await supabase
      .from('members')
      .select('name, normalized_name, created_at')
      .order('name', { ascending: true });
    if (!fallbackRes.error && fallbackRes.data) {
      return {
        storage: 'supabase',
        records: fallbackRes.data.map((row) => ({
          name: String(row.name),
          normalizedName: String(row.normalized_name || normalizeMemberName(row.name)),
          pinHash: null,
          createdAt: String(row.created_at || ''),
        })),
      };
    }
    res = { ...res, error: fallbackRes.error };
  }

  if (!res.error && res.data) {
    return {
      storage: 'supabase',
      records: res.data.map((row) => ({
        name: String(row.name),
        normalizedName: String(row.normalized_name || normalizeMemberName(row.name)),
        pinHash: row.pin_hash ? String(row.pin_hash) : null,
        createdAt: String(row.created_at || ''),
      })),
    };
  }

  if (isMissingTableOrColumn(res.error)) {
    return {
      storage: 'local',
      records: await readLocalRoster(),
    };
  }

  throw new Error(formatSupabaseError(res.error, 'ไม่สามารถโหลดรายชื่อสมาชิกได้'));
}

async function readBillDerivedNames(): Promise<Map<string, string>> {
  const supabase = getServerSupabase();
  const [billsRes, peopleRes] = await Promise.all([
    supabase.from('bills').select('owner_name, data'),
    supabase.from('bill_people').select('name'),
  ]);

  const map = new Map<string, string>();
  const register = (rawName: string | null | undefined) => {
    const trimmed = (rawName ?? '').trim();
    const norm = normalizeMemberName(trimmed);
    if (norm && !map.has(norm)) {
      map.set(norm, trimmed);
    }
  };

  for (const bill of billsRes.data ?? []) {
    register(extractBillOwnerName(bill));
    for (const participant of extractBillParticipantNames(bill)) {
      register(participant);
    }
  }

  for (const person of peopleRes.data ?? []) {
    register(person.name);
  }

  return map;
}

export async function listKnownMembers(): Promise<{
  members: MemberRecord[];
  storage: 'supabase' | 'local';
}> {
  const [{ records: rosterRecords, storage }, billNames, devices] = await Promise.all([
    readRosterRecords(),
    readBillDerivedNames(),
    listAllDevices().catch(() => []),
  ]);

  const deviceStats = new Map<string, { total: number; push: number }>();
  for (const d of devices) {
    const prev = deviceStats.get(d.memberNormalizedName) ?? { total: 0, push: 0 };
    prev.total += 1;
    if (d.pushSubscription) prev.push += 1;
    deviceStats.set(d.memberNormalizedName, prev);
  }

  const merged = new Map<string, MemberRecord>();

  for (const rec of rosterRecords) {
    const norm = normalizeMemberName(rec.name);
    if (!norm) continue;
    const stats = deviceStats.get(norm);
    merged.set(norm, {
      name: rec.name.trim(),
      normalizedName: norm,
      source: 'roster',
      hasPin: Boolean(rec.pinHash),
      deviceCount: stats?.total ?? 0,
      pushEnabledCount: stats?.push ?? 0,
      createdAt: rec.createdAt,
    });
  }

  for (const [norm, name] of billNames.entries()) {
    if (!merged.has(norm)) {
      const stats = deviceStats.get(norm);
      merged.set(norm, {
        name,
        normalizedName: norm,
        source: 'bill',
        hasPin: false,
        deviceCount: stats?.total ?? 0,
        pushEnabledCount: stats?.push ?? 0,
      });
    }
  }

  const members = Array.from(merged.values()).sort((a, b) => a.name.localeCompare(b.name, 'th'));
  return { members, storage };
}

export async function findKnownMember(inputName: string): Promise<MemberRecord | null> {
  const norm = normalizeMemberName(inputName);
  if (!norm) return null;
  const { members } = await listKnownMembers();
  return members.find((m) => m.normalizedName === norm) ?? null;
}

export async function addRosterMember(rawName: string, pin?: string): Promise<MemberRecord> {
  const trimmed = rawName.trim().replace(/\s+/g, ' ');
  const normalizedName = normalizeMemberName(trimmed);
  if (!normalizedName) {
    throw new Error('กรุณาระบุชื่อเล่น');
  }
  if (trimmed.length > 32) {
    throw new Error('ชื่อเล่นควรมีความยาวไม่เกิน 32 ตัวอักษร');
  }

  const cleanPin = pin?.trim() || '';
  if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) {
    throw new Error('รหัส PIN ต้องเป็นตัวเลข 4-6 หลัก');
  }
  const pinHash = cleanPin ? hashMemberPin(cleanPin) : null;

  const supabase = getServerSupabase();
  const payload: Record<string, unknown> = { name: trimmed, normalized_name: normalizedName };
  if (pinHash) payload.pin_hash = pinHash;

  let res = await supabase
    .from('members')
    .upsert(payload, { onConflict: 'normalized_name' })
    .select('name, normalized_name, created_at')
    .single();

  if (res.error && res.error.code === '42703') {
    res = await supabase
      .from('members')
      .upsert({ name: trimmed, normalized_name: normalizedName }, { onConflict: 'normalized_name' })
      .select('name, normalized_name, created_at')
      .single();
  }

  if (!res.error && res.data) {
    return {
      name: String(res.data.name),
      normalizedName: String(res.data.normalized_name),
      source: 'roster',
      hasPin: Boolean(pinHash),
      createdAt: String(res.data.created_at || ''),
    };
  }

  if (!isMissingTableOrColumn(res.error)) {
    throw new Error(formatSupabaseError(res.error, 'ไม่สามารถลงทะเบียนชื่อเล่นได้'));
  }

  const current = await readLocalRoster();
  const existingIdx = current.findIndex((item) => item.normalizedName === normalizedName);
  if (existingIdx >= 0) {
    const updated: StoredMember = {
      ...current[existingIdx],
      name: current[existingIdx].name,
      pinHash: pinHash ?? current[existingIdx].pinHash ?? null,
    };
    current[existingIdx] = updated;
    await writeLocalRoster(current);
    return {
      name: updated.name,
      normalizedName: updated.normalizedName,
      source: 'roster',
      hasPin: Boolean(updated.pinHash),
      createdAt: updated.createdAt,
    };
  }

  const created: StoredMember = {
    name: trimmed,
    normalizedName,
    pinHash,
    createdAt: new Date().toISOString(),
  };
  await writeLocalRoster([...current, created]);
  return {
    name: created.name,
    normalizedName: created.normalizedName,
    source: 'roster',
    hasPin: Boolean(created.pinHash),
    createdAt: created.createdAt,
  };
}

export async function registerOrSignInMember(
  rawName: string,
  pin?: string
): Promise<
  | { ok: true; member: MemberRecord; isNew: boolean }
  | { ok: false; status: 400 | 401; code: string; error: string }
> {
  const trimmed = rawName.trim().replace(/\s+/g, ' ');
  const normalizedName = normalizeMemberName(trimmed);
  if (!normalizedName) {
    return { ok: false, status: 400, code: 'INVALID_NAME', error: 'กรุณากรอกชื่อเล่นสั้น ๆ ของคุณ' };
  }
  if (trimmed.length > 32) {
    return { ok: false, status: 400, code: 'NAME_TOO_LONG', error: 'ชื่อเล่นควรยาวไม่เกิน 32 ตัวอักษร' };
  }

  const { records } = await readRosterRecords();
  const existingRoster = records.find((r) => r.normalizedName === normalizedName);

  if (existingRoster?.pinHash) {
    const cleanPin = pin?.trim() || '';
    if (!cleanPin) {
      return {
        ok: false,
        status: 401,
        code: 'PIN_REQUIRED',
        error: `ชื่อ "${existingRoster.name}" ตั้งรหัส PIN ไว้ กรุณากรอก PIN เพื่อเข้าสู่ระบบ`,
      };
    }
    if (!verifyMemberPin(cleanPin, existingRoster.pinHash)) {
      return {
        ok: false,
        status: 401,
        code: 'INVALID_PIN',
        error: 'รหัส PIN ไม่ถูกต้อง',
      };
    }
    return {
      ok: true,
      isNew: false,
      member: {
        name: existingRoster.name,
        normalizedName: existingRoster.normalizedName,
        source: 'roster',
        hasPin: true,
        createdAt: existingRoster.createdAt,
      },
    };
  }

  const member = await addRosterMember(existingRoster?.name || trimmed, pin);
  return { ok: true, isNew: !existingRoster, member };
}

export async function removeRosterMember(rawName: string): Promise<void> {
  const normalizedName = normalizeMemberName(rawName);
  if (!normalizedName) return;

  const supabase = getServerSupabase();
  const { error } = await supabase
    .from('members')
    .delete()
    .eq('normalized_name', normalizedName);

  if (!error) return;
  if (!isMissingTableOrColumn(error)) {
    throw new Error(formatSupabaseError(error, 'ไม่สามารถลบรายชื่อสมาชิกได้'));
  }

  const current = await readLocalRoster();
  const next = current.filter((item) => item.normalizedName !== normalizedName);
  await writeLocalRoster(next);
}
