import type { BackendAccountPayload } from '../components/AuthScreens';
import type { TransactionCategory } from '../types/banking';
import { getDeviceIdentity } from './deviceTrust';

export interface StepUpResponseFields {
  requiresStepUp?: boolean;
  requiresFaceLiveness?: boolean;
  requiresFaceVerification?: boolean;
  hasEnrolledFace?: boolean;
  deviceChallengeToken?: string;
  deviceLabel?: string;
  riskScore?: number;
  riskSignals?: string[];
  challengeId?: string;
  maskedEmail?: string;
  reason?: string;
  otpCode?: string;
  locked?: boolean;
  retryAfterSec?: number;
  duplicate?: boolean;
  uncertain?: boolean;
  requiresVerification?: boolean;
  reference?: string;
}

export interface ApiResult<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T &
    StepUpResponseFields & {
      ok?: boolean;
      error?: string;
      notRegistered?: boolean;
      alreadyRegistered?: boolean;
    };
}

const ACCOUNTS_KEY = 'opay_fallback_accounts_v1';
const OTPS_KEY = 'opay_fallback_otps_v1';
const SESSION_PHONE_KEY = 'empay_active_session_phone';
const SESSION_TOKEN_KEY = 'empay_active_session_token';
const SESSION_EMAIL_KEY = 'empay_active_session_email';
const DEVICE_SECRET_KEY = 'empay_device_secret';
const KNOWN_EMAILS_KEY = 'empay_known_emails_v1';
const CACHED_ACCOUNT_KEY = 'empay_cached_account_v1';

function normalizePhoneHintKey(input: string): string {
  const digits = input.replace(/\D/g, '');
  if (digits.startsWith('2340') && digits.length >= 14) return `234${digits.slice(4, 14)}`;
  if (digits.startsWith('234') && digits.length >= 13) return `234${digits.slice(3, 13)}`;
  if (digits.startsWith('0') && digits.length === 11) return `234${digits.slice(1)}`;
  if (digits.length === 10 && !digits.startsWith('0')) return `234${digits}`;
  return digits;
}

