import fs from 'node:fs/promises';
import path from 'node:path';
import { BillState, MemberRecord } from '@/lib/types';
import { normalizePromptPayId } from '@/lib/promptpay';
import { extractBillOwnerName, extractBillParticipantNames, normalizeMemberName } from '@/lib/rbac';
import { hashMemberPin, verifyMemberPin } from '@/lib/server/auth-token';
import { listAllDevices } from '@/lib/server/devices-store';
import { formatSupabaseError, getServerSupabase } from '@/lib/server/supabase';

const LOCAL_ROSTER_PATH = path.join(process.cwd(), '.data', 'members.json');
const PROMPTPAY_ALIAS_PREFIX = '__pp__:';

interface StoredMember {
  name: string;
  normalizedName: string;
  pinHash?: string | null;
  promptPayNumber?: string | null;
  aliases?: string[];
  createdAt: string;
}

function isMissingTableOrColumn(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    error.code === 'PGRST204' ||
    error.code === '42703' ||
    (error.message?.includes('Could not find the table') ?? false) ||
    (error.message?.includes('Could not find the') ?? false) ||
    (error.message?.includes('column') ?? false)
  );
}

function isMissingColumnError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42703' ||
    error.code === 'PGRST204' ||
    (error.message?.includes('Could not find the') ?? false)
  );
}

function extractPromptPayFromAliases(aliases: unknown): string | null {
  if (!Array.isArray(aliases)) return null;
  for (const entry of aliases) {
    if (typeof entry === 'string' && entry.startsWith(PROMPTPAY_ALIAS_PREFIX)) {
      const candidate = entry.slice(PROMPTPAY_ALIAS_PREFIX.length).trim();
      return normalizePromptPayId(candidate);
    }
  }
  return null;
}

function mergePromptPayIntoAliases(
  existingAliases: unknown,
  promptPayNumber: string | null
): string[] {
  const cleaned = Array.isArray(existingAliases)
    ? existingAliases.filter(
        (item): item is string =>
          typeof item === 'string' && !item.startsWith(PROMPTPAY_ALIAS_PREFIX)
      )
    : [];
  if (promptPayNumber) {
    cleaned.push(`${PROMPTPAY_ALIAS_PREFIX}${promptPayNumber}`);
  }
  return cleaned;
}

export function validateOptionalPromptPay(raw: string | null | undefined): string | null {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return null;
  const normalized = normalizePromptPayId(trimmed);
  if (!normalized) {
    throw new Error('หมายเลขพร้อมเพย์ต้องเป็นตัวเลข 10 หลัก (เบอร์โทร), 13 หลัก (บัตร ปชช.) หรือ 15 หลัก (e-Wallet)');
  }
  return normalized;
}

