import {
  BillAccess,
  BillListItem,
  BillState,
  MemberDirectoryItem,
  MemberRecord,
  NotificationRecord,
  NotifyBillResult,
  PaymentSlipRecord,
  PublicBillOption,
  PushSubscriptionJSON,
  Session,
} from '@/lib/types';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      payload?.error || `Request failed (${res.status})`,
      res.status,
      payload?.code
    );
  }
  return payload as T;
}

export async function getSession(): Promise<Session | null> {
  const data = await requestJson<{ session: Session | null }>('/api/auth/session', {
    cache: 'no-store',
  });
  return data.session;
}

export async function loginAdmin(password: string): Promise<Session> {
  const data = await requestJson<{ session: Session }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ mode: 'admin', password }),
  });
  return data.session;
}

export async function loginMember(
  name: string,
  options?: { pin?: string; deviceKey?: string }
): Promise<{ session: Session; isNew?: boolean }> {
  return requestJson<{ session: Session; isNew?: boolean }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      mode: 'member',
      name,
      pin: options?.pin,
      deviceKey: options?.deviceKey,
    }),
  });
}

export async function loginGuest(name: string, billIds: string[]): Promise<Session> {
  const data = await requestJson<{ session: Session }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ mode: 'guest', name, billIds }),
  });
  return data.session;
}

export async function logout(): Promise<void> {
  await requestJson<{ ok: true }>('/api/auth/logout', { method: 'POST' });
}

export async function getPublicBillOptions(): Promise<PublicBillOption[]> {
  const data = await requestJson<{ bills: PublicBillOption[] }>('/api/auth/public-bills', {
    cache: 'no-store',
  });
  return data.bills;
}

export async function getBills(): Promise<{ bills: BillListItem[]; session: Session }> {
  return requestJson<{ bills: BillListItem[]; session: Session }>('/api/bills', {
    cache: 'no-store',
  });
}

export async function getBillDetail(
  id: string
): Promise<{ bill: BillState; access: BillAccess; session: Session }> {
  return requestJson<{ bill: BillState; access: BillAccess; session: Session }>(
    `/api/bills/${encodeURIComponent(id)}`,
    { cache: 'no-store' }
  );
}

export async function saveBill(
  state: BillState
): Promise<{ id: string; bill: BillState; access: BillAccess }> {
  if (state.id) {
    return requestJson<{ id: string; bill: BillState; access: BillAccess }>(
      `/api/bills/${encodeURIComponent(state.id)}`,
      {
        method: 'PUT',
        body: JSON.stringify(state),
      }
    );
  }
  return requestJson<{ id: string; bill: BillState; access: BillAccess }>('/api/bills', {
    method: 'POST',
    body: JSON.stringify(state),
  });
}

export async function deleteBill(id: string): Promise<void> {
  await requestJson<{ deleted: true }>(`/api/bills/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

export async function setBillCollectionOpen(
  id: string,
  isCollectionOpen: boolean
): Promise<{ id: string; isCollectionOpen: boolean; bill: BillState }> {
  return requestJson<{ id: string; isCollectionOpen: boolean; bill: BillState }>(
    `/api/bills/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ isCollectionOpen }),
    }
  );
}

export async function listMembers(): Promise<{ members: MemberRecord[]; storage: 'supabase' | 'local' }> {
  return requestJson<{ members: MemberRecord[]; storage: 'supabase' | 'local' }>('/api/members', {
    cache: 'no-store',
  });
}

export async function getMemberDirectory(): Promise<MemberDirectoryItem[]> {
  const data = await requestJson<{ names: MemberDirectoryItem[] }>(
    '/api/members/directory',
    { cache: 'no-store' }
  );
  return data.names;
}

