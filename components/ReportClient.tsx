'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { CheckCircle2, Clock, EyeOff, QrCode } from 'lucide-react';
import { isBillCollectionOpen } from '@/lib/bill-helpers';
import { calculateBill } from '@/lib/calc';
import { normalizeMemberName } from '@/lib/rbac';
import { BillListItem, Session } from '@/lib/types';

interface MemberReportItem {
  billId: string;
  billName: string;
  ownerName: string;
  date: Date;
  dateString: string;
  memberName: string;
  amount: number;
  isPaid: boolean;
  canEdit: boolean;
}

export default function ReportClient({
  initialBills,
  session,
  initialError = '',
}: {
  initialBills: BillListItem[];
  session: Session;
  initialError?: string;
}) {
  const isAdmin = session.role === 'admin';
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'paid'>('all');
  const [selectedMember, setSelectedMember] = useState('all');

  const closedBillsCount = useMemo(
    () => initialBills.filter((bill) => !bill.is_collection_open || !isBillCollectionOpen(bill.data)).length,
    [initialBills]
  );

  const allMemberItems = useMemo(() => {
    const items: MemberReportItem[] = [];

    for (const bill of initialBills) {
      const state = bill.data;
      if (!state || !state.people) continue;
      if (!bill.is_collection_open || !isBillCollectionOpen(state)) continue;

      const billDate = new Date(bill.event_date || bill.created_at);
      const result = calculateBill(state);

      for (const row of result.rows) {
        const person = state.people.find((p) => p.id === row.personId);
        if (!person || row.total <= 0) continue;

        // Non-admin strictly sees ONLY their own combined bills
        if (!isAdmin && normalizeMemberName(row.name) !== session.normalizedName) {
          continue;
        }

        items.push({
          billId: bill.id,
          billName: bill.name || state.name || 'ไม่ระบุชื่อบิล',
          ownerName: bill.owner_name || state.ownerName || '-',
          date: billDate,
          dateString: bill.event_date || new Date(bill.created_at).toLocaleDateString('th-TH'),
          memberName: row.name,
          amount: row.total,
          isPaid: Boolean(person.isPaid),
          canEdit: bill.access.canEdit,
        });
      }
    }

    return items.sort((a, b) => b.date.getTime() - a.date.getTime());
  }, [initialBills, session, isAdmin]);

  const uniqueMembers = useMemo(() => {
    if (!isAdmin) return [];
    return Array.from(new Set(allMemberItems.map((item) => item.memberName))).sort((a, b) =>
      a.localeCompare(b, 'th')
    );
  }, [allMemberItems, isAdmin]);

  const filteredItems = useMemo(() => {
    const start = startDate ? new Date(startDate) : null;
    const end = endDate ? new Date(`${endDate}T23:59:59`) : null;

    return allMemberItems.filter((item) => {
      if (start && item.date < start) return false;
      if (end && item.date > end) return false;
      if (statusFilter === 'pending' && item.isPaid) return false;
      if (statusFilter === 'paid' && !item.isPaid) return false;
      if (isAdmin && selectedMember !== 'all' && item.memberName !== selectedMember) return false;
      return true;
    });
  }, [allMemberItems, startDate, endDate, statusFilter, isAdmin, selectedMember]);

  const summary = useMemo(() => {
    return filteredItems.reduce(
      (acc, item) => {
        acc.total += item.amount;
        if (item.isPaid) acc.paid += item.amount;
        else acc.pending += item.amount;
        return acc;
      },
      { total: 0, paid: 0, pending: 0 }
    );
  }, [filteredItems]);

  return (
    <main className="page-shell bill-ui">
      <div className="page-wrap">
        <section className="hero card">
          <div className="hero-content">
            <div className="eyebrow">My Combined Bills</div>
            <h1>{isAdmin ? 'สรุปบิลรวมรายคน (แอดมิน)' : `บิลรวมของ ${session.displayName}`}</h1>
            <p>
              {isAdmin
                ? 'ภาพรวมยอดใช้จ่ายและสถานะการชำระของทุกคนในระบบ'
                : 'แสดงเฉพาะยอดบิลส่วนตัวของคุณเท่านั้น เพื่อความเป็นส่วนตัวและเช็กยอดค้างได้ไว'}
            </p>
          </div>
          <div className="actions-row">
            <Link className="btn secondary" href="/history">
              <span>ประวัติบิล</span>
            </Link>
            <Link className="btn primary" href="/combine">
              <span>รวมบิลเรียกเก็บ</span>
            </Link>
          </div>
        </section>

        {initialError && <p className="message error">{initialError}</p>}
        {closedBillsCount > 0 && (
          <div className="collection-paused-banner" role="status">
            <EyeOff size={17} />
            <span>
              มีบิลที่ปิดรับยอดชั่วคราวอยู่ <strong>{closedBillsCount} บิล</strong> (ยังไม่แสดงหรือรวมยอดในรายการค้างชำระ)
            </span>
          </div>
        )}

        <div className="kpi-grid">
          <div className="card kpi-card">
            <p className="muted">ยอดรวมทั้งหมด</p>
            <h2>
              ฿{summary.total.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
            </h2>
          </div>
          <div className="card kpi-card kpi-pending">
            <p>ค้างชำระ (รอโอน)</p>
            <h2>
              ฿{summary.pending.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
            </h2>
          </div>
          <div className="card kpi-card kpi-paid">
            <p>จ่ายเรียบร้อยแล้ว</p>
            <h2>
              ฿{summary.paid.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
            </h2>
          </div>
        </div>

        <section className="card block">
          <div className="section-title-row">
            <h3>ตัวกรอง</h3>
          </div>
          <div className="filter-grid">
            <label>
              <span className="muted">ตั้งแต่วันที่</span>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            </label>
            <label>
              <span className="muted">ถึงวันที่</span>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
            <label>
              <span className="muted">สถานะการจ่าย</span>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'all' | 'pending' | 'paid')}
              >
                <option value="all">ทั้งหมด</option>
                <option value="pending">ยังไม่จ่าย</option>
                <option value="paid">จ่ายแล้ว</option>
              </select>
            </label>
            {isAdmin && (
              <label>
                <span className="muted">เลือกบุคคล (แอดมิน)</span>
                <select value={selectedMember} onChange={(e) => setSelectedMember(e.target.value)}>
                  <option value="all">ดูทุกคนทั้งหมด</option>
                  {uniqueMembers.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        </section>

        <section className="list">
          {filteredItems.length === 0 ? (
            <div className="empty-state card">
              <h4>ไม่พบรายการบิลในช่วงที่เลือก</h4>
              <p>เมื่อมีชื่อคุณในบิล ระบบจะรวมยอดมาแสดงในหน้านี้อัตโนมัติ</p>
            </div>
          ) : (
            filteredItems.map((item, idx) => (
              <div
                className={`list-card card report-row ${item.isPaid ? 'report-row-paid' : ''}`}
                key={`${item.billId}-${item.memberName}-${idx}`}
              >
                <div className="list-info">
                  <div className="list-title-row">
                    <h4>{item.billName}</h4>
                    {item.isPaid ? (
                      <span className="status-chip chip-paid">
                        <CheckCircle2 size={13} /> จ่ายแล้ว
                      </span>
                    ) : (
                      <span className="status-chip chip-pending">
                        <Clock size={13} /> รอโอน
                      </span>
                    )}
                  </div>
                  <p className="muted">
                    วันที่: {item.dateString} • เจ้าของบิล: <strong>{item.ownerName}</strong>
                    {isAdmin ? ` • สมาชิก: ${item.memberName}` : ''}
                  </p>
                </div>
                <div className="report-row-right">
                  <h3 className={item.isPaid ? 'muted' : 'text-danger'}>
                    ฿{item.amount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                  </h3>
                  <Link
                    href={item.canEdit ? `/bill/${item.billId}` : `/bill/${item.billId}/view`}
                    className={`btn btn-xs ${item.isPaid ? 'secondary' : 'primary'}`}
                  >
                    <QrCode size={13} />
                    <span>{item.isPaid ? 'ดูบิล' : 'สแกนจ่าย & แนบสลิป'}</span>
                  </Link>
                </div>
              </div>
            ))
          )}
        </section>
      </div>
    </main>
  );
}
