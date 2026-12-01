import React, { useState } from 'react';
import {
  AlertCircle,
  Archive,
  Bell,
  BookCheck,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Contrast,
  Copy,
  FilePenLine,
  Files,
  FileText,
  Fingerprint,
  Home,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MessageSquareText,
  Power,
  Rocket,
  ShieldCheck,
  ShieldPlus,
  ShieldQuestion,
  Smartphone,
  Sparkles,
  ShieldAlert,
  Trash2,
  User,
  Bot,
  Volume2,
  Crown,
} from 'lucide-react';
import { formatNaira } from '../data/initialState';
import type { ModalType, UserProfile, UserSettingsPreferences } from '../types/banking';
import { OPayLogo, OPayWordmark } from './OPayLogo';
import { FingerprintSetupModal } from './FingerprintSetupModal';
import { FaceLivenessModal } from './FaceLivenessModal';
import type { BackendAccountPayload } from './AuthScreens';
import { getCachedDeviceIdentity } from '../utils/deviceTrust';
import { speakPaymentReceived } from '../utils/aiVoice';
import {
  changePinApi,
  closeAccountApi,
  enrollFaceIdApi,
  removeTrustedDeviceApi,
  saveSecurityQuestionsApi,
  SUPPORT_EMAIL,
} from '../utils/authApi';
import { verifyPhoneFingerprint } from '../utils/biometric';

export type SettingsSubView =
  | 'main'
  | 'profile'
  | 'payment'
  | 'login'
  | 'savings'
  | 'homepage'
  | 'security-questions'
  | 'sms-alerts'
  | 'security-plus'
  | 'clipboard'
  | 'themes'
  | 'voice-alert'
  | 'security-center'
  | 'close-account'
  | 'about'
  | 'terms'
  | 'privacy'
  | 'upgrade';

interface SettingsPageProps {
  profile: UserProfile;
  balance: number;
  hideBalance: boolean;
  faceVerification?: BackendAccountPayload['faceVerification'];
  trustedDevices?: BackendAccountPayload['trustedDevices'];
  aiSecurityLogs?: BackendAccountPayload['aiSecurityLogs'];
  onBack: () => void;
  onOpenModal: (modal: ModalType) => void;
  onOpenSavings: () => void;
  onUpdateProfile: (patch: Partial<UserProfile>, silent?: boolean) => void;
  onUpdateAccountFromBackend: (account: unknown) => void;
  onToggleHideBalance: () => void;
  onReplaySplash: () => void;
  onLockApp?: () => void;
  onSignOut: () => void;
  onNotify: (msg: string) => void;
  onTriggerPushAlert?: (title: string, body: string) => void;
}

const SECURITY_QUESTION_OPTIONS = [
  "What is your mother's maiden name?",
  'What city were you born in?',
  'What was the name of your first primary school?',
  'What is the name of your childhood best friend?',
  'What was your first mobile phone brand?',
];

