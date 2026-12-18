import {
  AppSettings,
  BillState,
  BillStatus,
  Category,
  DrinkTier,
  Item,
  Person,
  SplitMode,
} from '@/lib/types';
import { uid } from '@/lib/utils';

export const CATEGORIES: Category[] = ['food', 'drink', 'mixer', 'shared', 'personal'];
export const SPLIT_MODES: SplitMode[] = ['all', 'selected', 'owner', 'weighted-tier', 'none'];
export const DRINK_TIERS: DrinkTier[] = ['none', 'low', 'mid', 'high', 'heavy'];
export const BILL_STATUSES: BillStatus[] = ['draft', 'calculated', 'sent', 'pending', 'paid'];

export const CATEGORY_LABELS: Record<Category, string> = {
  food: 'อาหาร',
  drink: 'เครื่องดื่ม',
  mixer: 'มิกเซอร์',
  shared: 'กองกลาง',
  personal: 'ส่วนตัว',
};

export const SPLIT_MODE_LABELS: Record<SplitMode, string> = {
  all: 'หารทุกคน',
  selected: 'เลือกเฉพาะคน',
  owner: 'เฉพาะเจ้าของ',
  'weighted-tier': 'ตามระดับการดื่ม',
  none: 'ไม่ต้องหาร',
};

export const DRINK_TIER_LABELS: Record<DrinkTier, string> = {
  none: 'ไม่ดื่ม',
  low: 'น้อย',
  mid: 'ปานกลาง',
  high: 'มาก',
  heavy: 'มากเป็นพิเศษ',
};

export const STATUS_LABELS: Record<BillStatus, string> = {
  draft: 'ร่าง / กำลังทำ',
  calculated: 'คิดเงินแล้ว',
  sent: 'ส่งบิลแล้ว',
  pending: 'รอเก็บเงิน',
  paid: 'เก็บเงินเรียบร้อยแล้ว',
};

export const DEFAULT_BILL_SETTINGS: AppSettings = {
  taxPercent: 0,
  servicePercent: 0,
  overallDiscount: 0,
  sharedPool: 0,
  currency: '฿',
};

export function emptyPerson(name = ''): Person {
  return {
    id: uid(),
    name,
    active: true,
    drinkTier: 'mid',
    isPaid: false,
    note: '',
  };
}

export function emptyItem(): Item {
  return {
    id: uid(),
    name: '',
    category: 'food',
    qty: 1,
    unitPrice: 0,
    discountPercent: 0,
    splitMode: 'all',
    participantIds: [],
  };
}

export function todayString(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function isBillCollectionOpen(
  bill: Pick<BillState, 'isCollectionOpen'> | null | undefined
): boolean {
  return bill?.isCollectionOpen !== false;
}

export function newBlankBill(defaultOwnerName = ''): BillState {
  return {
    name: '',
    eventDate: todayString(),
    ownerName: defaultOwnerName,
    promptPayNumber: '',
    status: 'draft',
    isCollectionOpen: true,
    people: [],
    items: [],
    attachedImage: '',
    settings: { ...DEFAULT_BILL_SETTINGS },
  };
}

export function buildRollForwardBill(
  source: BillState,
  lockedOwnerName?: string,
  today = todayString()
): BillState {
  const baseName = (source.name || '').replace(/\s*-\s*ต่อรอบ\s*\d{4}-\d{2}-\d{2}\s*$/u, '').trim();
  return {
    name: baseName ? `${baseName} - ต่อรอบ ${today}` : `บิลใหม่ ${today}`,
    eventDate: today,
    ownerName: lockedOwnerName ?? source.ownerName ?? '',
    promptPayNumber: source.promptPayNumber ?? '',
    status: 'draft',
    isCollectionOpen: true,
    attachedImage: '',
    settings: {
      ...DEFAULT_BILL_SETTINGS,
      ...(source.settings ?? {}),
    },
    people: (source.people ?? []).map((p) => ({
      ...p,
      isPaid: false,
      paymentStatus: 'unpaid',
      paidAt: undefined,
      lastRemindedAt: undefined,
    })),
    items: (source.items ?? []).map((item) => ({
      ...item,
      participantIds: [...(item.participantIds ?? [])],
    })),
  };
}

function toFiniteNumber(value: unknown, fallback = 0): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value.replace(/,/g, '').trim());
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function pickString(obj: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim() !== '') {
      return val.trim();
    }
  }
  return '';
}

