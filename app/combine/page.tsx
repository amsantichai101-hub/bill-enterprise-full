'use client';

import Link from 'next/link';
import { useEffect, useState, useMemo } from 'react';
import { getBills } from '@/lib/repo';
import { calculateBill } from '@/lib/calc';
import { BillState } from '@/lib/types';

export default function CombineBillsPage() {
  const [bills, setBills] = useState<any[]>([]);
  const [error, setError] = useState('');
  
  const [selectedMember, setSelectedMember] = useState('');
  const [promptPayNo, setPromptPayNo] = useState('');
  const [selectedItemKeys, setSelectedItemKeys] = useState<string[]>([]);

  useEffect(() => {
    getBills().then(({ data, error }) => {
      if (error) setError(error.message);
      setBills(data || []);
      
      // ดึงเบอร์พร้อมเพย์จากบิลล่าสุด (ถ้ามี) มาเป็นค่าเริ่มต้น
      if (data && data.length > 0) {
        const lastPP = data.find((b: any) => b.promptpay_number)?.promptpay_number;
        if (lastPP) setPromptPayNo(lastPP);
      }
    });
  }, []);

  // 1. ดึงเฉพาะรายการที่ "ยังไม่ได้จ่าย" ของทุกคนออกมากาง
  const allPendingItems = useMemo(() => {
    const items: any[] = [];
    
    bills.forEach(bill => {
      const state: BillState = bill.data;
      if (!state || !state.people) return;

      const result = calculateBill(state);

      result.rows.forEach(row => {
        const person = state.people.find(p => p.id === row.personId);
        
        // เอาเฉพาะคนที่ยังไม่จ่าย (isPaid เป็น false) และมียอด > 0
        if (person && !person.isPaid && row.total > 0) {
          items.push({
            key: `${bill.id}-${row.personId}`, // Key ไม่ซ้ำเพื่อใช้กับ Checkbox
            billId: bill.id,
            billName: bill.name || state.name || 'ไม่ระบุชื่อ',
            dateString: bill.event_date || '-',
            memberName: row.name,
            amount: row.total
          });
        }
      });
    });
    return items;
  }, [bills]);

  // 2. ดึงรายชื่อคนที่มีหนี้ค้างอยู่ (เพื่อโชว์ใน Dropdown)
  const uniqueMembersWithDebt = useMemo(() => {
    return Array.from(new Set(allPendingItems.map(i => i.memberName))).sort();
  }, [allPendingItems]);

  // 3. กรองเฉพาะบิลค้างของคนที่เลือกจาก Dropdown
  const memberPendingItems = useMemo(() => {
    return allPendingItems.filter(i => i.memberName === selectedMember);
  }, [allPendingItems, selectedMember]);

  // 4. เวลาเปลี่ยนชื่อคน ให้ติ๊กเลือกบิลค้างทั้งหมดของคนนั้นเป็น Default อัตโนมัติ
  useEffect(() => {
    setSelectedItemKeys(memberPendingItems.map(i => i.key));
  }, [memberPendingItems]);

  const handleToggle = (key: string) => {
    setSelectedItemKeys(prev => 
      prev.includes(key) ? prev.filter(k => k !== key) : [...prev, key]
    );
  };

  // คำนวณยอดที่ติ๊กเลือก
  const totalAmount = useMemo(() => {
    return memberPendingItems
      .filter(item => selectedItemKeys.includes(item.key))
      .reduce((sum, item) => sum + item.amount, 0);
  }, [memberPendingItems, selectedItemKeys]);

  const combinedQrUrl = promptPayNo && totalAmount > 0 
    ? `https://promptpay.io/${promptPayNo}/${totalAmount}.png` 
    : null;

  return (
    <main className="page-shell bill-ui">
      <div className="page-wrap">
        <section className="hero card">
          <div className="hero-content">
            <div className="eyebrow">Collect Money</div>
            <h1>รวมบิลเรียกเก็บเงิน</h1>
            <p>เลือกชื่อสมาชิก เพื่อดูยอดค้างจ่ายทั้งหมดและสร้าง QR Code ทวงเงินรวบยอด</p>
          </div>
          <div className="actions-row">
            <Link className="btn secondary" href="/history"><span>กลับหน้าประวัติ</span></Link>
          </div>
        </section>

        {error && <p className="message">{error}</p>}

        {/* ส่วนเลือกบุคคล */}
        <section className="card block" style={{ marginBottom: '24px' }}>
          <label style={{ display: 'block', width: '100%' }}>
            <span className="muted" style={{ display: 'block', marginBottom: '8px', fontSize: '16px', fontWeight: 'bold' }}>1. เลือกบุคคลที่ต้องการเรียกเก็บเงิน</span>
            <select 
              value={selectedMember}
              onChange={(e) => setSelectedMember(e.target.value)}
              style={{ width: '100%', padding: '12px', fontSize: '16px', border: '1px solid #ccc', borderRadius: '8px', backgroundColor: '#fff' }}
            >
              <option value="">-- กรุณาเลือกสมาชิก (ที่มีค้างจ่าย) --</option>
              {uniqueMembersWithDebt.map(name => (
                <option key={name as string} value={name as string}>{name as string}</option>
              ))}
            </select>
          </label>
        </section>

        {selectedMember && (
          <div style={{ display: 'flex', gap: '24px', flexWrap: 'wrap', alignItems: 'flex-start' }}>
            
            {/* ฝั่งซ้าย: บิลค้างชำระของคนนี้ */}
            <section style={{ flex: '1 1 60%' }}>
              <div className="card block">
                <h3 style={{ marginBottom: '16px' }}>2. รายการค้างจ่ายของ {selectedMember}</h3>
                
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {memberPendingItems.map(item => {
                    const isSelected = selectedItemKeys.includes(item.key);
                    return (
                      <label 
                        key={item.key} 
                        style={{ 
                          cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '16px', 
                          padding: '16px', borderRadius: '12px', backgroundColor: '#fff',
                          border: isSelected ? '2px solid #2563eb' : '1px solid #e2e8f0',
                          boxShadow: '0 1px 3px rgba(0,0,0,0.05)'
                        }}
                      >
                        <input 
                          type="checkbox" 
                          checked={isSelected}
                          onChange={() => handleToggle(item.key)}
                          style={{ width: '20px', height: '20px', accentColor: '#2563eb' }}
                        />
                        <div style={{ flex: 1 }}>
                          <h4 style={{ margin: 0, color: '#0f172a' }}>{item.billName}</h4>
                          <p className="muted" style={{ margin: '4px 0 0', fontSize: '13px' }}>วันที่: {item.dateString}</p>
                        </div>
                        <div>
                          <h4 style={{ margin: 0, color: '#ef4444' }}>
                            ฿{item.amount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                          </h4>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* ฝั่งขวา: สร้าง QR */}
            <section style={{ flex: '1 1 35%', position: 'sticky', top: '24px' }}>
              <div className="card block">
                <h3 style={{ marginBottom: '16px' }}>3. สรุปยอดและสร้าง QR</h3>
                
                <label style={{ display: 'block', marginBottom: '20px' }}>
                  <span className="muted" style={{ display: 'block', marginBottom: '8px' }}>เบอร์พร้อมเพย์รับเงิน:</span>
                  <input 
                    type="text" 
                    value={promptPayNo}
                    onChange={(e) => setPromptPayNo(e.target.value)}
                    placeholder="เช่น 0812345678"
                    style={{ width: '100%', padding: '12px', borderRadius: '8px', border: '1px solid #ccc', fontSize: '16px' }}
                  />
                </label>

                <div style={{ textAlign: 'center', backgroundColor: '#f8fafc', padding: '20px', borderRadius: '12px', border: '1px solid #e2e8f0' }}>
                  <p className="muted" style={{ margin: 0 }}>ยอดรวมเรียกเก็บ</p>
                  <h1 style={{ color: '#2563eb', margin: '8px 0 0', fontSize: '32px' }}>
                    ฿{totalAmount.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 })}
                  </h1>
                </div>

                <div style={{ marginTop: '24px', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                  {combinedQrUrl ? (
                    <>
                      <div style={{ padding: '12px', background: '#fff', border: '1px solid #e2e8f0', borderRadius: '16px', boxShadow: '0 4px 6px rgba(0,0,0,0.05)' }}>
                        <img src={combinedQrUrl} alt="QR Code" style={{ width: '220px', height: '220px', display: 'block' }} />
                      </div>
                      <p style={{ marginTop: '16px', fontSize: '14px', color: '#64748b', textAlign: 'center' }}>
                        เซฟรูปนี้ส่งให้ <strong>{selectedMember}</strong> สแกนจ่ายได้เลย
                      </p>
                    </>
                  ) : (
                    <div style={{ padding: '40px 20px', textAlign: 'center', color: '#94a3b8' }}>
                      <p>กรุณาติ๊กเลือกบิล และระบุเบอร์พร้อมเพย์<br/>เพื่อสร้าง QR Code</p>
                    </div>
                  )}
                </div>
              </div>
            </section>
          </div>
        )}
      </div>
    </main>
  );
}