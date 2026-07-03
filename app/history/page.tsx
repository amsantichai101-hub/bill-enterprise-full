'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getBills } from '@/lib/repo';

const statusLabels: Record<string, string> = {
  draft: 'ร่าง / กำลังทำ',
  calculated: 'คิดเงินแล้ว',
  sent: 'ส่งบิลแล้ว',
  pending: 'รอเก็บเงิน',
  paid: 'เก็บเงินเรียบร้อยแล้ว',
};

export default function HistoryPage() {
  const [items, setItems] = useState<any[]>([]);
  const [error, setError] = useState('');

  useEffect(() => {
    getBills().then(({ data, error }) => {
      if (error) setError(error.message);
      setItems(data || []);
    });
  }, []);

  // ฟังก์ชันสำหรับลบรายการ
  const handleDelete = async (id: string, name: string) => {
    const isConfirm = window.confirm(`คุณต้องการลบรายการ "${name}" ใช่หรือไม่?`);
    if (isConfirm) {
      try {
        // TODO: นำโค้ดลบข้อมูล Database ของคุณมาใส่ตรงนี้ 
        // เช่น await supabase.from('bills').delete().eq('id', id);

        // อัปเดต UI ทันทีโดยไม่ต้องโหลดหน้าใหม่
        setItems((prevItems) => prevItems.filter((item) => item.id !== id));
      } catch (err) {
        console.error('Delete failed:', err);
        alert('เกิดข้อผิดพลาด ไม่สามารถลบรายการได้');
      }
    }
  };

  return (
    <main className="page-shell bill-ui">
      <div className="page-wrap">
        <section className="hero card">
          <div className="hero-content">
            <div className="eyebrow">History</div>
            <h1>ประวัติรายการย้อนหลัง</h1>
            <p>
              แสดงรายการข้อมูลที่บันทึกไว้
              และสามารถเลือกดูรายละเอียดของแต่ละรายการได้
            </p>
          </div>

          <div className="actions-row">
            <Link className="btn secondary" href="/bill/create">
              <span>สร้างรายการใหม่</span>
            </Link>
            <Link className="btn secondary" href="/report">
              <span style={{ color: '#2563eb' }}>📊 สรุปรายคน</span>
            </Link>
            <Link className="btn secondary" href="/combine">
              <span style={{ color: '#059669' }}>💰 รวมบิลเก็บเงิน</span>
            </Link>
          </div>
        </section>

        {error ? <p className="message">{error}</p> : null}

        <section className="list">
          {items.length === 0 && (
            <div className="empty-state card">
              <h4>ยังไม่มีรายการ</h4>
              <p>เริ่มต้นสร้างรายการเพื่อใช้งานระบบ</p>
              <Link className="btn primary" href="/bill/create">
                <span>สร้างรายการแรก</span>
              </Link>
            </div>
          )}

          {items.map((item) => {
            // อ่านค่าจากคอลัมน์ใหม่ที่เราพึ่งสร้าง หรือ Fallback จาก JSON Data
            const status = item.status || item.data?.status || 'draft';
            const owner = item.owner_name || item.data?.ownerName || '-';
            const itemName = item.name || 'ไม่ระบุชื่อรายการ';
            
            // เช็คสถานะว่าเก็บเงินเรียบร้อยหรือยัง
            const isCompleted = status === 'paid';

            return (
              <div 
                className="list-card card" 
                key={item.id}
                style={{ 
                  position: 'relative',
                  // ไฮไลท์การ์ดสีเขียวถ้าสถานะเรียบร้อยแล้ว
                  ...(isCompleted ? { border: '2px solid #22c55e', backgroundColor: '#f0fdf4' } : {}) 
                }}
              >
                {/* ปุ่มลบ (ไอคอนถังขยะ) */}
                <button
                  onClick={() => handleDelete(item.id, itemName)}
                  style={{
                    position: 'absolute',
                    top: '16px',
                    right: '16px',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: '#ef4444',
                    padding: '4px',
                    zIndex: 10
                  }}
                  title="ลบรายการ"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 6h18"></path>
                    <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path>
                    <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path>
                  </svg>
                </button>

                {/* ส่วนข้อมูลบิลจัด Layout แบบ Flex เพื่อวางไอคอนติ๊กถูกด้านขวา */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div className="list-info" style={{ flex: 1, paddingRight: '16px' }}>
                    <h4>{itemName}</h4>
                    <p className="muted">วันที่รายการ: {item.event_date || '-'}</p>
                    <p className="muted">
                      เจ้าของบิล: {owner} • สถานะ:{' '}
                      <strong style={isCompleted ? { color: '#16a34a' } : {}}>
                        {statusLabels[status] || status}
                      </strong>
                    </p>
                    <p className="muted">
                      บันทึกเมื่อ: {new Date(item.created_at).toLocaleString('th-TH')}
                    </p>
                  </div>

                  {/* ไอคอนติ๊กถูกใหญ่ ๆ (แสดงเฉพาะสถานะ paid) */}
                  {isCompleted && (
                    <div style={{ flexShrink: 0, paddingRight: '24px' }}>
                      <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#22c55e" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                        <polyline points="22 4 12 14.01 9 11.01"></polyline>
                      </svg>
                    </div>
                  )}
                </div>

                <div style={{ marginTop: '16px' }}>
                  <Link className="btn primary" href={`/bill/${item.id}`}>
                    <span>ดูรายละเอียด</span>
                  </Link>
                </div>
              </div>
            );
          })}
        </section>
      </div>
    </main>
  );
}