export function normalizeImportedBill(raw: unknown, lockedOwnerName?: string): BillState {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('รูปแบบ JSON ต้องเป็น Object เช่น { "name": "...", "people": [...], "items": [...] }');
  }

  const root = raw as Record<string, unknown>;
  const source =
    root.state && typeof root.state === 'object' && !Array.isArray(root.state)
      ? (root.state as Record<string, unknown>)
      : root;

  const rawSettings =
    source.settings && typeof source.settings === 'object' && !Array.isArray(source.settings)
      ? (source.settings as Record<string, unknown>)
      : {};

  const peopleList: Person[] = [];
  const personIdById = new Map<string, string>();
  const personIdByLowerName = new Map<string, string>();

  const registerPerson = (person: Person) => {
    peopleList.push(person);
    personIdById.set(person.id, person.id);
    const normName = person.name.trim().toLowerCase();
    if (normName && !personIdByLowerName.has(normName)) {
      personIdByLowerName.set(normName, person.id);
    }
  };

  if (Array.isArray(source.people)) {
    for (const entry of source.people) {
      if (typeof entry === 'string') {
        const cleanName = entry.trim();
        if (!cleanName) continue;
        registerPerson(emptyPerson(cleanName));
        continue;
      }
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const p = entry as Record<string, unknown>;
      registerPerson({
        id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : uid(),
        name: pickString(p, ['name', 'displayName', 'memberName']),
        active: typeof p.active === 'boolean' ? p.active : true,
        drinkTier: DRINK_TIERS.includes(p.drinkTier as DrinkTier)
          ? (p.drinkTier as DrinkTier)
          : 'mid',
        note: typeof p.note === 'string' ? p.note : '',
        isPaid: typeof p.isPaid === 'boolean' ? p.isPaid : false,
      });
    }
  }

  const resolvePersonRef = (ref: string): string => {
    const trimmed = ref.trim();
    if (!trimmed) return '';
    const byId = personIdById.get(trimmed);
    if (byId) return byId;
    const byName = personIdByLowerName.get(trimmed.toLowerCase());
    if (byName) return byName;
    const created = emptyPerson(trimmed);
    registerPerson(created);
    return created.id;
  };

  const itemList: Item[] = [];
  if (Array.isArray(source.items)) {
    for (const entry of source.items) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const it = entry as Record<string, unknown>;

      const rawParticipantRefs = Array.isArray(it.participantIds)
        ? it.participantIds
        : Array.isArray(it.participants)
          ? it.participants
          : [];

      const resolvedParticipantIds = Array.from(
        new Set(
          rawParticipantRefs
            .filter((v): v is string => typeof v === 'string' && v.trim() !== '')
            .map((ref) => resolvePersonRef(ref))
            .filter(Boolean)
        )
      );

      const rawOwnerRef = pickString(it, ['ownerId', 'owner', 'ownerName']);
      const resolvedOwnerId = rawOwnerRef ? resolvePersonRef(rawOwnerRef) : '';

      let splitMode: SplitMode = SPLIT_MODES.includes(it.splitMode as SplitMode)
        ? (it.splitMode as SplitMode)
        : 'all';
      if (!SPLIT_MODES.includes(it.splitMode as SplitMode)) {
        if (resolvedOwnerId && resolvedParticipantIds.length === 0) {
          splitMode = 'owner';
        } else if (resolvedParticipantIds.length > 0) {
          splitMode = 'selected';
        }
      }

      const rawQty = it.qty ?? it.quantity;
      const qty = rawQty === undefined || rawQty === null || rawQty === ''
        ? 1
        : Math.max(0, toFiniteNumber(rawQty, 1));
      const unitPrice = Math.max(0, toFiniteNumber(it.unitPrice ?? it.price ?? it.amount, 0));
      const discountPercent = Math.max(
        0,
        Math.min(100, toFiniteNumber(it.discountPercent ?? it.discount, 0))
      );

      itemList.push({
        id: typeof it.id === 'string' && it.id.trim() ? it.id.trim() : uid(),
        name: pickString(it, ['name', 'title', 'item']),
        category: CATEGORIES.includes(it.category as Category)
          ? (it.category as Category)
          : 'food',
        qty,
        unitPrice,
        discountPercent,
        splitMode,
        participantIds: resolvedParticipantIds,
        ownerId: resolvedOwnerId,
        note: typeof it.note === 'string' ? it.note : '',
      });
    }
  }

  const parsedSettings: AppSettings = {
    taxPercent: toFiniteNumber(rawSettings.taxPercent ?? source.taxPercent ?? source.vat, 0),
    servicePercent: toFiniteNumber(
      rawSettings.servicePercent ?? source.servicePercent ?? source.serviceCharge,
      0
    ),
    overallDiscount: toFiniteNumber(
      rawSettings.overallDiscount ?? source.overallDiscount ?? source.discount,
      0
    ),
    sharedPool: toFiniteNumber(rawSettings.sharedPool ?? source.sharedPool, 0),
    currency:
      typeof rawSettings.currency === 'string' && rawSettings.currency.trim()
        ? rawSettings.currency.trim()
        : '฿',
  };

  const importedDate = pickString(source, ['eventDate', 'date']);

  return {
    name: pickString(source, ['name', 'title', 'billName']),
    eventDate: /^\d{4}-\d{2}-\d{2}$/.test(importedDate) ? importedDate : todayString(),
    ownerName: lockedOwnerName ?? pickString(source, ['ownerName', 'owner', 'payer']),
    promptPayNumber: pickString(source, ['promptPayNumber', 'promptPay', 'promptpay']),
    status: BILL_STATUSES.includes(source.status as BillStatus)
      ? (source.status as BillStatus)
      : 'draft',
    isCollectionOpen: source.isCollectionOpen !== false,
    attachedImage: typeof source.attachedImage === 'string' ? source.attachedImage : '',
    settings: parsedSettings,
    people: peopleList,
    items: itemList,
  };
}

