import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  Gift,
  Info,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MapPin,
  PackageCheck,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Store,
  Tag,
  Trash2,
  TrendingUp,
  Upload,
  Users,
  Wallet,
  Wifi,
  X,
  XCircle,
} from 'lucide-react';
import { formatNaira } from '../data/initialState';
import {
  type AdminAppOverviewResponse,
  type AdminCustomDataBundle,
  type AdminMarketplaceOverviewResponse,
  type AdminVtuOrder,
  type AdminVtuOverviewResponse,
  adminDecideProductApi,
  adminDecideVendorApi,
  adminDeleteMarketplaceProductApi,
  adminDirectPublishProductApi,
  adminVerifyDepositApi,
  adminVerifyOutboundTransferApi,
  checkAdminEmailStatusApi,
  deleteAdminDataBundleApi,
  fetchAdminAppOverviewApi,
  fetchAdminFlwBalanceApi,
  fetchAdminMarketplaceOverviewApi,
  fetchAdminVtuBalanceApi,
  fetchAdminVtuOverviewApi,
  requestAdminEmailOtpApi,
  resolveAdminSupportTicketApi,
  saveAdminDataBundleApi,
  setupAdminByEmailApi,
  toggleAdminUserFreezeApi,
  unlockAdminByEmailApi,
  updateAdminAppSettingsApi,
  updateAdminVtuSettingsApi,
  verifyAdminVtuOrderApi,
  fetchRewardsPromoApi,
  updateRewardsPromoApi,
  runAdminStampDutyApi,
  uploadMarketplaceImageApi,
  type HomeBannerItem,
  type PromoOfferCard,
  type RewardsPromoSettings,
  type StampDutySettings,
  type StoredVoucher,
  type VtuCarrierId,
  type VtuMarkupRule,
  type VtuProviderId,
} from '../utils/authApi';
import { compressImageFileToDataUrl } from '../utils/liveGeolocation';

interface AdminDashboardModalProps {
  onClose: () => void;
  currentWalletEmail?: string;
}

const CARRIERS: { id: VtuCarrierId; label: string }[] = [
  { id: 'mtn', label: 'MTN' },
  { id: 'airtel', label: 'Airtel' },
  { id: 'glo', label: 'Glo' },
  { id: '9mobile', label: '9mobile' },
];

const PROVIDERS: { id: VtuProviderId; label: string; hint: string }[] = [
  {
    id: 'vtugate',
    label: 'VTUgate Wholesale API',
    hint: 'vtugate.com — Requires Bearer API Key (Live & Sandbox)',
  },
  {
    id: 'flutterwave',
    label: 'Flutterwave Bills API',
    hint: 'Uses FLW_SECRET_KEY or Secret Key entered below',
  },
  {
    id: 'vtpass',
    label: 'VTpass Wholesale API',
    hint: 'vtpass.com — Requires API Key & Secret Key',
  },
  {
    id: 'clubkonnect',
    label: 'ClubKonnect / Nellobyte',
    hint: 'clubkonnect.com — Requires User ID & API Key',
  },
  {
    id: 'custom_vtu',
    label: 'Custom Wholesale VTU REST',
    hint: 'Any Nigerian VTU REST gateway (Base URL + API Key)',
  },
];

type AdminTab = 'app' | 'rewards' | 'money' | 'customers' | 'marketplace' | 'overview' | 'provider' | 'pricing' | 'bundles';

