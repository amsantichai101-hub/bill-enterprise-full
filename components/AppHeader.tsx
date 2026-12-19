'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCheck,
  Download,
  Home,
  LogOut,
  Pencil,
  PlusCircle,
  ReceiptText,
  Share2,
  ShieldCheck,
  User,
  Users,
  Wallet,
  WalletCards,
  X,
} from 'lucide-react';
import {
  enablePushForCurrentDevice,
  getOrCreateDeviceKey,
  syncCurrentDevicePushStatus,
} from '@/lib/push-client';
import {
  getDeviceStatus,
  getNotifications,
  logout,
  markNotificationsRead,
  registerDevice,
  sendTestPush,
} from '@/lib/repo';
import { NotificationRecord, Session } from '@/lib/types';
import ShareAppModal from '@/components/ShareAppModal';
import MemberProfileModal from '@/components/MemberProfileModal';
import PwaInstallPrompt, { usePwaInstall } from '@/components/PwaInstallPrompt';
import { WeBillBrand } from '@/components/WeBillLogo';

export default function AppHeader({ session }: { session: Session | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  const [notifOpen, setNotifOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [displayNameOverride, setDisplayNameOverride] = useState<string | null>(null);
  const pwa = usePwaInstall();

  useEffect(() => {
    setDisplayNameOverride(null);
  }, [session?.displayName]);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loadingNotif, setLoadingNotif] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushTesting, setPushTesting] = useState(false);
  const [pushMessage, setPushMessage] = useState('');

  useEffect(() => {
    if (!session) return;
    let active = true;

    const deviceKey = getOrCreateDeviceKey();
    if (deviceKey) {
      registerDevice(deviceKey).catch(() => undefined);
    }

    const loadInitial = async () => {
      try {
        const [notifRes, devRes] = await Promise.all([
          getNotifications().catch(() => ({ notifications: [], unreadCount: 0 })),
          getDeviceStatus().catch(() => ({ vapidPublicKey: null, devices: [] })),
        ]);
        if (!active) return;
        setNotifications(notifRes.notifications);
        setUnreadCount(notifRes.unreadCount);

        const syncedHere = await syncCurrentDevicePushStatus(
          deviceKey,
          devRes.vapidPublicKey
        ).catch(() => false);
        if (!active) return;
        setPushEnabled(syncedHere);
      } catch {
        // ignore transient poll errors
      }
    };

    loadInitial();
    const timer = window.setInterval(() => {
      getNotifications()
        .then((res) => {
          if (!active) return;
          setNotifications(res.notifications);
          setUnreadCount(res.unreadCount);
        })
        .catch(() => undefined);
    }, 30_000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [session]);

  useEffect(() => {
    if (!notifOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNotifOpen(false);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [notifOpen]);

  const handleToggleNotif = async () => {
    const nextOpen = !notifOpen;
    setNotifOpen(nextOpen);
    if (nextOpen && session) {
      setLoadingNotif(true);
      try {
        const res = await getNotifications();
        setNotifications(res.notifications);
        setUnreadCount(res.unreadCount);
      } finally {
        setLoadingNotif(false);
      }
    }
  };

  const handleMarkAllRead = async () => {
    await markNotificationsRead();
    setNotifications((prev) => prev.map((n) => ({ ...n, readAt: n.readAt || new Date().toISOString() })));
    setUnreadCount(0);
  };

  const handleEnablePush = async () => {
    setPushBusy(true);
    setPushMessage('');
    try {
      const res = await enablePushForCurrentDevice({ forceResubscribe: pushEnabled });
      setPushEnabled(res.enabled);
      setPushMessage(
        res.enabled
          ? pushEnabled
            ? 'รีเซ็ตและซิงก์ Push เครื่องนี้ใหม่แล้ว กด "ทดสอบ" เพื่อตรวจการรับแจ้งเตือนได้เลย'
            : 'เปิดแจ้งเตือน Push บนเครื่องนี้แล้ว กด "ทดสอบ" เพื่อตรวจการรับแจ้งเตือนได้เลย'
          : res.reason || 'บันทึก Device Key สำเร็จ'
      );
    } catch (err) {
      setPushMessage(err instanceof Error ? err.message : 'เปิดแจ้งเตือนไม่สำเร็จ');
    } finally {
      setPushBusy(false);
    }
  };

  const handleTestPush = async () => {
    setPushTesting(true);
    setPushMessage('');
    try {
      const deviceKey = getOrCreateDeviceKey();
      const res = await sendTestPush(deviceKey);
      if (res.sent > 0) {
        setPushMessage(
          `ส่ง Push ทดสอบสำเร็จ ${res.sent} เครื่อง (${res.endpoints.join(', ')}) ตรวจสอบแถบแจ้งเตือนบนอุปกรณ์ได้เลย`
        );
      } else {
        setPushMessage(
          `ส่ง Push ไม่สำเร็จ: ${res.errors.join(' | ') || 'ไม่พบอุปกรณ์ที่พร้อมรับ Push'} (ลองกด "ซิงก์เครื่องนี้" ใหม่)`
        );
      }
    } catch (err) {
      setPushMessage(err instanceof Error ? err.message : 'ส่งแจ้งเตือนทดสอบไม่สำเร็จ');
    } finally {
      setPushTesting(false);
    }
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
      router.push('/login');
      router.refresh();
    } finally {
      setLoggingOut(false);
    }
  };

  const navItems = session
    ? [
        { href: '/history', label: 'ประวัติบิล', mobileLabel: 'บิล', icon: ReceiptText },
        ...(session.canCreateBill
          ? [{ href: '/bill/create', label: 'สร้างบิล', mobileLabel: 'สร้าง', icon: PlusCircle }]
          : []),
        { href: '/report', label: 'บิลรวมของฉัน', mobileLabel: 'ของฉัน', icon: Wallet },
        { href: '/combine', label: 'รวมบิลเรียกเก็บ', mobileLabel: 'เรียกเก็บ', icon: WalletCards },
        ...(session.role === 'admin'
          ? [{ href: '/admin/members', label: 'สมาชิก', mobileLabel: 'สมาชิก', icon: Users }]
          : []),
      ]
    : [];

  return (
    <>
      <header className="app-header no-print">
        <div className="app-header-inner">
          <div className="app-header-left">
            <Link href="/" className="app-brand">
              <WeBillBrand size={32} />
            </Link>

            {navItems.length > 0 && (
              <nav className="app-nav" aria-label="เมนูหลัก">
                {navItems.map((item) => {
                  const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={`app-nav-link ${active ? 'active' : ''}`}
                    >
                      {item.label}
                    </Link>
                  );
                })}
              </nav>
            )}
          </div>

          <div className="app-header-right">
            {pwa.showHeaderButton && pwa.plan && (
              <button
                type="button"
                className={`icon-pill-btn ${pwa.plan.canTriggerNative ? 'has-unread' : ''}`}
                onClick={() => {
                  setNotifOpen(false);
                  setShareOpen(false);
                  pwa.triggerInstall();
                }}
                aria-label="ติดตั้งแอปลงหน้าจอ"
                title={
                  pwa.plan.canTriggerNative
                    ? `ติดตั้งแอปเลย (${pwa.plan.deviceBadge})`
                    : `วิธีติดตั้งแอปลงหน้าจอ (${pwa.plan.deviceBadge})`
                }
              >
                <Download size={16} />
              </button>
            )}

            <button
              type="button"
              className="icon-pill-btn"
              onClick={() => {
                setNotifOpen(false);
                pwa.closeGuideModal();
                setShareOpen(true);
              }}
              aria-label="แชร์แอป"
              aria-haspopup="dialog"
              title="แชร์แอป (ลิงก์ / QR)"
            >
              <Share2 size={16} />
            </button>

            {session ? (
              <>
                <div className="notif-anchor">
                  <button
                    type="button"
                    className={`icon-pill-btn ${unreadCount > 0 ? 'has-unread' : ''}`}
                    onClick={handleToggleNotif}
                    aria-label="การแจ้งเตือน"
                    aria-expanded={notifOpen}
                    aria-haspopup="dialog"
                    title="การแจ้งเตือน"
                  >
                    {pushEnabled ? <BellRing size={17} /> : <Bell size={17} />}
                    {unreadCount > 0 && (
                      <span className="notif-badge">{unreadCount > 9 ? '9+' : unreadCount}</span>
                    )}
                  </button>
                </div>

                {session.role === 'member' ? (
                  <button
                    type="button"
                    className="role-badge role-member role-badge-btn"
                    onClick={() => {
                      setNotifOpen(false);
                      setShareOpen(false);
                      pwa.closeGuideModal();
                      setProfileOpen(true);
                    }}
                    title="แก้ไขชื่อ, PIN และพร้อมเพย์ของฉัน"
                    aria-label="แก้ไขข้อมูลส่วนตัว"
                  >
                    <User size={14} />
                    <span className="role-badge-text">
                      {displayNameOverride || session.displayName}
                    </span>
                    <Pencil size={11} className="role-badge-edit-icon" aria-hidden="true" />
                  </button>
                ) : session.role === 'admin' ? (
                  <Link
                    href="/admin/members"
                    className={`role-badge role-admin role-badge-btn ${
                      pathname === '/admin/members' || pathname.startsWith('/admin/members/')
                        ? 'active'
                        : ''
                    }`}
                    title="จัดการสมาชิก, PIN และพร้อมเพย์"
                    aria-label="จัดการสมาชิก"
                  >
                    <ShieldCheck size={14} />
                    <span className="role-badge-text">แอดมิน · สมาชิก</span>
                    <Users size={12} className="role-badge-edit-icon" aria-hidden="true" />
                  </Link>
                ) : (
                  <span className={`role-badge role-${session.role}`}>
                    <User size={14} />
                    <span className="role-badge-text">{session.displayName}</span>
                  </span>
                )}

                <button
                  type="button"
                  className="btn secondary btn-sm"
                  onClick={handleLogout}
                  disabled={loggingOut}
                  aria-label="ออกจากระบบ"
                >
                  <LogOut size={14} />
                  <span className="desktop-label">{loggingOut ? 'กำลังออก...' : 'ออก'}</span>
                </button>
              </>
            ) : (
              <Link href="/login" className="btn primary btn-sm">
                <span>เข้าสู่ระบบ</span>
              </Link>
            )}
          </div>
        </div>
      </header>

      <ShareAppModal open={shareOpen} onClose={() => setShareOpen(false)} />
      {session?.role === 'member' && (
        <MemberProfileModal
          open={profileOpen}
          onClose={() => setProfileOpen(false)}
          onUpdated={(member) => setDisplayNameOverride(member.name)}
        />
      )}
      <PwaInstallPrompt pwa={pwa} hasMobileTabbar={Boolean(session)} />

      {session && notifOpen && (
        <div
          className="modal-backdrop notif-modal-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-label="การแจ้งเตือน"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setNotifOpen(false);
            }
          }}
        >
          <div className="notif-modal card">
            <div className="notif-modal-head">
              <div className="notif-modal-title-wrap">
                <span className="notif-modal-icon" aria-hidden="true">
                  {pushEnabled ? <BellRing size={16} /> : <Bell size={16} />}
                </span>
                <h3>การแจ้งเตือน</h3>
                {unreadCount > 0 && <span className="notif-head-pill">{unreadCount} ใหม่</span>}
              </div>
              <div className="notif-modal-head-actions">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={handleMarkAllRead}
                  >
                    <CheckCheck size={14} /> อ่านทั้งหมด
                  </button>
                )}
                <button
                  type="button"
                  className="notif-close-btn"
                  onClick={() => setNotifOpen(false)}
                  aria-label="ปิดหน้าต่างแจ้งเตือน"
                >
                  <X size={16} />
                </button>
              </div>
            </div>

            <div className="notif-push-bar">
              <div className="notif-push-info">
                <span>{pushEnabled ? 'เปิด Push บนเครื่องนี้แล้ว' : 'รับแจ้งเตือนเด้งทันทีบนมือถือ'}</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                {pushEnabled && (
                  <button
                    type="button"
                    className="btn primary btn-xs"
                    onClick={handleTestPush}
                    disabled={pushTesting || pushBusy}
                  >
                    {pushTesting ? 'กำลังส่ง...' : 'ทดสอบ'}
                  </button>
                )}
                <button
                  type="button"
                  className={`btn btn-xs ${pushEnabled ? 'secondary' : 'primary'}`}
                  onClick={handleEnablePush}
                  disabled={pushBusy || pushTesting}
                >
                  {pushBusy ? '...' : pushEnabled ? 'ซิงก์เครื่องนี้' : 'เปิด Push'}
                </button>
              </div>
            </div>

            {pushMessage && <p className="notif-status-msg">{pushMessage}</p>}

            <div className="notif-list">
              {loadingNotif ? (
                <div className="notif-empty">กำลังโหลด...</div>
              ) : notifications.length === 0 ? (
                <div className="notif-empty">ยังไม่มีการแจ้งเตือนใหม่</div>
              ) : (
                notifications.slice(0, 15).map((item) => (
                  <Link
                    key={item.id}
                    href={item.url || '/history'}
                    className={`notif-item ${item.readAt ? '' : 'unread'}`}
                    onClick={() => {
                      if (!item.readAt) {
                        markNotificationsRead([item.id]).catch(() => undefined);
                        setUnreadCount((c) => Math.max(0, c - 1));
                        setNotifications((prev) =>
                          prev.map((n) =>
                            n.id === item.id
                              ? { ...n, readAt: new Date().toISOString() }
                              : n
                          )
                        );
                      }
                      setNotifOpen(false);
                    }}
                  >
                    <div className="notif-item-title">{item.title}</div>
                    <div className="notif-item-body">{item.body}</div>
                    <div className="notif-item-time">
                      {new Date(item.createdAt).toLocaleString('th-TH', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}
                    </div>
                  </Link>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {session && (
        <nav className="mobile-tabbar no-print" aria-label="เมนูมือถือ">
          {session.role !== 'admin' && (
            <Link href="/" className={`mobile-tab ${pathname === '/' ? 'active' : ''}`}>
              <Home size={20} />
              <span>หน้าแรก</span>
            </Link>
          )}
          {(session.role === 'admin' ? navItems : navItems.slice(0, 4)).map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`mobile-tab ${active ? 'active' : ''}`}
              >
                <Icon size={20} />
                <span>{item.mobileLabel}</span>
              </Link>
            );
          })}
        </nav>
      )}
    </>
  );
}
