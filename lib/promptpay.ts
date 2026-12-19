const ALLOWED_ID_LENGTHS = new Set([10, 13, 15]);

function tlv(tag: string, value: string): string {
  return `${tag}${String(value.length).padStart(2, '0')}${value}`;
}

function crc16CcittFalse(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i += 1) {
    crc ^= (input.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function normalizePromptPayId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/[^0-9]/g, '');
  if (!ALLOWED_ID_LENGTHS.has(digits.length)) {
    return null;
  }
  return digits;
}

export function normalizePromptPayAmount(raw: string | number | null | undefined): string | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num <= 0 || num > 10_000_000) {
    return null;
  }
  return (Math.round((num + Number.EPSILON) * 100) / 100).toFixed(2);
}

/**
 * Generates standard BOT/EMVCo Thai PromptPay P2P QR payload (Tag 29, AID A000000677010111).
 * Locks the exact amount in Tag 54 when provided so banking apps prefill it automatically.
 * Note: Tag 29 personal PromptPay does not carry Ref1/Ref2 biller references (Tag 30 Biller ID only).
 */
export function buildPromptPayPayload(
  id: string | null | undefined,
  amount?: string | number | null
): string | null {
  const cleanId = normalizePromptPayId(id);
  if (!cleanId) return null;

  let cleanAmount: string | null = null;
  if (amount !== undefined && amount !== null && amount !== '') {
    cleanAmount = normalizePromptPayAmount(amount);
    if (!cleanAmount) return null;
  }

  let targetSubTag: string;
  let targetValue: string;
  if (cleanId.length === 10) {
    targetSubTag = '01';
    targetValue = `0066${cleanId.replace(/^0/, '')}`;
  } else if (cleanId.length === 13) {
    targetSubTag = '02';
    targetValue = cleanId;
  } else {
    targetSubTag = '03';
    targetValue = cleanId;
  }

  const merchantAccountInfo = tlv('00', 'A000000677010111') + tlv(targetSubTag, targetValue);
  const parts = [
    tlv('00', '01'),
    tlv('01', cleanAmount ? '12' : '11'),
    tlv('29', merchantAccountInfo),
    tlv('58', 'TH'),
    tlv('53', '764'),
  ];

  if (cleanAmount) {
    parts.push(tlv('54', cleanAmount));
  }

  const body = `${parts.join('')}6304`;
  return `${body}${crc16CcittFalse(body)}`;
}

export function buildPromptPayQrUrl(id: string | null | undefined, amount?: string | number | null): string | null {
  const cleanId = normalizePromptPayId(id);
  if (!cleanId) return null;

  if (amount !== undefined && amount !== null && amount !== '') {
    const cleanAmount = normalizePromptPayAmount(amount);
    if (!cleanAmount) return null;
    return `https://promptpay.io/${cleanId}/${cleanAmount}.png`;
  }

  return `https://promptpay.io/${cleanId}.png`;
}

export function buildLocalQrProxyPath(id: string | null | undefined, amount?: string | number | null): string | null {
  const cleanId = normalizePromptPayId(id);
  if (!cleanId) return null;

  const params = new URLSearchParams({ id: cleanId });
  if (amount !== undefined && amount !== null && amount !== '') {
    const cleanAmount = normalizePromptPayAmount(amount);
    if (!cleanAmount) return null;
    params.set('amount', cleanAmount);
  }
  return `/api/qr?${params.toString()}`;
}
