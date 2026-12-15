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

export function isPushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  );
}

export async function enablePushForCurrentDevice(): Promise<{
  enabled: boolean;
  deviceKey: string;
  reason?: string;
}> {
  const deviceKey = getOrCreateDeviceKey();

  if (!isPushSupported()) {
    await registerDevice(deviceKey, null);
    return {
      enabled: false,
      deviceKey,
      reason: 'เบราว์เซอร์นี้ยังไม่รองรับ Web Push (หากใช้ iOS ให้กด Add to Home Screen ก่อน) ระบบยังแจ้งเตือนในแอปให้ตามปกติ',
    };
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    await registerDevice(deviceKey, null);
    return {
      enabled: false,
      deviceKey,
      reason: 'คุณยังไม่ได้อนุญาตการแจ้งเตือน ระบบบันทึก Device Key และแสดงแจ้งเตือนในแอปแทนแล้ว',
    };
  }

  const status = await getDeviceStatus();
  if (!status.vapidPublicKey) {
    await registerDevice(deviceKey, null);
    return {
      enabled: false,
      deviceKey,
      reason: 'เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า VAPID Public Key',
    };
  }

  const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  await navigator.serviceWorker.ready;

  let subscription = await registration.pushManager.getSubscription();
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(status.vapidPublicKey),
    });
  }

  const subJson = subscription.toJSON() as PushSubscriptionJSON;
  await registerDevice(deviceKey, subJson);
  return { enabled: true, deviceKey };
}