export function rememberKnownEmailForPhone(phoneOrNormalized: string, email?: string): void {
  try {
    const cleanEmail = String(email ?? '').trim().toLowerCase();
    const key = normalizePhoneHintKey(phoneOrNormalized);
    if (!key || !cleanEmail || !cleanEmail.includes('@')) return;
    const raw = window.localStorage.getItem(KNOWN_EMAILS_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[key] = cleanEmail;
    window.localStorage.setItem(KNOWN_EMAILS_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage issues
  }
}

export function getKnownEmailHint(identifier: string): string | undefined {
  try {
    const key = normalizePhoneHintKey(identifier);
    if (!key) return undefined;
    const raw = window.localStorage.getItem(KNOWN_EMAILS_KEY);
    if (!raw) return undefined;
    const map = JSON.parse(raw) as Record<string, string>;
    return map[key] || undefined;
  } catch {
    return undefined;
  }
}

export function getSavedDeviceSecret(): string | null {
  try {
    const val = window.localStorage.getItem(DEVICE_SECRET_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setSavedDeviceSecret(secret: string | null): void {
  try {
    if (secret && secret.trim()) {
      window.localStorage.setItem(DEVICE_SECRET_KEY, secret.trim());
    } else {
      window.localStorage.removeItem(DEVICE_SECRET_KEY);
    }
  } catch {
    // Ignore storage issues
  }
}

export function getSavedSessionEmail(): string | null {
  try {
    const val = window.localStorage.getItem(SESSION_EMAIL_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setSavedSessionEmail(email: string | null): void {
  try {
    if (email && email.trim()) {
      window.localStorage.setItem(SESSION_EMAIL_KEY, email.trim().toLowerCase());
    } else {
      window.localStorage.removeItem(SESSION_EMAIL_KEY);
    }
  } catch {
    // Ignore storage issues
  }
}

function readStoredSessionToken(): string | null {
  try {
    const stored = window.localStorage.getItem(SESSION_TOKEN_KEY);
    return stored && stored.trim() ? stored.trim() : null;
  } catch {
    return null;
  }
}

// Session Bearer token persisted in localStorage (paired with HttpOnly cookie) until explicit logout
let inMemorySessionToken: string | null =
  typeof window !== 'undefined' ? readStoredSessionToken() : null;

export function getInMemorySessionToken(): string | null {
  if (!inMemorySessionToken && typeof window !== 'undefined') {
    inMemorySessionToken = readStoredSessionToken();
  }
  return inMemorySessionToken;
}

export function setInMemorySessionToken(token: string | null): void {
  const clean = token && token.trim() ? token.trim() : null;
  inMemorySessionToken = clean;
  try {
    if (clean) {
      window.localStorage.setItem(SESSION_TOKEN_KEY, clean);
    } else {
      window.localStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {
    // Ignore storage issues
  }
}

export function getSavedAccountSnapshot(): BackendAccountPayload | null {
  try {
    const raw = window.localStorage.getItem(CACHED_ACCOUNT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as BackendAccountPayload;
    return parsed && parsed.normalizedPhone ? parsed : null;
  } catch {
    return null;
  }
}

export function setSavedAccountSnapshot(account: BackendAccountPayload | null): void {
  try {
    if (account && account.normalizedPhone) {
      const safeProfile = { ...account.profile } as Record<string, unknown>;
      delete safeProfile.pin;
      window.localStorage.setItem(
        CACHED_ACCOUNT_KEY,
        JSON.stringify({ ...account, profile: safeProfile })
      );
      if (account.profile?.email) {
        setSavedSessionEmail(account.profile.email);
        rememberKnownEmailForPhone(account.normalizedPhone, account.profile.email);
      }
    } else {
      window.localStorage.removeItem(CACHED_ACCOUNT_KEY);
    }
  } catch {
    // Ignore storage issues
  }
}

export function getSavedSessionPhone(): string | null {
  try {
    return window.localStorage.getItem(SESSION_PHONE_KEY);
  } catch {
    return null;
  }
}

export function setSavedSessionPhone(normalizedPhone: string | null): void {
  try {
    if (normalizedPhone) {
      window.localStorage.setItem(SESSION_PHONE_KEY, normalizedPhone);
    } else {
      window.localStorage.removeItem(SESSION_PHONE_KEY);
    }
  } catch {
    // Ignore storage issues
  }
}

export function clearAllCachedAccounts(): void {
  inMemorySessionToken = null;
  try {
    window.localStorage.removeItem(ACCOUNTS_KEY);
    window.localStorage.removeItem(OTPS_KEY);
    window.localStorage.removeItem(SESSION_PHONE_KEY);
    window.localStorage.removeItem(SESSION_TOKEN_KEY);
    window.localStorage.removeItem(SESSION_EMAIL_KEY);
    window.localStorage.removeItem(DEVICE_SECRET_KEY);
    window.localStorage.removeItem(CACHED_ACCOUNT_KEY);
  } catch {
    // Ignore storage issues
  }
}

const STORAGE_EPOCH_KEY = 'empay_storage_epoch_v1';
const CURRENT_STORAGE_EPOCH = '2026_11_29_clean_slate_v1';

if (typeof window !== 'undefined') {
  try {
    if (window.localStorage.getItem(STORAGE_EPOCH_KEY) !== CURRENT_STORAGE_EPOCH) {
      clearAllCachedAccounts();
      window.localStorage.removeItem(KNOWN_EMAILS_KEY);
      for (const k of Object.keys(window.localStorage)) {
        if (k.startsWith('empay_biometric_cred_')) {
          window.localStorage.removeItem(k);
        }
      }
      window.localStorage.setItem(STORAGE_EPOCH_KEY, CURRENT_STORAGE_EPOCH);
    }
  } catch {
    // Ignore storage issues
  }
}

export function getApiBaseUrl(): string {
  const configured =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String((import.meta.env as Record<string, string | undefined>).VITE_API_URL || '').trim()
      : '';
  return configured.replace(/\/+$/, '');
}

export function resolveApiUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  const base = getApiBaseUrl();
  if (!base) return url;
  return url.startsWith('/') ? `${base}${url}` : `${base}/${url}`;
}

export function formatAuthError(err: unknown, fallback = 'An unexpected error occurred.'): string {
  if (!err) return fallback;
  if (typeof err === 'string') return err.trim() || fallback;
  if (err instanceof Error) return err.message || fallback;
  if (typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim();
    if (obj.error && typeof obj.error === 'object') {
      return formatAuthError(obj.error, fallback);
    }
    if (typeof obj.message === 'string' && obj.message.trim()) {
      const codePrefix =
        typeof obj.code === 'string' && obj.code.trim() ? `[${obj.code.trim()}] ` : '';
      return `${codePrefix}${obj.message.trim()}`;
    }
    if (typeof obj.code === 'string' && obj.code.trim()) {
      return obj.code.trim();
    }
  }
  return fallback;
}

function normalizeApiPayload<T>(raw: unknown): T & { ok?: boolean; error?: string } {
  const data = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  if ('error' in data && data.error !== undefined && typeof data.error !== 'string') {
    data.error = formatAuthError(data.error);
  }
  if (!data.error && 'message' in data && data.message !== undefined && typeof data.message !== 'string') {
    data.message = formatAuthError(data.message);
  }
  return data as T & { ok?: boolean; error?: string };
}

export function generateIdempotencyKey(prefix = 'tx'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

async function fetchJsonWithRetry<T>(
  url: string,
  options?: RequestInit
): Promise<{ available: true; result: ApiResult<T> } | { available: false }> {
  const attempt = async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 12000);
    try {
      const authHeaders: Record<string, string> = {};
      const activeToken = getInMemorySessionToken();
      if (activeToken) {
        authHeaders.Authorization = `Bearer ${activeToken}`;
      }

      const res = await fetch(resolveApiUrl(url), {
        ...options,
        credentials: 'include',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          'X-Requested-With': 'EMPay-App',
          ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
          ...authHeaders,
          ...(options?.headers ?? {}),
        },
        signal: controller.signal,
      });

      const contentType = res.headers.get('content-type') || '';
      const text = await res.text();

      if (!contentType.includes('application/json')) {
        try {
          const parsed = normalizeApiPayload<T>(JSON.parse(text));
          return {
            available: true as const,
            result: { ok: res.ok, status: res.status, data: parsed },
          };
        } catch {
          return { available: false as const };
        }
      }

      const parsed = normalizeApiPayload<T>(text ? JSON.parse(text) : {});
      return {
        available: true as const,
        result: { ok: res.ok, status: res.status, data: parsed },
      };
    } finally {
      window.clearTimeout(timer);
    }
  };

  try {
    const first = await attempt();
    if (first.available && first.result.status < 502) {
      return first;
    }
  } catch {
    // Retry once on transient network/abort glitch
  }

  await new Promise((r) => window.setTimeout(r, 350));

  try {
    const second = await attempt();
    if (second.available) {
      return second;
    }
  } catch {
    // Fall through to unavailable
  }

  return { available: false };
}

async function fetchJsonOnce<T>(
  url: string,
  options?: RequestInit,
  timeoutMs = 26000
): Promise<
  | { available: true; result: ApiResult<T> }
  | { available: false; reason: 'timeout' | 'network' }
> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const authHeaders: Record<string, string> = {};
    const activeToken = getInMemorySessionToken();
    if (activeToken) {
      authHeaders.Authorization = `Bearer ${activeToken}`;
    }

    const res = await fetch(resolveApiUrl(url), {
      ...options,
      credentials: 'include',
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'X-Requested-With': 'EMPay-App',
        ...(options?.body ? { 'Content-Type': 'application/json' } : {}),
        ...authHeaders,
        ...(options?.headers ?? {}),
      },
      signal: controller.signal,
    });

    const contentType = res.headers.get('content-type') || '';
    const text = await res.text();

    if (!contentType.includes('application/json')) {
      try {
        const parsed = normalizeApiPayload<T>(JSON.parse(text));
        return {
          available: true,
          result: { ok: res.ok, status: res.status, data: parsed },
        };
      } catch {
        return { available: false, reason: 'network' };
      }
    }

    const parsed = normalizeApiPayload<T>(text ? JSON.parse(text) : {});
    return {
      available: true,
      result: { ok: res.ok, status: res.status, data: parsed },
    };
  } catch (err) {
    if ((err as Error)?.name === 'AbortError') {
      return { available: false, reason: 'timeout' };
    }
    return { available: false, reason: 'network' };
  } finally {
    window.clearTimeout(timer);
  }
}

export async function checkSessionApi(): Promise<{
  ok: boolean;
  status: number;
  account: BackendAccountPayload | null;
}> {
  const remote = await fetchJsonWithRetry<{
    account?: BackendAccountPayload;
    sessionToken?: string;
  }>('/api/auth/session', { method: 'GET' });

  if (!remote.available) {
    return { ok: false, status: 503, account: null };
  }

  if (remote.result.ok && remote.result.data.account) {
    if (remote.result.data.sessionToken) {
      setInMemorySessionToken(remote.result.data.sessionToken);
    }
    setSavedSessionPhone(remote.result.data.account.normalizedPhone);
    setSavedAccountSnapshot(remote.result.data.account);
    return { ok: true, status: remote.result.status, account: remote.result.data.account };
  }

  return { ok: false, status: remote.result.status, account: null };
}

export async function logoutApi(): Promise<void> {
  try {
    await fetchJsonWithRetry('/api/auth/logout', { method: 'POST' });
  } finally {
    clearAllCachedAccounts();
  }
}

export async function checkRegisteredApi(identifier: string): Promise<
  ApiResult<{
    normalizedPhone?: string;
    displayPhone?: string;
    firstName?: string;
    maskedEmail?: string;
  }>
> {
  const emailHint = getKnownEmailHint(identifier);
  const remote = await fetchJsonWithRetry<{
    normalizedPhone?: string;
    displayPhone?: string;
    firstName?: string;
    maskedEmail?: string;
  }>('/api/auth/check-registered', {
    method: 'POST',
    body: JSON.stringify({ identifier, ...(emailHint ? { emailHint } : {}) }),
  });

  if (remote.available) return remote.result;

  return {
    ok: false,
    status: 503,
    data: {
      error: 'Unable to reach E&M Pay server. Please check your connection and try again.',
    },
  };
}

export async function restoreAccountByEmailApi(payload: {
  phone: string;
  email: string;
}): Promise<
  ApiResult<{
    normalizedPhone?: string;
    displayPhone?: string;
    firstName?: string;
    maskedEmail?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    normalizedPhone?: string;
    displayPhone?: string;
    firstName?: string;
    maskedEmail?: string;
  }>('/api/auth/restore-by-email', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (remote.available) {
    if (remote.result.ok && remote.result.data.normalizedPhone) {
      rememberKnownEmailForPhone(remote.result.data.normalizedPhone, payload.email);
    }
    return remote.result;
  }

  return {
    ok: false,
    status: 503,
    data: {
      error: 'Unable to reach E&M Pay server to locate your account.',
    },
  };
}

export async function tryRestoreSessionApi(): Promise<{
  ok: boolean;
  status: number;
  account: BackendAccountPayload | null;
}> {
  const normalizedPhone = getSavedSessionPhone() || getSavedAccountSnapshot()?.normalizedPhone || '';
  const email =
    getSavedSessionEmail() ||
    getSavedAccountSnapshot()?.profile?.email ||
    (normalizedPhone ? getKnownEmailHint(normalizedPhone) || '' : '');
  const deviceSecret = getSavedDeviceSecret() || '';

  if (!normalizedPhone || !email || !deviceSecret) {
    return { ok: false, status: 401, account: null };
  }

  const remote = await fetchJsonWithRetry<{
    account?: BackendAccountPayload;
    sessionToken?: string;
    deviceSecret?: string;
  }>('/api/auth/restore-session', {
    method: 'POST',
    body: JSON.stringify({ normalizedPhone, email, deviceSecret }),
  });

  if (!remote.available) {
    return { ok: false, status: 503, account: null };
  }

  if (remote.result.ok && remote.result.data.account) {
    if (remote.result.data.sessionToken) {
      setInMemorySessionToken(remote.result.data.sessionToken);
    }
    if (remote.result.data.deviceSecret) {
      setSavedDeviceSecret(remote.result.data.deviceSecret);
    }
    setSavedSessionPhone(remote.result.data.account.normalizedPhone);
    setSavedAccountSnapshot(remote.result.data.account);
    return { ok: true, status: remote.result.status, account: remote.result.data.account };
  }

  return { ok: false, status: remote.result.status, account: null };
}

export async function checkSignupPhoneApi(phone: string): Promise<
  ApiResult<{
    normalizedPhone?: string;
    e164Phone?: string;
    displayPhone?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    normalizedPhone?: string;
    e164Phone?: string;
    displayPhone?: string;
  }>('/api/auth/check-signup-phone', {
    method: 'POST',
    body: JSON.stringify({ phone }),
  });

  if (remote.available) return remote.result;

  return {
    ok: false,
    status: 503,
    data: {
      error: 'Unable to reach E&M Pay server. Please check your connection and try again.',
    },
  };
}

export async function requestOtpApi(payload: {
  identifier: string;
  email: string;
  purpose?: 'signup';
}): Promise<
  ApiResult<{
    normalizedPhone?: string;
    displayPhone?: string;
    maskedEmail?: string;
    deliveredVia?: 'resend' | 'in_app_preview';
    otpCode?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    normalizedPhone?: string;
    displayPhone?: string;
    maskedEmail?: string;
    deliveredVia?: 'resend' | 'in_app_preview';
    otpCode?: string;
  }>('/api/auth/request-otp', {
    method: 'POST',
    body: JSON.stringify({
      identifier: payload.identifier,
      email: payload.email,
      purpose: payload.purpose ?? 'signup',
    }),
  });

  if (remote.available) return remote.result;

  return {
    ok: false,
    status: 503,
    data: {
      error: 'Unable to reach E&M Pay server to send email OTP. Please try again.',
    },
  };
}

export async function verifyOtpApi(payload: {
  normalizedPhone: string;
  email?: string;
  code: string;
}): Promise<
  ApiResult<{
    emailVerificationToken?: string;
    verifiedEmail?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    emailVerificationToken?: string;
    verifiedEmail?: string;
  }>('/api/auth/verify-otp', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (remote.available) return remote.result;

  return {
    ok: false,
    status: 503,
    data: {
      error: 'Unable to reach E&M Pay server to verify email OTP. Please try again.',
    },
  };
}

export async function checkEmailVerificationApi(payload: {
  normalizedPhone: string;
  email: string;
}): Promise<
  ApiResult<{
    verified?: boolean;
    emailVerificationToken?: string;
    verifiedEmail?: string;
    message?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    verified?: boolean;
    emailVerificationToken?: string;
    verifiedEmail?: string;
    message?: string;
  }>('/api/auth/check-email-verification', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (remote.available) return remote.result;

  return {
    ok: false,
    status: 503,
    data: {
      error: 'Unable to check email verification status right now.',
    },
  };
}

export interface DetectedBvnInfo {
  fullName: string;
  firstName: string;
  middleName: string;
  lastName: string;
  dateOfBirth: string;
  gender: string;
  maskedPhone?: string;
}

export async function detectBvnApi(payload: {
  bvn: string;
  normalizedPhone?: string;
  emailVerificationToken?: string;
}): Promise<
  ApiResult<{
    detected?: boolean;
    missingApiKey?: boolean;
    message?: string;
    bvnInfo?: DetectedBvnInfo;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    detected?: boolean;
    missingApiKey?: boolean;
    message?: string;
    bvnInfo?: DetectedBvnInfo;
  }>('/api/kyc/detect-bvn', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (remote.available) return remote.result;

  return {
    ok: false,
    status: 503,
    data: {
      error: 'Unable to reach Flutterwave BVN lookup service right now.',
    },
  };
}

export async function registerAccountApi(payload: {
  normalizedPhone: string;
  emailVerificationToken?: string;
  firebaseIdToken?: string;
  code?: string;
  fullName: string;
  address: string;
  dateOfBirth: string;
  gender: string;
  email: string;
  pin: string;
  confirmPin: string;
  inviteCode?: string;
  idType?: 'bvn' | 'nin';
  idNumber?: string;
  consentAccepted?: boolean;
  firebaseUid?: string;
  faceSignature?: number[];
  livenessMeta?: { motionScore?: number; skinConfidence?: number; livenessPassed?: boolean };
}): Promise<
  ApiResult<{
    account?: BackendAccountPayload;
    sessionToken?: string;
  }>
> {
  const device = await getDeviceIdentity();
  const remote = await fetchJsonWithRetry<{
    account?: BackendAccountPayload;
    sessionToken?: string;
  }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify({
      ...payload,
      deviceId: device.deviceId,
      deviceLabel: device.deviceLabel,
    }),
  });

  if (remote.available) {
    if (remote.result.ok && remote.result.data.account) {
      const regData = remote.result.data as {
        account: BackendAccountPayload;
        sessionToken?: string;
        deviceSecret?: string;
      };
      if (regData.sessionToken) {
        setInMemorySessionToken(regData.sessionToken);
      }
      if (regData.deviceSecret) {
        setSavedDeviceSecret(regData.deviceSecret);
      }
      setSavedSessionPhone(regData.account.normalizedPhone);
      setSavedAccountSnapshot(regData.account);
    }
    return remote.result;
  }

  return {
    ok: false,
    status: 503,
    data: {
      error:
        'Cannot reach E&M Pay server right now. Please check your connection and try again.',
    },
  };
}

export async function loginAccountApi(payload: {
  identifier: string;
  pin: string;
  faceSignature?: number[];
  livenessPassed?: boolean;
  deviceChallengeToken?: string;
}): Promise<
  ApiResult<{
    account?: BackendAccountPayload;
    sessionToken?: string;
    deviceSecret?: string;
  }>
> {
  const emailHint = getKnownEmailHint(payload.identifier);
  const device = await getDeviceIdentity();
  const remote = await fetchJsonWithRetry<{
    account?: BackendAccountPayload;
    sessionToken?: string;
    deviceSecret?: string;
  }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      ...payload,
      deviceId: device.deviceId,
      deviceLabel: device.deviceLabel,
      ...(emailHint ? { emailHint } : {}),
    }),
  });

  if (remote.available) {
    if (remote.result.ok && remote.result.data.account) {
      if (remote.result.data.sessionToken) {
        setInMemorySessionToken(remote.result.data.sessionToken);
      }
      if (remote.result.data.deviceSecret) {
        setSavedDeviceSecret(remote.result.data.deviceSecret);
      }
      setSavedSessionPhone(remote.result.data.account.normalizedPhone);
      setSavedAccountSnapshot(remote.result.data.account);
    }
    return remote.result;
  }

  return {
    ok: false,
    status: 503,
    data: { error: 'Unable to reach E&M Pay server to log in. Please try again.' },
  };
}

