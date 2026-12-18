import { describe, expect, it } from 'vitest';
import {
  buildRollForwardBill,
  isBillCollectionOpen,
  newBlankBill,
  parseBillJsonText,
} from '@/lib/bill-helpers';
import { BillState } from '@/lib/types';

describe('isBillCollectionOpen', () => {
  it('defaults to true for undefined or legacy bills without the field', () => {
    expect(isBillCollectionOpen(undefined)).toBe(true);
    expect(isBillCollectionOpen(null)).toBe(true);
    expect(isBillCollectionOpen({})).toBe(true);
    expect(isBillCollectionOpen({ isCollectionOpen: true })).toBe(true);
  });

  it('returns false only when explicitly closed', () => {
    expect(isBillCollectionOpen({ isCollectionOpen: false })).toBe(false);
  });

  it('creates new blank bills with collection open by default and preserves closed flag on JSON import', () => {
    expect(newBlankBill('ต้น').isCollectionOpen).toBe(true);
    const importedClosed = parseBillJsonText(
      JSON.stringify({
        name: 'บิลยังไม่เสร็จ',
        isCollectionOpen: false,
        people: ['ต้น'],
        items: [{ name: 'อาหาร', qty: 1, unitPrice: 100 }],
      })
    );
    expect(importedClosed.isCollectionOpen).toBe(false);
  });
});

describe('buildRollForwardBill', () => {
  it('copies structure from a source bill while resetting id, dates, status, and payment flags', () => {
    const source: BillState = {
      id: 'bill-old-123',
      name: 'ชาบูประจำเดือน - ต่อรอบ 2026-12-01',
      eventDate: '2026-12-01',
      ownerName: 'ต้น',
      promptPayNumber: '0812345678',
      status: 'paid',
      isCollectionOpen: false,
      sentAt: '2026-12-01T12:00:00.000Z',
      attachedImage: 'data:image/png;base64,abc',
      settings: {
        taxPercent: 7,
        servicePercent: 10,
        overallDiscount: 50,
        sharedPool: 100,
        currency: '฿',
      },
      people: [
        {
          id: 'p1',
          name: 'ต้น',
          active: true,
          drinkTier: 'mid',
          isPaid: true,
          paymentStatus: 'verified',
          paidAt: '2026-12-01T13:00:00.000Z',
          lastRemindedAt: '2026-12-01T12:30:00.000Z',
          note: 'เจ้าภาพ',
        },
        {
          id: 'p2',
          name: 'พลอย',
          active: true,
          drinkTier: 'low',
          isPaid: true,
          paymentStatus: 'paid_by_slip',
          paidAt: '2026-12-01T14:00:00.000Z',
        },
      ],
      items: [
        {
          id: 'i1',
          name: 'ชาบูชุดใหญ่',
          category: 'food',
          qty: 2,
          unitPrice: 500,
          discountPercent: 0,
          splitMode: 'selected',
          participantIds: ['p1', 'p2'],
        },
      ],
    };

    const rolled = buildRollForwardBill(source, 'พลอย', '2026-12-19');

    expect(rolled.id).toBeUndefined();
    expect(rolled.sentAt).toBeUndefined();
    expect(rolled.name).toBe('ชาบูประจำเดือน - ต่อรอบ 2026-12-19');
    expect(rolled.eventDate).toBe('2026-12-19');
    expect(rolled.ownerName).toBe('พลอย');
    expect(rolled.promptPayNumber).toBe('0812345678');
    expect(rolled.status).toBe('draft');
    expect(rolled.isCollectionOpen).toBe(true);
    expect(rolled.attachedImage).toBe('');
    expect(rolled.settings).toEqual(source.settings);

    expect(rolled.people).toHaveLength(2);
    expect(rolled.people[0].isPaid).toBe(false);
    expect(rolled.people[0].paymentStatus).toBe('unpaid');
    expect(rolled.people[0].paidAt).toBeUndefined();
    expect(rolled.people[0].lastRemindedAt).toBeUndefined();
    expect(rolled.people[0].note).toBe('เจ้าภาพ');

    // Deep copy: mutating rolled does not mutate source
    rolled.items[0].participantIds.push('p3');
    expect(source.items[0].participantIds).toEqual(['p1', 'p2']);
  });
});
