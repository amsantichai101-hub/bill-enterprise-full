export type DetectedOs = 'ios' | 'ipados' | 'android' | 'windows' | 'macos' | 'linux' | 'unknown';

export type DetectedBrowser =
  | 'safari'
  | 'chrome'
  | 'edge'
  | 'samsung'
  | 'firefox'
  | 'opera'
  | 'in-app'
  | 'other';

export type InstallCapability =
  | 'installed'
  | 'native-prompt'
  | 'ios-safari'
  | 'ios-other-browser'
  | 'in-app-browser'
  | 'macos-safari'
  | 'manual-guide';

export interface ClientEnvironmentInput {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  isStandalone?: boolean;
}

export interface ClientEnvironment {
  os: DetectedOs;
  osLabel: string;
  browser: DetectedBrowser;
  browserLabel: string;
  inAppName: string | null;
  isMobile: boolean;
  isStandalone: boolean;
}

export interface InstallGuideStep {
  title: string;
  detail: string;
  icon: 'share' | 'plus' | 'menu' | 'download' | 'external' | 'check';
}

export interface InstallPlan {
  capability: InstallCapability;
  deviceBadge: string;
  bannerTitle: string;
  bannerSubtitle: string;
  primaryButtonLabel: string;
  canTriggerNative: boolean;
  shouldAutoShow: boolean;
  modalTitle: string;
  modalSubtitle: string;
  steps: InstallGuideStep[];
  copyLinkRecommended: boolean;
  footnote?: string;
}

export const INSTALL_DISMISS_STORAGE_KEY = 'webill_pwa_install_dismissed_v1';
export const INSTALL_DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

function detectInAppBrowser(ua: string): string | null {
  if (/\bLine\//i.test(ua)) return 'LINE';
  if (/FBAN|FBAV|FB_IAB|Messenger/i.test(ua)) return 'Facebook';
  if (/Instagram/i.test(ua)) return 'Instagram';
  if (/BytedanceWebview|musical_ly|TikTok/i.test(ua)) return 'TikTok';
  if (/MicroMessenger/i.test(ua)) return 'WeChat';
  return null;
}

export function detectClientEnvironment(input: ClientEnvironmentInput): ClientEnvironment {
  const ua = (input.userAgent || '').trim();
  const platform = (input.platform || '').trim();
  const maxTouchPoints = input.maxTouchPoints ?? 0;
  const isStandalone = Boolean(input.isStandalone);

  // 1. OS detection (handle iPadOS 13+ reporting MacIntel with touch)
  let os: DetectedOs = 'unknown';
  if (/iPad/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1)) {
    os = 'ipados';
  } else if (/iPhone|iPod/i.test(ua)) {
    os = 'ios';
  } else if (/Android/i.test(ua)) {
    os = 'android';
  } else if (/Windows NT|Win32|Win64/i.test(ua)) {
    os = 'windows';
  } else if (/Macintosh|Mac OS X/i.test(ua)) {
    os = 'macos';
  } else if (/Linux|X11|CrOS/i.test(ua)) {
    os = 'linux';
  }

  const osLabels: Record<DetectedOs, string> = {
    ios: 'iPhone',
    ipados: 'iPad',
    android: 'Android',
    windows: 'Windows',
    macos: 'macOS',
    linux: 'Linux',
    unknown: 'อุปกรณ์ของคุณ',
  };

  // 2. Browser detection (order matters: in-app and specialized Chromium variants first)
  const inAppName = detectInAppBrowser(ua);
  let browser: DetectedBrowser = 'other';

  if (inAppName) {
    browser = 'in-app';
  } else if (/SamsungBrowser\//i.test(ua)) {
    browser = 'samsung';
  } else if (/EdgA\/|EdgiOS\/|Edg\//i.test(ua)) {
    browser = 'edge';
  } else if (/OPR\/|Opera|OPiOS\//i.test(ua)) {
    browser = 'opera';
  } else if (/FxiOS\/|Firefox\//i.test(ua)) {
    browser = 'firefox';
  } else if (/CriOS\/|Chrome\//i.test(ua)) {
    browser = 'chrome';
  } else if (/Safari\//i.test(ua)) {
    browser = 'safari';
  }

  const browserLabels: Record<DetectedBrowser, string> = {
    safari: 'Safari',
    chrome: 'Chrome',
    edge: 'Edge',
    samsung: 'Samsung Internet',
    firefox: 'Firefox',
    opera: 'Opera',
    'in-app': inAppName ? `เบราว์เซอร์ใน ${inAppName}` : 'เบราว์เซอร์ในแอป',
    other: 'เบราว์เซอร์',
  };

  const isMobile = os === 'ios' || os === 'ipados' || os === 'android';

  return {
    os,
    osLabel: osLabels[os],
    browser,
    browserLabel: browserLabels[browser],
    inAppName,
    isMobile,
    isStandalone,
  };
}

