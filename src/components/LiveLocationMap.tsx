import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  APIProvider,
  APILoadingStatus,
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useApiLoadingStatus,
  useMap,
} from '@vis.gl/react-google-maps';
import { Crosshair, ExternalLink, MapPin, Navigation, Store } from 'lucide-react';
import { fetchMarketplaceConfigApi } from '../utils/authApi';

declare const __GMP_FALLBACK_KEY__: string | undefined;
declare const google: any;

interface LatLng {
  lat: number;
  lng: number;
}

interface LiveLocationMapProps {
  buyerLocation: LatLng | null;
  buyerLabel?: string;
  buyerUpdatedAt?: string;
  buyerAccuracy?: number;
  liveActive?: boolean;
  vendorLocation?: LatLng | null;
  vendorLabel?: string;
  editable?: boolean;
  onSelectPosition?: (coords: LatLng) => void;
  heightClassName?: string;
}

const DEFAULT_LAGOS_CENTER: LatLng = { lat: 6.5244, lng: 3.3792 };

function haversineKm(a: LatLng, b: LatLng): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const CameraAutoSync: React.FC<{
  buyerLocation: LatLng | null;
  vendorLocation: LatLng | null;
}> = ({ buyerLocation, vendorLocation }) => {
  const map = useMap();

  useEffect(() => {
    if (!map) return;
    if (buyerLocation && vendorLocation && typeof google !== 'undefined' && google.maps?.LatLngBounds) {
      const bounds = new google.maps.LatLngBounds();
      bounds.extend(buyerLocation);
      bounds.extend(vendorLocation);
      map.fitBounds(bounds, { top: 48, bottom: 48, left: 48, right: 48 });
    } else if (buyerLocation) {
      map.panTo(buyerLocation);
    } else if (vendorLocation) {
      map.panTo(vendorLocation);
    }
  }, [map, buyerLocation?.lat, buyerLocation?.lng, vendorLocation?.lat, vendorLocation?.lng]);

  return null;
};

const MapApiMonitor: React.FC<{ onAuthError: () => void }> = ({ onAuthError }) => {
  const status = useApiLoadingStatus();
  useEffect(() => {
    if (status === APILoadingStatus.AUTH_FAILURE || status === APILoadingStatus.FAILED) {
      onAuthError();
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  }, [status, onAuthError]);
  return null;
};

const BuyerLiveMarker: React.FC<{
  position: LatLng;
  label: string;
  liveActive: boolean;
  accuracy?: number;
  updatedAt?: string;
}> = ({ position, label, liveActive, accuracy, updatedAt }) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [openInfo, setOpenInfo] = useState(false);

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        title={label}
        onClick={() => setOpenInfo((prev) => !prev)}
      >
        <div className="relative flex items-center justify-center">
          {liveActive && (
            <span className="absolute w-9 h-9 rounded-full bg-emerald-500/35 animate-ping" />
          )}
          <div className="relative w-7 h-7 rounded-full bg-emerald-600 border-2 border-white shadow-lg flex items-center justify-center text-white">
            <Navigation className="w-3.5 h-3.5" />
          </div>
        </div>
      </AdvancedMarker>
      {openInfo && marker && (
        <InfoWindow anchor={marker} onCloseClick={() => setOpenInfo(false)}>
          <div className="text-xs text-[#1A1D23] space-y-0.5 max-w-[200px]">
            <div className="font-bold">{label}</div>
            <div className="text-gray-600 font-mono-tabular">
              {position.lat.toFixed(5)}, {position.lng.toFixed(5)}
            </div>
            {accuracy ? <div className="text-gray-500">Accuracy ±{accuracy}m</div> : null}
            {updatedAt ? (
              <div className="text-emerald-700 font-medium">
                Updated {new Date(updatedAt).toLocaleTimeString()}
              </div>
            ) : null}
          </div>
        </InfoWindow>
      )}
    </>
  );
};