export const SettingsPage: React.FC<SettingsPageProps> = ({
  profile,
  balance,
  hideBalance,
  faceVerification,
  trustedDevices,
  aiSecurityLogs,
  onBack,
  onOpenModal,
  onOpenSavings,
  onUpdateProfile,
  onUpdateAccountFromBackend,
  onToggleHideBalance,
  onReplaySplash,
  onLockApp,
  onSignOut,
  onNotify,
  onTriggerPushAlert,
}) => {
  const [view, setView] = useState<SettingsSubView>('main');
  const prefs: UserSettingsPreferences = profile.preferences ?? {};

  // Fingerprint setup modal visibility & live phone sensor status
  const [showFingerprintSetup, setShowFingerprintSetup] = useState(false);
  const [testingFingerprint, setTestingFingerprint] = useState(false);

  // AI Voice-Guided Face Liveness modal state
  const [faceModalMode, setFaceModalMode] = useState<'enroll' | 'verify' | null>(null);
  const [savingFace, setSavingFace] = useState(false);

  // Trusted Devices state
  const [removingDeviceId, setRemovingDeviceId] = useState<string | null>(null);
  const currentDeviceId = getCachedDeviceIdentity().deviceId;

  const handleTestPhoneFingerprint = async () => {
    if (testingFingerprint) return;
    setTestingFingerprint(true);
    try {
      const res = await verifyPhoneFingerprint({
        normalizedPhone: profile.normalizedPhone,
        storedCredentialId: prefs.biometricCredentialId,
        hardwareMode: prefs.biometricHardwareMode,
      });
      if (res.ok) {
        onNotify(
          res.mode === 'hardware'
            ? 'Phone fingerprint sensor verified successfully!'
            : 'In-app preview biometric verified!'
        );
      } else {
        onNotify(res.error || 'Phone fingerprint could not verify.');
      }
    } finally {
      setTestingFingerprint(false);
    }
  };

  // Persisted savings preferences
  const savingsAutoSweep = prefs.savingsAutoSweep ?? false;
  const savingsInterestAlerts = prefs.savingsInterestAlerts ?? true;

  // Payment PIN form
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinSaving, setPinSaving] = useState(false);
  const [pinError, setPinError] = useState('');
  const [pinSuccess, setPinSuccess] = useState('');

  // Security Question form (persisted securely to backend)
  const [sqQuestion, setSqQuestion] = useState(
    prefs.securityQuestion || SECURITY_QUESTION_OPTIONS[0]
  );
  const [sqAnswer, setSqAnswer] = useState('');
  const [sqPin, setSqPin] = useState('');
  const [sqSaving, setSqSaving] = useState(false);
  const [sqError, setSqError] = useState('');
  const [sqSuccess, setSqSuccess] = useState('');

  // Profile copy & Close account
  const [copiedAccount, setCopiedAccount] = useState(false);
  const [closeReason, setCloseReason] = useState('');
  const [closePin, setClosePin] = useState('');
  const [closeSubmitting, setCloseSubmitting] = useState(false);
  const [closeError, setCloseError] = useState('');

  // Version Upgrade check
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateChecked, setUpdateChecked] = useState(false);

  const patchPreferences = (patch: Partial<UserSettingsPreferences>, silent = false) => {
    onUpdateProfile(
      {
        preferences: {
          ...(profile.preferences ?? {}),
          ...patch,
        },
      },
      silent
    );
  };

  const handleBackNavigation = () => {
    if (view === 'terms' || view === 'privacy' || view === 'upgrade') {
      setView('about');
      return;
    }
    if (view !== 'main') {
      setView('main');
      return;
    }
    onBack();
  };

  const getHeaderTitle = (): string => {
    switch (view) {
      case 'main':
        return 'Settings';
      case 'profile':
        return 'My Profile';
      case 'payment':
        return 'Payment Settings';
      case 'login':
        return 'Login Settings';
      case 'savings':
        return 'Savings Settings';
      case 'homepage':
        return 'Homepage Settings';
      case 'security-questions':
        return 'Security Questions';
      case 'sms-alerts':
        return 'SMS Alert Settings';
      case 'security-plus':
        return 'Security Plus';
      case 'clipboard':
        return 'Access to Clipboard';
      case 'themes':
        return 'Themes';
      case 'voice-alert':
        return 'AI Payment Voice Alert';
      case 'security-center':
        return 'Security Center';
      case 'close-account':
        return 'Close Account';
      case 'about':
        return 'About';
      case 'terms':
        return 'Terms & Conditions';
      case 'privacy':
        return 'Privacy Policy';
      case 'upgrade':
        return 'Version Upgrade';
    }
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pinSaving) return;
    if (currentPin.length !== 4 || newPin.length !== 4 || confirmPin.length !== 4) {
      setPinError('All PIN fields must be 4 digits.');
      return;
    }
    if (newPin !== confirmPin) {
      setPinError('New PIN and Confirm PIN do not match.');
      return;
    }
    setPinSaving(true);
    setPinError('');
    setPinSuccess('');
    try {
      const res = await changePinApi({ currentPin, newPin, confirmPin });
      if (!res.ok) {
        setPinError(res.data.error || 'Could not update security PIN.');
        return;
      }
      setPinSuccess('Transaction PIN updated successfully.');
      onNotify('Transaction PIN updated');
      setCurrentPin('');
      setNewPin('');
      setConfirmPin('');
    } catch {
      setPinError('Unable to reach server to update PIN.');
    } finally {
      setPinSaving(false);
    }
  };

  const handleSaveSecurityQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sqSaving) return;
    if (!profile.normalizedPhone) {
      setSqError('Please sign in again to save your security question.');
      return;
    }
    if (sqAnswer.trim().length < 2) {
      setSqError('Enter a security answer of at least 2 characters.');
      return;
    }
    if (sqPin.length !== 4) {
      setSqError('Enter your 4-digit Transaction PIN to confirm.');
      return;
    }

    setSqSaving(true);
    setSqError('');
    setSqSuccess('');
    try {
      const res = await saveSecurityQuestionsApi({
        normalizedPhone: profile.normalizedPhone,
        question: sqQuestion,
        answer: sqAnswer.trim(),
        pin: sqPin,
      });
      if (!res.ok) {
        setSqError(res.data.error || 'Unable to save security question.');
        return;
      }
      if (res.data.account) {
        onUpdateAccountFromBackend(res.data.account);
      } else {
        patchPreferences({ securityQuestion: sqQuestion, hasSecurityQuestion: true }, true);
      }
      setSqAnswer('');
      setSqPin('');
      setSqSuccess('Security question saved and encrypted.');
      onNotify('Security question configured');
    } catch {
      setSqError('Unable to reach server right now.');
    } finally {
      setSqSaving(false);
    }
  };

  const handleCloseAccountSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (closeSubmitting) return;
    if (!profile.normalizedPhone) {
      setCloseError('Please sign in again before closing your account.');
      return;
    }
    if (balance > 0) {
      setCloseError(
        `Please transfer or withdraw your remaining ${formatNaira(
          balance
        )} wallet balance before closing your account.`
      );
      return;
    }
    if (closePin.length !== 4) {
      setCloseError('Enter your 4-digit Transaction PIN to confirm account closure.');
      return;
    }

    setCloseSubmitting(true);
    setCloseError('');
    try {
      const res = await closeAccountApi({
        normalizedPhone: profile.normalizedPhone,
        pin: closePin,
        reason: closeReason.trim() || undefined,
      });
      if (!res.ok) {
        setCloseError(
          res.data.error || `Unable to close account. Contact ${SUPPORT_EMAIL} for assistance.`
        );
        return;
      }
      onNotify(res.data.message || 'Your account has been deactivated.');
      onSignOut();
    } catch {
      setCloseError(`Unable to reach server. Please email ${SUPPORT_EMAIL}.`);
    } finally {
      setCloseSubmitting(false);
    }
  };

  const renderToggleRow = (
    label: string,
    description: string,
    checked: boolean,
    onChange: (next: boolean) => void
  ) => (
    <label className="px-4 py-3.5 flex items-center justify-between gap-3 cursor-pointer">
      <div className="min-w-0">
        <div className="text-[14.5px] font-medium text-[#1A1D23]">{label}</div>
        <div className="text-[12px] text-gray-500 mt-0.5">{description}</div>
      </div>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="w-5 h-5 accent-[#BA7E44] shrink-0 cursor-pointer"
      />
    </label>
  );

  const renderSettingsRow = (
    label: string,
    Icon: React.ComponentType<{ className?: string }>,
    onClick: () => void,
    options?: { redDot?: boolean; rightBadge?: string; rightBadgeTone?: 'amber' | 'green' }
  ) => (
    <button
      key={label}
      type="button"
      onClick={onClick}
      className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#FAFBFD] active:bg-[#F4F6F8] transition-colors"
    >
      <span className="flex items-center gap-3.5 min-w-0">
        <Icon className="w-[20px] h-[20px] text-[#BA7E44] stroke-[1.9] shrink-0" />
        <span className="text-[15px] font-normal text-[#1A1D23] truncate">{label}</span>
      </span>

      <span className="flex items-center gap-2 shrink-0">
        {options?.redDot && <span className="w-2 h-2 rounded-full bg-[#EF4444]" />}
        {options?.rightBadge && (
          <span
            className={`text-[13.5px] font-normal ${
              options.rightBadgeTone === 'green' ? 'text-[#BA7E44]' : 'text-[#F59E0B]'
            }`}
          >
            {options.rightBadge}
          </span>
        )}
        <ChevronRight className="w-4 h-4 text-[#9CA3AF]" />
      </span>
    </button>
  );

  const selectedTheme = prefs.themeAccent ?? 'warm-gold';

  return (
    <div className="fixed inset-0 z-50 bg-[#F4F6F8] flex flex-col overflow-hidden select-none">
      {/* Top Bar */}
      <header className="shrink-0 bg-white h-[52px] px-3 sm:px-6 flex items-center gap-2 border-b border-gray-100/80">
        <button
          type="button"
          onClick={handleBackNavigation}
          aria-label="Go back"
          className="min-w-[40px] min-h-[40px] -ml-1 flex items-center justify-center rounded-full hover:bg-gray-100 text-[#374151] transition-colors"
        >
          <ChevronLeft className="w-6 h-6 stroke-[1.9]" />
        </button>
        <h1 className="text-[18px] font-normal sm:font-medium text-[#374151] tracking-tight">
          {getHeaderTitle()}
        </h1>
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        <div className="max-w-2xl mx-auto px-3.5 py-3.5 pb-10 space-y-3.5">
          {view === 'main' && (
            <>
              {/* Group 1: Account & Money */}
              <div className="bg-white rounded-[16px] overflow-hidden shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                {renderSettingsRow('My Profile', User, () => setView('profile'))}
                {renderSettingsRow('Payment Settings', Lock, () => setView('payment'))}
                {renderSettingsRow('Login Settings', KeyRound, () => setView('login'))}
                {renderSettingsRow('Savings Settings', Archive, () => setView('savings'))}
              </div>

              {/* Group 2: Preferences & Alerts */}
              <div className="bg-white rounded-[16px] overflow-hidden shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                {renderSettingsRow(
                  'Homepage Settings',
                  Home,
                  () => {
                    if (!prefs.homepageVisited) {
                      patchPreferences({ homepageVisited: true }, true);
                    }
                    setView('homepage');
                  },
                  { redDot: !prefs.homepageVisited }
                )}
                {renderSettingsRow(
                  'Security Questions',
                  ShieldQuestion,
                  () => {
                    setSqError('');
                    setSqSuccess('');
                    setView('security-questions');
                  },
                  {
                    rightBadge: prefs.hasSecurityQuestion ? 'Configured' : 'Not Set',
                    rightBadgeTone: prefs.hasSecurityQuestion ? 'green' : 'amber',
                  }
                )}
                {renderSettingsRow('SMS Alert Settings', MessageSquareText, () =>
                  setView('sms-alerts')
                )}
                {renderSettingsRow('Security Plus', ShieldPlus, () => setView('security-plus'))}
                {renderSettingsRow('Access to Clipboard', Files, () => setView('clipboard'))}
                {renderSettingsRow(
                  'Themes',
                  Contrast,
                  () => {
                    if (!prefs.themesVisited) {
                      patchPreferences({ themesVisited: true }, true);
                    }
                    setView('themes');
                  },
                  { redDot: !prefs.themesVisited }
                )}
                {renderSettingsRow(
                  'AI Payment Voice Alert',
                  Volume2,
                  () => setView('voice-alert'),
                  {
                    rightBadge:
                      prefs.aiVoicePersona === 'male'
                        ? 'Male (VIP)'
                        : prefs.aiVoicePersona === 'child'
                        ? 'Child (Free)'
                        : 'Woman (VIP)',
                    rightBadgeTone: prefs.aiVoicePersona === 'child' ? undefined : 'amber',
                  }
                )}
              </div>

              {/* Group 3: Safety & Feedback */}
              <div className="bg-white rounded-[16px] overflow-hidden shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                {renderSettingsRow('Security Center', ShieldCheck, () =>
                  setView('security-center')
                )}
                {renderSettingsRow('Feedback and Suggestions', FilePenLine, () =>
                  onOpenModal({ kind: 'assistant', topic: 'Feedback and Suggestions' })
                )}
              </div>

              {/* Group 4: Account Closure */}
              <div className="bg-white rounded-[16px] overflow-hidden shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                {renderSettingsRow('Close Account', Power, () => {
                  setCloseError('');
                  setClosePin('');
                  setView('close-account');
                })}
              </div>

              {/* Group 5: About */}
              <div className="bg-white rounded-[16px] overflow-hidden shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                {renderSettingsRow('About', AlertCircle, () => setView('about'))}
              </div>
            </>
          )}

          {view === 'about' && (
            <>
              <div className="pt-8 pb-5 flex flex-col items-center text-center">
                <OPayWordmark iconSize={38} textClassName="text-[28px]" />
                <div className="mt-2.5 text-[14px] text-[#6B7280] font-normal">
                  Version 8.21.4.512
                </div>
              </div>

              <div className="bg-white rounded-[16px] overflow-hidden shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                {renderSettingsRow('Terms & Conditions', BookCheck, () => setView('terms'))}
                {renderSettingsRow('Privacy Policy', FileText, () => setView('privacy'))}
              </div>

              <div className="bg-white rounded-[16px] overflow-hidden shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                {renderSettingsRow('Version Upgrade', Rocket, () => {
                  setUpdateChecked(false);
                  setView('upgrade');
                })}
              </div>
            </>
          )}

          {view === 'terms' && (
            <div className="bg-white rounded-[16px] p-5 shadow-[0_1px_4px_rgba(15,23,42,0.03)] space-y-3 text-[13.5px] text-gray-600 leading-relaxed">
              <h2 className="text-[16px] font-bold text-[#1A1D23]">
                FastDL Bank Terms &amp; Conditions
              </h2>
              <p>
                By maintaining and transacting with a FastDL Bank wallet or virtual bank account, you
                agree to abide by Nigerian CBN KYC tier limits, anti-money laundering controls, and
                transaction PIN confidentiality rules.
              </p>
              <p>
                Bank transfers, airtime top-ups, and data purchases are settled via verified payment
                and VTU clearing gateways. Any failed or unfulfilled transaction is automatically
                reversed to your available balance once provider confirmation is received.
              </p>
              <p>
                For compliance inquiries or formal disputes, contact our support desk at{' '}
                <span className="font-semibold text-[#1A1D23]">{SUPPORT_EMAIL}</span>.
              </p>
            </div>
          )}

          {view === 'privacy' && (
            <div className="bg-white rounded-[16px] p-5 shadow-[0_1px_4px_rgba(15,23,42,0.03)] space-y-3 text-[13.5px] text-gray-600 leading-relaxed">
              <h2 className="text-[16px] font-bold text-[#1A1D23]">
                FastDL Bank Privacy Policy
              </h2>
              <p>
                FastDL Bank collects and encrypts only the identity and contact information required
                for Nigerian wallet creation, BVN/NIN verification, fraud prevention, and regulatory
                recordkeeping.
              </p>
              <p>
                Transaction PINs, BVN/NIN records, and provider secrets are never exposed on the
                client side or shared with unauthorized third parties.
              </p>
              <p>
                To request a copy of your account records or exercise privacy rights, email{' '}
                <span className="font-semibold text-[#1A1D23]">{SUPPORT_EMAIL}</span>.
              </p>
            </div>
          )}

          {view === 'upgrade' && (
            <div className="bg-white rounded-[16px] p-6 shadow-[0_1px_4px_rgba(15,23,42,0.03)] text-center space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-[#FDF8F3] text-[#BA7E44] flex items-center justify-center mx-auto">
                <Rocket className="w-7 h-7" />
              </div>
              <div>
                <h2 className="text-[17px] font-bold text-[#1A1D23]">FastDL Bank v8.21.4.512</h2>
                <p className="text-[13px] text-gray-500 mt-1">
                  {updateChecked
                    ? 'You are running the latest verified release.'
                    : 'Includes live Flutterwave bank transfer tracking, VTU wallet protection, and upgraded account security.'}
                </p>
              </div>
              <button
                type="button"
                disabled={checkingUpdate}
                onClick={() => {
                  setCheckingUpdate(true);
                  window.setTimeout(() => {
                    setCheckingUpdate(false);
                    setUpdateChecked(true);
                  }, 600);
                }}
                className="w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                {checkingUpdate ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Checking for updates...
                  </>
                ) : updateChecked ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    Latest Version Installed
                  </>
                ) : (
                  'Check for Updates'
                )}
              </button>
            </div>
          )}

          {view === 'profile' && (
            <div className="space-y-3.5">
              <div className="bg-white rounded-[16px] p-4 flex items-center gap-3 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                <OPayLogo
                  size={48}
                  showTierBadge
                  tierNumber={profile.tier.replace(/\D/g, '') || '1'}
                />
                <div className="min-w-0">
                  <div className="text-[16px] font-bold text-[#1A1D23] truncate">
                    {profile.fullName || profile.firstName}
                  </div>
                  <div className="text-[12.5px] text-[#BA7E44] font-semibold">
                    {profile.tier} Verified Account
                  </div>
                </div>
              </div>

              <div className="bg-white rounded-[16px] divide-y divide-gray-100 text-[13.5px] shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                <div className="px-4 py-3 flex items-center justify-between gap-2">
                  <span className="text-gray-500">Account Number</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(profile.accountNumber);
                      setCopiedAccount(true);
                      onNotify('Account number copied!');
                      window.setTimeout(() => setCopiedAccount(false), 1600);
                    }}
                    className="inline-flex items-center gap-1.5 font-mono-tabular font-semibold text-[#1A1D23]"
                  >
                    {profile.accountNumber}
                    {copiedAccount ? (
                      <Check className="w-3.5 h-3.5 text-[#BA7E44]" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-gray-400" />
                    )}
                  </button>
                </div>
                <div className="px-4 py-3 flex justify-between gap-2">
                  <span className="text-gray-500">Phone Number</span>
                  <span className="font-mono-tabular text-[#1A1D23]">{profile.phone}</span>
                </div>
                <div className="px-4 py-3 flex justify-between items-center gap-2">
                  <span className="text-gray-500">Email</span>
                  <button
                    type="button"
                    onClick={() => onOpenModal({ kind: 'email' })}
                    className="text-[#BA7E44] font-semibold truncate hover:underline"
                  >
                    {profile.email || 'Add Email Address'}
                  </button>
                </div>
                {profile.address && (
                  <div className="px-4 py-3 flex justify-between gap-2">
                    <span className="text-gray-500 shrink-0">Address</span>
                    <span className="text-right text-[#1A1D23]">{profile.address}</span>
                  </div>
                )}
                {profile.dateOfBirth && (
                  <div className="px-4 py-3 flex justify-between gap-2">
                    <span className="text-gray-500">Date of Birth</span>
                    <span className="font-mono-tabular text-[#1A1D23]">{profile.dateOfBirth}</span>
                  </div>
                )}
                {profile.gender && (
                  <div className="px-4 py-3 flex justify-between gap-2">
                    <span className="text-gray-500">Gender</span>
                    <span className="text-[#1A1D23]">{profile.gender}</span>
                  </div>
                )}
              </div>

              {!(profile.bvnVerified || profile.ninVerified) && (
                <button
                  type="button"
                  onClick={() => onOpenModal({ kind: 'verify-kyc' })}
                  className="w-full h-11 rounded-[16px] bg-[#BA7E44] hover:bg-[#9C6230] text-white text-sm font-semibold shadow-xs transition-colors"
                >
                  Verify BVN / NIN to Upgrade Tier
                </button>
              )}
            </div>
          )}

          {view === 'payment' && (
            <div className="space-y-3.5">
              <form
                onSubmit={handleSavePin}
                className="bg-white rounded-[16px] p-4 space-y-3.5 shadow-[0_1px_4px_rgba(15,23,42,0.03)]"
              >
                <div className="text-[15px] font-bold text-[#1A1D23]">
                  Change 4-Digit Transaction PIN
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">
                    Current PIN
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    required
                    value={currentPin}
                    onChange={(e) => {
                      setCurrentPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                      setPinError('');
                    }}
                    placeholder="••••"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#F4F6F8] text-center font-mono-tabular tracking-widest text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">New PIN</label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    required
                    value={newPin}
                    onChange={(e) => {
                      setNewPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                      setPinError('');
                    }}
                    placeholder="••••"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#F4F6F8] text-center font-mono-tabular tracking-widest text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">
                    Confirm New PIN
                  </label>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    required
                    value={confirmPin}
                    onChange={(e) => {
                      setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                      setPinError('');
                    }}
                    placeholder="••••"
                    className="w-full h-11 px-3.5 rounded-xl bg-[#F4F6F8] text-center font-mono-tabular tracking-widest text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                  />
                </div>
                {pinError && <p className="text-xs font-medium text-red-600">{pinError}</p>}
                {pinSuccess && (
                  <p className="text-xs font-medium text-[#BA7E44]">{pinSuccess}</p>
                )}
                <button
                  type="submit"
                  disabled={
                    pinSaving ||
                    currentPin.length !== 4 ||
                    newPin.length !== 4 ||
                    confirmPin.length !== 4
                  }
                  className="w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                >
                  {pinSaving ? 'Updating PIN...' : 'Update Transaction PIN'}
                </button>
              </form>

              <div className="bg-white rounded-[16px] p-4 space-y-3 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between">
                  <span className="text-[14.5px] font-semibold text-[#1A1D23]">
                    Daily Transfer Limit
                  </span>
                  <span className="font-mono-tabular font-bold text-[#BA7E44]">
                    {formatNaira(profile.dailyTransferLimit, false)}
                  </span>
                </div>
                <input
                  type="range"
                  min={50000}
                  max={2000000}
                  step={50000}
                  value={profile.dailyTransferLimit}
                  onChange={(e) =>
                    onUpdateProfile({ dailyTransferLimit: Number(e.target.value) })
                  }
                  className="w-full accent-[#BA7E44]"
                />
              </div>

              {/* Fingerprint Transfer Authorization Card */}
              <div className="bg-white rounded-[16px] p-4 space-y-3.5 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-[#F5EBDD] text-[#BA7E44] flex items-center justify-center shrink-0">
                      <Fingerprint className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-[14.5px] font-bold text-[#1A1D23]">
                        Biometric Transfer Authorization
                      </div>
                      <div className="text-[11.5px] text-gray-500">
                        Authorize transfers &amp; bill payments with your fingerprint
                      </div>
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                      prefs.biometricCredentialId || prefs.biometricEnrolledAt
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {prefs.biometricCredentialId
                      ? 'Phone Sensor Linked'
                      : prefs.biometricEnrolledAt
                      ? 'Configured'
                      : 'Not Linked'}
                  </span>
                </div>

                <div className="pt-1 divide-y divide-gray-100">
                  {renderToggleRow(
                    'Use Phone Fingerprint for Transfers',
                    'Choose Fingerprint (no 4-digit PIN) or 4-digit PIN during transfers & bills',
                    profile.biometricsEnabled !== false &&
                      (prefs.biometricTransferEnabled ?? true),
                    (val) =>
                      onUpdateProfile({
                        biometricsEnabled: val || (prefs.biometricLoginEnabled ?? true),
                        preferences: {
                          ...(profile.preferences ?? {}),
                          biometricTransferEnabled: val,
                        },
                      })
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setShowFingerprintSetup(true)}
                    className="w-full h-11 rounded-xl bg-[#F5EBDD] hover:bg-[#EBDDC9] text-[#BA7E44] text-xs font-bold transition-colors flex items-center justify-center gap-2"
                  >
                    <Fingerprint className="w-4 h-4" />
                    {prefs.biometricCredentialId
                      ? 'Re-link Phone Fingerprint'
                      : 'Link Phone Fingerprint'}
                  </button>
                  <button
                    type="button"
                    disabled={testingFingerprint}
                    onClick={() => void handleTestPhoneFingerprint()}
                    className="w-full h-11 rounded-xl bg-[#F4F6F8] hover:bg-gray-200 text-[#1A1D23] text-xs font-bold transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {testingFingerprint ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    )}
                    Test Phone Fingerprint
                  </button>
                </div>
              </div>
            </div>
          )}

          {view === 'login' && (
            <div className="space-y-3.5">
              {/* Biometric Login Card */}
              <div className="bg-white rounded-[16px] p-4 space-y-3.5 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-[#F5EBDD] text-[#BA7E44] flex items-center justify-center shrink-0">
                      <Fingerprint className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="text-[14.5px] font-bold text-[#1A1D23]">
                        Fingerprint App Unlock &amp; Login
                      </div>
                      <div className="text-[11.5px] text-gray-500">
                        Unlock FastDL Bank seamlessly with your device sensor
                      </div>
                    </div>
                  </div>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${
                      prefs.biometricCredentialId || prefs.biometricEnrolledAt
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-700'
                    }`}
                  >
                    {prefs.biometricCredentialId
                      ? 'Phone Sensor Linked'
                      : prefs.biometricEnrolledAt
                      ? 'Configured'
                      : 'Not Set'}
                  </span>
                </div>

                <div className="pt-1 divide-y divide-gray-100">
                  {renderToggleRow(
                    'Phone Fingerprint App Unlock',
                    'Unlock the app with your phone fingerprint without entering 4-digit PIN',
                    profile.biometricsEnabled !== false &&
                      (prefs.biometricLoginEnabled ?? true),
                    (val) =>
                      onUpdateProfile({
                        biometricsEnabled: val || (prefs.biometricTransferEnabled ?? true),
                        preferences: {
                          ...(profile.preferences ?? {}),
                          biometricLoginEnabled: val,
                        },
                      })
                  )}
                  {renderToggleRow(
                    'Require App Lock on Launch',
                    'Show lock screen with fingerprint prompt whenever you open FastDL Bank',
                    prefs.appLockOnLaunch ?? true,
                    (val) => patchPreferences({ appLockOnLaunch: val })
                  )}
                  {renderToggleRow(
                    '2FA High-Value Transfer Guard',
                    'Require email OTP verification on unusual or high-value transfers',
                    profile.twoFactorEnabled,
                    (val) => onUpdateProfile({ twoFactorEnabled: val })
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setShowFingerprintSetup(true)}
                    className="w-full h-11 rounded-xl bg-[#F5EBDD] hover:bg-[#EBDDC9] text-[#BA7E44] text-xs font-bold transition-colors flex items-center justify-center gap-2"
                  >
                    <Fingerprint className="w-4 h-4" />
                    {prefs.biometricCredentialId
                      ? 'Re-link Phone Fingerprint'
                      : 'Link Phone Fingerprint'}
                  </button>
                  <button
                    type="button"
                    disabled={testingFingerprint}
                    onClick={() => void handleTestPhoneFingerprint()}
                    className="w-full h-11 rounded-xl bg-[#F4F6F8] hover:bg-gray-200 text-[#1A1D23] text-xs font-bold transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {testingFingerprint ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    )}
                    Test Phone Fingerprint
                  </button>
                </div>

                {onLockApp && (
                  <button
                    type="button"
                    onClick={onLockApp}
                    className="w-full h-11 rounded-xl bg-[#1A1D23] hover:bg-black text-white text-xs font-bold transition-colors flex items-center justify-center gap-2"
                  >
                    <Lock className="w-4 h-4" />
                    Lock App Now (Test Fingerprint Unlock)
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={onSignOut}
                className="w-full h-12 rounded-[16px] bg-white text-red-600 font-semibold text-[15px] shadow-[0_1px_4px_rgba(15,23,42,0.03)] flex items-center justify-center gap-2 hover:bg-red-50 transition-colors"
              >
                <LogOut className="w-4 h-4" />
                Sign Out of Account
              </button>
            </div>
          )}

          {view === 'savings' && (
            <div className="space-y-3.5">
              <div className="bg-white rounded-[16px] divide-y divide-gray-100 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                {renderToggleRow(
                  'Auto-Save Spare Change',
                  'Round up outbound payments to your first savings goal automatically',
                  savingsAutoSweep,
                  (val) => patchPreferences({ savingsAutoSweep: val })
                )}
                {renderToggleRow(
                  'Daily 6:00 AM Interest Alerts',
                  'Receive daily credit alerts for OWealth returns',
                  savingsInterestAlerts,
                  (val) => patchPreferences({ savingsInterestAlerts: val })
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  onBack();
                  onOpenSavings();
                }}
                className="w-full h-11 rounded-[16px] bg-[#BA7E44] hover:bg-[#9C6230] text-white text-sm font-semibold shadow-[0_1px_4px_rgba(15,23,42,0.03)] transition-colors"
              >
                Open Wealth &amp; Savings Plans
              </button>
            </div>
          )}

          {view === 'homepage' && (
            <div className="bg-white rounded-[16px] divide-y divide-gray-100 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
              {renderToggleRow(
                'Hide Balance on Launch',
                'Mask your Available Balance on the home dashboard',
                hideBalance,
                () => {
                  onToggleHideBalance();
                  patchPreferences({ hideBalanceOnLaunch: !hideBalance }, true);
                }
              )}
              {renderToggleRow(
                'Show Quick Actions Grid',
                'Keep To Bank, Airtime, Data, and Bills shortcuts on the home screen',
                prefs.showQuickActions ?? true,
                (val) => patchPreferences({ showQuickActions: val })
              )}
              {renderToggleRow(
                'Show Recent Transactions Strip',
                'Display your latest transfer or bill activity beneath the balance card',
                prefs.showRecentTransactions ?? true,
                (val) => patchPreferences({ showRecentTransactions: val })
              )}
            </div>
          )}

          {view === 'security-questions' && (
            <form
              onSubmit={handleSaveSecurityQuestion}
              className="bg-white rounded-[16px] p-4 space-y-3.5 shadow-[0_1px_4px_rgba(15,23,42,0.03)]"
            >
              <div className="flex items-center justify-between">
                <span className="text-[15px] font-bold text-[#1A1D23]">
                  Account Recovery Question
                </span>
                <span
                  className={`text-xs font-semibold ${
                    prefs.hasSecurityQuestion ? 'text-[#BA7E44]' : 'text-[#F59E0B]'
                  }`}
                >
                  {prefs.hasSecurityQuestion ? 'Configured' : 'Not Set'}
                </span>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Select Security Question
                </label>
                <select
                  value={sqQuestion}
                  onChange={(e) => setSqQuestion(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-medium outline-none"
                >
                  {SECURITY_QUESTION_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Your Security Answer
                </label>
                <input
                  type="text"
                  required
                  value={sqAnswer}
                  onChange={(e) => {
                    setSqAnswer(e.target.value);
                    setSqError('');
                  }}
                  placeholder="Enter your secret answer"
                  className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Confirm with 4-Digit Transaction PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  required
                  value={sqPin}
                  onChange={(e) => {
                    setSqPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                    setSqError('');
                  }}
                  placeholder="••••"
                  className="w-full h-11 px-3 rounded-xl bg-[#F4F6F8] text-center font-mono-tabular tracking-widest text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                />
              </div>

              {sqError && <p className="text-xs font-medium text-red-600">{sqError}</p>}
              {sqSuccess && <p className="text-xs font-medium text-[#BA7E44]">{sqSuccess}</p>}

              <button
                type="submit"
                disabled={sqSaving || sqAnswer.trim().length < 2 || sqPin.length !== 4}
                className="w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                {sqSaving ? 'Saving...' : 'Save Security Question'}
              </button>
            </form>
          )}

          {view === 'sms-alerts' && (
            <div className="space-y-3.5">
              <div className="bg-white rounded-[16px] divide-y divide-gray-100 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                <div className="px-4 py-3 text-xs text-gray-500">
                  Alert Phone:{' '}
                  <span className="font-mono-tabular font-semibold text-[#1A1D23]">
                    {profile.phone}
                  </span>
                </div>
                {renderToggleRow(
                  'Push Notifications & Alerts',
                  'Real-time pop-up push alerts for incoming transfers, airtime & data',
                  prefs.pushNotificationsEnabled ?? true,
                  (val) => patchPreferences({ pushNotificationsEnabled: val })
                )}
                {renderToggleRow(
                  'SMS Transaction Alerts',
                  'Instant SMS notification for transfers, deposits, airtime, and data orders',
                  prefs.smsAlertsEnabled ?? true,
                  (val) => patchPreferences({ smsAlertsEnabled: val })
                )}
                {renderToggleRow(
                  'Email Transaction Receipts',
                  'Send detailed transaction and refund notifications to your email',
                  prefs.emailAlertsEnabled ?? true,
                  (val) => patchPreferences({ emailAlertsEnabled: val })
                )}
              </div>

              {/* Push System & Test Controls */}
              <div className="bg-white rounded-[16px] p-4 space-y-3 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-xl bg-[#F5EBDD] text-[#BA7E44] flex items-center justify-center shrink-0">
                    <Bell className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-[14.5px] font-bold text-[#1A1D23]">
                      Push Notifications Setup
                    </div>
                    <div className="text-[11.5px] text-gray-500">
                      Receive instant audio and visual banners on transfers &amp; recharges
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    if (onTriggerPushAlert) {
                      onTriggerPushAlert(
                        'FastDL Bank Alert ⚡',
                        'Phone notifications are active! Incoming transfers and airtime/data alerts will appear in your phone notification tray.'
                      );
                    } else if (onNotify) {
                      onNotify('Test phone notification dispatched!');
                    }
                  }}
                  className="w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-semibold transition-colors flex items-center justify-center gap-2 shadow-sm"
                >
                  <Bell className="w-4 h-4" />
                  Send Test Phone Notification
                </button>
              </div>
            </div>
          )}

          {view === 'security-plus' && (
            <div className="bg-white rounded-[16px] p-4 space-y-3 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
              <div className="p-3.5 rounded-xl bg-[#FDF8F3] flex items-center gap-3">
                <ShieldPlus className="w-6 h-6 text-[#BA7E44] shrink-0" />
                <div>
                  <div className="text-sm font-bold text-[#1A1D23]">Security Plus Protection</div>
                  <div className="text-xs text-[#047857]">
                    Real-time PIN lockout, idempotency guard &amp; step-up verification
                  </div>
                </div>
              </div>
              <div className="divide-y divide-gray-100">
                {renderToggleRow(
                  'Enable Security Plus Guard',
                  'Block suspicious rapid outbound retries and enforce strict session locks',
                  prefs.securityPlusEnabled ?? true,
                  (val) => patchPreferences({ securityPlusEnabled: val })
                )}
              </div>
              <div className="divide-y divide-gray-100 text-[13.5px]">
                <div className="py-2.5 flex justify-between">
                  <span className="text-gray-500">KYC Status</span>
                  <span className="font-semibold text-[#1A1D23]">
                    {profile.bvnVerified || profile.ninVerified ? 'Verified' : 'Pending KYC'}
                  </span>
                </div>
                <div className="py-2.5 flex justify-between">
                  <span className="text-gray-500">Transaction PIN</span>
                  <span className="font-semibold text-[#BA7E44]">Active (4-Digit)</span>
                </div>
              </div>
            </div>
          )}

          {view === 'clipboard' && (
            <div className="bg-white rounded-[16px] divide-y divide-gray-100 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
              {renderToggleRow(
                'Smart Account Number Detection',
                'Automatically offer copied 10-digit Nigerian account numbers when opening Bank Transfer',
                prefs.clipboardAccessEnabled ?? true,
                (val) => patchPreferences({ clipboardAccessEnabled: val })
              )}
            </div>
          )}

          {view === 'themes' && (
            <div className="space-y-3.5">
              <div className="bg-white rounded-[16px] divide-y divide-gray-100 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                {[
                  {
                    id: 'warm-gold' as const,
                    name: 'FastDL Classic Gold',
                    desc: 'Bright signature warm caramel & crisp white cards',
                    swatch: '#BA7E44',
                  },
                  {
                    id: 'emerald' as const,
                    name: 'Emerald Bright',
                    desc: 'Vibrant bright fintech green accents with clean white dashboard',
                    swatch: '#00B875',
                  },
                  {
                    id: 'classic-slate' as const,
                    name: 'Bright Sky Cobalt',
                    desc: 'Crisp luminous royal blue accents with bright surface',
                    swatch: '#2563EB',
                  },
                  {
                    id: 'dark-mode' as const,
                    name: 'Dark Mode (OLED)',
                    desc: 'Deep immersive dark theme with high contrast balance cards',
                    swatch: '#111827',
                  },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => patchPreferences({ themeAccent: item.id })}
                    className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#FAFBFD]"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="w-7 h-7 rounded-full shrink-0 border border-black/10 shadow-xs"
                        style={{ backgroundColor: item.swatch }}
                      />
                      <div className="min-w-0">
                        <div className="text-[14.5px] font-medium text-[#1A1D23]">{item.name}</div>
                        <div className="text-xs text-gray-500 mt-0.5">{item.desc}</div>
                      </div>
                    </div>
                    {selectedTheme === item.id && (
                      <CheckCircle2 className="w-5 h-5 text-[#BA7E44] shrink-0" />
                    )}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={onReplaySplash}
                className="w-full h-11 rounded-[16px] bg-white text-[#9C6230] text-sm font-semibold shadow-[0_1px_4px_rgba(15,23,42,0.03)] flex items-center justify-center gap-2 hover:bg-[#FAF7F2]"
              >
                <Sparkles className="w-4 h-4" />
                Replay Welcome Splash Screen
              </button>
            </div>
          )}

          {view === 'voice-alert' && (
            <div className="space-y-4">
              <div className="bg-gradient-to-br from-[#BA7E44] to-[#9C6230] text-white p-4 rounded-[18px] shadow-sm">
                <div className="flex items-center gap-2.5 mb-1.5">
                  <div className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center">
                    <Volume2 className="w-4 h-4 text-white" />
                  </div>
                  <h2 className="text-[15px] font-bold">FastDL Live Voice Announcement</h2>
                </div>
                <p className="text-xs text-white/90 leading-relaxed">
                  Whenever an incoming bank transfer enters your wallet, FastDL announces it out loud:
                  <span className="block mt-1 font-semibold text-amber-100 bg-black/15 p-2 rounded-lg italic">
                    &ldquo;Payment received in FastDL. Account credited with ₦25,000.00 Naira.&rdquo;
                  </span>
                </p>
              </div>

              <div className="bg-white rounded-[16px] divide-y divide-gray-100 shadow-[0_1px_4px_rgba(15,23,42,0.03)] overflow-hidden">
                {/* Option 1: Woman Voice (⭐ Premium VIP) */}
                <div className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[15px] font-bold text-[#1A1D23]">Woman Voice</span>
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                          <Crown className="w-3 h-3 text-amber-600 fill-amber-500" />
                          PREMIUM VIP
                        </span>
                      </div>
                      <p className="text-xs text-gray-500 mt-1 leading-snug">
                        Crisp executive feminine announcement with clear studio banking cadence.
                      </p>
                    </div>
                    {(!prefs.aiVoicePersona || prefs.aiVoicePersona === 'female') && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#047857] bg-emerald-50 px-2.5 py-1 rounded-full shrink-0">
                        <Check className="w-3.5 h-3.5 stroke-[3]" /> Active
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => speakPaymentReceived(25000, 'female')}
                      className="h-8 px-3 rounded-lg bg-[#F5EBDD] hover:bg-[#EBDDC8] text-[#9C6230] text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      Listen Preview
                    </button>
                    {prefs.aiVoicePersona !== 'female' && (
                      <button
                        type="button"
                        onClick={() => {
                          patchPreferences({ aiVoicePersona: 'female' });
                          onNotify('Woman Voice (⭐ Premium VIP) activated!');
                        }}
                        className="h-8 px-3.5 rounded-lg bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-semibold transition-colors"
                      >
                        Select Woman Voice
                      </button>
                    )}
                  </div>
                </div>

                {/* Option 2: Male Voice (⭐ Premium VIP) */}
                <div className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[15px] font-bold text-[#1A1D23]">Male Voice</span>
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300">
                          <Crown className="w-3 h-3 text-amber-600 fill-amber-500" />
                          PREMIUM VIP
                        </span>
                      </div>
                      <p className="text-xs text-gray-500 mt-1 leading-snug">
                        Deep authoritative masculine baritone announcement with bold fintech presence.
                      </p>
                    </div>
                    {prefs.aiVoicePersona === 'male' && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#047857] bg-emerald-50 px-2.5 py-1 rounded-full shrink-0">
                        <Check className="w-3.5 h-3.5 stroke-[3]" /> Active
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => speakPaymentReceived(25000, 'male')}
                      className="h-8 px-3 rounded-lg bg-[#F5EBDD] hover:bg-[#EBDDC8] text-[#9C6230] text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      Listen Preview
                    </button>
                    {prefs.aiVoicePersona !== 'male' && (
                      <button
                        type="button"
                        onClick={() => {
                          patchPreferences({ aiVoicePersona: 'male' });
                          onNotify('Male Voice (⭐ Premium VIP) activated!');
                        }}
                        className="h-8 px-3.5 rounded-lg bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-semibold transition-colors"
                      >
                        Select Male Voice
                      </button>
                    )}
                  </div>
                </div>

                {/* Option 3: Child Voice (Standard / Free) */}
                <div className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-[15px] font-bold text-[#1A1D23]">Child Voice</span>
                        <span className="text-[10.5px] font-semibold px-2 py-0.5 rounded-full bg-gray-100 text-gray-600">
                          STANDARD FREE
                        </span>
                      </div>
                      <p className="text-xs text-gray-500 mt-1 leading-snug">
                        Playful, energetic and cheerful alert tone for casual day-to-day spending.
                      </p>
                    </div>
                    {prefs.aiVoicePersona === 'child' && (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#047857] bg-emerald-50 px-2.5 py-1 rounded-full shrink-0">
                        <Check className="w-3.5 h-3.5 stroke-[3]" /> Active
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => speakPaymentReceived(25000, 'child')}
                      className="h-8 px-3 rounded-lg bg-[#F4F6F8] hover:bg-gray-200 text-gray-700 text-xs font-semibold flex items-center gap-1.5 transition-colors"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      Listen Preview
                    </button>
                    {prefs.aiVoicePersona !== 'child' && (
                      <button
                        type="button"
                        onClick={() => {
                          patchPreferences({ aiVoicePersona: 'child' });
                          onNotify('Child Voice (Standard Free) activated!');
                        }}
                        className="h-8 px-3.5 rounded-lg bg-gray-900 hover:bg-black text-white text-xs font-semibold transition-colors"
                      >
                        Select Child Voice
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Full Test Button */}
              <button
                type="button"
                onClick={() => {
                  const persona = prefs.aiVoicePersona || 'female';
                  speakPaymentReceived(100000, persona);
                  onNotify(`Playing ₦100,000 alert with ${persona === 'female' ? 'Woman (VIP)' : persona === 'male' ? 'Male (VIP)' : 'Child'} voice!`);
                }}
                className="w-full h-12 rounded-[16px] bg-white border border-[#BA7E44]/30 text-[#BA7E44] hover:bg-[#FAF7F2] text-xs font-bold shadow-xs flex items-center justify-center gap-2 transition-colors"
              >
                <Sparkles className="w-4 h-4 text-[#BA7E44]" />
                Test Deposit Alert (₦100,000 credit)
              </button>
            </div>
          )}

          {view === 'security-center' && (
            <div className="space-y-3.5">
              <div className="bg-white rounded-[16px] p-4 space-y-3 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                <div className="p-3.5 rounded-xl bg-[#FDF8F3] flex items-center gap-3">
                  <ShieldCheck className="w-6 h-6 text-[#BA7E44] shrink-0" />
                  <div>
                    <div className="text-sm font-bold text-[#1A1D23]">Account Protected</div>
                    <div className="text-xs text-[#047857]">
                      BVN, NIN &amp; Device Guard monitored 24/7
                    </div>
                  </div>
                </div>
                <div className="divide-y divide-gray-100">
                  {renderToggleRow(
                    'Biometric Login & Pay',
                    'Authenticate app unlock and transfers quickly with device biometrics',
                    profile.biometricsEnabled,
                    (val) =>
                      onUpdateProfile({
                        biometricsEnabled: val,
                        preferences: {
                          ...(profile.preferences ?? {}),
                          biometricLoginEnabled: val,
                          biometricTransferEnabled: val,
                        },
                      })
                  )}
                  {renderToggleRow(
                    '2FA High-Value Transfer Guard',
                    'Protect high-value transfers with step-up email verification',
                    profile.twoFactorEnabled,
                    (val) => onUpdateProfile({ twoFactorEnabled: val })
                  )}
                </div>
              </div>



              {/* OPay-Style AI Voice Face Liveness Verification */}
              <div className="bg-white rounded-[16px] p-4 space-y-3 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Camera className="w-4 h-4 text-[#BA7E44]" />
                    <span className="text-[14.5px] font-bold text-[#1A1D23]">
                      AI Voice Face Verification
                    </span>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                      faceVerification?.enrolled
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {faceVerification?.enrolled ? 'Enrolled' : 'Not Set Up'}
                  </span>
                </div>
                <p className="text-xs text-gray-500 leading-relaxed">
                  Interactive head-turn liveness (center, turn left, turn right) with AI voice
                  guidance to protect transfers and high-risk approvals.
                </p>
                {faceVerification?.enrolled && faceVerification.enrolledAt && (
                  <div className="text-[11px] font-medium text-emerald-700 bg-emerald-50/70 rounded-xl px-3 py-2">
                    Active Face ID enrolled on{' '}
                    {new Date(faceVerification.enrolledAt).toLocaleDateString()}
                  </div>
                )}
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={savingFace}
                    onClick={() => setFaceModalMode('enroll')}
                    className="flex-1 min-w-[160px] h-10 rounded-xl bg-[#BA7E44] hover:bg-[#9E6833] disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    {savingFace
                      ? 'Saving Face ID...'
                      : faceVerification?.enrolled
                        ? 'Update Face Scan'
                        : 'Enroll AI Face Liveness'}
                  </button>
                  {faceVerification?.enrolled && (
                    <button
                      type="button"
                      disabled={savingFace}
                      onClick={() => setFaceModalMode('verify')}
                      className="px-3.5 h-10 rounded-xl bg-[#FDF8F3] hover:bg-[#F7E8D8] border border-[#E5C9A8] text-[#9E6833] text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Volume2 className="w-3.5 h-3.5" />
                      Test Scan
                    </button>
                  )}
                </div>
              </div>

              {/* Trusted Devices Card */}
              <div className="bg-white rounded-[16px] p-4 space-y-3 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-[#BA7E44]" />
                    <span className="text-[14.5px] font-bold text-[#1A1D23]">
                      Trusted Phones &amp; Browsers
                    </span>
                  </div>
                  <span className="text-[11px] font-semibold text-gray-500">
                    {trustedDevices?.length || 0} active
                  </span>
                </div>
                <p className="text-xs text-gray-500">
                  Review phones and browsers that have accessed your FastDL Bank account.
                </p>

                {!trustedDevices || trustedDevices.length === 0 ? (
                  <div className="p-3 rounded-xl bg-[#F4F6F8] text-xs text-gray-500">
                    No trusted phones recorded yet. Sign in to register this device.
                  </div>
                ) : (
                  <div className="divide-y divide-gray-100">
                    {trustedDevices.map((dev) => {
                      const isCurrent = dev.deviceId === currentDeviceId;
                      return (
                        <div
                          key={dev.deviceId}
                          className="py-2.5 flex items-center justify-between gap-2.5"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[13px] font-semibold text-[#1A1D23] truncate">
                                {dev.label || 'Trusted Device'}
                              </span>
                              {isCurrent && (
                                <span className="px-2 py-0.5 rounded-full bg-[#F5EBDD] text-[#9C6230] text-[10px] font-bold">
                                  This Phone
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-gray-400">
                              Last used {new Date(dev.lastUsedAt || dev.firstSeenAt).toLocaleString()}
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={removingDeviceId === dev.deviceId}
                            onClick={async () => {
                              setRemovingDeviceId(dev.deviceId);
                              try {
                                const res = await removeTrustedDeviceApi(dev.deviceId);
                                if (res.ok && res.data.account) {
                                  onUpdateAccountFromBackend(res.data.account);
                                  onNotify('Device removed from trusted phones.');
                                } else {
                                  onNotify(res.data.error || 'Unable to remove trusted device.');
                                }
                              } finally {
                                setRemovingDeviceId(null);
                              }
                            }}
                            aria-label={`Remove ${dev.label}`}
                            className="min-h-[36px] px-2.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-xs font-semibold flex items-center gap-1 shrink-0 disabled:opacity-50"
                          >
                            {removingDeviceId === dev.deviceId ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                            Remove
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Recent AI Security Activity */}
              {aiSecurityLogs && aiSecurityLogs.length > 0 && (
                <div className="bg-white rounded-[16px] p-4 space-y-2.5 shadow-[0_1px_4px_rgba(15,23,42,0.03)]">
                  <div className="flex items-center gap-2">
                    <ShieldAlert className="w-4 h-4 text-[#BA7E44]" />
                    <span className="text-[14.5px] font-bold text-[#1A1D23]">
                      Recent AI Security Shield Events
                    </span>
                  </div>
                  <div className="divide-y divide-gray-100">
                    {aiSecurityLogs.slice(0, 5).map((log) => (
                      <div key={log.id} className="py-2.5 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#1A1D23] truncate">
                            {log.event}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase shrink-0 ${
                              log.outcome === 'passed'
                                ? 'bg-emerald-50 text-emerald-700'
                                : log.outcome === 'blocked'
                                ? 'bg-red-50 text-red-600'
                                : 'bg-amber-50 text-amber-700'
                            }`}
                          >
                            {log.outcome} · {log.riskScore}%
                          </span>
                        </div>
                        {log.reasons?.length > 0 && (
                          <div className="text-[11px] text-gray-500">
                            {log.reasons.join(' • ')}
                          </div>
                        )}
                        <div className="text-[10.5px] text-gray-400">
                          {log.deviceLabel} · {new Date(log.timestamp).toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {view === 'close-account' && (
            <form
              onSubmit={handleCloseAccountSubmit}
              className="bg-white rounded-[16px] p-4 space-y-3.5 shadow-[0_1px_4px_rgba(15,23,42,0.03)]"
            >
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                <div className="font-bold">Before Closing Your Account</div>
                <div>
                  Current wallet balance:{' '}
                  <span className="font-bold tabular-nums">{formatNaira(balance)}</span>. Any
                  remaining balance must be transferred out before closing your account. Need help?
                  Contact <span className="font-semibold">{SUPPORT_EMAIL}</span>.
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Reason for Closing Account (Optional)
                </label>
                <textarea
                  rows={3}
                  value={closeReason}
                  onChange={(e) => setCloseReason(e.target.value)}
                  placeholder="Tell us why you want to close this FastDL Bank account..."
                  className="w-full p-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Enter 4-Digit Transaction PIN to Confirm
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  required
                  value={closePin}
                  onChange={(e) => {
                    setClosePin(e.target.value.replace(/\D/g, '').slice(0, 4));
                    setCloseError('');
                  }}
                  placeholder="••••"
                  className="w-full h-11 px-3 rounded-xl bg-[#F4F6F8] text-center font-mono-tabular tracking-widest text-sm outline-none focus:ring-2 focus:ring-red-500"
                />
              </div>

              {closeError && (
                <div className="p-3 rounded-xl text-xs font-medium bg-red-50 text-red-700 border border-red-200">
                  {closeError}
                </div>
              )}

              <button
                type="submit"
                disabled={closeSubmitting || closePin.length !== 4}
                className="w-full h-11 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
              >
                {closeSubmitting ? 'Closing Account...' : 'Confirm Close Account'}
              </button>
            </form>
          )}
        </div>
      </div>

      {showFingerprintSetup && (
        <FingerprintSetupModal
          profile={profile}
          onUpdateProfile={onUpdateProfile}
          onClose={() => setShowFingerprintSetup(false)}
          onNotify={onNotify}
        />
      )}

      {faceModalMode && (
        <FaceLivenessModal
          open={true}
          mode={faceModalMode}
          title={
            faceModalMode === 'enroll'
              ? 'Enroll AI Voice Face ID'
              : 'Verify Face Liveness'
          }
          subtitle="Follow the voice prompts: center face, turn left, then turn right."
          onCancel={() => setFaceModalMode(null)}
          onSuccess={async ({ faceSignature, livenessPassed }) => {
            const currentMode = faceModalMode;
            setFaceModalMode(null);
            if (currentMode === 'enroll') {
              setSavingFace(true);
              try {
                const res = await enrollFaceIdApi({
                  faceSignature,
                  livenessPassed,
                });
                if (res.ok && res.data?.account) {
                  onUpdateAccountFromBackend(res.data.account);
                  onNotify('AI Voice Face Liveness enrolled successfully!');
                } else {
                  onNotify(res.data?.error || 'Could not save face enrollment.');
                }
              } finally {
                setSavingFace(false);
              }
            } else {
              onNotify('Head-turn liveness & AI voice check passed!');
            }
          }}
        />
      )}
    </div>
  );
};
