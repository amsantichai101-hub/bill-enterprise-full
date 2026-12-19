'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import { BellRing, CheckCircle2, EyeOff, QrCode } from 'lucide-react';
import { compareBillsByDateDesc, isBillCollectionOpen } from '@/lib/bill-helpers';
import { calculateBill } from '@/lib/calc';
import { buildLocalQrProxyPath } from '@/lib/promptpay';
import { normalizeMemberName } from '@/lib/rbac';
import { getMyMemberProfile, notifyBillMembers } from '@/lib/repo';
import { BillListItem, Session } from '@/lib/types';

interface PendingDebtItem {
  key: string;
  billId: string;
  billName: string;
  dateString: string;
  memberName: string;
  amount: number;
  promptPayNumber?: string | null;
}

export default function CombineClient({
  initialBills,
  session,
  initialError = '',
}: {
  initialBills: BillListItem[];
  session: Session;
  initialError?: string;
}) {
  const isAdmin = session.role === 'admin';

  // Strictly keep ONLY bills where the current user is the owner (or all for admin), sorted newest date first
  const ownedBills = useMemo(() => {
    const base = isAdmin
      ? initialBills
      : initialBills.filter((bill) => bill.access.relation === 'owner');
    return base.slice().sort(compareBillsByDateDesc);
  }, [initialBills, isAdmin]);

  const defaultPromptPay = useMemo(() => {
    return ownedBills.find((b) => b.promptpay_number)?.promptpay_number || '';
  }, [ownedBills]);

  const [selectedMember, setSelectedMember] = useState('');
  const [promptPayNo, setPromptPayNo] = useState(defaultPromptPay);

  useEffect(() => {
    if (session.role !== 'member') return;
    getMyMemberProfile()
      .then((profile) => {
        if (profile.promptPayNumber) {
          setPromptPayNo((prev) => prev || profile.promptPayNumber || '');
        }
      })
      .catch(() => undefined);
  }, [session.role]);
  const [selectedItemKeys, setSelectedItemKeys] = useState<string[]>([]);
  const [sendingFollowUp, setSendingFollowUp] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState(initialError);

  const closedOwnedCount = useMemo(
    () => ownedBills.filter((bill) => !bill.is_collection_open || !isBillCollectionOpen(bill.data)).length,
    [ownedBills]
  );

  const allPendingItems = useMemo(() => {
    const items: PendingDebtItem[] = [];

    for (const bill of ownedBills) {
      const state = bill.data;
      if (!state || !state.people) continue;
      if (!bill.is_collection_open || !isBillCollectionOpen(state)) continue;

      const ownerNorm = normalizeMemberName(bill.owner_name || state.ownerName);
      const result = calculateBill(state);

      for (const row of result.rows) {
        const person = state.people.find((p) => p.id === row.personId);
        if (!person || person.isPaid || row.total <= 0) continue;

        // Exclude the owner themselves — only show people who owe YOU
        const rowNorm = normalizeMemberName(row.name);
        if (!isAdmin && rowNorm === session.normalizedName) continue;
        if (ownerNorm && rowNorm === ownerNorm) continue;

        items.push({
          key: `${bill.id}-${row.personId}`,
          billId: bill.id,
          billName: bill.name || state.name || 'ไม่ระบุชื่อ',
          dateString: bill.event_date || '-',
          memberName: row.name,
          amount: row.total,
          promptPayNumber: bill.promptpay_number || state.promptPayNumber,
        });
      }
    }

    return items;
  }, [ownedBills, isAdmin, session]);

  const debtorSummaries = useMemo(() => {
    const map = new Map<string, { name: string; total: number; billCount: number }>();
    for (const item of allPendingItems) {
      const prev = map.get(item.memberName) ?? { name: item.memberName, total: 0, billCount: 0 };
      prev.total += item.amount;
      prev.billCount += 1;
      map.set(item.memberName, prev);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [allPendingItems]);

  const totalReceivable = useMemo(
    () => debtorSummaries.reduce((sum, d) => sum + d.total, 0),
    [debtorSummaries]
  );

  useEffect(() => {
    if (!selectedMember && debtorSummaries.length > 0) {
      setSelectedMember(debtorSummaries[0].name);
    }
  }, [debtorSummaries, selectedMember]);

  const memberPendingItems = useMemo(() => {
    return allPendingItems.filter((i) => i.memberName === selectedMember);
  }, [allPendingItems, selectedMember]);

  useEffect(() => {
    setSelectedItemKeys(memberPendingItems.map((i) => i.key));
  }, [memberPendingItems]);

  const handleToggle = (key: string) => {
    setSelectedItemKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const selectedItems = useMemo(
    () => memberPendingItems.filter((item) => selectedItemKeys.includes(item.key)),
    [memberPendingItems, selectedItemKeys]
  );

  const totalAmount = useMemo(
    () => selectedItems.reduce((sum, item) => sum + item.amount, 0),
    [selectedItems]
  );

  const combinedQrUrl = useMemo(() => {
    if (!promptPayNo || totalAmount <= 0) return null;
    return buildLocalQrProxyPath(promptPayNo, totalAmount);
  }, [promptPayNo, totalAmount]);

  const handleFollowUpDebtor = async () => {
    if (!selectedMember || selectedItems.length === 0) return;
    setSendingFollowUp(true);
    setStatusMsg('');
    setErrorMsg('');
    try {
      const uniqueBillIds = Array.from(new Set(selectedItems.map((i) => i.billId)));
      let pushTotal = 0;
      for (const billId of uniqueBillIds) {
        const res = await notifyBillMembers(billId, 'follow_up', [selectedMember]);
        pushTotal += res.pushSentCount;
      }
      setStatusMsg(
        `ส่ง Follow-up ทวงยอดค้างให้ ${selectedMember} (${uniqueBillIds.length} บิล) เรียบร้อยแล้ว • Push สำเร็จ ${pushTotal} เครื่อง`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'ไม่สามารถส่ง Follow-up ได้');
    } finally {
      setSendingFollowUp(false);
    }
  };

  return (
    <main className="page-shell bill-ui">
      <div className="page-wrap">
        <section className="hero card">
          <div className="hero-content">
            <div className="eyebrow">Receivables • เก็บเงินคืน</div>
            <h1>รวมบิลเรียกเก็บ</h1>
            <p>
              {isAdmin
                ? 'แสดงรายชื่อคนที่ยังค้างจ่ายทั้งหมด พร้อมสร้าง QR รวบยอดและส่ง Follow-up'
                : `แสดงเฉพาะคนที่ยังค้างจ่ายบิลที่ ${session.displayName} เป็นเจ้าของเท่านั้น`}
            </p>
          </div>
          <div className="actions-row">
            <Link className="btn secondary" href="/report">
              <span>บิลรวมของฉัน</span>
            </Link>
            <Link className="btn primary" href="/bill/create">
              <span>สร้างบิลใหม่</span>
            </Link>
          </div>
        </section>

        {statusMsg && <p className="message success">{statusMsg}</p>}
        {errorMsg && <p className="message error">{errorMsg}</p>}
        {closedOwnedCount > 0 && (
          <div className="collection-paused-banner" role="status">
            <EyeOff size={17} />
            <span>
              ซ่อนบิลที่ปิดรับยอดชั่วคราวไว้ <strong>{closedOwnedCount} บิล</strong> (ไม่รวมในรายการค้างจ่าย) •{' '}
              <Link href="/history" className="link-inline">
                เปิดรับยอดได้ที่หน้าประวัติบิล
              </Link>
            </span>
          </div>
        )}

        <div className="kpi-grid">
          <div className="card kpi-card kpi-pending">
            <p>ยอดรอเรียกเก็บรวม</p>
            <h2>
              ฿{totalReceivable.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
            </h2>
          </div>
          <div className="card kpi-card">
            <p className="muted">จำนวนคนที่ค้างบิลคุณ</p>
            <h2>{debtorSummaries.length} คน</h2>
          </div>
          <div className="card kpi-card">
            <p className="muted">จำนวนรายการบิลค้าง</p>
            <h2>{allPendingItems.length} รายการ</h2>
          </div>
        </div>

        {debtorSummaries.length === 0 ? (
          <section className="empty-state card">
            <CheckCircle2 size={44} style={{ color: '#10b981', margin: '0 auto 10px' }} />
            <h4>ไม่มีใครค้างบิลของคุณแล้ว</h4>
            <p>ทุกคนที่เข้าร่วมบิลที่คุณเป็นเจ้าของชำระเรียบร้อยหมดแล้ว หรือคุณยังไม่ได้สร้างบิลใหม่</p>
          </section>
        ) : (
          <>
            <section className="card block">
              <div className="section-title-row">
                <h3>1. เลือกรายชื่อคนที่ค้างบิลคุณ</h3>
              </div>
              <div className="debtor-chip-grid">
                {debtorSummaries.map((debtor) => (
                  <button
                    key={debtor.name}
                    type="button"
                    className={`debtor-card ${selectedMember === debtor.name ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedMember(debtor.name);
                      setStatusMsg('');
                    }}
                  >
                    <strong>{debtor.name}</strong>
                    <span className="debtor-amount">
                      ฿{debtor.total.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                    </span>
                    <span className="muted" style={{ fontSize: 12 }}>
                      ค้าง {debtor.billCount} บิล
                    </span>
                  </button>
                ))}
              </div>
            </section>

            {selectedMember && (
              <div className="combine-grid">
                <section className="card block">
                  <div className="section-title-row">
                    <h3>2. บิลที่ {selectedMember} ค้างคุณ</h3>
                    <button
                      type="button"
                      className="btn accent btn-sm"
                      disabled={sendingFollowUp || selectedItems.length === 0}
                      onClick={handleFollowUpDebtor}
                    >
                      <BellRing size={15} />
                      <span>{sendingFollowUp ? 'กำลังส่ง...' : `Follow-up ${selectedMember}`}</span>
                    </button>
                  </div>

                  <div className="bill-picker-list" style={{ maxHeight: 'none', border: 'none', padding: 0 }}>
                    {memberPendingItems.map((item) => {
                      const isSelected = selectedItemKeys.includes(item.key);
                      return (
                        <label
                          key={item.key}
                          className={`bill-picker-item ${isSelected ? 'selected' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => handleToggle(item.key)}
                          />
                          <div style={{ flex: 1 }}>
                            <strong>{item.billName}</strong>
                            <div className="muted" style={{ fontSize: 13 }}>
                              วันที่: {item.dateString}
                            </div>
                          </div>
                          <strong className="text-danger">
                            ฿{item.amount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                          </strong>
                        </label>
                      );
                    })}
                  </div>
                </section>

                <section className="card block">
                  <h3>3. QR รวบยอดเรียกเก็บ</h3>
                  <label className="auth-field" style={{ marginBottom: 16 }}>
                    <span>เบอร์พร้อมเพย์รับเงินของคุณ (10 หรือ 13 หลัก)</span>
                    <input
                      type="text"
                      value={promptPayNo}
                      onChange={(e) => setPromptPayNo(e.target.value)}
                      placeholder="เช่น 0812345678"
                    />
                  </label>

                  <div className="kpi-card" style={{ marginBottom: 20 }}>
                    <p className="muted">ยอดรวมเรียกเก็บจาก {selectedMember}</p>
                    <h2 style={{ color: '#2563eb' }}>
                      ฿{totalAmount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                    </h2>
                  </div>

                  <div className="qr-center-box">
                    {combinedQrUrl ? (
                      <>
                        <div className="qr-frame-glow">
                          <img src={combinedQrUrl} alt="PromptPay QR Code" width={220} height={220} />
                        </div>
                        <p className="muted" style={{ textAlign: 'center', marginTop: 12 }}>
                          <QrCode size={14} style={{ display: 'inline', marginRight: 5 }} />
                          ส่งรูปนี้ให้ <strong>{selectedMember}</strong> สแกนจ่ายรวบยอดได้ทันที
                        </p>
                      </>
                    ) : (
                      <p className="muted" style={{ textAlign: 'center', padding: '24px 0' }}>
                        เลือกบิลและระบุเลขพร้อมเพย์ที่ถูกต้องเพื่อสร้าง QR Code
                      </p>
                    )}
                  </div>
                </section>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
