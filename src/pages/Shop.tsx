import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { buildUpiPayUrl, useLocalQrDataUrl } from '../utils/upiQr';
import {
  ArrowLeft,
  Wallet,
  CreditCard,
  QrCode,
  Ticket,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Loader2,
  RefreshCw,
  Crown,
  Zap,
  History,
  ShoppingBag,
  Plus,
  Minus,
  Heart,
  ExternalLink,
  X,
  ArrowUpRight,
  ArrowDownLeft,
  Lock,
} from 'lucide-react';

interface CheckoutItem {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  discount?: number;
  creditsCount?: number;
  kind: 'super_sub' | 'subscription' | 'credits';
}

function getTelegramAuthHeaders(tgId: string) {
  const initData = (window as any).Telegram?.WebApp?.initData || '';
  return {
    ...(tgId ? { 'x-telegram-id': tgId } : {}),
    ...(initData ? { 'x-telegram-init-data': initData } : {}),
  };
}

function generatePurposeCode(): string {
  return `ENX${Math.floor(10000 + Math.random() * 90000)}`;
}

export function Shop() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [userId, setUserId] = useState('');
  const [user, setUser] = useState<any>(null);
  const [commands, setCommands] = useState<any[]>([]);
  const [shopSettings, setShopSettings] = useState<any>({
    premiumMonthlyPrice: 80,
    premiumDailyBonus: 15,
    premiumDiscountPercent: 10,
  });
  const [subscriptionTiers, setSubscriptionTiers] = useState<any[]>([]);
  const [superSubStatus, setSuperSubStatus] = useState<any>(null);
  const [loadingStore, setLoadingStore] = useState(true);
  const [refreshingUser, setRefreshingUser] = useState(false);

  const initialTabParam = searchParams.get('tab');
  const [activeTab, setActiveTab] = useState<'store' | 'wallet' | 'history'>(
    initialTabParam === 'wallet'
      ? 'wallet'
      : initialTabParam === 'history'
      ? 'history'
      : 'store'
  );

  // Command credits quantity state
  const [selectedQuantities, setSelectedQuantities] = useState<{ [key: string]: number }>({});
  const [validationErrors, setValidationErrors] = useState<{ [key: string]: string }>({});

  // Wallet deposit state
  const [depositAmount, setDepositAmount] = useState<string>('100');
  const [depositPurpose, setDepositPurpose] = useState<string>(() => generatePurposeCode());
  const [showDepositUtrFallback, setShowDepositUtrFallback] = useState(false);
  const [depositUtr, setDepositUtr] = useState('');
  const [depositLoading, setDepositLoading] = useState(false);
  const [depositError, setDepositError] = useState<string | null>(null);
  const [depositSuccess, setDepositSuccess] = useState<string | null>(null);
  const [copiedUpi, setCopiedUpi] = useState<string | null>(null);

  // Checkout modal state
  const [checkoutItem, setCheckoutItem] = useState<CheckoutItem | null>(null);
  const [checkoutMethod, setCheckoutMethod] = useState<'balance' | 'upi'>('balance');
  const [checkoutPurpose, setCheckoutPurpose] = useState<string>(() => generatePurposeCode());
  const [showUtrFallback, setShowUtrFallback] = useState(false);
  const [paymentId, setPaymentId] = useState('');
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSuccess, setPaymentSuccess] = useState<string | null>(null);

  // Coupon state
  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<any | null>(null);
  const [couponValError, setCouponValError] = useState<string | null>(null);
  const [couponValSuccess, setCouponValSuccess] = useState<string | null>(null);
  const [couponValLoading, setCouponValLoading] = useState(false);

  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (tabParam === 'wallet' || tabParam === 'history' || tabParam === 'store') {
      setActiveTab(tabParam);
    }
  }, [searchParams]);

  useEffect(() => {
    let uId = searchParams.get('userid');
    if (!uId) {
      const tgUser = (window as any).Telegram?.WebApp?.initDataUnsafe?.user;
      if (tgUser?.id) {
        uId = String(tgUser.id);
      }
    }
    setUserId(uId || '714902844');

    const tgWebApp = (window as any).Telegram?.WebApp;
    if (tgWebApp?.ready) {
      tgWebApp.ready();
      tgWebApp.expand?.();
    }

    setLoadingStore(true);
    Promise.all([
      axios.get('/api/commands').then((res) => {
        const purchasable = (res.data || []).filter((c: any) => c.isCreditBased && c.isForSale);
        setCommands(purchasable);
        const defaults: { [key: string]: number } = {};
        purchasable.forEach((c: any) => {
          defaults[c.command] = c.minPurchaseCredits || 20;
        });
        setSelectedQuantities(defaults);
      }),
      axios.get('/api/shop/settings').then((res) => {
        if (res.data) {
          setShopSettings({
            premiumMonthlyPrice: res.data.premiumMonthlyPrice ?? 80,
            premiumDailyBonus: res.data.premiumDailyBonus ?? 15,
            premiumDiscountPercent: res.data.premiumDiscountPercent ?? 10,
            premiumCommandBonuses: res.data.premiumCommandBonuses || [],
          });
        }
      }),
      axios.get('/api/subscription-tiers').then((res) => {
        if (Array.isArray(res.data)) {
          setSubscriptionTiers(res.data);
        }
      }),
      axios
        .get('/api/super-sub/status')
        .then((res) => setSuperSubStatus(res.data))
        .catch(() => {}),
    ])
      .catch((err) => console.error('Failed loading store catalog:', err))
      .finally(() => setLoadingStore(false));
  }, [searchParams]);

  const fetchUser = useCallback(async () => {
    if (!userId) return;
    setRefreshingUser(true);
    try {
      const res = await axios.get(`/api/users/telegram/${userId}`, {
        headers: getTelegramAuthHeaders(userId),
      });
      setUser(res.data);
    } catch (err) {
      console.error('Error fetching user profile:', err);
    } finally {
      setRefreshingUser(false);
    }
  }, [userId]);

  useEffect(() => {
    fetchUser();
  }, [fetchUser]);

  const switchTab = (tab: 'store' | 'wallet' | 'history') => {
    setActiveTab(tab);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', tab);
    setSearchParams(nextParams, { replace: true });
  };

  const inrBalance = Number(user?.inrBalance || 0);

  const isSuperSubscriber = useMemo(() => {
    if (!user) return false;
    const flagged = user.isSuperSubscriber === true || user.premiumTier === 'super_subscription';
    if (!flagged) return false;
    const exp = user.superSubExpiresAt || user.premiumExpiresAt;
    return !exp || new Date(exp).getTime() > Date.now();
  }, [user]);

  const vipDiscountPercent = useMemo(() => {
    if (isSuperSubscriber) {
      return Math.max(Number(shopSettings.premiumDiscountPercent || 0), 25);
    }
    if (user?.isPremium) {
      if (user.premiumTier) {
        const matched = subscriptionTiers.find((t: any) => t.id === user.premiumTier);
        if (matched && matched.discountPercent !== undefined) {
          return Number(matched.discountPercent);
        }
      }
      return Number(shopSettings.premiumDiscountPercent || 0);
    }
    return 0;
  }, [user, isSuperSubscriber, shopSettings, subscriptionTiers]);

  const currentUserTierPrice = useMemo(() => {
    if (!user?.isPremium || !user?.premiumTier) return 0;
    if (user.premiumTier === 'premium') return Number(shopSettings.premiumMonthlyPrice || 80);
    const matched = subscriptionTiers.find((t: any) => t.id === user.premiumTier);
    return matched ? Number(matched.price || 0) : 0;
  }, [user, shopSettings, subscriptionTiers]);

  const handleCopyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedUpi(label);
    setTimeout(() => setCopiedUpi(null), 1800);
  };

  // Checkout Modal Helpers
  const handleOpenCheckout = (item: CheckoutItem) => {
    setCheckoutItem(item);
    // Default to Balance when user can afford it, otherwise show Direct UPI
    setCheckoutMethod(inrBalance >= item.price ? 'balance' : 'upi');
    setCheckoutPurpose(generatePurposeCode());
    setShowUtrFallback(false);
    setPaymentId('');
    setPaymentError(null);
    setPaymentSuccess(null);
    setCouponCode('');
    setAppliedCoupon(null);
    setCouponValError(null);
    setCouponValSuccess(null);
  };

  const handleCloseCheckout = () => {
    setCheckoutItem(null);
    setShowUtrFallback(false);
    setPaymentId('');
    setPaymentError(null);
    setPaymentSuccess(null);
    setCouponCode('');
    setAppliedCoupon(null);
    setCouponValError(null);
    setCouponValSuccess(null);
  };

  const handleJumpToTopUp = (neededAmount?: number) => {
    handleCloseCheckout();
    if (neededAmount && neededAmount > 0) {
      setDepositAmount(String(Math.ceil(neededAmount)));
    }
    setDepositError(null);
    setDepositSuccess(null);
    switchTab('wallet');
  };

  const handleApplyCoupon = async () => {
    if (!couponCode.trim()) {
      setCouponValError('Enter a coupon code.');
      return;
    }
    if (!checkoutItem) return;

    setCouponValLoading(true);
    setCouponValError(null);
    setCouponValSuccess(null);

    try {
      const res = await axios.post(
        '/api/shop/validate-coupon',
        {
          code: couponCode.trim().toUpperCase(),
          productId: checkoutItem.id,
          telegramId: userId,
        },
        { headers: getTelegramAuthHeaders(userId) }
      );
      if (res.data?.success) {
        const coupon = res.data.coupon;
        setAppliedCoupon(coupon);
        setCouponValSuccess(`${coupon.code} applied (${coupon.discountPercent}% off)`);
        const original = checkoutItem.originalPrice ?? checkoutItem.price;
        const discountAmt = parseFloat(((original * coupon.discountPercent) / 100).toFixed(2));
        const finalPrice = Math.max(0, parseFloat((original - discountAmt).toFixed(2)));
        setCheckoutItem((prev) =>
          prev
            ? {
                ...prev,
                originalPrice: original,
                discount: discountAmt,
                price: finalPrice,
              }
            : prev
        );
      }
    } catch (err: any) {
      setCouponValError(err.response?.data?.error || 'Invalid coupon code.');
    } finally {
      setCouponValLoading(false);
    }
  };

  const handleQuantityChange = (cmdName: string, numeric: number, minLimit: number) => {
    const safeVal = isNaN(numeric) ? 0 : Math.max(0, Math.floor(numeric));
    setSelectedQuantities((prev) => ({ ...prev, [cmdName]: safeVal }));
    if (safeVal < minLimit) {
      setValidationErrors((prev) => ({
        ...prev,
        [cmdName]: `Minimum order is ${minLimit} credits`,
      }));
    } else {
      setValidationErrors((prev) => ({ ...prev, [cmdName]: '' }));
    }
  };

  const handleInitCreditsCheckout = (cmd: any) => {
    const qty = selectedQuantities[cmd.command] || 0;
    const minLimit = Number(cmd.minPurchaseCredits || 10);
    if (qty < minLimit) {
      setValidationErrors((prev) => ({
        ...prev,
        [cmd.command]: `Minimum order is ${minLimit} credits`,
      }));
      return;
    }

    const pricePer = Number(cmd.pricePerCredit || 0.5);
    const originalPrice = parseFloat((qty * pricePer).toFixed(2));
    const discountAmt = parseFloat(((originalPrice * vipDiscountPercent) / 100).toFixed(2));
    const finalPrice = Math.max(0, parseFloat((originalPrice - discountAmt).toFixed(2)));

    handleOpenCheckout({
      id: cmd.command,
      name: `${qty} Credits for ${cmd.command}`,
      price: finalPrice,
      originalPrice,
      discount: discountAmt,
      creditsCount: qty,
      kind: 'credits',
    });
  };

  const handlePayWithBalance = async () => {
    if (!checkoutItem || !userId) return;
    setPaymentLoading(true);
    setPaymentError(null);
    setPaymentSuccess(null);

    try {
      if (checkoutItem.kind === 'super_sub') {
        const res = await axios.post(
          '/api/super-sub/pay-with-balance',
          { telegramId: userId },
          { headers: getTelegramAuthHeaders(userId) }
        );
        if (res.data?.success) {
          setPaymentSuccess(res.data.message || 'Super Subscription activated from Balance!');
          fetchUser();
          axios.get('/api/super-sub/status').then((r) => setSuperSubStatus(r.data)).catch(() => {});
          setTimeout(handleCloseCheckout, 2600);
        }
        return;
      }

      const botRef = searchParams.get('botRef') || undefined;
      const res = await axios.post(
        '/api/shop/pay-with-balance',
        {
          telegramId: userId,
          productId: checkoutItem.id,
          creditsCount: checkoutItem.creditsCount,
          couponCode: appliedCoupon ? appliedCoupon.code : undefined,
          botRef,
        },
        { headers: getTelegramAuthHeaders(userId) }
      );

      if (res.data?.success) {
        setPaymentSuccess(res.data.message || `${checkoutItem.name} activated using your Balance!`);
        fetchUser();
        setTimeout(handleCloseCheckout, 2600);
      }
    } catch (err: any) {
      setPaymentError(err.response?.data?.error || 'Could not complete payment from Balance.');
    } finally {
      setPaymentLoading(false);
    }
  };

  const handleVerifyUpiCheckout = async (useManualUtr = false) => {
    if (!checkoutItem || !userId) return;
    if (useManualUtr && !paymentId.trim()) {
      setPaymentError('Enter your 12-digit UTR or FamPay Transaction ID.');
      return;
    }

    setPaymentLoading(true);
    setPaymentError(null);
    setPaymentSuccess(null);

    try {
      if (checkoutItem.kind === 'super_sub') {
        const res = await axios.post(
          '/api/super-sub/verify',
          {
            telegramId: userId,
            purpose: checkoutPurpose,
            ...(useManualUtr ? { paymentId: paymentId.trim() } : {}),
          },
          { headers: getTelegramAuthHeaders(userId) }
        );
        if (res.data?.success) {
          setPaymentSuccess(res.data.message || 'Super Subscription activated for 3 months!');
          fetchUser();
          axios.get('/api/super-sub/status').then((r) => setSuperSubStatus(r.data)).catch(() => {});
          setPaymentId('');
          setShowUtrFallback(false);
          setTimeout(handleCloseCheckout, 3200);
        }
        return;
      }

      const botRef = searchParams.get('botRef') || undefined;
      const res = await axios.post(
        '/api/shop/verify-payment',
        {
          telegramId: userId,
          productId: checkoutItem.id,
          amount: checkoutItem.price,
          purpose: checkoutPurpose,
          ...(useManualUtr ? { paymentId: paymentId.trim() } : {}),
          creditsCount: checkoutItem.creditsCount,
          couponCode: appliedCoupon ? appliedCoupon.code : undefined,
          botRef,
        },
        { headers: getTelegramAuthHeaders(userId) }
      );

      if (res.data?.success) {
        setPaymentSuccess(`Payment verified. ${checkoutItem.name} has been added to your account.`);
        fetchUser();
        setPaymentId('');
        setShowUtrFallback(false);
        setTimeout(handleCloseCheckout, 3200);
      }
    } catch (err: any) {
      setShowUtrFallback(true);
      setPaymentError(
        err.response?.data?.error ||
          'No payment found yet for this reference note. Retry auto-verify after 2 seconds or enter your UTR / FamPay Transaction ID below.'
      );
    } finally {
      setPaymentLoading(false);
    }
  };

  const verifyWalletDepositRequest = async (useManualUtr: boolean) => {
    const numericAmt = Number(depositAmount);
    if (!Number.isFinite(numericAmt) || numericAmt <= 0) {
      setDepositError('Enter a valid amount in INR.');
      return;
    }
    if (useManualUtr && !depositUtr.trim()) {
      setDepositError('Enter your UTR or FamPay Transaction ID.');
      return;
    }

    setDepositLoading(true);
    setDepositError(null);
    setDepositSuccess(null);

    try {
      const res = await axios.post(
        '/api/wallet/deposit',
        {
          telegramId: userId,
          amount: numericAmt,
          purpose: depositPurpose,
          ...(useManualUtr ? { paymentId: depositUtr.trim() } : {}),
        },
        { headers: getTelegramAuthHeaders(userId) }
      );
      if (res.data?.success) {
        setDepositSuccess(res.data.message || `₹${numericAmt.toFixed(2)} credited to your wallet!`);
        setDepositUtr('');
        setDepositPurpose(generatePurposeCode());
        setShowDepositUtrFallback(false);
        fetchUser();
      }
    } catch (err: any) {
      setShowDepositUtrFallback(true);
      setDepositError(
        err.response?.data?.error ||
          'No payment found yet for this reference note. Retry auto-verify after 2 seconds or enter your UTR / FamPay Transaction ID below.'
      );
    } finally {
      setDepositLoading(false);
    }
  };

  const handleWalletDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    await verifyWalletDepositRequest(showDepositUtrFallback && Boolean(depositUtr.trim()));
  };

  const parsedDepositAmount = Math.max(1, Number(depositAmount) || 0);
  const depositUpiHandle = superSubStatus?.upiId || 'send2ayush@fam';
  const depositUpiUrl = buildUpiPayUrl({
    upiId: depositUpiHandle,
    payeeName: 'Encore XOSINT',
    amount: parsedDepositAmount,
    purpose: depositPurpose,
  });
  const depositQrUrl = useLocalQrDataUrl(depositUpiUrl);

  const isSuperSubCheckout = checkoutItem?.kind === 'super_sub';
  const activeUpiHandle = superSubStatus?.upiId || 'send2ayush@fam';
  const checkoutUpiUrl = checkoutItem
    ? buildUpiPayUrl({
        upiId: activeUpiHandle,
        payeeName: 'Encore XOSINT',
        amount: checkoutItem.price,
        purpose: checkoutPurpose,
      })
    : '';
  const checkoutQrUrl = useLocalQrDataUrl(checkoutUpiUrl);

  const sortedPurchaseHistory = useMemo(() => {
    const list = Array.isArray(user?.purchaseHistory) ? user.purchaseHistory : [];
    return [...list].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [user]);

  const sortedWalletHistory = useMemo(() => {
    const list = Array.isArray(user?.walletHistory) ? user.walletHistory : [];
    return [...list].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [user]);

  return (
    <div className="min-h-screen bg-[#F6F7F9] text-slate-900 antialiased pb-12">
      {/* Compact Sticky Header */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                const tgWebApp = (window as any).Telegram?.WebApp;
                if (tgWebApp?.initData) {
                  tgWebApp.close();
                } else {
                  navigate(-1);
                }
              }}
              aria-label="Go back"
              className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-700 shrink-0 cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold tracking-tight text-slate-900 truncate">
                Encore Store
              </h1>
              <p className="text-[11px] text-slate-500 truncate">
                {user?.firstName || 'Account'} · <span className="font-mono">#{userId}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => switchTab('wallet')}
              className="h-9 px-3 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-900 flex items-center gap-2 text-xs font-semibold tabular-nums whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Wallet className="w-3.5 h-3.5 text-emerald-700" />
              <span>₹{inrBalance.toFixed(2)}</span>
              <span className="text-emerald-700 font-bold">+ Add</span>
            </button>
            <button
              type="button"
              onClick={fetchUser}
              disabled={refreshingUser}
              aria-label="Refresh account"
              className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 flex items-center justify-center text-slate-600 cursor-pointer transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${refreshingUser ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 pt-5 space-y-6">
        {/* Segmented Control Bar */}
        <div className="grid grid-cols-3 bg-white p-1 rounded-xl border border-slate-200 shadow-2xs max-w-md">
          <button
            type="button"
            onClick={() => switchTab('store')}
            className={`h-10 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'store'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            <ShoppingBag className="w-4 h-4 shrink-0" />
            <span>Store</span>
          </button>
          <button
            type="button"
            onClick={() => switchTab('wallet')}
            className={`h-10 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'wallet'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            <Wallet className="w-4 h-4 shrink-0" />
            <span>Wallet</span>
          </button>
          <button
            type="button"
            onClick={() => switchTab('history')}
            className={`h-10 rounded-lg text-xs sm:text-sm font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
              activeTab === 'history'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
            }`}
          >
            <History className="w-4 h-4 shrink-0" />
            <span>Activity</span>
          </button>
        </div>

        {/* ===================== TAB 1: STOREFRONT ===================== */}
        {activeTab === 'store' && (
          <div className="space-y-8">
            {/* Account & Wallet Strip */}
            <section className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-medium uppercase tracking-wider text-slate-500">
                  Account Standing
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-lg font-bold text-slate-900">
                    {isSuperSubscriber
                      ? 'Super Subscriber (10× Daily Credits)'
                      : user?.isPremium
                      ? 'VIP Membership Active'
                      : 'Standard Member'}
                  </span>
                  {vipDiscountPercent > 0 && (
                    <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                      {vipDiscountPercent}% OFF credit packs
                    </span>
                  )}
                </div>
                {(user?.superSubExpiresAt || user?.premiumExpiresAt) && (user?.isPremium || isSuperSubscriber) && (
                  <p className="text-xs text-slate-500">
                    Valid until{' '}
                    {new Date(user.superSubExpiresAt || user.premiumExpiresAt).toLocaleDateString('en-IN', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => switchTab('wallet')}
                  className="h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add INR Balance
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/donate?userid=${userId}`)}
                  className="h-10 px-4 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <Heart className="w-3.5 h-3.5 text-rose-500" />
                  Donate
                </button>
              </div>
            </section>

            {/* Featured Limited-Time Super Subscription Showcase */}
            {superSubStatus?.available && (
              <section className="bg-slate-900 text-white rounded-2xl border border-slate-800 p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
                <div className="space-y-3 max-w-xl">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
                    <Crown className="w-4 h-4" />
                    <span>Limited Run · {superSubStatus.remainingSlots} of {superSubStatus.maxSlots} slots left</span>
                  </div>
                  <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
                    Super Subscription — 3 Months
                  </h2>
                  <p className="text-sm text-slate-300 leading-relaxed">
                    Unlock every restricted bot feature, get 10× normal daily credits across all commands, and enjoy priority VIP access for 90 days.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1 text-xs text-slate-200">
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>10× Daily Credits</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>All Features Unlocked</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>25%+ Pack Discount</span>
                    </div>
                  </div>
                </div>

                <div className="bg-slate-800/80 border border-slate-700 rounded-xl p-5 flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-stretch justify-between gap-4 lg:min-w-[240px]">
                  <div>
                    <p className="text-xs text-slate-400 font-medium">One-time 3-month pass</p>
                    <p className="text-3xl font-bold text-white tabular-nums mt-0.5">
                      ₹{superSubStatus.price || 999}
                    </p>
                  </div>

                  {isSuperSubscriber ? (
                    <div className="h-11 px-4 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap">
                      <CheckCircle2 className="w-4 h-4" />
                      Active on Your Account
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        handleOpenCheckout({
                          id: 'super_subscription',
                          name: 'Super Subscription (3 Months · 10× Credits)',
                          price: Number(superSubStatus.price || 999),
                          kind: 'super_sub',
                        })
                      }
                      className="h-11 px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-sm font-bold flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
                    >
                      <span>Checkout Super Sub</span>
                      <ArrowUpRight className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </section>
            )}

            {/* Subscription Plans */}
            <section className="space-y-4">
              <div className="flex items-baseline justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold tracking-tight text-slate-900">
                    Subscription Plans
                  </h2>
                  <p className="text-xs text-slate-500">
                    Monthly access with private chat API lookups and credit pack discounts.
                  </p>
                </div>
              </div>

              {loadingStore ? (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="h-60 rounded-2xl bg-white border border-slate-200 animate-pulse" />
                  ))}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {(subscriptionTiers.length > 0
                    ? subscriptionTiers
                    : [
                        {
                          id: 'premium',
                          name: 'VIP Monthly Pass',
                          price: shopSettings.premiumMonthlyPrice || 80,
                          discountPercent: shopSettings.premiumDiscountPercent || 15,
                          commands: [],
                        },
                      ]
                  ).map((tier: any) => {
                    const isOwned = user?.isPremium && user?.premiumTier === tier.id;
                    const isLowerThanOwned =
                      isSuperSubscriber ||
                      (user?.isPremium && currentUserTierPrice > 0 && Number(tier.price) <= currentUserTierPrice);
                    const disabled = isOwned || isLowerThanOwned;

                    return (
                      <div
                        key={tier.id}
                        className="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col justify-between gap-5 transition-all hover:-translate-y-0.5 hover:shadow-md"
                      >
                        <div className="space-y-4">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                                Monthly Plan
                              </p>
                              <h3 className="text-lg font-bold text-slate-900 mt-0.5">
                                {tier.name}
                              </h3>
                            </div>
                            {isOwned && (
                              <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                                Active
                              </span>
                            )}
                          </div>

                          <div className="flex items-baseline gap-1">
                            <span className="text-3xl font-bold text-slate-900 tabular-nums">
                              ₹{tier.price}
                            </span>
                            <span className="text-xs text-slate-500">/ 30 days</span>
                          </div>

                          <ul className="space-y-2 text-xs text-slate-600 border-t border-slate-100 pt-4">
                            <li className="flex items-center gap-2">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span>Private chat API commands unlocked</span>
                            </li>
                            <li className="flex items-center gap-2">
                              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                              <span>{tier.discountPercent || 0}% off all command credit packs</span>
                            </li>
                            {Array.isArray(tier.commands) &&
                              tier.commands
                                .filter((c: any) => Number(c.bonusCommonCredits) > 0)
                                .slice(0, 3)
                                .map((c: any, idx: number) => (
                                  <li key={idx} className="flex items-center gap-2">
                                    <Zap className="w-4 h-4 text-amber-500 shrink-0" />
                                    <span>
                                      +{c.bonusCommonCredits} bonus credits for{' '}
                                      <code className="font-mono text-slate-900">{c.command}</code>
                                    </span>
                                  </li>
                                ))}
                          </ul>
                        </div>

                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() =>
                            handleOpenCheckout({
                              id: tier.id,
                              name: `${tier.name} (30 Days)`,
                              price: Number(tier.price),
                              originalPrice: Number(tier.price),
                              kind: 'subscription',
                            })
                          }
                          className={`w-full h-11 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors ${
                            disabled
                              ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                              : 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer'
                          }`}
                        >
                          {isOwned ? (
                            'Current Active Plan'
                          ) : isLowerThanOwned ? (
                            <>
                              <Lock className="w-3.5 h-3.5" />
                              <span>Higher Tier Active</span>
                            </>
                          ) : (
                            `Subscribe · ₹${tier.price}`
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Command Credits Packs */}
            <section className="space-y-4">
              <div>
                <h2 className="text-lg font-bold tracking-tight text-slate-900">
                  Command Credit Packs
                </h2>
                <p className="text-xs text-slate-500">
                  Add extra common credits that never reset daily and activate automatically when needed.
                </p>
              </div>

              {commands.length === 0 && !loadingStore ? (
                <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
                  No command credit packages are currently enabled for sale.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                  {commands.map((cmd: any) => {
                    const minLimit = Number(cmd.minPurchaseCredits || 10);
                    const qty = selectedQuantities[cmd.command] ?? minLimit;
                    const unitPrice = Number(cmd.pricePerCredit || 0.5);
                    const rawTotal = parseFloat((qty * unitPrice).toFixed(2));
                    const finalTotal = Math.max(
                      0,
                      parseFloat((rawTotal * (1 - vipDiscountPercent / 100)).toFixed(2))
                    );
                    const currentBal = user?.commonCredits?.[cmd.command] || 0;
                    const errText = validationErrors[cmd.command];

                    return (
                      <div
                        key={cmd._id || cmd.command}
                        className="bg-white rounded-2xl border border-slate-200 p-6 flex flex-col justify-between gap-5 transition-all hover:-translate-y-0.5 hover:shadow-md"
                      >
                        <div className="space-y-3">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <code className="text-base font-bold font-mono text-slate-900">
                                {cmd.command}
                              </code>
                              <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">
                                {cmd.description || 'Extra query credits for this command'}
                              </p>
                            </div>
                            <span className="text-xs font-semibold text-slate-600 tabular-nums shrink-0">
                              ₹{unitPrice}/cr
                            </span>
                          </div>

                          <div className="text-xs text-slate-500 flex items-center justify-between pt-2 border-t border-slate-100">
                            <span>Your Extra Balance</span>
                            <span className="font-semibold text-slate-900 tabular-nums">
                              {currentBal} credits
                            </span>
                          </div>

                          {/* Quantity Stepper */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-xs">
                              <span className="text-slate-600 font-medium">Quantity</span>
                              <span className="text-slate-400">Min {minLimit}</span>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => handleQuantityChange(cmd.command, qty - 10, minLimit)}
                                aria-label="Decrease credits"
                                className="w-10 h-10 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer transition-colors"
                              >
                                <Minus className="w-4 h-4" />
                              </button>
                              <input
                                type="number"
                                min={minLimit}
                                value={qty}
                                onChange={(e) =>
                                  handleQuantityChange(cmd.command, parseInt(e.target.value, 10), minLimit)
                                }
                                className="flex-1 h-10 rounded-xl border border-slate-200 bg-white text-center text-sm font-bold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                              />
                              <button
                                type="button"
                                onClick={() => handleQuantityChange(cmd.command, qty + 10, minLimit)}
                                aria-label="Increase credits"
                                className="w-10 h-10 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 flex items-center justify-center text-slate-700 cursor-pointer transition-colors"
                              >
                                <Plus className="w-4 h-4" />
                              </button>
                            </div>
                            {errText && <p className="text-xs text-rose-600 font-medium">{errText}</p>}
                          </div>
                        </div>

                        <div className="space-y-2.5 pt-2 border-t border-slate-100">
                          <div className="flex items-baseline justify-between">
                            <span className="text-xs text-slate-500">Total Payable</span>
                            <div className="flex items-baseline gap-2 tabular-nums">
                              {vipDiscountPercent > 0 && rawTotal > finalTotal && (
                                <span className="text-xs text-slate-400 line-through">
                                  ₹{rawTotal.toFixed(2)}
                                </span>
                              )}
                              <span className="text-lg font-bold text-slate-900">
                                ₹{finalTotal.toFixed(2)}
                              </span>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => handleInitCreditsCheckout(cmd)}
                            className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                          >
                            Buy {qty} Credits · ₹{finalTotal.toFixed(2)}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ===================== TAB 2: WALLET & TOP-UP ===================== */}
        {activeTab === 'wallet' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Deposit Form Column */}
            <div className="lg:col-span-7 space-y-5">
              {/* Wallet Balance Summary */}
              <div className="bg-slate-900 text-white rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-xs uppercase tracking-wider text-slate-400 font-medium">
                    Available INR Balance
                  </p>
                  <p className="text-4xl font-bold text-white tabular-nums mt-1">
                    ₹{inrBalance.toFixed(2)}
                  </p>
                  <p className="text-xs text-slate-300 mt-2">
                    Instant checkout across the store and direct balance donations.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(`/donate?userid=${userId}`)}
                  className="h-10 px-4 rounded-xl bg-white/10 hover:bg-white/20 border border-white/15 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap self-start sm:self-center cursor-pointer transition-colors"
                >
                  <Heart className="w-4 h-4 text-rose-400" />
                  Donate with Balance
                </button>
              </div>

              {/* Add Money via FamPay UPI */}
              <form
                onSubmit={handleWalletDeposit}
                className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5"
              >
                <div>
                  <h2 className="text-lg font-bold text-slate-900">Top Up INR Balance</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Scan or pay via FamPay UPI with the attached reference note, then click Verify Payment to auto-credit your wallet.
                  </p>
                </div>

                {depositSuccess && (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{depositSuccess}</span>
                  </div>
                )}

                {depositError && (
                  <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                    <span>{depositError}</span>
                  </div>
                )}

                {/* Preset Amounts */}
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Select or Enter Amount (₹ INR)
                  </label>
                  <div className="grid grid-cols-5 gap-2">
                    {[50, 100, 200, 500, 1000].map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setDepositAmount(String(amt))}
                        className={`h-10 rounded-xl text-xs font-semibold tabular-nums border cursor-pointer transition-colors ${
                          Number(depositAmount) === amt
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        ₹{amt}
                      </button>
                    ))}
                  </div>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    step="0.01"
                    value={depositAmount}
                    onChange={(e) => setDepositAmount(e.target.value)}
                    placeholder="Enter custom INR amount"
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                  />
                </div>

                {/* Dynamic FamPay UPI QR */}
                <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 flex flex-col sm:flex-row items-center gap-4">
                  <img
                    src={depositQrUrl}
                    alt="FamPay UPI Deposit QR"
                    className="w-36 h-36 rounded-xl bg-white p-1.5 border border-slate-200 shrink-0"
                  />
                  <div className="space-y-2.5 text-center sm:text-left min-w-0 flex-1">
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                        Pay Exact Amount to FamPay UPI
                      </p>
                      <p className="text-xl font-bold text-slate-900 tabular-nums mt-0.5">
                        ₹{parsedDepositAmount}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                      <code className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-mono font-semibold text-slate-800">
                        {depositUpiHandle}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopyText(depositUpiHandle, 'wallet-upi')}
                        className="h-8 px-2.5 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-xs font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedUpi === 'wallet-upi' ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2 text-xs text-slate-600">
                      <span>Reference Note:</span>
                      <code className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono font-bold text-slate-900">
                        {depositPurpose}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopyText(depositPurpose, 'wallet-purpose')}
                        className="h-6 px-2 rounded bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedUpi === 'wallet-purpose' ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>

                    <a
                      href={depositUpiUrl}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                    >
                      <span>Open in UPI App</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <p className="text-[11px] text-slate-500 leading-snug">
                      If your UPI app leaves the note empty after scanning, paste{' '}
                      <code className="font-mono font-bold text-slate-700">{depositPurpose}</code> into the payment note.
                    </p>
                  </div>
                </div>

                {!showDepositUtrFallback ? (
                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={depositLoading}
                      onClick={() => verifyWalletDepositRequest(false)}
                      className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      {depositLoading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Checking FamPay Gateway...</span>
                        </>
                      ) : (
                        <span>Verify Payment · Add ₹{parsedDepositAmount}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDepositUtrFallback(true)}
                      className="w-full text-xs font-medium text-slate-500 hover:text-slate-800 underline cursor-pointer"
                    >
                      Already paid? Enter UTR or FamPay Transaction ID manually
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3 pt-1">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        UTR or FamPay Transaction ID (Fallback)
                      </label>
                      <input
                        type="text"
                        value={depositUtr}
                        onChange={(e) => setDepositUtr(e.target.value)}
                        placeholder="Enter 12-digit UTR or FamPay Txn ID (e.g. FMPIB...)"
                        className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm font-mono font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        disabled={depositLoading}
                        onClick={() => verifyWalletDepositRequest(false)}
                        className="h-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <span>Retry Auto-Verify</span>
                      </button>
                      <button
                        type="submit"
                        disabled={depositLoading}
                        className="h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        {depositLoading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Verifying with FamPay...</span>
                          </>
                        ) : (
                          <span>Verify with UTR / Txn ID</span>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </form>
            </div>

            {/* Wallet Ledger Column */}
            <div className="lg:col-span-5">
              <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-bold text-slate-900">Wallet Ledger</h3>
                  <span className="text-xs text-slate-500 tabular-nums">
                    {sortedWalletHistory.length} entries
                  </span>
                </div>

                {sortedWalletHistory.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-400">
                    No wallet deposits or balance spends yet.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-[540px] overflow-y-auto pr-1">
                    {sortedWalletHistory.map((tx: any, idx: number) => {
                      const isCredit = tx.type === 'deposit' || tx.type === 'refund';
                      return (
                        <div key={tx._id || idx} className="py-3.5 flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 min-w-0">
                            <div
                              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 mt-0.5 ${
                                isCredit ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-700'
                              }`}
                            >
                              {isCredit ? (
                                <ArrowDownLeft className="w-4 h-4" />
                              ) : (
                                <ArrowUpRight className="w-4 h-4" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-slate-900 truncate">
                                {tx.description || tx.type}
                              </p>
                              <p className="text-[11px] text-slate-500 mt-0.5">
                                {tx.date
                                  ? new Date(tx.date).toLocaleDateString('en-IN', {
                                      day: '2-digit',
                                      month: 'short',
                                      hour: '2-digit',
                                      minute: '2-digit',
                                    })
                                  : ''}
                              </p>
                              {tx.referenceId && (
                                <p className="text-[10px] font-mono text-slate-400 truncate mt-0.5">
                                  Ref: {tx.referenceId}
                                </p>
                              )}
                            </div>
                          </div>
                          <div className="text-right shrink-0 tabular-nums">
                            <p
                              className={`text-xs font-bold ${
                                isCredit ? 'text-emerald-700' : 'text-slate-900'
                              }`}
                            >
                              {isCredit ? '+' : '-'}₹{Number(tx.amount || 0).toFixed(2)}
                            </p>
                            {tx.balanceAfter !== undefined && (
                              <p className="text-[10px] text-slate-400 mt-0.5">
                                Bal: ₹{Number(tx.balanceAfter).toFixed(2)}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ===================== TAB 3: PURCHASE ACTIVITY ===================== */}
        {activeTab === 'history' && (
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">Purchase Activity</h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {sortedPurchaseHistory.length} orders
              </span>
            </div>

            {sortedPurchaseHistory.length === 0 ? (
              <div className="p-12 text-center text-sm text-slate-500">
                You have not completed any store purchases yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {sortedPurchaseHistory.map((item: any, idx: number) => (
                  <div
                    key={item._id || idx}
                    className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-slate-900 truncate">
                        {item.productName || item.productId}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 mt-0.5">
                        <span>
                          {item.date
                            ? new Date(item.date).toLocaleDateString('en-IN', {
                                day: '2-digit',
                                month: 'short',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : '—'}
                        </span>
                        <span className="font-mono text-[11px] text-slate-400">
                          {item.utr === 'WALLET_BALANCE'
                            ? 'Paid via Wallet Balance'
                            : `Ref: ${item.utr || item.transactionId || 'N/A'}`}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-sm font-bold text-slate-900 tabular-nums">
                        ₹{Number(item.price || 0).toFixed(2)}
                      </span>
                      <span
                        className={`text-xs font-semibold ${
                          item.status === 'Failed' ? 'text-rose-600' : 'text-emerald-700'
                        }`}
                      >
                        {item.status || 'Success'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* ===================== UNIFIED CHECKOUT MODAL / SHEET ===================== */}
      {checkoutItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/55 backdrop-blur-xs flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden">
            {/* Sheet Header */}
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Order Checkout
                </p>
                <h3 className="text-base font-bold text-slate-900 truncate">
                  {checkoutItem.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={handleCloseCheckout}
                aria-label="Close checkout"
                className="w-9 h-9 rounded-lg border border-slate-200 hover:bg-slate-50 flex items-center justify-center text-slate-500 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-5 overflow-y-auto space-y-4">
              {/* Price Breakdown */}
              <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 flex items-center justify-between">
                <div className="text-xs text-slate-600">
                  <span>Payable Total</span>
                  {checkoutItem.discount && checkoutItem.discount > 0 ? (
                    <p className="text-emerald-700 font-medium mt-0.5">
                      Saved ₹{checkoutItem.discount.toFixed(2)}
                    </p>
                  ) : null}
                </div>
                <div className="text-right tabular-nums">
                  {checkoutItem.originalPrice && checkoutItem.originalPrice > checkoutItem.price && (
                    <span className="text-xs text-slate-400 line-through mr-2">
                      ₹{checkoutItem.originalPrice.toFixed(2)}
                    </span>
                  )}
                  <span className="text-2xl font-bold text-slate-900">
                    ₹{checkoutItem.price.toFixed(2)}
                  </span>
                </div>
              </div>

              {/* Coupon Box for Subscription Tiers */}
              {checkoutItem.kind === 'subscription' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <Ticket className="w-3.5 h-3.5 text-slate-500" />
                    Promo Code
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={couponCode}
                      onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                      disabled={Boolean(appliedCoupon)}
                      placeholder="Enter coupon code"
                      className="flex-1 h-10 px-3 rounded-xl border border-slate-200 text-xs font-mono font-semibold uppercase text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                    />
                    {appliedCoupon ? (
                      <button
                        type="button"
                        onClick={() => {
                          setAppliedCoupon(null);
                          setCouponCode('');
                          setCouponValSuccess(null);
                          setCheckoutItem((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  price: prev.originalPrice ?? prev.price,
                                  discount: 0,
                                }
                              : prev
                          );
                        }}
                        className="h-10 px-3 rounded-xl border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Remove
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleApplyCoupon}
                        disabled={couponValLoading}
                        className="h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {couponValLoading ? '...' : 'Apply'}
                      </button>
                    )}
                  </div>
                  {couponValError && <p className="text-xs text-rose-600">{couponValError}</p>}
                  {couponValSuccess && <p className="text-xs text-emerald-700">{couponValSuccess}</p>}
                </div>
              )}

              {/* Payment Method Switcher */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutMethod('balance');
                    setPaymentError(null);
                  }}
                  className={`h-10 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    checkoutMethod === 'balance'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span>Balance (₹{inrBalance.toFixed(0)})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutMethod('upi');
                    setPaymentError(null);
                  }}
                  className={`h-10 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    checkoutMethod === 'upi'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Direct UPI Pay</span>
                </button>
              </div>

              {paymentSuccess && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{paymentSuccess}</span>
                </div>
              )}

              {paymentError && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{paymentError}</span>
                </div>
              )}

              {checkoutMethod === 'balance' ? (
                <div className="space-y-4">
                  <div className="rounded-xl border border-slate-200 p-4 space-y-2 text-xs">
                    <div className="flex justify-between text-slate-600">
                      <span>Wallet Balance</span>
                      <span className="font-semibold text-slate-900 tabular-nums">
                        ₹{inrBalance.toFixed(2)}
                      </span>
                    </div>
                    <div className="flex justify-between text-slate-600">
                      <span>Order Total</span>
                      <span className="font-semibold text-slate-900 tabular-nums">
                        -₹{checkoutItem.price.toFixed(2)}
                      </span>
                    </div>
                    <div className="border-t border-slate-100 pt-2 flex justify-between font-bold">
                      <span>Balance After Checkout</span>
                      <span
                        className={`tabular-nums ${
                          inrBalance >= checkoutItem.price ? 'text-emerald-700' : 'text-rose-600'
                        }`}
                      >
                        ₹{(inrBalance - checkoutItem.price).toFixed(2)}
                      </span>
                    </div>
                  </div>

                  {inrBalance >= checkoutItem.price ? (
                    <button
                      type="button"
                      disabled={paymentLoading}
                      onClick={handlePayWithBalance}
                      className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      {paymentLoading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Processing Payment...</span>
                        </>
                      ) : (
                        <>
                          <CreditCard className="w-4 h-4" />
                          <span>Pay ₹{checkoutItem.price.toFixed(2)} Instantly</span>
                        </>
                      )}
                    </button>
                  ) : (
                    <div className="space-y-2.5">
                      <p className="text-xs text-slate-600 text-center">
                        You need{' '}
                        <strong className="text-slate-900 tabular-nums">
                          ₹{(checkoutItem.price - inrBalance).toFixed(2)}
                        </strong>{' '}
                        more in your Wallet Balance to complete this order.
                      </p>
                      <button
                        type="button"
                        onClick={() => handleJumpToTopUp(checkoutItem.price - inrBalance)}
                        className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Top Up Wallet Balance</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 flex flex-col items-center gap-3 text-center">
                    <img
                      src={checkoutQrUrl}
                      alt="Checkout UPI QR Code"
                      className="w-40 h-40 rounded-xl bg-white p-1.5 border border-slate-200"
                    />
                    <div className="flex items-center gap-2">
                      <code className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-mono font-semibold text-slate-900">
                        {activeUpiHandle}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopyText(activeUpiHandle, 'checkout-upi')}
                        className="h-7 px-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-medium text-slate-700 inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedUpi === 'checkout-upi' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-slate-600">
                      <span>Reference Note:</span>
                      <code className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono font-bold text-slate-900">
                        {checkoutPurpose}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopyText(checkoutPurpose, 'checkout-purpose')}
                        className="h-6 px-2 rounded bg-white border border-slate-200 hover:bg-slate-100 text-[11px] font-medium text-slate-700 inline-flex items-center cursor-pointer"
                      >
                        {copiedUpi === 'checkout-purpose' ? (
                          <Check className="w-3 h-3 text-emerald-600" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                      </button>
                    </div>
                    <a
                      href={checkoutUpiUrl}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                    >
                      <span>Open UPI App to Pay ₹{checkoutItem.price}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <p className="text-[11px] text-slate-500 leading-snug">
                      If your UPI app leaves the note empty after scanning, paste{' '}
                      <code className="font-mono font-bold text-slate-700">{checkoutPurpose}</code> into the payment note.
                    </p>
                  </div>

                  {!showUtrFallback ? (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled={paymentLoading}
                        onClick={() => handleVerifyUpiCheckout(false)}
                        className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        {paymentLoading ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Checking FamPay Gateway...</span>
                          </>
                        ) : (
                          <span>Verify Payment</span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowUtrFallback(true)}
                        className="w-full text-xs font-medium text-slate-500 hover:text-slate-800 underline cursor-pointer"
                      >
                        Already paid? Enter UTR or FamPay Transaction ID manually
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-slate-700">
                          12-Digit UTR or FamPay Transaction ID (Fallback)
                        </label>
                        <input
                          type="text"
                          value={paymentId}
                          onChange={(e) => setPaymentId(e.target.value)}
                          placeholder="e.g. 627546785553 or FMPIB..."
                          className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm font-mono font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                        />
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <button
                          type="button"
                          disabled={paymentLoading}
                          onClick={() => handleVerifyUpiCheckout(false)}
                          className="h-11 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <span>Retry Auto-Verify</span>
                        </button>
                        <button
                          type="button"
                          disabled={paymentLoading}
                          onClick={() => handleVerifyUpiCheckout(true)}
                          className="h-11 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                        >
                          {paymentLoading ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Verifying with FamPay...</span>
                            </>
                          ) : (
                            <span>Verify with UTR / Txn ID</span>
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
