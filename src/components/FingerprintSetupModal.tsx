import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Fingerprint,
  Loader2,
  Lock,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import { verifyPinApi } from '../utils/authApi';
import {
  checkBiometricSupport,
  enrollPhoneFingerprint,
  type BiometricSupportInfo,
} from '../utils/biometric';
import type { UserProfile, UserSettingsPreferences } from '../types/banking';

interface FingerprintSetupModalProps {
  profile: UserProfile;
  onUpdateProfile: (patch: Partial<UserProfile>) => void;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

export const FingerprintSetupModal: React.FC<FingerprintSetupModalProps> = ({
  profile,
  onUpdateProfile,
  onClose,
  onNotify,
}) => {
  const [step, setStep] = useState<'pin' | 'scan' | 'preferences' | 'done'>('pin');
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [verifyingPin, setVerifyingPin] = useState(false);

  const [supportInfo, setSupportInfo] = useState<BiometricSupportInfo>({
    supported: true,
    platformSensorAvailable: true,
    inIframe: false,
  });
  const [isScanning, setIsScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [enrolledCredentialId, setEnrolledCredentialId] = useState<string | undefined>(
    profile.preferences?.biometricCredentialId
  );
  const [enrolledMode, setEnrolledMode] = useState<'hardware' | 'preview'>(
    profile.preferences?.biometricHardwareMode ?? 'hardware'
  );

  // User configuration toggles
  const [enableForLogin, setEnableForLogin] = useState(
    profile.preferences?.biometricLoginEnabled ?? true
  );
  const [enableForTransfer, setEnableForTransfer] = useState(
    profile.preferences?.biometricTransferEnabled ?? true
  );

  useEffect(() => {
    void checkBiometricSupport().then(setSupportInfo);
  }, []);

  const handleVerifyPin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pin.length !== 4 || verifyingPin) return;
    setVerifyingPin(true);
    setPinError('');

    try {
      const res = await verifyPinApi(pin);
      if (res.ok) {
        setStep('scan');
      } else {
        setPinError(res.data.error || 'Incorrect 4-digit PIN. Please try again.');
        setPin('');
      }
    } catch {
      setPinError('Could not verify PIN. Please try again.');
    } finally {
      setVerifyingPin(false);
    }
  };

  const handleScanPhoneFingerprint = async () => {
    if (isScanning) return;
    setIsScanning(true);
    setScanError('');

    if (typeof window !== 'undefined' && 'vibrate' in navigator) {
      try {
        navigator.vibrate(40);
      } catch {
        // Ignore
      }
    }

    const result = await enrollPhoneFingerprint({
      normalizedPhone: profile.normalizedPhone,
      displayName: profile.fullName || profile.firstName || 'E&M Pay Wallet',
      phoneLabel: profile.phone,
    });

    setIsScanning(false);

    if (result.ok) {
      setEnrolledCredentialId(result.credentialId);
      setEnrolledMode('hardware');
      if (typeof window !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate([50, 80, 50]);
        } catch {
          // Ignore
        }
      }
      setStep('preferences');
      return;
    }