export function validateOptionalPin(raw: string | null | undefined): string {
  const clean = (raw ?? '').trim();
  if (clean && !/^\d{4,6}$/.test(clean)) {
    throw new Error('รหัส PIN ต้องเป็นตัวเลข 4-6 หลัก');
  }
  return clean;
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

async function upsertLocalOverlay(record: StoredMember, replaceNormalizedName?: string): Promise<void> {
  const current = await readLocalRoster();
  const removeKey = replaceNormalizedName || record.normalizedName;
  const filtered = current.filter(
    (item) => item.normalizedName !== removeKey && item.normalizedName !== record.normalizedName
  );
  await writeLocalRoster([...filtered, record]);
}

async function readRosterRecords(): Promise<{
  records: StoredMember[];
  storage: 'supabase' | 'local';
  hasPromptPayCol: boolean;
  hasAliasesCol: boolean;
  hasPinCol: boolean;
}> {
  const supabase = getServerSupabase();
  const localRecords = await readLocalRoster();
  const localByNorm = new Map(localRecords.map((r) => [r.normalizedName, r]));

  // Tier 1: full schema (migration 0004 applied)
  const fullRes = await supabase
    .from('members')
    .select('name, normalized_name, pin_hash, promptpay_number, aliases, created_at')
    .order('name', { ascending: true });

  if (!fullRes.error && fullRes.data) {
    return {
      storage: 'supabase',
      hasPromptPayCol: true,
      hasAliasesCol: true,
      hasPinCol: true,
      records: fullRes.data.map((row) => {
        const norm = String(row.normalized_name || normalizeMemberName(row.name));
        const pp =
          normalizePromptPayId(row.promptpay_number ? String(row.promptpay_number) : null) ||
          extractPromptPayFromAliases(row.aliases) ||
          localByNorm.get(norm)?.promptPayNumber ||
          null;
        return {
          name: String(row.name),
          normalizedName: norm,
          pinHash: row.pin_hash ? String(row.pin_hash) : null,
          promptPayNumber: pp,
          aliases: Array.isArray(row.aliases) ? (row.aliases as string[]) : [],
          createdAt: String(row.created_at || ''),
        };
      }),
    };
  }

  // Tier 2: migration 0003 schema (has pin_hash & aliases, no promptpay_number column yet)
  if (isMissingColumnError(fullRes.error)) {
    const tier2Res = await supabase
      .from('members')
      .select('name, normalized_name, pin_hash, aliases, created_at')
      .order('name', { ascending: true });

    if (!tier2Res.error && tier2Res.data) {
      return {
        storage: 'supabase',
        hasPromptPayCol: false,
        hasAliasesCol: true,
        hasPinCol: true,
        records: tier2Res.data.map((row) => {
          const norm = String(row.normalized_name || normalizeMemberName(row.name));
          const pp =
            extractPromptPayFromAliases(row.aliases) ||
            localByNorm.get(norm)?.promptPayNumber ||
            null;
          return {
            name: String(row.name),
            normalizedName: norm,
            pinHash: row.pin_hash ? String(row.pin_hash) : null,
            promptPayNumber: pp,
            aliases: Array.isArray(row.aliases) ? (row.aliases as string[]) : [],
            createdAt: String(row.created_at || ''),
          };
        }),
      };
    }

    // Tier 3: migration 0002 schema (only name, normalized_name, created_at)
    if (isMissingColumnError(tier2Res.error)) {
      const tier3Res = await supabase
        .from('members')
        .select('name, normalized_name, created_at')
        .order('name', { ascending: true });

      if (!tier3Res.error && tier3Res.data) {
        return {
          storage: 'supabase',
          hasPromptPayCol: false,
          hasAliasesCol: false,
          hasPinCol: false,
          records: tier3Res.data.map((row) => {
            const norm = String(row.normalized_name || normalizeMemberName(row.name));
            const local = localByNorm.get(norm);
            return {
              name: String(row.name),
              normalizedName: norm,
              pinHash: local?.pinHash ?? null,
              promptPayNumber: local?.promptPayNumber ?? null,
              createdAt: String(row.created_at || ''),
            };
          }),
        };
      }
    }
  }

  if (isMissingTableOrColumn(fullRes.error)) {
    return {
      storage: 'local',
      hasPromptPayCol: false,
      hasAliasesCol: false,
      hasPinCol: false,
      records: localRecords,
    };
  }

  throw new Error(formatSupabaseError(fullRes.error, 'ไม่สามารถโหลดรายชื่อสมาชิกได้'));
}

async function readBillDerivedInfo(): Promise<
  Map<string, { name: string; promptPayNumber: string | null }>
> {
  const supabase = getServerSupabase();
  const [billsRes, peopleRes] = await Promise.all([
    supabase
      .from('bills')
      .select('owner_name, promptpay_number, data, event_date, created_at')
      .order('event_date', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false }),
    supabase.from('bill_people').select('name'),
  ]);

  const map = new Map<string, { name: string; promptPayNumber: string | null }>();
  const register = (rawName: string | null | undefined, promptPay?: string | null) => {
    const trimmed = (rawName ?? '').trim();
    const norm = normalizeMemberName(trimmed);
    if (!norm) return;
    const validPp = normalizePromptPayId(promptPay);
    const existing = map.get(norm);
    if (!existing) {
      map.set(norm, { name: trimmed, promptPayNumber: validPp });
    } else if (!existing.promptPayNumber && validPp) {
      existing.promptPayNumber = validPp;
    }
  };

  for (const bill of billsRes.data ?? []) {
    const ownerName = extractBillOwnerName(bill);
    const billPp =
      (bill.promptpay_number ? String(bill.promptpay_number) : null) ||
      ((bill.data as BillState | null)?.promptPayNumber ?? null);
    register(ownerName, billPp);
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
  const [{ records: rosterRecords, storage }, billInfo, devices] = await Promise.all([
    readRosterRecords(),
    readBillDerivedInfo(),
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
    const fallbackBillPp = billInfo.get(norm)?.promptPayNumber ?? null;
    merged.set(norm, {
      name: rec.name.trim(),
      normalizedName: norm,
      source: 'roster',
      hasPin: Boolean(rec.pinHash),
      promptPayNumber: rec.promptPayNumber ?? fallbackBillPp,
      deviceCount: stats?.total ?? 0,
      pushEnabledCount: stats?.push ?? 0,
      createdAt: rec.createdAt,
    });
  }

  for (const [norm, info] of billInfo.entries()) {
    if (!merged.has(norm)) {
      const stats = deviceStats.get(norm);
      merged.set(norm, {
        name: info.name,
        normalizedName: norm,
        source: 'bill',
        hasPin: false,
        promptPayNumber: info.promptPayNumber,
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

async function persistRosterRow(
  record: StoredMember,
  options: {
    targetNormalizedName?: string;
    hasPromptPayCol: boolean;
    hasAliasesCol: boolean;
    hasPinCol: boolean;
    storage: 'supabase' | 'local';
  }
): Promise<void> {
  const { targetNormalizedName, hasPromptPayCol, hasAliasesCol, hasPinCol, storage } = options;

  if (storage === 'local') {
    await upsertLocalOverlay(record, targetNormalizedName);
    return;
  }

  const supabase = getServerSupabase();
  const payload: Record<string, unknown> = {
    name: record.name,
    normalized_name: record.normalizedName,
  };
  if (hasPinCol) {
    payload.pin_hash = record.pinHash ?? null;
  }
  if (hasPromptPayCol) {
    payload.promptpay_number = record.promptPayNumber ?? null;
  }
  if (hasAliasesCol) {
    payload.aliases = mergePromptPayIntoAliases(record.aliases, record.promptPayNumber ?? null);
  }

  const isRename = Boolean(targetNormalizedName && targetNormalizedName !== record.normalizedName);

  if (isRename && targetNormalizedName) {
    const updateRes = await supabase
      .from('members')
      .update(payload)
      .eq('normalized_name', targetNormalizedName)
      .select('normalized_name');

    if (!updateRes.error && (updateRes.data?.length ?? 0) > 0) {
      if (!hasPinCol || (!hasPromptPayCol && !hasAliasesCol)) {
        await upsertLocalOverlay(record, targetNormalizedName);
      }
      return;
    }
  }

  let res = await supabase
    .from('members')
    .upsert(payload, { onConflict: 'normalized_name' })
    .select('name, normalized_name, created_at')
    .single();

  if (res.error && isMissingColumnError(res.error)) {
    const minimalPayload: Record<string, unknown> = {
      name: record.name,
      normalized_name: record.normalizedName,
    };
    if (hasPinCol) minimalPayload.pin_hash = record.pinHash ?? null;
    if (hasAliasesCol) {
      minimalPayload.aliases = mergePromptPayIntoAliases(record.aliases, record.promptPayNumber ?? null);
    }
    res = await supabase
      .from('members')
      .upsert(minimalPayload, { onConflict: 'normalized_name' })
      .select('name, normalized_name, created_at')
      .single();
  }

  if (res.error) {
    if (isMissingTableOrColumn(res.error)) {
      await upsertLocalOverlay(record, targetNormalizedName);
      return;
    }
    throw new Error(formatSupabaseError(res.error, 'ไม่สามารถบันทึกข้อมูลสมาชิกได้'));
  }

  // Keep local fallback synced only when DB lacks columns for pin/promptpay
  if (!hasPinCol || (!hasPromptPayCol && !hasAliasesCol)) {
    await upsertLocalOverlay(record, targetNormalizedName);
  }
}

async function migrateReferencesAfterRename(
  oldNormalizedName: string,
  newName: string,
  newNormalizedName: string
): Promise<void> {
  if (!oldNormalizedName || oldNormalizedName === newNormalizedName) return;
  const supabase = getServerSupabase();

  // 1. Update member_devices (best-effort)
  await supabase
    .from('member_devices')
    .update({
      member_normalized_name: newNormalizedName,
      member_display_name: newName,
    })
    .eq('member_normalized_name', oldNormalizedName);

  // 2. Update notifications recipient (best-effort)
  await supabase
    .from('notifications')
    .update({
      recipient_normalized_name: newNormalizedName,
      recipient_display_name: newName,
    })
    .eq('recipient_normalized_name', oldNormalizedName);

  // 3. Update bills where this member is owner or participant so they keep full access
  const { data: bills } = await supabase
    .from('bills')
    .select('id, owner_name, data');

  for (const bill of bills ?? []) {
    const data = bill.data as BillState | null;
    const ownerMatches = normalizeMemberName(bill.owner_name || data?.ownerName) === oldNormalizedName;
    const peopleMatches = Boolean(
      data?.people?.some((p) => normalizeMemberName(p.name) === oldNormalizedName)
    );

    if (!ownerMatches && !peopleMatches) continue;

    const nextData: BillState | null = data
      ? {
          ...data,
          ownerName: ownerMatches ? newName : data.ownerName,
          people: (data.people ?? []).map((p) =>
            normalizeMemberName(p.name) === oldNormalizedName ? { ...p, name: newName } : p
          ),
        }
      : null;

    await supabase
      .from('bills')
      .update({
        owner_name: ownerMatches ? newName : bill.owner_name,
        ...(nextData ? { data: nextData } : {}),
      })
      .eq('id', bill.id);

    if (peopleMatches) {
      const { data: bpRows } = await supabase
        .from('bill_people')
        .select('id, name')
        .eq('bill_id', bill.id);
      for (const bp of bpRows ?? []) {
        if (normalizeMemberName(bp.name) === oldNormalizedName) {
          await supabase.from('bill_people').update({ name: newName }).eq('id', bp.id);
        }
      }
    }
  }
}

export async function addRosterMember(
  rawName: string,
  pin?: string,
  promptPayNumber?: string
): Promise<MemberRecord> {
  const trimmed = rawName.trim().replace(/\s+/g, ' ');
  const normalizedName = normalizeMemberName(trimmed);
  if (!normalizedName) {
    throw new Error('กรุณาระบุชื่อเล่น');
  }
  if (trimmed.length > 32) {
    throw new Error('ชื่อเล่นควรมีความยาวไม่เกิน 32 ตัวอักษร');
  }

  const cleanPin = validateOptionalPin(pin);
  const cleanPromptPay = validateOptionalPromptPay(promptPayNumber);
  const pinHash = cleanPin ? hashMemberPin(cleanPin) : null;

  const rosterState = await readRosterRecords();
  const existing = rosterState.records.find((r) => r.normalizedName === normalizedName);

  const nextRecord: StoredMember = {
    name: existing?.name || trimmed,
    normalizedName,
    pinHash: pinHash ?? existing?.pinHash ?? null,
    promptPayNumber:
      promptPayNumber !== undefined ? cleanPromptPay : existing?.promptPayNumber ?? null,
    aliases: existing?.aliases ?? [],
    createdAt: existing?.createdAt || new Date().toISOString(),
  };

  await persistRosterRow(nextRecord, {
    hasPromptPayCol: rosterState.hasPromptPayCol,
    hasAliasesCol: rosterState.hasAliasesCol,
    hasPinCol: rosterState.hasPinCol,
    storage: rosterState.storage,
  });

  return {
    name: nextRecord.name,
    normalizedName: nextRecord.normalizedName,
    source: 'roster',
    hasPin: Boolean(nextRecord.pinHash),
    promptPayNumber: nextRecord.promptPayNumber ?? null,
    createdAt: nextRecord.createdAt,
  };
}

export interface UpdateMemberProfileInput {
  targetName: string;
  nextName?: string;
  nextPin?: string;
  clearPin?: boolean;
  currentPin?: string;
  requireCurrentPin?: boolean;
  promptPayNumber?: string | null;
}

export async function updateMemberProfile(
  input: UpdateMemberProfileInput
): Promise<
  | { ok: true; member: MemberRecord; renamed: boolean; previousNormalizedName: string }
  | { ok: false; status: 400 | 401 | 409; error: string }
> {
  const targetNormalizedName = normalizeMemberName(input.targetName);
  if (!targetNormalizedName) {
    return { ok: false, status: 400, error: 'ไม่พบรายชื่อสมาชิกที่ต้องการแก้ไข' };
  }

  const rosterState = await readRosterRecords();
  const existingRoster = rosterState.records.find((r) => r.normalizedName === targetNormalizedName);

  const desiredNameRaw =
    input.nextName !== undefined ? input.nextName : existingRoster?.name || input.targetName;
  const trimmedNextName = desiredNameRaw.trim().replace(/\s+/g, ' ');
  const nextNormalizedName = normalizeMemberName(trimmedNextName);

  if (!nextNormalizedName) {
    return { ok: false, status: 400, error: 'กรุณาระบุชื่อเล่น' };
  }
  if (trimmedNextName.length > 32) {
    return { ok: false, status: 400, error: 'ชื่อเล่นควรมีความยาวไม่เกิน 32 ตัวอักษร' };
  }

  const renamed = nextNormalizedName !== targetNormalizedName;
  if (renamed) {
    const collision = rosterState.records.find((r) => r.normalizedName === nextNormalizedName);
    if (collision) {
      return {
        ok: false,
        status: 409,
        error: `มีสมาชิกชื่อ "${collision.name}" อยู่ในระบบแล้ว กรุณาใช้ชื่ออื่น`,
      };
    }
  }

  let cleanPin = '';
  try {
    cleanPin = validateOptionalPin(input.nextPin);
  } catch (err) {
    return { ok: false, status: 400, error: err instanceof Error ? err.message : 'รหัส PIN ไม่ถูกต้อง' };
  }

  let cleanPromptPay: string | null | undefined = undefined;
  if (input.promptPayNumber !== undefined) {
    try {
      cleanPromptPay = validateOptionalPromptPay(input.promptPayNumber);
    } catch (err) {
      return {
        ok: false,
        status: 400,
        error: err instanceof Error ? err.message : 'หมายเลขพร้อมเพย์ไม่ถูกต้อง',
      };
    }
  }

  // Self-service PIN guard: if member already has a PIN and wants to change or clear it, require currentPin
  const wantsPinChange = Boolean(cleanPin) || Boolean(input.clearPin);
  if (input.requireCurrentPin && existingRoster?.pinHash && wantsPinChange) {
    const suppliedCurrent = (input.currentPin ?? '').trim();
    if (!suppliedCurrent) {
      return { ok: false, status: 401, error: 'กรุณากรอกรหัส PIN เดิมเพื่อยืนยันการเปลี่ยนแปลง' };
    }
    if (!verifyMemberPin(suppliedCurrent, existingRoster.pinHash)) {
      return { ok: false, status: 401, error: 'รหัส PIN เดิมไม่ถูกต้อง' };
    }
  }

  let nextPinHash = existingRoster?.pinHash ?? null;
  if (input.clearPin) {
    nextPinHash = null;
  } else if (cleanPin) {
    nextPinHash = hashMemberPin(cleanPin);
  }

  const nextRecord: StoredMember = {
    name: trimmedNextName,
    normalizedName: nextNormalizedName,
    pinHash: nextPinHash,
    promptPayNumber:
      cleanPromptPay !== undefined ? cleanPromptPay : existingRoster?.promptPayNumber ?? null,
    aliases: existingRoster?.aliases ?? [],
    createdAt: existingRoster?.createdAt || new Date().toISOString(),
  };

  await persistRosterRow(nextRecord, {
    targetNormalizedName: existingRoster ? targetNormalizedName : undefined,
    hasPromptPayCol: rosterState.hasPromptPayCol,
    hasAliasesCol: rosterState.hasAliasesCol,
    hasPinCol: rosterState.hasPinCol,
    storage: rosterState.storage,
  });

  if (renamed) {
    await migrateReferencesAfterRename(targetNormalizedName, trimmedNextName, nextNormalizedName).catch(
      (err) => console.error('[member rename migrate]', err)
    );
  }

  return {
    ok: true,
    renamed,
    previousNormalizedName: targetNormalizedName,
    member: {
      name: nextRecord.name,
      normalizedName: nextRecord.normalizedName,
      source: 'roster',
      hasPin: Boolean(nextRecord.pinHash),
      promptPayNumber: nextRecord.promptPayNumber ?? null,
      createdAt: nextRecord.createdAt,
    },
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
        promptPayNumber: existingRoster.promptPayNumber ?? null,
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

  const current = await readLocalRoster();
  const next = current.filter((item) => item.normalizedName !== normalizedName);
  if (next.length !== current.length) {
    await writeLocalRoster(next);
  }

  if (!error) return;
  if (!isMissingTableOrColumn(error)) {
    throw new Error(formatSupabaseError(error, 'ไม่สามารถลบรายชื่อสมาชิกได้'));
  }
}