export function stripJsonCodeFence(rawText: string): string {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

export function parseBillJsonText(rawText: string, lockedOwnerName?: string): BillState {
  const cleaned = stripJsonCodeFence(rawText);
  if (!cleaned) {
    throw new Error('กรุณาวางข้อความ JSON ก่อนนำเข้า');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'รูปแบบไม่ถูกต้อง';
    throw new Error(`JSON ไม่ถูกต้อง: ${detail}`);
  }

  return normalizeImportedBill(parsed, lockedOwnerName);
}

export const SAMPLE_BILL_JSON = JSON.stringify(
  {
    name: 'ดินเนอร์ทีมวันศุกร์',
    eventDate: '2026-12-19',
    ownerName: 'ต้น',
    promptPayNumber: '0812345678',
    people: ['ต้น', 'พลอย', 'กัน'],
    items: [
      { name: 'ชาบูชุดใหญ่', qty: 1, unitPrice: 1200, category: 'food', splitMode: 'all' },
      {
        name: 'เครื่องดื่ม',
        qty: 2,
        unitPrice: 120,
        category: 'drink',
        participants: ['ต้น', 'กัน'],
      },
    ],
    settings: {
      taxPercent: 7,
      servicePercent: 10,
      overallDiscount: 0,
      sharedPool: 0,
    },
  },
  null,
  2
);

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}

export function safeFileName(name: string | undefined, suffix: string): string {
  const cleaned = (name || 'bill').replace(/[^\wก-๙-]+/g, '_');
  return `${cleaned}_${suffix}`;
}
