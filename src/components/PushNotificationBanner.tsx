import React, { useEffect } from 'react';
import { Bell, X } from 'lucide-react';
import type { NotificationItem } from '../types/banking';

interface PushNotificationBannerProps {
  notification: NotificationItem | null;
  onDismiss: () => void;
}

function playNotificationChime() {
  try {
    if (typeof window === 'undefined') return;
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(587.33, ctx.currentTime);
    osc.frequency.setValueAtTime(880, ctx.currentTime + 0.08);
    gain.gain.setValueAtTime(0.18, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.4);
  } catch {
    // Ignore audio restrictions
  }
}

export const PushNotificationBanner: React.FC<PushNotificationBannerProps> = ({
  notification,
  onDismiss,
}) => {
  useEffect(() => {
    if (!notification) return;
    playNotificationChime();
    if (typeof window !== 'undefined') {
      try {
        if ('vibrate' in navigator) {
          navigator.vibrate([50, 40, 70]);
        }
      } catch {
        // Ignore
      }
    }
    const timer = window.setTimeout(() => {
      onDismiss();
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [notification, onDismiss]);

  if (!notification) return null;

  return (
    <div className="fixed top-4 left-4 right-4 z-50 max-w-sm mx-auto animate-slideDown pointer-events-auto">
      <div className="bg-white rounded-2xl shadow-[0_10px_30px_rgba(15,23,42,0.12)] border border-amber-200/90 p-4 flex items-start gap-3 backdrop-blur-md bg-white/95">
        <div className="w-10 h-10 rounded-xl bg-[#F5EBDD] text-[#BA7E44] flex items-center justify-center shrink-0 mt-0.5 shadow-inner">
          <Bell className="w-5 h-5 animate-bounce" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-[#BA7E44] uppercase tracking-wider">
              ⚡ Push Notification
            </span>
            <span className="text-[10px] text-gray-400 font-mono">{notification.time}</span>
          </div>
          <h4 className="text-[14px] font-bold text-[#1A1D23] mt-0.5 truncate">
            {notification.title}
          </h4>
          <p className="text-[12.5px] text-gray-600 mt-0.5 leading-relaxed">
            {notification.body}
          </p>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-500 flex items-center justify-center shrink-0 transition-colors"
          aria-label="Dismiss notification"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
