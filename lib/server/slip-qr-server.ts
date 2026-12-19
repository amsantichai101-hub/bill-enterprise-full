import jsQR from 'jsqr';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { normalizePromptPayId } from '@/lib/promptpay';
import { parseThaiSlipQr } from '@/lib/slip-qr';

interface RgbaFrame {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

function decodeRasterBuffer(buffer: Buffer, mimeType: string): RgbaFrame | null {
  const lower = mimeType.toLowerCase();
  const isPng =
    lower.includes('png') ||
    (buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47);
  const isJpeg =
    lower.includes('jpeg') ||
    lower.includes('jpg') ||
    (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xd8);

  try {
    if (isPng) {
      const png = PNG.sync.read(buffer);
      return {
        data: new Uint8ClampedArray(png.data.buffer, png.data.byteOffset, png.data.byteLength),
        width: png.width,
        height: png.height,
      };
    }
    if (isJpeg) {
      const decoded = jpeg.decode(buffer, { useTArray: true, maxMemoryUsageInMB: 128 });
      return {
        data: new Uint8ClampedArray(
          decoded.data.buffer,
          decoded.data.byteOffset,
          decoded.data.byteLength
        ),
        width: decoded.width,
        height: decoded.height,
      };
    }
  } catch {
    return null;
  }

  return null;
}

function cropRgba(
  frame: RgbaFrame,
  sx: number,
  sy: number,
  sw: number,
  sh: number
): RgbaFrame | null {
  const x0 = Math.max(0, Math.floor(sx));
  const y0 = Math.max(0, Math.floor(sy));
  const w = Math.min(frame.width - x0, Math.floor(sw));
  const h = Math.min(frame.height - y0, Math.floor(sh));
  if (w < 32 || h < 32) return null;

  const out = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row += 1) {
    const srcOffset = ((y0 + row) * frame.width + x0) * 4;
    const dstOffset = row * w * 4;
    out.set(frame.data.subarray(srcOffset, srcOffset + w * 4), dstOffset);
  }
  return { data: out, width: w, height: h };
}

function downsampleRgba(frame: RgbaFrame, maxDim: number): RgbaFrame {
  const largest = Math.max(frame.width, frame.height);
  if (largest <= maxDim) return frame;
  const ratio = maxDim / largest;
  const w = Math.max(1, Math.round(frame.width * ratio));
  const h = Math.max(1, Math.round(frame.height * ratio));
  const out = new Uint8ClampedArray(w * h * 4);

  for (let y = 0; y < h; y += 1) {
    const srcY = Math.min(frame.height - 1, Math.floor(y / ratio));
    for (let x = 0; x < w; x += 1) {
      const srcX = Math.min(frame.width - 1, Math.floor(x / ratio));
      const srcIdx = (srcY * frame.width + srcX) * 4;
      const dstIdx = (y * w + x) * 4;
      out[dstIdx] = frame.data[srcIdx];
      out[dstIdx + 1] = frame.data[srcIdx + 1];
      out[dstIdx + 2] = frame.data[srcIdx + 2];
      out[dstIdx + 3] = frame.data[srcIdx + 3];
    }
  }
  return { data: out, width: w, height: h };
}

/**
 * Decodes Thai Bank Slip Mini-QR directly from a PNG or JPEG image buffer on the server.
 */
export function decodeSlipQrFromBuffer(buffer: Buffer, mimeType: string): string | null {
  const rawFrame = decodeRasterBuffer(buffer, mimeType);
  if (!rawFrame) return null;

  const frame = downsampleRgba(rawFrame, 1200);
  const candidates: Array<RgbaFrame | null> = [
    frame,
    cropRgba(frame, frame.width * 0.45, frame.height * 0.45, frame.width * 0.55, frame.height * 0.55),
    cropRgba(frame, 0, frame.height * 0.45, frame.width * 0.55, frame.height * 0.55),
    cropRgba(frame, 0, frame.height * 0.5, frame.width, frame.height * 0.5),
    cropRgba(frame, frame.width * 0.15, frame.height * 0.25, frame.width * 0.7, frame.height * 0.65),
  ];

  let fallbackAnyQr: string | null = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    const result = jsQR(candidate.data, candidate.width, candidate.height, {
      inversionAttempts: 'attemptBoth',
    });
    const text = result?.data?.trim();
    if (!text) continue;
    if (parseThaiSlipQr(text)) return text;
    if (!fallbackAnyQr) fallbackAnyQr = text;
  }

  return fallbackAnyQr;
}

export interface ExternalSlipApiResult {
  configured: boolean;
  verified?: boolean;
  amount?: number | null;
  error?: string;
}

/**
 * Optional external bank-slip API check (SlipOK or EasySlip) when env keys are configured.
 * If no external API key is configured, returns { configured: false } so local QR-Ref verification applies.
 */
