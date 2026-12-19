export type Category = 'food' | 'drink' | 'mixer' | 'shared' | 'personal';
export type SplitMode = 'all' | 'selected' | 'owner' | 'weighted-tier' | 'none';
export type DrinkTier = 'none' | 'low' | 'mid' | 'high' | 'heavy';
export type BillStatus = 'draft' | 'calculated' | 'sent' | 'pending' | 'paid';
export type PaymentStatus = 'unpaid' | 'paid_by_slip' | 'verified';
export type SlipStatus = 'submitted' | 'verified' | 'rejected';
export type NotificationType = 'bill_sent' | 'follow_up' | 'slip_uploaded' | 'slip_rejected';

export interface Person {
  id: string;
  name: string;
  active: boolean;
  drinkTier: DrinkTier;
  note?: string;
  isPaid?: boolean;
  paymentStatus?: PaymentStatus;
  paidAt?: string;
  lastRemindedAt?: string;
}

export interface Item {
  id: string;
  name: string;
  category: Category;
  qty: number;
  unitPrice: number;
  discountPercent: number;
  splitMode: SplitMode;
  participantIds: string[];
  ownerId?: string;
  note?: string;
}

export interface AppSettings {
  taxPercent: number;
  servicePercent: number;
  overallDiscount: number;
  sharedPool: number;
  currency: string;
}

export interface BillState {
  id?: string;
  name: string;
  eventDate?: string;
  ownerName?: string;
  promptPayNumber?: string;
  status?: BillStatus;
  isCollectionOpen?: boolean;
  sentAt?: string;
  people: Person[];
  items: Item[];
  settings: AppSettings;
  attachedImage?: string;
}

export interface PersonBreakdown {
  personId: string;
  name: string;
  shared: number;
  weighted: number;
  personal: number;
  total: number;
  details: string[];
  isPaid?: boolean;
}

export type SessionRole = 'admin' | 'member' | 'guest';

export type Session =
  | {
      role: 'admin';
      displayName: string;
      canCreateBill: true;
      issuedAt: number;
      expiresAt: number;
    }
  | {
      role: 'member';
      memberName: string;
      normalizedName: string;
      displayName: string;
      deviceKey?: string;
      canCreateBill: true;
      issuedAt: number;
      expiresAt: number;
    }
  | {
      role: 'guest';
      displayName: string;
      normalizedName: string;
      allowedBillIds: string[];
      canCreateBill: false;
      issuedAt: number;
      expiresAt: number;
    };

export interface BillAccess {
  canView: boolean;
  canEdit: boolean;
  canDelete: boolean;
  relation: 'admin' | 'owner' | 'participant' | 'guest' | 'none';
}

export interface BillListItem {
  id: string;
  name: string;
  event_date: string | null;
  created_at: string;
  owner_name: string | null;
  status: BillStatus;
  is_collection_open: boolean;
  promptpay_number: string | null;
  data: BillState | null;
  access: BillAccess;
}

export interface PublicBillOption {
  id: string;
  name: string;
  eventDate: string | null;
}

export interface MemberRecord {
  name: string;
  normalizedName: string;
  source: 'roster' | 'bill';
  hasPin?: boolean;
  promptPayNumber?: string | null;
  deviceCount?: number;
  pushEnabledCount?: number;
  createdAt?: string;
}

export interface MemberDirectoryItem {
  name: string;
  pushEnabled: boolean;
  promptPayNumber?: string | null;
}

export interface PushSubscriptionJSON {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface MemberDeviceRecord {
  id: string;
  memberNormalizedName: string;
  memberDisplayName: string;
  deviceKey: string;
  pushSubscription: PushSubscriptionJSON | null;
  userAgent?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SlipQrVerification {
  verified: boolean;
  mode: 'qr_ref' | 'qr_ocr' | 'ocr' | 'api' | 'none';
  sendingBankCode?: string;
  sendingBankName?: string;
  transRef?: string;
  verifiedAmount?: number | null;
  ocrAmounts?: number[];
  amountMatched?: boolean | null;
  receiverMatched?: boolean | null;
  imageHash?: string;
  verifiedAt?: string;
  message?: string;
}

export interface PaymentSlipRecord {
  id: string;
  billId: string;
  personLegacyId: string;
  personName: string;
  uploadedByName: string;
  amount: number;
  storagePath: string;
  mimeType: string;
  note?: string;
  status: SlipStatus;
  createdAt: string;
  reviewedAt?: string | null;
  imageUrl: string;
  qrVerification?: SlipQrVerification | null;
}

export interface NotificationRecord {
  id: string;
  recipientNormalizedName: string;
  recipientDisplayName: string;
  senderName: string;
  billId?: string | null;
  type: NotificationType;
  title: string;
  body: string;
  url: string;
  readAt?: string | null;
  createdAt: string;
}

export interface NotifyBillResult {
  notifiedCount: number;
  pushSentCount: number;
  pushFailedCount: number;
  recipients: string[];
  billStatus?: BillStatus;
}
