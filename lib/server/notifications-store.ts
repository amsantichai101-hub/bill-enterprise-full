import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as webpush from 'web-push';
import {
  MemberDeviceRecord,
  NotificationRecord,
  NotificationType,
  PushSubscriptionJSON,
  Session,
} from '@/lib/types';

type PushReadyDevice = MemberDeviceRecord & { pushSubscription: PushSubscriptionJSON };

function isPushReadyDevice(device: MemberDeviceRecord): device is PushReadyDevice {
  return Boolean(device.pushSubscription);
}
import { normalizeMemberName } from '@/lib/rbac';
import { clearStalePushSubscription, listDevicesForMembers } from '@/lib/server/devices-store';
import { formatSupabaseError, getServerSupabase } from '@/lib/server/supabase';

const LOCAL_NOTIFICATIONS_PATH = path.join(process.cwd(), '.data', 'notifications.json');

let vapidConfigured = false;
let configuredSubject: string | null = null;

const INVALID_VAPID_HOST_SUFFIXES = [
  '.local',
  '.localhost',
  '.internal',
  '.invalid',
  '.test',
  '.example',
];

function isPublicVapidHost(host: string): boolean {
  const lower = host.trim().toLowerCase().replace(/\.$/, '');
  if (!lower || lower === 'localhost' || !lower.includes('.')) return false;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(lower)) return false;
  return !INVALID_VAPID_HOST_SUFFIXES.some((suffix) => lower.endsWith(suffix));
}

/**
 * Ensures VAPID subject complies with RFC 8292 and Apple Web Push (web.push.apple.com),
 * which rejects .local / localhost / non-public TLD mailto subjects with 400 BadJwtToken.
 */
export function resolveValidVapidSubject(rawSubject?: string | null): string {
  const candidate = (rawSubject ?? '').trim();

  if (candidate.startsWith('mailto:')) {
    const email = candidate.slice('mailto:'.length).trim();
    const at = email.lastIndexOf('@');
    if (at > 0 && isPublicVapidHost(email.slice(at + 1))) {
      return `mailto:${email}`;
    }
  } else if (candidate.startsWith('https://')) {
    try {
      const parsed = new URL(candidate);
      if (isPublicVapidHost(parsed.hostname)) {
        return parsed.origin;
      }
    } catch {
      // fall through
    }
  }

  const vercelHost =
    process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() || process.env.VERCEL_URL?.trim();
  if (vercelHost) {
    const cleanHost = vercelHost.replace(/^https?:\/\//i, '').split('/')[0];
    if (isPublicVapidHost(cleanHost)) {
      return `https://${cleanHost}`;
    }
  }

  return 'mailto:notifications@webill.app';
}

function ensureVapidConfigured(): boolean {
  if (vapidConfigured) return true;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey || !privateKey) return false;
  const subject = resolveValidVapidSubject(process.env.VAPID_SUBJECT);
  webpush.setVapidDetails(subject, publicKey, privateKey);
  configuredSubject = subject;
  vapidConfigured = true;
  return true;
}

export function getPublicVapidKey(): string | null {
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null;
}

interface PushSendDetail {
  deviceKey: string;
  host: string;
  ok: boolean;
  statusCode?: number;
  error?: string;
}

async function sendWebPushToDevices(
  devices: PushReadyDevice[],
  payload: { title: string; body: string; url: string; tag: string }
): Promise<{ pushSent: number; pushFailed: number; details: PushSendDetail[] }> {
  let pushSent = 0;
  let pushFailed = 0;
  const details: PushSendDetail[] = [];

  await Promise.all(
    devices.map(async (device) => {
      let host = 'unknown';
      try {
        host = new URL(device.pushSubscription.endpoint).host;
      } catch {
        // ignore invalid URL parse
      }

      try {
        await webpush.sendNotification(device.pushSubscription, JSON.stringify(payload), {
          TTL: 86_400,
          urgency: 'high',
        });
        pushSent += 1;
        details.push({ deviceKey: device.deviceKey, host, ok: true });
      } catch (err: unknown) {
        pushFailed += 1;
        const statusCode =
          err && typeof err === 'object' && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        const bodyText =
          err && typeof err === 'object' && 'body' in err && typeof (err as { body?: unknown }).body === 'string'
            ? (err as { body: string }).body.slice(0, 200)
            : err instanceof Error
              ? err.message
              : 'Push delivery failed';

        console.error('[web-push] sendNotification failed', {
          host,
          statusCode,
          body: bodyText,
          subject: configuredSubject,
        });

        details.push({
          deviceKey: device.deviceKey,
          host,
          ok: false,
          statusCode: statusCode || undefined,
          error: bodyText,
        });

        const isKeyMismatch =
          statusCode === 403 && /VapidPkHashMismatch|public key/i.test(bodyText);
        if (statusCode === 404 || statusCode === 410 || isKeyMismatch) {
          await clearStalePushSubscription(device.deviceKey).catch(() => undefined);
        }
      }
    })
  );

  return { pushSent, pushFailed, details };
}

