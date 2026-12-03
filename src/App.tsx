import React, { useEffect, useState, useRef, useCallback } from 'react';
import { AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  CreditCard,
  Gift,
  Home,
  LogOut,
  Plus,
  Sparkles,
  TrendingUp,
  User as UserIcon,
} from 'lucide-react';
import { ActionModals } from './components/ActionModals';
import { AddMoneyPage } from './components/AddMoneyPage';
import { AdminDashboardModal } from './components/AdminDashboardModal';
import { AirtimeDataPage } from './components/AirtimeDataPage';
import { AuthScreens, type BackendAccountPayload } from './components/AuthScreens';
import { BankAlertBanner } from './components/BankAlertBanner';
import { BankTransferPage } from './components/BankTransferPage';
import { CardsView } from './components/CardsView';
import { GuestHomeView } from './components/GuestHomeView';
import { HelpCenterPage } from './components/HelpCenterPage';
import { HomeDashboard } from './components/HomeDashboard';
import { KycVerificationModal } from './components/KycVerificationModal';
import { LockScreen } from './components/LockScreen';
import { MarketplacePage } from './components/MarketplacePage';
import { MeView } from './components/MeView';
import { OPayLogo } from './components/OPayLogo';
import { QrPayModal } from './components/QrPayModal';
import { RewardsView } from './components/RewardsView';
import { SettingsPage } from './components/SettingsPage';
import { SplashScreen } from './components/SplashScreen';
import { TransactionReceiptPage } from './components/TransactionReceiptPage';
import { TransactionsPage } from './components/TransactionsPage';
import { WealthView } from './components/WealthView';
import {
  dispatchPhoneNotification,
  ensureNotificationServiceWorker,
  requestPhoneNotificationPermission,
} from './utils/phoneNotifications';
import { speakPaymentReceived } from './utils/aiVoice';
import {
  ensureFirebaseAuthUser,
  syncWalletToFirestore,
  syncPrivateProfileToFirestore,
  syncTransactionToFirestore,
} from './utils/firebaseSync';
import { signOut } from 'firebase/auth';
import { auth } from './firebase';
import {
  autoCheckDepositApi,
  buildWebSocketUrl,
  checkSessionApi,
  clearAllCachedAccounts,
  fetchAccountSnapshotApi,
  fetchLiveAppStateApi,
  getInMemorySessionToken,
  getSavedAccountSnapshot,
  getSavedSessionPhone,
  logoutApi,
  payBillApi,
  saveAccountSnapshotApi,
  setSavedAccountSnapshot,
  setSavedSessionPhone,
  transferToEmPayAccountApi,
  transferToOtherBankApi,
  tryRestoreSessionApi,
  verifyBankTransferStatusApi,
  verifyBillStatusApi,
  verifyFlwDepositApi,
  type VirtualAccountInfo,
} from './utils/authApi';
import {
  formatNaira,
  INITIAL_BENEFICIARIES,
  INITIAL_CARDS,
  INITIAL_LOAN,
  INITIAL_NOTIFICATIONS,
  INITIAL_PROFILE,
  INITIAL_SAVINGS_GOALS,
  INITIAL_TRANSACTIONS,
} from './data/initialState';
import type {
  BankCard,
  LiveAppSettings,
  LoanApplicationInfo,
  LoanState,
  ModalType,
  NavTab,
  NotificationItem,
  SavingsGoal,
  Transaction,
  TransactionCategory,
  UserProfile,
} from './types/banking';

interface AccountState {
  balance: number;
  earnedToday: number;
  businessSalesToday: number;
  cashbackBalance: number;
  welcomeBonusCreditedToBalance?: boolean;
  checkedInToday: boolean;
  hideBalance: boolean;
  frozen?: boolean;
  profile: UserProfile;
  transactions: Transaction[];
  savingsGoals: SavingsGoal[];
  cards: BankCard[];
  notifications: NotificationItem[];
  loan: LoanState;
  virtualAccount?: VirtualAccountInfo | null;
  faceVerification?: BackendAccountPayload['faceVerification'];
  trustedDevices?: BackendAccountPayload['trustedDevices'];
  aiSecurityLogs?: BackendAccountPayload['aiSecurityLogs'];
}

const DEFAULT_EMPTY_STATE: AccountState = {
  balance: 0,
  earnedToday: 0,
  businessSalesToday: 0,
  cashbackBalance: 0,
  welcomeBonusCreditedToBalance: false,
  checkedInToday: false,
  hideBalance: false,
  frozen: false,
  profile: INITIAL_PROFILE,
  transactions: INITIAL_TRANSACTIONS,
  savingsGoals: INITIAL_SAVINGS_GOALS,
  cards: INITIAL_CARDS,
  notifications: INITIAL_NOTIFICATIONS,
  loan: INITIAL_LOAN,
  virtualAccount: null,
  faceVerification: { enrolled: false },
  trustedDevices: [],
  aiSecurityLogs: [],
};

type AuthStage = 'guest' | 'login' | 'signup' | 'authenticated' | 'locked';

function mapBackendAccountToState(acc: BackendAccountPayload): AccountState {
  return {
    balance: acc.balance,
    earnedToday: acc.earnedToday,
    businessSalesToday: acc.businessSalesToday,
    cashbackBalance: acc.cashbackBalance,
    welcomeBonusCreditedToBalance: false,
    checkedInToday: acc.checkedInToday,
    hideBalance: acc.hideBalance,
    frozen: Boolean(acc.frozen),
    profile: acc.profile,
    transactions: acc.transactions as Transaction[],
    savingsGoals: acc.savingsGoals as SavingsGoal[],
    cards: acc.cards as BankCard[],
    notifications: acc.notifications as NotificationItem[],
    loan: {
      eligibleLimit:
        !acc.loan?.unlocked90Days && (acc.loan?.eligibleLimit ?? 30000) > 30000
          ? 30000
          : acc.loan?.eligibleLimit ?? 30000,
      approvedPendingAmount: acc.loan?.approvedPendingAmount ?? 0,
      activeBalance: acc.loan?.activeBalance ?? 0,
      principalAmount: acc.loan?.principalAmount ?? 0,
      totalCharges: acc.loan?.totalCharges ?? 0,
      dueDate: acc.loan?.dueDate ?? '30 days from disbursement',
      interestRateMonthly: acc.loan?.interestRateMonthly ?? 3.0,
      unlocked90Days: Boolean(acc.loan?.unlocked90Days),
      application: acc.loan?.application as LoanApplicationInfo | undefined,
    },
    virtualAccount: acc.virtualAccount ?? null,
    faceVerification: acc.faceVerification ?? { enrolled: false },
    trustedDevices: acc.trustedDevices ?? [],
    aiSecurityLogs: acc.aiSecurityLogs ?? [],
  };
}

