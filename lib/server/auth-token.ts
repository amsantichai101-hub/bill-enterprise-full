import crypto from 'node:crypto';
import { Session } from '@/lib/types';

export const SESSION_COOKIE_NAME = 'bill_enterprise_session';
export const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

const DEV_FALLBACK_ADMIN_PASSWORD = 'admin1234';
let warnedDefaultSecret = false;
let warnedDefaultAdminPassword = false;

function getConfiguredAdminPassword(): string {
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  if (envPass) return envPass;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('ADMIN_PASSWORD environment variable is required in production');
  }
  if (!warnedDefaultAdminPassword) {
    warnedDefaultAdminPassword = true;
    console.warn('[auth] ADMIN_PASSWORD is not set; using development fallback password.');
  }
  return DEV_FALLBACK_ADMIN_PASSWORD;
}

export function getSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) return envSecret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET (min 16 chars) is required in production');
  }
  if (!warnedDefaultSecret) {
    warnedDefaultSecret = true;
    console.warn('[auth] SESSION_SECRET is not set; deriving development session secret.');
  }
  return crypto
    .createHash('sha256')
    .update(`bill-enterprise-dev-secret:${getConfiguredAdminPassword()}`)
    .digest('hex');
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash('sha256').update(value, 'utf8').digest();
}

export function verifyAdminPassword(candidate: string, expectedOverride?: string): boolean {
  if (!candidate) return false;
  const expected = expectedOverride ?? getConfiguredAdminPassword();
  return crypto.timingSafeEqual(sha256Buffer(candidate), sha256Buffer(expected));
}

export function hashMemberPin(pin: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return `scrypt:${salt}:${derived}`;
}

export function verifyMemberPin(candidate: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !candidate) return false;
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(candidate, salt, 32);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function signPayload(encodedPayload: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(encodedPayload).digest('base64url');
}

export function createSessionToken(session: Session, secretOverride?: string): string {
  const secret = secretOverride ?? getSessionSecret();
  const encoded = Buffer.from(JSON.stringify(session), 'utf8').toString('base64url');
  const signature = signPayload(encoded, secret);
  return `${encoded}.${signature}`;
}

function isValidSessionShape(value: unknown): value is Session {
  if (!value || typeof value !== 'object') return false;
  const s = value as Record<string, unknown>;

  if (typeof s.issuedAt !== 'number' || typeof s.expiresAt !== 'number') return false;
  if (typeof s.displayName !== 'string' || !s.displayName) return false;

  if (s.role === 'admin') {
    return s.canCreateBill === true;
  }
  if (s.role === 'member') {
    return (
      s.canCreateBill === true &&
      typeof s.memberName === 'string' &&
      s.memberName.length > 0 &&
      typeof s.normalizedName === 'string' &&
      s.normalizedName.length > 0
    );
  }
  if (s.role === 'guest') {
    return (
      s.canCreateBill === false &&
      typeof s.normalizedName === 'string' &&
      Array.isArray(s.allowedBillIds) &&
      s.allowedBillIds.every((id) => typeof id === 'string')
    );
  }

  return false;
}

export function verifySessionToken(
  token: string | undefined | null,
  secretOverride?: string,
  now = Date.now()
): Session | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [encoded, providedSig] = parts;
  if (!encoded || !providedSig) return null;

  const secret = secretOverride ?? getSessionSecret();
  const expectedSig = signPayload(encoded, secret);

  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as unknown;
    if (!isValidSessionShape(parsed)) return null;
    if (parsed.expiresAt <= now) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function buildAdminSession(now = Date.now()): Session {
  return {
    role: 'admin',
    displayName: 'Admin',
    canCreateBill: true,
    issuedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
}

export function buildMemberSession(
  memberName: string,
  normalizedName: string,
  now = Date.now(),
  deviceKey?: string
): Session {
  return {
    role: 'member',
    memberName,
    normalizedName,
    displayName: memberName,
    deviceKey,
    canCreateBill: true,
    issuedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
}

export function buildGuestSession(
  displayName: string,
  normalizedName: string,
  allowedBillIds: string[],
  now = Date.now()
): Session {
  return {
    role: 'guest',
    displayName,
    normalizedName,
    allowedBillIds: Array.from(new Set(allowedBillIds)),
    canCreateBill: false,
    issuedAt: now,
    expiresAt: now + SESSION_TTL_MS,
  };
}
