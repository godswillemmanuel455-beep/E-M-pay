import React, { useEffect, useState } from 'react';
import { Bell, X } from 'lucide-react';

export interface BankAlertDetail {
  id: string;
  title: string;
  body: string;
  timestamp: number;
}

interface BankAlertBannerProps {
  onOpenNotifications?: () => void;
}

export const BankAlertBanner: React.FC<BankAlertBannerProps> = ({ onOpenNotifications }) => {
  const [alerts, setAlerts] = useState<BankAlertDetail[]>([]);

  useEffect(() => {
    const handleAlert = (event: Event) => {
      const custom = event as CustomEvent<BankAlertDetail>;
      if (!custom.detail || !custom.detail.title) return;
      const item: BankAlertDetail = {
        id: custom.detail.id || `alert_${Date.now()}`,
        title: custom.detail.title,
        body: custom.detail.body || '',
        timestamp: custom.detail.timestamp || Date.now(),
      };

      setAlerts((prev) => [item, ...prev.filter((a) => a.id !== item.id)].slice(0, 2));

      window.setTimeout(() => {
        setAlerts((prev) => prev.filter((a) => a.id !== item.id));
      }, 5500);
    };

    window.addEventListener('empay:bank-alert', handleAlert);
    return () => window.removeEventListener('empay:bank-alert', handleAlert);
  }, []);

  if (alerts.length === 0) return null;

  return (
    <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[120] w-[calc(100%-24px)] max-w-md space-y-2 pointer-events-none select-none">
      {alerts.map((alert) => (
        <div
          key={alert.id}
          onClick={() => {
            setAlerts((prev) => prev.filter((a) => a.id !== alert.id));
            if (onOpenNotifications) onOpenNotifications();
          }}
          className="pointer-events-auto w-full rounded-2xl bg-white/98 backdrop-blur-md border border-[#BA7E44]/25 shadow-[0_10px_30px_rgba(15,23,42,0.16)] px-3.5 py-3 flex items-start gap-3 cursor-pointer active:scale-[0.99] transition-transform"
        >
          <div className="w-10 h-10 rounded-xl bg-[#FAF7F2] border border-[#EBDDC9] flex items-center justify-center shrink-0 overflow-hidden shadow-xs">
            <img
              src="/app-logo-192.png"
              alt="E&M Pay"
              className="w-8 h-8 object-contain"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
            <Bell className="w-4 h-4 text-[#BA7E44] hidden" />
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-[#BA7E44]">
                E&amp;M Pay
              </span>
              <span className="text-[10px] font-medium text-gray-400">Now</span>
            </div>
            <div className="text-[13px] font-bold text-[#1A1D23] leading-snug truncate mt-0.5">
              {alert.title}
            </div>
            <p className="text-[11.5px] text-gray-600 leading-snug line-clamp-2 mt-0.5">
              {alert.body}
            </p>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setAlerts((prev) => prev.filter((a) => a.id !== alert.id));
            }}
            aria-label="Dismiss notification"
            className="w-6 h-6 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-500 flex items-center justify-center shrink-0 mt-0.5"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
};