export async function verifySlipWithExternalApiIfConfigured(input: {
  qrPayload: string;
  expectedAmount: number;
  expectedPromptPay?: string | null;
}): Promise<ExternalSlipApiResult> {
  const slipOkUrl = process.env.SLIPOK_API_URL?.trim();
  const slipOkKey = process.env.SLIPOK_API_KEY?.trim();

  if (slipOkUrl && slipOkKey) {
    try {
      const res = await fetch(slipOkUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-authorization': slipOkKey,
        },
        body: JSON.stringify({
          data: input.qrPayload,
          amount: input.expectedAmount > 0 ? Number(input.expectedAmount.toFixed(2)) : undefined,
          log: true,
        }),
        signal: AbortSignal.timeout(10_000),
      });

      const body = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        message?: string;
        data?: { amount?: number; receiver?: { proxy?: { value?: string }; account?: { value?: string } } };
      };

      if (!res.ok || !body.success) {
        return {
          configured: true,
          verified: false,
          error: body.message || 'ตรวจสอบสลิปผ่าน SlipOK ไม่ผ่าน',
        };
      }

      const verifiedAmount =
        typeof body.data?.amount === 'number' ? body.data.amount : null;
      if (
        verifiedAmount !== null &&
        input.expectedAmount > 0 &&
        Math.abs(verifiedAmount - input.expectedAmount) > 0.01
      ) {
        return {
          configured: true,
          verified: false,
          amount: verifiedAmount,
          error: `ยอดโอนในสลิป (฿${verifiedAmount.toLocaleString()}) ไม่ตรงกับยอดที่ต้องชำระ (฿${input.expectedAmount.toLocaleString()})`,
        };
      }

      const expectedDigits = normalizePromptPayId(input.expectedPromptPay);
      const receiverProxy = body.data?.receiver?.proxy?.value?.replace(/[^0-9]/g, '') || '';
      if (expectedDigits && receiverProxy.length >= 4) {
        const tail = expectedDigits.slice(-4);
        if (!receiverProxy.endsWith(tail)) {
          return {
            configured: true,
            verified: false,
            amount: verifiedAmount,
            error: 'บัญชีผู้รับเงินในสลิปไม่ตรงกับหมายเลขพร้อมเพย์ของบิลนี้',
          };
        }
      }

      return { configured: true, verified: true, amount: verifiedAmount };
    } catch {
      return { configured: false };
    }
  }

  const easySlipKey = process.env.EASYSLIP_API_KEY?.trim();
  const easySlipUrl =
    process.env.EASYSLIP_API_URL?.trim() || 'https://developer.easyslip.com/api/v1/verify';

  if (easySlipKey) {
    try {
      const url = new URL(easySlipUrl);
      url.searchParams.set('payload', input.qrPayload);
      const res = await fetch(url.toString(), {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${easySlipKey}`,
        },
        signal: AbortSignal.timeout(10_000),
      });

      const body = (await res.json().catch(() => ({}))) as {
        status?: number;
        message?: string;
        data?: {
          amount?: { amount?: number };
          receiver?: { account?: { proxy?: { account?: string }; bank?: { account?: string } } };
        };
      };

      if (!res.ok || body.status !== 200 || !body.data) {
        return {
          configured: true,
          verified: false,
          error: body.message || 'ตรวจสอบสลิปผ่าน EasySlip ไม่ผ่าน',
        };
      }

      const verifiedAmount =
        typeof body.data.amount?.amount === 'number' ? body.data.amount.amount : null;
      if (
        verifiedAmount !== null &&
        input.expectedAmount > 0 &&
        Math.abs(verifiedAmount - input.expectedAmount) > 0.01
      ) {
        return {
          configured: true,
          verified: false,
          amount: verifiedAmount,
          error: `ยอดโอนในสลิป (฿${verifiedAmount.toLocaleString()}) ไม่ตรงกับยอดที่ต้องชำระ (฿${input.expectedAmount.toLocaleString()})`,
        };
      }

      const expectedDigits = normalizePromptPayId(input.expectedPromptPay);
      const receiverProxy =
        body.data.receiver?.account?.proxy?.account?.replace(/[^0-9]/g, '') || '';
      if (expectedDigits && receiverProxy.length >= 4) {
        const tail = expectedDigits.slice(-4);
        if (!receiverProxy.endsWith(tail)) {
          return {
            configured: true,
            verified: false,
            amount: verifiedAmount,
            error: 'บัญชีผู้รับเงินในสลิปไม่ตรงกับหมายเลขพร้อมเพย์ของบิลนี้',
          };
        }
      }

      return { configured: true, verified: true, amount: verifiedAmount };
    } catch {
      return { configured: false };
    }
  }

  return { configured: false };
}
