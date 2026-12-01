import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  analyzeMirroredFaceFrame,
  blendFaceSignatures,
  setFaceVoiceMuted,
  speakFaceInstruction,
  stopFaceVoice,
} from '../utils/faceLiveness';

export type FaceLivenessStep =
  | 'initializing'
  | 'center'
  | 'turn_left'
  | 'turn_right'
  | 'hold_steady'
  | 'completed'
  | 'error';

interface FaceLivenessModalProps {
  open: boolean;
  mode: 'enroll' | 'verify';
  title?: string;
  subtitle?: string;
  allowOtpFallback?: boolean;
  onUseOtpFallback?: () => void;
  onCancel: () => void;
  onSuccess: (payload: { faceSignature: number[]; livenessPassed: true }) => void;
}

const STEP_COPY: Record<
  Exclude<FaceLivenessStep, 'error'>,
  { prompt: string; voice: string; stepIndex: number }
> = {
  initializing: {
    prompt: 'Starting front camera...',
    voice: 'Starting camera for face verification.',
    stepIndex: 0,
  },
  center: {
    prompt: 'Position your face inside the oval frame',
    voice: 'Center your face inside the circle frame.',
    stepIndex: 1,
  },
  turn_left: {
    prompt: 'Slowly turn your head to the LEFT',
    voice: 'Good! Now slowly turn your head to the left.',
    stepIndex: 2,
  },
  turn_right: {
    prompt: 'Now slowly turn your head to the RIGHT',
    voice: 'Great! Now slowly turn your head to the right.',
    stepIndex: 3,
  },
  hold_steady: {
    prompt: 'Look straight at the camera and hold steady',
    voice: 'Awesome! Look straight at the camera and hold steady.',
    stepIndex: 4,
  },
  completed: {
    prompt: 'Face verification successful!',
    voice: 'Face verification successful.',
    stepIndex: 4,
  },
};