function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return (
    error.code === '42P01' ||
    error.code === 'PGRST205' ||
    (error.message?.includes('Could not find the table') ?? false)
  );
}

async function readLocalNotifications(): Promise<NotificationRecord[]> {
  try {
    const raw = await fs.readFile(LOCAL_NOTIFICATIONS_PATH, 'utf8');
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as NotificationRecord[]) : [];
  } catch {
    return [];
  }
}

async function writeLocalNotifications(items: NotificationRecord[]): Promise<void> {
  await fs.mkdir(path.dirname(LOCAL_NOTIFICATIONS_PATH), { recursive: true });
  await fs.writeFile(LOCAL_NOTIFICATIONS_PATH, JSON.stringify(items.slice(0, 500), null, 2), 'utf8');
}

export async function dispatchNotificationToMember(input: {
  recipientDisplayName: string;
  senderName: string;
  billId?: string | null;
  type: NotificationType;
  title: string;
  body: string;
  url: string;
}): Promise<{ record: NotificationRecord; pushSent: number; pushFailed: number }> {
  const recipientDisplayName = input.recipientDisplayName.trim();
  const recipientNormalizedName = normalizeMemberName(recipientDisplayName);
  const now = new Date().toISOString();

  const supabase = getServerSupabase();
  let record: NotificationRecord | null = null;

  const { data, error } = await supabase
    .from('notifications')
    .insert({
      recipient_normalized_name: recipientNormalizedName,
      recipient_display_name: recipientDisplayName,
      sender_name: input.senderName.trim(),
      bill_id: input.billId ?? null,
      type: input.type,
      title: input.title,
      body: input.body,
      url: input.url,
    })
    .select('*')
    .single();

  if (!error && data) {
    record = {
      id: String(data.id),
      recipientNormalizedName: String(data.recipient_normalized_name),
      recipientDisplayName: String(data.recipient_display_name),
      senderName: String(data.sender_name),
      billId: data.bill_id ? String(data.bill_id) : null,
      type: data.type as NotificationType,
      title: String(data.title),
      body: String(data.body),
      url: String(data.url || '/history'),
      readAt: data.read_at ? String(data.read_at) : null,
      createdAt: String(data.created_at || now),
    };
  } else if (isMissingTable(error)) {
    record = {
      id: crypto.randomUUID(),
      recipientNormalizedName,
      recipientDisplayName,
      senderName: input.senderName.trim(),
      billId: input.billId ?? null,
      type: input.type,
      title: input.title,
      body: input.body,
      url: input.url,
      readAt: null,
      createdAt: now,
    };
    const local = await readLocalNotifications();
    await writeLocalNotifications([record, ...local]);
  } else {
    throw new Error(formatSupabaseError(error, 'ไม่สามารถบันทึกการแจ้งเตือนได้'));
  }

  let pushSent = 0;
  let pushFailed = 0;

  if (ensureVapidConfigured()) {
    const devices: MemberDeviceRecord[] = await listDevicesForMembers([
      recipientNormalizedName,
    ]).catch(() => []);
    const pushDevices = devices.filter(isPushReadyDevice);

    if (pushDevices.length > 0) {
      const sentResult = await sendWebPushToDevices(pushDevices, {
        title: input.title,
        body: input.body,
        url: input.url,
        tag: `webill-${input.type}-${input.billId || 'general'}`,
      });
      pushSent = sentResult.pushSent;
      pushFailed = sentResult.pushFailed;
    }
  }

  return { record, pushSent, pushFailed };
}

export async function sendTestPushForSession(
  session: Session,
  deviceKey?: string
): Promise<
  | {
      status: 200;
      sent: number;
      failed: number;
      endpoints: string[];
      errors: string[];
    }
  | { status: 400 | 503; error: string }
