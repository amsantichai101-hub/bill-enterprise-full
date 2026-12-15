import { BillAccess, BillState, Person, Session } from '@/lib/types';

export interface BillAccessTarget {
  id?: string;
  owner_name?: string | null;
  ownerName?: string | null;
  people?: Array<Pick<Person, 'name'>>;
  data?: Pick<BillState, 'ownerName' | 'people'> | null;
}

export function normalizeMemberName(name: string | null | undefined): string {
  return (name ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function extractBillOwnerName(bill: BillAccessTarget): string {
  const raw = bill.owner_name || bill.ownerName || bill.data?.ownerName || '';
  return raw.trim();
}

export function extractBillParticipantNames(bill: BillAccessTarget): string[] {
  const people = bill.people ?? bill.data?.people ?? [];
  const names = new Set<string>();
  for (const person of people) {
    const trimmed = (person?.name ?? '').trim();
    if (trimmed) names.add(trimmed);
  }
  return Array.from(names);
}

export function isBillOwner(normalizedName: string, bill: BillAccessTarget): boolean {
  if (!normalizedName) return false;
  return normalizeMemberName(extractBillOwnerName(bill)) === normalizedName;
}

export function isBillParticipant(normalizedName: string, bill: BillAccessTarget): boolean {
  if (!normalizedName) return false;
  const people = bill.people ?? bill.data?.people ?? [];
  return people.some((person) => normalizeMemberName(person?.name) === normalizedName);
}

export function getBillAccess(session: Session | null, bill: BillAccessTarget): BillAccess {
  if (!session) {
    return { canView: false, canEdit: false, canDelete: false, relation: 'none' };
  }

  if (session.role === 'admin') {
    return { canView: true, canEdit: true, canDelete: true, relation: 'admin' };
  }

  if (session.role === 'member') {
    if (isBillOwner(session.normalizedName, bill)) {
      return { canView: true, canEdit: true, canDelete: true, relation: 'owner' };
    }
    if (isBillParticipant(session.normalizedName, bill)) {
      return { canView: true, canEdit: false, canDelete: false, relation: 'participant' };
    }
    return { canView: false, canEdit: false, canDelete: false, relation: 'none' };
  }

  if (bill.id && session.allowedBillIds.includes(bill.id)) {
    return { canView: true, canEdit: false, canDelete: false, relation: 'guest' };
  }

  return { canView: false, canEdit: false, canDelete: false, relation: 'none' };
}

export function canCreateBill(session: Session | null): boolean {
  return Boolean(session && session.canCreateBill);
}

export function canManageMembers(session: Session | null): boolean {
  return session?.role === 'admin';
}

export function canUploadPaymentSlip(
  session: Session | null,
  bill: BillAccessTarget,
  targetPersonName: string
): boolean {
  if (!session) return false;
  const access = getBillAccess(session, bill);
  if (!access.canView) return false;
  if (access.canEdit) return true;
  if (session.role === 'member') {
    return normalizeMemberName(targetPersonName) === session.normalizedName;
  }
  return true;
}

export function canReviewPaymentSlip(session: Session | null, bill: BillAccessTarget): boolean {
  if (!session) return false;
  return getBillAccess(session, bill).canEdit;
}

export function canViewPaymentSlip(
  session: Session | null,
  bill: BillAccessTarget,
  personName: string,
  uploadedByName: string
): boolean {
  if (!session) return false;
  const access = getBillAccess(session, bill);
  if (!access.canView) return false;
  if (access.canEdit) return true;
  const userNorm = session.role === 'admin' ? '' : session.normalizedName;
  return (
    normalizeMemberName(personName) === userNorm ||
    normalizeMemberName(uploadedByName) === userNorm
  );
}

export function checkBillSavePermission(
  session: Session | null,
  existingBill: BillAccessTarget | null
): { allowed: true } | { allowed: false; status: 401 | 403; reason: string } {
  if (!session) {
    return { allowed: false, status: 401, reason: 'กรุณาเข้าสู่ระบบก่อนดำเนินการ' };
  }

  if (!existingBill) {
    if (!canCreateBill(session)) {
      return {
        allowed: false,
        status: 403,
        reason: 'กรุณาลงทะเบียนชื่อเล่นก่อนสร้างบิล',
      };
    }
    return { allowed: true };
  }

  const access = getBillAccess(session, existingBill);
  if (!access.canEdit) {
    return {
      allowed: false,
      status: 403,
      reason: 'คุณมีสิทธิ์ดูบิลนี้เท่านั้น แก้ไขได้เฉพาะเจ้าของบิลหรือแอดมิน',
    };
  }

  return { allowed: true };
}

export function sanitizeRedirectPath(rawNext: string | null | undefined): string {
  if (!rawNext || !rawNext.startsWith('/') || rawNext.startsWith('//')) {
    return '/history';
  }
  if (rawNext.startsWith('/login') || rawNext.startsWith('/api/')) {
    return '/history';
  }
  return rawNext;
}
