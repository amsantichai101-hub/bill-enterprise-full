'use client';

import { FormEvent, useEffect, useMemo, useState } from 'react';
import {
  BellRing,
  KeyRound,
  Pencil,
  QrCode,
  Search,
  Smartphone,
  Trash2,
  UserPlus,
  X,
} from 'lucide-react';
import { addMember, listMembers, removeMember, updateMemberAdmin } from '@/lib/repo';
import { MemberRecord } from '@/lib/types';

export default function AdminMembersClient() {
  const [members, setMembers] = useState<MemberRecord[]>([]);
  const [storage, setStorage] = useState<'supabase' | 'local'>('local');
  const [searchQuery, setSearchQuery] = useState('');

  // Create form
  const [newName, setNewName] = useState('');
  const [newPromptPay, setNewPromptPay] = useState('');
  const [newPin, setNewPin] = useState('');

  // Edit modal
  const [editTarget, setEditTarget] = useState<MemberRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editPromptPay, setEditPromptPay] = useState('');
  const [editPin, setEditPin] = useState('');
  const [editClearPin, setEditClearPin] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [editError, setEditError] = useState('');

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

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return members;
    return members.filter((m) =>
      `${m.name} ${m.promptPayNumber || ''}`.toLowerCase().includes(q)
    );
  }, [members, searchQuery]);

  const openEditModal = (member: MemberRecord) => {
    setEditTarget(member);
    setEditName(member.name);
    setEditPromptPay(member.promptPayNumber || '');
    setEditPin('');
    setEditClearPin(false);
    setEditError('');
  };

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const created = await addMember({
        name: newName.trim(),
        promptPayNumber: newPromptPay.trim() || undefined,
        pin: newPin.trim() || undefined,
      });
      setNewName('');
      setNewPromptPay('');
      setNewPin('');
      setMessage(`เพิ่มสมาชิก "${created.name}" เรียบร้อยแล้ว`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'เพิ่มรายชื่อไม่สำเร็จ');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditBusy(true);
    setEditError('');
    setError('');
    setMessage('');
    try {
      const res = await updateMemberAdmin({
        targetName: editTarget.name,
        name: editName.trim(),
        promptPayNumber: editPromptPay.trim(),
        pin: editClearPin ? undefined : editPin.trim() || undefined,
        clearPin: editClearPin,
      });
      setEditTarget(null);
      setMessage(
        res.renamed
          ? `อัปเดตข้อมูลและเปลี่ยนชื่อสมาชิกเป็น "${res.member.name}" เรียบร้อยแล้ว`
          : `อัปเดตข้อมูลสมาชิก "${res.member.name}" เรียบร้อยแล้ว`
      );
      await load();
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'บันทึกข้อมูลสมาชิกไม่สำเร็จ');
    } finally {
      setEditBusy(false);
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
            <h1>จัดการสมาชิก, PIN &amp; พร้อมเพย์</h1>
            <p>
              เพิ่มหรือแก้ไขชื่อเล่น รหัส PIN และเลขพร้อมเพย์ของสมาชิกทุกคน เพื่อให้เลือกผู้จ่ายในบิลแล้วดึงพร้อมเพย์อัตโนมัติ
            </p>
          </div>
          <div className="actions-row">
            <span className="role-badge role-admin">
              ที่เก็บรายชื่อ: {storage === 'supabase' ? 'Supabase (members)' : 'Local (.data/members.json)'}
            </span>
          </div>
        </section>

        <section className="card block">
          <h3>เพิ่มสมาชิกใหม่</h3>
          <form onSubmit={handleAdd} className="member-add-grid">
            <label>
              <span>ชื่อเล่น *</span>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="เช่น โอม, มายด์"
                maxLength={32}
                required
              />
            </label>
            <label>
              <span>พร้อมเพย์ (ไม่บังคับ)</span>
              <input
                type="text"
                inputMode="numeric"
                value={newPromptPay}
                onChange={(e) => setNewPromptPay(e.target.value)}
                placeholder="เบอร์โทร 10 หลัก หรือบัตร 13 หลัก"
              />
            </label>
            <label>
              <span>PIN 4-6 หลัก (ไม่บังคับ)</span>
              <input
                type="password"
                inputMode="numeric"
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))}
                placeholder="ตัวเลข 4-6 หลัก"
                autoComplete="new-password"
              />
            </label>
            <div className="member-add-submit">
              <button type="submit" className="btn primary" disabled={saving}>
                <UserPlus size={16} />
                <span>{saving ? 'กำลังเพิ่ม...' : 'เพิ่มสมาชิก'}</span>
              </button>
            </div>
          </form>
          {message && <p className="message success">{message}</p>}
          {error && <p className="message error">{error}</p>}
        </section>

        <section className="card block">
          <div className="section-title-row">
            <h3>รายชื่อทั้งหมด ({filteredMembers.length}/{members.length} คน)</h3>
          </div>

          <div className="roll-search-wrap" style={{ marginBottom: 14 }}>
            <Search size={15} className="roll-search-icon" aria-hidden="true" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="ค้นหาชื่อสมาชิกหรือเลขพร้อมเพย์..."
              aria-label="ค้นหาสมาชิก"
            />
          </div>

          {loading ? (
            <div className="skeleton-stack">
              <div className="skeleton-line" style={{ height: 48 }} />
              <div className="skeleton-line" style={{ height: 48 }} />
              <div className="skeleton-line" style={{ height: 48 }} />
            </div>
          ) : filteredMembers.length === 0 ? (
            <p className="muted">ไม่พบรายชื่อสมาชิกที่ตรงกับคำค้นหา</p>
          ) : (
            <div className="member-list">
              {filteredMembers.map((member) => (
                <div key={member.normalizedName} className="member-row">
                  <div className="member-row-info">
                    <strong>{member.name}</strong>
                    <span className={`source-tag source-${member.source}`}>
                      {member.source === 'roster' ? 'ลงทะเบียนแล้ว' : 'จากบิลเดิม'}
                    </span>
                    {member.promptPayNumber ? (
                      <span className="device-pill">
                        <QrCode size={12} /> {member.promptPayNumber}
                      </span>
                    ) : (
                      <span className="muted" style={{ fontSize: 12 }}>
                        ยังไม่ผูกพร้อมเพย์
                      </span>
                    )}
                    {member.hasPin && (
                      <span className="pin-pill">
                        <KeyRound size={12} /> ตั้ง PIN แล้ว
                      </span>
                    )}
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

                  <div className="member-row-actions">
                    <button
                      type="button"
                      className="btn secondary btn-sm"
                      onClick={() => openEditModal(member)}
                    >
                      <Pencil size={14} />
                      <span>แก้ไข</span>
                    </button>
                    {member.source === 'roster' && (
                      <button
                        type="button"
                        className="btn secondary danger-outline btn-sm"
                        onClick={() => handleRemove(member.name)}
                      >
                        <Trash2 size={14} />
                        <span>ลบ</span>
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {editTarget && (
          <div
            className="modal-backdrop notif-modal-backdrop"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-edit-member-title"
            onClick={() => {
              if (!editBusy) setEditTarget(null);
            }}
          >
            <div className="card modal-card" onClick={(e) => e.stopPropagation()}>
              <div className="notif-modal-head">
                <div className="notif-modal-title-wrap">
                  <span className="notif-modal-icon" aria-hidden="true">
                    <Pencil size={15} />
                  </span>
                  <h3 id="admin-edit-member-title">แก้ไขข้อมูลสมาชิก • {editTarget.name}</h3>
                </div>
                <button
                  type="button"
                  className="notif-close-btn"
                  disabled={editBusy}
                  onClick={() => setEditTarget(null)}
                  aria-label="ปิดหน้าต่าง"
                >
                  <X size={16} />
                </button>
              </div>

              <form onSubmit={handleSaveEdit} className="profile-form-stack">
                <label>
                  <span>ชื่อเล่น</span>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    maxLength={32}
                    required
                  />
                </label>

                <label>
                  <span>หมายเลขพร้อมเพย์ (PromptPay)</span>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={editPromptPay}
                    onChange={(e) => setEditPromptPay(e.target.value)}
                    placeholder="เบอร์โทร 10 หลัก หรือบัตรประชาชน 13 หลัก (เว้นว่างเพื่อล้าง)"
                  />
                </label>

                <label>
                  <span>
                    {editTarget.hasPin
                      ? 'ตั้งรหัส PIN ใหม่ (เว้นว่างหากไม่เปลี่ยน)'
                      : 'ตั้งรหัส PIN 4-6 หลัก (ไม่บังคับ)'}
                  </span>
                  <input
                    type="password"
                    inputMode="numeric"
                    value={editPin}
                    disabled={editClearPin}
                    onChange={(e) =>
                      setEditPin(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))
                    }
                    placeholder="ตัวเลข 4-6 หลัก"
                    autoComplete="new-password"
                  />
                </label>

                {editTarget.hasPin && (
                  <label className="profile-checkbox-row">
                    <input
                      type="checkbox"
                      checked={editClearPin}
                      onChange={(e) => {
                        setEditClearPin(e.target.checked);
                        if (e.target.checked) setEditPin('');
                      }}
                    />
                    <span>ล้างรหัส PIN ของสมาชิกนี้ (เข้าสู่ระบบโดยไม่ต้องใช้ PIN)</span>
                  </label>
                )}

                {editError && <p className="message error">{editError}</p>}

                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={editBusy}
                    onClick={() => setEditTarget(null)}
                  >
                    ยกเลิก
                  </button>
                  <button type="submit" className="btn primary" disabled={editBusy}>
                    <span>{editBusy ? 'กำลังบันทึก...' : 'บันทึกการเปลี่ยนแปลง'}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
