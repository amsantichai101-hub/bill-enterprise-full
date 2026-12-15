import { demoState } from '@/data/demo';
import {
  BillState,
  BillStatus,
  Category,
  DrinkTier,
  Item,
  Person,
  SplitMode,
} from '@/lib/types';
import { clone, uid } from '@/lib/utils';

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

export function newBlankBill(defaultOwnerName = ''): BillState {
  const base = clone(demoState);
  delete base.id;

  return {
    ...base,
    name: '',
    eventDate: todayString(),
    ownerName: defaultOwnerName,
    promptPayNumber: '',
    status: 'draft',
    people: defaultOwnerName ? [emptyPerson(defaultOwnerName)] : [],
    items: [],
    attachedImage: '',
    settings: {
      ...base.settings,
      taxPercent: 0,
      servicePercent: 0,
      overallDiscount: 0,
      sharedPool: 0,
    },
  };
}

export function normalizeImportedBill(raw: unknown, lockedOwnerName?: string): BillState {
  const source =
    raw && typeof raw === 'object' && 'state' in raw
      ? (raw as { state: Record<string, unknown> }).state
      : (raw as Record<string, unknown>);

  const base = clone(demoState);
  const rawSettings =
    source?.settings && typeof source.settings === 'object'
      ? (source.settings as Partial<BillState['settings']>)
      : {};

  const peopleList = Array.isArray(source?.people)
    ? source.people.map((entry) => {
        const p = (entry ?? {}) as Record<string, unknown>;
        return {
          id: typeof p.id === 'string' && p.id ? p.id : uid(),
          name: typeof p.name === 'string' ? p.name : '',
          active: typeof p.active === 'boolean' ? p.active : true,
          drinkTier: DRINK_TIERS.includes(p.drinkTier as DrinkTier)
            ? (p.drinkTier as DrinkTier)
            : 'mid',
          note: typeof p.note === 'string' ? p.note : '',
          isPaid: typeof p.isPaid === 'boolean' ? p.isPaid : false,
        };
      })
    : [];

  const itemList = Array.isArray(source?.items)
    ? source.items.map((entry) => {
        const it = (entry ?? {}) as Record<string, unknown>;
        return {
          id: typeof it.id === 'string' && it.id ? it.id : uid(),
          name: typeof it.name === 'string' ? it.name : '',
          category: CATEGORIES.includes(it.category as Category)
            ? (it.category as Category)
            : 'food',
          qty: Number(it.qty || 0),
          unitPrice: Number(it.unitPrice || 0),
          discountPercent: Number(it.discountPercent || 0),
          splitMode: SPLIT_MODES.includes(it.splitMode as SplitMode)
            ? (it.splitMode as SplitMode)
            : 'all',
          participantIds: Array.isArray(it.participantIds)
            ? it.participantIds.filter((id): id is string => typeof id === 'string')
            : [],
          ownerId: typeof it.ownerId === 'string' ? it.ownerId : '',
          note: typeof it.note === 'string' ? it.note : '',
        };
      })
    : [];

  return {
    name: typeof source?.name === 'string' ? source.name : '',
    eventDate: typeof source?.eventDate === 'string' ? source.eventDate : todayString(),
    ownerName: lockedOwnerName ?? (typeof source?.ownerName === 'string' ? source.ownerName : ''),
    promptPayNumber: typeof source?.promptPayNumber === 'string' ? source.promptPayNumber : '',
    status: BILL_STATUSES.includes(source?.status as BillStatus)
      ? (source.status as BillStatus)
      : 'draft',
    attachedImage: typeof source?.attachedImage === 'string' ? source.attachedImage : '',
    settings: {
      ...base.settings,
      ...rawSettings,
    },
    people: peopleList,
    items: itemList,
  };
}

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
