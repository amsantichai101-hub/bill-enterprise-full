'use client';

import { AlertCircle, CheckCircle2, RefreshCw, RotateCcw, ShieldCheck, X } from 'lucide-react';
import { PaymentSlipRecord } from '@/lib/types';
import { fmt } from '@/lib/utils';

interface SlipViewerModalProps {
  slip: PaymentSlipRecord | null;
  canReview: boolean;
  canAutoVerify?: boolean;
  busy: boolean;
  onClose: () => void;
  onReview: (slip: PaymentSlipRecord, decision: 'verified' | 'rejected') => Promise<void>;
  onAutoVerify?: (slip: PaymentSlipRecord) => Promise<void>;
}

const SLIP_STATUS_LABEL: Record<PaymentSlipRecord['status'], string> = {
  submitted: 'อัปโหลดแล้ว (รอตรวจสอบ)',
  verified: 'ยืนยันสลิปแล้ว',
  rejected: 'ถูกย้อนสถานะ (ค้างจ่าย)',
};

function getVerificationHeadline(qr: NonNullable<PaymentSlipRecord['qrVerification']>): string {
  switch (qr.mode) {
    case 'api':
      return 'ตรวจสลิปอัตโนมัติผ่าน API ธนาคารแล้ว';
    case 'qr_ocr':
      return 'ตรวจสลิปอัตโนมัติผ่านครบ (อ่านยอดตรง · QR อ้างอิงถูกต้อง · ไม่ซ้ำ)';
    case 'ocr':
      return 'อ่านข้อมูลจากสลิปอัตโนมัติผ่าน (ยอดโอนตรงกับบิล · ไม่ซ้ำ)';
    case 'qr_ref':
      return 'ตรวจเลขอ้างอิง QR อัตโนมัติแล้ว (CRC ถูกต้อง · ไม่ซ้ำ)';
    default:
      return qr.message || 'รอเจ้าของบิลตรวจสอบ';
  }
}

export default function SlipViewerModal({
  slip,
  canReview,
  canAutoVerify = false,
  busy,
  onClose,
  onReview,
  onAutoVerify,
}: SlipViewerModalProps) {
  if (!slip) return null;

  const qr = slip.qrVerification;

  return (
    <div className="modal-backdrop no-print" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="modal-card card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <h3>หลักฐานการโอนเงิน • {slip.personName}</h3>
            <p className="muted" style={{ margin: '2px 0 0', fontSize: 13 }}>
              ยอดที่ต้องชำระ {fmt(slip.amount)} • แนบเมื่อ{' '}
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
              <strong>{getVerificationHeadline(qr)}</strong>
            </div>
            <div className="slip-qr-meta">
              {typeof qr.verifiedAmount === 'number' && (
                <span>
                  ยอดที่อ่านได้: <strong>{fmt(qr.verifiedAmount)}</strong>
                  {qr.amountMatched === true ? ' (ตรงกับยอดบิล)' : ''}
                </span>
              )}
              {qr.receiverMatched === true && (
                <span>
                  ผู้รับเงิน: <strong>ตรงเลขพร้อมเพย์ของบิล</strong>
                </span>
              )}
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
            </div>
          </div>
        ) : (
          <div className="slip-qr-box slip-qr-unverified">
            <div className="slip-qr-head">
              <AlertCircle size={15} />
              <strong>{qr?.message || 'ยังไม่ได้ยืนยันอัตโนมัติ (รอเจ้าของบิลตรวจสอบ)'}</strong>
            </div>
            {(typeof qr?.verifiedAmount === 'number' || qr?.sendingBankName || qr?.transRef) && (
              <div className="slip-qr-meta">
                {typeof qr?.verifiedAmount === 'number' && (
                  <span>
                    ยอดที่อ่านจากภาพ: <strong>{fmt(qr.verifiedAmount)}</strong> (ยอดบิล{' '}
                    <strong>{fmt(slip.amount)}</strong>)
                  </span>
                )}
                {qr?.sendingBankName && (
                  <span>
                    ธนาคารต้นทาง: <strong>{qr.sendingBankName}</strong>
                  </span>
                )}
                {qr?.transRef && (
                  <span>
                    เลขอ้างอิง QR: <code>{qr.transRef}</code>
                  </span>
                )}
              </div>
            )}
            {(canReview || canAutoVerify) && onAutoVerify && slip.status !== 'rejected' && (
              <div style={{ marginTop: 8 }}>
                <button
                  type="button"
                  className="btn secondary btn-xs"
                  disabled={busy}
                  onClick={() => onAutoVerify(slip)}
                >
                  <RefreshCw size={13} />
                  <span>{busy ? 'กำลังอ่านสลิปอัตโนมัติ...' : 'ตรวจสลิปอัตโนมัติอีกครั้ง'}</span>
                </button>
              </div>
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
