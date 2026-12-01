import { Capacitor } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';

const DEVICE_ID_STORAGE_KEY = 'fastdl_trusted_device_id_v1';

export interface DeviceIdentity {
  deviceId: string;
  deviceLabel: string;
}

let cachedDeviceId: string | null = null;

function buildDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Unknown Device';
  const ua = navigator.userAgent || '';
  const isNative = Capacitor.isNativePlatform();
  const platform = Capacitor.getPlatform();

  let os = 'Device';
  if (isNative && platform === 'android') os = 'Android APK';
  else if (isNative && platform === 'ios') os = 'iPhone App';
  else if (/Android/i.test(ua)) os = 'Android';
  else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iPhone';
  else if (/Windows/i.test(ua)) os = 'Windows PC';
  else if (/Mac OS X/i.test(ua)) os = 'Mac';
  else if (/Linux/i.test(ua)) os = 'Linux';

  let browser = '';
  if (isNative) browser = 'Mobile';
  else if (/Edg\//i.test(ua)) browser = 'Edge';
  else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';
  else if (/Firefox\//i.test(ua)) browser = 'Firefox';
  else browser = 'Browser';

  return `${os} · ${browser}`;
}

function generateNewDeviceId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `dev_${rand.slice(0, 28)}`;
}

export function getCachedDeviceIdentity(): DeviceIdentity {
  let id = cachedDeviceId;
  if (!id && typeof window !== 'undefined') {
    try {
      const fromLs = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (fromLs && fromLs.trim().length >= 8) {
        id = fromLs.trim();
        cachedDeviceId = id;
      }
    } catch {
      // Ignore storage access errors
    }
  }
  if (!id) {
    id = generateNewDeviceId();
    cachedDeviceId = id;
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
      } catch {
        // Ignore
      }
    }
  }
  return {
    deviceId: id,
    deviceLabel: buildDeviceLabel(),
  };
}

export async function getDeviceIdentity(): Promise<DeviceIdentity> {
  const label = buildDeviceLabel();
  if (cachedDeviceId) {
    return { deviceId: cachedDeviceId, deviceLabel: label };
  }

  let storedId: string | null = null;
  if (typeof window !== 'undefined') {
    try {
      const ls = window.localStorage.getItem(DEVICE_ID_STORAGE_KEY);
      if (ls && ls.trim().length >= 8) storedId = ls.trim();
    } catch {
      // Ignore
    }
  }

  if (!storedId && Capacitor.isNativePlatform()) {
    try {
      const pref = await Preferences.get({ key: DEVICE_ID_STORAGE_KEY });
      if (pref.value && pref.value.trim().length >= 8) {
        storedId = pref.value.trim();
      }
    } catch {
      // Ignore Preferences fallback error
    }
  }

  if (!storedId) {
    storedId = generateNewDeviceId();
  }

  cachedDeviceId = storedId;

  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(DEVICE_ID_STORAGE_KEY, storedId);
    } catch {
      // Ignore
    }
  }
  if (Capacitor.isNativePlatform()) {
    void Preferences.set({ key: DEVICE_ID_STORAGE_KEY, value: storedId }).catch(() => {});
  }

  return {
    deviceId: storedId,
    deviceLabel: label,
  };
}