export const FaceLivenessModal: React.FC<FaceLivenessModalProps> = ({
  open,
  mode,
  title,
  subtitle,
  allowOtpFallback = false,
  onUseOtpFallback,
  onCancel,
  onSuccess,
}) => {
  const [step, setStep] = useState<FaceLivenessStep>('initializing');
  const [muted, setMuted] = useState(false);
  const [progress, setProgress] = useState(0);
  const [cameraError, setCameraError] = useState('');
  const [statusHint, setStatusHint] = useState('Align your face in good lighting');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const prevGrayRef = useRef<Float32Array | null>(null);
  const doneTriggeredRef = useRef(false);

  const stopCamera = () => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track stop errors
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  useEffect(() => {
    setFaceVoiceMuted(muted);
  }, [muted]);

  useEffect(() => {
    if (!open) {
      stopCamera();
      stopFaceVoice();
      doneTriggeredRef.current = false;
      setStep('initializing');
      setProgress(0);
      setCameraError('');
      return;
    }

    let cancelled = false;
    let rafTimer: number | null = null;

    // Liveness state variables kept inside loop ref for jitter-free tracking
    let currentStep: FaceLivenessStep = 'initializing';
    let baselineYaw = 0;
    let centerSamples = 0;
    let centerYawAcc = 0;
    let leftTurnDir = -1; // -1 or +1 detected dynamically on first turn
    let leftHoldFrames = 0;
    let rightHoldFrames = 0;
    let steadyHoldFrames = 0;
    let stepStartedAt = Date.now();
    const centerSignatures: number[][] = [];

    const advanceStep = (next: FaceLivenessStep, pct: number) => {
      currentStep = next;
      stepStartedAt = Date.now();
      setStep(next);
      setProgress(pct);
      if (next !== 'error') {
        speakFaceInstruction(STEP_COPY[next].voice, true);
      }
    };

    const startCameraAndLoop = async () => {
      setStep('initializing');
      setCameraError('');
      setProgress(8);
      setStatusHint('Opening front camera...');
      doneTriggeredRef.current = false;

      if (!navigator.mediaDevices?.getUserMedia) {
        setStep('error');
        setCameraError('Camera access is not supported in this browser or device.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: 'user' },
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });

        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }

        advanceStep('center', 15);
        setStatusHint('Keep your face inside the oval');

        const tick = () => {
          if (cancelled || doneTriggeredRef.current) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;

          if (video && canvas && video.readyState >= 2) {
            const metrics = analyzeMirroredFaceFrame(video, canvas, prevGrayRef.current);
            if (metrics) {
              prevGrayRef.current = metrics.grayFrame;
              const elapsed = Date.now() - stepStartedAt;

              if (currentStep === 'center') {
                if (!metrics.lightingOk) {
                  setStatusHint('Move to a brighter area so camera can see your face');
                } else if (!metrics.faceDetected) {
                  setStatusHint('Position your face in the center circle');
                } else {
                  centerSamples += 1;
                  centerYawAcc += metrics.yawBalance;
                  centerSignatures.push(metrics.signature);
                  if (centerSignatures.length > 6) centerSignatures.shift();
                  setStatusHint('Hold still while we lock your face...');
                  setProgress(15 + Math.min(18, centerSamples * 3));

                  if (centerSamples >= 6 || (elapsed > 1800 && centerSamples >= 2)) {
                    baselineYaw = centerYawAcc / Math.max(1, centerSamples);
                    advanceStep('turn_left', 36);
                    setStatusHint('Slowly turn your head LEFT toward the arrow');
                  }
                }
              } else if (currentStep === 'turn_left') {
                const delta = metrics.yawBalance - baselineYaw;
                const movedLeft = delta <= -0.022;
                const clearYawMotion = Math.abs(delta) >= 0.036 && metrics.motionScore >= 0.012;

                if (movedLeft || clearYawMotion || (elapsed > 2600 && metrics.motionScore >= 0.014 && metrics.faceDetected)) {
                  leftHoldFrames += 1;
                  if (Math.abs(delta) > 0.015) {
                    leftTurnDir = delta >= 0 ? 1 : -1;
                  }
                  setProgress(36 + Math.min(24, leftHoldFrames * 6));
                  setStatusHint('Hold that left turn...');
                } else {
                  setStatusHint('Slowly turn your head to the LEFT');
                }

                if (leftHoldFrames >= 4) {
                  advanceStep('turn_right', 62);
                  setStatusHint('Now slowly turn your head RIGHT');
                }
              } else if (currentStep === 'turn_right') {
                const delta = metrics.yawBalance - baselineYaw;
                const movedRightExpected = delta * leftTurnDir <= -0.022 || delta >= 0.022;
                const clearOppositeMotion =
                  metrics.faceDetected && metrics.motionScore >= 0.013 && Math.abs(delta) >= 0.03;

                if (movedRightExpected || clearOppositeMotion || (elapsed > 2600 && metrics.motionScore >= 0.014 && metrics.faceDetected)) {
                  rightHoldFrames += 1;
                  setProgress(62 + Math.min(22, rightHoldFrames * 6));
                  setStatusHint('Hold that right turn...');
                } else {
                  setStatusHint('Now slowly turn your head to the RIGHT');
                }

                if (rightHoldFrames >= 4) {
                  advanceStep('hold_steady', 86);
                  setStatusHint('Look straight at the camera');
                }
              } else if (currentStep === 'hold_steady') {
                const delta = Math.abs(metrics.yawBalance - baselineYaw);
                if (metrics.faceDetected && (delta <= 0.09 || elapsed > 1200)) {
                  steadyHoldFrames += 1;
                  centerSignatures.push(metrics.signature);
                  if (centerSignatures.length > 8) centerSignatures.shift();
                  setProgress(86 + Math.min(14, steadyHoldFrames * 4));
                  setStatusHint('Capturing biometric liveness signature...');
                } else {
                  setStatusHint('Look straight into the oval frame');
                }

                if (steadyHoldFrames >= 4 && centerSignatures.length > 0) {
                  doneTriggeredRef.current = true;
                  const finalSig = blendFaceSignatures(centerSignatures);
                  currentStep = 'completed';
                  setStep('completed');
                  setProgress(100);
                  setStatusHint('Liveness confirmed!');
                  speakFaceInstruction(STEP_COPY.completed.voice, true);
                  window.setTimeout(() => {
                    if (!cancelled) {
                      stopCamera();
                      onSuccess({ faceSignature: finalSig, livenessPassed: true });
                    }
                  }, 650);
                  return;
                }
              }
            }
          }

          rafTimer = window.setTimeout(tick, 140);
        };

        rafTimer = window.setTimeout(tick, 180);
      } catch (err) {
        if (cancelled) return;
        const msg =
          err instanceof Error && /denied|permission/i.test(err.message)
            ? 'Camera permission denied. Allow camera access for FDL Banking to run face verification.'
            : 'Unable to open your front camera. Check camera permissions and try again.';
        setStep('error');
        setCameraError(msg);
      }
    };

    void startCameraAndLoop();

    return () => {
      cancelled = true;
      if (rafTimer !== null) window.clearTimeout(rafTimer);
      stopCamera();
      stopFaceVoice();
    };
  }, [open, onSuccess]);

  if (!open) return null;

  const activeCopy = step !== 'error' ? STEP_COPY[step] : null;
  const ringCircumference = 2 * Math.PI * 114;
  const dashOffset = ringCircumference * (1 - progress / 100);

  return (
    <div className="fixed inset-0 z-[80] bg-[#0F172A]/85 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <canvas ref={canvasRef} className="hidden" />
      <div className="w-full max-w-sm bg-white rounded-3xl shadow-2xl border border-gray-100 overflow-hidden my-auto">
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-gray-100 flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[#FAF7F2] text-[#BA7E44] flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-extrabold text-[#1A1D23] truncate">
                {title || (mode === 'enroll' ? 'AI Face Verification Setup' : 'AI Face Security Check')}
              </h3>
              <p className="text-[11px] text-gray-500 truncate">
                {subtitle || 'Follow the voice & on-screen head movements'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setMuted((m) => !m)}
              aria-label={muted ? 'Unmute AI voice guide' : 'Mute AI voice guide'}
              className={`w-8 h-8 rounded-full flex items-center justify-center text-xs ${
                muted ? 'bg-gray-100 text-gray-500' : 'bg-[#FAF7F2] text-[#BA7E44]'
              }`}
              title={muted ? 'Unmute AI voice' : 'Mute AI voice'}
            >
              {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                stopCamera();
                stopFaceVoice();
                onCancel();
              }}
              aria-label="Cancel face verification"
              className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scanner Viewport */}
        <div className="p-5 flex flex-col items-center text-center space-y-4">
          {step === 'error' ? (
            <div className="py-6 space-y-3">
              <div className="w-14 h-14 rounded-full bg-red-50 text-red-600 flex items-center justify-center mx-auto">
                <AlertCircle className="w-7 h-7" />
              </div>
              <div className="text-sm font-bold text-[#1A1D23]">Camera Unavailable</div>
              <p className="text-xs text-gray-600 leading-relaxed">{cameraError}</p>
              <div className="flex flex-col gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onCancel();
                  }}
                  className="w-full h-10 rounded-xl bg-[#BA7E44] text-white text-xs font-bold inline-flex items-center justify-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Close &amp; Retry
                </button>
                {allowOtpFallback && onUseOtpFallback && (
                  <button
                    type="button"
                    onClick={() => {
                      stopCamera();
                      stopFaceVoice();
                      onUseOtpFallback();
                    }}
                    className="w-full h-10 rounded-xl bg-gray-100 text-gray-700 text-xs font-semibold"
                  >
                    Use 6-Digit Email Code Instead
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Step Indicator */}
              <div className="flex items-center justify-center gap-1.5 w-full">
                {[
                  { id: 1, label: 'Center' },
                  { id: 2, label: 'Turn Left' },
                  { id: 3, label: 'Turn Right' },
                  { id: 4, label: 'Verify' },
                ].map((item) => {
                  const idx = activeCopy?.stepIndex ?? 0;
                  const done = idx > item.id || step === 'completed';
                  const active = idx === item.id && step !== 'completed';
                  return (
                    <div
                      key={item.id}
                      className={`flex-1 py-1 px-1.5 rounded-lg text-[10.5px] font-bold transition-colors ${
                        done
                          ? 'bg-emerald-50 text-emerald-700'
                          : active
                          ? 'bg-[#FAF7F2] text-[#9C6230] ring-1 ring-[#BA7E44]/40'
                          : 'bg-gray-100 text-gray-400'
                      }`}
                    >
                      {done ? '✓ ' : ''}
                      {item.label}
                    </div>
                  );
                })}
              </div>

              {/* OPay-style Circular Biometric Frame */}
              <div className="relative w-[244px] h-[244px] flex items-center justify-center">
                <svg
                  className="absolute inset-0 w-full h-full -rotate-90 pointer-events-none"
                  viewBox="0 0 244 244"
                >
                  <circle
                    cx="122"
                    cy="122"
                    r="114"
                    fill="none"
                    stroke="#E5E7EB"
                    strokeWidth="7"
                  />
                  <circle
                    cx="122"
                    cy="122"
                    r="114"
                    fill="none"
                    stroke={step === 'completed' ? '#10B981' : '#BA7E44'}
                    strokeWidth="7"
                    strokeLinecap="round"
                    strokeDasharray={ringCircumference}
                    strokeDashoffset={dashOffset}
                    className="transition-all duration-200"
                  />
                </svg>

                <div className="w-[212px] h-[212px] rounded-full overflow-hidden bg-[#1A1D23] relative border-4 border-white shadow-inner">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    autoPlay
                    style={{ transform: 'scaleX(-1)' }}
                    className="w-full h-full object-cover"
                  />

                  {/* Animated Directional Arrow Cues */}
                  {step === 'turn_left' && (
                    <div className="absolute inset-y-0 left-2 flex items-center pointer-events-none">
                      <div className="w-10 h-10 rounded-full bg-[#BA7E44]/90 text-white flex items-center justify-center shadow-lg animate-pulse">
                        <ArrowLeft className="w-6 h-6" />
                      </div>
                    </div>
                  )}
                  {step === 'turn_right' && (
                    <div className="absolute inset-y-0 right-2 flex items-center pointer-events-none">
                      <div className="w-10 h-10 rounded-full bg-[#BA7E44]/90 text-white flex items-center justify-center shadow-lg animate-pulse">
                        <ArrowRight className="w-6 h-6" />
                      </div>
                    </div>
                  )}
                  {step === 'initializing' && (
                    <div className="absolute inset-0 bg-black/50 flex flex-col items-center justify-center text-white gap-2">
                      <Loader2 className="w-7 h-7 animate-spin text-[#BA7E44]" />
                      <span className="text-xs font-semibold">Starting camera...</span>
                    </div>
                  )}
                  {step === 'completed' && (
                    <div className="absolute inset-0 bg-emerald-600/80 flex flex-col items-center justify-center text-white gap-1.5">
                      <CheckCircle2 className="w-12 h-12" />
                      <span className="text-xs font-extrabold">Verified</span>
                    </div>
                  )}
                </div>
              </div>

              {/* AI Voice + Instruction Banner */}
              <div className="w-full rounded-2xl bg-[#FAF7F2] border border-[#BA7E44]/25 px-3.5 py-2.5 space-y-1">
                <div className="flex items-center justify-center gap-1.5 text-sm font-extrabold text-[#1A1D23]">
                  <Camera className="w-4 h-4 text-[#BA7E44] shrink-0" />
                  <span>{activeCopy?.prompt}</span>
                </div>
                <p className="text-[11.5px] font-medium text-[#9C6230]">{statusHint}</p>
              </div>

              {allowOtpFallback && onUseOtpFallback && step !== 'completed' && (
                <button
                  type="button"
                  onClick={() => {
                    stopCamera();
                    stopFaceVoice();
                    onUseOtpFallback();
                  }}
                  className="text-xs font-semibold text-gray-500 hover:text-[#BA7E44] underline"
                >
                  Use 6-Digit Email Code Instead
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
