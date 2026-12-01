import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  Copy,
  Download,
  Fingerprint,
  ImagePlus,
  Loader2,
  Lock,
  QrCode,
  ScanLine,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react';
import { formatNaira } from '../data/initialState';
import type { Transaction, UserProfile } from '../types/banking';
import {
  generateIdempotencyKey,
  resolveQrAccountApi,
  type QrResolvedRecipient,
} from '../utils/authApi';
import { verifyPhoneFingerprint } from '../utils/biometric';
import { FaceLivenessModal } from './FaceLivenessModal';

interface QrTransferResult {
  error?: string;
  transaction?: Transaction;
  requiresStepUp?: boolean;
  requiresFaceLiveness?: boolean;
  hasEnrolledFace?: boolean;
  challengeId?: string;
  maskedEmail?: string;
  reason?: string;
  otpCode?: string;
}

interface QrPayModalProps {
  profile: UserProfile;
  balance: number;
  frozen?: boolean;
  emPayTransfersEnabled?: boolean;
  onClose: () => void;
  onEmPayTransfer: (params: {
    recipientIdentifier: string;
    amount: number;
    note?: string;
    pin: string;
    idempotencyKey?: string;
    stepUpChallengeId?: string;
    stepUpOtpCode?: string;
    faceSignature?: number[];
    livenessPassed?: boolean;
  }) => Promise<QrTransferResult>;
  onCompleteReceipt: (tx: Transaction) => void;
}

