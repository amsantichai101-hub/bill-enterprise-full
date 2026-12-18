import { describe, expect, it } from 'vitest';
import { newBlankBill, parseBillJsonText, SAMPLE_BILL_JSON } from '@/lib/bill-helpers';

describe('newBlankBill & parseBillJsonText', () => {
  it('starts a completely blank bill with empty people and items', () => {
    const blank = newBlankBill('');
    expect(blank.name).toBe('');
    expect(blank.ownerName).toBe('');
    expect(blank.promptPayNumber).toBe('');
    expect(blank.people).toEqual([]);
    expect(blank.items).toEqual([]);
    expect(blank.settings.taxPercent).toBe(0);
    expect(blank.settings.servicePercent).toBe(0);
    expect(blank.settings.overallDiscount).toBe(0);
    expect(blank.eventDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('parses the sample JSON template and maps participant names to generated IDs', () => {
    const bill = parseBillJsonText(SAMPLE_BILL_JSON);
    expect(bill.name).toBe('ดินเนอร์ทีมวันศุกร์');
    expect(bill.people.map((p) => p.name)).toEqual(['ต้น', 'พลอย', 'กัน']);
    expect(bill.items).toHaveLength(2);
    expect(bill.items[0].splitMode).toBe('all');
    expect(bill.items[1].splitMode).toBe('selected');
    expect(bill.items[1].participantIds).toHaveLength(2);
    const idToName = new Map(bill.people.map((p) => [p.id, p.name]));
    expect(bill.items[1].participantIds.map((id) => idToName.get(id))).toEqual(['ต้น', 'กัน']);
  });

  it('strips markdown ```json fences and respects lockedOwnerName', () => {
    const fenced = '```json\n{"title":"ข้าวเที่ยง","payer":"บิ๊ก","people":["บิ๊ก","กัน"],"items":[{"name":"ข้าวมันไก่","price":120}]}\n```';
    const bill = parseBillJsonText(fenced, 'ต้น');
    expect(bill.name).toBe('ข้าวเที่ยง');
    expect(bill.ownerName).toBe('ต้น');
    expect(bill.items[0].qty).toBe(1);
    expect(bill.items[0].unitPrice).toBe(120);
  });

  it('throws clear error on invalid JSON text', () => {
    expect(() => parseBillJsonText('{ bad json')).toThrow(/JSON ไม่ถูกต้อง/);
    expect(() => parseBillJsonText('[]')).toThrow(/Object/);
  });
});