const VendorStoreMarker: React.FC<{
  position: LatLng;
  label: string;
}> = ({ position, label }) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [openInfo, setOpenInfo] = useState(false);

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        title={label}
        onClick={() => setOpenInfo((prev) => !prev)}
      >
        <Pin background="#BA7E44" borderColor="#7A4B22" glyphColor="#FFFFFF" scale={1.05} />
      </AdvancedMarker>
      {openInfo && marker && (
        <InfoWindow anchor={marker} onCloseClick={() => setOpenInfo(false)}>
          <div className="text-xs text-[#1A1D23]">
            <div className="font-bold flex items-center gap-1">
              <Store className="w-3.5 h-3.5 text-[#BA7E44]" />
              {label}
            </div>
            <div className="text-gray-500 mt-0.5">Verified Dispatch Store</div>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

export const LiveLocationMap: React.FC<LiveLocationMapProps> = ({
  buyerLocation,
  buyerLabel = 'Buyer Delivery Location',
  buyerUpdatedAt,
  buyerAccuracy,
  liveActive = true,
  vendorLocation = null,
  vendorLabel = 'Verified Vendor Store',
  editable = false,
  onSelectPosition,
  heightClassName = 'h-[280px] sm:h-[320px]',
}) => {
  const envKey =
    (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) ||
    (typeof __GMP_FALLBACK_KEY__ !== 'undefined' ? __GMP_FALLBACK_KEY__ : '') ||
    '';

  const [apiKey, setApiKey] = useState<string>(envKey);
  const [mapFailed, setMapFailed] = useState(false);

  useEffect(() => {
    if (apiKey) return;
    let cancelled = false;
    void fetchMarketplaceConfigApi().then((res) => {
      if (!cancelled && res.ok && res.data.mapsApiKey) {
        setApiKey(res.data.mapsApiKey);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [apiKey]);

  const activePoint = buyerLocation ?? vendorLocation ?? DEFAULT_LAGOS_CENTER;
  const distanceKm = useMemo(() => {
    if (!buyerLocation || !vendorLocation) return null;
    return haversineKm(buyerLocation, vendorLocation);
  }, [buyerLocation, vendorLocation]);

  const handleMapClick = useCallback(
    (ev: { detail?: { latLng?: { lat: number; lng: number } | null } }) => {
      if (!editable || !onSelectPosition || !ev.detail?.latLng) return;
      onSelectPosition({
        lat: Number(ev.detail.latLng.lat.toFixed(6)),
        lng: Number(ev.detail.latLng.lng.toFixed(6)),
      });
    },
    [editable, onSelectPosition]
  );

  const externalMapsUrl = buyerLocation
    ? `https://www.google.com/maps?q=${buyerLocation.lat},${buyerLocation.lng}`
    : null;

  return (
    <div className="rounded-2xl overflow-hidden border border-gray-200 bg-white">
      <div className={`relative w-full ${heightClassName}`}>
        {apiKey && !mapFailed ? (
          <APIProvider apiKey={apiKey} libraries={['marker']} language="en" region="NG">
            <MapApiMonitor onAuthError={() => setMapFailed(true)} />
            <GoogleMap
              mapId="DEMO_MAP_ID"
              defaultCenter={activePoint}
              defaultZoom={buyerLocation ? 15 : 12}
              gestureHandling="greedy"
              disableDefaultUI={false}
              streetViewControl={false}
              mapTypeControl={false}
              onClick={handleMapClick}
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              style={{ width: '100%', height: '100%' }}
            >
              <CameraAutoSync buyerLocation={buyerLocation} vendorLocation={vendorLocation} />
              {buyerLocation && (
                <BuyerLiveMarker
                  position={buyerLocation}
                  label={buyerLabel}
                  liveActive={liveActive}
                  accuracy={buyerAccuracy}
                  updatedAt={buyerUpdatedAt}
                />
              )}
              {vendorLocation && (
                <VendorStoreMarker position={vendorLocation} label={vendorLabel} />
              )}
            </GoogleMap>
          </APIProvider>
        ) : (
          <div className="w-full h-full bg-[#FAF7F2] flex flex-col items-center justify-center p-5 text-center">
            <div className="w-11 h-11 rounded-2xl bg-[#F5EBDD] text-[#9C6230] flex items-center justify-center mb-2.5">
              <MapPin className="w-5 h-5" />
            </div>
            <div className="text-sm font-bold text-[#1A1D23]">
              {buyerLocation ? 'Live GPS Coordinates Active' : 'Waiting for GPS Coordinates'}
            </div>
            {buyerLocation ? (
              <p className="text-xs text-gray-600 mt-1 font-mono-tabular">
                {buyerLocation.lat.toFixed(5)}, {buyerLocation.lng.toFixed(5)}
                {buyerAccuracy ? ` (±${buyerAccuracy}m)` : ''}
              </p>
            ) : (
              <p className="text-xs text-gray-500 mt-1 max-w-xs">
                Tap &ldquo;Use Current GPS Location&rdquo; to capture live coordinates for delivery.
              </p>
            )}
          </div>
        )}

        {editable && (
          <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 flex justify-center">
            <span className="px-3 py-1 rounded-full bg-white/95 text-[#1A1D23] text-[11px] font-semibold shadow-sm border border-gray-200 flex items-center gap-1.5">
              <Crosshair className="w-3.5 h-3.5 text-[#BA7E44]" />
              Tap anywhere on the map to fine-tune your delivery pin
            </span>
          </div>
        )}
      </div>

      <div className="px-3.5 py-2.5 bg-[#FAF7F2] border-t border-gray-100 flex flex-wrap items-center justify-between gap-2 text-[11.5px]">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${
              liveActive && buyerLocation ? 'bg-emerald-500 animate-pulse' : 'bg-gray-400'
            }`}
          />
          <span className="font-semibold text-[#1A1D23] truncate">
            {buyerLocation
              ? `${buyerLocation.lat.toFixed(5)}, ${buyerLocation.lng.toFixed(5)}`
              : 'No GPS coordinates yet'}
          </span>
          {distanceKm !== null && (
            <span className="text-gray-500 tabular-nums">
              · {distanceKm < 1 ? `${Math.round(distanceKm * 1000)}m away` : `${distanceKm.toFixed(1)} km away`}
            </span>
          )}
        </div>

        {externalMapsUrl && (
          <a
            href={externalMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-[#9C6230] hover:underline shrink-0"
          >
            <span>Open in Google Maps</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
    </div>
  );
};
