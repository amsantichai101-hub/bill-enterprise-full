import { normalizePromptPayId } from '@/lib/promptpay';

export interface SlipOcrAnalysis {
  rawText: string;
  amounts: number[];
  nonZeroAmounts: number[];
  hasZeroFee: boolean;
  amountMatched: boolean | null;
  matchedAmount: number | null;
  primaryDetectedAmount: number | null;
  receiverMatched: boolean | null;
  hasSlipSignals: boolean;
}

const SLIP_SIGNAL_PATTERNS = [
  /\b0\.00\b/,
  /\b(?:thb|baht|promptpay|transfer|successful|completed|fee|amount|ref|memo|kbank|kplus|scb|ktb|bbl|ttb|krungsri|gsb|uob|cimb|kkp|tisco|next)\b/i,
  /[xX*]{2,}[- ]?[xX*0-9]{2,}/,
  /\b(?:[01]?\d|2[0-3]):[0-5]\d\b/,
  /\b\d{12,25}\b/,
];

/**
 * Extracts monetary values with 2 decimal places (e.g. 1,250.50 or 250.00) from OCR text,
 * ignoring dates (19.12.2026), times (14:35), and version/reference numbers.
 */
export function extractAmountsFromOcrText(rawText: string): number[] {
  if (!rawText) return [];
  const normalized = rawText
    .replace(/[฿$]/g, ' ')
    .replace(/(\d)\s*,\s*(\d{3})/g, '$1,$2')
    .replace(/(\d)\s*\.\s*(\d{2})(?!\d)/g, '$1.$2');

  const regex = /(?<![\d./:-])(\d{1,3}(?:,\d{3})+|\d{1,7})\.(\d{2})(?![\d./:-])/g;
  const found: number[] = [];
  const seen = new Set<string>();

  let match: RegExpExecArray | null;
  while ((match = regex.exec(normalized)) !== null) {
    const intPart = match[1].replace(/,/g, '');
    const decPart = match[2];
    const value = Number(`${intPart}.${decPart}`);
    if (!Number.isFinite(value) || value < 0 || value > 10_000_000) continue;

    // Skip likely Thai time notation "HH.MM" followed immediately by "น." when integer <= 23 and dec <= 59
    const afterSlice = normalized.slice(match.index + match[0].length, match.index + match[0].length + 6);
    if (Number(intPart) <= 23 && Number(decPart) <= 59 && /^\s*(?:น\.|hr|am|pm)/i.test(afterSlice)) {
      continue;
    }

    const key = value.toFixed(2);
    if (!seen.has(key)) {
      seen.add(key);
      found.push(value);
    }
  }

  return found;
}

/**
 * Checks whether the receiver's PromptPay number (full or bank-masked tail, e.g. xxx-xxx-0414 / xxx-xxx-041x)
 * appears in the slip OCR text.
 */
export function matchPromptPayReceiverInText(
  rawText: string,
  expectedPromptPay?: string | null
): boolean | null {
  const cleanId = normalizePromptPayId(expectedPromptPay);
  if (!cleanId || !rawText.trim()) return null;

  const compactDigits = rawText.replace(/[^0-9]/g, '');
  if (compactDigits.includes(cleanId)) {
    return true;
  }

  const tail4 = cleanId.slice(-4);
  if (tail4.length === 4) {
    // Match masked or spaced last-4 digits like xxx-xxx-0414, ***0414, x-0414, or standalone 0414
    const maskedTailRegex = new RegExp(`(?:[xX*\\-\\s]|^)${tail4}(?:\\b|[^0-9])`);
    if (maskedTailRegex.test(rawText)) {
      return true;
    }
  }

  // Some Thai banks mask the final check digit (e.g. xxx-xxx-041x)
  const mid3 = cleanId.slice(-4, -1);
  if (mid3.length === 3) {
    const maskedLastDigitRegex = new RegExp(`[xX*\\-]{1,4}${mid3}[xX*]`);
    if (maskedLastDigitRegex.test(rawText)) {
      return true;
    }
  }

  return null;
}

/**
 * Analyzes OCR text extracted from a Thai bank payment slip against the expected bill amount & PromptPay ID.
 */
export function analyzeSlipOcrText(
  rawText: string,
  expectedAmount: number,
  expectedPromptPay?: string | null
): SlipOcrAnalysis {
  const amounts = extractAmountsFromOcrText(rawText);
  const nonZeroAmounts = amounts.filter((v) => v >= 0.01);
  const hasZeroFee = amounts.some((v) => v < 0.01);

  let amountMatched: boolean | null = null;
  let matchedAmount: number | null = null;
  let primaryDetectedAmount: number | null = null;

  if (expectedAmount > 0) {
    const exact = nonZeroAmounts.find((v) => Math.abs(v - expectedAmount) <= 0.01);
    if (exact !== undefined) {
      amountMatched = true;
      matchedAmount = exact;
      primaryDetectedAmount = exact;
    } else if (nonZeroAmounts.length > 0) {
      amountMatched = false;
      // Prefer the largest non-zero monetary amount as the primary detected transfer value
      primaryDetectedAmount = Math.max(...nonZeroAmounts);
    }
  } else if (nonZeroAmounts.length > 0) {
    primaryDetectedAmount = Math.max(...nonZeroAmounts);
  }

  const receiverMatched = matchPromptPayReceiverInText(rawText, expectedPromptPay);
  const hasSlipSignals =
    hasZeroFee ||
    receiverMatched === true ||
    SLIP_SIGNAL_PATTERNS.some((pattern) => pattern.test(rawText));

  return {
    rawText,
    amounts,
    nonZeroAmounts,
    hasZeroFee,
    amountMatched,
    matchedAmount,
    primaryDetectedAmount,
    receiverMatched,
    hasSlipSignals,
  };
}
