import { describe, expect, it } from 'vitest';
import {
  canCreateBill,
  canManageMembers,
  canReviewPaymentSlip,
  canUploadPaymentSlip,
  canViewPaymentSlip,
  checkBillSavePermission,
  getBillAccess,
  normalizeMemberName,
  sanitizeRedirectPath,
} from '@/lib/rbac';
import {
  buildAdminSession,
  buildGuestSession,
  buildMemberSession,
} from '@/lib/server/auth-token';

const sampleBill = {
  id: 'bill-1',
  owner_name: 'ต้น',
  data: {
    ownerName: 'ต้น',
    people: [
      { id: 'p1', name: 'ต้น', active: true, drinkTier: 'high' as const },
      { id: 'p2', name: 'พลอย', active: true, drinkTier: 'mid' as const },
    ],
  },
};

describe('RBAC permissions', () => {
  it('normalizes whitespace and casing consistently', () => {
    expect(normalizeMemberName('  Ton   Dev ')).toBe('ton dev');
    expect(normalizeMemberName(' ต้น ')).toBe('ต้น');
  });

  it('grants full access to admin on any bill', () => {
    const admin = buildAdminSession();
    expect(getBillAccess(admin, sampleBill)).toEqual({
      canView: true,
      canEdit: true,
      canDelete: true,
      relation: 'admin',
    });
    expect(canCreateBill(admin)).toBe(true);
    expect(canManageMembers(admin)).toBe(true);
  });

  it('grants full bill CRUD to member who owns the bill', () => {
    const owner = buildMemberSession('ต้น', normalizeMemberName('ต้น'));
    expect(getBillAccess(owner, sampleBill)).toEqual({
      canView: true,
      canEdit: true,
      canDelete: true,
      relation: 'owner',
    });
    expect(canCreateBill(owner)).toBe(true);
    expect(canManageMembers(owner)).toBe(false);
    expect(checkBillSavePermission(owner, sampleBill).allowed).toBe(true);
  });

  it('grants read-only access to member who is only a participant', () => {
    const participant = buildMemberSession('พลอย', normalizeMemberName('พลอย'));
    expect(getBillAccess(participant, sampleBill)).toEqual({
      canView: true,
      canEdit: false,
      canDelete: false,
      relation: 'participant',
    });
    expect(canCreateBill(participant)).toBe(true);
    const saveCheck = checkBillSavePermission(participant, sampleBill);
    expect(saveCheck.allowed).toBe(false);
    if (!saveCheck.allowed) expect(saveCheck.status).toBe(403);
  });

  it('denies unrelated member completely', () => {
    const outsider = buildMemberSession('แมน', normalizeMemberName('แมน'));
    expect(getBillAccess(outsider, sampleBill)).toEqual({
      canView: false,
      canEdit: false,
      canDelete: false,
      relation: 'none',
    });
  });

  it('restricts guest strictly to selected bills and blocks bill creation', () => {
    const guest = buildGuestSession('คนใหม่', 'คนใหม่', ['bill-1']);
    expect(canCreateBill(guest)).toBe(false);
    expect(getBillAccess(guest, sampleBill)).toEqual({
      canView: true,
      canEdit: false,
      canDelete: false,
      relation: 'guest',
    });
    expect(getBillAccess(guest, { ...sampleBill, id: 'bill-2' }).canView).toBe(false);
    const createCheck = checkBillSavePermission(guest, null);
    expect(createCheck.allowed).toBe(false);
    if (!createCheck.allowed) expect(createCheck.status).toBe(403);
  });

  it('denies unauthenticated users everywhere', () => {
    expect(getBillAccess(null, sampleBill).canView).toBe(false);
    expect(canCreateBill(null)).toBe(false);
    const saveCheck = checkBillSavePermission(null, null);
    expect(saveCheck.allowed).toBe(false);
    if (!saveCheck.allowed) expect(saveCheck.status).toBe(401);
  });

  it('sanitizes redirect paths to prevent open redirects', () => {
    expect(sanitizeRedirectPath('/bill/123/view')).toBe('/bill/123/view');
    expect(sanitizeRedirectPath('//evil.com')).toBe('/history');
    expect(sanitizeRedirectPath('https://evil.com')).toBe('/history');
    expect(sanitizeRedirectPath('/login')).toBe('/history');
    expect(sanitizeRedirectPath('/api/bills')).toBe('/history');
  });

  it('enforces slip upload, view, and review boundaries', () => {
    const owner = buildMemberSession('ต้น', normalizeMemberName('ต้น'));
    const participant = buildMemberSession('พลอย', normalizeMemberName('พลอย'));
    const outsider = buildMemberSession('แมน', normalizeMemberName('แมน'));
    const admin = buildAdminSession();

    expect(canUploadPaymentSlip(participant, sampleBill, 'พลอย')).toBe(true);
    expect(canUploadPaymentSlip(participant, sampleBill, 'ต้น')).toBe(false);
    expect(canUploadPaymentSlip(outsider, sampleBill, 'พลอย')).toBe(false);
    expect(canUploadPaymentSlip(owner, sampleBill, 'พลอย')).toBe(true);

    expect(canViewPaymentSlip(owner, sampleBill, 'พลอย', 'พลอย')).toBe(true);
    expect(canViewPaymentSlip(admin, sampleBill, 'พลอย', 'พลอย')).toBe(true);
    expect(canViewPaymentSlip(participant, sampleBill, 'พลอย', 'พลอย')).toBe(true);
    expect(canViewPaymentSlip(participant, sampleBill, 'ต้น', 'ต้น')).toBe(false);

    expect(canReviewPaymentSlip(owner, sampleBill)).toBe(true);
    expect(canReviewPaymentSlip(admin, sampleBill)).toBe(true);
    expect(canReviewPaymentSlip(participant, sampleBill)).toBe(false);
  });
});
