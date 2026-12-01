import { Capacitor } from '@capacitor/core';
import { Geolocation } from '@capacitor/geolocation';

export interface LiveCoordinates {
  lat: number;
  lng: number;
  accuracy?: number;
}

export async function requestCurrentCoordinates(): Promise<LiveCoordinates> {
  if (Capacitor.isNativePlatform()) {
    const perms = await Geolocation.requestPermissions();
    if (perms.location !== 'granted' && perms.coarseLocation !== 'granted') {
      throw new Error('Location permission denied. Enable GPS permission in App Settings to share live location.');
    }
    const pos = await Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      timeout: 12000,
    });
    return {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: Math.round(pos.coords.accuracy || 0),
    };
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Browser geolocation is unavailable on this device.');
  }

  return new Promise<LiveCoordinates>((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          reject(new Error('Location permission denied. Allow location access or drop a delivery pin on the map.'));
        } else {
          reject(new Error(err.message || 'Could not acquire GPS fix. Tap the map to drop your exact delivery pin.'));
        }
      },
      { enableHighAccuracy: true, timeout: 12000, maximumAge: 10000 }
    );
  });
}

export function startLiveCoordinatesWatch(
  onUpdate: (coords: LiveCoordinates) => void,
  onError?: (message: string) => void
): () => void {
  let stopped = false;
  let webWatchId: number | null = null;
  let capWatchId: string | null = null;

  if (Capacitor.isNativePlatform()) {
    void Geolocation.requestPermissions()
      .then((perms) => {
        if (stopped) return;
        if (perms.location !== 'granted' && perms.coarseLocation !== 'granted') {
          onError?.('Location permission denied.');
          return;
        }
        return Geolocation.watchPosition(
          { enableHighAccuracy: true, timeout: 15000 },
          (position, err) => {
            if (stopped) return;
            if (err) {
              onError?.(err.message || 'Live GPS tracking paused.');
              return;
            }
            if (position) {
              onUpdate({
                lat: position.coords.latitude,
                lng: position.coords.longitude,
                accuracy: Math.round(position.coords.accuracy || 0),
              });
            }
          }
        );
      })
      .then((id) => {
        if (typeof id === 'string') {
          if (stopped) {
            void Geolocation.clearWatch({ id });
          } else {
            capWatchId = id;
          }
        }
      })
      .catch((err) => {
        if (!stopped) onError?.(err instanceof Error ? err.message : 'Unable to watch GPS location.');
      });
  } else if (typeof navigator !== 'undefined' && navigator.geolocation) {
    webWatchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (stopped) return;
        onUpdate({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
        });
      },
      (err) => {
        if (!stopped) onError?.(err.message || 'Live browser GPS tracking unavailable.');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 }
    );
  }

  return () => {
    stopped = true;
    if (webWatchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(webWatchId);
    }
    if (capWatchId) {
      void Geolocation.clearWatch({ id: capWatchId });
    }
  };
}

export async function compressImageFileToDataUrl(
  file: File,
  maxDimension = 960,
  quality = 0.78
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Select a valid JPG, PNG, or WebP image file.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to decode selected image.'));
      el.src = objectUrl;
    });
    const ratio = Math.min(1, maxDimension / Math.max(img.width, img.height, 1));
    const width = Math.max(1, Math.round(img.width * ratio));
    const height = Math.max(1, Math.round(img.height * ratio));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas compression is unavailable.');
    }
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', quality);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