export async function verifyPinApi(pin: string): Promise<ApiResult> {
  const remote = await fetchJsonWithRetry<Record<string, unknown>>('/api/auth/verify-pin', {
    method: 'POST',
    body: JSON.stringify({ pin }),
  });
  if (remote.available) return remote.result;
  return {
    ok: false,
    status: 503,
    data: { error: 'Unable to verify PIN right now.' },
  };
}

export async function changePinApi(payload: {
  currentPin: string;
  newPin: string;
  confirmPin: string;
}): Promise<
  ApiResult<{
    account?: BackendAccountPayload;
    sessionToken?: string;
    deviceSecret?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    account?: BackendAccountPayload;
    sessionToken?: string;
    deviceSecret?: string;
  }>('/api/auth/change-pin', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (remote.available) {
    if (remote.result.ok && remote.result.data.sessionToken) {
      setInMemorySessionToken(remote.result.data.sessionToken);
    }
    if (remote.result.ok && remote.result.data.deviceSecret) {
      setSavedDeviceSecret(remote.result.data.deviceSecret);
    }
    if (remote.result.ok && remote.result.data.account) {
      setSavedAccountSnapshot(remote.result.data.account);
    }
    return remote.result;
  }

  return {
    ok: false,
    status: 503,
    data: { error: 'Unable to update PIN right now.' },
  };
}

export async function forgotPinRequestApi(payload: {
  phone: string;
  email: string;
}): Promise<
  ApiResult<{
    normalizedPhone?: string;
    maskedEmail?: string;
    deliveredVia?: 'resend' | 'in_app_otp' | 'in_app_preview' | 'email';
    otpCode?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    normalizedPhone?: string;
    maskedEmail?: string;
    deliveredVia?: 'resend' | 'in_app_otp' | 'in_app_preview' | 'email';
    otpCode?: string;
  }>('/api/auth/forgot-pin/request', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (remote.available) return remote.result;
  return {
    ok: false,
    status: 503,
    data: { error: 'Unable to reach E&M Pay server for PIN recovery.' },
  };
}

export async function forgotPinVerifyApi(payload: {
  normalizedPhone: string;
  code: string;
}): Promise<ApiResult<{ resetToken?: string }>> {
  const remote = await fetchJsonWithRetry<{ resetToken?: string }>(
    '/api/auth/forgot-pin/verify',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  if (remote.available) return remote.result;
  return {
    ok: false,
    status: 503,
    data: { error: 'Unable to verify recovery code right now.' },
  };
}

export async function forgotPinResetApi(payload: {
  normalizedPhone: string;
  resetToken: string;
  newPin: string;
  confirmPin: string;
}): Promise<
  ApiResult<{
    account?: BackendAccountPayload;
    sessionToken?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    account?: BackendAccountPayload;
    sessionToken?: string;
    deviceSecret?: string;
  }>('/api/auth/forgot-pin/reset', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (remote.available) {
    if (remote.result.ok && remote.result.data.account) {
      if (remote.result.data.sessionToken) {
        setInMemorySessionToken(remote.result.data.sessionToken);
      }
      if (remote.result.data.deviceSecret) {
        setSavedDeviceSecret(remote.result.data.deviceSecret);
      }
      setSavedSessionPhone(remote.result.data.account.normalizedPhone);
      setSavedAccountSnapshot(remote.result.data.account);
    }
    return remote.result;
  }

  return {
    ok: false,
    status: 503,
    data: { error: 'Unable to reset your PIN right now.' },
  };
}

export async function fetchAccountSnapshotApi(
  normalizedPhone: string,
  force = false
): Promise<BackendAccountPayload | null> {
  const suffix = force ? '?force=1' : '';
  const remote = await fetchJsonWithRetry<{ account?: BackendAccountPayload }>(
    `/api/account/${encodeURIComponent(normalizedPhone)}${suffix}`
  );
  if (remote.available && remote.result.ok && remote.result.data.account) {
    setSavedAccountSnapshot(remote.result.data.account);
    return remote.result.data.account;
  }
  return null;
}

export async function saveAccountSnapshotApi(
  normalizedPhone: string,
  accountState: unknown
): Promise<void> {
  const remote = await fetchJsonWithRetry<{ account?: BackendAccountPayload }>(
    `/api/account/${encodeURIComponent(normalizedPhone)}`,
    {
      method: 'PUT',
      body: JSON.stringify(accountState),
    }
  );
  if (remote.available && remote.result.ok && remote.result.data.account) {
    setSavedAccountSnapshot(remote.result.data.account);
  }
}

export async function lookupEmPayAccountApi(identifier: string): Promise<
  ApiResult<{
    normalizedPhone?: string;
    accountNumber?: string;
    fullName?: string;
    firstName?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    normalizedPhone?: string;
    accountNumber?: string;
    fullName?: string;
    firstName?: string;
  }>('/api/accounts/lookup', {
    method: 'POST',
    body: JSON.stringify({ identifier }),
  });

  if (remote.available) return remote.result;

  return {
    ok: false,
    status: 503,
    data: { error: 'Unable to look up E&M Pay account right now.' },
  };
}

export async function transferToEmPayAccountApi(payload: {
  senderNormalizedPhone: string;
  recipientIdentifier: string;
  amount: number;
  note?: string;
  pin: string;
  idempotencyKey?: string;
  stepUpChallengeId?: string;
  stepUpOtpCode?: string;
  faceSignature?: number[];
  livenessPassed?: boolean;
}): Promise<ApiResult<{ senderAccount?: BackendAccountPayload; transaction?: unknown }>> {
  const device = await getDeviceIdentity();
  const remote = await fetchJsonOnce<{
    senderAccount?: BackendAccountPayload;
    transaction?: unknown;
  }>('/api/transfer/em-pay', {
    method: 'POST',
    body: JSON.stringify({ ...payload, deviceLabel: device.deviceLabel }),
  });

  if (remote.available) {
    return remote.result;
  }

  return {
    ok: false,
    status: remote.reason === 'timeout' ? 504 : 503,
    data: {
      uncertain: true,
      requiresVerification: true,
      error:
        remote.reason === 'timeout'
          ? 'Transfer request timed out before confirmation. Check your transaction history before retrying to avoid duplicate transfers.'
          : 'Connection lost while submitting transfer. Check your transaction history before retrying.',
    },
  };
}

export interface BankDirectoryItem {
  code: string;
  name: string;
}

