'use client';

import { FormEvent, useState } from 'react';
import { AlertCircle, CheckCircle2, QrCode, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { PaymentSlipRecord } from '@/lib/types';
import { fmt } from '@/lib/utils';

interface SlipViewerModalProps {
  slip: PaymentSlipRecord | null;
  canReview: boolean;
  canVerifyQr?: boolean;
  busy: boolean;
  onClose: () => void;
  onReview: (slip: PaymentSlipRecord, decision: 'verified' | 'rejected') => Promise<void>;
  onVerifyQr?: (slip: PaymentSlipRecord, qrPayload: string) => Promise<void>;
}

const SLIP_STATUS_LABEL: Record<PaymentSlipRecord['status'], string> = {
  submitted: 'อัปโหลดแล้ว (รอตรวจสอบ)',
  verified: 'ยืนยันสลิปแล้ว',
  rejected: 'ถูกย้อนสถานะ (ค้างจ่าย)',
};

export default function SlipViewerModal({
  slip,
  canReview,
  canVerifyQr = false,
  busy,
  onClose,
  onReview,
  onVerifyQr,
}: SlipViewerModalProps) {
  const [manualQr, setManualQr] = useState('');
  if (!slip) return null;

  const qr = slip.qrVerification;

  const handleManualQrSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!onVerifyQr || !manualQr.trim()) return;
    await onVerifyQr(slip, manualQr.trim());
    setManualQr('');
  };

  return (
    <div className="modal-backdrop no-print" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-card card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h3>หลักฐานการโอนเงิน • {slip.personName}</h3>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 13 }}>
              ยอด {fmt(slip.amount)} • แนบเมื่อ{' '}
              {new Date(slip.createdAt).toLocaleString('th-TH', {
                dateStyle: 'medium',
                timeStyle: 'short',
              })}
            </p>
          </div>
          <button type="button" className="icon-pill-btn" onClick={onClose} aria-label="ปิด">
            <X size={18} />
          </button>
        </div>

        <div className="modal-status-row">
          <span className={`status-chip slip-${slip.status}`}>{SLIP_STATUS_LABEL[slip.status]}</span>
          <span className="muted" style={{ fontSize: 12 }}>
            อัปโหลดโดย: {slip.uploadedByName}
          </span>
        </div>

        {qr?.verified ? (
          <div className="slip-qr-box slip-qr-verified">
            <div className="slip-qr-head">
              <ShieldCheck size={16} />
              <strong>
                {qr.mode === 'api'
                  ? 'ตรวจสลิปอัตโนมัติผ่าน API ธนาคารแล้ว'
                  : 'ตรวจเลขอ้างอิง QR อัตโนมัติแล้ว (CRC ถูกต้อง · ไม่ซ้ำ)'}
              </strong>
            </div>
            <div className="slip-qr-meta">
              {qr.sendingBankName && (
                <span>
                  ธนาคารต้นทาง: <strong>{qr.sendingBankName}</strong>
                </span>
              )}
              {qr.transRef && (
                <span>
                  เลขอ้างอิง QR: <code>{qr.transRef}</code>
                </span>
              )}
              {typeof qr.verifiedAmount === 'number' && (
                <span>
                  ยอดยืนยัน: <strong>{fmt(qr.verifiedAmount)}</strong>
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="slip-qr-box slip-qr-unverified">
            <div className="slip-qr-head">
              <AlertCircle size={15} />
              <strong>{qr?.message || 'ยังไม่ได้ยืนยันด้วยเลขอ้างอิง QR'}</strong>
            </div>
            {(canReview || canVerifyQr) && onVerifyQr && slip.status !== 'rejected' && (
              <form onSubmit={handleManualQrSubmit} className="slip-qr-manual-form">
                <input
                  type="text"
                  value={manualQr}
                  onChange={(e) => setManualQr(e.target.value)}
                  placeholder="วางข้อความ QR อ้างอิงจากสลิป (00410006000001...)"
                  aria-label="ข้อความ QR อ้างอิงจากสลิป"
                />
                <button
                  type="submit"
                  className="btn primary btn-xs"
                  disabled={busy || !manualQr.trim()}
                >
                  <QrCode size={13} />
                  <span>ตรวจ QR</span>
                </button>
              </form>
            )}
          </div>
        )}

        <div className="modal-image-wrap">
          <img src={slip.imageUrl} alt={`สลิปโอนเงินของ ${slip.personName}`} />
        </div>

        {slip.note && <p className="muted" style={{ marginTop: 10 }}>หมายเหตุ: {slip.note}</p>}

        {canReview && (
          <div className="modal-actions">
            <button
              type="button"
              className="btn primary"
              disabled={busy || slip.status === 'verified'}
              onClick={() => onReview(slip, 'verified')}
            >
              <CheckCircle2 size={16} />
              <span>{slip.status === 'verified' ? 'ยืนยันรับเงินแล้ว' : 'ยืนยันรับเงินถูกต้อง'}</span>
            </button>
            <button
              type="button"
              className="btn secondary danger-outline"
              disabled={busy || slip.status === 'rejected'}
              onClick={() => onReview(slip, 'rejected')}
            >
              <RotateCcw size={16} />
              <span>สลิปไม่ถูกต้อง (ย้อนค้างจ่าย)</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
