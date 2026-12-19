'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  PlusCircle,
  QrCode,
  Search,
  Trash2,
  Wallet,
  WalletCards,
  X,
} from 'lucide-react';
import {
  compareBillsByDateDesc,
  filterBillsBySearchQuery,
  isBillCollectionOpen,
  STATUS_LABELS,
} from '@/lib/bill-helpers';
import { calculateBill } from '@/lib/calc';
import { normalizeMemberName } from '@/lib/rbac';
import { deleteBill, setBillCollectionOpen } from '@/lib/repo';
import { BillListItem, Session } from '@/lib/types';
import { fmt } from '@/lib/utils';

const RELATION_LABELS: Record<BillListItem['access']['relation'], string> = {
  admin: 'แอดมิน',
  owner: 'เจ้าของบิล',
  participant: 'ผู้เข้าร่วม',
  guest: 'บิลที่เลือกดู',
  none: '',
};

export default function HistoryClient({
  initialBills,
  session,
  initialError = '',
}: {
  initialBills: BillListItem[];
  session: Session;
  initialError?: string;
}) {
  const router = useRouter();
  const [items, setItems] = useState<BillListItem[]>(() =>
    initialBills.slice().sort(compareBillsByDateDesc)
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [confirmTarget, setConfirmTarget] = useState<{ id: string; name: string } | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState(initialError);

  useEffect(() => {
    setItems(initialBills.slice().sort(compareBillsByDateDesc));
  }, [initialBills]);

  const filteredItems = useMemo(
    () => filterBillsBySearchQuery(items, searchQuery),
    [items, searchQuery]
  );

  const handleToggleCollection = async (item: BillListItem) => {
    const currentlyOpen = item.is_collection_open && isBillCollectionOpen(item.data);
    const nextOpen = !currentlyOpen;
    setError('');
    setNotice('');
    setTogglingId(item.id);
    try {
      const res = await setBillCollectionOpen(item.id, nextOpen);
      setItems((prev) =>
        prev.map((row) =>
          row.id === item.id
            ? {
                ...row,
                is_collection_open: res.isCollectionOpen,
                data: row.data ? { ...row.data, isCollectionOpen: res.isCollectionOpen } : res.bill,
              }
            : row
        )
      );
      setNotice(
        res.isCollectionOpen
          ? `เปิดรับยอดบิล "${item.name}" แล้ว (แสดงในรายการค้างจ่ายตามปกติ)`
          : `ปิดรับยอดชั่วคราวบิล "${item.name}" แล้ว (ซ่อนจากรายการค้างจ่าย)`
      );
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถเปลี่ยนสถานะการรับยอดได้');
    } finally {
      setTogglingId(null);
    }
  };

  const executeDelete = async () => {
    if (!confirmTarget) return;
    const { id, name } = confirmTarget;
    setError('');
    setNotice('');
    setDeletingId(id);
    try {
      await deleteBill(id);
      setItems((prev) => prev.filter((item) => item.id !== id));
      setConfirmTarget(null);
      setNotice(`ลบบิล "${name}" ออกจากฐานข้อมูลเรียบร้อยแล้ว`);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถลบรายการได้');
      setConfirmTarget(null);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <main className="page-shell bill-ui">
      <div className="page-wrap">
        <section className="hero card">
          <div className="hero-content">
            <div className="eyebrow">We Bill History</div>
            <h1>
              {session.role === 'admin'
                ? 'ประวัติบิลทั้งหมด'
                : `บิลของ ${session.displayName}`}
            </h1>
            <p>
              {session.role === 'admin'
                ? 'แอดมินสามารถดู แก้ไข และลบทุกรายการในระบบได้'
                : 'แสดงเฉพาะบิลที่มีชื่อคุณเป็นผู้จ่ายหรือผู้เข้าร่วม พร้อมยอดส่วนตัวของคุณ'}
            </p>
          </div>

          <div className="actions-row">
            {session.canCreateBill && (
              <Link className="btn primary" href="/bill/create">
                <PlusCircle size={16} />
                <span>สร้างบิลใหม่</span>
              </Link>
            )}
            <Link className="btn secondary" href="/report">
              <Wallet size={16} />
              <span>บิลรวมของฉัน</span>
            </Link>
            <Link className="btn secondary" href="/combine">
              <WalletCards size={16} />
              <span>รวมบิลเรียกเก็บ</span>
            </Link>
          </div>
        </section>

        {notice && <p className="message success">{notice}</p>}
        {error && <p className="message error">{error}</p>}

        {items.length > 0 && (
          <section className="card history-search-card">
            <div className="history-search-bar">
              <Search size={16} className="history-search-icon" aria-hidden="true" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="ค้นหาชื่อบิล ชื่อผู้จ่าย (เจ้าของบิล) รายชื่อคน หรือวันที่..."
                aria-label="ค้นหาบิลในหน้ารายการ"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="history-search-clear"
                  onClick={() => setSearchQuery('')}
                  aria-label="ล้างคำค้นหา"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <div className="history-search-meta">
              <span>
                {searchQuery.trim()
                  ? `พบ ${filteredItems.length} จาก ${items.length} บิล`
                  : `ทั้งหมด ${items.length} บิล • เรียงตามวันที่บิลล่าสุด`}
              </span>
            </div>
          </section>
        )}

        <section className="list">
          {items.length === 0 && (
            <div className="empty-state card">
              <h4>ยังไม่มีรายการบิลของคุณ</h4>
              <p>เริ่มต้นสร้างบิลใหม่แล้วส่งให้เพื่อนได้เลยทันที</p>
              {session.canCreateBill && (
                <Link className="btn primary" href="/bill/create">
                  <PlusCircle size={16} />
                  <span>สร้างบิลแรกของฉัน</span>
                </Link>
              )}
            </div>
          )}

          {items.length > 0 && filteredItems.length === 0 && (
            <div className="empty-state card">
              <h4>ไม่พบบิลที่ตรงกับ &ldquo;{searchQuery.trim()}&rdquo;</h4>
              <p>ลองค้นหาด้วยชื่อบิล ชื่อผู้จ่าย หรือรายชื่อเพื่อนในบิล</p>
              <button
                type="button"
                className="btn secondary"
                onClick={() => setSearchQuery('')}
              >
                แสดงบิลทั้งหมด
              </button>
            </div>
          )}

          {filteredItems.map((item) => {
            const isCompleted = item.status === 'paid';
            const collectionOpen = item.is_collection_open && isBillCollectionOpen(item.data);
            const owner = item.owner_name || '-';

            let myShare: { amount: number; isPaid: boolean } | null = null;
            if (session.role === 'member' && item.data?.people) {
              const calc = calculateBill(item.data);
              const myRow = calc.rows.find(
                (r) => normalizeMemberName(r.name) === session.normalizedName
              );
              const myPerson = item.data.people.find(
                (p) => normalizeMemberName(p.name) === session.normalizedName
              );
              if (myRow && myPerson && myRow.total > 0) {
                myShare = { amount: myRow.total, isPaid: Boolean(myPerson.isPaid) };
              }
            }

            return (
              <div
                className={`list-card card ${isCompleted ? 'list-card-paid' : ''} ${!collectionOpen ? 'list-card-closed' : ''}`}
                key={item.id}
                style={{ position: 'relative' }}
              >
                {item.access.canDelete && (
                  <button
                    type="button"
                    className="delete-icon-btn"
                    onClick={() => setConfirmTarget({ id: item.id, name: item.name })}
                    disabled={deletingId === item.id}
                    title="ลบรายการ"
                    aria-label={`ลบรายการ ${item.name}`}
                  >
                    <Trash2 size={17} />
                  </button>
                )}

                <div className="list-card-body">
                  <div className="list-info">
                    <div className="list-title-row">
                      <h4>{item.name}</h4>
                      <span className={`relation-pill relation-${item.access.relation}`}>
                        {RELATION_LABELS[item.access.relation]}
                      </span>
                      {!collectionOpen && (
                        <span className="status-chip chip-closed-mini">
                          <EyeOff size={11} /> ปิดรับยอด
                        </span>
                      )}
                    </div>
                    <p className="muted">วันที่: {item.event_date || '-'} • เจ้าของบิล: {owner}</p>
                    <p className="muted">
                      สถานะ:{' '}
                      <strong className={isCompleted ? 'text-paid' : ''}>
                        {STATUS_LABELS[item.status] || item.status}
                      </strong>
                      {!collectionOpen ? ' • ซ่อนจากรายการค้างจ่าย' : ''}
                    </p>

                    {myShare && (
                      <div
                        className={`my-share-inline ${
                          myShare.isPaid ? 'paid' : !collectionOpen ? 'paused' : 'unpaid'
                        }`}
                      >
                        <span>ยอดของคุณ: <strong>{fmt(myShare.amount)}</strong></span>
                        <span>
                          • {myShare.isPaid ? 'จ่ายแล้ว' : !collectionOpen ? 'ยังไม่เปิดรับยอด' : 'รอโอน'}
                        </span>
                      </div>
                    )}
                  </div>

                  {isCompleted && (
                    <div className="paid-check-icon">
                      <CheckCircle2 size={36} />
                    </div>
                  )}
                </div>

                <div className="list-card-actions">
                  <Link
                    className="btn primary"
                    href={item.access.canEdit ? `/bill/${item.id}` : `/bill/${item.id}/view`}
                  >
                    {item.access.canEdit ? (
                      <span>จัดการ / ส่งบิล</span>
                    ) : (
                      <>
                        <QrCode size={15} />
                        <span>ดูยอด &amp; สแกนจ่าย</span>
                      </>
                    )}
                  </Link>

                  {item.access.canEdit && (
                    <button
                      type="button"
                      className={`btn ${collectionOpen ? 'secondary' : 'accent'}`}
                      disabled={togglingId === item.id}
                      onClick={() => handleToggleCollection(item)}
                      title={
                        collectionOpen
                          ? 'ปิดรับยอดชั่วคราวเพื่อซ่อนจากรายการค้างจ่าย'
                          : 'เปิดรับยอดเพื่อให้แสดงในรายการค้างจ่าย'
                      }
                    >
                      {collectionOpen ? <EyeOff size={15} /> : <Eye size={15} />}
                      <span>
                        {togglingId === item.id
                          ? 'กำลังอัปเดต...'
                          : collectionOpen
                            ? 'ปิดรับยอด'
                            : 'เปิดรับยอด'}
                      </span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </section>

        {confirmTarget && (
          <div
            className="modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-bill-modal-title"
            onClick={() => {
              if (!deletingId) setConfirmTarget(null);
            }}
          >
            <div className="card modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="modal-head">
                <h3 id="delete-bill-modal-title">ยืนยันการลบบิล</h3>
                <button
                  type="button"
                  className="icon-pill-btn"
                  disabled={Boolean(deletingId)}
                  onClick={() => setConfirmTarget(null)}
                  aria-label="ปิดหน้าต่าง"
                >
                  <X size={16} />
                </button>
              </div>
              <p className="muted" style={{ marginTop: 10 }}>
                ต้องการลบรายการ <strong>&ldquo;{confirmTarget.name}&rdquo;</strong> ออกจากฐานข้อมูลอย่างถาวรใช่หรือไม่? (สลิปและรายการในบิลนี้จะถูกลบไปด้วย)
              </p>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn secondary"
                  disabled={Boolean(deletingId)}
                  onClick={() => setConfirmTarget(null)}
                >
                  ยกเลิก
                </button>
                <button
                  type="button"
                  className="btn danger"
                  disabled={Boolean(deletingId)}
                  onClick={executeDelete}
                >
                  <Trash2 size={15} />
                  <span>{deletingId ? 'กำลังลบบิล...' : 'ยืนยันลบบิลถาวร'}</span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
