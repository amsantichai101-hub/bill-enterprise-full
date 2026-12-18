'use client';

import { useEffect, useState } from 'react';
import { Check, Copy, Download, QrCode, Share2, X } from 'lucide-react';
import QRCode from 'qrcode';

interface ShareAppModalProps {
  open: boolean;
  onClose: () => void;
}

async function copyTextSafe(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below for non-HTTPS contexts
    }
  }

  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    el.style.pointerEvents = 'none';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export default function ShareAppModal({ open, onClose }: ShareAppModalProps) {
  const [scope, setScope] = useState<'app' | 'page'>('app');
  const [appUrl, setAppUrl] = useState('');
  const [pageUrl, setPageUrl] = useState('');
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [canNativeShare, setCanNativeShare] = useState(false);
  const [copyError, setCopyError] = useState('');

  useEffect(() => {
    if (!open) return;
    setAppUrl(window.location.origin);
    setPageUrl(window.location.href);
    setScope('app');
    setCopied(false);
    setCopyError('');
    setCanNativeShare(typeof navigator !== 'undefined' && typeof navigator.share === 'function');
  }, [open]);

  const shareUrl = scope === 'page' && pageUrl ? pageUrl : appUrl;
  const hasDistinctPage = Boolean(pageUrl && appUrl && pageUrl.replace(/\/$/, '') !== appUrl.replace(/\/$/, ''));

  useEffect(() => {
    if (!open || !shareUrl) return;
    let active = true;
    QRCode.toDataURL(shareUrl, {
      width: 480,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });

    return () => {
      active = false;
    };
  }, [open, shareUrl]);

  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!shareUrl) return;
    setCopyError('');
    const ok = await copyTextSafe(shareUrl);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } else {
      setCopyError('คัดลอกอัตโนมัติไม่สำเร็จ กรุณาแตะค้างที่ลิงก์เพื่อคัดลอก');
    }
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = scope === 'page' ? 'webill-page-qr.png' : 'webill-app-qr.png';
    link.click();
  };

  const handleNativeShare = async () => {
    if (!shareUrl || !navigator.share) return;
    try {
      await navigator.share({
        title: 'We Bill',
        text: 'แชร์บิลและสแกนจ่ายง่าย ๆ ผ่าน We Bill',
        url: shareUrl,
      });
    } catch {
      // User cancelled share sheet
    }
  };

  return (
    <div
      className="modal-backdrop notif-modal-backdrop no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-app-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="share-app-modal card" onClick={(e) => e.stopPropagation()}>
        <div className="notif-modal-head">
          <div className="notif-modal-title-wrap">
            <span className="notif-modal-icon" aria-hidden="true">
              <QrCode size={16} />
            </span>
            <h3 id="share-app-modal-title">แชร์แอป We Bill</h3>
          </div>
          <button
            type="button"
            className="notif-close-btn"
            onClick={onClose}
            aria-label="ปิดหน้าต่างแชร์แอป"
          >
            <X size={16} />
          </button>
        </div>

        {hasDistinctPage && (
          <div className="share-scope-tabs" role="tablist" aria-label="เลือกลิงก์ที่ต้องการแชร์">
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'app'}
              className={`share-scope-tab ${scope === 'app' ? 'active' : ''}`}
              onClick={() => {
                setScope('app');
                setCopied(false);
              }}
            >
              ลิงก์แอปหลัก
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'page'}
              className={`share-scope-tab ${scope === 'page' ? 'active' : ''}`}
              onClick={() => {
                setScope('page');
                setCopied(false);
              }}
            >
              หน้านี้
            </button>
          </div>
        )}

        <div className="share-qr-stage">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="QR Code สำหรับเปิดแอป We Bill"
              width={216}
              height={216}
              className="share-qr-image"
            />
          ) : (
            <div className="share-qr-placeholder">กำลังสร้าง QR...</div>
          )}
          <span className="share-qr-caption">สแกนกล้องมือถือเพื่อเปิด We Bill ทันที</span>
        </div>

        <div className="share-link-box">
          <input
            type="text"
            readOnly
            value={shareUrl}
            aria-label="ลิงก์สำหรับแชร์"
            onFocus={(e) => e.currentTarget.select()}
          />
          <button
            type="button"
            className={`btn btn-sm ${copied ? 'primary' : 'secondary'}`}
            onClick={handleCopy}
          >
            {copied ? <Check size={15} /> : <Copy size={15} />}
            <span>{copied ? 'คัดลอกแล้ว' : 'คัดลอกลิงก์'}</span>
          </button>
        </div>

        {copyError && <p className="notif-status-msg">{copyError}</p>}

        <div className="share-modal-footer">
          <button
            type="button"
            className="btn secondary btn-sm"
            onClick={handleDownloadQr}
            disabled={!qrDataUrl}
          >
            <Download size={15} />
            <span>บันทึก QR</span>
          </button>
          {canNativeShare && (
            <button
              type="button"
              className="btn primary btn-sm"
              onClick={handleNativeShare}
            >
              <Share2 size={15} />
              <span>แชร์ต่อ</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
