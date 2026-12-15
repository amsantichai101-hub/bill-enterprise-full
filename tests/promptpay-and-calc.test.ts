import { describe, expect, it } from 'vitest';
import {
  buildLocalQrProxyPath,
  buildPromptPayQrUrl,
  normalizePromptPayAmount,
  normalizePromptPayId,
} from '@/lib/promptpay';
import { calculateBill } from '@/lib/calc';
import { demoState } from '@/data/demo';

describe('PromptPay boundary validation (SSRF prevention)', () => {
  it('accepts valid 10, 13, and 15 digit PromptPay IDs', () => {
    expect(normalizePromptPayId('081-234-5678')).toBe('0812345678');
    expect(normalizePromptPayId('1-1007-00123-45-6')).toBe('1100700123456');
    expect(buildPromptPayQrUrl('0812345678', 250.5)).toBe(
      'https://promptpay.io/0812345678/250.50.png'
    );
    expect(buildLocalQrProxyPath('0812345678', 250.5)).toBe(
      '/api/qr?id=0812345678&amount=250.50'
    );
  });

  it('rejects SSRF and malformed inputs', () => {
    expect(normalizePromptPayId('http://169.254.169.254/latest')).toBeNull();
    expect(normalizePromptPayId('../etc/passwd')).toBeNull();
    expect(normalizePromptPayId('12345')).toBeNull();
    expect(normalizePromptPayAmount(-50)).toBeNull();
    expect(normalizePromptPayAmount(0)).toBeNull();
    expect(normalizePromptPayAmount('NaN')).toBeNull();
    expect(buildPromptPayQrUrl('0812345678', -10)).toBeNull();
  });
});

describe('Bill calculation engine', () => {
  it('calculates demoState with active people and positive grandTotal', () => {
    const result = calculateBill(demoState);
    expect(result.summary.activePeople).toBe(10);
    expect(result.summary.itemCount).toBe(8);
    expect(result.rows).toHaveLength(10);
    expect(result.summary.grandTotal).toBeGreaterThan(0);
    expect(result.rows[0].total).toBeGreaterThanOrEqual(result.rows[9].total);
  });
});
