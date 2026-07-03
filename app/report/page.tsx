'use client';

import Link from 'next/link';
import { useEffect, useState, useMemo } from 'react';
import { getBills } from '@/lib/repo';
import { calculateBill } from '@/lib/calc';
import { BillState } from '@/lib/types';

export default function ReportPage() {
  const [bills, setBills] = useState<any[]>([]);
  const [error, setError] = useState('');
  
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [selectedMember, setSelectedMember] = useState('all');

  useEffect(() => {
    getBills().then(({ data, error }) => {
      if (error) setError(error.message);
      setBills(data || []);
    });
  }, []);

  // 1. ดึงข้อมูลสมาชิกและยอดเงินจากทุกบิล โดยใช้ calculateBill ให้ยอดเป๊ะ 100%
  const allMemberItems = useMemo(() => {
    const items: any[] = [];
    
    bills.forEach(bill => {
      const state: BillState = bill.data;
      if (!state || !state.people) return;

      const billDate = new Date(bill.event_date || bill.created_at);
      
      // ให้ระบบคำนวณยอดใหม่เพื่อให้ได้ตัวเลขที่อัปเดตล่าสุด
      const result = calculateBill(state);

      result.rows.forEach(row => {
        // หาข้อมูลคนนี้ใน state เพื่อดึงสถานะ isPaid
        const person = state.people.find(p => p.id === row.personId);
        
        // เก็บเฉพาะคนที่มียอดต้องจ่าย > 0
        if (person && row.total > 0) {
          items.push({
            billId: bill.id,
            billName: bill.name || state.name || 'ไม่ระบุชื่อบิล',
            date: billDate,
            dateString: bill.event_date || new Date(bill.created_at).toLocaleDateString('th-TH'),
            memberName: row.name,
            amount: row.total,
            isPaid: person.isPaid || false
          });
        }
      });
    });
    
    // เรียงตามวันที่ล่าสุดขึ้นก่อน
    return items.sort((a, b) => b.date.getTime() - a.date.getTime());
  }, [bills]);

  // 2. ดึงรายชื่อคนทั้งหมดแบบไม่ซ้ำ
  const uniqueMembers = useMemo(() => {
    const names = allMemberItems.map(item => item.memberName);
    return Array.from(new Set(names)).sort();
  }, [allMemberItems]);

  // 3. กรองข้อมูลตามเงื่อนไข (วันที่, ชื่อคน)
  const filteredItems = useMemo(() => {
    return allMemberItems.filter(item => {
      const start = startDate ? new Date(startDate) : null;
      const end = endDate ? new Date(endDate) : null;
      
      const matchStart = start ? item.date >= start : true;
      const matchEnd = end ? item.date <= end : true;
      const matchMember = selectedMember === 'all' ? true : item.memberName === selectedMember;

      return matchStart && matchEnd && matchMember;
    });
  }, [allMemberItems, startDate, endDate, selectedMember]);

  // 4. สรุปยอดเงิน
  const summary = useMemo(() => {
    return filteredItems.reduce((acc, item) => {
      acc.total += item.amount;
      if (item.isPaid) acc.paid += item.amount;
      else acc.pending += item.amount;
      return acc;
    }, { total: 0, paid: 0, pending: 0 });
  }, [filteredItems]);

  return (
    <main className="page-shell bill-ui">
      <div className="page-wrap">
        <section className="hero card">
          <div className="hero-content">
            <div className="eyebrow">Member Report</div>
            <h1>สรุปยอดรายบุคคล</h1>
            <p>เรียกดูประวัติค่าใช้จ่ายและสถานะการโอนเงินของแต่ละคนในบิล</p>
          </div>
          <div className="actions-row">
            <Link className="btn secondary" href="/history">
              <span>กลับหน้าประวัติ</span>
            </Link>
          </div>
        </section>

        {error && <p className="message">{error}</p>}

        {/* ตัวกรอง */}
        <section className="card block">
          <div className="section-title-row">
            <h3>ตัวกรองข้อมูล</h3>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px' }}>
            <label>
              <span className="muted" style={{ display: 'block', marginBottom: '4px' }}>ตั้งแต่วันที่</span>
              <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} style={{ width: '100%', padding: '8px', border: '1px solid #ccc', borderRadius: '8px' }} />
            </label>
            <label>
              <span className="muted" style={{ display: 'block', marginBottom: '4px' }}>ถึงวันที่</span>
              <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} style={{ width: '100%', padding: '8px', border: '1px solid #ccc', borderRadius: '8px' }} />
            </label>
            <label>
              <span className="muted" style={{ display: 'block', marginBottom: '4px' }}>เลือกบุคคล</span>
              <select value={selectedMember} onChange={(e) => setSelectedMember(e.target.value)} style={{ width: '100%', padding: '8px', border: '1px solid #ccc', borderRadius: '8px', backgroundColor: '#fff' }}>
                <option value="all">ดูทุกคนทั้งหมด</option>
                {uniqueMembers.map(name => (
                  <option key={name as string} value={name as string}>{name as string}</option>
                ))}
              </select>
            </label>
          </div>
        </section>

        {/* สรุปยอด Dashboard */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '16px', marginBottom: '24px' }}>
          <div className="card" style={{ padding: '24px', textAlign: 'center', backgroundColor: '#f8fafc' }}>
            <p className="muted" style={{ margin: 0, fontSize: '14px' }}>ยอดใช้จ่ายรวมที่เลือก</p>
            <h2 style={{ margin: '8px 0 0', color: '#0f172a' }}>฿{summary.total.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</h2>
          </div>
          <div className="card" style={{ padding: '24px', textAlign: 'center', backgroundColor: '#fef2f2', border: '1px solid #fee2e2' }}>
            <p className="muted" style={{ margin: 0, fontSize: '14px', color: '#991b1b' }}>ค้างชำระ (Pending)</p>
            <h2 style={{ margin: '8px 0 0', color: '#ef4444' }}>฿{summary.pending.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</h2>
          </div>
          <div className="card" style={{ padding: '24px', textAlign: 'center', backgroundColor: '#f0fdf4', border: '1px solid #dcfce7' }}>
            <p className="muted" style={{ margin: 0, fontSize: '14px', color: '#166534' }}>จ่ายแล้ว (Paid)</p>
            <h2 style={{ margin: '8px 0 0', color: '#22c55e' }}>฿{summary.paid.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}</h2>
          </div>
        </div>

        {/* รายการบิล */}
        <section className="list">
          {filteredItems.length === 0 ? (
            <div className="empty-state card">
              <h4>ไม่พบข้อมูล</h4>
              <p>ลองปรับตัวกรองวันที่หรือเลือกบุคคลใหม่</p>
            </div>
          ) : (
            filteredItems.map((item, idx) => (
              <div className="list-card card" key={`${item.billId}-${idx}`} style={{ opacity: item.isPaid ? 0.7 : 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <div className="list-info" style={{ flex: 1 }}>
                  <h4 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {item.billName}
                    {item.isPaid && <span style={{ fontSize: '12px', color: '#16a34a', backgroundColor: '#dcfce7', padding: '2px 8px', borderRadius: '12px' }}>✔ จ่ายแล้ว</span>}
                  </h4>
                  <p className="muted" style={{ marginTop: '4px' }}>วันที่: {item.dateString} • สมาชิก: <strong>{item.memberName}</strong></p>
                </div>
                <div style={{ textAlign: 'right', paddingLeft: '16px' }}>
                  <h3 style={{ margin: 0, color: item.isPaid ? '#64748b' : '#ef4444' }}>
                    ฿{item.amount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                  </h3>
                  <Link href={`/bill/${item.billId}`} style={{ display: 'inline-block', marginTop: '8px', fontSize: '14px', color: '#2563eb', textDecoration: 'underline' }}>
                    ดูบิลเต็ม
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