> {
  if (!ensureVapidConfigured()) {
    return {
      status: 503,
      error: 'เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า VAPID Public/Private Key สำหรับ Web Push',
    };
  }

  const memberKey = session.role === 'admin' ? 'admin' : session.normalizedName;
  const devices = await listDevicesForMembers([memberKey]);
  const pushDevices = devices.filter(isPushReadyDevice);

  const cleanKey = deviceKey?.trim();
  const targeted = cleanKey
    ? pushDevices.filter((d) => d.deviceKey === cleanKey)
    : pushDevices;
  const finalTargets = targeted.length > 0 ? targeted : pushDevices;

  if (finalTargets.length === 0) {
    return {
      status: 400,
      error: 'อุปกรณ์นี้ยังไม่ได้ลงทะเบียนรับ Push กรุณากดปุ่ม "เปิด Push" ก่อนทดสอบ',
    };
  }

  const res = await sendWebPushToDevices(finalTargets, {
    title: 'ทดสอบแจ้งเตือน We Bill',
    body: `สวัสดี ${session.displayName} อุปกรณ์นี้รับ Push Notification ได้ปกติแล้ว`,
    url: '/history',
    tag: `webill-test-${Date.now()}`,
  });

  return {
    status: 200,
    sent: res.pushSent,
    failed: res.pushFailed,
    endpoints: Array.from(new Set(res.details.map((d) => d.host))),
    errors: res.details
      .filter((d) => !d.ok)
      .map((d) => `${d.host}${d.statusCode ? ` (${d.statusCode})` : ''}: ${d.error || 'failed'}`),
  };
}

export async function listNotificationsForSession(
  session: Session
): Promise<{ notifications: NotificationRecord[]; unreadCount: number }> {
  const supabase = getServerSupabase();
  let query = supabase
    .from('notifications')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(40);

  if (session.role !== 'admin') {
    query = query.eq('recipient_normalized_name', session.normalizedName);
  }

  const { data, error } = await query;

  if (!error && data) {
    const notifications: NotificationRecord[] = data.map((row) => ({
      id: String(row.id),
      recipientNormalizedName: String(row.recipient_normalized_name),
      recipientDisplayName: String(row.recipient_display_name),
      senderName: String(row.sender_name),
      billId: row.bill_id ? String(row.bill_id) : null,
      type: row.type as NotificationType,
      title: String(row.title),
      body: String(row.body),
      url: String(row.url || '/history'),
      readAt: row.read_at ? String(row.read_at) : null,
      createdAt: String(row.created_at || ''),
    }));
    const unreadCount = notifications.filter((n) => !n.readAt).length;
    return { notifications, unreadCount };
  }

  if (isMissingTable(error)) {
    const local = await readLocalNotifications();
    const filtered =
      session.role === 'admin'
        ? local
        : local.filter((n) => n.recipientNormalizedName === session.normalizedName);
    const sliced = filtered.slice(0, 40);
    return {
      notifications: sliced,
      unreadCount: sliced.filter((n) => !n.readAt).length,
    };
  }

  throw new Error(formatSupabaseError(error, 'ไม่สามารถโหลดการแจ้งเตือนได้'));
}

export async function markNotificationsReadForSession(
  session: Session,
  ids?: string[]
): Promise<void> {
  const now = new Date().toISOString();
  const supabase = getServerSupabase();
  let query = supabase.from('notifications').update({ read_at: now }).is('read_at', null);

  if (session.role !== 'admin') {
    query = query.eq('recipient_normalized_name', session.normalizedName);
  }
  if (ids && ids.length > 0) {
    query = query.in('id', ids);
  }

  const { error } = await query;
  if (!error) return;
  if (!isMissingTable(error)) {
    throw new Error(formatSupabaseError(error, 'ไม่สามารถอัปเดตสถานะอ่านแล้วได้'));
  }

  const local = await readLocalNotifications();
  const idSet = ids && ids.length > 0 ? new Set(ids) : null;
  const next = local.map((item) => {
    const recipientMatch =
      session.role === 'admin' || item.recipientNormalizedName === session.normalizedName;
    const idMatch = !idSet || idSet.has(item.id);
    if (recipientMatch && idMatch && !item.readAt) {
      return { ...item, readAt: now };
    }
    return item;
  });
  await writeLocalNotifications(next);
}
