'use client';

import jsQR from 'jsqr';
import { parseThaiSlipQr } from '@/lib/slip-qr';

interface BarcodeDetectorLike {
  detect(source: ImageBitmapSource): Promise<Array<{ rawValue?: string }>>;
}

declare global {
  interface Window {
    BarcodeDetector?: new (options?: { formats?: string[] }) => BarcodeDetectorLike;
  }
}

function scanCanvasRegion(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  sw: number,
  sh: number
): string | null {
  const w = Math.floor(sw);
  const h = Math.floor(sh);
  if (w < 32 || h < 32) return null;
  const imageData = ctx.getImageData(Math.floor(sx), Math.floor(sy), w, h);
  const decoded = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
  return decoded?.data?.trim() || null;
}

async function loadImageSource(file: File): Promise<{
  width: number;
  height: number;
  drawTo: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        drawTo: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Image decode failed'));
    el.src = objectUrl;
  });

  return {
    width: img.naturalWidth || img.width,
    height: img.naturalHeight || img.height,
    drawTo: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
    cleanup: () => URL.revokeObjectURL(objectUrl),
  };
}

/**
 * Extracts a Thai bank slip Mini-QR payload directly in the browser before upload.
 * Supports JPG, PNG, WebP, and HEIC (via browser native image decoding).
 */
export async function extractSlipQrFromImageFile(file: File): Promise<string | null> {
  if (typeof window === 'undefined' || !file) return null;

  let source: Awaited<ReturnType<typeof loadImageSource>> | null = null;
  try {
    source = await loadImageSource(file);

    const maxDim = 1400;
    const scale = Math.min(1, maxDim / Math.max(source.width, source.height, 1));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    source.drawTo(ctx, width, height);

    // 1. Native BarcodeDetector (very fast & resilient on Chrome/Edge/Android)
    if (typeof window.BarcodeDetector === 'function') {
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const found = await detector.detect(canvas);
        for (const item of found) {
          const val = item.rawValue?.trim();
          if (val && parseThaiSlipQr(val)) return val;
        }
        if (found[0]?.rawValue?.trim()) {
          return found[0].rawValue.trim();
        }
      } catch {
        // Fall through to jsQR
      }
    }

    // 2. jsQR full image + common Thai bank slip QR zones (bottom-right, bottom-left, bottom-half, center)
    const regions: Array<[number, number, number, number]> = [
      [0, 0, width, height],
      [width * 0.45, height * 0.45, width * 0.55, height * 0.55],
      [0, height * 0.45, width * 0.55, height * 0.55],
      [0, height * 0.5, width, height * 0.5],
      [width * 0.15, height * 0.25, width * 0.7, height * 0.65],
    ];

    let fallbackAnyQr: string | null = null;
    for (const [sx, sy, sw, sh] of regions) {
      const candidate = scanCanvasRegion(ctx, sx, sy, sw, sh);
      if (!candidate) continue;
      if (parseThaiSlipQr(candidate)) return candidate;
      if (!fallbackAnyQr) fallbackAnyQr = candidate;
    }

    return fallbackAnyQr;
  } catch {
    return null;
  } finally {
    source?.cleanup();
  }
}

/**
 * Normalizes HEIC/HEIF slip photos to standard JPEG on the browser canvas so
 * server-side QR decoding and OCR work reliably for iPhone screenshots.
 */
export async function normalizeSlipImageForUpload(file: File): Promise<File> {
  if (typeof window === 'undefined' || !file) return file;
  const lowerType = (file.type || '').toLowerCase();
  const lowerName = (file.name || '').toLowerCase();
  const isHeic =
    lowerType.includes('heic') ||
    lowerType.includes('heif') ||
    lowerName.endsWith('.heic') ||
    lowerName.endsWith('.heif');
  if (!isHeic) return file;

  let source: Awaited<ReturnType<typeof loadImageSource>> | null = null;
  try {
    source = await loadImageSource(file);
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(source.width, source.height, 1));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    source.drawTo(ctx, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.92)
    );
    if (!blob) return file;
    const baseName = file.name.replace(/\.(heic|heif)$/i, '') || 'slip';
    return new File([blob], `${baseName}.jpg`, { type: 'image/jpeg' });
  } catch {
    return file;
  } finally {
    source?.cleanup();
  }
}
