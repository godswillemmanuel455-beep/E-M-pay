export interface BiometricSupportInfo {
  supported: boolean;
  platformSensorAvailable: boolean;
  inIframe: boolean;
}

export interface BiometricAuthResult {
  ok: boolean;
  mode?: 'hardware' | 'webauthn' | 'preview';
  credentialId?: string;
  reason?: 'cancelled' | 'unsupported' | 'not_enrolled' | 'error' | 'iframe_blocked';
  error?: string;
}

const CRED_STORAGE_PREFIX = 'fastdl_biometric_cred_';

function getStorageKey(normalizedPhone: string): string {
  const clean = (normalizedPhone || 'default').replace(/\D/g, '') || 'default';
  return `${CRED_STORAGE_PREFIX}${clean}`;
}

export function getStoredBiometricCredentialId(normalizedPhone: string): string | null {
  try {
    return localStorage.getItem(getStorageKey(normalizedPhone));
  } catch {
    return null;
  }
}

export function saveStoredBiometricCredentialId(
  normalizedPhone: string,
  credentialId: string
): void {
  try {
    localStorage.setItem(getStorageKey(normalizedPhone), credentialId);
  } catch {
    // Ignore storage errors
  }
}

export function isEmbeddedIframe(): boolean {
  return false;
}

export async function checkBiometricSupport(): Promise<BiometricSupportInfo> {
  const supported = typeof window !== 'undefined' && typeof window.PublicKeyCredential === 'function';
  return {
    supported,
    platformSensorAvailable: supported,
    inIframe: false,
  };
}

export async function enrollPhoneFingerprint(params: {
  normalizedPhone: string;
  displayName: string;
  phoneLabel: string;
}): Promise<BiometricAuthResult> {
  if (typeof window === 'undefined' || typeof window.PublicKeyCredential !== 'function') {
    return {
      ok: false,
      reason: 'unsupported',
      error: 'Device biometrics (WebAuthn) is not supported in this browser.',
    };
  }

  try {
    const challenge = new Uint8Array(32);
    window.crypto.getRandomValues(challenge);
    const userId = new TextEncoder().encode(params.normalizedPhone || 'user');

    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: 'FastDL Bank & E&M Pay', id: window.location.hostname },
        user: {
          id: userId,
          name: params.normalizedPhone,
          displayName: params.displayName || 'FastDL User',
        },
        pubKeyCredParams: [
          { alg: -7, type: 'public-key' },
          { alg: -257, type: 'public-key' },
        ],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'preferred',
        },
        timeout: 60000,
        attestation: 'none',
      },
    })) as PublicKeyCredential | null;

    if (!credential) {
      return {
        ok: false,
        reason: 'cancelled',
        error: 'Phone fingerprint registration was cancelled or timed out.',
      };
    }

    const credentialId = credential.id;
    saveStoredBiometricCredentialId(params.normalizedPhone, credentialId);

    return {
      ok: true,
      mode: 'webauthn',
      credentialId,
    };
  } catch (err) {
    return {
      ok: false,
      reason: 'error',
      error: err instanceof Error ? err.message : 'Phone fingerprint registration failed.',
    };
  }
}

export async function verifyPhoneFingerprint(params: {
  normalizedPhone: string;
  storedCredentialId?: string;
  hardwareMode?: 'hardware' | 'webauthn' | 'preview';
}): Promise<BiometricAuthResult> {
  if (typeof window === 'undefined' || typeof window.PublicKeyCredential !== 'function') {
    return {
      ok: false,
      reason: 'unsupported',
      error: 'Device biometrics (WebAuthn) is not supported in this browser.',
    };
  }

  try {
    const challenge = new Uint8Array(32);
    window.crypto.getRandomValues(challenge);

    const storedId = params.storedCredentialId || getStoredBiometricCredentialId(params.normalizedPhone);
    let allowCredentials: PublicKeyCredentialDescriptor[] | undefined = undefined;

    if (storedId) {
      try {
        allowCredentials = [
          {
            id: Uint8Array.from(atob(storedId.replace(/-/g, '+').replace(/_/g, '/')), (c) =>
              c.charCodeAt(0)
            ),
            type: 'public-key',
          },
        ];
      } catch {
        // If raw base64 decode fails, allow platform authenticator generally
      }
    }

    const assertion = (await navigator.credentials.get({
      publicKey: {
        challenge,
        timeout: 60000,
        userVerification: 'required',
        ...(allowCredentials && allowCredentials.length > 0 ? { allowCredentials } : {}),
      },
    })) as PublicKeyCredential | null;

    if (!assertion) {
      return {
        ok: false,
        reason: 'cancelled',
        error: 'Fingerprint verification was cancelled or timed out.',
      };
    }

    const credentialId = assertion.id;
    if (!storedId && params.normalizedPhone) {
      saveStoredBiometricCredentialId(params.normalizedPhone, credentialId);
    }

    return {
      ok: true,
      mode: 'webauthn',
      credentialId,
    };
  } catch (err) {
    return {
      ok: false,
      reason: 'error',
      error: err instanceof Error ? err.message : 'Fingerprint verification failed.',
    };
  }
}