export async function fetchNigerianBanksApi(): Promise<{
  ok: boolean;
  source?: string;
  requiresApiKey?: boolean;
  banks: BankDirectoryItem[];
}> {
  const remote = await fetchJsonWithRetry<{
    source?: string;
    requiresApiKey?: boolean;
    banks?: BankDirectoryItem[];
  }>('/api/banks', { method: 'GET' });

  if (remote.available && remote.result.ok && Array.isArray(remote.result.data.banks)) {
    return {
      ok: true,
      source: remote.result.data.source,
      requiresApiKey: remote.result.data.requiresApiKey,
      banks: remote.result.data.banks,
    };
  }

  return {
    ok: false,
    source: 'offline',
    requiresApiKey: true,
    banks: [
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
    ],
  };
}

export async function resolveOtherBankAccountApi(payload: {
  accountNumber: string;
  bankCode?: string;
  bankName?: string;
}): Promise<
  ApiResult<{
    accountNumber?: string;
    accountName?: string;
    bankCode?: string;
    source?: string;
    missingApiKey?: boolean;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    accountNumber?: string;
    accountName?: string;
    bankCode?: string;
    source?: string;
    missingApiKey?: boolean;
  }>('/api/banks/resolve', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (remote.available) {
    return remote.result;
  }

  return {
    ok: false,
    status: 503,
    data: {
      missingApiKey: true,
      error: 'Bank lookup service is unavailable offline.',
    },
  };
}

export interface BankAccountMatch {
  bankCode: string;
  bankName: string;
  accountNumber: string;
  accountName: string;
  fromRecents?: boolean;
}

export async function lookupAccountAcrossBanksApi(
  accountNumber: string
): Promise<
  ApiResult<{
    matches?: BankAccountMatch[];
    scannedCount?: number;
    source?: string;
    missingApiKey?: boolean;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    matches?: BankAccountMatch[];
    scannedCount?: number;
    source?: string;
    missingApiKey?: boolean;
  }>('/api/banks/lookup-multi', {
    method: 'POST',
    body: JSON.stringify({ accountNumber }),
  });

  if (remote.available) {
    return remote.result;
  }

  return {
    ok: false,
    status: 503,
    data: {
      missingApiKey: true,
      matches: [],
      error: 'Bank lookup service is unavailable offline.',
    },
  };
}

export interface VirtualAccountInfo {
  accountNumber: string;
  bankName: string;
  accountName: string;
  orderRef: string;
  flwRef?: string;
  createdAt: string;
}

export interface FlwDepositRecord {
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
  createdAt: string;
}

export async function getFundingOverviewApi(normalizedPhone: string): Promise<{
  deposit: FlwDepositRecord | null;
  virtualAccount: VirtualAccountInfo | null;
}> {
  const remote = await fetchJsonWithRetry<{
    deposit?: FlwDepositRecord | null;
    virtualAccount?: VirtualAccountInfo | null;
  }>(`/api/add-money/pending/${encodeURIComponent(normalizedPhone)}`, { method: 'GET' });
  if (remote.available && remote.result.ok) {
    return {
      deposit: remote.result.data.deposit ?? null,
      virtualAccount: remote.result.data.virtualAccount ?? null,
    };
  }
  return { deposit: null, virtualAccount: null };
}

export async function getPendingFlwDepositApi(
  normalizedPhone: string
): Promise<FlwDepositRecord | null> {
  const overview = await getFundingOverviewApi(normalizedPhone);
  return overview.deposit;
}

export async function verifyKycAndGenerateVirtualAccountApi(payload: {
  normalizedPhone: string;
  idType: 'bvn' | 'nin';
  idNumber: string;
  consentAccepted: boolean;
  firebaseUid?: string;
}): Promise<
  ApiResult<{
    status?: 'successful' | 'failed' | 'pending';
    virtualAccount?: VirtualAccountInfo;
    account?: BackendAccountPayload;
    profile?: BackendAccountPayload['profile'];
    missingApiKey?: boolean;
    message?: string;
    error?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    status?: 'successful' | 'failed' | 'pending';
    virtualAccount?: VirtualAccountInfo;
    account?: BackendAccountPayload;
    profile?: BackendAccountPayload['profile'];
    missingApiKey?: boolean;
    message?: string;
    error?: string;
  }>('/api/kyc/verify-and-generate-va', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  if (remote.available) {
    return remote.result;
  }

  return {
    ok: false,
    status: 503,
    data: {
      error: 'Cannot connect to E&M Pay server for identity verification.',
      status: 'failed',
    },
  };
}

export async function createPermanentVirtualAccountApi(payload: {
  normalizedPhone: string;
  bvn?: string;
  idType?: 'bvn' | 'nin';
  idNumber?: string;
  consentAccepted?: boolean;
  firebaseUid?: string;
}): Promise<
  ApiResult<{
    virtualAccount?: VirtualAccountInfo;
    account?: BackendAccountPayload;
    missingApiKey?: boolean;
    error?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    virtualAccount?: VirtualAccountInfo;
    account?: BackendAccountPayload;
    missingApiKey?: boolean;
    error?: string;
  }>('/api/add-money/virtual-account', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (remote.available) {
    return remote.result;
  }
  return {
    ok: false,
    status: 503,
    data: { error: 'Cannot reach E&M Pay server to generate permanent bank account.' },
  };
}

