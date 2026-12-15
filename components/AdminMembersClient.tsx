'use client';

import { FormEvent, useEffect, useState } from 'react';
import { BellRing, Smartphone, Trash2, UserPlus } from 'lucide-react';
import { addMember, listMembers, removeMember } from '@/lib/repo';
import { MemberRecord } from '@/lib/types';

export default function AdminMembersClient() {
  const [members, setMembers] = useState<MemberRecord[]>([]);
  const [storage, setStorage] = useState<'supabase' | 'local'>('local');
  const [newName, setNewName] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await listMembers();
      setMembers(data.members);
      setStorage(data.storage);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ไม่สามารถโหลดรายชื่อสมาชิกได้');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const created = await addMember(newName.trim());
      setNewName('');
      setMessage(`เพิ่มสมาชิก "${created.name}" เรียบร้อยแล้ว`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เพิ่มรายชื่อไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (name: string) => {
    if (!window.confirm(`ต้องการลบ "${name}" ออกจากรายชื่อสมาชิกใช่หรือไม่?`)) return;
    setError('');
    setMessage('');
    try {
      await removeMember(name);
      setMessage(`ลบ "${name}" ออกจากรายชื่อแล้ว`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ลบรายชื่อไม่สำเร็จ');
    }
  };

  return (
    <main className="page-shell bill-ui">
      <div className="page-wrap">
        <section className="hero card">
          <div className="hero-content">
            <div className="eyebrow">Admin Roster</div>
            <h1>จัดการรายชื่อสมาชิก &amp; อุปกรณ์</h1>
            <p>
              ดูสถานะการลงทะเบียนชื่อเล่น อุปกรณ์ที่ผูกไว้ และสถานะการเปิดรับ Push Notification
            </p>
          </div>
          <div className="actions-row">
            <span className="role-badge role-admin">
              ที่เก็บรายชื่อ: {storage === 'supabase' ? 'Supabase (members)' : 'Local (.data/members.json)'}
            </span>
          </div>
        </section>

        <section className="card block">
          <h3>เพิ่มรายชื่อสมาชิกล่วงหน้า</h3>
          <form onSubmit={handleAdd} className="member-add-form">
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="กรอกชื่อเล่น เช่น โอม, มายด์"
              required
            />
            <button type="submit" className="btn primary" disabled={saving}>
              <UserPlus size={16} />
              <span>{saving ? 'กำลังเพิ่ม...' : 'เพิ่มสมาชิก'}</span>
            </button>
          </form>
          {message && <p className="message success">{message}</p>}
          {error && <p className="message error">{error}</p>}
        </section>

        <section className="card block">
          <h3>รายชื่อทั้งหมด ({members.length} คน)</h3>
          {loading ? (
            <div className="skeleton-stack">
              <div className="skeleton-line" style={{ height: 48 }} />
              <div className="skeleton-line" style={{ height: 48 }} />
              <div className="skeleton-line" style={{ height: 48 }} />
            </div>
          ) : members.length === 0 ? (
            <p className="muted">ยังไม่มีรายชื่อในระบบ</p>
          ) : (
            <div className="member-list">
              {members.map((member) => (
                <div key={member.normalizedName} className="member-row">
                  <div className="member-row-info">
                    <strong>{member.name}</strong>
                    <span className={`source-tag source-${member.source}`}>
                      {member.source === 'roster' ? 'ลงทะเบียนแล้ว' : 'จากบิลเดิม'}
                    </span>
                    {(member.deviceCount ?? 0) > 0 && (
                      <span className="device-pill">
                        <Smartphone size={12} /> {member.deviceCount} เครื่อง
                      </span>
                    )}
                    {(member.pushEnabledCount ?? 0) > 0 && (
                      <span className="push-pill">
                        <BellRing size={12} /> Push พร้อม
                      </span>
                    )}
                  </div>
                  {member.source === 'roster' ? (
                    <button
                      type="button"
                      className="btn secondary btn-sm"
                      onClick={() => handleRemove(member.name)}
                    >
                      <Trash2 size={14} />
                      <span>ลบ</span>
                    </button>
                  ) : (
                    <span className="muted" style={{ fontSize: 12 }}>
                      อ้างอิงจากบิลเดิม
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