export const AdminDashboardModal: React.FC<AdminDashboardModalProps> = ({
  onClose,
  currentWalletEmail,
}) => {
  // Email + Passcode gate (token kept strictly in React memory — never localStorage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminEmailInput, setAdminEmailInput] = useState<string>(() =>
    currentWalletEmail?.trim() ? currentWalletEmail.trim().toLowerCase() : ''
  );
  const [emailVerifiedStep, setEmailVerifiedStep] = useState(false);
  const [statusLoading, setStatusLoading] = useState(false);
  const [claimed, setClaimed] = useState(true);
  const [activeSessionMatches, setActiveSessionMatches] = useState(false);
  const [setupOtpSent, setSetupOtpSent] = useState(false);
  const [setupOtpCode, setSetupOtpCode] = useState('');
  const [sendingSetupOtp, setSendingSetupOtp] = useState(false);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [unlocking, setUnlocking] = useState(false);

  // Dashboard data
  const [activeTab, setActiveTab] = useState<AdminTab>('app');
  const [appOverview, setAppOverview] = useState<AdminAppOverviewResponse | null>(null);
  const [overview, setOverview] = useState<AdminVtuOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // App-wide service toggles & Stamp Duty & Flutterwave balance
  const [depositsEnabled, setDepositsEnabled] = useState(true);
  const [bankTransfersEnabled, setBankTransfersEnabled] = useState(true);
  const [emPayTransfersEnabled, setEmPayTransfersEnabled] = useState(true);
  const [stampDutyEnabled, setStampDutyEnabled] = useState(true);
  const [stampDutyAmount, setStampDutyAmount] = useState(50);
  const [stampDutyMinBalance, setStampDutyMinBalance] = useState(1000);
  const [stampDutyAutoMonthly, setStampDutyAutoMonthly] = useState(true);
  const [stampDutyMeta, setStampDutyMeta] = useState<StampDutySettings | null>(null);
  const [forceStampDutyRerun, setForceStampDutyRerun] = useState(false);
  const [runningStampDuty, setRunningStampDuty] = useState(false);
  const [savingAppSettings, setSavingAppSettings] = useState(false);

  // Rewards & Promo Settings
  const [promoSettings, setPromoSettings] = useState<RewardsPromoSettings>({
    activePromo: 'invite',
    bannerVisible: true,
    inviteHeadline: '₦7,200 CASH!',
    inviteSubtext: 'Get your friends in and win up to',
    inviteButtonText: 'Share Now',
    inviteBonusAmount: 7200,
    xmasHeadline: '₦5,000 Xmas Bonus Is Here',
    xmasSubtext: 'Unwrap your holiday gift & vouchers',
    xmasButtonText: 'Unwrap',
    xmasBonusAmount: 5000,
    hotVoucherAmount: 10,
    dataVoucherAmount: 50,
    bettingVoucherAmount: 100,
    savingsVoucherAmount: 500,
    gloCashbackPercent: 6,
    nineMobileCashbackPercent: 5,
    mtnAirtelCashbackPercent: 3.5,
    dataCashbackPercent: 5,
    tvCashbackPercent: 3,
    promoOffers: [
      {
        id: 'offer_referral_7200',
        badge: 'TOP OFFER',
        title: 'Refer Friends & Earn Cash',
        subtitle: 'Invite family to FastDL Bank and unlock instant cash rewards per signup.',
        rewardText: 'Up to ₦7,200',
        buttonText: 'Invite Now',
        cardTheme: 'crimson',
        targetAction: 'invitation',
        enabled: true,
      },
      {
        id: 'offer_airtime_cashback',
        badge: 'DAILY DEAL',
        title: 'Instant Airtime & Data Bonus',
        subtitle: 'Top up MTN, Airtel, Glo or 9mobile and enjoy automatic wallet savings.',
        rewardText: 'Up to 6% Back',
        buttonText: 'Recharge',
        cardTheme: 'gold',
        targetAction: 'airtime',
        enabled: true,
      },
      {
        id: 'offer_wealth_target',
        badge: 'WEALTH',
        title: 'Smart Target Savings Boost',
        subtitle: 'Grow your spare naira automatically with high-yield daily returns.',
        rewardText: '18% p.a.',
        buttonText: 'Save Now',
        cardTheme: 'emerald',
        targetAction: 'wealth',
        enabled: true,
      },
    ],
  });
  const [savingPromo, setSavingPromo] = useState(false);
  const [newOfferBadge, setNewOfferBadge] = useState('SPECIAL');
  const [newOfferTitle, setNewOfferTitle] = useState('');
  const [newOfferSubtitle, setNewOfferSubtitle] = useState('');
  const [newOfferReward, setNewOfferReward] = useState('');
  const [newOfferButton, setNewOfferButton] = useState('Claim Now');
  const [newOfferTheme, setNewOfferTheme] = useState<PromoOfferCard['cardTheme']>('gold');
  const [newOfferAction, setNewOfferAction] = useState<PromoOfferCard['targetAction']>('airtime');

  // Homepage Promotional Banners Form State
  const [newBannerBadge, setNewBannerBadge] = useState('HOT PROMO');
  const [newBannerTitle, setNewBannerTitle] = useState('');
  const [newBannerDesc, setNewBannerDesc] = useState('');
  const [newBannerActionLabel, setNewBannerActionLabel] = useState('Explore Now');
  const [newBannerActionModal, setNewBannerActionModal] = useState<HomeBannerItem['actionModal']>('bills_airtime');
  const [newBannerBg, setNewBannerBg] = useState('from-[#2D1B0E] via-[#4A2D16] to-[#7A4B22]');
  const [newBannerVisibleToAll, setNewBannerVisibleToAll] = useState(true);
  const [newBannerTargetPhones, setNewBannerTargetPhones] = useState('');

  // Discount Vouchers & Coupons Form State
  const [newVoucherCode, setNewVoucherCode] = useState('');
  const [newVoucherTitle, setNewVoucherTitle] = useState('');
  const [newVoucherType, setNewVoucherType] = useState<StoredVoucher['type']>('airtime');
  const [newVoucherDiscount, setNewVoucherDiscount] = useState('10');
  const [newVoucherMinSpend, setNewVoucherMinSpend] = useState('100');
  const [newVoucherVisibleToAll, setNewVoucherVisibleToAll] = useState(true);
  const [newVoucherTargetPhones, setNewVoucherTargetPhones] = useState('');
  const [flwBalance, setFlwBalance] = useState<{
    availableBalance: number;
    ledgerBalance: number;
    currency: string;
    keyMode?: 'live' | 'test';
    transfersApiOk?: boolean;
    transfersApiMessage?: string;
    outboundIp?: string;
    webhookUrl?: string;
    webhookHashConfigured?: boolean;
    issues?: string[];
  } | null>(null);
  const [checkingFlwBalance, setCheckingFlwBalance] = useState(false);

  // Customers & Money flow actions
  const [customerSearch, setCustomerSearch] = useState('');
  const [freezingPhone, setFreezingPhone] = useState<string | null>(null);
  const [moneySubTab, setMoneySubTab] = useState<'deposits' | 'transfers' | 'webhooks' | 'tickets'>('deposits');
  const [transferStatusFilter, setTransferStatusFilter] = useState<'all' | 'pending' | 'Successful' | 'Failed' | 'Reversed'>('all');
  const [expandedTransferRef, setExpandedTransferRef] = useState<string | null>(null);
  const [verifyingMoneyRef, setVerifyingMoneyRef] = useState<string | null>(null);
  const [resolvingTicketId, setResolvingTicketId] = useState<string | null>(null);
  const [customerSort, setCustomerSort] = useState<'rate' | 'balance' | 'name'>('rate');

  // Verified Marketplace moderation state
  const [mktOverview, setMktOverview] = useState<AdminMarketplaceOverviewResponse | null>(null);
  const [mktSubTab, setMktSubTab] = useState<'vendors' | 'products' | 'orders'>('vendors');
  const [mktActionKey, setMktActionKey] = useState<string | null>(null);
  const [mktReasonById, setMktReasonById] = useState<Record<string, string>>({});
  const [confirmDeleteProductId, setConfirmDeleteProductId] = useState<string | null>(null);
  const [proofLightbox, setProofLightbox] = useState<{ title: string; url: string } | null>(null);
  const [directVendorPhone, setDirectVendorPhone] = useState('');
  const [directTitle, setDirectTitle] = useState('');
  const [directDescription, setDirectDescription] = useState('');
  const [directCategory, setDirectCategory] = useState('Electronics & Gadgets');
  const [directPrice, setDirectPrice] = useState('');
  const [directStock, setDirectStock] = useState('5');
  const [directDeliveryNote, setDirectDeliveryNote] = useState('Same-day city delivery · Pay from balance after inspection');
  const [directImageDataUrl, setDirectImageDataUrl] = useState('');
  const [uploadingDirectImage, setUploadingDirectImage] = useState(false);
  const [publishingDirect, setPublishingDirect] = useState(false);

  // Provider API balance
  const [providerBalance, setProviderBalance] = useState<{
    availableBalance: number;
    currency: string;
    provider: string;
  } | null>(null);
  const [checkingBalance, setCheckingBalance] = useState(false);

  // Orders filter & verify
  const [serviceFilter, setServiceFilter] = useState<'all' | 'airtime' | 'data'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'Successful' | 'Pending' | 'Failed'>('all');
  const [verifyingRef, setVerifyingRef] = useState<string | null>(null);

  // Provider & Settings form state
  const [airtimeEnabled, setAirtimeEnabled] = useState(true);
  const [dataEnabled, setDataEnabled] = useState(true);
  const [provider, setProvider] = useState<VtuProviderId>('flutterwave');
  const [customBaseUrl, setCustomBaseUrl] = useState('');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [secretKeyInput, setSecretKeyInput] = useState('');
  const [userIdInput, setUserIdInput] = useState('');
  const [webhookSecretInput, setWebhookSecretInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [copiedWhich, setCopiedWhich] = useState<string | null>(null);

  // Markup state
  const [airtimeMarkup, setAirtimeMarkup] = useState<Record<VtuCarrierId, VtuMarkupRule>>({
    mtn: { mode: 'fixed', value: 0 },
    airtel: { mode: 'fixed', value: 0 },
    glo: { mode: 'fixed', value: 0 },
    '9mobile': { mode: 'fixed', value: 0 },
  });
  const [dataMarkup, setDataMarkup] = useState<Record<VtuCarrierId, VtuMarkupRule>>({
    mtn: { mode: 'fixed', value: 0 },
    airtel: { mode: 'fixed', value: 0 },
    glo: { mode: 'fixed', value: 0 },
    '9mobile': { mode: 'fixed', value: 0 },
  });

  // Custom Data Bundle form
  const [bundleCarrier, setBundleCarrier] = useState<VtuCarrierId>('mtn');
  const [bundleSize, setBundleSize] = useState('');
  const [bundleValidity, setBundleValidity] = useState('30 Days');
  const [bundleWholesale, setBundleWholesale] = useState('');
  const [bundleRetail, setBundleRetail] = useState('');
  const [bundleCategory, setBundleCategory] = useState<AdminCustomDataBundle['category']>('Monthly');
  const [bundlePlanCode, setBundlePlanCode] = useState('');
  const [savingBundle, setSavingBundle] = useState(false);

  const inspectAdminEmail = async (emailToCheck: string, silentIfInvalid = false) => {
    const clean = emailToCheck.trim().toLowerCase();
    const digits = clean.replace(/\D/g, '');
    const isPhone = digits.length >= 10 && (digits.startsWith('0') || digits.startsWith('234'));
    if (!clean || (!clean.includes('@') && !isPhone)) {
      if (!silentIfInvalid) setAuthError('Enter your authorized administrator email or phone number.');
      return false;
    }
    setStatusLoading(true);
    setAuthError('');
    try {
      const res = await checkAdminEmailStatusApi(clean);
      if (!res.ok) {
        if (!silentIfInvalid) {
          setAuthError(res.data.error || 'This account is not authorized for Admin access.');
        }
        setEmailVerifiedStep(false);
        return false;
      }
      setAdminEmailInput(res.data.adminEmail || clean);
      setClaimed(Boolean(res.data.claimed));
      setActiveSessionMatches(Boolean(res.data.activeSessionMatches));
      setEmailVerifiedStep(true);
      return true;
    } finally {
      setStatusLoading(false);
    }
  };

  useEffect(() => {
    if (currentWalletEmail && currentWalletEmail.includes('@')) {
      void inspectAdminEmail(currentWalletEmail, true);
    }
  }, [currentWalletEmail]);

  const syncOverviewIntoForm = (data: AdminVtuOverviewResponse) => {
    setOverview(data);
    setAirtimeEnabled(data.settings.airtimeEnabled);
    setDataEnabled(data.settings.dataEnabled);
    setProvider(data.settings.provider);
    setCustomBaseUrl(data.settings.customBaseUrl || '');
    setAirtimeMarkup(data.settings.airtimeMarkupByCarrier);
    setDataMarkup(data.settings.dataMarkupByCarrier);
  };

  const loadOverview = async (token: string) => {
    setLoadingOverview(true);
    setOverviewError(null);
    try {
      const [appRes, vtuRes, mktRes] = await Promise.all([
        fetchAdminAppOverviewApi(token),
        fetchAdminVtuOverviewApi(token),
        fetchAdminMarketplaceOverviewApi(token),
      ]);

      if (appRes.status === 401 || appRes.status === 403 || vtuRes.status === 401 || vtuRes.status === 403) {
        const errText =
          appRes.data?.error ||
          vtuRes.data?.error ||
          'Admin session expired or unauthorized. Please sign in again.';
        setAdminToken(null);
        setAuthError(errText);
        return;
      }

      if (appRes.ok && appRes.data.appSettings) {
        const appData = appRes.data as AdminAppOverviewResponse;
        setAppOverview(appData);
        setDepositsEnabled(appData.appSettings.depositsEnabled);
        setBankTransfersEnabled(appData.appSettings.bankTransfersEnabled);
        setEmPayTransfersEnabled(appData.appSettings.emPayTransfersEnabled);
        if (appData.appSettings.stampDuty) {
          setStampDutyEnabled(appData.appSettings.stampDuty.enabled !== false);
          setStampDutyAmount(Number(appData.appSettings.stampDuty.amount ?? 50));
          setStampDutyMinBalance(Number(appData.appSettings.stampDuty.minBalance ?? 1000));
          setStampDutyAutoMonthly(appData.appSettings.stampDuty.autoMonthlyEnabled !== false);
          setStampDutyMeta(appData.appSettings.stampDuty);
        }
      } else if (!appRes.ok) {
        const errMsg = appRes.data.error || 'Unable to load app overview.';
        setOverviewError(errMsg);
        setNotice({ type: 'err', text: errMsg });
      }

      if (vtuRes.ok && vtuRes.data.settings) {
        syncOverviewIntoForm(vtuRes.data as AdminVtuOverviewResponse);
      } else if (!vtuRes.ok) {
        const errMsg = vtuRes.data.error || 'Unable to load VTU overview.';
        setOverviewError((prev) => prev || errMsg);
        setNotice({ type: 'err', text: errMsg });
      }

      if (mktRes.ok && mktRes.data.applications) {
        const mktData = mktRes.data as AdminMarketplaceOverviewResponse;
        setMktOverview(mktData);
        const firstApproved = mktData.applications.find((a) => a.status === 'approved');
        if (firstApproved && !directVendorPhone) {
          setDirectVendorPhone(firstApproved.normalizedPhone);
        }
      }

      void fetchRewardsPromoApi().then((pRes) => {
        if (pRes.ok && pRes.data.promoSettings) {
          setPromoSettings(pRes.data.promoSettings);
        }
      });
    } catch {
      const errMsg = 'Network error while loading Admin Console data. Tap Retry.';
      setOverviewError(errMsg);
      setNotice({ type: 'err', text: errMsg });
    } finally {
      setLoadingOverview(false);
    }
  };

  const handleSavePromoSettings = async () => {
    if (!adminToken || savingPromo) return;
    setSavingPromo(true);
    try {
      const res = await updateRewardsPromoApi(promoSettings, adminToken);
      if (res.ok && res.data.promoSettings) {
        setPromoSettings(res.data.promoSettings);
        setNotice({ type: 'ok', text: 'Rewards & Promo configuration updated successfully!' });
      } else {
        setNotice({ type: 'err', text: res.data.error || 'Failed to update promo settings.' });
      }
    } finally {
      setSavingPromo(false);
    }
  };

  const handleSendSetupOtp = async () => {
    if (sendingSetupOtp) return;
    setAuthError('');
    setAuthNotice('');
    setSendingSetupOtp(true);
    try {
      const res = await requestAdminEmailOtpApi(adminEmailInput.trim());
      if (!res.ok) {
        setAuthError(res.data.error || 'Unable to send verification email.');
        return;
      }
      setSetupOtpSent(true);
      setAuthNotice(
        res.data.message ||
          `Verification sent to ${res.data.maskedEmail || adminEmailInput}. Enter the 6-digit code or click the link in your inbox.`
      );
    } finally {
      setSendingSetupOtp(false);
    }
  };

  const handleUnlockOrClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    if (unlocking) return;
    setAuthError('');

    if (!emailVerifiedStep) {
      await inspectAdminEmail(adminEmailInput);
      return;
    }

    if (!claimed) {
      if (passcodeInput.trim().length < 6) {
        setAuthError('Set a strong admin passcode (minimum 6 characters).');
        return;
      }
      if (passcodeInput !== confirmPasscode) {
        setAuthError('Passcodes do not match.');
        return;
      }
      setUnlocking(true);
      try {
        const res = await setupAdminByEmailApi({
          email: adminEmailInput.trim(),
          passcode: passcodeInput.trim(),
          ...(setupOtpCode.trim() ? { otpCode: setupOtpCode.trim() } : {}),
        });
        if (!res.ok || !res.data.adminToken) {
          setAuthError(res.data.error || 'Unable to complete initial admin setup.');
          return;
        }
        const token = res.data.adminToken;
        setAdminToken(token);
        setClaimed(true);
        setUnlocking(false);
        void loadOverview(token);
        return;
      } finally {
        setUnlocking(false);
      }
    }

    if (!passcodeInput.trim()) {
      setAuthError('Enter your admin passcode.');
      return;
    }
    setUnlocking(true);
    try {
      const res = await unlockAdminByEmailApi({
        email: adminEmailInput.trim(),
        passcode: passcodeInput.trim(),
      });
      if (!res.ok || !res.data.adminToken) {
        setAuthError(res.data.error || 'Invalid admin passcode or unauthorized account.');
        return;
      }
      const token = res.data.adminToken;
      setAdminToken(token);
      setUnlocking(false);
      void loadOverview(token);
    } finally {
      setUnlocking(false);
    }
  };

  const handleCheckFlwBalance = async () => {
    if (!adminToken || checkingFlwBalance) return;
    setCheckingFlwBalance(true);
    setNotice(null);
    try {
      const res = await fetchAdminFlwBalanceApi(adminToken);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to fetch Flutterwave NGN balance.' });
        return;
      }
      setFlwBalance({
        availableBalance: Number(res.data.availableBalance ?? 0),
        ledgerBalance: Number(res.data.ledgerBalance ?? 0),
        currency: res.data.currency || 'NGN',
        keyMode: res.data.keyMode,
        transfersApiOk: res.data.transfersApiOk,
        transfersApiMessage: res.data.transfersApiMessage,
        outboundIp: res.data.outboundIp,
        webhookUrl: res.data.webhookUrl,
        webhookHashConfigured: res.data.webhookHashConfigured,
        issues: res.data.issues ?? [],
      });
    } finally {
      setCheckingFlwBalance(false);
    }
  };

  const handleSaveAppSettings = async (nextPatch?: Partial<{
    depositsEnabled: boolean;
    bankTransfersEnabled: boolean;
    emPayTransfersEnabled: boolean;
  }>) => {
    if (!adminToken || savingAppSettings) return;
    const payload = {
      depositsEnabled: nextPatch?.depositsEnabled ?? depositsEnabled,
      bankTransfersEnabled: nextPatch?.bankTransfersEnabled ?? bankTransfersEnabled,
      emPayTransfersEnabled: nextPatch?.emPayTransfersEnabled ?? emPayTransfersEnabled,
      stampDuty: {
        enabled: stampDutyEnabled,
        amount: Math.max(0, Number(stampDutyAmount) || 50),
        minBalance: Math.max(0, Number(stampDutyMinBalance) || 1000),
        autoMonthlyEnabled: stampDutyAutoMonthly,
      },
    };
    setSavingAppSettings(true);
    setNotice(null);
    try {
      const res = await updateAdminAppSettingsApi(adminToken, payload);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to save app-wide controls.' });
        return;
      }
      setNotice({ type: 'ok', text: 'App-wide banking controls & stamp duty settings updated live.' });
      window.dispatchEvent(new CustomEvent('fastdl:live_update'));
      await loadOverview(adminToken);
    } finally {
      setSavingAppSettings(false);
    }
  };

  const handleRunStampDuty = async () => {
    if (!adminToken || runningStampDuty) return;
    setRunningStampDuty(true);
    setNotice(null);
    try {
      const res = await runAdminStampDutyApi(adminToken, {
        force: forceStampDutyRerun,
        amount: Math.max(0, Number(stampDutyAmount) || 50),
        minBalance: Math.max(0, Number(stampDutyMinBalance) || 1000),
      });
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to execute monthly stamp duty.' });
        return;
      }
      if (res.data.stampDuty) {
        setStampDutyMeta(res.data.stampDuty);
      }
      setNotice({
        type: 'ok',
        text:
          res.data.message ||
          `Monthly stamp duty completed: ${res.data.deductedCount ?? 0} account(s) debited (${formatNaira(res.data.totalDeducted ?? 0)}).`,
      });
      setForceStampDutyRerun(false);
      window.dispatchEvent(new CustomEvent('fastdl:live_update'));
      await loadOverview(adminToken);
    } finally {
      setRunningStampDuty(false);
    }
  };

  const handleToggleUserFreeze = async (normalizedPhone: string, nextFrozen: boolean) => {
    if (!adminToken || freezingPhone) return;
    setFreezingPhone(normalizedPhone);
    setNotice(null);
    try {
      const res = await toggleAdminUserFreezeApi(adminToken, normalizedPhone, nextFrozen);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to update customer status.' });
        return;
      }
      setNotice({
        type: 'ok',
        text: nextFrozen
          ? `Account ${normalizedPhone} has been frozen.`
          : `Account ${normalizedPhone} has been unfrozen.`,
      });
      await loadOverview(adminToken);
    } finally {
      setFreezingPhone(null);
    }
  };

  const handleDecideVendor = async (vendorPhone: string, decision: 'approve' | 'reject') => {
    if (!adminToken || mktActionKey) return;
    const key = `v_${vendorPhone}`;
    setMktActionKey(key);
    setNotice(null);
    try {
      const reason = (mktReasonById[key] || '').trim() || undefined;
      const res = await adminDecideVendorApi(adminToken, vendorPhone, decision, reason);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to update vendor verification.' });
        return;
      }
      setNotice({
        type: 'ok',
        text:
          decision === 'approve'
            ? `Vendor ${vendorPhone} approved! Product upload portal is now unlocked for them.`
            : `Vendor ${vendorPhone} rejected and their listings were unpublished.`,
      });
      await loadOverview(adminToken);
    } finally {
      setMktActionKey(null);
    }
  };

  const handleDecideProduct = async (
    productId: string,
    decision: 'approve' | 'reject' | 'unpublish'
  ) => {
    if (!adminToken || mktActionKey) return;
    const key = `p_${productId}`;
    setMktActionKey(key);
    setNotice(null);
    try {
      const reason = (mktReasonById[key] || '').trim() || undefined;
      const res = await adminDecideProductApi(adminToken, productId, decision, reason);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to moderate product.' });
        return;
      }
      setNotice({
        type: 'ok',
        text:
          decision === 'approve'
            ? 'Product approved and published live to Marketplace!'
            : decision === 'unpublish'
            ? 'Product unpublished from public Marketplace.'
            : 'Product rejected and hidden from public Marketplace.',
      });
      await loadOverview(adminToken);
    } finally {
      setMktActionKey(null);
    }
  };

  const handleDeleteMarketplaceProduct = async (productId: string) => {
    if (!adminToken || mktActionKey) return;
    const key = `p_${productId}`;
    setMktActionKey(key);
    setNotice(null);
    try {
      const res = await adminDeleteMarketplaceProductApi(adminToken, productId);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to delete product.' });
        return;
      }
      setConfirmDeleteProductId(null);
      setNotice({
        type: 'ok',
        text: res.data.message || 'Product deleted permanently from Marketplace.',
      });
      await loadOverview(adminToken);
    } finally {
      setMktActionKey(null);
    }
  };

  const handleDirectPublishImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingDirectImage(true);
    setNotice(null);
    try {
      const dataUrl = await compressImageFileToDataUrl(file, 1200, 0.84);
      const uploaded = await uploadMarketplaceImageApi({
        imageDataUrl: dataUrl,
        fileName: file.name,
        purpose: 'product',
        adminToken: adminToken ?? undefined,
      });
      if (!uploaded.ok || !uploaded.data.url) {
        setNotice({
          type: 'err',
          text: uploaded.data.error || 'Could not upload selected product image.',
        });
        return;
      }
      setDirectImageDataUrl(uploaded.data.url);
      setNotice({
        type: 'ok',
        text:
          uploaded.data.storage === 'imagekit'
            ? 'Product image uploaded to Marketplace CDN.'
            : 'Product image attached.',
      });
    } catch {
      setNotice({ type: 'err', text: 'Could not read selected product image.' });
    } finally {
      setUploadingDirectImage(false);
    }
  };

  const handleAdminDirectPublish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken || publishingDirect) return;
    if (!directVendorPhone.trim() || !directTitle.trim() || Number(directPrice) <= 0) {
      setNotice({ type: 'err', text: 'Select an approved vendor, product title, and valid NGN price.' });
      return;
    }
    setPublishingDirect(true);
    setNotice(null);
    try {
      const res = await adminDirectPublishProductApi(adminToken, {
        vendorPhone: directVendorPhone.trim(),
        title: directTitle.trim(),
        description: directDescription.trim(),
        category: directCategory,
        price: Number(directPrice),
        stock: Math.max(1, Number(directStock) || 1),
        deliveryNote: directDeliveryNote.trim(),
        imageDataUrl: directImageDataUrl || undefined,
      });
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to direct-publish product.' });
        return;
      }
      setNotice({ type: 'ok', text: `Published "${directTitle.trim()}" live to Marketplace!` });
      setDirectTitle('');
      setDirectDescription('');
      setDirectPrice('');
      setDirectImageDataUrl('');
      await loadOverview(adminToken);
    } finally {
      setPublishingDirect(false);
    }
  };

  const handleAdminVerifyDeposit = async (txRef: string) => {
    if (!adminToken || verifyingMoneyRef) return;
    setVerifyingMoneyRef(txRef);
    setNotice(null);
    try {
      const res = await adminVerifyDepositApi(adminToken, txRef);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to verify deposit.' });
      } else {
        setNotice({
          type: 'ok',
          text: res.data.message || `Deposit ${txRef} status: ${res.data.status || 'checked'}`,
        });
      }
      await loadOverview(adminToken);
    } finally {
      setVerifyingMoneyRef(null);
    }
  };

  const handleAdminVerifyTransfer = async (reference: string) => {
    if (!adminToken || verifyingMoneyRef) return;
    setVerifyingMoneyRef(reference);
    setNotice(null);
    try {
      const res = await adminVerifyOutboundTransferApi(adminToken, reference);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to verify transfer.' });
      } else {
        setNotice({
          type: 'ok',
          text: `Transfer ${reference} verified status: ${res.data.status || 'checked'}`,
        });
      }
      await loadOverview(adminToken);
    } finally {
      setVerifyingMoneyRef(null);
    }
  };

  const handleResolveSupportTicket = async (ticketId: string) => {
    if (!adminToken || resolvingTicketId) return;
    setResolvingTicketId(ticketId);
    setNotice(null);
    try {
      const res = await resolveAdminSupportTicketApi(adminToken, ticketId);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to update support ticket.' });
        return;
      }
      setNotice({
        type: 'ok',
        text: `Ticket ${ticketId} marked as ${res.data.ticket?.status || 'updated'}.`,
      });
      await loadOverview(adminToken);
    } finally {
      setResolvingTicketId(null);
    }
  };

  const handleCheckProviderBalance = async () => {
    if (!adminToken || checkingBalance) return;
    setCheckingBalance(true);
    setNotice(null);
    try {
      const res = await fetchAdminVtuBalanceApi(adminToken);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Could not retrieve provider balance.' });
        return;
      }
      setProviderBalance({
        availableBalance: Number(res.data.availableBalance ?? 0),
        currency: res.data.currency || 'NGN',
        provider: res.data.provider || provider,
      });
    } finally {
      setCheckingBalance(false);
    }
  };

  const handleSaveSettings = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!adminToken || savingSettings) return;
    setSavingSettings(true);
    setNotice(null);
    try {
      const res = await updateAdminVtuSettingsApi(adminToken, {
        airtimeEnabled,
        dataEnabled,
        provider,
        customBaseUrl: customBaseUrl.trim(),
        ...(apiKeyInput.trim() ? { apiKey: apiKeyInput.trim() } : {}),
        ...(secretKeyInput.trim() ? { secretKey: secretKeyInput.trim() } : {}),
        ...(userIdInput.trim() ? { userId: userIdInput.trim() } : {}),
        ...(webhookSecretInput.trim() ? { webhookSecret: webhookSecretInput.trim() } : {}),
        airtimeMarkupByCarrier: airtimeMarkup,
        dataMarkupByCarrier: dataMarkup,
      });
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Failed to save VTU settings.' });
        return;
      }
      setApiKeyInput('');
      setSecretKeyInput('');
      setUserIdInput('');
      setWebhookSecretInput('');
      setNotice({ type: 'ok', text: 'VTU settings & retail profit rules saved securely.' });
      await loadOverview(adminToken);
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveBundle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken || savingBundle) return;
    const wholesale = Number(bundleWholesale);
    const retail = Number(bundleRetail);
    if (!bundleSize.trim() || !wholesale || wholesale <= 0 || !retail || retail < 50) {
      setNotice({
        type: 'err',
        text: 'Enter valid bundle size, wholesale cost, and retail price (>= ₦50).',
      });
      return;
    }
    setSavingBundle(true);
    setNotice(null);
    try {
      const res = await saveAdminDataBundleApi(adminToken, {
        carrier: bundleCarrier,
        size: bundleSize.trim(),
        validity: bundleValidity.trim() || '30 Days',
        wholesalePrice: wholesale,
        retailPrice: retail,
        category: bundleCategory,
        providerPlanCode: bundlePlanCode.trim() || undefined,
        itemCode: bundlePlanCode.trim() || undefined,
        enabled: true,
      });
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to save bundle.' });
        return;
      }
      setBundleSize('');
      setBundleWholesale('');
      setBundleRetail('');
      setBundlePlanCode('');
      setNotice({ type: 'ok', text: 'Custom data bundle saved.' });
      await loadOverview(adminToken);
    } finally {
      setSavingBundle(false);
    }
  };

  const handleToggleBundle = async (bundle: AdminCustomDataBundle) => {
    if (!adminToken) return;
    await saveAdminDataBundleApi(adminToken, { ...bundle, enabled: !bundle.enabled });
    await loadOverview(adminToken);
  };

  const handleDeleteBundle = async (bundleId: string) => {
    if (!adminToken) return;
    await deleteAdminDataBundleApi(adminToken, bundleId);
    await loadOverview(adminToken);
  };

  const handleVerifyOrder = async (reference: string) => {
    if (!adminToken || verifyingRef) return;
    setVerifyingRef(reference);
    try {
      const res = await verifyAdminVtuOrderApi(adminToken, reference);
      if (!res.ok) {
        setNotice({ type: 'err', text: res.data.error || 'Unable to verify order.' });
      } else {
        setNotice({
          type: 'ok',
          text: `Order ${reference} status: ${res.data.order?.status || 'Checked'}`,
        });
      }
      await loadOverview(adminToken);
    } finally {
      setVerifyingRef(null);
    }
  };

  const copyText = (key: string, value: string) => {
    void navigator.clipboard?.writeText(value);
    setCopiedWhich(key);
    window.setTimeout(() => setCopiedWhich(null), 1800);
  };

  const filteredOrders: AdminVtuOrder[] = useMemo(() => {
    const orders = overview?.orders ?? [];
    return orders.filter((o) => {
      if (serviceFilter !== 'all' && o.serviceType !== serviceFilter) return false;
      if (statusFilter !== 'all' && o.status !== statusFilter) return false;
      return true;
    });
  }, [overview?.orders, serviceFilter, statusFilter]);

  const previewProfit = useMemo(() => {
    const w = Number(bundleWholesale);
    const r = Number(bundleRetail);
    if (!w || !r) return null;
    return Number((r - w).toFixed(2));
  }, [bundleWholesale, bundleRetail]);

  const filteredOutboundTransfers = useMemo(() => {
    const list = appOverview?.transfers ?? [];
    if (transferStatusFilter === 'all') return list;
    if (transferStatusFilter === 'pending') {
      return list.filter(
        (t) => t.status === 'Initiated' || t.status === 'Processing' || t.status === 'Pending'
      );
    }
    return list.filter((t) => t.status === transferStatusFilter);
  }, [appOverview?.transfers, transferStatusFilter]);

  const filteredUsers = useMemo(() => {
    const list = [...(appOverview?.users ?? [])];
    const q = customerSearch.trim().toLowerCase();
    const filtered = q
      ? list.filter(
          (u) =>
            u.fullName.toLowerCase().includes(q) ||
            u.email.toLowerCase().includes(q) ||
            u.phone.toLowerCase().includes(q) ||
            u.accountNumber.toLowerCase().includes(q) ||
            u.virtualAccountNumber.toLowerCase().includes(q)
        )
      : list;
    return filtered.sort((a, b) => {
      if (customerSort === 'balance') return b.balance - a.balance;
      if (customerSort === 'name') return a.fullName.localeCompare(b.fullName);
      return (b.transactionRateScore ?? 0) - (a.transactionRateScore ?? 0) || b.balance - a.balance;
    });
  }, [appOverview?.users, customerSearch, customerSort]);

  return (
    <div className="fixed inset-0 z-[70] bg-slate-900/35 flex items-center justify-center p-2 sm:p-6 overflow-y-auto pointer-events-auto">
      <div className="w-full sm:max-w-5xl my-auto bg-white rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden max-h-[94vh]">
        {/* Top Header */}
        <header className="bg-white px-5 py-3.5 border-b border-gray-100 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-xl bg-[#F5EBDD] flex items-center justify-center text-[#9C6230]">
              <ShieldCheck className="w-5 h-5" />
            </span>
            <div>
              <h2 className="text-[16px] font-bold text-[#1A1D23] leading-tight">
                E&amp;M Pay Admin &amp; VTU Operations
              </h2>
              <p className="text-[11.5px] text-gray-500">
                Whole-App Balances, Bank Transfers, Customers &amp; VTU Airtime/Data Profit
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {adminToken && appOverview?.adminEmail && (
              <span className="hidden md:inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F5EBDD] text-[#9C6230] text-[11px] font-semibold">
                <Mail className="w-3 h-3" />
                {appOverview.adminEmail}
              </span>
            )}
            {adminToken && (
              <button
                type="button"
                onClick={() => void loadOverview(adminToken)}
                disabled={loadingOverview}
                aria-label="Refresh admin data"
                className="w-8 h-8 rounded-full bg-[#F4F6F8] hover:bg-gray-200 flex items-center justify-center text-gray-600"
              >
                <RefreshCw className={`w-4 h-4 ${loadingOverview ? 'animate-spin' : ''}`} />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close admin dashboard"
              className="w-8 h-8 rounded-full bg-[#F4F6F8] hover:bg-gray-200 flex items-center justify-center text-gray-600"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Body */}
        {!adminToken ? (
          <div className="flex-1 overflow-y-auto p-6 flex items-center justify-center bg-[#F8FAFC]">
            <form
              onSubmit={handleUnlockOrClaim}
              className="w-full max-w-sm bg-white rounded-3xl p-6 shadow-sm border border-slate-200/80 space-y-4"
            >
              <div className="w-12 h-12 rounded-2xl bg-[#F5EBDD] text-[#9C6230] flex items-center justify-center mx-auto">
                <Lock className="w-6 h-6" />
              </div>

              <div className="text-center">
                <h3 className="text-[17px] font-bold text-[#1A1D23]">
                  {!emailVerifiedStep
                    ? 'Administrator Sign In'
                    : claimed
                    ? 'Unlock Operations Console'
                    : 'Set Administrator Passcode'}
                </h3>
                <p className="text-xs text-gray-500 mt-1">
                  {!emailVerifiedStep
                    ? 'Enter your authorized administrator email to operate the entire E&M Pay app.'
                    : claimed
                    ? 'Enter your admin passcode to manage balances, bank transfers, customers, and VTU.'
                    : 'First-time setup: verify your administrator inbox and create a 6+ character passcode.'}
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-gray-600">
                    Administrator Email or Phone
                  </label>
                  {emailVerifiedStep && (
                    <button
                      type="button"
                      onClick={() => {
                        setEmailVerifiedStep(false);
                        setPasscodeInput('');
                        setConfirmPasscode('');
                        setAuthError('');
                        setAuthNotice('');
                      }}
                      className="text-[11px] font-semibold text-[#9C6230] hover:underline"
                    >
                      Change
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={adminEmailInput}
                  disabled={emailVerifiedStep}
                  onChange={(e) => {
                    setAdminEmailInput(e.target.value);
                    setAuthError('');
                  }}
                  placeholder="e.g. 08124890070 or godswille922@gmail.com"
                  autoFocus={!emailVerifiedStep}
                  className="w-full h-11 px-3.5 rounded-xl bg-[#F4F6F8] text-sm font-medium outline-none focus:ring-2 focus:ring-[#BA7E44] disabled:opacity-75"
                />
              </div>

              {emailVerifiedStep && !claimed && !activeSessionMatches && (
                <div className="p-3 rounded-2xl bg-[#FAF7F2] border border-[#BA7E44]/20 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11.5px] font-semibold text-[#4A3525]">
                      Email Ownership Proof
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleSendSetupOtp()}
                      disabled={sendingSetupOtp}
                      className="px-2.5 py-1 rounded-lg bg-[#BA7E44] text-white text-[11px] font-bold hover:bg-[#9C6230] disabled:opacity-60"
                    >
                      {sendingSetupOtp ? 'Sending...' : setupOtpSent ? 'Resend Code' : 'Send Email Code'}
                    </button>
                  </div>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={setupOtpCode}
                    onChange={(e) => setSetupOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="6-digit email OTP (or click verification link)"
                    className="w-full h-10 px-3 rounded-xl bg-white border border-gray-200 text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                  />
                </div>
              )}

              {emailVerifiedStep && (
                <>
                  <div>
                    <label className="text-xs font-semibold text-gray-600 block mb-1">
                      Admin Passcode
                    </label>
                    <input
                      type="password"
                      value={passcodeInput}
                      onChange={(e) => {
                        setPasscodeInput(e.target.value);
                        setAuthError('');
                      }}
                      placeholder="Enter passcode"
                      autoFocus
                      className="w-full h-11 px-3.5 rounded-xl bg-[#F4F6F8] text-sm font-medium outline-none focus:ring-2 focus:ring-[#BA7E44]"
                    />
                  </div>

                  {!claimed && (
                    <div>
                      <label className="text-xs font-semibold text-gray-600 block mb-1">
                        Confirm Admin Passcode
                      </label>
                      <input
                        type="password"
                        value={confirmPasscode}
                        onChange={(e) => {
                          setConfirmPasscode(e.target.value);
                          setAuthError('');
                        }}
                        placeholder="Re-enter passcode"
                        className="w-full h-11 px-3.5 rounded-xl bg-[#F4F6F8] text-sm font-medium outline-none focus:ring-2 focus:ring-[#BA7E44]"
                      />
                    </div>
                  )}
                </>
              )}

              {authNotice && (
                <p className="text-xs font-medium text-emerald-700 text-center">{authNotice}</p>
              )}

              {authError && (
                <p className="text-xs font-medium text-red-600 text-center">{authError}</p>
              )}

              <button
                type="submit"
                disabled={unlocking || statusLoading}
                className="w-full h-11 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-sm font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {unlocking || statusLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Verifying...
                  </>
                ) : !emailVerifiedStep ? (
                  'Continue with Admin Account'
                ) : claimed ? (
                  'Sign In to Admin Console'
                ) : (
                  'Set Passcode & Open Console'
                )}
              </button>
            </form>
          </div>
        ) : (
          <>
            {/* Navigation Tabs */}
            <div className="bg-white px-4 py-2 border-b border-gray-100 flex items-center gap-1.5 overflow-x-auto shrink-0">
              {(
                [
                  { id: 'app', label: 'App Overview' },
                  { id: 'rewards', label: 'Rewards & Promos' },
                  { id: 'money', label: 'Deposits & Transfers' },
                  { id: 'customers', label: 'Customers' },
                  {
                    id: 'marketplace',
                    label:
                      mktOverview &&
                      mktOverview.summary.pendingVendors + mktOverview.summary.pendingProducts > 0
                        ? `Marketplace (${mktOverview.summary.pendingVendors + mktOverview.summary.pendingProducts})`
                        : 'Marketplace',
                  },
                  { id: 'overview', label: 'VTU: Sales & Orders' },
                  { id: 'provider', label: 'VTU: API & Webhooks' },
                  { id: 'pricing', label: 'VTU: Margins' },
                  { id: 'bundles', label: 'VTU: Bundles' },
                ] as { id: AdminTab; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-1.5 rounded-full text-xs font-semibold whitespace-nowrap transition-colors ${
                    activeTab === tab.id
                      ? 'bg-[#BA7E44] text-white'
                      : 'bg-[#F4F6F8] text-gray-600 hover:text-[#1A1D23]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {notice && (
              <div
                className={`mx-4 mt-3 px-3.5 py-2.5 rounded-xl text-xs font-medium flex items-center justify-between gap-2 shrink-0 ${
                  notice.type === 'ok'
                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                    : 'bg-red-50 text-red-700 border border-red-200'
                }`}
              >
                <span>{notice.text}</span>
                <button type="button" onClick={() => setNotice(null)}>
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-[#F8FAFC]">
              {loadingOverview &&
                (((activeTab === 'app' || activeTab === 'money' || activeTab === 'customers') && !appOverview) ||
                  (activeTab === 'marketplace' && !mktOverview) ||
                  ((activeTab === 'overview' || activeTab === 'provider' || activeTab === 'bundles') && !overview)) && (
                  <div className="bg-white rounded-2xl p-10 border border-slate-200/80 flex flex-col items-center justify-center gap-3 text-center">
                    <Loader2 className="w-7 h-7 animate-spin text-[#BA7E44]" />
                    <div className="text-sm font-bold text-[#1A1D23]">Loading Admin Console...</div>
                    <div className="text-xs text-gray-500">
                      Fetching live balances, transactions, and VTU gateway metrics
                    </div>
                  </div>
                )}

              {!loadingOverview &&
                overviewError &&
                (((activeTab === 'app' || activeTab === 'money' || activeTab === 'customers') && !appOverview) ||
                  (activeTab === 'marketplace' && !mktOverview) ||
                  ((activeTab === 'overview' || activeTab === 'provider' || activeTab === 'bundles') && !overview)) && (
                  <div className="bg-white rounded-2xl p-8 border border-red-200 flex flex-col items-center justify-center gap-3 text-center">
                    <div className="w-12 h-12 rounded-2xl bg-red-50 text-red-600 flex items-center justify-center">
                      <AlertCircle className="w-6 h-6" />
                    </div>
                    <div className="text-sm font-bold text-[#1A1D23]">Unable to Load Admin Data</div>
                    <div className="text-xs text-red-600 max-w-md">{overviewError}</div>
                    <button
                      type="button"
                      onClick={() => void loadOverview(adminToken)}
                      className="mt-1 px-5 h-10 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry Loading
                    </button>
                  </div>
                )}

              {activeTab === 'app' && appOverview && (
                <>
                  {/* Whole App Financial & Gateway KPIs */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="bg-gradient-to-br from-[#BA7E44] to-[#9C6230] text-white rounded-2xl p-3.5">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-white/85">
                        <span>Total Customer Wallets</span>
                        <Wallet className="w-3.5 h-3.5" />
                      </div>
                      <div className="mt-1 text-lg font-extrabold tabular-nums">
                        {formatNaira(appOverview.summary.totalCustomerBalances)}
                      </div>
                      <div className="text-[10.5px] text-white/80 mt-0.5">
                        {appOverview.summary.totalUsers} registered user(s)
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl p-3.5 border border-gray-100">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-gray-500">
                          Flutterwave NGN Balance
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCheckFlwBalance()}
                          disabled={checkingFlwBalance}
                          className="text-[11px] font-bold text-[#9C6230] hover:underline"
                        >
                          {checkingFlwBalance ? 'Checking...' : 'Check Live'}
                        </button>
                      </div>
                      <div className="mt-1 text-lg font-extrabold text-[#1A1D23] tabular-nums">
                        {flwBalance
                          ? formatNaira(flwBalance.availableBalance)
                          : appOverview.gatewayStatus.flwConfigured
                          ? 'Tap Check Live'
                          : 'Key Missing'}
                      </div>
                      {flwBalance && (
                        <div className="text-[10.5px] text-gray-500 mt-0.5 tabular-nums">
                          Ledger: {formatNaira(flwBalance.ledgerBalance)}
                        </div>
                      )}
                    </div>

                    <div className="bg-white rounded-2xl p-3.5 border border-gray-100">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-gray-500">
                        <span>Settled Bank Deposits</span>
                        <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600" />
                      </div>
                      <div className="mt-1 text-lg font-extrabold text-emerald-700 tabular-nums">
                        {formatNaira(appOverview.summary.totalCreditedDeposits)}
                      </div>
                      <div className="text-[10.5px] text-gray-500 mt-0.5">
                        {appOverview.summary.totalPendingDeposits} pending check
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl p-3.5 border border-gray-100">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-gray-500">
                        <span>Bank Payouts Sent</span>
                        <ArrowUpRight className="w-3.5 h-3.5 text-[#9C6230]" />
                      </div>
                      <div className="mt-1 text-lg font-extrabold text-[#1A1D23] tabular-nums">
                        {formatNaira(appOverview.summary.totalOutboundTransfers)}
                      </div>
                      <div className="text-[10.5px] text-gray-500 mt-0.5">
                        {appOverview.summary.pendingOutboundTransfers} processing ·{' '}
                        {appOverview.summary.failedOutboundTransfers ?? 0} failed ·{' '}
                        {appOverview.summary.reversedOutboundTransfers ?? 0} reversed
                      </div>
                    </div>
                  </div>

                  {/* App-Wide Operational Switches */}
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-[#1A1D23] flex items-center gap-1.5">
                        <SlidersHorizontal className="w-4 h-4 text-[#BA7E44]" />
                        App-Wide Banking &amp; Service Switches
                      </h3>
                      <button
                        type="button"
                        onClick={() => void handleSaveAppSettings()}
                        disabled={savingAppSettings}
                        className="px-4 h-8 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold disabled:opacity-60"
                      >
                        {savingAppSettings ? 'Saving...' : 'Save App Controls'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="flex items-center justify-between p-3 rounded-xl bg-[#F7F8FA] cursor-pointer">
                        <div>
                          <div className="text-xs font-bold text-[#1A1D23]">Real Money Deposits</div>
                          <div className="text-[11px] text-gray-500">
                            Allow VA, bank transfer &amp; card funding
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={depositsEnabled}
                          onChange={(e) => setDepositsEnabled(e.target.checked)}
                          className="w-4 h-4 accent-[#BA7E44]"
                        />
                      </label>

                      <label className="flex items-center justify-between p-3 rounded-xl bg-[#F7F8FA] cursor-pointer">
                        <div>
                          <div className="text-xs font-bold text-[#1A1D23]">Other Bank Transfers</div>
                          <div className="text-[11px] text-gray-500">
                            Allow outbound NIP bank payouts
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={bankTransfersEnabled}
                          onChange={(e) => setBankTransfersEnabled(e.target.checked)}
                          className="w-4 h-4 accent-[#BA7E44]"
                        />
                      </label>

                      <label className="flex items-center justify-between p-3 rounded-xl bg-[#F7F8FA] cursor-pointer">
                        <div>
                          <div className="text-xs font-bold text-[#1A1D23]">E&amp;M Wallet Transfers</div>
                          <div className="text-[11px] text-gray-500">
                            Allow instant P2P wallet transfers
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={emPayTransfersEnabled}
                          onChange={(e) => setEmPayTransfersEnabled(e.target.checked)}
                          className="w-4 h-4 accent-[#BA7E44]"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Monthly CBN Stamp Duty Deduction Console */}
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-[#1A1D23] flex items-center gap-1.5">
                          <Wallet className="w-4 h-4 text-[#BA7E44]" />
                          Monthly CBN Stamp Duty Deduction
                        </h3>
                        <p className="text-[11px] text-gray-500 mt-0.5">
                          Deduct monthly CBN electronic stamp duty across eligible customer wallets and reflect immediately in user transactions.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRunStampDuty()}
                        disabled={runningStampDuty || !stampDutyEnabled}
                        className="px-4 h-8 rounded-full bg-[#1A1D23] hover:bg-black text-white text-xs font-bold disabled:opacity-50 inline-flex items-center gap-1.5"
                      >
                        {runningStampDuty ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Deducting...
                          </>
                        ) : (
                          'Run Monthly Stamp Duty Now'
                        )}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <label className="flex items-center justify-between p-3 rounded-xl bg-[#F7F8FA] cursor-pointer">
                        <div>
                          <div className="text-xs font-bold text-[#1A1D23]">Stamp Duty Active</div>
                          <div className="text-[11px] text-gray-500">Enable monthly levy</div>
                        </div>
                        <input
                          type="checkbox"
                          checked={stampDutyEnabled}
                          onChange={(e) => setStampDutyEnabled(e.target.checked)}
                          className="w-4 h-4 accent-[#BA7E44]"
                        />
                      </label>

                      <label className="flex items-center justify-between p-3 rounded-xl bg-[#F7F8FA] cursor-pointer">
                        <div>
                          <div className="text-xs font-bold text-[#1A1D23]">Auto-Run Monthly</div>
                          <div className="text-[11px] text-gray-500">Automatic 1st-of-month</div>
                        </div>
                        <input
                          type="checkbox"
                          checked={stampDutyAutoMonthly}
                          onChange={(e) => setStampDutyAutoMonthly(e.target.checked)}
                          className="w-4 h-4 accent-[#BA7E44]"
                        />
                      </label>

                      <div className="p-2.5 rounded-xl bg-[#F7F8FA]">
                        <label className="block text-[10.5px] font-semibold text-gray-600 mb-1">
                          Stamp Duty Fee (₦)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={stampDutyAmount}
                          onChange={(e) => setStampDutyAmount(Number(e.target.value) || 0)}
                          className="w-full h-8 px-2.5 rounded-lg bg-white border border-gray-200 text-xs font-bold font-mono-tabular outline-none focus:border-[#BA7E44]"
                        />
                      </div>

                      <div className="p-2.5 rounded-xl bg-[#F7F8FA]">
                        <label className="block text-[10.5px] font-semibold text-gray-600 mb-1">
                          Min Wallet Balance (₦)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={stampDutyMinBalance}
                          onChange={(e) => setStampDutyMinBalance(Number(e.target.value) || 0)}
                          className="w-full h-8 px-2.5 rounded-lg bg-white border border-gray-200 text-xs font-bold font-mono-tabular outline-none focus:border-[#BA7E44]"
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11.5px] text-gray-600 bg-[#FAF7F2] rounded-xl px-3 py-2 border border-[#BA7E44]/15">
                      <div className="flex flex-wrap items-center gap-4">
                        <span>
                          Last Run Month:{' '}
                          <strong className="text-[#1A1D23] font-mono-tabular">
                            {stampDutyMeta?.lastRunMonth || 'Not run yet'}
                          </strong>
                        </span>
                        <span>
                          Last Run Accounts:{' '}
                          <strong className="text-[#1A1D23] tabular-nums">
                            {stampDutyMeta?.lastRunCount ?? 0}
                          </strong>
                        </span>
                        <span>
                          Total Collected:{' '}
                          <strong className="text-[#9C6230] font-mono-tabular">
                            {formatNaira(stampDutyMeta?.totalCollected ?? 0)}
                          </strong>
                        </span>
                      </div>

                      <label className="flex items-center gap-1.5 text-[11px] font-semibold text-[#9C6230] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={forceStampDutyRerun}
                          onChange={(e) => setForceStampDutyRerun(e.target.checked)}
                          className="w-3.5 h-3.5 accent-[#BA7E44]"
                        />
                        Force re-run for current month
                      </label>
                    </div>
                  </div>

                  {/* Gateway & VTU Summary Card */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-2">
                      <h3 className="text-sm font-bold text-[#1A1D23] flex items-center gap-1.5">
                        <Activity className="w-4 h-4 text-[#BA7E44]" />
                        Payment &amp; VTU Gateway Health
                      </h3>
                      <div className="space-y-1.5 text-xs">
                        <div className="flex items-center justify-between py-1 border-b border-gray-50">
                          <span className="text-gray-600">Flutterwave Bank Collection &amp; Payouts</span>
                          <span className={`font-bold ${appOverview.gatewayStatus.flwConfigured ? 'text-emerald-700' : 'text-red-600'}`}>
                            {appOverview.gatewayStatus.flwConfigured ? 'Live Key Active' : 'Missing FLW_SECRET_KEY'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-1 border-b border-gray-50">
                          <span className="text-gray-600">Flutterwave Webhook Verification</span>
                          <span className={`font-bold ${appOverview.gatewayStatus.flwWebhookHashConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
                            {appOverview.gatewayStatus.flwWebhookHashConfigured ? 'Signature Hash Set' : 'Hash Optional / Polling Active'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-1 border-b border-gray-50">
                          <span className="text-gray-600">VTU Airtime &amp; Data ({appOverview.gatewayStatus.vtuProvider.toUpperCase()})</span>
                          <span className={`font-bold ${appOverview.gatewayStatus.vtuConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
                            {appOverview.gatewayStatus.vtuConfigured ? 'Connected' : 'Needs API Key'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-1 border-b border-gray-50">
                          <span className="text-gray-600">Gemini AI Smart Assistant</span>
                          <span className={`font-bold ${appOverview.gatewayStatus.geminiConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
                            {appOverview.gatewayStatus.geminiConfigured ? 'Active' : 'Missing GEMINI_API_KEY'}
                          </span>
                        </div>
                        <div className="flex items-center justify-between py-1">
                          <span className="text-gray-600">Customer Service Email</span>
                          <span className="font-bold text-[#9C6230]">
                            {appOverview.gatewayStatus.supportEmail || 'support@fastdlexpress.com'}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="bg-[#FAF7F2] rounded-2xl p-4 border border-[#BA7E44]/20 space-y-2">
                      <h3 className="text-sm font-bold text-[#9C6230] flex items-center gap-1.5">
                        <Info className="w-4 h-4" />
                        About the VTU Tabs
                      </h3>
                      <p className="text-xs text-[#4A3525] leading-relaxed">
                        <strong>VTU</strong> stands for <strong>Virtual Top-Up</strong> — the Airtime &amp; Data reselling side of your app. Use the <strong>VTU</strong> tabs above to inspect VTUgate balances, adjust your profit margin on MTN/Airtel/Glo/9mobile, and manage data bundles.
                      </p>
                      <button
                        type="button"
                        onClick={() => setActiveTab('overview')}
                        className="text-xs font-bold text-[#9C6230] hover:underline"
                      >
                        Open VTU Sales &amp; Profit →
                      </button>
                    </div>
                  </div>

                  {/* Flutterwave Live Bank Payout Readiness Diagnostics */}
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-[#1A1D23] flex items-center gap-1.5">
                          <Building2 className="w-4 h-4 text-[#BA7E44]" />
                          Flutterwave Live Bank Payout Readiness
                        </h3>
                        <p className="text-[11px] text-gray-500 mt-0.5">
                          Verify Available NGN Payout Balance, Transfers API access, and server outbound IP for Live Mode transfers.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleCheckFlwBalance()}
                        disabled={checkingFlwBalance}
                        className="px-3.5 h-8 rounded-full bg-[#F5EBDD] hover:bg-[#EBDDC9] text-[#9C6230] text-xs font-bold disabled:opacity-60 inline-flex items-center gap-1.5"
                      >
                        {checkingFlwBalance ? (
                          <>
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Checking...
                          </>
                        ) : (
                          'Run Payout Check'
                        )}
                      </button>
                    </div>

                    {flwBalance ? (
                      <div className="space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                          <div className="p-3 rounded-xl bg-[#F7F8FA]">
                            <div className="text-[10.5px] text-gray-500 font-medium">Available Payout Balance</div>
                            <div className="text-sm font-extrabold text-[#1A1D23] tabular-nums mt-0.5">
                              {formatNaira(flwBalance.availableBalance)}
                            </div>
                          </div>
                          <div className="p-3 rounded-xl bg-[#F7F8FA]">
                            <div className="text-[10.5px] text-gray-500 font-medium">Ledger Balance (Unsettled)</div>
                            <div className="text-sm font-extrabold text-[#1A1D23] tabular-nums mt-0.5">
                              {formatNaira(flwBalance.ledgerBalance)}
                            </div>
                          </div>
                          <div className="p-3 rounded-xl bg-[#F7F8FA]">
                            <div className="text-[10.5px] text-gray-500 font-medium">Transfers API Status</div>
                            <div
                              className={`text-xs font-bold mt-1 ${
                                flwBalance.transfersApiOk ? 'text-emerald-700' : 'text-red-600'
                              }`}
                            >
                              {flwBalance.transfersApiOk ? 'Ready' : flwBalance.transfersApiMessage || 'Blocked'}
                            </div>
                          </div>
                          <div className="p-3 rounded-xl bg-[#F7F8FA]">
                            <div className="text-[10.5px] text-gray-500 font-medium">Server Outbound IP</div>
                            <div className="flex items-center justify-between gap-1 mt-1">
                              <span className="text-xs font-mono-tabular font-bold text-[#1A1D23] truncate">
                                {flwBalance.outboundIp || 'Unavailable'}
                              </span>
                              {flwBalance.outboundIp && (
                                <button
                                  type="button"
                                  onClick={() => copyText('flw_ip', flwBalance.outboundIp!)}
                                  className="text-[10.5px] font-bold text-[#9C6230] hover:underline shrink-0 inline-flex items-center gap-0.5"
                                >
                                  {copiedWhich === 'flw_ip' ? (
                                    <>
                                      <Check className="w-3 h-3" /> Copied
                                    </>
                                  ) : (
                                    <>
                                      <Copy className="w-3 h-3" /> Copy
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                        </div>

                        {flwBalance.issues && flwBalance.issues.length > 0 && (
                          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1.5">
                            <div className="text-xs font-bold text-amber-900">Action Needed on Flutterwave Live Dashboard:</div>
                            <ul className="list-disc pl-4 space-y-1 text-[11.5px] text-amber-900">
                              {flwBalance.issues.map((issue, idx) => (
                                <li key={idx}>{issue}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-[11.5px] text-gray-600 bg-[#F7F8FA] rounded-xl p-3">
                        Click <strong>Run Payout Check</strong> above to inspect your live Flutterwave Available vs. Ledger NGN balance, server outbound IP for whitelisting, and Transfers API permission.
                      </div>
                    )}
                  </div>
                </>
              )}

              {activeTab === 'rewards' && (
                <div className="space-y-4">
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-[#F5EBDD] text-[#BA7E44] flex items-center justify-center shrink-0">
                          <Gift className="w-5 h-5" />
                        </div>
                        <div>
                          <div className="text-sm font-bold text-[#1A1D23]">
                            Rewards &amp; Promo Banner Control
                          </div>
                          <div className="text-[11.5px] text-gray-500">
                            Operate live Rewards page banners, hot voucher amounts, and daily bonus cashback rates
                          </div>
                        </div>
                      </div>
                      <label className="flex items-center gap-2 text-xs font-semibold text-[#1A1D23] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={promoSettings.bannerVisible}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              bannerVisible: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-[#BA7E44]"
                        />
                        <span>Show Banner</span>
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          setPromoSettings((prev) => ({ ...prev, activePromo: 'invite' }))
                        }
                        className={`p-3.5 rounded-xl border text-left transition-all ${
                          promoSettings.activePromo === 'invite'
                            ? 'border-[#BA7E44] bg-[#FAF5EE] ring-2 ring-[#BA7E44]/20'
                            : 'border-gray-200 bg-white hover:bg-gray-50'
                        }`}
                      >
                        <div className="text-xs font-bold text-[#1A1D23]">
                          Invite Friends (₦7,200 Cash)
                        </div>
                        <div className="text-[11px] text-gray-500 mt-0.5">
                          Get your friends in and win up to ₦7,200 CASH!
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setPromoSettings((prev) => ({ ...prev, activePromo: 'xmas' }))
                        }
                        className={`p-3.5 rounded-xl border text-left transition-all ${
                          promoSettings.activePromo === 'xmas'
                            ? 'border-[#BA7E44] bg-[#FAF5EE] ring-2 ring-[#BA7E44]/20'
                            : 'border-gray-200 bg-white hover:bg-gray-50'
                        }`}
                      >
                        <div className="text-xs font-bold text-[#1A1D23]">
                          Holiday Gift (₦5,000 Xmas Bonus)
                        </div>
                        <div className="text-[11px] text-gray-500 mt-0.5">
                          ₦5,000 Xmas Bonus Is Here — Unwrap Gift Pack
                        </div>
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          Invite Promo Subtext
                        </label>
                        <input
                          type="text"
                          value={promoSettings.inviteSubtext}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              inviteSubtext: e.target.value,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          Invite Promo Headline
                        </label>
                        <input
                          type="text"
                          value={promoSettings.inviteHeadline}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              inviteHeadline: e.target.value,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-bold outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          Invite Button Text
                        </label>
                        <input
                          type="text"
                          value={promoSettings.inviteButtonText}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              inviteButtonText: e.target.value,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          Invite Bonus Amount (₦)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={promoSettings.inviteBonusAmount}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              inviteBonusAmount: Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          Per-Referral Payout (₦)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={promoSettings.perReferralBonus ?? 1200}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              perReferralBonus: Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          Friend Welcome Bonus (₦)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={promoSettings.refereeWelcomeBonus ?? 500}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              refereeWelcomeBonus: Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          Xmas Promo Headline
                        </label>
                        <input
                          type="text"
                          value={promoSettings.xmasHeadline}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              xmasHeadline: e.target.value,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-bold outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          Xmas Promo Subtext
                        </label>
                        <input
                          type="text"
                          value={promoSettings.xmasSubtext}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              xmasSubtext: e.target.value,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          Xmas Button Text
                        </label>
                        <input
                          type="text"
                          value={promoSettings.xmasButtonText}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              xmasButtonText: e.target.value,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          Xmas Bonus Amount (₦)
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={promoSettings.xmasBonusAmount}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              xmasBonusAmount: Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                    </div>

                    {/* All 4 Hot Vouchers Control */}
                    <div className="pt-2 border-t border-gray-100">
                      <div className="text-xs font-bold text-[#1A1D23] mb-2">
                        Hot Voucher Values (₦)
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                        <div>
                          <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                            Airtime (₦)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={promoSettings.hotVoucherAmount}
                            onChange={(e) =>
                              setPromoSettings((prev) => ({
                                ...prev,
                                hotVoucherAmount: Number(e.target.value) || 0,
                              }))
                            }
                            className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                            Data (₦)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={promoSettings.dataVoucherAmount ?? 50}
                            onChange={(e) =>
                              setPromoSettings((prev) => ({
                                ...prev,
                                dataVoucherAmount: Number(e.target.value) || 0,
                              }))
                            }
                            className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                            Betting (₦)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={promoSettings.bettingVoucherAmount ?? 100}
                            onChange={(e) =>
                              setPromoSettings((prev) => ({
                                ...prev,
                                bettingVoucherAmount: Number(e.target.value) || 0,
                              }))
                            }
                            className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                            Savings (₦)
                          </label>
                          <input
                            type="number"
                            min={0}
                            value={promoSettings.savingsVoucherAmount ?? 500}
                            onChange={(e) =>
                              setPromoSettings((prev) => ({
                                ...prev,
                                savingsVoucherAmount: Number(e.target.value) || 0,
                              }))
                            }
                            className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Daily Bonus Cashback Rates */}
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-1">
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          Glo (%)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={promoSettings.gloCashbackPercent}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              gloCashbackPercent: Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          9mobile (%)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={promoSettings.nineMobileCashbackPercent}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              nineMobileCashbackPercent: Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          MTN/Airtel (%)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={promoSettings.mtnAirtelCashbackPercent}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              mtnAirtelCashbackPercent: Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          Data (%)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={promoSettings.dataCashbackPercent ?? 5}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              dataCashbackPercent: Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-600 mb-1">
                          TV &amp; Power (%)
                        </label>
                        <input
                          type="number"
                          step="0.5"
                          min={0}
                          value={promoSettings.tvCashbackPercent ?? 3}
                          onChange={(e) =>
                            setPromoSettings((prev) => ({
                              ...prev,
                              tvCashbackPercent: Number(e.target.value) || 0,
                            }))
                          }
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={savingPromo}
                      onClick={() => void handleSavePromoSettings()}
                      className="w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
                    >
                      {savingPromo ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Saving Promo Configuration...
                        </>
                      ) : (
                        'Save All Promo Banners & Rates'
                      )}
                    </button>
                  </div>

                  {/* Offer Cards Studio */}
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-[#1A1D23]">
                          Special Offer Cards Studio ({(promoSettings.promoOffers ?? []).length})
                        </h3>
                        <p className="text-[11.5px] text-gray-500">
                          Create and edit promotional offer cards displayed on the Rewards screen.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={savingPromo}
                        onClick={() => void handleSavePromoSettings()}
                        className="px-3.5 h-8 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold disabled:opacity-60"
                      >
                        {savingPromo ? 'Saving...' : 'Publish Cards'}
                      </button>
                    </div>

                    {/* Existing Offer Cards */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {(promoSettings.promoOffers ?? []).map((offer) => (
                        <div
                          key={offer.id}
                          className={`rounded-2xl p-3.5 border space-y-2.5 ${
                            offer.enabled
                              ? 'bg-[#FAF7F2] border-[#BA7E44]/25'
                              : 'bg-gray-50 border-gray-200 opacity-75'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="px-2 py-0.5 rounded-full bg-white text-[#9C6230] text-[10px] font-extrabold border border-[#BA7E44]/20">
                                {offer.badge || 'OFFER'}
                              </span>
                              <span className="text-xs font-bold text-[#1A1D23] truncate">
                                {offer.rewardText}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={offer.enabled}
                                  onChange={(e) =>
                                    setPromoSettings((prev) => ({
                                      ...prev,
                                      promoOffers: (prev.promoOffers ?? []).map((o) =>
                                        o.id === offer.id ? { ...o, enabled: e.target.checked } : o
                                      ),
                                    }))
                                  }
                                  className="w-3.5 h-3.5 accent-[#BA7E44]"
                                />
                                Live
                              </label>
                              <button
                                type="button"
                                onClick={() =>
                                  setPromoSettings((prev) => ({
                                    ...prev,
                                    promoOffers: (prev.promoOffers ?? []).filter(
                                      (o) => o.id !== offer.id
                                    ),
                                  }))
                                }
                                className="p-1 rounded-lg hover:bg-red-50 text-red-500"
                                aria-label="Delete offer card"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            <input
                              type="text"
                              value={offer.title}
                              onChange={(e) =>
                                setPromoSettings((prev) => ({
                                  ...prev,
                                  promoOffers: (prev.promoOffers ?? []).map((o) =>
                                    o.id === offer.id ? { ...o, title: e.target.value } : o
                                  ),
                                }))
                              }
                              placeholder="Card title"
                              className="col-span-2 h-9 px-2.5 rounded-lg bg-white border border-gray-200 text-xs font-bold outline-none focus:ring-2 focus:ring-[#BA7E44]"
                            />
                            <input
                              type="text"
                              value={offer.subtitle}
                              onChange={(e) =>
                                setPromoSettings((prev) => ({
                                  ...prev,
                                  promoOffers: (prev.promoOffers ?? []).map((o) =>
                                    o.id === offer.id ? { ...o, subtitle: e.target.value } : o
                                  ),
                                }))
                              }
                              placeholder="Card description"
                              className="col-span-2 h-9 px-2.5 rounded-lg bg-white border border-gray-200 text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                            />
                            <input
                              type="text"
                              value={offer.rewardText}
                              onChange={(e) =>
                                setPromoSettings((prev) => ({
                                  ...prev,
                                  promoOffers: (prev.promoOffers ?? []).map((o) =>
                                    o.id === offer.id ? { ...o, rewardText: e.target.value } : o
                                  ),
                                }))
                              }
                              placeholder="Reward e.g. ₦5,000"
                              className="h-9 px-2.5 rounded-lg bg-white border border-gray-200 text-xs font-semibold outline-none"
                            />
                            <input
                              type="text"
                              value={offer.buttonText}
                              onChange={(e) =>
                                setPromoSettings((prev) => ({
                                  ...prev,
                                  promoOffers: (prev.promoOffers ?? []).map((o) =>
                                    o.id === offer.id ? { ...o, buttonText: e.target.value } : o
                                  ),
                                }))
                              }
                              placeholder="Button label"
                              className="h-9 px-2.5 rounded-lg bg-white border border-gray-200 text-xs outline-none"
                            />
                            <select
                              value={offer.cardTheme}
                              onChange={(e) =>
                                setPromoSettings((prev) => ({
                                  ...prev,
                                  promoOffers: (prev.promoOffers ?? []).map((o) =>
                                    o.id === offer.id
                                      ? {
                                          ...o,
                                          cardTheme: e.target.value as PromoOfferCard['cardTheme'],
                                        }
                                      : o
                                  ),
                                }))
                              }
                              className="h-9 px-2 rounded-lg bg-white border border-gray-200 text-xs outline-none"
                            >
                              <option value="gold">Gold Theme</option>
                              <option value="emerald">Emerald Theme</option>
                              <option value="crimson">Ruby/Coral Theme</option>
                              <option value="ocean">Ocean Blue Theme</option>
                              <option value="royal">Royal Plum Theme</option>
                            </select>
                            <select
                              value={offer.targetAction}
                              onChange={(e) =>
                                setPromoSettings((prev) => ({
                                  ...prev,
                                  promoOffers: (prev.promoOffers ?? []).map((o) =>
                                    o.id === offer.id
                                      ? {
                                          ...o,
                                          targetAction: e.target
                                            .value as PromoOfferCard['targetAction'],
                                        }
                                      : o
                                  ),
                                }))
                              }
                              className="h-9 px-2 rounded-lg bg-white border border-gray-200 text-xs outline-none"
                            >
                              <option value="invitation">Open Invite Share</option>
                              <option value="airtime">Open Airtime</option>
                              <option value="data">Open Data Plans</option>
                              <option value="betting">Open Betting</option>
                              <option value="tv">Open TV &amp; Power</option>
                              <option value="wealth">Open Wealth Savings</option>
                              <option value="add-money">Open Add Money</option>
                            </select>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Add New Offer Card Form */}
                    <div className="rounded-2xl bg-[#F4F6F8] p-3.5 space-y-2.5">
                      <div className="text-xs font-bold text-[#1A1D23] flex items-center gap-1.5">
                        <Plus className="w-4 h-4 text-[#BA7E44]" />
                        Add New Offer Card
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={newOfferBadge}
                          onChange={(e) => setNewOfferBadge(e.target.value)}
                          placeholder="Badge (e.g. HOT)"
                          className="h-9 px-3 rounded-xl bg-white text-xs outline-none"
                        />
                        <input
                          type="text"
                          value={newOfferTitle}
                          onChange={(e) => setNewOfferTitle(e.target.value)}
                          placeholder="Offer Title (e.g. Weekend Data Promo)"
                          className="sm:col-span-2 h-9 px-3 rounded-xl bg-white text-xs font-semibold outline-none"
                        />
                        <input
                          type="text"
                          value={newOfferSubtitle}
                          onChange={(e) => setNewOfferSubtitle(e.target.value)}
                          placeholder="Short description..."
                          className="sm:col-span-2 h-9 px-3 rounded-xl bg-white text-xs outline-none"
                        />
                        <input
                          type="text"
                          value={newOfferReward}
                          onChange={(e) => setNewOfferReward(e.target.value)}
                          placeholder="Reward (e.g. ₦1,500)"
                          className="h-9 px-3 rounded-xl bg-white text-xs outline-none"
                        />
                        <input
                          type="text"
                          value={newOfferButton}
                          onChange={(e) => setNewOfferButton(e.target.value)}
                          placeholder="Button Text"
                          className="h-9 px-3 rounded-xl bg-white text-xs outline-none"
                        />
                        <select
                          value={newOfferTheme}
                          onChange={(e) =>
                            setNewOfferTheme(e.target.value as PromoOfferCard['cardTheme'])
                          }
                          className="h-9 px-2.5 rounded-xl bg-white text-xs outline-none"
                        >
                          <option value="gold">Gold Card</option>
                          <option value="emerald">Emerald Card</option>
                          <option value="crimson">Coral/Red Card</option>
                          <option value="ocean">Sky Blue Card</option>
                          <option value="royal">Royal Purple Card</option>
                        </select>
                        <select
                          value={newOfferAction}
                          onChange={(e) =>
                            setNewOfferAction(e.target.value as PromoOfferCard['targetAction'])
                          }
                          className="h-9 px-2.5 rounded-xl bg-white text-xs outline-none"
                        >
                          <option value="airtime">Action: Airtime</option>
                          <option value="data">Action: Data Plans</option>
                          <option value="invitation">Action: Referral</option>
                          <option value="wealth">Action: Savings</option>
                          <option value="add-money">Action: Add Money</option>
                          <option value="betting">Action: Betting</option>
                          <option value="tv">Action: TV &amp; Power</option>
                        </select>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (!newOfferTitle.trim()) {
                            setNotice({ type: 'err', text: 'Enter a title for the new offer card.' });
                            return;
                          }
                          const created: PromoOfferCard = {
                            id: `offer_${Date.now()}`,
                            badge: newOfferBadge.trim() || 'OFFER',
                            title: newOfferTitle.trim(),
                            subtitle: newOfferSubtitle.trim() || 'Exclusive FastDL Bank customer offer.',
                            rewardText: newOfferReward.trim() || 'Bonus',
                            buttonText: newOfferButton.trim() || 'Claim',
                            cardTheme: newOfferTheme,
                            targetAction: newOfferAction,
                            enabled: true,
                          };
                          setPromoSettings((prev) => ({
                            ...prev,
                            promoOffers: [...(prev.promoOffers ?? []), created],
                          }));
                          setNewOfferTitle('');
                          setNewOfferSubtitle('');
                          setNewOfferReward('');
                          setNotice({
                            type: 'ok',
                            text: 'Offer card added. Click "Publish Cards" to save live!',
                          });
                        }}
                        className="h-9 px-4 rounded-xl bg-[#1A1D23] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Offer Card to List
                      </button>
                    </div>
                  </div>

                  {/* Homepage Promotional Banners Control */}
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-[#1A1D23] flex items-center gap-1.5">
                          <Sparkles className="w-4 h-4 text-[#BA7E44]" />
                          Homepage Promotional Banners ({(promoSettings.homeBanners ?? []).length})
                        </h3>
                        <p className="text-[11.5px] text-gray-500">
                          Edit promotional banners displayed on the Homepage Dashboard. Choose whether to make them visible to all users or specific customer phone numbers.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={savingPromo}
                        onClick={() => void handleSavePromoSettings()}
                        className="px-3.5 h-8 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold disabled:opacity-60"
                      >
                        {savingPromo ? 'Saving...' : 'Save Homepage Banners'}
                      </button>
                    </div>

                    {/* Existing Home Banners */}
                    <div className="space-y-3">
                      {(promoSettings.homeBanners ?? []).map((banner) => (
                        <div
                          key={banner.id}
                          className={`rounded-2xl p-3.5 border space-y-3 ${
                            banner.enabled
                              ? 'bg-[#FAF7F2] border-[#BA7E44]/25'
                              : 'bg-gray-50 border-gray-200 opacity-75'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="px-2 py-0.5 rounded-full bg-white text-[#9C6230] text-[10px] font-extrabold border border-[#BA7E44]/20">
                                {banner.badge || 'PROMO'}
                              </span>
                              <span className="text-xs font-bold text-[#1A1D23] truncate">
                                {banner.title}
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={banner.enabled}
                                  onChange={(e) =>
                                    setPromoSettings((prev) => ({
                                      ...prev,
                                      homeBanners: (prev.homeBanners ?? []).map((b) =>
                                        b.id === banner.id ? { ...b, enabled: e.target.checked } : b
                                      ),
                                    }))
                                  }
                                  className="w-3.5 h-3.5 accent-[#BA7E44]"
                                />
                                Live
                              </label>
                              <button
                                type="button"
                                onClick={() =>
                                  setPromoSettings((prev) => ({
                                    ...prev,
                                    homeBanners: (prev.homeBanners ?? []).filter(
                                      (b) => b.id !== banner.id
                                    ),
                                  }))
                                }
                                className="p-1 rounded-lg hover:bg-red-50 text-red-500"
                                aria-label="Delete homepage banner"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                            <input
                              type="text"
                              value={banner.title}
                              onChange={(e) =>
                                setPromoSettings((prev) => ({
                                  ...prev,
                                  homeBanners: (prev.homeBanners ?? []).map((b) =>
                                    b.id === banner.id ? { ...b, title: e.target.value } : b
                                  ),
                                }))
                              }
                              placeholder="Banner Headline"
                              className="h-9 px-2.5 rounded-lg bg-white border border-gray-200 font-bold outline-none focus:ring-2 focus:ring-[#BA7E44]"
                            />
                            <input
                              type="text"
                              value={banner.badge}
                              onChange={(e) =>
                                setPromoSettings((prev) => ({
                                  ...prev,
                                  homeBanners: (prev.homeBanners ?? []).map((b) =>
                                    b.id === banner.id ? { ...b, badge: e.target.value } : b
                                  ),
                                }))
                              }
                              placeholder="Badge (e.g. HOT DEAL, SPECIAL)"
                              className="h-9 px-2.5 rounded-lg bg-white border border-gray-200 uppercase font-semibold outline-none"
                            />
                            <input
                              type="text"
                              value={banner.desc}
                              onChange={(e) =>
                                setPromoSettings((prev) => ({
                                  ...prev,
                                  homeBanners: (prev.homeBanners ?? []).map((b) =>
                                    b.id === banner.id ? { ...b, desc: e.target.value } : b
                                  ),
                                }))
                              }
                              placeholder="Description copy"
                              className="sm:col-span-2 h-9 px-2.5 rounded-lg bg-white border border-gray-200 outline-none"
                            />
                            <input
                              type="text"
                              value={banner.actionLabel}
                              onChange={(e) =>
                                setPromoSettings((prev) => ({
                                  ...prev,
                                  homeBanners: (prev.homeBanners ?? []).map((b) =>
                                    b.id === banner.id ? { ...b, actionLabel: e.target.value } : b
                                  ),
                                }))
                              }
                              placeholder="Action Button Label"
                              className="h-9 px-2.5 rounded-lg bg-white border border-gray-200 font-semibold outline-none"
                            />
                            <select
                              value={banner.actionModal}
                              onChange={(e) =>
                                setPromoSettings((prev) => ({
                                  ...prev,
                                  homeBanners: (prev.homeBanners ?? []).map((b) =>
                                    b.id === banner.id
                                      ? {
                                          ...b,
                                          actionModal: e.target.value as HomeBannerItem['actionModal'],
                                        }
                                      : b
                                  ),
                                }))
                              }
                              className="h-9 px-2.5 rounded-lg bg-white border border-gray-200 outline-none"
                            >
                              <option value="bills_airtime">Action: Airtime Recharge</option>
                              <option value="bills_data">Action: Data Bundles</option>
                              <option value="transfer_bank">Action: To Other Bank</option>
                              <option value="transfer_opay">Action: FastDL Pay Transfer</option>
                              <option value="marketplace">Action: Verified Marketplace</option>
                              <option value="add_money">Action: Add Money / Deposit</option>
                              <option value="invitation">Action: Refer Friends</option>
                            </select>
                          </div>

                          {/* Visibility Controls */}
                          <div className="pt-2 border-t border-gray-100 flex flex-wrap items-center gap-2.5 text-xs">
                            <span className="font-semibold text-gray-500">Target Audience:</span>
                            <label className="flex items-center gap-1.5 cursor-pointer font-medium text-gray-700">
                              <input
                                type="radio"
                                name={`h_aud_${banner.id}`}
                                checked={banner.visibleToAll !== false}
                                onChange={() =>
                                  setPromoSettings((prev) => ({
                                    ...prev,
                                    homeBanners: (prev.homeBanners ?? []).map((b) =>
                                      b.id === banner.id ? { ...b, visibleToAll: true } : b
                                    ),
                                  }))
                                }
                                className="accent-[#BA7E44]"
                              />
                              <span>All Users</span>
                            </label>
                            <label className="flex items-center gap-1.5 cursor-pointer font-medium text-gray-700">
                              <input
                                type="radio"
                                name={`h_aud_${banner.id}`}
                                checked={banner.visibleToAll === false}
                                onChange={() =>
                                  setPromoSettings((prev) => ({
                                    ...prev,
                                    homeBanners: (prev.homeBanners ?? []).map((b) =>
                                      b.id === banner.id ? { ...b, visibleToAll: false } : b
                                    ),
                                  }))
                                }
                                className="accent-[#BA7E44]"
                              />
                              <span>Selected Users Only</span>
                            </label>
                            {banner.visibleToAll === false && (
                              <input
                                type="text"
                                value={banner.targetPhones || ''}
                                onChange={(e) =>
                                  setPromoSettings((prev) => ({
                                    ...prev,
                                    homeBanners: (prev.homeBanners ?? []).map((b) =>
                                      b.id === banner.id ? { ...b, targetPhones: e.target.value } : b
                                    ),
                                  }))
                                }
                                placeholder="Target Phones (comma-separated, e.g. 08124890070)"
                                className="flex-1 min-w-[200px] h-8 px-2.5 rounded-lg bg-white border border-gray-200 text-xs font-mono-tabular"
                              />
                            )}
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Add New Home Banner Form */}
                    <div className="rounded-2xl bg-[#F4F6F8] p-3.5 space-y-2.5">
                      <div className="text-xs font-bold text-[#1A1D23] flex items-center gap-1.5">
                        <Plus className="w-4 h-4 text-[#BA7E44]" />
                        Create New Homepage Promotional Banner
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <input
                          type="text"
                          value={newBannerTitle}
                          onChange={(e) => setNewBannerTitle(e.target.value)}
                          placeholder="Banner Title (e.g. Zero Transfer Fees This Weekend)"
                          className="h-9 px-2.5 rounded-lg bg-white border border-gray-200 font-bold outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                        <input
                          type="text"
                          value={newBannerBadge}
                          onChange={(e) => setNewBannerBadge(e.target.value)}
                          placeholder="Badge (e.g. FLASH DEAL)"
                          className="h-9 px-2.5 rounded-lg bg-white border border-gray-200 uppercase font-semibold outline-none"
                        />
                        <input
                          type="text"
                          value={newBannerDesc}
                          onChange={(e) => setNewBannerDesc(e.target.value)}
                          placeholder="Description copy"
                          className="sm:col-span-2 h-9 px-2.5 rounded-lg bg-white border border-gray-200 outline-none"
                        />
                        <input
                          type="text"
                          value={newBannerActionLabel}
                          onChange={(e) => setNewBannerActionLabel(e.target.value)}
                          placeholder="Button Label (e.g. Transfer Now)"
                          className="h-9 px-2.5 rounded-lg bg-white border border-gray-200 font-semibold outline-none"
                        />
                        <select
                          value={newBannerActionModal}
                          onChange={(e) =>
                            setNewBannerActionModal(e.target.value as HomeBannerItem['actionModal'])
                          }
                          className="h-9 px-2.5 rounded-lg bg-white border border-gray-200 outline-none"
                        >
                          <option value="bills_airtime">Action: Airtime Recharge</option>
                          <option value="bills_data">Action: Data Bundles</option>
                          <option value="transfer_bank">Action: To Other Bank</option>
                          <option value="transfer_opay">Action: FastDL Pay Transfer</option>
                          <option value="marketplace">Action: Verified Marketplace</option>
                          <option value="add_money">Action: Add Money / Deposit</option>
                          <option value="invitation">Action: Refer Friends</option>
                        </select>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 text-xs pt-1">
                        <span className="font-semibold text-gray-600">Audience:</span>
                        <label className="flex items-center gap-1.5 cursor-pointer font-medium text-gray-700">
                          <input
                            type="radio"
                            name="new_banner_aud"
                            checked={newBannerVisibleToAll}
                            onChange={() => setNewBannerVisibleToAll(true)}
                            className="accent-[#BA7E44]"
                          />
                          <span>All Users</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer font-medium text-gray-700">
                          <input
                            type="radio"
                            name="new_banner_aud"
                            checked={!newBannerVisibleToAll}
                            onChange={() => setNewBannerVisibleToAll(false)}
                            className="accent-[#BA7E44]"
                          />
                          <span>Selected Users Only</span>
                        </label>
                        {!newBannerVisibleToAll && (
                          <input
                            type="text"
                            value={newBannerTargetPhones}
                            onChange={(e) => setNewBannerTargetPhones(e.target.value)}
                            placeholder="Target phones (e.g. 08124890070)"
                            className="flex-1 min-w-[200px] h-8 px-2.5 rounded-lg bg-white border border-gray-200 text-xs font-mono-tabular"
                          />
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          if (!newBannerTitle.trim()) {
                            setNotice({ type: 'err', text: 'Enter a headline for the new banner.' });
                            return;
                          }
                          const created: HomeBannerItem = {
                            id: `hbanner_${Date.now()}`,
                            badge: newBannerBadge.trim() || 'PROMO',
                            title: newBannerTitle.trim(),
                            desc: newBannerDesc.trim() || 'Exclusive FastDL Bank offer.',
                            actionLabel: newBannerActionLabel.trim() || 'Explore',
                            actionModal: newBannerActionModal,
                            bg: newBannerBg,
                            enabled: true,
                            visibleToAll: newBannerVisibleToAll,
                            targetPhones: newBannerVisibleToAll ? undefined : newBannerTargetPhones.trim(),
                          };
                          setPromoSettings((prev) => ({
                            ...prev,
                            homeBanners: [...(prev.homeBanners ?? []), created],
                          }));
                          setNewBannerTitle('');
                          setNewBannerDesc('');
                          setNewBannerTargetPhones('');
                          setNotice({
                            type: 'ok',
                            text: 'Homepage banner added. Click "Save Homepage Banners" to publish live!',
                          });
                        }}
                        className="h-9 px-4 rounded-xl bg-[#1A1D23] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Add Homepage Banner
                      </button>
                    </div>
                  </div>

                  {/* Discount Vouchers & Coupons System */}
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-[#1A1D23] flex items-center gap-1.5">
                          <Tag className="w-4 h-4 text-[#BA7E44]" />
                          Discount Vouchers &amp; Coupons ({(promoSettings.vouchers ?? []).length})
                        </h3>
                        <p className="text-[11.5px] text-gray-500">
                          Create single-use discount vouchers (e.g. ₦10 Airtime discount). Users see available vouchers on the checkout sheet with an ON/OFF toggle. Once used by a user, it cannot be used again by them.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={savingPromo}
                        onClick={() => void handleSavePromoSettings()}
                        className="px-3.5 h-8 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold disabled:opacity-60"
                      >
                        {savingPromo ? 'Saving...' : 'Save All Vouchers'}
                      </button>
                    </div>

                    {/* Existing Vouchers List */}
                    <div className="space-y-3">
                      {(promoSettings.vouchers ?? []).map((voucher) => (
                        <div
                          key={voucher.id}
                          className={`rounded-2xl p-3.5 border space-y-3 ${
                            voucher.enabled
                              ? 'bg-[#FAF7F2] border-[#BA7E44]/25'
                              : 'bg-gray-50 border-gray-200 opacity-75'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 font-mono-tabular font-extrabold text-xs border border-emerald-200">
                                {voucher.code}
                              </span>
                              <span className="text-xs font-bold text-[#1A1D23] truncate">
                                {voucher.title}
                              </span>
                              <span className="text-xs font-extrabold text-emerald-700 tabular-nums">
                                -{formatNaira(voucher.discountAmount)} OFF
                              </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-gray-600 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={voucher.enabled}
                                  onChange={(e) =>
                                    setPromoSettings((prev) => ({
                                      ...prev,
                                      vouchers: (prev.vouchers ?? []).map((v) =>
                                        v.id === voucher.id ? { ...v, enabled: e.target.checked } : v
                                      ),
                                    }))
                                  }
                                  className="w-3.5 h-3.5 accent-[#BA7E44]"
                                />
                                Active
                              </label>
                              <button
                                type="button"
                                onClick={() =>
                                  setPromoSettings((prev) => ({
                                    ...prev,
                                    vouchers: (prev.vouchers ?? []).filter((v) => v.id !== voucher.id),
                                  }))
                                }
                                className="p-1 rounded-lg hover:bg-red-50 text-red-500"
                                aria-label="Delete voucher"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                            <div>
                              <label className="text-[10.5px] font-semibold text-gray-500 block mb-0.5">Code</label>
                              <input
                                type="text"
                                value={voucher.code}
                                onChange={(e) =>
                                  setPromoSettings((prev) => ({
                                    ...prev,
                                    vouchers: (prev.vouchers ?? []).map((v) =>
                                      v.id === voucher.id ? { ...v, code: e.target.value.toUpperCase() } : v
                                    ),
                                  }))
                                }
                                className="w-full h-8 px-2 rounded-lg bg-white border border-gray-200 font-mono-tabular font-bold uppercase"
                              />
                            </div>
                            <div>
                              <label className="text-[10.5px] font-semibold text-gray-500 block mb-0.5">Discount (₦)</label>
                              <input
                                type="number"
                                min={1}
                                value={voucher.discountAmount}
                                onChange={(e) =>
                                  setPromoSettings((prev) => ({
                                    ...prev,
                                    vouchers: (prev.vouchers ?? []).map((v) =>
                                      v.id === voucher.id ? { ...v, discountAmount: Number(e.target.value) || 0 } : v
                                    ),
                                  }))
                                }
                                className="w-full h-8 px-2 rounded-lg bg-white border border-gray-200 font-bold tabular-nums"
                              />
                            </div>
                            <div>
                              <label className="text-[10.5px] font-semibold text-gray-500 block mb-0.5">Service</label>
                              <select
                                value={voucher.type}
                                onChange={(e) =>
                                  setPromoSettings((prev) => ({
                                    ...prev,
                                    vouchers: (prev.vouchers ?? []).map((v) =>
                                      v.id === voucher.id ? { ...v, type: e.target.value as StoredVoucher['type'] } : v
                                    ),
                                  }))
                                }
                                className="w-full h-8 px-2 rounded-lg bg-white border border-gray-200 font-medium"
                              >
                                <option value="airtime">Airtime Recharge</option>
                                <option value="data">Data Bundles</option>
                                <option value="transfer">Bank Transfer</option>
                                <option value="all">All Services</option>
                              </select>
                            </div>
                            <div>
                              <label className="text-[10.5px] font-semibold text-gray-500 block mb-0.5">Min Spend (₦)</label>
                              <input
                                type="number"
                                min={0}
                                value={voucher.minSpend ?? 0}
                                onChange={(e) =>
                                  setPromoSettings((prev) => ({
                                    ...prev,
                                    vouchers: (prev.vouchers ?? []).map((v) =>
                                      v.id === voucher.id ? { ...v, minSpend: Number(e.target.value) || 0 } : v
                                    ),
                                  }))
                                }
                                className="w-full h-8 px-2 rounded-lg bg-white border border-gray-200 tabular-nums"
                              />
                            </div>
                          </div>

                          {/* Visibility and Single-use Tracking */}
                          <div className="pt-2 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-semibold text-gray-500">Audience:</span>
                              <label className="flex items-center gap-1 cursor-pointer font-medium text-gray-700">
                                <input
                                  type="radio"
                                  name={`v_aud_${voucher.id}`}
                                  checked={voucher.visibleToAll !== false}
                                  onChange={() =>
                                    setPromoSettings((prev) => ({
                                      ...prev,
                                      vouchers: (prev.vouchers ?? []).map((v) =>
                                        v.id === voucher.id ? { ...v, visibleToAll: true } : v
                                      ),
                                    }))
                                  }
                                  className="accent-[#BA7E44]"
                                />
                                <span>All Users</span>
                              </label>
                              <label className="flex items-center gap-1 cursor-pointer font-medium text-gray-700">
                                <input
                                  type="radio"
                                  name={`v_aud_${voucher.id}`}
                                  checked={voucher.visibleToAll === false}
                                  onChange={() =>
                                    setPromoSettings((prev) => ({
                                      ...prev,
                                      vouchers: (prev.vouchers ?? []).map((v) =>
                                        v.id === voucher.id ? { ...v, visibleToAll: false } : v
                                      ),
                                    }))
                                  }
                                  className="accent-[#BA7E44]"
                                />
                                <span>Selected Users Only</span>
                              </label>
                              {voucher.visibleToAll === false && (
                                <input
                                  type="text"
                                  value={voucher.targetPhones || ''}
                                  onChange={(e) =>
                                    setPromoSettings((prev) => ({
                                      ...prev,
                                      vouchers: (prev.vouchers ?? []).map((v) =>
                                        v.id === voucher.id ? { ...v, targetPhones: e.target.value } : v
                                      ),
                                    }))
                                  }
                                  placeholder="Phones (e.g. 08124890070)"
                                  className="w-48 h-7 px-2 rounded-lg bg-white border border-gray-200 text-xs font-mono-tabular"
                                />
                              )}
                            </div>

                            <span className="text-[11px] font-semibold text-[#9C6230] bg-[#FAF7F2] px-2.5 py-1 rounded-full border border-[#BA7E44]/20">
                              Redeemed by {voucher.usedByPhones?.length ?? 0} user(s)
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>

                    {/* Add New Voucher Form */}
                    <div className="rounded-2xl bg-[#F4F6F8] p-3.5 space-y-2.5">
                      <div className="text-xs font-bold text-[#1A1D23] flex items-center gap-1.5">
                        <Plus className="w-4 h-4 text-[#BA7E44]" />
                        Create New Discount Voucher / Coupon
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
                        <div>
                          <label className="text-[10.5px] font-semibold text-gray-500 block mb-0.5">Voucher Code *</label>
                          <input
                            type="text"
                            required
                            value={newVoucherCode}
                            onChange={(e) => setNewVoucherCode(e.target.value.toUpperCase())}
                            placeholder="e.g. AIRTIME10"
                            className="w-full h-9 px-2.5 rounded-lg bg-white border border-gray-200 font-mono-tabular font-bold uppercase outline-none focus:ring-2 focus:ring-[#BA7E44]"
                          />
                        </div>
                        <div>
                          <label className="text-[10.5px] font-semibold text-gray-500 block mb-0.5">Discount Amount (₦) *</label>
                          <input
                            type="number"
                            required
                            min={1}
                            value={newVoucherDiscount}
                            onChange={(e) => setNewVoucherDiscount(e.target.value)}
                            placeholder="10"
                            className="w-full h-9 px-2.5 rounded-lg bg-white border border-gray-200 font-bold tabular-nums outline-none focus:ring-2 focus:ring-[#BA7E44]"
                          />
                        </div>
                        <div>
                          <label className="text-[10.5px] font-semibold text-gray-500 block mb-0.5">Applicable Service *</label>
                          <select
                            value={newVoucherType}
                            onChange={(e) => setNewVoucherType(e.target.value as StoredVoucher['type'])}
                            className="w-full h-9 px-2.5 rounded-lg bg-white border border-gray-200 font-medium outline-none"
                          >
                            <option value="airtime">Airtime Recharge</option>
                            <option value="data">Data Bundles</option>
                            <option value="transfer">Bank Transfer</option>
                            <option value="all">All Services</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[10.5px] font-semibold text-gray-500 block mb-0.5">Min Spend (₦)</label>
                          <input
                            type="number"
                            min={0}
                            value={newVoucherMinSpend}
                            onChange={(e) => setNewVoucherMinSpend(e.target.value)}
                            placeholder="100"
                            className="w-full h-9 px-2.5 rounded-lg bg-white border border-gray-200 tabular-nums outline-none"
                          />
                        </div>
                        <div className="sm:col-span-4">
                          <label className="text-[10.5px] font-semibold text-gray-500 block mb-0.5">Voucher Title / Label</label>
                          <input
                            type="text"
                            value={newVoucherTitle}
                            onChange={(e) => setNewVoucherTitle(e.target.value)}
                            placeholder="e.g. ₦10 Instant Airtime Recharge Discount"
                            className="w-full h-9 px-2.5 rounded-lg bg-white border border-gray-200 font-medium outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2.5 text-xs pt-1">
                        <span className="font-semibold text-gray-600">Audience:</span>
                        <label className="flex items-center gap-1.5 cursor-pointer font-medium text-gray-700">
                          <input
                            type="radio"
                            name="new_v_aud"
                            checked={newVoucherVisibleToAll}
                            onChange={() => setNewVoucherVisibleToAll(true)}
                            className="accent-[#BA7E44]"
                          />
                          <span>All Users</span>
                        </label>
                        <label className="flex items-center gap-1.5 cursor-pointer font-medium text-gray-700">
                          <input
                            type="radio"
                            name="new_v_aud"
                            checked={!newVoucherVisibleToAll}
                            onChange={() => setNewVoucherVisibleToAll(false)}
                            className="accent-[#BA7E44]"
                          />
                          <span>Selected Users Only</span>
                        </label>
                        {!newVoucherVisibleToAll && (
                          <input
                            type="text"
                            value={newVoucherTargetPhones}
                            onChange={(e) => setNewVoucherTargetPhones(e.target.value)}
                            placeholder="Target user phones (e.g. 08124890070)"
                            className="flex-1 min-w-[200px] h-8 px-2.5 rounded-lg bg-white border border-gray-200 text-xs font-mono-tabular"
                          />
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => {
                          if (!newVoucherCode.trim()) {
                            setNotice({ type: 'err', text: 'Enter a voucher code.' });
                            return;
                          }
                          const disc = Number(newVoucherDiscount) || 10;
                          const created: StoredVoucher = {
                            id: `vouch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                            code: newVoucherCode.trim().toUpperCase(),
                            title: newVoucherTitle.trim() || `₦${disc} ${newVoucherType.toUpperCase()} Voucher`,
                            discountAmount: disc,
                            type: newVoucherType,
                            minSpend: Number(newVoucherMinSpend) || 0,
                            visibleToAll: newVoucherVisibleToAll,
                            targetPhones: newVoucherVisibleToAll ? undefined : newVoucherTargetPhones.trim(),
                            enabled: true,
                            usedByPhones: [],
                            createdAt: new Date().toISOString(),
                          };
                          setPromoSettings((prev) => ({
                            ...prev,
                            vouchers: [...(prev.vouchers ?? []), created],
                          }));
                          setNewVoucherCode('');
                          setNewVoucherTitle('');
                          setNewVoucherTargetPhones('');
                          setNotice({
                            type: 'ok',
                            text: `Voucher ${created.code} added. Click "Save All Vouchers" to publish live!`,
                          });
                        }}
                        className="h-9 px-4 rounded-xl bg-[#1A1D23] hover:bg-black text-white text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Create Voucher
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === 'money' && appOverview && (
                <div className="space-y-4">
                  <div className="flex items-center gap-2 flex-wrap">
                    {(
                      [
                        { id: 'deposits', label: `Inbound Deposits (${appOverview.deposits.length})` },
                        { id: 'transfers', label: `Bank Transfers (${appOverview.transfers.length})` },
                        { id: 'webhooks', label: `Webhook Logs (${appOverview.webhookLogs.length})` },
                        {
                          id: 'tickets',
                          label: `Support Tickets (${(appOverview.supportTickets ?? []).length})`,
                        },
                      ] as const
                    ).map((sub) => (
                      <button
                        key={sub.id}
                        type="button"
                        onClick={() => setMoneySubTab(sub.id)}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-semibold ${
                          moneySubTab === sub.id
                            ? 'bg-[#1A1D23] text-white'
                            : 'bg-white text-gray-600 border border-gray-200'
                        }`}
                      >
                        {sub.label}
                      </button>
                    ))}
                  </div>

                  {moneySubTab === 'deposits' && (
                    <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
                      {appOverview.deposits.length === 0 ? (
                        <div className="p-8 text-center text-xs text-gray-500">
                          No real-money deposit records yet.
                        </div>
                      ) : (
                        <div className="divide-y divide-gray-100">
                          {appOverview.deposits.map((dep) => (
                            <div
                              key={dep.txRef}
                              className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs font-bold text-[#1A1D23]">
                                    {dep.customerName}
                                  </span>
                                  <span className="text-[11px] px-2 py-0.5 rounded-md bg-[#F4F6F8] text-gray-600 uppercase font-semibold">
                                    {dep.method === 'bank_transfer' ? 'Bank Transfer' : 'Card/Checkout'}
                                  </span>
                                  <span
                                    className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                                      dep.status === 'credited'
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : dep.status === 'failed'
                                        ? 'bg-red-50 text-red-700'
                                        : 'bg-amber-50 text-amber-700'
                                    }`}
                                  >
                                    {dep.status.toUpperCase()}
                                  </span>
                                </div>
                                <div className="text-[11px] text-gray-500 mt-1 font-mono-tabular truncate">
                                  Ref: {dep.txRef}
                                  {dep.transferAccount ? ` · ${dep.transferBank} (${dep.transferAccount})` : ''}
                                </div>
                              </div>

                              <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                                <div className="text-right tabular-nums">
                                  <div className="text-sm font-extrabold text-[#1A1D23]">
                                    {formatNaira(dep.expectedAmount)}
                                  </div>
                                  <div className="text-[10.5px] text-gray-400">
                                    {new Date(dep.createdAt).toLocaleString()}
                                  </div>
                                </div>
                                {dep.status === 'pending' && (
                                  <button
                                    type="button"
                                    onClick={() => void handleAdminVerifyDeposit(dep.txRef)}
                                    disabled={verifyingMoneyRef === dep.txRef}
                                    className="px-3 py-1.5 rounded-lg bg-[#F5EBDD] hover:bg-[#EBDDC9] text-[#9C6230] text-[11px] font-bold"
                                  >
                                    {verifyingMoneyRef === dep.txRef ? 'Checking...' : 'Verify Flutterwave'}
                                  </button>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {moneySubTab === 'transfers' && (
                    <div className="space-y-3">
                      {/* Transfer Status Filter Pills */}
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {(
                            [
                              { id: 'all', label: 'All' },
                              { id: 'pending', label: 'Initiated / Processing' },
                              { id: 'Successful', label: 'Successful' },
                              { id: 'Failed', label: 'Failed' },
                              { id: 'Reversed', label: 'Reversed' },
                            ] as const
                          ).map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setTransferStatusFilter(f.id)}
                              className={`px-3 py-1 rounded-full text-[11px] font-semibold transition-colors ${
                                transferStatusFilter === f.id
                                  ? 'bg-[#BA7E44] text-white'
                                  : 'bg-white text-gray-600 border border-gray-200 hover:bg-[#FAF7F2]'
                              }`}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>
                        <span className="text-[11px] text-gray-500">
                          Status updates come strictly from Flutterwave verification/webhooks
                        </span>
                      </div>

                      <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
                        {filteredOutboundTransfers.length === 0 ? (
                          <div className="p-8 text-center text-xs text-gray-500">
                            No outbound bank transfers match this filter.
                          </div>
                        ) : (
                          <div className="divide-y divide-gray-100">
                            {filteredOutboundTransfers.map((trf) => {
                              const isNonFinal =
                                trf.status === 'Initiated' ||
                                trf.status === 'Processing' ||
                                trf.status === 'Pending';
                              const statusBadgeLabel =
                                trf.status === 'Pending' ? 'Processing' : trf.status;
                              const isExpanded = expandedTransferRef === trf.reference;

                              return (
                                <div key={trf.reference} className="p-3.5 space-y-2.5">
                                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                                    <div className="min-w-0 space-y-1">
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-xs font-bold text-[#1A1D23]">
                                          {trf.customerName} → {trf.recipientName}
                                        </span>
                                        <span
                                          className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                                            trf.status === 'Successful'
                                              ? 'bg-emerald-50 text-emerald-700'
                                              : isNonFinal
                                              ? 'bg-amber-50 text-amber-700'
                                              : trf.status === 'Reversed'
                                              ? 'bg-purple-50 text-purple-700'
                                              : 'bg-red-50 text-red-700'
                                          }`}
                                        >
                                          {statusBadgeLabel}
                                        </span>
                                        {trf.debitedWallet === false && (
                                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-gray-100 text-gray-600">
                                            Wallet Not Debited
                                          </span>
                                        )}
                                      </div>

                                      <div className="text-[11px] text-gray-600 flex flex-wrap gap-x-3 gap-y-0.5">
                                        <span>
                                          Bank: <strong>{trf.bankName}</strong> ({trf.bankCode || 'N/A'})
                                        </span>
                                        <span className="font-mono-tabular">
                                          Acct: <strong>{trf.maskedAccountNumber || trf.accountNumber}</strong>
                                        </span>
                                        <span className="font-mono-tabular">
                                          Fee: <strong>{formatNaira(Number(trf.fee ?? 0))}</strong>
                                          {typeof trf.providerFee === 'number'
                                            ? ` (Flw Fee: ${formatNaira(trf.providerFee)})`
                                            : ''}
                                        </span>
                                      </div>

                                      <div className="text-[11px] text-gray-500 flex flex-wrap gap-x-3 gap-y-0.5 font-mono-tabular">
                                        <span>Ref: {trf.reference}</span>
                                        <span>
                                          Provider ID:{' '}
                                          {trf.flwTransferId ? String(trf.flwTransferId) : 'None'}
                                        </span>
                                        {trf.flwStatusRaw && <span>Raw: {trf.flwStatusRaw}</span>}
                                      </div>

                                      {(trf.providerMessage || trf.failureReason) && (
                                        <div
                                          className={`text-[11px] ${
                                            trf.status === 'Failed' || trf.status === 'Reversed'
                                              ? 'text-red-600'
                                              : 'text-gray-600'
                                          }`}
                                        >
                                          Provider Response: {trf.providerMessage || trf.failureReason}
                                        </div>
                                      )}
                                    </div>

                                    <div className="flex items-center justify-between sm:justify-end gap-2.5 shrink-0">
                                      <div className="text-right tabular-nums">
                                        <div className="text-sm font-extrabold text-[#1A1D23]">
                                          {formatNaira(trf.amount)}
                                        </div>
                                        <div className="text-[10.5px] text-gray-400">
                                          {new Date(trf.createdAt).toLocaleString()}
                                        </div>
                                      </div>
                                      {isNonFinal && (
                                        <button
                                          type="button"
                                          onClick={() => void handleAdminVerifyTransfer(trf.reference)}
                                          disabled={verifyingMoneyRef === trf.reference}
                                          className="px-3 py-1.5 rounded-lg bg-[#F5EBDD] hover:bg-[#EBDDC9] text-[#9C6230] text-[11px] font-bold"
                                        >
                                          {verifyingMoneyRef === trf.reference
                                            ? 'Checking...'
                                            : 'Check Status'}
                                        </button>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedTransferRef((prev) =>
                                            prev === trf.reference ? null : trf.reference
                                          )
                                        }
                                        className="px-2.5 py-1.5 rounded-lg bg-[#F4F6F8] hover:bg-gray-200 text-gray-700 text-[11px] font-semibold inline-flex items-center gap-1"
                                      >
                                        <span>Diagnostics</span>
                                        {isExpanded ? (
                                          <ChevronUp className="w-3 h-3" />
                                        ) : (
                                          <ChevronDown className="w-3 h-3" />
                                        )}
                                      </button>
                                    </div>
                                  </div>

                                  {isExpanded && (
                                    <div className="rounded-xl bg-[#F8F9FA] border border-gray-200/80 p-3 text-[11px] space-y-1.5">
                                      <div className="font-bold text-[#1A1D23] flex items-center gap-1.5">
                                        <AlertCircle className="w-3.5 h-3.5 text-[#BA7E44]" />
                                        Sanitized Transfer Diagnostic Report
                                      </div>
                                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-gray-700">
                                        <div>
                                          HTTP Status:{' '}
                                          <strong>{trf.providerHttpStatus ?? 'N/A'}</strong>
                                        </div>
                                        <div>
                                          Error Code:{' '}
                                          <strong className="font-mono-tabular">
                                            {trf.errorCode || 'None'}
                                          </strong>
                                        </div>
                                        <div>
                                          Provider Transfer ID:{' '}
                                          <strong className="font-mono-tabular">
                                            {trf.flwTransferId ?? 'N/A'}
                                          </strong>
                                        </div>
                                        <div>
                                          Transfer Status: <strong>{statusBadgeLabel}</strong>
                                        </div>
                                        <div>
                                          Flw NGN Available:{' '}
                                          <strong>
                                            {typeof trf.fundingSourceAvailable === 'number'
                                              ? formatNaira(trf.fundingSourceAvailable)
                                              : 'Not sampled'}
                                          </strong>
                                        </div>
                                        <div>
                                          Flw NGN Ledger:{' '}
                                          <strong>
                                            {typeof trf.fundingSourceLedger === 'number'
                                              ? formatNaira(trf.fundingSourceLedger)
                                              : 'Not sampled'}
                                          </strong>
                                        </div>
                                        <div>
                                          Server Outbound IP:{' '}
                                          <strong className="font-mono-tabular">
                                            {trf.outboundIp || 'N/A'}
                                          </strong>
                                        </div>
                                        <div>
                                          Last Updated:{' '}
                                          <strong>
                                            {trf.updatedAt
                                              ? new Date(trf.updatedAt).toLocaleString()
                                              : new Date(trf.createdAt).toLocaleString()}
                                          </strong>
                                        </div>
                                      </div>
                                      {(trf.providerMessage || trf.failureReason) && (
                                        <div className="text-gray-700">
                                          Provider Message:{' '}
                                          <strong>{trf.providerMessage || trf.failureReason}</strong>
                                        </div>
                                      )}
                                      {trf.diagnosticHint && (
                                        <div className="rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-amber-900">
                                          {trf.diagnosticHint}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {moneySubTab === 'webhooks' && (
                    <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
                      {appOverview.webhookLogs.length === 0 ? (
                        <div className="p-8 text-center text-xs text-gray-500">
                          No Flutterwave webhooks received yet.
                        </div>
                      ) : (
                        <div className="divide-y divide-gray-100">
                          {appOverview.webhookLogs.map((log, idx) => (
                            <div key={idx} className="p-3.5 text-xs space-y-1">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-[#1A1D23]">
                                  {log.event ? `${String(log.event)} · ` : ''}
                                  Status: {String(log.status || 'unknown').toUpperCase()}
                                </span>
                                <span className="text-[11px] text-gray-400 shrink-0">
                                  {String(log.timestamp || '')}
                                </span>
                              </div>
                              {Boolean(log.error) && (
                                <div className="text-red-600 text-[11px] break-words">{String(log.error)}</div>
                              )}
                              {Boolean(log.outboundIp) && (
                                <div className="text-gray-500 text-[11px] font-mono-tabular">
                                  Server Outbound IP: {String(log.outboundIp)}
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {moneySubTab === 'tickets' && (
                    <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
                      {(appOverview.supportTickets ?? []).length === 0 ? (
                        <div className="p-8 text-center text-xs text-gray-500">
                          No customer support tickets submitted yet (Customer Service:{' '}
                          {appOverview.gatewayStatus.supportEmail || 'support@fastdlexpress.com'}).
                        </div>
                      ) : (
                        <div className="divide-y divide-gray-100">
                          {(appOverview.supportTickets ?? []).map((t) => (
                            <div
                              key={t.id}
                              className="p-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3"
                            >
                              <div className="min-w-0 space-y-1">
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className="text-xs font-bold text-[#1A1D23]">
                                    {t.subject}
                                  </span>
                                  <span className="text-[10.5px] px-2 py-0.5 rounded-md bg-[#F4F6F8] text-gray-600 font-semibold">
                                    {t.category}
                                  </span>
                                  <span
                                    className={`text-[10.5px] font-bold px-2 py-0.5 rounded-full ${
                                      t.status === 'resolved'
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : 'bg-amber-50 text-amber-700'
                                    }`}
                                  >
                                    {t.status.toUpperCase()}
                                  </span>
                                </div>
                                <div className="text-[11px] text-gray-500">
                                  From: <strong>{t.customerName}</strong> ({t.email}) · ID:{' '}
                                  <span className="font-mono-tabular">{t.id}</span>
                                  {t.transactionReference ? ` · Ref: ${t.transactionReference}` : ''}
                                </div>
                                <p className="text-xs text-gray-700 whitespace-pre-wrap break-words">
                                  {t.message}
                                </p>
                              </div>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={resolvingTicketId === t.id}
                                  onClick={() => void handleResolveSupportTicket(t.id)}
                                  className={`px-3 py-1.5 rounded-lg text-[11px] font-bold ${
                                    t.status === 'resolved'
                                      ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                                      : 'bg-[#F5EBDD] text-[#9C6230] hover:bg-[#EBDDC9]'
                                  }`}
                                >
                                  {resolvingTicketId === t.id
                                    ? 'Updating...'
                                    : t.status === 'resolved'
                                    ? 'Reopen'
                                    : 'Mark Resolved'}
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'customers' && appOverview && (
                <div className="space-y-3">
                  <div className="bg-white rounded-2xl p-3 border border-gray-100 flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="flex items-center gap-2 flex-1 w-full">
                      <Search className="w-4 h-4 text-gray-400 shrink-0" />
                      <input
                        type="text"
                        value={customerSearch}
                        onChange={(e) => setCustomerSearch(e.target.value)}
                        placeholder="Search by customer name, phone, wallet no., or email..."
                        className="flex-1 text-xs outline-none text-[#1A1D23]"
                      />
                    </div>
                    <div className="flex items-center gap-2 w-full sm:w-auto justify-between sm:justify-end">
                      <div className="flex items-center gap-1 bg-[#F4F6F8] p-1 rounded-xl text-[11px] font-semibold">
                        <button
                          type="button"
                          onClick={() => setCustomerSort('rate')}
                          className={`px-2.5 py-1 rounded-lg transition-colors ${
                            customerSort === 'rate'
                              ? 'bg-white text-[#9C6230] shadow-2xs font-bold'
                              : 'text-gray-600 hover:text-[#1A1D23]'
                          }`}
                        >
                          Highest Transaction Rate
                        </button>
                        <button
                          type="button"
                          onClick={() => setCustomerSort('balance')}
                          className={`px-2.5 py-1 rounded-lg transition-colors ${
                            customerSort === 'balance'
                              ? 'bg-white text-[#9C6230] shadow-2xs font-bold'
                              : 'text-gray-600 hover:text-[#1A1D23]'
                          }`}
                        >
                          Highest Balance
                        </button>
                      </div>
                      <span className="text-[11px] font-semibold text-gray-500 shrink-0 flex items-center gap-1">
                        <Users className="w-3.5 h-3.5" />
                        {filteredUsers.length}
                      </span>
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
                    {filteredUsers.length === 0 ? (
                      <div className="p-8 text-center text-xs text-gray-500">
                        No matching customers found.
                      </div>
                    ) : (
                      <div className="divide-y divide-gray-100">
                        {filteredUsers.map((u) => (
                          <div
                            key={u.normalizedPhone}
                            className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-bold text-[#1A1D23]">
                                  {u.fullName}
                                </span>
                                <span className="px-2 py-0.5 rounded-md bg-[#F5EBDD] text-[#9C6230] text-[10.5px] font-bold">
                                  {u.tier}
                                </span>
                                {u.frozen && (
                                  <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-700 text-[10.5px] font-bold inline-flex items-center gap-1">
                                    <Ban className="w-3 h-3" /> Frozen
                                  </span>
                                )}
                              </div>
                              <div className="text-[11.5px] text-gray-500 mt-1">
                                Wallet: <strong className="font-mono-tabular text-[#1A1D23]">{u.accountNumber}</strong> · Phone: {u.phone} · {u.email}
                              </div>
                              <div className="text-[11px] text-[#9C6230] font-semibold mt-0.5 tabular-nums">
                                Transactions: <strong>{u.transactionCount ?? 0}</strong> · Volume: <strong>{formatNaira(u.transactionVolume ?? 0)}</strong>
                              </div>
                              {u.virtualAccountNumber && (
                                <div className="text-[11px] text-emerald-700 mt-0.5 flex items-center gap-1">
                                  <Building2 className="w-3 h-3" />
                                  Dedicated Bank: {u.virtualBankName} · {u.virtualAccountNumber}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                              <div className="text-right tabular-nums">
                                <div className="text-sm font-extrabold text-[#1A1D23]">
                                  {formatNaira(u.balance)}
                                </div>
                                <div className="text-[10.5px] text-gray-400">
                                  {u.bvnVerified || u.ninVerified ? 'KYC Verified' : 'Tier 1'}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={freezingPhone === u.normalizedPhone}
                                onClick={() => void handleToggleUserFreeze(u.normalizedPhone, !u.frozen)}
                                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-colors ${
                                  u.frozen
                                    ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                                    : 'bg-red-50 text-red-700 hover:bg-red-100'
                                }`}
                              >
                                {freezingPhone === u.normalizedPhone
                                  ? 'Updating...'
                                  : u.frozen
                                  ? 'Unfreeze'
                                  : 'Freeze'}
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'overview' && overview && (
                <>
                  <div className="p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#BA7E44]/20 flex items-start gap-2.5 text-xs text-[#4A3525]">
                    <Info className="w-4 h-4 text-[#9C6230] shrink-0 mt-0.5" />
                    <div>
                      <strong>VTU = Virtual Top-Up (Airtime &amp; Data Business):</strong> Track wholesale vs. retail airtime &amp; data orders and profit earned on each telecom recharge.
                    </div>
                  </div>
                  {/* KPI Cards */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="bg-white rounded-2xl p-3.5 border border-gray-100">
                      <div className="text-[11px] font-semibold text-gray-500">Airtime Sales</div>
                      <div className="mt-1 text-lg font-extrabold text-[#1A1D23] tabular-nums">
                        {formatNaira(overview.metrics.airtimeSales)}
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl p-3.5 border border-gray-100">
                      <div className="text-[11px] font-semibold text-gray-500">Data Sales</div>
                      <div className="mt-1 text-lg font-extrabold text-[#1A1D23] tabular-nums">
                        {formatNaira(overview.metrics.dataSales)}
                      </div>
                    </div>

                    <div className="bg-gradient-to-br from-[#BA7E44] to-[#9C6230] text-white rounded-2xl p-3.5">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-white/85">
                        <span>Profit Earned</span>
                        <TrendingUp className="w-3.5 h-3.5" />
                      </div>
                      <div className="mt-1 text-lg font-extrabold tabular-nums">
                        {formatNaira(overview.metrics.totalProfitEarned)}
                      </div>
                    </div>

                    <div className="bg-white rounded-2xl p-3.5 border border-gray-100">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-semibold text-gray-500">
                          API Wallet Balance
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCheckProviderBalance()}
                          disabled={checkingBalance}
                          className="text-[11px] font-bold text-[#9C6230] hover:underline flex items-center gap-1"
                        >
                          <Wallet className="w-3 h-3" />
                          {checkingBalance ? 'Checking...' : 'Check'}
                        </button>
                      </div>
                      <div className="mt-1 text-lg font-extrabold text-[#1A1D23] tabular-nums">
                        {providerBalance
                          ? formatNaira(providerBalance.availableBalance)
                          : overview.settings.providerConfigured
                          ? 'Tap Check'
                          : 'Not Connected'}
                      </div>
                    </div>
                  </div>

                  {/* Quick Service Status Strip */}
                  <div className="bg-white rounded-2xl p-3.5 border border-gray-100 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`px-2.5 py-1 rounded-full font-semibold ${
                          overview.metrics.successfulCount > 0
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-gray-100 text-gray-600'
                        }`}
                      >
                        Successful: {overview.metrics.successfulCount}
                      </span>
                      <span className="px-2.5 py-1 rounded-full font-semibold bg-amber-50 text-amber-700">
                        Pending: {overview.metrics.pendingCount}
                      </span>
                      <span className="px-2.5 py-1 rounded-full font-semibold bg-red-50 text-red-700">
                        Failed / Refunded: {overview.metrics.failedCount}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={serviceFilter}
                        onChange={(e) =>
                          setServiceFilter(e.target.value as 'all' | 'airtime' | 'data')
                        }
                        className="h-8 px-2.5 rounded-lg bg-[#F4F6F8] text-xs font-semibold text-[#1A1D23] outline-none"
                      >
                        <option value="all">All Services</option>
                        <option value="airtime">Airtime Only</option>
                        <option value="data">Data Only</option>
                      </select>

                      <select
                        value={statusFilter}
                        onChange={(e) =>
                          setStatusFilter(
                            e.target.value as 'all' | 'Successful' | 'Pending' | 'Failed'
                          )
                        }
                        className="h-8 px-2.5 rounded-lg bg-[#F4F6F8] text-xs font-semibold text-[#1A1D23] outline-none"
                      >
                        <option value="all">All Statuses</option>
                        <option value="Successful">Successful</option>
                        <option value="Pending">Pending</option>
                        <option value="Failed">Failed</option>
                      </select>
                    </div>
                  </div>

                  {/* Orders List */}
                  <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
                    {filteredOrders.length === 0 ? (
                      <div className="p-8 text-center text-xs text-gray-500">
                        No Airtime or Data transactions match the current filter.
                      </div>
                    ) : (
                      <div className="divide-y divide-gray-100">
                        {filteredOrders.map((order) => (
                          <div
                            key={order.reference}
                            className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-bold uppercase px-2 py-0.5 rounded-md bg-[#F5EBDD] text-[#9C6230]">
                                  {order.carrier} {order.serviceType}
                                </span>
                                <span className="text-xs font-bold text-[#1A1D23] truncate">
                                  {order.planLabel || order.recipientPhone}
                                </span>
                                {order.status === 'Successful' ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                                    <CheckCircle2 className="w-3.5 h-3.5" /> Successful
                                  </span>
                                ) : order.status === 'Pending' ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700">
                                    <Clock className="w-3.5 h-3.5" /> Pending
                                  </span>
                                ) : (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-600">
                                    <XCircle className="w-3.5 h-3.5" /> Failed / Refunded
                                  </span>
                                )}
                              </div>
                              <div className="text-[11.5px] text-gray-500 mt-1">
                                Customer: {order.customerName} ({order.recipientPhone}) · Ref:{' '}
                                <span className="font-mono-tabular">{order.reference}</span>
                              </div>
                              {order.failureReason && (
                                <div className="text-[11px] text-red-600 mt-0.5">
                                  {order.failureReason}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                              <div className="text-right text-xs tabular-nums">
                                <div className="font-bold text-[#1A1D23]">
                                  Retail: {formatNaira(order.retailAmount)}
                                </div>
                                <div className="text-[11px] text-gray-500">
                                  Cost: {formatNaira(order.wholesaleAmount)} ·{' '}
                                  <span className="text-emerald-700 font-semibold">
                                    Profit: {formatNaira(order.realizedProfit)}
                                  </span>
                                </div>
                              </div>

                              {order.status === 'Pending' && (
                                <button
                                  type="button"
                                  onClick={() => void handleVerifyOrder(order.reference)}
                                  disabled={verifyingRef === order.reference}
                                  className="px-2.5 py-1.5 rounded-lg bg-[#F5EBDD] hover:bg-[#EBDDC9] text-[#9C6230] text-[11px] font-bold"
                                >
                                  {verifyingRef === order.reference ? 'Verifying...' : 'Verify'}
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              )}

              {activeTab === 'provider' && overview && (
                <form onSubmit={handleSaveSettings} className="space-y-4">
                  {/* Service Toggles */}
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3">
                    <h3 className="text-sm font-bold text-[#1A1D23]">Customer Service Controls</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="flex items-center justify-between p-3 rounded-xl bg-[#F7F8FA] cursor-pointer">
                        <div>
                          <div className="text-xs font-bold text-[#1A1D23]">Airtime Recharge</div>
                          <div className="text-[11px] text-gray-500">
                            Allow customers to purchase airtime
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={airtimeEnabled}
                          onChange={(e) => setAirtimeEnabled(e.target.checked)}
                          className="w-4 h-4 accent-[#BA7E44]"
                        />
                      </label>

                      <label className="flex items-center justify-between p-3 rounded-xl bg-[#F7F8FA] cursor-pointer">
                        <div>
                          <div className="text-xs font-bold text-[#1A1D23]">Data Subscription</div>
                          <div className="text-[11px] text-gray-500">
                            Allow customers to purchase data bundles
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={dataEnabled}
                          onChange={(e) => setDataEnabled(e.target.checked)}
                          className="w-4 h-4 accent-[#BA7E44]"
                        />
                      </label>
                    </div>
                  </div>

                  {/* Provider & Encrypted Credentials */}
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3">
                    <div className="flex items-center justify-between">
                      <h3 className="text-sm font-bold text-[#1A1D23] flex items-center gap-1.5">
                        <KeyRound className="w-4 h-4 text-[#BA7E44]" />
                        Wholesale VTU API Provider
                      </h3>
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          overview.settings.providerConfigured
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-amber-50 text-amber-700'
                        }`}
                      >
                        {overview.settings.providerConfigured ? 'Connected' : 'Needs Credentials'}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {PROVIDERS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => setProvider(p.id)}
                          className={`p-3 rounded-xl border text-left transition-all ${
                            provider === p.id
                              ? 'bg-[#F5EBDD] border-[#BA7E44]'
                              : 'bg-[#F7F8FA] border-transparent hover:bg-[#EEF2F6]'
                          }`}
                        >
                          <div className="text-xs font-bold text-[#1A1D23]">{p.label}</div>
                          <div className="text-[11px] text-gray-500 mt-0.5">{p.hint}</div>
                        </button>
                      ))}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                      {provider !== 'flutterwave' && provider !== 'vtugate' && (
                        <div>
                          <label className="text-[11.5px] font-semibold text-gray-600 block mb-1">
                            API Base URL (Optional Override)
                          </label>
                          <input
                            type="url"
                            value={customBaseUrl}
                            onChange={(e) => setCustomBaseUrl(e.target.value)}
                            placeholder={overview.settings.effectiveBaseUrl}
                            className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                          />
                        </div>
                      )}

                      {provider === 'clubkonnect' && (
                        <div>
                          <label className="text-[11.5px] font-semibold text-gray-600 block mb-1">
                            User ID{' '}
                            {overview.settings.hasUserId && (
                              <span className="text-emerald-700">
                                (Saved: {overview.settings.maskedUserId})
                              </span>
                            )}
                          </label>
                          <input
                            type="password"
                            value={userIdInput}
                            onChange={(e) => setUserIdInput(e.target.value)}
                            placeholder="Leave blank to keep existing"
                            className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                          />
                        </div>
                      )}

                      {provider !== 'flutterwave' && (
                        <div>
                          <label className="text-[11.5px] font-semibold text-gray-600 block mb-1">
                            API Key{' '}
                            {overview.settings.hasApiKey && (
                              <span className="text-emerald-700">
                                (Saved: {overview.settings.maskedApiKey})
                              </span>
                            )}
                          </label>
                          <input
                            type="password"
                            value={apiKeyInput}
                            onChange={(e) => setApiKeyInput(e.target.value)}
                            placeholder="Leave blank to keep existing"
                            className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                          />
                        </div>
                      )}

                      {(provider === 'flutterwave' || provider === 'vtpass' || provider === 'custom_vtu') && (
                        <div>
                          <label className="text-[11.5px] font-semibold text-gray-600 block mb-1">
                            Secret Key{' '}
                            {overview.settings.hasSecretKey && (
                              <span className="text-emerald-700">
                                (Saved: {overview.settings.maskedSecretKey})
                              </span>
                            )}
                          </label>
                          <input
                            type="password"
                            value={secretKeyInput}
                            onChange={(e) => setSecretKeyInput(e.target.value)}
                            placeholder="Encrypted at rest on server"
                            className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                          />
                        </div>
                      )}

                      <div>
                        <label className="text-[11.5px] font-semibold text-gray-600 block mb-1">
                          VTU Webhook Secret{' '}
                          {overview.settings.hasWebhookSecret && (
                            <span className="text-emerald-700">(Configured)</span>
                          )}
                        </label>
                        <input
                          type="password"
                          value={webhookSecretInput}
                          onChange={(e) => setWebhookSecretInput(e.target.value)}
                          placeholder="Optional webhook signature verification"
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                    </div>

                    <div className="pt-2">
                      <button
                        type="submit"
                        disabled={savingSettings}
                        className="px-5 h-10 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold disabled:opacity-60"
                      >
                        {savingSettings ? 'Saving...' : 'Save Provider & Toggles'}
                      </button>
                    </div>
                  </div>

                  {/* Webhook URLs */}
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3">
                    <h3 className="text-sm font-bold text-[#1A1D23]">Webhook Callback URLs</h3>
                    <div className="space-y-2 text-xs">
                      <div className="p-3 rounded-xl bg-[#F7F8FA] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-[#1A1D23]">Flutterwave Webhook URL</div>
                          <div className="font-mono-tabular text-[11px] text-gray-600 truncate">
                            {overview.webhookUrls.flutterwave}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText('flw', overview.webhookUrls.flutterwave)}
                          className="px-3 py-1.5 rounded-lg bg-white border border-gray-200 text-xs font-semibold flex items-center gap-1 shrink-0"
                        >
                          {copiedWhich === 'flw' ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" /> Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" /> Copy
                            </>
                          )}
                        </button>
                      </div>

                      <div className="p-3 rounded-xl bg-[#F7F8FA] flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-[#1A1D23]">
                            VTpass / ClubKonnect / Custom VTU Webhook URL
                          </div>
                          <div className="font-mono-tabular text-[11px] text-gray-600 truncate">
                            {overview.webhookUrls.vtu}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => copyText('vtu', overview.webhookUrls.vtu)}
                          className="px-3 py-1.5 rounded-lg bg-white border border-gray-200 text-xs font-semibold flex items-center gap-1 shrink-0"
                        >
                          {copiedWhich === 'vtu' ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-600" /> Copied
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" /> Copy
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </form>
              )}

              {activeTab === 'pricing' && (
                <div className="space-y-4">
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3">
                    <h3 className="text-sm font-bold text-[#1A1D23]">
                      Airtime Retail Profit Margin per Network
                    </h3>
                    <p className="text-xs text-gray-500">
                      Example: Wholesale ₦100 + Fixed ₦20 margin = Customer pays ₦120 (₦20 Profit).
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {CARRIERS.map((c) => {
                        const rule = airtimeMarkup[c.id];
                        return (
                          <div
                            key={c.id}
                            className="p-3 rounded-xl bg-[#F7F8FA] flex items-center justify-between gap-2"
                          >
                            <span className="text-xs font-bold text-[#1A1D23]">{c.label}</span>
                            <div className="flex items-center gap-2">
                              <select
                                value={rule.mode}
                                onChange={(e) =>
                                  setAirtimeMarkup((prev) => ({
                                    ...prev,
                                    [c.id]: {
                                      ...prev[c.id],
                                      mode: e.target.value as 'fixed' | 'percent',
                                    },
                                  }))
                                }
                                className="h-8 px-2 rounded-lg bg-white border border-gray-200 text-xs font-semibold"
                              >
                                <option value="fixed">₦ Fixed</option>
                                <option value="percent">% Percent</option>
                              </select>
                              <input
                                type="number"
                                min={0}
                                step="0.5"
                                value={rule.value}
                                onChange={(e) =>
                                  setAirtimeMarkup((prev) => ({
                                    ...prev,
                                    [c.id]: {
                                      ...prev[c.id],
                                      value: Math.max(0, Number(e.target.value) || 0),
                                    },
                                  }))
                                }
                                className="w-20 h-8 px-2 rounded-lg bg-white border border-gray-200 text-xs font-bold tabular-nums text-right"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3">
                    <h3 className="text-sm font-bold text-[#1A1D23]">
                      Data Retail Profit Margin per Network
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {CARRIERS.map((c) => {
                        const rule = dataMarkup[c.id];
                        return (
                          <div
                            key={c.id}
                            className="p-3 rounded-xl bg-[#F7F8FA] flex items-center justify-between gap-2"
                          >
                            <span className="text-xs font-bold text-[#1A1D23]">{c.label} Data</span>
                            <div className="flex items-center gap-2">
                              <select
                                value={rule.mode}
                                onChange={(e) =>
                                  setDataMarkup((prev) => ({
                                    ...prev,
                                    [c.id]: {
                                      ...prev[c.id],
                                      mode: e.target.value as 'fixed' | 'percent',
                                    },
                                  }))
                                }
                                className="h-8 px-2 rounded-lg bg-white border border-gray-200 text-xs font-semibold"
                              >
                                <option value="fixed">₦ Fixed</option>
                                <option value="percent">% Percent</option>
                              </select>
                              <input
                                type="number"
                                min={0}
                                step="0.5"
                                value={rule.value}
                                onChange={(e) =>
                                  setDataMarkup((prev) => ({
                                    ...prev,
                                    [c.id]: {
                                      ...prev[c.id],
                                      value: Math.max(0, Number(e.target.value) || 0),
                                    },
                                  }))
                                }
                                className="w-20 h-8 px-2 rounded-lg bg-white border border-gray-200 text-xs font-bold tabular-nums text-right"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleSaveSettings()}
                    disabled={savingSettings}
                    className="px-6 h-10 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold disabled:opacity-60"
                  >
                    {savingSettings ? 'Saving Pricing...' : 'Save Retail Pricing Rules'}
                  </button>
                </div>
              )}

              {activeTab === 'bundles' && overview && (
                <div className="space-y-4">
                  <form
                    onSubmit={handleSaveBundle}
                    className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3"
                  >
                    <h3 className="text-sm font-bold text-[#1A1D23] flex items-center gap-1.5">
                      <Wifi className="w-4 h-4 text-[#BA7E44]" />
                      Add / Override Custom Data Bundle
                    </h3>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                      <div>
                        <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                          Network
                        </label>
                        <select
                          value={bundleCarrier}
                          onChange={(e) => setBundleCarrier(e.target.value as VtuCarrierId)}
                          className="w-full h-9 px-2.5 rounded-xl bg-[#F4F6F8] text-xs font-semibold"
                        >
                          {CARRIERS.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                          Data Size (e.g. 2GB)
                        </label>
                        <input
                          type="text"
                          value={bundleSize}
                          onChange={(e) => setBundleSize(e.target.value)}
                          placeholder="2GB"
                          className="w-full h-9 px-2.5 rounded-xl bg-[#F4F6F8] text-xs"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                          Validity
                        </label>
                        <input
                          type="text"
                          value={bundleValidity}
                          onChange={(e) => setBundleValidity(e.target.value)}
                          placeholder="30 Days"
                          className="w-full h-9 px-2.5 rounded-xl bg-[#F4F6F8] text-xs"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                          Wholesale Cost (₦)
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={bundleWholesale}
                          onChange={(e) => setBundleWholesale(e.target.value)}
                          placeholder="500"
                          className="w-full h-9 px-2.5 rounded-xl bg-[#F4F6F8] text-xs tabular-nums"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                          Customer Retail Price (₦)
                        </label>
                        <input
                          type="number"
                          min={50}
                          value={bundleRetail}
                          onChange={(e) => setBundleRetail(e.target.value)}
                          placeholder="600"
                          className="w-full h-9 px-2.5 rounded-xl bg-[#F4F6F8] text-xs tabular-nums"
                        />
                      </div>

                      <div>
                        <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                          Category
                        </label>
                        <select
                          value={bundleCategory}
                          onChange={(e) =>
                            setBundleCategory(
                              e.target.value as AdminCustomDataBundle['category']
                            )
                          }
                          className="w-full h-9 px-2.5 rounded-xl bg-[#F4F6F8] text-xs font-semibold"
                        >
                          <option value="Hot">Hot</option>
                          <option value="Daily">Daily</option>
                          <option value="Weekly">Weekly</option>
                          <option value="Monthly">Monthly</option>
                          <option value="Mega">Mega</option>
                        </select>
                      </div>

                      <div className="col-span-2 sm:col-span-3">
                        <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                          Provider Plan / Variation Code (from Flutterwave / VTpass / ClubKonnect)
                        </label>
                        <input
                          type="text"
                          value={bundlePlanCode}
                          onChange={(e) => setBundlePlanCode(e.target.value)}
                          placeholder="e.g. MD136 or mtn-2000mb-30days"
                          className="w-full h-9 px-2.5 rounded-xl bg-[#F4F6F8] text-xs"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-xs font-semibold text-emerald-700">
                        {previewProfit !== null
                          ? `Estimated Profit per Sale: ${formatNaira(previewProfit)}`
                          : 'Enter prices to preview profit'}
                      </span>
                      <button
                        type="submit"
                        disabled={savingBundle}
                        className="px-4 h-9 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold flex items-center gap-1.5"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {savingBundle ? 'Saving...' : 'Save Data Bundle'}
                      </button>
                    </div>
                  </form>

                  {/* Bundle List */}
                  <div className="bg-white rounded-2xl border border-gray-100 overflow-hidden">
                    {overview.settings.customDataBundles.length === 0 ? (
                      <div className="p-6 text-center text-xs text-gray-500">
                        No custom data bundles added yet. Live plans from your connected VTU API
                        automatically appear with your network markup rules applied.
                      </div>
                    ) : (
                      <div className="divide-y divide-gray-100">
                        {overview.settings.customDataBundles.map((b) => (
                          <div
                            key={b.id}
                            className="p-3.5 flex items-center justify-between gap-3"
                          >
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="px-2 py-0.5 rounded-md bg-[#F5EBDD] text-[#9C6230] text-[11px] font-bold uppercase">
                                  {b.carrier}
                                </span>
                                <span className="text-xs font-bold text-[#1A1D23]">
                                  {b.size} ({b.validity})
                                </span>
                                <span className="text-[11px] text-gray-400">{b.category}</span>
                              </div>
                              <div className="text-[11.5px] text-gray-500 mt-0.5 tabular-nums">
                                Cost: {formatNaira(b.wholesalePrice)} · Retail:{' '}
                                {formatNaira(b.retailPrice)} · Profit:{' '}
                                <span className="text-emerald-700 font-semibold">
                                  {formatNaira(b.retailPrice - b.wholesalePrice)}
                                </span>
                                {b.providerPlanCode ? ` · Code: ${b.providerPlanCode}` : ''}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => void handleToggleBundle(b)}
                                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                                  b.enabled
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : 'bg-gray-100 text-gray-500'
                                }`}
                              >
                                {b.enabled ? 'Enabled' : 'Disabled'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteBundle(b.id)}
                                aria-label="Delete bundle"
                                className="w-8 h-8 rounded-lg hover:bg-red-50 text-red-500 flex items-center justify-center"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {activeTab === 'marketplace' && mktOverview && (
                <div className="space-y-4">
                  {/* Marketplace Moderation KPI Strip */}
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                    {[
                      { label: 'Pending Vendors', val: mktOverview.summary.pendingVendors, tone: 'amber' },
                      { label: 'Verified Stores', val: mktOverview.summary.approvedVendors, tone: 'emerald' },
                      { label: 'Pending Products', val: mktOverview.summary.pendingProducts, tone: 'amber' },
                      { label: 'Live Published', val: mktOverview.summary.publishedProducts, tone: 'emerald' },
                      { label: 'Active Deliveries', val: mktOverview.summary.activeOrders, tone: 'blue' },
                      { label: 'Paid Orders', val: mktOverview.summary.completedOrders, tone: 'slate' },
                    ].map((stat) => (
                      <div
                        key={stat.label}
                        className="bg-white rounded-2xl p-3 border border-gray-100"
                      >
                        <div className="text-[11px] font-semibold text-gray-500">{stat.label}</div>
                        <div
                          className={`mt-1 text-xl font-extrabold tabular-nums ${
                            stat.tone === 'amber'
                              ? 'text-amber-700'
                              : stat.tone === 'emerald'
                              ? 'text-emerald-700'
                              : stat.tone === 'blue'
                              ? 'text-blue-700'
                              : 'text-[#1A1D23]'
                          }`}
                        >
                          {stat.val}
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Sub-Navigation */}
                  <div className="bg-white rounded-2xl p-1.5 border border-gray-100 flex items-center gap-1.5 overflow-x-auto">
                    {(
                      [
                        {
                          id: 'vendors',
                          label: `Vendor Proofs (${mktOverview.applications.length})`,
                          icon: ShieldCheck,
                        },
                        {
                          id: 'products',
                          label: `Product Moderation & Publish (${mktOverview.products.length})`,
                          icon: ShoppingBag,
                        },
                        {
                          id: 'orders',
                          label: `Orders & Live GPS (${mktOverview.orders.length})`,
                          icon: PackageCheck,
                        },
                      ] as const
                    ).map((sub) => {
                      const Icon = sub.icon;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() => setMktSubTab(sub.id)}
                          className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                            mktSubTab === sub.id
                              ? 'bg-[#BA7E44] text-white'
                              : 'text-gray-600 hover:bg-gray-50'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                          {sub.label}
                        </button>
                      );
                    })}
                  </div>

                  {/* Sub-Tab 1: Vendor Proof Verification */}
                  {mktSubTab === 'vendors' && (
                    <div className="space-y-3">
                      {mktOverview.applications.length === 0 ? (
                        <div className="bg-white rounded-2xl p-8 text-center text-xs text-gray-500 border border-gray-100">
                          No vendor applications submitted yet. Users applying on the Marketplace Sell tab appear here with their ID &amp; storefront proofs.
                        </div>
                      ) : (
                        mktOverview.applications.map((app) => {
                          const key = `v_${app.normalizedPhone}`;
                          const busy = mktActionKey === key;
                          return (
                            <div
                              key={app.normalizedPhone}
                              className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div>
                                  <div className="flex items-center gap-2 flex-wrap">
                                    <Store className="w-4 h-4 text-[#BA7E44]" />
                                    <span className="text-sm font-extrabold text-[#1A1D23]">
                                      {app.storeName}
                                    </span>
                                    <span
                                      className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-bold uppercase ${
                                        app.status === 'approved'
                                          ? 'bg-emerald-50 text-emerald-700'
                                          : app.status === 'rejected'
                                          ? 'bg-red-50 text-red-700'
                                          : 'bg-amber-50 text-amber-800'
                                      }`}
                                    >
                                      {app.status}
                                    </span>
                                  </div>
                                  <div className="text-[11.5px] text-gray-500 mt-1">
                                    Owner: <strong>{app.ownerName}</strong> · Category: <strong>{app.category}</strong> · ID: <strong>{app.idType}</strong> ({app.idNumberMasked})
                                  </div>
                                  <div className="text-[11.5px] text-gray-600 mt-0.5">
                                    Address: {app.businessAddress}
                                  </div>
                                  {typeof app.pickupLat === 'number' && typeof app.pickupLng === 'number' && (
                                    <a
                                      href={`https://www.google.com/maps/search/?api=1&query=${app.pickupLat},${app.pickupLng}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1 text-[11px] font-bold text-[#9C6230] hover:underline mt-1"
                                    >
                                      <MapPin className="w-3 h-3" />
                                      Store GPS: {app.pickupLat.toFixed(5)}, {app.pickupLng.toFixed(5)}
                                      <ExternalLink className="w-3 h-3" />
                                    </a>
                                  )}
                                </div>

                                <div className="text-[11px] text-gray-400">
                                  Applied {new Date(app.submittedAt).toLocaleString()}
                                </div>
                              </div>

                              {app.businessDescription && (
                                <p className="text-xs text-gray-600 bg-[#F8FAFC] rounded-xl px-3 py-2">
                                  {app.businessDescription}
                                </p>
                              )}

                              {/* Proof Images Preview */}
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setProofLightbox({
                                      title: `${app.storeName} — ${app.idType} Identity Proof`,
                                      url: app.idDocImageDataUrl,
                                    })
                                  }
                                  className="text-left rounded-xl border border-gray-200 p-2 hover:border-[#BA7E44] transition-colors bg-[#FAF7F2]"
                                >
                                  <div className="flex items-center justify-between text-[11px] font-bold text-gray-700 mb-1.5">
                                    <span>1. Government ID / CAC Proof</span>
                                    <span className="inline-flex items-center gap-1 text-[#9C6230]">
                                      <Eye className="w-3.5 h-3.5" /> Inspect
                                    </span>
                                  </div>
                                  <img
                                    src={app.idDocImageDataUrl}
                                    alt="Vendor ID proof"
                                    className="w-full h-32 object-cover rounded-lg bg-white"
                                  />
                                </button>

                                <button
                                  type="button"
                                  onClick={() =>
                                    setProofLightbox({
                                      title: `${app.storeName} — Storefront / Inventory Proof`,
                                      url: app.storeProofImageDataUrl,
                                    })
                                  }
                                  className="text-left rounded-xl border border-gray-200 p-2 hover:border-[#BA7E44] transition-colors bg-[#FAF7F2]"
                                >
                                  <div className="flex items-center justify-between text-[11px] font-bold text-gray-700 mb-1.5">
                                    <span>2. Storefront / Stock Proof</span>
                                    <span className="inline-flex items-center gap-1 text-[#9C6230]">
                                      <Eye className="w-3.5 h-3.5" /> Inspect
                                    </span>
                                  </div>
                                  <img
                                    src={app.storeProofImageDataUrl}
                                    alt="Storefront proof"
                                    className="w-full h-32 object-cover rounded-lg bg-white"
                                  />
                                </button>
                              </div>

                              {app.rejectionReason && (
                                <div className="text-[11.5px] text-red-700 bg-red-50 border border-red-100 rounded-xl px-3 py-2">
                                  Last rejection note: {app.rejectionReason}
                                </div>
                              )}

                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <input
                                  type="text"
                                  value={mktReasonById[key] || ''}
                                  onChange={(e) =>
                                    setMktReasonById((prev) => ({ ...prev, [key]: e.target.value }))
                                  }
                                  placeholder="Optional approval/rejection note for vendor..."
                                  className="flex-1 min-w-[200px] h-9 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                                />
                                <button
                                  type="button"
                                  disabled={busy || app.status === 'approved'}
                                  onClick={() => void handleDecideVendor(app.normalizedPhone, 'approve')}
                                  className="px-4 h-9 rounded-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  {app.status === 'approved' ? 'Verified Vendor' : 'Approve & Unlock Upload'}
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void handleDecideVendor(app.normalizedPhone, 'reject')}
                                  className="px-4 h-9 rounded-full bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold inline-flex items-center gap-1"
                                >
                                  <XCircle className="w-3.5 h-3.5" />
                                  Reject / Revoke
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}

                  {/* Sub-Tab 2: Product Moderation & Admin Direct Publish */}
                  {mktSubTab === 'products' && (
                    <div className="space-y-4">
                      {/* Admin Direct Publish Verified Product */}
                      <form
                        onSubmit={handleAdminDirectPublish}
                        className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <h3 className="text-sm font-bold text-[#1A1D23] flex items-center gap-1.5">
                              <Plus className="w-4 h-4 text-[#BA7E44]" />
                              Admin Direct Publish Product
                            </h3>
                            <p className="text-[11.5px] text-gray-500">
                              Publish a verified product directly to the public Marketplace for any Admin-approved vendor.
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                          <div>
                            <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                              Approved Vendor *
                            </label>
                            <select
                              value={directVendorPhone}
                              onChange={(e) => setDirectVendorPhone(e.target.value)}
                              className="w-full h-9 px-2.5 rounded-xl bg-[#F4F6F8] text-xs font-semibold"
                            >
                              <option value="">-- Select verified vendor --</option>
                              {mktOverview.applications
                                .filter((a) => a.status === 'approved')
                                .map((a) => (
                                  <option key={a.normalizedPhone} value={a.normalizedPhone}>
                                    {a.storeName} ({a.normalizedPhone})
                                  </option>
                                ))}
                            </select>
                          </div>
                          <div>
                            <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                              Product Title *
                            </label>
                            <input
                              type="text"
                              value={directTitle}
                              onChange={(e) => setDirectTitle(e.target.value)}
                              placeholder="e.g. Samsung Galaxy Buds Pro"
                              className="w-full h-9 px-3 rounded-xl bg-[#F4F6F8] text-xs"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                              Category
                            </label>
                            <input
                              type="text"
                              value={directCategory}
                              onChange={(e) => setDirectCategory(e.target.value)}
                              className="w-full h-9 px-3 rounded-xl bg-[#F4F6F8] text-xs"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                              Price (₦) *
                            </label>
                            <input
                              type="number"
                              min={100}
                              value={directPrice}
                              onChange={(e) => setDirectPrice(e.target.value)}
                              placeholder="25000"
                              className="w-full h-9 px-3 rounded-xl bg-[#F4F6F8] text-xs tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                              Stock Qty
                            </label>
                            <input
                              type="number"
                              min={1}
                              value={directStock}
                              onChange={(e) => setDirectStock(e.target.value)}
                              className="w-full h-9 px-3 rounded-xl bg-[#F4F6F8] text-xs tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-semibold text-gray-500 block mb-1">
                              Product Image (Optional)
                            </label>
                            <div className="flex items-center gap-2">
                              <label className="flex-1 h-9 px-3 rounded-xl bg-[#F5EBDD] hover:bg-[#EBDDC9] text-[#9C6230] text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer">
                                {uploadingDirectImage ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Upload className="w-3.5 h-3.5" />
                                )}
                                {uploadingDirectImage
                                  ? 'Uploading...'
                                  : directImageDataUrl
                                  ? 'Photo Uploaded'
                                  : 'Upload Photo'}
                                <input
                                  type="file"
                                  accept="image/*"
                                  onChange={handleDirectPublishImage}
                                  className="hidden"
                                />
                              </label>
                              {directImageDataUrl && (
                                <img
                                  src={directImageDataUrl}
                                  alt="Preview"
                                  referrerPolicy="no-referrer"
                                  className="w-9 h-9 rounded-lg object-cover border border-gray-200 shrink-0"
                                />
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <input
                            type="text"
                            value={directDescription}
                            onChange={(e) => setDirectDescription(e.target.value)}
                            placeholder="Description / specs..."
                            className="w-full h-9 px-3 rounded-xl bg-[#F4F6F8] text-xs"
                          />
                          <input
                            type="text"
                            value={directDeliveryNote}
                            onChange={(e) => setDirectDeliveryNote(e.target.value)}
                            placeholder="Delivery & inspection terms..."
                            className="w-full h-9 px-3 rounded-xl bg-[#F4F6F8] text-xs"
                          />
                        </div>

                        <div className="flex justify-end">
                          <button
                            type="submit"
                            disabled={publishingDirect || uploadingDirectImage}
                            className="px-4 h-9 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
                          >
                            {publishingDirect ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            Publish Product Live
                          </button>
                        </div>
                      </form>

                      {/* Product Moderation Queue */}
                      {mktOverview.products.length === 0 ? (
                        <div className="bg-white rounded-2xl p-8 text-center text-xs text-gray-500 border border-gray-100">
                          No vendor products submitted yet.
                        </div>
                      ) : (
                        <div className="space-y-3">
                          {mktOverview.products.map((prod) => {
                            const key = `p_${prod.id}`;
                            const busy = mktActionKey === key;
                            return (
                              <div
                                key={prod.id}
                                className="bg-white rounded-2xl p-4 border border-gray-100 flex flex-col sm:flex-row gap-3.5"
                              >
                                <div className="w-full sm:w-28 h-28 rounded-xl bg-[#F4F6F8] overflow-hidden shrink-0">
                                  {prod.imageDataUrl ? (
                                    <img
                                      src={prod.imageDataUrl}
                                      alt={prod.title}
                                      referrerPolicy="no-referrer"
                                      className="w-full h-full object-cover cursor-pointer"
                                      onClick={() =>
                                        setProofLightbox({ title: prod.title, url: prod.imageDataUrl || '' })
                                      }
                                    />
                                  ) : (
                                    <div className="w-full h-full flex items-center justify-center text-gray-400">
                                      <ShoppingBag className="w-7 h-7" />
                                    </div>
                                  )}
                                </div>

                                <div className="flex-1 min-w-0 space-y-2">
                                  <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div>
                                      <div className="flex items-center gap-2 flex-wrap">
                                        <span className="text-sm font-extrabold text-[#1A1D23]">
                                          {prod.title}
                                        </span>
                                        <span
                                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                            prod.status === 'approved'
                                              ? 'bg-emerald-50 text-emerald-700'
                                              : prod.status === 'rejected'
                                              ? 'bg-red-50 text-red-700'
                                              : 'bg-amber-50 text-amber-800'
                                          }`}
                                        >
                                          {prod.status === 'approved' ? 'Published Live' : prod.status}
                                        </span>
                                      </div>
                                      <div className="text-[11.5px] text-gray-500 mt-0.5">
                                        Store: <strong>{prod.storeName}</strong> · Category: {prod.category}
                                      </div>
                                    </div>
                                    <div className="text-right">
                                      <div className="text-sm font-extrabold text-[#BA7E44] tabular-nums">
                                        {formatNaira(prod.price)}
                                      </div>
                                      <div className="text-[11px] text-gray-500">Stock: {prod.stock}</div>
                                    </div>
                                  </div>

                                  {prod.description && (
                                    <p className="text-xs text-gray-600">{prod.description}</p>
                                  )}
                                  {prod.deliveryNote && (
                                    <div className="text-[11px] text-[#9C6230] bg-[#FAF7F2] px-2.5 py-1 rounded-lg inline-block">
                                      {prod.deliveryNote}
                                    </div>
                                  )}

                                  <div className="flex flex-wrap items-center gap-2 pt-1">
                                    <input
                                      type="text"
                                      value={mktReasonById[key] || ''}
                                      onChange={(e) =>
                                        setMktReasonById((prev) => ({
                                          ...prev,
                                          [key]: e.target.value,
                                        }))
                                      }
                                      placeholder="Optional moderation note..."
                                      className="flex-1 min-w-[180px] h-8 px-2.5 rounded-xl bg-[#F4F6F8] text-xs outline-none"
                                    />
                                    {prod.status !== 'approved' && (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleDecideProduct(prod.id, 'approve')}
                                        className="px-3.5 h-8 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1"
                                      >
                                        <CheckCircle2 className="w-3.5 h-3.5" />
                                        Approve &amp; Publish
                                      </button>
                                    )}
                                    {prod.status === 'approved' && (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void handleDecideProduct(prod.id, 'unpublish')}
                                        className="px-3.5 h-8 rounded-full bg-amber-100 hover:bg-amber-200 text-amber-900 text-xs font-bold"
                                      >
                                        Unpublish
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleDecideProduct(prod.id, 'reject')}
                                      className="px-3.5 h-8 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-bold"
                                    >
                                      Reject
                                    </button>
                                    {confirmDeleteProductId === prod.id ? (
                                      <div className="inline-flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => void handleDeleteMarketplaceProduct(prod.id)}
                                          className="px-3 h-8 rounded-full bg-red-600 hover:bg-red-700 text-white text-xs font-bold inline-flex items-center gap-1"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                          Confirm Delete
                                        </button>
                                        <button
                                          type="button"
                                          disabled={busy}
                                          onClick={() => setConfirmDeleteProductId(null)}
                                          className="px-2.5 h-8 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold"
                                        >
                                          Cancel
                                        </button>
                                      </div>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => setConfirmDeleteProductId(prod.id)}
                                        className="px-3.5 h-8 rounded-full bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold inline-flex items-center gap-1"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                        Delete
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Sub-Tab 3: Marketplace Orders & Live Locations */}
                  {mktSubTab === 'orders' && (
                    <div className="space-y-3">
                      {mktOverview.orders.length === 0 ? (
                        <div className="bg-white rounded-2xl p-8 text-center text-xs text-gray-500 border border-gray-100">
                          No Marketplace orders placed yet.
                        </div>
                      ) : (
                        mktOverview.orders.map((ord) => (
                          <div
                            key={ord.id}
                            className="bg-white rounded-2xl p-4 border border-gray-100 flex flex-wrap items-start justify-between gap-3"
                          >
                            <div className="space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-mono font-bold text-[#9C6230]">
                                  {ord.id}
                                </span>
                                <span className="text-sm font-extrabold text-[#1A1D23]">
                                  {ord.productTitle} (x{ord.quantity})
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                    ord.status === 'delivered_paid'
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : ord.status === 'cancelled'
                                      ? 'bg-red-50 text-red-700'
                                      : 'bg-blue-50 text-blue-700'
                                  }`}
                                >
                                  {ord.status.replace(/_/g, ' ')}
                                </span>
                              </div>
                              <div className="text-[11.5px] text-gray-600">
                                Buyer: <strong>{ord.buyerName}</strong> ({ord.buyerPhone}) → Store: <strong>{ord.storeName}</strong> ({ord.vendorPhone})
                              </div>
                              <div className="text-[11.5px] text-gray-500">
                                Address note: {ord.deliveryAddressNote}
                              </div>
                              <div className="flex items-center gap-3 flex-wrap pt-0.5">
                                <span
                                  className={`text-[11px] font-semibold ${
                                    ord.liveLocation.active ? 'text-emerald-700' : 'text-gray-500'
                                  }`}
                                >
                                  {ord.liveLocation.active
                                    ? '🟢 Live GPS Sharing Active'
                                    : '⚪ Live GPS Paused'}
                                </span>
                                <a
                                  href={`https://www.google.com/maps/search/?api=1&query=${ord.liveLocation.lat ?? 0},${ord.liveLocation.lng}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[11px] font-bold text-[#9C6230] hover:underline"
                                >
                                  <MapPin className="w-3.5 h-3.5" />
                                  {(ord.liveLocation.lat ?? 0).toFixed(5)}, {(ord.liveLocation.lng ?? 0).toFixed(5)}
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              </div>
                            </div>

                            <div className="text-right">
                              <div className="text-base font-extrabold text-[#1A1D23] tabular-nums">
                                {formatNaira(ord.totalAmount)}
                              </div>
                              <div
                                className={`text-[11px] font-bold ${
                                  ord.buyerPaidAt
                                    ? 'text-emerald-700'
                                    : 'text-amber-700'
                                }`}
                              >
                                {ord.buyerPaidAt
                                  ? 'Paid via Balance'
                                  : 'Unpaid · Pay on Delivery'}
                              </div>
                              {ord.paymentReference && (
                                <div className="text-[10.5px] font-mono text-gray-400 mt-0.5">
                                  {ord.paymentReference}
                                </div>
                              )}
                            </div>
                          </div>
                        ))
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* Proof Document Lightbox */}
      {proofLightbox && (
        <div
          className="fixed inset-0 z-[70] bg-black/80 flex items-center justify-center p-4"
          onClick={() => setProofLightbox(null)}
        >
          <div
            className="w-full max-w-2xl bg-white rounded-3xl overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-[#1A1D23] truncate">{proofLightbox.title}</span>
              <button
                type="button"
                onClick={() => setProofLightbox(null)}
                className="w-8 h-8 rounded-full bg-gray-100 hover:bg-gray-200 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-3 bg-[#111827] flex items-center justify-center max-h-[75vh]">
              <img
                src={proofLightbox.url}
                alt={proofLightbox.title}
                referrerPolicy="no-referrer"
                className="max-h-[70vh] w-auto object-contain rounded-xl"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
