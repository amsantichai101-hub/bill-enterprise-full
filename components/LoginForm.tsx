'use client';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BellRing, KeyRound, Lock, ShieldCheck, Sparkles, User } from 'lucide-react';
import { WeBillMark } from '@/components/WeBillLogo';
import { enablePushForCurrentDevice, getOrCreateDeviceKey } from '@/lib/push-client';
import { ApiError, loginAdmin, loginMember } from '@/lib/repo';
import { sanitizeRedirectPath } from '@/lib/rbac';

type LoginTab = 'member' | 'admin';

export default function LoginForm({ nextPath }: { nextPath?: string }) {
  const router = useRouter();
  const redirectTarget = sanitizeRedirectPath(nextPath);

  const [tab, setTab] = useState<LoginTab>('member');
  const [nickname, setNickname] = useState('');
  const [pin, setPin] = useState('');
  const [showPinField, setShowPinField] = useState(false);
  const [wantPush, setWantPush] = useState(true);
  const [adminPassword, setAdminPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [statusNote, setStatusNote] = useState('');
  const [error, setError] = useState('');

  const handleMemberSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setStatusNote('');
    setSubmitting(true);
    try {
      const deviceKey = getOrCreateDeviceKey();
      await loginMember(nickname, {
        pin: pin.trim() || undefined,
        deviceKey,
      });

      if (wantPush) {
        setStatusNote('กำลังเชื่อมต่อการแจ้งเตือนบนอุปกรณ์นี้...');
        await enablePushForCurrentDevice().catch(() => undefined);
      }

      router.push(redirectTarget);
      router.refresh();
    } catch (err) {
      if (err instanceof ApiError && (err.code === 'PIN_REQUIRED' || err.code === 'INVALID_PIN')) {
        setShowPinField(true);
      }
      setError(err instanceof Error ? err.message : 'เข้าสู่ระบบไม่สำเร็จ');
    } finally {
      setSubmitting(false);
      setStatusNote('');
    }
  };

  const handleAdminSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await loginAdmin(adminPassword);
      router.push(redirectTarget);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'รหัสผ่านไม่ถูกต้อง');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="card auth-card">
        <div className="auth-brand-top">
          <WeBillMark size={56} />
          <div>
            <div className="eyebrow">We Bill Account</div>
            <h1 className="auth-title">ลงทะเบียน / เข้าใช้งาน</h1>
          </div>
        </div>
        <p className="muted auth-subtitle">
          ใช้ชื่อเล่นสั้น ๆ เดียวกับชื่อในบิล ผูก Device Key เพื่อรับแจ้งเตือนและสร้างบิลของคุณเองได้ทันที
        </p>

        <div className="auth-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'member'}
            className={`auth-tab ${tab === 'member' ? 'active' : ''}`}
            onClick={() => {
              setTab('member');
              setError('');
            }}
          >
            <User size={16} />
            <span>ชื่อเล่น (ทุกคน)</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={tab === 'admin'}
            className={`auth-tab ${tab === 'admin' ? 'active' : ''}`}
            onClick={() => {
              setTab('admin');
              setError('');
            }}
          >
            <ShieldCheck size={16} />
            <span>แอดมิน</span>
          </button>
        </div>

        {error && (
          <div className="auth-alert error" role="alert">
            <p>{error}</p>
          </div>
        )}

        {statusNote && (
          <div className="auth-alert info" role="status">
            <p>{statusNote}</p>
          </div>
        )}

        {tab === 'member' && (
          <form onSubmit={handleMemberSubmit} className="auth-form">
            <label className="auth-field">
              <span>ชื่อเล่นสั้น ๆ (ตรงกับชื่อในบิล)</span>
              <input
                type="text"
                value={nickname}
                onChange={(e) => setNickname(e.target.value)}
                placeholder="เช่น ต้น, พลอย, แมน"
                maxLength={32}
                autoFocus
                required
              />
            </label>

            {showPinField ? (
              <label className="auth-field">
                <span>
                  <KeyRound size={14} style={{ display: 'inline', marginRight: 5 }} />
                  รหัส PIN 4-6 หลัก (กันคนอื่นสวมรอยใช้ชื่อเล่นนี้)
                </span>
                <input
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]{4,6}"
                  maxLength={6}
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="กรอกตัวเลข 4-6 หลัก (เว้นว่างได้ถ้ายังไม่ได้ตั้ง)"
                />
              </label>
            ) : (
              <button
                type="button"
                className="link-btn"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => setShowPinField(true)}
              >
                <KeyRound size={14} /> ตั้งหรือกรอกรหัส PIN ป้องกันบัญชี (ตัวเลือกเสริม)
              </button>
            )}

            <label className="toggle-pill-row">
              <div className="toggle-pill-copy">
                <BellRing size={17} />
                <div>
                  <strong>รับแจ้งเตือน Push บนเครื่องนี้</strong>
                  <span>แจ้งเตือนเมื่อมีบิลใหม่ ทวงบิล หรือมีคนแนบสลิปให้คุณ</span>
                </div>
              </div>
              <input
                type="checkbox"
                checked={wantPush}
                onChange={(e) => setWantPush(e.target.checked)}
              />
            </label>

            <div className="auth-hint">
              <ul>
                <li>
                  <Sparkles size={13} style={{ display: 'inline', marginRight: 5 }} />
                  ทุกคนสร้างบิลของตัวเอง ส่งแจ้งเตือน และกด Follow-up คนค้างจ่ายได้
                </li>
                <li>เห็นเฉพาะบิลที่มีชื่อคุณเป็นผู้จ่ายหรือผู้เข้าร่วม</li>
                <li>แนบสลิปในหน้าบิล ระบบแจ้งเจ้าของบิลและอัปเดตจ่ายแล้วให้อัตโนมัติ</li>
              </ul>
            </div>

            <button type="submit" className="btn primary auth-submit" disabled={submitting}>
              {submitting ? 'กำลังบันทึกชื่อเล่นและอุปกรณ์...' : 'เข้าสู่ระบบ / ลงทะเบียนชื่อเล่น'}
            </button>
          </form>
        )}

        {tab === 'admin' && (
          <form onSubmit={handleAdminSubmit} className="auth-form">
            <label className="auth-field">
              <span>รหัสผ่านแอดมิน</span>
              <input
                type="password"
                value={adminPassword}
                onChange={(e) => setAdminPassword(e.target.value)}
                placeholder="กรอกรหัสผ่านแอดมิน"
                autoFocus
                required
              />
            </label>

            <div className="auth-hint">
              <Lock size={14} style={{ display: 'inline', marginRight: 6 }} />
              แอดมินเข้าถึงทุกบิล ทุกสลิป และจัดการรายชื่อสมาชิกทั้งหมดได้
            </div>

            <button type="submit" className="btn primary auth-submit" disabled={submitting}>
              {submitting ? 'กำลังยืนยันรหัสผ่าน...' : 'เข้าสู่ระบบแอดมิน'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
