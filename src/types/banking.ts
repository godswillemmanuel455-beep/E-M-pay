export type NavTab = 'home' | 'rewards' | 'wealth' | 'cards' | 'me';

export type TransactionType = 'credit' | 'debit';

export type TransactionCategory =
  | 'transfer'
  | 'deposit'
  | 'airtime'
  | 'data'
  | 'tv'
  | 'betting'
  | 'savings'
  | 'loan'
  | 'reward';

export interface Transaction {
  id: string;
  title: string;
  counterparty: string;
  bankName: string;
  accountNumber: string;
  amount: number;
  type: TransactionType;
  category: TransactionCategory;
  timestamp: string;
  reference: string;
  status: 'Initiated' | 'Processing' | 'Successful' | 'Failed' | 'Reversed' | 'Pending' | 'To be paid';
  fee?: number;
  note?: string;
}

export interface Beneficiary {
  id: string;
  name: string;
  accountNumber: string;
  bankName: string;
  isOpay: boolean;
  initials: string;
}

export interface SavingsGoal {
  id: string;
  title: string;
  savedAmount: number;
  targetAmount: number;
  interestRate: number;
  maturityDate: string;
  type: 'OWealth' | 'Fixed' | 'Target';
}

export interface BankCard {
  id: string;
  label: string;
  scheme: 'Verve' | 'Mastercard';
  kind: 'Virtual' | 'Physical';
  maskedNumber: string;
  fullNumber: string;
  expiry: string;
  cvv: string;
  holderName: string;
  frozen: boolean;
  dailyLimit: number;
  currency: 'NGN' | 'USD';
}

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  time: string;
  read: boolean;
  category: 'transaction' | 'security' | 'reward';
}

export interface LoanApplicationInfo {
  employmentStatus: string;
  monthlyIncome: string;
  loanPurpose: string;
  emergencyName: string;
  emergencyPhone: string;
  stateOfResidence: string;
  tenureDays: 14 | 30 | 90;
  interestCharge?: number;
  serviceFee?: number;
  adminFee?: number;
  appliedAt: string;
}

export interface LoanState {
  eligibleLimit: number;
  approvedPendingAmount: number;
  activeBalance: number;
  principalAmount?: number;
  totalCharges?: number;
  dueDate: string;
  interestRateMonthly: number;
  unlocked90Days?: boolean;
  application?: LoanApplicationInfo;
}

export interface UserSettingsPreferences {
  pushNotificationsEnabled?: boolean;
  biometricLoginEnabled?: boolean;
  biometricTransferEnabled?: boolean;
  biometricEnrolledAt?: string;
  biometricCredentialId?: string;
  biometricHardwareMode?: 'hardware' | 'preview';
  appLockOnLaunch?: boolean;
  smsAlertsEnabled?: boolean;
  emailAlertsEnabled?: boolean;
  clipboardAccessEnabled?: boolean;
  autoLockMinutes?: number;
  hideBalanceOnLaunch?: boolean;
  showQuickActions?: boolean;
  showRecentTransactions?: boolean;
  savingsAutoSweep?: boolean;
  savingsInterestAlerts?: boolean;
  securityPlusEnabled?: boolean;
  themeAccent?: 'warm-gold' | 'emerald' | 'classic-slate' | 'dark-mode';
  aiVoicePersona?: 'child' | 'female' | 'male';
  securityQuestion?: string;
  hasSecurityQuestion?: boolean;
  homepageVisited?: boolean;
  themesVisited?: boolean;
}

export interface StampDutySettings {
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

export interface LiveAppSettings {
  depositsEnabled: boolean;
  bankTransfersEnabled: boolean;
  emPayTransfersEnabled: boolean;
  stampDuty?: StampDutySettings;
  updatedAt?: string;
}

export interface UserProfile {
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
  isAdmin?: boolean;
  referralCode?: string;
  referredBy?: string;
  preferences?: UserSettingsPreferences;
}

export type MarketplaceVendorStatus = 'none' | 'pending' | 'approved' | 'rejected';

export interface MarketplaceVendorApplication {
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

export interface MarketplaceProduct {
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

export interface MarketplaceLiveLocation {
  active: boolean;
  lat: number | null;
  lng: number | null;
  accuracy?: number;
  updatedAt?: string;
  expiresAt?: string;
  durationMinutes?: number;
  trail?: Array<{ lat: number; lng: number; at: string }>;
}

export interface MarketplaceOrder {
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
  liveLocation: MarketplaceLiveLocation;
  buyerPaidAt?: string;
  paymentReference?: string;
  createdAt: string;
  updatedAt: string;
}

export type ModalType =
  | { kind: 'none' }
  | { kind: 'add-money' }
  | { kind: 'verify-kyc'; initialIdType?: 'bvn' | 'nin' }
  | { kind: 'transfer'; mode: 'opay' | 'bank' }
  | { kind: 'bills'; service: 'airtime' | 'data' | 'tv' | 'betting' }
  | { kind: 'transactions'; selectedId?: string }
  | { kind: 'receipt'; transaction: Transaction }
  | { kind: 'loan' }
  | { kind: 'security' }
  | { kind: 'qr' }
  | { kind: 'notifications' }
  | { kind: 'assistant'; topic?: string }
  | { kind: 'email' }
  | { kind: 'invitation' }
  | { kind: 'limits' }
  | { kind: 'profile' }
  | { kind: 'settings' }
  | { kind: 'more-services' }
  | { kind: 'business' }
  | { kind: 'ussd' }
  | { kind: 'ojunior' }
  | { kind: 'marketplace'; initialTab?: 'explore' | 'orders' | 'sell' }
  | { kind: 'admin' };

