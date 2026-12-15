'use client';

import { CheckCircle2, RotateCcw, X } from 'lucide-react';
import { PaymentSlipRecord } from '@/lib/types';
import { fmt } from '@/lib/utils';

interface SlipViewerModalProps {
  slip: PaymentSlipRecord | null;
  canReview: boolean;
  busy: boolean;
  onClose: () => void;
  onReview: (slip: PaymentSlipRecord, decision: 'verified' | 'rejected') => Promise<void>;
}

const SLIP_STATUS_LABEL: Record<PaymentSlipRecord['status'], string> = {
  submitted: 'อัปโหลดแล้ว (จ่ายแล้วอัตโนมัติ)',
  verified: 'เจ้าของบิลยืนยันแล้ว',
  rejected: 'ถูกย้อนสถานะ (ค้างจ่าย)',
};

export default function SlipViewerModal({
  slip,
  canReview,
  busy,
  onClose,
  onReview,
}: SlipViewerModalProps) {
  if (!slip) return null;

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
