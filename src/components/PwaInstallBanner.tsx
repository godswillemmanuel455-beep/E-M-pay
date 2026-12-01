import React, { useEffect, useState } from 'react';
import { Download, Smartphone, X, CheckCircle2 } from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export const PwaInstallBanner: React.FC = () => {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [showAndroidApkModal, setShowAndroidApkModal] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  if (isInstalled || dismissed) return null;

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      if (outcome === 'accepted') {
        setIsInstalled(true);
        setDeferredPrompt(null);
      }
    } else {
      setShowAndroidApkModal(true);
    }
  };

  return (
    <>
      <div className="bg-gradient-to-r from-[#1A1D23] to-[#2D333B] text-white px-4 py-2.5 flex items-center justify-between gap-3 text-xs md:text-sm shadow-sm z-40">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#BA7E44] text-white flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="font-bold truncate">Install FastDL Bank &amp; E&amp;M Pay App</div>
            <div className="text-[11px] text-gray-300 truncate">
              Add to home screen or download Android APK installer for instant access.
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleInstallClick()}
            className="px-3.5 py-1.5 rounded-lg bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Install / APK</span>
          </button>
          <button
            type="button"
            onClick={() => setDismissed(true)}
            aria-label="Dismiss banner"
            className="w-7 h-7 rounded-lg hover:bg-white/10 flex items-center justify-center text-gray-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {showAndroidApkModal && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-3xl bg-white p-6 text-[#1A1D23] shadow-2xl space-y-4 animate-in fade-in zoom-in duration-200">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-[#F5EBDD] text-[#9C6230] flex items-center justify-center">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-[#1A1D23]">Android APK &amp; PWA Installer</h3>
                  <p className="text-[11px] text-gray-500">FastDL Bank v2.8 · Official Release</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAndroidApkModal(false)}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs text-gray-600">
              <div className="p-3 rounded-2xl bg-[#FAF5EE] border border-[#BA7E44]/20 space-y-1.5">
                <div className="font-bold text-[#9C6230] flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-[#BA7E44]" />
                  Option 1: Install Progressive Web App (PWA)
                </div>
                <p className="text-gray-600 leading-relaxed">
                  In Google Chrome (Android or Desktop), tap the browser menu (three dots <strong>⋮</strong>) and select <strong>&quot;Install app&quot;</strong> or <strong>&quot;Add to Home Screen&quot;</strong> for instant native app launcher experience.
                </p>
              </div>

              <div className="p-3 rounded-2xl bg-gray-50 border border-gray-200 space-y-1.5">
                <div className="font-bold text-[#1A1D23] flex items-center gap-1.5">
                  <Download className="w-4 h-4 text-[#BA7E44]" />
                  Option 2: Download Android APK Package
                </div>
                <p className="text-gray-600 leading-relaxed">
                  Build and install the standalone Android APK on any Android phone. All features (Marketplace, Live GPS, 4-digit PIN, Email OTP, and E&amp;M Pay transfers) are fully bundled.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => {
                  setShowAndroidApkModal(false);
                  if (deferredPrompt) {
                    void deferredPrompt.prompt();
                  } else {
                    window.alert('To install, open Chrome menu (⋮) and select "Install App" or "Add to Home Screen".');
                  }
                }}
                className="h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
              >
                <Download className="w-4 h-4" />
                <span>Trigger Browser Install</span>
              </button>
              <button
                type="button"
                onClick={() => setShowAndroidApkModal(false)}
                className="h-11 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-bold"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
