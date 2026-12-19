import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolveValidVapidSubject } from '@/lib/server/notifications-store';

describe('Web Push VAPID subject & Service Worker hygiene', () => {
  const originalProdUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const originalVercelUrl = process.env.VERCEL_URL;

  afterEach(() => {
    if (originalProdUrl === undefined) {
      delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    } else {
      process.env.VERCEL_PROJECT_PRODUCTION_URL = originalProdUrl;
    }
    if (originalVercelUrl === undefined) {
      delete process.env.VERCEL_URL;
    } else {
      process.env.VERCEL_URL = originalVercelUrl;
    }
  });

  it('replaces Apple-rejected .local and localhost VAPID subjects automatically', () => {
    delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    delete process.env.VERCEL_URL;

    expect(resolveValidVapidSubject('mailto:admin@webill.local')).toBe(
      'mailto:notifications@webill.app'
    );
    expect(resolveValidVapidSubject('https://localhost:3000')).toBe(
      'mailto:notifications@webill.app'
    );
    expect(resolveValidVapidSubject('')).toBe('mailto:notifications@webill.app');

    process.env.VERCEL_PROJECT_PRODUCTION_URL = 'we-bill-prod.vercel.app';
    expect(resolveValidVapidSubject('mailto:admin@webill.local')).toBe(
      'https://we-bill-prod.vercel.app'
    );
  });

  it('preserves valid public-domain mailto and https VAPID subjects', () => {
    expect(resolveValidVapidSubject('mailto:ops@webill.co')).toBe('mailto:ops@webill.co');
    expect(resolveValidVapidSubject('https://bill.example.org/path')).toBe(
      'https://bill.example.org'
    );
  });

  it('uses PNG icons instead of SVG in public/sw.js for iOS Safari / Android Chrome compatibility', () => {
    const swPath = path.join(process.cwd(), 'public', 'sw.js');
    const swContent = fs.readFileSync(swPath, 'utf8');
    expect(swContent).toContain('/icon-192.png');
    expect(swContent).not.toContain('.svg');
  });
});
