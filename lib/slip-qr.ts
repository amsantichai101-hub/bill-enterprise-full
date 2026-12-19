import { SlipQrVerification } from '@/lib/types';

export const THAI_BANK_NAMES: Record<string, string> = {
  '002': 'ธนาคารกรุงเทพ (BBL)',
  '004': 'ธนาคารกสิกรไทย (KBank)',
  '006': 'ธนาคารกรุงไทย (KTB)',
  '011': 'ธนาคารทหารไทยธนชาต (ttb)',
  '014': 'ธนาคารไทยพาณิชย์ (SCB)',
  '017': 'ซิตี้แบงก์ (Citibank)',
  '020': 'สแตนดาร์ดชาร์เตอร์ด (SCBT)',
  '022': 'ธนาคารซีไอเอ็มบี ไทย (CIMB)',
  '024': 'ธนาคารยูโอบี (UOB)',
  '025': 'ธนาคารกรุงศรีอยุธยา (Krungsri)',
  '030': 'ธนาคารออมสิน (GSB)',
  '033': 'ธนาคารอาคารสงเคราะห์ (GHB)',
  '034': 'ธนาคารเพื่อการเกษตรฯ (BAAC)',
  '035': 'ธนาคารเพื่อการส่งออกและนำเข้า (EXIM)',
  '065': 'ธนาคารธนชาต (TBANK)',
  '066': 'ธนาคารอิสลามแห่งประเทศไทย (ISBT)',
  '067': 'ธนาคารทิสโก้ (TISCO)',
  '069': 'ธนาคารเกียรตินาคินภัทร (KKP)',
  '070': 'ธนาคารไอซีบีซี (ICBC)',
  '071': 'ธนาคารไทยเครดิต (Thai Credit)',
  '073': 'ธนาคารแลนด์ แอนด์ เฮ้าส์ (LH Bank)',
  '098': 'ธนาคารพัฒนาวิสาหกิจขนาดกลางฯ (SME)',
};

export interface ParsedThaiSlipQr {
  rawPayload: string;
  payloadFormat: string;
  sendingBankCode: string;
  sendingBankName: string;
  transRef: string;
  countryCode: string;
  crcHex: string;
  crcValid: boolean;
}

const SLIP_META_MARKER = '\n<!--WB_QR:';
const SLIP_META_END = '-->';

export function getThaiBankName(bankCode: string): string {
  const clean = bankCode.trim();
  return THAI_BANK_NAMES[clean] || `ธนาคารรหัส ${clean}`;
}

/**
 * Standard EMVCo CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF, no reflection, no xorout).
 */
export function computeCrc16Ccitt(input: string): string {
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

function parseTlvMap(raw: string): Map<string, string> | null {
  const map = new Map<string, string>();
  let cursor = 0;

  while (cursor < raw.length) {
    if (cursor + 4 > raw.length) return null;
    const tag = raw.slice(cursor, cursor + 2);
    const lenStr = raw.slice(cursor + 2, cursor + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(lenStr)) return null;
    const len = Number(lenStr);
    const valueStart = cursor + 4;
    const valueEnd = valueStart + len;
    if (valueEnd > raw.length) return null;
    const value = raw.slice(valueStart, valueEnd);
    map.set(tag, value);
    cursor = valueEnd;
  }

  return map;
}

/**
 * Parses and validates Bank of Thailand ThaiQR Payment Slip Mini-QR payload:
 * Tag 00 -> nested TLV (00: 000001, 01: 3-digit sending bank code, 02: transRef)
 * Tag 51 -> Country code (TH)
 * Tag 91 -> 4-hex-digit CRC-16/CCITT-FALSE
 */
export function parseThaiSlipQr(rawInput: string | null | undefined): ParsedThaiSlipQr | null {
  const raw = (rawInput ?? '').trim();
  if (raw.length < 24 || raw.length > 256) return null;

  const topTlv = parseTlvMap(raw);
  if (!topTlv) return null;

  const tag00 = topTlv.get('00');
  const crcHex = topTlv.get('91');
  if (!tag00 || !crcHex || !/^[0-9A-Fa-f]{4}$/.test(crcHex)) {
    return null;
  }

  // Verify CRC-16 over the entire string up to and including "9104"
  const crcTagIndex = raw.lastIndexOf(`9104${crcHex}`);
  if (crcTagIndex < 0 || crcTagIndex + 8 !== raw.length) {
    return null;
  }
  const dataForCrc = raw.slice(0, crcTagIndex + 4);
  const expectedCrc = computeCrc16Ccitt(dataForCrc);
  const crcValid = expectedCrc === crcHex.toUpperCase();
  if (!crcValid) {
    return null;
  }

  const nested = parseTlvMap(tag00);
  if (!nested) return null;

  const payloadFormat = nested.get('00') || '';
  const sendingBankCode = nested.get('01') || '';
  const transRef = (nested.get('02') || '').trim();
  const countryCode = (topTlv.get('51') || 'TH').toUpperCase();

  // BOT Mini-QR format starts with "000001", bank code is 3 digits, transRef >= 6 alphanumeric chars
  if (!payloadFormat.startsWith('000001')) return null;
  if (!/^\d{3}$/.test(sendingBankCode)) return null;
  if (!/^[A-Za-z0-9._-]{6,64}$/.test(transRef)) return null;
  if (countryCode && countryCode !== 'TH') return null;

  return {
    rawPayload: raw,
    payloadFormat,
    sendingBankCode,
    sendingBankName: getThaiBankName(sendingBankCode),
    transRef,
    countryCode,
    crcHex: crcHex.toUpperCase(),
    crcValid: true,
  };
}

/**
 * Helper to build a valid ThaiQR Mini-QR payload (primarily for testing and verification fixtures).
 */
export function buildThaiSlipQrPayload(
  sendingBankCode: string,
  transRef: string,
  countryCode = 'TH'
): string {
  const tlv = (tag: string, value: string) =>
    `${tag}${String(value.length).padStart(2, '0')}${value}`;
  const nested = `${tlv('00', '000001')}${tlv('01', sendingBankCode)}${tlv('02', transRef)}`;
  const body = `${tlv('00', nested)}${tlv('51', countryCode)}9104`;
  const crc = computeCrc16Ccitt(body);
  return `${body}${crc}`;
}

export function serializeSlipNote(
  userNote: string | null | undefined,
  qrVerification: SlipQrVerification | null | undefined
): string {
  const cleanUserNote = (userNote ?? '').trim();
  if (!qrVerification) return cleanUserNote;
  const serialized = JSON.stringify(qrVerification);
  return `${cleanUserNote}${SLIP_META_MARKER}${serialized}${SLIP_META_END}`;
}

export function parseSlipNote(rawNote: string | null | undefined): {
  note: string;
  qrVerification: SlipQrVerification | null;
} {
  const raw = rawNote ?? '';
  const idx = raw.indexOf(SLIP_META_MARKER);
  if (idx < 0) {
    return { note: raw.trim(), qrVerification: null };
  }

  const userNote = raw.slice(0, idx).trim();
  const metaStart = idx + SLIP_META_MARKER.length;
  const metaEnd = raw.indexOf(SLIP_META_END, metaStart);
  if (metaEnd < 0) {
    return { note: userNote, qrVerification: null };
  }

  try {
    const parsed = JSON.parse(raw.slice(metaStart, metaEnd)) as SlipQrVerification;
    if (parsed && typeof parsed === 'object' && typeof parsed.verified === 'boolean') {
      return { note: userNote, qrVerification: parsed };
    }
  } catch {
    // ignore malformed metadata
  }

  return { note: userNote, qrVerification: null };
}