function formatOpayTimestamp(date = new Date()): string {
  const month = date.toLocaleString('en-US', { month: 'short' });
  const day = date.getDate();
  const suffix =
    day >= 11 && day <= 13
      ? 'th'
      : day % 10 === 1
      ? 'st'
      : day % 10 === 2
      ? 'nd'
      : day % 10 === 3
      ? 'rd'
      : 'th';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${month} ${day}${suffix}, ${hh}:${mm}:${ss}`;
}

function isAdminDeepLink(): boolean {
  if (typeof window === 'undefined') return false;
  const path = window.location.pathname.replace(/\/+$/, '');
  const params = new URLSearchParams(window.location.search);
  return (
    path === '/admin' ||
    params.get('admin') === '1' ||
    params.get('admin') === 'true' ||
    window.location.hash === '#admin'
  );
}

export default function App() {
  const [showSplash, setShowSplash] = useState(true);
  const [wantsAdminRoute, setWantsAdminRoute] = useState<boolean>(() => isAdminDeepLink());
  const [state, setState] = useState<AccountState>(() => {
    const hasSavedSession = Boolean(getSavedSessionPhone() || getInMemorySessionToken());
    const cached = hasSavedSession ? getSavedAccountSnapshot() : null;
    if (!cached) return DEFAULT_EMPTY_STATE;
    const mapped = mapBackendAccountToState(cached);
    if (mapped.profile.preferences?.hideBalanceOnLaunch) {
      mapped.hideBalance = true;
    }
    return mapped;
  });
  const hasUnlockedLaunchRef = useRef(false);
  const [authStage, setAuthStage] = useState<AuthStage>(() => {
    const hasSavedSession = Boolean(getSavedSessionPhone() || getInMemorySessionToken());
    if (!hasSavedSession) return 'login';
    const cached = getSavedAccountSnapshot();
    return cached?.profile?.preferences?.appLockOnLaunch === false ? 'authenticated' : 'locked';
  });
  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [modal, setModal] = useState<ModalType>(() =>
    isAdminDeepLink() ? { kind: 'admin' } : { kind: 'none' }
  );
  const [receiptReturnToHistory, setReceiptReturnToHistory] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [liveAppSettings, setLiveAppSettings] = useState<LiveAppSettings | null>(null);
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);

  const topNotificationIdRef = useRef<string | null>(null);

  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  // Sync user's selected theme accent onto root document
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const theme = state.profile.preferences?.themeAccent || 'warm-gold';
    document.documentElement.dataset.theme = theme;
  }, [state.profile.preferences?.themeAccent]);

  const triggerPushNotification = useCallback(
    ({
      title,
      body,
    }: {
      title: string;
      body: string;
      time?: string;
      category?: NotificationItem['category'];
    }) => {
      if (state.profile.preferences?.pushNotificationsEnabled === false) {
        return;
      }

      void dispatchPhoneNotification({
        title,
        body,
        tag: `fastdl_${Date.now()}`,
      });
    },
    [state.profile.preferences?.pushNotificationsEnabled]
  );

  useEffect(() => {
    if (state.notifications.length > 0) {
      const latest = state.notifications[0];
      if (latest && latest.id !== topNotificationIdRef.current) {
        if (topNotificationIdRef.current !== null && state.profile.preferences?.pushNotificationsEnabled !== false) {
          void dispatchPhoneNotification({
            title: latest.title,
            body: latest.body,
            tag: latest.id,
          });
        }
        topNotificationIdRef.current = latest.id;
      }
    }
  }, [state.notifications, state.profile.preferences?.pushNotificationsEnabled]);

  useEffect(() => {
    if (!wantsAdminRoute) return;
    setModal({ kind: 'admin' });
    setWantsAdminRoute(false);
  }, [wantsAdminRoute]);

  // Ensure Service Worker, Firebase session & restore persisted login across page reloads & container restarts
  useEffect(() => {
    void ensureNotificationServiceWorker();
    void ensureFirebaseAuthUser();
    void checkSessionApi()
      .then(async ({ ok, status, account }) => {
        if (ok && account) {
          setSavedAccountSnapshot(account);
          const mapped = mapBackendAccountToState(account);
          if (mapped.profile.preferences?.hideBalanceOnLaunch) {
            mapped.hideBalance = true;
          }
          setState(mapped);
          const shouldLockOnLaunch =
            mapped.profile.preferences?.appLockOnLaunch !== false && !hasUnlockedLaunchRef.current;
          setAuthStage(shouldLockOnLaunch ? 'locked' : 'authenticated');
        } else {
          // Only attempt cross-instance restore when unauthorized (401) or cold serverless node
          const restored = await tryRestoreSessionApi();
          if (restored.ok && restored.account) {
            setSavedAccountSnapshot(restored.account);
            const mapped = mapBackendAccountToState(restored.account);
            if (mapped.profile.preferences?.hideBalanceOnLaunch) {
              mapped.hideBalance = true;
            }
            setState(mapped);
            const shouldLockOnLaunch =
              mapped.profile.preferences?.appLockOnLaunch !== false && !hasUnlockedLaunchRef.current;
            setAuthStage(shouldLockOnLaunch ? 'locked' : 'authenticated');
            return;
          }
          // Preserve cached session on transient 503/network failures during serverless cold start
          if (status >= 500 || restored.status >= 500) {
            return;
          }
          // Clear invalid/expired local snapshots so unauthorized sessions re-authenticate
          clearAllCachedAccounts();
          void signOut(auth).catch(() => {});
          setState(DEFAULT_EMPTY_STATE);
          setAuthStage('login');
        }
      })
      .catch(() => {
        // Keep current session state on transient/offline errors
      });
  }, []);

  // Sync authenticated account changes back to the Express backend & Firebase Firestore
  const syncAccountToBackend = (nextState: AccountState) => {
    const phoneKey = nextState.profile.normalizedPhone;
    if (!phoneKey) return;
    void saveAccountSnapshotApi(phoneKey, nextState);

    if (auth.currentUser?.uid) {
      void syncWalletToFirestore(
        auth.currentUser.uid,
        nextState.profile,
        nextState.balance,
        nextState.earnedToday,
        nextState.businessSalesToday,
        nextState.cashbackBalance,
        nextState.checkedInToday,
        nextState.hideBalance,
        nextState.loan.eligibleLimit,
        nextState.loan.activeBalance
      );
      void syncPrivateProfileToFirestore(auth.currentUser.uid, nextState.profile);
    }
  };

  // Helper to update state and persist to backend
  const commitState = (updater: (prev: AccountState) => AccountState) => {
    setState((prev) => {
      const next = updater(prev);
      syncAccountToBackend(next);
      return next;
    });
  };

  useEffect(() => {
    if (authStage !== 'authenticated' || !state.profile.normalizedPhone) return;
    const activePhone = state.profile.normalizedPhone;

    // Refresh latest snapshot & reconcile incoming Flutterwave deposits immediately
    void fetchAccountSnapshotApi(activePhone, true)
      .then((acc) => {
        if (acc) {
          setState(mapBackendAccountToState(acc));
        }
      })
      .catch(() => {
        // Keep active local state if offline
      });

    // Global 10-second background deposit check so dashboard reflects transfers immediately
    const runLiveDepositCheck = () => {
      void autoCheckDepositApi(activePhone).then((res) => {
        if (!res.ok || !res.data.account) return;
        const acc = res.data.account;
        if (res.data.credited && res.data.transaction) {
          setSavedAccountSnapshot(acc);
          setState(mapBackendAccountToState(acc));
          showToast(`Wallet funded with ${formatNaira(res.data.amount ?? 0)}`);
          speakPaymentReceived(res.data.amount ?? 0, state.profile.preferences?.aiVoicePersona || 'female');
          triggerPushNotification({
            title: 'Incoming Bank Transfer Received 💰',
            body: `Your wallet was credited with ${formatNaira(res.data.amount ?? 0)} from ${(res.data.transaction as Transaction).counterparty || 'Bank Transfer'}.`,
          });
        } else {
          setState((prev) => {
            const latestPrev = prev.transactions[0];
            const latestAcc = (acc.transactions as Transaction[])[0];
            const hasPendingMismatch = prev.transactions.some((pt) => {
              if (pt.status !== 'Initiated' && pt.status !== 'Processing' && pt.status !== 'Pending') {
                return false;
              }
              const match = (acc.transactions as Transaction[]).find(
                (at) => at.reference === pt.reference
              );
              return match && match.status !== pt.status;
            });
            if (
              prev.balance !== acc.balance ||
              prev.transactions.length !== acc.transactions.length ||
              latestPrev?.status !== latestAcc?.status ||
              hasPendingMismatch
            ) {
              return mapBackendAccountToState(acc);
            }
            return prev;
          });
        }
      });
    };

    const interval = window.setInterval(runLiveDepositCheck, 10000);
    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        runLiveDepositCheck();
      }
    };
    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    // If redirected back from Flutterwave Checkout with tx_ref, auto-verify it
    const params = new URLSearchParams(window.location.search);
    const txRef = params.get('tx_ref');
    const transactionId = params.get('transaction_id') ?? undefined;
    if (txRef && txRef.startsWith('EMP_')) {
      void verifyFlwDepositApi({
        normalizedPhone: activePhone,
        txRef,
        transactionId,
      }).then((res) => {
        window.history.replaceState({}, document.title, window.location.pathname);
        if (res.ok && res.data.status === 'credited' && res.data.account && res.data.transaction) {
          const acc = res.data.account;
          const tx = res.data.transaction as Transaction;
          setState((prev) => ({
            ...prev,
            balance: acc.balance,
            transactions: acc.transactions as Transaction[],
            notifications: acc.notifications as NotificationItem[],
          }));
          showToast(`Wallet funded with ${formatNaira(tx.amount)}`);
          speakPaymentReceived(tx.amount, state.profile.preferences?.aiVoicePersona || 'female');
          triggerPushNotification({
            title: 'Incoming Bank Transfer Received 💰',
            body: `Your FastDL Bank wallet has been credited with ${formatNaira(tx.amount)}.`,
          });
          setModal({ kind: 'receipt', transaction: tx });
        }
      });
    }

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [authStage, state.profile.normalizedPhone]);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  };

  // Real-time WebSocket + fallback sync so Admin Dashboard changes (freeze, promo, stamp duty, toggles)
  // reflect immediately in the User UI without reloading
  useEffect(() => {
    let closed = false;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    const activePhone =
      authStage === 'authenticated' ? state.profile.normalizedPhone : undefined;

    const pullLiveState = async () => {
      try {
        const res = await fetchLiveAppStateApi();
        if (closed || !res.ok) return;
        if (res.data.appSettings) {
          setLiveAppSettings(res.data.appSettings);
        }
        const liveAcc = res.data.account;
        if (
          liveAcc &&
          authStage === 'authenticated' &&
          state.profile.normalizedPhone &&
          liveAcc.normalizedPhone === state.profile.normalizedPhone
        ) {
          setSavedAccountSnapshot(liveAcc);
          setState((prev) => {
            const nextFrozen = Boolean(liveAcc.frozen);
            const prevFrozen = Boolean(prev.frozen);
            const latestPrev = prev.transactions[0];
            const latestLive = (liveAcc.transactions as Transaction[])[0];
            const changed =
              prevFrozen !== nextFrozen ||
              prev.balance !== liveAcc.balance ||
              prev.cashbackBalance !== liveAcc.cashbackBalance ||
              prev.transactions.length !== liveAcc.transactions.length ||
              prev.notifications.length !== liveAcc.notifications.length ||
              latestPrev?.status !== latestLive?.status;

            if (!changed) return prev;
            if (prevFrozen !== nextFrozen) {
              showToast(
                nextFrozen
                  ? 'Security notice: Your account was temporarily frozen by Admin.'
                  : 'Good news: Your account restriction was lifted by Admin.'
              );
            }
            return mapBackendAccountToState(liveAcc);
          });
        }
        window.dispatchEvent(new CustomEvent('fastdl:live_update', { detail: res.data }));
      } catch {
        // Ignore transient offline errors
      }
    };

    const connectWs = () => {
      if (closed || typeof WebSocket === 'undefined') return;
      try {
        const wsUrl = buildWebSocketUrl('/api/live-updates', { phone: activePhone });
        ws = new WebSocket(wsUrl);
        ws.onmessage = () => {
          void pullLiveState();
        };
        ws.onclose = () => {
          if (closed) return;
          reconnectTimer = window.setTimeout(connectWs, 4000);
        };
        ws.onerror = () => {
          ws?.close();
        };
      } catch {
        // Fallback polling continues
      }
    };

    void pullLiveState();
    connectWs();
    const fallbackTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void pullLiveState();
      }
    }, 8000);

    return () => {
      closed = true;
      window.clearInterval(fallbackTimer);
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (ws) {
        ws.onclose = null;
        ws.close();
      }
    };
  }, [authStage, state.profile.normalizedPhone]);

  const handleRefreshDashboard = async () => {
    if (!state.profile.normalizedPhone) return;
    const activePhone = state.profile.normalizedPhone;
    try {
      const [acc, depRes] = await Promise.all([
        fetchAccountSnapshotApi(activePhone, true),
        autoCheckDepositApi(activePhone),
      ]);
      if (depRes?.ok && depRes.data?.account) {
        setState(mapBackendAccountToState(depRes.data.account));
        if (depRes.data.credited && depRes.data.transaction) {
          showToast(`Wallet funded: +${formatNaira(depRes.data.amount ?? 0)}`);
          triggerPushNotification({
            title: 'Incoming Bank Transfer Received 💰',
            body: `Your wallet was credited with ${formatNaira(depRes.data.amount ?? 0)}.`,
          });
        } else {
          showToast('Account balances and transactions refreshed');
        }
      } else if (acc) {
        setState(mapBackendAccountToState(acc));
        showToast('Account balances and transactions refreshed');
      } else {
        showToast('Account refreshed');
      }
    } catch {
      showToast('Account refreshed');
    }
  };

  const handleAuthComplete = (account: BackendAccountPayload) => {
    setSavedSessionPhone(account.normalizedPhone);
    setSavedAccountSnapshot(account);
    const mapped = mapBackendAccountToState(account);
    if (mapped.profile.preferences?.hideBalanceOnLaunch) {
      mapped.hideBalance = true;
    }
    hasUnlockedLaunchRef.current = true;
    setState(mapped);
    setAuthStage('authenticated');
    setActiveTab('home');
    showToast(`Welcome, ${account.profile.firstName}!`);
    if (mapped.profile.preferences?.pushNotificationsEnabled !== false) {
      void requestPhoneNotificationPermission();
    }
  };

  const handleSignOut = async () => {
    await logoutApi();
    if (auth?.currentUser) {
      await signOut(auth).catch(() => {});
    }
    setSavedSessionPhone(null);
    setSavedAccountSnapshot(null);
    setState(DEFAULT_EMPTY_STATE);
    setAuthStage('login');
    setActiveTab('home');
    setModal({ kind: 'none' });
  };

  const makeReference = (prefix = 'OP') =>
    `${prefix}${Date.now().toString().slice(-10)}`;

  const handleToggleHideBalance = () => {
    commitState((prev) => ({ ...prev, hideBalance: !prev.hideBalance }));
  };

  const handleFlwDepositCredited = (
    account: BackendAccountPayload,
    transaction: Transaction
  ) => {
    setState((prev) => ({
      ...prev,
      balance: account.balance,
      transactions: account.transactions as Transaction[],
      notifications: account.notifications as NotificationItem[],
    }));
    showToast(`Wallet funded with ${formatNaira(transaction.amount)}`);
    speakPaymentReceived(transaction.amount, state.profile.preferences?.aiVoicePersona || 'female');
    triggerPushNotification({
      title: 'Incoming Bank Transfer Received 💰',
      body: `Wallet funded with ${formatNaira(transaction.amount)}.`,
    });
    setModal({ kind: 'receipt', transaction });
  };

  const handleTransfer = async ({
    recipientName,
    accountNumber,
    bankName,
    bankCode,
    amount,
    note,
    pin,
    idempotencyKey,
    stepUpChallengeId,
    stepUpOtpCode,
    faceSignature,
    livenessPassed,
  }: {
    recipientName: string;
    accountNumber: string;
    bankName: string;
    bankCode?: string;
    amount: number;
    note?: string;
    pin: string;
    idempotencyKey?: string;
    stepUpChallengeId?: string;
    stepUpOtpCode?: string;
    faceSignature?: number[];
    livenessPassed?: boolean;
  }): Promise<{
    error?: string;
    transaction?: Transaction;
    requiresStepUp?: boolean;
    requiresFaceLiveness?: boolean;
    hasEnrolledFace?: boolean;
    riskScore?: number;
    riskSignals?: string[];
    challengeId?: string;
    maskedEmail?: string;
    reason?: string;
    otpCode?: string;
    uncertain?: boolean;
    requiresVerification?: boolean;
    providerRejected?: boolean;
    providerHttpStatus?: number | null;
    providerMessage?: string;
    errorCode?: string;
    diagnosticHint?: string;
    outboundIp?: string | null;
    fundingSource?: { currency?: string; availableBalance?: number | null; ledgerBalance?: number | null } | null;
  }> => {
    if (!amount || amount < 100) {
      return { error: 'Minimum transfer to another bank is ₦100.' };
    }
    if (amount > state.balance) {
      return { error: 'Insufficient wallet balance for this transfer.' };
    }
    const senderPhone = state.profile.normalizedPhone;
    if (!senderPhone) {
      return { error: 'Please sign in again to send a bank transfer.' };
    }

    const res = await transferToOtherBankApi({
      senderNormalizedPhone: senderPhone,
      accountNumber,
      bankCode,
      bankName,
      recipientName,
      amount,
      note,
      pin,
      idempotencyKey,
      stepUpChallengeId,
      stepUpOtpCode,
      faceSignature,
      livenessPassed,
    });

    if (res.data.senderAccount) {
      const sender = res.data.senderAccount;
      setSavedAccountSnapshot(sender);
      setState((prev) => ({
        ...prev,
        balance: sender.balance,
        transactions: sender.transactions as Transaction[],
        notifications: sender.notifications as NotificationItem[],
        faceVerification: sender.faceVerification ?? prev.faceVerification,
        trustedDevices: sender.trustedDevices ?? prev.trustedDevices,
        aiSecurityLogs: sender.aiSecurityLogs ?? prev.aiSecurityLogs,
      }));
    }

    if (!res.ok) {
      return {
        error: res.data.error ?? 'Unable to complete bank transfer right now.',
        transaction: res.data.transaction as Transaction | undefined,
        requiresStepUp: res.data.requiresStepUp,
        requiresFaceLiveness: res.data.requiresFaceLiveness,
        hasEnrolledFace: res.data.hasEnrolledFace,
        riskScore: res.data.riskScore,
        riskSignals: res.data.riskSignals,
        challengeId: res.data.challengeId,
        maskedEmail: res.data.maskedEmail,
        reason: res.data.reason,
        otpCode: res.data.otpCode,
        uncertain: res.data.uncertain,
        requiresVerification: res.data.requiresVerification,
        providerRejected: res.data.providerRejected,
        providerHttpStatus: res.data.providerHttpStatus,
        providerMessage: res.data.providerMessage,
        errorCode: res.data.errorCode,
        diagnosticHint: res.data.diagnosticHint,
        outboundIp: res.data.outboundIp,
        fundingSource: res.data.fundingSource,
      };
    }

    const sender = res.data.senderAccount;
    const tx = (res.data.transaction || (sender?.transactions as Transaction[])?.[0]) as
      | Transaction
      | undefined;
    if (tx) {
      showToast(
        tx.status === 'Successful'
          ? `Confirmed: Sent ${formatNaira(amount)} to ${tx.counterparty}`
          : tx.status === 'Failed' || tx.status === 'Reversed'
          ? `Transfer to ${tx.counterparty} did not complete (${tx.status})`
          : `Transfer of ${formatNaira(amount)} to ${tx.counterparty} is ${
              tx.status === 'Pending' ? 'Processing' : tx.status
            }`
      );
      if (tx.status === 'Successful') {
        triggerPushNotification({
          title: 'Bank Transfer Sent 📤',
          body: `You transferred ${formatNaira(amount)} to ${tx.counterparty} (${tx.bankName}).`,
        });
      }
      return { transaction: tx };
    }
    return { error: 'Transfer submitted without receipt details.' };
  };

  const handleRefreshBankTransferStatus = async (tx: Transaction): Promise<Transaction | undefined> => {
    if (!state.profile.normalizedPhone) return undefined;
    const res = await verifyBankTransferStatusApi({
      normalizedPhone: state.profile.normalizedPhone,
      reference: tx.reference,
    });
    if (!res.ok) {
      showToast(res.data.error ?? 'Unable to refresh transfer status.');
      return undefined;
    }
    if (res.data.senderAccount) {
      const sender = res.data.senderAccount;
      setSavedAccountSnapshot(sender);
      setState((prev) => ({
        ...prev,
        balance: sender.balance,
        transactions: sender.transactions as Transaction[],
        notifications: sender.notifications as NotificationItem[],
      }));
    }
    if (res.data.transaction) {
      const updatedTx = res.data.transaction as Transaction;
      setModal((prev) =>
        prev.kind === 'receipt' ? { kind: 'receipt', transaction: updatedTx } : prev
      );
      showToast(
        updatedTx.status === 'Successful'
          ? 'Transfer confirmed Successful by Flutterwave!'
          : updatedTx.status === 'Reversed'
          ? 'Transfer failed and debit was reversed to your balance.'
          : updatedTx.status === 'Failed'
          ? 'Transfer failed at Flutterwave.'
          : updatedTx.status === 'Initiated'
          ? 'Transfer was initiated; awaiting provider confirmation.'
          : 'Transfer is still processing at Flutterwave.'
      );
      return updatedTx;
    } else {
      showToast('Transfer is still processing.');
      return undefined;
    }
  };

  const handleRefreshTransactionStatus = async (
    tx: Transaction
  ): Promise<Transaction | undefined> => {
    if (!state.profile.normalizedPhone) return undefined;
    if (tx.category === 'airtime' || tx.category === 'data') {
      const res = await verifyBillStatusApi({
        normalizedPhone: state.profile.normalizedPhone,
        reference: tx.reference,
      });
      if (!res.ok) {
        showToast(res.data.error ?? 'Unable to refresh recharge status.');
        return undefined;
      }
      if (res.data.account) {
        const acc = res.data.account;
        setSavedAccountSnapshot(acc);
        setState((prev) => ({
          ...prev,
          balance: acc.balance,
          transactions: acc.transactions as Transaction[],
          notifications: acc.notifications as NotificationItem[],
        }));
      }
      if (res.data.transaction) {
        const updatedTx = res.data.transaction as Transaction;
        setModal((prev) =>
          prev.kind === 'receipt' ? { kind: 'receipt', transaction: updatedTx } : prev
        );
        showToast(
          updatedTx.status === 'Successful'
            ? 'Recharge confirmed Successful!'
            : updatedTx.status === 'Failed' || updatedTx.status === 'Reversed'
            ? 'Recharge failed and was refunded to your wallet.'
            : 'Recharge is still processing.'
        );
        return updatedTx;
      }
      return undefined;
    }
    return handleRefreshBankTransferStatus(tx);
  };

  const handleEmPayTransfer = async ({
    recipientIdentifier,
    amount,
    note,
    pin,
    idempotencyKey,
    stepUpChallengeId,
    stepUpOtpCode,
    faceSignature,
    livenessPassed,
  }: {
    recipientIdentifier: string;
    amount: number;
    note?: string;
    pin: string;
    idempotencyKey?: string;
    stepUpChallengeId?: string;
    stepUpOtpCode?: string;
    faceSignature?: number[];
    livenessPassed?: boolean;
  }): Promise<{
    error?: string;
    transaction?: Transaction;
    requiresStepUp?: boolean;
    requiresFaceLiveness?: boolean;
    hasEnrolledFace?: boolean;
    riskScore?: number;
    riskSignals?: string[];
    challengeId?: string;
    maskedEmail?: string;
    reason?: string;
    otpCode?: string;
    uncertain?: boolean;
    requiresVerification?: boolean;
  }> => {
    if (!amount || amount < 10) {
      return { error: 'Minimum transfer to an E&M Pay account is ₦10.' };
    }
    if (amount > state.balance) {
      return { error: 'Insufficient wallet balance for this transfer.' };
    }
    const senderPhone = state.profile.normalizedPhone;
    if (!senderPhone) {
      return { error: 'Please sign in again to complete your E&M Pay transfer.' };
    }

    const res = await transferToEmPayAccountApi({
      senderNormalizedPhone: senderPhone,
      recipientIdentifier,
      amount,
      note,
      pin,
      idempotencyKey,
      stepUpChallengeId,
      stepUpOtpCode,
      faceSignature,
      livenessPassed,
    });

    if (!res.ok) {
      return {
        error: res.data.error ?? 'Unable to complete E&M Pay transfer right now.',
        requiresStepUp: res.data.requiresStepUp,
        requiresFaceLiveness: res.data.requiresFaceLiveness,
        hasEnrolledFace: res.data.hasEnrolledFace,
        riskScore: res.data.riskScore,
        riskSignals: res.data.riskSignals,
        challengeId: res.data.challengeId,
        maskedEmail: res.data.maskedEmail,
        reason: res.data.reason,
        otpCode: res.data.otpCode,
        uncertain: res.data.uncertain,
        requiresVerification: res.data.requiresVerification,
      };
    }

    const sender = res.data.senderAccount;
    if (sender) {
      setSavedAccountSnapshot(sender);
      setState((prev) => ({
        ...prev,
        balance: sender.balance,
        transactions: sender.transactions as Transaction[],
        notifications: sender.notifications as NotificationItem[],
        faceVerification: sender.faceVerification ?? prev.faceVerification,
        trustedDevices: sender.trustedDevices ?? prev.trustedDevices,
        aiSecurityLogs: sender.aiSecurityLogs ?? prev.aiSecurityLogs,
      }));
    }

    const tx = res.data.transaction as Transaction | undefined;
    if (tx) {
      showToast(`Sent ${formatNaira(amount)} to ${tx.counterparty}`);
      triggerPushNotification({
        title: 'E&M Pay Transfer Sent ⚡',
        body: `You sent ${formatNaira(amount)} to ${tx.counterparty}.`,
      });
      return { transaction: tx };
    }
    return { error: 'Transfer recorded without receipt details.' };
  };

  const handlePayBill = async ({
    title,
    counterparty,
    accountNumber,
    amount,
    faceAmount,
    category,
    carrier,
    billerCode,
    itemCode,
    planId,
    billType,
    cashbackEarned,
    pin,
    idempotencyKey,
    stepUpChallengeId,
    stepUpOtpCode,
    faceSignature,
    livenessPassed,
  }: {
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
  }): Promise<{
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
  }> => {
    if (!amount || amount < 50) {
      return { error: 'Minimum recharge or bill payment is ₦50.' };
    }
    if (amount > state.balance) {
      return { error: 'Insufficient balance to complete this payment.' };
    }
    const activePhone = state.profile.normalizedPhone;
    if (!activePhone) {
      return { error: 'Please sign in again to complete this purchase.' };
    }

    const res = await payBillApi({
      normalizedPhone: activePhone,
      pin,
      amount,
      faceAmount,
      category,
      recipientPhone: accountNumber,
      carrier: carrier || 'mtn',
      title,
      counterparty,
      billerCode,
      itemCode,
      planId,
      billType,
      cashbackEarned,
      idempotencyKey,
      stepUpChallengeId,
      stepUpOtpCode,
      faceSignature,
      livenessPassed,
    });

    if (res.data.account) {
      const acc = res.data.account;
      setSavedAccountSnapshot(acc);
      setState((prev) => ({
        ...prev,
        balance: acc.balance,
        cashbackBalance: acc.cashbackBalance,
        earnedToday: acc.earnedToday,
        transactions: acc.transactions as Transaction[],
        notifications: acc.notifications as NotificationItem[],
        faceVerification: acc.faceVerification ?? prev.faceVerification,
        trustedDevices: acc.trustedDevices ?? prev.trustedDevices,
        aiSecurityLogs: acc.aiSecurityLogs ?? prev.aiSecurityLogs,
      }));
    }

    if (!res.ok) {
      return {
        error: res.data.error ?? 'Unable to complete purchase right now.',
        vtuWalletUnfunded: Boolean(res.data.vtuWalletUnfunded),
        transaction: res.data.transaction as Transaction | undefined,
        requiresStepUp: res.data.requiresStepUp,
        requiresFaceLiveness: res.data.requiresFaceLiveness,
        hasEnrolledFace: res.data.hasEnrolledFace,
        riskScore: res.data.riskScore,
        riskSignals: res.data.riskSignals,
        challengeId: res.data.challengeId,
        maskedEmail: res.data.maskedEmail,
        reason: res.data.reason,
        otpCode: res.data.otpCode,
      };
    }

    const tx = res.data.transaction as Transaction | undefined;
    if (tx) {
      showToast(
        tx.status === 'Pending'
          ? `${title} is processing — checking delivery status`
          : `${title} successful!`
      );
      if (tx.status === 'Successful') {
        triggerPushNotification({
          title:
            category === 'data'
              ? 'Data Bundle Activated 📶'
              : category === 'airtime'
              ? 'Airtime Purchase Successful ⚡'
              : `${title} Successful ✅`,
          body: `Your ${title} for ${accountNumber} (${formatNaira(amount)}) was delivered.`,
        });
      }
      return { transaction: tx };
    }
    return { error: 'Purchase completed without receipt details.' };
  };

  const handleMoveSavings = (
    goalId: string,
    amount: number,
    direction: 'deposit' | 'withdraw'
  ): string | null => {
    const goal = state.savingsGoals.find((g) => g.id === goalId);
    if (!goal) return 'Savings plan not found.';

    if (direction === 'deposit' && amount > state.balance) {
      return 'Insufficient Available Balance.';
    }
    if (direction === 'withdraw' && amount > goal.savedAmount) {
      return 'Amount exceeds plan balance.';
    }

    const newBalance = direction === 'deposit' ? state.balance - amount : state.balance + amount;
    const newSavedAmount =
      direction === 'deposit' ? goal.savedAmount + amount : goal.savedAmount - amount;

    const tx: Transaction = {
      id: `tx_${Date.now()}`,
      title:
        direction === 'deposit'
          ? `Saved to ${goal.title}`
          : `Withdrawn from ${goal.title}`,
      counterparty: goal.title,
      bankName: 'E&M Pay Wealth',
      accountNumber: goal.id.toUpperCase(),
      amount,
      type: direction === 'deposit' ? 'debit' : 'credit',
      category: 'savings',
      timestamp: formatOpayTimestamp(),
      reference: makeReference('OW'),
      status: 'Successful',
    };

    commitState((prev) => ({
      ...prev,
      balance: newBalance,
      savingsGoals: prev.savingsGoals.map((g) =>
        g.id === goalId ? { ...g, savedAmount: newSavedAmount } : g
      ),
      transactions: [tx, ...prev.transactions],
    }));
    return null;
  };

  const handleCreateGoal = (title: string, targetAmount: number) => {
    const newGoal: SavingsGoal = {
      id: `sav_${Date.now()}`,
      title,
      savedAmount: 0,
      targetAmount,
      interestRate: 16,
      maturityDate: 'Flexible Target',
      type: 'Target',
    };
    commitState((prev) => ({
      ...prev,
      savingsGoals: [...prev.savingsGoals, newGoal],
    }));
    showToast(`Created savings goal "${title}"`);
  };

  const handleApplyLoan = (
    _amount: number,
    _info: LoanApplicationInfo
  ): { error?: string; transaction?: Transaction } => {
    return {
      error:
        'Instant unbacked loan credit is disabled. Please fund your wallet via real bank transfer.',
    };
  };

  const handleBorrowLoan = (amount: number): string | null => {
    const res = handleApplyLoan(amount, {
      employmentStatus: 'Self-Employed',
      monthlyIncome: '₦100,000 - ₦250,000',
      loanPurpose: 'Personal',
      emergencyName: state.profile.fullName || state.profile.firstName,
      emergencyPhone: state.profile.phone,
      stateOfResidence: 'Lagos',
      tenureDays: 30,
      appliedAt: 'Just now',
    });
    return res.error ?? null;
  };

  const handleRepayLoan = (amount: number): string | null => {
    if (!amount || amount <= 0) return 'Enter a valid repayment amount.';
    if (amount > state.balance) return 'Insufficient wallet balance.';
    const repayAmt = Math.min(amount, state.loan.activeBalance);
    const nextActive = Math.max(0, state.loan.activeBalance - repayAmt);
    const unlocked90 = Boolean(state.loan.unlocked90Days) || nextActive === 0;

    const tx: Transaction = {
      id: `tx_${Date.now()}`,
      title: 'E&M Pay Loan Repayment',
      counterparty: 'E&M Pay Loan Center',
      bankName: 'E&M Pay Credit',
      accountNumber: state.profile.accountNumber,
      amount: repayAmt,
      type: 'debit',
      category: 'loan',
      timestamp: formatOpayTimestamp(),
      reference: makeReference('LR'),
      status: 'Successful',
    };
    commitState((prev) => ({
      ...prev,
      balance: prev.balance - repayAmt,
      loan: {
        ...prev.loan,
        activeBalance: nextActive,
        principalAmount: nextActive === 0 ? 0 : prev.loan.principalAmount,
        totalCharges: nextActive === 0 ? 0 : prev.loan.totalCharges,
        unlocked90Days: unlocked90,
      },
      transactions: [tx, ...prev.transactions],
    }));
    if (nextActive === 0 && !state.loan.unlocked90Days) {
      showToast('Loan repaid on time! 90 Days repayment plan is now unlocked.');
    } else {
      showToast(`Repaid ${formatNaira(repayAmt)} toward your loan`);
    }
    return null;
  };

  const handleClaimDailyCheckIn = () => {
    showToast('Promotional bonuses are disabled. Fund your wallet via real bank transfer.');
  };

  const handleRedeemCashback = () => {
    showToast('Promotional cashback redemptions are disabled — only real Flutterwave deposits apply.');
  };

  const handleToggleFreezeCard = (cardId: string) => {
    commitState((prev) => ({
      ...prev,
      cards: prev.cards.map((c) => (c.id === cardId ? { ...c, frozen: !c.frozen } : c)),
    }));
  };

  const handleUpdateCardLimit = (cardId: string, dailyLimit: number) => {
    commitState((prev) => ({
      ...prev,
      cards: prev.cards.map((c) => (c.id === cardId ? { ...c, dailyLimit } : c)),
    }));
  };

  const handleCreateVirtualCard = () => {
    const last4 = String(Math.floor(1000 + Math.random() * 9000));
    const newCard: BankCard = {
      id: `card_${Date.now()}`,
      label: `Virtual Card •${last4}`,
      scheme: 'Verve',
      kind: 'Virtual',
      maskedNumber: `5061 •••• •••• ${last4}`,
      fullNumber: `5061 8420 3319 ${last4}`,
      expiry: '11/30',
      cvv: String(Math.floor(100 + Math.random() * 900)),
      holderName: state.profile.fullName || state.profile.firstName,
      frozen: false,
      dailyLimit: 200000,
      currency: 'NGN',
    };
    commitState((prev) => ({
      ...prev,
      cards: [...prev.cards, newCard],
    }));
    showToast(`Created Virtual Card ending in ${last4}`);
  };

  const handleMarkAllNotificationsRead = () => {
    commitState((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, read: true })),
    }));
  };

  const handleUpdateProfile = (patch: Partial<UserProfile>, silent = false) => {
    commitState((prev) => ({
      ...prev,
      profile: { ...prev.profile, ...patch },
    }));
    if (!silent) {
      showToast('Profile settings updated');
    }
  };

  const handleSelectNavTab = (tab: NavTab) => {
    if (authStage === 'guest' && tab !== 'home') {
      setAuthStage('login');
      return;
    }
    setActiveTab(tab);
  };

  const totalWealth = state.savingsGoals.reduce((sum, g) => sum + g.savedAmount, 0);
  const totalBalance = state.balance + totalWealth;
  const unreadNotifications = state.notifications.filter((n) => !n.read).length;

  const navItems: { id: NavTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'rewards', label: 'Rewards', icon: Gift },
    { id: 'wealth', label: 'Wealth', icon: TrendingUp },
    { id: 'cards', label: 'Cards', icon: CreditCard },
    { id: 'me', label: 'Me', icon: UserIcon },
  ];

  if (showSplash) {
    return (
      <div className="min-h-[100dvh] w-full bg-[#BA7E44]">
        <AnimatePresence>
          <SplashScreen onComplete={() => setShowSplash(false)} />
        </AnimatePresence>
        <BankAlertBanner />
      </div>
    );
  }

  if (authStage === 'locked') {
    return (
      <>
        <LockScreen
          firstName={state.profile.firstName}
          normalizedPhone={state.profile.normalizedPhone}
          biometricCredentialId={state.profile.preferences?.biometricCredentialId}
          biometricHardwareMode={state.profile.preferences?.biometricHardwareMode}
          autoPromptBiometric={true}
          onUnlock={() => {
            hasUnlockedLaunchRef.current = true;
            setAuthStage('authenticated');
            if (state.profile.normalizedPhone) {
              void fetchAccountSnapshotApi(state.profile.normalizedPhone, true).then((acc) => {
                if (acc) setState(mapBackendAccountToState(acc));
              });
            }
            if (state.profile.preferences?.pushNotificationsEnabled !== false) {
              void requestPhoneNotificationPermission();
            }
          }}
          onSignOut={handleSignOut}
          onReplaySplash={() => setShowSplash(true)}
          biometricsEnabled={
            state.profile.biometricsEnabled !== false &&
            state.profile.preferences?.biometricLoginEnabled !== false
          }
        />
        <BankAlertBanner />
      </>
    );
  }

  if (authStage === 'login' || authStage === 'signup') {
    return (
      <div className="h-[100dvh] w-full overflow-y-auto bg-white text-[#1A1D23] select-none">
        {mapsQuotaExceeded && (
          <div className="sticky top-0 z-50 bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900 flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              Google Maps quota reached for the demo key. Live coordinate fallback remains active.
            </span>
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="font-bold underline shrink-0"
            >
              Fix Quota
            </a>
          </div>
        )}
        {toast && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full bg-[#1A1D23] text-white text-xs font-semibold shadow-lg whitespace-nowrap">
            {toast}
          </div>
        )}
        <AuthScreens
          mode={authStage}
          onSwitchMode={(nextMode) => setAuthStage(nextMode)}
          onBack={() => setAuthStage('guest')}
          onOpenHelp={() => setModal({ kind: 'assistant' })}
          onAuthComplete={handleAuthComplete}
        />
        {modal.kind === 'assistant' && (
          <HelpCenterPage
            initialTopic={modal.topic}
            isAuthenticated={false}
            onClose={() => setModal({ kind: 'none' })}
          />
        )}
        <ActionModals
          modal={modal}
          onClose={() => setModal({ kind: 'none' })}
          onOpenModal={setModal}
          balance={state.balance}
          profile={state.profile}
          beneficiaries={INITIAL_BENEFICIARIES}
          transactions={state.transactions}
          notifications={state.notifications}
          loan={state.loan}
          onTransfer={handleTransfer}
          onPayBill={handlePayBill}
          onBorrowLoan={handleBorrowLoan}
          onRepayLoan={handleRepayLoan}
          onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
          onUpdateProfile={handleUpdateProfile}
          onReplaySplash={() => setShowSplash(true)}
        />
        <BankAlertBanner />
      </div>
    );
  }

  return (
    <div className="h-[100dvh] w-full overflow-hidden flex flex-col lg:block lg:h-auto lg:min-h-screen lg:overflow-visible bg-[#F4F6F8] text-[#1A1D23] select-none">

      {mapsQuotaExceeded && (
        <div className="sticky top-0 z-50 bg-amber-50 border-b border-amber-200 px-4 py-2 text-xs text-amber-900 flex items-center justify-between gap-2 shrink-0">
          <span className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
            Google Maps quota reached. Interactive maps paused; live GPS coordinate tracking continues safely.
          </span>
          <a
            href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
            target="_blank"
            rel="noopener noreferrer"
            className="font-bold underline shrink-0"
          >
            Quota Help
          </a>
        </div>
      )}

      {/* Toast Feedback */}
      {toast && (
        <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full bg-[#1A1D23] text-white text-xs font-semibold shadow-lg whitespace-nowrap">
          {toast}
        </div>
      )}

      {/* Responsive Desktop + Mobile Shell */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row lg:min-h-screen">
        {/* Desktop Left Navigation Rail */}
        <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:justify-between bg-white border-r border-gray-100 p-5 shrink-0 sticky top-0 h-screen">
          <div>
            <div className="flex items-center justify-between gap-2 pb-5 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <span className="p-0.5 rounded-full bg-[#F5EBDD]">
                  <OPayLogo
                    size={36}
                    showTierBadge={authStage === 'authenticated'}
                    tierNumber={state.profile.tier.replace(/\D/g, '') || '1'}
                  />
                </span>
                <div>
                  <div className="text-[15px] font-bold text-[#1A1D23] leading-tight">E&amp;M Pay</div>
                  <div className="text-[11px] text-[#BA7E44] font-semibold">
                    {authStage === 'authenticated' ? `${state.profile.tier} Account` : 'Digital Banking'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSplash(true)}
                title="Replay Splash Screen"
                className="p-2 rounded-xl bg-[#F5EBDD] hover:bg-[#EBDDC9] text-[#BA7E44] transition-colors"
              >
                <Sparkles className="w-4 h-4" />
              </button>
            </div>

            <nav className="mt-5 space-y-1.5" aria-label="Main Navigation">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectNavTab(item.id)}
                    className={`w-full h-11 px-3.5 rounded-xl flex items-center gap-3 text-[14px] font-semibold transition-colors ${
                      active
                        ? 'bg-[#F5EBDD] text-[#BA7E44]'
                        : 'text-gray-600 hover:bg-[#F4F6F8] hover:text-[#1A1D23]'
                    }`}
                  >
                    <Icon className="w-5 h-5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>

            {authStage === 'guest' ? (
              <button
                type="button"
                onClick={() => setAuthStage('login')}
                className="mt-6 w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors shadow-[0_2px_10px_rgba(186,126,68,0.2)]"
              >
                Sign Up / Log In
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setModal({ kind: 'add-money' })}
                className="mt-6 w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] text-white text-sm font-semibold flex items-center justify-center gap-1.5 transition-colors shadow-[0_2px_10px_rgba(186,126,68,0.2)]"
              >
                <Plus className="w-4 h-4" />
                Add Money
              </button>
            )}
          </div>

          {authStage !== 'guest' ? (
            <button
              type="button"
              onClick={handleSignOut}
              className="w-full h-11 px-3.5 rounded-xl flex items-center gap-3 text-[13.5px] font-semibold text-red-500 hover:bg-red-50 transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setAuthStage('signup')}
              className="w-full h-11 px-3.5 rounded-xl flex items-center justify-center text-[13px] font-semibold text-[#BA7E44] bg-[#F5EBDD] hover:bg-[#F5EBDD] transition-colors"
            >
              Create Account
            </button>
          )}
        </aside>

        {/* Main Scrollable Viewport */}
        <main className="flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain lg:overflow-visible lg:px-8 lg:py-4">
          <div className="max-w-5xl mx-auto min-h-full">
            {activeTab === 'home' && authStage === 'guest' && (
              <GuestHomeView
                onOpenAuth={(screen) => setAuthStage(screen)}
                onOpenModal={setModal}
              />
            )}

            {activeTab === 'home' && authStage === 'authenticated' && (
              <HomeDashboard
                profile={state.profile}
                balance={state.balance}
                earnedToday={state.earnedToday}
                businessSalesToday={state.businessSalesToday}
                activeLoanBalance={state.loan.activeBalance}
                frozen={state.frozen}
                liveAppSettings={liveAppSettings}
                hideBalance={state.hideBalance}
                onToggleHideBalance={handleToggleHideBalance}
                latestTransaction={state.transactions[0]}
                unreadNotifications={unreadNotifications}
                onOpenModal={setModal}
                onSwitchTab={setActiveTab}
                onRefresh={handleRefreshDashboard}
              />
            )}

            {activeTab === 'rewards' && authStage === 'authenticated' && (
              <RewardsView
                cashbackBalance={state.cashbackBalance}
                checkedInToday={state.checkedInToday}
                profile={state.profile}
                onClaimDailyCheckIn={handleClaimDailyCheckIn}
                onRedeemCashback={handleRedeemCashback}
                onOpenModal={setModal}
                onNotify={showToast}
                onSwitchTab={setActiveTab}
              />
            )}

            {activeTab === 'wealth' && authStage === 'authenticated' && (
              <WealthView
                availableBalance={state.balance}
                savingsGoals={state.savingsGoals}
                hideBalance={state.hideBalance}
                autoSweepEnabled={Boolean(state.profile.preferences?.savingsAutoSweep)}
                interestAlertsEnabled={state.profile.preferences?.savingsInterestAlerts !== false}
                onToggleHideBalance={handleToggleHideBalance}
                onMoveSavings={handleMoveSavings}
                onCreateGoal={handleCreateGoal}
              />
            )}

            {activeTab === 'cards' && authStage === 'authenticated' && (
              <CardsView
                cards={state.cards}
                onToggleFreeze={handleToggleFreezeCard}
                onUpdateLimit={handleUpdateCardLimit}
                onCreateVirtualCard={handleCreateVirtualCard}
              />
            )}

            {activeTab === 'me' && authStage === 'authenticated' && (
              <MeView
                profile={state.profile}
                totalBalance={totalBalance}
                earnedToday={state.earnedToday}
                hideBalance={state.hideBalance}
                onToggleHideBalance={handleToggleHideBalance}
                onOpenModal={setModal}
                onSwitchTab={setActiveTab}
                onSignOut={handleSignOut}
              />
            )}
          </div>
        </main>

        {/* Pinned Bottom Tab Bar (Mobile & Tablet) */}
        <nav
          aria-label="Bottom Navigation"
          className="lg:hidden shrink-0 z-30 bg-white border-t border-gray-100 pb-safe"
        >
          <div className="grid grid-cols-5 h-[58px] items-center">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectNavTab(item.id)}
                  className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                    active ? 'text-[#BA7E44]' : 'text-[#6B7280] hover:text-[#1A1D23]'
                  }`}
                >
                  <Icon className={`w-[21px] h-[21px] ${active ? 'stroke-[2.3]' : 'stroke-[1.8]'}`} />
                  <span className={`text-[11px] leading-tight ${active ? 'font-semibold' : 'font-medium'}`}>
                    {item.label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>

      {/* Full-Page Airtime & Data Experience */}
      {authStage === 'authenticated' &&
        modal.kind === 'bills' &&
        (modal.service === 'airtime' || modal.service === 'data') && (
          <AirtimeDataPage
            mode={modal.service}
            balance={state.balance}
            profile={state.profile}
            transactions={state.transactions}
            onBack={() => setModal({ kind: 'none' })}
            onOpenHistory={() => setModal({ kind: 'transactions' })}
            onOpenAddMoney={() => setModal({ kind: 'add-money' })}
            onOpenUssd={() => setModal({ kind: 'ussd' })}
            onOpenTvBills={() => setModal({ kind: 'bills', service: 'tv' })}
            onPayBill={handlePayBill}
            onCompleteReceipt={(transaction) => setModal({ kind: 'receipt', transaction })}
          />
        )}



      {/* Full-Page Settings & About Experience */}
      {authStage === 'authenticated' && modal.kind === 'settings' && (
        <SettingsPage
          profile={state.profile}
          balance={state.balance}
          hideBalance={state.hideBalance}
          faceVerification={state.faceVerification}
          trustedDevices={state.trustedDevices}
          aiSecurityLogs={state.aiSecurityLogs}
          onBack={() => setModal({ kind: 'none' })}
          onOpenModal={setModal}
          onOpenSavings={() => setActiveTab('wealth')}
          onUpdateProfile={handleUpdateProfile}
          onUpdateAccountFromBackend={(acc) => {
            const typed = acc as BackendAccountPayload;
            setSavedAccountSnapshot(typed);
            setState(mapBackendAccountToState(typed));
          }}
          onToggleHideBalance={handleToggleHideBalance}
          onReplaySplash={() => setShowSplash(true)}
          onLockApp={() => {
            setModal({ kind: 'none' });
            setAuthStage('locked');
          }}
          onSignOut={handleSignOut}
          onNotify={showToast}
          onTriggerPushAlert={(title, body) => triggerPushNotification({ title, body })}
        />
      )}

      {/* Full-Page E&M Pay Transactions History */}
      {authStage === 'authenticated' && modal.kind === 'transactions' && (
        <TransactionsPage
          transactions={state.transactions}
          onBack={() => {
            setReceiptReturnToHistory(false);
            setModal({ kind: 'none' });
          }}
          onSelectTransaction={(transaction) => {
            setReceiptReturnToHistory(true);
            setModal({ kind: 'receipt', transaction });
          }}
        />
      )}

      {/* Full-Page Transfer Experience (E&M Pay Registered Accounts & Other Banks) */}
      {authStage === 'authenticated' && modal.kind === 'transfer' && (
        <BankTransferPage
          mode={modal.mode}
          balance={state.balance}
          profile={state.profile}
          frozen={state.frozen}
          liveAppSettings={liveAppSettings}
          beneficiaries={INITIAL_BENEFICIARIES}
          transactions={state.transactions}
          onBack={() => setModal({ kind: 'none' })}
          onOpenHistory={() => setModal({ kind: 'transactions' })}
          onOpenAddMoney={() => setModal({ kind: 'add-money' })}
          onOpenWealth={() => {
            setModal({ kind: 'none' });
            setActiveTab('wealth');
          }}
          onOpenCards={() => {
            setModal({ kind: 'none' });
            setActiveTab('cards');
          }}
          onOpenBills={(service) => setModal({ kind: 'bills', service })}
          onTransfer={handleTransfer}
          onEmPayTransfer={handleEmPayTransfer}
          onRefreshStatus={handleRefreshBankTransferStatus}
          onCompleteReceipt={(transaction) => {
            setReceiptReturnToHistory(false);
            setModal({ kind: 'receipt', transaction });
          }}
        />
      )}

      {/* Full-Page QR Pay & Receive Scanner */}
      {authStage === 'authenticated' && modal.kind === 'qr' && (
        <QrPayModal
          balance={state.balance}
          profile={state.profile}
          frozen={state.frozen}
          emPayTransfersEnabled={liveAppSettings?.emPayTransfersEnabled !== false}
          onClose={() => setModal({ kind: 'none' })}
          onEmPayTransfer={handleEmPayTransfer}
          onCompleteReceipt={(transaction) => {
            setReceiptReturnToHistory(false);
            setModal({ kind: 'receipt', transaction });
          }}
        />
      )}

      {/* Full-Page FDL Marketplace & Live Delivery Location */}
      {authStage === 'authenticated' && modal.kind === 'marketplace' && (
        <MarketplacePage
          profile={state.profile}
          balance={state.balance}
          frozen={state.frozen}
          initialTab={modal.initialTab}
          onBack={() => setModal({ kind: 'none' })}
          onOpenSupport={(topic) =>
            setModal({
              kind: 'assistant',
              topic: topic || 'List My Products on FDL Marketplace',
            })
          }
          onUpdateAccountFromBackend={(acc) => {
            const typed = acc as BackendAccountPayload;
            setSavedAccountSnapshot(typed);
            setState(mapBackendAccountToState(typed));
          }}
          onCompleteReceipt={(transaction) => {
            setReceiptReturnToHistory(false);
            setModal({ kind: 'receipt', transaction });
          }}
          onNotify={showToast}
        />
      )}

      {/* Kyc Identity Verification & Dedicated Bank Account Generation Modal */}
      {authStage === 'authenticated' && modal.kind === 'verify-kyc' && (
        <KycVerificationModal
          isOpen={true}
          profile={state.profile}
          virtualAccount={state.virtualAccount}
          initialIdType={modal.initialIdType}
          onClose={() => setModal({ kind: 'none' })}
          onVerificationComplete={(account, virtualAccount) => {
            commitState((prev) => ({
              ...prev,
              profile: account.profile,
              virtualAccount,
            }));
            showToast(`Bank account ready: ${virtualAccount.accountNumber}`);
          }}
        />
      )}

      {/* Full-Page Add Money (Flutterwave Bank Transfer & Card/USSD) */}
      {authStage === 'authenticated' && modal.kind === 'add-money' && (
        <AddMoneyPage
          balance={state.balance}
          profile={state.profile}
          frozen={state.frozen}
          depositsEnabled={liveAppSettings?.depositsEnabled !== false}
          initialVirtualAccount={state.virtualAccount}
          onBack={() => setModal({ kind: 'none' })}
          onOpenHistory={() => setModal({ kind: 'transactions' })}
          onDepositCredited={handleFlwDepositCredited}
          onVirtualAccountCreated={(account, virtualAccount) => {
            commitState((prev) => ({
              ...prev,
              profile: account.profile,
              virtualAccount,
            }));
            showToast(`Bank account ready: ${virtualAccount.accountNumber}`);
          }}
        />
      )}

      {/* Full-Page Transaction Details & Share Receipt */}
      {authStage === 'authenticated' && modal.kind === 'receipt' && (
        <TransactionReceiptPage
          transaction={
            state.transactions.find((t) => t.reference === modal.transaction.reference) ??
            modal.transaction
          }
          profile={state.profile}
          onBack={() => {
            if (receiptReturnToHistory) {
              setReceiptReturnToHistory(false);
              setModal({ kind: 'transactions' });
            } else {
              setModal({ kind: 'none' });
            }
          }}
          onReportIssue={(tx) => {
            setReceiptReturnToHistory(false);
            setModal({
              kind: 'assistant',
              topic: `Dispute for transaction ${tx.reference} (${formatNaira(tx.amount)})`,
            });
          }}
          onTransferAgain={(tx) => {
            setReceiptReturnToHistory(false);
            if (tx.category === 'deposit') {
              setModal({ kind: 'add-money' });
            } else if (tx.category === 'airtime' || tx.category === 'data') {
              setModal({ kind: 'bills', service: tx.category });
            } else if (tx.category === 'tv' || tx.category === 'betting') {
              setModal({ kind: 'bills', service: tx.category });
            } else {
              setModal({
                kind: 'transfer',
                mode:
                  tx.bankName.includes('E&M') || tx.bankName.includes('FastDL')
                    ? 'opay'
                    : 'bank',
              });
            }
          }}
          onViewRecords={() => {
            setReceiptReturnToHistory(false);
            setModal({ kind: 'transactions' });
          }}
          onRefreshStatus={handleRefreshTransactionStatus}
        />
      )}

      {/* Full-App Operations & VTU Admin Console (accessible directly at /admin or from authorized admin Me tab) */}
      {modal.kind === 'admin' && (
        <AdminDashboardModal
          currentWalletEmail={authStage === 'authenticated' ? state.profile.email : undefined}
          onClose={() => {
            setModal({ kind: 'none' });
            if (isAdminDeepLink()) {
              window.history.replaceState({}, document.title, '/');
            }
          }}
        />
      )}

      {/* Full-Page Trained AI Help Center & Email Support (support@fastdlexpress.com) */}
      {modal.kind === 'assistant' && (
        <HelpCenterPage
          initialTopic={modal.topic}
          profile={authStage === 'authenticated' ? state.profile : undefined}
          isAuthenticated={authStage === 'authenticated'}
          onClose={() => setModal({ kind: 'none' })}
        />
      )}

      {/* Interactive Modals & Sheets */}
      <ActionModals
        modal={modal}
        onClose={() => setModal({ kind: 'none' })}
        onOpenModal={setModal}
        balance={state.balance}
        profile={state.profile}
        beneficiaries={INITIAL_BENEFICIARIES}
        transactions={state.transactions}
        notifications={state.notifications}
        loan={state.loan}
        onTransfer={handleTransfer}
        onPayBill={handlePayBill}
        onBorrowLoan={handleBorrowLoan}
        onRepayLoan={handleRepayLoan}
        onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
        onUpdateProfile={handleUpdateProfile}
        onReplaySplash={() => setShowSplash(true)}
      />
      <BankAlertBanner
        onOpenNotifications={() => {
          if (authStage === 'authenticated') {
            setModal({ kind: 'notifications' });
          }
        }}
      />
    </div>
  );
}
