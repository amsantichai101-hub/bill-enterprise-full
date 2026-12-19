import QRCode from 'qrcode';
import { describe, expect, it } from 'vitest';
import {
  compareBillsByDateDesc,
  filterBillsBySearchQuery,
  parseBillJsonText,
  parseFlexibleDateString,
  resolveAutoBillStatus,
} from '@/lib/bill-helpers';
import {
  buildThaiSlipQrPayload,
  computeCrc16Ccitt,
  parseSlipNote,
  parseThaiSlipQr,
  serializeSlipNote,
} from '@/lib/slip-qr';
import { buildPromptPayPayload } from '@/lib/promptpay';
import { analyzeSlipOcrText, extractAmountsFromOcrText } from '@/lib/slip-ocr';
import { decodeSlipQrFromBuffer } from '@/lib/server/slip-qr-server';
import { validateOptionalPin, validateOptionalPromptPay } from '@/lib/server/members-store';
import { BillListItem, BillState } from '@/lib/types';

describe('Thai Slip QR verification & server PNG decoding', () => {
  it('parses a valid BOT Mini-QR payload and verifies CRC-16', () => {
    const payload = buildThaiSlipQrPayload('004', '014251190425AOR01234');
    const parsed = parseThaiSlipQr(payload);

    expect(parsed).not.toBeNull();
    expect(parsed?.sendingBankCode).toBe('004');
    expect(parsed?.sendingBankName).toContain('กสิกรไทย');
    expect(parsed?.transRef).toBe('014251190425AOR01234');
    expect(parsed?.crcValid).toBe(true);
  });

  it('rejects tampered CRC and non-slip QR payloads', () => {
    const valid = buildThaiSlipQrPayload('014', '202612199876543210');
    const tampered = `${valid.slice(0, -1)}${valid.endsWith('0') ? '1' : '0'}`;

    expect(parseThaiSlipQr(tampered)).toBeNull();
    expect(parseThaiSlipQr('https://example.com/receipt/123')).toBeNull();
  });

  it('decodes Thai Slip Mini-QR directly from an actual PNG image buffer on server', async () => {
    const expectedPayload = buildThaiSlipQrPayload('014', 'SCB20261219REF998877');
    const pngBuffer = await QRCode.toBuffer(expectedPayload, {
      type: 'png',
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
    });

    const decoded = decodeSlipQrFromBuffer(pngBuffer, 'image/png');
    expect(decoded).toBe(expectedPayload);

    const parsed = parseThaiSlipQr(decoded);
    expect(parsed?.sendingBankCode).toBe('014');
    expect(parsed?.transRef).toBe('SCB20261219REF998877');
  });

  it('round-trips slip note and QR verification metadata cleanly', () => {
    const encoded = serializeSlipNote('โอนครบแล้ว', {
      verified: true,
      mode: 'qr_ref',
      sendingBankCode: '004',
      sendingBankName: 'ธนาคารกสิกรไทย (KBank)',
      transRef: 'KBANK99887766',
      verifiedAt: '2026-12-19T10:00:00.000Z',
    });

    const decoded = parseSlipNote(encoded);
    expect(decoded.note).toBe('โอนครบแล้ว');
    expect(decoded.qrVerification?.verified).toBe(true);
    expect(decoded.qrVerification?.transRef).toBe('KBANK99887766');
  });
});

