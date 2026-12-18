'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  MoreVertical,
  PlusSquare,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import {
  ClientEnvironment,
  INSTALL_DISMISS_STORAGE_KEY,
  InstallGuideStep,
  detectClientEnvironment,
  getInstallPlan,
  isDismissedRecently,
} from '@/lib/pwa-install';

export interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
  prompt(): Promise<void>;
}

declare global {
  interface Window {
    __wbDeferredPrompt?: BeforeInstallPromptEvent | null;
  }
}

function readStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    nav.standalone === true ||
    document.referrer.startsWith('android-app://')
  );
}

async function copyCurrentUrl(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const url = window.location.href;
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(url);
      return true;
    } catch {
      // Fallback below
    }
  }
  try {
    const el = document.createElement('textarea');
    el.value = url;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

function StepIcon({ icon }: { icon: InstallGuideStep['icon'] }) {
  switch (icon) {
    case 'share':
      return <Share size={15} />;
    case 'plus':
      return <PlusSquare size={15} />;
    case 'menu':
      return <MoreVertical size={15} />;
    case 'external':
      return <ExternalLink size={15} />;
    case 'check':
      return <CheckCircle2 size={15} />;
    case 'download':
    default:
      return <Download size={15} />;
  }
}

export function usePwaInstall() {
  const [ready, setReady] = useState(false);
  const [env, setEnv] = useState<ClientEnvironment | null>(null);
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [autoVisible, setAutoVisible] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installedJustNow, setInstalledJustNow] = useState(false);

  useEffect(() => {
    // Register Service Worker automatically so Chromium/Android PWA criteria are met immediately
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
    }

    const detected = detectClientEnvironment({
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      maxTouchPoints: navigator.maxTouchPoints,
      isStandalone: readStandaloneMode(),
    });
    setEnv(detected);

    let wasDismissed = false;
    try {
      wasDismissed = isDismissedRecently(window.localStorage.getItem(INSTALL_DISMISS_STORAGE_KEY));
    } catch {
      wasDismissed = false;
    }
    setDismissed(wasDismissed);

    if (window.__wbDeferredPrompt) {
      setDeferredPrompt(window.__wbDeferredPrompt);
    }

    setReady(true);

    const handleEarlyPromptSignal = () => {
      if (window.__wbDeferredPrompt) {
        setDeferredPrompt(window.__wbDeferredPrompt);
      }
    };

    const handleBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      const promptEvent = event as BeforeInstallPromptEvent;
      window.__wbDeferredPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handleAppInstalled = () => {
      window.__wbDeferredPrompt = null;
      setDeferredPrompt(null);
      setAutoVisible(false);
      setModalOpen(false);
      setInstalledJustNow(true);
      setEnv((prev) => (prev ? { ...prev, isStandalone: true } : prev));
    };

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const handleDisplayModeChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        handleAppInstalled();
      }
    };

    window.addEventListener('wb:beforeinstallprompt', handleEarlyPromptSignal);
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    mediaQuery.addEventListener?.('change', handleDisplayModeChange);

    return () => {
      window.removeEventListener('wb:beforeinstallprompt', handleEarlyPromptSignal);
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
      mediaQuery.removeEventListener?.('change', handleDisplayModeChange);
    };
  }, []);

  const plan = useMemo(() => {
    if (!env) return null;
    return getInstallPlan(env, Boolean(deferredPrompt));
  }, [env, deferredPrompt]);

  // Show automatic banner shortly after opening in a browser (unless already installed or dismissed)
  useEffect(() => {
    if (!ready || !plan || plan.capability === 'installed' || dismissed || !plan.shouldAutoShow) {
      setAutoVisible(false);
      return;
    }
    const delayMs = plan.canTriggerNative ? 350 : 900;
    const timer = window.setTimeout(() => {
      setAutoVisible(true);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [ready, plan, dismissed]);

  useEffect(() => {
    if (!installedJustNow) return;
    const timer = window.setTimeout(() => setInstalledJustNow(false), 3800);
    return () => window.clearTimeout(timer);
  }, [installedJustNow]);

  const dismissBanner = useCallback(() => {
    setAutoVisible(false);
    setDismissed(true);
    try {
      window.localStorage.setItem(INSTALL_DISMISS_STORAGE_KEY, String(Date.now()));
    } catch {
      // ignore storage quota / private mode
    }
  }, []);

  const triggerInstall = useCallback(async () => {
    if (deferredPrompt) {
      setInstalling(true);
      try {
        await deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        window.__wbDeferredPrompt = null;
        setDeferredPrompt(null);
        if (choice.outcome === 'accepted') {
          setAutoVisible(false);
          setModalOpen(false);
          setInstalledJustNow(true);
        }
      } catch {
        setModalOpen(true);
      } finally {
        setInstalling(false);
      }
      return;
    }
    setAutoVisible(false);
    setModalOpen(true);
  }, [deferredPrompt]);

  const openGuideModal = useCallback(() => {
    setAutoVisible(false);
    setModalOpen(true);
  }, []);

  const closeGuideModal = useCallback(() => {
    setModalOpen(false);
  }, []);

  return {
    ready,
    env,
    plan,
    showHeaderButton: Boolean(ready && plan && plan.capability !== 'installed'),
    autoVisible: Boolean(autoVisible && !modalOpen && plan && plan.capability !== 'installed'),
    modalOpen,
    installing,
    installedJustNow,
    dismissBanner,
    triggerInstall,
    openGuideModal,
    closeGuideModal,
  };
}

interface PwaInstallPromptProps {
  pwa: ReturnType<typeof usePwaInstall>;
  hasMobileTabbar: boolean;
}

export default function PwaInstallPrompt({ pwa, hasMobileTabbar }: PwaInstallPromptProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!pwa.modalOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        pwa.closeGuideModal();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pwa.modalOpen, pwa.closeGuideModal]);

  const handleCopyLink = async () => {
    const ok = await copyCurrentUrl();
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  };

  if (!pwa.plan) return null;

  return (
    <>
      {pwa.installedJustNow && (
        <div
          className={`pwa-install-toast no-print ${hasMobileTabbar ? 'above-tabbar' : ''}`}
          role="status"
          aria-live="polite"
        >
          <CheckCircle2 size={17} />
          <span>ติดตั้งแอป We Bill ลงหน้าจอเรียบร้อยแล้ว</span>
        </div>
      )}

      {pwa.autoVisible && (
        <aside
          className={`pwa-install-banner no-print ${hasMobileTabbar ? 'above-tabbar' : ''}`}
          aria-label="ติดตั้งแอป We Bill ลงหน้าจอ"
          data-capability={pwa.plan.capability}
        >
          <div className="pwa-banner-icon" aria-hidden="true">
            <img src="/icon-192.png" alt="" width={40} height={40} />
          </div>

          <div className="pwa-banner-copy">
            <div className="pwa-banner-top">
              <strong>{pwa.plan.bannerTitle}</strong>
              <span className="pwa-device-pill">{pwa.plan.deviceBadge}</span>
            </div>
            <p>{pwa.plan.bannerSubtitle}</p>
          </div>

          <div className="pwa-banner-actions">
            <button
              type="button"
              className="btn primary btn-xs pwa-install-cta"
              onClick={pwa.triggerInstall}
              disabled={pwa.installing}
            >
              {pwa.plan.canTriggerNative ? <Download size={14} /> : <Smartphone size={14} />}
              <span>{pwa.installing ? 'กำลังติดตั้ง...' : pwa.plan.primaryButtonLabel}</span>
            </button>
            <button
              type="button"
              className="pwa-dismiss-btn"
              onClick={pwa.dismissBanner}
              aria-label="ปิดคำแนะนำการติดตั้ง"
              title="ไว้ทีหลัง"
            >
              <X size={15} />
            </button>
          </div>
        </aside>
      )}

      {pwa.modalOpen && (
        <div
          className="modal-backdrop notif-modal-backdrop no-print"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-modal-title"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              pwa.closeGuideModal();
            }
          }}
        >
          <div className="pwa-install-modal card" onClick={(e) => e.stopPropagation()}>
            <div className="notif-modal-head">
              <div className="notif-modal-title-wrap">
                <span className="pwa-modal-app-icon" aria-hidden="true">
                  <img src="/icon-192.png" alt="" width={32} height={32} />
                </span>
                <div>
                  <h3 id="pwa-install-modal-title">{pwa.plan.modalTitle}</h3>
                  <span className="pwa-device-pill">{pwa.plan.deviceBadge}</span>
                </div>
              </div>
              <button
                type="button"
                className="notif-close-btn"
                onClick={pwa.closeGuideModal}
                aria-label="ปิดหน้าต่างวิธีติดตั้งแอป"
              >
                <X size={16} />
              </button>
            </div>

            <p className="pwa-modal-subtitle">{pwa.plan.modalSubtitle}</p>

            {pwa.plan.steps.length > 0 && (
              <ol className="pwa-step-list">
                {pwa.plan.steps.map((step, index) => (
                  <li key={step.title} className="pwa-step-item">
                    <span className="pwa-step-badge" aria-hidden="true">
                      <StepIcon icon={step.icon} />
                    </span>
                    <div className="pwa-step-body">
                      <div className="pwa-step-title">
                        <span className="pwa-step-num">{index + 1}.</span> {step.title}
                      </div>
                      <div className="pwa-step-detail">{step.detail}</div>
                    </div>
                  </li>
                ))}
              </ol>
            )}

            {pwa.plan.footnote && <p className="pwa-modal-footnote">{pwa.plan.footnote}</p>}

            <div className="pwa-modal-footer">
              {pwa.plan.canTriggerNative && (
                <button
                  type="button"
                  className="btn primary btn-sm"
                  onClick={pwa.triggerInstall}
                  disabled={pwa.installing}
                >
                  <Download size={15} />
                  <span>{pwa.installing ? 'กำลังติดตั้ง...' : 'ติดตั้งเลย'}</span>
                </button>
              )}

              {pwa.plan.copyLinkRecommended && (
                <button
                  type="button"
                  className={`btn btn-sm ${copied ? 'primary' : 'secondary'}`}
                  onClick={handleCopyLink}
                >
                  {copied ? <Check size={15} /> : <Copy size={15} />}
                  <span>{copied ? 'คัดลอกลิงก์แล้ว' : 'คัดลอกลิงก์แอป'}</span>
                </button>
              )}

              <button
                type="button"
                className="btn secondary btn-sm"
                onClick={() => {
                  pwa.closeGuideModal();
                  pwa.dismissBanner();
                }}
              >
                ปิดไว้ก่อน
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
