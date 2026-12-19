import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { Worker } from 'tesseract.js';
import { analyzeSlipOcrText, SlipOcrAnalysis } from '@/lib/slip-ocr';

const OCR_TIMEOUT_MS = 14_000;

let workerPromise: Promise<Worker> | null = null;
let ocrQueue: Promise<unknown> = Promise.resolve();

async function getOcrWorker(): Promise<Worker> {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      const cachePath = path.join(os.tmpdir(), 'webill-tesseract-cache');
      await fs.mkdir(cachePath, { recursive: true });
      const worker = await createWorker('eng', 1, {
        cachePath,
        logger: () => undefined,
      });
      return worker;
    })().catch((err) => {
      workerPromise = null;
      throw err;
    });
  }
  return workerPromise;
}

function runSerializedOcr<T>(task: () => Promise<T>): Promise<T> {
  const next = ocrQueue.then(task, task);
  ocrQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

/**
 * Extracts visible text from a payment slip image buffer using Tesseract OCR (server-side).
 * Safe on read-only serverless filesystems (uses os.tmpdir() for traineddata cache)
 * and bounded by a hard timeout so uploads never hang.
 */
export async function extractSlipTextFromBuffer(
  buffer: Buffer,
  mimeType: string
): Promise<string | null> {
  const lower = mimeType.toLowerCase();
  // Tesseract WASM supports PNG, JPEG, WebP, BMP; HEIC is normalized on client before upload
  if (lower.includes('heic') || lower.includes('heif')) {
    return null;
  }

  try {
    const text = await Promise.race<string | null>([
      runSerializedOcr(async () => {
        const worker = await getOcrWorker();
        const result = await worker.recognize(buffer);
        return result?.data?.text?.trim() || null;
      }),
      new Promise<null>((resolve) => {
        setTimeout(() => resolve(null), OCR_TIMEOUT_MS);
      }),
    ]);
    return text;
  } catch (err) {
    console.warn('[slip-ocr-server] OCR skipped:', err instanceof Error ? err.message : err);
    return null;
  }
}

export async function analyzeSlipBufferWithOcr(input: {
  buffer: Buffer;
  mimeType: string;
  expectedAmount: number;
  expectedPromptPay?: string | null;
}): Promise<SlipOcrAnalysis | null> {
  const text = await extractSlipTextFromBuffer(input.buffer, input.mimeType);
  if (!text) return null;
  return analyzeSlipOcrText(text, input.expectedAmount, input.expectedPromptPay);
}