export async function createFlwBankTransferDepositApi(payload: {
  normalizedPhone: string;
  amount: number;
}): Promise<ApiResult<{ deposit?: FlwDepositRecord; missingApiKey?: boolean }>> {
  const remote = await fetchJsonWithRetry<{
    deposit?: FlwDepositRecord;
    missingApiKey?: boolean;
  }>('/api/add-money/bank-transfer', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (remote.available) return remote.result;
  return {
    ok: false,
    status: 503,
    data: { error: 'Cannot reach E&M Pay server to create bank transfer deposit.' },
  };
}

export async function createFlwCheckoutDepositApi(payload: {
  normalizedPhone: string;
  amount: number;
  redirectUrl?: string;
}): Promise<ApiResult<{ deposit?: FlwDepositRecord; missingApiKey?: boolean }>> {
  const remote = await fetchJsonWithRetry<{
    deposit?: FlwDepositRecord;
    missingApiKey?: boolean;
  }>('/api/add-money/checkout', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (remote.available) return remote.result;
  return {
    ok: false,
    status: 503,
    data: { error: 'Cannot reach E&M Pay server to create checkout link.' },
  };
}

export async function verifyFlwDepositApi(payload: {
  normalizedPhone: string;
  txRef: string;
  transactionId?: string;
}): Promise<
  ApiResult<{
    status?: 'pending' | 'credited' | 'failed';
    alreadyCredited?: boolean;
    message?: string;
    account?: BackendAccountPayload;
    transaction?: unknown;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    status?: 'pending' | 'credited' | 'failed';
    alreadyCredited?: boolean;
    message?: string;
    account?: BackendAccountPayload;
    transaction?: unknown;
  }>('/api/add-money/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (remote.available) return remote.result;
  return {
    ok: false,
    status: 503,
    data: { error: 'Cannot reach E&M Pay server to verify deposit.' },
  };
}

export const SUPPORT_EMAIL = 'support@fastdlexpress.com';

export interface BankTransferDiagnosticFundingSource {
  currency?: string;
  availableBalance?: number | null;
  ledgerBalance?: number | null;
}

export async function fetchBankTransferFeeApi(amount: number): Promise<
  ApiResult<{
    amount?: number;
    customerFee?: number;
    providerFee?: number | null;
    currency?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    amount?: number;
    customerFee?: number;
    providerFee?: number | null;
    currency?: string;
  }>(`/api/transfer/bank/fee?amount=${encodeURIComponent(String(amount || 0))}`, {
    method: 'GET',
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to check transfer fee right now.' } };
}

export async function transferToOtherBankApi(payload: {
  senderNormalizedPhone: string;
  accountNumber: string;
  bankCode?: string;
  bankName: string;
  recipientName: string;
  amount: number;
  note?: string;
  pin: string;
  idempotencyKey?: string;
  stepUpChallengeId?: string;
  stepUpOtpCode?: string;
  faceSignature?: number[];
  livenessPassed?: boolean;
  voucherId?: string;
}): Promise<
  ApiResult<{
    senderAccount?: BackendAccountPayload;
    transaction?: unknown;
    missingApiKey?: boolean;
    providerRejected?: boolean;
    transferStatus?: 'Initiated' | 'Processing' | 'Successful' | 'Failed' | 'Reversed';
    providerHttpStatus?: number | null;
    providerMessage?: string;
    errorCode?: string;
    diagnosticCategory?: string;
    diagnosticHint?: string;
    fundingSource?: BankTransferDiagnosticFundingSource | null;
    outboundIp?: string | null;
    reference?: string;
  }>
> {
  // Single-attempt fetch only: NEVER auto-retry bank transfers on timeout/network failure
  const device = await getDeviceIdentity();
  const remote = await fetchJsonOnce<{
    senderAccount?: BackendAccountPayload;
    transaction?: unknown;
    missingApiKey?: boolean;
    providerRejected?: boolean;
    transferStatus?: 'Initiated' | 'Processing' | 'Successful' | 'Failed' | 'Reversed';
    providerHttpStatus?: number | null;
    providerMessage?: string;
    errorCode?: string;
    diagnosticCategory?: string;
    diagnosticHint?: string;
    fundingSource?: BankTransferDiagnosticFundingSource | null;
    outboundIp?: string | null;
    reference?: string;
  }>(
    '/api/transfer/bank',
    {
      method: 'POST',
      body: JSON.stringify({ ...payload, deviceLabel: device.deviceLabel }),
    },
    26000
  );
  if (remote.available) {
    return remote.result;
  }
  return {
    ok: false,
    status: remote.reason === 'timeout' ? 504 : 503,
    data: {
      uncertain: true,
      requiresVerification: true,
      error:
        remote.reason === 'timeout'
          ? 'Network timeout waiting for bank transfer confirmation. Check your Transaction History before retrying to avoid duplicate transfers.'
          : 'Connection lost while contacting FastDL Bank. Check your Transaction History before retrying.',
    },
  };
}

export async function verifyBankTransferStatusApi(payload: {
  normalizedPhone: string;
  reference: string;
}): Promise<
  ApiResult<{
    status?: 'Initiated' | 'Processing' | 'Pending' | 'Successful' | 'Failed' | 'Reversed';
    senderAccount?: BackendAccountPayload;
    transaction?: unknown;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    status?: 'Initiated' | 'Processing' | 'Pending' | 'Successful' | 'Failed' | 'Reversed';
    senderAccount?: BackendAccountPayload;
    transaction?: unknown;
  }>('/api/transfer/bank/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (remote.available) {
    return remote.result;
  }
  return {
    ok: false,
    status: 503,
    data: { error: 'Cannot reach FastDL Bank server to verify transfer status.' },
  };
}

export type VtuProviderId = 'flutterwave' | 'vtpass' | 'clubkonnect' | 'vtugate' | 'custom_vtu';
export type VtuCarrierId = 'mtn' | 'airtel' | 'glo' | '9mobile';

export interface VtuMarkupRule {
  mode: 'fixed' | 'percent';
  value: number;
}

export interface BillsCatalogResponse {
  ok: boolean;
  airtimeEnabled: boolean;
  dataEnabled: boolean;
  provider: VtuProviderId;
  providerConfigured: boolean;
  airtimeMarkupByCarrier: Record<VtuCarrierId, VtuMarkupRule>;
  dataMarkupByCarrier: Record<VtuCarrierId, VtuMarkupRule>;
}

export interface LiveDataPlanItem {
  id: string;
  billerCode: string;
  itemCode: string;
  providerPlanCode?: string;
  billType: string;
  size: string;
  validity: string;
  price: number;
  payAmount: number;
  cashback: number;
  category: 'Hot' | 'Daily' | 'Weekly' | 'Monthly' | 'Mega';
}

export async function fetchBillsCatalogApi(): Promise<BillsCatalogResponse> {
  const defaultAirtimeMarkup: Record<VtuCarrierId, VtuMarkupRule> = {
    mtn: { mode: 'percent', value: 3 },
    airtel: { mode: 'percent', value: 3 },
    glo: { mode: 'percent', value: 3 },
    '9mobile': { mode: 'percent', value: 3 },
  };
  const defaultDataMarkup: Record<VtuCarrierId, VtuMarkupRule> = {
    mtn: { mode: 'percent', value: 40 },
    airtel: { mode: 'percent', value: 40 },
    glo: { mode: 'percent', value: 40 },
    '9mobile': { mode: 'percent', value: 40 },
  };
  const remote = await fetchJsonWithRetry<BillsCatalogResponse>('/api/bills/catalog', {
    method: 'GET',
  });
  if (remote.available && remote.result.ok) {
    return {
      ok: true,
      airtimeEnabled: remote.result.data.airtimeEnabled ?? true,
      dataEnabled: remote.result.data.dataEnabled ?? true,
      provider: remote.result.data.provider ?? 'vtugate',
      providerConfigured: Boolean(remote.result.data.providerConfigured),
      airtimeMarkupByCarrier: remote.result.data.airtimeMarkupByCarrier ?? defaultAirtimeMarkup,
      dataMarkupByCarrier: remote.result.data.dataMarkupByCarrier ?? defaultDataMarkup,
    };
  }
  return {
    ok: false,
    airtimeEnabled: true,
    dataEnabled: true,
    provider: 'vtugate',
    providerConfigured: false,
    airtimeMarkupByCarrier: defaultAirtimeMarkup,
    dataMarkupByCarrier: defaultDataMarkup,
  };
}

export async function fetchLiveDataPlansApi(
  carrier: string
): Promise<{ source: string; providerConfigured: boolean; plans: LiveDataPlanItem[] }> {
  const remote = await fetchJsonWithRetry<{
    source?: string;
    providerConfigured?: boolean;
    plans?: LiveDataPlanItem[];
  }>(`/api/bills/data-plans/${encodeURIComponent(carrier)}`, {
    method: 'GET',
  });
  if (remote.available && remote.result.ok && Array.isArray(remote.result.data.plans)) {
    return {
      source: remote.result.data.source || 'vtugate',
      providerConfigured: Boolean(remote.result.data.providerConfigured),
      plans: remote.result.data.plans,
    };
  }
  return { source: 'unconfigured', providerConfigured: false, plans: [] };
}

export async function payBillApi(payload: {
  normalizedPhone: string;
  pin: string;
  amount: number;
  faceAmount?: number;
  category: TransactionCategory;
  recipientPhone: string;
  carrier: string;
  title: string;
  counterparty: string;
  billerCode?: string;
  itemCode?: string;
  planId?: string;
  billType?: string;
  cashbackEarned?: number;
  idempotencyKey?: string;
  stepUpChallengeId?: string;
  stepUpOtpCode?: string;
  faceSignature?: number[];
  livenessPassed?: boolean;
  voucherId?: string;
}): Promise<
  ApiResult<{
    pending?: boolean;
    vtuWalletUnfunded?: boolean;
    account?: BackendAccountPayload;
    transaction?: unknown;
    cashbackEarned?: number;
  }>
> {
  const device = await getDeviceIdentity();
  const remote = await fetchJsonOnce<{
    pending?: boolean;
    vtuWalletUnfunded?: boolean;
    account?: BackendAccountPayload;
    transaction?: unknown;
    cashbackEarned?: number;
  }>('/api/bills/pay', {
    method: 'POST',
    body: JSON.stringify({ ...payload, deviceLabel: device.deviceLabel }),
  });

  if (remote.available) {
    return remote.result;
  }

  return {
    ok: false,
    status: remote.reason === 'timeout' ? 504 : 503,
    data: {
      uncertain: true,
      requiresVerification: true,
      error:
        remote.reason === 'timeout'
          ? 'Bill payment timed out before confirmation. Check your Transaction History before retrying.'
          : 'Cannot reach E&M Pay server to complete this bill payment.',
    },
  };
}

export async function verifyBillStatusApi(payload: {
  normalizedPhone: string;
  reference: string;
}): Promise<
  ApiResult<{
    status?: 'Pending' | 'Successful' | 'Failed' | 'Reversed';
    account?: BackendAccountPayload;
    transaction?: unknown;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    status?: 'Pending' | 'Successful' | 'Failed' | 'Reversed';
    account?: BackendAccountPayload;
    transaction?: unknown;
  }>('/api/bills/verify', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (remote.available) return remote.result;
  return {
    ok: false,
    status: 503,
    data: { error: 'Cannot reach server to verify recharge status.' },
  };
}

// --- ADMIN VTU MANAGEMENT HELPERS ---
export interface AdminCustomDataBundle {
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

export interface AdminVtuOrder {
  reference: string;
  normalizedPhone: string;
  customerName: string;
  serviceType: 'airtime' | 'data';
  carrier: VtuCarrierId;
  recipientPhone: string;
  planId?: string;
  planLabel?: string;
  wholesaleAmount: number;
  retailAmount: number;
  profitAmount: number;
  realizedProfit: number;
  provider: VtuProviderId;
  providerReference?: string;
  status: 'Pending' | 'Successful' | 'Failed';
  failureReason?: string;
  createdAt: string;
  completedAt?: string;
}

export interface AdminVtuOverviewResponse {
  ok: boolean;
  settings: {
    airtimeEnabled: boolean;
    dataEnabled: boolean;
    provider: VtuProviderId;
    customBaseUrl: string;
    effectiveBaseUrl: string;
    providerConfigured: boolean;
    hasApiKey: boolean;
    maskedApiKey: string;
    hasSecretKey: boolean;
    maskedSecretKey: string;
    hasUserId: boolean;
    maskedUserId: string;
    hasWebhookSecret: boolean;
    airtimeMarkupByCarrier: Record<VtuCarrierId, VtuMarkupRule>;
    dataMarkupByCarrier: Record<VtuCarrierId, VtuMarkupRule>;
    customDataBundles: AdminCustomDataBundle[];
    updatedAt: string;
  };
  metrics: {
    totalOrders: number;
    successfulCount: number;
    pendingCount: number;
    failedCount: number;
    airtimeSales: number;
    dataSales: number;
    totalProfitEarned: number;
  };
  webhookUrls: {
    flutterwave: string;
    vtu: string;
  };
  orders: AdminVtuOrder[];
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

export interface AdminAppSettings {
  depositsEnabled: boolean;
  bankTransfersEnabled: boolean;
  emPayTransfersEnabled: boolean;
  stampDuty?: StampDutySettings;
  updatedAt?: string;
}

export interface AdminUserSummary {
  normalizedPhone: string;
  accountNumber: string;
  fullName: string;
  email: string;
  phone: string;
  tier: string;
  balance: number;
  frozen: boolean;
  bvnVerified: boolean;
  ninVerified: boolean;
  virtualAccountNumber: string;
  virtualBankName: string;
  createdAt: string;
  transactionCount?: number;
  transactionVolume?: number;
  transactionRateScore?: number;
}

export interface AdminDepositRecord extends FlwDepositRecord {
  customerName: string;
  creditedAt?: string;
}

export interface AdminOutboundTransferRecord {
  reference: string;
  normalizedPhone: string;
  customerName: string;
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
  status: 'Initiated' | 'Processing' | 'Pending' | 'Successful' | 'Failed' | 'Reversed';
  failureReason?: string;
  providerHttpStatus?: number;
  providerMessage?: string;
  errorCode?: string;
  diagnosticHint?: string;
  fundingSourceAvailable?: number | null;
  fundingSourceLedger?: number | null;
  outboundIp?: string | null;
  createdAt: string;
  updatedAt?: string;
  reversedAt?: string;
}

export interface SupportTicketRecord {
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

export interface AdminAppOverviewResponse {
  ok: boolean;
  adminEmail: string;
  appSettings: AdminAppSettings;
  gatewayStatus: {
    flwConfigured: boolean;
    flwWebhookHashConfigured: boolean;
    vtuConfigured: boolean;
    vtuProvider: VtuProviderId;
    geminiConfigured?: boolean;
    supportEmail?: string;
  };
  summary: {
    totalUsers: number;
    verifiedUsers: number;
    frozenUsers: number;
    totalCustomerBalances: number;
    totalPendingDeposits: number;
    totalCreditedDeposits: number;
    totalOutboundTransfers: number;
    pendingOutboundTransfers: number;
    failedOutboundTransfers?: number;
    reversedOutboundTransfers?: number;
    totalWebhookLogs: number;
    totalSupportTickets?: number;
  };
  users: AdminUserSummary[];
  deposits: AdminDepositRecord[];
  transfers: AdminOutboundTransferRecord[];
  webhookLogs: Array<Record<string, unknown>>;
  supportTickets?: SupportTicketRecord[];
}

export async function getAdminStatusApi(): Promise<
  ApiResult<{
    claimed?: boolean;
    envConfigured?: boolean;
    authorizedEmail?: boolean;
    adminEmail?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    claimed?: boolean;
    envConfigured?: boolean;
    authorizedEmail?: boolean;
    adminEmail?: string;
  }>('/api/admin/status', { method: 'GET' });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server for admin status.' } };
}

export async function setupAdminPasscodeApi(
  passcode: string
): Promise<ApiResult<{ adminToken?: string; adminEmail?: string }>> {
  const remote = await fetchJsonWithRetry<{ adminToken?: string; adminEmail?: string }>(
    '/api/admin/setup',
    {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to set admin passcode.' } };
}

export async function unlockAdminApi(
  passcode: string
): Promise<ApiResult<{ adminToken?: string; adminEmail?: string }>> {
  const remote = await fetchJsonWithRetry<{ adminToken?: string; adminEmail?: string }>(
    '/api/admin/unlock',
    {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to unlock admin.' } };
}

export async function checkAdminEmailStatusApi(email: string): Promise<
  ApiResult<{
    authorizedEmail?: boolean;
    adminEmail?: string;
    claimed?: boolean;
    envConfigured?: boolean;
    activeSessionMatches?: boolean;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    authorizedEmail?: boolean;
    adminEmail?: string;
    claimed?: boolean;
    envConfigured?: boolean;
    activeSessionMatches?: boolean;
  }>('/api/admin/email-status', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to verify admin email.' } };
}

export async function requestAdminEmailOtpApi(
  email: string
): Promise<ApiResult<{ maskedEmail?: string; message?: string }>> {
  const remote = await fetchJsonWithRetry<{ maskedEmail?: string; message?: string }>(
    '/api/admin/email-request-otp',
    {
      method: 'POST',
      body: JSON.stringify({ email }),
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to send admin email verification.' } };
}

export async function setupAdminByEmailApi(payload: {
  email: string;
  passcode: string;
  otpCode?: string;
}): Promise<ApiResult<{ adminToken?: string; adminEmail?: string }>> {
  const remote = await fetchJsonWithRetry<{ adminToken?: string; adminEmail?: string }>(
    '/api/admin/email-setup',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to complete admin setup.' } };
}

export async function unlockAdminByEmailApi(payload: {
  email: string;
  passcode: string;
}): Promise<ApiResult<{ adminToken?: string; adminEmail?: string }>> {
  const remote = await fetchJsonWithRetry<{ adminToken?: string; adminEmail?: string }>(
    '/api/admin/email-unlock',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to log into Admin.' } };
}

export async function fetchAdminAppOverviewApi(
  adminToken: string
): Promise<ApiResult<Partial<AdminAppOverviewResponse>>> {
  const remote = await fetchJsonWithRetry<Partial<AdminAppOverviewResponse>>(
    '/api/admin/app/overview',
    {
      method: 'GET',
      headers: { 'X-Admin-Token': adminToken },
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server for app operations overview.' } };
}

export interface AdminFlwDiagnosticsResponse {
  currency?: string;
  availableBalance?: number;
  ledgerBalance?: number;
  keyMode?: 'live' | 'test';
  transfersApiOk?: boolean;
  transfersApiMessage?: string;
  outboundIp?: string;
  webhookUrl?: string;
  webhookHashConfigured?: boolean;
  issues?: string[];
}

export async function fetchAdminFlwBalanceApi(
  adminToken: string
): Promise<ApiResult<AdminFlwDiagnosticsResponse>> {
  const remote = await fetchJsonWithRetry<AdminFlwDiagnosticsResponse>('/api/admin/flw/balance', {
    method: 'GET',
    headers: { 'X-Admin-Token': adminToken },
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server for Flutterwave NGN balance.' } };
}

export async function updateAdminAppSettingsApi(
  adminToken: string,
  payload: Partial<AdminAppSettings>
): Promise<ApiResult<{ appSettings?: AdminAppSettings }>> {
  const remote = await fetchJsonWithRetry<{ appSettings?: AdminAppSettings }>(
    '/api/admin/app/settings',
    {
      method: 'PUT',
      headers: { 'X-Admin-Token': adminToken },
      body: JSON.stringify(payload),
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to save app settings.' } };
}

export async function toggleAdminUserFreezeApi(
  adminToken: string,
  normalizedPhone: string,
  frozen?: boolean
): Promise<ApiResult<{ normalizedPhone?: string; frozen?: boolean }>> {
  const remote = await fetchJsonWithRetry<{ normalizedPhone?: string; frozen?: boolean }>(
    `/api/admin/users/${encodeURIComponent(normalizedPhone)}/freeze`,
    {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
      body: JSON.stringify(typeof frozen === 'boolean' ? { frozen } : {}),
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to update customer restriction.' } };
}

export async function adminVerifyDepositApi(
  adminToken: string,
  txRef: string
): Promise<ApiResult<{ status?: string; message?: string; deposit?: AdminDepositRecord }>> {
  const remote = await fetchJsonWithRetry<{
    status?: string;
    message?: string;
    deposit?: AdminDepositRecord;
  }>(`/api/admin/deposits/${encodeURIComponent(txRef)}/verify`, {
    method: 'POST',
    headers: { 'X-Admin-Token': adminToken },
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to verify deposit.' } };
}

export async function adminVerifyOutboundTransferApi(
  adminToken: string,
  reference: string
): Promise<ApiResult<{ status?: string; transfer?: AdminOutboundTransferRecord }>> {
  const remote = await fetchJsonWithRetry<{
    status?: string;
    transfer?: AdminOutboundTransferRecord;
  }>(`/api/admin/transfers/${encodeURIComponent(reference)}/verify`, {
    method: 'POST',
    headers: { 'X-Admin-Token': adminToken },
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to verify bank transfer.' } };
}

export async function fetchAdminVtuOverviewApi(
  adminToken: string
): Promise<ApiResult<Partial<AdminVtuOverviewResponse>>> {
  const remote = await fetchJsonWithRetry<Partial<AdminVtuOverviewResponse>>(
    '/api/admin/vtu/overview',
    {
      method: 'GET',
      headers: { 'X-Admin-Token': adminToken },
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server for admin overview.' } };
}

export async function updateAdminVtuSettingsApi(
  adminToken: string,
  payload: {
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
  }
): Promise<ApiResult> {
  const remote = await fetchJsonWithRetry<Record<string, unknown>>('/api/admin/vtu/settings', {
    method: 'PUT',
    headers: { 'X-Admin-Token': adminToken },
    body: JSON.stringify(payload),
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to save VTU settings.' } };
}

export async function saveAdminDataBundleApi(
  adminToken: string,
  bundle: Partial<AdminCustomDataBundle>
): Promise<ApiResult<{ bundle?: AdminCustomDataBundle }>> {
  const remote = await fetchJsonWithRetry<{ bundle?: AdminCustomDataBundle }>(
    '/api/admin/vtu/bundles',
    {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
      body: JSON.stringify(bundle),
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to save data bundle.' } };
}

export async function deleteAdminDataBundleApi(
  adminToken: string,
  bundleId: string
): Promise<ApiResult> {
  const remote = await fetchJsonWithRetry<Record<string, unknown>>(
    `/api/admin/vtu/bundles/${encodeURIComponent(bundleId)}`,
    {
      method: 'DELETE',
      headers: { 'X-Admin-Token': adminToken },
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to delete data bundle.' } };
}

export async function fetchAdminVtuBalanceApi(
  adminToken: string
): Promise<
  ApiResult<{
    provider?: string;
    currency?: string;
    availableBalance?: number;
    ledgerBalance?: number;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    provider?: string;
    currency?: string;
    availableBalance?: number;
    ledgerBalance?: number;
  }>('/api/admin/vtu/balance', {
    method: 'GET',
    headers: { 'X-Admin-Token': adminToken },
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to fetch provider balance.' } };
}

export async function verifyAdminVtuOrderApi(
  adminToken: string,
  reference: string
): Promise<ApiResult<{ order?: AdminVtuOrder }>> {
  const remote = await fetchJsonWithRetry<{ order?: AdminVtuOrder }>(
    `/api/admin/vtu/verify/${encodeURIComponent(reference)}`,
    {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot reach server to verify VTU order.' } };
}

export async function autoCheckDepositApi(
  normalizedPhone: string,
  force = false
): Promise<
  ApiResult<{
    credited: boolean;
    amount?: number;
    creditedCount?: number;
    account?: BackendAccountPayload;
    transaction?: unknown;
    pendingCount?: number;
  }>
> {
  const qs = force ? '?force=1' : '';
  const remote = await fetchJsonWithRetry<{
    credited: boolean;
    amount?: number;
    creditedCount?: number;
    account?: BackendAccountPayload;
    transaction?: unknown;
    pendingCount?: number;
  }>(`/api/add-money/auto-check/${encodeURIComponent(normalizedPhone)}${qs}`, {
    method: 'GET',
  });

  if (remote.available) {
    return remote.result;
  }

  return {
    ok: true,
    status: 200,
    data: { credited: false, pendingCount: 0 },
  };
}

export async function fetchSupportConfigApi(): Promise<
  ApiResult<{
    supportEmail?: string;
    aiConfigured?: boolean;
    aiModel?: string;
    liveVoiceModel?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    supportEmail?: string;
    aiConfigured?: boolean;
    aiModel?: string;
    liveVoiceModel?: string;
  }>('/api/support/config', { method: 'GET' });
  if (remote.available) return remote.result;
  return {
    ok: false,
    status: 503,
    data: { supportEmail: SUPPORT_EMAIL, aiConfigured: false },
  };
}

export async function askAiAssistantApi(payload: {
  messages: Array<{ role: 'user' | 'model'; text: string }>;
  topic?: string;
}): Promise<
  ApiResult<{
    reply?: string;
    model?: string;
    supportEmail?: string;
    missingApiKey?: boolean;
  }>
> {
  const remote = await fetchJsonOnce<{
    reply?: string;
    model?: string;
    supportEmail?: string;
    missingApiKey?: boolean;
  }>(
    '/api/ai/assistant',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    },
    25000
  );
  if (remote.available) return remote.result;
  return {
    ok: false,
    status: remote.reason === 'timeout' ? 504 : 503,
    data: {
      supportEmail: SUPPORT_EMAIL,
      error: `AI Assistant could not be reached right now. Contact Customer Service at ${SUPPORT_EMAIL}.`,
    },
  };
}

export async function submitSupportTicketApi(payload: {
  subject: string;
  message: string;
  category?: string;
  email?: string;
  customerName?: string;
  transactionReference?: string;
}): Promise<
  ApiResult<{
    ticket?: SupportTicketRecord;
    supportEmail?: string;
    emailDispatched?: boolean;
    message?: string;
  }>
> {
  const remote = await fetchJsonWithRetry<{
    ticket?: SupportTicketRecord;
    supportEmail?: string;
    emailDispatched?: boolean;
    message?: string;
  }>('/api/support/ticket', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (remote.available) return remote.result;
  return {
    ok: false,
    status: 503,
    data: { error: `Unable to submit support ticket. Email ${SUPPORT_EMAIL} directly.` },
  };
}

export async function resolveAdminSupportTicketApi(
  adminToken: string,
  ticketId: string
): Promise<ApiResult<{ ticket?: SupportTicketRecord }>> {
  const remote = await fetchJsonWithRetry<{ ticket?: SupportTicketRecord }>(
    `/api/admin/support/tickets/${encodeURIComponent(ticketId)}/resolve`,
    {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Cannot update support ticket status.' } };
}

export async function saveSecurityQuestionsApi(payload: {
  normalizedPhone: string;
  question: string;
  answer: string;
  pin: string;
}): Promise<ApiResult<{ account?: BackendAccountPayload }>> {
  const remote = await fetchJsonWithRetry<{ account?: BackendAccountPayload }>(
    '/api/account/security-questions',
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  if (remote.available) {
    if (remote.result.ok && remote.result.data.account) {
      setSavedAccountSnapshot(remote.result.data.account);
    }
    return remote.result;
  }
  return { ok: false, status: 503, data: { error: 'Unable to save security question right now.' } };
}

export async function enrollFaceIdApi(payload: {
  faceSignature: number[];
  livenessPassed: boolean;
}): Promise<ApiResult<{ account?: BackendAccountPayload }>> {
  const device = await getDeviceIdentity();
  const remote = await fetchJsonWithRetry<{ account?: BackendAccountPayload }>(
    '/api/account/face-enroll',
    {
      method: 'POST',
      body: JSON.stringify({
        ...payload,
        deviceId: device.deviceId,
        deviceLabel: device.deviceLabel,
      }),
    }
  );
  if (remote.available) {
    if (remote.result.ok && remote.result.data.account) {
      setSavedAccountSnapshot(remote.result.data.account);
    }
    return remote.result;
  }
  return { ok: false, status: 503, data: { error: 'Unable to save Face Liveness profile right now.' } };
}

export async function removeTrustedDeviceApi(
  deviceId: string
): Promise<ApiResult<{ account?: BackendAccountPayload }>> {
  const remote = await fetchJsonWithRetry<{ account?: BackendAccountPayload }>(
    `/api/account/trusted-devices/${encodeURIComponent(deviceId)}`,
    { method: 'DELETE' }
  );
  if (remote.available) {
    if (remote.result.ok && remote.result.data.account) {
      setSavedAccountSnapshot(remote.result.data.account);
    }
    return remote.result;
  }
  return { ok: false, status: 503, data: { error: 'Unable to remove device right now.' } };
}

export async function closeAccountApi(payload: {
  normalizedPhone: string;
  pin: string;
  reason?: string;
}): Promise<ApiResult<{ message?: string }>> {
  const remote = await fetchJsonOnce<{ message?: string }>('/api/account/close', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (remote.available) {
    return remote.result;
  }
  return { ok: false, status: 503, data: { error: 'Unable to reach server to close account.' } };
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

export interface RewardsPromoSettings {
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

export async function fetchRewardsPromoApi(): Promise<ApiResult<{ promoSettings: RewardsPromoSettings }>> {
  const remote = await fetchJsonWithRetry<{ promoSettings: RewardsPromoSettings }>('/api/rewards/promo', {
    method: 'GET',
  });
  if (remote.available) {
    return remote.result;
  }
  return {
    ok: true,
    status: 200,
    data: {
      promoSettings: {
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
        promoOffers: [],
      },
    },
  };
}

export async function updateRewardsPromoApi(
  payload: Partial<RewardsPromoSettings>,
  adminToken?: string
): Promise<ApiResult<{ promoSettings?: RewardsPromoSettings }>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminToken) {
    headers['X-Admin-Token'] = adminToken;
  }
  const remote = await fetchJsonOnce<{ promoSettings?: RewardsPromoSettings }>('/api/admin/rewards/promo', {
    method: 'PUT',
    headers,
    body: JSON.stringify(payload),
  });
  if (remote.available) {
    return remote.result;
  }
  return { ok: false, status: 503, data: { error: 'Unable to update promo settings.' } };
}

export async function broadcastPromoApi(
  payload: { targetPhone?: string; title?: string; body?: string; category?: string },
  adminToken?: string
): Promise<ApiResult<{ sentCount?: number; message?: string }>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (adminToken) {
    headers['X-Admin-Token'] = adminToken;
  }
  const remote = await fetchJsonOnce<{ sentCount?: number; message?: string }>('/api/admin/broadcast-promo', {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });
  if (remote.available) {
    return remote.result;
  }
  return { ok: false, status: 503, data: { error: 'Unable to broadcast promo.' } };
}

export function buildWebSocketUrl(
  pathname: string,
  query?: Record<string, string | undefined>
): string {
  const apiBase = getApiBaseUrl();
  const origin =
    apiBase ||
    (typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'http://localhost:3000');
  const wsOrigin = origin.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:');
  const url = new URL(pathname, wsOrigin);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v) url.searchParams.set(k, v);
    }
  }
  return url.toString();
}

export interface LiveAppStateResponse {
  version?: number;
  serverTime?: string;
  supportEmail?: string;
  appSettings?: AdminAppSettings;
  promoSettings?: RewardsPromoSettings;
  account?: BackendAccountPayload;
}

export async function fetchLiveAppStateApi(): Promise<ApiResult<LiveAppStateResponse>> {
  const remote = await fetchJsonWithRetry<LiveAppStateResponse>('/api/app/live-state', {
    method: 'GET',
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: {} };
}

export interface QrResolvedRecipient {
  accountNumber: string;
  fullName: string;
  firstName: string;
  phoneMasked: string;
  bankName: string;
  tier?: string;
}

export async function resolveQrAccountApi(
  code: string
): Promise<ApiResult<{ recipient?: QrResolvedRecipient }>> {
  const remote = await fetchJsonWithRetry<{ recipient?: QrResolvedRecipient }>(
    `/api/qr/resolve?code=${encodeURIComponent(code)}`,
    { method: 'GET' }
  );
  if (remote.available) return remote.result;
  return {
    ok: false,
    status: 503,
    data: { error: 'Unable to verify scanned QR account right now.' },
  };
}

export interface ReferralDashboardData {
  referralCode: string;
  referralLink: string;
  perReferralBonus: number;
  refereeWelcomeBonus: number;
  maxReferralsRewarded: number;
  invitedCount: number;
  totalBonusEarned: number;
  invitedUsers: Array<{
    normalizedPhone: string;
    firstName: string;
    phoneMasked: string;
    joinedAt: string;
    bonusAmount: number;
    status: 'Credited' | 'Pending';
  }>;
}

export async function fetchMyReferralsApi(): Promise<ApiResult<Partial<ReferralDashboardData>>> {
  const remote = await fetchJsonWithRetry<Partial<ReferralDashboardData>>('/api/referrals/me', {
    method: 'GET',
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to load referrals right now.' } };
}

export async function runAdminStampDutyApi(
  adminToken: string,
  payload?: { force?: boolean; amount?: number; minBalance?: number }
): Promise<
  ApiResult<{
    alreadyRan?: boolean;
    billingMonth?: string;
    deductedCount?: number;
    skippedCount?: number;
    totalDeducted?: number;
    message?: string;
    stampDuty?: StampDutySettings;
  }>
> {
  const remote = await fetchJsonOnce<{
    alreadyRan?: boolean;
    billingMonth?: string;
    deductedCount?: number;
    skippedCount?: number;
    totalDeducted?: number;
    message?: string;
    stampDuty?: StampDutySettings;
  }>('/api/admin/stamp-duty/run', {
    method: 'POST',
    headers: { 'X-Admin-Token': adminToken },
    body: JSON.stringify(payload ?? {}),
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to execute monthly stamp duty deduction.' } };
}

export interface MarketplaceStoreSummary {
  vendorPhone: string;
  storeName: string;
  whatsappNumber: string;
  category: string;
  businessAddress: string;
  productCount: number;
}

export interface MarketplaceFeedResponse {
  ok: boolean;
  products: import('../types/banking').MarketplaceProduct[];
  stores: MarketplaceStoreSummary[];
  myVendorApplication: import('../types/banking').MarketplaceVendorApplication | null;
  myProducts: import('../types/banking').MarketplaceProduct[];
  myOrdersAsBuyer: import('../types/banking').MarketplaceOrder[];
  myOrdersAsVendor: import('../types/banking').MarketplaceOrder[];
  supportEmail?: string;
}

export async function fetchMarketplaceConfigApi(): Promise<
  ApiResult<{ mapsApiKey?: string; imagekitEnabled?: boolean; imagekitUrlEndpoint?: string }>
> {
  const remote = await fetchJsonWithRetry<{
    mapsApiKey?: string;
    imagekitEnabled?: boolean;
    imagekitUrlEndpoint?: string;
  }>('/api/marketplace/config', {
    method: 'GET',
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: {} };
}

export async function uploadMarketplaceImageApi(payload: {
  imageDataUrl: string;
  fileName?: string;
  purpose?: 'product' | 'vendor_id' | 'vendor_store';
  adminToken?: string;
}): Promise<
  ApiResult<{
    url?: string;
    thumbnailUrl?: string;
    fileId?: string;
    storage?: 'imagekit' | 'inline_fallback';
  }>
> {
  const headers: Record<string, string> = {};
  if (payload.adminToken) {
    headers['X-Admin-Token'] = payload.adminToken;
  }
  const remote = await fetchJsonOnce<{
    url?: string;
    thumbnailUrl?: string;
    fileId?: string;
    storage?: 'imagekit' | 'inline_fallback';
  }>(
    '/api/marketplace/upload-image',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        imageDataUrl: payload.imageDataUrl,
        fileName: payload.fileName,
        purpose: payload.purpose || 'product',
      }),
    },
    30000
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to upload image right now.' } };
}

export async function fetchMarketplaceFeedApi(): Promise<ApiResult<Partial<MarketplaceFeedResponse>>> {
  const remote = await fetchJsonWithRetry<Partial<MarketplaceFeedResponse>>('/api/marketplace/feed', {
    method: 'GET',
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to load FDL Marketplace right now.' } };
}

export async function placeMarketplaceOrderApi(payload: {
  productId: string;
  quantity: number;
  deliveryAddressNote: string;
  lat: number;
  lng: number;
  accuracy?: number;
  durationMinutes?: number;
  locationConsentAccepted: boolean;
}): Promise<
  ApiResult<{
    order?: import('../types/banking').MarketplaceOrder;
    message?: string;
  }>
> {
  const remote = await fetchJsonOnce<{
    order?: import('../types/banking').MarketplaceOrder;
    message?: string;
  }>('/api/marketplace/orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to place marketplace order.' } };
}

export async function updateMarketplaceOrderLocationApi(
  orderId: string,
  payload: {
    active?: boolean;
    lat?: number;
    lng?: number;
    accuracy?: number;
    durationMinutes?: number;
  }
): Promise<ApiResult<{ order?: import('../types/banking').MarketplaceOrder }>> {
  const remote = await fetchJsonOnce<{ order?: import('../types/banking').MarketplaceOrder }>(
    `/api/marketplace/orders/${encodeURIComponent(orderId)}/location`,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to update live delivery location.' } };
}

export async function cancelMarketplaceOrderApi(
  orderId: string
): Promise<ApiResult<{ order?: import('../types/banking').MarketplaceOrder }>> {
  const remote = await fetchJsonOnce<{ order?: import('../types/banking').MarketplaceOrder }>(
    `/api/marketplace/orders/${encodeURIComponent(orderId)}/cancel`,
    { method: 'POST' }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to cancel order.' } };
}

export async function payMarketplaceOrderOnDeliveryApi(
  orderId: string,
  pin: string
): Promise<
  ApiResult<{
    order?: import('../types/banking').MarketplaceOrder;
    transaction?: unknown;
    account?: BackendAccountPayload;
  }>
> {
  const remote = await fetchJsonOnce<{
    order?: import('../types/banking').MarketplaceOrder;
    transaction?: unknown;
    account?: BackendAccountPayload;
  }>(`/api/marketplace/orders/${encodeURIComponent(orderId)}/pay`, {
    method: 'POST',
    body: JSON.stringify({ pin }),
  });
  if (remote.available) {
    if (remote.result.ok && remote.result.data.account) {
      setSavedAccountSnapshot(remote.result.data.account);
    }
    return remote.result;
  }
  return { ok: false, status: 503, data: { error: 'Unable to process delivery payment.' } };
}

export interface AdminMarketplaceOverviewResponse {
  ok: boolean;
  applications: import('../types/banking').MarketplaceVendorApplication[];
  products: import('../types/banking').MarketplaceProduct[];
  orders: import('../types/banking').MarketplaceOrder[];
  summary: {
    pendingVendors: number;
    approvedVendors: number;
    pendingProducts: number;
    publishedProducts: number;
    activeOrders: number;
    completedOrders: number;
  };
}

export async function fetchAdminMarketplaceOverviewApi(
  adminToken: string
): Promise<ApiResult<Partial<AdminMarketplaceOverviewResponse>>> {
  const remote = await fetchJsonWithRetry<Partial<AdminMarketplaceOverviewResponse>>(
    '/api/admin/marketplace/overview',
    {
      method: 'GET',
      headers: { 'X-Admin-Token': adminToken },
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to fetch Admin Marketplace overview.' } };
}

export async function adminDecideProductApi(
  adminToken: string,
  productId: string,
  decision: 'approve' | 'reject' | 'unpublish',
  reason?: string
): Promise<ApiResult<{ product?: import('../types/banking').MarketplaceProduct }>> {
  const remote = await fetchJsonOnce<{ product?: import('../types/banking').MarketplaceProduct }>(
    `/api/admin/marketplace/products/${encodeURIComponent(productId)}/decision`,
    {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
      body: JSON.stringify({ decision, reason }),
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to update product status.' } };
}

export async function adminDirectPublishProductApi(
  adminToken: string,
  payload: {
    vendorPhone?: string;
    storeName?: string;
    vendorAddress?: string;
    title: string;
    description: string;
    category: string;
    price: number;
    stock: number;
    deliveryNote?: string;
    imageDataUrl?: string;
  }
): Promise<ApiResult<{ product?: import('../types/banking').MarketplaceProduct }>> {
  const remote = await fetchJsonOnce<{ product?: import('../types/banking').MarketplaceProduct }>(
    '/api/admin/marketplace/products',
    {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
      body: JSON.stringify(payload),
    },
    25000
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to publish product.' } };
}

export async function adminDeleteMarketplaceProductApi(
  adminToken: string,
  productId: string
): Promise<ApiResult<{ deletedProductId?: string; message?: string }>> {
  const remote = await fetchJsonOnce<{ deletedProductId?: string; message?: string }>(
    `/api/admin/marketplace/products/${encodeURIComponent(productId)}`,
    {
      method: 'DELETE',
      headers: { 'X-Admin-Token': adminToken },
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to delete product right now.' } };
}


export async function adminDispatchMarketplaceOrderApi(
  adminToken: string,
  orderId: string
): Promise<ApiResult<{ order?: import('../types/banking').MarketplaceOrder }>> {
  const remote = await fetchJsonOnce<{ order?: import('../types/banking').MarketplaceOrder }>(
    `/api/admin/marketplace/orders/${encodeURIComponent(orderId)}/dispatch`,
    {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to dispatch marketplace order.' } };
}

export async function adminDecideVendorApi(
  adminToken: string,
  vendorPhone: string,
  decision: 'approve' | 'reject',
  reason?: string
): Promise<ApiResult<{ vendorApplication?: unknown }>> {
  const remote = await fetchJsonOnce<{ vendorApplication?: unknown }>(
    `/api/admin/marketplace/vendors/${encodeURIComponent(vendorPhone)}/decision`,
    {
      method: 'POST',
      headers: { 'X-Admin-Token': adminToken },
      body: JSON.stringify({ decision, reason }),
    }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to update vendor status.' } };
}

export async function applyAsVendorApi(payload: unknown): Promise<ApiResult<{ application?: unknown }>> {
  const remote = await fetchJsonOnce<{ application?: unknown }>('/api/marketplace/vendor/apply', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to submit vendor application.' } };
}

export async function submitMarketplaceProductApi(payload: unknown): Promise<ApiResult<{ product?: unknown }>> {
  const remote = await fetchJsonOnce<{ product?: unknown }>('/api/marketplace/products', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to submit product.' } };
}

export async function dispatchMarketplaceOrderApi(orderId: string): Promise<ApiResult<{ order?: unknown }>> {
  const remote = await fetchJsonOnce<{ order?: unknown }>(
    `/api/marketplace/orders/${encodeURIComponent(orderId)}/dispatch`,
    { method: 'POST' }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to dispatch order.' } };
}

export async function deleteMarketplaceProductApi(productId: string): Promise<ApiResult<{ success?: boolean }>> {
  const remote = await fetchJsonOnce<{ success?: boolean }>(
    `/api/marketplace/products/${encodeURIComponent(productId)}`,
    { method: 'DELETE' }
  );
  if (remote.available) return remote.result;
  return { ok: false, status: 503, data: { error: 'Unable to delete product.' } };
}




