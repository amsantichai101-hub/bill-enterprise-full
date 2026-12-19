'use client';

import { useRef, useState } from 'react';
import {
  ArrowDown,
  CheckCircle2,
  Clock,
  Copy,
  EyeOff,
  Image as ImageIcon,
  QrCode,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { buildLocalQrProxyPath } from '@/lib/promptpay';
import { PaymentSlipRecord, Person, PersonBreakdown } from '@/lib/types';
import { fmt } from '@/lib/utils';

interface MyBillHighlightProps {
  billId?: string;
  billName: string;
  ownerName?: string;
  promptPayNumber?: string;
  isCollectionOpen?: boolean;
  person: Person;
  row: PersonBreakdown;
  slips: PaymentSlipRecord[];
  uploading: boolean;
  onUploadSlip: (personId: string, file: File) => Promise<void>;
  onOpenSlip: (slip: PaymentSlipRecord) => void;
}

export default function MyBillHighlight({
  billId,
  billName,
  ownerName,
  promptPayNumber,
  isCollectionOpen = true,
  person,
  row,
  slips,
  uploading,
  onUploadSlip,
  onOpenSlip,
}: MyBillHighlightProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [copied, setCopied] = useState(false);
  const isPaid = Boolean(person.isPaid);
  const qrSrc =
    isCollectionOpen && !isPaid && row.total > 0
      ? buildLocalQrProxyPath(promptPayNumber, row.total)
      : null;

  const copyAmount = async () => {
    try {
      await navigator.clipboard.writeText(row.total.toFixed(2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <section className={`my-highlight-card card no-print ${isPaid ? 'is-paid' : ''}`}>
      <div className="my-highlight-top">
        <div className="my-highlight-eyebrow">
          <Sparkles size={14} />
          <span>ยอดของคุณในบิลนี้ • {person.name}</span>
        </div>
        <span
          className={`status-chip ${
            isPaid ? 'chip-paid' : !isCollectionOpen ? 'chip-closed' : 'chip-pending'
          }`}
        >
          {isPaid ? (
            <CheckCircle2 size={14} />
          ) : !isCollectionOpen ? (
            <EyeOff size={14} />
          ) : (
            <Clock size={14} />
          )}
          <span>{isPaid ? 'จ่ายแล้ว' : !isCollectionOpen ? 'ยังไม่เปิดรับยอด' : 'รอชำระเงิน'}</span>
        </span>
      </div>

      <div className="my-highlight-body">
        <div className="my-highlight-info">
          <p className="muted" style={{ margin: 0, fontSize: 13 }}>
            {billName} {ownerName ? `• โอนให้ ${ownerName}` : ''}
          </p>
          <div className="my-highlight-amount-row">
            <div className="my-highlight-amount">{fmt(row.total)}</div>
            <button
              type="button"
              className="btn secondary btn-xs"
              onClick={copyAmount}
              title="คัดลอกยอดเงิน"
            >
              <Copy size={13} />
              <span>{copied ? 'คัดลอกแล้ว' : 'คัดลอกยอด'}</span>
            </button>
          </div>
          <p className="my-highlight-sub">
            กองกลาง {fmt(row.shared)} • ระดับ {fmt(row.weighted)} • ส่วนตัว {fmt(row.personal)}
          </p>

          <div className="my-highlight-actions">
            {billId && (isCollectionOpen || isPaid) && (
              <>
                <button
                  type="button"
                  className={`btn ${isPaid ? 'secondary' : 'primary'}`}
                  onClick={() => fileRef.current?.click()}
                  disabled={uploading}
                >
                  <Upload size={16} />
                  <span>
                    {uploading
                      ? 'กำลังอัปโหลดสลิป...'
                      : isPaid
                        ? 'แนบสลิปเพิ่มเติม'
                        : 'อัปโหลดหลักฐานการโอน (สลิป)'}
                  </span>
                </button>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) {
                      onUploadSlip(person.id, file);
                    }
                    e.target.value = '';
                  }}
                />
              </>
            )}

            {slips.length > 0 && (
              <button
                type="button"
                className="btn secondary"
                onClick={() => onOpenSlip(slips[0])}
              >
                <ImageIcon size={16} />
                <span>ดูสลิปที่แนบ ({slips.length})</span>
              </button>
            )}
          </div>

          {!isPaid && !isCollectionOpen && (
            <p className="my-highlight-hint">
              เจ้าของบิลยังปิดรับยอดชั่วคราว (อาจอยู่ระหว่างปรับยอด) ระบบจะเปิดให้สแกนจ่ายเมื่อพร้อมรับยอดครับ
            </p>
          )}

          {!isPaid && isCollectionOpen && (
            <p className="my-highlight-hint">
              อัปโหลดภาพสลิปได้เลยโดยไม่ต้องกรอกข้อมูลเพิ่ม ระบบจะอ่านยอดเงิน เลขพร้อมเพย์ และ Mini-QR อัตโนมัติ หากตรงครบจะยืนยันจ่ายแล้วทันที
            </p>
          )}

          {slips[0]?.qrVerification?.verified && (
            <div className="qr-verified-mini-pill" style={{ marginTop: 8 }}>
              <ShieldCheck size={13} />
              <span>
                {slips[0].qrVerification.transRef
                  ? `ตรวจอัตโนมัติผ่าน: ${slips[0].qrVerification.sendingBankName} (${slips[0].qrVerification.transRef})`
                  : slips[0].qrVerification.message || 'ตรวจสลิปอัตโนมัติผ่านแล้ว'}
              </span>
            </div>
          )}
        </div>

        {qrSrc ? (
          <div className="my-highlight-qr">
            <div className="qr-frame-glow">
              <img src={qrSrc} alt={`PromptPay QR สำหรับ ${person.name}`} width={196} height={196} />
            </div>
            <div className="qr-caption">
              <QrCode size={14} />
              <span>สแกน PromptPay ({promptPayNumber})</span>
            </div>
          </div>
        ) : !isPaid && !isCollectionOpen ? (
          <div className="my-highlight-qr-empty">
            <EyeOff size={28} />
            <span>ยังไม่เปิดรับยอด</span>
          </div>
        ) : !isPaid ? (
          <div className="my-highlight-qr-empty">
            <QrCode size={28} />
            <span>เจ้าของบิลยังไม่ได้ระบุเลข PromptPay</span>
          </div>
        ) : (
          <div className="my-highlight-paid-seal">
            <CheckCircle2 size={44} />
            <strong>ชำระเรียบร้อย</strong>
            {person.paidAt && (
              <span>
                {new Date(person.paidAt).toLocaleString('th-TH', {
                  dateStyle: 'short',
                  timeStyle: 'short',
                })}
              </span>
            )}
          </div>
        )}
      </div>

      <a href="#bill-details-section" className="my-highlight-scroll-cue">
        <span>เลื่อนลงเพื่อดูรายละเอียดรายการทั้งหมด</span>
        <ArrowDown size={15} />
      </a>
    </section>
  );
}
