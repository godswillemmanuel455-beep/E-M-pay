import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Fingerprint,
  Hash,
  Loader2,
  Lock,
  Plus,
  RefreshCw,
  Sparkles,
  Tv,
  UserRound,
  X,
  Zap,
} from 'lucide-react';
import { formatNaira } from '../data/initialState';
import type { Transaction, TransactionCategory, UserProfile } from '../types/banking';
import {
  type BillsCatalogResponse,
  fetchBillsCatalogApi,
  fetchLiveDataPlansApi,
  generateIdempotencyKey,
  type LiveDataPlanItem,
  type VtuCarrierId,
  type VtuMarkupRule,
} from '../utils/authApi';
import {
  CARRIER_DIRECTORY,
  type CarrierId,
  formatNigerianPhoneDisplay,
  identifyNigerianPhone,
  normalizeToNigerian11,
} from '../utils/nigerianTelecom';
import { verifyPhoneFingerprint } from '../utils/biometric';
import { FaceLivenessModal } from './FaceLivenessModal';

interface AirtimeDataPageProps {
  mode: 'airtime' | 'data';
  balance: number;
  profile: UserProfile;
  transactions: Transaction[];
  onBack: () => void;
  onOpenHistory: () => void;
  onOpenAddMoney: () => void;
  onOpenUssd: () => void;
  onOpenTvBills: () => void;
  onPayBill: (params: {
    title: string;
    counterparty: string;
    accountNumber: string;
    amount: number;
    faceAmount?: number;
    category: TransactionCategory;
    carrier?: string;
    billerCode?: string;
    itemCode?: string;
    planId?: string;
    billType?: string;
    cashbackEarned?: number;
    pin: string;
    idempotencyKey?: string;
    stepUpChallengeId?: string;
    stepUpOtpCode?: string;
    faceSignature?: number[];
    livenessPassed?: boolean;
  }) => Promise<{
    error?: string;
    transaction?: Transaction;
    vtuWalletUnfunded?: boolean;
    requiresStepUp?: boolean;
    requiresFaceLiveness?: boolean;
    hasEnrolledFace?: boolean;
    riskScore?: number;
    riskSignals?: string[];
    challengeId?: string;
    maskedEmail?: string;
    reason?: string;
    otpCode?: string;
  }>;
  onCompleteReceipt: (transaction: Transaction) => void;
}

const AIRTIME_PRESET_VALUES = [50, 100, 200, 500, 1000, 2000];
const PRIMARY_VTU_CARRIERS: VtuCarrierId[] = ['mtn', 'airtel', 'glo', '9mobile'];
const SELECTABLE_CARRIERS: CarrierId[] = ['mtn', 'airtel', 'glo', '9mobile'];

function computeRetailPrice(baseAmount: number, rule?: VtuMarkupRule): number {
  if (!Number.isFinite(baseAmount) || baseAmount <= 0) return 0;
  if (!rule || !Number.isFinite(rule.value) || rule.value <= 0) {
    return Math.round(baseAmount * 100) / 100;
  }
  const retail =
    rule.mode === 'percent'
      ? baseAmount * (1 + rule.value / 100)
      : baseAmount + rule.value;
  return Math.max(50, Math.ceil(retail));
}

const CarrierBadge: React.FC<{ carrierId: CarrierId; size?: number }> = ({
  carrierId,
  size = 34,
}) => {
  if (carrierId === 'airtel') {
    return (
      <span
        style={{ width: size, height: size }}
        className="rounded-full bg-[#E60000] text-white flex flex-col items-center justify-center shrink-0 shadow-xs"
      >
        <svg viewBox="0 0 24 24" className="w-4 h-4 fill-white -mb-0.5" aria-hidden="true">
          <path d="M13.8 4.2c-3.7 0-6.8 2.8-6.8 6.4 0 1.4.4 2.7 1.2 3.7 1.3-2.6 3.5-4.3 6.2-4.6 1.9-.2 3.1.9 2.9 2.4-.2 1.6-1.8 3-4.1 3.3-1.4.2-2.7-.2-3.5-1 .6 2.9 3.1 5 6.2 5 3.6 0 6.3-2.8 6.3-6.5 0-4.9-3.6-8.7-8.4-8.7z" />
        </svg>
        <span className="text-[7px] font-bold tracking-tight leading-none">airtel</span>
      </span>
    );
  }

  if (carrierId === 'mtn') {
    return (
      <span
        style={{ width: size, height: size }}
        className="rounded-full bg-[#FFCC00] text-[#1A1D23] flex items-center justify-center shrink-0 shadow-xs border border-[#F5B800]"
      >
        <span className="px-1 py-0.5 rounded-full border border-[#1A1D23] text-[8.5px] font-black tracking-tight leading-none">
          MTN
        </span>
      </span>
    );
  }

  if (carrierId === 'glo') {
    return (
      <span
        style={{ width: size, height: size }}
        className="rounded-full bg-[#15803D] text-white flex items-center justify-center shrink-0 shadow-xs"
      >
        <span className="text-[11px] font-black tracking-tight lowercase leading-none">glo</span>
      </span>
    );
  }

  if (carrierId === '9mobile') {
    return (
      <span
        style={{ width: size, height: size }}
        className="rounded-full bg-[#065F46] text-white flex items-center justify-center shrink-0 shadow-xs"
      >
        <span className="text-[9px] font-extrabold tracking-tight leading-none">9mob</span>
      </span>
    );
  }

  const info = CARRIER_DIRECTORY[carrierId];
  return (
    <span
      style={{ width: size, height: size, backgroundColor: info.bgHex, color: info.textHex }}
      className="rounded-full flex items-center justify-center shrink-0 shadow-xs"
    >
      <span className="text-[9.5px] font-bold tracking-tight leading-none">{info.shortLabel}</span>
    </span>
  );
};

