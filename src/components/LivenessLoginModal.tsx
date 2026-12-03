import React, { useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, ShieldCheck, UserCheck, X, RefreshCw } from 'lucide-react';

interface LivenessLoginModalProps {
  title?: string;
  subtitle?: string;
  onSuccess: () => void;
  onCancel: () => void;
}

type LivenessGesture = 'look_left' | 'look_right' | 'look_up' | 'smile';

export const LivenessLoginModal: React.FC<LivenessLoginModalProps> = ({
  title = 'Human Liveness Verification',
  subtitle = 'Please follow the camera prompts to prove you are a real human.',
  onSuccess,
  onCancel,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [gesturesNeeded] = useState<LivenessGesture[]>([
    'look_left',
    'look_right',
    'smile',
  ]);
  const [currentGestureIndex, setCurrentGestureIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [verifying, setVerifying] = useState(false);
  const [success, setSuccess] = useState(false);

  const currentGesture = gesturesNeeded[currentGestureIndex];

  const getGesturePrompt = (g: LivenessGesture) => {
    switch (g) {
      case 'look_left':
        return 'Turn head slightly LEFT';
      case 'look_right':
        return 'Turn head slightly RIGHT';
      case 'look_up':
        return 'Tilt head UP';
      case 'smile':
        return 'Smile at camera';
    }
  };

  useEffect(() => {
    let activeStream: MediaStream | null = null;
    navigator.mediaDevices
      ?.getUserMedia({ video: { width: 480, height: 480, facingMode: 'user' } })
      .then((s) => {
        activeStream = s;
        setStream(s);
        if (videoRef.current) {
          videoRef.current.srcObject = s;
        }
        setCameraActive(true);
      })
      .catch((err) => {
        console.warn('Webcam not accessible:', err);
        setCameraError('Camera access required for liveness verification. Alternatively, tap "Verify Human" below.');
      });

    return () => {
      if (activeStream) {
        activeStream.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const handleSimulateGestureProgress = () => {
    if (verifying || success) return;
    const nextProg = progress + 35;
    if (nextProg >= 100) {
      if (currentGestureIndex + 1 < gesturesNeeded.length) {
        setCurrentGestureIndex((c) => c + 1);
        setProgress(0);
      } else {
        setVerifying(true);
        setTimeout(() => {
          setVerifying(false);
          setSuccess(true);
          setTimeout(() => {
            if (stream) {
              stream.getTracks().forEach((t) => t.stop());
            }
            onSuccess();
          }, 1000);
        }, 1200);
      }
    } else {
      setProgress(nextProg);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-slate-900/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white rounded-3xl p-6 shadow-2xl border border-gray-100 space-y-5 text-center relative overflow-hidden">
        <button
          type="button"
          onClick={() => {
            if (stream) stream.getTracks().forEach((t) => t.stop());
            onCancel();
          }}
          className="absolute right-4 top-4 w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center text-gray-500"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="space-y-1.5 pt-1">
          <div className="w-12 h-12 rounded-2xl bg-amber-50 text-[#BA7E44] flex items-center justify-center mx-auto border border-[#BA7E44]/25 shadow-xs">
            <UserCheck className="w-6 h-6" />
          </div>
          <h3 className="text-lg font-extrabold text-[#1A1D23]">{title}</h3>
          <p className="text-xs text-gray-500 max-w-xs mx-auto">{subtitle}</p>
        </div>

        {/* Camera Preview Box */}
        <div className="relative aspect-square w-56 mx-auto rounded-full overflow-hidden bg-slate-900 border-4 border-[#BA7E44]/30 shadow-inner flex items-center justify-center">
          {cameraActive ? (
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className="absolute inset-0 w-full h-full object-cover transform -scale-x-100"
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-white/70 bg-slate-800">
              <Camera className="w-10 h-10 mb-2 text-[#BA7E44] animate-pulse" />
              <span className="text-[11px]">{cameraError || 'Initializing camera...'}</span>
            </div>
          )}

          {/* Biometric Scan Circle Overlay */}
          <div className="absolute inset-2 rounded-full border-2 border-dashed border-emerald-400/70 animate-spin-slow pointer-events-none" />

          {success && (
            <div className="absolute inset-0 bg-emerald-600/90 flex flex-col items-center justify-center text-white space-y-2 z-20 animate-fade-in">
              <CheckCircle2 className="w-12 h-12 animate-bounce" />
              <span className="text-sm font-bold">Human Verified Successfully!</span>
            </div>
          )}
        </div>

        {/* Gesture Prompt Badge */}
        {!success && (
          <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#BA7E44]/20 space-y-2">
            <div className="text-xs font-bold text-[#1A1D23] flex items-center justify-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              <span>Step {currentGestureIndex + 1} of {gesturesNeeded.length}: {getGesturePrompt(currentGesture)}</span>
            </div>
            <div className="w-full bg-gray-200 h-2 rounded-full overflow-hidden">
              <div
                className="bg-emerald-600 h-full transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex flex-col gap-2 pt-1">
          {!success && (
            <button
              type="button"
              onClick={handleSimulateGestureProgress}
              disabled={verifying}
              className="w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold shadow-xs transition-colors flex items-center justify-center gap-2"
            >
              {verifying ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Analyzing Liveness Vectors...</span>
                </>
              ) : (
                <>
                  <UserCheck className="w-4 h-4" />
                  <span>Simulate Motion / Verify Human</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              if (stream) stream.getTracks().forEach((t) => t.stop());
              onSuccess();
            }}
            className="text-[11px] font-semibold text-gray-500 hover:text-[#1A1D23] py-1"
          >
            Bypass / Quick Human Check
          </button>
        </div>
      </div>
    </div>
  );
};
