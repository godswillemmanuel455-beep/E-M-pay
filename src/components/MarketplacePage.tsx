import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Crosshair,
  FileCheck2,
  Loader2,
  Lock,
  MapPin,
  Navigation,
  PackageCheck,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Store,
  Trash2,
  Truck,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { formatNaira } from '../data/initialState';
import type {
  MarketplaceOrder,
  MarketplaceProduct,
  MarketplaceVendorApplication,
  Transaction,
  UserProfile,
} from '../types/banking';
import {
  applyAsVendorApi,
  cancelMarketplaceOrderApi,
  deleteMarketplaceProductApi,
  dispatchMarketplaceOrderApi,
  fetchMarketplaceFeedApi,
  type MarketplaceStoreSummary,
  payMarketplaceOrderOnDeliveryApi,
  placeMarketplaceOrderApi,
  submitMarketplaceProductApi,
  updateMarketplaceOrderLocationApi,
  uploadMarketplaceImageApi,
} from '../utils/authApi';
import type { BackendAccountPayload } from './AuthScreens';
import {
  compressImageFileToDataUrl,
  requestCurrentCoordinates,
  startLiveCoordinatesWatch,
} from '../utils/liveGeolocation';
import { LiveLocationMap } from './LiveLocationMap';

interface MarketplacePageProps {
  profile: UserProfile;
  balance: number;
  frozen?: boolean;
  initialTab?: 'explore' | 'orders' | 'sell';
  onBack: () => void;
  onUpdateAccountFromBackend: (account: BackendAccountPayload) => void;
  onCompleteReceipt: (transaction: Transaction) => void;
  onNotify: (msg: string) => void;
}

const MARKET_CATEGORIES = [
  'All',
  'Electronics & Gadgets',
  'Fashion & Apparel',
  'Phones & Accessories',
  'Home & Kitchen',
  'Food & Groceries',
  'Beauty & Wellness',
  'Computing',
  'General',
];