export const QrPayModal: React.FC<QrPayModalProps> = ({
  profile,
  balance,
  frozen,
  emPayTransfersEnabled = true,
  onClose,
  onEmPayTransfer,
  onCompleteReceipt,
}) => {
  const [tab, setTab] = useState<'scan' | 'my-qr'>('scan');
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedAcct, setCopiedAcct] = useState(false);

  // Camera & File scan state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [resolvingQr, setResolvingQr] = useState(false);
  const [scanError, setScanError] = useState('');
  const [manualCode, setManualCode] = useState('');
  const [recipient, setRecipient] = useState<QrResolvedRecipient | null>(null);

  // Transfer payment inputs
  const [amountInput, setAmountInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [pinInput, setPinInput] = useState('');
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState('');
  const [biometricLoading, setBiometricLoading] = useState(false);
  const [stepUpState, setStepUpState] = useState<{
    challengeId: string;
    maskedEmail: string;
    reason: string;
    requiresFaceLiveness?: boolean;
  } | null>(null);
  const [stepUpOtp, setStepUpOtp] = useState('');
  const [showFaceStepUpModal, setShowFaceStepUpModal] = useState(false);

  const qrPayloadString = `FASTDL_PAY|${profile.accountNumber}|${profile.normalizedPhone}|${profile.fullName}`;

  // Generate user's real scannable QR image
  useEffect(() => {
    void QRCode.toDataURL(qrPayloadString, {
      width: 340,
      margin: 2,
      color: { dark: '#1A1D23', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [qrPayloadString]);

  const stopCamera = () => {
    if (scanTimerRef.current !== null) {
      window.clearInterval(scanTimerRef.current);
      scanTimerRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, []);

  useEffect(() => {
    if (tab !== 'scan' || recipient) {
      stopCamera();
    }
  }, [tab, recipient]);

  const handleDetectedQrString = async (rawValue: string) => {
    const clean = rawValue.trim();
    if (!clean || resolvingQr) return;
    setResolvingQr(true);
    setScanError('');
    stopCamera();
    try {
      const res = await resolveQrAccountApi(clean);
      if (!res.ok || !res.data.recipient) {
        setScanError(
          res.data.error || 'Could not match this QR code to an active E&M / FastDL wallet.'
        );
        return;
      }
      setRecipient(res.data.recipient);
      setPayError('');
    } finally {
      setResolvingQr(false);
    }
  };

  const startCameraScanner = async () => {
    setCameraError('');
    setScanError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Camera access is not available here. Upload a QR screenshot or enter the code below.');
        return;
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
      });
      streamRef.current = stream;
      setCameraActive(true);

      window.setTimeout(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => {});
        }
      }, 60);

      scanTimerRef.current = window.setInterval(() => {
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (!video || !canvas || video.readyState < 2 || !video.videoWidth) return;
        const width = Math.min(640, video.videoWidth);
        const height = Math.floor((video.videoHeight / video.videoWidth) * width);
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(video, 0, 0, width, height);
        const imgData = ctx.getImageData(0, 0, width, height);
        const decoded = jsQR(imgData.data, width, height, { inversionAttempts: 'dontInvert' });
        if (decoded?.data) {
          void handleDetectedQrString(decoded.data);
        }
      }, 220);
    } catch (err) {
      setCameraError(
        err instanceof Error
          ? err.message
          : 'Camera permission was denied. You can upload a QR image instead.'
      );
      stopCamera();
    }
  };

  const handleImageUploadScan = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanError('');
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const canvas = canvasRef.current || document.createElement('canvas');
        const maxDim = 900;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        canvas.width = Math.max(1, Math.floor(img.width * scale));
        canvas.height = Math.max(1, Math.floor(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const decoded = jsQR(imgData.data, canvas.width, canvas.height, {
          inversionAttempts: 'attemptBoth',
        });
        if (!decoded?.data) {
          setScanError('No valid E&M / FastDL QR code was detected in that image.');
          return;
        }
        void handleDetectedQrString(decoded.data);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const executeTransfer = async () => {
    if (!recipient || paying) return;
    if (frozen) {
      setPayError('Your wallet is frozen by administrator. Please contact support@fastdlexpress.com.');
      return;
    }
    if (!emPayTransfersEnabled) {
      setPayError('E&M / FastDL wallet transfers are temporarily paused by administrator.');
      return;
    }

    const numAmount = Number(amountInput);
    if (!Number.isFinite(numAmount) || numAmount < 10) {
      setPayError('Minimum QR transfer amount is ₦10.');
      return;
    }
    if (numAmount > balance) {
      setPayError('Insufficient wallet balance for this transfer.');
      return;
    }
    if (!/^\d{4}$/.test(pinInput)) {
      setPayError('Enter your 4-digit security PIN.');
      return;
    }
    if (stepUpState && stepUpOtp.trim().length !== 6) {
      setPayError('Enter the 6-digit email security code to proceed.');
      return;
    }

    setPaying(true);
    setPayError('');
    try {
      const res = await onEmPayTransfer({
        recipientIdentifier: recipient.accountNumber,
        amount: numAmount,
        note: noteInput.trim() || `QR Pay to ${recipient.firstName}`,
        pin: pinInput,
        idempotencyKey: generateIdempotencyKey('qr'),
        ...(stepUpState
          ? { stepUpChallengeId: stepUpState.challengeId, stepUpOtpCode: stepUpOtp.trim() }
          : {}),
      });

      if (res.requiresStepUp && (res.challengeId || res.requiresFaceLiveness)) {
        setStepUpState((prev) => ({
          challengeId: res.challengeId || prev?.challengeId || '',
          maskedEmail: res.maskedEmail || prev?.maskedEmail || profile.email,
          reason: res.reason || 'Security verification required',
          requiresFaceLiveness: Boolean(res.requiresFaceLiveness || res.hasEnrolledFace),
        }));
        setStepUpOtp('');
        setPayError(
          res.error || 'Verify with AI Face Scan or enter the 6-digit email verification code.'
        );
        return;
      }

      if (res.error || !res.transaction) {
        setPayError(res.error || 'Could not complete QR transfer.');
        return;
      }

      setStepUpState(null);
      setStepUpOtp('');
      onCompleteReceipt(res.transaction);
    } finally {
      setPaying(false);
    }
  };

  const handleFingerprintConfirm = async () => {
    if (biometricLoading || paying) return;
    const credId = profile.preferences?.biometricCredentialId;
    if (!credId) {
      setPayError('Fingerprint is not enrolled yet. Enable it in Settings or enter your 4-digit PIN.');
      return;
    }
    setBiometricLoading(true);
    setPayError('');
    try {
      const bio = await verifyPhoneFingerprint({
        normalizedPhone: profile.normalizedPhone,
        storedCredentialId: credId,
        hardwareMode: profile.preferences?.biometricHardwareMode,
      });
      if (!bio.ok) {
        setPayError(bio.error || 'Fingerprint verification cancelled.');
        return;
      }
      if (/^\d{4}$/.test(pinInput)) {
        await executeTransfer();
      } else {
        setPayError('Fingerprint verified! Enter your 4-digit PIN to authorize the server ledger.');
      }
    } finally {
      setBiometricLoading(false);
    }
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `FastDL-QR-${profile.accountNumber}.png`;
    link.click();
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#F4F6F8] text-[#1A1D23] flex flex-col overflow-hidden">
      <canvas ref={canvasRef} className="hidden" />
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        onChange={handleImageUploadScan}
        className="hidden"
      />

      {/* Header */}
      <header className="shrink-0 bg-white border-b border-gray-100 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            aria-label="Back"
            className="w-9 h-9 rounded-full bg-[#F4F6F8] hover:bg-gray-200 flex items-center justify-center"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-[15px] font-extrabold text-[#1A1D23]">QR Pay &amp; Receive</h1>
            <p className="text-[11px] text-gray-500">
              Instant zero-fee E&amp;M / FastDL QR wallet transfers
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            stopCamera();
            onClose();
          }}
          className="w-8 h-8 rounded-full bg-[#F4F6F8] hover:bg-gray-200 flex items-center justify-center"
        >
          <X className="w-4 h-4 text-gray-600" />
        </button>
      </header>

      {/* Mode Switcher */}
      <div className="shrink-0 bg-white px-4 pb-3 border-b border-gray-100">
        <div className="max-w-lg mx-auto grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setTab('scan')}
            className={`h-10 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
              tab === 'scan'
                ? 'bg-[#BA7E44] text-white'
                : 'bg-[#F4F6F8] text-gray-600 hover:bg-gray-200'
            }`}
          >
            <ScanLine className="w-4 h-4" />
            <span>Scan to Pay</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('my-qr')}
            className={`h-10 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors ${
              tab === 'my-qr'
                ? 'bg-[#BA7E44] text-white'
                : 'bg-[#F4F6F8] text-gray-600 hover:bg-gray-200'
            }`}
          >
            <QrCode className="w-4 h-4" />
            <span>My QR Code</span>
          </button>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-4">
        <div className="max-w-lg mx-auto space-y-4 pb-10">
          {tab === 'my-qr' ? (
            <div className="bg-white rounded-3xl p-6 shadow-xs border border-gray-100 text-center space-y-4">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F5EBDD] text-[#9C6230] text-[11px] font-bold">
                <ShieldCheck className="w-3.5 h-3.5" />
                Verified E&amp;M / FastDL Receive QR
              </div>

              <div className="p-4 rounded-3xl bg-[#FAF5EE] border border-[#BA7E44]/20 inline-block">
                {qrDataUrl ? (
                  <img
                    src={qrDataUrl}
                    alt={`QR Code for ${profile.accountNumber}`}
                    className="w-56 h-56 rounded-2xl bg-white p-2 shadow-xs mx-auto"
                  />
                ) : (
                  <div className="w-56 h-56 rounded-2xl bg-white flex items-center justify-center">
                    <Loader2 className="w-8 h-8 animate-spin text-[#BA7E44]" />
                  </div>
                )}
              </div>

              <div>
                <div className="text-base font-extrabold text-[#1A1D23]">
                  {profile.fullName || profile.firstName}
                </div>
                <div className="text-xs text-gray-500 mt-0.5">
                  E&amp;M Pay Wallet · <strong className="font-mono-tabular text-[#9C6230]">{profile.accountNumber}</strong>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(profile.accountNumber);
                    setCopiedAcct(true);
                    window.setTimeout(() => setCopiedAcct(false), 1800);
                  }}
                  className="h-11 rounded-xl bg-[#F4F6F8] hover:bg-gray-200 text-xs font-bold text-[#1A1D23] inline-flex items-center justify-center gap-1.5"
                >
                  {copiedAcct ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedAcct ? 'Copied Acct' : 'Copy Account'}</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadQr}
                  disabled={!qrDataUrl}
                  className="h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <Download className="w-4 h-4" />
                  <span>Save QR Image</span>
                </button>
              </div>
            </div>
          ) : recipient ? (
            /* Recipient Detected — Enter Amount & PIN */
            <div className="bg-white rounded-3xl p-5 shadow-xs border border-gray-100 space-y-4">
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-full bg-emerald-600 text-white font-extrabold flex items-center justify-center shrink-0">
                    {recipient.firstName.charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      QR Account Detected
                    </div>
                    <div className="text-sm font-extrabold text-[#1A1D23] truncate">
                      {recipient.fullName}
                    </div>
                    <div className="text-[11px] text-gray-600 font-mono-tabular">
                      {recipient.bankName} · {recipient.accountNumber} ({recipient.phoneMasked})
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setRecipient(null);
                    setPinInput('');
                    setPayError('');
                  }}
                  className="text-[11px] font-bold text-[#9C6230] underline shrink-0"
                >
                  Rescan
                </button>
              </div>

              {(frozen || !emPayTransfersEnabled) && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {frozen
                      ? 'Your wallet is currently frozen by administrator. Contact support@fastdlexpress.com.'
                      : 'E&M Pay wallet transfers are temporarily paused by administrator.'}
                  </span>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="font-semibold text-gray-600">Amount to Send (₦)</span>
                  <span className="text-gray-500">
                    Balance: <strong className="text-[#1A1D23]">{formatNaira(balance)}</strong>
                  </span>
                </div>
                <input
                  type="number"
                  min={10}
                  step="any"
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  placeholder="Enter amount (min ₦10)"
                  className="w-full h-12 px-4 rounded-xl bg-[#F4F6F8] text-lg font-extrabold font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                />
                <div className="grid grid-cols-4 gap-2 mt-2">
                  {[500, 1000, 5000, 10000].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAmountInput(String(preset))}
                      className="h-8 rounded-lg bg-[#FAF5EE] hover:bg-[#F5EBDD] text-[#9C6230] text-[11px] font-bold"
                    >
                      ₦{preset.toLocaleString('en-NG')}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">
                  Remark / Note (optional)
                </label>
                <input
                  type="text"
                  value={noteInput}
                  onChange={(e) => setNoteInput(e.target.value)}
                  placeholder="e.g. Lunch, Store payment..."
                  className="w-full h-11 px-3.5 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-gray-600 flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5 text-[#BA7E44]" />
                    Enter 4-Digit Transaction PIN
                  </label>
                  {profile.preferences?.biometricCredentialId && (
                    <button
                      type="button"
                      onClick={() => void handleFingerprintConfirm()}
                      disabled={biometricLoading}
                      className="text-[11px] font-bold text-[#9C6230] inline-flex items-center gap-1 hover:underline"
                    >
                      <Fingerprint className="w-3.5 h-3.5" />
                      {biometricLoading ? 'Checking...' : 'Verify Fingerprint'}
                    </button>
                  )}
                </div>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  value={pinInput}
                  onChange={(e) => setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                  placeholder="••••"
                  className="w-full h-12 px-4 rounded-xl bg-[#F4F6F8] text-center text-xl tracking-[0.6em] font-extrabold outline-none focus:ring-2 focus:ring-[#BA7E44]"
                />
              </div>

              {stepUpState && (
                <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 space-y-2">
                  <div className="text-xs font-bold text-amber-900">
                    Security Check Required · {stepUpState.maskedEmail}
                  </div>
                  <p className="text-[11px] text-amber-800">{stepUpState.reason}</p>
                  {stepUpState.requiresFaceLiveness && (
                    <button
                      type="button"
                      disabled={paying}
                      onClick={() => setShowFaceStepUpModal(true)}
                      className="w-full h-10 rounded-xl bg-[#1D164B] hover:bg-[#130E36] text-white text-xs font-bold flex items-center justify-center gap-1.5"
                    >
                      <ShieldCheck className="w-4 h-4 text-[#BA7E44]" />
                      Verify with AI Face Scan (Turn Left / Right)
                    </button>
                  )}
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={stepUpOtp}
                    onChange={(e) => setStepUpOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="Enter 6-digit code"
                    className="w-full h-11 px-3.5 rounded-xl bg-white border border-amber-200 text-center text-base font-mono-tabular font-bold tracking-[0.4em] outline-none focus:ring-2 focus:ring-[#BA7E44]"
                  />
                </div>
              )}

              <FaceLivenessModal
                open={showFaceStepUpModal}
                mode="verify"
                title="AI Security Face Check"
                subtitle="Turn left, turn right, and look straight to approve QR pay"
                allowOtpFallback={true}
                onUseOtpFallback={() => setShowFaceStepUpModal(false)}
                onCancel={() => setShowFaceStepUpModal(false)}
                onSuccess={async ({ faceSignature, livenessPassed }) => {
                  setShowFaceStepUpModal(false);
                  if (!recipient || !/^\d{4}$/.test(pinInput)) {
                    setPayError('Enter your 4-digit PIN to complete verification.');
                    return;
                  }
                  setPaying(true);
                  setPayError('');
                  try {
                    const res = await onEmPayTransfer({
                      recipientIdentifier: recipient.accountNumber,
                      amount: Number(amountInput),
                      note: noteInput.trim() || `QR Pay to ${recipient.firstName}`,
                      pin: pinInput,
                      idempotencyKey: generateIdempotencyKey('qr'),
                      stepUpChallengeId: stepUpState?.challengeId || undefined,
                      faceSignature,
                      livenessPassed,
                    });
                    if (res.error || !res.transaction) {
                      setPayError(res.error || 'Could not complete QR transfer.');
                      return;
                    }
                    setStepUpState(null);
                    setStepUpOtp('');
                    onCompleteReceipt(res.transaction);
                  } finally {
                    setPaying(false);
                  }
                }}
              />

              {payError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-100 text-xs text-red-700 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{payError}</span>
                </div>
              )}

              <button
                type="button"
                disabled={paying || frozen || !emPayTransfersEnabled}
                onClick={() => void executeTransfer()}
                className="w-full h-12 rounded-2xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-50 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm"
              >
                {paying ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Processing QR Transfer...
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    Pay {amountInput ? formatNaira(Number(amountInput)) : 'Now'}
                  </>
                )}
              </button>
            </div>
          ) : (
            /* Camera & Image Scanner */
            <div className="space-y-4">
              <div className="bg-white rounded-3xl p-5 shadow-xs border border-gray-100 space-y-4">
                <div className="relative aspect-square max-h-72 mx-auto rounded-2xl bg-[#1A1D23] overflow-hidden flex items-center justify-center">
                  {cameraActive ? (
                    <>
                      <video
                        ref={videoRef}
                        playsInline
                        muted
                        className="w-full h-full object-cover"
                      />
                      <div className="pointer-events-none absolute inset-6 border-2 border-[#BA7E44] rounded-2xl shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
                    </>
                  ) : (
                    <div className="text-center p-6 space-y-2 text-white/85">
                      <ScanLine className="w-12 h-12 mx-auto text-[#BA7E44]" />
                      <div className="text-xs font-bold">
                        Scan any E&amp;M / FastDL User QR Code
                      </div>
                      <p className="text-[11px] text-white/60">
                        Auto-detects verified recipient details before you enter amount &amp; PIN.
                      </p>
                    </div>
                  )}

                  {resolvingQr && (
                    <div className="absolute inset-0 bg-black/70 flex flex-col items-center justify-center text-white gap-2">
                      <Loader2 className="w-7 h-7 animate-spin text-[#BA7E44]" />
                      <span className="text-xs font-bold">Verifying QR Account...</span>
                    </div>
                  )}
                </div>

                {cameraError && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{cameraError}</span>
                  </div>
                )}

                {scanError && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-100 text-xs text-red-700 flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{scanError}</span>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => (cameraActive ? stopCamera() : void startCameraScanner())}
                    className="h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                  >
                    <Camera className="w-4 h-4" />
                    <span>{cameraActive ? 'Stop Camera' : 'Open Camera Scan'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="h-11 rounded-xl bg-[#F4F6F8] hover:bg-gray-200 text-[#1A1D23] text-xs font-bold inline-flex items-center justify-center gap-1.5"
                  >
                    <ImagePlus className="w-4 h-4 text-[#BA7E44]" />
                    <span>Upload QR Image</span>
                  </button>
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleDetectedQrString(manualCode);
                }}
                className="bg-white rounded-3xl p-4 shadow-xs border border-gray-100 space-y-2.5"
              >
                <div className="text-xs font-bold text-[#1A1D23]">
                  Or Paste QR Payload / Wallet Account Number
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    placeholder="FASTDL_PAY|... or 10-digit E&M account"
                    className="flex-1 h-11 px-3.5 rounded-xl bg-[#F4F6F8] text-xs font-mono outline-none focus:ring-2 focus:ring-[#BA7E44]"
                  />
                  <button
                    type="submit"
                    disabled={resolvingQr || !manualCode.trim()}
                    className="h-11 px-4 rounded-xl bg-[#1A1D23] text-white text-xs font-bold disabled:opacity-50"
                  >
                    Detect
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