    setScanError(
      result.error || 'Could not read your phone fingerprint sensor. Please try again.'
    );
  };

  const handleSaveActivation = () => {
    const updatedPreferences: UserSettingsPreferences = {
      ...(profile.preferences || {}),
      biometricLoginEnabled: enableForLogin,
      biometricTransferEnabled: enableForTransfer,
      appLockOnLaunch: enableForLogin ? true : (profile.preferences?.appLockOnLaunch ?? false),
      biometricCredentialId: enrolledCredentialId,
      biometricHardwareMode: enrolledMode,
      biometricEnrolledAt: new Date().toISOString(),
    };

    onUpdateProfile({
      biometricsEnabled: enableForLogin || enableForTransfer,
      preferences: updatedPreferences,
    });

    setStep('done');
    if (onNotify) {
      onNotify(
        enrolledMode === 'hardware'
          ? 'Phone fingerprint authentication successfully activated!'
          : 'In-app biometric mode activated for preview testing.'
      );
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/55 flex items-center justify-center p-4 select-none">
      <div className="w-full max-w-sm bg-white rounded-3xl shadow-2xl p-6 relative animate-fadeIn flex flex-col items-center text-center">
        <button
          type="button"
          onClick={onClose}
          className="absolute top-4 right-4 w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-500 flex items-center justify-center transition-colors"
          aria-label="Close"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Step 1: PIN Authorization */}
        {step === 'pin' && (
          <div className="w-full space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-[#F5EBDD] text-[#BA7E44] flex items-center justify-center mx-auto shadow-sm">
              <Lock className="w-7 h-7" />
            </div>
            <div>
              <h3 className="text-[17px] font-bold text-[#1A1D23]">
                Authorize Phone Fingerprint
              </h3>
              <p className="text-xs text-gray-500 mt-1">
                Enter your 4-digit security PIN first to link your phone&apos;s fingerprint sensor.
              </p>
            </div>

            <form onSubmit={handleVerifyPin} className="space-y-4 pt-2">
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                autoFocus
                value={pin}
                onChange={(e) => {
                  setPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                  setPinError('');
                }}
                placeholder="••••"
                className="w-full h-12 px-4 rounded-xl bg-[#F4F6F8] text-center text-xl font-bold tracking-[0.5em] font-mono-tabular text-[#1A1D23] outline-none focus:ring-2 focus:ring-[#BA7E44]"
              />

              {pinError && (
                <div className="text-xs text-red-600 font-medium flex items-center justify-center gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{pinError}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={pin.length !== 4 || verifyingPin}
                className="w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:bg-[#EBDDC9] disabled:text-gray-500 text-white text-xs font-bold transition-all shadow-md flex items-center justify-center gap-2"
              >
                {verifyingPin ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Verifying PIN...
                  </>
                ) : (
                  'Continue to Phone Fingerprint'
                )}
              </button>
            </form>
          </div>
        )}

        {/* Step 2: Native Phone Fingerprint Prompt */}
        {step === 'scan' && (
          <div className="w-full space-y-4">
            <div className="pt-2 flex flex-col items-center">
              <button
                type="button"
                onClick={() => void handleScanPhoneFingerprint()}
                disabled={isScanning}
                className={`w-24 h-24 rounded-full flex items-center justify-center transition-all border-4 ${
                  isScanning
                    ? 'bg-[#BA7E44] border-[#EBDDC9] text-white scale-95 shadow-lg shadow-[#BA7E44]/30'
                    : 'bg-[#F5EBDD] border-[#EBDDC9] text-[#9C6230] hover:scale-105'
                }`}
              >
                {isScanning ? (
                  <Loader2 className="w-10 h-10 animate-spin" />
                ) : (
                  <Fingerprint className="w-11 h-11" />
                )}
              </button>
            </div>

            <div>
              <div
                className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold ${
                  supportInfo.platformSensorAvailable
                    ? 'bg-emerald-50 text-emerald-700'
                    : 'bg-amber-50 text-amber-700'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                {supportInfo.platformSensorAvailable
                  ? 'Phone Biometric Sensor Ready'
                  : 'Checking Device Biometric Support'}
              </div>
              <h3 className="text-[17px] font-bold text-[#1A1D23] mt-2">
                Scan Your Phone Fingerprint
              </h3>
              <p className="text-xs text-gray-500 mt-1 max-w-[270px] mx-auto leading-relaxed">
                Tap below to open your phone&apos;s built-in fingerprint or biometric prompt and
                securely link it to your E&amp;M Pay account.
              </p>
            </div>

            {scanError && (
              <div className="rounded-2xl bg-red-50 border border-red-200 p-3 text-left text-[11.5px] text-red-700 space-y-1.5">
                <div className="flex items-start gap-2 font-semibold">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                  <span>{scanError}</span>
                </div>
              </div>
            )}

            <div className="space-y-2 pt-1">
              <button
                type="button"
                onClick={() => void handleScanPhoneFingerprint()}
                disabled={isScanning}
                className="w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold transition-all shadow-md flex items-center justify-center gap-2 disabled:opacity-70"
              >
                {isScanning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Waiting for Fingerprint Sensor...
                  </>
                ) : (
                  <>
                    <Fingerprint className="w-4 h-4" />
                    Scan Fingerprint Now
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Biometric Preferences (Where to use) */}
        {step === 'preferences' && (
          <div className="w-full space-y-4">
            <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto shadow-sm">
              <CheckCircle2 className="w-7 h-7" />
            </div>

            <div>
              <h3 className="text-[17px] font-bold text-[#1A1D23]">
                {enrolledMode === 'hardware' ? 'Phone Fingerprint Linked' : 'Preview Biometric Ready'}
              </h3>
              <p className="text-xs text-gray-500 mt-1">
                Choose where you want to use your phone fingerprint in E&amp;M Pay.
              </p>
            </div>

            <div className="bg-[#FAF7F2] rounded-2xl p-3.5 space-y-3 text-left border border-gray-100">
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <div>
                  <div className="text-[13px] font-bold text-[#1A1D23]">Unlock App &amp; Login</div>
                  <div className="text-[11px] text-gray-500">
                    Unlock without typing your 4-digit PIN
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={enableForLogin}
                  onChange={(e) => setEnableForLogin(e.target.checked)}
                  className="w-4 h-4 accent-[#BA7E44] cursor-pointer"
                />
              </label>

              <div className="border-t border-gray-200/60 pt-3">
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                  <div>
                    <div className="text-[13px] font-bold text-[#1A1D23]">
                      Transfers &amp; Airtime/Data
                    </div>
                    <div className="text-[11px] text-gray-500">
                      Choose Fingerprint (No PIN) or 4-Digit PIN on every payment
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={enableForTransfer}
                    onChange={(e) => setEnableForTransfer(e.target.checked)}
                    className="w-4 h-4 accent-[#BA7E44] cursor-pointer"
                  />
                </label>
              </div>
            </div>

            <button
              type="button"
              onClick={handleSaveActivation}
              className="w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold transition-all shadow-md"
            >
              Save &amp; Activate Fingerprint
            </button>
          </div>
        )}

        {/* Step 4: Done */}
        {step === 'done' && (
          <div className="w-full space-y-4">
            <div className="w-16 h-16 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto shadow-sm">
              <ShieldCheck className="w-9 h-9" />
            </div>

            <div>
              <h3 className="text-[18px] font-bold text-[#1A1D23]">Ready to Use!</h3>
              <p className="text-xs text-gray-600 mt-1 max-w-[260px] mx-auto leading-relaxed">
                {enrolledMode === 'hardware'
                  ? 'Your phone fingerprint is now linked to E&M Pay. You can unlock the app and authorize transfers directly with your phone sensor.'
                  : 'Biometric preferences saved. Open the Live App Link in your phone browser anytime to pair your hardware sensor.'}
              </p>
            </div>

            <div className="pt-2">
              <button
                type="button"
                onClick={onClose}
                className="w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold transition-all shadow-md"
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
