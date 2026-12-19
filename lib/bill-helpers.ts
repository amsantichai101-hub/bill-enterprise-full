import {
  AppSettings,
  BillListItem,
  BillState,
  BillStatus,
  Category,
  DrinkTier,
  Item,
  Person,
  SplitMode,
} from '@/lib/types';
import { calculateBill } from '@/lib/calc';
import { normalizeMemberName } from '@/lib/rbac';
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

/**
 * Automatically resolves bill status based on payment completion:
 * - If all people who owe money to the owner (or all owed people if only the owner is listed)
 *   have `isPaid === true`, status becomes `'paid'` ('เก็บเงินเรียบร้อยแล้ว').
 * - If not everyone has paid and the current status was `'paid'`, reverts to `'pending'`.
 */
export function resolveAutoBillStatus(bill: BillState): BillStatus {
  const currentStatus: BillStatus = BILL_STATUSES.includes(bill.status as BillStatus)
    ? (bill.status as BillStatus)
    : 'draft';

  const calc = calculateBill(bill);
  const owedRows = calc.rows.filter((r) => r.total > 0);
  if (owedRows.length === 0) {
    return currentStatus;
  }

  const peopleById = new Map((bill.people ?? []).map((p) => [p.id, p]));
  const ownerNorm = normalizeMemberName(bill.ownerName);
  const nonOwnerOwedRows = ownerNorm
    ? owedRows.filter((r) => normalizeMemberName(r.name) !== ownerNorm)
    : owedRows;
  const requiredRows = nonOwnerOwedRows.length > 0 ? nonOwnerOwedRows : owedRows;

  const allRequiredPaid = requiredRows.every((r) => Boolean(peopleById.get(r.personId)?.isPaid));
  if (allRequiredPaid) {
    return 'paid';
  }
  if (currentStatus === 'paid') {
    return 'pending';
  }
  return currentStatus;
}

/**
 * Parses common date formats into YYYY-MM-DD:
 * - YYYY-MM-DD (including ISO timestamps like 2026-12-15T18:30:00Z)
 * - YYYY/MM/DD or YYYY.MM.DD
 * - DD/MM/YYYY or DD-MM-YYYY (supports Thai Buddhist Era year >= 2400 -> AD)
 */
export function parseFlexibleDateString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const formatValidDate = (year: number, month: number, day: number): string | null => {
    const adYear = year >= 2400 ? year - 543 : year;
    if (adYear < 1970 || adYear > 2150 || month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    const probe = new Date(Date.UTC(adYear, month - 1, day));
    if (
      probe.getUTCFullYear() !== adYear ||
      probe.getUTCMonth() !== month - 1 ||
      probe.getUTCDate() !== day
    ) {
      return null;
    }
    return `${String(adYear).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  };

  // YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD (optionally followed by time)
  const ymd = trimmed.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s].*)?$/);
  if (ymd) {
    return formatValidDate(Number(ymd[1]), Number(ymd[2]), Number(ymd[3]));
  }

  // DD/MM/YYYY or DD-MM-YYYY (including Thai BE e.g. 19/12/2569)
  const dmy = trimmed.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s].*)?$/);
  if (dmy) {
    return formatValidDate(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
  }

  // Fallback for RFC / JS Date parseable strings (e.g. "Dec 19, 2026")
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return formatValidDate(
      parsed.getUTCFullYear(),
      parsed.getUTCMonth() + 1,
      parsed.getUTCDate()
    );
  }

  return null;
}

export function extractSortableBillDate(item: {
  event_date?: string | null;
  data?: { eventDate?: string | null } | null;
}): string {
  const fromCol = parseFlexibleDateString(item.event_date);
  if (fromCol) return fromCol;
  const fromData = parseFlexibleDateString(item.data?.eventDate);
  if (fromData) return fromData;
  return '';
}

/**
 * Sorts bills by bill date descending (newest bill date first),
 * placing undated bills after dated ones and using created_at descending as tie-breaker.
 */
export function compareBillsByDateDesc(
  a: { event_date?: string | null; created_at?: string | null; data?: { eventDate?: string | null } | null },
  b: { event_date?: string | null; created_at?: string | null; data?: { eventDate?: string | null } | null }
): number {
  const dateA = extractSortableBillDate(a);
  const dateB = extractSortableBillDate(b);
  if (dateA !== dateB) {
    if (!dateA) return 1;
    if (!dateB) return -1;
    return dateB.localeCompare(dateA);
  }
  const createdA = a.created_at || '';
  const createdB = b.created_at || '';
  return createdB.localeCompare(createdA);
}

/**
 * Filters bill list items by bill name, owner/payer name, participant name, or bill date.
 */
export function filterBillsBySearchQuery(
  bills: BillListItem[],
  query: string
): BillListItem[] {
  const terms = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  if (terms.length === 0) return bills;

  return bills.filter((item) => {
    const peopleNames = (item.data?.people ?? []).map((p) => p.name).join(' ');
    const haystack = [
      item.name,
      item.data?.name || '',
      item.owner_name || '',
      item.data?.ownerName || '',
      item.event_date || '',
      item.data?.eventDate || '',
      peopleNames,
    ]
      .join(' ')
      .toLowerCase();

    return terms.every((term) => haystack.includes(term));
  });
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

  const dateKeys = [
    'eventDate',
    'event_date',
    'billDate',
    'bill_date',
    'date',
    'receiptDate',
    'receipt_date',
    'transactionDate',
    'transaction_date',
    'createdAt',
    'created_at',
  ];
  const rawImportedDate = pickString(source, dateKeys) || pickString(root, dateKeys);
  const parsedImportedDate = parseFlexibleDateString(rawImportedDate);

  const importedBill: BillState = {
    name: pickString(source, ['name', 'title', 'billName']),
    eventDate: parsedImportedDate || todayString(),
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

  importedBill.status = resolveAutoBillStatus(importedBill);
  return importedBill;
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