describe('Bill date sorting, auto status completion, search, and JSON date parsing', () => {
  it('sorts bills by event_date descending with created_at tie-breaker', () => {
    const unsorted = [
      { id: 'old', event_date: '2026-11-01', created_at: '2026-12-19T10:00:00Z' },
      { id: 'nodate', event_date: null, created_at: '2026-12-20T10:00:00Z' },
      { id: 'newest', event_date: '2026-12-19', created_at: '2026-12-19T08:00:00Z' },
      { id: 'same-day-later', event_date: '2026-12-19', created_at: '2026-12-19T12:00:00Z' },
    ];

    const sorted = unsorted.slice().sort(compareBillsByDateDesc);
    expect(sorted.map((b) => b.id)).toEqual(['same-day-later', 'newest', 'old', 'nodate']);
  });

  it('auto-updates bill status to paid when all debtors have paid and reverts when unpaid', () => {
    const baseBill: BillState = {
      name: 'ชาบูทีม',
      eventDate: '2026-12-19',
      ownerName: 'ต้น',
      status: 'sent',
      people: [
        { id: 'p1', name: 'ต้น', active: true, drinkTier: 'mid', isPaid: false },
        { id: 'p2', name: 'พลอย', active: true, drinkTier: 'mid', isPaid: true },
        { id: 'p3', name: 'กัน', active: true, drinkTier: 'mid', isPaid: true },
      ],
      items: [
        {
          id: 'i1',
          name: 'ชาบู',
          category: 'food',
          qty: 1,
          unitPrice: 900,
          discountPercent: 0,
          splitMode: 'all',
          participantIds: [],
        },
      ],
      settings: { taxPercent: 0, servicePercent: 0, overallDiscount: 0, sharedPool: 0, currency: '฿' },
    };

    expect(resolveAutoBillStatus(baseBill)).toBe('paid');

    const unpaidBill: BillState = {
      ...baseBill,
      status: 'paid',
      people: baseBill.people.map((p) => (p.id === 'p3' ? { ...p, isPaid: false } : p)),
    };
    expect(resolveAutoBillStatus(unpaidBill)).toBe('pending');
  });

  it('filters bills by bill name, payer name, and participant name', () => {
    const makeItem = (id: string, name: string, owner: string, people: string[]): BillListItem => ({
      id,
      name,
      event_date: '2026-12-19',
      created_at: '2026-12-19T10:00:00Z',
      owner_name: owner,
      status: 'pending',
      is_collection_open: true,
      promptpay_number: null,
      data: {
        name,
        ownerName: owner,
        people: people.map((n, idx) => ({ id: `${id}-${idx}`, name: n, active: true, drinkTier: 'mid' })),
        items: [],
        settings: { taxPercent: 0, servicePercent: 0, overallDiscount: 0, sharedPool: 0, currency: '฿' },
      },
      access: { canView: true, canEdit: true, canDelete: true, relation: 'owner' },
    });

    const bills = [
      makeItem('1', 'ชาบูวันศุกร์', 'ต้น', ['ต้น', 'พลอย']),
      makeItem('2', 'กาแฟเช้า', 'มายด์', ['มายด์', 'กัน']),
    ];

    expect(filterBillsBySearchQuery(bills, 'ชาบู').map((b) => b.id)).toEqual(['1']);
    expect(filterBillsBySearchQuery(bills, 'มายด์').map((b) => b.id)).toEqual(['2']);
    expect(filterBillsBySearchQuery(bills, 'พลอย').map((b) => b.id)).toEqual(['1']);
    expect(filterBillsBySearchQuery(bills, 'ต้น 2026-12').map((b) => b.id)).toEqual(['1']);
  });

  it('parses flexible JSON date formats including ISO timestamps, DD/MM/YYYY, and Thai Buddhist Era', () => {
    expect(parseFlexibleDateString('2026-11-05T18:30:00.000Z')).toBe('2026-11-05');
    expect(parseFlexibleDateString('15/09/2026')).toBe('2026-09-15');
    expect(parseFlexibleDateString('19/12/2569')).toBe('2026-12-19');

    const imported = parseBillJsonText(
      JSON.stringify({
        name: 'บิลย้อนหลัง',
        billDate: '14/11/2569',
        people: ['ต้น', 'พลอย'],
        items: [{ name: 'ส้มตำ', unitPrice: 200 }],
      })
    );
    expect(imported.eventDate).toBe('2026-11-14');
  });

  it('validates optional PromptPay and PIN inputs cleanly', () => {
    expect(validateOptionalPromptPay('081-234-5678')).toBe('0812345678');
    expect(validateOptionalPromptPay('')).toBeNull();
    expect(() => validateOptionalPromptPay('12345')).toThrow();

    expect(validateOptionalPin('1234')).toBe('1234');
    expect(validateOptionalPin('')).toBe('');
    expect(() => validateOptionalPin('12')).toThrow();
  });
});

describe('Local EMVCo PromptPay QR payload & automatic Slip OCR parsing', () => {
  it('builds valid EMVCo PromptPay payload with Tag 54 amount and valid CRC-16', () => {
    const payload = buildPromptPayPayload('099-676-0414', 250.5);
    expect(payload).not.toBeNull();
    expect(payload?.startsWith('00020101021229370016A00000067701011101130066996760414')).toBe(
      true
    );
    expect(payload).toContain('5303764');
    expect(payload).toContain('5406250.50');
    expect(payload).toContain('5802TH');

    const bodyForCrc = payload!.slice(0, -4);
    const crc = payload!.slice(-4);
    expect(crc).toBe(computeCrc16Ccitt(bodyForCrc));

    const staticPayload = buildPromptPayPayload('1100700123456');
    expect(staticPayload).toContain('010211');
    expect(staticPayload).toContain('02131100700123456');
    expect(staticPayload).not.toContain('540');
  });

  it('extracts slip amounts cleanly while ignoring Thai time notation and dates', () => {
    const sample = `
      Transfer Successful
      19.12.2026 14.35 น.
      PromptPay xxx-xxx-0414
      Amount 1,250.50 THB
      Fee 0.00 THB
      Ref 202612199876543210
    `;
    const amounts = extractAmountsFromOcrText(sample);
    expect(amounts).toEqual([1250.5, 0]);

    const matched = analyzeSlipOcrText(sample, 1250.5, '0996760414');
    expect(matched.amountMatched).toBe(true);
    expect(matched.matchedAmount).toBe(1250.5);
    expect(matched.receiverMatched).toBe(true);
    expect(matched.hasSlipSignals).toBe(true);

    const mismatched = analyzeSlipOcrText(sample, 500, '0996760414');
    expect(mismatched.amountMatched).toBe(false);
    expect(mismatched.primaryDetectedAmount).toBe(1250.5);
  });

  it('matches masked PromptPay last-digit format (xxx-xxx-041x)', () => {
    const sample = 'KPLUS Successful xxx-xxx-041x 320.00 THB Fee 0.00';
    const res = analyzeSlipOcrText(sample, 320, '0996760414');
    expect(res.amountMatched).toBe(true);
    expect(res.receiverMatched).toBe(true);
  });
});
