import { describe, expect, it } from 'vitest';
import {
  buildAdminSession,
  buildGuestSession,
  buildMemberSession,
  createSessionToken,
  hashMemberPin,
  verifyAdminPassword,
  verifyMemberPin,
  verifySessionToken,
} from '@/lib/server/auth-token';

const SECRET = 'test-secret-key-at-least-32-chars-long';

describe('Signed session tokens & admin password verification', () => {
  it('round-trips admin, member, and guest sessions', () => {
    const now = 1_700_000_000_000;
    const sessions = [
      buildAdminSession(now),
      buildMemberSession('ต้น', 'ต้น', now),
      buildGuestSession('บอย', 'บอย', ['bill-1', 'bill-1', 'bill-2'], now),
    ];

    for (const session of sessions) {
      const token = createSessionToken(session, SECRET);
      const verified = verifySessionToken(token, SECRET, now + 1000);
      expect(verified).toEqual(session);
    }
  });

  it('rejects tampered payload or signature', () => {
    const now = 1_700_000_000_000;
    const token = createSessionToken(buildMemberSession('ต้น', 'ต้น', now), SECRET);
    const [payload, sig] = token.split('.');

    const tamperedPayload = Buffer.from(
      JSON.stringify(buildAdminSession(now)),
      'utf8'
    ).toString('base64url');

    expect(verifySessionToken(`${tamperedPayload}.${sig}`, SECRET, now)).toBeNull();
    expect(verifySessionToken(`${payload}.wrongsig`, SECRET, now)).toBeNull();
    expect(verifySessionToken(token, 'different-secret-value-1234567890', now)).toBeNull();
  });

  it('rejects expired tokens', () => {
    const now = 1_700_000_000_000;
    const session = buildAdminSession(now);
    const token = createSessionToken(session, SECRET);
    expect(verifySessionToken(token, SECRET, session.expiresAt + 1)).toBeNull();
  });

  it('verifies admin password safely', () => {
    expect(verifyAdminPassword('s3cr3t!', 's3cr3t!')).toBe(true);
    expect(verifyAdminPassword('wrong', 's3cr3t!')).toBe(false);
    expect(verifyAdminPassword('', 's3cr3t!')).toBe(false);
  });

  it('hashes and verifies optional member PINs with unique salts', () => {
    const hash1 = hashMemberPin('1234');
    const hash2 = hashMemberPin('1234');
    expect(hash1).not.toBe(hash2);
    expect(verifyMemberPin('1234', hash1)).toBe(true);
    expect(verifyMemberPin('9999', hash1)).toBe(false);
    expect(verifyMemberPin('', hash1)).toBe(false);
  });
});
