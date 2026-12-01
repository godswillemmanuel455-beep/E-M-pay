import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  CheckCircle2,
  ChevronLeft,
  Copy,
  ExternalLink,
  Headset,
  Loader2,
  Mail,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Volume2,
} from 'lucide-react';
import type { UserProfile } from '../types/banking';
import {
  askAiAssistantApi,
  buildWebSocketUrl,
  fetchSupportConfigApi,
  getInMemorySessionToken,
  submitSupportTicketApi,
  SUPPORT_EMAIL,
} from '../utils/authApi';

interface HelpCenterPageProps {
  profile?: UserProfile;
  initialTopic?: string;
  isAuthenticated: boolean;
  onClose: () => void;
}

type HelpTab = 'chat' | 'voice' | 'ticket';

interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

function downsampleAndEncodePcm16(input: Float32Array, inputSampleRate: number): string {
  const targetRate = 16000;
  let samples: Float32Array;
  if (inputSampleRate === targetRate) {
    samples = input;
  } else {
    const ratio = inputSampleRate / targetRate;
    const newLength = Math.max(1, Math.floor(input.length / ratio));
    samples = new Float32Array(newLength);
    let offsetResult = 0;
    let offsetBuffer = 0;
    while (offsetResult < newLength) {
      const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
      let accum = 0;
      let count = 0;
      for (let i = offsetBuffer; i < nextOffsetBuffer && i < input.length; i += 1) {
        accum += input[i];
        count += 1;
      }
      samples[offsetResult] = count > 0 ? accum / count : 0;
      offsetResult += 1;
      offsetBuffer = nextOffsetBuffer;
    }
  }

  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return window.btoa(binary);
}

function decodePcm24kToFloat32(base64Audio: string): Float32Array {
  const binary = window.atob(base64Audio);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(bytes.length / 2);
  const out = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < sampleCount; i += 1) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

function createAudioContext(preferredSampleRate: number): AudioContext {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is unavailable on this browser.');
  }
  try {
    return new AudioCtx({ sampleRate: preferredSampleRate });
  } catch {
    return new AudioCtx();
  }
}

function isMicPermissionIssue(err: unknown): boolean {
  const name = (err as { name?: string })?.name || '';
  const message = (err instanceof Error ? err.message : String(err || '')).toLowerCase();
  return (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError' ||
    name === 'NotFoundError' ||
    name === 'NotReadableError' ||
    message.includes('permission') ||
    message.includes('denied') ||
    message.includes('not allowed') ||
    message.includes('unavailable')
  );
}

