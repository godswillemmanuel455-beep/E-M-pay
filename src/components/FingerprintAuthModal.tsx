import React, { useState } from 'react';
import { Fingerprint, Lock, ShieldCheck, X } from 'lucide-react';

interface FingerprintAuthModalProps {
  title: string;
  subtitle: string;
  amountLabel?: string;
  onSuccess: () => void;
  onClose: () => void;
  onFallbackToPin: () => void;
}

export const FingerprintAuthModal: React.FC<FingerprintAuthModalProps> = ({
  title,
  subtitle,
  amountLabel,
  onSuccess,
  onClose,
  onFallbackToPin,
}) => {
  const [scanning, setScanning] = useState(false);
  const [success, setSuccess] = useState(false);
  const [error, setError] = useState('');

  const handleTriggerFingerprint = () => {
    if (scanning || success) return;
    setScanning(true);
    setError('');

    // Simulate OPay biometric fingerprint sensor authentication scan
    setTimeout(() => {
      setScanning(false);
      setSuccess(true);
      if (typeof window !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(50);
        } catch {
          // Ignore
        }
      }
      setTimeout(() => {
        onSuccess();
      }, 700);
    }, 1100);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn">
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl p-6 flex flex-col items-center text-center relative animate-slideUp">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="w-14 h-14 rounded-2xl bg-[#E5F7EF] text-[#10B981] flex items-center justify-center mb-4 mt-2 shadow-sm">
          <ShieldCheck className="w-7 h-7" />
        </div>

        <h3 className="text-lg font-bold text-[#1A1D23]">{title}</h3>
        <p className="text-xs text-gray-500 mt-1 max-w-[280px]">{subtitle}</p>

        {amountLabel && (
          <div className="my-4 px-4 py-2 rounded-2xl bg-[#F4F6F8] text-[#1A1D23] font-bold text-lg tabular-nums">
            {amountLabel}
          </div>
        )}

        <div className="my-8 flex flex-col items-center justify-center">
          <button
            type="button"
            onClick={handleTriggerFingerprint}
            disabled={success || scanning}
            className={`w-24 h-24 rounded-full flex items-center justify-center transition-all shadow-lg active:scale-95 ${
              success
                ? 'bg-[#10B981] text-white shadow-[#10B981]/30'
                : scanning
                ? 'bg-[#BA7E44] text-white animate-pulse shadow-[#BA7E44]/30'
                : 'bg-[#F5EBDD] text-[#9C6230] hover:bg-[#EEDFCC] shadow-amber-900/10'
            }`}
          >
            {success ? (
              <ShieldCheck className="w-12 h-12 stroke-[2.2]" />
            ) : (
              <Fingerprint className={`w-12 h-12 stroke-[1.8] ${scanning ? 'animate-bounce' : ''}`} />
            )}
          </button>
          <p className="text-xs font-semibold text-gray-600 mt-4">
            {success
              ? 'Fingerprint Verified Successfully!'
              : scanning
              ? 'Scanning biometric sensor...'
              : 'Touch fingerprint sensor to verify'}
          </p>
        </div>

        {error && <p className="text-xs text-red-500 font-medium mb-3">{error}</p>}

        <div className="w-full pt-4 border-t border-gray-100 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onFallbackToPin}
            className="w-full py-3 rounded-xl bg-gray-100 hover:bg-gray-200 text-[#1A1D23] text-xs font-bold transition-colors flex items-center justify-center gap-2"
          >
            <Lock className="w-3.5 h-3.5" />
            Use 4-Digit PIN Instead
          </button>
        </div>
      </div>
    </div>
  );
};
