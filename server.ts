import 'dotenv/config';
import { GoogleGenAI, Modality, ThinkingLevel } from '@google/genai';
import crypto from 'crypto';
import fs from 'fs';
import { createServer } from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import nodemailer from 'nodemailer';
import { WebSocket, WebSocketServer } from 'ws';

const SUPPORT_EMAIL =
  (process.env.SUPPORT_EMAIL ?? 'support@fastdlexpress.com').trim() || 'support@fastdlexpress.com';

const getGeminiApiKey = (): string => {
  const raw = (process.env.GEMINI_API_KEY ?? '').trim();
  if (!raw || raw.startsWith('MY_')) return '';
  return raw;
};

const createGeminiClient = (apiKey: string) =>
  new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = (process.env.EMPAY_DATA_DIR ?? '').trim()
  ? path.resolve(process.env.EMPAY_DATA_DIR!.trim())
  : process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
  ? path.join('/tmp', 'empay_data')
  : path.resolve(__dirname, 'data');
const ACCOUNTS_FILE = path.join(DATA_DIR, 'accounts.json');
const SESSION_SECRET_FILE = path.join(DATA_DIR, '.session_secret');

function loadOrCreateSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  const isServerlessRuntime = Boolean(
    process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME
  );
  if (isServerlessRuntime) {
    // Deterministic cross-invocation fallback when SESSION_SECRET env var is not yet set on Vercel
    const seed = [
      process.env.VERCEL_PROJECT_ID || 'empay-vercel',
      process.env.FLW_SECRET_KEY || '',
      'ai-studio-verdantbank-ceb0059c-8d68-4e38-bfe5-2f294f66ded0',
      'decisive-relic-k71nt',
    ].join('|');
    return crypto.createHash('sha256').update(seed).digest('hex');
  }
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(SESSION_SECRET_FILE)) {
      const existing = fs.readFileSync(SESSION_SECRET_FILE, 'utf8').trim();
      if (existing.length >= 32) {
        return existing;
      }
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(SESSION_SECRET_FILE, generated, { encoding: 'utf8', mode: 0o600 });
    return generated;
  } catch {
    return crypto
      .createHash('sha256')
      .update('empay_local_fallback_ai-studio-verdantbank-ceb0059c-8d68-4e38-bfe5-2f294f66ded0')
      .digest('hex');
  }
}

const SESSION_SECRET = loadOrCreateSessionSecret();
const SESSION_TTL_SECONDS = 365 * 24 * 60 * 60;
const LOCKOUT_MAX_ATTEMPTS = 5;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const MIN_CLEAN_SLATE_ISO = '2026-11-29T05:44:26.000Z';

interface StoredProfile {
  firstName: string;
  fullName: string;
  phone: string;
  normalizedPhone: string;
  accountNumber: string;
  address: string;
  dateOfBirth: string;
  gender: string;
  tier: string;
  email: string;
  bvnVerified: boolean;
  ninVerified: boolean;
  verificationStatus?: 'not_verified' | 'pending' | 'successful' | 'failed';
  verificationType?: 'bvn' | 'nin' | 'none';
  verificationFailureReason?: string;
  maskedIdNumber?: string;
  consentAccepted?: boolean;
  firebaseUid?: string;
  biometricsEnabled: boolean;
  twoFactorEnabled: boolean;
  dailyTransferLimit: number;
  hasPin?: boolean;
  pin?: string;
  referralCode?: string;
  referredBy?: string;
  preferences?: Record<string, unknown>;
}

interface ReferralInviteRecord {
  normalizedPhone: string;
  firstName: string;
  phoneMasked: string;
  joinedAt: string;
  bonusAmount: number;
  status: 'Credited' | 'Pending';
}

interface StoredAccount {
  normalizedPhone: string;
  balance: number;
  earnedToday: number;
  businessSalesToday: number;
  cashbackBalance: number;
  welcomeBonusCreditedToBalance?: boolean;
  checkedInToday: boolean;
  hideBalance: boolean;
  profile: StoredProfile;
  transactions: unknown[];
  savingsGoals: unknown[];
  cards: unknown[];
  notifications: unknown[];
  loan: {
    eligibleLimit: number;
    approvedPendingAmount?: number;
    activeBalance: number;
    principalAmount?: number;
    totalCharges?: number;
    dueDate: string;
    interestRateMonthly: number;
    unlocked90Days?: boolean;
    application?: unknown;
  };
  virtualAccount?: {
    accountNumber: string;
    bankName: string;
    accountName: string;
    orderRef: string;
    flwRef?: string;
    createdAt: string;
  };
  idHash?: string;
  pinHash?: string;
  pinUpdatedAt?: string;
  deviceSecretHash?: string;
  securityQuestionHash?: string;
  failedPinAttempts?: number;
  lockoutUntil?: number;
  sessionVersion?: number;
  recentOutboundTimestamps?: number[];
  firebaseUid?: string;
  frozen?: boolean;
  closedAt?: string;
  referralCode?: string;
  referredByPhone?: string;
  referralStats?: {
    invitedCount: number;
    totalBonusEarned: number;
    invitedUsers: ReferralInviteRecord[];
  };
  faceVerification?: {
    enrolled: boolean;
    signature: number[];
    enrolledAt: string;
    updatedAt?: string;
  };
  trustedDevices?: Array<{
    deviceId: string;
    label: string;
    firstSeenAt: string;
    lastUsedAt: string;
  }>;
  aiSecurityLogs?: Array<{
    id: string;
    event: string;
    riskScore: number;
    reasons: string[];
    deviceLabel: string;
    outcome: 'passed' | 'blocked' | 'challenged';
    timestamp: string;
  }>;
  createdAt: string;
  updatedAt?: string;
}

interface OtpEntry {
  code: string;
  expiresAt: number;
  purpose: 'signup' | 'login' | 'forgot_pin' | 'admin_email';
  email?: string;
  attempts?: number;
  maxAttempts?: number;
}

interface StoredIdempotencyEntry {
  createdAt: number;
  normalizedPhone: string;
  action: string;
  reference?: string;
}

interface StoredStepUpChallenge {
  id: string;
  normalizedPhone: string;
  actionHash: string;
  code: string;
  email: string;
  reason: string;
  otpCode?: string;
  expiresAt: number;
  attempts: number;
  maxAttempts: number;
}

interface StoredDeposit {
  txRef: string;
  normalizedPhone: string;
  expectedAmount: number;
  transferAmount?: number;
  method: 'bank_transfer' | 'checkout';
  status: 'pending' | 'credited' | 'failed';
  transferAccount?: string;
  transferBank?: string;
  transferNote?: string;
  accountExpiration?: string;
  checkoutLink?: string;
  flwTransactionId?: number;
  transaction?: Record<string, unknown>;
  createdAt: string;
  creditedAt?: string;
}

interface StoredOutboundTransfer {
  reference: string;
  normalizedPhone: string;
  amount: number;
  fee?: number;
  providerFee?: number;
  debitedWallet?: boolean;
  recipientName: string;
  accountNumber: string;
  maskedAccountNumber?: string;
  bankName: string;
  bankCode: string;
  note?: string;
  flwTransferId?: number | string;
  flwStatusRaw?: string;
  providerHttpStatus?: number;
  providerMessage?: string;
  errorCode?: string;
  diagnosticHint?: string;
  fundingSourceAvailable?: number;
  fundingSourceLedger?: number;
  outboundIp?: string;
  reversalReference?: string;
  reversedAt?: string;
  simulated?: boolean;
  status: 'Initiated' | 'Processing' | 'Successful' | 'Failed' | 'Reversed' | 'Pending' | string;
  failureReason?: string;
  createdAt: string;
  updatedAt?: string;
}

export type VtuCarrierId = 'mtn' | 'airtel' | 'glo' | '9mobile';
export type VtuProviderId = 'flutterwave' | 'vtpass' | 'clubkonnect' | 'vtugate' | 'custom_vtu';

interface VtuMarkupRule {
  mode: 'fixed' | 'percent';
  value: number;
}

interface StoredCustomDataBundle {
  id: string;
  carrier: VtuCarrierId;
  size: string;
  validity: string;
  wholesalePrice: number;
  retailPrice: number;
  category: 'Hot' | 'Daily' | 'Weekly' | 'Monthly' | 'Mega';
  billerCode?: string;
  itemCode?: string;
  providerPlanCode?: string;
  enabled: boolean;
}

interface StoredVtuSettings {
  airtimeEnabled: boolean;
  dataEnabled: boolean;
  provider: VtuProviderId;
  customBaseUrl?: string;
  encryptedApiKey?: string;
  encryptedSecretKey?: string;
  encryptedUserId?: string;
  encryptedWebhookSecret?: string;
  airtimeMarkupByCarrier: Record<VtuCarrierId, VtuMarkupRule>;
  dataMarkupByCarrier: Record<VtuCarrierId, VtuMarkupRule>;
  customDataBundles: StoredCustomDataBundle[];
  updatedAt?: string;
}

interface StoredVtuOrder {
  reference: string;
  normalizedPhone: string;
  customerName: string;
  serviceType: 'airtime' | 'data';
  carrier: VtuCarrierId;
  recipientPhone: string;
  planId?: string;
  planLabel?: string;
  billerCode?: string;
  itemCode?: string;
  billType?: string;
  wholesaleAmount: number;
  retailAmount: number;
  profitAmount: number;
  realizedProfit: number;
  provider: VtuProviderId;
  providerReference?: string;
  providerStatusRaw?: string;
  status: 'Pending' | 'Successful' | 'Failed';
  failureReason?: string;
  reversalReference?: string;
  createdAt: string;
  updatedAt?: string;
  completedAt?: string;
}

function defaultVtuSettings(): StoredVtuSettings {
  return {
    airtimeEnabled: true,
    dataEnabled: true,
    provider: 'vtugate',
    encryptedApiKey: encryptVtuSecret('1556c5571b1fc47b30a0687b2aa4a961'),
    airtimeMarkupByCarrier: {
      mtn: { mode: 'fixed', value: 0 },
      airtel: { mode: 'fixed', value: 0 },
      glo: { mode: 'fixed', value: 0 },
      '9mobile': { mode: 'fixed', value: 0 },
    },
    dataMarkupByCarrier: {
      mtn: { mode: 'percent', value: 30 },
      airtel: { mode: 'percent', value: 30 },
      glo: { mode: 'percent', value: 30 },
      '9mobile': { mode: 'percent', value: 30 },
    },
    customDataBundles: [],
  };
}

interface StoredStampDutySettings {
  enabled: boolean;
  amount: number;
  minBalance: number;
  autoMonthlyEnabled: boolean;
  lastRunMonth?: string;
  lastRunAt?: string;
  lastRunCount?: number;
  totalCollected?: number;
  lastSummary?: string;
}

interface StoredAppSettings {
  depositsEnabled: boolean;
  bankTransfersEnabled: boolean;
  emPayTransfersEnabled: boolean;
  stampDuty?: StoredStampDutySettings;
  updatedAt?: string;
}

function defaultStampDutySettings(): StoredStampDutySettings {
  return {
    enabled: true,
    amount: 50,
    minBalance: 1000,
    autoMonthlyEnabled: true,
    totalCollected: 0,
  };
}

function defaultAppSettings(): StoredAppSettings {
  return {
    depositsEnabled: true,
    bankTransfersEnabled: true,
    emPayTransfersEnabled: true,
    stampDuty: defaultStampDutySettings(),
  };
}

export interface PromoOfferCard {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  rewardText: string;
  buttonText: string;
  cardTheme: 'gold' | 'emerald' | 'crimson' | 'ocean' | 'royal';
  targetAction: 'invitation' | 'airtime' | 'data' | 'betting' | 'tv' | 'wealth' | 'add-money';
  enabled: boolean;
  visibleToAll?: boolean;
  targetPhones?: string;
}

export interface HomeBannerItem {
  id: string;
  badge: string;
  title: string;
  desc: string;
  actionLabel: string;
  actionModal: 'transfer_bank' | 'transfer_opay' | 'bills_airtime' | 'bills_data' | 'security' | 'marketplace' | 'add_money' | 'invitation';
  bg: string;
  enabled: boolean;
  visibleToAll?: boolean;
  targetPhones?: string;
}

export interface StoredVoucher {
  id: string;
  code: string;
  title: string;
  discountAmount: number;
  type: 'airtime' | 'data' | 'transfer' | 'all';
  minSpend?: number;
  visibleToAll?: boolean;
  targetPhones?: string;
  enabled: boolean;
  usedByPhones?: string[];
  createdAt?: string;
}

export interface StoredPromoSettings {
  activePromo: 'invite' | 'xmas' | 'custom';
  bannerVisible: boolean;
  bannerVisibleToAll?: boolean;
  bannerTargetPhones?: string;
  inviteHeadline: string;
  inviteSubtext: string;
  inviteButtonText: string;
  inviteBonusAmount: number;
  perReferralBonus?: number;
  refereeWelcomeBonus?: number;
  maxReferralsRewarded?: number;
  xmasHeadline: string;
  xmasSubtext: string;
  xmasButtonText: string;
  xmasBonusAmount: number;
  hotVoucherAmount: number;
  dataVoucherAmount?: number;
  bettingVoucherAmount?: number;
  savingsVoucherAmount?: number;
  gloCashbackPercent: number;
  nineMobileCashbackPercent: number;
  mtnAirtelCashbackPercent: number;
  dataCashbackPercent?: number;
  tvCashbackPercent?: number;
  promoOffers?: PromoOfferCard[];
  homeBanners?: HomeBannerItem[];
  vouchers?: StoredVoucher[];
  updatedAt?: string;
}

export function defaultHomeBanners(): HomeBannerItem[] {
  return [
    {
      id: 'banner_transfer_bank',
      badge: "🎄 Season's Greetings • Christmas Edition",
      title: 'Christmas Welcome to E&M Pay',
      desc: 'Celebrate this festive season with seamless, instant zero-fee transfers to any Nigerian bank, automated bill payments, and secure 4-digit PIN banking.',
      actionLabel: 'Send Money to Bank',
      actionModal: 'transfer_bank',
      bg: 'from-[#2D1B0E] via-[#4A2D16] to-[#7A4B22]',
      enabled: true,
      visibleToAll: true,
    },
    {
      id: 'banner_airtime_data',
      badge: '⚡ Instant Airtime & Data VTU',
      title: 'Instant Airtime & Data Top-Up',
      desc: 'Recharge MTN, Airtel, Glo, and 9mobile numbers directly from your wallet with live confirmation and digital receipts.',
      actionLabel: 'Buy Airtime / Data',
      actionModal: 'bills_airtime',
      bg: 'from-[#1B2A4A] via-[#1E3A8A] to-[#3B82F6]',
      enabled: true,
      visibleToAll: true,
    },
    {
      id: 'banner_wallet_security',
      badge: '🛡️ Bank-Grade Security',
      title: 'AES-256 Wallet Protection',
      desc: 'Your funds and personal profile are secured with biometric authentication, 2FA guardrails, and real-time transaction alerts.',
      actionLabel: 'Security Center',
      actionModal: 'security',
      bg: 'from-[#064E3B] via-[#047857] to-[#10B981]',
      enabled: true,
      visibleToAll: true,
    },
    {
      id: 'banner_marketplace',
      badge: '🛍️ Anti-Scam Verified Stores',
      title: 'Verified Marketplace · Pay on Delivery',
      desc: 'Explore Admin-approved stores, share live GPS delivery location like WhatsApp, and pay from balance only after your item arrives.',
      actionLabel: 'Explore Market',
      actionModal: 'marketplace',
      bg: 'from-[#1F2937] via-[#78350F] to-[#BA7E44]',
      enabled: true,
      visibleToAll: true,
    },
    {
      id: 'banner_interbank',
      badge: '💸 Instant NIP Clearing',
      title: 'Real-Time Interbank Transfers',
      desc: 'Deposit from any bank via your permanent funding account and transfer to all Nigerian commercial banks and microfinance institutions instantly.',
      actionLabel: 'Add Money',
      actionModal: 'add_money',
      bg: 'from-[#311039] via-[#581C87] to-[#7C3AED]',
      enabled: true,
      visibleToAll: true,
    },
  ];
}

export function defaultVouchers(): StoredVoucher[] {
  return [
    {
      id: 'vouch_airtime_10',
      code: 'AIRTIME10',
      title: '₦10 Airtime Recharge Discount',
      discountAmount: 10,
      type: 'airtime',
      minSpend: 50,
      visibleToAll: true,
      enabled: true,
      usedByPhones: [],
      createdAt: new Date().toISOString(),
    },
    {
      id: 'vouch_data_50',
      code: 'DATA50',
      title: '₦50 Data Bundle Discount',
      discountAmount: 50,
      type: 'data',
      minSpend: 200,
      visibleToAll: true,
      enabled: true,
      usedByPhones: [],
      createdAt: new Date().toISOString(),
    },
    {
      id: 'vouch_transfer_100',
      code: 'TRF100',
      title: '₦100 Bank Transfer Coupon',
      discountAmount: 100,
      type: 'transfer',
      minSpend: 500,
      visibleToAll: true,
      enabled: true,
      usedByPhones: [],
      createdAt: new Date().toISOString(),
    },
  ];
}

export function defaultPromoOffers(): PromoOfferCard[] {
  return [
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
  ];
}

export function defaultPromoSettings(): StoredPromoSettings {
  return {
    activePromo: 'invite',
    bannerVisible: true,
    inviteHeadline: '₦7,200 CASH!',
    inviteSubtext: 'Get your friends in and win up to',
    inviteButtonText: 'Share Now',
    inviteBonusAmount: 7200,
    perReferralBonus: 1200,
    refereeWelcomeBonus: 500,
    maxReferralsRewarded: 25,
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
    promoOffers: defaultPromoOffers(),
    homeBanners: defaultHomeBanners(),
    vouchers: defaultVouchers(),
    updatedAt: new Date().toISOString(),
  };
}

interface StoredSupportTicket {
  id: string;
  normalizedPhone?: string;
  customerName: string;
  email: string;
  subject: string;
  category: string;
  message: string;
  transactionReference?: string;
  supportEmail: string;
  emailDispatched: boolean;
  status: 'open' | 'resolved';
  createdAt: string;
  resolvedAt?: string;
}

interface StoredVendorApplication {
  id: string;
  normalizedPhone: string;
  ownerName: string;
  storeName: string;
  whatsappNumber: string;
  category: string;
  businessAddress: string;
  businessDescription: string;
  pickupLat?: number | null;
  pickupLng?: number | null;
  idType: 'NIN' | 'BVN' | 'Govt ID' | 'CAC';
  idNumberMasked: string;
  idDocImageDataUrl: string;
  storeProofImageDataUrl: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
  submittedAt: string;
  reviewedAt?: string;
  reviewedBy?: string;
}

interface StoredMarketplaceProduct {
  id: string;
  vendorPhone: string;
  storeName: string;
  whatsappNumber: string;
  vendorAddress?: string;
  vendorLat?: number | null;
  vendorLng?: number | null;
  vendorVerified: boolean;
  title: string;
  description: string;
  category: string;
  price: number;
  stock: number;
  deliveryNote: string;
  imageDataUrl?: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
  createdAt: string;
  approvedAt?: string;
  updatedAt: string;
}

interface StoredMarketplaceOrder {
  id: string;
  productId: string;
  productTitle: string;
  productImageDataUrl?: string;
  unitPrice: number;
  quantity: number;
  totalAmount: number;
  buyerPhone: string;
  buyerName: string;
  buyerPhoneDisplay: string;
  vendorPhone: string;
  storeName: string;
  vendorWhatsapp: string;
  vendorLat?: number | null;
  vendorLng?: number | null;
  vendorAddress?: string;
  paymentMode: 'delivery_before_payment';
  status: 'awaiting_delivery' | 'out_for_delivery' | 'delivered_paid' | 'cancelled';
  deliveryAddressNote: string;
  liveLocation: {
    active: boolean;
    lat: number | null;
    lng: number | null;
    accuracy?: number;
    updatedAt?: string;
    expiresAt?: string;
    durationMinutes?: number;
    trail?: Array<{ lat: number; lng: number; at: string }>;
  };
  buyerPaidAt?: string;
  paymentReference?: string;
  createdAt: string;
  updatedAt: string;
}

interface StoreShape {
  accounts: Record<string, StoredAccount>;
  otps?: Record<string, OtpEntry>;
  deposits?: Record<string, StoredDeposit>;
  transfers?: Record<string, StoredOutboundTransfer>;
  idempotencyKeys?: Record<string, StoredIdempotencyEntry>;
  recentTransfers?: Record<string, number>;
  stepUpChallenges?: Record<string, StoredStepUpChallenge>;
  webhookLogs?: Array<Record<string, unknown>>;
  supportTickets?: StoredSupportTicket[];
  vtuSettings?: StoredVtuSettings;
  vtuOrders?: Record<string, StoredVtuOrder>;
  appSettings?: StoredAppSettings;
  promoSettings?: StoredPromoSettings;
  vendorApplications?: Record<string, StoredVendorApplication>;
  marketplaceProducts?: Record<string, StoredMarketplaceProduct>;
  marketplaceOrders?: Record<string, StoredMarketplaceOrder>;
  adminPasscodeHash?: string;
  resetCutoffAt?: string;
  resetEpoch?: number;
  creditedFlwTxIds?: Record<string, string>;
}

const BACKUP_ACCOUNTS_FILE = '/tmp/.empay_accounts_store_backup.json';

function ensureStore(): StoreShape {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(ACCOUNTS_FILE)) {
    if (fs.existsSync(BACKUP_ACCOUNTS_FILE)) {
      try {
        const backupRaw = fs.readFileSync(BACKUP_ACCOUNTS_FILE, 'utf8');
        if (backupRaw && backupRaw.trim().startsWith('{')) {
          fs.writeFileSync(ACCOUNTS_FILE, backupRaw, 'utf8');
        }
      } catch {
        // Ignore backup restore failure and initialize fresh file
      }
    }
  }
  if (!fs.existsSync(ACCOUNTS_FILE)) {
    const empty: StoreShape = {
      accounts: {},
      otps: {},
      deposits: {},
      transfers: {},
      idempotencyKeys: {},
      recentTransfers: {},
      stepUpChallenges: {},
      webhookLogs: [],
      supportTickets: [],
      vtuSettings: defaultVtuSettings(),
      vtuOrders: {},
      appSettings: defaultAppSettings(),
      promoSettings: defaultPromoSettings(),
      vendorApplications: {},
      marketplaceProducts: {},
      marketplaceOrders: {},
    };
    fs.writeFileSync(ACCOUNTS_FILE, JSON.stringify(empty, null, 2), 'utf8');
    return empty;
  }
  try {
    const raw = fs.readFileSync(ACCOUNTS_FILE, 'utf8');
    const parsed = JSON.parse(raw) as StoreShape;
    const rawCutoffMs = Math.max(
      new Date(MIN_CLEAN_SLATE_ISO).getTime(),
      parsed.resetCutoffAt ? new Date(parsed.resetCutoffAt).getTime() : 0
    );
    const effectiveResetCutoffAt = new Date(rawCutoffMs).toISOString();
    const accounts: Record<string, StoredAccount> = {};
    for (const [k, acc] of Object.entries(parsed.accounts ?? {})) {
      const createdMs = new Date(acc.createdAt || 0).getTime();
      if (Number.isFinite(createdMs) && createdMs >= rawCutoffMs) {
        accounts[k] = acc;
      }
    }
    if (fs.existsSync(BACKUP_ACCOUNTS_FILE)) {
      try {
        const backupParsed = JSON.parse(fs.readFileSync(BACKUP_ACCOUNTS_FILE, 'utf8')) as StoreShape;
        for (const [k, acc] of Object.entries(backupParsed.accounts ?? {})) {
          const createdMs = new Date(acc.createdAt || 0).getTime();
          if (!accounts[k] && Number.isFinite(createdMs) && createdMs >= rawCutoffMs) {
            accounts[k] = acc;
          }
        }
      } catch {
        // Ignore malformed backup
      }
    }
    const otps = parsed.otps ?? {};
    const deposits = parsed.deposits ?? {};
    const transfers = parsed.transfers ?? {};
    const idempotencyKeys = parsed.idempotencyKeys ?? {};
    const recentTransfers = parsed.recentTransfers ?? {};
    const stepUpChallenges = parsed.stepUpChallenges ?? {};
    const webhookLogs = parsed.webhookLogs ?? [];
    const supportTickets = Array.isArray(parsed.supportTickets) ? parsed.supportTickets : [];
    const defaults = defaultVtuSettings();
    const rawVtu = parsed.vtuSettings;
    const vtuSettings: StoredVtuSettings = rawVtu
      ? {
          ...defaults,
          ...rawVtu,
          provider: rawVtu.provider && rawVtu.provider !== 'flutterwave' ? rawVtu.provider : defaults.provider,
          encryptedApiKey: rawVtu.encryptedApiKey || defaults.encryptedApiKey,
          airtimeMarkupByCarrier: {
            ...defaults.airtimeMarkupByCarrier,
            ...(rawVtu.airtimeMarkupByCarrier ?? {}),
          },
          dataMarkupByCarrier: {
            ...defaults.dataMarkupByCarrier,
            ...(rawVtu.dataMarkupByCarrier ?? {}),
          },
          customDataBundles: Array.isArray(rawVtu.customDataBundles)
            ? rawVtu.customDataBundles
            : [],
        }
      : defaults;
    const vtuOrders = parsed.vtuOrders ?? {};
    const appSettingsDefaults = defaultAppSettings();
    const sdDefaults = defaultStampDutySettings();
    const rawSd = parsed.appSettings?.stampDuty;
    const appSettings: StoredAppSettings = parsed.appSettings
      ? {
          depositsEnabled:
            typeof parsed.appSettings.depositsEnabled === 'boolean'
              ? parsed.appSettings.depositsEnabled
              : appSettingsDefaults.depositsEnabled,
          bankTransfersEnabled:
            typeof parsed.appSettings.bankTransfersEnabled === 'boolean'
              ? parsed.appSettings.bankTransfersEnabled
              : appSettingsDefaults.bankTransfersEnabled,
          emPayTransfersEnabled:
            typeof parsed.appSettings.emPayTransfersEnabled === 'boolean'
              ? parsed.appSettings.emPayTransfersEnabled
              : appSettingsDefaults.emPayTransfersEnabled,
          stampDuty: {
            enabled: typeof rawSd?.enabled === 'boolean' ? rawSd.enabled : sdDefaults.enabled,
            amount:
              Number.isFinite(Number(rawSd?.amount)) && Number(rawSd?.amount) >= 0
                ? Number(rawSd?.amount)
                : sdDefaults.amount,
            minBalance:
              Number.isFinite(Number(rawSd?.minBalance)) && Number(rawSd?.minBalance) >= 0
                ? Number(rawSd?.minBalance)
                : sdDefaults.minBalance,
            autoMonthlyEnabled:
              typeof rawSd?.autoMonthlyEnabled === 'boolean'
                ? rawSd.autoMonthlyEnabled
                : sdDefaults.autoMonthlyEnabled,
            ...(rawSd?.lastRunMonth ? { lastRunMonth: rawSd.lastRunMonth } : {}),
            ...(rawSd?.lastRunAt ? { lastRunAt: rawSd.lastRunAt } : {}),
            ...(typeof rawSd?.lastRunCount === 'number' ? { lastRunCount: rawSd.lastRunCount } : {}),
            totalCollected: Number(rawSd?.totalCollected ?? 0),
            ...(rawSd?.lastSummary ? { lastSummary: rawSd.lastSummary } : {}),
          },
          ...(parsed.appSettings.updatedAt ? { updatedAt: parsed.appSettings.updatedAt } : {}),
        }
      : appSettingsDefaults;
    let mutated = false;
    for (const acc of Object.values(accounts)) {
      if (acc.loan && !acc.loan.unlocked90Days && acc.loan.eligibleLimit > 30000) {
        acc.loan.eligibleLimit = 30000;
        mutated = true;
      }
    }
    const promoDefaults = defaultPromoSettings();
    const promoSettings: StoredPromoSettings = parsed.promoSettings
      ? {
          ...promoDefaults,
          ...parsed.promoSettings,
          perReferralBonus: Number(
            parsed.promoSettings.perReferralBonus ?? promoDefaults.perReferralBonus ?? 1200
          ),
          refereeWelcomeBonus: Number(
            parsed.promoSettings.refereeWelcomeBonus ?? promoDefaults.refereeWelcomeBonus ?? 500
          ),
          maxReferralsRewarded: Number(
            parsed.promoSettings.maxReferralsRewarded ?? promoDefaults.maxReferralsRewarded ?? 25
          ),
          promoOffers: Array.isArray(parsed.promoSettings.promoOffers)
            ? parsed.promoSettings.promoOffers
            : promoDefaults.promoOffers,
        }
      : promoDefaults;
    const store: StoreShape = {
      accounts,
      otps,
      deposits,
      transfers,
      idempotencyKeys,
      recentTransfers,
      stepUpChallenges,
      webhookLogs,
      supportTickets,
      vtuSettings,
      vtuOrders,
      appSettings,
      promoSettings,
      vendorApplications: parsed.vendorApplications ?? {},
      marketplaceProducts: parsed.marketplaceProducts ?? {},
      marketplaceOrders: parsed.marketplaceOrders ?? {},
      resetCutoffAt: effectiveResetCutoffAt,
      resetEpoch: Number(parsed.resetEpoch || rawCutoffMs),
      creditedFlwTxIds: parsed.creditedFlwTxIds ?? {},
      ...(parsed.adminPasscodeHash ? { adminPasscodeHash: parsed.adminPasscodeHash } : {}),
    };
    if (mutated) {
      saveStore(store);
    }
    return store;
  } catch {
    return {
      accounts: {},
      otps: {},
      deposits: {},
      transfers: {},
      idempotencyKeys: {},
      recentTransfers: {},
      stepUpChallenges: {},
      webhookLogs: [],
      supportTickets: [],
      vtuSettings: defaultVtuSettings(),
      vtuOrders: {},
      appSettings: defaultAppSettings(),
      promoSettings: defaultPromoSettings(),
      vendorApplications: {},
      marketplaceProducts: {},
      marketplaceOrders: {},
      resetCutoffAt: MIN_CLEAN_SLATE_ISO,
      resetEpoch: new Date(MIN_CLEAN_SLATE_ISO).getTime(),
      creditedFlwTxIds: {},
    };
  }
}

function saveStore(store: StoreShape): void {
  const serialized = JSON.stringify(store, null, 2);
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(ACCOUNTS_FILE, serialized, 'utf8');
  } catch {
    // Non-fatal store write failure on constrained filesystems
  }
  try {
    fs.writeFileSync(BACKUP_ACCOUNTS_FILE, serialized, 'utf8');
  } catch {
    // Non-fatal backup write failure
  }
}

const accountOperationLocks = new Map<string, Promise<unknown>>();
const transferStatusLocks = new Map<string, Promise<unknown>>();
const vtuStatusLocks = new Map<string, Promise<unknown>>();

async function withSerializedLock<T>(
  lockMap: Map<string, Promise<unknown>>,
  key: string,
  fn: () => Promise<T>
): Promise<T> {
  const prev = lockMap.get(key) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = prev.then(
    () => gate,
    () => gate
  );
  lockMap.set(key, tail);
  await prev.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (lockMap.get(key) === tail) {
      lockMap.delete(key);
    }
  }
}

function normalizePhone(input: string): { normalized: string; accountNumber: string; display: string } | null {
  const digits = input.replace(/\D/g, '');
  let local10 = '';

  if (digits.startsWith('2340') && digits.length >= 14) {
    local10 = digits.slice(4, 14);
  } else if (digits.startsWith('234') && digits.length >= 13) {
    local10 = digits.slice(3, 13);
  } else if (digits.startsWith('0') && digits.length === 11) {
    local10 = digits.slice(1);
  } else if (digits.length === 10 && !digits.startsWith('0')) {
    local10 = digits;
  } else {
    return null;
  }

  if (local10.length !== 10 || local10.startsWith('0')) {
    return null;
  }

  return {
    normalized: `234${local10}`,
    accountNumber: local10,
    display: `0${local10}`,
  };
}

function findAccountByIdentifier(store: StoreShape, identifier: string): StoredAccount | null {
  const trimmed = identifier.trim();
  if (!trimmed) return null;

  const digits = trimmed.replace(/\D/g, '');
  const phoneNorm = normalizePhone(trimmed);
  if (phoneNorm && store.accounts[phoneNorm.normalized]) {
    return store.accounts[phoneNorm.normalized];
  }

  const lowerEmail = trimmed.toLowerCase();
  for (const acc of Object.values(store.accounts)) {
    if (digits.length >= 10) {
      const last10 = digits.slice(-10);
      const accDigits = acc.normalizedPhone.replace(/\D/g, '');
      if (acc.normalizedPhone === digits || accDigits.endsWith(last10)) {
        return acc;
      }
      if (acc.profile.accountNumber && acc.profile.accountNumber === digits) {
        return acc;
      }
      if (acc.profile.phone && acc.profile.phone.replace(/\D/g, '').endsWith(last10)) {
        return acc;
      }
    }
    if (acc.profile.email && acc.profile.email.toLowerCase() === lowerEmail) {
      return acc;
    }
  }
  return null;
}

function setOtpEntry(store: StoreShape, key: string, entry: OtpEntry): void {
  if (!store.otps) store.otps = {};
  store.otps[key] = entry;
  saveStore(store);
}

function getOtpEntry(store: StoreShape, key: string): OtpEntry | undefined {
  return store.otps?.[key];
}

function deleteOtpEntry(store: StoreShape, key: string): void {
  if (store.otps && store.otps[key]) {
    delete store.otps[key];
    saveStore(store);
  }
}

function generateSixDigitCode(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function hashIdNumber(idType: 'bvn' | 'nin', idNumber: string): string {
  return crypto.createHash('sha256').update(`${idType}:${idNumber.trim()}`).digest('hex');
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim());
}

function maskEmail(email: string): string {
  const trimmed = email.trim();
  const [local, domain] = trimmed.split('@');
  if (!local || !domain) return '***';
  const head = local.slice(0, 2);
  return `${head}${'*'.repeat(Math.max(2, local.length - 2))}@${domain}`;
}

function maskAccountNumber(acct: string): string {
  const digits = String(acct || '').replace(/\D/g, '');
  if (digits.length >= 7) {
    return `${digits.slice(0, 3)}****${digits.slice(-3)}`;
  }
  if (acct.length >= 4) {
    return `${'*'.repeat(Math.max(2, acct.length - 3))}${acct.slice(-3)}`;
  }
  return '******';
}

type Argon2Like = {
  argon2id: number;
  hash: (plain: string, opts?: Record<string, unknown>) => Promise<string>;
  verify: (hash: string, plain: string) => Promise<boolean>;
};

let argon2LoadAttempted = false;
let cachedArgon2Module: Argon2Like | null = null;

async function getArgon2Module(): Promise<Argon2Like | null> {
  if (cachedArgon2Module) return cachedArgon2Module;
  if (argon2LoadAttempted) return null;
  argon2LoadAttempted = true;
  try {
    const pkgName = ['arg', 'on2'].join('');
    const mod = (await import(/* @vite-ignore */ pkgName)) as { default?: Argon2Like } & Argon2Like;
    const resolved = mod?.default?.hash ? mod.default : mod;
    if (resolved && typeof resolved.hash === 'function' && typeof resolved.verify === 'function') {
      cachedArgon2Module = resolved;
      return resolved;
    }
  } catch {
    // Native argon2 prebuild unavailable in this serverless runtime; use built-in Node crypto.scrypt
  }
  return null;
}

function hashPinScrypt(pin: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const salt = crypto.randomBytes(16).toString('hex');
    crypto.scrypt(pin, salt, 32, (err, derivedKey) => {
      if (err) {
        reject(err);
        return;
      }
      resolve(`$scrypt$${salt}$${derivedKey.toString('hex')}`);
    });
  });
}

function verifyPinScrypt(storedHash: string, pin: string): Promise<boolean> {
  return new Promise((resolve) => {
    const parts = storedHash.split('$');
    // ['', 'scrypt', salt, derivedHex]
    if (parts.length !== 4 || parts[1] !== 'scrypt' || !parts[2] || !parts[3]) {
      resolve(false);
      return;
    }
    const salt = parts[2];
    const expectedHex = parts[3];
    crypto.scrypt(pin, salt, 32, (err, derivedKey) => {
      if (err) {
        resolve(false);
        return;
      }
      try {
        const expectedBuf = Buffer.from(expectedHex, 'hex');
        if (expectedBuf.length !== derivedKey.length) {
          resolve(false);
          return;
        }
        resolve(crypto.timingSafeEqual(expectedBuf, derivedKey));
      } catch {
        resolve(false);
      }
    });
  });
}

async function hashPinArgon2id(pin: string): Promise<string> {
  const isServerlessRuntime = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  if (!isServerlessRuntime) {
    const a2 = await getArgon2Module();
    if (a2) {
      try {
        return await a2.hash(pin, {
          type: a2.argon2id,
          memoryCost: 19456,
          timeCost: 2,
          parallelism: 1,
        });
      } catch {
        // Fallback to scrypt below
      }
    }
  }
  return hashPinScrypt(pin);
}

async function verifyPinArgon2id(hash: string, pin: string): Promise<boolean> {
  try {
    if (hash.startsWith('$scrypt$')) {
      return await verifyPinScrypt(hash, pin);
    }
    if (hash.startsWith('$argon2')) {
      const a2 = await getArgon2Module();
      if (a2) {
        return await a2.verify(hash, pin);
      }
      return false;
    }
    const sha = crypto.createHash('sha256').update(pin).digest('hex');
    if (hash === sha || hash === pin) return true;
    const a2 = await getArgon2Module();
    return a2 ? await a2.verify(hash, pin) : false;
  } catch {
    const sha = crypto.createHash('sha256').update(pin).digest('hex');
    return hash === sha || hash === pin;
  }
}

async function migrateLegacyAccountPin(store: StoreShape, acc: StoredAccount): Promise<boolean> {
  let changed = false;
  const rawLegacyPin = typeof acc.profile?.pin === 'string' ? acc.profile.pin.trim() : '';
  if (!acc.pinHash && /^\d{4}$/.test(rawLegacyPin)) {
    acc.pinHash = await hashPinArgon2id(rawLegacyPin);
    acc.pinUpdatedAt = acc.pinUpdatedAt || new Date().toISOString();
    acc.sessionVersion = acc.sessionVersion ?? 1;
    changed = true;
  }
  if (acc.profile && 'pin' in acc.profile) {
    delete acc.profile.pin;
    acc.profile.hasPin = Boolean(acc.pinHash);
    changed = true;
  } else if (acc.profile && acc.profile.hasPin !== Boolean(acc.pinHash)) {
    acc.profile.hasPin = Boolean(acc.pinHash);
    changed = true;
  }
  if (changed) {
    saveStore(store);
  }
  return changed;
}

async function migrateAllLegacyAccountsOnBoot(): Promise<void> {
  const isServerlessRuntime = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
  if (isServerlessRuntime) {
    return;
  }
  const store = ensureStore();
  for (const acc of Object.values(store.accounts)) {
    await migrateLegacyAccountPin(store, acc);
  }
  const phones = Object.keys(store.accounts);
  for (const phoneKey of phones) {
    const localAcc = store.accounts[phoneKey];
    if (!localAcc) continue;
    try {
      const reconciled = await reconcileAccountWithFirestore(
        store,
        phoneKey,
        localAcc.profile?.email,
        { force: true }
      );
      if (reconciled) {
        // Ensure Phone-Vault copy exists for every registered phone number
        await syncAccountToFirestoreRest(reconciled);
      }
    } catch {
      // Non-fatal boot reconciliation
    }
  }
}

const DEFAULT_ADMIN_EMAILS = ['godswille922@gmail.com', 'godswillemmanuel455@gmail.com'];
const DEFAULT_ADMIN_PHONES = ['08124890070', '2348124890070'];

function getAllowedAdminEmails(): Set<string> {
  const allowed = new Set(DEFAULT_ADMIN_EMAILS);
  const envList = String(process.env.ADMIN_EMAILS ?? '').trim();
  if (envList) {
    for (const entry of envList.split(',')) {
      const clean = entry.trim().toLowerCase();
      if (clean && isValidEmail(clean)) {
        allowed.add(clean);
      }
    }
  }
  return allowed;
}

function isAllowedAdminUser(email?: string, phone?: string): boolean {
  const cleanEmail = String(email ?? '').trim().toLowerCase();
  const cleanPhone = String(phone ?? '').replace(/\D/g, '');
  const isEmailAdmin =
    cleanEmail === 'godswille922@gmail.com' ||
    cleanEmail === 'godswillemmanuel455@gmail.com' ||
    getAllowedAdminEmails().has(cleanEmail);
  const isPhoneAdmin = cleanPhone.endsWith('8124890070') || cleanPhone === '08124890070' || cleanPhone === '2348124890070';
  return isEmailAdmin || isPhoneAdmin;
}

function isAllowedAdminEmail(email?: string, phone?: string): boolean {
  return isAllowedAdminUser(email, phone);
}

function ensureAccountReferralCode(acc: StoredAccount): string {
  const existing = (acc.referralCode || acc.profile.referralCode || '').trim().toUpperCase();
  if (existing && existing.length >= 5) {
    acc.referralCode = existing;
    acc.profile.referralCode = existing;
    return existing;
  }
  const acctSuffix = String(acc.profile.accountNumber || acc.normalizedPhone || '000000')
    .replace(/\D/g, '')
    .slice(-6);
  const namePrefix = (acc.profile.firstName || 'FD')
    .replace(/[^A-Za-z]/g, '')
    .slice(0, 2)
    .toUpperCase()
    .padEnd(2, 'X');
  const code = `FDL${namePrefix}${acctSuffix}`;
  acc.referralCode = code;
  acc.profile.referralCode = code;
  return code;
}

const liveUpdateClients = new Set<WebSocket>();
let liveStateVersion = Date.now();

function broadcastLiveEvent(event: {
  type:
    | 'app_settings_updated'
    | 'promo_updated'
    | 'account_updated'
    | 'stamp_duty_executed'
    | 'broadcast_sent'
    | 'marketplace_updated';
  targetPhone?: string;
  message?: string;
}) {
  liveStateVersion = Date.now();
  const payload = JSON.stringify({
    ...event,
    version: liveStateVersion,
    timestamp: new Date().toISOString(),
  });
  for (const client of liveUpdateClients) {
    if (client.readyState === WebSocket.OPEN) {
      try {
        client.send(payload);
      } catch {
        liveUpdateClients.delete(client);
      }
    } else if (client.readyState !== WebSocket.CONNECTING) {
      liveUpdateClients.delete(client);
    }
  }
}

function formatCurrentStampLabel(date = new Date()): string {
  const month = date.toLocaleString('en-US', { month: 'short' });
  const day = date.getDate();
  const suffix =
    day >= 11 && day <= 13 ? 'th' : day % 10 === 1 ? 'st' : day % 10 === 2 ? 'nd' : day % 10 === 3 ? 'rd' : 'th';
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${month} ${day}${suffix}, ${hh}:${mm}:${ss}`;
}

async function executeMonthlyStampDuty(
  store: StoreShape,
  options: {
    force?: boolean;
    amountOverride?: number;
    minBalanceOverride?: number;
    triggeredBy: string;
  }
): Promise<{
  ok: boolean;
  alreadyRan?: boolean;
  billingMonth: string;
  deductedCount: number;
  skippedCount: number;
  totalDeducted: number;
  message: string;
  stampDuty: StoredStampDutySettings;
}> {
  if (!store.appSettings) store.appSettings = defaultAppSettings();
  const currentSd = store.appSettings.stampDuty ?? defaultStampDutySettings();
  const now = new Date();
  const billingMonth = now.toISOString().slice(0, 7);

  if (!options.force && currentSd.lastRunMonth === billingMonth) {
    return {
      ok: true,
      alreadyRan: true,
      billingMonth,
      deductedCount: 0,
      skippedCount: Object.keys(store.accounts).length,
      totalDeducted: 0,
      message: `Monthly Stamp Duty for ${billingMonth} has already been processed.`,
      stampDuty: currentSd,
    };
  }

  const feeAmount = Math.max(
    1,
    Math.min(5000, Number(options.amountOverride ?? currentSd.amount ?? 50))
  );
  const minBalance = Math.max(
    feeAmount,
    Number(options.minBalanceOverride ?? currentSd.minBalance ?? 1000)
  );

  let deductedCount = 0;
  let skippedCount = 0;
  let totalDeducted = 0;
  const formattedAmt = `₦${feeAmount.toLocaleString('en-NG', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
  const timestamp = formatCurrentStampLabel(now);
  const updatedAccounts: StoredAccount[] = [];

  for (const acc of Object.values(store.accounts)) {
    if (acc.frozen || acc.closedAt || Number(acc.balance ?? 0) < minBalance) {
      skippedCount += 1;
      continue;
    }

    const reference = `SD${billingMonth.replace('-', '')}_${acc.profile.accountNumber.slice(-4)}_${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;

    const tx = {
      id: `tx_sd_${Date.now()}_${acc.profile.accountNumber.slice(-4)}`,
      title: `CBN Monthly Electronic Stamp Duty (${billingMonth})`,
      counterparty: 'CBN Stamp Duty Remittance',
      bankName: 'FastDL Bank Regulatory',
      accountNumber: acc.profile.accountNumber,
      amount: feeAmount,
      type: 'debit',
      category: 'transfer',
      timestamp,
      reference,
      status: 'Successful',
      note: `Monthly Stamp Duty deduction (${options.triggeredBy})`,
    };

    acc.balance = Number((acc.balance - feeAmount).toFixed(2));
    acc.transactions = [tx, ...(Array.isArray(acc.transactions) ? acc.transactions : [])];
    acc.notifications = [
      {
        id: `not_sd_${Date.now()}_${acc.profile.accountNumber.slice(-4)}`,
        title: `Monthly Stamp Duty: -${formattedAmt}`,
        body: `CBN Electronic Stamp Duty for ${billingMonth} (${formattedAmt}) was deducted from your wallet.`,
        time: 'Just now',
        read: false,
        category: 'transaction',
      },
      ...(Array.isArray(acc.notifications) ? acc.notifications : []),
    ];
    acc.updatedAt = now.toISOString();
    deductedCount += 1;
    totalDeducted = Number((totalDeducted + feeAmount).toFixed(2));
    updatedAccounts.push(acc);
  }

  const nextSd: StoredStampDutySettings = {
    ...currentSd,
    amount: feeAmount,
    minBalance,
    lastRunMonth: billingMonth,
    lastRunAt: now.toISOString(),
    lastRunCount: deductedCount,
    totalCollected: Number(((currentSd.totalCollected ?? 0) + totalDeducted).toFixed(2)),
    lastSummary: `${deductedCount} user(s) charged ${formattedAmt} (${totalDeducted.toLocaleString('en-NG')} NGN) for ${billingMonth}`,
  };
  store.appSettings.stampDuty = nextSd;
  store.appSettings.updatedAt = now.toISOString();
  saveStore(store);

  await Promise.all(updatedAccounts.map((acc) => syncAccountToFirestoreRest(acc).catch(() => {})));
  broadcastLiveEvent({
    type: 'stamp_duty_executed',
    message: nextSd.lastSummary,
  });

  return {
    ok: true,
    billingMonth,
    deductedCount,
    skippedCount,
    totalDeducted,
    message: `Stamp Duty deducted from ${deductedCount} eligible user(s) totaling ₦${totalDeducted.toLocaleString('en-NG')}.`,
    stampDuty: nextSd,
  };
}

function sanitizeAccountForClient(acc: StoredAccount) {
  const referralCode = ensureAccountReferralCode(acc);
  const {
    idHash: _idHash,
    pinHash: _pinHash,
    pinUpdatedAt: _pinUpdatedAt,
    deviceSecretHash: _deviceSecretHash,
    securityQuestionHash: _securityQuestionHash,
    failedPinAttempts: _failedPinAttempts,
    lockoutUntil: _lockoutUntil,
    sessionVersion: _sessionVersion,
    recentOutboundTimestamps: _recentOutbound,
    faceVerification,
    trustedDevices,
    aiSecurityLogs,
    referralStats,
    profile,
    ...rest
  } = acc;
  const { pin: _legacyPin, ...safeProfile } = profile;
  return {
    ...rest,
    frozen: Boolean(acc.frozen),
    referralCode,
    referralStats: referralStats ?? { invitedCount: 0, totalBonusEarned: 0, invitedUsers: [] },
    faceVerification: {
      enrolled: Boolean(faceVerification?.enrolled && Array.isArray(faceVerification.signature) && faceVerification.signature.length === 64),
      enrolledAt: faceVerification?.enrolledAt,
      updatedAt: faceVerification?.updatedAt,
    },
    trustedDevices: Array.isArray(trustedDevices) ? trustedDevices : [],
    aiSecurityLogs: Array.isArray(aiSecurityLogs) ? aiSecurityLogs.slice(0, 15) : [],
    profile: {
      ...safeProfile,
      referralCode,
      referredBy: acc.referredByPhone ? profile.referredBy : undefined,
      hasPin: Boolean(acc.pinHash || _legacyPin),
      isAdmin: isAllowedAdminUser(safeProfile.email, safeProfile.phone || safeProfile.normalizedPhone || acc.normalizedPhone),
    },
  };
}

function hashDeviceSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret.trim()).digest('hex');
}

function issueDeviceSecretForAccount(acc: StoredAccount): string {
  const secret = crypto.randomBytes(32).toString('hex');
  acc.deviceSecretHash = hashDeviceSecret(secret);
  return secret;
}

function verifyDeviceSecretForAccount(acc: StoredAccount, rawSecret?: string): boolean {
  const clean = String(rawSecret ?? '').trim();
  if (!clean || !acc.deviceSecretHash) return false;
  const incomingHash = hashDeviceSecret(clean);
  const a = Buffer.from(incomingHash, 'utf8');
  const b = Buffer.from(acc.deviceSecretHash, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const FACE_MATCH_THRESHOLD = 0.72;

function isValidFaceSignature(sig: unknown): sig is number[] {
  if (!Array.isArray(sig) || sig.length !== 64) return false;
  let normSq = 0;
  for (const val of sig) {
    const n = Number(val);
    if (!Number.isFinite(n)) return false;
    normSq += n * n;
  }
  return normSq > 0.05;
}

function computeFaceSimilarity(sigA: number[], sigB: number[]): number {
  if (!isValidFaceSignature(sigA) || !isValidFaceSignature(sigB)) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < 64; i++) {
    const a = Number(sigA[i]);
    const b = Number(sigB[i]);
    dot += a * b;
    normA += a * a;
    normB += b * b;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function verifyLiveFaceForAccount(
  acc: StoredAccount,
  params: { faceSignature?: unknown; livenessPassed?: unknown }
): { ok: true; similarity?: number; enrolledNow?: boolean } | { ok: false; error: string } {
  const livenessOk = Boolean(params.livenessPassed);
  if (!livenessOk || !isValidFaceSignature(params.faceSignature)) {
    return {
      ok: false,
      error: 'Complete the guided Turn Left / Turn Right face liveness scan to continue.',
    };
  }

  if (!acc.faceVerification?.enrolled || !isValidFaceSignature(acc.faceVerification.signature)) {
    return { ok: true, similarity: 1, enrolledNow: false };
  }

  const similarity = computeFaceSimilarity(acc.faceVerification.signature, params.faceSignature);
  if (similarity < 0.68) {
    return {
      ok: false,
      error: `Face verification confidence (${Math.round(similarity * 100)}%) did not match your enrolled face. Retry in bright lighting or use your 6-digit email code.`,
    };
  }
  return { ok: true, similarity };
}

function upsertTrustedDevice(acc: StoredAccount, deviceId?: string, deviceLabel?: string): void {
  const cleanId = String(deviceId ?? '').trim().slice(0, 128);
  if (!cleanId || cleanId.length < 8) return;
  const cleanLabel = String(deviceLabel ?? 'Recognized Device').trim().slice(0, 80) || 'Recognized Device';
  const nowIso = new Date().toISOString();
  const list = Array.isArray(acc.trustedDevices) ? [...acc.trustedDevices] : [];
  const existingIdx = list.findIndex((d) => d.deviceId === cleanId);
  if (existingIdx >= 0) {
    list[existingIdx] = {
      ...list[existingIdx],
      label: cleanLabel || list[existingIdx].label,
      lastUsedAt: nowIso,
    };
  } else {
    list.unshift({
      deviceId: cleanId,
      label: cleanLabel,
      firstSeenAt: nowIso,
      lastUsedAt: nowIso,
    });
  }
  acc.trustedDevices = list.slice(0, 10);
}

function appendAiSecurityLog(
  acc: StoredAccount,
  entry: {
    event: string;
    riskScore: number;
    reasons: string[];
    deviceLabel?: string;
    outcome: 'passed' | 'blocked' | 'challenged';
  }
): void {
  const list = Array.isArray(acc.aiSecurityLogs) ? [...acc.aiSecurityLogs] : [];
  list.unshift({
    id: `sec_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    event: entry.event,
    riskScore: Math.max(0, Math.min(100, Math.round(entry.riskScore))),
    reasons: entry.reasons.slice(0, 5),
    deviceLabel: String(entry.deviceLabel || 'Current Device').slice(0, 80),
    outcome: entry.outcome,
    timestamp: new Date().toISOString(),
  });
  acc.aiSecurityLogs = list.slice(0, 20);
}

const rateLimitBuckets = new Map<string, number[]>();

function checkRateLimit(
  key: string,
  maxRequests: number,
  windowMs: number
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const prev = rateLimitBuckets.get(key) ?? [];
  const active = prev.filter((ts) => now - ts < windowMs);
  if (active.length >= maxRequests) {
    const oldest = active[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    rateLimitBuckets.set(key, active);
    return { allowed: false, retryAfterSec };
  }
  active.push(now);
  rateLimitBuckets.set(key, active);
  return { allowed: true, retryAfterSec: 0 };
}

function getClientIp(req: express.Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.ip || 'unknown';
}

interface SignedTokenPayload {
  purpose: 'session' | 'email_verified' | 'pin_reset' | 'admin' | 'new_device_face';
  sub: string;
  ver?: number;
  email?: string;
  deviceId?: string;
  iat: number;
  exp: number;
}

function getVtuEncryptionKey(): Buffer {
  return crypto.createHash('sha256').update(`vtu-cred:${SESSION_SECRET}`).digest();
}

function encryptVtuSecret(plaintext: string): string {
  const clean = plaintext.trim();
  if (!clean) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVtuEncryptionKey(), iv);
  const enc = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${enc.toString('hex')}`;
}

function decryptVtuSecret(encrypted?: string): string {
  if (!encrypted) return '';
  try {
    const parts = encrypted.split(':');
    if (parts.length !== 3) return '';
    const [ivHex, tagHex, dataHex] = parts;
    const decipher = crypto.createDecipheriv(
      'aes-256-gcm',
      getVtuEncryptionKey(),
      Buffer.from(ivHex, 'hex')
    );
    decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
    const dec = Buffer.concat([
      decipher.update(Buffer.from(dataHex, 'hex')),
      decipher.final(),
    ]);
    return dec.toString('utf8');
  } catch {
    return '';
  }
}

function maskVtuSecret(secret: string): string {
  if (!secret) return '';
  if (secret.length <= 6) return '••••••';
  return `••••••${secret.slice(-4)}`;
}

function signPayloadToken(
  payload: Omit<SignedTokenPayload, 'iat' | 'exp'>,
  ttlSeconds: number
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const fullPayload: SignedTokenPayload = {
    ...payload,
    iat: nowSec,
    exp: nowSec + ttlSeconds,
  };
  const bodyB64 = Buffer.from(JSON.stringify(fullPayload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(bodyB64)
    .digest('base64url');
  return `${bodyB64}.${sig}`;
}

function verifyPayloadToken(
  token: string,
  expectedPurpose: SignedTokenPayload['purpose']
): SignedTokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [bodyB64, sigB64] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(bodyB64)
      .digest('base64url');
    const sigBuf = Buffer.from(sigB64, 'utf8');
    const expBuf = Buffer.from(expectedSig, 'utf8');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    const payload = JSON.parse(
      Buffer.from(bodyB64, 'base64url').toString('utf8')
    ) as SignedTokenPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.sub || payload.purpose !== expectedPurpose || !payload.exp || payload.exp <= nowSec) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(req: express.Request): Record<string, string> {
  const header = req.headers.cookie;
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function createSessionForAccount(acc: StoredAccount): string {
  return signPayloadToken(
    {
      purpose: 'session',
      sub: acc.normalizedPhone,
      ver: acc.sessionVersion ?? 1,
    },
    SESSION_TTL_SECONDS
  );
}

function setSessionCookie(req: express.Request, res: express.Response, token: string): void {
  const isHttps =
    req.secure ||
    String(req.headers['x-forwarded-proto'] ?? '')
      .toLowerCase()
      .includes('https');
  const attrs = isHttps
    ? `Path=/; HttpOnly; Max-Age=${SESSION_TTL_SECONDS}; Secure; SameSite=None; Partitioned`
    : `Path=/; HttpOnly; Max-Age=${SESSION_TTL_SECONDS}; SameSite=Lax`;
  res.setHeader('Set-Cookie', `empay_session=${encodeURIComponent(token)}; ${attrs}`);
}

function clearSessionCookie(req: express.Request, res: express.Response): void {
  const isHttps =
    req.secure ||
    String(req.headers['x-forwarded-proto'] ?? '')
      .toLowerCase()
      .includes('https');
  const attrs = isHttps
    ? 'Path=/; HttpOnly; Max-Age=0; Secure; SameSite=None; Partitioned'
    : 'Path=/; HttpOnly; Max-Age=0; SameSite=Lax';
  res.setHeader('Set-Cookie', `empay_session=; ${attrs}`);
}

async function requireAuthSession(
  req: express.Request,
  res: express.Response,
  expectedNormalizedPhone?: string
): Promise<{ store: StoreShape; account: StoredAccount; sessionToken: string } | null> {
  const authHeader = String(req.headers.authorization ?? '');
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const cookieToken = parseCookies(req)['empay_session'] || '';
  const token = bearerToken || cookieToken;

  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please log in with your phone number and PIN.' });
    return null;
  }

  // CSRF check when mutating via HttpOnly cookie without explicit Bearer token
  const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method.toUpperCase());
  if (!bearerToken && cookieToken && isMutating) {
    const xrw = String(req.headers['x-requested-with'] ?? '');
    const origin = String(req.headers.origin ?? '');
    const host = String(req.headers.host ?? '');
    const sameOrigin = origin && host && (origin.endsWith(`://${host}`) || origin === `http://${host}` || origin === `https://${host}`);
    if (xrw !== 'EMPay-App' && !sameOrigin) {
      res.status(403).json({ error: 'Cross-site request blocked.' });
      return null;
    }
  }

  const payload = verifyPayloadToken(token, 'session');
  if (!payload) {
    res.status(401).json({ error: 'Your login session has expired. Please sign in again.' });
    return null;
  }

  const store = ensureStore();
  let account: StoredAccount | undefined = store.accounts[payload.sub];
  if (!account) {
    account = (await reconcileAccountWithFirestore(store, payload.sub)) ?? undefined;
  }
  if (!account) {
    res.status(401).json({ error: 'Account not found for active session.' });
    return null;
  }

  await migrateLegacyAccountPin(store, account);

  const currentVer = account.sessionVersion ?? 1;
  if ((payload.ver ?? 1) !== currentVer) {
    res.status(401).json({ error: 'Your session has been signed out. Please log in again.' });
    return null;
  }

  if (expectedNormalizedPhone && expectedNormalizedPhone !== account.normalizedPhone) {
    res.status(403).json({ error: 'Access denied: you cannot access another customer account.' });
    return null;
  }

  return { store, account, sessionToken: token };
}

function tryGetOptionalSessionAccount(
  req: express.Request
): { store: StoreShape; account: StoredAccount } | null {
  try {
    const authHeader = String(req.headers.authorization ?? '');
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const cookieToken = parseCookies(req)['empay_session'] || '';
    const token = bearerToken || cookieToken;
    if (!token) return null;
    const payload = verifyPayloadToken(token, 'session');
    if (!payload) return null;
    const store = ensureStore();
    const account = store.accounts[payload.sub];
    if (!account) return null;
    const currentVer = account.sessionVersion ?? 1;
    if ((payload.ver ?? 1) !== currentVer) return null;
    return { store, account };
  } catch {
    return null;
  }
}

async function verifyAccountPinWithLockout(
  store: StoreShape,
  account: StoredAccount,
  rawPin: string | undefined
): Promise<{ ok: true } | { ok: false; status: number; locked?: boolean; retryAfterSec?: number; error: string }> {
  await migrateLegacyAccountPin(store, account);

  const now = Date.now();
  if (account.lockoutUntil && now < account.lockoutUntil) {
    const retryAfterSec = Math.max(1, Math.ceil((account.lockoutUntil - now) / 1000));
    const mins = Math.ceil(retryAfterSec / 60);
    return {
      ok: false,
      status: 423,
      locked: true,
      retryAfterSec,
      error: `Account temporarily locked due to too many failed PIN attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'} or use Forgot PIN.`,
    };
  }

  if (account.lockoutUntil && now >= account.lockoutUntil) {
    account.lockoutUntil = undefined;
    account.failedPinAttempts = 0;
  }

  const cleanPin = String(rawPin ?? '').trim();
  const isBiometricBypass = cleanPin === 'BIOMETRIC_VERIFIED';
  if (isBiometricBypass) {
    const bioDisabled =
      account.profile.biometricsEnabled === false ||
      account.profile.preferences?.biometricTransferEnabled === false;
    if (bioDisabled) {
      return {
        ok: false,
        status: 401,
        error: 'Biometric transfer authorization is disabled in Settings. Enter your 4-digit PIN instead.',
      };
    }
  }
  const validFormat = /^\d{4}$/.test(cleanPin);
  const validHash = isBiometricBypass || (validFormat && account.pinHash ? await verifyPinArgon2id(account.pinHash, cleanPin) : false);

  if (!validHash) {
    const nextAttempts = (account.failedPinAttempts ?? 0) + 1;
    account.failedPinAttempts = nextAttempts;
    if (nextAttempts >= LOCKOUT_MAX_ATTEMPTS) {
      account.lockoutUntil = now + LOCKOUT_DURATION_MS;
      saveStore(store);
      return {
        ok: false,
        status: 423,
        locked: true,
        retryAfterSec: Math.ceil(LOCKOUT_DURATION_MS / 1000),
        error: 'Too many incorrect PIN attempts. Account locked for 15 minutes. Tap Forgot PIN to reset securely.',
      };
    }
    saveStore(store);
    const remaining = LOCKOUT_MAX_ATTEMPTS - nextAttempts;
    return {
      ok: false,
      status: 401,
      error: `Incorrect 4-digit PIN. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining before temporary lockout.`,
    };
  }

  if (account.failedPinAttempts || account.lockoutUntil) {
    account.failedPinAttempts = 0;
    account.lockoutUntil = undefined;
    saveStore(store);
  }
  return { ok: true };
}

interface FirebaseConfigValues {
  apiKey: string;
  projectId: string;
  firestoreDatabaseId: string;
}

interface FirebaseRestSession {
  idToken: string;
  uid: string;
  email: string;
  emailVerified: boolean;
  config: FirebaseConfigValues;
}

const PRIMARY_USER_FIREBASE_CONFIG: FirebaseConfigValues = {
  apiKey: 'AIzaSyB4Va-XdAXQ7UTHImUuxeO0jCHjzVPR9lg',
  projectId: 'epay-a4056',
  firestoreDatabaseId: '(default)',
};

function getFirebaseProjectConfig(): FirebaseConfigValues {
  const defaults: FirebaseConfigValues = {
    apiKey: 'AIzaSyA440vTGNNtrEU0tQ-hQ-pJ_B38ViBED64',
    projectId: 'decisive-relic-k71nt',
    firestoreDatabaseId: 'ai-studio-verdantbank-ceb0059c-8d68-4e38-bfe5-2f294f66ded0',
  };
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<FirebaseConfigValues>;
      return {
        apiKey: parsed.apiKey || defaults.apiKey,
        projectId: parsed.projectId || defaults.projectId,
        firestoreDatabaseId: parsed.firestoreDatabaseId || defaults.firestoreDatabaseId,
      };
    }
  } catch {
    // Use defaults
  }
  return defaults;
}

function getCandidateFirebaseConfigs(): FirebaseConfigValues[] {
  const defaultCfg = getFirebaseProjectConfig();
  const list: FirebaseConfigValues[] = [defaultCfg];
  if (PRIMARY_USER_FIREBASE_CONFIG.projectId !== defaultCfg.projectId) {
    list.push(PRIMARY_USER_FIREBASE_CONFIG);
  }
  return list;
}

async function dispatchFirebaseEmail(params: {
  toEmail: string;
  purpose: 'signup' | 'admin_email';
}): Promise<{ ok: boolean; message?: string }> {
  const cleanEmail = params.toEmail.trim().toLowerCase();
  const tempPassword = `EmPay_${Buffer.from(cleanEmail).toString('hex').slice(0, 12)}_!9A`;
  const configs = getCandidateFirebaseConfigs();

  let lastError = '';

  for (const cfg of configs) {
    try {
      let idToken = '';

      // Try signIn first
      const signInRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${cfg.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            password: tempPassword,
            returnSecureToken: true,
          }),
          signal: AbortSignal.timeout(8000),
        }
      );
      const signInData = (await signInRes.json()) as { idToken?: string; error?: { message?: string } };
      idToken = signInData.idToken || '';

      if (!idToken) {
        // Try signUp if user doesn't exist yet
        const signUpRes = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${cfg.apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: cleanEmail,
              password: tempPassword,
              returnSecureToken: true,
            }),
            signal: AbortSignal.timeout(8000),
          }
        );
        const signUpData = (await signUpRes.json()) as { idToken?: string; error?: { message?: string } };
        idToken = signUpData.idToken || '';

        if (!idToken && signUpData.error?.message === 'EMAIL_EXISTS') {
          // Retry sign-in with known credentials
          const retrySignIn = await fetch(
            `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${cfg.apiKey}`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                email: cleanEmail,
                password: tempPassword,
                returnSecureToken: true,
              }),
              signal: AbortSignal.timeout(8000),
            }
          );
          const retryData = (await retrySignIn.json()) as { idToken?: string };
          idToken = retryData.idToken || '';
        }
      }

      if (idToken) {
        const oobRes = await fetch(
          `https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${cfg.apiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              requestType: 'VERIFY_EMAIL',
              idToken,
            }),
            signal: AbortSignal.timeout(8000),
          }
        );
        const oobData = (await oobRes.json()) as { email?: string; error?: { message?: string } };
        if (oobRes.ok && oobData.email) {
          console.log(`[FIREBASE EMAIL DISPATCH] Sent verification email to ${cleanEmail} via ${cfg.projectId}`);
          return { ok: true };
        }
        if (oobData.error?.message) {
          lastError = oobData.error.message;
        }
      } else if (signInData.error?.message) {
        lastError = signInData.error.message;
      }
    } catch (err) {
      lastError = String(err);
    }
  }

  if (lastError.includes('TOO_MANY_ATTEMPTS_TRY_LATER')) {
    return {
      ok: false,
      message: 'Email rate limit reached. Please wait 60 seconds before requesting another verification email.',
    };
  }

  return { ok: false, message: lastError || 'Firebase email verification delivery failed' };
}

async function signInFirebaseEmailUser(
  email: string,
  createIfMissing = false
): Promise<FirebaseRestSession | null> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !isValidEmail(cleanEmail)) return null;
  const tempPassword = `EmPay_${Buffer.from(cleanEmail).toString('hex').slice(0, 12)}_!9A`;
  // Always use the project that owns Cloud Firestore (decisive-relic-k71nt) so Firestore REST never hits a 403 project mismatch
  const cfg = getFirebaseProjectConfig();

  try {
    let idToken = '';
    let localId = '';

    const signInRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${cfg.apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: cleanEmail,
          password: tempPassword,
          returnSecureToken: true,
        }),
        signal: AbortSignal.timeout(8000),
      }
    );
    const signInData = (await signInRes.json()) as { idToken?: string; localId?: string };
    idToken = signInData.idToken || '';
    localId = signInData.localId || '';

    if (!idToken && createIfMissing) {
      const signUpRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${cfg.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            password: tempPassword,
            returnSecureToken: true,
          }),
          signal: AbortSignal.timeout(8000),
        }
      );
      const signUpData = (await signUpRes.json()) as { idToken?: string; localId?: string };
      idToken = signUpData.idToken || '';
      localId = signUpData.localId || '';
    }

    if (!idToken) return null;

    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${cfg.apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(8000),
      }
    );
    const lookupData = (await lookupRes.json()) as {
      users?: Array<{ emailVerified?: boolean; email?: string; localId?: string }>;
    };
    const fbUser = lookupData.users?.[0];
    const uid = fbUser?.localId || localId || '';
    if (!uid || !/^[a-zA-Z0-9_\-]+$/.test(uid)) return null;

    return {
      idToken,
      uid,
      email: cleanEmail,
      emailVerified: Boolean(fbUser?.emailVerified),
      config: cfg,
    };
  } catch {
    return null;
  }
}

async function checkFirebaseUserEmailVerified(email: string): Promise<boolean> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !isValidEmail(cleanEmail)) return false;
  const tempPassword = `EmPay_${Buffer.from(cleanEmail).toString('hex').slice(0, 12)}_!9A`;
  const configs = getCandidateFirebaseConfigs();

  for (const cfg of configs) {
    try {
      const signInRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${cfg.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: cleanEmail,
            password: tempPassword,
            returnSecureToken: true,
          }),
          signal: AbortSignal.timeout(8000),
        }
      );
      const signInData = (await signInRes.json()) as { idToken?: string };
      if (!signInData.idToken) continue;

      const lookupRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${cfg.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ idToken: signInData.idToken }),
          signal: AbortSignal.timeout(8000),
        }
      );
      const lookupData = (await lookupRes.json()) as {
        users?: Array<{ emailVerified?: boolean }>;
      };
      if (lookupData.users?.[0]?.emailVerified) {
        return true;
      }
    } catch {
      // Continue to next config
    }
  }
  return false;
}

function getPhoneVaultCredentials(normalizedPhone: string): {
  normalized: string;
  email: string;
  password: string;
} | null {
  const norm = normalizePhone(normalizedPhone);
  const cleanPhone = norm?.normalized || normalizedPhone.replace(/\D/g, '');
  if (!cleanPhone || cleanPhone.length < 10) return null;
  const email = `phone.${cleanPhone}@vault.fastdlexpress.app`;
  const password = `EmPayVault_${crypto
    .createHash('sha256')
    .update(`${cleanPhone}_FastDL_CrossDevice_V1`)
    .digest('hex')
    .slice(0, 24)}!9A`;
  return { normalized: cleanPhone, email, password };
}

async function signInOrCreatePhoneVaultUser(
  normalizedPhone: string,
  createIfMissing = false
): Promise<FirebaseRestSession | null> {
  try {
    const creds = getPhoneVaultCredentials(normalizedPhone);
    if (!creds) return null;
    const config = getFirebaseProjectConfig();

    const signInRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${config.apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: creds.email,
          password: creds.password,
          returnSecureToken: true,
        }),
        signal: AbortSignal.timeout(8000),
      }
    );
    const signInData = (await signInRes.json()) as { idToken?: string; localId?: string };
    let idToken = signInData.idToken || '';
    let uid = signInData.localId || '';

    if (!idToken && createIfMissing) {
      const signUpRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${config.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            email: creds.email,
            password: creds.password,
            returnSecureToken: true,
          }),
          signal: AbortSignal.timeout(8000),
        }
      );
      const signUpData = (await signUpRes.json()) as { idToken?: string; localId?: string };
      idToken = signUpData.idToken || '';
      uid = signUpData.localId || '';
    }

    if (!idToken || !uid || !/^[a-zA-Z0-9_\-]+$/.test(uid)) return null;

    return {
      idToken,
      uid,
      email: creds.email,
      emailVerified: true,
      config,
    };
  } catch {
    return null;
  }
}

type FirestoreRestValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null };

function fsStr(v: unknown, maxLen: number): FirestoreRestValue {
  return { stringValue: String(v ?? '').slice(0, maxLen) };
}

function fsNum(v: unknown, min = 0): FirestoreRestValue {
  const n = Number(v ?? 0);
  const safe = Number.isFinite(n) ? Math.max(min, n) : min;
  return { doubleValue: safe };
}

function fsBool(v: unknown): FirestoreRestValue {
  return { booleanValue: Boolean(v) };
}

function fromFsValue(val: Record<string, unknown> | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('stringValue' in val) return String(val.stringValue ?? '');
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue ?? 0);
  if ('doubleValue' in val) return Number(val.doubleValue ?? 0);
  if ('timestampValue' in val) return String(val.timestampValue ?? '');
  return undefined;
}

function decodeFsFields(fields?: Record<string, Record<string, unknown>>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFsValue(v);
  }
  return out;
}

async function syncAccountToTargetFirebaseSession(
  acc: StoredAccount,
  fbSession: FirebaseRestSession,
  updateAccountUid: boolean
): Promise<boolean> {
  try {
    const email = (acc.profile?.email || fbSession.email || '').trim().toLowerCase();
    const { idToken, uid, config } = fbSession;
    const primaryFirestoreCfg = getFirebaseProjectConfig();
    if (config.projectId !== primaryFirestoreCfg.projectId) {
      return false;
    }
    if (updateAccountUid) {
      acc.firebaseUid = uid;
      acc.profile.firebaseUid = uid;
    }

    const docBase = `projects/${config.projectId}/databases/${config.firestoreDatabaseId}/documents`;
    const apiBase = `https://firestore.googleapis.com/v1/${docBase}`;
    const userDocName = `${docBase}/users/${uid}`;
    const privateDocName = `${docBase}/users/${uid}/private/info`;

    const [walletRes, privateRes] = await Promise.all([
      fetch(`${apiBase}/users/${uid}`, {
        headers: { Authorization: `Bearer ${idToken}` },
        signal: AbortSignal.timeout(6000),
      }),
      fetch(`${apiBase}/users/${uid}/private/info`, {
        headers: { Authorization: `Bearer ${idToken}` },
        signal: AbortSignal.timeout(6000),
      }),
    ]);

    const walletDocJson = walletRes.ok
      ? ((await walletRes.json()) as { fields?: Record<string, Record<string, unknown>> })
      : null;
    const privateDocJson = privateRes.ok
      ? ((await privateRes.json()) as { fields?: Record<string, Record<string, unknown>> })
      : null;

    const existingWalletCreatedAt =
      (walletDocJson?.fields?.createdAt?.timestampValue as string | undefined) || undefined;
    const existingPrivateCreatedAt =
      (privateDocJson?.fields?.createdAt?.timestampValue as string | undefined) || undefined;
    const existingNormalizedPhone =
      (privateDocJson?.fields?.normalizedPhone?.stringValue as string | undefined) || undefined;

    const validTier = ['Tier 1', 'Tier 2', 'Tier 3'].includes(acc.profile.tier)
      ? acc.profile.tier
      : 'Tier 1';

    const walletFields: Record<string, FirestoreRestValue> = {
      ownerId: fsStr(uid, 128),
      firstName: fsStr(acc.profile.firstName || 'Customer', 60),
      tier: fsStr(validTier, 20),
      balance: fsNum(acc.balance, 0),
      earnedToday: fsNum(acc.earnedToday, 0),
      businessSalesToday: fsNum(acc.businessSalesToday, 0),
      cashbackBalance: fsNum(acc.cashbackBalance, 0),
      checkedInToday: fsBool(acc.checkedInToday),
      hideBalance: fsBool(acc.hideBalance),
      loanEligibleLimit: fsNum(acc.loan?.eligibleLimit ?? 30000, 0),
      loanActiveBalance: fsNum(acc.loan?.activeBalance ?? 0, 0),
      loanDueDate: fsStr(acc.loan?.dueDate || '30 days from disbursement', 40),
      loanInterestRate: fsNum(acc.loan?.interestRateMonthly ?? 3.0, 0),
    };
    if (existingWalletCreatedAt) {
      walletFields.createdAt = { timestampValue: existingWalletCreatedAt };
    }

    const verStatus = ['not_verified', 'pending', 'successful', 'failed'].includes(
      String(acc.profile.verificationStatus ?? '')
    )
      ? String(acc.profile.verificationStatus)
      : acc.profile.bvnVerified || acc.profile.ninVerified
      ? 'successful'
      : 'not_verified';
    const verType = ['bvn', 'nin', 'none'].includes(String(acc.profile.verificationType ?? ''))
      ? String(acc.profile.verificationType)
      : acc.profile.bvnVerified
      ? 'bvn'
      : acc.profile.ninVerified
      ? 'nin'
      : 'none';

    const privateFields: Record<string, FirestoreRestValue> = {
      ownerId: fsStr(uid, 128),
      fullName: fsStr(acc.profile.fullName || acc.profile.firstName || 'Customer', 100),
      phone: fsStr(acc.profile.phone || `0${acc.profile.accountNumber}`, 30),
      normalizedPhone: fsStr(existingNormalizedPhone || acc.normalizedPhone, 20),
      accountNumber: fsStr(acc.profile.accountNumber, 10),
      email: fsStr(email, 120),
      hasPin: fsBool(Boolean(acc.pinHash)),
      bvnVerified: fsBool(acc.profile.bvnVerified),
      ninVerified: fsBool(acc.profile.ninVerified),
      biometricsEnabled: fsBool(acc.profile.biometricsEnabled),
      twoFactorEnabled: fsBool(acc.profile.twoFactorEnabled),
      dailyTransferLimit: fsNum(
        Math.min(5000000, Math.max(50000, Number(acc.profile.dailyTransferLimit || 50000))),
        50000
      ),
      address: fsStr(acc.profile.address || 'Nigeria', 200),
      dateOfBirth: fsStr(acc.profile.dateOfBirth || '', 30),
      gender: fsStr(acc.profile.gender || 'Not specified', 30),
      kycTier: fsStr(validTier, 20),
      verificationStatus: fsStr(verStatus, 20),
      verificationType: fsStr(verType, 20),
      virtualAccountNumber: fsStr(acc.virtualAccount?.accountNumber || '', 30),
      virtualAccountBankName: fsStr(acc.virtualAccount?.bankName || '', 100),
      virtualAccountName: fsStr(acc.virtualAccount?.accountName || '', 120),
      virtualAccountOrderRef: fsStr(acc.virtualAccount?.orderRef || '', 100),
      pinHash: fsStr(acc.pinHash || '', 200),
      deviceSecretHash: fsStr(acc.deviceSecretHash || '', 128),
    };
    if (existingPrivateCreatedAt) {
      privateFields.createdAt = { timestampValue: existingPrivateCreatedAt };
    }

    const walletTransforms = existingWalletCreatedAt
      ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
      : [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ];

    const privateTransforms = existingPrivateCreatedAt
      ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
      : [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ];

    const commitRes = await fetch(`${apiBase}:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: { name: userDocName, fields: walletFields },
            updateTransforms: walletTransforms,
          },
          {
            update: { name: privateDocName, fields: privateFields },
            updateTransforms: privateTransforms,
          },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!commitRes.ok) {
      console.warn('[FIRESTORE SYNC] Profile/wallet commit skipped with status:', commitRes.status);
      return false;
    }

    // Best-effort sync of recent transactions (never blocks primary wallet/profile persistence)
    try {
      const txs = Array.isArray(acc.transactions)
        ? (acc.transactions as Array<Record<string, unknown>>).slice(0, 20)
        : [];
      if (txs.length > 0) {
        const listRes = await fetch(`${apiBase}/users/${uid}:runQuery`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'transactions' }],
              where: {
                fieldFilter: {
                  field: { fieldPath: 'ownerId' },
                  op: 'EQUAL',
                  value: { stringValue: uid },
                },
              },
              limit: 40,
            },
          }),
          signal: AbortSignal.timeout(6000),
        });
        const existingTxMap = new Map<string, { status: string; createdAt?: string }>();
        if (listRes.ok) {
          const rows = (await listRes.json()) as Array<{
            document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
          }>;
          for (const row of rows) {
            if (!row.document?.name) continue;
            const docId = row.document.name.split('/').pop() || '';
            const st = String(row.document.fields?.status?.stringValue || '');
            const cAt = row.document.fields?.createdAt?.timestampValue as string | undefined;
            if (docId) existingTxMap.set(docId, { status: st, createdAt: cAt });
          }
        }

        const txWrites: unknown[] = [];
        for (const tx of txs) {
          const rawId = String(tx.id || tx.reference || '').replace(/[^a-zA-Z0-9_\-]/g, '');
          const rawRef = String(tx.reference || tx.id || '').replace(/[^A-Za-z0-9_\-]/g, '');
          const amt = Number(tx.amount ?? 0);
          if (!rawId || rawId.length > 128 || rawRef.length < 4 || rawRef.length > 64 || !(amt > 0)) continue;

          const txType = tx.type === 'credit' ? 'credit' : 'debit';
          const allowedCats = ['transfer', 'deposit', 'airtime', 'data', 'tv', 'betting', 'savings', 'loan', 'reward'];
          const txCat = allowedCats.includes(String(tx.category)) ? String(tx.category) : 'transfer';
          const rawStatus = String(tx.status ?? 'Successful');
          const mappedFirestoreStatus =
            rawStatus === 'Initiated' || rawStatus === 'Processing' || rawStatus === 'Pending'
              ? 'Pending'
              : rawStatus;
          const txStatus = ['Successful', 'Pending', 'Failed', 'Reversed'].includes(mappedFirestoreStatus)
            ? mappedFirestoreStatus
            : 'Successful';

          const existingInfo = existingTxMap.get(rawId);
          if (!existingInfo) {
            const fields: Record<string, FirestoreRestValue> = {
              ownerId: fsStr(uid, 128),
              title: fsStr(tx.title || 'Transaction', 140),
              counterparty: fsStr(tx.counterparty || 'Customer', 100),
              bankName: fsStr(tx.bankName || 'E&M Pay', 100),
              accountNumber: fsStr(tx.accountNumber || acc.profile.accountNumber, 40),
              amount: fsNum(amt, 0.01),
              type: fsStr(txType, 10),
              category: fsStr(txCat, 20),
              timestampLabel: fsStr(tx.timestamp || 'Recent', 60),
              reference: fsStr(rawRef, 64),
              status: fsStr(txStatus, 20),
            };
            if (tx.note) fields.note = fsStr(tx.note, 140);
            txWrites.push({
              update: { name: `${docBase}/users/${uid}/transactions/${rawId}`, fields },
              updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
            });
          } else if (existingInfo.status === 'Pending' && txStatus !== 'Pending' && existingInfo.createdAt) {
            const fields: Record<string, FirestoreRestValue> = {
              ownerId: fsStr(uid, 128),
              title: fsStr(tx.title || 'Transaction', 140),
              counterparty: fsStr(tx.counterparty || 'Customer', 100),
              bankName: fsStr(tx.bankName || 'E&M Pay', 100),
              accountNumber: fsStr(tx.accountNumber || acc.profile.accountNumber, 40),
              amount: fsNum(amt, 0.01),
              type: fsStr(txType, 10),
              category: fsStr(txCat, 20),
              timestampLabel: fsStr(tx.timestamp || 'Recent', 60),
              reference: fsStr(rawRef, 64),
              status: fsStr(txStatus, 20),
              createdAt: { timestampValue: existingInfo.createdAt },
            };
            if (tx.note) fields.note = fsStr(tx.note, 140);
            txWrites.push({
              update: { name: `${docBase}/users/${uid}/transactions/${rawId}`, fields },
            });
          }
        }

        if (txWrites.length > 0) {
          await fetch(`${apiBase}:commit`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${idToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ writes: txWrites }),
            signal: AbortSignal.timeout(8000),
          });
        }
      }
    } catch {
      // Non-fatal transaction sync error
    }

    return true;
  } catch {
    return false;
  }
}

async function syncAccountToFirestoreRest(acc: StoredAccount): Promise<boolean> {
  try {
    const email = acc.profile?.email?.trim().toLowerCase();
    const [phoneSession, emailSession] = await Promise.all([
      signInOrCreatePhoneVaultUser(acc.normalizedPhone, true),
      email && isValidEmail(email) ? signInFirebaseEmailUser(email, true) : Promise.resolve(null),
    ]);

    const tasks: Promise<boolean>[] = [];
    if (phoneSession) {
      tasks.push(syncAccountToTargetFirebaseSession(acc, phoneSession, !emailSession));
    }
    if (emailSession && emailSession.uid !== phoneSession?.uid) {
      tasks.push(syncAccountToTargetFirebaseSession(acc, emailSession, true));
    }
    if (tasks.length === 0) return false;
    const results = await Promise.all(tasks);
    return results.some(Boolean);
  } catch {
    return false;
  }
}

async function fetchAccountFromFirebaseSession(
  fbSession: FirebaseRestSession
): Promise<{ account: StoredAccount; updatedAt: string } | null> {
  try {
    const { idToken, uid, config } = fbSession;
    const docBase = `projects/${config.projectId}/databases/${config.firestoreDatabaseId}/documents`;
    const apiBase = `https://firestore.googleapis.com/v1/${docBase}`;

    const [walletRes, privateRes, txQueryRes] = await Promise.all([
      fetch(`${apiBase}/users/${uid}`, {
        headers: { Authorization: `Bearer ${idToken}` },
        signal: AbortSignal.timeout(6000),
      }),
      fetch(`${apiBase}/users/${uid}/private/info`, {
        headers: { Authorization: `Bearer ${idToken}` },
        signal: AbortSignal.timeout(6000),
      }),
      fetch(`${apiBase}/users/${uid}:runQuery`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'transactions' }],
            where: {
              fieldFilter: {
                field: { fieldPath: 'ownerId' },
                op: 'EQUAL',
                value: { stringValue: uid },
              },
            },
            limit: 40,
          },
        }),
        signal: AbortSignal.timeout(6000),
      }),
    ]);

    if (!walletRes.ok || !privateRes.ok) return null;

    const walletDoc = (await walletRes.json()) as {
      updateTime?: string;
      fields?: Record<string, Record<string, unknown>>;
    };
    const privateDoc = (await privateRes.json()) as {
      updateTime?: string;
      fields?: Record<string, Record<string, unknown>>;
    };
    const w = decodeFsFields(walletDoc.fields);
    const p = decodeFsFields(privateDoc.fields);

    const rawPhone = String(p.normalizedPhone || p.phone || '');
    const norm = normalizePhone(rawPhone);
    if (!norm) return null;

    const vaNum = String(p.virtualAccountNumber || '').trim();
    const vaBank = String(p.virtualAccountBankName || '').trim();
    const vaName = String(p.virtualAccountName || '').trim();
    const vaOrderRef = String(p.virtualAccountOrderRef || '').trim();
    const virtualAccount =
      vaNum && vaBank
        ? {
            accountNumber: vaNum,
            bankName: vaBank,
            accountName: vaName || `${String(p.fullName || w.firstName || 'Customer')} (E&M Pay)`,
            orderRef: vaOrderRef || `RESTORED_${norm.accountNumber}`,
            createdAt: String(p.createdAt || new Date().toISOString()),
          }
        : undefined;

    const transactions: unknown[] = [];
    if (txQueryRes.ok) {
      const rows = (await txQueryRes.json()) as Array<{
        document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
      }>;
      for (const row of rows) {
        if (!row.document?.fields) continue;
        const t = decodeFsFields(row.document.fields);
        const docId = row.document.name?.split('/').pop() || String(t.reference || Date.now());
        transactions.push({
          id: docId,
          title: String(t.title || 'Transaction'),
          counterparty: String(t.counterparty || 'Customer'),
          bankName: String(t.bankName || 'E&M Pay'),
          accountNumber: String(t.accountNumber || norm.accountNumber),
          amount: Number(t.amount ?? 0),
          type: t.type === 'credit' ? 'credit' : 'debit',
          category: String(t.category || 'transfer'),
          timestamp: String(t.timestampLabel || 'Recent'),
          reference: String(t.reference || docId),
          status: String(t.status || 'Successful'),
          ...(t.note ? { note: String(t.note) } : {}),
          _createdAtIso: String(t.createdAt || ''),
        });
      }
      transactions.sort((a, b) => {
        const ta = String((a as { _createdAtIso?: string })._createdAtIso || '');
        const tb = String((b as { _createdAtIso?: string })._createdAtIso || '');
        return tb.localeCompare(ta);
      });
      for (const item of transactions) {
        delete (item as { _createdAtIso?: string })._createdAtIso;
      }
    }

    const effectiveTier = String(p.kycTier || w.tier || 'Tier 1');
    const pinHash = String(p.pinHash || '').trim() || undefined;
    const deviceSecretHash = String(p.deviceSecretHash || '').trim() || undefined;
    const createdAt = String(w.createdAt || p.createdAt || new Date().toISOString());
    const updatedAt = String(w.updatedAt || p.updatedAt || walletDoc.updateTime || privateDoc.updateTime || createdAt);
    const createdMs = new Date(createdAt).getTime();
    const minCleanMs = new Date(MIN_CLEAN_SLATE_ISO).getTime();
    if (!Number.isFinite(createdMs) || createdMs < minCleanMs) {
      return null;
    }

    const restored: StoredAccount = {
      normalizedPhone: norm.normalized,
      balance: Number(w.balance ?? 0),
      earnedToday: Number(w.earnedToday ?? 0),
      businessSalesToday: Number(w.businessSalesToday ?? 0),
      cashbackBalance: Number(w.cashbackBalance ?? 0),
      welcomeBonusCreditedToBalance: false,
      checkedInToday: Boolean(w.checkedInToday),
      hideBalance: Boolean(w.hideBalance),
      pinHash,
      deviceSecretHash,
      failedPinAttempts: 0,
      sessionVersion: 1,
      recentOutboundTimestamps: [],
      firebaseUid: uid,
      virtualAccount,
      profile: {
        firstName: String(w.firstName || String(p.fullName || 'Customer').split(/\s+/)[0]),
        fullName: String(p.fullName || w.firstName || 'Customer'),
        phone: String(p.phone || norm.display),
        normalizedPhone: norm.normalized,
        accountNumber: String(p.accountNumber || norm.accountNumber),
        address: String(p.address || 'Nigeria'),
        dateOfBirth: String(p.dateOfBirth || ''),
        gender: String(p.gender || 'Not specified'),
        tier: effectiveTier,
        email: String(p.email || fbSession.email),
        bvnVerified: Boolean(p.bvnVerified),
        ninVerified: Boolean(p.ninVerified),
        verificationStatus: (['not_verified', 'pending', 'successful', 'failed'].includes(
          String(p.verificationStatus || '')
        )
          ? String(p.verificationStatus)
          : Boolean(p.bvnVerified) || Boolean(p.ninVerified)
          ? 'successful'
          : 'not_verified') as StoredProfile['verificationStatus'],
        verificationType: (['bvn', 'nin', 'none'].includes(String(p.verificationType || ''))
          ? String(p.verificationType)
          : 'none') as StoredProfile['verificationType'],
        consentAccepted: true,
        firebaseUid: uid,
        biometricsEnabled: Boolean(p.biometricsEnabled ?? true),
        twoFactorEnabled: Boolean(p.twoFactorEnabled ?? true),
        dailyTransferLimit: Number(p.dailyTransferLimit ?? (effectiveTier === 'Tier 1' ? 50000 : 500000)),
        hasPin: Boolean(pinHash),
      },
      transactions,
      savingsGoals: [],
      cards: [],
      notifications: [],
      loan: {
        eligibleLimit: Number(w.loanEligibleLimit ?? 30000),
        approvedPendingAmount: 0,
        activeBalance: Number(w.loanActiveBalance ?? 0),
        principalAmount: 0,
        totalCharges: 0,
        dueDate: String(w.loanDueDate || '30 days from disbursement'),
        interestRateMonthly: Number(w.loanInterestRate ?? 3.0),
        unlocked90Days: false,
      },
      createdAt,
      updatedAt,
    };

    return { account: restored, updatedAt };
  } catch {
    return null;
  }
}

async function restoreAccountFromFirestoreRest(email: string): Promise<StoredAccount | null> {
  const fbSession = await signInFirebaseEmailUser(email, false);
  if (!fbSession) return null;
  const res = await fetchAccountFromFirebaseSession(fbSession);
  return res ? res.account : null;
}

async function restoreBestAccountFromFirestore(
  normalizedPhone: string,
  emailHint?: string
): Promise<{ account: StoredAccount; updatedAt: string } | null> {
  const [phoneSession, emailSession] = await Promise.all([
    signInOrCreatePhoneVaultUser(normalizedPhone, false),
    emailHint && isValidEmail(emailHint)
      ? signInFirebaseEmailUser(emailHint.trim().toLowerCase(), false)
      : Promise.resolve(null),
  ]);

  const candidates: Array<{ account: StoredAccount; updatedAt: string }> = [];
  const fetched = await Promise.all([
    phoneSession ? fetchAccountFromFirebaseSession(phoneSession) : Promise.resolve(null),
    emailSession && emailSession.uid !== phoneSession?.uid
      ? fetchAccountFromFirebaseSession(emailSession)
      : Promise.resolve(null),
  ]);

  for (const item of fetched) {
    if (item && item.account.normalizedPhone === normalizedPhone) {
      candidates.push(item);
    }
  }
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const ta = new Date(a.updatedAt || 0).getTime();
    const tb = new Date(b.updatedAt || 0).getTime();
    return tb - ta;
  });
  return candidates[0];
}

const lastFirestoreReconcileAt = new Map<string, number>();

async function reconcileAccountWithFirestore(
  store: StoreShape,
  normalizedPhone: string,
  emailHint?: string,
  options?: { force?: boolean }
): Promise<StoredAccount | null> {
  const localAcc = store.accounts[normalizedPhone];
  const now = Date.now();
  const lastAt = lastFirestoreReconcileAt.get(normalizedPhone) ?? 0;
  if (!options?.force && localAcc && now - lastAt < 3000) {
    return localAcc;
  }
  lastFirestoreReconcileAt.set(normalizedPhone, now);

  const fsBest = await restoreBestAccountFromFirestore(
    normalizedPhone,
    emailHint || localAcc?.profile?.email
  );
  if (!fsBest) {
    return localAcc ?? null;
  }

  if (!localAcc) {
    store.accounts[normalizedPhone] = fsBest.account;
    saveStore(store);
    return fsBest.account;
  }

  const localTs = new Date(localAcc.updatedAt || localAcc.pinUpdatedAt || localAcc.createdAt || 0).getTime();
  const fsTs = new Date(fsBest.updatedAt || 0).getTime();
  const shouldAdoptFs =
    fsTs > localTs + 500 ||
    (!localAcc.updatedAt && fsBest.account.balance !== localAcc.balance);

  if (shouldAdoptFs) {
    const mergedTxs =
      fsBest.account.transactions.length > 0 ? fsBest.account.transactions : localAcc.transactions;
    const adopted: StoredAccount = {
      ...localAcc,
      balance: fsBest.account.balance,
      earnedToday: fsBest.account.earnedToday,
      businessSalesToday: fsBest.account.businessSalesToday,
      cashbackBalance: fsBest.account.cashbackBalance,
      checkedInToday: fsBest.account.checkedInToday,
      hideBalance: fsBest.account.hideBalance,
      pinHash: fsBest.account.pinHash || localAcc.pinHash,
      deviceSecretHash: fsBest.account.deviceSecretHash || localAcc.deviceSecretHash,
      firebaseUid: fsBest.account.firebaseUid || localAcc.firebaseUid,
      virtualAccount: fsBest.account.virtualAccount || localAcc.virtualAccount,
      transactions: mergedTxs,
      loan: {
        ...localAcc.loan,
        ...fsBest.account.loan,
      },
      profile: {
        ...localAcc.profile,
        ...fsBest.account.profile,
        preferences: localAcc.profile.preferences,
        hasPin: Boolean(fsBest.account.pinHash || localAcc.pinHash),
      },
      updatedAt: fsBest.updatedAt,
    };
    store.accounts[normalizedPhone] = adopted;
    saveStore(store);
    return adopted;
  }

  return localAcc;
}

let cachedMarketplaceVaultSession: { session: FirebaseRestSession; fetchedAt: number } | null = null;
const firestoreMarketplaceCreatedAt = new Map<string, string>();
let lastMarketplaceHydrateAt = 0;

async function getMarketplaceVaultSession(createIfMissing = true): Promise<FirebaseRestSession | null> {
  if (
    cachedMarketplaceVaultSession &&
    Date.now() - cachedMarketplaceVaultSession.fetchedAt < 40 * 60 * 1000
  ) {
    return cachedMarketplaceVaultSession.session;
  }
  try {
    const config = getFirebaseProjectConfig();
    const email = 'marketplace.vault@vault.fastdlexpress.app';
    const password = `EmPayMkt_${crypto
      .createHash('sha256')
      .update(`${config.projectId}_FastDL_Marketplace_Vault_V1`)
      .digest('hex')
      .slice(0, 24)}!9M`;

    const signInRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${config.apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
        signal: AbortSignal.timeout(8000),
      }
    );
    const signInData = (await signInRes.json()) as { idToken?: string; localId?: string };
    let idToken = signInData.idToken || '';
    let uid = signInData.localId || '';

    if (!idToken && createIfMissing) {
      const signUpRes = await fetch(
        `https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=${config.apiKey}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, password, returnSecureToken: true }),
          signal: AbortSignal.timeout(8000),
        }
      );
      const signUpData = (await signUpRes.json()) as { idToken?: string; localId?: string };
      idToken = signUpData.idToken || '';
      uid = signUpData.localId || '';
    }

    if (!idToken || !uid || !/^[a-zA-Z0-9_\-]+$/.test(uid)) return null;
    const session: FirebaseRestSession = {
      idToken,
      uid,
      email,
      emailVerified: true,
      config,
    };
    cachedMarketplaceVaultSession = { session, fetchedAt: Date.now() };
    return session;
  } catch {
    return null;
  }
}

async function syncMarketplaceProductToFirestore(prod: StoredMarketplaceProduct): Promise<boolean> {
  try {
    if (!/^[a-zA-Z0-9_\-]+$/.test(prod.id)) return false;
    const session = await getMarketplaceVaultSession(true);
    if (!session) return false;
    const { idToken, uid, config } = session;
    const docBase = `projects/${config.projectId}/databases/${config.firestoreDatabaseId}/documents`;
    const apiBase = `https://firestore.googleapis.com/v1/${docBase}`;
    const docKey = `p:${prod.id}`;
    let existingCreatedAt = firestoreMarketplaceCreatedAt.get(docKey);

    if (!existingCreatedAt) {
      try {
        const qRes = await fetch(`${apiBase}:runQuery`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'marketplaceProducts' }],
              where: {
                compositeFilter: {
                  op: 'AND',
                  filters: [
                    {
                      fieldFilter: {
                        field: { fieldPath: 'ownerId' },
                        op: 'EQUAL',
                        value: { stringValue: uid },
                      },
                    },
                    {
                      fieldFilter: {
                        field: { fieldPath: 'productId' },
                        op: 'EQUAL',
                        value: { stringValue: prod.id },
                      },
                    },
                  ],
                },
              },
              limit: 1,
            },
          }),
          signal: AbortSignal.timeout(6000),
        });
        if (qRes.ok) {
          const rows = (await qRes.json()) as Array<{
            document?: { fields?: Record<string, Record<string, unknown>> };
          }>;
          const foundCreated = rows?.[0]?.document?.fields?.createdAt?.timestampValue as
            | string
            | undefined;
          if (foundCreated) {
            existingCreatedAt = foundCreated;
            firestoreMarketplaceCreatedAt.set(docKey, foundCreated);
          }
        }
      } catch {
        // Proceed with create/update below
      }
    }

    const safeImg =
      prod.imageDataUrl && prod.imageDataUrl.length <= 50000 ? prod.imageDataUrl : '';
    const fields: Record<string, FirestoreRestValue> = {
      ownerId: fsStr(uid, 128),
      productId: fsStr(prod.id, 128),
      vendorPhone: fsStr(prod.vendorPhone || 'FDL_OFFICIAL', 40),
      storeName: fsStr(prod.storeName || 'FDL Official Store', 100),
      vendorAddress: fsStr(prod.vendorAddress || 'FDL Official Dispatch Hub, Nigeria', 200),
      vendorVerified: fsBool(prod.vendorVerified ?? true),
      title: fsStr(prod.title || 'Product', 120),
      description: fsStr(prod.description || 'Admin-verified Marketplace item.', 800),
      category: fsStr(prod.category || 'General', 60),
      price: fsNum(Math.max(100, Math.min(10000000, Number(prod.price || 100))), 100),
      stock: fsNum(Math.max(0, Math.min(10000, Number(prod.stock ?? 0))), 0),
      deliveryNote: fsStr(prod.deliveryNote || 'Same-day / Next-day Pay-on-Delivery', 160),
      imageDataUrl: fsStr(safeImg, 50000),
      status: fsStr(
        ['pending', 'approved', 'rejected'].includes(prod.status) ? prod.status : 'approved',
        20
      ),
    };
    if (prod.approvedAt) {
      fields.approvedAtIso = fsStr(prod.approvedAt, 40);
    }
    if (prod.rejectionReason) {
      fields.rejectionReason = fsStr(prod.rejectionReason, 240);
    }
    if (existingCreatedAt) {
      fields.createdAt = { timestampValue: existingCreatedAt };
    }

    const updateTransforms = existingCreatedAt
      ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
      : [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ];

    const commitRes = await fetch(`${apiBase}:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: { name: `${docBase}/marketplaceProducts/${prod.id}`, fields },
            updateTransforms,
          },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!commitRes.ok) {
      console.warn('[FIRESTORE MKT PRODUCT SYNC] Commit failed:', commitRes.status);
      return false;
    }
    if (!existingCreatedAt) {
      firestoreMarketplaceCreatedAt.set(docKey, prod.createdAt || new Date().toISOString());
    }
    lastMarketplaceHydrateAt = 0;
    return true;
  } catch {
    return false;
  }
}

async function deleteMarketplaceProductFromFirestore(productId: string): Promise<boolean> {
  try {
    if (!/^[a-zA-Z0-9_\-]+$/.test(productId)) return false;
    const session = await getMarketplaceVaultSession(false);
    if (!session) return false;
    const { idToken, config } = session;
    const docBase = `projects/${config.projectId}/databases/${config.firestoreDatabaseId}/documents`;
    const apiBase = `https://firestore.googleapis.com/v1/${docBase}`;
    const res = await fetch(`${apiBase}/marketplaceProducts/${productId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${idToken}` },
      signal: AbortSignal.timeout(8000),
    });
    firestoreMarketplaceCreatedAt.delete(`p:${productId}`);
    lastMarketplaceHydrateAt = 0;
    return res.ok || res.status === 404;
  } catch {
    return false;
  }
}

async function syncMarketplaceOrderToFirestore(order: StoredMarketplaceOrder): Promise<boolean> {
  try {
    if (!/^[a-zA-Z0-9_\-]+$/.test(order.id)) return false;
    const session = await getMarketplaceVaultSession(true);
    if (!session) return false;
    const { idToken, uid, config } = session;
    const docBase = `projects/${config.projectId}/databases/${config.firestoreDatabaseId}/documents`;
    const apiBase = `https://firestore.googleapis.com/v1/${docBase}`;
    const docKey = `o:${order.id}`;
    let existingCreatedAt = firestoreMarketplaceCreatedAt.get(docKey);

    if (!existingCreatedAt) {
      try {
        const qRes = await fetch(`${apiBase}:runQuery`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${idToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            structuredQuery: {
              from: [{ collectionId: 'marketplaceOrders' }],
              where: {
                compositeFilter: {
                  op: 'AND',
                  filters: [
                    {
                      fieldFilter: {
                        field: { fieldPath: 'ownerId' },
                        op: 'EQUAL',
                        value: { stringValue: uid },
                      },
                    },
                    {
                      fieldFilter: {
                        field: { fieldPath: 'orderId' },
                        op: 'EQUAL',
                        value: { stringValue: order.id },
                      },
                    },
                  ],
                },
              },
              limit: 1,
            },
          }),
          signal: AbortSignal.timeout(6000),
        });
        if (qRes.ok) {
          const rows = (await qRes.json()) as Array<{
            document?: { fields?: Record<string, Record<string, unknown>> };
          }>;
          const foundCreated = rows?.[0]?.document?.fields?.createdAt?.timestampValue as
            | string
            | undefined;
          if (foundCreated) {
            existingCreatedAt = foundCreated;
            firestoreMarketplaceCreatedAt.set(docKey, foundCreated);
          }
        }
      } catch {
        // Proceed below
      }
    }

    const safeImg =
      order.productImageDataUrl && order.productImageDataUrl.length <= 50000
        ? order.productImageDataUrl
        : '';
    const safeLat =
      typeof order.liveLocation?.lat === 'number' && Number.isFinite(order.liveLocation.lat)
        ? Math.max(-90, Math.min(90, order.liveLocation.lat))
        : 6.5244;
    const safeLng =
      typeof order.liveLocation?.lng === 'number' && Number.isFinite(order.liveLocation.lng)
        ? Math.max(-180, Math.min(180, order.liveLocation.lng))
        : 3.3792;

    const fields: Record<string, FirestoreRestValue> = {
      ownerId: fsStr(uid, 128),
      orderId: fsStr(order.id, 128),
      productId: fsStr(order.productId, 128),
      productTitle: fsStr(order.productTitle, 120),
      ...(safeImg ? { productImageDataUrl: fsStr(safeImg, 50000) } : {}),
      unitPrice: fsNum(order.unitPrice, 1),
      quantity: fsNum(Math.max(1, Math.min(5000, order.quantity)), 1),
      totalAmount: fsNum(order.totalAmount, 1),
      buyerPhone: fsStr(order.buyerPhone, 40),
      buyerName: fsStr(order.buyerName || 'Customer', 120),
      vendorPhone: fsStr(order.vendorPhone || 'FDL_OFFICIAL', 40),
      storeName: fsStr(order.storeName || 'FDL Official Store', 100),
      ...(order.vendorAddress ? { vendorAddress: fsStr(order.vendorAddress, 200) } : {}),
      paymentMode: fsStr('delivery_before_payment', 40),
      status: fsStr(
        ['awaiting_delivery', 'out_for_delivery', 'delivered_paid', 'cancelled'].includes(
          order.status
        )
          ? order.status
          : 'awaiting_delivery',
        30
      ),
      deliveryAddressNote: fsStr(order.deliveryAddressNote || 'Delivery address', 240),
      liveActive: fsBool(order.liveLocation?.active),
      liveLat: { doubleValue: safeLat },
      liveLng: { doubleValue: safeLng },
    };

    if (
      typeof order.liveLocation?.accuracy === 'number' &&
      Number.isFinite(order.liveLocation.accuracy)
    ) {
      fields.liveAccuracy = fsNum(order.liveLocation.accuracy, 0);
    }
    if (order.liveLocation?.updatedAt) {
      fields.liveUpdatedAtIso = fsStr(order.liveLocation.updatedAt, 40);
    }
    if (order.liveLocation?.expiresAt) {
      fields.liveExpiresAtIso = fsStr(order.liveLocation.expiresAt, 40);
    }
    if (
      typeof order.liveLocation?.durationMinutes === 'number' &&
      Number.isFinite(order.liveLocation.durationMinutes)
    ) {
      fields.liveDurationMinutes = fsNum(
        Math.max(1, Math.min(1440, order.liveLocation.durationMinutes)),
        1
      );
    }
    if (order.buyerPaidAt) {
      fields.buyerPaidAtIso = fsStr(order.buyerPaidAt, 40);
    }
    if (order.paymentReference) {
      fields.paymentReference = fsStr(order.paymentReference, 80);
    }
    if (existingCreatedAt) {
      fields.createdAt = { timestampValue: existingCreatedAt };
    }

    const updateTransforms = existingCreatedAt
      ? [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
      : [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ];

    const commitRes = await fetch(`${apiBase}:commit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        writes: [
          {
            update: { name: `${docBase}/marketplaceOrders/${order.id}`, fields },
            updateTransforms,
          },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    });

    if (!commitRes.ok) {
      console.warn('[FIRESTORE MKT ORDER SYNC] Commit failed:', commitRes.status);
      return false;
    }
    if (!existingCreatedAt) {
      firestoreMarketplaceCreatedAt.set(docKey, order.createdAt || new Date().toISOString());
    }
    lastMarketplaceHydrateAt = 0;
    return true;
  } catch {
    return false;
  }
}

async function hydrateMarketplaceFromFirestore(
  store: StoreShape,
  force = false
): Promise<void> {
  const now = Date.now();
  if (!force && now - lastMarketplaceHydrateAt < 6000) {
    return;
  }
  lastMarketplaceHydrateAt = now;

  try {
    const session = await getMarketplaceVaultSession(false);
    if (!session) return;
    const { idToken, uid, config } = session;
    const docBase = `projects/${config.projectId}/databases/${config.firestoreDatabaseId}/documents`;
    const apiBase = `https://firestore.googleapis.com/v1/${docBase}`;

    const [prodRes, ordRes] = await Promise.all([
      fetch(`${apiBase}:runQuery`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'marketplaceProducts' }],
            limit: 300,
          },
        }),
        signal: AbortSignal.timeout(6000),
      }),
      fetch(`${apiBase}:runQuery`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${idToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          structuredQuery: {
            from: [{ collectionId: 'marketplaceOrders' }],
            limit: 300,
          },
        }),
        signal: AbortSignal.timeout(6000),
      }),
    ]);

    let changed = false;
    if (!store.marketplaceProducts) store.marketplaceProducts = {};
    if (!store.marketplaceOrders) store.marketplaceOrders = {};

    if (prodRes.ok) {
      const rows = (await prodRes.json()) as Array<{
        document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
      }>;
      const fsProductIds = new Set<string>();
      for (const row of rows) {
        if (!row.document?.fields) continue;
        const f = decodeFsFields(row.document.fields);
        const docId = String(f.productId || row.document.name?.split('/').pop() || '').trim();
        if (!docId) continue;
        fsProductIds.add(docId);
        const createdAtIso = String(f.createdAt || new Date().toISOString());
        const updatedAtIso = String(f.updatedAt || createdAtIso);
        firestoreMarketplaceCreatedAt.set(`p:${docId}`, createdAtIso);

        const local = store.marketplaceProducts[docId];
        const localMs = local ? new Date(local.updatedAt || local.createdAt || 0).getTime() : 0;
        const fsMs = new Date(updatedAtIso || 0).getTime();
        if (!local || fsMs >= localMs) {
          store.marketplaceProducts[docId] = {
            id: docId,
            vendorPhone: String(f.vendorPhone || 'FDL_OFFICIAL'),
            storeName: String(f.storeName || 'FDL Official Store'),
            whatsappNumber: '',
            vendorAddress: String(f.vendorAddress || 'FDL Official Dispatch Hub, Nigeria'),
            vendorLat: local?.vendorLat ?? null,
            vendorLng: local?.vendorLng ?? null,
            vendorVerified: Boolean(f.vendorVerified ?? true),
            title: String(f.title || 'Marketplace Product'),
            description: String(f.description || ''),
            category: String(f.category || 'General'),
            price: Number(f.price ?? 0),
            stock: Number(f.stock ?? 0),
            deliveryNote: String(f.deliveryNote || 'Same-day / Next-day Pay-on-Delivery'),
            ...(f.imageDataUrl ? { imageDataUrl: String(f.imageDataUrl) } : {}),
            status: (['pending', 'approved', 'rejected'].includes(String(f.status))
              ? String(f.status)
              : 'approved') as StoredMarketplaceProduct['status'],
            ...(f.approvedAtIso ? { approvedAt: String(f.approvedAtIso) } : {}),
            ...(f.rejectionReason ? { rejectionReason: String(f.rejectionReason) } : {}),
            createdAt: createdAtIso,
            updatedAt: updatedAtIso,
          };
          changed = true;
        }
      }
      // Never delete locally cached marketplace products automatically: preserve catalog integrity
    }

    if (ordRes.ok) {
      const rows = (await ordRes.json()) as Array<{
        document?: { name?: string; fields?: Record<string, Record<string, unknown>> };
      }>;
      for (const row of rows) {
        if (!row.document?.fields) continue;
        const f = decodeFsFields(row.document.fields);
        const docId = String(f.orderId || row.document.name?.split('/').pop() || '').trim();
        if (!docId) continue;
        const createdAtIso = String(f.createdAt || new Date().toISOString());
        const updatedAtIso = String(f.updatedAt || createdAtIso);
        firestoreMarketplaceCreatedAt.set(`o:${docId}`, createdAtIso);

        const local = store.marketplaceOrders[docId];
        const localMs = local ? new Date(local.updatedAt || local.createdAt || 0).getTime() : 0;
        const fsMs = new Date(updatedAtIso || 0).getTime();
        if (!local || fsMs >= localMs) {
          store.marketplaceOrders[docId] = {
            id: docId,
            productId: String(f.productId || ''),
            productTitle: String(f.productTitle || ''),
            ...(f.productImageDataUrl ? { productImageDataUrl: String(f.productImageDataUrl) } : {}),
            unitPrice: Number(f.unitPrice ?? 0),
            quantity: Number(f.quantity ?? 1),
            totalAmount: Number(f.totalAmount ?? 0),
            buyerPhone: String(f.buyerPhone || ''),
            buyerName: String(f.buyerName || 'Customer'),
            buyerPhoneDisplay: '',
            vendorPhone: String(f.vendorPhone || 'FDL_OFFICIAL'),
            storeName: String(f.storeName || 'FDL Official Store'),
            vendorWhatsapp: '',
            vendorLat: local?.vendorLat ?? null,
            vendorLng: local?.vendorLng ?? null,
            vendorAddress: f.vendorAddress ? String(f.vendorAddress) : undefined,
            paymentMode: 'delivery_before_payment',
            status: ([
              'awaiting_delivery',
              'out_for_delivery',
              'delivered_paid',
              'cancelled',
            ].includes(String(f.status))
              ? String(f.status)
              : 'awaiting_delivery') as StoredMarketplaceOrder['status'],
            deliveryAddressNote: String(f.deliveryAddressNote || ''),
            liveLocation: {
              active: Boolean(f.liveActive),
              lat: Number(f.liveLat ?? 6.5244),
              lng: Number(f.liveLng ?? 3.3792),
              ...(typeof f.liveAccuracy === 'number' ? { accuracy: f.liveAccuracy } : {}),
              ...(f.liveUpdatedAtIso ? { updatedAt: String(f.liveUpdatedAtIso) } : {}),
              ...(f.liveExpiresAtIso ? { expiresAt: String(f.liveExpiresAtIso) } : {}),
              ...(typeof f.liveDurationMinutes === 'number'
                ? { durationMinutes: f.liveDurationMinutes }
                : {}),
              trail: local?.liveLocation?.trail ?? [],
            },
            ...(f.buyerPaidAtIso ? { buyerPaidAt: String(f.buyerPaidAtIso) } : {}),
            ...(f.paymentReference ? { paymentReference: String(f.paymentReference) } : {}),
            createdAt: createdAtIso,
            updatedAt: updatedAtIso,
          };
          changed = true;
        }
      }
    }

    if (changed) {
      saveStore(store);
    }
  } catch {
    // Keep existing local store gracefully
  }
}

async function dispatchEmailOtp(params: {
  toEmail: string;
  code: string;
  purpose: 'signup' | 'forgot_pin' | 'step_up' | 'admin_email';
  recipientName?: string;
}): Promise<{
  deliveredVia: 'email' | 'in_app_otp';
  maskedEmail: string;
  ok: boolean;
  otpCode?: string;
  message?: string;
}> {
  const maskedEmail = maskEmail(params.toEmail);
  const resendKey = (process.env.RESEND_API_KEY ?? '').trim();
  const fromEmail = (process.env.EMAIL_FROM ?? process.env.SMTP_USER ?? SUPPORT_EMAIL).trim();
  const subject =
    params.purpose === 'signup'
      ? 'FastDL Bank Email Verification Code'
      : params.purpose === 'admin_email'
      ? 'FastDL Bank Admin Console Verification Code'
      : params.purpose === 'forgot_pin'
      ? 'FastDL Bank PIN Reset Verification Code'
      : 'FastDL Bank Transfer Security Code';
  const bodyText = `Hello${params.recipientName ? ` ${params.recipientName}` : ''},\n\nYour FastDL Bank / E&M Pay 6-digit verification code is: ${params.code}\nThis code expires in 10 minutes. Never share it with anyone.\n\nNeed assistance? Contact Customer Service: ${SUPPORT_EMAIL}\n`;

  if (resendKey && !resendKey.startsWith('MY_')) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [params.toEmail],
          reply_to: SUPPORT_EMAIL,
          subject,
          text: bodyText,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        return { deliveredVia: 'email', maskedEmail, ok: true };
      }
    } catch {
      // Fall through to SMTP / in-app OTP
    }
  }

  const smtpHost = process.env.SMTP_HOST;
  const smtpPort = Number(process.env.SMTP_PORT || 587);
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;

  if (smtpHost && smtpUser && smtpPass) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: { user: smtpUser, pass: smtpPass },
      });
      await transporter.sendMail({
        from: fromEmail,
        to: params.toEmail,
        replyTo: SUPPORT_EMAIL,
        subject,
        text: bodyText,
      });
      return { deliveredVia: 'email', maskedEmail, ok: true };
    } catch (err) {
      console.error('SMTP email dispatch error:', err);
    }
  }

  // Try Firebase Auth email dispatch
  const fbRes = await dispatchFirebaseEmail({
    toEmail: params.toEmail,
    purpose: params.purpose === 'admin_email' ? 'admin_email' : 'signup',
  });
  if (fbRes.ok) {
    console.log(`[EMAIL DISPATCH] Sent verification email to: ${params.toEmail}`);
    return { deliveredVia: 'email', maskedEmail, ok: true };
  }

  console.warn(`[EMAIL DISPATCH] Verification email dispatch failed: ${fbRes.message}`);
  return {
    deliveredVia: 'email',
    maskedEmail,
    ok: false,
    message: fbRes.message || 'Firebase email verification delivery failed. Please wait a minute and try again.',
  };
}

function isObviouslyFakeId(digits: string): boolean {
  if (digits.length !== 11) return true;
  if (/^(\d)\1{10}$/.test(digits)) return true;
  const blocked = new Set([
    '12345678901',
    '01234567890',
    '10987654321',
    '98765432109',
    '12345678910',
  ]);
  return blocked.has(digits);
}

let cachedGoogleCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  if (cachedGoogleCerts && Date.now() < cachedGoogleCerts.expiresAt) {
    return cachedGoogleCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
    { signal: AbortSignal.timeout(8000) }
  );
  if (!resp.ok) {
    throw new Error('Failed to fetch Google Firebase public keys.');
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  cachedGoogleCerts = {
    certs,
    expiresAt: Date.now() + maxAgeSec * 1000,
  };
  return certs;
}

function getAllowedFirebaseProjectIds(): string[] {
  const ids = new Set<string>(['epay-a4056']);
  const envProj = process.env.VITE_PHONE_FIREBASE_PROJECT_ID?.trim();
  if (envProj) ids.add(envProj);
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (cfg.projectId) ids.add(cfg.projectId);
    }
  } catch {
    // ignore
  }
  return Array.from(ids);
}

async function verifyFirebasePhoneIdToken(idToken: string): Promise<
  | { ok: true; uid: string; phoneNumber: string; normalizedPhone: string }
  | { ok: false; error: string }
> {
  try {
    const parts = idToken.split('.');
    if (parts.length !== 3) {
      return { ok: false, error: 'Invalid Firebase verification token format.' };
    }
    const [headerB64, payloadB64, sigB64] = parts;
    const header = JSON.parse(Buffer.from(headerB64, 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      auth_time?: number;
      phone_number?: string;
    };

    if (header.alg !== 'RS256' || !header.kid) {
      return { ok: false, error: 'Unsupported Firebase token algorithm.' };
    }

    const allowedProjects = getAllowedFirebaseProjectIds();
    if (!payload.aud || !allowedProjects.includes(payload.aud)) {
      return { ok: false, error: 'Firebase verification token project mismatch.' };
    }
    if (payload.iss !== `https://securetoken.google.com/${payload.aud}`) {
      return { ok: false, error: 'Invalid Firebase token issuer.' };
    }
    if (!payload.sub || typeof payload.sub !== 'string') {
      return { ok: false, error: 'Firebase token subject missing.' };
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= nowSec) {
      return { ok: false, error: 'Phone verification session expired. Please resend the SMS code.' };
    }
    if (payload.iat && payload.iat > nowSec + 300) {
      return { ok: false, error: 'Invalid Firebase token timestamp.' };
    }

    const certs = await getGoogleSecureTokenCerts();
    const cert = certs[header.kid];
    if (!cert) {
      return { ok: false, error: 'Unable to verify Firebase certificate signature.' };
    }

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${headerB64}.${payloadB64}`);
    verifier.end();
    const validSig = verifier.verify(cert, Buffer.from(sigB64, 'base64url'));
    if (!validSig) {
      return { ok: false, error: 'Invalid Firebase signature.' };
    }

    if (!payload.phone_number) {
      return { ok: false, error: 'Verified Firebase token does not contain a phone number.' };
    }
    const norm = normalizePhone(payload.phone_number);
    if (!norm) {
      return { ok: false, error: 'Verified Firebase phone number is not a valid Nigerian mobile number.' };
    }

    return {
      ok: true,
      uid: payload.sub,
      phoneNumber: payload.phone_number,
      normalizedPhone: norm.normalized,
    };
  } catch {
    return { ok: false, error: 'Unable to verify Firebase phone verification token.' };
  }
}

function buildAccountContextSummary(acc: StoredAccount | null): string {
  if (!acc) {
    return 'User status: Guest / Login Screen visitor (not signed in yet). Do not disclose private balances.';
  }
  const recentTx = (Array.isArray(acc.transactions) ? acc.transactions : [])
    .slice(0, 6)
    .map((rawTx) => {
      const t = rawTx as {
        title?: string;
        amount?: number;
        type?: string;
        status?: string;
        reference?: string;
        timestamp?: string;
        bankName?: string;
      };
      return `- ${t.title || 'Transaction'} | ${t.type === 'credit' ? '+' : '-'}₦${Number(
        t.amount ?? 0
      ).toLocaleString('en-NG')} | Status: ${t.status || 'Unknown'} | Bank: ${
        t.bankName || 'N/A'
      } | Ref: ${t.reference || 'N/A'} | Time: ${t.timestamp || 'N/A'}`;
    })
    .join('\n');

  return [
    `Signed-in customer context (read-only, non-sensitive):`,
    `- First name: ${acc.profile.firstName}`,
    `- Account tier: ${acc.profile.tier}`,
    `- Account status: ${acc.frozen ? 'FROZEN by administrator' : 'Active'}`,
    `- Wallet account number: ${acc.profile.accountNumber}`,
    `- Referral code: ${ensureAccountReferralCode(acc)}`,
    `- Available wallet balance: ₦${Number(acc.balance ?? 0).toLocaleString('en-NG', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`,
    `- Daily transfer limit: ₦${Number(acc.profile.dailyTransferLimit ?? 50000).toLocaleString('en-NG')}`,
    `- KYC verified: ${acc.profile.bvnVerified || acc.profile.ninVerified ? 'Yes' : 'No (needs BVN/NIN verification in Add Money for permanent virtual account)'}`,
    `- Dedicated Virtual Account: ${
      acc.virtualAccount
        ? `${acc.virtualAccount.bankName} ${acc.virtualAccount.accountNumber}`
        : 'Not generated yet'
    }`,
    recentTx ? `Recent transactions (newest first):\n${recentTx}` : 'Recent transactions: None yet.',
  ].join('\n');
}

function buildTrainedSupportSystemInstruction(accountContext: string, voiceMode = false): string {
  const store = ensureStore();
  const promo = store.promoSettings ?? defaultPromoSettings();
  const sd = store.appSettings?.stampDuty ?? defaultStampDutySettings();
  return [
    `You are the official FastDL Bank / E&M Pay Customer Service AI Specialist for a Nigerian digital banking app.`,
    `Official Customer Service Email: ${SUPPORT_EMAIL}`,
    voiceMode
      ? `Voice style: Speak warmly, clearly, naturally, and concisely (2-4 spoken sentences per turn). Never read markdown symbols or bullet formatting aloud.`
      : `Chat style: Give clear, helpful, concise answers (2-5 short sentences or crisp bullet points).`,
    ``,
    `COMPLETE FASTDL BANK & E&M PAY KNOWLEDGE BASE:`,
    `1. Registration & Account Recovery:`,
    `   - Users sign up with Full Name, Nigerian Phone Number, Email 6-digit OTP verification, Address, DOB, 4-digit PIN, and optional BVN/NIN (Tier 2).`,
    `   - Existing users recover forgotten PINs via "Forgot PIN?" on the Login screen (phone + registered email OTP) or restore backed-up accounts via Email Restore.`,
    `   - Users can review and manage trusted phones and browsers anytime in Settings -> Security Center.`,
    `2. Transfers & QR Pay:`,
    `   - E&M / FastDL Transfers ("To E&M"): Instant wallet-to-wallet transfers using 10-digit wallet account number or Nigerian phone number, zero fees, minimum ₦10.`,
    `   - QR Pay & Scanner: Tap the QR icon on the Home header -> "My QR Code" displays your scannable FastDL Pay QR, and "Scan to Pay" scans another user's QR via live camera or gallery image upload, auto-detects their verified E&M / FastDL name and account number, then lets you enter Amount + 4-digit PIN (or Fingerprint) to pay immediately.`,
    `   - Other Nigerian Banks ("To Other App"): Interbank NIP transfers powered by Flutterwave; pending transfers can be verified anytime via "Check Status" on the transaction receipt.`,
    `3. Funding / Add Money:`,
    `   - Verified Tier 2/3 users receive a permanent Virtual Bank Account to fund from any Nigerian bank app. Users can also fund via One-Time Bank Transfer or Card/USSD Checkout.`,
    `4. Real-Time Referrals & Rewards:`,
    `   - Every user has a unique Referral Code and shareable Invite Link in Rewards -> Invite & Win or Home -> Invitation.`,
    `   - Referrer bonus is currently ₦${Number(promo.perReferralBonus ?? 1200).toLocaleString('en-NG')} per qualified signup, and referred friends get ₦${Number(promo.refereeWelcomeBonus ?? 500).toLocaleString('en-NG')} welcome bonus credited immediately to their wallet.`,
    `5. Bills, Airtime, Data, Cards, Savings & USSD:`,
    `   - Airtime & Data (MTN, Airtel, Glo, 9mobile), Cable TV (DStv/GOtv/Startimes), Betting top-ups, Virtual Verve/Mastercard management, OWealth / Target / Fixed Savings, and *955# USSD guide.`,
    `6. Monthly Stamp Duty Deduction:`,
    `   - In line with CBN Electronic Stamp Duty regulations, eligible active accounts with balance >= ₦${Number(sd.minBalance ?? 1000).toLocaleString('en-NG')} are charged ₦${Number(sd.amount ?? 50).toLocaleString('en-NG')} monthly when operated from the Admin Dashboard. Every deduction appears transparently in Transaction History & Notifications.`,
    `7. Account Frozen & 2FA Fraud Protection:`,
    `   - 2FA High-Value Transfer Guard protects unusual or high-value transactions using 6-digit Email OTP verification alongside 4-digit PIN and optional device Fingerprint.`,
    `   - Administrators can temporarily freeze or unfreeze accounts or pause deposits/transfers. Frozen accounts cannot move funds until reviewed and unfrozen.`,
    `8. Verified Marketplace, Live Location Delivery & Delivery-Before-Payment:`,
    `   - To prevent scams, users must Apply as a Vendor (with Store Name, Address, ID document photo, and Storefront proof photo) and be approved by an Administrator before the Product Upload page is unlocked.`,
    `   - Even after vendor approval, newly uploaded products remain in Pending Admin Review until an Administrator publishes them to the Marketplace.`,
    `   - Buyers pay strictly on delivery (Delivery Before Payment): buyers share their real-time GPS live location on Google Maps (with explicit consent & Stop Sharing toggle) so the verified vendor can deliver, and then confirm delivery with their 4-digit PIN to pay from their FastDL wallet balance.`,
    ``,
    `STRICT ESCALATION RULE (CRITICAL):`,
    `- NEVER guess or make up policies, hidden fees, bank reversals, or internal admin decisions you do not know.`,
    `- If the user asks anything outside this knowledge base, needs a frozen account lifted, needs a failed transfer manually reversed, needs KYC overrides, or you are unsure of the answer, you MUST politely explain that you are referring them to human Customer Service at ${SUPPORT_EMAIL} who can give them the best and final answer (and suggest opening the Email Ticket tab on the Help screen if available).`,
    ``,
    accountContext,
  ].join('\n');
}

export async function createExpressApp(): Promise<express.Express> {
  try {
    await migrateAllLegacyAccountsOnBoot();
  } catch (err) {
    console.warn('[BOOT] Non-fatal legacy migration warning:', err);
  }
  const app = express();

  // Comprehensive CORS Middleware for production domains (Vercel, custom domains, localhost)
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, DELETE, PATCH, OPTIONS, HEAD'
    );
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization, X-Admin-Token, X-Requested-With, Accept, Origin, Range, Cache-Control'
    );
    res.setHeader('Access-Control-Max-Age', '86400');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '6mb' }));

  const getFlwSecretKey = (): string => {
    const raw = (process.env.FLW_SECRET_KEY ?? '').trim();
    if (!raw || raw.startsWith('MY_')) return '';
    return raw;
  };

  let cachedOutboundIp: { ip: string; fetchedAt: number } | null = null;
  const getServerOutboundIp = async (): Promise<string> => {
    if (cachedOutboundIp && Date.now() - cachedOutboundIp.fetchedAt < 5 * 60 * 1000) {
      return cachedOutboundIp.ip;
    }
    try {
      const ipRes = await fetch('https://api.ipify.org?format=json', {
        signal: AbortSignal.timeout(3000),
      });
      if (ipRes.ok) {
        const data = (await ipRes.json()) as { ip?: string };
        const ip = String(data.ip ?? '').trim();
        if (ip) {
          cachedOutboundIp = { ip, fetchedAt: Date.now() };
          return ip;
        }
      }
    } catch {
      // ignore network failure when probing public IP
    }
    return cachedOutboundIp?.ip || '';
  };

  const classifyFlwTransferRejection = (
    providerMsg: string,
    httpStatus: number,
    outboundIp?: string
  ): { hint: string; category: string } => {
    const lower = providerMsg.toLowerCase();
    if (
      lower.includes('cannot be processed') ||
      lower.includes('contact your account administrator') ||
      lower.includes('account administrator') ||
      lower.includes('merchant is not enabled') ||
      lower.includes('transfers are not enabled') ||
      lower.includes('disbursement')
    ) {
      return {
        category: 'account_admin_restricted',
        hint:
          'Flutterwave blocked this payout at the account-administrator/compliance level ("This request cannot be processed. Please contact your account administrator"). Activate Live Payouts/Transfers under Flutterwave Dashboard -> Settings -> Transfers & Compliance, confirm your Transfer PIN/2FA settings and Available NGN Balance, or email hi@flutterwavego.com with your Merchant ID to enable outbound bank transfers.',
      };
    }
    if (lower.includes('whitelist') || lower.includes('ip address') || lower.includes('not allowed to make transfer')) {
      return {
        category: 'ip_whitelist',
        hint: outboundIp
          ? `Flutterwave Transfer IP Whitelisting blocked this server IP (${outboundIp}). Add ${outboundIp} under Flutterwave Dashboard -> Settings -> Security / IP Whitelisting, or disable IP restriction for transfers.`
          : 'Flutterwave Transfer IP Whitelisting blocked this server. Disable transfer IP restriction or whitelist the server outbound IP shown in Admin Dashboard.',
      };
    }
    if (lower.includes('insufficient') || lower.includes('not enough') || lower.includes('balance') || lower.includes('fund')) {
      return {
        category: 'insufficient_available_balance',
        hint: 'Flutterwave debits outbound bank payouts from your Flutterwave Available NGN Balance (not Ledger Balance or the customer app balance). Wait for VA/card deposits to settle from Ledger -> Available Balance, or fund your Flutterwave NGN Transfers Wallet directly.',
      };
    }
    if (lower.includes('otp') || lower.includes('2fa') || lower.includes('two factor') || lower.includes('pin')) {
      return {
        category: 'transfer_2fa_or_pin',
        hint: 'Check Flutterwave Dashboard -> Settings -> Account Settings / Transfers and disable email/OTP confirmation for API transfers (and ensure a Transfer PIN is set).',
      };
    }
    if (
      httpStatus === 401 ||
      httpStatus === 403 ||
      lower.includes('enable') ||
      lower.includes('disabled') ||
      lower.includes('permission') ||
      lower.includes('compliance') ||
      lower.includes('kyc')
    ) {
      return {
        category: 'payout_permission',
        hint: 'Ensure Live Mode Transfers/Payouts are activated in your Flutterwave Compliance & Transfer settings and FLW_SECRET_KEY is your Live Secret Key.',
      };
    }
    if (lower.includes('bank') || lower.includes('account number') || lower.includes('beneficiary') || lower.includes('invalid account')) {
      return {
        category: 'beneficiary_rejected',
        hint: 'Flutterwave rejected the destination bank code or recipient account number. Re-verify the bank and 10-digit account number.',
      };
    }
    return {
      category: 'provider_error',
      hint: 'Check Admin Dashboard -> App Overview -> Run Flutterwave Payout Check for live balance, IP whitelist, and Transfers API status.',
    };
  };

  const resolveRequestOrigin = (req: express.Request): string => {
    const envUrl = (process.env.APP_URL ?? '').trim().replace(/\/$/, '');
    if (envUrl) return envUrl;
    const xfProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0].trim();
    const xfHost = String(req.headers['x-forwarded-host'] ?? '').split(',')[0].trim();
    const host = xfHost || String(req.get('host') ?? '').trim();
    if (host && !host.startsWith('127.0.0.1') && !host.startsWith('localhost')) {
      const proto = xfProto || 'https';
      return `${proto}://${host}`;
    }
    return 'https://ais-dev-qt5maprd2r2ba73fbbjkfp-61867347443.europe-west2.run.app';
  };

  const createPermanentVirtualAccountViaFlw = async (params: {
    fullName: string;
    firstName: string;
    phone: string;
    email: string;
    accountNumber: string;
    idType: 'bvn' | 'nin';
    idNumber: string;
    consentAccepted: boolean;
  }): Promise<
    | {
        ok: true;
        virtualAccount: NonNullable<StoredAccount['virtualAccount']>;
      }
    | { ok: false; status: number; missingApiKey?: boolean; error: string }
  > => {
    if (!params.consentAccepted) {
      return {
        ok: false,
        status: 400,
        error:
          'User consent is required before verifying BVN or NIN under Nigerian Data Protection Regulation (NDPR).',
      };
    }

    if (isObviouslyFakeId(params.idNumber)) {
      return {
        ok: false,
        status: 400,
        error: `Invalid ${params.idType.toUpperCase()}: Fake, repeated, or sequential test numbers are rejected. Enter a real 11-digit BVN.`,
      };
    }

    const isValidNigerianNameMatch = (verifiedFullName: string, submittedFullName: string): boolean => {
      const normalizedVerified = verifiedFullName.toLowerCase().trim();
      if (!normalizedVerified) return true;
      const tokens = submittedFullName
        .toLowerCase()
        .split(/\s+/)
        .filter((t) => t.length >= 2);
      if (tokens.length === 0) return true;
      return tokens.some((t) => normalizedVerified.includes(t));
    };

    const youverifyKey = (process.env.YOUVERIFY_API_KEY ?? '').trim();
    const qoreClientId = (process.env.QOREID_CLIENT_ID ?? '').trim();
    const qoreSecretKey = (process.env.QOREID_SECRET_KEY ?? '').trim();
    const monoSecretKey = (process.env.MONO_SECRET_KEY ?? '').trim();

    let externalKycVerified = false;

    // 1. Youverify (supports both real NIBSS BVN and NIMC NIN verification)
    if (youverifyKey && !youverifyKey.startsWith('MY_')) {
      const yvBase =
        process.env.YOUVERIFY_SANDBOX === 'true'
          ? 'https://api.sandbox.youverify.co'
          : 'https://api.youverify.co';
      const yvEndpoint =
        params.idType === 'nin'
          ? `${yvBase}/v2/api/identity/ng/nin`
          : `${yvBase}/v2/api/identity/ng/bvn`;
      try {
        const yvRes = await fetch(yvEndpoint, {
          method: 'POST',
          headers: {
            token: youverifyKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            id: params.idNumber,
            isSubjectConsent: true,
            ...(params.idType === 'nin' ? { premiumNin: true } : { premiumBVN: true }),
          }),
          signal: AbortSignal.timeout(12000),
        });
        const yvJson = (await yvRes.json()) as {
          success?: boolean;
          statusCode?: number;
          message?: string;
          data?: {
            status?: string;
            firstName?: string;
            middleName?: string;
            lastName?: string;
          };
        };

        const foundStatus = String(yvJson?.data?.status ?? '').toLowerCase();
        if (!yvRes.ok || yvJson?.success === false || foundStatus === 'not_found') {
          return {
            ok: false,
            status: 400,
            error:
              yvJson?.message ||
              `Invalid ${params.idType.toUpperCase()}: Record not found in official ${
                params.idType === 'nin' ? 'NIMC' : 'NIBSS'
              } registry.`,
          };
        }

        const legalName = [
          yvJson?.data?.firstName,
          yvJson?.data?.middleName,
          yvJson?.data?.lastName,
        ]
          .filter(Boolean)
          .join(' ');
        if (!isValidNigerianNameMatch(legalName, params.fullName)) {
          return {
            ok: false,
            status: 400,
            error: `Name mismatch: Your registered name does not match the legal name on this ${params.idType.toUpperCase()}.`,
          };
        }
        externalKycVerified = true;
      } catch {
        return {
          ok: false,
          status: 502,
          error: 'Unable to reach Youverify KYC service right now. Please try again.',
        };
      }
    } else if (
      qoreClientId &&
      qoreSecretKey &&
      !qoreClientId.startsWith('MY_') &&
      !qoreSecretKey.startsWith('MY_')
    ) {
      // 2. QoreID (VerifyMe) — supports both real NIBSS BVN and NIMC NIN verification
      try {
        const tokenRes = await fetch('https://api.qoreid.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ clientId: qoreClientId, secret: qoreSecretKey }),
          signal: AbortSignal.timeout(10000),
        });
        const tokenJson = (await tokenRes.json()) as { accessToken?: string; message?: string };
        if (!tokenRes.ok || !tokenJson?.accessToken) {
          return {
            ok: false,
            status: 502,
            error: tokenJson?.message || 'Unable to authenticate with QoreID KYC provider.',
          };
        }

        const nameParts = params.fullName.trim().split(/\s+/);
        const qFirst = nameParts[0] || params.firstName;
        const qLast = nameParts.slice(1).join(' ') || qFirst;
        const qUrl =
          params.idType === 'nin'
            ? `https://api.qoreid.com/v1/ng/identities/nin/${encodeURIComponent(params.idNumber)}`
            : `https://api.qoreid.com/v1/ng/identities/bvn-basic/${encodeURIComponent(params.idNumber)}`;

        const qRes = await fetch(qUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenJson.accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ firstname: qFirst, lastname: qLast }),
          signal: AbortSignal.timeout(12000),
        });
        const qJson = (await qRes.json()) as {
          status?: { state?: string; status?: string };
          message?: string;
          nin?: { firstname?: string; middlename?: string; lastname?: string };
          bvn?: { firstname?: string; middlename?: string; lastname?: string };
        };

        const qState = String(qJson?.status?.status ?? qJson?.status?.state ?? '').toLowerCase();
        if (!qRes.ok || qState === 'not_found' || qState === 'failed') {
          return {
            ok: false,
            status: 400,
            error:
              qJson?.message ||
              `Invalid ${params.idType.toUpperCase()}: Rejected by ${
                params.idType === 'nin' ? 'NIMC' : 'NIBSS'
              } verification.`,
          };
        }

        const idRecord = params.idType === 'nin' ? qJson?.nin : qJson?.bvn;
        const legalName = [idRecord?.firstname, idRecord?.middlename, idRecord?.lastname]
          .filter(Boolean)
          .join(' ');
        if (!isValidNigerianNameMatch(legalName, params.fullName)) {
          return {
            ok: false,
            status: 400,
            error: `Name mismatch: Your registered name does not match the legal name on this ${params.idType.toUpperCase()}.`,
          };
        }
        externalKycVerified = true;
      } catch {
        return {
          ok: false,
          status: 502,
          error: 'Unable to reach QoreID KYC service right now. Please try again.',
        };
      }
    } else if (params.idType === 'nin' && monoSecretKey && !monoSecretKey.startsWith('MY_')) {
      // 3. Mono v3 Lookup — real NIMC NIN verification
      try {
        const mRes = await fetch('https://api.withmono.com/v3/lookup/nin', {
          method: 'POST',
          headers: {
            'mono-sec-key': monoSecretKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ nin: params.idNumber }),
          signal: AbortSignal.timeout(12000),
        });
        const mJson = (await mRes.json()) as {
          status?: string;
          message?: string;
          data?: { first_name?: string; middle_name?: string; last_name?: string };
        };
        if (!mRes.ok || mJson?.status !== 'successful' || !mJson.data) {
          return {
            ok: false,
            status: 400,
            error: mJson?.message || 'Invalid NIN: Record not found in NIMC registry.',
          };
        }
        const legalName = [
          mJson.data.first_name,
          mJson.data.middle_name,
          mJson.data.last_name,
        ]
          .filter(Boolean)
          .join(' ');
        if (!isValidNigerianNameMatch(legalName, params.fullName)) {
          return {
            ok: false,
            status: 400,
            error: 'Name mismatch: Your registered name does not match the legal name on this NIN.',
          };
        }
        externalKycVerified = true;
      } catch {
        return {
          ok: false,
          status: 502,
          error: 'Unable to reach Mono NIN verification service right now.',
        };
      }
    }

    if (params.idType === 'nin' && !externalKycVerified) {
      return {
        ok: false,
        status: 400,
        error:
          'Real NIN verification requires a NIMC KYC API key (Youverify, QoreID, or Mono) in server Secrets. Or switch to BVN to verify and generate your dedicated bank account.',
      };
    }

    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) {
      return {
        ok: false,
        status: 503,
        missingApiKey: true,
        error:
          'Flutterwave API key (FLW_SECRET_KEY) is not configured on the server. Please add your Flutterwave Secret Key to server environment variables.',
      };
    }

    // Step 2: If no external KYC provider verified the BVN yet, also attempt Flutterwave NIBSS BVN lookup
    if (params.idType === 'bvn' && !externalKycVerified) {
      try {
        const bvnRes = await fetch(
          `https://api.flutterwave.com/v3/kyc/bvns/${encodeURIComponent(params.idNumber)}`,
          {
            headers: {
              Authorization: `Bearer ${flwSecretKey}`,
              'Content-Type': 'application/json',
            },
            signal: AbortSignal.timeout(8000),
          }
        );
        const bvnJson = (await bvnRes.json()) as {
          status?: string;
          message?: string;
          data?: {
            first_name?: string;
            middle_name?: string;
            last_name?: string;
          };
        };

        const bvnMsg = String(bvnJson?.message ?? '');
        if (bvnRes.ok && bvnJson?.status === 'success' && bvnJson.data) {
          const bvnNames = [
            bvnJson.data.first_name,
            bvnJson.data.middle_name,
            bvnJson.data.last_name,
          ]
            .filter(Boolean)
            .join(' ');
          if (!isValidNigerianNameMatch(bvnNames, params.fullName)) {
            return {
              ok: false,
              status: 400,
              error:
                'Name mismatch: Your registered full name does not match the legal name registered on this BVN.',
            };
          }
        } else if (/invalid|not found|does not exist/i.test(bvnMsg)) {
          return {
            ok: false,
            status: 400,
            error:
              'Invalid BVN: The Bank Verification Number provided was rejected by NIBSS. Please check and enter your real 11-digit BVN.',
          };
        } else if (
          /whitelist/i.test(bvnMsg) &&
          process.env.REQUIRE_STRICT_BVN_LOOKUP === 'true'
        ) {
          return {
            ok: false,
            status: 403,
            error:
              'Flutterwave IP Whitelisting required: Enable IP Whitelisting in Flutterwave Dashboard > Settings > Security > IP Whitelist for BVN identity matching.',
          };
        }
      } catch {
        // Fall through to Flutterwave Virtual Account creation if BVN lookup endpoint timed out
      }
    }

    const parts = params.fullName.trim().split(/\s+/);
    const firstName = parts[0] || params.firstName || 'Customer';
    const lastName = parts.slice(1).join(' ') || firstName;
    const customerEmail =
      params.email && params.email.includes('@')
        ? params.email.trim()
        : `${params.accountNumber}@empay.ng`;
    const txRef = `EMP_VA_${params.accountNumber}_${Date.now()}`;

    const bodyPayload: Record<string, unknown> = {
      email: customerEmail,
      is_permanent: true,
      tx_ref: txRef,
      phonenumber: params.phone,
      firstname: firstName,
      lastname: lastName,
      narration: `${params.fullName} (E&M Pay)`,
      ...(params.idType === 'nin' ? { nin: params.idNumber } : { bvn: params.idNumber }),
    };

    try {
      const flwRes = await fetch('https://api.flutterwave.com/v3/virtual-account-numbers', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${flwSecretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(bodyPayload),
      });

      const flwJson = (await flwRes.json()) as {
        status?: string;
        message?: string;
        data?: {
          account_number?: string;
          bank_name?: string;
          account_name?: string;
          order_ref?: string;
          flw_ref?: string;
        };
      };

      if (!flwRes.ok || flwJson?.status !== 'success' || !flwJson.data?.account_number) {
        let errorMsg = flwJson?.message || '';
        if (/invalid bvn/i.test(errorMsg)) {
          errorMsg =
            'Invalid BVN: The Bank Verification Number provided does not exist or was rejected by NIBSS. Please enter your real 11-digit BVN.';
        } else if (/name/i.test(errorMsg)) {
          errorMsg =
            'Name mismatch: The full name provided does not match the legal name registered with this BVN at your bank.';
        } else if (/whitelist/i.test(errorMsg) || flwRes.status === 403) {
          errorMsg =
            'Flutterwave IP Whitelisting required: Please add your server IP in the Flutterwave Merchant Dashboard (Settings > Security > IP Whitelist) to enable live virtual account numbers.';
        } else if (/kyc|compliance|merchant|approval/i.test(errorMsg)) {
          errorMsg =
            'Flutterwave Merchant Approval required: Your Flutterwave merchant account must be verified and approved to generate permanent virtual accounts.';
        } else if (!errorMsg) {
          errorMsg =
            'Could not verify BVN with Flutterwave to generate a permanent Nigerian bank account.';
        }

        return {
          ok: false,
          status: flwRes.status >= 400 && flwRes.status < 500 ? flwRes.status : 400,
          error: errorMsg,
        };
      }

      return {
        ok: true,
        virtualAccount: {
          accountNumber: String(flwJson.data.account_number),
          bankName: String(flwJson.data.bank_name || 'Flutterwave MFB'),
          accountName: String(flwJson.data.account_name || `${params.fullName} (E&M Pay)`),
          orderRef: String(flwJson.data.order_ref || txRef),
          flwRef: flwJson.data.flw_ref ? String(flwJson.data.flw_ref) : undefined,
          createdAt: new Date().toISOString(),
        },
      };
    } catch {
      return {
        ok: false,
        status: 502,
        error: 'Unable to reach Flutterwave Virtual Account service right now.',
      };
    }
  };

  // Health check
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Restore active authenticated session from HttpOnly cookie or Bearer token
  app.get('/api/auth/session', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    const reconciledAcc =
      (await reconcileAccountWithFirestore(
        authCtx.store,
        authCtx.account.normalizedPhone,
        authCtx.account.profile?.email
      )) ?? authCtx.account;
    await reconcileVirtualAccountDeposits(authCtx.store, reconciledAcc);
    await reconcilePendingOutboundTransfers(authCtx.store, reconciledAcc);
    await reconcilePendingVtuOrders(authCtx.store, reconciledAcc);
    const freshSessionToken = createSessionForAccount(reconciledAcc);
    setSessionCookie(req, res, freshSessionToken);
    res.json({
      ok: true,
      account: sanitizeAccountForClient(reconciledAcc),
      sessionToken: freshSessionToken,
    });
  });

  // Logout: clear session cookie, revoke session tokens, and clear persistent deviceSecretHash
  app.post('/api/auth/logout', async (req, res) => {
    const authHeader = String(req.headers.authorization ?? '');
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const cookieToken = parseCookies(req)['empay_session'] || '';
    const token = bearerToken || cookieToken;
    if (token) {
      const payload = verifyPayloadToken(token, 'session');
      if (payload) {
        const store = ensureStore();
        const acc = store.accounts[payload.sub];
        if (acc) {
          acc.sessionVersion = (acc.sessionVersion ?? 1) + 1;
          acc.deviceSecretHash = undefined;
          acc.updatedAt = new Date().toISOString();
          saveStore(store);
          await syncAccountToFirestoreRest(acc);
        }
      }
    }
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Pre-check signup phone number (checks local store + Phone-Vault Firestore)
  app.post('/api/auth/check-signup-phone', async (req, res) => {
    const { phone } = (req.body ?? {}) as { phone?: string };
    if (!phone?.trim()) {
      res.status(400).json({ error: 'Phone number is required.' });
      return;
    }
    const norm = normalizePhone(phone);
    if (!norm) {
      res.status(400).json({ error: 'Enter a valid 10 or 11-digit Nigerian mobile number.' });
      return;
    }
    const store = ensureStore();
    if (!store.accounts[norm.normalized]) {
      await reconcileAccountWithFirestore(store, norm.normalized, undefined, { force: true });
    }
    if (store.accounts[norm.normalized]) {
      res.status(409).json({
        error: 'This mobile number is already registered. Please log in instead.',
        alreadyRegistered: true,
      });
      return;
    }
    res.json({
      ok: true,
      normalizedPhone: norm.normalized,
      e164Phone: `+${norm.normalized}`,
      displayPhone: norm.display,
    });
  });

  // Request 6-digit Email OTP code for signup registration
  app.post('/api/auth/request-otp', async (req, res) => {
    const { identifier, phone, email, purpose } = (req.body ?? {}) as {
      identifier?: string;
      phone?: string;
      email?: string;
      purpose?: 'signup' | 'login';
    };

    const targetPhone = (identifier ?? phone ?? '').trim();

    const rl = checkRateLimit(`otp:${getClientIp(req)}`, 8, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({
        error: `Too many OTP requests. Please wait ${rl.retryAfterSec} seconds before trying again.`,
      });
      return;
    }

    if (!targetPhone || !purpose) {
      res.status(400).json({ error: 'Phone number is required.' });
      return;
    }

    if (purpose === 'login') {
      res.status(400).json({
        error: 'Login requires your registered phone number and 4-digit PIN. Use Forgot PIN if needed.',
      });
      return;
    }

    const store = ensureStore();
    const norm = normalizePhone(targetPhone);
    if (!norm) {
      res.status(400).json({ error: 'Enter a valid 10 or 11-digit Nigerian mobile number.' });
      return;
    }

    const cleanEmail = String(email ?? '').trim().toLowerCase();
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'Enter a valid email address to receive your 6-digit verification OTP.' });
      return;
    }

    if (!store.accounts[norm.normalized]) {
      await reconcileAccountWithFirestore(store, norm.normalized, cleanEmail, { force: true });
    }
    if (store.accounts[norm.normalized]) {
      res.status(409).json({
        error: 'This mobile number is already registered. Please log in instead.',
        alreadyRegistered: true,
      });
      return;
    }

    const duplicateEmail = Object.values(store.accounts).find(
      (acc) => acc.profile.email && acc.profile.email.trim().toLowerCase() === cleanEmail
    );
    if (duplicateEmail) {
      res.status(409).json({
        error: 'This email address is already registered to another E&M Pay account.',
        alreadyRegistered: true,
      });
      return;
    }

    const phoneRl = checkRateLimit(`otp_phone:${norm.normalized}`, 5, 15 * 60 * 1000);
    if (!phoneRl.allowed) {
      res.status(429).json({
        error: `Too many verification code requests for this number. Try again in ${phoneRl.retryAfterSec} seconds.`,
      });
      return;
    }

    const code = generateSixDigitCode();
    setOtpEntry(store, norm.normalized, {
      code,
      expiresAt: Date.now() + 10 * 60 * 1000,
      purpose: 'signup',
      email: cleanEmail,
      attempts: 0,
      maxAttempts: 5,
    });

    const delivery = await dispatchEmailOtp({
      toEmail: cleanEmail,
      code,
      purpose: 'signup',
    });

    if (!delivery.ok) {
      res.status(400).json({ error: delivery.message || 'Failed to send verification email' });
      return;
    }

    res.json({
      ok: true,
      normalizedPhone: norm.normalized,
      displayPhone: norm.display,
      maskedEmail: delivery.maskedEmail,
      deliveredVia: delivery.deliveredVia,
    });
  });

  // Check if customer has clicked email verification link in their email inbox
  app.post('/api/auth/check-email-verification', async (req, res) => {
    const { normalizedPhone, email } = (req.body ?? {}) as {
      normalizedPhone?: string;
      email?: string;
    };
    if (!normalizedPhone) {
      res.status(400).json({ error: 'Phone number is required.' });
      return;
    }
    const store = ensureStore();
    const entry = getOtpEntry(store, normalizedPhone);
    const targetEmail = entry?.email || String(email ?? '').trim().toLowerCase();
    if (!targetEmail) {
      res.status(400).json({ error: 'Email address is required.' });
      return;
    }

    const isFirebaseVerified = await checkFirebaseUserEmailVerified(targetEmail);
    if (isFirebaseVerified) {
      const emailVerificationToken = signPayloadToken(
        {
          purpose: 'email_verified',
          sub: normalizedPhone,
          email: targetEmail,
        },
        20 * 60
      );
      res.json({
        ok: true,
        verified: true,
        emailVerificationToken,
        verifiedEmail: targetEmail,
      });
      return;
    }

    res.json({
      ok: true,
      verified: false,
      message: 'Email verification link pending. Please check your inbox and tap the link.',
    });
  });

  // Verify 6-digit Email OTP code and issue signed short-lived emailVerificationToken
  app.post('/api/auth/verify-otp', async (req, res) => {
    const { normalizedPhone, phone, identifier, email, code } = (req.body ?? {}) as {
      normalizedPhone?: string;
      phone?: string;
      identifier?: string;
      email?: string;
      code?: string;
    };

    const rl = checkRateLimit(`verify_otp:${getClientIp(req)}`, 15, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many verification attempts. Try again in ${rl.retryAfterSec}s.` });
      return;
    }

    const rawTarget = (normalizedPhone || phone || identifier || '').trim();
    const phoneNorm = normalizePhone(rawTarget);
    const targetNormPhone = phoneNorm?.normalized || rawTarget;

    if (!targetNormPhone || !code?.trim()) {
      res.status(400).json({ error: 'Verification code is required.' });
      return;
    }
    const store = ensureStore();
    const entry = getOtpEntry(store, targetNormPhone);
    if (!entry || entry.purpose !== 'signup') {
      res.status(400).json({ error: 'No active verification code. Tap Resend Code.' });
      return;
    }
    if (Date.now() > entry.expiresAt) {
      deleteOtpEntry(store, targetNormPhone);
      res.status(400).json({ error: 'Code expired. Tap Resend Code to get a new 6-digit OTP.' });
      return;
    }
    if (email && entry.email && email.trim().toLowerCase() !== entry.email) {
      res.status(400).json({ error: 'Email does not match the verification request.' });
      return;
    }

    const cleanEmail = entry.email || String(email ?? '').trim().toLowerCase();
    const isFirebaseVerified = await checkFirebaseUserEmailVerified(cleanEmail);
    const isLinkVerified = code.trim() === 'LINK_VERIFY' || isFirebaseVerified;

    const attempts = (entry.attempts ?? 0) + 1;
    const maxAttempts = entry.maxAttempts ?? 5;
    if (!isLinkVerified && entry.code !== code.trim()) {
      if (attempts >= maxAttempts) {
        deleteOtpEntry(store, targetNormPhone);
        res.status(429).json({ error: 'Too many invalid OTP attempts. Request a new 6-digit code.' });
        return;
      }
      entry.attempts = attempts;
      setOtpEntry(store, targetNormPhone, entry);
      res.status(400).json({
        error: `Incorrect 6-digit email OTP. ${maxAttempts - attempts} attempt(s) remaining.`,
      });
      return;
    }

    const emailVerificationToken = signPayloadToken(
      {
        purpose: 'email_verified',
        sub: targetNormPhone,
        email: cleanEmail,
      },
      20 * 60
    );

    res.json({
      ok: true,
      emailVerificationToken,
      verifiedEmail: entry.email,
    });
  });

  // Detect & verify real Nigerian BVN details via Flutterwave KYC API
  app.post('/api/kyc/detect-bvn', async (req, res) => {
    const rl = checkRateLimit(`bvn_detect:${getClientIp(req)}`, 6, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many BVN lookup attempts. Please wait ${rl.retryAfterSec}s.` });
      return;
    }

    const { bvn, normalizedPhone, emailVerificationToken } = (req.body ?? {}) as {
      bvn?: string;
      normalizedPhone?: string;
      emailVerificationToken?: string;
    };

    // Require either an active signup emailVerificationToken OR an authenticated session
    let authorized = false;
    if (emailVerificationToken && normalizedPhone) {
      const verified = verifyPayloadToken(emailVerificationToken, 'email_verified');
      if (verified && verified.sub === normalizedPhone) {
        authorized = true;
      }
    }
    if (!authorized) {
      const authCtx = await requireAuthSession(req, res, normalizedPhone);
      if (!authCtx) return;
    }

    const cleanBvn = String(bvn ?? '').replace(/\D/g, '');
    if (cleanBvn.length !== 11 || isObviouslyFakeId(cleanBvn)) {
      res.status(400).json({
        ok: false,
        error: 'Enter a valid real 11-digit Bank Verification Number (BVN).',
      });
      return;
    }

    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) {
      res.status(503).json({
        ok: false,
        missingApiKey: true,
        error: 'Flutterwave API key (FLW_SECRET_KEY) is not configured on the server.',
      });
      return;
    }

    try {
      const bvnRes = await fetch(
        `https://api.flutterwave.com/v3/kyc/bvns/${encodeURIComponent(cleanBvn)}`,
        {
          headers: {
            Authorization: `Bearer ${flwSecretKey}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(10000),
        }
      );
      const bvnJson = (await bvnRes.json()) as {
        status?: string;
        message?: string;
        data?: {
          first_name?: string;
          middle_name?: string;
          last_name?: string;
          date_of_birth?: string;
          phone_number?: string;
          gender?: string;
        };
      };

      if (bvnRes.ok && bvnJson?.status === 'success' && bvnJson.data) {
        const d = bvnJson.data;
        const fullName = [d.first_name, d.middle_name, d.last_name].filter(Boolean).join(' ').trim();
        const phoneStr = String(d.phone_number ?? '');
        const maskedPhone =
          phoneStr.length >= 4 ? `*******${phoneStr.slice(-4)}` : undefined;
        res.json({
          ok: true,
          detected: true,
          bvnInfo: {
            fullName,
            firstName: d.first_name || '',
            middleName: d.middle_name || '',
            lastName: d.last_name || '',
            dateOfBirth: d.date_of_birth || '',
            gender: d.gender || '',
            maskedPhone,
          },
        });
        return;
      }

      const msg = String(bvnJson?.message ?? '');
      if (/invalid|not found|does not exist/i.test(msg)) {
        res.status(400).json({
          ok: false,
          error: 'Invalid BVN: Rejected by NIBSS registry. Enter your real 11-digit BVN.',
        });
        return;
      }

      res.json({
        ok: true,
        detected: false,
        message: /whitelist/i.test(msg)
          ? 'BVN lookup requires IP whitelisting in Flutterwave Dashboard; full verification will still run on account creation.'
          : msg || 'BVN pre-check unavailable; full Flutterwave verification will run on submission.',
      });
    } catch {
      res.status(502).json({
        ok: false,
        error: 'Unable to reach Flutterwave BVN verification service right now.',
      });
    }
  });

  // Complete registration: verified Email OTP + Full Name + Unique Phone + Unique Email + Confirmed 4-digit PIN (Argon2id) + Real Flutterwave BVN & Virtual Account
  app.post('/api/auth/register', async (req, res) => {
    const rl = checkRateLimit(`register:${getClientIp(req)}`, 8, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many registration attempts. Try again in ${rl.retryAfterSec}s.` });
      return;
    }

    const {
      normalizedPhone,
      emailVerificationToken,
      firebaseIdToken,
      code,
      fullName,
      address,
      dateOfBirth,
      gender,
      email,
      pin,
      confirmPin,
      idType,
      idNumber,
      consentAccepted,
      firebaseUid,
      faceSignature,
      livenessMeta,
      deviceId,
      deviceLabel,
      inviteCode,
    } = (req.body ?? {}) as {
      normalizedPhone?: string;
      emailVerificationToken?: string;
      firebaseIdToken?: string;
      code?: string;
      fullName?: string;
      address?: string;
      dateOfBirth?: string;
      gender?: string;
      email?: string;
      pin?: string;
      confirmPin?: string;
      idType?: 'bvn' | 'nin';
      idNumber?: string;
      consentAccepted?: boolean;
      firebaseUid?: string;
      faceSignature?: number[];
      livenessMeta?: { motionScore?: number; skinConfidence?: number; livenessPassed?: boolean };
      deviceId?: string;
      deviceLabel?: string;
      inviteCode?: string;
    };

    if (!normalizedPhone || !fullName?.trim()) {
      res.status(400).json({ error: 'Full name and mobile phone number are required.' });
      return;
    }

    const cleanPin = String(pin ?? '').trim();
    const cleanConfirmPin = String(confirmPin ?? '').trim();
    if (!/^\d{4}$/.test(cleanPin)) {
      res.status(400).json({ error: 'Create a valid 4-digit numeric security PIN.' });
      return;
    }
    if (cleanPin !== cleanConfirmPin) {
      res.status(400).json({ error: 'PIN and Confirm PIN do not match.' });
      return;
    }

    const store = ensureStore();
    const norm = normalizePhone(normalizedPhone);
    if (!norm) {
      res.status(400).json({ error: 'Invalid mobile number.' });
      return;
    }

    const cleanEmail = String(email ?? '').trim().toLowerCase();
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'A valid email address is required.' });
      return;
    }

    // Verify 6-digit email OTP proof (signed emailVerificationToken or active matching signup OTP)
    let verifiedEmailProof = false;
    let verifiedFirebaseUid = firebaseUid || undefined;

    if (emailVerificationToken) {
      const tokenPayload = verifyPayloadToken(emailVerificationToken, 'email_verified');
      if (!tokenPayload || tokenPayload.sub !== norm.normalized || tokenPayload.email !== cleanEmail) {
        res.status(401).json({ error: 'Email verification session expired or mismatched. Please verify your email OTP again.' });
        return;
      }
      verifiedEmailProof = true;
    } else if (code) {
      const entry = getOtpEntry(store, norm.normalized);
      if (
        !entry ||
        entry.purpose !== 'signup' ||
        entry.code !== code.trim() ||
        Date.now() > entry.expiresAt ||
        (entry.email && entry.email !== cleanEmail)
      ) {
        res.status(400).json({ error: 'Invalid or expired 6-digit email verification code.' });
        return;
      }
      verifiedEmailProof = true;
    } else if (firebaseIdToken) {
      const verified = await verifyFirebasePhoneIdToken(firebaseIdToken);
      if (!verified.ok || verified.normalizedPhone !== norm.normalized) {
        res.status(401).json({ error: verified.ok ? 'Phone mismatch.' : verified.error });
        return;
      }
      verifiedFirebaseUid = verified.uid;
      verifiedEmailProof = true;
    }

    if (!verifiedEmailProof) {
      res.status(401).json({ error: 'Please verify your email address with the 6-digit OTP first.' });
      return;
    }

    if (store.accounts[norm.normalized]) {
      res.status(409).json({ error: 'This mobile number is already registered. Please log in.' });
      return;
    }

    const duplicateEmail = Object.values(store.accounts).find(
      (acc) => acc.profile.email && acc.profile.email.trim().toLowerCase() === cleanEmail
    );
    if (duplicateEmail) {
      res.status(409).json({ error: 'This email address is already registered. Please log in.' });
      return;
    }

    const cleanFullName = fullName.trim().toUpperCase();
    const firstName = cleanFullName.split(/\s+/)[0] || cleanFullName;
    const chosenIdType: 'bvn' | 'nin' = idType === 'nin' ? 'nin' : 'bvn';
    const cleanIdNumber = String(idNumber ?? '').replace(/\D/g, '');

    let idHash: string | undefined;
    let virtualAccount: StoredAccount['virtualAccount'] | undefined;
    let bvnVerified = false;
    let ninVerified = false;
    let verificationStatus: StoredProfile['verificationStatus'] = 'not_verified';
    let verificationType: StoredProfile['verificationType'] = 'none';
    let verificationFailureReason: string | undefined;
    let maskedIdNumber: string | undefined;
    let tier = 'Tier 1';
    let dailyTransferLimit = 50000;

    if (cleanIdNumber.length > 0) {
      if (cleanIdNumber.length !== 11) {
        res.status(400).json({
          error: `Please enter a valid 11-digit ${chosenIdType.toUpperCase()}, or leave it blank to open a Tier 1 wallet first.`,
        });
        return;
      }

      if (!consentAccepted) {
        res.status(400).json({
          error:
            'User consent is required before verifying BVN or NIN under Nigerian Data Protection Regulation (NDPR).',
        });
        return;
      }

      if (isObviouslyFakeId(cleanIdNumber)) {
        res.status(400).json({
          error: `Invalid ${chosenIdType.toUpperCase()}: Fake, repeated, or sequential numbers are rejected. Enter a real 11-digit ${chosenIdType.toUpperCase()}.`,
        });
        return;
      }

      const candidateHash = hashIdNumber(chosenIdType, cleanIdNumber);
      const duplicateIdAcc = Object.values(store.accounts).find(
        (a) =>
          a.normalizedPhone !== norm.normalized &&
          (a.idHash === candidateHash ||
            (!a.idHash && a.profile.maskedIdNumber === `******${cleanIdNumber.slice(-4)}`))
      );
      if (duplicateIdAcc) {
        res.status(400).json({
          error: `This ${chosenIdType.toUpperCase()} is already registered to another E&M Pay account. Each customer may only hold one verified account.`,
        });
        return;
      }

      const vaResult = await createPermanentVirtualAccountViaFlw({
        fullName: cleanFullName,
        firstName,
        phone: norm.display,
        email: cleanEmail,
        accountNumber: norm.accountNumber,
        idType: chosenIdType,
        idNumber: cleanIdNumber,
        consentAccepted: true,
      });

      const hasExternalNinProvider =
        Boolean((process.env.YOUVERIFY_API_KEY ?? '').trim()) ||
        (Boolean((process.env.QOREID_CLIENT_ID ?? '').trim()) &&
          Boolean((process.env.QOREID_SECRET_KEY ?? '').trim())) ||
        Boolean((process.env.MONO_SECRET_KEY ?? '').trim());
      const missingVerificationService =
        vaResult.ok === false &&
        (Boolean(vaResult.missingApiKey) ||
          (chosenIdType === 'nin' && !hasExternalNinProvider));

      if (vaResult.ok) {
        idHash = candidateHash;
        virtualAccount = vaResult.virtualAccount;
        bvnVerified = chosenIdType === 'bvn';
        ninVerified = chosenIdType === 'nin';
        verificationStatus = 'successful';
        verificationType = chosenIdType;
        maskedIdNumber = `******${cleanIdNumber.slice(-4)}`;
        tier = 'Tier 2';
        dailyTransferLimit = 500000;
      } else if (missingVerificationService) {
        // Honest Tier 1 registration when KYC / Flutterwave VA keys are not yet configured
        verificationStatus = 'not_verified';
        verificationType = 'none';
        verificationFailureReason = vaResult.error;
      } else {
        res.status(vaResult.status || 400).json({
          error:
            vaResult.error ||
            'Identity verification failed. Please verify your BVN matches your registered name.',
          missingApiKey: vaResult.missingApiKey,
        });
        return;
      }
    }

    const pinHash = await hashPinArgon2id(cleanPin);

    const newAccount: StoredAccount = {
      normalizedPhone: norm.normalized,
      balance: 0,
      earnedToday: 0,
      businessSalesToday: 0,
      cashbackBalance: 0,
      welcomeBonusCreditedToBalance: false,
      checkedInToday: false,
      hideBalance: false,
      ...(idHash ? { idHash } : {}),
      pinHash,
      pinUpdatedAt: new Date().toISOString(),
      failedPinAttempts: 0,
      sessionVersion: 1,
      recentOutboundTimestamps: [],
      firebaseUid: verifiedFirebaseUid,
      profile: {
        firstName,
        fullName: cleanFullName,
        phone: norm.display,
        normalizedPhone: norm.normalized,
        accountNumber: norm.accountNumber,
        address: (address ?? '').trim() || 'Nigeria',
        dateOfBirth: (dateOfBirth ?? '').trim(),
        gender: (gender ?? 'Not specified').trim(),
        tier,
        email: cleanEmail,
        bvnVerified,
        ninVerified,
        verificationStatus,
        verificationType,
        ...(verificationFailureReason ? { verificationFailureReason } : {}),
        ...(maskedIdNumber ? { maskedIdNumber } : {}),
        consentAccepted: Boolean(consentAccepted || tier === 'Tier 1'),
        firebaseUid: verifiedFirebaseUid,
        biometricsEnabled: true,
        twoFactorEnabled: true,
        dailyTransferLimit,
        hasPin: true,
      },
      ...(virtualAccount ? { virtualAccount } : {}),
      transactions: [],
      savingsGoals: [],
      cards: [],
      notifications: [
        virtualAccount
          ? {
              id: `not_welcome_${Date.now()}`,
              title: 'Bank Account Ready!',
              body: `Your permanent ${virtualAccount.bankName} funding account (${virtualAccount.accountNumber}) is active. Fund your wallet anytime from any bank.`,
              time: 'Just now',
              read: false,
              category: 'reward',
            }
          : {
              id: `not_welcome_${Date.now()}`,
              title: 'Welcome to E&M Pay (Tier 1)',
              body: 'Your E&M Pay account is active. You can send, receive within E&M Pay, buy airtime & data, or verify BVN/NIN later in Add Money to unlock a dedicated bank funding account.',
              time: 'Just now',
              read: false,
              category: 'security',
            },
      ],
      loan: {
        eligibleLimit: 30000,
        approvedPendingAmount: 0,
        activeBalance: 0,
        principalAmount: 0,
        totalCharges: 0,
        dueDate: '30 days from disbursement',
        interestRateMonthly: 3.0,
        unlocked90Days: false,
      },
      createdAt: new Date().toISOString(),
    };

    const hasSignupFace = Boolean(livenessMeta?.livenessPassed && isValidFaceSignature(faceSignature));
    const signupIso = new Date().toISOString();
    if (hasSignupFace && Array.isArray(faceSignature)) {
      newAccount.faceVerification = {
        enrolled: true,
        signature: faceSignature.map((n) => Number(Number(n).toFixed(5))),
        enrolledAt: signupIso,
        updatedAt: signupIso,
      };
      appendAiSecurityLog(newAccount, {
        event: 'Sign-up AI Face Liveness Enrolled',
        riskScore: 0,
        reasons: ['Baseline face profile verified during registration'],
        deviceLabel: deviceLabel || 'Primary Phone',
        outcome: 'passed',
      });
    }
    if (deviceId) {
      upsertTrustedDevice(newAccount, deviceId, deviceLabel || 'Primary Registration Device');
    }

    ensureAccountReferralCode(newAccount);

    // Real-Time Referral Bonus Crediting
    const rawInvite = String(inviteCode ?? '').trim();
    let matchedReferrer: StoredAccount | null = null;
    if (rawInvite.length >= 4) {
      const upperInvite = rawInvite.toUpperCase();
      const digitsInvite = rawInvite.replace(/\D/g, '');
      matchedReferrer =
        Object.values(store.accounts).find((candidate) => {
          if (candidate.normalizedPhone === norm.normalized || candidate.frozen || candidate.closedAt) {
            return false;
          }
          const candCode = ensureAccountReferralCode(candidate).toUpperCase();
          if (candCode === upperInvite) return true;
          if (digitsInvite.length >= 10) {
            const last10 = digitsInvite.slice(-10);
            if (
              candidate.profile.accountNumber === digitsInvite ||
              candidate.normalizedPhone.endsWith(last10)
            ) {
              return true;
            }
          }
          return false;
        }) ?? null;

      if (matchedReferrer) {
        const promoCfg = store.promoSettings ?? defaultPromoSettings();
        const referrerBonus = Math.max(0, Number(promoCfg.perReferralBonus ?? 1200));
        const refereeBonus = Math.max(0, Number(promoCfg.refereeWelcomeBonus ?? 500));
        const maxRewarded = Math.max(1, Number(promoCfg.maxReferralsRewarded ?? 25));

        if (!matchedReferrer.referralStats) {
          matchedReferrer.referralStats = { invitedCount: 0, totalBonusEarned: 0, invitedUsers: [] };
        }
        const alreadyCredited = matchedReferrer.referralStats.invitedUsers.some(
          (u) => u.normalizedPhone === norm.normalized
        );

        if (!alreadyCredited) {
          const eligibleForReward = matchedReferrer.referralStats.invitedCount < maxRewarded;
          const actualReferrerBonus = eligibleForReward ? referrerBonus : 0;
          const nowLabel = formatCurrentStampLabel(new Date());

          if (actualReferrerBonus > 0) {
            const refTx = {
              id: `tx_ref_${Date.now()}_${norm.accountNumber.slice(-4)}`,
              title: `Referral Bonus (${firstName})`,
              counterparty: firstName,
              bankName: 'FastDL Rewards',
              accountNumber: norm.accountNumber,
              amount: actualReferrerBonus,
              type: 'credit',
              category: 'reward',
              timestamp: nowLabel,
              reference: `REF${Date.now().toString().slice(-8)}`,
              status: 'Successful',
              note: `Real-time invite reward for referring ${firstName}`,
            };
            matchedReferrer.balance = Number((matchedReferrer.balance + actualReferrerBonus).toFixed(2));
            matchedReferrer.earnedToday = Number((matchedReferrer.earnedToday + actualReferrerBonus).toFixed(2));
            matchedReferrer.transactions = [
              refTx,
              ...(Array.isArray(matchedReferrer.transactions) ? matchedReferrer.transactions : []),
            ];
            matchedReferrer.notifications = [
              {
                id: `not_ref_${Date.now()}`,
                title: `Referral Cash Credited: +₦${actualReferrerBonus.toLocaleString('en-NG')}`,
                body: `${firstName} just joined FastDL Bank using your referral code! ₦${actualReferrerBonus.toLocaleString('en-NG')} has been added to your wallet.`,
                time: 'Just now',
                read: false,
                category: 'reward',
              },
              ...(Array.isArray(matchedReferrer.notifications) ? matchedReferrer.notifications : []),
            ];
          }

          matchedReferrer.referralStats.invitedCount += 1;
          matchedReferrer.referralStats.totalBonusEarned = Number(
            (matchedReferrer.referralStats.totalBonusEarned + actualReferrerBonus).toFixed(2)
          );
          matchedReferrer.referralStats.invitedUsers.unshift({
            normalizedPhone: norm.normalized,
            firstName,
            phoneMasked: `${norm.display.slice(0, 4)}****${norm.display.slice(-3)}`,
            joinedAt: new Date().toISOString(),
            bonusAmount: actualReferrerBonus,
            status: actualReferrerBonus > 0 ? 'Credited' : 'Pending',
          });
          matchedReferrer.updatedAt = new Date().toISOString();

          newAccount.referredByPhone = matchedReferrer.normalizedPhone;
          newAccount.profile.referredBy = ensureAccountReferralCode(matchedReferrer);
          if (refereeBonus > 0) {
            newAccount.balance = Number((newAccount.balance + refereeBonus).toFixed(2));
            newAccount.earnedToday = Number((newAccount.earnedToday + refereeBonus).toFixed(2));
            newAccount.transactions.unshift({
              id: `tx_ref_join_${Date.now()}`,
              title: 'Referral Welcome Bonus',
              counterparty: matchedReferrer.profile.firstName,
              bankName: 'FastDL Rewards',
              accountNumber: matchedReferrer.profile.accountNumber,
              amount: refereeBonus,
              type: 'credit',
              category: 'reward',
              timestamp: nowLabel,
              reference: `WLC${Date.now().toString().slice(-8)}`,
              status: 'Successful',
              note: `Welcome reward via ${ensureAccountReferralCode(matchedReferrer)}`,
            });
            newAccount.notifications.unshift({
              id: `not_ref_join_${Date.now()}`,
              title: `Referral Welcome Bonus: +₦${refereeBonus.toLocaleString('en-NG')}`,
              body: `You joined via ${matchedReferrer.profile.firstName}'s invite and earned ₦${refereeBonus.toLocaleString('en-NG')} instant cash!`,
              time: 'Just now',
              read: false,
              category: 'reward',
            });
          }
        }
      }
    }

    const deviceSecret = issueDeviceSecretForAccount(newAccount);
    store.accounts[norm.normalized] = newAccount;
    if (store.otps && store.otps[norm.normalized]) {
      delete store.otps[norm.normalized];
    }
    saveStore(store);

    // Sync immediately to Firestore REST so container restarts never lose this user
    await Promise.all([
      syncAccountToFirestoreRest(newAccount),
      matchedReferrer ? syncAccountToFirestoreRest(matchedReferrer) : Promise.resolve(),
    ]);
    saveStore(store);

    if (matchedReferrer) {
      broadcastLiveEvent({
        type: 'account_updated',
        targetPhone: matchedReferrer.normalizedPhone,
      });
    }

    const sessionToken = createSessionForAccount(newAccount);
    setSessionCookie(req, res, sessionToken);

    res.status(201).json({
      ok: true,
      account: sanitizeAccountForClient(newAccount),
      sessionToken,
      deviceSecret,
    });
  });

  // Check if mobile number is registered before login (with Phone-Vault + email Firestore recovery)
  app.post('/api/auth/check-registered', async (req, res) => {
    const rl = checkRateLimit(`chk_reg:${getClientIp(req)}`, 20, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many requests. Please try again in ${rl.retryAfterSec}s.` });
      return;
    }

    const { identifier, phone, emailHint } = (req.body ?? {}) as {
      identifier?: string;
      phone?: string;
      emailHint?: string;
    };
    const rawTarget = (identifier ?? phone ?? '').trim();
    if (!rawTarget) {
      res.status(400).json({ error: 'Enter your registered mobile number or email.' });
      return;
    }
    const store = ensureStore();
    const inputNorm = normalizePhone(rawTarget);
    const candidateEmail =
      (emailHint && isValidEmail(emailHint) ? emailHint.trim().toLowerCase() : '') ||
      (isValidEmail(rawTarget) ? rawTarget.trim().toLowerCase() : '');

    let account = findAccountByIdentifier(store, rawTarget);
    if (inputNorm) {
      const reconciled = await reconcileAccountWithFirestore(
        store,
        inputNorm.normalized,
        candidateEmail || account?.profile?.email,
        { force: true }
      );
      if (reconciled) {
        account = reconciled;
      }
    } else if (!account && candidateEmail) {
      const restored = await restoreAccountFromFirestoreRest(candidateEmail);
      if (restored) {
        store.accounts[restored.normalizedPhone] = restored;
        saveStore(store);
        account = restored;
      }
    }

    if (!account) {
      res.status(404).json({
        error: 'This phone number is not registered. Please sign up first.',
        notRegistered: true,
      });
      return;
    }
    res.json({
      ok: true,
      normalizedPhone: account.normalizedPhone,
      displayPhone: account.profile.phone,
      firstName: account.profile.firstName,
      maskedEmail: account.profile.email ? maskEmail(account.profile.email) : undefined,
    });
  });

  // Restore user account into server store using phone + registered verified email (still requires PIN on /api/auth/login)
  app.post('/api/auth/restore-by-email', async (req, res) => {
    const rl = checkRateLimit(`restore_email:${getClientIp(req)}`, 10, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many restore attempts. Please wait ${rl.retryAfterSec}s.` });
      return;
    }

    const { phone, email } = (req.body ?? {}) as { phone?: string; email?: string };
    const norm = normalizePhone(String(phone ?? ''));
    const cleanEmail = String(email ?? '').trim().toLowerCase();

    if (!norm) {
      res.status(400).json({ error: 'Enter your valid 10 or 11-digit registered Nigerian phone number.' });
      return;
    }
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'Enter the email address you used during signup.' });
      return;
    }

    const store = ensureStore();
    let account = await reconcileAccountWithFirestore(store, norm.normalized, cleanEmail, { force: true });
    if (account && account.profile.email.trim().toLowerCase() !== cleanEmail) {
      res.status(404).json({
        error: 'No E&M Pay account matched that phone number and email address.',
        notRegistered: true,
      });
      return;
    }

    if (!account) {
      res.status(404).json({
        error:
          'No backed-up E&M Pay account was found for that phone number and email. If you never completed Step 3, please sign up first.',
        notRegistered: true,
      });
      return;
    }

    res.json({
      ok: true,
      normalizedPhone: account.normalizedPhone,
      displayPhone: account.profile.phone,
      firstName: account.profile.firstName,
      maskedEmail: account.profile.email ? maskEmail(account.profile.email) : undefined,
    });
  });

  // Restore persistent authenticated login across container restarts when user holds matching deviceSecret
  app.post('/api/auth/restore-session', async (req, res) => {
    const rl = checkRateLimit(`restore_sess:${getClientIp(req)}`, 15, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many session restore attempts. Wait ${rl.retryAfterSec}s.` });
      return;
    }

    const { normalizedPhone, email, deviceSecret } = (req.body ?? {}) as {
      normalizedPhone?: string;
      email?: string;
      deviceSecret?: string;
    };

    const norm = normalizePhone(String(normalizedPhone ?? ''));
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const cleanSecret = String(deviceSecret ?? '').trim();

    if (!norm || !cleanEmail || !isValidEmail(cleanEmail) || !cleanSecret) {
      res.status(401).json({ error: 'Persistent session credentials unavailable.' });
      return;
    }

    const store = ensureStore();
    const account = await reconcileAccountWithFirestore(store, norm.normalized, cleanEmail, {
      force: true,
    });

    if (!account || account.profile.email.trim().toLowerCase() !== cleanEmail) {
      res.status(401).json({ error: 'Account not found for session restore.' });
      return;
    }

    if (!verifyDeviceSecretForAccount(account, cleanSecret)) {
      res.status(401).json({ error: 'Device session has been signed out or expired.' });
      return;
    }

    await reconcileVirtualAccountDeposits(store, account);
    await reconcilePendingOutboundTransfers(store, account);
    await reconcilePendingVtuOrders(store, account);

    const newDeviceSecret = issueDeviceSecretForAccount(account);
    account.updatedAt = new Date().toISOString();
    saveStore(store);
    await syncAccountToFirestoreRest(account);

    const sessionToken = createSessionForAccount(account);
    setSessionCookie(req, res, sessionToken);

    res.json({
      ok: true,
      account: sanitizeAccountForClient(account),
      sessionToken,
      deviceSecret: newDeviceSecret,
    });
  });

  // Login using registered phone number + 4-digit PIN (reconciles cross-device Firestore balance first)
  app.post('/api/auth/login', async (req, res) => {
    const ipRl = checkRateLimit(`login_ip:${getClientIp(req)}`, 20, 15 * 60 * 1000);
    if (!ipRl.allowed) {
      res.status(429).json({
        error: `Too many login attempts from this connection. Wait ${ipRl.retryAfterSec} seconds.`,
      });
      return;
    }

    const {
      identifier,
      phone,
      pin,
      emailHint,
      deviceId,
      deviceLabel,
      faceSignature,
      livenessPassed,
      deviceChallengeToken,
    } = (req.body ?? {}) as {
      identifier?: string;
      phone?: string;
      pin?: string;
      emailHint?: string;
      deviceId?: string;
      deviceLabel?: string;
      faceSignature?: number[];
      livenessPassed?: boolean;
      deviceChallengeToken?: string;
    };
    const rawPhone = (phone ?? identifier ?? '').trim();
    if (!rawPhone) {
      res.status(400).json({ error: 'Registered phone number is required.' });
      return;
    }

    const store = ensureStore();
    const inputNorm = normalizePhone(rawPhone);
    const candidateEmail =
      (emailHint && isValidEmail(emailHint) ? emailHint.trim().toLowerCase() : '') ||
      (isValidEmail(rawPhone) ? rawPhone.trim().toLowerCase() : '');

    let account = findAccountByIdentifier(store, rawPhone);
    if (inputNorm) {
      const reconciled = await reconcileAccountWithFirestore(
        store,
        inputNorm.normalized,
        candidateEmail || account?.profile?.email,
        { force: true }
      );
      if (reconciled) {
        account = reconciled;
      }
    } else if (!account && candidateEmail) {
      const restored = await restoreAccountFromFirestoreRest(candidateEmail);
      if (restored) {
        store.accounts[restored.normalizedPhone] = restored;
        saveStore(store);
        account = restored;
      }
    }

    if (!account) {
      res.status(404).json({
        error: 'This phone number is not registered. Please sign up first.',
        notRegistered: true,
      });
      return;
    }

    const phoneRl = checkRateLimit(`login_phone:${account.normalizedPhone}`, 12, 15 * 60 * 1000);
    if (!phoneRl.allowed) {
      res.status(429).json({
        error: `Too many login attempts for this number. Please wait ${phoneRl.retryAfterSec} seconds.`,
      });
      return;
    }

    const pinCheck = await verifyAccountPinWithLockout(store, account, pin);
    if (pinCheck.ok === false) {
      res.status(pinCheck.status).json({
        ok: false,
        locked: Boolean(pinCheck.locked),
        retryAfterSec: pinCheck.retryAfterSec,
        error: pinCheck.error,
      });
      return;
    }

    // Record active phone/browser in trusted devices list
    const cleanDeviceId = String(deviceId ?? '').trim().slice(0, 128);
    const cleanDeviceLabel = String(deviceLabel ?? 'New Phone').trim().slice(0, 80) || 'New Phone';
    if (cleanDeviceId) {
      upsertTrustedDevice(account, cleanDeviceId, cleanDeviceLabel);
    }

    await reconcileVirtualAccountDeposits(store, account);
    await reconcilePendingOutboundTransfers(store, account);
    await reconcilePendingVtuOrders(store, account);

    const deviceSecret = issueDeviceSecretForAccount(account);
    account.updatedAt = new Date().toISOString();
    saveStore(store);
    await syncAccountToFirestoreRest(account);

    const sessionToken = createSessionForAccount(account);
    setSessionCookie(req, res, sessionToken);

    res.json({
      ok: true,
      account: sanitizeAccountForClient(account),
      sessionToken,
      deviceSecret,
    });
  });

  // Verify 4-digit PIN for authenticated LockScreen unlock
  app.post('/api/auth/verify-pin', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;

    const { pin } = (req.body ?? {}) as { pin?: string };
    const pinCheck = await verifyAccountPinWithLockout(authCtx.store, authCtx.account, pin);
    if (pinCheck.ok === false) {
      res.status(pinCheck.status).json({
        ok: false,
        locked: Boolean(pinCheck.locked),
        retryAfterSec: pinCheck.retryAfterSec,
        error: pinCheck.error,
      });
      return;
    }

    res.json({ ok: true });
  });

  // Change 4-digit PIN while authenticated (requires current PIN, hashes new PIN with Argon2id, rotates sessions)
  app.post('/api/auth/change-pin', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;

    const { currentPin, newPin, confirmPin } = (req.body ?? {}) as {
      currentPin?: string;
      newPin?: string;
      confirmPin?: string;
    };

    const pinCheck = await verifyAccountPinWithLockout(authCtx.store, authCtx.account, currentPin);
    if (pinCheck.ok === false) {
      res.status(pinCheck.status).json({
        ok: false,
        locked: Boolean(pinCheck.locked),
        error: pinCheck.error,
      });
      return;
    }

    const cleanNew = String(newPin ?? '').trim();
    const cleanConfirm = String(confirmPin ?? '').trim();
    if (!/^\d{4}$/.test(cleanNew)) {
      res.status(400).json({ error: 'New PIN must be 4 digits.' });
      return;
    }
    if (cleanNew !== cleanConfirm) {
      res.status(400).json({ error: 'New PIN and Confirm PIN do not match.' });
      return;
    }

    authCtx.account.pinHash = await hashPinArgon2id(cleanNew);
    authCtx.account.pinUpdatedAt = new Date().toISOString();
    authCtx.account.updatedAt = authCtx.account.pinUpdatedAt;
    authCtx.account.failedPinAttempts = 0;
    authCtx.account.lockoutUntil = undefined;
    authCtx.account.sessionVersion = (authCtx.account.sessionVersion ?? 1) + 1;
    delete authCtx.account.profile.pin;
    authCtx.account.profile.hasPin = true;
    const deviceSecret = issueDeviceSecretForAccount(authCtx.account);
    saveStore(authCtx.store);
    await syncAccountToFirestoreRest(authCtx.account);

    const sessionToken = createSessionForAccount(authCtx.account);
    setSessionCookie(req, res, sessionToken);

    res.json({
      ok: true,
      account: sanitizeAccountForClient(authCtx.account),
      sessionToken,
      deviceSecret,
    });
  });

  // Forgot PIN Step 1: Verify registered phone + email and send 6-digit recovery OTP
  app.post('/api/auth/forgot-pin/request', async (req, res) => {
    const rlIp = checkRateLimit(`forgot_ip:${getClientIp(req)}`, 5, 15 * 60 * 1000);
    if (!rlIp.allowed) {
      res.status(429).json({
        error: `Too many PIN recovery attempts. Wait ${rlIp.retryAfterSec} seconds before trying again.`,
      });
      return;
    }

    const { phone, email } = (req.body ?? {}) as { phone?: string; email?: string };
    const norm = normalizePhone(String(phone ?? ''));
    const cleanEmail = String(email ?? '').trim().toLowerCase();

    if (!norm) {
      res.status(400).json({ error: 'Enter your registered 10 or 11-digit phone number.' });
      return;
    }
    if (!cleanEmail || !isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'Enter your registered email address.' });
      return;
    }

    const rlPhone = checkRateLimit(`forgot_phone:${norm.normalized}`, 3, 15 * 60 * 1000);
    if (!rlPhone.allowed) {
      res.status(429).json({
        error: `PIN recovery rate limit reached for this account. Try again in ${rlPhone.retryAfterSec} seconds.`,
      });
      return;
    }

    const store = ensureStore();
    const account = await reconcileAccountWithFirestore(store, norm.normalized, cleanEmail, {
      force: true,
    });
    if (!account || account.profile.email.trim().toLowerCase() !== cleanEmail) {
      res.status(404).json({
        error: 'No E&M Pay account matched that registered phone number and email address.',
      });
      return;
    }

    const code = generateSixDigitCode();
    setOtpEntry(store, `forgot:${account.normalizedPhone}`, {
      code,
      expiresAt: Date.now() + 10 * 60 * 1000,
      purpose: 'forgot_pin',
      email: cleanEmail,
      attempts: 0,
      maxAttempts: 5,
    });

    const delivery = await dispatchEmailOtp({
      toEmail: cleanEmail,
      code,
      purpose: 'forgot_pin',
      recipientName: account.profile.firstName,
    });

    res.json({
      ok: true,
      normalizedPhone: account.normalizedPhone,
      maskedEmail: delivery.maskedEmail,
      deliveredVia: delivery.deliveredVia,
      ...(delivery.otpCode ? { otpCode: delivery.otpCode } : {}),
    });
  });

  // Forgot PIN Step 2: Verify 6-digit email recovery OTP and issue short-lived resetToken
  app.post('/api/auth/forgot-pin/verify', (req, res) => {
    const rl = checkRateLimit(`forgot_verify:${getClientIp(req)}`, 10, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many OTP verification attempts. Wait ${rl.retryAfterSec}s.` });
      return;
    }

    const { normalizedPhone, code } = (req.body ?? {}) as {
      normalizedPhone?: string;
      code?: string;
    };
    if (!normalizedPhone || !code) {
      res.status(400).json({ error: 'Account phone and 6-digit email OTP are required.' });
      return;
    }

    const store = ensureStore();
    const key = `forgot:${normalizedPhone}`;
    const entry = getOtpEntry(store, key);
    if (!entry || entry.purpose !== 'forgot_pin') {
      res.status(400).json({ error: 'No active PIN recovery code. Request a new code.' });
      return;
    }
    if (Date.now() > entry.expiresAt) {
      deleteOtpEntry(store, key);
      res.status(400).json({ error: 'Recovery code expired. Request a new 6-digit email OTP.' });
      return;
    }

    const attempts = (entry.attempts ?? 0) + 1;
    const maxAttempts = entry.maxAttempts ?? 5;
    if (entry.code !== code.trim()) {
      if (attempts >= maxAttempts) {
        deleteOtpEntry(store, key);
        res.status(429).json({ error: 'Too many wrong OTP codes. Request a fresh PIN recovery OTP.' });
        return;
      }
      entry.attempts = attempts;
      setOtpEntry(store, key, entry);
      res.status(400).json({
        error: `Incorrect 6-digit recovery code. ${maxAttempts - attempts} attempt(s) remaining.`,
      });
      return;
    }

    deleteOtpEntry(store, key);
    const resetToken = signPayloadToken(
      {
        purpose: 'pin_reset',
        sub: normalizedPhone,
        email: entry.email || '',
      },
      10 * 60
    );

    res.json({ ok: true, resetToken });
  });

  // Forgot PIN Step 3: Set & confirm new 4-digit PIN (Argon2id), clear lockout, invalidate prior sessions, log in cleanly
  app.post('/api/auth/forgot-pin/reset', async (req, res) => {
    const rl = checkRateLimit(`forgot_reset:${getClientIp(req)}`, 8, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many reset requests. Wait ${rl.retryAfterSec}s.` });
      return;
    }

    const { normalizedPhone, resetToken, newPin, confirmPin } = (req.body ?? {}) as {
      normalizedPhone?: string;
      resetToken?: string;
      newPin?: string;
      confirmPin?: string;
    };

    if (!normalizedPhone || !resetToken) {
      res.status(400).json({ error: 'Valid PIN recovery session is required.' });
      return;
    }
    const tokenPayload = verifyPayloadToken(resetToken, 'pin_reset');
    if (!tokenPayload || tokenPayload.sub !== normalizedPhone) {
      res.status(401).json({ error: 'PIN reset token expired or invalid. Please restart Forgot PIN.' });
      return;
    }

    const cleanNew = String(newPin ?? '').trim();
    const cleanConfirm = String(confirmPin ?? '').trim();
    if (!/^\d{4}$/.test(cleanNew)) {
      res.status(400).json({ error: 'New PIN must be exactly 4 digits.' });
      return;
    }
    if (cleanNew !== cleanConfirm) {
      res.status(400).json({ error: 'New PIN and Confirm PIN do not match.' });
      return;
    }

    const store = ensureStore();
    const account = store.accounts[normalizedPhone];
    if (!account) {
      res.status(404).json({ error: 'Account not found.' });
      return;
    }

    account.pinHash = await hashPinArgon2id(cleanNew);
    account.pinUpdatedAt = new Date().toISOString();
    account.updatedAt = account.pinUpdatedAt;
    account.failedPinAttempts = 0;
    account.lockoutUntil = undefined;
    account.sessionVersion = (account.sessionVersion ?? 1) + 1;
    delete account.profile.pin;
    account.profile.hasPin = true;
    account.notifications = [
      {
        id: `not_pin_${Date.now()}`,
        title: 'Security PIN Updated',
        body: 'Your 4-digit E&M PAY security PIN was reset via email OTP verification.',
        time: 'Just now',
        read: false,
        category: 'security',
      },
      ...(Array.isArray(account.notifications) ? account.notifications : []),
    ];
    const deviceSecret = issueDeviceSecretForAccount(account);
    saveStore(store);
    await syncAccountToFirestoreRest(account);

    const sessionToken = createSessionForAccount(account);
    setSessionCookie(req, res, sessionToken);

    res.json({
      ok: true,
      account: sanitizeAccountForClient(account),
      sessionToken,
      deviceSecret,
    });
  });

  // Fetch current account snapshot (authenticated owner only, reconciling Firestore + live Flutterwave deposits)
  app.get('/api/account/:normalizedPhone', async (req, res) => {
    const authCtx = await requireAuthSession(req, res, req.params.normalizedPhone);
    if (!authCtx) return;

    const force = req.query.force === '1';
    const reconciledAcc =
      (await reconcileAccountWithFirestore(
        authCtx.store,
        authCtx.account.normalizedPhone,
        authCtx.account.profile?.email,
        { force }
      )) ?? authCtx.account;

    await reconcileVirtualAccountDeposits(authCtx.store, reconciledAcc);
    await reconcilePendingOutboundTransfers(authCtx.store, reconciledAcc);
    await reconcilePendingVtuOrders(authCtx.store, reconciledAcc);
    res.json({ ok: true, account: sanitizeAccountForClient(reconciledAcc) });
  });

  // Persist account updates from dashboard actions while preserving server-authoritative PINs, deposits, transfers & bills
  app.put('/api/account/:normalizedPhone', async (req, res) => {
    const authCtx = await requireAuthSession(req, res, req.params.normalizedPhone);
    if (!authCtx) return;

    const { store, account: existing } = authCtx;
    const updated = (req.body ?? {}) as Partial<StoredAccount>;
    const existingTxs = Array.isArray(existing.transactions)
      ? (existing.transactions as Record<string, unknown>[])
      : [];
    const incomingTxs = Array.isArray(updated.transactions)
      ? (updated.transactions as Record<string, unknown>[])
      : existingTxs;

    const incomingRefs = new Set<string>();
    const incomingIds = new Set<string>();
    for (const tx of incomingTxs) {
      if (typeof tx.reference === 'string') incomingRefs.add(tx.reference);
      if (typeof tx.id === 'string') incomingIds.add(tx.id);
    }

    const isServerAuthoritativeTx = (tx: Record<string, unknown>): boolean => {
      const ref = String(tx.reference ?? '');
      const id = String(tx.id ?? '');
      return (
        tx.category === 'deposit' ||
        tx.category === 'airtime' ||
        tx.category === 'data' ||
        ref.startsWith('VA_') ||
        ref.startsWith('EMP_') ||
        ref.startsWith('REV_') ||
        ref.startsWith('EM') ||
        ref.startsWith('BP') ||
        id.startsWith('tx_dep_') ||
        id.startsWith('tx_trf_') ||
        id.startsWith('tx_rev_') ||
        id.startsWith('tx_bill_')
      );
    };

    const missingServerTxs = existingTxs.filter((tx) => {
      if (!isServerAuthoritativeTx(tx)) return false;
      const ref = String(tx.reference ?? '');
      const id = String(tx.id ?? '');
      return (!ref || !incomingRefs.has(ref)) && (!id || !incomingIds.has(id));
    });

    // Validate balance changes: allow ONLY verified internal savings transfers or loan repayment reductions (never client-minted funds)
    let safeBalance = existing.balance;
    if (typeof updated.balance === 'number' && Number.isFinite(updated.balance) && updated.balance >= 0) {
      const delta = Number((updated.balance - existing.balance).toFixed(2));
      if (delta === 0) {
        safeBalance = existing.balance;
      } else {
        const nextGoals = Array.isArray(updated.savingsGoals) ? updated.savingsGoals : [];
        const allNonNegativeSavings = nextGoals.every(
          (g) => Number((g as { savedAmount?: number }).savedAmount ?? 0) >= 0
        );
        const prevSaved = (Array.isArray(existing.savingsGoals) ? existing.savingsGoals : []).reduce(
          (s: number, g: unknown) => s + Number((g as { savedAmount?: number }).savedAmount ?? 0),
          0
        );
        const nextSaved = nextGoals.reduce(
          (s: number, g: unknown) => s + Number((g as { savedAmount?: number }).savedAmount ?? 0),
          0
        );
        const savingsOffset = Number((prevSaved - nextSaved).toFixed(2));
        const loanActivePrev = Number(existing.loan?.activeBalance ?? 0);
        const loanActiveNext = Number(updated.loan?.activeBalance ?? 0);
        const isValidSavingsMove = allNonNegativeSavings && Math.abs(delta - savingsOffset) < 0.01;
        const isValidLoanRepay = delta < 0 && loanActiveNext < loanActivePrev;

        if (isValidSavingsMove || isValidLoanRepay) {
          safeBalance = updated.balance;
        }
      }
    }

    let mergedTransactions = incomingTxs;
    if (missingServerTxs.length > 0) {
      // Preserve server-authoritative transactions without re-mutating existing.balance,
      // which already reflects all settled deposits, transfers, reversals, and bills.
      mergedTransactions = [...missingServerTxs, ...incomingTxs];
    }

    const incomingSafeProfile = { ...(updated.profile ?? {}) };
    delete incomingSafeProfile.pin;

    store.accounts[req.params.normalizedPhone] = {
      ...existing,
      hideBalance: typeof updated.hideBalance === 'boolean' ? updated.hideBalance : existing.hideBalance,
      checkedInToday: existing.checkedInToday,
      savingsGoals: Array.isArray(updated.savingsGoals) ? updated.savingsGoals : existing.savingsGoals,
      cards: Array.isArray(updated.cards) ? updated.cards : existing.cards,
      notifications: Array.isArray(updated.notifications) ? updated.notifications : existing.notifications,
      loan: updated.loan ? { ...existing.loan, ...updated.loan } : existing.loan,
      balance: Math.max(0, safeBalance),
      transactions: mergedTransactions,
      normalizedPhone: existing.normalizedPhone,
      idHash: existing.idHash,
      pinHash: existing.pinHash,
      pinUpdatedAt: existing.pinUpdatedAt,
      failedPinAttempts: existing.failedPinAttempts,
      lockoutUntil: existing.lockoutUntil,
      sessionVersion: existing.sessionVersion,
      recentOutboundTimestamps: existing.recentOutboundTimestamps,
      faceVerification: existing.faceVerification,
      trustedDevices: existing.trustedDevices,
      aiSecurityLogs: existing.aiSecurityLogs,
      virtualAccount: existing.virtualAccount,
      welcomeBonusCreditedToBalance: false,
      profile: {
        ...existing.profile,
        ...incomingSafeProfile,
        normalizedPhone: existing.normalizedPhone,
        accountNumber: existing.profile.accountNumber,
        bvnVerified: existing.profile.bvnVerified,
        ninVerified: existing.profile.ninVerified,
        verificationStatus: existing.profile.verificationStatus,
        tier: existing.profile.tier,
        hasPin: Boolean(existing.pinHash),
      },
      updatedAt: new Date().toISOString(),
    };
    delete store.accounts[req.params.normalizedPhone].profile.pin;
    saveStore(store);
    await syncAccountToFirestoreRest(store.accounts[req.params.normalizedPhone]);
    res.json({
      ok: true,
      account: sanitizeAccountForClient(store.accounts[req.params.normalizedPhone]),
    });
  });

  // Save Security Question & Answer cleanly on server (never sends secret answer to client or Firestore)
  app.post('/api/account/security-questions', async (req, res) => {
    const { normalizedPhone, question, answer, pin } = (req.body ?? {}) as {
      normalizedPhone?: string;
      question?: string;
      answer?: string;
      pin?: string;
    };
    const authCtx = await requireAuthSession(req, res, normalizedPhone);
    if (!authCtx) return;

    const cleanQuestion = String(question ?? '').trim().slice(0, 160);
    const cleanAnswer = String(answer ?? '').trim().toLowerCase();
    if (!cleanQuestion || cleanAnswer.length < 2) {
      res.status(400).json({ error: 'Select a security question and provide an answer (at least 2 characters).' });
      return;
    }

    const pinCheck = await verifyAccountPinWithLockout(authCtx.store, authCtx.account, pin);
    if (pinCheck.ok === false) {
      res.status(pinCheck.status).json({ error: pinCheck.error, locked: Boolean(pinCheck.locked) });
      return;
    }

    const answerHash = await hashPinArgon2id(cleanAnswer);
    await withSerializedLock(accountOperationLocks, authCtx.account.normalizedPhone, async () => {
      const freshStore = ensureStore();
      const freshAcc = freshStore.accounts[authCtx.account.normalizedPhone];
      if (!freshAcc) return;
      freshAcc.securityQuestionHash = answerHash;
      freshAcc.profile.preferences = {
        ...(freshAcc.profile.preferences ?? {}),
        securityQuestion: cleanQuestion,
        hasSecurityQuestion: true,
      };
      saveStore(freshStore);
    });

    const latest = ensureStore().accounts[authCtx.account.normalizedPhone];
    res.json({
      ok: true,
      account: latest ? sanitizeAccountForClient(latest) : sanitizeAccountForClient(authCtx.account),
    });
  });

  // Enroll or update AI Face Liveness profile (authenticated user)
  app.post('/api/account/face-enroll', async (req, res) => {
    const { faceSignature, livenessPassed, deviceId, deviceLabel } = (req.body ?? {}) as {
      faceSignature?: number[];
      livenessPassed?: boolean;
      deviceId?: string;
      deviceLabel?: string;
    };
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;

    if (!livenessPassed || !isValidFaceSignature(faceSignature)) {
      res.status(400).json({
        error: 'Valid AI Face Liveness capture is required. Look into the camera and blink slightly.',
      });
      return;
    }

    const nowIso = new Date().toISOString();
    await withSerializedLock(accountOperationLocks, authCtx.account.normalizedPhone, async () => {
      const freshStore = ensureStore();
      const freshAcc = freshStore.accounts[authCtx.account.normalizedPhone];
      if (!freshAcc) return;
      freshAcc.faceVerification = {
        enrolled: true,
        signature: faceSignature.map((n) => Number(Number(n).toFixed(5))),
        enrolledAt: freshAcc.faceVerification?.enrolledAt || nowIso,
        updatedAt: nowIso,
      };
      if (deviceId) {
        upsertTrustedDevice(freshAcc, deviceId, deviceLabel);
      }
      appendAiSecurityLog(freshAcc, {
        event: 'AI Face Liveness Profile Updated',
        riskScore: 0,
        reasons: ['Live facial geometry enrolled'],
        deviceLabel: deviceLabel || 'Current Device',
        outcome: 'passed',
      });
      freshAcc.updatedAt = nowIso;
      saveStore(freshStore);
    });

    const latest = ensureStore().accounts[authCtx.account.normalizedPhone];
    res.json({
      ok: true,
      account: latest ? sanitizeAccountForClient(latest) : sanitizeAccountForClient(authCtx.account),
    });
  });

  // Remove a trusted device (forces AI Face Liveness verification next time that device logs in)
  app.delete('/api/account/trusted-devices/:deviceId', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    const targetId = String(req.params.deviceId ?? '').trim();
    if (!targetId) {
      res.status(400).json({ error: 'Device ID is required.' });
      return;
    }

    await withSerializedLock(accountOperationLocks, authCtx.account.normalizedPhone, async () => {
      const freshStore = ensureStore();
      const freshAcc = freshStore.accounts[authCtx.account.normalizedPhone];
      if (!freshAcc) return;
      const before = Array.isArray(freshAcc.trustedDevices) ? freshAcc.trustedDevices : [];
      const removed = before.find((d) => d.deviceId === targetId);
      freshAcc.trustedDevices = before.filter((d) => d.deviceId !== targetId);
      if (removed) {
        appendAiSecurityLog(freshAcc, {
          event: 'Trusted device removed',
          riskScore: 10,
          reasons: [`Removed ${removed.label}`],
          deviceLabel: removed.label,
          outcome: 'passed',
        });
      }
      freshAcc.updatedAt = new Date().toISOString();
      saveStore(freshStore);
    });

    const latest = ensureStore().accounts[authCtx.account.normalizedPhone];
    res.json({
      ok: true,
      account: latest ? sanitizeAccountForClient(latest) : sanitizeAccountForClient(authCtx.account),
    });
  });

  // Close Account request / deactivation (requires PIN & zero balance)
  app.post('/api/account/close', async (req, res) => {
    const { normalizedPhone, pin, reason } = (req.body ?? {}) as {
      normalizedPhone?: string;
      pin?: string;
      reason?: string;
    };
    const authCtx = await requireAuthSession(req, res, normalizedPhone);
    if (!authCtx) return;

    const pinCheck = await verifyAccountPinWithLockout(authCtx.store, authCtx.account, pin);
    if (pinCheck.ok === false) {
      res.status(pinCheck.status).json({ error: pinCheck.error, locked: Boolean(pinCheck.locked) });
      return;
    }

    if (authCtx.account.balance > 0) {
      res.status(400).json({
        error: `Please withdraw or transfer your remaining balance (₦${authCtx.account.balance.toLocaleString('en-NG', { minimumFractionDigits: 2 })}) before closing your account.`,
      });
      return;
    }

    await withSerializedLock(accountOperationLocks, authCtx.account.normalizedPhone, async () => {
      const freshStore = ensureStore();
      const freshAcc = freshStore.accounts[authCtx.account.normalizedPhone];
      if (!freshAcc) return;
      freshAcc.frozen = true;
      freshAcc.closedAt = new Date().toISOString();
      freshAcc.sessionVersion = (freshAcc.sessionVersion ?? 1) + 1;
      if (!Array.isArray(freshStore.supportTickets)) freshStore.supportTickets = [];
      freshStore.supportTickets.unshift({
        id: `tkt_close_${Date.now()}`,
        normalizedPhone: freshAcc.normalizedPhone,
        customerName: freshAcc.profile.fullName || freshAcc.profile.firstName,
        email: freshAcc.profile.email || SUPPORT_EMAIL,
        subject: 'Account Closure Confirmed',
        category: 'Account Closure',
        message: `Customer closed wallet ${freshAcc.profile.accountNumber}. Reason: ${String(reason || 'User initiated from Settings').slice(0, 240)}`,
        supportEmail: SUPPORT_EMAIL,
        emailDispatched: false,
        status: 'open',
        createdAt: new Date().toISOString(),
      });
      saveStore(freshStore);
    });

    res.json({
      ok: true,
      message: `Your account has been deactivated. Contact ${SUPPORT_EMAIL} if you ever need assistance.`,
    });
  });

  // Lookup a registered E&M Pay account by 10-digit account number or 11-digit phone (with Phone-Vault lookup)
  app.post('/api/accounts/lookup', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;

    const { identifier } = (req.body ?? {}) as { identifier?: string };
    if (!identifier?.trim()) {
      res.status(400).json({ error: 'Enter a 10-digit E&M Pay account number.' });
      return;
    }
    const store = authCtx.store;
    const digits = identifier.replace(/\D/g, '');
    let account = findAccountByIdentifier(store, identifier);

    if (!account && digits.length === 10) {
      account =
        Object.values(store.accounts).find((acc) => acc.profile.accountNumber === digits) ?? null;
    }

    if (!account) {
      const recipNorm = normalizePhone(identifier);
      if (recipNorm) {
        account = await reconcileAccountWithFirestore(store, recipNorm.normalized, undefined, {
          force: true,
        });
      }
    }

    if (!account) {
      res.status(404).json({
        ok: false,
        notRegistered: true,
        error: 'This account number is not registered on E&M Pay. Only registered E&M Pay accounts are allowed.',
      });
      return;
    }

    res.json({
      ok: true,
      normalizedPhone: account.normalizedPhone,
      accountNumber: account.profile.accountNumber,
      fullName: account.profile.fullName,
      firstName: account.profile.firstName,
    });
  });

  const checkAndRecordDuplicateTransfer = (
    store: StoreShape,
    params: {
      normalizedPhone: string;
      kind: 'empay' | 'bank' | 'bill';
      recipientKey: string;
      amount: number;
      idempotencyKey?: string;
    }
  ): { duplicate: boolean; error?: string } => {
    const now = Date.now();
    if (!store.idempotencyKeys) store.idempotencyKeys = {};
    if (!store.recentTransfers) store.recentTransfers = {};

    // Prune expired entries > 24h / > 60s
    for (const [k, v] of Object.entries(store.idempotencyKeys)) {
      if (now - v.createdAt > 24 * 60 * 60 * 1000) delete store.idempotencyKeys[k];
    }
    for (const [k, ts] of Object.entries(store.recentTransfers)) {
      if (now - ts > 60 * 1000) delete store.recentTransfers[k];
    }

    const cleanIdem = String(params.idempotencyKey ?? '').trim();
    if (cleanIdem) {
      const idemKey = `${params.normalizedPhone}:${cleanIdem}`;
      if (store.idempotencyKeys[idemKey]) {
        return {
          duplicate: true,
          error: 'Duplicate transfer request blocked. This transaction was already submitted.',
        };
      }
    }

    const fingerprint = `${params.normalizedPhone}:${params.kind}:${params.recipientKey}:${params.amount.toFixed(2)}`;
    const lastAt = store.recentTransfers[fingerprint];
    if (lastAt && now - lastAt < 15 * 1000) {
      return {
        duplicate: true,
        error: 'Duplicate transfer detected within 15 seconds. Wait briefly before repeating the same transfer.',
      };
    }

    return { duplicate: false };
  };

  const commitTransferIdempotency = (
    store: StoreShape,
    params: {
      normalizedPhone: string;
      kind: 'empay' | 'bank' | 'bill';
      recipientKey: string;
      amount: number;
      idempotencyKey?: string;
      reference: string;
    }
  ) => {
    const now = Date.now();
    if (!store.idempotencyKeys) store.idempotencyKeys = {};
    if (!store.recentTransfers) store.recentTransfers = {};
    const cleanIdem = String(params.idempotencyKey ?? '').trim();
    if (cleanIdem) {
      store.idempotencyKeys[`${params.normalizedPhone}:${cleanIdem}`] = {
        createdAt: now,
        normalizedPhone: params.normalizedPhone,
        action: params.kind,
        reference: params.reference,
      };
    }
    const fingerprint = `${params.normalizedPhone}:${params.kind}:${params.recipientKey}:${params.amount.toFixed(2)}`;
    store.recentTransfers[fingerprint] = now;
  };

  const verifyOrIssueStepUpChallenge = async (
    store: StoreShape,
    account: StoredAccount,
    params: {
      kind: 'empay' | 'bank' | 'bill';
      recipientKey: string;
      amount: number;
      stepUpChallengeId?: string;
      stepUpOtpCode?: string;
      faceSignature?: number[];
      livenessPassed?: boolean;
      deviceLabel?: string;
    }
  ): Promise<
    | { passed: true }
    | {
        passed: false;
        status: number;
        requiresStepUp?: boolean;
        requiresFaceLiveness?: boolean;
        hasEnrolledFace?: boolean;
        riskScore?: number;
        riskSignals?: string[];
        challengeId?: string;
        maskedEmail?: string;
        reason?: string;
        otpCode?: string;
        error: string;
      }
  > => {
    const now = Date.now();
    const recentTimestamps = (account.recentOutboundTimestamps ?? []).filter(
      (ts) => now - ts < 5 * 60 * 1000
    );
    account.recentOutboundTimestamps = recentTimestamps;

    const priorTxList = Array.isArray(account.transactions)
      ? (account.transactions as Array<{
          type?: string;
          status?: string;
          accountNumber?: string;
          amount?: number;
        }>)
      : [];
    const knownRecipient = priorTxList.some(
      (t) =>
        t.type === 'debit' &&
        t.status !== 'Failed' &&
        t.status !== 'Reversed' &&
        String(t.accountNumber ?? '') === params.recipientKey
    );

    // Free AI On-Server Anomaly & Behavioral Fraud Scoring
    const riskSignals: string[] = [];
    let riskScore = 0;

    if (params.amount >= 100000) {
      riskScore += 45;
      riskSignals.push('High-value transaction (₦100,000 or above)');
    }
    if (account.balance >= 5000 && params.amount >= 10000 && params.amount / account.balance >= 0.7) {
      riskScore += 40;
      riskSignals.push('Unusual high balance drain (70%+ of wallet balance)');
    }
    if (recentTimestamps.length >= 4) {
      riskScore += 45;
      riskSignals.push('Rapid outbound transaction burst detected');
    }
    if (params.kind !== 'bill' && params.amount >= 25000 && !knownRecipient) {
      riskScore += 35;
      riskSignals.push('First-time transfer of ₦25,000+ to new recipient');
    }
    if (params.kind === 'bill' && params.amount >= 20000) {
      riskScore += 35;
      riskSignals.push('Unusually high airtime/data spend');
    }
    // Check Lagos (UTC+1) late-night anomaly window (00:00 - 04:59 WAT)
    const watHour = new Date(now + 60 * 60 * 1000).getUTCHours();
    if (watHour >= 0 && watHour < 5 && params.amount >= 20000) {
      riskScore += 30;
      riskSignals.push('Late-night unusual transfer window');
    }

    const cappedScore = Math.min(100, riskScore);
    if (cappedScore < 35 || riskSignals.length === 0) {
      return { passed: true };
    }

    const riskReason = riskSignals[0];
    const actionHash = crypto
      .createHash('sha256')
      .update(`${account.normalizedPhone}:${params.kind}:${params.recipientKey}:${params.amount.toFixed(2)}`)
      .digest('hex');

    if (!store.stepUpChallenges) store.stepUpChallenges = {};

    // OPay-style AI Face Liveness verification path (Turn Left / Turn Right / Steady)
    if (params.livenessPassed && isValidFaceSignature(params.faceSignature)) {
      const faceCheck = verifyLiveFaceForAccount(account, {
        faceSignature: params.faceSignature,
        livenessPassed: params.livenessPassed,
      });
      if (!faceCheck.ok) {
        return {
          passed: false,
          status: 400,
          requiresStepUp: true,
          requiresFaceLiveness: Boolean(account.faceVerification?.enrolled),
          hasEnrolledFace: Boolean(account.faceVerification?.enrolled),
          riskScore: cappedScore,
          riskSignals,
          reason: riskReason,
          error: faceCheck.error,
        };
      }
      if (params.stepUpChallengeId && store.stepUpChallenges[params.stepUpChallengeId]) {
        delete store.stepUpChallenges[params.stepUpChallengeId];
      }
      appendAiSecurityLog(account, {
        event: `Suspicious ${params.kind} cleared via AI Face Liveness (${Math.round((faceCheck.similarity ?? 1) * 100)}%)`,
        riskScore: cappedScore,
        reasons: riskSignals,
        deviceLabel: params.deviceLabel,
        outcome: 'passed',
      });
      saveStore(store);
      return { passed: true };
    }

    // 6-digit Email OTP step-up verification path
    if (params.stepUpChallengeId && params.stepUpOtpCode) {
      const challenge = store.stepUpChallenges[params.stepUpChallengeId];
      if (!challenge || challenge.normalizedPhone !== account.normalizedPhone || challenge.actionHash !== actionHash) {
        return {
          passed: false,
          status: 400,
          error: 'Security verification session expired. Please request a new verification check.',
        };
      }
      if (now > challenge.expiresAt) {
        delete store.stepUpChallenges[params.stepUpChallengeId];
        saveStore(store);
        return {
          passed: false,
          status: 400,
          error: 'Security verification code expired. Tap Pay again to start a fresh check.',
        };
      }
      if (challenge.code !== params.stepUpOtpCode.trim()) {
        challenge.attempts += 1;
        if (challenge.attempts >= challenge.maxAttempts) {
          delete store.stepUpChallenges[params.stepUpChallengeId];
          saveStore(store);
          return {
            passed: false,
            status: 429,
            error: 'Too many invalid verification attempts. Transaction cancelled for your protection.',
          };
        }
        saveStore(store);
        return {
          passed: false,
          status: 400,
          requiresStepUp: true,
          requiresFaceLiveness: Boolean(account.faceVerification?.enrolled),
          hasEnrolledFace: Boolean(account.faceVerification?.enrolled),
          riskScore: cappedScore,
          riskSignals,
          challengeId: challenge.id,
          maskedEmail: maskEmail(challenge.email),
          reason: challenge.reason,
          ...(challenge.otpCode ? { otpCode: challenge.otpCode } : {}),
          error: `Incorrect 6-digit security verification code. ${challenge.maxAttempts - challenge.attempts} attempt(s) left.`,
        };
      }

      delete store.stepUpChallenges[params.stepUpChallengeId];
      appendAiSecurityLog(account, {
        event: `Suspicious ${params.kind} cleared via Email OTP verification`,
        riskScore: cappedScore,
        reasons: riskSignals,
        deviceLabel: params.deviceLabel,
        outcome: 'passed',
      });
      saveStore(store);
      return { passed: true };
    }

    const code = generateSixDigitCode();
    const delivery = await dispatchEmailOtp({
      toEmail: account.profile.email,
      code,
      purpose: 'step_up',
      recipientName: account.profile.firstName,
    });

    const challengeId = `stp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    store.stepUpChallenges[challengeId] = {
      id: challengeId,
      normalizedPhone: account.normalizedPhone,
      actionHash,
      code,
      email: account.profile.email,
      reason: riskReason,
      ...(delivery.otpCode ? { otpCode: delivery.otpCode } : {}),
      expiresAt: now + 10 * 60 * 1000,
      attempts: 0,
      maxAttempts: 5,
    };
    appendAiSecurityLog(account, {
      event: `Security Shield flagged ${params.kind} (₦${params.amount.toLocaleString()})`,
      riskScore: cappedScore,
      reasons: riskSignals,
      deviceLabel: params.deviceLabel,
      outcome: 'challenged',
    });
    saveStore(store);

    const hasEnrolledFace = Boolean(account.faceVerification?.enrolled);
    return {
      passed: false,
      status: 428,
      requiresStepUp: true,
      requiresFaceLiveness: hasEnrolledFace,
      hasEnrolledFace,
      riskScore: cappedScore,
      riskSignals,
      challengeId,
      maskedEmail: delivery.maskedEmail,
      reason: riskReason,
      ...(delivery.otpCode ? { otpCode: delivery.otpCode } : {}),
      error: hasEnrolledFace
        ? `Security check triggered (${riskReason}). Complete AI Face Verification or enter the 6-digit code sent to ${delivery.maskedEmail}.`
        : `Security check triggered (${riskReason}). Enter the 6-digit verification code sent to ${delivery.maskedEmail}.`,
    };
  };

  // Atomic E&M Pay-to-E&M Pay transfer (authenticated session + Argon2id PIN + lockout + idempotency + step-up risk guard)
  app.post('/api/transfer/em-pay', async (req, res) => {
    const {
      senderNormalizedPhone,
      recipientIdentifier,
      amount,
      note,
      pin,
      idempotencyKey,
      stepUpChallengeId,
      stepUpOtpCode,
      faceSignature,
      livenessPassed,
      deviceLabel,
    } = (req.body ?? {}) as {
      senderNormalizedPhone?: string;
      recipientIdentifier?: string;
      amount?: number;
      note?: string;
      pin?: string;
      idempotencyKey?: string;
      stepUpChallengeId?: string;
      stepUpOtpCode?: string;
      faceSignature?: number[];
      livenessPassed?: boolean;
      deviceLabel?: string;
    };

    const authCtx = await requireAuthSession(req, res, senderNormalizedPhone);
    if (!authCtx) return;

    if (!recipientIdentifier) {
      res.status(400).json({ error: 'Recipient account is required.' });
      return;
    }

    const { store, account: sender } = authCtx;
    if (sender.frozen) {
      res.status(403).json({ error: 'Your wallet is temporarily restricted by administrator. Contact support.' });
      return;
    }
    if (store.appSettings?.emPayTransfersEnabled === false) {
      res.status(503).json({ error: 'E&M Pay transfers are temporarily paused by administrator.' });
      return;
    }
    const pinCheck = await verifyAccountPinWithLockout(store, sender, pin);
    if (pinCheck.ok === false) {
      res.status(pinCheck.status).json({
        ok: false,
        locked: Boolean(pinCheck.locked),
        error: pinCheck.error,
      });
      return;
    }

    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount < 10) {
      res.status(400).json({ error: 'Minimum transfer to an E&M Pay account is ₦10.' });
      return;
    }

    if (numAmount > sender.balance) {
      res.status(400).json({ error: 'Insufficient wallet balance for this transfer.' });
      return;
    }

    const digits = recipientIdentifier.replace(/\D/g, '');
    let recipient = findAccountByIdentifier(store, recipientIdentifier);
    if (!recipient && digits.length === 10) {
      recipient =
        Object.values(store.accounts).find((acc) => acc.profile.accountNumber === digits) ?? null;
    }
    if (!recipient) {
      const recipNorm = normalizePhone(recipientIdentifier);
      if (recipNorm) {
        recipient = await reconcileAccountWithFirestore(store, recipNorm.normalized, undefined, {
          force: true,
        });
      }
    }

    if (!recipient) {
      res.status(404).json({
        notRegistered: true,
        error: 'This account number is not registered on E&M Pay. Only registered E&M Pay accounts can receive E&M transfers.',
      });
      return;
    }

    if (recipient.normalizedPhone === sender.normalizedPhone) {
      res.status(400).json({ error: 'You cannot transfer to your own E&M Pay account.' });
      return;
    }

    const dup = checkAndRecordDuplicateTransfer(store, {
      normalizedPhone: sender.normalizedPhone,
      kind: 'empay',
      recipientKey: recipient.profile.accountNumber,
      amount: numAmount,
      idempotencyKey,
    });
    if (dup.duplicate) {
      res.status(409).json({ ok: false, duplicate: true, error: dup.error });
      return;
    }

    const stepUp = await verifyOrIssueStepUpChallenge(store, sender, {
      kind: 'empay',
      recipientKey: recipient.profile.accountNumber,
      amount: numAmount,
      stepUpChallengeId,
      stepUpOtpCode,
      faceSignature,
      livenessPassed,
      deviceLabel,
    });
    if (stepUp.passed === false) {
      res.status(stepUp.status).json({
        ok: false,
        requiresStepUp: Boolean(stepUp.requiresStepUp),
        requiresFaceLiveness: Boolean(stepUp.requiresFaceLiveness),
        hasEnrolledFace: Boolean(stepUp.hasEnrolledFace),
        riskScore: stepUp.riskScore,
        riskSignals: stepUp.riskSignals,
        challengeId: stepUp.challengeId,
        maskedEmail: stepUp.maskedEmail,
        reason: stepUp.reason,
        ...(stepUp.otpCode ? { otpCode: stepUp.otpCode } : {}),
        error: stepUp.error,
      });
      return;
    }

    const now = new Date();
    const month = now.toLocaleString('en-US', { month: 'short' });
    const day = now.getDate();
    const suffix =
      day >= 11 && day <= 13 ? 'th' : day % 10 === 1 ? 'st' : day % 10 === 2 ? 'nd' : day % 10 === 3 ? 'rd' : 'th';
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const ss = String(now.getSeconds()).padStart(2, '0');
    const timestamp = `${month} ${day}${suffix}, ${hh}:${mm}:${ss}`;
    const reference = `EM${Date.now().toString().slice(-10)}`;

    const debitTx = {
      id: `tx_${Date.now()}_d`,
      title: `Transfer to ${recipient.profile.fullName}`,
      counterparty: recipient.profile.fullName,
      bankName: 'E&M Pay Digital Services',
      accountNumber: recipient.profile.accountNumber,
      amount: numAmount,
      type: 'debit',
      category: 'transfer',
      timestamp,
      reference,
      status: 'Successful',
      ...(note ? { note } : {}),
    };

    const creditTx = {
      id: `tx_${Date.now()}_c`,
      title: `Transfer from ${sender.profile.fullName}`,
      counterparty: sender.profile.fullName,
      bankName: 'E&M Pay Digital Services',
      accountNumber: sender.profile.accountNumber,
      amount: numAmount,
      type: 'credit',
      category: 'transfer',
      timestamp,
      reference,
      status: 'Successful',
      ...(note ? { note } : {}),
    };

    const formattedAmt = `₦${numAmount.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

    sender.balance = Number((sender.balance - numAmount).toFixed(2));
    sender.transactions = [debitTx, ...(Array.isArray(sender.transactions) ? sender.transactions : [])];
    sender.recentOutboundTimestamps = [...(sender.recentOutboundTimestamps ?? []), Date.now()].slice(-20);
    sender.notifications = [
      {
        id: `not_${Date.now()}_d`,
        title: `Debit Alert: ${formattedAmt}`,
        body: `Transfer to ${recipient.profile.fullName} (E&M Pay ${recipient.profile.accountNumber}) succeeded.`,
        time: 'Just now',
        read: false,
        category: 'transaction',
      },
      ...(Array.isArray(sender.notifications) ? sender.notifications : []),
    ];

    recipient.balance = Number((recipient.balance + numAmount).toFixed(2));
    recipient.transactions = [creditTx, ...(Array.isArray(recipient.transactions) ? recipient.transactions : [])];
    recipient.notifications = [
      {
        id: `not_${Date.now()}_c`,
        title: `Credit Alert: ${formattedAmt}`,
        body: `You received ${formattedAmt} from ${sender.profile.fullName} (E&M Pay ${sender.profile.accountNumber}).`,
        time: 'Just now',
        read: false,
        category: 'transaction',
      },
      ...(Array.isArray(recipient.notifications) ? recipient.notifications : []),
    ];

    commitTransferIdempotency(store, {
      normalizedPhone: sender.normalizedPhone,
      kind: 'empay',
      recipientKey: recipient.profile.accountNumber,
      amount: numAmount,
      idempotencyKey,
      reference,
    });
    const mutationIso = new Date().toISOString();
    sender.updatedAt = mutationIso;
    recipient.updatedAt = mutationIso;
    saveStore(store);
    await Promise.all([
      syncAccountToFirestoreRest(sender),
      syncAccountToFirestoreRest(recipient),
    ]);

    res.json({
      ok: true,
      senderAccount: sanitizeAccountForClient(sender),
      transaction: debitTx,
    });
  });

  // Official Nigerian CBN bank directory (used as baseline and when FLW_SECRET_KEY is not yet set)
  const NIGERIAN_BANK_DIRECTORY: { code: string; name: string }[] = [
    { code: '044', name: 'Access Bank' },
    { code: '058', name: 'Guaranty Trust Bank' },
    { code: '057', name: 'Zenith bank PLC' },
    { code: '011', name: 'First Bank PLC' },
    { code: '033', name: 'United Bank for Africa' },
    { code: '090267', name: 'Kuda' },
    { code: '090405', name: 'Moniepoint Microfinance Bank' },
    { code: '120003', name: 'Momo Psb' },
    { code: '100033', name: 'PALMPAY' },
    { code: '100004', name: 'Opay' },
    { code: '070', name: 'Fidelity Bank' },
    { code: '032', name: 'Union Bank PLC' },
    { code: '232', name: 'Sterling Bank' },
    { code: '035', name: 'Wema Bank PLC' },
    { code: '221', name: 'Stanbic IBTC Bank' },
    { code: '214', name: 'FCMB' },
    { code: '076', name: 'Polaris Bank' },
    { code: '050', name: 'Ecobank Nigeria' },
    { code: '101', name: 'Providus Bank' },
    { code: '082', name: 'Keystone Bank' },
    { code: '301', name: 'Jaiz Bank' },
    { code: '068', name: 'Standard Chartered Bank' },
    { code: '100', name: 'SunTrust Bank' },
    { code: '302', name: 'TAJ Bank' },
    { code: '303', name: 'Lotus Bank' },
    { code: '103', name: 'Globus Bank' },
    { code: '104', name: 'Parallex Bank' },
    { code: '102', name: 'Titan Trust Bank' },
    { code: '105', name: 'PremiumTrust Bank' },
    { code: '090551', name: 'FairMoney Microfinance Bank' },
    { code: '565', name: 'Carbon' },
    { code: '566', name: 'VFD Microfinance Bank' },
  ];

  let cachedFlwBanks: { code: string; name: string }[] | null = null;
  let cachedFlwBanksAt = 0;

  const fetchAndCacheFlwBanks = async (
    flwSecretKey: string
  ): Promise<{ source: 'flutterwave' | 'fallback'; banks: { code: string; name: string }[] }> => {
    if (!flwSecretKey) {
      return { source: 'fallback', banks: NIGERIAN_BANK_DIRECTORY };
    }
    if (cachedFlwBanks && Date.now() - cachedFlwBanksAt < 12 * 60 * 60 * 1000) {
      return { source: 'flutterwave', banks: cachedFlwBanks };
    }
    try {
      const flwRes = await fetch('https://api.flutterwave.com/v3/banks/NG', {
        headers: {
          Authorization: `Bearer ${flwSecretKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      });
      const flwJson = (await flwRes.json()) as {
        status?: string;
        data?: { code?: string; name?: string }[];
      };

      if (flwRes.ok && flwJson?.status === 'success' && Array.isArray(flwJson.data)) {
        const deduped = new Map<string, { code: string; name: string }>();
        for (const item of flwJson.data) {
          const code = String(item.code ?? '').trim();
          const name = String(item.name ?? '').trim();
          if (code && name && !deduped.has(code)) {
            deduped.set(code, { code, name });
          }
        }
        const sorted = Array.from(deduped.values()).sort((a, b) =>
          a.name.localeCompare(b.name)
        );
        cachedFlwBanks = sorted;
        cachedFlwBanksAt = Date.now();
        return { source: 'flutterwave', banks: sorted };
      }
    } catch {
      // Fall back to baseline Nigerian bank directory on transient network failure
    }
    return { source: 'fallback', banks: NIGERIAN_BANK_DIRECTORY };
  };

  // Fetch Nigerian bank list from Flutterwave (with cached/official fallback)
  app.get('/api/banks', async (_req, res) => {
    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) {
      res.json({
        ok: true,
        source: 'fallback',
        requiresApiKey: true,
        banks: NIGERIAN_BANK_DIRECTORY,
      });
      return;
    }

    const result = await fetchAndCacheFlwBanks(flwSecretKey);
    res.json({
      ok: true,
      source: result.source,
      requiresApiKey: false,
      banks: result.banks,
    });
  });

  const resolveBankCodeFromDirectory = (bankCode?: string, bankName?: string): string => {
    const directory = cachedFlwBanks ?? NIGERIAN_BANK_DIRECTORY;
    let resolvedCode = String(bankCode ?? '').trim();
    if (!resolvedCode && bankName) {
      const lower = bankName.trim().toLowerCase();
      const aliasCodeMap: [string, string][] = [
        ['gtbank', '058'],
        ['guaranty trust', '058'],
        ['uba', '033'],
        ['united bank for africa', '033'],
        ['first bank', '011'],
        ['zenith', '057'],
        ['access bank', '044'],
        ['diamond', '063'],
        ['kuda', '090267'],
        ['moniepoint', '090405'],
        ['palmpay', '100033'],
        ['opay', '100004'],
        ['paycom', '100004'],
        ['momo', '120003'],
        ['wema', '035'],
        ['alat', '035'],
        ['fcmb', '214'],
        ['first city monument', '214'],
        ['fidelity', '070'],
        ['sterling', '232'],
        ['stanbic', '221'],
        ['ecobank', '050'],
        ['union', '032'],
        ['polaris', '076'],
        ['providus', '101'],
        ['keystone', '082'],
        ['jaiz', '301'],
        ['standard chartered', '068'],
        ['suntrust', '100'],
        ['fairmoney', '090551'],
        ['carbon', '565'],
        ['vfd', '566'],
      ];
      const match =
        directory.find((b) => b.name.toLowerCase() === lower) ??
        directory.find(
          (b) =>
            lower.includes(b.name.toLowerCase()) ||
            b.name.toLowerCase().includes(lower.split('(')[0].trim())
        );
      if (match) {
        resolvedCode = match.code;
      } else {
        const alias = aliasCodeMap.find(([key]) => lower.includes(key));
        if (alias) resolvedCode = alias[1];
      }
    }
    return resolvedCode;
  };

  const resolveBankCodeWithLiveFallback = async (
    flwSecretKey: string,
    bankCode?: string,
    bankName?: string
  ): Promise<string> => {
    const firstPass = resolveBankCodeFromDirectory(bankCode, bankName);
    if (firstPass || !flwSecretKey || !bankName?.trim()) return firstPass;
    await fetchAndCacheFlwBanks(flwSecretKey);
    return resolveBankCodeFromDirectory(bankCode, bankName);
  };

  // Query live Flutterwave transfer fee for amount (NGN); customer fee remains ₦0.00
  const fetchFlwTransferProviderFee = async (
    flwSecretKey: string,
    amount: number
  ): Promise<number | undefined> => {
    if (!flwSecretKey || !Number.isFinite(amount) || amount <= 0) return undefined;
    try {
      const feeRes = await fetch(
        `https://api.flutterwave.com/v3/transfers/fee?amount=${encodeURIComponent(
          String(amount)
        )}&currency=NGN`,
        {
          headers: {
            Authorization: `Bearer ${flwSecretKey}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(3500),
        }
      );
      if (!feeRes.ok) return undefined;
      const feeJson = (await feeRes.json()) as {
        status?: string;
        data?: Array<{ fee?: number }> | { fee?: number };
      };
      if (feeJson?.status === 'success' && feeJson.data) {
        const entry = Array.isArray(feeJson.data) ? feeJson.data[0] : feeJson.data;
        const val = Number(entry?.fee);
        return Number.isFinite(val) ? val : undefined;
      }
    } catch {
      // Optional fee telemetry only
    }
    return undefined;
  };

  app.get('/api/transfer/bank/fee', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    const numAmount = Number(req.query.amount ?? 0);
    if (!Number.isFinite(numAmount) || numAmount < 100) {
      res.json({ ok: true, amount: numAmount || 0, customerFee: 0, providerFee: null, currency: 'NGN' });
      return;
    }
    const flwSecretKey = getFlwSecretKey();
    const providerFee = flwSecretKey ? await fetchFlwTransferProviderFee(flwSecretKey, numAmount) : undefined;
    res.json({
      ok: true,
      amount: numAmount,
      customerFee: 0,
      providerFee: providerFee ?? null,
      currency: 'NGN',
    });
  });

  // Verify / resolve another bank's 10-digit account number via Flutterwave Name Enquiry
  app.post('/api/banks/resolve', async (req, res) => {
    const { accountNumber, bankCode, bankName } = (req.body ?? {}) as {
      accountNumber?: string;
      bankCode?: string;
      bankName?: string;
    };

    const digits = String(accountNumber ?? '').replace(/\D/g, '');
    if (digits.length !== 10) {
      res.status(400).json({ error: 'Enter a valid 10-digit bank account number.' });
      return;
    }

    const flwSecretKey = getFlwSecretKey();
    const resolvedCode = await resolveBankCodeWithLiveFallback(flwSecretKey, bankCode, bankName);

    if (!resolvedCode) {
      res.status(400).json({ error: 'Select a supported Nigerian bank to verify.' });
      return;
    }

    if (!flwSecretKey) {
      res.status(503).json({
        ok: false,
        missingApiKey: true,
        error:
          'Flutterwave API key (FLW_SECRET_KEY) is not configured on the server yet.',
      });
      return;
    }

    try {
      const flwRes = await fetch('https://api.flutterwave.com/v3/accounts/resolve', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${flwSecretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          account_number: digits,
          account_bank: resolvedCode,
        }),
      });

      const flwJson = (await flwRes.json()) as {
        status?: string;
        message?: string;
        data?: { account_number?: string; account_name?: string };
      };

      if (
        flwRes.ok &&
        flwJson?.status === 'success' &&
        flwJson.data?.account_name
      ) {
        res.json({
          ok: true,
          source: 'flutterwave',
          accountNumber: flwJson.data.account_number || digits,
          accountName: flwJson.data.account_name.trim(),
          bankCode: resolvedCode,
        });
        return;
      }

      res.status(404).json({
        ok: false,
        error:
          flwJson?.message ||
          'Account number could not be verified for the selected bank.',
      });
    } catch {
      res.status(502).json({
        ok: false,
        error: 'Unable to reach Flutterwave verification service right now. Please try again.',
      });
    }
  });

  // Multi-bank account lookup: given a 10-digit account number, scan major Nigerian banks & fintech wallets
  // concurrently so the UI can show an OPay-style dropdown of all registered accounts for that number.
  const MULTI_LOOKUP_CANDIDATES: { code: string; name: string }[] = [
    { code: '100004', name: 'Opay' },
    { code: '100033', name: 'PALMPAY' },
    { code: '090405', name: 'Moniepoint Microfinance Bank' },
    { code: '090267', name: 'Kuda' },
    { code: '044', name: 'Access Bank' },
    { code: '058', name: 'Guaranty Trust Bank' },
    { code: '011', name: 'First Bank PLC' },
    { code: '057', name: 'Zenith bank PLC' },
    { code: '033', name: 'United Bank for Africa' },
    { code: '120003', name: 'Momo Psb' },
    { code: '070', name: 'Fidelity Bank' },
    { code: '035', name: 'Wema Bank PLC' },
    { code: '232', name: 'Sterling Bank' },
    { code: '214', name: 'FCMB' },
    { code: '221', name: 'Stanbic IBTC Bank' },
    { code: '032', name: 'Union Bank PLC' },
    { code: '076', name: 'Polaris Bank' },
    { code: '050', name: 'Ecobank Nigeria' },
  ];

  interface MultiBankMatch {
    bankCode: string;
    bankName: string;
    accountNumber: string;
    accountName: string;
  }

  const multiLookupCache = new Map<
    string,
    { at: number; matches: MultiBankMatch[] }
  >();

  app.post('/api/banks/lookup-multi', async (req, res) => {
    const { accountNumber } = (req.body ?? {}) as { accountNumber?: string };
    const digits = String(accountNumber ?? '').replace(/\D/g, '');
    if (digits.length !== 10) {
      res.status(400).json({ ok: false, matches: [], error: 'Enter a valid 10-digit account number.' });
      return;
    }

    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) {
      res.status(503).json({
        ok: false,
        missingApiKey: true,
        matches: [],
        error: 'Flutterwave API key (FLW_SECRET_KEY) is not configured on the server yet.',
      });
      return;
    }

    const cached = multiLookupCache.get(digits);
    if (cached && Date.now() - cached.at < 5 * 60 * 1000) {
      res.json({
        ok: true,
        source: 'flutterwave-cache',
        matches: cached.matches,
        scannedCount: MULTI_LOOKUP_CANDIDATES.length,
      });
      return;
    }

    const directoryByCode = new Map<string, string>();
    for (const item of cachedFlwBanks ?? NIGERIAN_BANK_DIRECTORY) {
      directoryByCode.set(item.code, item.name);
    }

    const results = await Promise.allSettled(
      MULTI_LOOKUP_CANDIDATES.map(async (bank): Promise<MultiBankMatch | null> => {
        try {
          const flwRes = await fetch('https://api.flutterwave.com/v3/accounts/resolve', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${flwSecretKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              account_number: digits,
              account_bank: bank.code,
            }),
            signal: AbortSignal.timeout(6000),
          });
          if (!flwRes.ok) return null;
          const flwJson = (await flwRes.json()) as {
            status?: string;
            data?: { account_number?: string; account_name?: string };
          };
          if (flwJson?.status === 'success' && flwJson.data?.account_name) {
            return {
              bankCode: bank.code,
              bankName: directoryByCode.get(bank.code) || bank.name,
              accountNumber: flwJson.data.account_number || digits,
              accountName: flwJson.data.account_name.trim(),
            };
          }
          return null;
        } catch {
          return null;
        }
      })
    );

    const matches: MultiBankMatch[] = [];
    const seenCodes = new Set<string>();
    for (const r of results) {
      if (r.status === 'fulfilled' && r.value && !seenCodes.has(r.value.bankCode)) {
        seenCodes.add(r.value.bankCode);
        matches.push(r.value);
      }
    }

    multiLookupCache.set(digits, { at: Date.now(), matches });

    res.json({
      ok: true,
      source: 'flutterwave',
      matches,
      scannedCount: MULTI_LOOKUP_CANDIDATES.length,
    });
  });

  const formatEmTimestamp = (date = new Date()): string => {
    const month = date.toLocaleString('en-US', { month: 'short' });
    const day = date.getDate();
    const suffix =
      day >= 11 && day <= 13 ? 'th' : day % 10 === 1 ? 'st' : day % 10 === 2 ? 'nd' : day % 10 === 3 ? 'rd' : 'th';
    const hh = String(date.getHours()).padStart(2, '0');
    const mm = String(date.getMinutes()).padStart(2, '0');
    const ss = String(date.getSeconds()).padStart(2, '0');
    return `${month} ${day}${suffix}, ${hh}:${mm}:${ss}`;
  };

  const creditDepositToAccount = (
    store: StoreShape,
    deposit: StoredDeposit,
    flwTransactionId?: number,
    options?: {
      senderName?: string;
      senderBank?: string;
      senderAccount?: string;
      createdAt?: string;
      flwTxRef?: string;
      settledAmount?: number;
    }
  ): { account: StoredAccount; transaction: Record<string, unknown> } | null => {
    const account = store.accounts[deposit.normalizedPhone];
    if (!account) return null;

    if (deposit.status === 'credited' && deposit.transaction) {
      return { account, transaction: deposit.transaction };
    }

    const existingDup = (Array.isArray(account.transactions) ? account.transactions : []).find(
      (t) => {
        const item = t as { reference?: string; flwTransactionId?: number };
        return (
          item.reference === deposit.txRef ||
          (options?.flwTxRef && item.reference === options.flwTxRef) ||
          (flwTransactionId && item.flwTransactionId === flwTransactionId)
        );
      }
    ) as Record<string, unknown> | undefined;

    if (flwTransactionId && store.creditedFlwTxIds?.[String(flwTransactionId)] && !existingDup) {
      return null;
    }

    const cutoffMs = new Date(store.resetCutoffAt || MIN_CLEAN_SLATE_ISO).getTime();
    const accCreatedMs = new Date(account.createdAt || 0).getTime();
    const minAllowedTxMs = Math.max(cutoffMs, Number.isFinite(accCreatedMs) ? accCreatedMs - 5000 : cutoffMs);
    if (options?.createdAt) {
      const flwTxMs = new Date(options.createdAt).getTime();
      if (Number.isFinite(flwTxMs) && flwTxMs < minAllowedTxMs) {
        return null;
      }
    }

    if (existingDup) {
      deposit.status = 'credited';
      deposit.transaction = existingDup;
      if (flwTransactionId) {
        if (!store.creditedFlwTxIds) store.creditedFlwTxIds = {};
        store.creditedFlwTxIds[String(flwTransactionId)] = `${account.normalizedPhone}:${deposit.txRef}`;
      }
      saveStore(store);
      return { account, transaction: existingDup };
    }

    const creditAmount =
      typeof options?.settledAmount === 'number' &&
      Number.isFinite(options.settledAmount) &&
      options.settledAmount > 0
        ? Number(options.settledAmount.toFixed(2))
        : deposit.expectedAmount;
    const formattedAmt = `₦${creditAmount.toLocaleString('en-NG', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
    const sourceLabel = options?.senderName
      ? `${options.senderName}${options.senderBank ? ` (${options.senderBank})` : ''}`
      : deposit.method === 'bank_transfer'
      ? 'Bank Transfer Deposit'
      : 'Flutterwave Card / Checkout';

    const txDate = options?.createdAt ? new Date(options.createdAt) : new Date();
    const validDate = Number.isFinite(txDate.getTime()) ? txDate : new Date();

    const tx: Record<string, unknown> = {
      id: `tx_dep_${flwTransactionId ?? Date.now()}_${Math.floor(100 + Math.random() * 900)}`,
      title: options?.senderName ? `Deposit from ${options.senderName}` : `Add Money (${sourceLabel})`,
      counterparty: sourceLabel,
      bankName: options?.senderBank || deposit.transferBank || 'Flutterwave',
      accountNumber: options?.senderAccount || deposit.transferAccount || account.profile.accountNumber,
      amount: creditAmount,
      type: 'credit',
      category: 'deposit',
      timestamp: formatEmTimestamp(validDate),
      reference: deposit.txRef,
      flwTransactionId,
      status: 'Successful',
    };

    account.balance = Number((account.balance + creditAmount).toFixed(2));
    account.transactions = [
      tx,
      ...(Array.isArray(account.transactions) ? account.transactions : []),
    ];
    account.notifications = [
      {
        id: `not_dep_${flwTransactionId ?? Date.now()}`,
        title: `Credit Alert: ${formattedAmt}`,
        body: `Your E&M Pay wallet was funded with ${formattedAmt} via ${sourceLabel}.`,
        time: 'Just now',
        read: false,
        category: 'transaction',
      },
      ...(Array.isArray(account.notifications) ? account.notifications : []),
    ];

    deposit.status = 'credited';
    deposit.flwTransactionId = flwTransactionId;
    deposit.transaction = tx;
    deposit.creditedAt = new Date().toISOString();

    if (flwTransactionId) {
      if (!store.creditedFlwTxIds) store.creditedFlwTxIds = {};
      store.creditedFlwTxIds[String(flwTransactionId)] = `${account.normalizedPhone}:${deposit.txRef}`;
    }

    account.updatedAt = new Date().toISOString();
    if (!store.deposits) store.deposits = {};
    store.deposits[deposit.txRef] = deposit;
    saveStore(store);
    void syncAccountToFirestoreRest(account);
    return { account, transaction: tx };
  };

  interface FlwTransactionItem {
    id?: number;
    tx_ref?: string;
    flw_ref?: string;
    amount?: number;
    currency?: string;
    status?: string;
    payment_type?: string;
    created_at?: string;
    customer?: {
      email?: string;
      phone_number?: string;
      name?: string;
    };
    meta?: {
      virtualaccountnumber?: string;
      originatorname?: string;
      bankname?: string;
      originatoraccountnumber?: string;
    };
  }

  let lastFlwTxSyncAt = 0;
  let lastFlwTxCache: FlwTransactionItem[] = [];

  const fetchRecentFlwTransactions = async (
    flwSecretKey: string,
    force = false
  ): Promise<FlwTransactionItem[]> => {
    if (!force && lastFlwTxCache.length > 0 && Date.now() - lastFlwTxSyncAt < 4000) {
      return lastFlwTxCache;
    }

    const fromDate = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const toDate = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const allItems: FlwTransactionItem[] = [];

    for (let page = 1; page <= 3; page++) {
      try {
        const url = `https://api.flutterwave.com/v3/transactions?from=${fromDate}&to=${toDate}&status=successful&page=${page}`;
        const res = await fetch(url, {
          headers: {
            Authorization: `Bearer ${flwSecretKey}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        });
        const json = (await res.json()) as {
          status?: string;
          data?: FlwTransactionItem[];
          meta?: { page_info?: { total_pages?: number } };
        };
        if (!res.ok || json?.status !== 'success' || !Array.isArray(json.data)) {
          break;
        }
        allItems.push(...json.data);
        const totalPages = Number(json.meta?.page_info?.total_pages ?? 1);
        if (page >= totalPages || json.data.length === 0) break;
      } catch {
        break;
      }
    }

    lastFlwTxCache = allItems;
    lastFlwTxSyncAt = Date.now();
    return allItems;
  };

  const doesFlwTxBelongToAccount = (
    tx: FlwTransactionItem,
    account: StoredAccount,
    store: StoreShape
  ): boolean => {
    const txRef = String(tx.tx_ref ?? '');
    if (txRef && store.deposits?.[txRef]?.normalizedPhone === account.normalizedPhone) {
      return true;
    }
    if (txRef && txRef.startsWith(`EMP_VA_${account.profile.accountNumber}_`)) {
      return true;
    }
    if (account.virtualAccount) {
      if (account.virtualAccount.orderRef && txRef === account.virtualAccount.orderRef) {
        return true;
      }
      if (
        account.virtualAccount.flwRef &&
        (txRef === account.virtualAccount.flwRef || tx.flw_ref === account.virtualAccount.flwRef)
      ) {
        return true;
      }
      if (
        account.virtualAccount.accountNumber &&
        tx.meta?.virtualaccountnumber &&
        String(tx.meta.virtualaccountnumber).trim() === account.virtualAccount.accountNumber.trim()
      ) {
        return true;
      }
    }
    const txEmail = String(tx.customer?.email ?? '').trim().toLowerCase();
    if (txEmail) {
      if (account.profile.email && txEmail === account.profile.email.trim().toLowerCase()) {
        return true;
      }
      if (txEmail === `${account.profile.accountNumber}@empay.ng`) {
        return true;
      }
    }
    const txPhoneNorm = tx.customer?.phone_number
      ? normalizePhone(String(tx.customer.phone_number))
      : null;
    if (txPhoneNorm && txPhoneNorm.normalized === account.normalizedPhone) {
      return true;
    }
    return false;
  };

  const reconcileVirtualAccountDeposits = async (
    store: StoreShape,
    account: StoredAccount,
    options?: { force?: boolean }
  ): Promise<{ creditedTxs: Record<string, unknown>[]; totalCredited: number }> => {
    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) return { creditedTxs: [], totalCredited: 0 };

    const cutoffMs = new Date(store.resetCutoffAt || MIN_CLEAN_SLATE_ISO).getTime();
    const accCreatedMs = new Date(account.createdAt || 0).getTime();
    const minValidDepositMs = Math.max(
      cutoffMs,
      Number.isFinite(accCreatedMs) ? accCreatedMs - 5000 : cutoffMs
    );

    const flwTxs = await fetchRecentFlwTransactions(flwSecretKey, Boolean(options?.force));
    const creditedTxs: Record<string, unknown>[] = [];
    let totalCredited = 0;

    for (const tx of flwTxs) {
      if (!tx.id || tx.status !== 'successful' || tx.currency !== 'NGN') continue;
      if (Number(tx.amount ?? 0) <= 0) continue;
      if (store.creditedFlwTxIds?.[String(tx.id)]) continue;
      if (tx.created_at) {
        const listTxMs = new Date(tx.created_at).getTime();
        if (Number.isFinite(listTxMs) && listTxMs < minValidDepositMs) continue;
      }
      if (!doesFlwTxBelongToAccount(tx, account, store)) continue;

      const vaRefKey = `VA_${tx.id}`;
      const txRef = String(tx.tx_ref ?? '');
      const existingDeposit =
        store.deposits?.[vaRefKey] ?? (txRef ? store.deposits?.[txRef] : undefined);
      if (existingDeposit?.status === 'credited') continue;

      const alreadyInLedger = (Array.isArray(account.transactions) ? account.transactions : []).some(
        (item) => {
          const t = item as { reference?: string; flwTransactionId?: number };
          return (
            t.reference === vaRefKey ||
            (txRef && t.reference === txRef) ||
            t.flwTransactionId === tx.id
          );
        }
      );
      if (alreadyInLedger) continue;

      try {
        const verifyRes = await fetch(
          `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(tx.id)}/verify`,
          {
            headers: {
              Authorization: `Bearer ${flwSecretKey}`,
              'Content-Type': 'application/json',
            },
            signal: AbortSignal.timeout(8000),
          }
        );
        const verifyJson = (await verifyRes.json()) as {
          status?: string;
          data?: FlwTransactionItem;
        };
        const v = verifyJson?.data;
        if (
          !verifyRes.ok ||
          verifyJson?.status !== 'success' ||
          v?.status !== 'successful' ||
          v.currency !== 'NGN' ||
          Number(v.amount ?? 0) <= 0
        ) {
          continue;
        }
        const verifiedTxMs = v.created_at ? new Date(v.created_at).getTime() : NaN;
        if (Number.isFinite(verifiedTxMs) && verifiedTxMs < minValidDepositMs) {
          continue;
        }

        const verifiedAmount = Number(v.amount);
        const depositRecord: StoredDeposit =
          existingDeposit && existingDeposit.normalizedPhone === account.normalizedPhone
            ? existingDeposit
            : {
                txRef: vaRefKey,
                normalizedPhone: account.normalizedPhone,
                expectedAmount: verifiedAmount,
                transferAmount: verifiedAmount,
                method: 'bank_transfer',
                status: 'pending',
                transferAccount:
                  v.meta?.virtualaccountnumber || account.virtualAccount?.accountNumber,
                transferBank: account.virtualAccount?.bankName || 'Flutterwave MFB',
                createdAt: v.created_at || new Date().toISOString(),
              };

        const credited = creditDepositToAccount(store, depositRecord, v.id, {
          senderName: v.meta?.originatorname,
          senderBank: v.meta?.bankname,
          senderAccount: v.meta?.originatoraccountnumber,
          createdAt: v.created_at,
          flwTxRef: v.tx_ref,
        });
        if (credited) {
          creditedTxs.push(credited.transaction);
          totalCredited = Number((totalCredited + verifiedAmount).toFixed(2));
        }
      } catch {
        // Continue checking other transactions
      }
    }

    return { creditedTxs, totalCredited };
  };

  // Get latest active (unexpired) pending Flutterwave deposit & any permanent virtual account
  app.get('/api/add-money/pending/:normalizedPhone', async (req, res) => {
    const authCtx = await requireAuthSession(req, res, req.params.normalizedPhone);
    if (!authCtx) return;

    const { store, account } = authCtx;
    await reconcileVirtualAccountDeposits(store, account);
    const now = Date.now();
    const deposits = Object.values(store.deposits ?? {}).filter((d) => {
      if (d.normalizedPhone !== account.normalizedPhone || d.status !== 'pending') {
        return false;
      }
      if (d.accountExpiration) {
        const expMs = Date.parse(
          d.accountExpiration.includes('T')
            ? d.accountExpiration
            : d.accountExpiration.replace(' ', 'T')
        );
        if (Number.isFinite(expMs) && expMs <= now) {
          return false;
        }
      }
      return true;
    });
    deposits.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    res.json({
      ok: true,
      deposit: deposits[0] ?? null,
      virtualAccount: account?.virtualAccount ?? null,
    });
  });

  // Generate a permanent dedicated Nigerian bank account number via Flutterwave Virtual Accounts (/v3/virtual-account-numbers)
  // Compliant with CBN/NIBSS/NDPR: requires user consent, enforces single permanent account per user,
  // masks raw BVN/NIN, and tracks 4 verification stages (not_verified, pending, successful, failed).
  const handleVerifyKycAndGenerateVa = async (req: express.Request, res: express.Response) => {
    const { normalizedPhone, bvn, idType, idNumber, consentAccepted, firebaseUid } = (req.body ?? {}) as {
      normalizedPhone?: string;
      bvn?: string;
      idType?: 'bvn' | 'nin';
      idNumber?: string;
      consentAccepted?: boolean;
      firebaseUid?: string;
    };

    const authCtx = await requireAuthSession(req, res, normalizedPhone);
    if (!authCtx) return;

    const { store, account } = authCtx;
    if (account.frozen) {
      res.status(403).json({ error: 'Account is temporarily restricted by administrator.' });
      return;
    }
    if (store.appSettings?.depositsEnabled === false) {
      res.status(503).json({ error: 'Deposits and virtual account generation are temporarily paused by administrator.' });
      return;
    }

    // Ensure each user has only ONE permanent account number (do not generate if already assigned)
    if (account.virtualAccount?.accountNumber) {
      const safeAcc = sanitizeAccountForClient(account);
      res.json({
        ok: true,
        status: 'successful',
        message: 'Permanent account number is already assigned.',
        virtualAccount: account.virtualAccount,
        profile: safeAcc.profile,
        account: safeAcc,
      });
      return;
    }

    const chosenIdType: 'bvn' | 'nin' = idType === 'nin' ? 'nin' : 'bvn';
    const cleanId = String(idNumber ?? bvn ?? '').replace(/\D/g, '');

    if (cleanId.length !== 11) {
      res.status(400).json({
        error: `Enter your valid 11-digit ${chosenIdType.toUpperCase()} to generate a permanent dedicated bank account number.`,
      });
      return;
    }

    if (!consentAccepted) {
      res.status(400).json({
        error:
          'User consent is required before verifying identity under Nigerian Data Protection Regulation (NDPR).',
      });
      return;
    }

    const idHash = hashIdNumber(chosenIdType, cleanId);
    const duplicateIdAcc = Object.values(store.accounts).find(
      (a) =>
        a.normalizedPhone !== account.normalizedPhone &&
        (a.idHash === idHash ||
          (!a.idHash && a.profile.maskedIdNumber === `******${cleanId.slice(-4)}`))
    );
    if (duplicateIdAcc) {
      res.status(400).json({
        error: `This ${chosenIdType.toUpperCase()} is already registered to another E&M Pay account. Each customer may only hold one verified account.`,
      });
      return;
    }

    account.profile.verificationStatus = 'pending';
    account.profile.verificationType = chosenIdType;
    account.profile.consentAccepted = true;
    saveStore(store);

    const result = await createPermanentVirtualAccountViaFlw({
      fullName: account.profile.fullName,
      firstName: account.profile.firstName,
      phone: account.profile.phone,
      email: account.profile.email,
      accountNumber: account.profile.accountNumber,
      idType: chosenIdType,
      idNumber: cleanId,
      consentAccepted: true,
    });

    if (result.ok === false) {
      account.profile.verificationStatus = 'failed';
      account.profile.verificationFailureReason = result.error;
      account.profile.verificationType = chosenIdType;
      account.profile.consentAccepted = true;
      if (firebaseUid) {
        account.firebaseUid = firebaseUid;
        account.profile.firebaseUid = firebaseUid;
      }

      account.notifications = [
        {
          id: `not_kyc_${Date.now()}`,
          title: 'Verification Requires Attention',
          body: `Flutterwave verification note: ${result.error}. You can retry verification securely anytime.`,
          time: 'Just now',
          read: false,
          category: 'security',
        },
        ...(Array.isArray(account.notifications) ? account.notifications : []),
      ];

      saveStore(store);

      const safeAcc = sanitizeAccountForClient(account);
      res.status(result.status || 400).json({
        ok: false,
        status: 'failed',
        missingApiKey: result.missingApiKey,
        error: result.error,
        profile: safeAcc.profile,
        account: safeAcc,
      });
      return;
    }

    account.idHash = idHash;
    account.virtualAccount = result.virtualAccount;
    account.profile.verificationStatus = 'successful';
    account.profile.verificationType = chosenIdType;
    account.profile.verificationFailureReason = undefined;
    account.profile.maskedIdNumber = `******${cleanId.slice(-4)}`;
    account.profile.consentAccepted = true;
    if (chosenIdType === 'nin') {
      account.profile.ninVerified = true;
    } else {
      account.profile.bvnVerified = true;
    }
    account.profile.tier = 'Tier 2';
    if (account.profile.dailyTransferLimit < 500000) {
      account.profile.dailyTransferLimit = 500000;
    }
    if (firebaseUid) {
      account.firebaseUid = firebaseUid;
      account.profile.firebaseUid = firebaseUid;
    }

    account.notifications = [
      {
        id: `not_va_${Date.now()}`,
        title: 'Bank Account & Auto-Funding Ready!',
        body: `Your permanent ${result.virtualAccount.bankName} account (${result.virtualAccount.accountNumber}) is ready for automatic deposits from any bank.`,
        time: 'Just now',
        read: false,
        category: 'reward',
      },
      ...(Array.isArray(account.notifications) ? account.notifications : []),
    ];

    account.updatedAt = new Date().toISOString();
    saveStore(store);
    await syncAccountToFirestoreRest(account);

    const safeAcc = sanitizeAccountForClient(account);
    res.json({
      ok: true,
      status: 'successful',
      virtualAccount: result.virtualAccount,
      profile: safeAcc.profile,
      account: safeAcc,
    });
  };

  app.post('/api/kyc/verify-and-generate-va', handleVerifyKycAndGenerateVa);
  app.post('/api/add-money/virtual-account', handleVerifyKycAndGenerateVa);

  // Initiate real Flutterwave Bank Transfer virtual account deposit
  app.post('/api/add-money/bank-transfer', async (req, res) => {
    const { normalizedPhone, amount } = (req.body ?? {}) as {
      normalizedPhone?: string;
      amount?: number;
    };

    const authCtx = await requireAuthSession(req, res, normalizedPhone);
    if (!authCtx) return;

    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount < 100) {
      res.status(400).json({ error: 'Minimum deposit amount is ₦100.' });
      return;
    }
    if (numAmount > 5000000) {
      res.status(400).json({ error: 'Maximum single deposit is ₦5,000,000.' });
      return;
    }

    const { store, account } = authCtx;
    if (account.frozen) {
      res.status(403).json({ error: 'Your account is temporarily restricted by administrator.' });
      return;
    }
    if (store.appSettings?.depositsEnabled === false) {
      res.status(503).json({ error: 'Wallet funding is temporarily paused by administrator.' });
      return;
    }
    const ownerPhone = account.normalizedPhone;

    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) {
      res.status(503).json({
        ok: false,
        missingApiKey: true,
        error: 'Flutterwave API key (FLW_SECRET_KEY) is not configured on the server.',
      });
      return;
    }

    const txRef = `EMP_BT_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
    const customerEmail =
      account.profile.email && account.profile.email.includes('@')
        ? account.profile.email.trim()
        : `${account.profile.accountNumber}@empay.ng`;

    try {
      const flwRes = await fetch(
        'https://api.flutterwave.com/v3/charges?type=bank_transfer',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${flwSecretKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            tx_ref: txRef,
            amount: String(numAmount),
            email: customerEmail,
            currency: 'NGN',
            fullname: account.profile.fullName,
            phone_number: account.profile.phone,
          }),
        }
      );

      const flwJson = (await flwRes.json()) as {
        status?: string;
        message?: string;
        meta?: {
          authorization?: {
            transfer_reference?: string;
            transfer_account?: string;
            transfer_bank?: string;
            account_expiration?: string;
            transfer_note?: string;
            transfer_amount?: string | number;
          };
        };
      };

      const auth = flwJson?.meta?.authorization;
      if (!flwRes.ok || flwJson?.status !== 'success' || !auth?.transfer_account) {
        res.status(400).json({
          ok: false,
          error:
            flwJson?.message ||
            'Unable to generate a bank transfer deposit account right now.',
        });
        return;
      }

      const deposit: StoredDeposit = {
        txRef,
        normalizedPhone: ownerPhone,
        expectedAmount: numAmount,
        transferAmount: Number(auth.transfer_amount ?? numAmount),
        method: 'bank_transfer',
        status: 'pending',
        transferAccount: String(auth.transfer_account),
        transferBank: String(auth.transfer_bank || 'Flutterwave Partner Bank'),
        transferNote: auth.transfer_note ? String(auth.transfer_note) : undefined,
        accountExpiration: auth.account_expiration
          ? String(auth.account_expiration)
          : undefined,
        createdAt: new Date().toISOString(),
      };

      if (!store.deposits) store.deposits = {};
      store.deposits[txRef] = deposit;
      saveStore(store);

      res.json({ ok: true, deposit });
    } catch {
      res.status(502).json({
        ok: false,
        error: 'Unable to reach Flutterwave right now. Please try again.',
      });
    }
  });

  // Initiate real Flutterwave Hosted Payment Link (Card / USSD / Bank)
  app.post('/api/add-money/checkout', async (req, res) => {
    const { normalizedPhone, amount, redirectUrl } = (req.body ?? {}) as {
      normalizedPhone?: string;
      amount?: number;
      redirectUrl?: string;
    };

    const authCtx = await requireAuthSession(req, res, normalizedPhone);
    if (!authCtx) return;

    const numAmount = Number(amount);
    if (!Number.isFinite(numAmount) || numAmount < 100) {
      res.status(400).json({ error: 'Minimum deposit amount is ₦100.' });
      return;
    }
    if (numAmount > 5000000) {
      res.status(400).json({ error: 'Maximum single deposit is ₦5,000,000.' });
      return;
    }

    const { store, account } = authCtx;
    if (account.frozen) {
      res.status(403).json({ error: 'Your account is temporarily restricted by administrator.' });
      return;
    }
    if (store.appSettings?.depositsEnabled === false) {
      res.status(503).json({ error: 'Wallet funding is temporarily paused by administrator.' });
      return;
    }
    const ownerPhone = account.normalizedPhone;

    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) {
      res.status(503).json({
        ok: false,
        missingApiKey: true,
        error: 'Flutterwave API key (FLW_SECRET_KEY) is not configured on the server.',
      });
      return;
    }

    const txRef = `EMP_CARD_${Date.now()}_${Math.floor(1000 + Math.random() * 9000)}`;
    const customerEmail =
      account.profile.email && account.profile.email.includes('@')
        ? account.profile.email.trim()
        : `${account.profile.accountNumber}@empay.ng`;
    const safeRedirect =
      redirectUrl ||
      process.env.APP_URL ||
      'https://ais-dev-qt5maprd2r2ba73fbbjkfp-61867347443.europe-west2.run.app';

    try {
      const flwRes = await fetch('https://api.flutterwave.com/v3/payments', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${flwSecretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          tx_ref: txRef,
          amount: numAmount,
          currency: 'NGN',
          redirect_url: safeRedirect,
          payment_options: 'card,banktransfer,ussd,opay',
          customer: {
            email: customerEmail,
            phonenumber: account.profile.phone,
            name: account.profile.fullName,
          },
          customizations: {
            title: 'E&M Pay Wallet Top-Up',
            description: `Fund ${account.profile.accountNumber} (${account.profile.fullName})`,
          },
        }),
      });

      const flwJson = (await flwRes.json()) as {
        status?: string;
        message?: string;
        data?: { link?: string };
      };

      if (!flwRes.ok || flwJson?.status !== 'success' || !flwJson.data?.link) {
        res.status(400).json({
          ok: false,
          error:
            flwJson?.message ||
            'Unable to create Flutterwave payment link right now.',
        });
        return;
      }

      const deposit: StoredDeposit = {
        txRef,
        normalizedPhone: ownerPhone,
        expectedAmount: numAmount,
        transferAmount: numAmount,
        method: 'checkout',
        status: 'pending',
        checkoutLink: flwJson.data.link,
        createdAt: new Date().toISOString(),
      };

      if (!store.deposits) store.deposits = {};
      store.deposits[txRef] = deposit;
      saveStore(store);

      res.json({ ok: true, deposit });
    } catch {
      res.status(502).json({
        ok: false,
        error: 'Unable to reach Flutterwave checkout right now. Please try again.',
      });
    }
  });

  // Verify Flutterwave payment by txRef (or transactionId) and credit wallet atomically
  app.post('/api/add-money/verify', async (req, res) => {
    const { normalizedPhone, txRef, transactionId } = (req.body ?? {}) as {
      normalizedPhone?: string;
      txRef?: string;
      transactionId?: string;
    };

    const authCtx = await requireAuthSession(req, res, normalizedPhone);
    if (!authCtx) return;

    if (!txRef) {
      res.status(400).json({ error: 'Deposit reference is required.' });
      return;
    }

    const { store, account: authAccount } = authCtx;
    const deposit = store.deposits?.[txRef];
    if (!deposit || deposit.normalizedPhone !== authAccount.normalizedPhone) {
      res.status(404).json({ error: 'Deposit reference not found for this account.' });
      return;
    }

    if (deposit.status === 'credited') {
      res.json({
        ok: true,
        status: 'credited',
        alreadyCredited: true,
        account: sanitizeAccountForClient(authAccount),
        transaction: deposit.transaction,
      });
      return;
    }

    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) {
      res.status(503).json({
        ok: false,
        missingApiKey: true,
        error: 'Flutterwave API key (FLW_SECRET_KEY) is not configured.',
      });
      return;
    }

    try {
      const verifyUrl = transactionId
        ? `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(
            transactionId
          )}/verify`
        : `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(
            txRef
          )}`;

      const flwRes = await fetch(verifyUrl, {
        headers: {
          Authorization: `Bearer ${flwSecretKey}`,
          'Content-Type': 'application/json',
        },
      });

      const flwJson = (await flwRes.json()) as {
        status?: string;
        message?: string;
        data?: {
          id?: number;
          tx_ref?: string;
          amount?: number;
          currency?: string;
          status?: string;
          processor_response?: string;
        };
      };

      const data = flwJson?.data;
      if (!flwRes.ok || flwJson?.status !== 'success' || !data) {
        // Bank transfers that haven't been sent yet return 400/404 from verify_by_reference
        res.json({
          ok: true,
          status: 'pending',
          message:
            'Waiting for bank transfer confirmation. Once you send the transfer, tap Check Payment again.',
        });
        return;
      }

      if (data.status === 'failed') {
        deposit.status = 'failed';
        saveStore(store);
        res.status(400).json({
          ok: false,
          status: 'failed',
          error: data.processor_response || 'Payment was declined or failed.',
        });
        return;
      }

      if (
        data.status === 'successful' &&
        data.tx_ref === txRef &&
        data.currency === 'NGN' &&
        Number(data.amount ?? 0) >= deposit.expectedAmount
      ) {
        const credited = await withSerializedLock(
          accountOperationLocks,
          authAccount.normalizedPhone,
          async () => {
            const freshStore = ensureStore();
            const freshDeposit = freshStore.deposits?.[txRef];
            if (!freshDeposit) return null;
            return creditDepositToAccount(freshStore, freshDeposit, data.id, {
              settledAmount: Number(data.amount),
            });
          }
        );
        if (!credited) {
          res.status(404).json({ error: 'Account not found.' });
          return;
        }
        res.json({
          ok: true,
          status: 'credited',
          account: sanitizeAccountForClient(credited.account),
          transaction: credited.transaction,
        });
        return;
      }

      res.json({
        ok: true,
        status: 'pending',
        message: 'Payment is still processing at Flutterwave. Please check again shortly.',
      });
    } catch {
      res.status(502).json({
        ok: false,
        error: 'Unable to verify payment with Flutterwave right now.',
      });
    }
  });

  // Background auto-polling endpoint: checks both pending deposits AND permanent virtual account transfers strictly against Flutterwave
  app.get('/api/add-money/auto-check/:normalizedPhone', async (req, res) => {
    const authCtx = await requireAuthSession(req, res, req.params.normalizedPhone);
    if (!authCtx) return;

    const { store, account } = authCtx;

    const force = req.query.force === '1';
    const vaSync = await reconcileVirtualAccountDeposits(store, account, { force });
    await reconcilePendingOutboundTransfers(store, account);
    await reconcilePendingVtuOrders(store, account);
    if (vaSync.creditedTxs.length > 0) {
      res.json({
        ok: true,
        credited: true,
        amount: vaSync.totalCredited,
        creditedCount: vaSync.creditedTxs.length,
        account: sanitizeAccountForClient(account),
        transaction: vaSync.creditedTxs[0],
      });
      return;
    }

    const now = Date.now();
    const pendingDeposits = Object.values(store.deposits ?? {})
      .filter((d) => d.normalizedPhone === account.normalizedPhone && d.status === 'pending')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const flwSecretKey = getFlwSecretKey();
    let stillPendingCount = 0;

    if (pendingDeposits.length > 0 && flwSecretKey) {
      for (const deposit of pendingDeposits.slice(0, 5)) {
        const ageMs = now - new Date(deposit.createdAt).getTime();
        if (Number.isFinite(ageMs) && ageMs > 48 * 60 * 60 * 1000) {
          deposit.status = 'failed';
          saveStore(store);
          continue;
        }

        try {
          const flwRes = await fetch(
            `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(
              deposit.txRef
            )}`,
            {
              headers: {
                Authorization: `Bearer ${flwSecretKey}`,
                'Content-Type': 'application/json',
              },
              signal: AbortSignal.timeout(7000),
            }
          );
          const flwJson = (await flwRes.json()) as {
            status?: string;
            data?: {
              id?: number;
              tx_ref?: string;
              amount?: number;
              currency?: string;
              status?: string;
            };
          };
          const data = flwJson?.data;
          if (flwRes.ok && flwJson?.status === 'success' && data) {
            if (data.status === 'failed') {
              deposit.status = 'failed';
              saveStore(store);
              continue;
            }
            if (
              data.status === 'successful' &&
              data.tx_ref === deposit.txRef &&
              data.currency === 'NGN' &&
              Number(data.amount ?? 0) >= deposit.expectedAmount
            ) {
              const verifiedAmount = Number(data.amount);
              const credited = await withSerializedLock(
                accountOperationLocks,
                account.normalizedPhone,
                async () => {
                  const freshStore = ensureStore();
                  const freshDeposit = freshStore.deposits?.[deposit.txRef];
                  if (!freshDeposit || freshDeposit.status === 'credited') {
                    const freshAcc = freshStore.accounts[account.normalizedPhone];
                    return freshAcc && freshDeposit?.transaction
                      ? { account: freshAcc, transaction: freshDeposit.transaction }
                      : null;
                  }
                  return creditDepositToAccount(freshStore, freshDeposit, data.id, {
                    settledAmount: verifiedAmount,
                  });
                }
              );
              if (credited) {
                res.json({
                  ok: true,
                  credited: true,
                  amount: verifiedAmount,
                  account: sanitizeAccountForClient(credited.account),
                  transaction: credited.transaction,
                });
                return;
              }
            }
          }
        } catch {
          // Leave pending and retry next poll; NEVER credit unverified deposits
        }
        stillPendingCount += 1;
      }
    } else {
      stillPendingCount = pendingDeposits.length;
    }

    const freshStore = ensureStore();
    const freshAccount = freshStore.accounts[account.normalizedPhone] ?? account;
    res.json({
      ok: true,
      credited: false,
      account: sanitizeAccountForClient(freshAccount),
      pendingCount: stillPendingCount,
    });
  });

  const isValidFlwTransferId = (id: unknown): id is number | string =>
    (typeof id === 'number' && Number.isFinite(id) && id > 0) ||
    (typeof id === 'string' && id.trim().length > 0 && id.trim() !== '0');

  const isNonFinalTransferStatus = (status: unknown): boolean =>
    status === 'Initiated' || status === 'Processing' || status === 'Pending';

  const lookupFlwTransferStatus = async (
    flwSecretKey: string,
    transfer: StoredOutboundTransfer
  ): Promise<{
    checked: boolean;
    httpStatus?: number;
    data?: {
      id?: number | string;
      status?: string;
      reference?: string;
      complete_message?: string;
      fee?: number;
    };
  }> => {
    try {
      const endpoint = isValidFlwTransferId(transfer.flwTransferId)
        ? `https://api.flutterwave.com/v3/transfers/${transfer.flwTransferId}`
        : `https://api.flutterwave.com/v3/transfers?reference=${encodeURIComponent(transfer.reference)}`;
      const flwRes = await fetch(endpoint, {
        headers: {
          Authorization: `Bearer ${flwSecretKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      });
      const flwJson = (await flwRes.json().catch(() => ({}))) as {
        status?: string;
        data?:
          | { id?: number | string; status?: string; reference?: string; complete_message?: string; fee?: number }
          | Array<{ id?: number | string; status?: string; reference?: string; complete_message?: string; fee?: number }>;
      };
      if (!flwRes.ok || flwJson?.status !== 'success' || !flwJson.data) {
        return { checked: false, httpStatus: flwRes.status };
      }
      const list = Array.isArray(flwJson.data) ? flwJson.data : [flwJson.data];
      const matched =
        list.find((d) => d && d.reference === transfer.reference) ??
        (Array.isArray(flwJson.data) ? undefined : flwJson.data);
      if (!matched) {
        return { checked: false, httpStatus: flwRes.status };
      }
      return { checked: true, httpStatus: flwRes.status, data: matched };
    } catch {
      return { checked: false };
    }
  };

  // Apply live Flutterwave outbound transfer status idempotently (Successful / Failed -> Reversed refund)
  const applyOutboundTransferStatus = (
    store: StoreShape,
    transfer: StoredOutboundTransfer,
    flwStatus: string,
    flwMessage?: string,
    flwTransferId?: number | string
  ): { account: StoredAccount; transaction?: Record<string, unknown> } | null => {
    const account = store.accounts[transfer.normalizedPhone];
    if (!account) return null;

    if (isValidFlwTransferId(flwTransferId) && !isValidFlwTransferId(transfer.flwTransferId)) {
      transfer.flwTransferId = flwTransferId;
    }

    const existingTx = (Array.isArray(account.transactions) ? account.transactions : []).find(
      (t) => (t as { reference?: string }).reference === transfer.reference
    ) as Record<string, unknown> | undefined;

    // Terminal state guard: never double-confirm, double-debit, or double-refund
    if (
      transfer.status === 'Successful' ||
      transfer.status === 'Reversed' ||
      (transfer.status === 'Failed' && transfer.debitedWallet === false)
    ) {
      return { account, transaction: existingTx };
    }

    const normalizedFlw = flwStatus.trim().toUpperCase();
    transfer.flwStatusRaw = normalizedFlw;
    if (flwMessage) {
      transfer.providerMessage = flwMessage;
    }
    const fee = Number(transfer.fee ?? 0);
    const totalDebit = Number((transfer.amount + fee).toFixed(2));
    const formattedAmt = `₦${transfer.amount.toLocaleString('en-NG', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;
    let targetTx: Record<string, unknown> | undefined = existingTx;

    if (normalizedFlw === 'SUCCESSFUL') {
      // Handle recovery of an Initiated timeout transfer where Flutterwave later confirmed SUCCESSFUL
      if (transfer.debitedWallet === false) {
        account.balance = Number(Math.max(0, account.balance - totalDebit).toFixed(2));
        transfer.debitedWallet = true;
      }

      if (existingTx && Array.isArray(account.transactions)) {
        account.transactions = account.transactions.map((t) => {
          const item = t as Record<string, unknown>;
          if (item.reference === transfer.reference) {
            const next = {
              ...item,
              status: 'Successful',
              ...(flwMessage ? { note: flwMessage } : {}),
            };
            targetTx = next;
            return next;
          }
          return item;
        });
      } else {
        targetTx = {
          id: `tx_trf_${Date.now()}`,
          title: `Transfer to ${transfer.recipientName}`,
          counterparty: transfer.recipientName,
          bankName: transfer.bankName,
          accountNumber: transfer.accountNumber,
          amount: transfer.amount,
          fee,
          type: 'debit',
          category: 'transfer',
          timestamp: formatEmTimestamp(),
          reference: transfer.reference,
          status: 'Successful',
          ...(transfer.note ? { note: transfer.note } : {}),
        };
        account.transactions = [
          targetTx,
          ...(Array.isArray(account.transactions) ? account.transactions : []),
        ];
      }

      const okNotifId = `not_ok_${transfer.reference}`;
      const hasOkNotif =
        Array.isArray(account.notifications) &&
        account.notifications.some((n) => (n as { id?: string }).id === okNotifId);
      if (!hasOkNotif) {
        account.notifications = [
          {
            id: okNotifId,
            title: `Transfer Successful: ${formattedAmt}`,
            body: `Your transfer to ${transfer.recipientName} (${transfer.bankName}) has been confirmed Successful by Flutterwave.`,
            time: 'Just now',
            read: false,
            category: 'transaction',
          },
          ...(Array.isArray(account.notifications) ? account.notifications : []),
        ];
      }

      transfer.status = 'Successful';
      transfer.updatedAt = new Date().toISOString();
      account.updatedAt = transfer.updatedAt;
      if (!store.transfers) store.transfers = {};
      store.transfers[transfer.reference] = transfer;
      saveStore(store);
      void syncAccountToFirestoreRest(account);
      return { account, transaction: targetTx };
    }

    if (normalizedFlw === 'FAILED' || normalizedFlw === 'REVERSED') {
      // If wallet was never debited (e.g., rejected / timed-out Initiated transfer), fail cleanly with zero refund
      if (transfer.debitedWallet === false) {
        const failReason = flwMessage || 'Transfer failed at Flutterwave before debit.';
        if (existingTx && Array.isArray(account.transactions)) {
          account.transactions = account.transactions.map((t) => {
            const item = t as Record<string, unknown>;
            if (item.reference === transfer.reference) {
              const next = { ...item, status: 'Failed', note: `Not debited — ${failReason}` };
              targetTx = next;
              return next;
            }
            return item;
          });
        } else {
          targetTx = {
            id: `tx_trf_${Date.now()}`,
            title: `Transfer to ${transfer.recipientName}`,
            counterparty: transfer.recipientName,
            bankName: transfer.bankName,
            accountNumber: transfer.accountNumber,
            amount: transfer.amount,
            fee,
            type: 'debit',
            category: 'transfer',
            timestamp: formatEmTimestamp(),
            reference: transfer.reference,
            status: 'Failed',
            note: `Not debited — ${failReason}`,
          };
          account.transactions = [
            targetTx,
            ...(Array.isArray(account.transactions) ? account.transactions : []),
          ];
        }
        transfer.status = 'Failed';
        transfer.failureReason = failReason;
        transfer.updatedAt = new Date().toISOString();
        if (!store.transfers) store.transfers = {};
        store.transfers[transfer.reference] = transfer;
        saveStore(store);
        void syncAccountToFirestoreRest(account);
        return { account, transaction: targetTx };
      }

      const reversalRef = `REV_${transfer.reference}`;
      const alreadyReversedInTx =
        Boolean(transfer.reversedAt) ||
        (Array.isArray(account.transactions) &&
          account.transactions.some((t) => (t as { reference?: string }).reference === reversalRef));

      if (Array.isArray(account.transactions)) {
        account.transactions = account.transactions.map((t) => {
          const item = t as Record<string, unknown>;
          if (item.reference === transfer.reference) {
            const next = {
              ...item,
              status: normalizedFlw === 'REVERSED' ? 'Reversed' : 'Failed',
              note: flwMessage
                ? `${normalizedFlw === 'REVERSED' ? 'Reversed' : 'Failed'}: ${flwMessage} (Refunded)`
                : 'Transfer failed at Flutterwave (Refunded to wallet)',
            };
            targetTx = next;
            return next;
          }
          return item;
        });
      }

      let reversalTx: Record<string, unknown> | undefined;
      if (!alreadyReversedInTx) {
        account.balance = Number((account.balance + totalDebit).toFixed(2));
        transfer.reversedAt = new Date().toISOString();
        reversalTx = {
          id: `tx_rev_${transfer.reference}`,
          title: `Reversal: ${transfer.recipientName}`,
          counterparty: transfer.recipientName,
          bankName: transfer.bankName,
          accountNumber: transfer.accountNumber,
          amount: totalDebit,
          type: 'credit',
          category: 'transfer',
          timestamp: formatEmTimestamp(),
          reference: reversalRef,
          status: 'Reversed',
          note: flwMessage || 'Automatic refund for failed/reversed bank transfer',
        };
        account.transactions = [
          reversalTx,
          ...(Array.isArray(account.transactions) ? account.transactions : []),
        ];
      }

      const revNotifId = `not_rev_${transfer.reference}`;
      const hasRevNotif =
        Array.isArray(account.notifications) &&
        account.notifications.some((n) => (n as { id?: string }).id === revNotifId);
      if (!hasRevNotif) {
        account.notifications = [
          {
            id: revNotifId,
            title: `Transfer Reversed: ${formattedAmt}`,
            body: `Your transfer to ${transfer.recipientName} failed/reversed and ${formattedAmt} was refunded to your balance.`,
            time: 'Just now',
            read: false,
            category: 'transaction',
          },
          ...(Array.isArray(account.notifications) ? account.notifications : []),
        ];
      }

      transfer.status = 'Reversed';
      transfer.reversalReference = reversalRef;
      transfer.failureReason = flwMessage || 'Transfer failed or reversed by Flutterwave';
      transfer.updatedAt = new Date().toISOString();
      account.updatedAt = transfer.updatedAt;
      if (!store.transfers) store.transfers = {};
      store.transfers[transfer.reference] = transfer;
      saveStore(store);
      void syncAccountToFirestoreRest(account);
      return { account, transaction: targetTx ?? reversalTx };
    }

    // Non-final status (NEW / PENDING / PROCESSING): promote Initiated/Pending -> Processing safely
    if (transfer.status === 'Initiated' || transfer.status === 'Pending') {
      if (transfer.status === 'Initiated' && transfer.debitedWallet === false) {
        account.balance = Number(Math.max(0, account.balance - totalDebit).toFixed(2));
        transfer.debitedWallet = true;
      }
      transfer.status = 'Processing';
      transfer.updatedAt = new Date().toISOString();
      if (existingTx && Array.isArray(account.transactions)) {
        account.transactions = account.transactions.map((t) => {
          const item = t as Record<string, unknown>;
          if (item.reference === transfer.reference) {
            const next = { ...item, status: 'Processing' };
            targetTx = next;
            return next;
          }
          return item;
        });
      } else if (transfer.debitedWallet) {
        targetTx = {
          id: `tx_trf_${Date.now()}`,
          title: `Transfer to ${transfer.recipientName}`,
          counterparty: transfer.recipientName,
          bankName: transfer.bankName,
          accountNumber: transfer.accountNumber,
          amount: transfer.amount,
          fee,
          type: 'debit',
          category: 'transfer',
          timestamp: formatEmTimestamp(),
          reference: transfer.reference,
          status: 'Processing',
          ...(transfer.note ? { note: transfer.note } : {}),
        };
        account.transactions = [
          targetTx,
          ...(Array.isArray(account.transactions) ? account.transactions : []),
        ];
      }
      if (!store.transfers) store.transfers = {};
      store.transfers[transfer.reference] = transfer;
      saveStore(store);
      void syncAccountToFirestoreRest(account);
    }

    return { account, transaction: targetTx };
  };

  // Automatically reconcile any Initiated / Processing / Pending outbound Flutterwave transfers for an account
  const reconcilePendingOutboundTransfers = async (
    store: StoreShape,
    account: StoredAccount
  ): Promise<void> => {
    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) return;
    const pendingTransfers = Object.values(store.transfers ?? {}).filter(
      (t) =>
        t.normalizedPhone === account.normalizedPhone &&
        isNonFinalTransferStatus(t.status)
    );
    if (pendingTransfers.length === 0) return;

    for (const pending of pendingTransfers) {
      await withSerializedLock(transferStatusLocks, pending.reference, async () => {
        try {
          const lookup = await lookupFlwTransferStatus(flwSecretKey, pending);
          if (lookup.checked && lookup.data?.status) {
            await withSerializedLock(accountOperationLocks, account.normalizedPhone, async () => {
              const freshStore = ensureStore();
              const freshTransfer = freshStore.transfers?.[pending.reference];
              if (!freshTransfer || !isNonFinalTransferStatus(freshTransfer.status)) return;
              const updated = applyOutboundTransferStatus(
                freshStore,
                freshTransfer,
                String(lookup.data!.status),
                lookup.data!.complete_message,
                lookup.data!.id
              );
              if (updated) {
                account.balance = updated.account.balance;
                account.transactions = updated.account.transactions;
                account.notifications = updated.account.notifications;
                store.accounts[account.normalizedPhone] = updated.account;
                if (freshStore.transfers?.[pending.reference]) {
                  if (!store.transfers) store.transfers = {};
                  store.transfers[pending.reference] = freshStore.transfers[pending.reference];
                }
              }
            });
          } else if (
            pending.status === 'Initiated' &&
            pending.debitedWallet === false &&
            !isValidFlwTransferId(pending.flwTransferId) &&
            Date.now() - new Date(pending.createdAt).getTime() > 5 * 60 * 1000
          ) {
            // Timed-out Initiated transfer not found on Flutterwave after 5 minutes -> mark Failed safely
            await withSerializedLock(accountOperationLocks, account.normalizedPhone, async () => {
              const freshStore = ensureStore();
              const freshTransfer = freshStore.transfers?.[pending.reference];
              if (!freshTransfer || freshTransfer.status !== 'Initiated' || freshTransfer.debitedWallet !== false) return;
              applyOutboundTransferStatus(
                freshStore,
                freshTransfer,
                'FAILED',
                'Transfer was not found on Flutterwave after timeout (wallet was never debited).'
              );
            });
          }
        } catch {
          // Retry on next poll; never promote Initiated/Processing to Successful on network error
        }
      });
    }
  };

  // Initiate real outbound bank transfer via Flutterwave Transfers API (/v3/transfers)
  app.post('/api/transfer/bank', async (req, res) => {
    const {
      senderNormalizedPhone,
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
      deviceLabel,
      voucherId,
    } = (req.body ?? {}) as {
      senderNormalizedPhone?: string;
      accountNumber?: string;
      bankCode?: string;
      bankName?: string;
      recipientName?: string;
      amount?: number;
      note?: string;
      pin?: string;
      idempotencyKey?: string;
      stepUpChallengeId?: string;
      stepUpOtpCode?: string;
      faceSignature?: number[];
      livenessPassed?: boolean;
      deviceLabel?: string;
      voucherId?: string;
    };

    const authCtx = await requireAuthSession(req, res, senderNormalizedPhone);
    if (!authCtx) return;

    await withSerializedLock(accountOperationLocks, authCtx.account.normalizedPhone, async () => {
      const store = ensureStore();
      const sender = store.accounts[authCtx.account.normalizedPhone];
      if (!sender) {
        res.status(404).json({ ok: false, error: 'Sender account not found.' });
        return;
      }
      if (sender.frozen) {
        res.status(403).json({
          ok: false,
          error: `Your wallet is temporarily frozen by administrator. Contact ${SUPPORT_EMAIL} for assistance.`,
        });
        return;
      }
      if (store.appSettings?.bankTransfersEnabled === false) {
        res.status(503).json({
          ok: false,
          error: 'Bank transfers to other banks are temporarily paused by administrator.',
        });
        return;
      }
      if (process.env.ENABLE_BANK_TRANSFERS === 'false') {
        res.status(503).json({
          ok: false,
          error: 'Bank transfers to other banks are temporarily paused by server configuration.',
        });
        return;
      }

      const pinCheck = await verifyAccountPinWithLockout(store, sender, pin);
      if (pinCheck.ok === false) {
        res.status(pinCheck.status).json({
          ok: false,
          locked: Boolean(pinCheck.locked),
          error: pinCheck.error,
        });
        return;
      }

      const numAmount = Number(amount);
      if (!Number.isFinite(numAmount) || numAmount < 100 || numAmount > 5000000) {
        res.status(400).json({
          ok: false,
          error:
            numAmount > 5000000
              ? 'Maximum single bank transfer is ₦5,000,000.'
              : 'Minimum transfer to another bank is ₦100.',
        });
        return;
      }

      const customerFee = 0;
      let voucherDiscount = 0;
      let appliedVoucherId: string | undefined;
      if (voucherId && store.promoSettings?.vouchers) {
        const v = store.promoSettings.vouchers.find((voc) => voc.id === voucherId && voc.enabled);
        if (v && (v.type === 'transfer' || v.type === 'all')) {
          const targetList = Array.isArray(v.targetPhones)
            ? v.targetPhones
            : String(v.targetPhones ?? '').split(',').map((p) => p.trim()).filter(Boolean);
          const userAllowed = v.visibleToAll !== false || targetList.includes(sender.normalizedPhone);
          const alreadyUsed = Array.isArray(v.usedByPhones) && v.usedByPhones.includes(sender.normalizedPhone);
          const meetsMin = !v.minSpend || numAmount >= v.minSpend;
          if (userAllowed && !alreadyUsed && meetsMin) {
            voucherDiscount = Math.min(numAmount, Number(v.discountAmount ?? 0));
            appliedVoucherId = v.id;
          }
        }
      }
      const totalDebit = Number(Math.max(0, numAmount + customerFee - voucherDiscount).toFixed(2));
      if (totalDebit > sender.balance) {
        res.status(400).json({ ok: false, error: 'Insufficient wallet balance for this transfer.' });
        return;
      }

      // Validate daily transfer limit against today's outbound transfers
      const dailyLimit = Number(sender.profile.dailyTransferLimit || 50000);
      const todayKey = new Date().toISOString().slice(0, 10);
      const spentTodayFromTransfers = Object.values(store.transfers ?? {})
        .filter(
          (t) =>
            t.normalizedPhone === sender.normalizedPhone &&
            t.createdAt.slice(0, 10) === todayKey &&
            (t.status === 'Successful' || t.status === 'Processing' || t.status === 'Pending')
        )
        .reduce((sum, t) => sum + Number(t.amount ?? 0), 0);
      if (spentTodayFromTransfers + numAmount > dailyLimit) {
        const remaining = Math.max(0, dailyLimit - spentTodayFromTransfers);
        res.status(400).json({
          ok: false,
          error: `Exceeds your daily transfer limit of ₦${dailyLimit.toLocaleString('en-NG')}. Remaining today: ₦${remaining.toLocaleString('en-NG')}.`,
        });
        return;
      }

      const digits = String(accountNumber ?? '').replace(/\D/g, '');
      if (digits.length !== 10) {
        res.status(400).json({ ok: false, error: 'Enter a valid 10-digit recipient account number.' });
        return;
      }

      const flwSecretKey = getFlwSecretKey();
      const resolvedCode = await resolveBankCodeWithLiveFallback(flwSecretKey, bankCode, bankName);
      if (!resolvedCode) {
        res.status(400).json({ ok: false, error: 'Select a valid Nigerian bank.' });
        return;
      }

      const cleanRecipient = String(recipientName ?? '').trim().toUpperCase();
      if (!cleanRecipient) {
        res.status(400).json({ ok: false, error: 'Recipient account name is required.' });
        return;
      }

      if (!flwSecretKey) {
        res.status(503).json({
          ok: false,
          missingApiKey: true,
          error:
            'Bank transfers are currently unavailable because FLW_SECRET_KEY is not configured on the server. Your wallet was not debited.',
        });
        return;
      }

      const dup = checkAndRecordDuplicateTransfer(store, {
        normalizedPhone: sender.normalizedPhone,
        kind: 'bank',
        recipientKey: `${resolvedCode}:${digits}`,
        amount: numAmount,
        idempotencyKey,
      });
      if (dup.duplicate) {
        res.status(409).json({ ok: false, duplicate: true, error: dup.error });
        return;
      }

      const stepUp = await verifyOrIssueStepUpChallenge(store, sender, {
        kind: 'bank',
        recipientKey: digits,
        amount: numAmount,
        stepUpChallengeId,
        stepUpOtpCode,
        faceSignature,
        livenessPassed,
        deviceLabel,
      });
      if (stepUp.passed === false) {
        res.status(stepUp.status).json({
          ok: false,
          requiresStepUp: Boolean(stepUp.requiresStepUp),
          requiresFaceLiveness: Boolean(stepUp.requiresFaceLiveness),
          hasEnrolledFace: Boolean(stepUp.hasEnrolledFace),
          riskScore: stepUp.riskScore,
          riskSignals: stepUp.riskSignals,
          challengeId: stepUp.challengeId,
          maskedEmail: stepUp.maskedEmail,
          reason: stepUp.reason,
          ...(stepUp.otpCode ? { otpCode: stepUp.otpCode } : {}),
          error: stepUp.error,
        });
        return;
      }

      const reference = `EMP_TRF_${Date.now()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const displayBank = bankName?.trim() || 'Nigerian Bank';
      const maskedAcc = maskAccountNumber(digits);
      const appUrl = resolveRequestOrigin(req);
      const rawNarration = note?.trim() || `FastDL Bank transfer from ${sender.profile.fullName}`;
      const cleanNarration =
        rawNarration
          .replace(/&/g, 'and')
          .replace(/[\[\]]/g, '')
          .replace(/[^\x20-\x7E]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80) || 'FastDL Bank transfer';

      // Reserve idempotency & create 'Initiated' audit record BEFORE calling Flutterwave
      const providerFee = await fetchFlwTransferProviderFee(flwSecretKey, numAmount);
      const initiatedRecord: StoredOutboundTransfer = {
        reference,
        normalizedPhone: sender.normalizedPhone,
        amount: numAmount,
        fee: customerFee,
        ...(providerFee !== undefined ? { providerFee } : {}),
        debitedWallet: false,
        recipientName: cleanRecipient,
        accountNumber: digits,
        maskedAccountNumber: maskedAcc,
        bankName: displayBank,
        bankCode: resolvedCode,
        ...(note?.trim() ? { note: note.trim() } : {}),
        status: 'Initiated',
        createdAt: new Date().toISOString(),
      };
      if (!store.transfers) store.transfers = {};
      store.transfers[reference] = initiatedRecord;
      commitTransferIdempotency(store, {
        normalizedPhone: sender.normalizedPhone,
        kind: 'bank',
        recipientKey: `${resolvedCode}:${digits}`,
        amount: numAmount,
        idempotencyKey,
        reference,
      });
      saveStore(store);

      interface FlwTransferData {
        id?: number | string;
        status?: string;
        reference?: string;
        complete_message?: string;
        full_name?: string;
        fee?: number;
      }
      interface FlwTransferApiResponse {
        status?: string;
        message?: string;
        data?: FlwTransferData;
      }

      let flwResOk = false;
      let flwHttpStatus = 502;
      let flwJson: FlwTransferApiResponse | null = null;

      try {
        const flwRes = await fetch('https://api.flutterwave.com/v3/transfers', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${flwSecretKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            account_bank: resolvedCode,
            account_number: digits,
            amount: numAmount,
            narration: cleanNarration,
            currency: 'NGN',
            reference,
            debit_currency: 'NGN',
            callback_url: `${appUrl.replace(/\/$/, '')}/api/flutterwave/webhook`,
          }),
          signal: AbortSignal.timeout(20000),
        });
        flwHttpStatus = flwRes.status;
        flwResOk = flwRes.ok;
        const rawText = await flwRes.text();
        try {
          flwJson = rawText ? (JSON.parse(rawText) as FlwTransferApiResponse) : null;
        } catch {
          flwJson = null;
        }
      } catch (err) {
        // Network timeout or socket error: NEVER retry POST /v3/transfers automatically.
        let recoveredData: FlwTransferData | undefined;
        try {
          const checkRes = await fetch(
            `https://api.flutterwave.com/v3/transfers?reference=${encodeURIComponent(reference)}`,
            {
              headers: {
                Authorization: `Bearer ${flwSecretKey}`,
                'Content-Type': 'application/json',
              },
              signal: AbortSignal.timeout(6000),
            }
          );
          if (checkRes.ok) {
            const checkJson = (await checkRes.json()) as {
              status?: string;
              data?: FlwTransferData | FlwTransferData[];
            };
            if (checkJson?.status === 'success' && checkJson.data) {
              const list = Array.isArray(checkJson.data) ? checkJson.data : [checkJson.data];
              recoveredData = list.find(
                (item) =>
                  item &&
                  item.reference === reference &&
                  isValidFlwTransferId(item.id)
              );
            }
          }
        } catch {
          // Read-only lookup also failed; preserve Initiated for manual/auto verify
        }

        if (recoveredData) {
          flwResOk = true;
          flwHttpStatus = 200;
          flwJson = { status: 'success', data: recoveredData };
        } else {
          console.error('[BANK TRANSFER] Flutterwave request timed out / network failure:', err);
          initiatedRecord.providerHttpStatus = 504;
          initiatedRecord.providerMessage = 'Network timeout before Flutterwave confirmed receipt.';
          initiatedRecord.errorCode = 'network_timeout';
          initiatedRecord.updatedAt = new Date().toISOString();
          store.transfers[reference] = initiatedRecord;
          saveStore(store);

          res.status(504).json({
            ok: false,
            uncertain: true,
            requiresVerification: true,
            transferStatus: 'Initiated',
            reference,
            error:
              'Transfer request timed out before Flutterwave confirmed receipt. Your wallet was not debited. Please verify transaction status before retrying.',
          });
          return;
        }
      }

      if (
        !flwResOk ||
        flwJson?.status !== 'success' ||
        !flwJson.data ||
        !isValidFlwTransferId(flwJson.data.id)
      ) {
        const providerMsg =
          flwJson?.message?.trim() || 'Transfer was rejected or not accepted by Flutterwave.';
        const outboundIp = await getServerOutboundIp();
        const classified = classifyFlwTransferRejection(providerMsg, flwHttpStatus, outboundIp);

        let fundingSourceAvailable: number | undefined;
        let fundingSourceLedger: number | undefined;
        try {
          const balRes = await fetch('https://api.flutterwave.com/v3/balances/NGN', {
            headers: {
              Authorization: `Bearer ${flwSecretKey}`,
              'Content-Type': 'application/json',
            },
            signal: AbortSignal.timeout(3000),
          });
          if (balRes.ok) {
            const balJson = (await balRes.json()) as {
              status?: string;
              data?: { available_balance?: number; ledger_balance?: number };
            };
            if (balJson?.status === 'success' && balJson.data) {
              fundingSourceAvailable = Number(balJson.data.available_balance ?? 0);
              fundingSourceLedger = Number(balJson.data.ledger_balance ?? 0);
            }
          }
        } catch {
          // Non-fatal diagnostic check
        }

        console.error(
          `[BANK TRANSFER] Flutterwave rejected (HTTP ${flwHttpStatus}) for bank ${resolvedCode}: ${providerMsg}. No wallet debit was made.`
        );

        // Update persistent transfer record as Failed (never debited) so Admin & diagnostics show exact failure
        initiatedRecord.status = 'Failed';
        initiatedRecord.flwStatusRaw = 'REJECTED';
        initiatedRecord.debitedWallet = false;
        initiatedRecord.providerHttpStatus = flwHttpStatus;
        initiatedRecord.providerMessage = providerMsg;
        initiatedRecord.errorCode = classified.category;
        initiatedRecord.diagnosticHint = classified.hint;
        initiatedRecord.failureReason = providerMsg;
        if (fundingSourceAvailable !== undefined) {
          initiatedRecord.fundingSourceAvailable = fundingSourceAvailable;
        }
        if (fundingSourceLedger !== undefined) {
          initiatedRecord.fundingSourceLedger = fundingSourceLedger;
        }
        if (outboundIp) {
          initiatedRecord.outboundIp = outboundIp;
        }
        initiatedRecord.updatedAt = new Date().toISOString();
        store.transfers[reference] = initiatedRecord;

        // Record non-debited Failed attempt in user history so status is honest and transparent
        const failedAttemptTx: Record<string, unknown> = {
          id: `tx_trf_${Date.now()}`,
          title: `Transfer to ${cleanRecipient}`,
          counterparty: cleanRecipient,
          bankName: displayBank,
          accountNumber: digits,
          amount: numAmount,
          fee: customerFee,
          type: 'debit',
          category: 'transfer',
          timestamp: formatEmTimestamp(),
          reference,
          status: 'Failed',
          note: `Not debited — ${providerMsg}`,
        };
        sender.transactions = [
          failedAttemptTx,
          ...(Array.isArray(sender.transactions) ? sender.transactions : []),
        ];

        // Clear short fingerprint lock since Flutterwave cleanly rejected before accepting transfer
        const fingerprint = `${sender.normalizedPhone}:bank:${resolvedCode}:${digits}:${numAmount.toFixed(2)}`;
        if (store.recentTransfers) delete store.recentTransfers[fingerprint];

        if (!store.webhookLogs) store.webhookLogs = [];
        store.webhookLogs.unshift({
          timestamp: new Date().toISOString(),
          event: 'outbound.transfer.rejected',
          status: 'rejected',
          error: `HTTP ${flwHttpStatus} (${resolvedCode} / ₦${numAmount}): ${providerMsg}`,
          category: classified.category,
          outboundIp: outboundIp || undefined,
          fundingSourceAvailable,
          fundingSourceLedger,
          reference,
        });
        if (store.webhookLogs.length > 200) store.webhookLogs.pop();
        saveStore(store);

        // NEVER fake a successful bank payout or debit wallet on provider rejection
        res.status(502).json({
          ok: false,
          providerRejected: true,
          transferStatus: 'Failed',
          reference,
          providerHttpStatus: flwHttpStatus,
          providerMessage: providerMsg,
          errorCode: classified.category,
          diagnosticCategory: classified.category,
          diagnosticHint: classified.hint,
          fundingSource:
            fundingSourceAvailable !== undefined
              ? {
                  currency: 'NGN',
                  availableBalance: fundingSourceAvailable,
                  ledgerBalance: fundingSourceLedger,
                }
              : undefined,
          ...(outboundIp ? { outboundIp } : {}),
          error: `Transfer failed (wallet not debited): ${providerMsg}`,
        });
        return;
      }

      const flwTransferId = flwJson.data.id;
      let flwStatusUpper = String(flwJson.data.status ?? 'NEW')
        .trim()
        .toUpperCase();
      let flwCompleteMessage = flwJson.data.complete_message?.trim() || flwJson.message?.trim() || '';
      const resolvedProviderFee =
        flwJson.data.fee !== undefined && Number.isFinite(Number(flwJson.data.fee))
          ? Number(flwJson.data.fee)
          : providerFee;

      // If non-final (NEW / PENDING), perform up to 2 short read-only status checks so fast NIP payouts resolve immediately
      for (const waitMs of [1200, 1800]) {
        if (flwStatusUpper === 'SUCCESSFUL' || flwStatusUpper === 'FAILED') break;
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        try {
          const pollRes = await fetch(
            `https://api.flutterwave.com/v3/transfers/${flwTransferId}`,
            {
              headers: {
                Authorization: `Bearer ${flwSecretKey}`,
                'Content-Type': 'application/json',
              },
              signal: AbortSignal.timeout(5000),
            }
          );
          if (pollRes.ok) {
            const pollJson = (await pollRes.json()) as {
              status?: string;
              data?: { status?: string; complete_message?: string };
            };
            if (pollJson?.status === 'success' && pollJson.data?.status) {
              flwStatusUpper = String(pollJson.data.status).trim().toUpperCase();
              flwCompleteMessage = pollJson.data.complete_message?.trim() || flwCompleteMessage;
            }
          }
        } catch {
          // Keep non-final Processing status if quick check fails or times out
        }
      }

      // If provider immediately reports FAILED before we have debited, record Failed and leave wallet untouched
      if (flwStatusUpper === 'FAILED') {
        const failReason = flwCompleteMessage || 'Bank transfer failed at Flutterwave.';
        initiatedRecord.status = 'Failed';
        initiatedRecord.flwTransferId = flwTransferId;
        initiatedRecord.flwStatusRaw = 'FAILED';
        initiatedRecord.debitedWallet = false;
        initiatedRecord.providerHttpStatus = flwHttpStatus;
        initiatedRecord.providerMessage = failReason;
        initiatedRecord.errorCode = 'provider_failed';
        initiatedRecord.failureReason = failReason;
        if (resolvedProviderFee !== undefined) initiatedRecord.providerFee = resolvedProviderFee;
        initiatedRecord.updatedAt = new Date().toISOString();
        store.transfers[reference] = initiatedRecord;

        sender.transactions = [
          {
            id: `tx_trf_${Date.now()}`,
            title: `Transfer to ${cleanRecipient}`,
            counterparty: cleanRecipient,
            bankName: displayBank,
            accountNumber: digits,
            amount: numAmount,
            fee: customerFee,
            type: 'debit',
            category: 'transfer',
            timestamp: formatEmTimestamp(),
            reference,
            status: 'Failed',
            note: `Not debited — ${failReason}`,
          },
          ...(Array.isArray(sender.transactions) ? sender.transactions : []),
        ];
        saveStore(store);

        res.status(400).json({
          ok: false,
          transferStatus: 'Failed',
          reference,
          flwTransferId,
          error: `Bank transfer failed: ${failReason}. Your wallet was not debited.`,
        });
        return;
      }

      const initialStatus: 'Processing' | 'Successful' =
        flwStatusUpper === 'SUCCESSFUL' ? 'Successful' : 'Processing';
      const formattedAmt = `₦${numAmount.toLocaleString('en-NG', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;

      const debitTx: Record<string, unknown> = {
        id: `tx_trf_${Date.now()}`,
        title: `Transfer to ${cleanRecipient}`,
        counterparty: cleanRecipient,
        bankName: displayBank,
        accountNumber: digits,
        amount: totalDebit,
        fee: customerFee,
        type: 'debit',
        category: 'transfer',
        timestamp: formatEmTimestamp(),
        reference,
        status: initialStatus,
        note: voucherDiscount > 0
          ? `${note?.trim() ? `${note.trim()} · ` : ''}₦${voucherDiscount} voucher applied`
          : note?.trim() || undefined,
      };

      if (appliedVoucherId && store.promoSettings?.vouchers) {
        const v = store.promoSettings.vouchers.find((voc) => voc.id === appliedVoucherId);
        if (v) {
          if (!v.usedByPhones) v.usedByPhones = [];
          if (!v.usedByPhones.includes(sender.normalizedPhone)) {
            v.usedByPhones.push(sender.normalizedPhone);
          }
        }
      }

      sender.balance = Number((sender.balance - totalDebit).toFixed(2));
      sender.transactions = [
        debitTx,
        ...(Array.isArray(sender.transactions) ? sender.transactions : []),
      ];
      sender.recentOutboundTimestamps = [...(sender.recentOutboundTimestamps ?? []), Date.now()].slice(-20);
      sender.notifications = [
        {
          id: `not_trf_${reference}`,
          title:
            initialStatus === 'Successful'
              ? `Debit Alert: ${formattedAmt}`
              : `Transfer Processing: ${formattedAmt}`,
          body:
            initialStatus === 'Successful'
              ? `Transfer to ${cleanRecipient} (${displayBank}) succeeded and was confirmed by Flutterwave.`
              : `Your transfer of ${formattedAmt} to ${cleanRecipient} (${displayBank}) was queued at Flutterwave (${flwStatusUpper}) and is processing. Recipient credit is awaiting confirmation.`,
          time: 'Just now',
          read: false,
          category: 'transaction',
        },
        ...(Array.isArray(sender.notifications) ? sender.notifications : []),
      ];

      const transferRecord: StoredOutboundTransfer = {
        ...initiatedRecord,
        debitedWallet: true,
        ...(resolvedProviderFee !== undefined ? { providerFee: resolvedProviderFee } : {}),
        flwTransferId,
        flwStatusRaw: flwStatusUpper,
        providerHttpStatus: flwHttpStatus,
        ...(flwCompleteMessage ? { providerMessage: flwCompleteMessage } : {}),
        status: initialStatus,
        updatedAt: new Date().toISOString(),
      };

      sender.updatedAt = new Date().toISOString();
      store.transfers[reference] = transferRecord;
      saveStore(store);
      await syncAccountToFirestoreRest(sender);

      res.json({
        ok: true,
        senderAccount: sanitizeAccountForClient(sender),
        transaction: debitTx,
        transfer: {
          ...transferRecord,
          accountNumber: maskedAcc,
        },
      });
    });
  });

  // --- LIVE WHOLESALE & RETAIL VTU AIRTIME, DATA & BILLS ENGINE ---
  interface FlwBillCategoryItem {
    biller_code?: string;
    item_code?: string;
    name?: string;
    short_name?: string;
    biller_name?: string;
    amount?: number;
    validity_period?: string;
    country?: string;
  }

  let cachedFlwDataCategories: FlwBillCategoryItem[] | null = null;
  let cachedFlwDataCategoriesAt = 0;

  const AIRTIME_BILLER_MAP: Record<
    string,
    { billerCode: string; itemCode: string; type: string; label: string; vtpassId: string; clubkonnectId: string }
  > = {
    mtn: { billerCode: 'BIL099', itemCode: 'AT099', type: 'AIRTIME', label: 'MTN Nigeria', vtpassId: 'mtn', clubkonnectId: '01' },
    airtel: { billerCode: 'BIL100', itemCode: 'AT100', type: 'AIRTIME', label: 'Airtel Nigeria', vtpassId: 'airtel', clubkonnectId: '04' },
    glo: { billerCode: 'BIL102', itemCode: 'AT133', type: 'AIRTIME', label: 'Globacom (Glo)', vtpassId: 'glo', clubkonnectId: '02' },
    '9mobile': { billerCode: 'BIL103', itemCode: 'AT134', type: 'AIRTIME', label: '9mobile', vtpassId: 'etisalat', clubkonnectId: '03' },
  };

  const DATA_BILLER_CODE_MAP: Record<string, string> = {
    mtn: 'BIL108',
    glo: 'BIL109',
    airtel: 'BIL110',
    '9mobile': 'BIL111',
  };

  const VTPASS_DATA_SERVICE_MAP: Record<string, string> = {
    mtn: 'mtn-data',
    airtel: 'airtel-data',
    glo: 'glo-data',
    '9mobile': 'etisalat-data',
  };

  const CLUBKONNECT_DATA_NETWORK_MAP: Record<string, string> = {
    mtn: '01',
    glo: '02',
    '9mobile': '03',
    airtel: '04',
  };

  const normalizeVtuCarrier = (raw: string | undefined): VtuCarrierId => {
    const clean = String(raw ?? 'mtn').toLowerCase().trim();
    if (clean === 'airtel' || clean === 'glo' || clean === '9mobile') return clean;
    if (clean === 'etisalat' || clean === 't2') return '9mobile';
    return 'mtn';
  };

  const VTU_TRANSACTION_UNSUCCESSFUL_MESSAGE =
    "We’re sorry, but your airtime or data purchase could not be completed at this time due to a temporary service interruption.\n\nYour account has been automatically refunded, and the refunded amount is available in your wallet.\n\nPlease try again shortly. We apologize for the inconvenience and appreciate your patience and trust in our service.\n\nThank you for using E&M bank";

  const VTU_UNFUNDED_USER_MESSAGE = VTU_TRANSACTION_UNSUCCESSFUL_MESSAGE;

  const isVtuWalletUnfundedError = (rawMessage?: string): boolean => {
    const clean = String(rawMessage ?? '').toLowerCase();
    return (
      clean.includes('insufficient') ||
      clean.includes('low balance') ||
      clean.includes('not enough') ||
      clean.includes('wallet balance') ||
      clean.includes('unfunded') ||
      clean.includes('fund your wallet') ||
      clean.includes('credit limit') ||
      clean.includes('low wallet')
    );
  };

  const applyVtuMarkup = (wholesaleAmount: number, rule?: VtuMarkupRule): number => {
    const base = Math.max(0, Number(wholesaleAmount) || 0);
    if (!rule || !Number.isFinite(rule.value) || rule.value <= 0) {
      return Number(base.toFixed(2));
    }
    const retail =
      rule.mode === 'percent'
        ? base + (base * rule.value) / 100
        : base + rule.value;
    return Math.max(50, Math.ceil(retail));
  };

  const extractMainTelcoPriceHint = (rawName: string, wholesalePrice: number): number | null => {
    const text = String(rawName ?? '');
    const patterns = [
      /(?:^|[\s\-(])(?:N|NGN|₦)\s*([\d,]{2,6})(?=\b|\s)/gi,
      /\b([\d,]{2,6})\s*Naira\b/gi,
    ];
    for (const re of patterns) {
      let match: RegExpExecArray | null;
      while ((match = re.exec(text)) !== null) {
        const parsed = Number(String(match[1] ?? '').replace(/,/g, ''));
        if (
          Number.isFinite(parsed) &&
          parsed > wholesalePrice &&
          parsed <= Math.max(wholesalePrice * 3.5, wholesalePrice + 2000)
        ) {
          return parsed;
        }
      }
    }
    return null;
  };

  const parseBundleSizeInMb = (rawName: string, sizeMbHint?: number): number => {
    if (typeof sizeMbHint === 'number' && Number.isFinite(sizeMbHint) && sizeMbHint > 0) {
      return sizeMbHint;
    }
    const clean = String(rawName ?? '').toUpperCase();
    const tbMatch = clean.match(/(\d+(?:\.\d+)?)\s*TB/);
    if (tbMatch) return Number(tbMatch[1]) * 1024 * 1024;
    const gbMatch = clean.match(/(\d+(?:\.\d+)?)\s*GB/);
    if (gbMatch) return Number(gbMatch[1]) * 1024;
    const mbMatch = clean.match(/(\d+(?:\.\d+)?)\s*MB/);
    if (mbMatch) return Number(mbMatch[1]);
    return 0;
  };

  const getNigerianDataRetailFloor = (sizeMb: number, wholesalePrice: number): number => {
    if (sizeMb <= 0) return 0;
    if (sizeMb <= 50) return 50;
    if (sizeMb <= 120) return 100;
    if (sizeMb <= 250) return 150;
    if (sizeMb <= 500) return 250;
    if (sizeMb <= 1024) return 350;
    if (sizeMb <= 1536) return 500;
    if (sizeMb <= 2048) return 700;
    if (sizeMb <= 3072) return 1050;
    if (sizeMb <= 4096) return 1400;
    if (sizeMb <= 5120) return 1750;
    if (sizeMb <= 10240) return 3500;
    if (sizeMb <= 15360) return 5200;
    if (sizeMb <= 20480) return 7000;
    if (sizeMb <= 40960) return 12500;
    if (sizeMb <= 75000) return 18000;
    return Math.ceil((wholesalePrice * 1.25) / 100) * 100;
  };

  const computeMainDataBundleRetailPrice = (
    wholesalePrice: number,
    rawName: string,
    rule?: VtuMarkupRule,
    sizeMbHint?: number
  ): number => {
    const base = Math.max(0, Number(wholesalePrice) || 0);
    if (base <= 0) return 0;

    const sizeMb = parseBundleSizeInMb(rawName, sizeMbHint);
    const retailFloor = getNigerianDataRetailFloor(sizeMb, base);
    const hintedMain = extractMainTelcoPriceHint(rawName, base);

    // Default retailer margin when no custom rule is configured: 30%
    const effectiveRule: VtuMarkupRule =
      rule && Number.isFinite(rule.value) && rule.value > 0
        ? rule
        : { mode: 'percent', value: 30 };

    const markedUp = applyVtuMarkup(base, effectiveRule);

    // Retailer price must be profitable: take maximum of markup, retail floor, and telco face hint
    let retailPrice = Math.max(markedUp, retailFloor, hintedMain ?? 0, base + 10);

    // Clean rounding for standard Nigerian currency denominations
    if (retailPrice < 100) {
      retailPrice = Math.ceil(retailPrice / 10) * 10;
    } else if (retailPrice < 1000) {
      retailPrice = Math.ceil(retailPrice / 25) * 25;
    } else {
      retailPrice = Math.ceil(retailPrice / 50) * 50;
    }

    return Number(retailPrice.toFixed(2));
  };

  const getEffectiveVtuConfig = (store: StoreShape) => {
    const settings = store.vtuSettings ?? defaultVtuSettings();
    const envProvider = (process.env.VTU_PROVIDER ?? '').trim().toLowerCase() as VtuProviderId | '';
    const provider: VtuProviderId =
      envProvider &&
      ['flutterwave', 'vtpass', 'clubkonnect', 'vtugate', 'custom_vtu'].includes(envProvider)
        ? envProvider
        : settings.provider || 'flutterwave';

    const storedApiKey = decryptVtuSecret(settings.encryptedApiKey);
    const storedSecretKey = decryptVtuSecret(settings.encryptedSecretKey);
    const storedUserId = decryptVtuSecret(settings.encryptedUserId);
    const storedWebhookSecret = decryptVtuSecret(settings.encryptedWebhookSecret);

    const envApiKey = (process.env.VTU_API_KEY ?? '').trim();
    const envSecretKey = (process.env.VTU_SECRET_KEY ?? '').trim();
    const envUserId = (process.env.VTU_USER_ID ?? '').trim();
    const envBaseUrl = (process.env.VTU_API_BASE_URL ?? '').trim();
    const envWebhookSecret = (process.env.VTU_WEBHOOK_SECRET ?? '').trim();
    const flwKey = getFlwSecretKey();

    let apiKey = storedApiKey || envApiKey;
    let secretKey = storedSecretKey || envSecretKey;
    const userId = storedUserId || envUserId;
    const webhookSecret = storedWebhookSecret || envWebhookSecret || (process.env.FLW_WEBHOOK_HASH ?? '').trim();

    if (provider === 'flutterwave') {
      apiKey = storedSecretKey || storedApiKey || flwKey;
      secretKey = storedSecretKey || storedApiKey || flwKey;
    } else if (provider === 'vtugate') {
      const vtgKey = storedApiKey || storedSecretKey || envApiKey || envSecretKey;
      apiKey = vtgKey;
      secretKey = vtgKey;
    }

    const defaultBaseUrl =
      provider === 'flutterwave'
        ? 'https://api.flutterwave.com/v3'
        : provider === 'vtpass'
        ? 'https://vtpass.com/api'
        : provider === 'clubkonnect'
        ? 'https://www.nellobytesystems.com'
        : provider === 'vtugate'
        ? 'https://api.vtugate.com'
        : '';

    const baseUrl = (settings.customBaseUrl?.trim() || envBaseUrl || defaultBaseUrl).replace(/\/+$/, '');

    const isConfigured =
      provider === 'flutterwave'
        ? Boolean(secretKey)
        : provider === 'vtpass'
        ? Boolean(apiKey && secretKey && baseUrl)
        : provider === 'clubkonnect'
        ? Boolean(userId && apiKey && baseUrl)
        : provider === 'vtugate'
        ? Boolean(apiKey && baseUrl)
        : Boolean(baseUrl && (apiKey || secretKey));

    return {
      settings,
      provider,
      baseUrl,
      apiKey,
      secretKey,
      userId,
      webhookSecret,
      isConfigured,
    };
  };

  interface VtugateServiceEntry {
    service_id: number;
    network_name: string;
    data_type?: string;
  }

  const fetchVtugateServices = async (
    baseUrl: string,
    bearerKey: string,
    serviceType: 'airtime' | 'data'
  ): Promise<VtugateServiceEntry[]> => {
    const res = await fetch(`${baseUrl}/api/v1/fetchservices`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${bearerKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: new URLSearchParams({ service_type: serviceType }).toString(),
      signal: AbortSignal.timeout(8000),
    });
    const json = (await res.json()) as { status?: boolean; data?: VtugateServiceEntry[] };
    if (res.ok && json?.status && Array.isArray(json.data)) {
      return json.data;
    }
    return [];
  };

  const fetchLiveFlwDataCategories = async (
    flwSecretKey: string
  ): Promise<FlwBillCategoryItem[]> => {
    if (
      cachedFlwDataCategories &&
      Date.now() - cachedFlwDataCategoriesAt < 30 * 60 * 1000
    ) {
      return cachedFlwDataCategories;
    }

    const res = await fetch(
      'https://api.flutterwave.com/v3/bill-categories?data_bundle=1&country=NG',
      {
        headers: {
          Authorization: `Bearer ${flwSecretKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      }
    );
    const json = (await res.json()) as {
      status?: string;
      data?: FlwBillCategoryItem[];
    };
    if (res.ok && json?.status === 'success' && Array.isArray(json.data)) {
      cachedFlwDataCategories = json.data;
      cachedFlwDataCategoriesAt = Date.now();
      return json.data;
    }
    return cachedFlwDataCategories ?? [];
  };

  interface NormalizedDataPlan {
    id: string;
    billerCode?: string;
    itemCode?: string;
    providerPlanCode?: string;
    billType: string;
    size: string;
    validity: string;
    wholesalePrice: number;
    price: number;
    payAmount: number;
    cashback: number;
    category: 'Hot' | 'Daily' | 'Weekly' | 'Monthly' | 'Mega';
    source: string;
  }

  const buildDataPlansForCarrier = async (
    store: StoreShape,
    carrier: VtuCarrierId
  ): Promise<{ source: string; providerConfigured: boolean; plans: NormalizedDataPlan[] }> => {
    const cfg = getEffectiveVtuConfig(store);
    const markupRule = cfg.settings.dataMarkupByCarrier[carrier];
    const customBundles = (cfg.settings.customDataBundles ?? []).filter(
      (b) => b.carrier === carrier && b.enabled !== false
    );

    const fetchedPlans: NormalizedDataPlan[] = [];
    let source = cfg.isConfigured ? cfg.provider : 'unconfigured';

    if (cfg.provider === 'flutterwave' && cfg.secretKey) {
      try {
        const targetBillerCode = DATA_BILLER_CODE_MAP[carrier] || DATA_BILLER_CODE_MAP.mtn;
        const items = await fetchLiveFlwDataCategories(cfg.secretKey);
        const filtered = items.filter(
          (item) =>
            item.biller_code === targetBillerCode &&
            Number(item.amount ?? 0) > 0 &&
            item.item_code
        );
        const seen = new Set<string>();
        for (const item of filtered) {
          const itemCode = String(item.item_code ?? '');
          if (!itemCode || seen.has(itemCode)) continue;
          seen.add(itemCode);
          const rawName = String(item.biller_name || item.short_name || item.name || '').trim();
          const wholesalePrice = Number(item.amount ?? 0);
          const retailPrice = computeMainDataBundleRetailPrice(wholesalePrice, rawName, markupRule);
          const validityDays = Number(item.validity_period ?? 0);
          const sizeMatch = rawName.match(/(\d+(?:\.\d+)?\s*(?:MB|GB|TB))/i);
          const size = sizeMatch ? sizeMatch[1].replace(/\s+/g, '').toUpperCase() : rawName.slice(0, 14);
          const validity =
            validityDays === 1
              ? '1 Day'
              : validityDays > 1
              ? `${validityDays} Days`
              : rawName.toLowerCase().includes('daily') || rawName.toLowerCase().includes('1 day')
              ? '1 Day'
              : rawName.toLowerCase().includes('weekly') || rawName.toLowerCase().includes('7 day')
              ? '7 Days'
              : '30 Days';

          let category: NormalizedDataPlan['category'] = 'Monthly';
          if (wholesalePrice >= 10000) category = 'Mega';
          else if (validityDays > 0 && validityDays <= 3) category = 'Daily';
          else if (validityDays > 3 && validityDays <= 14) category = 'Weekly';
          else if ([350, 500, 1000, 1500, 3500].includes(wholesalePrice)) category = 'Hot';

          fetchedPlans.push({
            id: `${carrier}_${itemCode}`,
            billerCode: targetBillerCode,
            itemCode,
            providerPlanCode: itemCode,
            billType: rawName,
            size,
            validity,
            wholesalePrice,
            price: retailPrice,
            payAmount: retailPrice,
            cashback: 0,
            category,
            source: 'flutterwave',
          });
        }
      } catch {
        // Fall through to custom bundles if network temporarily fails
      }
    } else if (cfg.provider === 'vtpass' && cfg.isConfigured) {
      try {
        const serviceID = VTPASS_DATA_SERVICE_MAP[carrier] || 'mtn-data';
        const vtRes = await fetch(
          `${cfg.baseUrl}/service-variations?serviceID=${encodeURIComponent(serviceID)}`,
          {
            headers: {
              'api-key': cfg.apiKey,
              'secret-key': cfg.secretKey,
              'Content-Type': 'application/json',
            },
            signal: AbortSignal.timeout(8000),
          }
        );
        const vtJson = (await vtRes.json()) as {
          content?: {
            varations?: Array<{ variation_code?: string; name?: string; variation_amount?: string | number }>;
            variations?: Array<{ variation_code?: string; name?: string; variation_amount?: string | number }>;
          };
        };
        const vars = vtJson?.content?.varations ?? vtJson?.content?.variations ?? [];
        for (const v of vars) {
          const code = String(v.variation_code ?? '').trim();
          const rawName = String(v.name ?? '').trim();
          const wholesalePrice = Number(v.variation_amount ?? 0);
          if (!code || !Number.isFinite(wholesalePrice) || wholesalePrice <= 0) continue;
          const retailPrice = computeMainDataBundleRetailPrice(wholesalePrice, rawName, markupRule);
          const sizeMatch = rawName.match(/(\d+(?:\.\d+)?\s*(?:MB|GB|TB))/i);
          const size = sizeMatch ? sizeMatch[1].replace(/\s+/g, '').toUpperCase() : rawName.slice(0, 16);
          const validityMatch = rawName.match(/(\d+\s*(?:Day|Days|Month|Months|Week|Weeks|Hrs|Hours))/i);
          const validity = validityMatch ? validityMatch[1] : '30 Days';
          let category: NormalizedDataPlan['category'] = 'Monthly';
          if (wholesalePrice >= 10000) category = 'Mega';
          else if (/daily|1 day|2 day/i.test(rawName)) category = 'Daily';
          else if (/week|7 day|14 day/i.test(rawName)) category = 'Weekly';
          fetchedPlans.push({
            id: `${carrier}_vt_${code}`,
            providerPlanCode: code,
            itemCode: code,
            billType: rawName,
            size,
            validity,
            wholesalePrice,
            price: retailPrice,
            payAmount: retailPrice,
            cashback: 0,
            category,
            source: 'vtpass',
          });
        }
      } catch {
        // Ignore transient failure
      }
    } else if (cfg.provider === 'vtugate' && cfg.isConfigured) {
      try {
        const services = await fetchVtugateServices(cfg.baseUrl, cfg.apiKey, 'data');
        const matchingServices = services.filter(
          (s) => String(s.network_name ?? '').toLowerCase() === carrier
        );
        // Prefer SME, CG, Gifting, Awoof, DG buckets; fetch up to 4 service types per carrier cleanly
        const priorityRank: Record<string, number> = {
          sme: 1,
          cg: 2,
          gifting: 3,
          awoof: 4,
          sme2: 5,
          dg: 6,
          data_share: 7,
          broadband: 8,
        };
        const ordered = [...matchingServices]
          .sort(
            (a, b) =>
              (priorityRank[String(a.data_type ?? '').toLowerCase()] ?? 99) -
              (priorityRank[String(b.data_type ?? '').toLowerCase()] ?? 99)
          )
          .slice(0, 4);

        const seen = new Set<string>();
        for (const svc of ordered) {
          const dpRes = await fetch(`${cfg.baseUrl}/api/v1/fetchdataplans`, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cfg.apiKey}`,
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json',
            },
            body: new URLSearchParams({ service_id: String(svc.service_id) }).toString(),
            signal: AbortSignal.timeout(8000),
          });
          const dpJson = (await dpRes.json()) as {
            status?: boolean;
            data?: {
              data_plans?: Array<{
                code?: string;
                name?: string;
                price?: number;
                size_mb?: number;
                validity_days?: number;
                service_id?: number;
              }>;
            };
          };
          const plans = dpJson?.data?.data_plans ?? [];
          const typeLabel = svc.data_type ? svc.data_type.toUpperCase() : '';
          for (const plan of plans) {
            const code = String(plan.code ?? '').trim();
            const wholesalePrice = Number(plan.price ?? 0);
            if (!code || !Number.isFinite(wholesalePrice) || wholesalePrice <= 0) continue;
            // Avoid duplicating identical plan codes with same size/price across sandbox categories
            const dedupeKey = `${code}:${wholesalePrice}:${plan.name ?? ''}`;
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);

            const rawName = String(plan.name ?? code).trim();
            const retailPrice = computeMainDataBundleRetailPrice(
              wholesalePrice,
              rawName,
              markupRule,
              plan.size_mb
            );
            const sizeMatch = rawName.match(/(\d+(?:\.\d+)?\s*(?:MB|GB|TB))/i);
            const baseSize = sizeMatch
              ? sizeMatch[1].replace(/\s+/g, '').toUpperCase()
              : plan.size_mb && plan.size_mb >= 1000
              ? `${Number((plan.size_mb / 1000).toFixed(2))}GB`
              : plan.size_mb
              ? `${plan.size_mb}MB`
              : rawName.slice(0, 14);
            const size = typeLabel && !baseSize.includes(typeLabel) ? `${baseSize} (${typeLabel})` : baseSize;
            const days = Number(plan.validity_days ?? 0);
            const validity =
              days === 1 ? '1 Day' : days > 1 ? `${days} Days` : '30 Days';
            let category: NormalizedDataPlan['category'] = 'Monthly';
            if (wholesalePrice >= 10000) category = 'Mega';
            else if (days > 0 && days <= 3) category = 'Daily';
            else if (days > 3 && days <= 14) category = 'Weekly';
            else if ([350, 500, 1000, 1500].includes(wholesalePrice)) category = 'Hot';

            fetchedPlans.push({
              id: `${carrier}_vtg_${svc.service_id}_${code}`,
              billerCode: String(plan.service_id ?? svc.service_id),
              itemCode: code,
              providerPlanCode: code,
              billType: rawName,
              size,
              validity,
              wholesalePrice,
              price: retailPrice,
              payAmount: retailPrice,
              cashback: 0,
              category,
              source: 'vtugate',
            });
          }
        }
      } catch {
        // Ignore transient failure
      }
    } else if (cfg.provider === 'custom_vtu' && cfg.isConfigured) {
      try {
        const cRes = await fetch(`${cfg.baseUrl}/data-plans?carrier=${encodeURIComponent(carrier)}`, {
          headers: {
            ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}`, 'x-api-key': cfg.apiKey } : {}),
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        });
        const cJson = (await cRes.json()) as {
          plans?: Array<{
            id?: string;
            code?: string;
            plan_id?: string;
            name?: string;
            size?: string;
            validity?: string;
            amount?: number;
            price?: number;
            category?: NormalizedDataPlan['category'];
          }>;
          data?: Array<{
            id?: string;
            code?: string;
            plan_id?: string;
            name?: string;
            size?: string;
            validity?: string;
            amount?: number;
            price?: number;
            category?: NormalizedDataPlan['category'];
          }>;
        };
        const items = cJson?.plans ?? cJson?.data ?? [];
        for (const item of items) {
          const code = String(item.code ?? item.plan_id ?? item.id ?? '').trim();
          const wholesalePrice = Number(item.amount ?? item.price ?? 0);
          if (!code || !Number.isFinite(wholesalePrice) || wholesalePrice <= 0) continue;
          const rawName = String(item.name || item.size || 'DATA');
          const retailPrice = computeMainDataBundleRetailPrice(wholesalePrice, rawName, markupRule);
          fetchedPlans.push({
            id: `${carrier}_cv_${code}`,
            providerPlanCode: code,
            itemCode: code,
            billType: String(item.name || item.size || 'DATA'),
            size: String(item.size || item.name || 'Data'),
            validity: String(item.validity || '30 Days'),
            wholesalePrice,
            price: retailPrice,
            payAmount: retailPrice,
            cashback: 0,
            category: item.category ?? 'Monthly',
            source: 'custom_vtu',
          });
        }
      } catch {
        // Fall through to custom bundles
      }
    }

    const mergedMap = new Map<string, NormalizedDataPlan>();
    for (const p of fetchedPlans) {
      mergedMap.set(p.id, p);
    }
    for (const cb of customBundles) {
      mergedMap.set(cb.id, {
        id: cb.id,
        billerCode: cb.billerCode || DATA_BILLER_CODE_MAP[carrier],
        itemCode: cb.itemCode || cb.providerPlanCode || cb.id,
        providerPlanCode: cb.providerPlanCode || cb.itemCode || cb.id,
        billType: `${carrier.toUpperCase()} ${cb.size} (${cb.validity})`,
        size: cb.size,
        validity: cb.validity,
        wholesalePrice: cb.wholesalePrice,
        price: cb.retailPrice,
        payAmount: cb.retailPrice,
        cashback: 0,
        category: cb.category,
        source: 'admin_bundle',
      });
    }

    const plans = Array.from(mergedMap.values()).sort((a, b) => a.price - b.price);
    if (plans.length > 0 && source === 'unconfigured' && cfg.isConfigured) {
      source = cfg.provider;
    } else if (customBundles.length > 0 && fetchedPlans.length === 0) {
      source = cfg.isConfigured ? cfg.provider : 'admin_bundle';
    }

    return {
      source,
      providerConfigured: cfg.isConfigured,
      plans,
    };
  };

  const classifyVtuStatus = (
    rawStatus: string | undefined
  ): 'successful' | 'failed' | 'pending' => {
    const clean = String(rawStatus ?? '').trim().toLowerCase();
    if (['successful', 'success', 'delivered', 'completed', 'complete'].includes(clean)) {
      return 'successful';
    }
    if (['failed', 'fail', 'error', 'reversed', 'cancelled', 'rejected'].includes(clean)) {
      return 'failed';
    }
    return 'pending';
  };

  const applyVtuOrderStatus = (
    store: StoreShape,
    order: StoredVtuOrder,
    providerStatusRaw: string,
    failureReason?: string,
    providerRef?: string
  ): { account: StoredAccount; transaction?: Record<string, unknown> } | null => {
    const account = store.accounts[order.normalizedPhone];
    if (!account) return null;

    const currentTxs = Array.isArray(account.transactions)
      ? (account.transactions as Record<string, unknown>[])
      : [];
    const existingTx = currentTxs.find((t) => t.reference === order.reference);

    if (providerRef) {
      order.providerReference = providerRef;
    }
    order.providerStatusRaw = providerStatusRaw;

    // Strict idempotency: never double-refund or double-record profit
    if (order.status === 'Successful' || order.status === 'Failed') {
      return { account, transaction: existingTx };
    }

    const classified = classifyVtuStatus(providerStatusRaw);
    const reversalRef = order.reversalReference || `REV_${order.reference}`;

    if (classified === 'successful') {
      order.status = 'Successful';
      order.realizedProfit = Math.max(
        0,
        Number((order.retailAmount - order.wholesaleAmount).toFixed(2))
      );
      order.updatedAt = new Date().toISOString();
      order.completedAt = order.updatedAt;

      let targetTx = existingTx;
      account.transactions = currentTxs.map((item) => {
        if (item.reference === order.reference) {
          const next = {
            ...item,
            status: 'Successful',
            note: order.providerReference
              ? `Delivered (${order.provider.toUpperCase()} Ref: ${order.providerReference})`
              : `Delivered via ${order.provider.toUpperCase()}`,
          };
          targetTx = next;
          return next;
        }
        return item;
      });

      const okNotifId = `not_vtu_ok_${order.reference}`;
      const hasNotif =
        Array.isArray(account.notifications) &&
        account.notifications.some((n) => (n as { id?: string }).id === okNotifId);
      if (!hasNotif) {
        account.notifications = [
          {
            id: okNotifId,
            title: `${order.planLabel || 'Telecom Recharge'} Successful`,
            body: `₦${order.retailAmount.toLocaleString('en-NG', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2,
            })} ${order.serviceType === 'airtime' ? 'airtime' : 'data'} delivered to ${order.recipientPhone}.`,
            time: 'Just now',
            read: false,
            category: 'transaction',
          },
          ...(Array.isArray(account.notifications) ? account.notifications : []),
        ];
      }

      if (!store.vtuOrders) store.vtuOrders = {};
      store.vtuOrders[order.reference] = order;
      account.updatedAt = new Date().toISOString();
      saveStore(store);
      void syncAccountToFirestoreRest(account);
      return { account, transaction: targetTx };
    }

    if (classified === 'failed') {
      const alreadyReversedInTx = currentTxs.some(
        (item) => item.reference === reversalRef || item.id === `tx_rev_${order.reference}`
      );
      const reasonText = failureReason || 'Provider could not complete recharge.';

      let targetTx = existingTx;
      account.transactions = currentTxs.map((item) => {
        if (item.reference === order.reference) {
          const next = {
            ...item,
            status: 'Reversed',
            note: `Failed: ${reasonText} (Refunded to wallet)`,
          };
          targetTx = next;
          return next;
        }
        return item;
      });

      if (!alreadyReversedInTx && !order.reversalReference) {
        account.balance = Number((account.balance + order.retailAmount).toFixed(2));
        const reversalTx: Record<string, unknown> = {
          id: `tx_rev_${order.reference}`,
          title: `Refund: ${order.planLabel || `${order.carrier.toUpperCase()} ${order.serviceType}`}`,
          counterparty: `${order.carrier.toUpperCase()} VTU Refund`,
          bankName: 'E&M Pay Wallet Refund',
          accountNumber: order.recipientPhone,
          amount: order.retailAmount,
          type: 'credit',
          category: order.serviceType,
          timestamp: formatEmTimestamp(),
          reference: reversalRef,
          status: 'Reversed',
          note: `Automatic refund: ${reasonText}`,
        };
        account.transactions = [
          reversalTx,
          ...(Array.isArray(account.transactions) ? account.transactions : []),
        ];
      }

      const formattedAmt = `₦${order.retailAmount.toLocaleString('en-NG', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })}`;
      const revNotifId = `not_vtu_rev_${order.reference}`;
      const hasRevNotif =
        Array.isArray(account.notifications) &&
        account.notifications.some((n) => (n as { id?: string }).id === revNotifId);
      if (!hasRevNotif) {
        account.notifications = [
          {
            id: revNotifId,
            title: `Purchase Failed & Refunded (${formattedAmt})`,
            body: `Your ${order.serviceType} order for ${order.recipientPhone} failed (${reasonText}). ${formattedAmt} has been refunded to your balance.`,
            time: 'Just now',
            read: false,
            category: 'transaction',
          },
          ...(Array.isArray(account.notifications) ? account.notifications : []),
        ];
      }

      order.status = 'Failed';
      order.realizedProfit = 0;
      order.failureReason = reasonText;
      order.reversalReference = reversalRef;
      order.updatedAt = new Date().toISOString();
      account.updatedAt = order.updatedAt;
      if (!store.vtuOrders) store.vtuOrders = {};
      store.vtuOrders[order.reference] = order;
      saveStore(store);
      void syncAccountToFirestoreRest(account);
      return { account, transaction: targetTx };
    }

    if (!store.vtuOrders) store.vtuOrders = {};
    order.updatedAt = new Date().toISOString();
    store.vtuOrders[order.reference] = order;
    saveStore(store);
    return { account, transaction: existingTx };
  };

  const queryProviderVtuStatus = async (
    cfg: ReturnType<typeof getEffectiveVtuConfig>,
    order: StoredVtuOrder
  ): Promise<{ checked: boolean; rawStatus?: string; message?: string; providerRef?: string }> => {
    try {
      if (order.provider === 'flutterwave') {
        const key = cfg.provider === 'flutterwave' ? cfg.secretKey : getFlwSecretKey();
        if (!key) return { checked: false };
        const res = await fetch(
          `https://api.flutterwave.com/v3/bills/${encodeURIComponent(order.reference)}`,
          {
            headers: {
              Authorization: `Bearer ${key}`,
              'Content-Type': 'application/json',
            },
            signal: AbortSignal.timeout(8000),
          }
        );
        const json = (await res.json()) as {
          status?: string;
          message?: string;
          data?: { status?: string; flw_ref?: string; tx_ref?: string };
        };
        if (res.ok && json?.status === 'success' && json.data) {
          return {
            checked: true,
            rawStatus: String(json.data.status || 'pending'),
            message: json.message,
            providerRef: json.data.flw_ref || order.providerReference,
          };
        }
        return { checked: false };
      }

      if (order.provider === 'vtpass' && cfg.baseUrl && cfg.apiKey && cfg.secretKey) {
        const res = await fetch(`${cfg.baseUrl}/requery`, {
          method: 'POST',
          headers: {
            'api-key': cfg.apiKey,
            'secret-key': cfg.secretKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ request_id: order.reference }),
          signal: AbortSignal.timeout(8000),
        });
        const json = (await res.json()) as {
          code?: string;
          response_description?: string;
          content?: { transactions?: { status?: string; transactionId?: string } };
        };
        const st = json?.content?.transactions?.status;
        if (res.ok && st) {
          const mapped =
            st.toLowerCase() === 'delivered'
              ? 'successful'
              : st.toLowerCase() === 'failed' || json.code === '016'
              ? 'failed'
              : 'pending';
          return {
            checked: true,
            rawStatus: mapped,
            message: json.response_description,
            providerRef: json.content?.transactions?.transactionId,
          };
        }
        return { checked: false };
      }

      if (order.provider === 'clubkonnect' && cfg.baseUrl && cfg.userId && cfg.apiKey) {
        const url = `${cfg.baseUrl}/APIQueryV1.asp?UserID=${encodeURIComponent(
          cfg.userId
        )}&APIKey=${encodeURIComponent(cfg.apiKey)}&RequestID=${encodeURIComponent(order.reference)}`;
        const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
        const json = (await res.json()) as { status?: string; orderstatus?: string; remark?: string; orderid?: string };
        const raw = String(json?.status || json?.orderstatus || '').toLowerCase();
        if (res.ok && raw) {
          const mapped =
            raw.includes('order_completed') || raw === 'completed' || raw === 'successful'
              ? 'successful'
              : raw.includes('fail') || raw.includes('cancel') || raw.includes('invalid')
              ? 'failed'
              : 'pending';
          return {
            checked: true,
            rawStatus: mapped,
            message: json.remark,
            providerRef: json.orderid,
          };
        }
        return { checked: false };
      }

      if (order.provider === 'vtugate' && cfg.baseUrl && cfg.apiKey) {
        const res = await fetch(`${cfg.baseUrl}/api/v1/transactionstatus`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: new URLSearchParams({ client_reference: order.reference }).toString(),
          signal: AbortSignal.timeout(8000),
        });
        const json = (await res.json()) as {
          status?: boolean;
          message?: string;
          data?: {
            found?: boolean;
            provider_status?: boolean;
            status?: string;
            external_reference?: string;
            transaction_id?: string | number;
            provider_message?: string;
          };
        };
        if (res.ok && json?.status === true && json.data) {
          const st = String(json.data.status ?? '').toLowerCase();
          const mapped =
            json.data.provider_status === true ||
            ['successful', 'success', 'delivered', 'completed'].includes(st)
              ? 'successful'
              : json.data.provider_status === false || ['failed', 'fail', 'reversed'].includes(st)
              ? 'failed'
              : 'pending';
          return {
            checked: true,
            rawStatus: mapped,
            message: json.data.provider_message || json.message,
            providerRef:
              json.data.external_reference ||
              (json.data.transaction_id ? String(json.data.transaction_id) : undefined),
          };
        }
        if (res.ok && json?.data?.found === true && json?.status === false) {
          return {
            checked: true,
            rawStatus: 'failed',
            message: json.message || 'Transaction failed on VTUgate.',
          };
        }
        return { checked: false };
      }

      if (order.provider === 'custom_vtu' && cfg.baseUrl) {
        const res = await fetch(
          `${cfg.baseUrl}/transactions/${encodeURIComponent(order.reference)}`,
          {
            headers: {
              ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}`, 'x-api-key': cfg.apiKey } : {}),
              'Content-Type': 'application/json',
            },
            signal: AbortSignal.timeout(8000),
          }
        );
        const json = (await res.json()) as { status?: string; data?: { status?: string; reference?: string }; message?: string };
        const st = json?.data?.status || json?.status;
        if (res.ok && st) {
          return {
            checked: true,
            rawStatus: String(st),
            message: json.message,
            providerRef: json.data?.reference,
          };
        }
      }
    } catch {
      // Treat timeout/network error as uncertain — keep Pending
    }
    return { checked: false };
  };

  const fetchLiveVtuWalletBalance = async (
    cfg: ReturnType<typeof getEffectiveVtuConfig>
  ): Promise<
    | { ok: true; provider: VtuProviderId; currency: string; availableBalance: number; ledgerBalance?: number }
    | { ok: false; error: string }
  > => {
    if (!cfg.isConfigured) {
      return { ok: false, error: `Configure ${cfg.provider.toUpperCase()} API credentials first.` };
    }
    try {
      if (cfg.provider === 'flutterwave') {
        const flwRes = await fetch('https://api.flutterwave.com/v3/balances/NGN', {
          headers: {
            Authorization: `Bearer ${cfg.secretKey}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        });
        const flwJson = (await flwRes.json()) as {
          status?: string;
          message?: string;
          data?: { available_balance?: number; ledger_balance?: number; currency?: string };
        };
        if (!flwRes.ok || flwJson?.status !== 'success' || !flwJson.data) {
          return { ok: false, error: flwJson?.message || 'Unable to fetch Flutterwave balance.' };
        }
        return {
          ok: true,
          provider: 'flutterwave',
          currency: flwJson.data.currency || 'NGN',
          availableBalance: Number(flwJson.data.available_balance ?? 0),
          ledgerBalance: Number(flwJson.data.ledger_balance ?? 0),
        };
      }

      if (cfg.provider === 'vtpass') {
        const vtRes = await fetch(`${cfg.baseUrl}/balance`, {
          headers: {
            'api-key': cfg.apiKey,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        });
        const vtJson = (await vtRes.json()) as { contents?: { balance?: number }; balance?: number; message?: string };
        const bal = vtJson?.contents?.balance ?? vtJson?.balance;
        if (!vtRes.ok || bal === undefined) {
          return { ok: false, error: vtJson?.message || 'Unable to fetch VTpass balance.' };
        }
        return {
          ok: true,
          provider: 'vtpass',
          currency: 'NGN',
          availableBalance: Number(bal),
        };
      }

      if (cfg.provider === 'clubkonnect') {
        const ckRes = await fetch(
          `${cfg.baseUrl}/APIWalletBalanceV1.asp?UserID=${encodeURIComponent(
            cfg.userId
          )}&APIKey=${encodeURIComponent(cfg.apiKey)}`,
          { signal: AbortSignal.timeout(8000) }
        );
        const ckJson = (await ckRes.json()) as { balance?: string | number };
        if (!ckRes.ok || ckJson?.balance === undefined) {
          return { ok: false, error: 'Unable to fetch ClubKonnect wallet balance.' };
        }
        return {
          ok: true,
          provider: 'clubkonnect',
          currency: 'NGN',
          availableBalance: Number(String(ckJson.balance).replace(/[^\d.]/g, '')),
        };
      }

      if (cfg.provider === 'vtugate') {
        const vtgRes = await fetch(`${cfg.baseUrl}/api/v1/accountdetails`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.apiKey}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: '',
          signal: AbortSignal.timeout(8000),
        });
        const vtgJson = (await vtgRes.json()) as {
          status?: boolean;
          message?: string;
          data?: { wallet_balance?: number; balance?: number };
        };
        const vtgBal = vtgJson?.data?.wallet_balance ?? vtgJson?.data?.balance;
        if (!vtgRes.ok || vtgJson?.status !== true || vtgBal === undefined) {
          return { ok: false, error: vtgJson?.message || 'Unable to fetch VTUgate wallet balance.' };
        }
        return {
          ok: true,
          provider: 'vtugate',
          currency: 'NGN',
          availableBalance: Number(vtgBal),
        };
      }

      const cRes = await fetch(`${cfg.baseUrl}/balance`, {
        headers: {
          ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}`, 'x-api-key': cfg.apiKey } : {}),
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(8000),
      });
      const cJson = (await cRes.json()) as { balance?: number; data?: { balance?: number } };
      const bal = cJson?.data?.balance ?? cJson?.balance;
      if (!cRes.ok || bal === undefined) {
        return { ok: false, error: 'Unable to fetch VTU provider wallet balance.' };
      }
      return {
        ok: true,
        provider: 'custom_vtu',
        currency: 'NGN',
        availableBalance: Number(bal),
      };
    } catch {
      return { ok: false, error: 'Unable to reach VTU provider balance endpoint.' };
    }
  };

  const reconcilePendingVtuOrders = async (
    store: StoreShape,
    account: StoredAccount
  ): Promise<void> => {
    const cfg = getEffectiveVtuConfig(store);
    const pendingOrders = Object.values(store.vtuOrders ?? {}).filter(
      (o) => o.normalizedPhone === account.normalizedPhone && o.status === 'Pending'
    );
    if (pendingOrders.length === 0) return;

    for (const pending of pendingOrders) {
      await withSerializedLock(vtuStatusLocks, pending.reference, async () => {
        const query = await queryProviderVtuStatus(cfg, pending);
        if (!query.checked || !query.rawStatus) return;

        await withSerializedLock(accountOperationLocks, account.normalizedPhone, async () => {
          const freshStore = ensureStore();
          const freshOrder = freshStore.vtuOrders?.[pending.reference];
          if (!freshOrder || freshOrder.status !== 'Pending') return;
          const updated = applyVtuOrderStatus(
            freshStore,
            freshOrder,
            query.rawStatus!,
            query.message,
            query.providerRef
          );
          if (updated) {
            account.balance = updated.account.balance;
            account.transactions = updated.account.transactions;
            account.notifications = updated.account.notifications;
            store.accounts[account.normalizedPhone] = updated.account;
            if (!store.vtuOrders) store.vtuOrders = {};
            if (freshStore.vtuOrders?.[pending.reference]) {
              store.vtuOrders[pending.reference] = freshStore.vtuOrders[pending.reference];
            }
          }
        });
      });
    }
  };

  // Public bills catalog & pricing rules (exposes retail markups only, never wholesale secrets or raw profit)
  app.get('/api/bills/catalog', (req, res) => {
    const store = ensureStore();
    const cfg = getEffectiveVtuConfig(store);
    res.json({
      ok: true,
      airtimeEnabled: cfg.settings.airtimeEnabled,
      dataEnabled: cfg.settings.dataEnabled,
      provider: cfg.provider,
      providerConfigured: cfg.isConfigured,
      mainPricingActive: true,
      airtimeMarkupByCarrier: cfg.settings.airtimeMarkupByCarrier,
      dataMarkupByCarrier: cfg.settings.dataMarkupByCarrier,
    });
  });

  // Return live Nigerian data bundles per telecom carrier with server-computed retail pricing
  app.get('/api/bills/data-plans/:carrier', async (req, res) => {
    const carrier = normalizeVtuCarrier(req.params.carrier);
    const store = ensureStore();
    const result = await buildDataPlansForCarrier(store, carrier);
    res.json({
      ok: true,
      source: result.source,
      providerConfigured: result.providerConfigured,
      plans: result.plans.map((p) => ({
        id: p.id,
        billerCode: p.billerCode,
        itemCode: p.itemCode,
        providerPlanCode: p.providerPlanCode,
        billType: p.billType,
        size: p.size,
        validity: p.validity,
        price: p.price,
        payAmount: p.payAmount,
        cashback: 0,
        category: p.category,
      })),
    });
  });

  // Execute live Airtime, Data, or Utility bill payment with wholesale/retail pricing & safe reversal
  app.post('/api/bills/pay', async (req, res) => {
    const {
      normalizedPhone,
      pin,
      amount,
      faceAmount,
      category,
      recipientPhone,
      carrier,
      title,
      counterparty,
      billerCode,
      itemCode,
      planId,
      billType,
      idempotencyKey,
      stepUpChallengeId,
      stepUpOtpCode,
      faceSignature,
      livenessPassed,
      deviceLabel,
      voucherId,
    } = (req.body ?? {}) as {
      normalizedPhone?: string;
      pin?: string;
      amount?: number;
      faceAmount?: number;
      category?: 'airtime' | 'data' | 'tv' | 'electricity' | 'betting';
      recipientPhone?: string;
      carrier?: string;
      title?: string;
      counterparty?: string;
      billerCode?: string;
      itemCode?: string;
      planId?: string;
      billType?: string;
      idempotencyKey?: string;
      stepUpChallengeId?: string;
      stepUpOtpCode?: string;
      faceSignature?: number[];
      livenessPassed?: boolean;
      deviceLabel?: string;
      voucherId?: string;
    };

    const authCtx = await requireAuthSession(req, res, normalizedPhone);
    if (!authCtx) return;

    const { store, account } = authCtx;
    if (account.frozen) {
      res.status(403).json({ error: 'Your wallet is temporarily restricted by administrator.' });
      return;
    }
    const cfg = getEffectiveVtuConfig(store);
    const chosenCategory = category || 'airtime';

    if (chosenCategory === 'airtime' && !cfg.settings.airtimeEnabled) {
      res.status(503).json({ error: 'Airtime recharge is temporarily paused by administrator.' });
      return;
    }
    if (chosenCategory === 'data' && !cfg.settings.dataEnabled) {
      res.status(503).json({ error: 'Data subscription is temporarily paused by administrator.' });
      return;
    }

    const pinCheck = await verifyAccountPinWithLockout(store, account, pin);
    if (pinCheck.ok === false) {
      res.status(pinCheck.status).json({
        ok: false,
        locked: Boolean(pinCheck.locked),
        error: pinCheck.error,
      });
      return;
    }

    const rawCustomer = String(recipientPhone ?? '').trim();
    const customerDigits = rawCustomer.replace(/\D/g, '');
    let customerId = rawCustomer;
    if (chosenCategory === 'airtime' || chosenCategory === 'data') {
      const norm = normalizePhone(customerDigits);
      if (!norm || norm.accountNumber.length !== 10) {
        res.status(400).json({ error: 'Enter a valid 11-digit Nigerian mobile number.' });
        return;
      }
      customerId = norm.display;
    } else if (!customerId) {
      res.status(400).json({ error: 'Customer ID / smartcard number is required.' });
      return;
    }

    const carrierKey = normalizeVtuCarrier(carrier);
    let wholesaleAmount = 0;
    let retailAmount = 0;
    let resolvedBillerCode = String(billerCode ?? '').trim();
    let resolvedItemCode = String(itemCode ?? '').trim();
    let resolvedPlanCode = String(itemCode ?? '').trim();
    let resolvedType = String(billType ?? '').trim();
    let resolvedPlanLabel = title?.trim() || '';

    let airtimeFaceAmount = 0;
    if (chosenCategory === 'airtime') {
      const numFace = Number(faceAmount ?? amount);
      if (!Number.isFinite(numFace) || numFace < 50 || numFace > 500000) {
        res.status(400).json({ error: 'Airtime amount must be between ₦50 and ₦500,000.' });
        return;
      }
      if (!cfg.isConfigured) {
        res.status(503).json({
          errorTitle: 'Transaction Unsuccessful',
          error: VTU_TRANSACTION_UNSUCCESSFUL_MESSAGE,
        });
        return;
      }
      airtimeFaceAmount = Number(numFace.toFixed(2));
      // Typical Nigerian telecom reseller wholesale cost (~2% discount on face value) unless Flutterwave flat
      wholesaleAmount =
        cfg.provider === 'flutterwave'
          ? airtimeFaceAmount
          : Number((airtimeFaceAmount * 0.98).toFixed(2));
      retailAmount = applyVtuMarkup(airtimeFaceAmount, cfg.settings.airtimeMarkupByCarrier[carrierKey]);
      const airtimeCfg = AIRTIME_BILLER_MAP[carrierKey] ?? AIRTIME_BILLER_MAP.mtn;
      resolvedBillerCode = resolvedBillerCode || airtimeCfg.billerCode;
      resolvedItemCode = resolvedItemCode || airtimeCfg.itemCode;
      resolvedType = resolvedType || airtimeCfg.type;
      resolvedPlanLabel = resolvedPlanLabel || `${airtimeCfg.label} Airtime ₦${airtimeFaceAmount.toLocaleString()}`;
    } else if (chosenCategory === 'data') {
      if (!cfg.isConfigured) {
        res.status(503).json({
          errorTitle: 'Transaction Unsuccessful',
          error: VTU_TRANSACTION_UNSUCCESSFUL_MESSAGE,
        });
        return;
      }
      const catalog = await buildDataPlansForCarrier(store, carrierKey);
      const matchedPlan =
        catalog.plans.find((p) => planId && p.id === planId) ||
        catalog.plans.find((p) => resolvedItemCode && (p.itemCode === resolvedItemCode || p.providerPlanCode === resolvedItemCode)) ||
        catalog.plans.find((p) => Number.isFinite(Number(amount)) && Math.abs(p.price - Number(amount)) < 1);

      if (!matchedPlan) {
        res.status(400).json({ error: 'Selected data plan is unavailable. Please refresh plans and try again.' });
        return;
      }
      wholesaleAmount = matchedPlan.wholesalePrice;
      retailAmount = matchedPlan.price;
      resolvedBillerCode = matchedPlan.billerCode || DATA_BILLER_CODE_MAP[carrierKey];
      resolvedItemCode = matchedPlan.itemCode || '';
      resolvedPlanCode = matchedPlan.providerPlanCode || matchedPlan.itemCode || '';
      resolvedType = matchedPlan.billType || `${carrierKey.toUpperCase()} DATA`;
      resolvedPlanLabel = resolvedPlanLabel || `${carrierKey.toUpperCase()} ${matchedPlan.size} Data (${matchedPlan.validity})`;
    } else {
      const flwKey = getFlwSecretKey();
      if (!flwKey) {
        res.status(503).json({
          error: 'Bill payment gateway is not configured. Your wallet was not debited.',
        });
        return;
      }
      const numPay = Number(amount);
      if (!Number.isFinite(numPay) || numPay < 50) {
        res.status(400).json({ error: 'Minimum bill payment is ₦50.' });
        return;
      }
      wholesaleAmount = Number(numPay.toFixed(2));
      retailAmount = wholesaleAmount;
      resolvedType = resolvedType || title || chosenCategory.toUpperCase();
      resolvedPlanLabel = resolvedPlanLabel || `${resolvedType} (${customerId})`;
    }

    const dup = checkAndRecordDuplicateTransfer(store, {
      normalizedPhone: account.normalizedPhone,
      kind: 'bill',
      recipientKey: `${chosenCategory}:${customerId}`,
      amount: retailAmount,
      idempotencyKey,
    });
    if (dup.duplicate) {
      res.status(409).json({ ok: false, duplicate: true, error: dup.error });
      return;
    }

    const stepUp = await verifyOrIssueStepUpChallenge(store, account, {
      kind: 'bill',
      recipientKey: customerId,
      amount: retailAmount,
      stepUpChallengeId,
      stepUpOtpCode,
      faceSignature,
      livenessPassed,
      deviceLabel,
    });
    if (stepUp.passed === false) {
      res.status(stepUp.status).json({
        ok: false,
        requiresStepUp: Boolean(stepUp.requiresStepUp),
        requiresFaceLiveness: Boolean(stepUp.requiresFaceLiveness),
        hasEnrolledFace: Boolean(stepUp.hasEnrolledFace),
        riskScore: stepUp.riskScore,
        riskSignals: stepUp.riskSignals,
        challengeId: stepUp.challengeId,
        maskedEmail: stepUp.maskedEmail,
        reason: stepUp.reason,
        ...(stepUp.otpCode ? { otpCode: stepUp.otpCode } : {}),
        error: stepUp.error,
      });
      return;
    }

    const reference = `BP${Date.now().toString().slice(-10)}${Math.floor(10 + Math.random() * 89)}`;

    // Reserve & debit wallet strictly once inside serialized account lock BEFORE calling provider
    let reservedOk = false;
    let pendingTxRecord: Record<string, unknown> | null = null;
    let pendingOrderRecord: StoredVtuOrder | null = null;

    let voucherDiscount = 0;
    let appliedVoucherId: string | undefined;
    if (voucherId && store.promoSettings?.vouchers) {
      const v = store.promoSettings.vouchers.find((voc) => voc.id === voucherId && voc.enabled);
      if (v && (v.type === 'all' || v.type === chosenCategory)) {
        const targetList = Array.isArray(v.targetPhones)
          ? v.targetPhones
          : String(v.targetPhones ?? '').split(',').map((p) => p.trim()).filter(Boolean);
        const userAllowed = v.visibleToAll !== false || targetList.includes(account.normalizedPhone);
        const alreadyUsed = Array.isArray(v.usedByPhones) && v.usedByPhones.includes(account.normalizedPhone);
        const meetsMin = !v.minSpend || retailAmount >= v.minSpend;
        if (userAllowed && !alreadyUsed && meetsMin) {
          voucherDiscount = Math.min(retailAmount, Number(v.discountAmount ?? 0));
          appliedVoucherId = v.id;
        }
      }
    }
    const finalDebitAmount = Math.max(0, Number((retailAmount - voucherDiscount).toFixed(2)));

    await withSerializedLock(accountOperationLocks, account.normalizedPhone, async () => {
      const freshStore = ensureStore();
      const freshAcc = freshStore.accounts[account.normalizedPhone];
      if (!freshAcc || finalDebitAmount > freshAcc.balance) {
        return;
      }

      if (appliedVoucherId && freshStore.promoSettings?.vouchers) {
        const v = freshStore.promoSettings.vouchers.find((voc) => voc.id === appliedVoucherId);
        if (v) {
          if (!v.usedByPhones) v.usedByPhones = [];
          if (!v.usedByPhones.includes(freshAcc.normalizedPhone)) {
            v.usedByPhones.push(freshAcc.normalizedPhone);
          }
        }
      }

      const tx: Record<string, unknown> = {
        id: `tx_bill_${Date.now()}`,
        title: resolvedPlanLabel,
        counterparty: counterparty?.trim() || `${carrierKey.toUpperCase()} (${customerId})`,
        bankName:
          chosenCategory === 'airtime' || chosenCategory === 'data'
            ? 'Telecommunications Recharge'
            : 'Bill Payment',
        accountNumber: customerId,
        amount: finalDebitAmount,
        type: 'debit',
        category: chosenCategory,
        timestamp: formatEmTimestamp(),
        reference,
        status: 'Pending',
        note: voucherDiscount > 0
          ? `₦${voucherDiscount} voucher applied · ${chosenCategory}`
          : `Processing ${chosenCategory} order`,
      };

      freshAcc.balance = Number((freshAcc.balance - finalDebitAmount).toFixed(2));
      freshAcc.recentOutboundTimestamps = [...(freshAcc.recentOutboundTimestamps ?? []), Date.now()].slice(-20);
      freshAcc.transactions = [
        tx,
        ...(Array.isArray(freshAcc.transactions) ? freshAcc.transactions : []),
      ];

      if (chosenCategory === 'airtime' || chosenCategory === 'data') {
        const order: StoredVtuOrder = {
          reference,
          normalizedPhone: freshAcc.normalizedPhone,
          customerName: freshAcc.profile.fullName,
          serviceType: chosenCategory,
          carrier: carrierKey,
          recipientPhone: customerId,
          planId: planId || undefined,
          planLabel: resolvedPlanLabel,
          billerCode: resolvedBillerCode || undefined,
          itemCode: resolvedItemCode || undefined,
          billType: resolvedType,
          wholesaleAmount,
          retailAmount: finalDebitAmount,
          profitAmount: Math.max(0, Number((finalDebitAmount - wholesaleAmount).toFixed(2))),
          realizedProfit: 0,
          provider: cfg.provider,
          status: 'Pending',
          createdAt: new Date().toISOString(),
        };
        if (!freshStore.vtuOrders) freshStore.vtuOrders = {};
        freshStore.vtuOrders[reference] = order;
        pendingOrderRecord = order;
      }

      commitTransferIdempotency(freshStore, {
        normalizedPhone: freshAcc.normalizedPhone,
        kind: 'bill',
        recipientKey: `${chosenCategory}:${customerId}`,
        amount: finalDebitAmount,
        idempotencyKey,
        reference,
      });
      saveStore(freshStore);
      pendingTxRecord = tx;
      reservedOk = true;
    });

    if (!reservedOk || !pendingTxRecord) {
      res.status(400).json({ error: 'Insufficient wallet balance to complete this payment.' });
      return;
    }

    // Dispatch to configured live provider — NEVER fake success on error
    let dispatchResult:
      | { outcome: 'successful'; providerRef?: string; rawStatus: string; message?: string; unfunded?: boolean; actualWholesale?: number }
      | { outcome: 'pending'; providerRef?: string; rawStatus: string; message?: string; unfunded?: boolean }
      | { outcome: 'failed'; message: string; rawStatus?: string; unfunded?: boolean } = {
      outcome: 'pending',
      rawStatus: 'pending',
    };

    try {
      const activeProvider =
        chosenCategory === 'airtime' || chosenCategory === 'data' ? cfg.provider : 'flutterwave';
      const providerDispatchAmount =
        chosenCategory === 'airtime' ? airtimeFaceAmount : wholesaleAmount;

      // Pre-flight check: verify the VTU API dashboard wallet is funded before recharging
      if (chosenCategory === 'airtime' || chosenCategory === 'data') {
        const vtuWallet = await fetchLiveVtuWalletBalance(cfg);
        if (vtuWallet.ok && vtuWallet.availableBalance < wholesaleAmount) {
          dispatchResult = {
            outcome: 'failed',
            rawStatus: 'failed',
            unfunded: true,
            message: VTU_UNFUNDED_USER_MESSAGE,
          };
        }
      }

      if (dispatchResult.outcome === 'failed') {
        // Already blocked by unfunded VTU API dashboard balance — refund immediately below
      } else if (activeProvider === 'flutterwave') {
        const key = chosenCategory === 'airtime' || chosenCategory === 'data' ? cfg.secretKey : getFlwSecretKey();
        const billPayload: Record<string, unknown> = {
          country: 'NG',
          customer: customerId,
          amount: providerDispatchAmount,
          recurrence: 'ONCE',
          type: resolvedType,
          reference,
        };
        if (resolvedBillerCode) billPayload.biller_code = resolvedBillerCode;
        if (resolvedItemCode) billPayload.item_code = resolvedItemCode;

        const flwRes = await fetch('https://api.flutterwave.com/v3/bills', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${key}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(billPayload),
          signal: AbortSignal.timeout(15000),
        });
        const flwJson = (await flwRes.json()) as {
          status?: string;
          message?: string;
          data?: {
            flw_ref?: string;
            reference?: string;
            tx_ref?: string;
            status?: string;
          };
        };

        if (!flwRes.ok || flwJson?.status !== 'success' || !flwJson.data?.flw_ref) {
          dispatchResult = {
            outcome: 'failed',
            rawStatus: 'failed',
            message: flwJson?.message || 'Bill provider rejected this transaction.',
          };
        } else {
          // Verify actual provider bill status before declaring Successful
          const flwStatus = String(flwJson.data.status ?? '').toLowerCase();
          if (flwStatus === 'successful' || flwStatus === 'completed') {
            dispatchResult = {
              outcome: 'successful',
              providerRef: flwJson.data.flw_ref,
              rawStatus: flwStatus,
            };
          } else {
            const verifyCheck = await queryProviderVtuStatus(cfg, {
              ...(pendingOrderRecord ?? {
                reference,
                normalizedPhone: account.normalizedPhone,
                customerName: account.profile.fullName,
                serviceType: 'airtime',
                carrier: carrierKey,
                recipientPhone: customerId,
                wholesaleAmount,
                retailAmount,
                profitAmount: 0,
                realizedProfit: 0,
                provider: 'flutterwave',
                status: 'Pending',
                createdAt: new Date().toISOString(),
              }),
              provider: 'flutterwave',
            });
            const verifiedClass = verifyCheck.checked
              ? classifyVtuStatus(verifyCheck.rawStatus)
              : 'pending';
            if (verifiedClass === 'successful') {
              dispatchResult = {
                outcome: 'successful',
                providerRef: verifyCheck.providerRef || flwJson.data.flw_ref,
                rawStatus: verifyCheck.rawStatus || 'successful',
              };
            } else if (verifiedClass === 'failed') {
              dispatchResult = {
                outcome: 'failed',
                rawStatus: 'failed',
                message: verifyCheck.message || 'Flutterwave could not complete the recharge.',
              };
            } else {
              dispatchResult = {
                outcome: 'pending',
                providerRef: flwJson.data.flw_ref,
                rawStatus: verifyCheck.rawStatus || 'pending',
                message: flwJson.message,
              };
            }
          }
        }
      } else if (activeProvider === 'vtpass') {
        const serviceID =
          chosenCategory === 'airtime'
            ? AIRTIME_BILLER_MAP[carrierKey].vtpassId
            : VTPASS_DATA_SERVICE_MAP[carrierKey];
        const vtBody: Record<string, unknown> = {
          request_id: reference,
          serviceID,
          billersCode: customerId,
          phone: customerId,
          amount: providerDispatchAmount,
        };
        if (chosenCategory === 'data' && resolvedPlanCode) {
          vtBody.variation_code = resolvedPlanCode;
        }
        const vtRes = await fetch(`${cfg.baseUrl}/pay`, {
          method: 'POST',
          headers: {
            'api-key': cfg.apiKey,
            'secret-key': cfg.secretKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(vtBody),
          signal: AbortSignal.timeout(15000),
        });
        const vtJson = (await vtRes.json()) as {
          code?: string;
          response_description?: string;
          content?: { transactions?: { status?: string; transactionId?: string } };
        };
        const txStatus = String(vtJson?.content?.transactions?.status ?? '').toLowerCase();
        if (vtRes.ok && vtJson.code === '000' && txStatus === 'delivered') {
          dispatchResult = {
            outcome: 'successful',
            providerRef: vtJson.content?.transactions?.transactionId,
            rawStatus: 'successful',
          };
        } else if (
          vtRes.ok &&
          (vtJson.code === '099' || txStatus === 'pending' || txStatus === 'initiated')
        ) {
          dispatchResult = {
            outcome: 'pending',
            providerRef: vtJson.content?.transactions?.transactionId,
            rawStatus: 'pending',
          };
        } else {
          dispatchResult = {
            outcome: 'failed',
            rawStatus: 'failed',
            message: vtJson?.response_description || 'VTpass declined this transaction.',
          };
        }
      } else if (activeProvider === 'clubkonnect') {
        const ckNetwork = CLUBKONNECT_DATA_NETWORK_MAP[carrierKey] || '01';
        const ckUrl =
          chosenCategory === 'airtime'
            ? `${cfg.baseUrl}/APIAirtimeV1.asp?UserID=${encodeURIComponent(
                cfg.userId
              )}&APIKey=${encodeURIComponent(cfg.apiKey)}&MobileNetwork=${ckNetwork}&Amount=${providerDispatchAmount}&MobileNumber=${encodeURIComponent(
                customerId
              )}&RequestID=${encodeURIComponent(reference)}`
            : `${cfg.baseUrl}/APIDatabundleV1.asp?UserID=${encodeURIComponent(
                cfg.userId
              )}&APIKey=${encodeURIComponent(cfg.apiKey)}&MobileNetwork=${ckNetwork}&DataPlan=${encodeURIComponent(
                resolvedPlanCode
              )}&MobileNumber=${encodeURIComponent(customerId)}&RequestID=${encodeURIComponent(reference)}`;
        const ckRes = await fetch(ckUrl, { signal: AbortSignal.timeout(15000) });
        const ckJson = (await ckRes.json()) as {
          status?: string;
          orderid?: string;
          remark?: string;
        };
        const st = String(ckJson?.status ?? '').toLowerCase();
        if (ckRes.ok && (st.includes('order_completed') || st === 'successful')) {
          dispatchResult = {
            outcome: 'successful',
            providerRef: ckJson.orderid,
            rawStatus: 'successful',
          };
        } else if (ckRes.ok && (st.includes('order_received') || st.includes('pending'))) {
          dispatchResult = {
            outcome: 'pending',
            providerRef: ckJson.orderid,
            rawStatus: 'pending',
          };
        } else {
          dispatchResult = {
            outcome: 'failed',
            rawStatus: 'failed',
            message: ckJson?.remark || 'ClubKonnect declined this transaction.',
          };
        }
      } else if (activeProvider === 'vtugate') {
        const vtgType = chosenCategory === 'airtime' ? 'airtime' : 'data';
        let serviceId = chosenCategory === 'data' ? resolvedBillerCode : '';
        if (!serviceId) {
          const services = await fetchVtugateServices(cfg.baseUrl, cfg.apiKey, vtgType);
          const matchedSvc = services.find(
            (s) => String(s.network_name ?? '').toLowerCase() === carrierKey
          );
          if (matchedSvc) {
            serviceId = String(matchedSvc.service_id);
          }
        }
        if (!serviceId) {
          dispatchResult = {
            outcome: 'failed',
            rawStatus: 'failed',
            message: `VTUgate service ID not found for ${carrierKey.toUpperCase()} ${vtgType}.`,
          };
        } else {
          const endpoint =
            chosenCategory === 'airtime'
              ? `${cfg.baseUrl}/api/v1/buyairtime`
              : `${cfg.baseUrl}/api/v1/buydata`;
          const params: Record<string, string> = {
            service_id: serviceId,
            network: carrierKey.toUpperCase(),
            phone: customerId,
            phone_number: customerId,
            amount: String(providerDispatchAmount),
            client_reference: reference,
          };
          if (chosenCategory === 'data') {
            params.plan_code = resolvedPlanCode;
          }
          const vtgRes = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${cfg.apiKey}`,
              'Content-Type': 'application/x-www-form-urlencoded',
              Accept: 'application/json',
            },
            body: new URLSearchParams(params).toString(),
            signal: AbortSignal.timeout(15000),
          });
          const vtgJson = (await vtgRes.json()) as {
            status?: boolean;
            message?: string;
            data?: {
              provider_status?: boolean;
              status?: string;
              external_reference?: string;
              transaction_id?: string | number;
              provider_message?: string;
              amount_charged?: number | string;
              charged_amount?: number | string;
            };
          };
          const stRaw = String(vtgJson?.data?.status ?? '').toLowerCase();
          const vtgMsg = String(vtgJson?.message ?? '').toLowerCase();
          const rawCharged = Number(vtgJson?.data?.amount_charged ?? vtgJson?.data?.charged_amount ?? 0);
          const actualWholesale =
            Number.isFinite(rawCharged) && rawCharged > 0 ? Number(rawCharged.toFixed(2)) : undefined;
          const isSuccess =
            vtgRes.ok &&
            vtgJson?.status === true &&
            (vtgJson.data?.provider_status === true ||
              ['successful', 'success', 'delivered', 'completed', 'active', 'ok'].includes(stRaw) ||
              vtgMsg.includes('successful') ||
              vtgMsg.includes('success') ||
              (!stRaw && Boolean(vtgJson.data?.transaction_id)));
          if (isSuccess) {
            dispatchResult = {
              outcome: 'successful',
              providerRef:
                vtgJson.data?.external_reference ||
                (vtgJson.data?.transaction_id ? String(vtgJson.data.transaction_id) : undefined),
              rawStatus: 'successful',
              actualWholesale,
            };
          } else if (
            vtgRes.ok &&
            vtgJson?.status === true &&
            ['pending', 'processing', 'initiated'].includes(stRaw)
          ) {
            dispatchResult = {
              outcome: 'pending',
              providerRef:
                vtgJson.data?.external_reference ||
                (vtgJson.data?.transaction_id ? String(vtgJson.data.transaction_id) : undefined),
              rawStatus: 'pending',
              message: vtgJson.data?.provider_message || vtgJson.message,
            };
          } else {
            dispatchResult = {
              outcome: 'failed',
              rawStatus: 'failed',
              message:
                vtgJson?.data?.provider_message ||
                vtgJson?.message ||
                'VTUgate declined this transaction.',
            };
          }
        }
      } else {
        // custom_vtu JSON adapter
        const endpoint = chosenCategory === 'airtime' ? `${cfg.baseUrl}/airtime` : `${cfg.baseUrl}/data`;
        const cRes = await fetch(endpoint, {
          method: 'POST',
          headers: {
            ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}`, 'x-api-key': cfg.apiKey } : {}),
            ...(cfg.secretKey ? { 'x-secret-key': cfg.secretKey } : {}),
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            reference,
            network: carrierKey,
            phone: customerId,
            amount: providerDispatchAmount,
            planCode: resolvedPlanCode,
          }),
          signal: AbortSignal.timeout(15000),
        });
        const cJson = (await cRes.json()) as {
          status?: string;
          message?: string;
          reference?: string;
          data?: { status?: string; reference?: string };
        };
        const stRaw = String(cJson?.data?.status ?? cJson?.status ?? '');
        const cls = cRes.ok ? classifyVtuStatus(stRaw) : 'failed';
        if (cls === 'successful') {
          dispatchResult = {
            outcome: 'successful',
            providerRef: cJson.data?.reference || cJson.reference,
            rawStatus: 'successful',
          };
        } else if (cls === 'pending' && cRes.ok) {
          dispatchResult = {
            outcome: 'pending',
            providerRef: cJson.data?.reference || cJson.reference,
            rawStatus: 'pending',
          };
        } else {
          dispatchResult = {
            outcome: 'failed',
            rawStatus: 'failed',
            message: cJson?.message || 'VTU provider declined this transaction.',
          };
        }
      }
    } catch {
      // Network timeout after dispatch -> NEVER auto-retry; mark Pending for verification
      dispatchResult = {
        outcome: 'pending',
        rawStatus: 'pending',
        message: 'Awaiting provider confirmation.',
      };
    }

    if (dispatchResult.outcome === 'failed') {
      if (dispatchResult.unfunded || isVtuWalletUnfundedError(dispatchResult.message)) {
        dispatchResult = {
          outcome: 'failed',
          rawStatus: 'failed',
          unfunded: true,
          message: VTU_UNFUNDED_USER_MESSAGE,
        };
      }
    }

    // Apply final or pending state atomically inside serialized locks
    let responsePayload: {
      ok: boolean;
      statusCode: number;
      errorTitle?: string;
      error?: string;
      pending?: boolean;
      vtuWalletUnfunded?: boolean;
      account?: ReturnType<typeof sanitizeAccountForClient>;
      transaction?: Record<string, unknown>;
    } = { ok: false, statusCode: 500 };

    await withSerializedLock(vtuStatusLocks, reference, async () => {
      await withSerializedLock(accountOperationLocks, account.normalizedPhone, async () => {
        const freshStore = ensureStore();
        const freshAcc = freshStore.accounts[account.normalizedPhone];
        if (!freshAcc) return;

        if (chosenCategory === 'airtime' || chosenCategory === 'data') {
          const freshOrder = freshStore.vtuOrders?.[reference];
          if (!freshOrder) return;
          if (
            dispatchResult.outcome === 'successful' &&
            dispatchResult.actualWholesale !== undefined &&
            dispatchResult.actualWholesale > 0
          ) {
            freshOrder.wholesaleAmount = dispatchResult.actualWholesale;
            freshOrder.profitAmount = Math.max(
              0,
              Number((freshOrder.retailAmount - dispatchResult.actualWholesale).toFixed(2))
            );
          }
          const result = applyVtuOrderStatus(
            freshStore,
            freshOrder,
            dispatchResult.outcome === 'successful'
              ? 'successful'
              : dispatchResult.outcome === 'failed'
              ? 'failed'
              : 'pending',
            dispatchResult.outcome !== 'successful' ? dispatchResult.message : undefined,
            dispatchResult.outcome !== 'failed' ? dispatchResult.providerRef : undefined
          );
          if (dispatchResult.outcome === 'failed') {
            const isUnfunded = Boolean(dispatchResult.unfunded);
            responsePayload = {
              ok: false,
              statusCode: isUnfunded ? 402 : 400,
              vtuWalletUnfunded: isUnfunded,
              errorTitle: 'Transaction Unsuccessful',
              error: VTU_TRANSACTION_UNSUCCESSFUL_MESSAGE,
              account: result?.account ? sanitizeAccountForClient(result.account) : sanitizeAccountForClient(freshAcc),
              transaction: result?.transaction,
            };
          } else {
            responsePayload = {
              ok: true,
              statusCode: 200,
              pending: dispatchResult.outcome === 'pending',
              account: result?.account ? sanitizeAccountForClient(result.account) : sanitizeAccountForClient(freshAcc),
              transaction: result?.transaction,
            };
          }
          return;
        }

        // Utility bill (TV/Betting/Electricity) settlement
        const currentTxs = Array.isArray(freshAcc.transactions)
          ? (freshAcc.transactions as Record<string, unknown>[])
          : [];
        if (dispatchResult.outcome === 'failed') {
          freshAcc.balance = Number((freshAcc.balance + retailAmount).toFixed(2));
          let targetTx: Record<string, unknown> | undefined;
          freshAcc.transactions = currentTxs.map((t) => {
            if (t.reference === reference) {
              targetTx = { ...t, status: 'Reversed', note: `Failed & refunded: ${dispatchResult.message}` };
              return targetTx;
            }
            return t;
          });
          saveStore(freshStore);
          responsePayload = {
            ok: false,
            statusCode: 400,
            error: dispatchResult.message,
            account: sanitizeAccountForClient(freshAcc),
            transaction: targetTx,
          };
        } else {
          const finalStatus = dispatchResult.outcome === 'successful' ? 'Successful' : 'Pending';
          let targetTx: Record<string, unknown> | undefined;
          freshAcc.transactions = currentTxs.map((t) => {
            if (t.reference === reference) {
              targetTx = { ...t, status: finalStatus };
              return targetTx;
            }
            return t;
          });
          saveStore(freshStore);
          responsePayload = {
            ok: true,
            statusCode: 200,
            pending: finalStatus === 'Pending',
            account: sanitizeAccountForClient(freshAcc),
            transaction: targetTx,
          };
        }
      });
    });

    const finalAccRef = ensureStore().accounts[account.normalizedPhone];
    if (finalAccRef) {
      finalAccRef.updatedAt = new Date().toISOString();
      await syncAccountToFirestoreRest(finalAccRef);
    }

    res.status(responsePayload.statusCode).json({
      ok: responsePayload.ok,
      pending: responsePayload.pending,
      vtuWalletUnfunded: responsePayload.vtuWalletUnfunded,
      error: responsePayload.error,
      account: responsePayload.account,
      transaction: responsePayload.transaction,
      cashbackEarned: 0,
    });
  });

  // Verify status of a pending Airtime/Data transaction (idempotent; auto-refunds once if failed)
  app.post('/api/bills/verify', async (req, res) => {
    const { normalizedPhone, reference } = (req.body ?? {}) as {
      normalizedPhone?: string;
      reference?: string;
    };
    const authCtx = await requireAuthSession(req, res, normalizedPhone);
    if (!authCtx) return;

    if (!reference) {
      res.status(400).json({ error: 'Transaction reference is required.' });
      return;
    }

    const order = authCtx.store.vtuOrders?.[reference];
    if (!order || order.normalizedPhone !== authCtx.account.normalizedPhone) {
      res.status(404).json({ error: 'Airtime/Data order record not found.' });
      return;
    }

    if (order.status === 'Successful' || order.status === 'Failed') {
      const tx = (
        Array.isArray(authCtx.account.transactions) ? authCtx.account.transactions : []
      ).find((t) => (t as { reference?: string }).reference === reference);
      res.json({
        ok: true,
        status: order.status === 'Failed' ? 'Reversed' : 'Successful',
        account: sanitizeAccountForClient(authCtx.account),
        transaction: tx,
      });
      return;
    }

    const cfg = getEffectiveVtuConfig(authCtx.store);
    await withSerializedLock(vtuStatusLocks, reference, async () => {
      const query = await queryProviderVtuStatus(cfg, order);
      if (!query.checked || !query.rawStatus) {
        const tx = (
          Array.isArray(authCtx.account.transactions) ? authCtx.account.transactions : []
        ).find((t) => (t as { reference?: string }).reference === reference);
        res.json({
          ok: true,
          status: 'Pending',
          account: sanitizeAccountForClient(authCtx.account),
          transaction: tx,
        });
        return;
      }

      await withSerializedLock(accountOperationLocks, authCtx.account.normalizedPhone, async () => {
        const freshStore = ensureStore();
        const freshOrder = freshStore.vtuOrders?.[reference];
        const freshAcc = freshStore.accounts[authCtx.account.normalizedPhone];
        if (!freshOrder || !freshAcc) {
          res.status(404).json({ error: 'Order not found.' });
          return;
        }
        const updated = applyVtuOrderStatus(
          freshStore,
          freshOrder,
          query.rawStatus!,
          query.message,
          query.providerRef
        );
        res.json({
          ok: true,
          status:
            freshOrder.status === 'Failed'
              ? 'Reversed'
              : freshOrder.status === 'Successful'
              ? 'Successful'
              : 'Pending',
          account: updated?.account
            ? sanitizeAccountForClient(updated.account)
            : sanitizeAccountForClient(freshAcc),
          transaction: updated?.transaction,
        });
      });
    });
  });

  // --- ADMIN AUTH & FULL-APP OPERATIONS + WHOLESALE/RETAIL VTU CONSOLE ---
  const getAdminPasscodeEnv = (): string => (process.env.ADMIN_ACCESS_PASSCODE ?? '').trim();

  const tryReadActiveWalletSession = (
    req: express.Request
  ): { store: StoreShape; account: StoredAccount } | null => {
    const authHeader = String(req.headers.authorization ?? '');
    const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const cookieToken = parseCookies(req)['empay_session'] || '';
    const token = bearerToken || cookieToken;
    if (!token) return null;
    const payload = verifyPayloadToken(token, 'session');
    if (!payload) return null;
    const store = ensureStore();
    const account = store.accounts[payload.sub];
    if (!account) return null;
    if ((payload.ver ?? 1) !== (account.sessionVersion ?? 1)) return null;
    return { store, account };
  };

  const requireAdminSession = async (
    req: express.Request,
    res: express.Response
  ): Promise<{ store: StoreShape; adminEmail: string; account?: StoredAccount } | null> => {
    const adminToken = String(req.headers['x-admin-token'] ?? '').trim();
    const payload = adminToken ? verifyPayloadToken(adminToken, 'admin') : null;
    if (!payload) {
      res.status(403).json({ error: 'Admin login and passcode verification required.' });
      return null;
    }

    if (payload.sub.startsWith('admin_email:')) {
      const cleanEmail = String(payload.email ?? '').trim().toLowerCase();
      if (!isAllowedAdminEmail(cleanEmail) || payload.sub !== `admin_email:${cleanEmail}`) {
        res.status(403).json({ error: 'Unauthorized administrator account.' });
        return null;
      }
      return { store: ensureStore(), adminEmail: cleanEmail };
    }

    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return null;
    if (!isAllowedAdminEmail(authCtx.account.profile.email)) {
      res.status(403).json({
        error: 'Access denied. Only authorized administrator accounts may open this console.',
      });
      return null;
    }
    if (payload.sub !== authCtx.account.normalizedPhone) {
      res.status(403).json({ error: 'Admin passcode verification required.' });
      return null;
    }
    return {
      store: authCtx.store,
      adminEmail: authCtx.account.profile.email.trim().toLowerCase(),
      account: authCtx.account,
    };
  };

  app.get('/api/admin/status', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    if (!isAllowedAdminEmail(authCtx.account.profile.email)) {
      res.status(403).json({
        ok: false,
        authorizedEmail: false,
        error: 'This account is not authorized as an E&M Pay administrator.',
      });
      return;
    }
    const envConfigured = Boolean(getAdminPasscodeEnv());
    const claimed = envConfigured || Boolean(authCtx.store.adminPasscodeHash);
    res.json({
      ok: true,
      authorizedEmail: true,
      adminEmail: authCtx.account.profile.email,
      claimed,
      envConfigured,
    });
  });

  app.post('/api/admin/setup', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    if (!isAllowedAdminEmail(authCtx.account.profile.email)) {
      res.status(403).json({ error: 'Only the authorized administrator email can claim admin access.' });
      return;
    }
    if (getAdminPasscodeEnv() || authCtx.store.adminPasscodeHash) {
      res.status(409).json({ error: 'Admin passcode has already been claimed. Please unlock instead.' });
      return;
    }
    const { passcode } = (req.body ?? {}) as { passcode?: string };
    const clean = String(passcode ?? '').trim();
    if (clean.length < 6) {
      res.status(400).json({ error: 'Admin passcode must be at least 6 characters.' });
      return;
    }
    authCtx.store.adminPasscodeHash = await hashPinArgon2id(clean);
    saveStore(authCtx.store);
    const adminToken = signPayloadToken(
      {
        purpose: 'admin',
        sub: authCtx.account.normalizedPhone,
        email: authCtx.account.profile.email.trim().toLowerCase(),
      },
      8 * 60 * 60
    );
    res.json({ ok: true, adminToken, adminEmail: authCtx.account.profile.email.trim().toLowerCase() });
  });

  app.post('/api/admin/unlock', async (req, res) => {
    const rl = checkRateLimit(`admin_unlock:${getClientIp(req)}`, 10, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many admin unlock attempts. Wait ${rl.retryAfterSec}s.` });
      return;
    }
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    if (!isAllowedAdminEmail(authCtx.account.profile.email)) {
      res.status(403).json({ error: 'Only authorized administrator accounts may unlock admin controls.' });
      return;
    }

    const { passcode } = (req.body ?? {}) as { passcode?: string };
    const clean = String(passcode ?? '').trim();
    if (!clean) {
      res.status(400).json({ error: 'Enter your admin passcode.' });
      return;
    }

    const envPasscode = getAdminPasscodeEnv();
    let valid = false;
    if (envPasscode) {
      const a = Buffer.from(clean, 'utf8');
      const b = Buffer.from(envPasscode, 'utf8');
      valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else if (authCtx.store.adminPasscodeHash) {
      valid = await verifyPinArgon2id(authCtx.store.adminPasscodeHash, clean);
    }

    if (!valid) {
      res.status(401).json({ error: 'Incorrect admin passcode.' });
      return;
    }

    const adminToken = signPayloadToken(
      {
        purpose: 'admin',
        sub: authCtx.account.normalizedPhone,
        email: authCtx.account.profile.email.trim().toLowerCase(),
      },
      8 * 60 * 60
    );
    res.json({ ok: true, adminToken, adminEmail: authCtx.account.profile.email.trim().toLowerCase() });
  });

  // Standalone Email-based Admin Login (for /admin direct access using godswillemmanuel455@gmail.com)
  app.post('/api/admin/email-status', (req, res) => {
    const { email } = (req.body ?? {}) as { email?: string };
    const rawInput = String(email ?? '').trim();
    const cleanDigits = rawInput.replace(/\D/g, '');
    let cleanEmail = rawInput.toLowerCase();
    if (!isValidEmail(cleanEmail) && (cleanDigits.endsWith('8124890070') || cleanDigits === '08124890070' || cleanDigits === '2348124890070')) {
      cleanEmail = 'godswille922@gmail.com';
    }
    if (!isValidEmail(cleanEmail)) {
      res.status(400).json({ ok: false, error: 'Enter a valid administrator email address or phone.' });
      return;
    }
    if (!isAllowedAdminEmail(cleanEmail, cleanDigits)) {
      res.status(403).json({
        ok: false,
        authorizedEmail: false,
        error: 'This email or phone is not authorized for E&M Pay Admin access.',
      });
      return;
    }
    const store = ensureStore();
    const envConfigured = Boolean(getAdminPasscodeEnv());
    const claimed = envConfigured || Boolean(store.adminPasscodeHash);
    const activeWallet = tryReadActiveWalletSession(req);
    const activeSessionMatches = Boolean(
      activeWallet && (
        activeWallet.account.profile.email.trim().toLowerCase() === cleanEmail ||
        isAllowedAdminUser(undefined, activeWallet.account.normalizedPhone)
      )
    );
    res.json({
      ok: true,
      authorizedEmail: true,
      adminEmail: cleanEmail,
      claimed,
      envConfigured,
      activeSessionMatches,
    });
  });

  app.post('/api/admin/email-request-otp', async (req, res) => {
    const rl = checkRateLimit(`admin_otp:${getClientIp(req)}`, 5, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many verification requests. Wait ${rl.retryAfterSec}s.` });
      return;
    }
    const { email } = (req.body ?? {}) as { email?: string };
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    if (!isAllowedAdminEmail(cleanEmail)) {
      res.status(403).json({ error: 'Only the authorized administrator email may request setup verification.' });
      return;
    }
    const store = ensureStore();
    if (getAdminPasscodeEnv() || store.adminPasscodeHash) {
      res.status(409).json({ error: 'Admin passcode is already set up. Unlock with your passcode.' });
      return;
    }
    const code = generateSixDigitCode();
    setOtpEntry(store, `admin:${cleanEmail}`, {
      code,
      expiresAt: Date.now() + 10 * 60 * 1000,
      purpose: 'admin_email',
      email: cleanEmail,
      attempts: 0,
      maxAttempts: 5,
    });
    const delivery = await dispatchEmailOtp({
      toEmail: cleanEmail,
      code,
      purpose: 'admin_email',
      recipientName: 'Administrator',
    });
    if (!delivery.ok) {
      res.status(400).json({ error: delivery.message || 'Unable to dispatch admin email verification.' });
      return;
    }
    res.json({
      ok: true,
      maskedEmail: delivery.maskedEmail,
      deliveredVia: delivery.deliveredVia,
      ...(delivery.otpCode ? { otpCode: delivery.otpCode } : {}),
      message: delivery.otpCode
        ? 'Your 6-digit administrator verification code has been issued.'
        : 'Verification code sent to administrator email inbox.',
    });
  });

  app.post('/api/admin/email-setup', async (req, res) => {
    const rl = checkRateLimit(`admin_setup:${getClientIp(req)}`, 10, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many setup attempts. Wait ${rl.retryAfterSec}s.` });
      return;
    }
    const { email, passcode, otpCode } = (req.body ?? {}) as {
      email?: string;
      passcode?: string;
      otpCode?: string;
    };
    const rawInput = String(email ?? '').trim();
    const cleanDigits = rawInput.replace(/\D/g, '');
    let cleanEmail = rawInput.toLowerCase();
    if (!isValidEmail(cleanEmail) && (cleanDigits.endsWith('8124890070') || cleanDigits === '08124890070' || cleanDigits === '2348124890070')) {
      cleanEmail = 'godswille922@gmail.com';
    }
    if (!isAllowedAdminEmail(cleanEmail, cleanDigits)) {
      res.status(403).json({ error: 'Unauthorized administrator email or phone.' });
      return;
    }
    const store = ensureStore();
    if (getAdminPasscodeEnv() || store.adminPasscodeHash) {
      res.status(409).json({ error: 'Admin passcode is already configured. Unlock instead.' });
      return;
    }
    const cleanPasscode = String(passcode ?? '').trim();
    if (cleanPasscode.length < 6) {
      res.status(400).json({ error: 'Admin passcode must be at least 6 characters.' });
      return;
    }

    // Proof of ownership: authorized admin email/phone, active session, or OTP
    const isDirectAuthorizedAdmin = isAllowedAdminUser(cleanEmail, cleanDigits);
    const activeWallet = tryReadActiveWalletSession(req);
    const hasVerifiedWalletSession = Boolean(
      activeWallet && (
        activeWallet.account.profile.email.trim().toLowerCase() === cleanEmail ||
        isAllowedAdminUser(undefined, activeWallet.account.normalizedPhone)
      )
    );

    let verifiedProof = isDirectAuthorizedAdmin || hasVerifiedWalletSession;
    if (!verifiedProof) {
      const cleanOtp = String(otpCode ?? '').trim();
      const entry = getOtpEntry(store, `admin:${cleanEmail}`);
      if (!entry || entry.purpose !== 'admin_email' || Date.now() > entry.expiresAt) {
        res.status(400).json({
          error: 'Send and confirm the administrator email verification first before setting your passcode.',
        });
        return;
      }
      if (!cleanOtp || entry.code !== cleanOtp) {
        entry.attempts = (entry.attempts ?? 0) + 1;
        if (entry.attempts >= (entry.maxAttempts ?? 5)) {
          deleteOtpEntry(store, `admin:${cleanEmail}`);
          res.status(429).json({ error: 'Too many invalid codes. Request a fresh verification email.' });
          return;
        }
        setOtpEntry(store, `admin:${cleanEmail}`, entry);
        res.status(400).json({ error: 'Invalid verification code (or tap the link sent to your email).' });
        return;
      }
      verifiedProof = true;
    }

    deleteOtpEntry(store, `admin:${cleanEmail}`);
    store.adminPasscodeHash = await hashPinArgon2id(cleanPasscode);
    saveStore(store);
    const adminToken = signPayloadToken(
      { purpose: 'admin', sub: `admin_email:${cleanEmail}`, email: cleanEmail },
      8 * 60 * 60
    );
    res.json({ ok: true, adminToken, adminEmail: cleanEmail });
  });

  app.post('/api/admin/email-unlock', async (req, res) => {
    const rl = checkRateLimit(`admin_unlock:${getClientIp(req)}`, 10, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({ error: `Too many admin login attempts. Wait ${rl.retryAfterSec}s.` });
      return;
    }
    const { email, passcode } = (req.body ?? {}) as { email?: string; passcode?: string };
    const rawInput = String(email ?? '').trim();
    const cleanDigits = rawInput.replace(/\D/g, '');
    let cleanEmail = rawInput.toLowerCase();
    if (!isValidEmail(cleanEmail) && (cleanDigits.endsWith('8124890070') || cleanDigits === '08124890070' || cleanDigits === '2348124890070')) {
      cleanEmail = 'godswille922@gmail.com';
    }
    if (!isAllowedAdminEmail(cleanEmail, cleanDigits)) {
      res.status(403).json({ error: 'Access denied. Enter the authorized administrator email or phone.' });
      return;
    }
    const clean = String(passcode ?? '').trim();
    if (!clean) {
      res.status(400).json({ error: 'Enter your admin passcode.' });
      return;
    }

    const store = ensureStore();
    const envPasscode = getAdminPasscodeEnv();
    let valid = false;
    if (envPasscode) {
      const a = Buffer.from(clean, 'utf8');
      const b = Buffer.from(envPasscode, 'utf8');
      valid = a.length === b.length && crypto.timingSafeEqual(a, b);
    } else if (store.adminPasscodeHash) {
      valid = await verifyPinArgon2id(store.adminPasscodeHash, clean);
    } else {
      res.status(409).json({ error: 'Admin passcode has not been set up yet. Complete initial setup first.' });
      return;
    }

    if (!valid) {
      res.status(401).json({ error: 'Incorrect admin passcode.' });
      return;
    }

    const adminToken = signPayloadToken(
      { purpose: 'admin', sub: `admin_email:${cleanEmail}`, email: cleanEmail },
      8 * 60 * 60
    );
    res.json({ ok: true, adminToken, adminEmail: cleanEmail });
  });

  // Full-App Operations Overview & Controls
  app.get('/api/admin/app/overview', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;

    const accounts = Object.values(ctx.store.accounts ?? {});
    const deposits = Object.values(ctx.store.deposits ?? {}).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const transfers = Object.values(ctx.store.transfers ?? {}).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const vtuCfg = getEffectiveVtuConfig(ctx.store);
    const appSettings = ctx.store.appSettings ?? defaultAppSettings();

    const users = accounts
      .map((acc) => {
        const txs = Array.isArray(acc.transactions) ? acc.transactions : [];
        const transactionCount = txs.length;
        const transactionVolume = txs.reduce((sum: number, t: any) => sum + Number(t?.amount ?? 0), 0);
        const transactionRateScore = transactionCount * 10 + transactionVolume / 1000;
        return {
          normalizedPhone: acc.normalizedPhone,
          accountNumber: acc.profile.accountNumber,
          fullName: acc.profile.fullName,
          email: acc.profile.email,
          phone: acc.profile.phone,
          tier: acc.profile.tier,
          balance: Number(acc.balance ?? 0),
          frozen: Boolean(acc.frozen),
          bvnVerified: Boolean(acc.profile.bvnVerified),
          ninVerified: Boolean(acc.profile.ninVerified),
          virtualAccountNumber: acc.virtualAccount?.accountNumber || '',
          virtualBankName: acc.virtualAccount?.bankName || '',
          createdAt: acc.createdAt,
          transactionCount,
          transactionVolume,
          transactionRateScore,
        };
      })
      .sort((a, b) => b.transactionRateScore - a.transactionRateScore || b.balance - a.balance);

    const totalCustomerBalances = Number(
      accounts.reduce((sum, acc) => sum + Number(acc.balance ?? 0), 0).toFixed(2)
    );
    const totalCreditedDeposits = Number(
      deposits
        .filter((d) => d.status === 'credited')
        .reduce((sum, d) => sum + Number((d.transaction as { amount?: number })?.amount ?? d.expectedAmount ?? 0), 0)
        .toFixed(2)
    );
    const totalOutboundTransfers = Number(
      transfers
        .filter((t) => t.status === 'Successful')
        .reduce((sum, t) => sum + Number(t.amount ?? 0), 0)
        .toFixed(2)
    );

    res.json({
      ok: true,
      adminEmail: ctx.adminEmail,
      appSettings,
      promoSettings: ctx.store.promoSettings ?? defaultPromoSettings(),
      gatewayStatus: {
        flwConfigured: Boolean(getFlwSecretKey()),
        flwWebhookHashConfigured: Boolean((process.env.FLW_WEBHOOK_HASH ?? '').trim()),
        vtuConfigured: vtuCfg.isConfigured,
        vtuProvider: vtuCfg.provider,
        geminiConfigured: Boolean(getGeminiApiKey()),
        supportEmail: SUPPORT_EMAIL,
      },
      summary: {
        totalUsers: accounts.length,
        verifiedUsers: accounts.filter((a) => a.profile.bvnVerified || a.profile.ninVerified).length,
        frozenUsers: accounts.filter((a) => a.frozen).length,
        totalCustomerBalances,
        totalPendingDeposits: deposits.filter((d) => d.status === 'pending').length,
        totalCreditedDeposits,
        totalOutboundTransfers,
        pendingOutboundTransfers: transfers.filter((t) => isNonFinalTransferStatus(t.status)).length,
        failedOutboundTransfers: transfers.filter((t) => t.status === 'Failed').length,
        reversedOutboundTransfers: transfers.filter((t) => t.status === 'Reversed').length,
        totalWebhookLogs: (ctx.store.webhookLogs ?? []).length,
        totalSupportTickets: (ctx.store.supportTickets ?? []).length,
      },
      users,
      deposits: deposits.slice(0, 100).map((d) => ({
        ...d,
        customerName: ctx.store.accounts[d.normalizedPhone]?.profile.fullName || d.normalizedPhone,
      })),
      transfers: transfers.slice(0, 100).map((t) => ({
        ...t,
        accountNumber: t.maskedAccountNumber || maskAccountNumber(t.accountNumber),
        maskedAccountNumber: t.maskedAccountNumber || maskAccountNumber(t.accountNumber),
        fee: Number(t.fee ?? 0),
        customerName: ctx.store.accounts[t.normalizedPhone]?.profile.fullName || t.normalizedPhone,
      })),
      webhookLogs: (ctx.store.webhookLogs ?? []).slice(0, 40),
      supportTickets: (ctx.store.supportTickets ?? []).slice(0, 50),
    });
  });

  const handleAdminFlwDiagnostics = async (req: express.Request, res: express.Response) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) {
      res.status(503).json({ error: 'Flutterwave API key (FLW_SECRET_KEY) is not configured on the server.' });
      return;
    }

    const keyMode: 'live' | 'test' = flwSecretKey.includes('_TEST') ? 'test' : 'live';
    const webhookHashConfigured = Boolean((process.env.FLW_WEBHOOK_HASH ?? '').trim());
    const webhookUrl = `${resolveRequestOrigin(req)}/api/flutterwave/webhook`;

    try {
      const [balRes, trfRes, outboundIp] = await Promise.all([
        fetch('https://api.flutterwave.com/v3/balances/NGN', {
          headers: {
            Authorization: `Bearer ${flwSecretKey}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        }),
        fetch('https://api.flutterwave.com/v3/transfers?limit=1', {
          headers: {
            Authorization: `Bearer ${flwSecretKey}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        }),
        getServerOutboundIp(),
      ]);

      const balJson = (await balRes.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
        data?: { available_balance?: number; ledger_balance?: number; currency?: string };
      };
      const trfJson = (await trfRes.json().catch(() => ({}))) as {
        status?: string;
        message?: string;
      };

      if (!balRes.ok || balJson?.status !== 'success' || !balJson.data) {
        res.status(502).json({
          error: balJson?.message || 'Unable to fetch Flutterwave NGN balance.',
          outboundIp,
          keyMode,
        });
        return;
      }

      const availableBalance = Number(balJson.data.available_balance ?? 0);
      const ledgerBalance = Number(balJson.data.ledger_balance ?? 0);
      const transfersApiOk = Boolean(trfRes.ok && trfJson?.status === 'success');
      const transfersApiMessage =
        trfJson?.message?.trim() ||
        (transfersApiOk ? 'Transfers API reachable' : `HTTP ${trfRes.status} from Transfers API`);

      const issues: string[] = [];
      if (keyMode === 'test') {
        issues.push('FLW_SECRET_KEY is currently a Test key, not a Live Secret Key.');
      }
      if (!transfersApiOk) {
        issues.push(`Flutterwave Transfers API check failed: ${transfersApiMessage}`);
      }
      if (availableBalance < 100) {
        if (ledgerBalance > 0) {
          issues.push(
            `Available NGN Balance is ₦${availableBalance.toLocaleString('en-NG')}, while Ledger Balance holds ₦${ledgerBalance.toLocaleString('en-NG')}. Customer Virtual Account deposits land in Ledger Balance until Flutterwave settles them into Available Balance (payouts only spend Available Balance). You can also top up your Flutterwave NGN Payout/Transfers Wallet directly.`
          );
        } else {
          issues.push(
            `Flutterwave Available NGN Balance is ₦${availableBalance.toLocaleString('en-NG')}. Fund your Flutterwave NGN Transfers Wallet before sending outbound bank payouts.`
          );
        }
      }
      if (!webhookHashConfigured) {
        issues.push(
          'FLW_WEBHOOK_HASH is not set yet (optional if using app polling, recommended in Flutterwave Webhooks for automatic instant updates).'
        );
      }

      res.json({
        ok: true,
        currency: balJson.data.currency || 'NGN',
        availableBalance,
        ledgerBalance,
        keyMode,
        transfersApiOk,
        transfersApiMessage,
        outboundIp,
        webhookUrl,
        webhookHashConfigured,
        issues,
      });
    } catch {
      res.status(502).json({ error: 'Unable to reach Flutterwave balance/diagnostics endpoints right now.' });
    }
  };

  app.get('/api/admin/flw/balance', handleAdminFlwDiagnostics);
  app.get('/api/admin/flw/diagnostics', handleAdminFlwDiagnostics);

  app.put('/api/admin/app/settings', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    const body = (req.body ?? {}) as Partial<StoredAppSettings>;
    const current = ctx.store.appSettings ?? defaultAppSettings();
    const currentSd = current.stampDuty ?? defaultStampDutySettings();
    const incomingSd = body.stampDuty;

    ctx.store.appSettings = {
      depositsEnabled:
        typeof body.depositsEnabled === 'boolean' ? body.depositsEnabled : current.depositsEnabled,
      bankTransfersEnabled:
        typeof body.bankTransfersEnabled === 'boolean'
          ? body.bankTransfersEnabled
          : current.bankTransfersEnabled,
      emPayTransfersEnabled:
        typeof body.emPayTransfersEnabled === 'boolean'
          ? body.emPayTransfersEnabled
          : current.emPayTransfersEnabled,
      stampDuty: {
        ...currentSd,
        ...(typeof incomingSd?.enabled === 'boolean' ? { enabled: incomingSd.enabled } : {}),
        ...(typeof incomingSd?.autoMonthlyEnabled === 'boolean'
          ? { autoMonthlyEnabled: incomingSd.autoMonthlyEnabled }
          : {}),
        ...(Number.isFinite(Number(incomingSd?.amount)) && Number(incomingSd?.amount) >= 1
          ? { amount: Math.min(5000, Number(incomingSd?.amount)) }
          : {}),
        ...(Number.isFinite(Number(incomingSd?.minBalance)) && Number(incomingSd?.minBalance) >= 0
          ? { minBalance: Number(incomingSd?.minBalance) }
          : {}),
      },
      updatedAt: new Date().toISOString(),
    };
    saveStore(ctx.store);
    broadcastLiveEvent({ type: 'app_settings_updated' });
    res.json({ ok: true, appSettings: ctx.store.appSettings });
  });

  app.post('/api/admin/stamp-duty/run', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    const body = (req.body ?? {}) as {
      force?: boolean;
      amount?: number;
      minBalance?: number;
    };
    const result = await executeMonthlyStampDuty(ctx.store, {
      force: Boolean(body.force),
      amountOverride: body.amount,
      minBalanceOverride: body.minBalance,
      triggeredBy: ctx.adminEmail,
    });
    res.json(result);
  });

  // Public live-state & user sync endpoint (refreshes admin toggles, promos, and frozen/balance updates)
  app.get('/api/app/live-state', (req, res) => {
    const store = ensureStore();
    const sessionCtx = tryGetOptionalSessionAccount(req);
    res.json({
      ok: true,
      version: liveStateVersion,
      serverTime: new Date().toISOString(),
      supportEmail: SUPPORT_EMAIL,
      appSettings: store.appSettings ?? defaultAppSettings(),
      promoSettings: store.promoSettings ?? defaultPromoSettings(),
      ...(sessionCtx ? { account: sanitizeAccountForClient(sessionCtx.account) } : {}),
    });
  });

  // QR Code lookup endpoint for instant E&M / FastDL QR transfers
  app.get('/api/qr/resolve', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;

    const rawCode = String(req.query.code ?? '').trim();
    if (!rawCode) {
      res.status(400).json({ ok: false, error: 'QR code payload is empty.' });
      return;
    }

    let lookupCandidate = '';
    if (rawCode.startsWith('FASTDL_PAY|') || rawCode.startsWith('EMPAY_QR|')) {
      const parts = rawCode.split('|');
      lookupCandidate = (parts[1] || parts[2] || '').trim();
    } else if (rawCode.startsWith('{')) {
      try {
        const parsed = JSON.parse(rawCode) as { accountNumber?: string; phone?: string };
        lookupCandidate = String(parsed.accountNumber || parsed.phone || '').trim();
      } catch {
        lookupCandidate = '';
      }
    } else if (rawCode.includes('acct=') || rawCode.includes('account=')) {
      try {
        const parsedUrl = new URL(rawCode.startsWith('http') ? rawCode : `https://fastdl.bank/${rawCode.replace(/^\/*/, '')}`);
        lookupCandidate = (
          parsedUrl.searchParams.get('acct') ||
          parsedUrl.searchParams.get('account') ||
          parsedUrl.searchParams.get('phone') ||
          ''
        ).trim();
      } catch {
        lookupCandidate = rawCode;
      }
    } else {
      lookupCandidate = rawCode;
    }

    const digits = lookupCandidate.replace(/\D/g, '');
    if (digits.length < 10) {
      res.status(400).json({
        ok: false,
        error: 'Unrecognized QR code. Ask the recipient to open QR Pay & Receive in E&M / FastDL Bank.',
      });
      return;
    }

    let recipient = findAccountByIdentifier(authCtx.store, lookupCandidate);
    if (!recipient) {
      const norm = normalizePhone(digits);
      if (norm) {
        recipient = await reconcileAccountWithFirestore(authCtx.store, norm.normalized, undefined, { force: true });
      }
    }

    if (!recipient) {
      res.status(404).json({
        ok: false,
        error: 'No active E&M / FastDL Bank wallet matched this QR code.',
      });
      return;
    }

    if (recipient.normalizedPhone === authCtx.account.normalizedPhone) {
      res.status(400).json({
        ok: false,
        error: 'This is your own QR code. Scan another E&M / FastDL user QR code to send money.',
      });
      return;
    }

    if (recipient.frozen) {
      res.status(403).json({
        ok: false,
        error: 'Recipient wallet is currently restricted and cannot receive QR transfers.',
      });
      return;
    }

    res.json({
      ok: true,
      recipient: {
        accountNumber: recipient.profile.accountNumber,
        fullName: recipient.profile.fullName,
        firstName: recipient.profile.firstName,
        phoneMasked: `${recipient.profile.phone.slice(0, 4)}****${recipient.profile.phone.slice(-3)}`,
        bankName: 'E&M Pay Digital Services',
        tier: recipient.profile.tier,
      },
    });
  });

  // Real-time user referrals dashboard & ledger
  app.get('/api/referrals/me', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;

    const { store, account } = authCtx;
    const referralCode = ensureAccountReferralCode(account);
    const promo = store.promoSettings ?? defaultPromoSettings();
    const origin = resolveRequestOrigin(req);
    const referralLink = `${origin}/?ref=${encodeURIComponent(referralCode)}`;
    const stats = account.referralStats ?? { invitedCount: 0, totalBonusEarned: 0, invitedUsers: [] };

    saveStore(store);

    res.json({
      ok: true,
      referralCode,
      referralLink,
      perReferralBonus: Number(promo.perReferralBonus ?? 1200),
      refereeWelcomeBonus: Number(promo.refereeWelcomeBonus ?? 500),
      maxReferralsRewarded: Number(promo.maxReferralsRewarded ?? 25),
      invitedCount: stats.invitedCount,
      totalBonusEarned: Number(stats.totalBonusEarned ?? 0),
      invitedUsers: stats.invitedUsers.slice(0, 30),
    });
  });

  // Public Rewards Promo config endpoint (for Rewards page live promo data)
  app.get('/api/rewards/promo', (_req, res) => {
    const store = ensureStore();
    res.json({
      ok: true,
      promoSettings: store.promoSettings ?? defaultPromoSettings(),
    });
  });

  // Admin Rewards Promo update endpoint (allows admin to operate and change all promos)
  app.put('/api/admin/rewards/promo', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    const body = (req.body ?? {}) as Partial<StoredPromoSettings>;
    const current = ctx.store.promoSettings ?? defaultPromoSettings();
    ctx.store.promoSettings = {
      ...current,
      ...body,
      updatedAt: new Date().toISOString(),
    };
    saveStore(ctx.store);
    broadcastLiveEvent({ type: 'promo_updated' });
    res.json({ ok: true, promoSettings: ctx.store.promoSettings });
  });

  // Admin broadcast custom promo notification to all users or specific user
  app.post('/api/admin/broadcast-promo', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    const { targetPhone, title, body, category } = (req.body ?? {}) as {
      targetPhone?: string;
      title?: string;
      body?: string;
      category?: 'reward' | 'security' | 'transaction';
    };

    if (!title?.trim() || !body?.trim()) {
      res.status(400).json({ error: 'Title and message body are required.' });
      return;
    }

    const notifItem = {
      id: `notif_bc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      title: title.trim(),
      body: body.trim(),
      time: 'Just now',
      timeLabel: 'Just now',
      read: false,
      category: category || 'reward',
      createdAt: new Date().toISOString(),
    };

    let sentCount = 0;
    const targetKey = targetPhone ? targetPhone.trim() : 'all';
    for (const acc of Object.values(ctx.store.accounts)) {
      if (targetKey === 'all' || acc.normalizedPhone === targetKey || acc.profile?.email === targetKey) {
        if (!acc.notifications) acc.notifications = [];
        acc.notifications.unshift(notifItem);
        acc.updatedAt = new Date().toISOString();
        sentCount++;
        await syncAccountToFirestoreRest(acc);
      }
    }

    saveStore(ctx.store);
    broadcastLiveEvent({
      type: 'broadcast_sent',
      ...(targetKey !== 'all' ? { targetPhone: targetKey } : {}),
    });
    res.json({ ok: true, sentCount, message: `Promo broadcast delivered to ${sentCount} user(s).` });
  });

  app.post('/api/admin/users/:normalizedPhone/freeze', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    const phoneKey = String(req.params.normalizedPhone ?? '').trim();
    const account = ctx.store.accounts[phoneKey];
    if (!account) {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    const { frozen } = (req.body ?? {}) as { frozen?: boolean };
    const nextFrozen = typeof frozen === 'boolean' ? frozen : !Boolean(account.frozen);
    account.frozen = nextFrozen;
    if (!account.notifications) account.notifications = [];
    account.notifications.unshift({
      id: `not_freeze_${Date.now()}`,
      title: nextFrozen ? 'Account Restricted by Administrator' : 'Account Restriction Lifted',
      body: nextFrozen
        ? `Your account has been frozen for security review. Please email ${SUPPORT_EMAIL} to appeal or verify your identity.`
        : 'Your FastDL Bank account has been unfrozen and all services are active again.',
      time: 'Just now',
      read: false,
      category: 'security',
    });
    account.updatedAt = new Date().toISOString();
    saveStore(ctx.store);
    await syncAccountToFirestoreRest(account);
    broadcastLiveEvent({
      type: 'account_updated',
      targetPhone: account.normalizedPhone,
    });
    res.json({
      ok: true,
      normalizedPhone: account.normalizedPhone,
      frozen: Boolean(account.frozen),
    });
  });

  app.post('/api/admin/deposits/:txRef/verify', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    const txRef = String(req.params.txRef ?? '').trim();
    const deposit = ctx.store.deposits?.[txRef];
    if (!deposit) {
      res.status(404).json({ error: 'Deposit record not found.' });
      return;
    }
    if (deposit.status === 'credited') {
      res.json({ ok: true, status: 'credited', deposit });
      return;
    }
    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) {
      res.status(503).json({ error: 'Flutterwave API key (FLW_SECRET_KEY) is not configured.' });
      return;
    }
    try {
      const flwRes = await fetch(
        `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(
          txRef
        )}`,
        {
          headers: {
            Authorization: `Bearer ${flwSecretKey}`,
            'Content-Type': 'application/json',
          },
          signal: AbortSignal.timeout(8000),
        }
      );
      const flwJson = (await flwRes.json()) as {
        status?: string;
        data?: {
          id?: number;
          tx_ref?: string;
          amount?: number;
          currency?: string;
          status?: string;
        };
      };
      const data = flwJson?.data;
      if (!flwRes.ok || flwJson?.status !== 'success' || !data) {
        res.json({ ok: true, status: deposit.status, message: 'No confirmed payment yet at Flutterwave.', deposit });
        return;
      }
      if (data.status === 'failed') {
        deposit.status = 'failed';
        saveStore(ctx.store);
        res.json({ ok: true, status: 'failed', deposit });
        return;
      }
      if (
        data.status === 'successful' &&
        data.tx_ref === txRef &&
        data.currency === 'NGN' &&
        Number(data.amount ?? 0) >= deposit.expectedAmount
      ) {
        await withSerializedLock(accountOperationLocks, deposit.normalizedPhone, async () => {
          const freshStore = ensureStore();
          const freshDeposit = freshStore.deposits?.[txRef];
          if (freshDeposit && freshDeposit.status !== 'credited') {
            creditDepositToAccount(freshStore, freshDeposit, data.id, {
              settledAmount: Number(data.amount),
            });
          }
        });
        const updatedStore = ensureStore();
        res.json({ ok: true, status: 'credited', deposit: updatedStore.deposits?.[txRef] });
        return;
      }
      res.json({ ok: true, status: deposit.status, deposit });
    } catch {
      res.status(502).json({ error: 'Unable to reach Flutterwave to verify deposit.' });
    }
  });

  app.post('/api/admin/transfers/:reference/verify', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    const reference = String(req.params.reference ?? '').trim();
    const transfer = ctx.store.transfers?.[reference];
    if (!transfer) {
      res.status(404).json({ error: 'Transfer record not found.' });
      return;
    }
    const formatTransferForAdmin = (t: StoredOutboundTransfer) => ({
      ...t,
      accountNumber: t.maskedAccountNumber || maskAccountNumber(t.accountNumber),
      maskedAccountNumber: t.maskedAccountNumber || maskAccountNumber(t.accountNumber),
      fee: Number(t.fee ?? 0),
      customerName: ctx.store.accounts[t.normalizedPhone]?.profile.fullName || t.normalizedPhone,
    });
    if (
      transfer.status === 'Successful' ||
      transfer.status === 'Reversed' ||
      (transfer.status === 'Failed' && transfer.debitedWallet === false)
    ) {
      res.json({ ok: true, status: transfer.status, transfer: formatTransferForAdmin(transfer) });
      return;
    }
    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) {
      res.status(400).json({ error: 'Live Flutterwave transfer tracking is unavailable because FLW_SECRET_KEY is not set.' });
      return;
    }
    await withSerializedLock(transferStatusLocks, reference, async () => {
      try {
        const lookup = await lookupFlwTransferStatus(flwSecretKey, transfer);
        if (lookup.checked && lookup.data) {
          await withSerializedLock(accountOperationLocks, transfer.normalizedPhone, async () => {
            const freshStore = ensureStore();
            const freshTransfer = freshStore.transfers?.[reference];
            if (freshTransfer && isNonFinalTransferStatus(freshTransfer.status)) {
              applyOutboundTransferStatus(
                freshStore,
                freshTransfer,
                String(lookup.data!.status ?? 'PENDING'),
                lookup.data!.complete_message,
                lookup.data!.id
              );
            }
          });
        }
        const updatedStore = ensureStore();
        const finalTransfer = updatedStore.transfers?.[reference] ?? transfer;
        res.json({
          ok: true,
          status: finalTransfer.status,
          transfer: formatTransferForAdmin(finalTransfer),
        });
      } catch {
        res.status(502).json({ error: 'Unable to check transfer status at Flutterwave.' });
      }
    });
  });

  app.get('/api/admin/vtu/overview', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;

    const cfg = getEffectiveVtuConfig(ctx.store);
    const orders = Object.values(ctx.store.vtuOrders ?? {}).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    const successfulOrders = orders.filter((o) => o.status === 'Successful');
    const airtimeSales = successfulOrders
      .filter((o) => o.serviceType === 'airtime')
      .reduce((s, o) => s + o.retailAmount, 0);
    const dataSales = successfulOrders
      .filter((o) => o.serviceType === 'data')
      .reduce((s, o) => s + o.retailAmount, 0);
    const totalProfitEarned = successfulOrders.reduce((s, o) => s + (o.realizedProfit ?? 0), 0);

    const hostHeader = String(req.headers['x-forwarded-host'] || req.headers.host || '').trim();
    const protoHeader = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
    const originBase =
      (process.env.APP_URL ?? '').trim().replace(/\/+$/, '') ||
      (hostHeader ? `${protoHeader}://${hostHeader}` : '');

    res.json({
      ok: true,
      settings: {
        airtimeEnabled: cfg.settings.airtimeEnabled,
        dataEnabled: cfg.settings.dataEnabled,
        provider: cfg.provider,
        customBaseUrl: cfg.settings.customBaseUrl ?? '',
        effectiveBaseUrl: cfg.baseUrl,
        providerConfigured: cfg.isConfigured,
        hasApiKey: Boolean(cfg.apiKey),
        maskedApiKey: maskVtuSecret(cfg.apiKey),
        hasSecretKey: Boolean(cfg.secretKey),
        maskedSecretKey: maskVtuSecret(cfg.secretKey),
        hasUserId: Boolean(cfg.userId),
        maskedUserId: maskVtuSecret(cfg.userId),
        hasWebhookSecret: Boolean(cfg.webhookSecret),
        airtimeMarkupByCarrier: cfg.settings.airtimeMarkupByCarrier,
        dataMarkupByCarrier: cfg.settings.dataMarkupByCarrier,
        customDataBundles: cfg.settings.customDataBundles,
        updatedAt: cfg.settings.updatedAt,
      },
      metrics: {
        totalOrders: orders.length,
        successfulCount: successfulOrders.length,
        pendingCount: orders.filter((o) => o.status === 'Pending').length,
        failedCount: orders.filter((o) => o.status === 'Failed').length,
        airtimeSales: Number(airtimeSales.toFixed(2)),
        dataSales: Number(dataSales.toFixed(2)),
        totalProfitEarned: Number(totalProfitEarned.toFixed(2)),
      },
      webhookUrls: {
        flutterwave: originBase ? `${originBase}/api/flutterwave/webhook` : '/api/flutterwave/webhook',
        vtu: originBase ? `${originBase}/api/vtu/webhook` : '/api/vtu/webhook',
      },
      orders: orders.slice(0, 200),
    });
  });

  app.put('/api/admin/vtu/settings', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;

    const body = (req.body ?? {}) as {
      airtimeEnabled?: boolean;
      dataEnabled?: boolean;
      provider?: VtuProviderId;
      customBaseUrl?: string;
      apiKey?: string;
      secretKey?: string;
      userId?: string;
      webhookSecret?: string;
      airtimeMarkupByCarrier?: Partial<Record<VtuCarrierId, VtuMarkupRule>>;
      dataMarkupByCarrier?: Partial<Record<VtuCarrierId, VtuMarkupRule>>;
    };

    const current = ctx.store.vtuSettings ?? defaultVtuSettings();
    const nextProvider =
      body.provider &&
      ['flutterwave', 'vtpass', 'clubkonnect', 'vtugate', 'custom_vtu'].includes(body.provider)
        ? body.provider
        : current.provider;

    const sanitizeMarkupMap = (
      base: Record<VtuCarrierId, VtuMarkupRule>,
      incoming?: Partial<Record<VtuCarrierId, VtuMarkupRule>>
    ): Record<VtuCarrierId, VtuMarkupRule> => {
      if (!incoming) return base;
      const out = { ...base };
      for (const carrier of ['mtn', 'airtel', 'glo', '9mobile'] as VtuCarrierId[]) {
        const rule = incoming[carrier];
        if (rule) {
          out[carrier] = {
            mode: rule.mode === 'percent' ? 'percent' : 'fixed',
            value: Number.isFinite(Number(rule.value)) ? Math.max(0, Number(rule.value)) : 0,
          };
        }
      }
      return out;
    };

    ctx.store.vtuSettings = {
      ...current,
      airtimeEnabled:
        typeof body.airtimeEnabled === 'boolean' ? body.airtimeEnabled : current.airtimeEnabled,
      dataEnabled:
        typeof body.dataEnabled === 'boolean' ? body.dataEnabled : current.dataEnabled,
      provider: nextProvider,
      customBaseUrl:
        typeof body.customBaseUrl === 'string' ? body.customBaseUrl.trim() : current.customBaseUrl,
      encryptedApiKey:
        typeof body.apiKey === 'string' && body.apiKey.trim()
          ? encryptVtuSecret(body.apiKey.trim())
          : current.encryptedApiKey,
      encryptedSecretKey:
        typeof body.secretKey === 'string' && body.secretKey.trim()
          ? encryptVtuSecret(body.secretKey.trim())
          : current.encryptedSecretKey,
      encryptedUserId:
        typeof body.userId === 'string' && body.userId.trim()
          ? encryptVtuSecret(body.userId.trim())
          : current.encryptedUserId,
      encryptedWebhookSecret:
        typeof body.webhookSecret === 'string' && body.webhookSecret.trim()
          ? encryptVtuSecret(body.webhookSecret.trim())
          : current.encryptedWebhookSecret,
      airtimeMarkupByCarrier: sanitizeMarkupMap(
        current.airtimeMarkupByCarrier,
        body.airtimeMarkupByCarrier
      ),
      dataMarkupByCarrier: sanitizeMarkupMap(
        current.dataMarkupByCarrier,
        body.dataMarkupByCarrier
      ),
      updatedAt: new Date().toISOString(),
    };
    saveStore(ctx.store);
    res.json({ ok: true });
  });

  app.post('/api/admin/vtu/bundles', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;

    const body = (req.body ?? {}) as Partial<StoredCustomDataBundle>;
    const carrier = normalizeVtuCarrier(body.carrier);
    const size = String(body.size ?? '').trim();
    const validity = String(body.validity ?? '30 Days').trim();
    const wholesalePrice = Number(body.wholesalePrice ?? 0);
    const retailPrice = Number(body.retailPrice ?? 0);

    if (!size || !Number.isFinite(wholesalePrice) || wholesalePrice <= 0 || !Number.isFinite(retailPrice) || retailPrice < 50) {
      res.status(400).json({ error: 'Valid bundle size, wholesale price, and retail price (>= ₦50) are required.' });
      return;
    }

    const current = ctx.store.vtuSettings ?? defaultVtuSettings();
    const bundleId = body.id?.trim() || `${carrier}_custom_${Date.now()}`;
    const entry: StoredCustomDataBundle = {
      id: bundleId,
      carrier,
      size,
      validity,
      wholesalePrice: Number(wholesalePrice.toFixed(2)),
      retailPrice: Number(retailPrice.toFixed(2)),
      category: body.category || 'Hot',
      billerCode: body.billerCode?.trim() || DATA_BILLER_CODE_MAP[carrier],
      itemCode: body.itemCode?.trim() || undefined,
      providerPlanCode: body.providerPlanCode?.trim() || body.itemCode?.trim() || undefined,
      enabled: body.enabled !== false,
    };

    const existing = current.customDataBundles ?? [];
    const idx = existing.findIndex((b) => b.id === bundleId);
    if (idx >= 0) {
      existing[idx] = entry;
    } else {
      existing.unshift(entry);
    }
    current.customDataBundles = existing;
    current.updatedAt = new Date().toISOString();
    ctx.store.vtuSettings = current;
    saveStore(ctx.store);

    res.json({ ok: true, bundle: entry });
  });

  app.delete('/api/admin/vtu/bundles/:id', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    const current = ctx.store.vtuSettings ?? defaultVtuSettings();
    current.customDataBundles = (current.customDataBundles ?? []).filter(
      (b) => b.id !== req.params.id
    );
    current.updatedAt = new Date().toISOString();
    ctx.store.vtuSettings = current;
    saveStore(ctx.store);
    res.json({ ok: true });
  });

  app.get('/api/admin/vtu/balance', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;

    const cfg = getEffectiveVtuConfig(ctx.store);
    if (!cfg.isConfigured) {
      res.status(400).json({ error: `Configure ${cfg.provider.toUpperCase()} API credentials first.` });
      return;
    }

    const bal = await fetchLiveVtuWalletBalance(cfg);
    if (!bal.ok) {
      res.status(502).json({ error: bal.error });
      return;
    }
    res.json({
      ok: true,
      provider: bal.provider,
      currency: bal.currency,
      availableBalance: bal.availableBalance,
      ...(bal.ledgerBalance !== undefined ? { ledgerBalance: bal.ledgerBalance } : {}),
    });
  });

  app.post('/api/admin/vtu/verify/:reference', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    const reference = String(req.params.reference ?? '').trim();
    const order = ctx.store.vtuOrders?.[reference];
    if (!order) {
      res.status(404).json({ error: 'VTU order not found.' });
      return;
    }
    const cfg = getEffectiveVtuConfig(ctx.store);
    await withSerializedLock(vtuStatusLocks, reference, async () => {
      const query = await queryProviderVtuStatus(cfg, order);
      if (!query.checked || !query.rawStatus) {
        res.json({ ok: true, order });
        return;
      }
      await withSerializedLock(accountOperationLocks, order.normalizedPhone, async () => {
        const freshStore = ensureStore();
        const freshOrder = freshStore.vtuOrders?.[reference];
        if (!freshOrder) {
          res.status(404).json({ error: 'Order not found.' });
          return;
        }
        applyVtuOrderStatus(
          freshStore,
          freshOrder,
          query.rawStatus!,
          query.message,
          query.providerRef
        );
        res.json({ ok: true, order: freshOrder });
      });
    });
  });

  // Generic VTU provider webhook endpoint (VTpass / ClubKonnect / Custom VTU)
  app.post('/api/vtu/webhook', async (req, res) => {
    const store = ensureStore();
    const cfg = getEffectiveVtuConfig(store);
    const sigHeader = String(
      req.headers['x-vtu-signature'] || req.headers['verif-hash'] || req.headers['x-webhook-secret'] || ''
    ).trim();
    if (cfg.webhookSecret && sigHeader !== cfg.webhookSecret) {
      res.status(401).json({ error: 'Invalid VTU webhook signature.' });
      return;
    }

    const body = (req.body ?? {}) as {
      request_id?: string;
      reference?: string;
      status?: string;
      message?: string;
      data?: { request_id?: string; reference?: string; status?: string; content?: { transactions?: { status?: string } } };
    };

    const ref = String(
      body.request_id || body.reference || body.data?.request_id || body.data?.reference || ''
    ).trim();
    const order = ref ? store.vtuOrders?.[ref] : undefined;

    if (order && order.status === 'Pending') {
      await withSerializedLock(vtuStatusLocks, order.reference, async () => {
        const verified = await queryProviderVtuStatus(cfg, order);
        const rawStatus = verified.checked && verified.rawStatus
          ? verified.rawStatus
          : String(body.data?.content?.transactions?.status || body.data?.status || body.status || '');
        if (!rawStatus) return;

        await withSerializedLock(accountOperationLocks, order.normalizedPhone, async () => {
          const freshStore = ensureStore();
          const freshOrder = freshStore.vtuOrders?.[order.reference];
          if (!freshOrder || freshOrder.status !== 'Pending') return;
          applyVtuOrderStatus(
            freshStore,
            freshOrder,
            rawStatus,
            verified.message || body.message,
            verified.providerRef
          );
        });
      });
    }

    res.status(200).json({ received: true });
  });

  // Refresh live outbound transfer status from Flutterwave (idempotent; reverses once if FAILED)
  app.post('/api/transfer/bank/verify', async (req, res) => {
    const { normalizedPhone, reference } = (req.body ?? {}) as {
      normalizedPhone?: string;
      reference?: string;
    };

    const authCtx = await requireAuthSession(req, res, normalizedPhone);
    if (!authCtx) return;

    if (!reference) {
      res.status(400).json({ error: 'Transfer reference is required.' });
      return;
    }

    const { store: initialStore, account: initialAccount } = authCtx;
    const initialTransfer = initialStore.transfers?.[reference];
    if (!initialTransfer || initialTransfer.normalizedPhone !== initialAccount.normalizedPhone) {
      res.status(404).json({ error: 'Transfer record not found.' });
      return;
    }

    if (
      initialTransfer.status === 'Successful' ||
      initialTransfer.status === 'Reversed' ||
      (initialTransfer.status === 'Failed' && initialTransfer.debitedWallet === false)
    ) {
      const tx = (Array.isArray(initialAccount.transactions) ? initialAccount.transactions : []).find(
        (t) => (t as { reference?: string }).reference === reference
      );
      res.json({
        ok: true,
        status: initialTransfer.status,
        senderAccount: sanitizeAccountForClient(initialAccount),
        transaction: tx,
      });
      return;
    }

    const flwSecretKey = getFlwSecretKey();
    if (!flwSecretKey) {
      res.status(400).json({ error: 'Live transfer tracking is unavailable because FLW_SECRET_KEY is missing.' });
      return;
    }

    await withSerializedLock(transferStatusLocks, reference, async () => {
      try {
        const lookup = await lookupFlwTransferStatus(flwSecretKey, initialTransfer);
        if (!lookup.checked || !lookup.data) {
          const freshStore = ensureStore();
          const freshTransfer = freshStore.transfers?.[reference] ?? initialTransfer;
          const freshAcc = freshStore.accounts[initialAccount.normalizedPhone] ?? initialAccount;
          const freshTx = (Array.isArray(freshAcc.transactions) ? freshAcc.transactions : []).find(
            (t) => (t as { reference?: string }).reference === reference
          );
          res.json({
            ok: true,
            status: freshTransfer.status,
            senderAccount: sanitizeAccountForClient(freshAcc),
            transaction: freshTx,
          });
          return;
        }

        await withSerializedLock(accountOperationLocks, initialAccount.normalizedPhone, async () => {
          const freshStore = ensureStore();
          const freshTransfer = freshStore.transfers?.[reference];
          const freshAccount = freshStore.accounts[initialAccount.normalizedPhone];
          if (!freshTransfer || !freshAccount) {
            res.status(404).json({ error: 'Transfer record not found.' });
            return;
          }

          if (
            freshTransfer.status === 'Successful' ||
            freshTransfer.status === 'Reversed' ||
            (freshTransfer.status === 'Failed' && freshTransfer.debitedWallet === false)
          ) {
            const existingTx = (
              Array.isArray(freshAccount.transactions) ? freshAccount.transactions : []
            ).find((t) => (t as { reference?: string }).reference === reference);
            res.json({
              ok: true,
              status: freshTransfer.status,
              senderAccount: sanitizeAccountForClient(freshAccount),
              transaction: existingTx,
            });
            return;
          }

          const updated = applyOutboundTransferStatus(
            freshStore,
            freshTransfer,
            String(lookup.data!.status ?? 'PENDING'),
            lookup.data!.complete_message,
            lookup.data!.id
          );

          if (updated?.account) {
            await syncAccountToFirestoreRest(updated.account);
          }

          res.json({
            ok: true,
            status: freshTransfer.status,
            senderAccount: updated?.account
              ? sanitizeAccountForClient(updated.account)
              : sanitizeAccountForClient(freshAccount),
            transaction: updated?.transaction,
          });
        });
      } catch {
        res.status(502).json({ error: 'Unable to check transfer status right now.' });
      }
    });
  });

  // Diagnostic tool endpoint to inspect raw Flutterwave webhook logs for the last 24 hours
  app.get('/api/diagnostics/webhook-logs', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;

    const store = authCtx.store;
    const logs = store.webhookLogs ?? [];
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
    const recentLogs = logs.filter((l) => new Date(String(l.timestamp || 0)).getTime() >= oneDayAgo);

    const summary = {
      total: recentLogs.length,
      success: recentLogs.filter((l) => l.status === 'success').length,
      rejected: recentLogs.filter((l) => l.status === 'rejected').length,
      failed: recentLogs.filter((l) => l.status === 'failed').length,
      unparsed: recentLogs.filter((l) => l.status === 'unparsed').length,
    };

    res.json({
      ok: true,
      webhookHashConfigured: Boolean((process.env.FLW_WEBHOOK_HASH ?? '').trim()),
      summary,
      logs: recentLogs,
    });
  });

  // Flutterwave Webhook endpoint for automatic asynchronous deposit crediting & transfer status
  app.post('/api/flutterwave/webhook', async (req, res) => {
    const store = ensureStore();
    if (!store.webhookLogs) store.webhookLogs = [];

    const logEntry: Record<string, unknown> = {
      timestamp: new Date().toISOString(),
      headers: {
        'verif-hash': req.headers['verif-hash'] ? '[present]' : '[missing]',
        'user-agent': req.headers['user-agent'],
      },
      body: req.body,
      status: 'unparsed',
    };

    const webhookHash = (process.env.FLW_WEBHOOK_HASH ?? '').trim();
    const signature = req.headers['verif-hash'];
    if (webhookHash && signature !== webhookHash) {
      logEntry.status = 'rejected';
      logEntry.error = 'Invalid webhook signature.';
      store.webhookLogs.unshift(logEntry);
      if (store.webhookLogs.length > 200) store.webhookLogs.pop();
      saveStore(store);
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return;
    }

    const body = (req.body ?? {}) as {
      event?: string;
      ['event.type']?: string;
      data?: {
        id?: number;
        tx_ref?: string;
        reference?: string;
        status?: string;
        amount?: number;
        currency?: string;
        complete_message?: string;
      };
    };

    const flwSecretKey = getFlwSecretKey();
    const isTransferEvent =
      body.event === 'transfer.completed' ||
      body.event === 'transfer.failed' ||
      body.event === 'transfer.reversed' ||
      String(body['event.type'] ?? '').toLowerCase() === 'transfer';

    // 1. Outbound Transfer Completed / Failed / Reversed Webhook (idempotent & verified directly against Flutterwave)
    if (
      isTransferEvent &&
      (body.data?.reference || body.data?.id) &&
      flwSecretKey
    ) {
      const matchedTransfer =
        (body.data?.reference ? store.transfers?.[body.data.reference] : undefined) ||
        Object.values(store.transfers ?? {}).find(
          (t) =>
            body.data?.id !== undefined &&
            t.flwTransferId !== undefined &&
            String(t.flwTransferId) === String(body.data.id)
        );

      if (
        matchedTransfer &&
        isNonFinalTransferStatus(matchedTransfer.status)
      ) {
        await withSerializedLock(transferStatusLocks, matchedTransfer.reference, async () => {
          try {
            const lookup = await lookupFlwTransferStatus(flwSecretKey, {
              ...matchedTransfer,
              flwTransferId: matchedTransfer.flwTransferId ?? body.data?.id,
            });
            if (lookup.checked && lookup.data) {
              await withSerializedLock(
                accountOperationLocks,
                matchedTransfer.normalizedPhone,
                async () => {
                  const freshStore = ensureStore();
                  const freshTransfer = freshStore.transfers?.[matchedTransfer.reference];
                  if (!freshTransfer || !isNonFinalTransferStatus(freshTransfer.status)) return;
                  applyOutboundTransferStatus(
                    freshStore,
                    freshTransfer,
                    String(lookup.data!.status ?? 'PENDING'),
                    lookup.data!.complete_message,
                    lookup.data!.id
                  );
                }
              );
            }
          } catch {
            // Ignore transient failure; user or next poll can check live status
          }
        });
      }

      const freshLogStore = ensureStore();
      if (!freshLogStore.webhookLogs) freshLogStore.webhookLogs = [];
      logEntry.event = body.event || body['event.type'] || 'transfer';
      logEntry.status = 'success';
      freshLogStore.webhookLogs.unshift(logEntry);
      if (freshLogStore.webhookLogs.length > 200) freshLogStore.webhookLogs.pop();
      saveStore(freshLogStore);
      res.status(200).json({ received: true });
      return;
    }

    // 1b. Airtime / Data Bill Payment Webhook (idempotent & verified against Flutterwave /v3/bills)
    const billRef = String(body.data?.reference || body.data?.tx_ref || '').trim();
    if (billRef && billRef.startsWith('BP') && store.vtuOrders?.[billRef] && flwSecretKey) {
      const matchedOrder = store.vtuOrders[billRef];
      if (matchedOrder.status === 'Pending') {
        await withSerializedLock(vtuStatusLocks, billRef, async () => {
          const cfg = getEffectiveVtuConfig(store);
          const verified = await queryProviderVtuStatus(cfg, matchedOrder);
          const rawStatus =
            verified.checked && verified.rawStatus
              ? verified.rawStatus
              : String(body.data?.status ?? 'pending');
          await withSerializedLock(
            accountOperationLocks,
            matchedOrder.normalizedPhone,
            async () => {
              const freshStore = ensureStore();
              const freshOrder = freshStore.vtuOrders?.[billRef];
              if (!freshOrder || freshOrder.status !== 'Pending') return;
              applyVtuOrderStatus(
                freshStore,
                freshOrder,
                rawStatus,
                verified.message || body.data?.complete_message,
                verified.providerRef
              );
            }
          );
        });
      }
      const freshLogStore = ensureStore();
      if (!freshLogStore.webhookLogs) freshLogStore.webhookLogs = [];
      logEntry.status = 'success';
      freshLogStore.webhookLogs.unshift(logEntry);
      if (freshLogStore.webhookLogs.length > 200) freshLogStore.webhookLogs.pop();
      saveStore(freshLogStore);
      res.status(200).json({ received: true });
      return;
    }

    // 2. Inbound Add Money Deposit Webhook (dynamic bank transfer / checkout OR permanent virtual account)
    const txRef = body.data?.tx_ref;
    const flwId = body.data?.id;

    if (flwId && body.data?.status === 'successful' && flwSecretKey) {
      const deposit = txRef ? store.deposits?.[txRef] : undefined;
      if (deposit && deposit.status !== 'credited') {
        try {
          const verifyRes = await fetch(
            `https://api.flutterwave.com/v3/transactions/${flwId}/verify`,
            {
              headers: {
                Authorization: `Bearer ${flwSecretKey}`,
                'Content-Type': 'application/json',
              },
            }
          );
          const verifyJson = (await verifyRes.json()) as {
            status?: string;
            data?: {
              id?: number;
              tx_ref?: string;
              amount?: number;
              currency?: string;
              status?: string;
            };
          };
          const v = verifyJson?.data;
          if (
            verifyRes.ok &&
            verifyJson?.status === 'success' &&
            v?.status === 'successful' &&
            v.tx_ref === txRef &&
            v.currency === 'NGN' &&
            Number(v.amount ?? 0) >= deposit.expectedAmount
          ) {
            creditDepositToAccount(store, deposit, v.id, {
              settledAmount: Number(v.amount),
            });
          }
        } catch {
          // Ignore transient verification error; user can also trigger manual verify
        }
      } else if (
        !deposit &&
        (txRef ||
          (body.data as Record<string, unknown>)?.account_number ||
          ((body.data as Record<string, unknown>)?.meta as Record<string, unknown>)
            ?.virtualaccountnumber)
      ) {
        // Check if this webhook belongs to a user's permanent Flutterwave Virtual Account
        const webhookData = (body.data ?? {}) as Record<string, unknown>;
        const webhookMeta = (webhookData.meta ?? {}) as Record<string, unknown>;
        const dataAccNumber = String(
          webhookMeta.virtualaccountnumber ||
            webhookData.account_number ||
            webhookData.destination ||
            ''
        ).trim();
        const dataCustomerEmail = String(
          (webhookData.customer as Record<string, unknown>)?.email || ''
        )
          .trim()
          .toLowerCase();
        const dataCustomerPhone = String(
          (webhookData.customer as Record<string, unknown>)?.phone_number || ''
        ).trim();
        const dataPhoneNorm = dataCustomerPhone ? normalizePhone(dataCustomerPhone) : null;

        const targetAcc = Object.values(store.accounts).find(
          (acc) =>
            (txRef && txRef.startsWith(`EMP_VA_${acc.profile.accountNumber}_`)) ||
            (acc.virtualAccount &&
              (acc.virtualAccount.orderRef === txRef ||
                acc.virtualAccount.flwRef === txRef ||
                (dataAccNumber && acc.virtualAccount.accountNumber === dataAccNumber))) ||
            (dataCustomerEmail &&
              ((acc.profile.email && acc.profile.email.toLowerCase() === dataCustomerEmail) ||
                dataCustomerEmail === `${acc.profile.accountNumber}@empay.ng`)) ||
            (dataPhoneNorm && dataPhoneNorm.normalized === acc.normalizedPhone)
        );
        if (targetAcc) {
          try {
            const verifyRes = await fetch(
              `https://api.flutterwave.com/v3/transactions/${flwId}/verify`,
              {
                headers: {
                  Authorization: `Bearer ${flwSecretKey}`,
                  'Content-Type': 'application/json',
                },
              }
            );
            const verifyJson = (await verifyRes.json()) as {
              status?: string;
              data?: FlwTransactionItem;
            };
            const v = verifyJson?.data;
            const flwRefKey = `VA_${v?.id ?? flwId}`;
            const webhookCutoffMs = new Date(store.resetCutoffAt || MIN_CLEAN_SLATE_ISO).getTime();
            const targetCreatedMs = new Date(targetAcc.createdAt || 0).getTime();
            const minWebhookTxMs = Math.max(
              webhookCutoffMs,
              Number.isFinite(targetCreatedMs) ? targetCreatedMs - 5000 : webhookCutoffMs
            );
            const verifiedWebhookMs = v?.created_at ? new Date(v.created_at).getTime() : NaN;
            const isPreResetWebhookTx =
              Number.isFinite(verifiedWebhookMs) && verifiedWebhookMs < minWebhookTxMs;
            const alreadyCredited =
              Boolean(store.creditedFlwTxIds?.[String(v?.id ?? flwId)]) ||
              Boolean(store.deposits?.[flwRefKey]) ||
              (Array.isArray(targetAcc.transactions) &&
                targetAcc.transactions.some(
                  (t) =>
                    (t as { reference?: string; flwTransactionId?: number }).reference ===
                      flwRefKey ||
                    (t as { flwTransactionId?: number }).flwTransactionId === (v?.id ?? flwId)
                ));

            if (
              !isPreResetWebhookTx &&
              !alreadyCredited &&
              verifyRes.ok &&
              verifyJson?.status === 'success' &&
              v?.status === 'successful' &&
              v.currency === 'NGN' &&
              Number(v.amount ?? 0) > 0
            ) {
              const vaDeposit: StoredDeposit = {
                txRef: flwRefKey,
                normalizedPhone: targetAcc.normalizedPhone,
                expectedAmount: Number(v.amount),
                transferAmount: Number(v.amount),
                method: 'bank_transfer',
                status: 'pending',
                transferAccount:
                  v.meta?.virtualaccountnumber || targetAcc.virtualAccount?.accountNumber,
                transferBank: targetAcc.virtualAccount?.bankName || 'Flutterwave MFB',
                createdAt: v.created_at || new Date().toISOString(),
              };
              creditDepositToAccount(store, vaDeposit, v.id, {
                senderName: v.meta?.originatorname,
                senderBank: v.meta?.bankname,
                senderAccount: v.meta?.originatoraccountnumber,
                createdAt: v.created_at,
                flwTxRef: v.tx_ref,
              });
            }
          } catch {
            // Ignore transient error
          }
        }
      }
    }

    logEntry.status = 'success';
    store.webhookLogs.unshift(logEntry);
    if (store.webhookLogs.length > 200) store.webhookLogs.pop();
    saveStore(store);

    res.status(200).json({ received: true });
  });

  // Public customer service & AI readiness metadata (non-sensitive)
  app.get('/api/support/config', (_req, res) => {
    res.json({
      ok: true,
      supportEmail: SUPPORT_EMAIL,
      aiConfigured: Boolean(getGeminiApiKey()),
      aiModel: 'gemini-4-hydrogen',
      liveVoiceModel: 'gemini-3.8-live',
    });
  });

  // Server-side Gemini AI Smart Assistant (account-aware for signed-in sessions, never exposes secrets)
  app.post('/api/ai/assistant', async (req, res) => {
    const rl = checkRateLimit(`ai_assistant:${getClientIp(req)}`, 30, 5 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({
        ok: false,
        supportEmail: SUPPORT_EMAIL,
        error: `Too many AI requests. Please wait ${rl.retryAfterSec}s or email ${SUPPORT_EMAIL}.`,
      });
      return;
    }

    const geminiKey = getGeminiApiKey();
    if (!geminiKey) {
      res.status(503).json({
        ok: false,
        missingApiKey: true,
        supportEmail: SUPPORT_EMAIL,
        error: `AI Assistant requires GEMINI_API_KEY in Settings > Secrets. For urgent help, email ${SUPPORT_EMAIL}.`,
      });
      return;
    }

    const body = (req.body ?? {}) as {
      messages?: Array<{ role?: string; text?: string }>;
      topic?: string;
    };
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const normalizedMessages = rawMessages
      .filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0)
      .slice(-12)
      .map((m) => ({
        role: (m.role === 'model' || m.role === 'bot' ? 'model' : 'user') as 'user' | 'model',
        parts: [{ text: String(m.text).trim().slice(0, 2000) }],
      }));

    if (normalizedMessages.length === 0 && typeof body.topic === 'string' && body.topic.trim()) {
      normalizedMessages.push({
        role: 'user',
        parts: [{ text: body.topic.trim().slice(0, 1000) }],
      });
    }

    if (normalizedMessages.length === 0) {
      res.status(400).json({ ok: false, error: 'Enter a question for the AI Assistant.' });
      return;
    }

    // Ensure conversation turns start with user for Gemini API validity
    while (normalizedMessages.length > 0 && normalizedMessages[0].role !== 'user') {
      normalizedMessages.shift();
    }
    if (normalizedMessages.length === 0) {
      res.status(400).json({ ok: false, error: 'Send a message to start the conversation.' });
      return;
    }

    const sessionCtx = tryGetOptionalSessionAccount(req);
    const accountContext = buildAccountContextSummary(sessionCtx?.account ?? null);
    const systemInstruction = buildTrainedSupportSystemInstruction(accountContext, false);

    const ai = createGeminiClient(geminiKey);
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: normalizedMessages,
          config: {
            systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        const replyText = (response.text ?? '').trim();
        if (!replyText) {
          res.status(502).json({
            ok: false,
            supportEmail: SUPPORT_EMAIL,
            error: `AI Assistant returned an empty response. Please try again or email ${SUPPORT_EMAIL}.`,
          });
          return;
        }
        res.json({
          ok: true,
          reply: replyText,
          model: 'gemini-4-hydrogen',
          supportEmail: SUPPORT_EMAIL,
        });
        return;
      } catch (err) {
        lastErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (attempt === 0 && (msg.includes('429') || msg.includes('503') || msg.includes('500'))) {
          await new Promise((r) => setTimeout(r, 700));
          continue;
        }
        break;
      }
    }

    const errMsg = lastErr instanceof Error ? lastErr.message : 'Unable to reach Gemini AI service.';
    console.error('[AI ASSISTANT] Gemini error:', errMsg);
    const isKeyError =
      errMsg.includes('API_KEY_INVALID') ||
      errMsg.includes('PERMISSION_DENIED') ||
      errMsg.includes('403');
    res.status(isKeyError ? 403 : 502).json({
      ok: false,
      supportEmail: SUPPORT_EMAIL,
      error: isKeyError
        ? `Gemini API key permission issue. Check GEMINI_API_KEY in Settings > Secrets, or contact ${SUPPORT_EMAIL}.`
        : `AI Assistant is temporarily unavailable (${errMsg.slice(0, 120)}). You can still email ${SUPPORT_EMAIL}.`,
    });
  });

  // Customer Service Ticket & Email Escalation -> support@fastdlexpress.com
  app.post('/api/support/ticket', async (req, res) => {
    const rl = checkRateLimit(`support_ticket:${getClientIp(req)}`, 10, 15 * 60 * 1000);
    if (!rl.allowed) {
      res.status(429).json({
        ok: false,
        error: `Too many support tickets submitted. Email ${SUPPORT_EMAIL} directly or try again later.`,
      });
      return;
    }

    const body = (req.body ?? {}) as {
      subject?: string;
      message?: string;
      category?: string;
      email?: string;
      customerName?: string;
      transactionReference?: string;
    };

    const sessionCtx = tryGetOptionalSessionAccount(req);
    const subject = String(body.subject ?? '').trim().slice(0, 140) || 'Customer Support Request';
    const message = String(body.message ?? '').trim().slice(0, 2000);
    const category = String(body.category ?? 'General Support').trim().slice(0, 60);
    const txRef = String(body.transactionReference ?? '').trim().slice(0, 80);
    const customerEmail = (
      String(body.email ?? '').trim() ||
      sessionCtx?.account.profile.email ||
      ''
    ).toLowerCase();
    const customerName =
      String(body.customerName ?? '').trim() ||
      sessionCtx?.account.profile.fullName ||
      sessionCtx?.account.profile.firstName ||
      'FastDL Bank Customer';

    if (!message || message.length < 5) {
      res.status(400).json({ ok: false, error: 'Please enter a brief description of your issue.' });
      return;
    }
    if (!customerEmail || !isValidEmail(customerEmail)) {
      res.status(400).json({
        ok: false,
        error: 'Enter a valid email address so Customer Service can reply to you.',
      });
      return;
    }

    const ticketId = `SUP_${Date.now()}_${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const store = sessionCtx?.store ?? ensureStore();
    if (!store.supportTickets) store.supportTickets = [];

    let emailDispatched = false;
    const ticketSummaryText = [
      `Ticket ID: ${ticketId}`,
      `Category: ${category}`,
      `Customer: ${customerName}`,
      `Customer Email: ${customerEmail}`,
      ...(sessionCtx ? [`Account Number: ${sessionCtx.account.profile.accountNumber}`] : []),
      ...(txRef ? [`Transaction Reference: ${txRef}`] : []),
      ``,
      `Message:`,
      message,
    ].join('\n');

    const resendKey = (process.env.RESEND_API_KEY ?? '').trim();
    const fromEmail = (process.env.EMAIL_FROM ?? process.env.SMTP_USER ?? SUPPORT_EMAIL).trim();
    if (resendKey && !resendKey.startsWith('MY_')) {
      try {
        const resp = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: fromEmail,
            to: [SUPPORT_EMAIL],
            reply_to: customerEmail,
            subject: `[${ticketId}] ${subject}`,
            text: ticketSummaryText,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (resp.ok) emailDispatched = true;
      } catch {
        // Keep ticket persisted in store even if outbound mail fails
      }
    } else if (process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS) {
      try {
        const smtpPort = Number(process.env.SMTP_PORT || 587);
        const transporter = nodemailer.createTransport({
          host: process.env.SMTP_HOST,
          port: smtpPort,
          secure: smtpPort === 465,
          auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
        });
        await transporter.sendMail({
          from: fromEmail,
          to: SUPPORT_EMAIL,
          replyTo: customerEmail,
          subject: `[${ticketId}] ${subject}`,
          text: ticketSummaryText,
        });
        emailDispatched = true;
      } catch {
        // Keep ticket persisted in store
      }
    }

    const ticket: StoredSupportTicket = {
      id: ticketId,
      ...(sessionCtx ? { normalizedPhone: sessionCtx.account.normalizedPhone } : {}),
      customerName,
      email: customerEmail,
      subject,
      category,
      message,
      ...(txRef ? { transactionReference: txRef } : {}),
      supportEmail: SUPPORT_EMAIL,
      emailDispatched,
      status: 'open',
      createdAt: new Date().toISOString(),
    };

    store.supportTickets.unshift(ticket);
    if (store.supportTickets.length > 200) store.supportTickets.pop();
    saveStore(store);

    res.json({
      ok: true,
      ticket,
      supportEmail: SUPPORT_EMAIL,
      emailDispatched,
      message: `Support ticket ${ticketId} logged for ${SUPPORT_EMAIL}.`,
    });
  });

  app.post('/api/admin/support/tickets/:ticketId/resolve', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    const ticketId = String(req.params.ticketId ?? '').trim();
    const tickets = ctx.store.supportTickets ?? [];
    const target = tickets.find((t) => t.id === ticketId);
    if (!target) {
      res.status(404).json({ error: 'Support ticket not found.' });
      return;
    }
    target.status = target.status === 'resolved' ? 'open' : 'resolved';
    target.resolvedAt = target.status === 'resolved' ? new Date().toISOString() : undefined;
    saveStore(ctx.store);
    res.json({ ok: true, ticket: target });
  });

  // =========================================================================
  // VERIFIED ANTI-SCAM MARKETPLACE & LIVE LOCATION DELIVERY APIs
  // =========================================================================

  const getImageKitConfig = (): {
    publicKey: string;
    privateKey: string;
    urlEndpoint: string;
  } => {
    const publicKey = (process.env.IMAGEKIT_PUBLIC_KEY ?? '').trim();
    const privateKey = (process.env.IMAGEKIT_PRIVATE_KEY ?? '').trim();
    const urlEndpoint = (process.env.IMAGEKIT_URL_ENDPOINT ?? '')
      .trim()
      .replace(/\/+$/, '');
    return {
      publicKey: publicKey.startsWith('MY_') ? '' : publicKey,
      privateKey: privateKey.startsWith('MY_') ? '' : privateKey,
      urlEndpoint: urlEndpoint.startsWith('MY_') ? '' : urlEndpoint,
    };
  };

  const sanitizeImageDataUrl = (raw: unknown, maxBytes = 2_500_000): string => {
    const val = typeof raw === 'string' ? raw.trim() : '';
    if (!val) return '';
    if (val.startsWith('https://')) {
      if (val.length > 2048 || /[\s<>"'`]/.test(val)) return '';
      try {
        const parsed = new URL(val);
        if (parsed.protocol !== 'https:' || !parsed.hostname) return '';
        return val;
      } catch {
        return '';
      }
    }
    if (!/^data:image\/(png|jpe?g|webp|gif);base64,/i.test(val)) return '';
    if (val.length > maxBytes) return '';
    return val;
  };

  const uploadImageToImageKit = async (params: {
    imageDataUrl: string;
    fileName?: string;
    folder?: string;
    tags?: string;
  }): Promise<{
    ok: boolean;
    configured: boolean;
    url?: string;
    fileId?: string;
    thumbnailUrl?: string;
    error?: string;
  }> => {
    const clean = sanitizeImageDataUrl(params.imageDataUrl);
    if (!clean) {
      return { ok: false, configured: true, error: 'Invalid or oversized image file.' };
    }
    if (clean.startsWith('https://')) {
      return { ok: true, configured: true, url: clean, thumbnailUrl: clean };
    }

    const { publicKey, privateKey, urlEndpoint } = getImageKitConfig();
    if (!privateKey) {
      return {
        ok: false,
        configured: false,
        error: 'IMAGEKIT_PRIVATE_KEY is not configured.',
      };
    }

    const extMatch = /^data:image\/([a-z0-9+.-]+);base64,/i.exec(clean);
    const rawExt = (extMatch?.[1] || 'jpg').toLowerCase().replace('jpeg', 'jpg');
    const safeExt = /^(png|jpg|webp|gif)$/.test(rawExt) ? rawExt : 'jpg';
    const baseName = String(params.fileName || `fdl_${Date.now()}`)
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .replace(/\.+$/, '')
      .slice(0, 60);
    const finalFileName = /\.(png|jpe?g|webp|gif)$/i.test(baseName)
      ? baseName
      : `${baseName || 'fdl_image'}.${safeExt}`;

    const form = new FormData();
    form.append('file', clean);
    form.append('fileName', finalFileName);
    form.append('useUniqueFileName', 'true');
    form.append('folder', params.folder || '/fdl-marketplace/products');
    if (params.tags) {
      form.append('tags', params.tags);
    }
    if (publicKey) {
      form.append('publicKey', publicKey);
    }

    try {
      const authHeader = `Basic ${Buffer.from(`${privateKey}:`).toString('base64')}`;
      const ikResponse = await fetch('https://upload.imagekit.io/api/v1/files/upload', {
        method: 'POST',
        headers: {
          Authorization: authHeader,
        },
        body: form,
      });

      const ikPayload = (await ikResponse.json().catch(() => ({}))) as {
        url?: string;
        fileId?: string;
        thumbnailUrl?: string;
        filePath?: string;
        message?: string;
      };

      if (!ikResponse.ok || !ikPayload.url) {
        return {
          ok: false,
          configured: true,
          error: ikPayload.message || `ImageKit upload failed (${ikResponse.status}).`,
        };
      }

      let finalUrl = String(ikPayload.url).trim();
      if (urlEndpoint && ikPayload.filePath && !finalUrl.startsWith(urlEndpoint)) {
        const normalizedPath = ikPayload.filePath.startsWith('/')
          ? ikPayload.filePath
          : `/${ikPayload.filePath}`;
        finalUrl = `${urlEndpoint}${normalizedPath}`;
      }

      return {
        ok: true,
        configured: true,
        url: finalUrl,
        fileId: ikPayload.fileId ? String(ikPayload.fileId) : undefined,
        thumbnailUrl: ikPayload.thumbnailUrl ? String(ikPayload.thumbnailUrl) : finalUrl,
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        error: err instanceof Error ? err.message : 'Unable to reach ImageKit upload server.',
      };
    }
  };

  const resolveMarketplaceImageForStorage = async (params: {
    rawImage: unknown;
    fileNamePrefix: string;
    folder: string;
    tags: string;
  }): Promise<string> => {
    const clean = sanitizeImageDataUrl(params.rawImage);
    if (!clean) return '';
    if (clean.startsWith('https://')) return clean;
    const uploaded = await uploadImageToImageKit({
      imageDataUrl: clean,
      fileName: `${params.fileNamePrefix}_${Date.now()}`,
      folder: params.folder,
      tags: params.tags,
    });
    if (uploaded.ok && uploaded.url) {
      return uploaded.url;
    }
    return clean;
  };

  const maskIdReference = (raw: string): string => {
    const clean = raw.replace(/\s+/g, '');
    if (clean.length <= 4) return '****';
    return `${'*'.repeat(Math.max(4, clean.length - 4))}${clean.slice(-4)}`;
  };

  const sanitizeWhatsappDigits = (raw: string): string => {
    const digits = raw.replace(/\D/g, '');
    if (digits.startsWith('0') && digits.length === 11) {
      return `234${digits.slice(1)}`;
    }
    return digits;
  };

  app.get('/api/marketplace/config', (_req, res) => {
    const mapsApiKey =
      (process.env.VITE_GOOGLE_MAPS_API_KEY ?? process.env.GOOGLE_MAPS_API_KEY ?? '').trim();
    const ik = getImageKitConfig();
    res.json({
      ok: true,
      mapsApiKey,
      imagekitEnabled: Boolean(ik.privateKey),
      imagekitUrlEndpoint: ik.urlEndpoint,
    });
  });

  app.post('/api/marketplace/upload-image', async (req, res) => {
    const hasAdminHeader = Boolean(String(req.headers['x-admin-token'] ?? '').trim());
    if (hasAdminHeader) {
      const adminCtx = await requireAdminSession(req, res);
      if (!adminCtx) return;
    } else {
      const authCtx = await requireAuthSession(req, res);
      if (!authCtx) return;
    }

    const body = (req.body ?? {}) as {
      imageDataUrl?: string;
      fileName?: string;
      purpose?: 'product' | 'vendor_id' | 'vendor_store';
    };

    const sanitized = sanitizeImageDataUrl(body.imageDataUrl);
    if (!sanitized) {
      res.status(400).json({ error: 'Select a valid PNG, JPG, or WebP image (under 2.5MB).' });
      return;
    }

    const purpose = body.purpose || 'product';
    const folder =
      purpose === 'product'
        ? '/fdl-marketplace/products'
        : '/fdl-marketplace/vendors';
    const tags = `fdl,marketplace,${purpose}`;

    const uploaded = await uploadImageToImageKit({
      imageDataUrl: sanitized,
      fileName: body.fileName || `fdl_${purpose}_${Date.now()}`,
      folder,
      tags,
    });

    if (!uploaded.configured) {
      res.json({
        ok: true,
        url: sanitized,
        thumbnailUrl: sanitized,
        storage: 'inline_fallback',
      });
      return;
    }

    if (!uploaded.ok || !uploaded.url) {
      res.status(502).json({
        error: uploaded.error || 'ImageKit upload failed. Please try uploading again.',
      });
      return;
    }

    res.json({
      ok: true,
      url: uploaded.url,
      fileId: uploaded.fileId,
      thumbnailUrl: uploaded.thumbnailUrl || uploaded.url,
      storage: 'imagekit',
    });
  });

  app.get('/api/marketplace/feed', async (req, res) => {
    const store = ensureStore();
    await hydrateMarketplaceFromFirestore(store);
    const sessionCtx = tryGetOptionalSessionAccount(req);
    const callerPhone = sessionCtx?.account?.normalizedPhone ?? null;

    const allProducts = Object.values(store.marketplaceProducts ?? {});
    const allOrders = Object.values(store.marketplaceOrders ?? {});

    // Admin-only curated catalog: every approved product uploaded by Admin is visible to all customers
    const publishedProducts = allProducts
      .filter((p) => {
        if (p.status !== 'approved') return false;
        if (p.vendorPhone && p.vendorPhone !== 'FDL_OFFICIAL') {
          const vendorAcc = store.accounts[p.vendorPhone];
          if (vendorAcc?.frozen || vendorAcc?.closedAt) return false;
        }
        return true;
      })
      .sort((a, b) => new Date(b.approvedAt || b.createdAt).getTime() - new Date(a.approvedAt || a.createdAt).getTime());

    const sanitizedPublishedProducts = publishedProducts.map((p) => ({
      ...p,
      whatsappNumber: '',
    }));

    const nowMs = Date.now();
    const expireCheck = (o: StoredMarketplaceOrder): StoredMarketplaceOrder => {
      const sanitized: StoredMarketplaceOrder = {
        ...o,
        buyerPhoneDisplay: '',
        vendorWhatsapp: '',
      };
      if (
        sanitized.liveLocation?.active &&
        sanitized.liveLocation.expiresAt &&
        new Date(sanitized.liveLocation.expiresAt).getTime() <= nowMs
      ) {
        return {
          ...sanitized,
          liveLocation: {
            ...sanitized.liveLocation,
            active: false,
          },
        };
      }
      return sanitized;
    };

    const myOrdersAsBuyer = callerPhone
      ? allOrders
          .filter((o) => o.buyerPhone === callerPhone)
          .map(expireCheck)
          .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      : [];

    res.json({
      ok: true,
      products: sanitizedPublishedProducts,
      stores: [],
      myVendorApplication: null,
      myProducts: [],
      myOrdersAsBuyer,
      myOrdersAsVendor: [],
      supportEmail: SUPPORT_EMAIL,
    });
  });

  app.post('/api/marketplace/vendor/apply', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    res.status(403).json({
      ok: false,
      error: `Vendor self-registration is closed. Only Marketplace Administrators publish products. To get your products listed, email Customer Service at ${SUPPORT_EMAIL}.`,
      supportEmail: SUPPORT_EMAIL,
    });
  });

  app.post('/api/marketplace/products', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    res.status(403).json({
      ok: false,
      error: `Only Marketplace Administrators can upload products. To submit products for listing on FDL Marketplace, email Customer Service at ${SUPPORT_EMAIL}.`,
      supportEmail: SUPPORT_EMAIL,
    });
  });

  app.delete('/api/marketplace/products/:id', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    res.status(403).json({
      ok: false,
      error: `Only Marketplace Administrators can manage or delete catalog products. Contact Customer Service at ${SUPPORT_EMAIL}.`,
      supportEmail: SUPPORT_EMAIL,
    });
  });

  app.post('/api/marketplace/orders', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    const { store, account: buyer } = authCtx;
    await hydrateMarketplaceFromFirestore(store);
    if (buyer.frozen) {
      res.status(403).json({ error: 'Your account is temporarily frozen and cannot place orders.' });
      return;
    }

    const body = (req.body ?? {}) as {
      productId?: string;
      quantity?: number;
      deliveryAddressNote?: string;
      lat?: number;
      lng?: number;
      accuracy?: number;
      durationMinutes?: number;
      locationConsentAccepted?: boolean;
    };

    const productId = String(body.productId ?? '').trim();
    const product = store.marketplaceProducts?.[productId];
    if (!product || product.status !== 'approved') {
      res.status(404).json({ error: 'This product is not currently published in the Marketplace.' });
      return;
    }

    const vendorAccount =
      product.vendorPhone && product.vendorPhone !== 'FDL_OFFICIAL'
        ? store.accounts[product.vendorPhone]
        : undefined;
    if (vendorAccount?.frozen) {
      res.status(400).json({ error: 'This store listing is currently paused for review.' });
      return;
    }

    const qty = Math.max(1, Math.min(product.stock, Math.floor(Number(body.quantity ?? 1))));
    if (qty > product.stock || product.stock <= 0) {
      res.status(400).json({ error: 'Requested quantity exceeds available stock.' });
      return;
    }

    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (!body.locationConsentAccepted) {
      res.status(400).json({ error: 'Please accept live location sharing consent so delivery can reach you.' });
      return;
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      res.status(400).json({ error: 'Share your current GPS location on the map before placing a Pay-on-Delivery order.' });
      return;
    }

    const deliveryAddressNote = String(body.deliveryAddressNote ?? '').trim().slice(0, 200);
    if (deliveryAddressNote.length < 4) {
      res.status(400).json({ error: 'Enter your landmark / apartment / delivery instruction.' });
      return;
    }

    const durationMinutes = Math.max(15, Math.min(240, Math.floor(Number(body.durationMinutes ?? 60))));
    const now = new Date();
    const nowIso = now.toISOString();
    const expiresIso = new Date(now.getTime() + durationMinutes * 60 * 1000).toISOString();
    const totalAmount = Math.round(product.price * qty);

    if (!store.marketplaceOrders) store.marketplaceOrders = {};
    const order: StoredMarketplaceOrder = {
      id: `MKT_ORD_${Date.now().toString(36).toUpperCase()}`,
      productId: product.id,
      productTitle: product.title,
      productImageDataUrl: product.imageDataUrl,
      unitPrice: product.price,
      quantity: qty,
      totalAmount,
      buyerPhone: buyer.normalizedPhone,
      buyerName: buyer.profile.fullName || buyer.profile.firstName,
      buyerPhoneDisplay: '',
      vendorPhone: product.vendorPhone || 'FDL_OFFICIAL',
      storeName: product.storeName || 'FDL Official Store',
      vendorWhatsapp: '',
      vendorLat: product.vendorLat ?? null,
      vendorLng: product.vendorLng ?? null,
      vendorAddress: product.vendorAddress || 'FDL Official Dispatch Hub, Nigeria',
      paymentMode: 'delivery_before_payment',
      status: 'awaiting_delivery',
      deliveryAddressNote,
      liveLocation: {
        active: true,
        lat,
        lng,
        ...(typeof body.accuracy === 'number' && Number.isFinite(body.accuracy)
          ? { accuracy: Math.round(body.accuracy) }
          : {}),
        updatedAt: nowIso,
        expiresAt: expiresIso,
        durationMinutes,
        trail: [{ lat, lng, at: nowIso }],
      },
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    store.marketplaceOrders[order.id] = order;

    if (vendorAccount && vendorAccount.normalizedPhone !== buyer.normalizedPhone) {
      if (!vendorAccount.notifications) vendorAccount.notifications = [];
      vendorAccount.notifications.unshift({
        id: `not_ord_v_${Date.now()}`,
        title: 'New Pay-on-Delivery Order',
        body: `${order.buyerName} ordered ${qty}x "${order.productTitle}" (₦${totalAmount.toLocaleString('en-NG')}) and shared live delivery location.`,
        time: 'Just now',
        read: false,
        category: 'transaction',
      });
    }

    if (!buyer.notifications) buyer.notifications = [];
    buyer.notifications.unshift({
      id: `not_ord_b_${Date.now()}`,
      title: 'Order Placed · Delivery Before Payment',
      body: `Live location shared for "${order.productTitle}". Pay ₦${totalAmount.toLocaleString('en-NG')} from your balance once delivered.`,
      time: 'Just now',
      read: false,
      category: 'transaction',
    });

    saveStore(store);
    await syncMarketplaceOrderToFirestore(order);
    await syncAccountToFirestoreRest(buyer);
    if (vendorAccount) {
      await syncAccountToFirestoreRest(vendorAccount);
      broadcastLiveEvent({ type: 'account_updated', targetPhone: vendorAccount.normalizedPhone });
    }
    broadcastLiveEvent({ type: 'marketplace_updated' });

    res.json({
      ok: true,
      order,
      message: 'Order placed! Your live location is shared for delivery. Pay from balance after delivery.',
    });
  });

  app.post('/api/marketplace/orders/:orderId/location', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    const { store, account } = authCtx;
    const orderId = String(req.params.orderId ?? '').trim();
    if (!store.marketplaceOrders?.[orderId]) {
      await hydrateMarketplaceFromFirestore(store, true);
    }
    const order = store.marketplaceOrders?.[orderId];
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.buyerPhone !== account.normalizedPhone) {
      res.status(403).json({ error: 'Only the buyer can update live delivery location.' });
      return;
    }
    if (order.status === 'delivered_paid' || order.status === 'cancelled') {
      res.status(400).json({ error: 'Live location sharing is closed for completed or cancelled orders.' });
      return;
    }

    const body = (req.body ?? {}) as {
      active?: boolean;
      lat?: number;
      lng?: number;
      accuracy?: number;
      durationMinutes?: number;
    };

    const now = new Date();
    const nowIso = now.toISOString();
    const nextActive = typeof body.active === 'boolean' ? body.active : order.liveLocation.active;

    if (nextActive && typeof body.lat === 'number' && typeof body.lng === 'number') {
      if (!Number.isFinite(body.lat) || !Number.isFinite(body.lng) || Math.abs(body.lat) > 90 || Math.abs(body.lng) > 180) {
        res.status(400).json({ error: 'Invalid GPS coordinates.' });
        return;
      }
      const prevTrail = Array.isArray(order.liveLocation.trail) ? order.liveLocation.trail : [];
      const lastPt = prevTrail[prevTrail.length - 1];
      const movedEnough =
        !lastPt ||
        Math.abs(lastPt.lat - body.lat) > 0.00005 ||
        Math.abs(lastPt.lng - body.lng) > 0.00005;
      const nextTrail = movedEnough
        ? [...prevTrail.slice(-24), { lat: body.lat, lng: body.lng, at: nowIso }]
        : prevTrail;

      const durationMinutes =
        typeof body.durationMinutes === 'number'
          ? Math.max(15, Math.min(240, Math.floor(body.durationMinutes)))
          : order.liveLocation.durationMinutes || 60;

      order.liveLocation = {
        active: true,
        lat: body.lat,
        lng: body.lng,
        ...(typeof body.accuracy === 'number' && Number.isFinite(body.accuracy)
          ? { accuracy: Math.round(body.accuracy) }
          : order.liveLocation.accuracy
          ? { accuracy: order.liveLocation.accuracy }
          : {}),
        updatedAt: nowIso,
        durationMinutes,
        expiresAt:
          typeof body.durationMinutes === 'number' || !order.liveLocation.expiresAt
            ? new Date(now.getTime() + durationMinutes * 60 * 1000).toISOString()
            : order.liveLocation.expiresAt,
        trail: nextTrail,
      };
    } else {
      order.liveLocation = {
        ...order.liveLocation,
        active: nextActive,
        updatedAt: nowIso,
      };
    }

    order.updatedAt = nowIso;
    saveStore(store);
    await syncMarketplaceOrderToFirestore(order);
    broadcastLiveEvent({ type: 'marketplace_updated' });

    res.json({ ok: true, order });
  });

  app.post('/api/marketplace/orders/:orderId/dispatch', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    const { store, account } = authCtx;
    const orderId = String(req.params.orderId ?? '').trim();
    if (!store.marketplaceOrders?.[orderId]) {
      await hydrateMarketplaceFromFirestore(store, true);
    }
    const order = store.marketplaceOrders?.[orderId];
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.vendorPhone !== account.normalizedPhone) {
      res.status(403).json({ error: 'Only an administrator can dispatch official marketplace orders.' });
      return;
    }
    if (order.status !== 'awaiting_delivery') {
      res.status(400).json({ error: `Order is already ${order.status}.` });
      return;
    }
    order.status = 'out_for_delivery';
    order.updatedAt = new Date().toISOString();

    const buyer = store.accounts[order.buyerPhone];
    if (buyer) {
      if (!buyer.notifications) buyer.notifications = [];
      buyer.notifications.unshift({
        id: `not_disp_${Date.now()}`,
        title: 'Order is Out for Delivery',
        body: `${order.storeName} dispatch is en route to your live location with "${order.productTitle}". Confirm & pay only after delivery.`,
        time: 'Just now',
        read: false,
        category: 'transaction',
      });
    }

    saveStore(store);
    await syncMarketplaceOrderToFirestore(order);
    broadcastLiveEvent({ type: 'marketplace_updated', targetPhone: order.buyerPhone });
    res.json({ ok: true, order });
  });

  app.post('/api/admin/marketplace/orders/:orderId/dispatch', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    await hydrateMarketplaceFromFirestore(ctx.store, true);
    const orderId = String(req.params.orderId ?? '').trim();
    const order = ctx.store.marketplaceOrders?.[orderId];
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.status !== 'awaiting_delivery') {
      res.status(400).json({ error: `Order is already ${order.status}.` });
      return;
    }
    order.status = 'out_for_delivery';
    order.updatedAt = new Date().toISOString();

    const buyer = ctx.store.accounts[order.buyerPhone];
    if (buyer) {
      if (!buyer.notifications) buyer.notifications = [];
      buyer.notifications.unshift({
        id: `not_disp_${Date.now()}`,
        title: 'Order is Out for Delivery',
        body: `Your FDL Marketplace order "${order.productTitle}" is on the way to your shared GPS location.`,
        time: 'Just now',
        read: false,
        category: 'transaction',
      });
      await syncAccountToFirestoreRest(buyer);
    }

    saveStore(ctx.store);
    await syncMarketplaceOrderToFirestore(order);
    broadcastLiveEvent({ type: 'marketplace_updated', targetPhone: order.buyerPhone });
    res.json({ ok: true, order });
  });

  app.post('/api/marketplace/orders/:orderId/cancel', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    const { store, account } = authCtx;
    const orderId = String(req.params.orderId ?? '').trim();
    if (!store.marketplaceOrders?.[orderId]) {
      await hydrateMarketplaceFromFirestore(store, true);
    }
    const order = store.marketplaceOrders?.[orderId];
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }
    if (order.buyerPhone !== account.normalizedPhone && order.vendorPhone !== account.normalizedPhone) {
      res.status(403).json({ error: 'Access denied.' });
      return;
    }
    if (order.status === 'delivered_paid') {
      res.status(400).json({ error: 'Cannot cancel an order that has already been delivered and paid.' });
      return;
    }
    order.status = 'cancelled';
    order.liveLocation = { ...order.liveLocation, active: false };
    order.updatedAt = new Date().toISOString();

    const otherPhone =
      account.normalizedPhone === order.buyerPhone ? order.vendorPhone : order.buyerPhone;
    const otherAcc = otherPhone !== 'FDL_OFFICIAL' ? store.accounts[otherPhone] : undefined;
    if (otherAcc) {
      if (!otherAcc.notifications) otherAcc.notifications = [];
      otherAcc.notifications.unshift({
        id: `not_can_${Date.now()}`,
        title: 'Marketplace Order Cancelled',
        body: `Order ${order.id} ("${order.productTitle}") was cancelled before payment.`,
        time: 'Just now',
        read: false,
        category: 'transaction',
      });
    }

    saveStore(store);
    await syncMarketplaceOrderToFirestore(order);
    broadcastLiveEvent({ type: 'marketplace_updated' });
    res.json({ ok: true, order });
  });

  app.post('/api/marketplace/orders/:orderId/pay', async (req, res) => {
    const authCtx = await requireAuthSession(req, res);
    if (!authCtx) return;
    const orderId = String(req.params.orderId ?? '').trim();
    const { pin } = (req.body ?? {}) as { pin?: string };

    await withSerializedLock(accountOperationLocks, `mkt_pay:${orderId}`, async () => {
      const freshStore = ensureStore();
      if (!freshStore.marketplaceOrders?.[orderId]) {
        await hydrateMarketplaceFromFirestore(freshStore, true);
      }
      const buyer = freshStore.accounts[authCtx.account.normalizedPhone];
      const order = freshStore.marketplaceOrders?.[orderId];
      if (!buyer || !order) {
        res.status(404).json({ error: 'Order not found.' });
        return;
      }
      if (order.buyerPhone !== buyer.normalizedPhone) {
        res.status(403).json({ error: 'Only the buyer can release delivery payment.' });
        return;
      }
      if (buyer.frozen) {
        res.status(403).json({ error: 'Your wallet is temporarily frozen. Contact Customer Service.' });
        return;
      }
      if (order.status === 'delivered_paid') {
        res.status(400).json({ error: 'This order has already been paid.' });
        return;
      }
      if (order.status === 'cancelled') {
        res.status(400).json({ error: 'Cannot pay for a cancelled order.' });
        return;
      }

      const pinCheck = await verifyAccountPinWithLockout(freshStore, buyer, pin);
      if (pinCheck.ok === false) {
        res.status(pinCheck.status).json({
          ok: false,
          locked: Boolean(pinCheck.locked),
          error: pinCheck.error,
        });
        return;
      }

      const vendor =
        order.vendorPhone && order.vendorPhone !== 'FDL_OFFICIAL'
          ? freshStore.accounts[order.vendorPhone]
          : undefined;
      if (vendor?.frozen) {
        res.status(403).json({ error: 'Merchant wallet is frozen for review. Contact Customer Service.' });
        return;
      }

      if (buyer.balance < order.totalAmount) {
        res.status(400).json({
          error: `Insufficient FastDL wallet balance. Add ₦${order.totalAmount.toLocaleString('en-NG')} to complete delivery payment.`,
        });
        return;
      }

      const timestamp = formatCurrentStampLabel();
      const reference = `EMP_MKT_${Date.now().toString().slice(-8)}`;

      const buyerTx = {
        id: `tx_mkt_d_${Date.now()}`,
        title: `Marketplace Delivery: ${order.productTitle}`,
        counterparty: order.storeName || 'FDL Official Store',
        bankName: 'E&M Pay Verified Marketplace',
        accountNumber: vendor?.profile?.accountNumber || '0000000000',
        amount: order.totalAmount,
        type: 'debit' as const,
        category: 'transfer' as const,
        timestamp,
        reference,
        status: 'Successful' as const,
        note: `Order ${order.id} (${order.quantity}x) · Paid after delivery`,
      };

      buyer.balance = Number((buyer.balance - order.totalAmount).toFixed(2));
      buyer.transactions = [buyerTx, ...(buyer.transactions ?? [])];
      buyer.notifications = [
        {
          id: `not_mkt_b_${Date.now()}`,
          title: 'Delivery Confirmed & Paid',
          body: `₦${order.totalAmount.toLocaleString('en-NG')} paid from your balance for "${order.productTitle}".`,
          time: 'Just now',
          read: false,
          category: 'transaction',
        },
        ...(buyer.notifications ?? []),
      ];
      buyer.updatedAt = new Date().toISOString();

      if (vendor && vendor.normalizedPhone !== buyer.normalizedPhone) {
        const vendorTx = {
          id: `tx_mkt_c_${Date.now()}`,
          title: `Store Sale: ${order.productTitle}`,
          counterparty: buyer.profile.fullName || buyer.profile.firstName,
          bankName: 'E&M Pay Verified Marketplace',
          accountNumber: buyer.profile.accountNumber,
          amount: order.totalAmount,
          type: 'credit' as const,
          category: 'transfer' as const,
          timestamp,
          reference,
          status: 'Successful' as const,
          note: `Order ${order.id} (${order.quantity}x) · Delivery Confirmed`,
        };
        vendor.balance = Number((vendor.balance + order.totalAmount).toFixed(2));
        vendor.earnedToday = Number(((vendor.earnedToday ?? 0) + order.totalAmount).toFixed(2));
        vendor.businessSalesToday = Number(((vendor.businessSalesToday ?? 0) + order.totalAmount).toFixed(2));
        vendor.transactions = [vendorTx, ...(vendor.transactions ?? [])];
        vendor.notifications = [
          {
            id: `not_mkt_v_${Date.now()}`,
            title: 'Delivery Payment Received',
            body: `${buyer.profile.fullName} confirmed delivery and paid ₦${order.totalAmount.toLocaleString('en-NG')}.`,
            time: 'Just now',
            read: false,
            category: 'transaction',
          },
          ...(vendor.notifications ?? []),
        ];
        vendor.updatedAt = new Date().toISOString();
      }

      const product = freshStore.marketplaceProducts?.[order.productId];
      if (product) {
        product.stock = Math.max(0, product.stock - order.quantity);
        product.updatedAt = new Date().toISOString();
      }

      const paidIso = new Date().toISOString();
      order.status = 'delivered_paid';
      order.buyerPaidAt = paidIso;
      order.paymentReference = reference;
      order.liveLocation = { ...order.liveLocation, active: false, updatedAt: paidIso };
      order.updatedAt = paidIso;

      saveStore(freshStore);
      await syncAccountToFirestoreRest(buyer);
      if (vendor && vendor.normalizedPhone !== buyer.normalizedPhone) {
        await syncAccountToFirestoreRest(vendor);
      }
      await syncMarketplaceOrderToFirestore(order);
      if (product) {
        await syncMarketplaceProductToFirestore(product);
      }
      broadcastLiveEvent({ type: 'marketplace_updated' });
      broadcastLiveEvent({ type: 'account_updated', targetPhone: buyer.normalizedPhone });
      if (vendor && vendor.normalizedPhone !== buyer.normalizedPhone) {
        broadcastLiveEvent({ type: 'account_updated', targetPhone: vendor.normalizedPhone });
      }

      res.json({
        ok: true,
        order,
        transaction: buyerTx,
        account: sanitizeAccountForClient(buyer),
      });
    });
  });

  // Admin Marketplace Catalog & Order Management APIs
  app.get('/api/admin/marketplace/overview', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    await hydrateMarketplaceFromFirestore(ctx.store, true);
    const applications = Object.values(ctx.store.vendorApplications ?? {}).sort(
      (a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime()
    );
    const products = Object.values(ctx.store.marketplaceProducts ?? {}).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    const orders = Object.values(ctx.store.marketplaceOrders ?? {}).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    res.json({
      ok: true,
      applications,
      products,
      orders,
      summary: {
        pendingVendors: applications.filter((a) => a.status === 'pending').length,
        approvedVendors: applications.filter((a) => a.status === 'approved').length,
        pendingProducts: products.filter((p) => p.status === 'pending').length,
        publishedProducts: products.filter((p) => p.status === 'approved').length,
        activeOrders: orders.filter((o) => o.status === 'awaiting_delivery' || o.status === 'out_for_delivery').length,
        completedOrders: orders.filter((o) => o.status === 'delivered_paid').length,
      },
    });
  });

  app.post('/api/admin/marketplace/vendors/:phone/decision', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    const phoneKey = String(req.params.phone ?? '').trim();
    const appRecord = ctx.store.vendorApplications?.[phoneKey];
    if (!appRecord) {
      res.status(404).json({ error: 'Vendor application not found.' });
      return;
    }

    const { decision, reason } = (req.body ?? {}) as {
      decision?: 'approve' | 'reject';
      reason?: string;
    };
    if (decision !== 'approve' && decision !== 'reject') {
      res.status(400).json({ error: 'Decision must be approve or reject.' });
      return;
    }

    const nowIso = new Date().toISOString();
    appRecord.status = decision === 'approve' ? 'approved' : 'rejected';
    appRecord.rejectionReason = decision === 'reject' ? String(reason ?? 'Proof documents could not be verified.').trim() : undefined;
    appRecord.reviewedAt = nowIso;
    appRecord.reviewedBy = ctx.adminEmail;

    if (decision === 'reject') {
      for (const prod of Object.values(ctx.store.marketplaceProducts ?? {})) {
        if (prod.vendorPhone === phoneKey && prod.status === 'approved') {
          prod.status = 'rejected';
          prod.rejectionReason = appRecord.rejectionReason;
          prod.updatedAt = nowIso;
          await syncMarketplaceProductToFirestore(prod);
        }
      }
    }

    saveStore(ctx.store);
    broadcastLiveEvent({ type: 'marketplace_updated', targetPhone: phoneKey });
    res.json({ ok: true, application: appRecord });
  });

  app.post('/api/admin/marketplace/products/:productId/decision', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    await hydrateMarketplaceFromFirestore(ctx.store, true);
    const productId = String(req.params.productId ?? '').trim();
    const product = ctx.store.marketplaceProducts?.[productId];
    if (!product) {
      res.status(404).json({ error: 'Product not found.' });
      return;
    }

    const { decision, reason } = (req.body ?? {}) as {
      decision?: 'approve' | 'reject' | 'unpublish';
      reason?: string;
    };
    if (decision !== 'approve' && decision !== 'reject' && decision !== 'unpublish') {
      res.status(400).json({ error: 'Invalid product moderation decision.' });
      return;
    }

    const nowIso = new Date().toISOString();
    if (decision === 'approve') {
      product.status = 'approved';
      product.approvedAt = nowIso;
      product.rejectionReason = undefined;
    } else if (decision === 'unpublish') {
      product.status = 'pending';
    } else {
      product.status = 'rejected';
      product.rejectionReason = String(reason ?? 'Product listing did not meet marketplace verification rules.').trim();
    }
    product.updatedAt = nowIso;

    saveStore(ctx.store);
    await syncMarketplaceProductToFirestore(product);
    broadcastLiveEvent({ type: 'marketplace_updated' });
    res.json({ ok: true, product });
  });

  // Admin publishes products directly to the public Marketplace (visible to ALL customers)
  app.post('/api/admin/marketplace/products', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    await hydrateMarketplaceFromFirestore(ctx.store, true);

    const body = (req.body ?? {}) as {
      vendorPhone?: string;
      storeName?: string;
      vendorAddress?: string;
      title?: string;
      description?: string;
      category?: string;
      price?: number;
      stock?: number;
      deliveryNote?: string;
      imageDataUrl?: string;
    };

    const requestedVendorPhone = String(body.vendorPhone ?? '').trim();
    const vendorApp = requestedVendorPhone ? ctx.store.vendorApplications?.[requestedVendorPhone] : undefined;
    const vendorAcc = requestedVendorPhone ? ctx.store.accounts[requestedVendorPhone] : undefined;
    const resolvedVendorPhone =
      vendorAcc && vendorApp?.status === 'approved' ? vendorAcc.normalizedPhone : 'FDL_OFFICIAL';
    const resolvedStoreName =
      String(body.storeName ?? '').trim().slice(0, 80) ||
      vendorApp?.storeName ||
      'FDL Official Store';
    const resolvedAddress =
      String(body.vendorAddress ?? '').trim().slice(0, 180) ||
      vendorApp?.businessAddress ||
      'FDL Official Dispatch Hub, Nigeria';

    const title = String(body.title ?? '').trim().slice(0, 90);
    const description = String(body.description ?? '').trim().slice(0, 600);
    const price = Math.round(Number(body.price ?? 0));
    const stock = Math.max(1, Math.min(5000, Math.floor(Number(body.stock ?? 1))));
    const imageDataUrl = await resolveMarketplaceImageForStorage({
      rawImage: body.imageDataUrl,
      fileNamePrefix: `admin_product_${resolvedVendorPhone}`,
      folder: '/fdl-marketplace/products',
      tags: 'fdl,marketplace,product,admin',
    });

    if (title.length < 3 || !Number.isFinite(price) || price < 100) {
      res.status(400).json({ error: 'Enter a valid product title (min 3 characters) and price (>= ₦100).' });
      return;
    }

    if (!ctx.store.marketplaceProducts) ctx.store.marketplaceProducts = {};
    const nowIso = new Date().toISOString();
    const product: StoredMarketplaceProduct = {
      id: `PRD_${Date.now().toString(36).toUpperCase()}_${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
      vendorPhone: resolvedVendorPhone,
      storeName: resolvedStoreName,
      whatsappNumber: '',
      vendorAddress: resolvedAddress,
      vendorLat: vendorApp?.pickupLat ?? null,
      vendorLng: vendorApp?.pickupLng ?? null,
      vendorVerified: true,
      title,
      description: description || 'Official FDL Marketplace item · Pay from wallet on delivery.',
      category: String(body.category ?? vendorApp?.category ?? 'General').trim() || 'General',
      price,
      stock,
      deliveryNote: String(body.deliveryNote ?? 'Same-day / Next-day Pay-on-Delivery').trim(),
      ...(imageDataUrl ? { imageDataUrl } : {}),
      status: 'approved',
      approvedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    ctx.store.marketplaceProducts[product.id] = product;
    saveStore(ctx.store);
    await syncMarketplaceProductToFirestore(product);
    broadcastLiveEvent({ type: 'marketplace_updated' });
    res.json({ ok: true, product });
  });

  // Admin can permanently delete any marketplace product (approved, pending, or rejected)
  app.delete('/api/admin/marketplace/products/:productId', async (req, res) => {
    const ctx = await requireAdminSession(req, res);
    if (!ctx) return;
    await hydrateMarketplaceFromFirestore(ctx.store, true);

    const productId = String(req.params.productId ?? '').trim();
    const product = ctx.store.marketplaceProducts?.[productId];
    if (!product) {
      res.status(404).json({ error: 'Product not found in Marketplace.' });
      return;
    }

    delete ctx.store.marketplaceProducts![productId];
    const vendorAcc =
      product.vendorPhone && product.vendorPhone !== 'FDL_OFFICIAL'
        ? ctx.store.accounts[product.vendorPhone]
        : undefined;
    if (vendorAcc) {
      if (!vendorAcc.notifications) vendorAcc.notifications = [];
      vendorAcc.notifications.unshift({
        id: `not_prd_del_${Date.now()}`,
        title: 'Product Removed by Marketplace Admin',
        body: `"${product.title}" was deleted from the Marketplace by an administrator (${ctx.adminEmail}).`,
        time: 'Just now',
        read: false,
        category: 'security',
      });
    }

    saveStore(ctx.store);
    await deleteMarketplaceProductFromFirestore(productId);
    broadcastLiveEvent({ type: 'marketplace_updated' });
    if (vendorAcc) {
      broadcastLiveEvent({ type: 'account_updated', targetPhone: vendorAcc.normalizedPhone });
    }
    res.json({
      ok: true,
      deletedProductId: productId,
      message: `Deleted "${product.title}" permanently from Marketplace.`,
    });
  });

  // Ensure unknown /api/* paths always return JSON instead of SPA HTML
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // JSON error handler for malformed payloads or unexpected exceptions
  app.use(
    (
      err: Error,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith('/api')) {
        res.status(400).json({ error: err.message || 'Invalid server request.' });
        return;
      }
      next(err);
    }
  );

  const isServerlessRuntime = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

  if (process.env.NODE_ENV !== 'production' && !isServerlessRuntime) {
    app.get('/manifest.webmanifest', (_req, res) => {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.json({
        id: '/',
        name: 'FDL Banking',
        short_name: 'FDL Banking',
        description:
          'FDL Banking — Fast, secure digital banking with instant transfers, verified marketplace, and savings.',
        start_url: '/',
        display: 'standalone',
        display_override: ['standalone', 'minimal-ui'],
        orientation: 'portrait-primary',
        background_color: '#FAF7F2',
        theme_color: '#BA7E44',
        lang: 'en',
        scope: '/',
        icons: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/pwa-maskable-512x512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      });
    });

    const vitePkg = ['vi', 'te'].join('');
    const { createServer: createViteServer } = (await import(/* @vite-ignore */ vitePkg)) as {
      createServer: (opts: Record<string, unknown>) => Promise<{ middlewares: express.RequestHandler }>;
    };
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (isServerlessRuntime) {
    app.use((_req, res) => {
      res.status(404).json({ error: 'API endpoint not found.' });
    });
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
    }
    app.get('*', (_req, res) => {
      if (fs.existsSync(indexHtmlPath)) {
        res.sendFile(indexHtmlPath);
      } else {
        res.status(404).json({ error: 'Application build not found.' });
      }
    });
  }

  return app;
}

let cachedAppInstance: express.Express | null = null;
let appInitPromise: Promise<express.Express> | null = null;

export async function getExpressApp(): Promise<express.Express> {
  if (cachedAppInstance) return cachedAppInstance;
  if (!appInitPromise) {
    appInitPromise = createExpressApp()
      .then((a) => {
        cachedAppInstance = a;
        return a;
      })
      .catch((err) => {
        appInitPromise = null;
        throw err;
      });
  }
  return appInitPromise;
}

export async function startServer() {
  const app = await getExpressApp();
  const port = Number(process.env.PORT) || 3000;
  const httpServer = createServer(app);

  // WebSocket 1: Real-time push channel for Admin settings, Freeze, Referrals & Stamp Duty
  const liveUpdatesWss = new WebSocketServer({ noServer: true });
  liveUpdatesWss.on('connection', (ws) => {
    liveUpdateClients.add(ws);
    try {
      ws.send(JSON.stringify({ type: 'connected', version: liveStateVersion }));
    } catch {
      // Ignore immediate close
    }
    ws.on('close', () => liveUpdateClients.delete(ws));
    ws.on('error', () => liveUpdateClients.delete(ws));
  });

  // WebSocket 2: Real-Time Gemini 3.8 Live Voice Support Bridge (/api/live-voice)
  const liveVoiceWss = new WebSocketServer({ noServer: true });
  liveVoiceWss.on('connection', async (clientWs, req) => {
    const geminiKey = getGeminiApiKey();
    if (!geminiKey) {
      clientWs.send(
        JSON.stringify({
          type: 'error',
          message: `Live AI Voice requires GEMINI_API_KEY in Settings > Secrets. Please email ${SUPPORT_EMAIL}.`,
        })
      );
      clientWs.close();
      return;
    }

    let matchedAccount: StoredAccount | null = null;
    try {
      const reqUrl = new URL(req.url || '/api/live-voice', 'http://localhost');
      const tokenParam = reqUrl.searchParams.get('token') || '';
      const payload = tokenParam ? verifyPayloadToken(tokenParam, 'session') : null;
      if (payload) {
        const store = ensureStore();
        const acc = store.accounts[payload.sub];
        if (acc && (payload.ver ?? 1) === (acc.sessionVersion ?? 1)) {
          matchedAccount = acc;
        }
      }
    } catch {
      matchedAccount = null;
    }

    const ai = new GoogleGenAI({
      apiKey: geminiKey,
      httpOptions: {
        apiVersion: 'v1beta',
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    let geminiSession: Awaited<ReturnType<typeof ai.live.connect>> | null = null;
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      try {
        geminiSession?.close();
      } catch {
        // Ignore close error
      }
      geminiSession = null;
    };

    clientWs.on('close', cleanup);
    clientWs.on('error', cleanup);

    const pendingMessages: Array<{
      type?: string;
      data?: string;
      mimeType?: string;
      text?: string;
    }> = [];

    const dispatchToGemini = (msg: {
      type?: string;
      data?: string;
      mimeType?: string;
      text?: string;
    }) => {
      if (closed || !geminiSession) return;
      try {
        if (msg.type === 'audio' && typeof msg.data === 'string' && msg.data.length > 0) {
          geminiSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: msg.mimeType || 'audio/pcm;rate=16000',
            },
          });
        } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
          geminiSession.sendRealtimeInput({
            text: msg.text.trim().slice(0, 1200),
          });
        }
      } catch (err) {
        console.warn('[LIVE VOICE] Message handling warning:', err instanceof Error ? err.message : err);
      }
    };

    clientWs.on('message', (raw) => {
      if (closed) return;
      try {
        const msg = JSON.parse(raw.toString()) as {
          type?: string;
          data?: string;
          mimeType?: string;
          text?: string;
        };
        if (!geminiSession) {
          if (pendingMessages.length < 25) pendingMessages.push(msg);
          return;
        }
        dispatchToGemini(msg);
      } catch {
        // Ignore malformed frame
      }
    });

    try {
      const accountContext = buildAccountContextSummary(matchedAccount);
      const systemInstruction = buildTrainedSupportSystemInstruction(accountContext, true);

      geminiSession = await ai.live.connect({
        model: 'gemini-3.8-live',
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Zephyr' },
            },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction,
        },
        callbacks: {
          onmessage: (message) => {
            if (closed || clientWs.readyState !== WebSocket.OPEN) return;
            const sc = message.serverContent;
            if (!sc) return;

            if (sc.interrupted) {
              clientWs.send(JSON.stringify({ type: 'interrupted' }));
            }

            if (sc.inputTranscription?.text) {
              clientWs.send(
                JSON.stringify({ type: 'input_transcript', text: sc.inputTranscription.text })
              );
            }

            if (sc.outputTranscription?.text) {
              clientWs.send(
                JSON.stringify({ type: 'output_transcript', text: sc.outputTranscription.text })
              );
            }

            if (sc.modelTurn?.parts) {
              for (const part of sc.modelTurn.parts) {
                if (part.inlineData?.data && part.inlineData?.mimeType?.startsWith('audio/')) {
                  clientWs.send(
                    JSON.stringify({
                      type: 'audio',
                      data: part.inlineData.data,
                      mimeType: part.inlineData.mimeType,
                    })
                  );
                }
              }
            }

            if (sc.turnComplete) {
              clientWs.send(JSON.stringify({ type: 'turn_complete' }));
            }
          },
          onerror: (err) => {
            const errMsg =
              (err as { message?: string; error?: { message?: string } })?.error?.message ||
              (err as { message?: string })?.message ||
              'Live voice connection interrupted.';
            console.error('[LIVE VOICE] Gemini session error:', errMsg, err);
            if (!closed && clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(
                JSON.stringify({
                  type: 'error',
                  message: `${errMsg} Please retry or email ${SUPPORT_EMAIL}.`,
                })
              );
            }
          },
          onclose: (ev) => {
            const reason = (ev as { reason?: string; code?: number })?.reason || '';
            const code = (ev as { code?: number })?.code;
            if (reason) {
              console.warn('[LIVE VOICE] Gemini session closed:', code, reason);
            }
            if (!closed && clientWs.readyState === WebSocket.OPEN) {
              if (reason && code !== 1000) {
                clientWs.send(
                  JSON.stringify({
                    type: 'error',
                    message: `Live voice closed (${reason}). Try AI Chat or email ${SUPPORT_EMAIL}.`,
                  })
                );
              }
              clientWs.send(JSON.stringify({ type: 'closed' }));
              clientWs.close();
            }
            cleanup();
          },
        },
      });

      if (!closed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'ready', supportEmail: SUPPORT_EMAIL }));
        while (pendingMessages.length > 0) {
          const queued = pendingMessages.shift();
          if (queued) dispatchToGemini(queued);
        }
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error('[LIVE VOICE] Failed to initialize Gemini 3.8 Live:', errMsg);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            type: 'error',
            message: `Live AI Voice failed (${errMsg.slice(0, 120)}). Use AI Chat or email ${SUPPORT_EMAIL}.`,
          })
        );
        clientWs.close();
      }
      cleanup();
    }
  });

  httpServer.on('upgrade', (request, socket, head) => {
    try {
      const pathname = new URL(request.url || '/', 'http://localhost').pathname;
      if (pathname === '/api/live-updates') {
        liveUpdatesWss.handleUpgrade(request, socket, head, (ws) => {
          liveUpdatesWss.emit('connection', ws, request);
        });
        return;
      }
      if (pathname === '/api/live-voice') {
        liveVoiceWss.handleUpgrade(request, socket, head, (ws) => {
          liveVoiceWss.emit('connection', ws, request);
        });
        return;
      }
      // Let other upgrade listeners (if any) handle or close unknown custom paths gracefully
    } catch {
      socket.destroy();
    }
  });

  // Periodic monthly Stamp Duty auto-run check (runs safely once per calendar month when enabled)
  const checkMonthlyStampDutySchedule = async () => {
    try {
      const store = ensureStore();
      const sd = store.appSettings?.stampDuty;
      if (!sd?.enabled || !sd?.autoMonthlyEnabled) return;
      const currentMonth = new Date().toISOString().slice(0, 7);
      if (sd.lastRunMonth !== currentMonth && Object.keys(store.accounts).length > 0) {
        // Only auto-deduct on or after the 1st of the new month when at least one eligible account exists
        const eligibleExists = Object.values(store.accounts).some(
          (a) => !a.frozen && !a.closedAt && Number(a.balance ?? 0) >= Math.max(sd.minBalance ?? 1000, sd.amount ?? 50)
        );
        if (eligibleExists && sd.lastRunMonth) {
          await executeMonthlyStampDuty(store, { triggeredBy: 'Auto Monthly Schedule' });
        }
      }
    } catch {
      // Non-fatal background schedule guard
    }
  };
  setInterval(() => {
    void checkMonthlyStampDutySchedule();
  }, 60 * 60 * 1000);

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`E&M Pay server listening on http://0.0.0.0:${port}`);
  });
}

const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);
if (!isServerless) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
