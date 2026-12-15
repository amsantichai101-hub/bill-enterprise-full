import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import * as webpush from 'web-push';
import { NotificationRecord, NotificationType, Session } from '@/lib/types';
import { normalizeMemberName } from '@/lib/rbac';
import { clearStalePushSubscription, listDevicesForMembers } from '@/lib/server/devices-store';
import { formatSupabaseError, getServerSupabase } from '@/lib/server/supabase';

const LOCAL_NOTIFICATIONS_PATH = path.join(process.cwd(), '.data', 'notifications.json');

let vapidConfigured = false;

function ensureVapidConfigured(): boolean {
  if (vapidConfigured) return true;
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@webill.local';
  if (!publicKey || !privateKey) return false;
  webpush.setVapidDetails(subject, publicKey, privateKey);
  vapidConfigured = true;
  return true;
}

export function getPublicVapidKey(): string | null {
  return process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim() || null;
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
    const devices = await listDevicesForMembers([recipientNormalizedName]).catch(() => []);
    const pushDevices = devices.filter((d) => d.pushSubscription);

    await Promise.all(
      pushDevices.map(async (device) => {
        if (!device.pushSubscription) return;
        try {
          await webpush.sendNotification(
            device.pushSubscription,
            JSON.stringify({
              title: input.title,
              body: input.body,
              url: input.url,
              tag: `webill-${input.type}-${input.billId || 'general'}`,
            })
          );
          pushSent += 1;
        } catch (err: unknown) {
          pushFailed += 1;
          const statusCode =
            err && typeof err === 'object' && 'statusCode' in err
              ? Number((err as { statusCode?: number }).statusCode)
              : 0;
          if (statusCode === 404 || statusCode === 410) {
            await clearStalePushSubscription(device.deviceKey).catch(() => undefined);
          }
        }
      })
    );
  }

  return { record, pushSent, pushFailed };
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
