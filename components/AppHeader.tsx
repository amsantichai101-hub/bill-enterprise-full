'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  CheckCheck,
  Home,
  LogOut,
  PlusCircle,
  ReceiptText,
  ShieldCheck,
  User,
  Users,
  Wallet,
  WalletCards,
} from 'lucide-react';
import { enablePushForCurrentDevice, getOrCreateDeviceKey } from '@/lib/push-client';
import {
  getDeviceStatus,
  getNotifications,
  logout,
  markNotificationsRead,
  registerDevice,
} from '@/lib/repo';
import { NotificationRecord, Session } from '@/lib/types';
import { WeBillBrand } from '@/components/WeBillLogo';

export default function AppHeader({ session }: { session: Session | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const [loggingOut, setLoggingOut] = useState(false);

  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loadingNotif, setLoadingNotif] = useState(false);
  const [pushEnabled, setPushEnabled] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushMessage, setPushMessage] = useState('');
  const dropdownRef = useRef<HTMLDivElement | null>(null);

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
        setPushEnabled(devRes.devices.some((d) => d.hasPush));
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
    const onDocClick = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setNotifOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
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
      const res = await enablePushForCurrentDevice();
      setPushEnabled(res.enabled);
      setPushMessage(
        res.enabled
          ? 'เปิดแจ้งเตือน Push บนเครื่องนี้แล้ว'
          : res.reason || 'บันทึก Device Key สำเร็จ'
      );
    } catch (err) {
      setPushMessage(err instanceof Error ? err.message : 'เปิดแจ้งเตือนไม่สำเร็จ');
    } finally {
      setPushBusy(false);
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
            {session ? (
              <>
                <div className="notif-anchor" ref={dropdownRef}>
                  <button
                    type="button"
                    className={`icon-pill-btn ${unreadCount > 0 ? 'has-unread' : ''}`}
                    onClick={handleToggleNotif}
                    aria-label="การแจ้งเตือน"
                    title="การแจ้งเตือน"
                  >
                    {pushEnabled ? <BellRing size={17} /> : <Bell size={17} />}
                    {unreadCount > 0 && (
                      <span className="notif-badge">{unreadCount > 9 ? '9+' : unreadCount}</span>
                    )}
                  </button>

                  {notifOpen && (
                    <div className="notif-popover card">
                      <div className="notif-popover-head">
                        <strong>การแจ้งเตือน</strong>
                        {unreadCount > 0 && (
                          <button
                            type="button"
                            className="link-btn"
                            onClick={handleMarkAllRead}
                          >
                            <CheckCheck size={14} /> อ่านทั้งหมด
                          </button>
                        )}
                      </div>

                      <div className="notif-push-bar">
                        <div className="notif-push-info">
                          <span>{pushEnabled ? 'เปิด Push บนเครื่องนี้แล้ว' : 'รับแจ้งเตือนเด้งทันทีบนมือถือ'}</span>
                        </div>
                        <button
                          type="button"
                          className={`btn btn-xs ${pushEnabled ? 'secondary' : 'primary'}`}
                          onClick={handleEnablePush}
                          disabled={pushBusy}
                        >
                          {pushBusy ? '...' : pushEnabled ? 'ซิงก์เครื่องนี้' : 'เปิด Push'}
                        </button>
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
                  )}
                </div>

                <span className={`role-badge role-${session.role}`}>
                  {session.role === 'admin' ? <ShieldCheck size={14} /> : <User size={14} />}
                  <span className="role-badge-text">
                    {session.role === 'admin' ? 'แอดมิน' : session.displayName}
                  </span>
                </span>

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

      {session && (
        <nav className="mobile-tabbar no-print" aria-label="เมนูมือถือ">
          <Link href="/" className={`mobile-tab ${pathname === '/' ? 'active' : ''}`}>
            <Home size={20} />
            <span>หน้าแรก</span>
          </Link>
          {navItems.slice(0, 4).map((item) => {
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