export const AirtimeDataPage: React.FC<AirtimeDataPageProps> = ({
  mode,
  balance,
  profile,
  transactions,
  onBack,
  onOpenHistory,
  onOpenAddMoney,
  onOpenUssd,
  onOpenTvBills,
  onPayBill,
  onCompleteReceipt,
}) => {
  const [activeMode, setActiveMode] = useState<'airtime' | 'data'>(mode);
  useEffect(() => {
    setActiveMode(mode);
  }, [mode]);

  const initialDigits = profile.phone || profile.accountNumber || '';
  const [phoneInput, setPhoneInput] = useState(() =>
    initialDigits
      ? formatNigerianPhoneDisplay(identifyNigerianPhone(initialDigits).normalized11)
      : ''
  );
  const [manualCarrier, setManualCarrier] = useState<CarrierId | null>(null);
  const [showCarrierDropdown, setShowCarrierDropdown] = useState(false);
  const [showContactsModal, setShowContactsModal] = useState(false);

  // Live VTU Catalog Settings from Backend
  const [catalog, setCatalog] = useState<BillsCatalogResponse | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(true);

  // Airtime state
  const [customAmount, setCustomAmount] = useState('100');
  const [selectedPresetFace, setSelectedPresetFace] = useState<number | null>(100);

  // Data state (OPay-style category tabs)
  const [dataTab, setDataTab] = useState<'All' | LiveDataPlanItem['category']>('Hot');
  const [selectedDataPlanId, setSelectedDataPlanId] = useState<string>('');
  const [liveDataPlans, setLiveDataPlans] = useState<LiveDataPlanItem[]>([]);
  const [plansSource, setPlansSource] = useState<string>('');
  const [providerConfiguredForData, setProviderConfiguredForData] = useState<boolean>(false);
  const [loadingPlans, setLoadingPlans] = useState(false);

  // Checkout PIN / Biometric sheet state
  const [showCheckout, setShowCheckout] = useState(false);
  const canUseBiometricPay =
    profile.biometricsEnabled !== false &&
    profile.preferences?.biometricTransferEnabled !== false;
  const [authChoice, setAuthChoice] = useState<'fingerprint' | 'pin'>(() =>
    profile.biometricsEnabled !== false &&
    profile.preferences?.biometricTransferEnabled !== false
      ? 'fingerprint'
      : 'pin'
  );
  const [pinInput, setPinInput] = useState('');
  const [checkoutError, setCheckoutError] = useState('');
  const [paying, setPaying] = useState(false);
  const [billIdempotencyKey, setBillIdempotencyKey] = useState(() => generateIdempotencyKey('bill_pay'));
  const [stepUpState, setStepUpState] = useState<{
    challengeId: string;
    maskedEmail: string;
    reason: string;
    otpCode?: string;
    requiresFaceLiveness?: boolean;
  } | null>(null);
  const [stepUpOtp, setStepUpOtp] = useState('');
  const [showFaceStepUpModal, setShowFaceStepUpModal] = useState(false);

  const phoneInfo = useMemo(() => identifyNigerianPhone(phoneInput), [phoneInput]);

  // Active carrier defaults to MTN if prefix is unknown
  const detectedCarrier: CarrierId = PRIMARY_VTU_CARRIERS.includes(
    phoneInfo.carrierId as VtuCarrierId
  )
    ? phoneInfo.carrierId
    : 'mtn';
  const activeCarrierId: CarrierId = manualCarrier ?? detectedCarrier;
  const activeVtuCarrier: VtuCarrierId = PRIMARY_VTU_CARRIERS.includes(
    activeCarrierId as VtuCarrierId
  )
    ? (activeCarrierId as VtuCarrierId)
    : 'mtn';
  const activeCarrier = CARRIER_DIRECTORY[activeCarrierId];

  useEffect(() => {
    let cancelled = false;
    setCatalogLoading(true);
    void fetchBillsCatalogApi()
      .then((res) => {
        if (!cancelled) setCatalog(res);
      })
      .finally(() => {
        if (!cancelled) setCatalogLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadDataPlans = async (carrier: VtuCarrierId) => {
    setLoadingPlans(true);
    try {
      const res = await fetchLiveDataPlansApi(carrier);
      setLiveDataPlans(res.plans);
      setPlansSource(res.source);
      setProviderConfiguredForData(res.providerConfigured);
      if (res.plans.length > 0) {
        const hasHot = res.plans.some((p) => p.category === 'Hot');
        if (!hasHot) {
          setDataTab('All');
        }
        setSelectedDataPlanId((prev) =>
          res.plans.some((p) => p.id === prev) ? prev : res.plans[0].id
        );
      } else {
        setSelectedDataPlanId('');
      }
    } finally {
      setLoadingPlans(false);
    }
  };

  useEffect(() => {
    if (activeMode !== 'data') return;
    void loadDataPlans(activeVtuCarrier);
  }, [activeMode, activeVtuCarrier]);

  const recentNumbers = useMemo(() => {
    const seen = new Set<string>();
    const list: { phone: string; label: string; carrierId: CarrierId }[] = [];

    if (profile.phone) {
      const id = identifyNigerianPhone(profile.phone);
      if (id.normalized11) {
        seen.add(id.normalized11);
        list.push({
          phone: id.normalized11,
          label: `My Number`,
          carrierId: id.carrierId,
        });
      }
    }

    for (const tx of transactions) {
      if (tx.category === 'airtime' || tx.category === 'data') {
        const id = identifyNigerianPhone(tx.accountNumber);
        if (id.isValidLength && !seen.has(id.normalized11)) {
          seen.add(id.normalized11);
          list.push({
            phone: id.normalized11,
            label: tx.counterparty || formatNigerianPhoneDisplay(id.normalized11),
            carrierId: id.carrierId,
          });
        }
      }
    }
    return list;
  }, [profile.phone, transactions]);

  const dataPlans = useMemo(() => {
    if (dataTab === 'All') return liveDataPlans;
    const filtered = liveDataPlans.filter((p) => p.category === dataTab);
    return filtered;
  }, [liveDataPlans, dataTab]);

  const selectedDataPlan = useMemo(() => {
    return (
      liveDataPlans.find((p) => p.id === selectedDataPlanId) ?? dataPlans[0] ?? null
    );
  }, [liveDataPlans, selectedDataPlanId, dataPlans]);

  const handlePhoneChange = (raw: string) => {
    const rawDigits = raw.replace(/\D/g, '');
    const normalized =
      rawDigits.startsWith('234') || (rawDigits.length === 10 && /^[789]/.test(rawDigits))
        ? normalizeToNigerian11(rawDigits)
        : rawDigits.slice(0, 11);
    setPhoneInput(formatNigerianPhoneDisplay(normalized));
    setManualCarrier(null);
  };

  // Compute live airtime retail pricing from backend markup rules
  const parsedAmount = Number(customAmount.replace(/,/g, '')) || 0;
  const airtimeMarkupRule = catalog?.airtimeMarkupByCarrier?.[activeVtuCarrier];
  const airtimeCustomerCharge =
    parsedAmount > 0 ? computeRetailPrice(parsedAmount, airtimeMarkupRule) : 0;
  const airtimeMarkupFee = Math.max(
    0,
    Math.round((airtimeCustomerCharge - parsedAmount) * 100) / 100
  );

  const finalPayable =
    activeMode === 'airtime'
      ? airtimeCustomerCharge
      : selectedDataPlan
      ? selectedDataPlan.price
      : 0;

  const isServiceEnabled =
    activeMode === 'airtime'
      ? catalog?.airtimeEnabled ?? true
      : catalog?.dataEnabled ?? true;
  const isProviderConfigured =
    activeMode === 'airtime'
      ? Boolean(catalog?.providerConfigured)
      : Boolean(catalog?.providerConfigured || providerConfiguredForData);

  const isAirtimeReady =
    activeMode === 'airtime' &&
    isServiceEnabled &&
    isProviderConfigured &&
    phoneInfo.isValidLength &&
    parsedAmount >= 50 &&
    parsedAmount <= 500000;
  const isDataReady =
    activeMode === 'data' &&
    isServiceEnabled &&
    isProviderConfigured &&
    phoneInfo.isValidLength &&
    Boolean(selectedDataPlan);
  const canPay = activeMode === 'airtime' ? isAirtimeReady : isDataReady;

  const handleSelectAirtimePreset = (faceValue: number) => {
    setSelectedPresetFace(faceValue);
    setCustomAmount(String(faceValue));
  };

  const handleOpenCheckout = () => {
    if (!canPay) return;
    setPinInput('');
    setCheckoutError('');
    setStepUpState(null);
    setStepUpOtp('');
    setBillIdempotencyKey(generateIdempotencyKey('bill_pay'));
    setShowCheckout(true);
  };

  const buildBillPayload = (pinToUse: string, extra?: {
    stepUpChallengeId?: string;
    stepUpOtpCode?: string;
    faceSignature?: number[];
    livenessPassed?: boolean;
  }) => {
    const carrierTitle = activeCarrier.name.replace(' Nigeria', '');
    const title =
      activeMode === 'airtime'
        ? `${carrierTitle} Airtime ₦${parsedAmount.toLocaleString()}`
        : `${carrierTitle} ${selectedDataPlan?.size ?? ''} Data (${selectedDataPlan?.validity ?? ''})`;
    return {
      title,
      counterparty: carrierTitle,
      accountNumber: phoneInfo.normalized11,
      amount: finalPayable,
      faceAmount: activeMode === 'airtime' ? parsedAmount : selectedDataPlan?.price,
      category: activeMode,
      carrier: activeVtuCarrier,
      billerCode: activeMode === 'data' ? selectedDataPlan?.billerCode : undefined,
      itemCode:
        activeMode === 'data'
          ? selectedDataPlan?.providerPlanCode || selectedDataPlan?.itemCode
          : undefined,
      planId: activeMode === 'data' ? selectedDataPlan?.id : undefined,
      billType: activeMode === 'data' ? selectedDataPlan?.billType : 'AIRTIME',
      cashbackEarned: 0,
      pin: pinToUse,
      idempotencyKey: billIdempotencyKey,
      ...extra,
    };
  };

  const applyBillResult = (
    res: Awaited<ReturnType<AirtimeDataPageProps['onPayBill']>>
  ) => {
    if (res.requiresStepUp && (res.challengeId || res.requiresFaceLiveness)) {
      setStepUpState((prev) => ({
        challengeId: res.challengeId || prev?.challengeId || '',
        maskedEmail: res.maskedEmail || prev?.maskedEmail || profile.email,
        reason: res.reason || 'Security verification required',
        otpCode: res.otpCode || prev?.otpCode,
        requiresFaceLiveness: Boolean(res.requiresFaceLiveness || res.hasEnrolledFace),
      }));
      setStepUpOtp('');
      setCheckoutError(res.error || 'Verify with AI Face Scan or enter the 6-digit security code.');
      return;
    }

    if (res.error) {
      setCheckoutError(res.error);
      setBillIdempotencyKey(generateIdempotencyKey('bill_pay'));
      return;
    }

    setStepUpState(null);
    setStepUpOtp('');
    setShowCheckout(false);
    if (res.transaction) {
      onCompleteReceipt(res.transaction);
    }
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (paying) return;
    if (pinInput.length !== 4) {
      setCheckoutError('Enter your 4-digit Transaction PIN.');
      return;
    }
    if (stepUpState && stepUpOtp.trim().length !== 6) {
      setCheckoutError('Enter the 6-digit security verification code.');
      return;
    }
    if (finalPayable > balance) {
      setCheckoutError(`Insufficient balance (${formatNaira(balance)}). Add money to continue.`);
      return;
    }

    setPaying(true);
    setCheckoutError('');
    try {
      const res = await onPayBill(
        buildBillPayload(pinInput, {
          ...(stepUpState
            ? { stepUpChallengeId: stepUpState.challengeId, stepUpOtpCode: stepUpOtp.trim() }
            : {}),
        })
      );
      applyBillResult(res);
    } finally {
      setPaying(false);
    }
  };

  const handleBiometricPay = async () => {
    if (paying) return;
    if (stepUpState && stepUpOtp.trim().length !== 6) {
      setCheckoutError('Enter the 6-digit security verification code.');
      return;
    }
    if (finalPayable > balance) {
      setCheckoutError(`Insufficient balance (${formatNaira(balance)}). Add money to continue.`);
      return;
    }

    setPaying(true);
    setCheckoutError('');

    try {
      const bioRes = await verifyPhoneFingerprint({
        normalizedPhone: profile.normalizedPhone,
        storedCredentialId: profile.preferences?.biometricCredentialId,
        hardwareMode: profile.preferences?.biometricHardwareMode,
      });

      if (!bioRes.ok) {
        setCheckoutError(
          bioRes.error || 'Phone fingerprint verification was cancelled or failed. Use your 4-digit PIN.'
        );
        return;
      }

      if (typeof window !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate([40, 30, 60]);
        } catch {
          // Ignore
        }
      }

      const res = await onPayBill(
        buildBillPayload('BIOMETRIC_VERIFIED', {
          ...(stepUpState
            ? { stepUpChallengeId: stepUpState.challengeId, stepUpOtpCode: stepUpOtp.trim() }
            : {}),
        })
      );
      applyBillResult(res);
    } catch {
      setCheckoutError('Biometric verification failed. Please enter your 4-digit PIN.');
    } finally {
      setPaying(false);
    }
  };

  const dataTabCounts = useMemo(() => {
    const counts: Record<string, number> = { All: liveDataPlans.length };
    for (const p of liveDataPlans) {
      counts[p.category] = (counts[p.category] ?? 0) + 1;
    }
    return counts;
  }, [liveDataPlans]);

  return (
    <div className="fixed inset-0 z-40 bg-[#F4F6F8] flex flex-col overflow-hidden select-none">
      {/* OPay-Style Clean White Header with Airtime | Data Switcher */}
      <header className="shrink-0 bg-white px-3 sm:px-6 h-[54px] flex items-center justify-between border-b border-gray-100">
        <button
          type="button"
          onClick={onBack}
          aria-label="Go back"
          className="min-w-[40px] min-h-[40px] -ml-1 flex items-center justify-center rounded-full hover:bg-gray-100 text-[#1A1D23] transition-colors"
        >
          <ChevronLeft className="w-6 h-6 stroke-[2.2]" />
        </button>

        {/* Center OPay Mode Switcher */}
        <div className="flex items-center bg-[#F4F6F8] p-1 rounded-full border border-gray-200/70">
          <button
            type="button"
            onClick={() => setActiveMode('airtime')}
            className={`px-4 py-1.5 rounded-full text-[13.5px] font-bold transition-all ${
              activeMode === 'airtime'
                ? 'bg-white text-[#BA7E44] shadow-xs'
                : 'text-gray-500 hover:text-[#1A1D23]'
            }`}
          >
            Airtime
          </button>
          <button
            type="button"
            onClick={() => setActiveMode('data')}
            className={`px-4 py-1.5 rounded-full text-[13.5px] font-bold transition-all ${
              activeMode === 'data'
                ? 'bg-white text-[#BA7E44] shadow-xs'
                : 'text-gray-500 hover:text-[#1A1D23]'
            }`}
          >
            Data
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenHistory}
          className="min-h-[40px] px-2 flex items-center text-[14px] font-semibold text-[#BA7E44] hover:text-[#9C6230] transition-colors"
        >
          History
        </button>
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
        <div className="max-w-2xl mx-auto px-3.5 py-3 space-y-3 pb-6">
          {/* OPay Cashback & Live Clearing Strip */}
          <div className="rounded-[16px] bg-gradient-to-r from-[#F5EBDD] to-[#FAF7F2] border border-[#EBDDC9] px-3.5 py-2.5 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="w-8 h-8 rounded-full bg-white shadow-xs flex items-center justify-center shrink-0">
                <Zap className="w-4 h-4 text-[#BA7E44] fill-[#BA7E44]" />
              </span>
              <div className="min-w-0">
                <div className="text-[12.5px] font-extrabold text-[#1A1D23] truncate">
                  {activeMode === 'airtime'
                    ? 'Instant Airtime Top-Up · Cashback Ready'
                    : 'Fast Mobile Data · Instant Activation'}
                </div>
                <div className="text-[11px] font-medium text-[#9C6230] truncate">
                  MTN, Airtel, Glo &amp; 9mobile · Zero hidden fees
                </div>
              </div>
            </div>
            <span className="px-2 py-1 rounded-full bg-white text-[10.5px] font-bold text-[#9C6230] shrink-0 shadow-2xs">
              Up to 6%
            </span>
          </div>

          {/* OPay Phone Number & Carrier Card */}
          <section className="bg-white rounded-[18px] p-4 shadow-[0_1px_6px_rgba(15,23,42,0.04)] border border-gray-100/90 space-y-3">
            {/* Phone Input Row */}
            <div className="relative flex items-center justify-between gap-2 pb-2.5 border-b border-gray-100">
              <div className="relative flex items-center shrink-0">
                <button
                  type="button"
                  onClick={() => setShowCarrierDropdown((prev) => !prev)}
                  aria-label="Select mobile network carrier"
                  className="flex items-center gap-1 min-h-[42px] pr-1.5 rounded-xl hover:bg-gray-50 transition-colors"
                >
                  <CarrierBadge carrierId={activeVtuCarrier} size={34} />
                  <ChevronDown className="w-3.5 h-3.5 text-gray-500" />
                </button>

                <span className="h-6 w-px bg-gray-200 mx-1.5" aria-hidden="true" />

                {showCarrierDropdown && (
                  <div className="absolute top-12 left-0 z-30 w-56 bg-white rounded-2xl shadow-xl border border-gray-100 p-2 space-y-1">
                    <div className="px-2.5 py-1 text-[11px] font-semibold text-gray-400">
                      Network Carrier {manualCarrier ? '(Manual)' : '(Auto)'}
                    </div>
                    {SELECTABLE_CARRIERS.map((cid) => {
                      const c = CARRIER_DIRECTORY[cid];
                      const active = activeVtuCarrier === cid;
                      return (
                        <button
                          key={cid}
                          type="button"
                          onClick={() => {
                            setManualCarrier(cid);
                            setShowCarrierDropdown(false);
                          }}
                          className={`w-full px-2.5 py-2 rounded-xl flex items-center justify-between text-left text-[13px] font-medium transition-colors ${
                            active
                              ? 'bg-[#F5EBDD] text-[#9C6230]'
                              : 'hover:bg-[#F4F6F8] text-[#1A1D23]'
                          }`}
                        >
                          <span className="flex items-center gap-2.5">
                            <CarrierBadge carrierId={cid} size={26} />
                            <span>{c.name}</span>
                          </span>
                          {active && <Check className="w-4 h-4 text-[#BA7E44]" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="flex-1 min-w-0 flex items-center gap-1">
                <input
                  type="tel"
                  inputMode="numeric"
                  value={phoneInput}
                  onChange={(e) => handlePhoneChange(e.target.value)}
                  placeholder="0803 000 0000"
                  aria-label="Mobile phone number"
                  className="w-full min-w-0 bg-transparent text-[22px] font-bold text-[#1A1D23] tracking-wide font-mono-tabular outline-none placeholder:text-gray-300"
                />
                {phoneInput.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setPhoneInput('');
                      setManualCarrier(null);
                    }}
                    aria-label="Clear phone number"
                    className="w-7 h-7 rounded-full hover:bg-gray-100 flex items-center justify-center text-gray-400 hover:text-gray-600 shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowContactsModal(true)}
                aria-label="Choose from saved or recent numbers"
                className="w-9 h-9 rounded-full bg-[#F5EBDD] hover:bg-[#EBDDC9] flex items-center justify-center text-[#9C6230] shrink-0 transition-colors"
              >
                <UserRound className="w-4 h-4" />
              </button>
            </div>

            {/* Detected Network + Use My Number */}
            <div className="flex items-center justify-between gap-2 text-[11.5px]">
              {phoneInfo.normalized11.length >= 4 ? (
                phoneInfo.isRecognizedCarrier ? (
                  <span className="text-[#9C6230] font-semibold truncate">
                    {activeCarrier.name}
                    {manualCarrier && phoneInfo.carrierId !== manualCarrier
                      ? ' (Selected manually)'
                      : ` · Prefix ${phoneInfo.prefix}`}
                  </span>
                ) : (
                  <span className="text-amber-700 font-medium truncate">
                    Select carrier below if number was ported
                  </span>
                )
              ) : (
                <span className="text-gray-500 truncate">
                  Enter an 11-digit Nigerian mobile number
                </span>
              )}

              <div className="flex items-center gap-2 shrink-0">
                {profile.phone &&
                  identifyNigerianPhone(profile.phone).normalized11 !== phoneInfo.normalized11 && (
                    <button
                      type="button"
                      onClick={() => {
                        const mine = identifyNigerianPhone(profile.phone);
                        setPhoneInput(formatNigerianPhoneDisplay(mine.normalized11));
                        setManualCarrier(null);
                      }}
                      className="px-2.5 py-0.5 rounded-full bg-[#F5EBDD] text-[11px] font-bold text-[#9C6230] hover:bg-[#EBDDC9] whitespace-nowrap transition-colors"
                    >
                      My Number
                    </button>
                  )}
                {phoneInfo.normalized11.length > 0 && !phoneInfo.isValidLength && (
                  <span className="text-gray-400 tabular-nums">
                    {phoneInfo.normalized11.length}/11
                  </span>
                )}
              </div>
            </div>

            {/* Horizontal Recent Numbers Bar */}
            {recentNumbers.length > 0 && (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {recentNumbers.slice(0, 5).map((entry) => {
                  const isCurrent = phoneInfo.normalized11 === entry.phone;
                  return (
                    <button
                      key={entry.phone}
                      type="button"
                      onClick={() => {
                        setPhoneInput(formatNigerianPhoneDisplay(entry.phone));
                        setManualCarrier(null);
                      }}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold flex items-center gap-1.5 shrink-0 border transition-colors ${
                        isCurrent
                          ? 'bg-[#F5EBDD] border-[#BA7E44] text-[#9C6230]'
                          : 'bg-[#F7F8FA] border-gray-200/70 text-gray-600 hover:bg-gray-100'
                      }`}
                    >
                      <CarrierBadge carrierId={entry.carrierId} size={16} />
                      <span className="font-mono-tabular">{formatNigerianPhoneDisplay(entry.phone)}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* 4 Network Selector Chips */}
            <div className="grid grid-cols-4 gap-2 pt-0.5">
              {PRIMARY_VTU_CARRIERS.map((cid) => {
                const info = CARRIER_DIRECTORY[cid];
                const selected = activeVtuCarrier === cid;
                return (
                  <button
                    key={cid}
                    type="button"
                    onClick={() => setManualCarrier(cid)}
                    className={`relative py-2 px-1.5 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all ${
                      selected
                        ? 'bg-[#F5EBDD] border-[#BA7E44] shadow-xs'
                        : 'bg-[#F7F8FA] border-transparent hover:bg-[#EEF2F6]'
                    }`}
                  >
                    {selected && (
                      <span className="absolute top-1 right-1 w-3.5 h-3.5 rounded-full bg-[#BA7E44] text-white flex items-center justify-center">
                        <Check className="w-2.5 h-2.5 stroke-[3]" />
                      </span>
                    )}
                    <CarrierBadge carrierId={cid} size={26} />
                    <span
                      className={`text-[11px] font-bold ${
                        selected ? 'text-[#9C6230]' : 'text-[#1A1D23]'
                      }`}
                    >
                      {info.shortLabel.toUpperCase()}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Service Disabled or Provider Unconfigured Warning */}
          {!catalogLoading && !isServiceEnabled && (
            <div className="rounded-2xl bg-red-50 border border-red-200 p-3.5 flex items-start gap-2.5 text-xs text-red-800">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Service Temporarily Paused</div>
                <div className="mt-0.5">
                  {activeMode === 'airtime' ? 'Airtime recharge' : 'Data subscription'} is currently
                  disabled by the administrator. Please check back shortly.
                </div>
              </div>
            </div>
          )}

          {!catalogLoading && isServiceEnabled && !isProviderConfigured && (
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3.5 flex items-start gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">VTU Provider API Not Configured Yet</div>
                <div className="mt-0.5">
                  Connect your VTU API key in the Admin Dashboard (&apos;Me&apos; &rarr; Admin
                  Operations Console) before processing live{' '}
                  {activeMode === 'airtime' ? 'airtime' : 'data'} orders.
                </div>
              </div>
            </div>
          )}

          {/* OPay-Style Plan / Top-Up Selection Card */}
          {activeMode === 'airtime' ? (
            <section className="bg-white rounded-[18px] p-4 shadow-[0_1px_6px_rgba(15,23,42,0.04)] border border-gray-100/90 space-y-3.5">
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-extrabold text-[#1A1D23]">Top up</h2>
                <span className="text-[12px] text-gray-500 tabular-nums">
                  Bal: <span className="font-bold text-[#1A1D23]">{formatNaira(balance)}</span>
                </span>
              </div>

              {/* OPay 3x2 Airtime Amount Grid */}
              <div className="grid grid-cols-3 gap-2.5">
                {AIRTIME_PRESET_VALUES.map((faceValue) => {
                  const retail = computeRetailPrice(faceValue, airtimeMarkupRule);
                  const isSelected =
                    selectedPresetFace === faceValue && parsedAmount === faceValue;
                  const tagLabel =
                    faceValue === 500 || faceValue === 1000
                      ? 'Hot'
                      : faceValue >= 200
                      ? 'Instant'
                      : '';
                  return (
                    <button
                      key={faceValue}
                      type="button"
                      onClick={() => handleSelectAirtimePreset(faceValue)}
                      className={`relative rounded-[14px] pt-5 pb-3.5 px-2 flex flex-col items-center justify-center text-center transition-all border ${
                        isSelected
                          ? 'bg-[#F5EBDD] border-[#BA7E44] shadow-xs'
                          : 'bg-[#F7F8FA] border-gray-100 hover:bg-[#EEF2F6]'
                      }`}
                    >
                      {tagLabel && (
                        <span
                          className={`absolute top-0 left-0 px-2 py-0.5 rounded-tl-[13px] rounded-br-[10px] text-[9.5px] font-bold leading-none ${
                            isSelected
                              ? 'bg-[#BA7E44] text-white'
                              : 'bg-[#EBDDC9] text-[#9C6230]'
                          }`}
                        >
                          {tagLabel}
                        </span>
                      )}

                      {isSelected && (
                        <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#BA7E44] text-white flex items-center justify-center">
                          <Check className="w-2.5 h-2.5 stroke-[3]" />
                        </span>
                      )}

                      <div className="text-[19px] font-extrabold text-[#1A1D23] tabular-nums leading-tight">
                        <span className="text-[13px] font-bold mr-0.5">₦</span>
                        {faceValue.toLocaleString()}
                      </div>
                      <div className="text-[11px] font-semibold text-[#9C6230] tabular-nums mt-1">
                        Pay ₦{retail.toLocaleString()}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* OPay Inline Amount + Pay Pill Bar */}
              <div className="pt-1">
                <div className="flex items-center gap-2 rounded-2xl bg-[#F7F8FA] border border-gray-200/80 focus-within:border-[#BA7E44] focus-within:bg-white pl-3.5 pr-1.5 py-1.5 transition-all">
                  <span className="text-[18px] font-extrabold text-[#1A1D23]">₦</span>
                  <input
                    type="number"
                    min={50}
                    max={500000}
                    inputMode="numeric"
                    value={customAmount}
                    onChange={(e) => {
                      setCustomAmount(e.target.value);
                      setSelectedPresetFace(null);
                    }}
                    placeholder="50 - 500,000"
                    aria-label="Airtime amount"
                    className="flex-1 min-w-0 bg-transparent text-[18px] font-bold text-[#1A1D23] tabular-nums outline-none placeholder:text-gray-400"
                  />
                  <button
                    type="button"
                    disabled={!canPay}
                    onClick={handleOpenCheckout}
                    className={`h-9 px-5 rounded-full text-[13.5px] font-bold transition-all shrink-0 ${
                      canPay
                        ? 'bg-[#BA7E44] hover:bg-[#9C6230] active:scale-[0.98] text-white shadow-xs'
                        : 'bg-[#EBDDC9] text-gray-500 cursor-not-allowed'
                    }`}
                  >
                    Pay
                  </button>
                </div>

                {airtimeMarkupFee > 0 && parsedAmount >= 50 && (
                  <div className="mt-2 px-1 flex items-center justify-between text-[11.5px] text-[#9C6230] font-semibold tabular-nums">
                    <span>Service Fee: +{formatNaira(airtimeMarkupFee)}</span>
                    <span>Total Charge: {formatNaira(finalPayable)}</span>
                  </div>
                )}
              </div>
            </section>
          ) : (
            /* OPay-Style Data Plan Grid Card */
            <section className="bg-white rounded-[18px] p-4 shadow-[0_1px_6px_rgba(15,23,42,0.04)] border border-gray-100/90 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-[16px] font-extrabold text-[#1A1D23]">
                  {activeCarrier.shortLabel.toUpperCase()} Data Plans
                </h2>
                <span className="text-[12px] text-gray-500 tabular-nums">
                  Bal: <span className="font-bold text-[#1A1D23]">{formatNaira(balance)}</span>
                </span>
              </div>

              {/* OPay Underline Category Tabs */}
              <div className="flex items-center justify-between gap-2 border-b border-gray-100">
                <div className="flex items-center gap-4 overflow-x-auto no-scrollbar">
                  {(['Hot', 'Daily', 'Weekly', 'Monthly', 'Mega', 'All'] as const).map((tab) => {
                    const isActive = dataTab === tab;
                    const count = dataTabCounts[tab] ?? 0;
                    return (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setDataTab(tab)}
                        className={`relative pb-2.5 pt-1 text-[13px] font-bold whitespace-nowrap shrink-0 transition-colors ${
                          isActive
                            ? 'text-[#BA7E44]'
                            : 'text-gray-500 hover:text-[#1A1D23]'
                        }`}
                      >
                        <span>
                          {tab}
                          {count > 0 && tab !== 'All' ? '' : ''}
                        </span>
                        {isActive && (
                          <span className="absolute left-0 right-0 bottom-0 h-[2.5px] rounded-full bg-[#BA7E44]" />
                        )}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => void loadDataPlans(activeVtuCarrier)}
                  disabled={loadingPlans}
                  aria-label="Refresh data plans"
                  className="w-8 h-8 -mr-1 mb-1 rounded-full hover:bg-gray-100 flex items-center justify-center text-gray-500 shrink-0"
                >
                  <RefreshCw className={`w-4 h-4 ${loadingPlans ? 'animate-spin text-[#BA7E44]' : ''}`} />
                </button>
              </div>

              {loadingPlans ? (
                <div className="py-8 flex flex-col items-center justify-center gap-2 text-xs text-gray-500">
                  <Loader2 className="w-5 h-5 animate-spin text-[#BA7E44]" />
                  <span>Loading {activeCarrier.shortLabel.toUpperCase()} data bundles...</span>
                </div>
              ) : dataPlans.length === 0 ? (
                <div className="rounded-2xl bg-[#F7F8FA] p-5 text-center space-y-1.5">
                  <div className="text-sm font-bold text-[#1A1D23]">
                    No Live Bundles Loaded ({plansSource || 'unconfigured'})
                  </div>
                  <p className="text-xs text-gray-500">
                    {providerConfiguredForData
                      ? `No ${dataTab === 'All' ? '' : dataTab + ' '}data bundles returned for ${activeCarrier.shortLabel.toUpperCase()}. Tap All or refresh.`
                      : 'Connect a VTU API provider or add custom retail bundles in the Admin Operations Console to populate data plans.'}
                  </p>
                  {dataTab !== 'All' && liveDataPlans.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setDataTab('All')}
                      className="mt-2 px-4 py-1.5 rounded-full bg-[#BA7E44] text-white text-xs font-bold"
                    >
                      View All Plans ({liveDataPlans.length})
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-2.5">
                  {dataPlans.map((plan) => {
                    const active = selectedDataPlan?.id === plan.id;
                    const badgeText =
                      plan.category === 'Hot'
                        ? 'HOT'
                        : plan.category === 'Mega'
                        ? 'MEGA'
                        : plan.category;
                    return (
                      <button
                        key={plan.id}
                        type="button"
                        onClick={() => setSelectedDataPlanId(plan.id)}
                        className={`relative rounded-[14px] pt-5 pb-3 px-2 flex flex-col items-center justify-between text-center transition-all border min-h-[104px] ${
                          active
                            ? 'bg-[#F5EBDD] border-[#BA7E44] shadow-xs'
                            : 'bg-[#F7F8FA] border-gray-100 hover:bg-[#EEF2F6]'
                        }`}
                      >
                        <span
                          className={`absolute top-0 left-0 px-2 py-0.5 rounded-tl-[13px] rounded-br-[10px] text-[9px] font-extrabold uppercase tracking-wide leading-none ${
                            active
                              ? 'bg-[#BA7E44] text-white'
                              : plan.category === 'Hot'
                              ? 'bg-[#FFE4E6] text-[#E11D48]'
                              : 'bg-[#EBDDC9] text-[#9C6230]'
                          }`}
                        >
                          {badgeText}
                        </span>

                        {active && (
                          <span className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-[#BA7E44] text-white flex items-center justify-center">
                            <Check className="w-2.5 h-2.5 stroke-[3]" />
                          </span>
                        )}

                        <div className="text-[16.5px] font-extrabold text-[#1A1D23] tabular-nums leading-tight line-clamp-1">
                          {plan.size}
                        </div>
                        <div className="text-[10.5px] font-medium text-gray-500 mt-0.5 line-clamp-1">
                          {plan.validity}
                        </div>
                        <div className="text-[13.5px] font-extrabold text-[#9C6230] tabular-nums mt-2">
                          ₦{plan.price.toLocaleString()}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* OPay "More Services" Compact Card */}
          <section className="bg-white rounded-[18px] p-4 shadow-[0_1px_6px_rgba(15,23,42,0.04)] border border-gray-100/90 space-y-2.5">
            <div className="text-[13.5px] font-extrabold text-[#1A1D23]">More Services</div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={onOpenTvBills}
                className="p-3 rounded-2xl bg-[#F7F8FA] hover:bg-[#F5EBDD]/60 flex items-center gap-2.5 text-left transition-colors"
              >
                <span className="w-9 h-9 rounded-xl bg-[#F5EBDD] flex items-center justify-center text-[#9C6230] shrink-0">
                  <Tv className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-[12.5px] font-bold text-[#1A1D23] truncate">TV &amp; Cable</div>
                  <div className="text-[10.5px] text-gray-500 truncate">DStv, GOtv, Startimes</div>
                </div>
              </button>

              <button
                type="button"
                onClick={onOpenUssd}
                className="p-3 rounded-2xl bg-[#F7F8FA] hover:bg-[#F5EBDD]/60 flex items-center gap-2.5 text-left transition-colors"
              >
                <span className="w-9 h-9 rounded-xl bg-[#F5EBDD] flex items-center justify-center text-[#9C6230] shrink-0">
                  <Hash className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="text-[12.5px] font-bold text-[#1A1D23] truncate">Dial *955#</div>
                  <div className="text-[10.5px] text-gray-500 truncate">Offline Quick USSD</div>
                </div>
              </button>
            </div>
          </section>
        </div>
      </div>

      {/* Fixed OPay Bottom Checkout Footer */}
      <footer className="shrink-0 bg-white border-t border-gray-100 px-4 py-3 pb-safe">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-3">
          <div className="flex-1 min-w-0">
            <div className="text-[11.5px] text-gray-500 truncate">
              {activeMode === 'airtime'
                ? `${activeCarrier.shortLabel.toUpperCase()} Airtime · ${
                    phoneInfo.isValidLength ? phoneInfo.formatted : 'Enter valid number'
                  }`
                : selectedDataPlan
                ? `${activeCarrier.shortLabel.toUpperCase()} · ${selectedDataPlan.size} (${selectedDataPlan.validity})`
                : 'Select a data bundle'}
            </div>
            <div className="text-[20px] font-extrabold text-[#1A1D23] tabular-nums leading-tight">
              {finalPayable > 0 ? formatNaira(finalPayable) : '₦0.00'}
            </div>
          </div>

          <button
            type="button"
            disabled={!canPay}
            onClick={handleOpenCheckout}
            className={`min-w-[144px] h-[46px] px-5 rounded-full text-[15px] font-bold transition-all whitespace-nowrap shrink-0 flex items-center justify-center gap-1.5 ${
              canPay
                ? 'bg-[#BA7E44] hover:bg-[#9C6230] active:scale-[0.98] text-white shadow-[0_4px_14px_rgba(186,126,68,0.28)]'
                : 'bg-[#EBDDC9] text-gray-600 cursor-not-allowed'
            }`}
          >
            <Sparkles className="w-4 h-4" />
            <span>{canPay && finalPayable > 0 ? `Pay ${formatNaira(finalPayable)}` : 'Pay Now'}</span>
          </button>
        </div>
      </footer>

      {/* Contacts / Recent Numbers Sheet */}
      {showContactsModal && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowContactsModal(false);
          }}
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-3 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-[16px] font-bold text-[#1A1D23]">Select Mobile Number</h3>
              <button
                type="button"
                onClick={() => setShowContactsModal(false)}
                className="w-8 h-8 rounded-full bg-[#F4F6F8] flex items-center justify-center text-gray-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {recentNumbers.length === 0 ? (
              <p className="py-6 text-center text-sm text-gray-500">
                No saved or recent numbers yet.
              </p>
            ) : (
              <div className="divide-y divide-gray-100">
                {recentNumbers.map((entry) => (
                  <button
                    key={entry.phone}
                    type="button"
                    onClick={() => {
                      setPhoneInput(formatNigerianPhoneDisplay(entry.phone));
                      setManualCarrier(null);
                      setShowContactsModal(false);
                    }}
                    className="w-full py-3 flex items-center justify-between gap-3 text-left hover:bg-[#F4F6F8] px-2 rounded-xl transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <CarrierBadge carrierId={entry.carrierId} size={32} />
                      <div>
                        <div className="text-[14px] font-semibold text-[#1A1D23]">
                          {entry.label}
                        </div>
                        <div className="text-[12.5px] font-mono-tabular text-gray-500">
                          {formatNigerianPhoneDisplay(entry.phone)} ·{' '}
                          {CARRIER_DIRECTORY[entry.carrierId].name}
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-gray-400" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Purchase Confirmation + Fingerprint / 4-Digit PIN Sheet */}
      {showCheckout && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !paying) setShowCheckout(false);
          }}
        >
          <form
            onSubmit={handleConfirmPayment}
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[17px] font-bold text-[#1A1D23]">
                Confirm {activeMode === 'airtime' ? 'Airtime Recharge' : 'Data Purchase'}
              </h3>
              <button
                type="button"
                disabled={paying}
                onClick={() => setShowCheckout(false)}
                className="w-8 h-8 rounded-full bg-[#F4F6F8] flex items-center justify-center text-gray-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-center py-1">
              <div className="text-xs font-medium text-gray-500">Total Wallet Charge</div>
              <div className="text-[28px] font-extrabold text-[#1A1D23] tabular-nums">
                {formatNaira(finalPayable)}
              </div>
            </div>

            <div className="rounded-2xl bg-[#F4F6F8] p-3.5 space-y-2 text-[13px]">
              <div className="flex items-center justify-between">
                <span className="text-gray-500">Network</span>
                <span className="font-semibold text-[#1A1D23]">{activeCarrier.name}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-500">Product</span>
                <span className="font-semibold text-[#1A1D23]">
                  {activeMode === 'airtime'
                    ? `Airtime ₦${parsedAmount.toLocaleString()}`
                    : `${selectedDataPlan?.size ?? ''} (${selectedDataPlan?.validity ?? ''})`}
                </span>
              </div>
              {activeMode === 'airtime' && airtimeMarkupFee > 0 && (
                <div className="flex items-center justify-between">
                  <span className="text-gray-500">Service Fee</span>
                  <span className="font-semibold text-[#9C6230] tabular-nums">
                    +{formatNaira(airtimeMarkupFee)}
                  </span>
                </div>
              )}
              <div className="flex items-center justify-between">
                <span className="text-gray-500">Recipient Number</span>
                <span className="font-mono-tabular font-semibold text-[#1A1D23]">
                  {phoneInfo.formatted}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-gray-500">Wallet Balance</span>
                <span className="font-mono-tabular font-semibold text-[#1A1D23]">
                  {formatNaira(balance)}
                </span>
              </div>
            </div>

            {balance < finalPayable ? (
              <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200 space-y-2.5">
                <div className="text-xs font-medium text-amber-800">
                  Your wallet balance ({formatNaira(balance)}) is lower than {formatNaira(finalPayable)}.
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setShowCheckout(false);
                    onOpenAddMoney();
                  }}
                  className="w-full h-10 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  Add Money to Wallet
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                {canUseBiometricPay && (
                  <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F4F6F8]">
                    <button
                      type="button"
                      onClick={() => {
                        setAuthChoice('fingerprint');
                        setCheckoutError('');
                      }}
                      className={`h-9 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                        authChoice === 'fingerprint'
                          ? 'bg-white text-[#BA7E44] shadow-xs'
                          : 'text-gray-500 hover:text-[#1A1D23]'
                      }`}
                    >
                      <Fingerprint className="w-3.5 h-3.5" />
                      Fingerprint (No PIN)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAuthChoice('pin');
                        setCheckoutError('');
                      }}
                      className={`h-9 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                        authChoice === 'pin'
                          ? 'bg-white text-[#1A1D23] shadow-xs'
                          : 'text-gray-500 hover:text-[#1A1D23]'
                      }`}
                    >
                      <Lock className="w-3.5 h-3.5" />
                      4-Digit PIN
                    </button>
                  </div>
                )}

                {canUseBiometricPay && authChoice === 'fingerprint' ? (
                  <button
                    type="button"
                    disabled={paying}
                    onClick={() => void handleBiometricPay()}
                    className="w-full h-12 rounded-2xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-60 text-white text-sm font-bold transition-colors flex items-center justify-center gap-2 shadow-sm"
                  >
                    {paying ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        Authorizing Purchase...
                      </>
                    ) : (
                      <>
                        <Fingerprint className="w-4 h-4" />
                        Authorize &amp; Pay {formatNaira(finalPayable)} with Fingerprint
                      </>
                    )}
                  </button>
                ) : (
                  <div>
                    <label className="flex items-center gap-1.5 text-xs font-medium text-gray-600 mb-1.5">
                      <Lock className="w-3.5 h-3.5 text-[#BA7E44]" />
                      Enter 4-Digit Transaction PIN
                    </label>
                    <input
                      type="password"
                      inputMode="numeric"
                      maxLength={4}
                      autoFocus
                      value={pinInput}
                      onChange={(e) => {
                        setPinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                        setCheckoutError('');
                      }}
                      placeholder="••••"
                      className="w-full h-12 px-4 rounded-xl bg-[#F4F6F8] text-center text-lg font-bold tracking-[0.5em] font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                    />
                  </div>
                )}
              </div>
            )}

            {stepUpState && (
              <div className="rounded-2xl bg-[#FFFBEB] border border-[#FDE68A] p-3.5 space-y-2">
                <div className="text-xs font-semibold text-[#92400E]">
                  Security Check Required ({stepUpState.reason})
                </div>
                <p className="text-[11.5px] text-[#78350F]">
                  {stepUpState.requiresFaceLiveness
                    ? `Verify with AI Face Scan or enter the 6-digit code for ${stepUpState.maskedEmail}.`
                    : `Enter the 6-digit verification code for ${stepUpState.maskedEmail}.`}
                </p>
                {stepUpState.requiresFaceLiveness && (
                  <button
                    type="button"
                    disabled={paying}
                    onClick={() => setShowFaceStepUpModal(true)}
                    className="w-full h-10 rounded-xl bg-[#1D164B] hover:bg-[#130E36] text-white text-xs font-bold flex items-center justify-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#BA7E44]" />
                    Verify with AI Face Scan (Turn Left / Right)
                  </button>
                )}
                {stepUpState.otpCode && (
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-white border border-[#FDE68A] px-3 py-2">
                    <div className="text-xs font-semibold text-[#78350F]">
                      6-Digit Code:{' '}
                      <span className="font-mono-tabular font-bold tracking-widest text-[#1A1D23]">
                        {stepUpState.otpCode}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setStepUpOtp(stepUpState.otpCode || '');
                        setCheckoutError('');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-[#BA7E44] text-white text-[11px] font-bold hover:bg-[#9C6230] transition-colors"
                    >
                      Tap to fill
                    </button>
                  </div>
                )}
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={stepUpOtp}
                  onChange={(e) => {
                    setStepUpOtp(e.target.value.replace(/\D/g, '').slice(0, 6));
                    setCheckoutError('');
                  }}
                  placeholder="6-digit security code"
                  className="w-full h-11 px-4 rounded-xl bg-white border border-[#FDE68A] text-center text-base font-bold tracking-[0.35em] font-mono-tabular text-[#1A1D23] outline-none focus:ring-2 focus:ring-[#BA7E44]"
                />
              </div>
            )}

            {checkoutError && (
              <div className="p-4 rounded-2xl bg-amber-50/90 border border-amber-200 text-amber-950 space-y-3 shadow-sm">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center shrink-0 text-amber-700">
                    <AlertTriangle className="w-4 h-4 stroke-[2.2]" />
                  </div>
                  <div>
                    <h4 className="text-[15px] font-bold text-[#1A1D23] leading-snug">
                      Transaction Unsuccessful
                    </h4>
                  </div>
                </div>

                <div className="space-y-2 text-[12.5px] text-gray-700 leading-relaxed">
                  {checkoutError.includes('temporary service interruption') ? (
                    <>
                      <p>
                        We’re sorry, but your airtime or data purchase could not be completed at this time due to a temporary service interruption.
                      </p>
                      <p>
                        Your account has been automatically refunded, and the refunded amount is available in your wallet.
                      </p>
                      <p>
                        Please try again shortly. We apologize for the inconvenience and appreciate your patience and trust in our service.
                      </p>
                      <p className="font-semibold text-[#BA7E44]">
                        Thank you for using E&amp;M bank
                      </p>
                    </>
                  ) : (
                    checkoutError.split('\n\n').map((para, idx) => (
                      <p key={idx}>{para}</p>
                    ))
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-amber-200/80 text-[12px]">
                  <span className="font-medium text-gray-700">
                    Wallet Balance:{' '}
                    <span className="font-bold font-mono-tabular text-[#1A1D23]">
                      {formatNaira(balance)}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowCheckout(false);
                      setCheckoutError('');
                      setPinInput('');
                      setStepUpState(null);
                      setStepUpOtp('');
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-[#BA7E44] hover:bg-[#9C6230] text-white font-semibold text-xs transition-colors"
                  >
                    Close
                  </button>
                </div>
              </div>
            )}

            {balance >= finalPayable && (!canUseBiometricPay || authChoice === 'pin' || stepUpState !== null) && (
              <button
                type="submit"
                disabled={paying || (stepUpState !== null && stepUpOtp.trim().length !== 6)}
                className="w-full h-12 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-60 text-white text-[15px] font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                {paying ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Processing Purchase...
                  </>
                ) : stepUpState ? (
                  `Verify & Pay ${formatNaira(finalPayable)}`
                ) : (
                  `Confirm & Pay ${formatNaira(finalPayable)}`
                )}
              </button>
            )}
          </form>
        </div>
      )}
      <FaceLivenessModal
        open={showFaceStepUpModal}
        mode="verify"
        title="AI Security Face Check"
        subtitle="Turn left, turn right, and look straight to approve payment"
        allowOtpFallback={true}
        onUseOtpFallback={() => setShowFaceStepUpModal(false)}
        onCancel={() => setShowFaceStepUpModal(false)}
        onSuccess={async ({ faceSignature, livenessPassed }) => {
          setShowFaceStepUpModal(false);
          const effectivePin =
            pinInput.length === 4 ? pinInput : canUseBiometricPay ? 'BIOMETRIC_VERIFIED' : '';
          if (!effectivePin) {
            setCheckoutError('Enter your 4-digit PIN first, then verify your face.');
            return;
          }
          setPaying(true);
          setCheckoutError('');
          try {
            const res = await onPayBill(
              buildBillPayload(effectivePin, {
                stepUpChallengeId: stepUpState?.challengeId || undefined,
                faceSignature,
                livenessPassed,
              })
            );
            applyBillResult(res);
          } finally {
            setPaying(false);
          }
        }}
      />
    </div>
  );
};
