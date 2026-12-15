const ALLOWED_ID_LENGTHS = new Set([10, 13, 15]);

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