export async function addMember(input: {
  name: string;
  pin?: string;
  promptPayNumber?: string;
}): Promise<MemberRecord> {
  const data = await requestJson<{ member: MemberRecord }>('/api/members', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return data.member;
}

export async function updateMemberAdmin(input: {
  targetName: string;
  name?: string;
  pin?: string;
  clearPin?: boolean;
  promptPayNumber?: string | null;
}): Promise<{ member: MemberRecord; renamed: boolean }> {
  return requestJson<{ member: MemberRecord; renamed: boolean }>('/api/members', {
    method: 'PATCH',
    body: JSON.stringify(input),
  });
}

export async function getMyMemberProfile(): Promise<MemberRecord> {
  const data = await requestJson<{ member: MemberRecord }>('/api/members/me', {
    cache: 'no-store',
  });
  return data.member;
}

export async function updateMyMemberProfile(input: {
  name?: string;
  pin?: string;
  clearPin?: boolean;
  currentPin?: string;
  promptPayNumber?: string | null;
}): Promise<{ member: MemberRecord; session: Session; renamed: boolean }> {
  return requestJson<{ member: MemberRecord; session: Session; renamed: boolean }>(
    '/api/members/me',
    {
      method: 'PATCH',
      body: JSON.stringify(input),
    }
  );
}

export async function removeMember(name: string): Promise<void> {
  await requestJson<{ deleted: true }>(`/api/members?name=${encodeURIComponent(name)}`, {
    method: 'DELETE',
  });
}

export async function getDeviceStatus(): Promise<{
  vapidPublicKey: string | null;
  devices: Array<{ id: string; deviceKey: string; hasPush: boolean; updatedAt: string }>;
}> {
  return requestJson('/api/devices', { cache: 'no-store' });
}

export async function registerDevice(
  deviceKey: string,
  pushSubscription?: PushSubscriptionJSON | null
): Promise<{
  device: { id: string; deviceKey: string; hasPush: boolean; updatedAt: string };
  storage: 'supabase' | 'local';
}> {
  return requestJson('/api/devices', {
    method: 'POST',
    body: JSON.stringify({ deviceKey, pushSubscription }),
  });
}

export async function sendTestPush(deviceKey?: string): Promise<{
  sent: number;
  failed: number;
  endpoints: string[];
  errors: string[];
}> {
  return requestJson('/api/devices/test-push', {
    method: 'POST',
    body: JSON.stringify({ deviceKey }),
  });
}

export async function getNotifications(): Promise<{
  notifications: NotificationRecord[];
  unreadCount: number;
}> {
  return requestJson('/api/notifications', { cache: 'no-store' });
}

export async function markNotificationsRead(ids?: string[]): Promise<void> {
  await requestJson('/api/notifications', {
    method: 'PATCH',
    body: JSON.stringify({ ids }),
  });
}

export async function notifyBillMembers(
  billId: string,
  kind: 'bill_sent' | 'follow_up',
  targetNames?: string[]
): Promise<NotifyBillResult> {
  return requestJson(`/api/bills/${encodeURIComponent(billId)}/notify`, {
    method: 'POST',
    body: JSON.stringify({ kind, targetNames }),
  });
}

export async function getBillSlips(billId: string): Promise<PaymentSlipRecord[]> {
  const data = await requestJson<{ slips: PaymentSlipRecord[] }>(
    `/api/bills/${encodeURIComponent(billId)}/slips`,
    { cache: 'no-store' }
  );
  return data.slips;
}

export async function uploadPaymentSlip(
  billId: string,
  personId: string,
  file: File,
  options?: { note?: string; qrPayload?: string }
): Promise<{ slip: PaymentSlipRecord; bill: BillState; ownerNotified: boolean }> {
  const form = new FormData();
  form.append('personId', personId);
  form.append('file', file);
  if (options?.note) form.append('note', options.note);
  if (options?.qrPayload) form.append('qrPayload', options.qrPayload);

  const res = await fetch(`/api/bills/${encodeURIComponent(billId)}/slips`, {
    method: 'POST',
    credentials: 'same-origin',
    body: form,
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(payload?.error || `อัปโหลดสลิปไม่สำเร็จ (${res.status})`, res.status);
  }
  return payload as { slip: PaymentSlipRecord; bill: BillState; ownerNotified: boolean };
}

export async function reverifyPaymentSlipAuto(
  billId: string,
  slipId: string
): Promise<{ slip: PaymentSlipRecord; bill: BillState }> {
  return requestJson(
    `/api/bills/${encodeURIComponent(billId)}/slips/${encodeURIComponent(slipId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ action: 'auto_verify' }),
    }
  );
}

export async function verifyPaymentSlipByQr(
  billId: string,
  slipId: string,
  qrPayload: string
): Promise<{ slip: PaymentSlipRecord; bill: BillState }> {
  return requestJson(
    `/api/bills/${encodeURIComponent(billId)}/slips/${encodeURIComponent(slipId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ action: 'verify_qr', qrPayload }),
    }
  );
}

export async function reviewPaymentSlip(
  billId: string,
  slipId: string,
  decision: 'verified' | 'rejected'
): Promise<{ slip: PaymentSlipRecord; bill: BillState }> {
  return requestJson(`/api/bills/${encodeURIComponent(billId)}/slips/${encodeURIComponent(slipId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ decision }),
  });
}
