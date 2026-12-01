export async function ensureNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }
  try {
    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    return reg;
  } catch {
    return null;
  }
}

export async function requestPhoneNotificationPermission(): Promise<NotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'granted';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  if (Notification.permission !== 'denied') {
    try {
      return await Notification.requestPermission();
    } catch {
      return Notification.permission;
    }
  }
  return Notification.permission;
}

function playSubtleBankAlertChime(): void {
  if (typeof window === 'undefined') return;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(660, now);
    osc1.frequency.exponentialRampToValueAtTime(880, now + 0.11);

    gain1.gain.setValueAtTime(0.0001, now);
    gain1.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain1.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.25);

    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 350);
  } catch {
    // Audio playback blocked before interaction or unsupported
  }
}

export async function dispatchPhoneNotification(params: {
  title: string;
  body: string;
  tag?: string;
}): Promise<boolean> {
  if (typeof window === 'undefined') {
    return false;
  }

  const tag = params.tag || `empay_${Date.now()}`;

  // 1. Trigger Native OS Phone Notification via Service Worker (appears in system notification tray with app logo)
  try {
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.ready;
      if (reg && reg.active) {
        reg.active.postMessage({
          type: 'SHOW_NOTIFICATION',
          title: params.title,
          body: params.body,
          tag,
        });
      } else if (reg && 'showNotification' in reg) {
        await reg.showNotification(params.title, {
          body: params.body,
          icon: '/app-logo-192.png',
          badge: '/app-logo-192.png',
          tag,
          vibrate: [180, 90, 180],
        } as unknown as NotificationOptions);
      }
    }
  } catch {
    // Fallback if SW not active
  }

  // 2. Dispatch to Android APK WebView bridge when running inside an APK wrapper
  try {
    const win = window as unknown as {
      Android?: {
        showNotification?: (title: string, body: string) => void;
        showBankNotification?: (title: string, body: string) => void;
      };
      AndroidInterface?: {
        showBankNotification?: (title: string, body: string) => void;
      };
      ReactNativeWebView?: {
        postMessage?: (payload: string) => void;
      };
    };

    if (typeof win.Android?.showNotification === 'function') {
      win.Android.showNotification(params.title, params.body);
    } else if (typeof win.Android?.showBankNotification === 'function') {
      win.Android.showBankNotification(params.title, params.body);
    } else if (typeof win.AndroidInterface?.showBankNotification === 'function') {
      win.AndroidInterface.showBankNotification(params.title, params.body);
    } else if (typeof win.ReactNativeWebView?.postMessage === 'function') {
      win.ReactNativeWebView.postMessage(
        JSON.stringify({
          type: 'EMPAY_BANK_NOTIFICATION',
          title: params.title,
          body: params.body,
          tag,
        })
      );
    }
  } catch {
    // Ignore optional native bridge errors
  }

  // 3. Dispatch in-app E&M Pay alert banner
  window.dispatchEvent(
    new CustomEvent('empay:bank-alert', {
      detail: {
        id: tag,
        title: params.title,
        body: params.body,
        timestamp: Date.now(),
      },
    })
  );

  playSubtleBankAlertChime();

  if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
    try {
      navigator.vibrate([50, 35, 80]);
    } catch {
      // Ignore vibration errors
    }
  }

  return true;
}
