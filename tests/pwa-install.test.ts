import { describe, expect, it } from 'vitest';
import {
  INSTALL_DISMISS_COOLDOWN_MS,
  detectClientEnvironment,
  getInstallPlan,
  isDismissedRecently,
} from '@/lib/pwa-install';

describe('detectClientEnvironment & getInstallPlan', () => {
  it('detects Android Chrome with native 1-click install prompt', () => {
    const env = detectClientEnvironment({
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    });

    expect(env.os).toBe('android');
    expect(env.browser).toBe('chrome');
    expect(env.isMobile).toBe(true);

    const plan = getInstallPlan(env, true);
    expect(plan.capability).toBe('native-prompt');
    expect(plan.canTriggerNative).toBe(true);
    expect(plan.shouldAutoShow).toBe(true);
    expect(plan.primaryButtonLabel).toBe('ติดตั้งเลย');
    expect(plan.deviceBadge).toBe('Android · Chrome');
  });

  it('detects Windows Microsoft Edge before Chrome and supports native install', () => {
    const env = detectClientEnvironment({
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
    });

    expect(env.os).toBe('windows');
    expect(env.browser).toBe('edge');
    expect(env.isMobile).toBe(false);

    const plan = getInstallPlan(env, true);
    expect(plan.capability).toBe('native-prompt');
    expect(plan.deviceBadge).toBe('Windows · Edge');
  });

  it('detects iPhone Safari and provides iOS Add to Home Screen steps', () => {
    const env = detectClientEnvironment({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
    });

    expect(env.os).toBe('ios');
    expect(env.browser).toBe('safari');

    const plan = getInstallPlan(env, false);
    expect(plan.capability).toBe('ios-safari');
    expect(plan.canTriggerNative).toBe(false);
    expect(plan.shouldAutoShow).toBe(true);
    expect(plan.deviceBadge).toBe('iPhone · Safari');
    expect(plan.steps).toHaveLength(3);
    expect(plan.steps[1].title).toContain('เพิ่มไปยังหน้าจอโฮม');
  });

  it('detects iPadOS reporting MacIntel with touch points', () => {
    const env = detectClientEnvironment({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 5,
    });

    expect(env.os).toBe('ipados');
    expect(env.browser).toBe('safari');

    const plan = getInstallPlan(env, false);
    expect(plan.capability).toBe('ios-safari');
    expect(plan.deviceBadge).toBe('iPad · Safari');
  });

  it('detects iOS Chrome (CriOS) and advises Share or Safari fallback', () => {
    const env = detectClientEnvironment({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
    });

    expect(env.os).toBe('ios');
    expect(env.browser).toBe('chrome');

    const plan = getInstallPlan(env, false);
    expect(plan.capability).toBe('ios-other-browser');
    expect(plan.copyLinkRecommended).toBe(true);
  });

  it('detects LINE in-app browser on iOS and Android with copy-link guidance', () => {
    const iosLine = detectClientEnvironment({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.19.0',
    });
    const iosPlan = getInstallPlan(iosLine, false);
    expect(iosLine.browser).toBe('in-app');
    expect(iosLine.inAppName).toBe('LINE');
    expect(iosPlan.capability).toBe('in-app-browser');
    expect(iosPlan.modalTitle).toContain('Safari');
    expect(iosPlan.copyLinkRecommended).toBe(true);

    const androidFb = detectClientEnvironment({
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36 [FBAN/FB4A;FBAV/490.0.0.0;]',
    });
    const androidPlan = getInstallPlan(androidFb, false);
    expect(androidFb.inAppName).toBe('Facebook');
    expect(androidPlan.capability).toBe('in-app-browser');
    expect(androidPlan.modalTitle).toContain('Chrome');
  });

  it('detects macOS Safari and recommends Add to Dock', () => {
    const env = detectClientEnvironment({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
      platform: 'MacIntel',
      maxTouchPoints: 0,
    });

    expect(env.os).toBe('macos');
    expect(env.browser).toBe('safari');
    const plan = getInstallPlan(env, false);
    expect(plan.capability).toBe('macos-safari');
    expect(plan.bannerTitle).toContain('Dock');
  });

  it('hides auto prompt when already running in standalone mode', () => {
    const env = detectClientEnvironment({
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      isStandalone: true,
    });

    const plan = getInstallPlan(env, true);
    expect(plan.capability).toBe('installed');
    expect(plan.shouldAutoShow).toBe(false);
    expect(plan.canTriggerNative).toBe(false);
  });

  it('enforces dismiss cooldown accurately', () => {
    const now = 1_750_000_000_000;
    expect(isDismissedRecently(null, now)).toBe(false);
    expect(isDismissedRecently('not-a-number', now)).toBe(false);
    expect(isDismissedRecently(String(now - 60_000), now)).toBe(true);
    expect(isDismissedRecently(String(now - INSTALL_DISMISS_COOLDOWN_MS - 1), now)).toBe(false);
  });
});
