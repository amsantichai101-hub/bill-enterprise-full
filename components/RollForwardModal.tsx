'use client';

import { useEffect, useMemo, useState } from 'react';
import { Calendar, Copy, Loader2, RefreshCw, Search, Users, X } from 'lucide-react';
import { compareBillsByDateDesc } from '@/lib/bill-helpers';
import { calculateBill } from '@/lib/calc';
import { getBillDetail, getBills } from '@/lib/repo';
import { BillListItem, BillState } from '@/lib/types';
import { fmt } from '@/lib/utils';

interface RollForwardModalProps {
  open: boolean;
  currentBill?: BillState;
  onClose: () => void;
  onSelectBill: (source: BillState, sourceLabel: string) => void;
}

export default function RollForwardModal({
  open,
  currentBill,
  onClose,
  onSelectBill,
}: RollForwardModalProps) {
  const [bills, setBills] = useState<BillListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError('');
    setQuery('');

    getBills()
      .then((res) => {
        if (!active) return;
        setBills(res.bills.slice().sort(compareBillsByDateDesc));
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดรายการบิลได้');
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
      if (event.key === 'Escape' && !selectingId) {
        onClose();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, onClose, selectingId]);

  const filteredBills = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return bills;
    return bills.filter((item) => {
      const haystack = `${item.name} ${item.owner_name || ''} ${item.event_date || ''}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [bills, query]);

  const hasCurrentBillData = Boolean(
    currentBill && (currentBill.people.length > 0 || currentBill.items.length > 0)
  );

  if (!open) return null;

  const handlePickItem = async (item: BillListItem) => {
    setError('');
    if (item.data && (item.data.people?.length || item.data.items?.length)) {
      onSelectBill(
        {
          ...item.data,
          name: item.name || item.data.name || '',
          ownerName: item.owner_name || item.data.ownerName || '',
          promptPayNumber: item.promptpay_number || item.data.promptPayNumber || '',
        },
        item.name
      );
      return;
    }

    setSelectingId(item.id);
    try {
      const detail = await getBillDetail(item.id);
      onSelectBill(detail.bill, item.name || detail.bill.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลบิลที่เลือกได้');
    } finally {
      setSelectingId(null);
    }
  };

  return (
    <div
      className="modal-backdrop notif-modal-backdrop no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="roll-forward-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget && !selectingId) onClose();
      }}
    >
      <div className="card modal-card roll-forward-modal" onClick={(e) => e.stopPropagation()}>
        <div className="notif-modal-head">
          <div className="notif-modal-title-wrap">
            <span className="notif-modal-icon" aria-hidden="true">
              <RefreshCw size={16} />
            </span>
            <div>
              <h3 id="roll-forward-modal-title">Roll Forward — เลือกบิลต้นแบบ</h3>
              <p className="muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>
                นำรายชื่อ รายการอาหาร และการตั้งค่ามากรอกอัตโนมัติ พร้อมรีเซ็ตสถานะจ่ายเป็นยังไม่จ่าย
              </p>
            </div>
          </div>
          <button
            type="button"
            className="notif-close-btn"
            disabled={Boolean(selectingId)}
            onClick={onClose}
            aria-label="ปิดหน้าต่างเลือกบิล"
          >
            <X size={16} />
          </button>
        </div>

        <div className="roll-search-wrap">
          <Search size={15} className="roll-search-icon" aria-hidden="true" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ค้นหาชื่อบิล เจ้าของบิล หรือวันที่..."
            aria-label="ค้นหาบิลต้นแบบ"
          />
        </div>

        {error && <p className="message error">{error}</p>}

        {hasCurrentBillData && currentBill && (
          <button
            type="button"
            className="roll-bill-row roll-bill-current"
            disabled={Boolean(selectingId)}
            onClick={() => onSelectBill(currentBill, currentBill.name || 'บิลปัจจุบัน')}
          >
            <div className="roll-bill-main">
              <div className="roll-bill-title-row">
                <Copy size={14} />
                <strong>ใช้บิลที่กำลังเปิดอยู่นี้ต่อรอบ</strong>
              </div>
              <span className="muted">
                {currentBill.name || 'บิลปัจจุบัน'} • {currentBill.people.length} คน •{' '}
                {currentBill.items.length} รายการ
              </span>
            </div>
            <span className="roll-pick-cta">เลือกใช้</span>
          </button>
        )}

        <div className="roll-bill-list">
          {loading ? (
            <div className="notif-empty">
              <Loader2 size={18} className="spin-icon" style={{ verticalAlign: 'middle', marginRight: 6 }} />
              กำลังโหลดรายการบิล...
            </div>
          ) : filteredBills.length === 0 ? (
            <div className="notif-empty">
              {bills.length === 0 ? 'ยังไม่มีบิลเดิมในระบบให้เลือก' : 'ไม่พบบิลที่ตรงกับคำค้นหา'}
            </div>
          ) : (
            filteredBills.map((item) => {
              const peopleCount = item.data?.people?.length ?? 0;
              const itemCount = item.data?.items?.length ?? 0;
              const grandTotal = item.data ? calculateBill(item.data).summary.grandTotal : null;
              const isBusy = selectingId === item.id;

              return (
                <button
                  key={item.id}
                  type="button"
                  className="roll-bill-row"
                  disabled={Boolean(selectingId)}
                  onClick={() => handlePickItem(item)}
                >
                  <div className="roll-bill-main">
                    <div className="roll-bill-title-row">
                      <strong>{item.name}</strong>
                      {!item.is_collection_open && (
                        <span className="status-chip chip-closed-mini">ปิดรับยอด</span>
                      )}
                    </div>
                    <div className="roll-bill-meta">
                      <span>
                        <Calendar size={12} /> {item.event_date || '-'}
                      </span>
                      <span>เจ้าของ: {item.owner_name || '-'}</span>
                      {peopleCount > 0 && (
                        <span>
                          <Users size={12} /> {peopleCount} คน • {itemCount} รายการ
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="roll-bill-side">
                    {grandTotal !== null && grandTotal > 0 && (
                      <strong className="roll-bill-amount">{fmt(grandTotal)}</strong>
                    )}
                    <span className="roll-pick-cta">{isBusy ? 'กำลังโหลด...' : 'นำเข้า'}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