export const MarketplacePage: React.FC<MarketplacePageProps> = ({
  profile,
  balance,
  frozen = false,
  initialTab = 'explore',
  onBack,
  onUpdateAccountFromBackend,
  onCompleteReceipt,
  onNotify,
}) => {
  const [activeTab, setActiveTab] = useState<'explore' | 'orders' | 'sell'>(initialTab);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [products, setProducts] = useState<MarketplaceProduct[]>([]);
  const [stores, setStores] = useState<MarketplaceStoreSummary[]>([]);
  const [myVendorApp, setMyVendorApp] = useState<MarketplaceVendorApplication | null>(null);
  const [myProducts, setMyProducts] = useState<MarketplaceProduct[]>([]);
  const [buyerOrders, setBuyerOrders] = useState<MarketplaceOrder[]>([]);
  const [vendorOrders, setVendorOrders] = useState<MarketplaceOrder[]>([]);
  const [bannerNotice, setBannerNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Explore & Checkout state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [selectedStorePhone, setSelectedStorePhone] = useState<string | null>(null);
  const [detailProduct, setDetailProduct] = useState<MarketplaceProduct | null>(null);
  const [checkoutProduct, setCheckoutProduct] = useState<MarketplaceProduct | null>(null);
  const [orderQty, setOrderQty] = useState(1);
  const [deliveryAddressNote, setDeliveryAddressNote] = useState(profile.address || '');
  const [checkoutCoords, setCheckoutCoords] = useState<{
    lat: number;
    lng: number;
    accuracy?: number;
  } | null>(null);
  const [locatingCheckout, setLocatingCheckout] = useState(false);
  const [shareDurationMin, setShareDurationMin] = useState<number>(60);
  const [locationConsentAccepted, setLocationConsentAccepted] = useState(false);
  const [placingOrder, setPlacingOrder] = useState(false);

  // Buyer Pay-on-Delivery PIN modal state
  const [payingOrder, setPayingOrder] = useState<MarketplaceOrder | null>(null);
  const [payPin, setPayPin] = useState('');
  const [payError, setPayError] = useState('');
  const [payingSubmitting, setPayingSubmitting] = useState(false);

  // Active live location broadcasting order IDs (client watch)
  const [streamingOrderId, setStreamingOrderId] = useState<string | null>(null);
  const watchStopRef = useRef<(() => void) | null>(null);
  const lastBroadcastMsRef = useRef<number>(0);

  // Vendor Application state (No phone number upload)
  const [storeName, setStoreName] = useState('');
  const [vendorCategory, setVendorCategory] = useState('Electronics & Gadgets');
  const [businessAddress, setBusinessAddress] = useState(profile.address || '');
  const [businessDescription, setBusinessDescription] = useState('');
  const [pickupCoords, setPickupCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [idType, setIdType] = useState<'NIN' | 'BVN' | 'Govt ID' | 'CAC'>('NIN');
  const [idNumber, setIdNumber] = useState('');
  const [idDocImageDataUrl, setIdDocImageDataUrl] = useState('');
  const [storeProofImageDataUrl, setStoreProofImageDataUrl] = useState('');
  const [submittingVendorApp, setSubmittingVendorApp] = useState(false);

  // Approved Vendor Upload Product state
  const [prodTitle, setProdTitle] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodStock, setProdStock] = useState('5');
  const [prodCategory, setProdCategory] = useState('Electronics & Gadgets');
  const [prodDeliveryNote, setProdDeliveryNote] = useState('Same-day delivery · Pay after inspection');
  const [prodDescription, setProdDescription] = useState('');
  const [prodImageDataUrl, setProdImageDataUrl] = useState('');
  const [submittingProduct, setSubmittingProduct] = useState(false);
  const [uploadingField, setUploadingField] = useState<'product' | 'vendor_id' | 'vendor_store' | null>(
    null
  );
  const [brokenImageUrls, setBrokenImageUrls] = useState<Record<string, boolean>>({});

  const loadFeed = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const res = await fetchMarketplaceFeedApi();
      if (res.ok && res.data) {
        setProducts(res.data.products ?? []);
        setStores(res.data.stores ?? []);
        setMyVendorApp(res.data.myVendorApplication ?? null);
        setMyProducts(res.data.myProducts ?? []);
        setBuyerOrders(res.data.myOrdersAsBuyer ?? []);
        setVendorOrders(res.data.myOrdersAsVendor ?? []);
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadFeed(false);
    const onLiveUpdate = () => {
      void loadFeed(true);
    };
    window.addEventListener('fastdl:live_update', onLiveUpdate);
    return () => {
      window.removeEventListener('fastdl:live_update', onLiveUpdate);
    };
  }, [loadFeed]);

  // Pre-populate rejected application fields for easy resubmission
  useEffect(() => {
    if (myVendorApp && !storeName) {
      setStoreName(myVendorApp.storeName);
      setVendorCategory(myVendorApp.category);
      setBusinessAddress(myVendorApp.businessAddress);
      setBusinessDescription(myVendorApp.businessDescription || '');
      if (myVendorApp.pickupLat && myVendorApp.pickupLng) {
        setPickupCoords({ lat: myVendorApp.pickupLat, lng: myVendorApp.pickupLng });
      }
    }
  }, [myVendorApp, storeName]);

  // Real-time GPS watch for whichever active buyer order the user turned live sharing ON for
  useEffect(() => {
    if (!streamingOrderId) {
      watchStopRef.current?.();
      watchStopRef.current = null;
      return;
    }

    const orderStillActive = buyerOrders.some(
      (o) =>
        o.id === streamingOrderId &&
        o.status !== 'delivered_paid' &&
        o.status !== 'cancelled' &&
        o.liveLocation?.active
    );
    if (!orderStillActive) {
      setStreamingOrderId(null);
      return;
    }

    const stopWatch = startLiveCoordinatesWatch(
      (coords) => {
        const now = Date.now();
        if (now - lastBroadcastMsRef.current < 4000) return;
        lastBroadcastMsRef.current = now;
        void updateMarketplaceOrderLocationApi(streamingOrderId, {
          active: true,
          lat: coords.lat,
          lng: coords.lng,
          accuracy: coords.accuracy,
        }).then((res) => {
          if (res.ok && res.data.order) {
            setBuyerOrders((prev) =>
              prev.map((o) => (o.id === streamingOrderId ? res.data.order! : o))
            );
          }
        });
      },
      (msg) => {
        setBannerNotice({ type: 'err', text: msg });
      }
    );
    watchStopRef.current = stopWatch;

    return () => {
      stopWatch();
      watchStopRef.current = null;
    };
  }, [streamingOrderId, buyerOrders]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== 'All' && p.category !== selectedCategory) return false;
      if (selectedStorePhone && p.vendorPhone !== selectedStorePhone) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.storeName.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [products, searchQuery, selectedCategory, selectedStorePhone]);

  const activeBuyerCount = useMemo(
    () => buyerOrders.filter((o) => o.status === 'awaiting_delivery' || o.status === 'out_for_delivery').length,
    [buyerOrders]
  );

  const activeVendorOrderCount = useMemo(
    () => vendorOrders.filter((o) => o.status === 'awaiting_delivery' || o.status === 'out_for_delivery').length,
    [vendorOrders]
  );

  const handleCaptureCheckoutGps = async () => {
    setLocatingCheckout(true);
    setBannerNotice(null);
    try {
      const coords = await requestCurrentCoordinates();
      setCheckoutCoords(coords);
      setBannerNotice({
        type: 'ok',
        text: `Live GPS locked (${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}). Tap map to adjust if needed.`,
      });
    } catch (err) {
      setBannerNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Unable to capture GPS location.',
      });
      if (!checkoutCoords) {
        setCheckoutCoords({ lat: 6.5244, lng: 3.3792 });
      }
    } finally {
      setLocatingCheckout(false);
    }
  };

  const handleCaptureVendorGps = async () => {
    try {
      const coords = await requestCurrentCoordinates();
      setPickupCoords({ lat: coords.lat, lng: coords.lng });
      onNotify('Store pickup pin captured.');
    } catch (err) {
      setBannerNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not capture store GPS.',
      });
    }
  };

  const handleFileUpload = async (
    file: File | undefined,
    purpose: 'product' | 'vendor_id' | 'vendor_store',
    setter: (imageUrl: string) => void
  ) => {
    if (!file) return;
    setBannerNotice(null);
    setUploadingField(purpose);
    try {
      const compressed = await compressImageFileToDataUrl(file, 1200, 0.84);
      const uploaded = await uploadMarketplaceImageApi({
        imageDataUrl: compressed,
        fileName: file.name,
        purpose,
      });
      if (!uploaded.ok || !uploaded.data.url) {
        setBannerNotice({
          type: 'err',
          text: uploaded.data.error || 'Could not upload image. Please try again.',
        });
        return;
      }
      const nextUrl = uploaded.data.url;
      setBrokenImageUrls((prev) => {
        if (!prev[nextUrl]) return prev;
        const copy = { ...prev };
        delete copy[nextUrl];
        return copy;
      });
      setter(nextUrl);
      onNotify(
        uploaded.data.storage === 'imagekit'
          ? 'Image uploaded to Marketplace CDN.'
          : 'Image attached.'
      );
    } catch (err) {
      setBannerNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not read selected image.',
      });
    } finally {
      setUploadingField((curr) => (curr === purpose ? null : curr));
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!checkoutProduct || placingOrder) return;
    if (frozen) {
      setBannerNotice({ type: 'err', text: 'Your wallet is frozen and cannot place orders.' });
      return;
    }
    if (!locationConsentAccepted) {
      setBannerNotice({
        type: 'err',
        text: 'Confirm live location sharing consent so the vendor can deliver before payment.',
      });
      return;
    }
    if (!checkoutCoords) {
      setBannerNotice({
        type: 'err',
        text: 'Share your current GPS location (or tap the map) before placing order.',
      });
      return;
    }
    if (deliveryAddressNote.trim().length < 4) {
      setBannerNotice({ type: 'err', text: 'Enter your street/landmark delivery instruction.' });
      return;
    }

    setPlacingOrder(true);
    setBannerNotice(null);
    try {
      const res = await placeMarketplaceOrderApi({
        productId: checkoutProduct.id,
        quantity: orderQty,
        deliveryAddressNote: deliveryAddressNote.trim(),
        lat: checkoutCoords.lat,
        lng: checkoutCoords.lng,
        accuracy: checkoutCoords.accuracy,
        durationMinutes: shareDurationMin,
        locationConsentAccepted: true,
      });
      if (!res.ok || !res.data.order) {
        setBannerNotice({ type: 'err', text: res.data.error || 'Could not place order.' });
        return;
      }
      setCheckoutProduct(null);
      setStreamingOrderId(res.data.order.id);
      setActiveTab('orders');
      setBannerNotice({
        type: 'ok',
        text: 'Order placed! Live location sharing is active. Pay from your balance only after delivery.',
      });
      await loadFeed(true);
    } finally {
      setPlacingOrder(false);
    }
  };

  const handleToggleLiveShare = async (order: MarketplaceOrder, nextActive: boolean, durationMinutes?: number) => {
    let lat = order.liveLocation.lat;
    let lng = order.liveLocation.lng;
    let accuracy = order.liveLocation.accuracy;
    if (nextActive) {
      try {
        const fresh = await requestCurrentCoordinates();
        lat = fresh.lat;
        lng = fresh.lng;
        accuracy = fresh.accuracy;
      } catch {
        // Keep last known coordinates if GPS fix times out
      }
    }
    const res = await updateMarketplaceOrderLocationApi(order.id, {
      active: nextActive,
      ...(lat !== null && lng !== null ? { lat, lng, accuracy } : {}),
      ...(durationMinutes ? { durationMinutes } : {}),
    });
    if (res.ok && res.data.order) {
      setBuyerOrders((prev) => prev.map((o) => (o.id === order.id ? res.data.order! : o)));
      if (nextActive) {
        setStreamingOrderId(order.id);
        onNotify('Live location sharing active');
      } else {
        if (streamingOrderId === order.id) setStreamingOrderId(null);
        onNotify('Live location sharing stopped');
      }
    } else {
      setBannerNotice({ type: 'err', text: res.data.error || 'Could not update live location.' });
    }
  };

  const handlePayOnDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingOrder || payingSubmitting) return;
    if (payPin.length !== 4) {
      setPayError('Enter your 4-digit Transaction PIN to release delivery payment.');
      return;
    }
    setPayingSubmitting(true);
    setPayError('');
    try {
      const res = await payMarketplaceOrderOnDeliveryApi(payingOrder.id, payPin);
      if (!res.ok) {
        setPayError(res.data.error || 'Unable to release payment.');
        return;
      }
      if (streamingOrderId === payingOrder.id) setStreamingOrderId(null);
      if (res.data.account) {
        onUpdateAccountFromBackend(res.data.account);
      }
      const tx = res.data.transaction as Transaction | undefined;
      setPayingOrder(null);
      setPayPin('');
      await loadFeed(true);
      if (tx) {
        onCompleteReceipt(tx);
      } else {
        onNotify('Delivery confirmed and paid from wallet!');
      }
    } finally {
      setPayingSubmitting(false);
    }
  };

  const handleSubmitVendorApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingVendorApp) return;
    setBannerNotice(null);
    setSubmittingVendorApp(true);
    try {
      const res = await applyAsVendorApi({
        storeName: storeName.trim(),
        category: vendorCategory,
        businessAddress: businessAddress.trim(),
        businessDescription: businessDescription.trim(),
        pickupLat: pickupCoords?.lat ?? null,
        pickupLng: pickupCoords?.lng ?? null,
        idType,
        idNumber: idNumber.trim(),
        idDocImageDataUrl,
        storeProofImageDataUrl,
      });
      if (!res.ok) {
        setBannerNotice({ type: 'err', text: res.data.error || 'Could not submit vendor application.' });
        return;
      }
      setBannerNotice({
        type: 'ok',
        text:
          res.data.message ||
          'Vendor verification proofs submitted! Upload page unlocks after Admin approval.',
      });
      await loadFeed(true);
    } finally {
      setSubmittingVendorApp(false);
    }
  };

  const handleSubmitProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingProduct) return;
    setBannerNotice(null);
    setSubmittingProduct(true);
    try {
      const res = await submitMarketplaceProductApi({
        title: prodTitle.trim(),
        description: prodDescription.trim(),
        category: prodCategory,
        price: Number(prodPrice),
        stock: Number(prodStock) || 1,
        deliveryNote: prodDeliveryNote.trim(),
        imageDataUrl: prodImageDataUrl,
      });
      if (!res.ok) {
        setBannerNotice({ type: 'err', text: res.data.error || 'Could not submit product.' });
        return;
      }
      setProdTitle('');
      setProdPrice('');
      setProdStock('5');
      setProdDescription('');
      setProdImageDataUrl('');
      setBannerNotice({
        type: 'ok',
        text:
          res.data.message ||
          'Product sent to Admin queue! It goes live on Marketplace as soon as Admin approves & publishes it.',
      });
      await loadFeed(true);
    } finally {
      setSubmittingProduct(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#F4F6F8] flex flex-col overflow-hidden">
      {/* Top Bar */}
      <header className="bg-white border-b border-gray-100 px-4 py-3 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to dashboard"
            className="w-9 h-9 rounded-full bg-[#F4F6F8] hover:bg-gray-200 flex items-center justify-center text-[#1A1D23] shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h1 className="text-[16px] font-bold text-[#1A1D23] truncate flex items-center gap-1.5">
              <span>Verified Marketplace</span>
              <ShieldCheck className="w-4 h-4 text-[#BA7E44] shrink-0" />
            </h1>
            <p className="text-[11px] text-gray-500 truncate">
              Admin-verified stores · Live GPS delivery · Pay from balance after delivery
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-full bg-[#FAF7F2] border border-[#BA7E44]/20 text-[11px] sm:text-xs font-bold text-[#9C6230] tabular-nums">
            <Wallet className="w-3.5 h-3.5 text-[#BA7E44]" />
            <span>{formatNaira(balance)}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadFeed(false)}
            disabled={refreshing}
            aria-label="Refresh marketplace"
            className="w-9 h-9 rounded-full bg-[#F4F6F8] hover:bg-gray-200 flex items-center justify-center text-gray-600"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </header>

      {/* Primary Navigation Tabs */}
      <div className="bg-white border-b border-gray-100 px-4 py-2 flex items-center gap-2 overflow-x-auto shrink-0">
        <button
          type="button"
          onClick={() => setActiveTab('explore')}
          className={`px-4 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
            activeTab === 'explore'
              ? 'bg-[#BA7E44] text-white'
              : 'bg-[#F4F6F8] text-gray-600 hover:text-[#1A1D23]'
          }`}
        >
          <ShoppingBag className="w-3.5 h-3.5" />
          <span>Explore Market ({products.length})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('orders')}
          className={`px-4 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
            activeTab === 'orders'
              ? 'bg-[#BA7E44] text-white'
              : 'bg-[#F4F6F8] text-gray-600 hover:text-[#1A1D23]'
          }`}
        >
          <Truck className="w-3.5 h-3.5" />
          <span>My Orders</span>
          {activeBuyerCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-white/25 text-[10px] tabular-nums">
              {activeBuyerCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('sell')}
          className={`px-4 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-colors flex items-center gap-1.5 ${
            activeTab === 'sell'
              ? 'bg-[#BA7E44] text-white'
              : 'bg-[#F4F6F8] text-gray-600 hover:text-[#1A1D23]'
          }`}
        >
          <Store className="w-3.5 h-3.5" />
          <span>{myVendorApp?.status === 'approved' ? 'My Store & Upload' : 'Sell / Become Vendor'}</span>
          {activeVendorOrderCount > 0 && (
            <span className="px-1.5 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] tabular-nums">
              {activeVendorOrderCount}
            </span>
          )}
        </button>
      </div>

      {bannerNotice && (
        <div
          className={`mx-4 mt-3 px-3.5 py-2.5 rounded-xl text-xs font-medium flex items-center justify-between gap-2 shrink-0 ${
            bannerNotice.type === 'ok'
              ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
              : 'bg-red-50 text-red-700 border border-red-200'
          }`}
        >
          <span>{bannerNotice.text}</span>
          <button type="button" onClick={() => setBannerNotice(null)}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Main Scrollable Viewport */}
      <div className="flex-1 overflow-y-auto p-4 pb-20">
        <div className="max-w-5xl mx-auto space-y-4">
          {loading ? (
            <div className="bg-white rounded-2xl p-12 border border-gray-100 flex flex-col items-center justify-center gap-3 text-center">
              <Loader2 className="w-7 h-7 animate-spin text-[#BA7E44]" />
              <div className="text-sm font-bold text-[#1A1D23]">Loading Verified Marketplace...</div>
            </div>
          ) : activeTab === 'explore' ? (
            <>
              {/* Anti-Scam Trust Guarantee */}
              <section className="rounded-2xl bg-gradient-to-r from-[#2D1B0E] via-[#4A2D16] to-[#7A4B22] text-white p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 max-w-xl">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-amber-200 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Zero-Scam Buyer Protection</span>
                  </div>
                  <h2 className="text-base sm:text-lg font-extrabold leading-snug">
                    Every store &amp; listing is Admin-approved. Pay from balance only after delivery.
                  </h2>
                  <p className="text-xs text-white/85">
                    Share your live delivery GPS pin on Google Maps so verified sellers deliver directly to you before your wallet is debited.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('sell')}
                  className="px-4 h-9 rounded-full bg-white text-[#1A1D23] hover:bg-amber-50 text-xs font-bold shrink-0"
                >
                  {myVendorApp?.status === 'approved' ? 'Manage My Store' : 'Apply as Vendor'}
                </button>
              </section>

              {/* Search & Category Filter */}
              <div className="bg-white rounded-2xl p-3 border border-gray-100 space-y-2.5">
                <div className="relative">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search verified products, stores, or categories..."
                    className="w-full h-10 pl-9 pr-3 rounded-xl bg-[#F4F6F8] text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                  />
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {MARKET_CATEGORIES.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                        selectedCategory === cat
                          ? 'bg-[#F5EBDD] text-[#9C6230]'
                          : 'bg-[#F4F6F8] text-gray-600 hover:text-[#1A1D23]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* Verified Stores Strip */}
              {stores.length > 0 && (
                <section className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-gray-500">
                      Admin-Verified Stores ({stores.length})
                    </h3>
                    {selectedStorePhone && (
                      <button
                        type="button"
                        onClick={() => setSelectedStorePhone(null)}
                        className="text-xs font-semibold text-[#9C6230] hover:underline"
                      >
                        Show all stores
                      </button>
                    )}
                  </div>
                  <div className="flex gap-2.5 overflow-x-auto pb-1">
                    {stores.map((st) => {
                      const active = selectedStorePhone === st.vendorPhone;
                      return (
                        <button
                          key={st.vendorPhone}
                          type="button"
                          onClick={() =>
                            setSelectedStorePhone(active ? null : st.vendorPhone)
                          }
                          className={`min-w-[205px] p-3 rounded-2xl border text-left transition-colors shrink-0 ${
                            active
                              ? 'bg-[#FAF7F2] border-[#BA7E44]'
                              : 'bg-white border-gray-100 hover:border-gray-300'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#1A1D23] truncate">
                              {st.storeName}
                            </span>
                            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                          </div>
                          <div className="text-[11px] text-gray-500 truncate mt-0.5">
                            {st.businessAddress}
                          </div>
                          <div className="text-[11px] font-semibold text-[#9C6230] mt-1">
                            {st.productCount} published · {st.category}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Product Grid */}
              {filteredProducts.length === 0 ? (
                <div className="bg-white rounded-2xl p-10 border border-gray-100 text-center space-y-2">
                  <Store className="w-9 h-9 text-[#BA7E44] mx-auto" />
                  <h3 className="text-sm font-bold text-[#1A1D23]">
                    {products.length === 0
                      ? 'No Admin-Published Products Yet'
                      : 'No Matching Products'}
                  </h3>
                  <p className="text-xs text-gray-500 max-w-md mx-auto">
                    {products.length === 0
                      ? 'Verified merchants apply with proof documents, upload products, and products appear here immediately once approved & published by Admin.'
                      : 'Try clearing your search or switching category filters.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  {filteredProducts.map((product) => {
                    const isOwn = product.vendorPhone === profile.normalizedPhone;
                    return (
                      <article
                        key={product.id}
                        className="bg-white rounded-2xl border border-gray-100 overflow-hidden flex flex-col justify-between shadow-[0_1px_4px_rgba(15,23,42,0.04)] hover:border-[#BA7E44]/40 transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => setDetailProduct(product)}
                          className="text-left block w-full"
                        >
                          <div className="aspect-[4/3] w-full bg-[#FAF7F2] relative overflow-hidden">
                            {product.imageDataUrl && !brokenImageUrls[product.imageDataUrl] ? (
                              <img
                                src={product.imageDataUrl}
                                alt={product.title}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                onError={() =>
                                  setBrokenImageUrls((prev) => ({
                                    ...prev,
                                    [product.imageDataUrl!]: true,
                                  }))
                                }
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-[#BA7E44]">
                                <ShoppingBag className="w-10 h-10" />
                              </div>
                            )}
                            <span className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded-full bg-white/95 text-[#1A1D23] text-[10.5px] font-bold flex items-center gap-1 shadow-xs">
                              <ShieldCheck className="w-3 h-3 text-emerald-600" />
                              Admin Verified
                            </span>
                          </div>

                          <div className="p-3.5 space-y-1.5">
                            <div className="text-[11px] font-medium text-gray-500 truncate">
                              {product.storeName} · {product.category}
                            </div>
                            <h3 className="text-[14.5px] font-bold text-[#1A1D23] leading-snug line-clamp-2">
                              {product.title}
                            </h3>
                            <p className="text-xs text-gray-600 line-clamp-2">{product.description}</p>
                            <div className="pt-1 flex items-baseline justify-between gap-2">
                              <span className="text-base font-extrabold text-[#1A1D23] tabular-nums">
                                {formatNaira(product.price)}
                              </span>
                              <span className="text-[11px] font-semibold text-gray-500 tabular-nums">
                                {product.stock} in stock
                              </span>
                            </div>
                            <div className="text-[11px] text-emerald-700 font-semibold">
                              Buy with Balance (Pay on Delivery → Seller Wallet)
                            </div>
                          </div>
                        </button>

                        <div className="px-3.5 pb-3.5 pt-1 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setDetailProduct(product)}
                            className="h-9 px-3 rounded-xl bg-[#F4F6F8] hover:bg-gray-200 text-[#1A1D23] text-xs font-bold shrink-0"
                          >
                            Details
                          </button>
                          <button
                            type="button"
                            disabled={isOwn || product.stock <= 0 || frozen}
                            onClick={() => {
                              setCheckoutProduct(product);
                              setOrderQty(1);
                              setLocationConsentAccepted(false);
                              setCheckoutCoords(null);
                              void handleCaptureCheckoutGps();
                            }}
                            className="flex-1 h-9 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-50 text-white text-xs font-bold transition-colors"
                          >
                            {isOwn
                              ? 'Your Listing'
                              : product.stock <= 0
                              ? 'Out of Stock'
                              : 'Order · Pay on Delivery'}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          ) : activeTab === 'orders' ? (
            <div className="space-y-4">
              {buyerOrders.length === 0 ? (
                <div className="bg-white rounded-2xl p-10 border border-gray-100 text-center space-y-2.5">
                  <Truck className="w-9 h-9 text-[#BA7E44] mx-auto" />
                  <h3 className="text-sm font-bold text-[#1A1D23]">No Marketplace Orders Yet</h3>
                  <p className="text-xs text-gray-500 max-w-md mx-auto">
                    Browse verified products, share your live GPS delivery pin, and pay from your wallet balance only when the item reaches you.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('explore')}
                    className="px-5 h-9 rounded-full bg-[#BA7E44] text-white text-xs font-bold"
                  >
                    Explore Verified Stores
                  </button>
                </div>
              ) : (
                buyerOrders.map((order) => {
                  const isOpenOrder =
                    order.status === 'awaiting_delivery' || order.status === 'out_for_delivery';
                  const isLiveSharing = Boolean(order.liveLocation?.active) && isOpenOrder;
                  const buyerPt =
                    order.liveLocation?.lat !== null && order.liveLocation?.lng !== null
                      ? { lat: order.liveLocation.lat, lng: order.liveLocation.lng }
                      : null;
                  const vendorPt =
                    order.vendorLat && order.vendorLng
                      ? { lat: order.vendorLat, lng: order.vendorLng }
                      : null;

                  return (
                    <div
                      key={order.id}
                      className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-3 min-w-0">
                          {order.productImageDataUrl && !brokenImageUrls[order.productImageDataUrl] && (
                            <img
                              src={order.productImageDataUrl}
                              alt={order.productTitle}
                              loading="lazy"
                              referrerPolicy="no-referrer"
                              onError={() =>
                                setBrokenImageUrls((prev) => ({
                                  ...prev,
                                  [order.productImageDataUrl!]: true,
                                }))
                              }
                              className="w-12 h-12 rounded-xl object-cover border border-gray-100 shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-bold text-[#1A1D23]">
                                {order.productTitle}
                              </span>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold ${
                                order.status === 'delivered_paid'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : order.status === 'out_for_delivery'
                                  ? 'bg-amber-50 text-amber-800'
                                  : order.status === 'cancelled'
                                  ? 'bg-gray-100 text-gray-500'
                                  : 'bg-[#F5EBDD] text-[#9C6230]'
                              }`}
                            >
                              {order.status === 'delivered_paid'
                                ? 'Delivered & Paid'
                                : order.status === 'out_for_delivery'
                                ? 'Out for Delivery'
                                : order.status === 'cancelled'
                                ? 'Cancelled'
                                : 'Awaiting Delivery (Unpaid)'}
                            </span>
                          </div>
                          <div className="text-xs text-gray-500 mt-0.5">
                            Store: <strong className="text-[#1A1D23]">{order.storeName}</strong> · Qty:{' '}
                            {order.quantity} · Order {order.id}
                          </div>
                          <div className="text-xs text-gray-600 mt-0.5">
                            Drop-off note: {order.deliveryAddressNote}
                          </div>
                          </div>
                        </div>

                        <div className="text-right">
                          <div className="text-base font-extrabold text-[#1A1D23] tabular-nums">
                            {formatNaira(order.totalAmount)}
                          </div>
                          <div className="text-[11px] font-semibold text-emerald-700">
                            {order.status === 'delivered_paid'
                              ? 'Paid from Wallet'
                              : 'Pay After Delivery'}
                          </div>
                        </div>
                      </div>

                      {isOpenOrder && (
                        <>
                          {/* WhatsApp-style Live Location Controls */}
                          <div className="rounded-xl bg-[#FAF7F2] border border-[#BA7E44]/20 p-3 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2 text-xs">
                              <Navigation
                                className={`w-4 h-4 ${
                                  isLiveSharing ? 'text-emerald-600 animate-pulse' : 'text-gray-400'
                                }`}
                              />
                              <div>
                                <div className="font-bold text-[#1A1D23]">
                                  {isLiveSharing
                                    ? streamingOrderId === order.id
                                      ? 'Live Location Streaming to Vendor'
                                      : 'Live Location Shared with Vendor'
                                    : 'Live Location Paused'}
                                </div>
                                <div className="text-[11px] text-gray-500">
                                  {order.liveLocation.expiresAt && isLiveSharing
                                    ? `Active until ${new Date(
                                        order.liveLocation.expiresAt
                                      ).toLocaleTimeString()}`
                                    : 'Turn on so rider can track your real-time location'}
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              {isLiveSharing ? (
                                <button
                                  type="button"
                                  onClick={() => void handleToggleLiveShare(order, false)}
                                  className="px-3 h-8 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 text-xs font-bold"
                                >
                                  Stop Sharing
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleToggleLiveShare(order, true, 60)}
                                  className="px-3 h-8 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold"
                                >
                                  Share Live Location (1h)
                                </button>
                              )}
                            </div>
                          </div>

                          <LiveLocationMap
                            buyerLocation={buyerPt}
                            buyerLabel="Your Live Delivery Pin"
                            buyerUpdatedAt={order.liveLocation.updatedAt}
                            buyerAccuracy={order.liveLocation.accuracy}
                            liveActive={isLiveSharing}
                            vendorLocation={vendorPt}
                            vendorLabel={order.storeName}
                            heightClassName="h-[240px] sm:h-[280px]"
                          />

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                void cancelMarketplaceOrderApi(order.id).then(() => loadFeed(true))
                              }
                              className="h-9 px-3 rounded-xl bg-gray-100 hover:bg-red-50 text-gray-600 hover:text-red-700 text-xs font-semibold"
                            >
                              Cancel Order
                            </button>

                            <button
                              type="button"
                              disabled={frozen}
                              onClick={() => {
                                setPayingOrder(order);
                                setPayPin('');
                                setPayError('');
                              }}
                              className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
                            >
                              <PackageCheck className="w-4 h-4" />
                              Confirm Delivery &amp; Pay {formatNaira(order.totalAmount)}
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            /* SELL / VENDOR HUB TAB (STRICT VERIFICATION GATE — NO PHONE NUMBER UPLOAD) */
            <div className="space-y-4">
              {!myVendorApp || myVendorApp.status === 'rejected' ? (
                <div className="bg-white rounded-2xl p-4 sm:p-5 border border-gray-100 space-y-4">
                  <div className="rounded-xl bg-[#FAF7F2] border border-[#BA7E44]/25 p-3.5 flex items-start gap-3">
                    <Lock className="w-5 h-5 text-[#9C6230] shrink-0 mt-0.5" />
                    <div className="text-xs text-[#4A3525] space-y-1">
                      <div className="font-bold text-sm text-[#1A1D23]">
                        Admin Store Approval Required Before Uploading Products
                      </div>
                      <p>
                        To prevent scams, product upload stays locked until you apply as a vendor with valid ID, store address, and storefront proof (no phone number upload required), and Admin approves your store. Buyer payments settle directly into your FDL Wallet after delivery.
                      </p>
                      {myVendorApp?.status === 'rejected' && (
                        <p className="text-red-700 font-semibold pt-1">
                          Previous Review Note: {myVendorApp.rejectionReason || 'Proof documents unclear — please resubmit.'}
                        </p>
                      )}
                    </div>
                  </div>

                  <form onSubmit={handleSubmitVendorApplication} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1">
                          Store / Business Name *
                        </label>
                        <input
                          type="text"
                          required
                          value={storeName}
                          onChange={(e) => setStoreName(e.target.value)}
                          placeholder="e.g. Lagos Gadget Hub"
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1">
                          Primary Store Category *
                        </label>
                        <select
                          value={vendorCategory}
                          onChange={(e) => setVendorCategory(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        >
                          {MARKET_CATEGORIES.filter((c) => c !== 'All').map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1">
                          Proof ID Type &amp; Number *
                        </label>
                        <div className="flex gap-2">
                          <select
                            value={idType}
                            onChange={(e) => setIdType(e.target.value as 'NIN' | 'BVN' | 'Govt ID' | 'CAC')}
                            className="h-10 px-2.5 rounded-xl bg-[#F4F6F8] text-xs font-semibold outline-none"
                          >
                            <option value="NIN">NIN</option>
                            <option value="BVN">BVN</option>
                            <option value="CAC">CAC</option>
                            <option value="Govt ID">Govt ID</option>
                          </select>
                          <input
                            type="text"
                            required
                            value={idNumber}
                            onChange={(e) => setIdNumber(e.target.value)}
                            placeholder="ID / RC number"
                            className="flex-1 h-10 px-3 rounded-xl bg-[#F4F6F8] text-sm font-mono-tabular outline-none focus:ring-2 focus:ring-[#BA7E44]"
                          />
                        </div>
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-xs font-semibold text-gray-600">
                          Physical Store / Dispatch Address *
                        </label>
                        <button
                          type="button"
                          onClick={() => void handleCaptureVendorGps()}
                          className="text-[11px] font-bold text-[#9C6230] hover:underline inline-flex items-center gap-1"
                        >
                          <Crosshair className="w-3 h-3" />
                          {pickupCoords
                            ? `Store GPS Saved (${pickupCoords.lat.toFixed(3)}, ${pickupCoords.lng.toFixed(3)})`
                            : 'Pin Store GPS (Optional)'}
                        </button>
                      </div>
                      <input
                        type="text"
                        required
                        value={businessAddress}
                        onChange={(e) => setBusinessAddress(e.target.value)}
                        placeholder="Shop 14, Computer Village, Ikeja, Lagos"
                        className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">
                        About Your Store &amp; Products
                      </label>
                      <textarea
                        rows={2}
                        value={businessDescription}
                        onChange={(e) => setBusinessDescription(e.target.value)}
                        placeholder="Describe what you sell and how quickly you deliver..."
                        className="w-full p-3 rounded-xl bg-[#F4F6F8] text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                      />
                    </div>

                    {/* Proof Documents Uploads */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="p-3 rounded-xl border border-dashed border-gray-300 bg-[#F8FAFC] hover:bg-[#FAF7F2] cursor-pointer block">
                        <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#1A1D23]">
                          <span className="flex items-center gap-2">
                            {uploadingField === 'vendor_id' ? (
                              <Loader2 className="w-4 h-4 text-[#BA7E44] animate-spin" />
                            ) : (
                              <Upload className="w-4 h-4 text-[#BA7E44]" />
                            )}
                            <span>1. Government ID / CAC Photo *</span>
                          </span>
                          {idDocImageDataUrl && uploadingField !== 'vendor_id' && (
                            <span className="text-[10px] font-bold text-emerald-700">Uploaded</span>
                          )}
                        </div>
                        <p className="text-[11px] text-gray-500 mt-0.5">
                          {uploadingField === 'vendor_id'
                            ? 'Uploading securely to cloud storage...'
                            : "NIN slip, Voter's card, Driver's license, or CAC document"}
                        </p>
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            void handleFileUpload(file, 'vendor_id', setIdDocImageDataUrl);
                          }}
                        />
                        {idDocImageDataUrl && (
                          <img
                            src={idDocImageDataUrl}
                            alt="ID Proof preview"
                            referrerPolicy="no-referrer"
                            className="mt-2 h-28 w-full object-cover rounded-lg border border-gray-200"
                          />
                        )}
                      </label>

                      <label className="p-3 rounded-xl border border-dashed border-gray-300 bg-[#F8FAFC] hover:bg-[#FAF7F2] cursor-pointer block">
                        <div className="flex items-center justify-between gap-2 text-xs font-bold text-[#1A1D23]">
                          <span className="flex items-center gap-2">
                            {uploadingField === 'vendor_store' ? (
                              <Loader2 className="w-4 h-4 text-[#BA7E44] animate-spin" />
                            ) : (
                              <Upload className="w-4 h-4 text-[#BA7E44]" />
                            )}
                            <span>2. Storefront / Inventory Proof Photo *</span>
                          </span>
                          {storeProofImageDataUrl && uploadingField !== 'vendor_store' && (
                            <span className="text-[10px] font-bold text-emerald-700">Uploaded</span>
                          )}
                        </div>
                        <p className="text-[11px] text-gray-500 mt-0.5">
                          {uploadingField === 'vendor_store'
                            ? 'Uploading securely to cloud storage...'
                            : 'Photo of your physical shop, stock, or business signboard'}
                        </p>
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            void handleFileUpload(file, 'vendor_store', setStoreProofImageDataUrl);
                          }}
                        />
                        {storeProofImageDataUrl && (
                          <img
                            src={storeProofImageDataUrl}
                            alt="Store proof preview"
                            referrerPolicy="no-referrer"
                            className="mt-2 h-28 w-full object-cover rounded-lg border border-gray-200"
                          />
                        )}
                      </label>
                    </div>

                    <button
                      type="submit"
                      disabled={submittingVendorApp || uploadingField !== null}
                      className="w-full h-11 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2"
                    >
                      {submittingVendorApp ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Submitting Proof Documents...
                        </>
                      ) : (
                        <>
                          <FileCheck2 className="w-4 h-4" />
                          Submit Vendor Application for Admin Approval
                        </>
                      )}
                    </button>
                  </form>
                </div>
              ) : myVendorApp.status === 'pending' ? (
                /* GATE LOCKED WHILE ADMIN REVIEWS */
                <div className="bg-white rounded-2xl p-6 sm:p-8 border border-amber-200 text-center space-y-3">
                  <div className="w-14 h-14 rounded-2xl bg-amber-50 text-amber-600 flex items-center justify-center mx-auto">
                    <Clock className="w-7 h-7" />
                  </div>
                  <h3 className="text-base font-bold text-[#1A1D23]">
                    Vendor Verification Under Admin Review
                  </h3>
                  <p className="text-xs text-gray-600 max-w-md mx-auto leading-relaxed">
                    We received your proof documents for <strong>{myVendorApp.storeName}</strong>. To keep FDL Marketplace scam-free, the Product Upload page stays locked until Admin approves your store.
                  </p>
                  <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-50 text-amber-800 text-xs font-bold">
                    <Lock className="w-3.5 h-3.5" />
                    Product Upload Locked · Status: Pending Admin Approval
                  </div>
                </div>
              ) : (
                /* APPROVED VENDOR — PRODUCT UPLOAD UNLOCKED + INCOMING LIVE LOCATION ORDERS */
                <>
                  <div className="bg-white rounded-2xl p-4 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <span className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                        <CheckCircle2 className="w-5 h-5" />
                      </span>
                      <div>
                        <div className="text-sm font-bold text-[#1A1D23]">
                          Verified Store Unlocked: {myVendorApp.storeName}
                        </div>
                        <div className="text-xs text-gray-500">
                          {myVendorApp.businessAddress} · Buyer payments credit directly to your FDL Wallet
                        </div>
                      </div>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-xs font-bold">
                      Admin Approved Vendor
                    </span>
                  </div>

                  {/* Upload Product Form */}
                  <form
                    onSubmit={handleSubmitProduct}
                    className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-sm font-bold text-[#1A1D23] flex items-center gap-1.5">
                        <Plus className="w-4 h-4 text-[#BA7E44]" />
                        Upload Product to Store
                      </h3>
                      <span className="text-[11px] font-semibold text-[#9C6230]">
                        Admin approves before publishing to Marketplace
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-semibold text-gray-600 mb-1">
                          Product Name *
                        </label>
                        <input
                          type="text"
                          required
                          value={prodTitle}
                          onChange={(e) => setProdTitle(e.target.value)}
                          placeholder="e.g. Samsung Galaxy A55 256GB"
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1">
                          Price (₦) *
                        </label>
                        <input
                          type="number"
                          required
                          min={100}
                          value={prodPrice}
                          onChange={(e) => setProdPrice(e.target.value)}
                          placeholder="45000"
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-sm font-bold tabular-nums outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1">
                          Stock Qty *
                        </label>
                        <input
                          type="number"
                          required
                          min={1}
                          value={prodStock}
                          onChange={(e) => setProdStock(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-sm tabular-nums outline-none focus:ring-2 focus:ring-[#BA7E44]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1">
                          Category
                        </label>
                        <select
                          value={prodCategory}
                          onChange={(e) => setProdCategory(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-sm outline-none"
                        >
                          {MARKET_CATEGORIES.filter((c) => c !== 'All').map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1">
                          Delivery Promise
                        </label>
                        <input
                          type="text"
                          value={prodDeliveryNote}
                          onChange={(e) => setProdDeliveryNote(e.target.value)}
                          className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-sm outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-gray-600 mb-1">
                        Description &amp; Specifications *
                      </label>
                      <textarea
                        required
                        rows={2}
                        value={prodDescription}
                        onChange={(e) => setProdDescription(e.target.value)}
                        placeholder="Condition, warranty, accessories included..."
                        className="w-full p-3 rounded-xl bg-[#F4F6F8] text-sm outline-none focus:ring-2 focus:ring-[#BA7E44]"
                      />
                    </div>

                    <div className="p-3 rounded-xl border border-dashed border-gray-300 bg-[#F8FAFC] hover:bg-[#FAF7F2] flex items-center justify-between gap-3">
                      <label className="flex items-center gap-2.5 text-xs cursor-pointer flex-1 min-w-0">
                        {uploadingField === 'product' ? (
                          <Loader2 className="w-4 h-4 text-[#BA7E44] animate-spin shrink-0" />
                        ) : (
                          <Upload className="w-4 h-4 text-[#BA7E44] shrink-0" />
                        )}
                        <div className="min-w-0">
                          <div className="font-bold text-[#1A1D23]">
                            {uploadingField === 'product'
                              ? 'Uploading Product Photo...'
                              : prodImageDataUrl
                              ? 'Product Photo Uploaded (Tap to Change)'
                              : 'Upload Product Photo *'}
                          </div>
                          <div className="text-[11px] text-gray-500 truncate">
                            {prodImageDataUrl.startsWith('https://')
                              ? 'Hosted cleanly for instant buyer viewing'
                              : 'Clear photo of your actual item in stock (JPG/PNG/WebP)'}
                          </div>
                        </div>
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            void handleFileUpload(file, 'product', setProdImageDataUrl);
                          }}
                        />
                      </label>
                      {prodImageDataUrl && (
                        <div className="flex items-center gap-2 shrink-0">
                          <img
                            src={prodImageDataUrl}
                            alt="Product preview"
                            referrerPolicy="no-referrer"
                            className="w-14 h-14 object-cover rounded-lg border border-gray-200"
                          />
                          <button
                            type="button"
                            onClick={() => setProdImageDataUrl('')}
                            aria-label="Remove product photo"
                            className="w-7 h-7 rounded-full bg-gray-200/80 hover:bg-red-100 text-gray-600 hover:text-red-600 flex items-center justify-center"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>

                    <button
                      type="submit"
                      disabled={submittingProduct || uploadingField === 'product'}
                      className="w-full h-10 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-2"
                    >
                      {submittingProduct ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Submitting to Admin...
                        </>
                      ) : uploadingField === 'product' ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Uploading Product Photo...
                        </>
                      ) : (
                        'Submit Product for Admin Publishing'
                      )}
                    </button>
                  </form>

                  {/* Incoming Orders with Live Buyer Map */}
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-3">
                    <h3 className="text-sm font-bold text-[#1A1D23] flex items-center gap-1.5">
                      <MapPin className="w-4 h-4 text-[#BA7E44]" />
                      Incoming Orders &amp; Buyer Live Locations ({vendorOrders.length})
                    </h3>

                    {vendorOrders.length === 0 ? (
                      <p className="text-xs text-gray-500 py-3">
                        No buyer orders yet. Once Admin publishes your products, customers can order with Delivery Before Payment and share their live location here.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {vendorOrders.map((ord) => {
                          const buyerPt =
                            ord.liveLocation?.lat !== null && ord.liveLocation?.lng !== null
                              ? { lat: ord.liveLocation.lat, lng: ord.liveLocation.lng }
                              : null;
                          const vendorPt =
                            ord.vendorLat && ord.vendorLng
                              ? { lat: ord.vendorLat, lng: ord.vendorLng }
                              : null;
                          const openOrder =
                            ord.status === 'awaiting_delivery' || ord.status === 'out_for_delivery';

                          return (
                            <div
                              key={ord.id}
                              className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-gray-200 space-y-2.5"
                            >
                              <div className="flex flex-wrap items-start justify-between gap-2">
                                <div>
                                  <div className="text-xs font-bold text-[#1A1D23]">
                                    {ord.quantity}x {ord.productTitle} · {formatNaira(ord.totalAmount)}
                                  </div>
                                  <div className="text-[11px] text-gray-600 mt-0.5">
                                    Buyer: <strong>{ord.buyerName}</strong> ·{' '}
                                    {ord.status === 'delivered_paid'
                                      ? 'Credited to your FDL Wallet ✅'
                                      : 'Pays into your FDL Wallet on delivery'}
                                  </div>
                                  <div className="text-[11px] text-gray-500">
                                    Note: {ord.deliveryAddressNote}
                                  </div>
                                </div>
                                <span
                                  className={`px-2.5 py-0.5 rounded-full text-[10.5px] font-bold ${
                                    ord.status === 'delivered_paid'
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : ord.status === 'out_for_delivery'
                                      ? 'bg-amber-100 text-amber-800'
                                      : ord.status === 'cancelled'
                                      ? 'bg-gray-200 text-gray-600'
                                      : 'bg-[#F5EBDD] text-[#9C6230]'
                                  }`}
                                >
                                  {ord.status === 'delivered_paid'
                                    ? 'Delivered & Paid to Wallet'
                                    : ord.status === 'out_for_delivery'
                                    ? 'Out for Delivery'
                                    : ord.status === 'cancelled'
                                    ? 'Cancelled'
                                    : 'Awaiting Dispatch'}
                                </span>
                              </div>

                              {openOrder && (
                                <LiveLocationMap
                                  buyerLocation={buyerPt}
                                  buyerLabel={`${ord.buyerName} (Live Delivery Pin)`}
                                  buyerUpdatedAt={ord.liveLocation.updatedAt}
                                  buyerAccuracy={ord.liveLocation.accuracy}
                                  liveActive={Boolean(ord.liveLocation.active)}
                                  vendorLocation={vendorPt}
                                  vendorLabel={ord.storeName}
                                  heightClassName="h-[220px] sm:h-[260px]"
                                />
                              )}

                              {openOrder && (
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="text-[11px] font-medium text-gray-600">
                                    {ord.liveLocation.active
                                      ? 'Buyer is actively streaming live location'
                                      : 'Using buyer last shared GPS pin'}
                                  </span>
                                  <div className="flex items-center gap-2">
                                    {ord.status === 'awaiting_delivery' && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          void dispatchMarketplaceOrderApi(ord.id).then(() =>
                                            loadFeed(true)
                                          )
                                        }
                                        className="px-3.5 h-8 rounded-lg bg-[#BA7E44] hover:bg-[#9C6230] text-white text-xs font-bold"
                                      >
                                        Mark Out for Delivery
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* My Store Products Status List */}
                  <div className="bg-white rounded-2xl p-4 border border-gray-100 space-y-2.5">
                    <h3 className="text-sm font-bold text-[#1A1D23]">
                      My Uploaded Products ({myProducts.length})
                    </h3>
                    {myProducts.length === 0 ? (
                      <p className="text-xs text-gray-500">No products uploaded yet.</p>
                    ) : (
                      <div className="divide-y divide-gray-100">
                        {myProducts.map((p) => (
                          <div
                            key={p.id}
                            className="py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              {p.imageDataUrl && !brokenImageUrls[p.imageDataUrl] ? (
                                <img
                                  src={p.imageDataUrl}
                                  alt={p.title}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  onError={() =>
                                    setBrokenImageUrls((prev) => ({
                                      ...prev,
                                      [p.imageDataUrl!]: true,
                                    }))
                                  }
                                  className="w-11 h-11 rounded-xl object-cover border border-gray-100 shrink-0"
                                />
                              ) : (
                                <div className="w-11 h-11 rounded-xl bg-[#FAF7F2] text-[#BA7E44] flex items-center justify-center shrink-0">
                                  <ShoppingBag className="w-5 h-5" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-[#1A1D23] truncate">
                                  {p.title}
                                </div>
                                <div className="text-[11px] text-gray-500 tabular-nums">
                                  {formatNaira(p.price)} · Stock: {p.stock}
                                </div>
                                {p.status === 'rejected' && p.rejectionReason && (
                                  <div className="text-[11px] text-red-600">{p.rejectionReason}</div>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`px-2.5 py-1 rounded-full text-[10.5px] font-bold ${
                                  p.status === 'approved'
                                    ? 'bg-emerald-50 text-emerald-700'
                                    : p.status === 'rejected'
                                    ? 'bg-red-50 text-red-700'
                                    : 'bg-amber-50 text-amber-800'
                                }`}
                              >
                                {p.status === 'approved'
                                  ? 'Published to Market'
                                  : p.status === 'rejected'
                                  ? 'Rejected'
                                  : 'Pending Admin Publish'}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  void deleteMarketplaceProductApi(p.id).then(() => loadFeed(true))
                                }
                                aria-label="Delete product"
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
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Checkout Modal (Delivery Before Payment + Live GPS Share) */}
      {checkoutProduct && (
        <div className="fixed inset-0 z-[60] bg-slate-900/45 flex items-center justify-center p-3 overflow-y-auto">
          <form
            onSubmit={handlePlaceOrder}
            className="w-full max-w-lg my-auto bg-white rounded-3xl shadow-2xl border border-gray-200 overflow-hidden"
          >
            <div className="px-5 py-3.5 border-b border-gray-100 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-[#1A1D23]">
                  Order · Delivery Before Payment
                </h3>
                <p className="text-[11px] text-gray-500">
                  {checkoutProduct.storeName} · No wallet charge until delivered
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutProduct(null)}
                className="w-8 h-8 rounded-full bg-[#F4F6F8] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3.5 max-h-[80vh] overflow-y-auto">
              <div className="p-3 rounded-2xl bg-[#FAF7F2] flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  {checkoutProduct.imageDataUrl && !brokenImageUrls[checkoutProduct.imageDataUrl] && (
                    <img
                      src={checkoutProduct.imageDataUrl}
                      alt={checkoutProduct.title}
                      referrerPolicy="no-referrer"
                      className="w-11 h-11 rounded-xl object-cover border border-[#BA7E44]/20 shrink-0"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[#1A1D23] truncate">
                      {checkoutProduct.title}
                    </div>
                    <div className="text-[11px] text-gray-600 tabular-nums mt-0.5">
                      Unit: {formatNaira(checkoutProduct.price)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <label className="text-[11px] font-semibold text-gray-600">Qty</label>
                  <input
                    type="number"
                    min={1}
                    max={checkoutProduct.stock}
                    value={orderQty}
                    onChange={(e) =>
                      setOrderQty(Math.max(1, Math.min(checkoutProduct.stock, Number(e.target.value) || 1)))
                    }
                    className="w-16 h-8 px-2 rounded-lg bg-white border border-gray-200 text-xs font-bold text-center tabular-nums"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-[#1A1D23] flex items-center gap-1">
                    <Navigation className="w-3.5 h-3.5 text-emerald-600" />
                    Share Current Live Location *
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleCaptureCheckoutGps()}
                    disabled={locatingCheckout}
                    className="text-[11px] font-bold text-[#9C6230] hover:underline inline-flex items-center gap-1"
                  >
                    <Crosshair className="w-3 h-3" />
                    {locatingCheckout ? 'Locating...' : 'Use Current GPS Location'}
                  </button>
                </div>

                <LiveLocationMap
                  buyerLocation={checkoutCoords}
                  buyerLabel="Your Delivery Drop-off Pin"
                  buyerAccuracy={checkoutCoords?.accuracy}
                  liveActive={true}
                  vendorLocation={
                    checkoutProduct.vendorLat && checkoutProduct.vendorLng
                      ? { lat: checkoutProduct.vendorLat, lng: checkoutProduct.vendorLng }
                      : null
                  }
                  vendorLabel={checkoutProduct.storeName}
                  editable={true}
                  onSelectPosition={(coords) => setCheckoutCoords(coords)}
                  heightClassName="h-[220px]"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-semibold text-gray-600 mb-1">
                    Delivery Landmark / Street Note *
                  </label>
                  <input
                    type="text"
                    required
                    value={deliveryAddressNote}
                    onChange={(e) => setDeliveryAddressNote(e.target.value)}
                    placeholder="Gate color, floor, landmark..."
                    className="w-full h-10 px-3 rounded-xl bg-[#F4F6F8] text-xs outline-none focus:ring-2 focus:ring-[#BA7E44]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-1">
                    Live Share Duration
                  </label>
                  <select
                    value={shareDurationMin}
                    onChange={(e) => setShareDurationMin(Number(e.target.value))}
                    className="w-full h-10 px-2.5 rounded-xl bg-[#F4F6F8] text-xs font-semibold"
                  >
                    <option value={15}>15 Minutes</option>
                    <option value={60}>1 Hour</option>
                    <option value={240}>4 Hours</option>
                  </select>
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-[#F8FAFC] border border-gray-200 cursor-pointer text-[11.5px] text-gray-700">
                <input
                  type="checkbox"
                  checked={locationConsentAccepted}
                  onChange={(e) => setLocationConsentAccepted(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#BA7E44] shrink-0"
                />
                <span>
                  I consent to sharing my real-time Google Maps GPS location with{' '}
                  <strong>{checkoutProduct.storeName}</strong> for delivery. I can tap{' '}
                  <strong>Stop Sharing</strong> anytime.
                </span>
              </label>

              <div className="rounded-2xl bg-[#FAF7F2] border border-[#BA7E44]/20 p-3 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-gray-600">Your FDL Wallet Balance</span>
                  <span className="font-bold tabular-nums text-[#1A1D23]">{formatNaira(balance)}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-gray-600">Pay to {checkoutProduct.storeName}&apos;s Wallet</span>
                  <span className="font-extrabold tabular-nums text-[#BA7E44]">
                    {formatNaira(checkoutProduct.price * orderQty)}
                  </span>
                </div>
                <p className="text-[11px] text-emerald-800 font-medium pt-0.5">
                  ₦0 deducted now — when you confirm delivery with your 4-digit PIN, {formatNaira(checkoutProduct.price * orderQty)} transfers directly from your FDL Balance into {checkoutProduct.storeName}&apos;s FDL Wallet.
                </p>
              </div>

              <div className="flex items-center justify-between pt-1 border-t border-gray-100">
                <div>
                  <div className="text-[11px] text-gray-500">Pay After Delivery</div>
                  <div className="text-base font-extrabold text-[#1A1D23] tabular-nums">
                    {formatNaira(checkoutProduct.price * orderQty)}
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={placingOrder}
                  className="px-5 h-10 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-60 text-white text-xs font-bold"
                >
                  {placingOrder ? 'Placing Order...' : 'Place Pay-on-Delivery Order'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Product Detail Quick-View Modal */}
      {detailProduct && (
        <div className="fixed inset-0 z-[58] bg-slate-900/50 flex items-center justify-center p-3 overflow-y-auto">
          <div className="w-full max-w-md my-auto bg-white rounded-3xl shadow-2xl border border-gray-200 overflow-hidden">
            <div className="relative aspect-[4/3] bg-[#FAF7F2]">
              {detailProduct.imageDataUrl && !brokenImageUrls[detailProduct.imageDataUrl] ? (
                <img
                  src={detailProduct.imageDataUrl}
                  alt={detailProduct.title}
                  referrerPolicy="no-referrer"
                  onError={() =>
                    setBrokenImageUrls((prev) => ({
                      ...prev,
                      [detailProduct.imageDataUrl!]: true,
                    }))
                  }
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-[#BA7E44]">
                  <ShoppingBag className="w-12 h-12" />
                </div>
              )}
              <button
                type="button"
                onClick={() => setDetailProduct(null)}
                aria-label="Close product details"
                className="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/95 shadow flex items-center justify-center text-[#1A1D23]"
              >
                <X className="w-4 h-4" />
              </button>
              <span className="absolute top-3 left-3 px-2.5 py-1 rounded-full bg-white/95 text-[11px] font-bold text-[#1A1D23] flex items-center gap-1 shadow">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                Admin Verified Store
              </span>
            </div>
            <div className="p-4 space-y-3">
              <div>
                <div className="text-[11px] font-semibold text-gray-500">
                  {detailProduct.storeName} · {detailProduct.category}
                </div>
                <h3 className="text-base font-extrabold text-[#1A1D23] mt-0.5">
                  {detailProduct.title}
                </h3>
                <div className="mt-1 flex items-center justify-between">
                  <span className="text-lg font-extrabold text-[#BA7E44] tabular-nums">
                    {formatNaira(detailProduct.price)}
                  </span>
                  <span className="text-xs font-semibold text-gray-500">
                    {detailProduct.stock} available in stock
                  </span>
                </div>
              </div>

              <p className="text-xs text-gray-600 leading-relaxed">{detailProduct.description}</p>

              <div className="rounded-2xl bg-[#FAF7F2] border border-[#BA7E44]/20 p-3 space-y-1.5 text-[11.5px] text-[#4A3525]">
                <div className="font-bold text-[#1A1D23] flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 text-[#BA7E44]" />
                  How Buying With Your FDL Balance Works
                </div>
                <p>1. Place order &amp; share your live GPS delivery location (₦0 charged upfront).</p>
                <p>2. Vendor delivers directly to your pinned location for physical inspection.</p>
                <p>3. Confirm delivery with your 4-digit PIN — funds transfer instantly from your FDL Balance into {detailProduct.storeName}&apos;s FDL Wallet.</p>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDetailProduct(null)}
                  className="h-10 px-4 rounded-xl bg-[#F4F6F8] text-xs font-bold text-gray-700"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={
                    detailProduct.vendorPhone === profile.normalizedPhone ||
                    detailProduct.stock <= 0 ||
                    frozen
                  }
                  onClick={() => {
                    const target = detailProduct;
                    setDetailProduct(null);
                    setCheckoutProduct(target);
                    setOrderQty(1);
                    setLocationConsentAccepted(false);
                    setCheckoutCoords(null);
                    void handleCaptureCheckoutGps();
                  }}
                  className="flex-1 h-10 rounded-xl bg-[#BA7E44] hover:bg-[#9C6230] disabled:opacity-50 text-white text-xs font-bold"
                >
                  {detailProduct.vendorPhone === profile.normalizedPhone
                    ? 'Your Listing'
                    : detailProduct.stock <= 0
                    ? 'Out of Stock'
                    : 'Order · Pay from Balance on Delivery'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delivery & Pay from Balance PIN Modal */}
      {payingOrder && (
        <div className="fixed inset-0 z-[65] bg-slate-900/50 flex items-center justify-center p-4">
          <form
            onSubmit={handlePayOnDelivery}
            className="w-full max-w-sm bg-white rounded-3xl p-5 shadow-2xl border border-gray-200 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-[#1A1D23]">Confirm Delivery &amp; Pay</h3>
              <button
                type="button"
                onClick={() => setPayingOrder(null)}
                className="w-8 h-8 rounded-full bg-[#F4F6F8] flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-2xl bg-[#FAF7F2] space-y-1.5">
              <div className="text-xs text-gray-600">
                Direct Wallet Settlement → <strong>{payingOrder.storeName}</strong>&apos;s FDL Wallet
              </div>
              <div className="text-xl font-extrabold text-[#1A1D23] tabular-nums">
                {formatNaira(payingOrder.totalAmount)}
              </div>
              <div className="flex items-center justify-between text-[11px] text-gray-600 tabular-nums pt-1 border-t border-[#BA7E44]/15">
                <span>Current FDL Balance:</span>
                <span className="font-bold text-[#1A1D23]">{formatNaira(balance)}</span>
              </div>
              <div className="flex items-center justify-between text-[11px] text-gray-600 tabular-nums">
                <span>Balance After Payment:</span>
                <span className={`font-bold ${balance >= payingOrder.totalAmount ? 'text-emerald-700' : 'text-red-600'}`}>
                  {balance >= payingOrder.totalAmount
                    ? formatNaira(balance - payingOrder.totalAmount)
                    : 'Insufficient Balance'}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-600 mb-1">
                4-Digit Transaction PIN
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={4}
                autoFocus
                value={payPin}
                onChange={(e) => {
                  setPayPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                  setPayError('');
                }}
                placeholder="••••"
                className="w-full h-11 px-3.5 rounded-xl bg-[#F4F6F8] text-center text-lg font-mono-tabular tracking-[0.45em] outline-none focus:ring-2 focus:ring-[#BA7E44]"
              />
            </div>

            {payError && (
              <div className="flex items-center gap-1.5 text-xs font-medium text-red-600">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{payError}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={payingSubmitting || payPin.length !== 4 || balance < payingOrder.totalAmount}
              className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-bold flex items-center justify-center gap-2"
            >
              {payingSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Paying Vendor Wallet...
                </>
              ) : (
                `Pay ${formatNaira(payingOrder.totalAmount)} from Balance`
              )}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
