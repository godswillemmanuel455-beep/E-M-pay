import React, { useEffect, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Copy,
  Gift,
  HelpCircle,
  Info,
  Loader2,
  MoreHorizontal,
  Share2,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Ticket,
  Users,
  X,
  Zap,
} from 'lucide-react';
import { formatNaira } from '../data/initialState';
import type { ModalType, UserProfile } from '../types/banking';
import {
  fetchMyReferralsApi,
  fetchRewardsPromoApi,
  type PromoOfferCard,
  type ReferralDashboardData,
  type RewardsPromoSettings,
} from '../utils/authApi';

interface RewardsViewProps {
  cashbackBalance: number;
  checkedInToday: boolean;
  profile?: UserProfile;
  onClaimDailyCheckIn: () => void;
  onRedeemCashback: () => void;
  onOpenModal: (modal: ModalType) => void;
  onNotify?: (msg: string) => void;
  onSwitchTab?: (tab: 'home' | 'rewards' | 'wealth' | 'cards' | 'me') => void;
}

type VoucherTab = 'Airtime' | 'Data' | 'Betting' | 'Savings';

export const RewardsView: React.FC<RewardsViewProps> = ({
  cashbackBalance,
  profile,
  onOpenModal,
  onNotify,
  onSwitchTab,
}) => {
  const [activeTab, setActiveTab] = useState<VoucherTab>('Airtime');
  const [showAllBonus, setShowAllBonus] = useState(false);
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showXmasModal, setShowXmasModal] = useState(false);
  const [xmasUnwrapped, setXmasUnwrapped] = useState(false);
  const [unwrapping, setUnwrapping] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [referralData, setReferralData] = useState<Partial<ReferralDashboardData> | null>(null);

  // Live Promo Settings loaded from server/admin
  const [promoSettings, setPromoSettings] = useState<RewardsPromoSettings>({
    activePromo: 'invite',
    bannerVisible: true,
    inviteHeadline: '₦7,200 CASH!',
    inviteSubtext: 'Get your friends in and win up to',
    inviteButtonText: 'Share Now',
    inviteBonusAmount: 7200,
    perReferralBonus: 1200,
    refereeWelcomeBonus: 500,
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
    promoOffers: [],
  });

  useEffect(() => {
    const refreshRewardsData = () => {
      void fetchRewardsPromoApi().then((res) => {
        if (res.ok && res.data.promoSettings) {
          setPromoSettings(res.data.promoSettings);
        }
      });
      void fetchMyReferralsApi().then((res) => {
        if (res.ok) {
          setReferralData(res.data);
        }
      });
    };

    refreshRewardsData();
    const handleLiveSync = () => refreshRewardsData();
    window.addEventListener('fastdl:live_update', handleLiveSync);
    return () => window.removeEventListener('fastdl:live_update', handleLiveSync);
  }, [profile?.normalizedPhone]);

  const handleOfferAction = (action: PromoOfferCard['targetAction']) => {
    if (action === 'invitation') {
      setShowShareModal(true);
    } else if (action === 'airtime' || action === 'data' || action === 'betting' || action === 'tv') {
      onOpenModal({ kind: 'bills', service: action });
    } else if (action === 'wealth') {
      if (onSwitchTab) onSwitchTab('wealth');
    } else if (action === 'add-money') {
      onOpenModal({ kind: 'add-money' });
    }
  };

  const referralCode =
    referralData?.referralCode ||
    profile?.referralCode ||
    `FDL${(profile?.firstName || 'FD').slice(0, 2).toUpperCase()}${(profile?.accountNumber || '000000').slice(-6)}`;
  const originUrl = typeof window !== 'undefined' ? window.location.origin : 'https://fastdl.bank';
  const referralLink =
    referralData?.referralLink || `${originUrl}/?ref=${encodeURIComponent(referralCode)}`;
  const perReferralBonus = referralData?.perReferralBonus ?? promoSettings.perReferralBonus ?? 1200;
  const refereeWelcomeBonus =
    referralData?.refereeWelcomeBonus ?? promoSettings.refereeWelcomeBonus ?? 500;
  const invitedCount = referralData?.invitedCount ?? 0;
  const totalBonusEarned = referralData?.totalBonusEarned ?? 0;
  const maxGoalBonus = Math.max(perReferralBonus * 6, promoSettings.inviteBonusAmount || 7200);
  const progressPct = Math.min(100, Math.round((totalBonusEarned / Math.max(1, maxGoalBonus)) * 100));

  const handleCopyReferral = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(referralLink);
      setCopiedLink(true);
      if (onNotify) onNotify('Referral link copied to clipboard!');
      setTimeout(() => setCopiedLink(false), 2000);
    }
  };

  const handleUseVoucher = (tab: VoucherTab) => {
    if (tab === 'Airtime') {
      if (onNotify) onNotify(`₦${promoSettings.hotVoucherAmount} Airtime voucher applied!`);
      onOpenModal({ kind: 'bills', service: 'airtime' });
    } else if (tab === 'Data') {
      if (onNotify) onNotify(`₦${promoSettings.dataVoucherAmount ?? 50} Data voucher applied!`);
      onOpenModal({ kind: 'bills', service: 'data' });
    } else if (tab === 'Betting') {
      if (onNotify) onNotify(`₦${promoSettings.bettingVoucherAmount ?? 100} Betting discount ready!`);
      onOpenModal({ kind: 'bills', service: 'betting' });
    } else if (tab === 'Savings') {
      if (onNotify) onNotify('Opening FastDL Wealth & Savings with bonus return!');
      if (onSwitchTab) {
        onSwitchTab('wealth');
      } else {
        onOpenModal({ kind: 'add-money' });
      }
    }
  };

  const handleUnwrapXmas = () => {
    if (unwrapping || xmasUnwrapped) return;
    setUnwrapping(true);
    setTimeout(() => {
      setUnwrapping(false);
      setXmasUnwrapped(true);
      if (onNotify) {
        onNotify(
          `🎉 ₦${(promoSettings.xmasBonusAmount || 5000).toLocaleString()} Holiday Bonus Vouchers claimed to your FastDL Bank account!`
        );
      }
    }, 1000);
  };

  // Vouchers per category controlled by Admin
  const voucherData: Record<VoucherTab, { amount: number; title: string; minSpend: number }> = {
    Airtime: {
      amount: promoSettings.hotVoucherAmount || 10,
      title: 'Airtime Voucher',
      minSpend: 500,
    },
    Data: {
      amount: promoSettings.dataVoucherAmount ?? 50,
      title: 'Data Bundle Voucher',
      minSpend: 1000,
    },
    Betting: {
      amount: promoSettings.bettingVoucherAmount ?? 100,
      title: 'Betting Wallet Voucher',
      minSpend: 2000,
    },
    Savings: {
      amount: promoSettings.savingsVoucherAmount ?? 500,
      title: 'Target Savings Bonus',
      minSpend: 3000,
    },
  };

  const activeVoucher = voucherData[activeTab];

  return (
    <div className="w-full pb-10 select-none animate-fadeIn">
      {/* Top Header Bar matching Screenshot */}
      <div className="px-4 pt-3 pb-2 flex items-center justify-between">
        <h1 className="text-[26px] font-black text-[#1A1D23] tracking-tight">
          Rewards
        </h1>
        <button
          type="button"
          onClick={() => setShowMoreMenu(true)}
          className="w-9 h-9 rounded-full bg-white hover:bg-gray-100 text-[#1A1D23] flex items-center justify-center border border-gray-200/80 shadow-xs transition-colors"
          aria-label="Rewards options"
        >
          <MoreHorizontal className="w-5 h-5" />
        </button>
      </div>

      <div className="px-4 space-y-4 max-w-xl mx-auto">
        {/* SECTION 1: Hot Vouchers matching Screenshot */}
        <div className="space-y-2">
          <div className="flex items-center gap-1.5 px-0.5">
            <span className="text-[14px] font-bold text-[#1A1D23]">Hot Vouchers</span>
            <span className="inline-flex items-center justify-center w-4 h-4 rounded bg-[#BA7E44]/15 text-[#BA7E44] text-[10px] font-bold">
              ₦
            </span>
          </div>

          <div className="bg-white rounded-[20px] p-4 shadow-[0_2px_8px_rgba(15,23,42,0.03)] border border-gray-100/80 space-y-3.5">
            {/* Voucher Category Tabs */}
            <div className="flex items-center gap-6 text-[14px] font-medium border-b border-gray-100 pb-2">
              {(['Airtime', 'Data', 'Betting', 'Savings'] as VoucherTab[]).map((tab) => {
                const isActive = activeTab === tab;
                return (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setActiveTab(tab)}
                    className={`relative pb-1.5 transition-colors ${
                      isActive ? 'font-bold text-[#1A1D23]' : 'text-gray-400 hover:text-gray-600'
                    }`}
                  >
                    {tab}
                    {isActive && (
                      <span className="absolute bottom-0 left-0 right-0 h-[2.5px] bg-[#BA7E44] rounded-full" />
                    )}
                  </button>
                );
              })}
            </div>

            {/* Perforated Voucher Ticket Card matching Screenshot */}
            <div className="relative rounded-[16px] bg-[#FAF5EE] border border-[#EBDDC9] p-3.5 flex items-center justify-between overflow-hidden">
              {/* Perforation left notch */}
              <div className="absolute -left-2 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white border-r border-[#EBDDC9]" />
              {/* Perforation right notch */}
              <div className="absolute -right-2 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-white border-l border-[#EBDDC9]" />

              <div className="flex items-center gap-4 min-w-0 pl-1">
                {/* Left Ticket Amount Section */}
                <div className="pr-3.5 border-r border-dashed border-[#BA7E44]/35 shrink-0">
                  <div className="text-[22px] font-black text-[#1A1D23] font-mono-tabular leading-none">
                    ₦{activeVoucher.amount}
                  </div>
                </div>

                {/* Center Voucher Info */}
                <div className="min-w-0">
                  <div className="text-[13.5px] font-bold text-[#1A1D23] truncate">
                    {activeVoucher.title}
                  </div>
                  <div className="text-[11.5px] text-gray-500 mt-0.5 font-mono-tabular">
                    ₦{activeVoucher.minSpend} available
                  </div>
                </div>
              </div>

              {/* Right Use Action */}
              <button
                type="button"
                onClick={() => handleUseVoucher(activeTab)}
                className="shrink-0 h-8 px-4 rounded-full bg-[#1A1D23] hover:bg-black text-white text-[12px] font-bold transition-all shadow-xs active:scale-95"
              >
                Use
              </button>
            </div>
          </div>
        </div>

        {/* SECTION 2: Daily Bonus matching Screenshot */}
        <div className="space-y-2">
          <div className="text-[14px] font-bold text-[#1A1D23] px-0.5">Daily Bonus</div>

          <div className="bg-white rounded-[20px] p-4 shadow-[0_2px_8px_rgba(15,23,42,0.03)] border border-gray-100/80 divide-y divide-gray-100">
            {/* Item 1: Glo Airtime */}
            <div className="py-3 first:pt-1 last:pb-1 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {/* Custom Cash Notes Bundle SVG */}
                <div className="w-11 h-11 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 shadow-xs border border-emerald-100">
                  <svg className="w-7 h-7" viewBox="0 0 32 32" fill="none">
                    <rect x="3" y="10" width="22" height="13" rx="2" fill="#2E7D32" />
                    <rect x="5" y="8" width="22" height="13" rx="2" fill="#43A047" />
                    <rect x="7" y="6" width="22" height="13" rx="2" fill="#66BB6A" />
                    <circle cx="18" cy="12.5" r="3.5" fill="#C8E6C9" />
                    <rect x="15" y="5" width="6" height="15" fill="#1B5E20" opacity="0.25" />
                  </svg>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[14px] font-bold text-[#1A1D23]">Glo Airtime</span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600">
                      <span className="w-3.5 h-3.5 rounded-full bg-amber-400 text-amber-950 font-bold flex items-center justify-center text-[9px] shadow-xs">
                        ₦
                      </span>
                      +Up to {promoSettings.gloCashbackPercent}%
                    </span>
                  </div>
                  <p className="text-[12px] text-gray-500 mt-0.5 truncate">
                    Buy Airtime and get up to {promoSettings.gloCashbackPercent}% Cashback
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenModal({ kind: 'bills', service: 'airtime' })}
                className="shrink-0 h-8 px-5 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-[12px] font-bold shadow-xs active:scale-95 transition-all"
              >
                Go
              </button>
            </div>

            {/* Item 2: 9 Mobile Airtime */}
            <div className="py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-lime-50 text-lime-700 flex items-center justify-center shrink-0 shadow-xs border border-lime-100">
                  <svg className="w-7 h-7" viewBox="0 0 32 32" fill="none">
                    <rect x="3" y="10" width="22" height="13" rx="2" fill="#4D6B10" />
                    <rect x="5" y="8" width="22" height="13" rx="2" fill="#689F38" />
                    <rect x="7" y="6" width="22" height="13" rx="2" fill="#8BC34A" />
                    <circle cx="18" cy="12.5" r="3.5" fill="#DCEDC8" />
                    <rect x="15" y="5" width="6" height="15" fill="#33691E" opacity="0.25" />
                  </svg>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[14px] font-bold text-[#1A1D23]">9 Mobile Airtime</span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600">
                      <span className="w-3.5 h-3.5 rounded-full bg-amber-400 text-amber-950 font-bold flex items-center justify-center text-[9px] shadow-xs">
                        ₦
                      </span>
                      +Up to {promoSettings.nineMobileCashbackPercent}%
                    </span>
                  </div>
                  <p className="text-[12px] text-gray-500 mt-0.5 truncate">
                    Buy Airtime and get up to {promoSettings.nineMobileCashbackPercent}% Cashback
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenModal({ kind: 'bills', service: 'airtime' })}
                className="shrink-0 h-8 px-5 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-[12px] font-bold shadow-xs active:scale-95 transition-all"
              >
                Go
              </button>
            </div>

            {/* Item 3: MTN / Airtel Airtime */}
            <div className="py-3 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0 shadow-xs border border-amber-100">
                  <svg className="w-7 h-7" viewBox="0 0 32 32" fill="none">
                    <rect x="3" y="10" width="22" height="13" rx="2" fill="#B78103" />
                    <rect x="5" y="8" width="22" height="13" rx="2" fill="#F59E0B" />
                    <rect x="7" y="6" width="22" height="13" rx="2" fill="#FBBF24" />
                    <circle cx="18" cy="12.5" r="3.5" fill="#FEF3C7" />
                    <rect x="15" y="5" width="6" height="15" fill="#78350F" opacity="0.25" />
                  </svg>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-[14px] font-bold text-[#1A1D23]">MTN/Airtel ...</span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600">
                      <span className="w-3.5 h-3.5 rounded-full bg-amber-400 text-amber-950 font-bold flex items-center justify-center text-[9px] shadow-xs">
                        ₦
                      </span>
                      +Up to {promoSettings.mtnAirtelCashbackPercent}%
                    </span>
                  </div>
                  <p className="text-[12px] text-gray-500 mt-0.5 truncate">
                    Buy Airtime and get up to {promoSettings.mtnAirtelCashbackPercent}% Cashback
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenModal({ kind: 'bills', service: 'airtime' })}
                className="shrink-0 h-8 px-5 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-[12px] font-bold shadow-xs active:scale-95 transition-all"
              >
                Go
              </button>
            </div>

            {/* Expandable Extra Bonuses */}
            {showAllBonus && (
              <>
                <div className="py-3 flex items-center justify-between gap-3 animate-fadeIn">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0 shadow-xs border border-blue-100">
                      <Zap className="w-6 h-6 text-blue-600" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[14px] font-bold text-[#1A1D23]">Data Bundles</span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600">
                          <span className="w-3.5 h-3.5 rounded-full bg-amber-400 text-amber-950 font-bold flex items-center justify-center text-[9px]">
                            ₦
                          </span>
                          +Up to {promoSettings.dataCashbackPercent ?? 5}%
                        </span>
                      </div>
                      <p className="text-[12px] text-gray-500 mt-0.5 truncate">
                        Buy Data plans on MTN, Airtel, Glo &amp; 9mobile
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenModal({ kind: 'bills', service: 'data' })}
                    className="shrink-0 h-8 px-5 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-[12px] font-bold shadow-xs active:scale-95 transition-all"
                  >
                    Go
                  </button>
                </div>

                <div className="py-3 flex items-center justify-between gap-3 animate-fadeIn">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-xl bg-purple-50 text-purple-700 flex items-center justify-center shrink-0 shadow-xs border border-purple-100">
                      <Smartphone className="w-6 h-6 text-purple-600" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[14px] font-bold text-[#1A1D23]">Cable TV &amp; Power</span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-600">
                          <span className="w-3.5 h-3.5 rounded-full bg-amber-400 text-amber-950 font-bold flex items-center justify-center text-[9px]">
                            ₦
                          </span>
                          +Up to {promoSettings.tvCashbackPercent ?? 3}%
                        </span>
                      </div>
                      <p className="text-[12px] text-gray-500 mt-0.5 truncate">
                        Renew DStv, GOtv, Startimes &amp; Electricity tokens
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenModal({ kind: 'bills', service: 'tv' })}
                    className="shrink-0 h-8 px-5 rounded-full bg-[#BA7E44] hover:bg-[#9C6230] text-white text-[12px] font-bold shadow-xs active:scale-95 transition-all"
                  >
                    Go
                  </button>
                </div>
              </>
            )}

            {/* View All Accordion button */}
            <div className="pt-2 text-center">
              <button
                type="button"
                onClick={() => setShowAllBonus(!showAllBonus)}
                className="inline-flex items-center gap-1 text-[13px] font-semibold text-gray-600 hover:text-[#BA7E44] transition-colors py-1"
              >
                <span>{showAllBonus ? 'Show Less' : 'View All'}</span>
                {showAllBonus ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </div>

        {/* SECTION 2.5: Admin Special Offer Cards */}
        {(promoSettings.promoOffers ?? []).filter((o) => o.enabled).length > 0 && (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between px-0.5">
              <span className="text-[14px] font-bold text-[#1A1D23]">Exclusive Offers</span>
              <span className="text-[11px] font-semibold text-[#BA7E44]">Live Promos</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {(promoSettings.promoOffers ?? [])
                .filter((o) => o.enabled)
                .map((offer) => {
                  const themeStyles: Record<
                    PromoOfferCard['cardTheme'],
                    { bg: string; badge: string; btn: string; reward: string }
                  > = {
                    gold: {
                      bg: 'bg-gradient-to-br from-[#FFF9F1] via-[#FBF1E3] to-[#F5E4CA] border-[#E8CFA9]',
                      badge: 'bg-[#BA7E44] text-white',
                      btn: 'bg-[#BA7E44] hover:bg-[#9C6230] text-white',
                      reward: 'text-[#9C6230]',
                    },
                    emerald: {
                      bg: 'bg-gradient-to-br from-[#F2FBF7] via-[#E3F7EE] to-[#D1F2E3] border-[#A7E5C8]',
                      badge: 'bg-[#059669] text-white',
                      btn: 'bg-[#059669] hover:bg-[#047857] text-white',
                      reward: 'text-[#047857]',
                    },
                    crimson: {
                      bg: 'bg-gradient-to-br from-[#FFF4F5] via-[#FFE5E8] to-[#FFD4DA] border-[#FBB6C0]',
                      badge: 'bg-[#E11D48] text-white',
                      btn: 'bg-[#E11D48] hover:bg-[#BE123C] text-white',
                      reward: 'text-[#BE123C]',
                    },
                    ocean: {
                      bg: 'bg-gradient-to-br from-[#F3F8FF] via-[#E4EEFF] to-[#D4E4FF] border-[#B4CFFD]',
                      badge: 'bg-[#2563EB] text-white',
                      btn: 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white',
                      reward: 'text-[#1D4ED8]',
                    },
                    royal: {
                      bg: 'bg-gradient-to-br from-[#F9F5FF] via-[#EFE7FE] to-[#E5D7FD] border-[#D0B8FB]',
                      badge: 'bg-[#7C3AED] text-white',
                      btn: 'bg-[#7C3AED] hover:bg-[#6D28D9] text-white',
                      reward: 'text-[#6D28D9]',
                    },
                  };
                  const style = themeStyles[offer.cardTheme] || themeStyles.gold;
                  return (
                    <div
                      key={offer.id}
                      className={`rounded-[20px] p-4 border shadow-[0_2px_10px_rgba(15,23,42,0.04)] flex flex-col justify-between gap-3 transition-transform hover:-translate-y-0.5 ${style.bg}`}
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold tracking-wide uppercase ${style.badge}`}
                          >
                            {offer.badge || 'OFFER'}
                          </span>
                          <span className={`text-[13px] font-black font-mono-tabular ${style.reward}`}>
                            {offer.rewardText}
                          </span>
                        </div>
                        <h3 className="text-[15px] font-extrabold text-[#1A1D23] leading-snug pt-0.5">
                          {offer.title}
                        </h3>
                        <p className="text-[12px] text-gray-600 leading-relaxed line-clamp-2">
                          {offer.subtitle}
                        </p>
                      </div>

                      <div className="flex items-center justify-end">
                        <button
                          type="button"
                          onClick={() => handleOfferAction(offer.targetAction)}
                          className={`h-8 px-4 rounded-full text-[12px] font-bold shadow-xs active:scale-95 transition-all inline-flex items-center gap-1 ${style.btn}`}
                        >
                          <span>{offer.buttonText || 'Claim'}</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}

        {/* SECTION 3: Bottom Promo Banner (Matching Screenshot 1 or Screenshot 3) */}
        {promoSettings.bannerVisible !== false && (
          <div className="pt-2">
            {promoSettings.activePromo === 'xmas' ? (
              /* PROMO B: Christmas ₦5,000 Xmas Bonus (Screenshot 3) */
              <div className="relative rounded-[22px] overflow-hidden shadow-lg border border-red-950/20 bg-gradient-to-r from-[#2A060E] via-[#4A0D1B] to-[#691427] text-white p-5">
                {/* Wavy Scalloped Top Edge SVG matching screenshot */}
                <div className="absolute top-0 left-0 right-0 h-3 overflow-hidden">
                  <svg
                    viewBox="0 0 1200 40"
                    preserveAspectRatio="none"
                    className="w-full h-full text-white fill-current opacity-90"
                  >
                    <path d="M0,0 C150,40 350,-20 500,20 C650,40 850,-20 1000,20 C1100,40 1200,0 1200,0 L1200,0 L0,0 Z" />
                  </svg>
                </div>

                {/* Subtle holiday glow effects */}
                <div className="pointer-events-none absolute -right-10 -bottom-10 w-44 h-44 rounded-full bg-amber-500/15 blur-2xl" />

                <div className="relative z-10 flex items-center justify-between gap-4">
                  <div className="max-w-[210px] space-y-3">
                    <h2 className="text-[20px] font-black leading-tight text-white tracking-tight drop-shadow-sm">
                      {promoSettings.xmasHeadline}
                    </h2>

                    <button
                      type="button"
                      onClick={() => setShowXmasModal(true)}
                      className="h-9 px-6 rounded-full bg-[#107040] hover:bg-[#0c5932] text-white text-[13px] font-bold shadow-md active:scale-95 transition-all flex items-center justify-center gap-1.5"
                    >
                      <span>{promoSettings.xmasButtonText}</span>
                    </button>
                  </div>

                  {/* Santa Claus / Gift Illustration Box */}
                  <div className="relative shrink-0 flex items-center justify-center pr-1">
                    <div className="w-24 h-24 rounded-2xl bg-gradient-to-tr from-amber-400/20 to-red-500/20 flex items-center justify-center relative">
                      <span className="text-5xl filter drop-shadow-md select-none animate-bounce">
                        🎅
                      </span>
                      <span className="absolute -bottom-1 -right-1 text-2xl select-none">
                        🎁
                      </span>
                    </div>
                  </div>
                </div>

                {/* Micro Regulatory Footer */}
                <div className="mt-4 pt-2.5 border-t border-white/10 flex items-center justify-between text-[9px] text-white/60 tracking-wider">
                  <span>Licensed by CBN</span>
                  <span>Insured by NDIC</span>
                  <span>FastDL Bank</span>
                </div>
              </div>
            ) : (
              /* PROMO A: Invite Friends ₦7,200 Cash (Screenshot 1) */
              <div className="relative rounded-[22px] overflow-hidden shadow-md border border-[#F8B4A6]/60 bg-gradient-to-r from-[#FFD7CA] via-[#FFBEAD] to-[#FCD9C0] p-5">
                {/* Wavy Scalloped Top Edge SVG matching screenshot */}
                <div className="absolute top-0 left-0 right-0 h-3 overflow-hidden">
                  <svg
                    viewBox="0 0 1200 40"
                    preserveAspectRatio="none"
                    className="w-full h-full text-white fill-current opacity-90"
                  >
                    <path d="M0,0 C150,40 350,-20 500,20 C650,40 850,-20 1000,20 C1100,40 1200,0 1200,0 L1200,0 L0,0 Z" />
                  </svg>
                </div>

                {/* Confetti flakes */}
                <div className="pointer-events-none absolute inset-0 overflow-hidden opacity-40">
                  <div className="absolute top-3 left-8 w-2 h-1 bg-red-400 rotate-12 rounded-xs" />
                  <div className="absolute top-6 right-16 w-1.5 h-2.5 bg-teal-500 -rotate-45 rounded-xs" />
                  <div className="absolute bottom-4 left-1/3 w-2 h-2 bg-amber-400 rotate-45 rounded-xs" />
                </div>

                <div className="relative z-10 flex items-center justify-between gap-3">
                  <div className="space-y-2 max-w-[210px]">
                    <div className="text-[13.5px] font-bold text-[#1A1D23] leading-snug">
                      {promoSettings.inviteSubtext}
                    </div>

                    {/* Bold 3D Outlined Typography: ₦7,200 CASH! */}
                    <div className="text-[25px] font-black text-[#EA384D] tracking-tight leading-none drop-shadow-[0_2px_4px_rgba(234,56,77,0.25)]">
                      {promoSettings.inviteHeadline}
                    </div>

                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => setShowShareModal(true)}
                        className="h-9 px-5 rounded-full bg-gradient-to-r from-[#FF4D6D] to-[#F43F5E] hover:from-[#E63956] hover:to-[#E11D48] text-white text-[12.5px] font-bold shadow-sm active:scale-95 transition-all flex items-center gap-1.5"
                      >
                        <span>{promoSettings.inviteButtonText}</span>
                      </button>
                    </div>
                  </div>

                  {/* Friends Illustration with Floating Gold Coins */}
                  <div className="relative shrink-0 flex items-end">
                    <div className="w-28 h-24 relative flex items-end justify-center">
                      {/* Stylized vector illustration of 3 happy Nigerian friends */}
                      <svg viewBox="0 0 120 100" className="w-full h-full">
                        {/* Left friend */}
                        <circle cx="35" cy="40" r="14" fill="#8D5524" />
                        <path d="M22,34 Q35,22 48,34 Z" fill="#1A1D23" />
                        <path d="M20,68 Q35,52 50,68 L48,100 L22,100 Z" fill="#2E7D32" />

                        {/* Center friend */}
                        <circle cx="65" cy="35" r="15" fill="#C68642" />
                        <path d="M50,28 Q65,16 80,28 Z" fill="#0A0A0A" />
                        <path d="M48,64 Q65,48 82,64 L80,100 L50,100 Z" fill="#3B82F6" />

                        {/* Right friend */}
                        <circle cx="95" cy="45" r="13" fill="#E0AC69" />
                        <path d="M82,38 Q95,26 108,38 Z" fill="#1A1D23" />
                        <path d="M82,72 Q95,58 108,72 L106,100 L84,100 Z" fill="#F59E0B" />
                      </svg>

                      {/* Floating Gold Coin Badges */}
                      <div className="absolute -bottom-1 left-2 w-6 h-6 rounded-full bg-amber-400 text-amber-950 font-black text-[11px] flex items-center justify-center border-2 border-white shadow-xs">
                        ₦
                      </div>
                      <div className="absolute -bottom-1 -right-1 w-6 h-6 rounded-full bg-amber-400 text-amber-950 font-black text-[11px] flex items-center justify-center border-2 border-white shadow-xs">
                        ₦
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* MODAL 1: Invite & Win ₦7,200 Cash Share Sheet */}
      {showShareModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn">
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl p-5 shadow-2xl relative space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-red-50 text-red-600 flex items-center justify-center">
                  <Gift className="w-4 h-4" />
                </div>
                <h3 className="text-[16px] font-bold text-[#1A1D23]">
                  Invite Friends &amp; Win ₦7,200 Cash
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowShareModal(false)}
                className="w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-500 flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="text-center space-y-2 py-1">
              <div className="text-[28px] font-black text-[#EA384D] font-mono-tabular">
                {promoSettings.inviteHeadline || `₦${maxGoalBonus.toLocaleString('en-NG')} CASH`}
              </div>
              <p className="text-xs text-gray-600 max-w-xs mx-auto leading-relaxed">
                Invite friends to FastDL Bank with your code <strong className="font-mono-tabular text-[#1A1D23]">{referralCode}</strong>. You earn{' '}
                <strong>₦{perReferralBonus.toLocaleString('en-NG')}</strong> instantly and they get{' '}
                <strong>₦{refereeWelcomeBonus.toLocaleString('en-NG')}</strong> welcome cash!
              </p>
            </div>

            {/* Real-time Progress tracker */}
            <div className="p-3.5 rounded-2xl bg-[#FAF5EE] border border-[#EBDDC9] space-y-2">
              <div className="flex justify-between text-xs font-bold text-[#1A1D23]">
                <span>Reward Earned: {formatNaira(totalBonusEarned)}</span>
                <span>Goal: {formatNaira(maxGoalBonus)}</span>
              </div>
              <div className="w-full h-2 rounded-full bg-gray-200 overflow-hidden">
                <div
                  className="h-full bg-[#BA7E44] rounded-full transition-all duration-300"
                  style={{ width: `${progressPct}%` }}
                />
              </div>
              <div className="text-[11px] text-gray-500 text-center">
                {invitedCount} Friend{invitedCount === 1 ? '' : 's'} Joined &amp; Credited Live
              </div>
            </div>

            {(referralData?.invitedUsers?.length ?? 0) > 0 && (
              <div className="rounded-2xl border border-gray-100 divide-y divide-gray-100 max-h-36 overflow-y-auto text-xs">
                {referralData!.invitedUsers!.map((inv) => (
                  <div key={inv.normalizedPhone} className="px-3.5 py-2 flex items-center justify-between">
                    <div>
                      <div className="font-bold text-[#1A1D23]">{inv.firstName}</div>
                      <div className="text-[10.5px] text-gray-500">{inv.phoneMasked}</div>
                    </div>
                    <span className="font-bold text-emerald-700 font-mono-tabular">
                      +{formatNaira(inv.bonusAmount)}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Referral Link & Code Box */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-gray-600">Your Exclusive Invite Link</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={referralLink}
                  className="flex-1 h-11 px-3.5 rounded-xl bg-[#F4F6F8] text-xs font-mono text-gray-700 outline-none border border-gray-200 truncate"
                />
                <button
                  type="button"
                  onClick={handleCopyReferral}
                  className="h-11 px-4 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold transition-colors flex items-center gap-1.5 shrink-0"
                >
                  {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copiedLink ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>

            {/* Quick Share Buttons */}
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <a
                href={`https://api.whatsapp.com/send?text=${encodeURIComponent(
                  `Hey! Join FastDL Bank with my link and get instant ₦1,200 welcome bonus + free transfers to all Nigerian banks: ${referralLink}`
                )}`}
                target="_blank"
                rel="noreferrer"
                className="h-11 rounded-xl bg-[#25D366] hover:bg-[#20BD5A] text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
              >
                <span>Share WhatsApp</span>
              </a>
              <a
                href={`sms:?body=${encodeURIComponent(
                  `Join FastDL Bank for instant ₦1,200 welcome cash and free bank transfers: ${referralLink}`
                )}`}
                className="h-11 rounded-xl bg-[#1A1D23] hover:bg-black text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors"
              >
                <span>Share via SMS</span>
              </a>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Unwrap Xmas Bonus Modal (Screenshot 3) */}
      {showXmasModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 animate-fadeIn select-none">
          <div className="w-full max-w-sm bg-gradient-to-b from-[#2A060E] to-[#4A0D1B] text-white rounded-3xl p-6 shadow-2xl relative text-center space-y-4 border border-red-900/40">
            <button
              type="button"
              onClick={() => setShowXmasModal(false)}
              className="absolute top-4 right-4 w-7 h-7 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="pt-2">
              <span className="text-6xl filter drop-shadow-lg inline-block animate-bounce">
                {xmasUnwrapped ? '🎉' : '🎁'}
              </span>
            </div>

            <div>
              <h3 className="text-[20px] font-black text-white">
                {xmasUnwrapped ? '₦5,000 Xmas Pack Unlocked!' : promoSettings.xmasHeadline}
              </h3>
              <p className="text-xs text-white/80 mt-1 max-w-xs mx-auto leading-relaxed">
                {xmasUnwrapped
                  ? 'Your ₦5,000 holiday vouchers have been credited to your FastDL Bank account for airtime, data, and transfers.'
                  : 'Tap below to unwrap your Christmas gift from FastDL Bank!'}
              </p>
            </div>

            {xmasUnwrapped ? (
              <div className="bg-white/10 rounded-2xl p-4 text-left border border-white/15 space-y-2 text-xs">
                <div className="flex justify-between items-center text-amber-300 font-bold">
                  <span>Airtime Discount</span>
                  <span>₦1,000 Value</span>
                </div>
                <div className="flex justify-between items-center text-amber-300 font-bold">
                  <span>Data Bundle Voucher</span>
                  <span>₦2,000 Value</span>
                </div>
                <div className="flex justify-between items-center text-amber-300 font-bold">
                  <span>Wealth Savings Return</span>
                  <span>₦2,000 Value</span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowXmasModal(false)}
                  className="mt-3 w-full h-10 rounded-xl bg-amber-400 hover:bg-amber-300 text-amber-950 font-bold text-xs transition-colors"
                >
                  Close &amp; Use Vouchers
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={unwrapping}
                onClick={handleUnwrapXmas}
                className="w-full h-12 rounded-xl bg-[#107040] hover:bg-[#0c5932] text-white font-bold text-sm shadow-lg active:scale-95 transition-all flex items-center justify-center gap-2"
              >
                {unwrapping ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Unwrapping Gift...
                  </>
                ) : (
                  'Unwrap Now 🎄'
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* MODAL 3: 3-Dots More Options Menu */}
      {showMoreMenu && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn">
          <div className="w-full sm:max-w-xs bg-white rounded-t-3xl sm:rounded-3xl p-5 shadow-xl space-y-3">
            <div className="flex items-center justify-between pb-2 border-b border-gray-100">
              <span className="text-sm font-bold text-[#1A1D23]">Reward Options</span>
              <button
                type="button"
                onClick={() => setShowMoreMenu(false)}
                className="w-7 h-7 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-500 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-gray-100 text-xs font-semibold text-[#1A1D23]">
              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  setShowShareModal(true);
                }}
                className="w-full py-3 flex items-center justify-between text-left hover:text-[#BA7E44] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Share2 className="w-4 h-4 text-[#BA7E44]" />
                  Invite &amp; Win ₦7,200 Cash
                </span>
                <ChevronRight className="w-4 h-4 text-gray-400" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  setShowXmasModal(true);
                }}
                className="w-full py-3 flex items-center justify-between text-left hover:text-[#BA7E44] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Gift className="w-4 h-4 text-[#BA7E44]" />
                  ₦5,000 Xmas Bonus Gift Box
                </span>
                <ChevronRight className="w-4 h-4 text-gray-400" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  // Quick promo toggle for testing both screenshot modes
                  const nextPromo = promoSettings.activePromo === 'invite' ? 'xmas' : 'invite';
                  setPromoSettings((prev) => ({ ...prev, activePromo: nextPromo }));
                  if (onNotify) {
                    onNotify(
                      `Switched promo view to: ${
                        nextPromo === 'invite' ? '₦7,200 Cash Promo' : '₦5,000 Xmas Bonus'
                      }`
                    );
                  }
                }}
                className="w-full py-3 flex items-center justify-between text-left hover:text-[#BA7E44] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#BA7E44]" />
                  Switch Promo: {promoSettings.activePromo === 'invite' ? 'Show Xmas' : 'Show ₦7,200 Cash'}
                </span>
                <span className="text-[10px] bg-[#FAF5EE] text-[#BA7E44] px-2 py-0.5 rounded-full font-bold">
                  Toggle
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowMoreMenu(false);
                  onOpenModal({ kind: 'admin' });
                }}
                className="w-full py-3 flex items-center justify-between text-left text-gray-600 hover:text-[#BA7E44] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#BA7E44]" />
                  Admin Promo &amp; Rewards Settings
                </span>
                <ChevronRight className="w-4 h-4 text-gray-400" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
