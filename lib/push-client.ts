'use client';

import { getDeviceStatus, registerDevice } from '@/lib/repo';
import { PushSubscriptionJSON } from '@/lib/types';

const DEVICE_KEY_STORAGE = 'webill_device_key_v1';

export function getOrCreateDeviceKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    const existing = window.localStorage.getItem(DEVICE_KEY_STORAGE);
    if (existing && existing.length >= 12) return existing;
    const generated =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `wb_${crypto.randomUUID()}`
        : `wb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    window.localStorage.setItem(DEVICE_KEY_STORAGE, generated);
    return generated;
  } catch {
    return `wb_mem_${Date.now().toString(36)}`;
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function keysMatch(
  existingKey: ArrayBuffer | null | undefined,
  expectedKey: Uint8Array<ArrayBuffer>
): boolean {
  if (!existingKey) return false;
  const current = new Uint8Array(existingKey);
  if (current.length !== expectedKey.length) return false;
  for (let i = 0; i < current.length; i += 1) {
    if (current[i] !== expectedKey[i]) return false;
  }
  return true;
}

function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1)
  );
}

function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    nav.standalone === true
  );
}

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

/**
 * Checks whether THIS browser/device actually has an active Push subscription matching
 * the server's VAPID key, and silently re-syncs it to the current signed-in member.
 */
export async function syncCurrentDevicePushStatus(
  deviceKey: string,
  vapidPublicKey: string | null
): Promise<boolean> {
  if (!deviceKey || !isPushSupported()) return false;

  try {
    const reg =
      (await navigator.serviceWorker.getRegistration('/')) ||
      (await navigator.serviceWorker.register('/sw.js', { scope: '/' }));
    reg.update().catch(() => undefined);

    if (Notification.permission !== 'granted') {
      return false;
    }

    const existing = await reg.pushManager.getSubscription();
    if (!existing) {
      return false;
    }

    if (vapidPublicKey) {
      const expectedKey = urlBase64ToUint8Array(vapidPublicKey);
      if (!keysMatch(existing.options?.applicationServerKey, expectedKey)) {
        // Subscription belongs to a different VAPID key -> silently re-subscribe with current key
        await existing.unsubscribe().catch(() => undefined);
        const fresh = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: expectedKey,
        });
        await registerDevice(deviceKey, fresh.toJSON() as PushSubscriptionJSON);
        return true;
      }
    }

    await registerDevice(deviceKey, existing.toJSON() as PushSubscriptionJSON);
    return true;
  } catch {
    return false;
  }
}

export async function enablePushForCurrentDevice(options?: {
  forceResubscribe?: boolean;
}): Promise<{
  enabled: boolean;
  deviceKey: string;
  reason?: string;
}> {
  const deviceKey = getOrCreateDeviceKey();

  if (typeof window !== 'undefined' && !window.isSecureContext) {
    await registerDevice(deviceKey, null).catch(() => undefined);
    return {
      enabled: false,
      deviceKey,
      reason: 'Web Push ต้องเปิดผ่านลิงก์ HTTPS เท่านั้น (ไม่สามารถรับ Push ผ่าน HTTP ทั่วไปได้)',
    };
  }

  if (isIosDevice() && !isStandalonePwa()) {
    await registerDevice(deviceKey, null).catch(() => undefined);
    return {
      enabled: false,
      deviceKey,
      reason:
        'บน iPhone/iPad ต้องกดปุ่มแชร์ > "เพิ่มไปยังหน้าจอโฮม" แล้วเปิดแอปจากไอคอนบนหน้าจอก่อนจึงจะเปิด Push ได้',
    };
  }

  if (!isPushSupported()) {
    await registerDevice(deviceKey, null).catch(() => undefined);
    return {
      enabled: false,
      deviceKey,
      reason: 'เบราว์เซอร์นี้ยังไม่รองรับ Web Push ระบบจะแสดงแจ้งเตือนในแอปแทนตามปกติ',
    };
  }

  // Request permission IMMEDIATELY inside user gesture (critical for iOS Safari Web Push)
  const permission =
    Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission();

  if (permission !== 'granted') {
    await registerDevice(deviceKey, null).catch(() => undefined);
    return {
      enabled: false,
      deviceKey,
      reason:
        permission === 'denied'
          ? 'สิทธิ์แจ้งเตือนถูกปิดไว้ในเบราว์เซอร์/ตั้งค่าเครื่อง กรุณาเปิดอนุญาตการแจ้งเตือนของเว็บนี้แล้วลองใหม่'
          : 'คุณยังไม่ได้อนุญาตการแจ้งเตือน ระบบจะแสดงแจ้งเตือนในแอปแทน',
    };
  }

  const status = await getDeviceStatus();
  if (!status.vapidPublicKey) {
    await registerDevice(deviceKey, null).catch(() => undefined);
    return {
      enabled: false,
      deviceKey,
      reason: 'เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า VAPID Public Key',
    };
  }

  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await registration.update().catch(() => undefined);
  const readyReg = await navigator.serviceWorker.ready;
  const expectedKey = urlBase64ToUint8Array(status.vapidPublicKey);

  let subscription = await readyReg.pushManager.getSubscription();
  const needsFresh =
    !subscription ||
    Boolean(options?.forceResubscribe) ||
    !keysMatch(subscription.options?.applicationServerKey, expectedKey);

  if (subscription && needsFresh) {
    await subscription.unsubscribe().catch(() => undefined);
    subscription = null;
  }

  if (!subscription) {
    subscription = await readyReg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: expectedKey,
    });
  }

  const subJson = subscription.toJSON() as PushSubscriptionJSON;
  await registerDevice(deviceKey, subJson);
  return { enabled: true, deviceKey };
}