export const HelpCenterPage: React.FC<HelpCenterPageProps> = ({
  profile,
  initialTopic,
  isAuthenticated,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<HelpTab>('chat');
  const [supportEmail, setSupportEmail] = useState(SUPPORT_EMAIL);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [copiedEmail, setCopiedEmail] = useState(false);

  // Instant AI Chat state (Gemini 4 Hydrogen)
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      role: 'model',
      text: initialTopic
        ? `Hello${isAuthenticated && profile?.firstName ? ` ${profile.firstName}` : ''}! I'm FastDL Bank AI Customer Service. Let me help with "${initialTopic}". Tell me what happened or any reference details you have.`
        : `Hello${isAuthenticated && profile?.firstName ? ` ${profile.firstName}` : ''}! I'm your FastDL Bank / E&M Pay AI Customer Service Specialist. Ask me anything about login recovery, QR Pay, bank transfers, real-time referrals, monthly stamp duty, or account security. Anything I cannot resolve directly, I'll connect you to Customer Service at ${SUPPORT_EMAIL}.`,
    },
  ]);
  const [inputText, setInputText] = useState(initialTopic || '');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatError, setChatError] = useState('');
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  // Live AI Voice Call state (Gemini 3.8 Live)
  const [voiceStatus, setVoiceStatus] = useState<
    'idle' | 'connecting' | 'live' | 'error'
  >('idle');
  const [voiceError, setVoiceError] = useState('');
  const [voiceNotice, setVoiceNotice] = useState('');
  const [micMode, setMicMode] = useState<'mic' | 'text_speaker'>('mic');
  const [micMuted, setMicMuted] = useState(false);
  const [aiSpeaking, setAiSpeaking] = useState(false);
  const [voiceTextInput, setVoiceTextInput] = useState('');
  const [voiceTranscripts, setVoiceTranscripts] = useState<
    Array<{ id: string; speaker: 'user' | 'ai'; text: string }>
  >([]);

  const wsRef = useRef<WebSocket | null>(null);
  const captureCtxRef = useRef<AudioContext | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const micMutedRef = useRef<boolean>(false);
  const voiceReadyRef = useRef<boolean>(false);
  const isInIframe = typeof window !== 'undefined' && window.self !== window.top;
  const standaloneUrl = typeof window !== 'undefined' ? window.location.href : '';

  // Support Ticket state
  const [ticketSubject, setTicketSubject] = useState(initialTopic || '');
  const [ticketCategory, setTicketCategory] = useState('Account & Login');
  const [ticketEmail, setTicketEmail] = useState(isAuthenticated ? profile?.email || '' : '');
  const [ticketTxRef, setTicketTxRef] = useState('');
  const [ticketMessage, setTicketMessage] = useState('');
  const [ticketSubmitting, setTicketSubmitting] = useState(false);
  const [ticketError, setTicketError] = useState('');
  const [ticketCreatedId, setTicketCreatedId] = useState<string | null>(null);
  const [ticketEmailDispatched, setTicketEmailDispatched] = useState(false);

  useEffect(() => {
    void fetchSupportConfigApi().then((res) => {
      if (res.data.supportEmail) setSupportEmail(res.data.supportEmail);
      setAiConfigured(Boolean(res.data.aiConfigured));
    });
  }, []);

  useEffect(() => {
    chatScrollRef.current?.scrollTo({
      top: chatScrollRef.current.scrollHeight,
      behavior: 'smooth',
    });
  }, [messages, chatLoading]);

  useEffect(() => {
    micMutedRef.current = micMuted;
  }, [micMuted]);

  const stopPlaybackQueue = () => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Ignore already stopped
      }
    }
    activeSourcesRef.current.clear();
    if (playbackCtxRef.current) {
      nextPlayTimeRef.current = playbackCtxRef.current.currentTime;
    } else {
      nextPlayTimeRef.current = 0;
    }
    setAiSpeaking(false);
  };

  const stopMicCapture = () => {
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (micStreamRef.current) {
      for (const track of micStreamRef.current.getTracks()) {
        track.stop();
      }
      micStreamRef.current = null;
    }
    if (captureCtxRef.current) {
      void captureCtxRef.current.close().catch(() => {});
      captureCtxRef.current = null;
    }
  };

  const stopLiveVoiceCall = (preserveErrorStatus = false) => {
    stopPlaybackQueue();
    stopMicCapture();
    if (playbackCtxRef.current) {
      void playbackCtxRef.current.close().catch(() => {});
      playbackCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
    voiceReadyRef.current = false;
    setVoiceStatus((prev) => (preserveErrorStatus && prev === 'error' ? 'error' : 'idle'));
    setAiSpeaking(false);
  };

  useEffect(() => {
    return () => {
      stopLiveVoiceCall();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const attachMicrophoneToActiveCall = async (): Promise<boolean> => {
    if (!navigator.mediaDevices?.getUserMedia) {
      setVoiceNotice(
        isInIframe
          ? 'Microphone access is blocked inside this embedded preview. Speaker + Text Live Mode is active — type below to hear FastDL AI respond out loud, or open in a full browser tab for microphone access.'
          : 'Microphone capture is unavailable in this browser. Speaker + Text Live Mode is active — type below and FastDL AI will speak back live.'
      );
      setMicMode('text_speaker');
      setMicMuted(true);
      return false;
    }

    try {
      const micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      stopMicCapture();
      micStreamRef.current = micStream;

      const captureCtx = createAudioContext(16000);
      captureCtxRef.current = captureCtx;
      if (captureCtx.state === 'suspended') {
        await captureCtx.resume();
      }

      const sourceNode = captureCtx.createMediaStreamSource(micStream);
      const processor = captureCtx.createScriptProcessor(2048, 1, 1);
      processorRef.current = processor;
      processor.onaudioprocess = (audioEvent) => {
        if (micMutedRef.current) return;
        const activeWs = wsRef.current;
        if (!activeWs || activeWs.readyState !== WebSocket.OPEN) return;
        const inputData = audioEvent.inputBuffer.getChannelData(0);
        const encoded = downsampleAndEncodePcm16(inputData, captureCtx.sampleRate);
        activeWs.send(
          JSON.stringify({
            type: 'audio',
            mimeType: 'audio/pcm;rate=16000',
            data: encoded,
          })
        );
      };
      sourceNode.connect(processor);
      processor.connect(captureCtx.destination);

      setMicMode('mic');
      setMicMuted(false);
      setVoiceNotice('');
      return true;
    } catch (err) {
      stopMicCapture();
      setMicMode('text_speaker');
      setMicMuted(true);
      if (isMicPermissionIssue(err)) {
        setVoiceNotice(
          isInIframe
            ? 'Microphone permission was blocked by the embedded preview frame. Speaker + Text Live Mode is ready — type or tap a question below to hear FastDL AI speak back, or open in a full tab for mic access.'
            : 'Microphone permission was denied or unavailable on this device. Speaker + Text Live Mode is active — type or tap a question below to hear FastDL AI speak back, or grant microphone permission and tap Retry Mic.'
        );
      } else {
        setVoiceNotice(
          'Could not initialize microphone audio on this device. Speaker + Text Live Mode is active — type below to hear FastDL AI respond out loud.'
        );
      }
      return false;
    }
  };

  const startLiveVoiceCall = async (options?: { textOnly?: boolean }) => {
    if (voiceStatus === 'connecting' || voiceStatus === 'live') return;
    stopLiveVoiceCall();
    setVoiceError('');
    setVoiceNotice('');
    setVoiceStatus('connecting');
    voiceReadyRef.current = false;

    try {
      const playbackCtx = createAudioContext(24000);
      playbackCtxRef.current = playbackCtx;
      nextPlayTimeRef.current = playbackCtx.currentTime;
      if (playbackCtx.state === 'suspended') {
        await playbackCtx.resume();
      }

      let hasMic = false;
      if (options?.textOnly) {
        setMicMode('text_speaker');
        setMicMuted(true);
        setVoiceNotice(
          'Speaker + Text Live Mode is active. Type or tap a prompt below and FastDL AI will respond with live spoken audio.'
        );
      } else {
        hasMic = await attachMicrophoneToActiveCall();
      }

      const token = getInMemorySessionToken() || undefined;
      const ws = new WebSocket(buildWebSocketUrl('/api/live-voice', token ? { token } : undefined));
      wsRef.current = ws;

      ws.onmessage = (event) => {
        try {
          const payload = JSON.parse(String(event.data)) as {
            type: string;
            data?: string;
            text?: string;
            message?: string;
          };

          if (payload.type === 'ready') {
            voiceReadyRef.current = true;
            setVoiceStatus('live');
            setVoiceTranscripts((prev) =>
              prev.length > 0
                ? prev
                : [
                    {
                      id: `sys_${Date.now()}`,
                      speaker: 'ai',
                      text: hasMic
                        ? 'Connected to FastDL Bank Live Voice Support. Speak naturally or type below anytime!'
                        : 'Connected in Speaker + Text Live Mode. Type or tap a question below and FastDL AI will speak back live!',
                    },
                  ]
            );
            return;
          }

          if (payload.type === 'interrupted') {
            stopPlaybackQueue();
            return;
          }

          if (payload.type === 'input_transcript' && payload.text) {
            setVoiceTranscripts((prev) => {
              const last = prev[prev.length - 1];
              if (last && last.speaker === 'user') {
                return [...prev.slice(0, -1), { ...last, text: `${last.text} ${payload.text}`.trim() }];
              }
              return [...prev, { id: `u_${Date.now()}`, speaker: 'user', text: payload.text! }];
            });
            return;
          }

          if (payload.type === 'output_transcript' && payload.text) {
            setVoiceTranscripts((prev) => {
              const last = prev[prev.length - 1];
              if (last && last.speaker === 'ai') {
                return [...prev.slice(0, -1), { ...last, text: `${last.text}${payload.text}` }];
              }
              return [...prev, { id: `a_${Date.now()}`, speaker: 'ai', text: payload.text! }];
            });
            return;
          }

          if (payload.type === 'audio' && payload.data && playbackCtxRef.current) {
            const ctx = playbackCtxRef.current;
            if (ctx.state === 'suspended') {
              void ctx.resume().catch(() => {});
            }
            const pcm = decodePcm24kToFloat32(payload.data);
            if (pcm.length === 0) return;
            const audioBuf = ctx.createBuffer(1, pcm.length, 24000);
            audioBuf.getChannelData(0).set(pcm);
            const source = ctx.createBufferSource();
            source.buffer = audioBuf;
            source.connect(ctx.destination);
            const startAt = Math.max(ctx.currentTime + 0.015, nextPlayTimeRef.current);
            source.start(startAt);
            nextPlayTimeRef.current = startAt + audioBuf.duration;
            activeSourcesRef.current.add(source);
            setAiSpeaking(true);
            source.onended = () => {
              activeSourcesRef.current.delete(source);
              if (activeSourcesRef.current.size === 0) {
                setAiSpeaking(false);
              }
            };
            return;
          }

          if (payload.type === 'error') {
            setVoiceError(
              payload.message ||
                `Live Voice connection encountered an error. Contact ${supportEmail}.`
            );
            setVoiceStatus('error');
            stopLiveVoiceCall(true);
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onerror = () => {
        setVoiceError(
          `Could not connect to Live Voice server. Please try AI Instant Chat or email ${supportEmail}.`
        );
        setVoiceStatus('error');
        stopLiveVoiceCall(true);
      };

      ws.onclose = () => {
        if (!voiceReadyRef.current) {
          setVoiceError((prev) =>
            prev || `Live Voice connection closed before starting. Please retry or email ${supportEmail}.`
          );
          setVoiceStatus('error');
          stopMicCapture();
          return;
        }
        setVoiceStatus((prev) => (prev === 'error' ? 'error' : 'idle'));
        stopMicCapture();
      };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : `Unable to start Live AI Voice. Please try AI Instant Chat or email ${supportEmail}.`;
      setVoiceError(msg);
      setVoiceStatus('error');
      stopLiveVoiceCall(true);
    }
  };

  const sendLiveVoiceText = (rawText: string) => {
    const clean = rawText.trim();
    const activeWs = wsRef.current;
    if (!clean || !activeWs || activeWs.readyState !== WebSocket.OPEN) return;
    if (playbackCtxRef.current && playbackCtxRef.current.state === 'suspended') {
      void playbackCtxRef.current.resume().catch(() => {});
    }
    stopPlaybackQueue();
    setVoiceTranscripts((prev) => [
      ...prev,
      { id: `u_${Date.now()}`, speaker: 'user', text: clean },
    ]);
    setVoiceTextInput('');
    activeWs.send(JSON.stringify({ type: 'text', text: clean }));
  };

  const sendMessage = async (text: string) => {
    const clean = text.trim();
    if (!clean || chatLoading) return;
    setChatError('');
    const nextHistory: ChatMessage[] = [...messages, { role: 'user', text: clean }];
    setMessages(nextHistory);
    setInputText('');
    setChatLoading(true);

    try {
      const res = await askAiAssistantApi({
        messages: nextHistory.filter((_, idx) => idx > 0).slice(-10),
        topic: initialTopic,
      });
      if (!res.ok || !res.data.reply) {
        setChatError(
          res.data.error ||
            `Unable to reach FastDL AI right now. Please email Customer Service at ${supportEmail}.`
        );
        return;
      }
      setMessages((prev) => [...prev, { role: 'model', text: res.data.reply! }]);
    } finally {
      setChatLoading(false);
    }
  };

  const handleSubmitTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ticketSubmitting) return;
    setTicketError('');
    setTicketSubmitting(true);
    try {
      const res = await submitSupportTicketApi({
        subject: ticketSubject.trim() || 'FastDL Customer Service Inquiry',
        category: ticketCategory,
        email: ticketEmail.trim(),
        customerName: isAuthenticated ? profile?.fullName || profile?.firstName || 'FastDL Customer' : 'FastDL Guest User',
        transactionReference: ticketTxRef.trim() || undefined,
        message: ticketMessage.trim(),
      });
      if (!res.ok || !res.data.ticket) {
        setTicketError(
          res.data.error ||
            `Could not submit your ticket. Please email ${supportEmail} directly.`
        );
        return;
      }
      setTicketCreatedId(res.data.ticket.id);
      setTicketEmailDispatched(Boolean(res.data.emailDispatched));
    } finally {
      setTicketSubmitting(false);
    }
  };

  const quickPrompts = isAuthenticated
    ? [
        'How does QR Pay & Scan work?',
        'How do real-time referrals credit my wallet?',
        'What is the monthly Stamp Duty deduction?',
        'Why would my account be frozen and how do I unfreeze it?',
      ]
    : [
        'I forgot my 4-digit PIN or cannot log in',
        'Why is the app asking for Face Liveness verification?',
        'How do I open a FastDL account and get referral bonuses?',
        'My account is frozen — how do I contact support?',
      ];

  return (
    <div className="fixed inset-0 z-50 bg-[#F7F8FA] text-[#1A1D23] flex flex-col overflow-hidden">
      {/* Full-Page Top Navigation Bar */}
      <header className="shrink-0 bg-white border-b border-gray-100 px-4 sm:px-6 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              stopLiveVoiceCall();
              onClose();
            }}
            aria-label="Back"
            className="w-9 h-9 rounded-full bg-[#F4F6F8] hover:bg-gray-200 flex items-center justify-center shrink-0 transition-colors"
          >
            <ChevronLeft className="w-5 h-5 text-[#1A1D23]" />
          </button>
          <div className="min-w-0">
            <h1 className="text-[15px] sm:text-base font-extrabold text-[#1A1D23] truncate flex items-center gap-1.5">
              <Headset className="w-4 h-4 text-[#BA7E44] shrink-0" />
              <span>FastDL Help &amp; Customer Service</span>
            </h1>
            <p className="text-[11px] text-gray-500 truncate">
              Instant Trained AI · Live Voice Support · Direct Email Escalation
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            navigator.clipboard?.writeText(supportEmail);
            setCopiedEmail(true);
            window.setTimeout(() => setCopiedEmail(false), 1800);
          }}
          className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F5EBDD] text-[#9C6230] text-[11px] font-bold hover:bg-[#EBDDC9] transition-colors shrink-0"
        >
          <Mail className="w-3.5 h-3.5" />
          <span>{copiedEmail ? 'Email Copied!' : supportEmail}</span>
        </button>
      </header>

      {/* Customer Care Direct Email Strip + Tabs */}
      <div className="shrink-0 bg-white border-b border-gray-100 px-4 sm:px-6 pt-3 pb-3">
        <div className="max-w-4xl mx-auto space-y-3">
          <div className="px-3.5 py-2.5 rounded-2xl bg-[#FAF5EE] border border-[#BA7E44]/20 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 text-[#6E451F]">
              <ShieldCheck className="w-4 h-4 text-[#BA7E44] shrink-0" />
              <span>
                Need human escalation or account review? Email{' '}
                <strong className="select-all text-[#1A1D23]">{supportEmail}</strong> for the fastest official answers.
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(supportEmail);
                setCopiedEmail(true);
                window.setTimeout(() => setCopiedEmail(false), 1800);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-[#BA7E44]/25 text-[#9C6230] text-[11px] font-bold"
            >
              {copiedEmail ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              {copiedEmail ? 'Copied' : 'Copy Email'}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('chat')}
              className={`h-10 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                activeTab === 'chat'
                  ? 'bg-[#BA7E44] text-white shadow-xs'
                  : 'bg-[#F4F6F8] text-gray-600 hover:bg-gray-200'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>AI Instant Chat</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('voice')}
              className={`h-10 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                activeTab === 'voice'
                  ? 'bg-[#BA7E44] text-white shadow-xs'
                  : 'bg-[#F4F6F8] text-gray-600 hover:bg-gray-200'
              }`}
            >
              <Volume2 className="w-3.5 h-3.5" />
              <span>Live AI Voice</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('ticket')}
              className={`h-10 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                activeTab === 'ticket'
                  ? 'bg-[#BA7E44] text-white shadow-xs'
                  : 'bg-[#F4F6F8] text-gray-600 hover:bg-gray-200'
              }`}
            >
              <Mail className="w-3.5 h-3.5" />
              <span>Email Ticket</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 min-h-0 flex flex-col max-w-4xl w-full mx-auto">
        {activeTab === 'chat' && (
          <>
            <div ref={chatScrollRef} className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-3">
              {aiConfigured === false && (
                <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <div>
                    Live Gemini AI is waiting for <strong>GEMINI_API_KEY</strong> on the server. You can switch to the{' '}
                    <button
                      type="button"
                      onClick={() => setActiveTab('ticket')}
                      className="underline font-bold"
                    >
                      Email Ticket
                    </button>{' '}
                    tab or email <strong>{supportEmail}</strong> anytime.
                  </div>
                </div>
              )}

              {messages.map((m, idx) => (
                <div
                  key={idx}
                  className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[88%] sm:max-w-[75%] rounded-2xl px-4 py-3 text-[13px] leading-relaxed whitespace-pre-wrap shadow-2xs ${
                      m.role === 'user'
                        ? 'bg-[#BA7E44] text-white rounded-br-xs'
                        : 'bg-white border border-gray-100 text-[#1A1D23] rounded-bl-xs'
                    }`}
                  >
                    {m.role === 'model' && (
                      <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-[#9C6230] mb-1">
                        <Bot className="w-3.5 h-3.5" />
                        FastDL AI Customer Service
                      </div>
                    )}
                    {m.text}
                  </div>
                </div>
              ))}

              {chatLoading && (
                <div className="flex justify-start">
                  <div className="rounded-2xl rounded-bl-xs px-4 py-3 bg-white border border-gray-100 text-xs text-gray-500 inline-flex items-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#BA7E44]" />
                    Checking FastDL knowledge base...
                  </div>
                </div>
              )}

              {chatError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-100 text-xs text-red-700 space-y-2">
                  <div className="flex items-start gap-1.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{chatError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTicketSubject(inputText || initialTopic || 'Support Escalation');
                      setActiveTab('ticket');
                    }}
                    className="px-3 py-1.5 rounded-lg bg-red-600 text-white text-[11px] font-bold"
                  >
                    Send Email Ticket to {supportEmail}
                  </button>
                </div>
              )}

              {/* Quick Suggestions */}
              <div className="pt-2">
                <div className="text-[11px] font-semibold text-gray-500 mb-2">Quick Help Topics</div>
                <div className="flex flex-wrap gap-1.5">
                  {quickPrompts.map((q) => (
                    <button
                      key={q}
                      type="button"
                      disabled={chatLoading}
                      onClick={() => void sendMessage(q)}
                      className="text-[11px] px-3 py-1.5 rounded-xl bg-white border border-gray-200 hover:border-[#BA7E44] hover:bg-[#FAF5EE] text-[#1A1D23] font-medium transition-colors"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(inputText);
              }}
              className="shrink-0 p-4 sm:px-6 bg-white border-t border-gray-100 flex items-center gap-2"
            >
              <input
                type="text"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder="Ask FastDL Customer Service AI anything..."
                className="flex-1 h-11 px-4 rounded-xl bg-[#F4F6F8] text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
              />
              <button
                type="submit"
                disabled={chatLoading || !inputText.trim()}
                aria-label="Send message"
                className="w-11 h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-50 text-white flex items-center justify-center shrink-0 transition-colors"
              >
                <Send className="w-4 h-4" />
              </button>
            </form>
          </>
        )}

        {activeTab === 'voice' && (
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 flex flex-col gap-4">
            <div className="bg-white rounded-3xl border border-gray-100 p-6 text-center space-y-4 shadow-xs">
              <div className="flex justify-center">
                <div
                  className={`w-24 h-24 rounded-full flex items-center justify-center transition-all ${
                    voiceStatus === 'live'
                      ? aiSpeaking
                        ? 'bg-[#BA7E44] text-white ring-8 ring-[#BA7E44]/20 scale-105'
                        : micMode === 'text_speaker'
                        ? 'bg-emerald-600 text-white ring-8 ring-emerald-100'
                        : 'bg-emerald-600 text-white ring-8 ring-emerald-100'
                      : voiceStatus === 'connecting'
                      ? 'bg-[#F5EBDD] text-[#9C6230] animate-pulse'
                      : 'bg-[#F4F6F8] text-[#1A1D23]'
                  }`}
                >
                  {voiceStatus === 'connecting' ? (
                    <Loader2 className="w-9 h-9 animate-spin" />
                  ) : voiceStatus === 'live' ? (
                    <Volume2 className="w-9 h-9" />
                  ) : (
                    <Mic className="w-9 h-9" />
                  )}
                </div>
              </div>

              <div>
                <h2 className="text-base font-extrabold text-[#1A1D23]">
                  {voiceStatus === 'live'
                    ? aiSpeaking
                      ? 'FastDL AI Agent is speaking...'
                      : micMode === 'text_speaker'
                      ? 'Speaker + Text Live Mode Active'
                      : micMuted
                      ? 'Microphone Muted — Tap to Unmute'
                      : 'Live Call Active — Listening...'
                    : voiceStatus === 'connecting'
                    ? 'Connecting to FastDL Live AI Voice...'
                    : 'Talk Live with FastDL AI Support'}
                </h2>
                <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
                  Speak naturally or send text prompts in real time to ask about transfers, login PIN recovery, QR Pay, referrals, monthly stamp duty, or frozen accounts.
                </p>
              </div>

              {voiceNotice && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 text-left space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                    <span>{voiceNotice}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pl-6">
                    {voiceStatus === 'live' && micMode === 'text_speaker' && (
                      <button
                        type="button"
                        onClick={() => void attachMicrophoneToActiveCall()}
                        className="px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-bold inline-flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" />
                        Retry Mic
                      </button>
                    )}
                    {isInIframe && standaloneUrl && (
                      <a
                        href={standaloneUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 text-[11px] font-bold inline-flex items-center gap-1 hover:bg-amber-100"
                      >
                        <ExternalLink className="w-3 h-3" />
                        Open Full Tab for Mic
                      </a>
                    )}
                  </div>
                </div>
              )}

              {voiceError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-100 text-xs text-red-700 text-left flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{voiceError}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                {voiceStatus !== 'live' && voiceStatus !== 'connecting' ? (
                  <>
                    <button
                      type="button"
                      onClick={() => void startLiveVoiceCall()}
                      className="h-12 px-6 rounded-2xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-sm font-bold inline-flex items-center gap-2 shadow-sm"
                    >
                      <Mic className="w-4 h-4" />
                      <span>Start Live Voice Support</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void startLiveVoiceCall({ textOnly: true })}
                      className="h-12 px-5 rounded-2xl bg-[#F4F6F8] hover:bg-gray-200 text-[#1A1D23] text-xs font-bold inline-flex items-center gap-2"
                    >
                      <Volume2 className="w-4 h-4 text-[#BA7E44]" />
                      <span>Speaker + Text Mode</span>
                    </button>
                  </>
                ) : (
                  <>
                    {micMode === 'mic' ? (
                      <button
                        type="button"
                        onClick={() => setMicMuted((m) => !m)}
                        className={`h-12 px-5 rounded-2xl text-xs font-bold inline-flex items-center gap-2 border transition-colors ${
                          micMuted
                            ? 'bg-amber-50 border-amber-200 text-amber-800'
                            : 'bg-[#F4F6F8] border-gray-200 text-[#1A1D23]'
                        }`}
                      >
                        {micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                        <span>{micMuted ? 'Unmute Mic' : 'Mute Mic'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void attachMicrophoneToActiveCall()}
                        className="h-12 px-5 rounded-2xl bg-[#F5EBDD] hover:bg-[#EBDDC9] text-[#9C6230] text-xs font-bold inline-flex items-center gap-2"
                      >
                        <Mic className="w-4 h-4" />
                        <span>Enable Mic</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => stopLiveVoiceCall(false)}
                      className="h-12 px-5 rounded-2xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-2"
                    >
                      <PhoneOff className="w-4 h-4" />
                      <span>End Call</span>
                    </button>
                  </>
                )}
              </div>

              {voiceStatus === 'live' && (
                <div className="pt-3 border-t border-gray-100 space-y-2.5 text-left">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      sendLiveVoiceText(voiceTextInput);
                    }}
                    className="flex items-center gap-2"
                  >
                    <input
                      type="text"
                      value={voiceTextInput}
                      onChange={(e) => setVoiceTextInput(e.target.value)}
                      placeholder="Type a question and FastDL AI will speak back live..."
                      className="flex-1 h-11 px-4 rounded-xl bg-[#F4F6F8] text-xs sm:text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                    />
                    <button
                      type="submit"
                      disabled={!voiceTextInput.trim()}
                      aria-label="Send voice prompt"
                      className="w-11 h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-50 text-white flex items-center justify-center shrink-0"
                    >
                      <Send className="w-4 h-4" />
                    </button>
                  </form>
                  <div className="flex flex-wrap gap-1.5">
                    {quickPrompts.slice(0, 3).map((q) => (
                      <button
                        key={q}
                        type="button"
                        onClick={() => sendLiveVoiceText(q)}
                        className="text-[11px] px-2.5 py-1 rounded-lg bg-[#FAF5EE] border border-[#BA7E44]/20 text-[#6E451F] font-medium hover:bg-[#F5EBDD]"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {voiceTranscripts.length > 0 && (
              <div className="bg-white rounded-3xl border border-gray-100 p-4 space-y-2.5">
                <div className="text-[11px] font-bold text-gray-500 uppercase tracking-wide">
                  Live Conversation Transcript
                </div>
                <div className="space-y-2 max-h-64 overflow-y-auto">
                  {voiceTranscripts.map((item) => (
                    <div
                      key={item.id}
                      className={`p-2.5 rounded-xl text-xs leading-relaxed ${
                        item.speaker === 'user'
                          ? 'bg-[#FAF5EE] text-[#1A1D23] ml-8'
                          : 'bg-[#F4F6F8] text-[#1A1D23] mr-8'
                      }`}
                    >
                      <span className="font-bold mr-1.5 text-[#9C6230]">
                        {item.speaker === 'user' ? 'You:' : 'FastDL AI:'}
                      </span>
                      {item.text}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="text-center text-[11px] text-gray-500">
              For issues requiring human review, our team at{' '}
              <button
                type="button"
                onClick={() => setActiveTab('ticket')}
                className="font-bold text-[#9C6230] underline"
              >
                {supportEmail}
              </button>{' '}
              can assist directly.
            </div>
          </div>
        )}

        {activeTab === 'ticket' && (
          <div className="flex-1 overflow-y-auto p-4 sm:p-6">
            <div className="bg-white rounded-3xl border border-gray-100 p-5 sm:p-6 shadow-xs">
              {ticketCreatedId ? (
                <div className="py-6 text-center space-y-3">
                  <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-700 flex items-center justify-center mx-auto">
                    <CheckCircle2 className="w-6 h-6" />
                  </div>
                  <h3 className="text-base font-extrabold text-[#1A1D23]">Support Ticket Logged</h3>
                  <p className="text-xs text-gray-600 max-w-md mx-auto leading-relaxed">
                    Ticket ID <strong className="font-mono-tabular text-[#1A1D23]">{ticketCreatedId}</strong> has been logged for Customer Service at{' '}
                    <strong>{supportEmail}</strong>.
                    {ticketEmailDispatched
                      ? ' An email copy has been sent to Customer Service.'
                      : ` You can also send follow-ups directly to ${supportEmail} with your Ticket ID.`}
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
                    <a
                      href={`mailto:${supportEmail}?subject=${encodeURIComponent(
                        `[${ticketCreatedId}] ${ticketSubject || 'FastDL Support Request'}`
                      )}`}
                      className="px-4 h-10 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      Email {supportEmail}
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        setTicketCreatedId(null);
                        setTicketMessage('');
                      }}
                      className="px-4 h-10 rounded-xl bg-[#F4F6F8] text-xs font-bold text-[#1A1D23]"
                    >
                      Submit Another Ticket
                    </button>
                  </div>
                </div>
              ) : (
                <form onSubmit={handleSubmitTicket} className="space-y-4">
                  <div>
                    <h2 className="text-base font-extrabold text-[#1A1D23]">
                      Email FastDL Customer Service
                    </h2>
                    <p className="text-xs text-gray-500 mt-0.5">
                      Tickets are routed directly to <strong className="text-[#9C6230]">{supportEmail}</strong> for manual account review, reversals, or unfreeze requests.
                    </p>
                  </div>

                  {ticketError && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-100 text-xs text-red-700 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{ticketError}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                        Category
                      </label>
                      <select
                        value={ticketCategory}
                        onChange={(e) => setTicketCategory(e.target.value)}
                        className="w-full h-11 px-3 rounded-xl bg-[#F4F6F8] text-xs font-medium outline-none focus:ring-2 focus:ring-[#BA7E44]"
                      >
                        <option value="Account & Login">Account Recovery / Frozen Account</option>
                        <option value="Bank Transfer / Deposit">Pending Deposit or Bank Transfer</option>
                        <option value="QR Pay & Referrals">QR Pay / Referral Bonus</option>
                        <option value="Stamp Duty & Charges">Stamp Duty / Wallet Deduction</option>
                        <option value="Airtime / Data VTU">Airtime, Data &amp; Bills</option>
                        <option value="General Support">General Question</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                        Your Reply Email *
                      </label>
                      <input
                        type="email"
                        required
                        value={ticketEmail}
                        onChange={(e) => setTicketEmail(e.target.value)}
                        placeholder="you@example.com"
                        className="w-full h-11 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                        Subject
                      </label>
                      <input
                        type="text"
                        value={ticketSubject}
                        onChange={(e) => setTicketSubject(e.target.value)}
                        placeholder="Briefly summarize your request"
                        className="w-full h-11 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                        Transaction Reference (optional)
                      </label>
                      <input
                        type="text"
                        value={ticketTxRef}
                        onChange={(e) => setTicketTxRef(e.target.value)}
                        placeholder="e.g. EMP_..., EM..., SD..."
                        className="w-full h-11 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono outline-none focus:ring-2 focus:ring-[#BA7E44]"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                      Describe Your Issue *
                    </label>
                    <textarea
                      required
                      rows={5}
                      value={ticketMessage}
                      onChange={(e) => setTicketMessage(e.target.value)}
                      placeholder="Share your registered phone number, account number, and what happened so Customer Service can help immediately..."
                      className="w-full p-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44] resize-none"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <a
                      href={`mailto:${supportEmail}?subject=${encodeURIComponent(
                        ticketSubject || 'FastDL Customer Service'
                      )}`}
                      className="text-xs font-semibold text-[#9C6230] hover:underline inline-flex items-center gap-1"
                    >
                      <Mail className="w-3.5 h-3.5" />
                      Open default mail app ({supportEmail})
                    </a>

                    <button
                      type="submit"
                      disabled={ticketSubmitting || !ticketMessage.trim() || !ticketEmail.trim()}
                      className="h-11 px-6 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-2"
                    >
                      {ticketSubmitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Sending Ticket...
                        </>
                      ) : (
                        <>
                          <Send className="w-4 h-4" />
                          Submit to {supportEmail}
                        </>
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
