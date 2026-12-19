'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CheckCircle2, KeyRound, QrCode, UserCog, X } from 'lucide-react';
import { getMyMemberProfile, updateMyMemberProfile } from '@/lib/repo';
import { MemberRecord } from '@/lib/types';

interface MemberProfileModalProps {
  open: boolean;
  onClose: () => void;
  onUpdated?: (member: MemberRecord) => void;
}

export default function MemberProfileModal({
  open,
  onClose,
  onUpdated,
}: MemberProfileModalProps) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [profile, setProfile] = useState<MemberRecord | null>(null);

  const [name, setName] = useState('');
  const [promptPayNumber, setPromptPayNumber] = useState('');
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [clearPin, setClearPin] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError('');
    setSuccess('');
    setCurrentPin('');
    setNewPin('');
    setClearPin(false);

    getMyMemberProfile()
      .then((member) => {
        if (!active) return;
        setProfile(member);
        setName(member.name);
        setPromptPayNumber(member.promptPayNumber || '');
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลส่วนตัวได้');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, saving, onClose]);

  if (!open) return null;

  const needsCurrentPin = Boolean(profile?.hasPin && (newPin.trim() || clearPin));

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess('');
    try {
      const res = await updateMyMemberProfile({
        name: name.trim(),
        promptPayNumber: promptPayNumber.trim(),
        pin: clearPin ? undefined : newPin.trim() || undefined,
        clearPin,
        currentPin: currentPin.trim() || undefined,
      });
      setProfile(res.member);
      setCurrentPin('');
      setNewPin('');
      setClearPin(false);
      setSuccess('บันทึกข้อมูลส่วนตัวเรียบร้อยแล้ว');
      onUpdated?.(res.member);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'บันทึกข้อมูลส่วนตัวไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop notif-modal-backdrop no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="member-profile-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !saving) onClose();
      }}
    >
      <div className="card modal-card member-profile-modal" onClick={(e) => e.stopPropagation()}>
        <div className="notif-modal-head">
          <div className="notif-modal-title-wrap">
            <span className="notif-modal-icon" aria-hidden="true">
              <UserCog size={16} />
            </span>
            <div>
              <h3 id="member-profile-modal-title">ข้อมูลส่วนตัวของฉัน</h3>
              <p className="muted" style={{ margin: '2px 0 0', fontSize: 12 }}>
                อัปเดตชื่อเล่น เลขพร้อมเพย์ และรหัส PIN ของคุณเองได้ตลอดเวลา
              </p>
            </div>
          </div>
          <button
            type="button"
            className="notif-close-btn"
            disabled={saving}
            onClick={onClose}
            aria-label="ปิดหน้าต่างข้อมูลส่วนตัว"
          >
            <X size={16} />
          </button>
        </div>

        {loading ? (
          <div className="notif-empty">กำลังโหลดข้อมูลส่วนตัว...</div>
        ) : (
          <form onSubmit={handleSubmit} className="profile-form-stack">
            <label>
              <span>ชื่อเล่น</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={32}
                required
              />
            </label>

            <label>
              <span>
                <QrCode size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                หมายเลขพร้อมเพย์รับเงิน (PromptPay)
              </span>
              <input
                type="text"
                inputMode="numeric"
                value={promptPayNumber}
                onChange={(e) => setPromptPayNumber(e.target.value)}
                placeholder="เบอร์โทร 10 หลัก หรือบัตรประชาชน 13 หลัก"
              />
              <small className="muted">
                เมื่อสร้างบิลหรือถูกเลือกเป็นผู้จ่าย ระบบจะกรอกเลขพร้อมเพย์นี้ให้อัตโนมัติ
              </small>
            </label>

            <div className="profile-pin-box">
              <div className="profile-pin-head">
                <KeyRound size={14} />
                <strong>รหัส PIN สำหรับเข้าสู่ระบบ</strong>
                <span className="pwa-device-pill">
                  {profile?.hasPin ? 'ตั้ง PIN ไว้แล้ว' : 'ยังไม่ตั้ง PIN'}
                </span>
              </div>

              <label>
                <span>
                  {profile?.hasPin
                    ? 'รหัส PIN ใหม่ 4-6 หลัก (เว้นว่างหากไม่เปลี่ยน)'
                    : 'ตั้งรหัส PIN 4-6 หลัก (ไม่บังคับ)'}
                </span>
                <input
                  type="password"
                  inputMode="numeric"
                  value={newPin}
                  disabled={clearPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                  placeholder="ตัวเลข 4-6 หลัก"
                  autoComplete="new-password"
                />
              </label>

              {profile?.hasPin && (
                <label className="profile-checkbox-row">
                  <input
                    type="checkbox"
                    checked={clearPin}
                    onChange={(e) => {
                      setClearPin(e.target.checked);
                      if (e.target.checked) setNewPin('');
                    }}
                  />
                  <span>ยกเลิกรหัส PIN</span>
                </label>
              )}

              {needsCurrentPin && (
                <label>
                  <span>กรอกรหัส PIN เดิมเพื่อยืนยัน *</span>
                  <input
                    type="password"
                    inputMode="numeric"
                    value={currentPin}
                    onChange={(e) =>
                      setCurrentPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))
                    }
                    placeholder="กรอก PIN เดิม"
                    autoComplete="current-password"
                    required
                  />
                </label>
              )}
            </div>

            {success && (
              <p className="message success" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <CheckCircle2 size={15} />
                <span>{success}</span>
              </p>
            )}
            {error && <p className="message error">{error}</p>}

            <div className="modal-actions">
              <button
                type="button"
                className="btn secondary"
                disabled={saving}
                onClick={onClose}
              >
                ปิด
              </button>
              <button type="submit" className="btn primary" disabled={saving}>
                <span>{saving ? 'กำลังบันทึก...' : 'บันทึกข้อมูลส่วนตัว'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