export function getInstallPlan(env: ClientEnvironment, hasNativePrompt: boolean): InstallPlan {
  const deviceBadge = `${env.osLabel} · ${env.browserLabel}`;

  if (env.isStandalone) {
    return {
      capability: 'installed',
      deviceBadge,
      bannerTitle: 'ติดตั้ง We Bill แล้ว',
      bannerSubtitle: 'กำลังใช้งานแบบแอปเต็มหน้าจอ',
      primaryButtonLabel: 'ติดตั้งแล้ว',
      canTriggerNative: false,
      shouldAutoShow: false,
      modalTitle: 'ติดตั้ง We Bill แล้ว',
      modalSubtitle: 'คุณกำลังใช้งาน We Bill ในโหมดแอปบนหน้าจอหลักอยู่แล้ว',
      steps: [],
      copyLinkRecommended: false,
    };
  }

  // Case 1: Native 1-click install available (Chrome / Edge / Samsung Internet / Opera on Android, Windows, macOS, Linux)
  if (hasNativePrompt) {
    return {
      capability: 'native-prompt',
      deviceBadge,
      bannerTitle: 'ติดตั้ง We Bill ลงหน้าจอ',
      bannerSubtitle: env.isMobile
        ? 'เปิดเร็วเต็มจอเหมือนแอปจริง และรับแจ้งเตือนได้ทันที'
        : 'เพิ่มไอคอนแอปลงเครื่อง เปิดใช้งานได้ในคลิกเดียว',
      primaryButtonLabel: 'ติดตั้งเลย',
      canTriggerNative: true,
      shouldAutoShow: true,
      modalTitle: 'ติดตั้ง We Bill ลงอุปกรณ์นี้',
      modalSubtitle: `ตรวจพบ ${deviceBadge} รองรับการติดตั้งแบบคลิกเดียว`,
      steps: [
        {
          title: 'กดปุ่ม "ติดตั้งเลย" ด้านล่าง',
          detail: 'เบราว์เซอร์จะแสดงหน้าต่างยืนยันการติดตั้งทันที',
          icon: 'download',
        },
        {
          title: 'กด "ติดตั้ง (Install)" เพื่อยืนยัน',
          detail: 'ไอคอน We Bill จะถูกเพิ่มลงบนหน้าจอของคุณอัตโนมัติ',
          icon: 'check',
        },
      ],
      copyLinkRecommended: false,
    };
  }

  // Case 2: In-app browser (LINE, Facebook, Instagram, TikTok)
  if (env.browser === 'in-app') {
    const isAppleMobile = env.os === 'ios' || env.os === 'ipados';
    const targetBrowser = isAppleMobile ? 'Safari' : 'Chrome';
    return {
      capability: 'in-app-browser',
      deviceBadge,
      bannerTitle: 'ติดตั้ง We Bill ลงหน้าจอ',
      bannerSubtitle: `เปิดลิงก์นี้ใน ${targetBrowser} ก่อนเพื่อติดตั้งเป็นแอป`,
      primaryButtonLabel: 'ดูวิธีเปิด',
      canTriggerNative: false,
      shouldAutoShow: true,
      modalTitle: `เปิดใน ${targetBrowser} เพื่อติดตั้งแอป`,
      modalSubtitle: `${env.inAppName || 'แอปนี้'} ไม่อนุญาตให้ติดตั้งแอปลงหน้าจอโดยตรง`,
      steps: [
        {
          title: `แตะปุ่มเมนูมุมจอของ ${env.inAppName || 'แอป'} แล้วเลือก "เปิดใน ${targetBrowser}"`,
          detail: 'หรือกดปุ่มคัดลอกลิงก์ด้านล่างแล้วนำไปวางในเบราว์เซอร์',
          icon: 'external',
        },
        isAppleMobile
          ? {
              title: 'เมื่อเปิดใน Safari แล้ว แตะปุ่มแชร์ (สี่เหลี่ยมมีลูกศรขึ้น)',
              detail: 'เลื่อนลงแล้วเลือก "เพิ่มไปยังหน้าจอโฮม (Add to Home Screen)"',
              icon: 'share',
            }
          : {
              title: 'เมื่อเปิดใน Chrome แล้ว กดปุ่ม "ติดตั้งเลย" ที่เด้งขึ้นมา',
              detail: 'หรือแตะเมนู ⋮ มุมขวาบน แล้วเลือก "ติดตั้งแอป"',
              icon: 'download',
            },
      ],
      copyLinkRecommended: true,
    };
  }

  // Case 3: iOS / iPadOS Safari
  const isAppleMobile = env.os === 'ios' || env.os === 'ipados';
  if (isAppleMobile && env.browser === 'safari') {
    return {
      capability: 'ios-safari',
      deviceBadge,
      bannerTitle: 'เพิ่ม We Bill ลงหน้าจอโฮม',
      bannerSubtitle: 'ใช้งานเต็มจอ + เปิดแจ้งเตือน Push บน iPhone/iPad ได้',
      primaryButtonLabel: 'วิธีติดตั้ง',
      canTriggerNative: false,
      shouldAutoShow: true,
      modalTitle: `ติดตั้ง We Bill บน ${env.osLabel}`,
      modalSubtitle: 'Safari บน iOS ต้องเพิ่มผ่านปุ่มแชร์ (ทำครั้งเดียว 3 วินาที)',
      steps: [
        {
          title: 'แตะปุ่ม "แชร์" (สี่เหลี่ยมมีลูกศรชี้ขึ้น)',
          detail: env.os === 'ipados' ? 'อยู่ที่แถบด้านบนขวาของ Safari' : 'อยู่ที่แถบด้านล่างกลางของ Safari',
          icon: 'share',
        },
        {
          title: 'เลื่อนลงแล้วเลือก "เพิ่มไปยังหน้าจอโฮม"',
          detail: 'ภาษาอังกฤษคือ "Add to Home Screen"',
          icon: 'plus',
        },
        {
          title: 'แตะ "เพิ่ม (Add)" มุมขวาบน',
          detail: 'ไอคอน We Bill จะปรากฏบนหน้าจอโฮมและเปิดเต็มจอได้ทันที',
          icon: 'check',
        },
      ],
      copyLinkRecommended: false,
      footnote: 'หลังติดตั้งแล้ว แนะนำให้เปิดแอปจากไอคอนหน้าจอโฮมเพื่อเปิดรับแจ้งเตือน Push',
    };
  }

  // Case 4: iOS / iPadOS non-Safari browser (Chrome, Edge, Firefox, Opera)
  if (isAppleMobile) {
    return {
      capability: 'ios-other-browser',
      deviceBadge,
      bannerTitle: 'เพิ่ม We Bill ลงหน้าจอโฮม',
      bannerSubtitle: `แตะปุ่มแชร์ใน ${env.browserLabel} หรือเปิดใน Safari เพื่อติดตั้ง`,
      primaryButtonLabel: 'วิธีติดตั้ง',
      canTriggerNative: false,
      shouldAutoShow: true,
      modalTitle: `ติดตั้ง We Bill บน ${env.osLabel} (${env.browserLabel})`,
      modalSubtitle: 'iOS 16.4 ขึ้นไปรองรับการเพิ่มลงหน้าจอโฮมจากเมนูแชร์',
      steps: [
        {
          title: `แตะปุ่ม "แชร์" (สี่เหลี่ยมมีลูกศรขึ้น) ในแถบ ${env.browserLabel}`,
          detail: 'อยู่ที่แถบที่อยู่ด้านบนขวาหรือแถบเมนูด้านล่าง',
          icon: 'share',
        },
        {
          title: 'เลือก "เพิ่มไปยังหน้าจอโฮม (Add to Home Screen)"',
          detail: 'หากไม่พบเมนูนี้ ให้คัดลอกลิงก์แล้วเปิดใน Safari แทน',
          icon: 'plus',
        },
        {
          title: 'แตะ "เพิ่ม (Add)" เพื่อยืนยัน',
          detail: 'เปิดใช้งาน We Bill จากไอคอนบนหน้าจอโฮมได้ทันที',
          icon: 'check',
        },
      ],
      copyLinkRecommended: true,
    };
  }

  // Case 5: macOS Safari
  if (env.os === 'macos' && env.browser === 'safari') {
    return {
      capability: 'macos-safari',
      deviceBadge,
      bannerTitle: 'เพิ่ม We Bill ลง Dock',
      bannerSubtitle: 'เปิดใช้งานเหมือนแอป macOS แยกหน้าต่างได้ทันที',
      primaryButtonLabel: 'วิธีติดตั้ง',
      canTriggerNative: false,
      shouldAutoShow: true,
      modalTitle: 'ติดตั้ง We Bill บน macOS Safari',
      modalSubtitle: 'Safari บน macOS Sonoma ขึ้นไปเพิ่มเว็บแอปลง Dock ได้โดยตรง',
      steps: [
        {
          title: 'คลิกปุ่มแชร์มุมขวาบน หรือเมนู "ไฟล์ (File)" ด้านบนจอ',
          detail: 'เลือกคำสั่ง "เพิ่มไปยัง Dock (Add to Dock)"',
          icon: 'share',
        },
        {
          title: 'กด "เพิ่ม (Add)" เพื่อยืนยัน',
          detail: 'แอป We Bill จะแสดงบน Dock และ Launchpad ทันที',
          icon: 'check',
        },
      ],
      copyLinkRecommended: false,
    };
  }

  // Case 6: Android Firefox / Samsung / Desktop Chrome/Edge/Firefox when beforeinstallprompt has not fired yet
  if (env.os === 'android') {
    const isFirefox = env.browser === 'firefox';
    const isSamsung = env.browser === 'samsung';
    return {
      capability: 'manual-guide',
      deviceBadge,
      bannerTitle: 'ติดตั้ง We Bill ลงหน้าจอ',
      bannerSubtitle: `เพิ่มผ่านเมนูของ ${env.browserLabel} เพื่อเปิดเต็มจอได้ทันที`,
      primaryButtonLabel: 'วิธีติดตั้ง',
      canTriggerNative: false,
      shouldAutoShow: true,
      modalTitle: `ติดตั้ง We Bill บน Android (${env.browserLabel})`,
      modalSubtitle: 'ทำตาม 2 ขั้นตอนนี้เพื่อเพิ่มไอคอนลงหน้าจอหลัก',
      steps: isSamsung
        ? [
            {
              title: 'แตะไอคอนลูกศรลงที่แถบที่อยู่ หรือแตะเมนู ☰ มุมขวาล่าง',
              detail: 'เลือก "เพิ่มหน้าเว็บไปยัง (Add page to)" > "หน้าจอหลัก (Home screen)"',
              icon: 'menu',
            },
            {
              title: 'แตะ "เพิ่ม (Add)" เพื่อยืนยัน',
              detail: 'ไอคอน We Bill จะปรากฏบนหน้าจอหลักทันที',
              icon: 'check',
            },
          ]
        : [
            {
              title: 'แตะเมนู ⋮ ที่มุมขวาบนของเบราว์เซอร์',
              detail: isFirefox
                ? 'เลือก "ติดตั้ง (Install)" หรือ "เพิ่มลงหน้าจอหลัก"'
                : 'เลือก "ติดตั้งแอป (Install app)" หรือ "เพิ่มลงหน้าจอหลัก"',
              icon: 'menu',
            },
            {
              title: 'กด "ติดตั้ง (Install)" เพื่อยืนยัน',
              detail: 'ไอคอน We Bill จะปรากฏบนหน้าจอหลักทันที',
              icon: 'check',
            },
          ],
      copyLinkRecommended: false,
    };
  }

  // Desktop Chrome / Edge / Firefox / Other fallback
  const isChromiumDesktop = env.browser === 'chrome' || env.browser === 'edge' || env.browser === 'opera';
  return {
    capability: 'manual-guide',
    deviceBadge,
    bannerTitle: 'ติดตั้ง We Bill บนเครื่องนี้',
    bannerSubtitle: isChromiumDesktop
      ? `กดไอคอนติดตั้งที่แถบ URL ของ ${env.browserLabel} เพื่อเปิดเป็นแอป`
      : 'รองรับการติดตั้งเป็นแอปเต็มหน้าจอผ่าน Chrome หรือ Edge',
    primaryButtonLabel: 'วิธีติดตั้ง',
    canTriggerNative: false,
    shouldAutoShow: isChromiumDesktop,
    modalTitle: `ติดตั้ง We Bill บน ${deviceBadge}`,
    modalSubtitle: isChromiumDesktop
      ? 'หากปุ่มติดตั้งอัตโนมัติยังไม่แสดง สามารถติดตั้งจากแถบที่อยู่ได้ทันที'
      : `${env.browserLabel} บนเดสก์ท็อปยังไม่รองรับการติดตั้ง PWA โดยตรง`,
    steps: isChromiumDesktop
      ? [
          {
            title: `มองหาไอคอน "ติดตั้ง" ที่ด้านขวาของแถบที่อยู่ (URL) ใน ${env.browserLabel}`,
            detail:
              env.browser === 'edge'
                ? 'หรือเปิดเมนู ⋯ > แอป (Apps) > ติดตั้งไซต์นี้เป็นแอป'
                : 'หรือเปิดเมนู ⋮ > บันทึกและแชร์ (Cast, save, and share) > ติดตั้ง We Bill',
            icon: 'download',
          },
          {
            title: 'คลิก "ติดตั้ง (Install)" เพื่อยืนยัน',
            detail: 'We Bill จะเปิดในหน้าต่างแอปแยกและปักหมุดบนหน้าจอได้',
            icon: 'check',
          },
        ]
      : [
          {
            title: 'เปิดลิงก์นี้ด้วย Chrome หรือ Microsoft Edge',
            detail: 'กดคัดลอกลิงก์ด้านล่างแล้วนำไปวางใน Chrome หรือ Edge',
            icon: 'external',
          },
          {
            title: 'กดปุ่ม "ติดตั้งเลย" เมื่อเปิดหน้าเว็บ',
            detail: 'ระบบจะติดตั้ง We Bill ลงเครื่องให้โดยอัตโนมัติ',
            icon: 'download',
          },
        ],
    copyLinkRecommended: !isChromiumDesktop,
  };
}

export function isDismissedRecently(
  storedTimestamp: string | null | undefined,
  nowMs: number = Date.now(),
  cooldownMs: number = INSTALL_DISMISS_COOLDOWN_MS
): boolean {
  if (!storedTimestamp) return false;
  const parsed = Number(storedTimestamp);
  if (!Number.isFinite(parsed) || parsed <= 0) return false;
  const elapsed = nowMs - parsed;
  return elapsed >= 0 && elapsed < cooldownMs;
}
