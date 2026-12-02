import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import axios from 'axios';
import {
  ArrowLeft,
  Wallet,
  CreditCard,
  QrCode,
  Ticket,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Crown,
  Zap,
  History,
  Plus,
  ExternalLink,
  X,
  LayoutGrid,
} from 'lucide-react';
import { StoreProvider, getTelegramAuthHeaders, useStore } from '../context/StoreContext';
import { buildUpiPayUrl, useLocalQrDataUrl } from '../utils/upiQr';

function StoreShell() {
  const navigate = useNavigate();
  const {
    userId,
    botRef,
    inrBalance,
    superSubStatus,
    fetchUser,
    refreshCatalog,
    buildStorePath,
    goToStorePage,
    setDepositPrefillAmount,
    checkoutItem,
    prefilledCouponCode,
    closeCheckout,
    setCheckoutItem,
  } = useStore();

  const [checkoutMethod, setCheckoutMethod] = useState<'balance' | 'upi'>('balance');
  const [paymentId, setPaymentId] = useState('');
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentSuccess, setPaymentSuccess] = useState<string | null>(null);

  const [couponCode, setCouponCode] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<any | null>(null);
  const [couponValError, setCouponValError] = useState<string | null>(null);
  const [couponValSuccess, setCouponValSuccess] = useState<string | null>(null);
  const [couponValLoading, setCouponValLoading] = useState(false);

  const applyCouponByCode = async (rawCode: string, targetItem = checkoutItem) => {
    const clean = rawCode.trim().toUpperCase();
    if (!clean || !targetItem || !userId) {
      setCouponValError('Enter a valid coupon code.');
      return;
    }
    setCouponValLoading(true);
    setCouponValError(null);
    setCouponValSuccess(null);

    try {
      const res = await axios.post(
        '/api/shop/validate-coupon',
        {
          code: clean,
          productId: targetItem.id,
          telegramId: userId,
        },
        { headers: getTelegramAuthHeaders(userId) }
      );
      if (res.data?.success) {
        const coupon = res.data.coupon;
        setAppliedCoupon(coupon);
        setCouponValSuccess(`${coupon.code} applied (${coupon.discountPercent}% off)`);
        const original = targetItem.originalPrice ?? targetItem.price;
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

  useEffect(() => {
    if (!checkoutItem) return;
    setCheckoutMethod(inrBalance >= checkoutItem.price ? 'balance' : 'upi');
    setPaymentId('');
    setPaymentError(null);
    setPaymentSuccess(null);
    setAppliedCoupon(null);
    setCouponValError(null);
    setCouponValSuccess(null);
    setCouponCode(prefilledCouponCode || '');
    if (prefilledCouponCode && checkoutItem.kind === 'subscription') {
      applyCouponByCode(prefilledCouponCode, checkoutItem);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkoutItem?.id, prefilledCouponCode]);

  const handleClose = () => {
    closeCheckout();
    setPaymentId('');
    setPaymentError(null);
    setPaymentSuccess(null);
    setCouponCode('');
    setAppliedCoupon(null);
    setCouponValError(null);
    setCouponValSuccess(null);
  };

  const handleJumpToTopUp = (neededAmount?: number) => {
    handleClose();
    if (neededAmount && neededAmount > 0) {
      setDepositPrefillAmount(String(Math.ceil(neededAmount)));
    }
    goToStorePage('wallet');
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
          refreshCatalog();
          setTimeout(handleClose, 2600);
        }
        return;
      }

      const res = await axios.post(
        '/api/shop/pay-with-balance',
        {
          telegramId: userId,
          productId: checkoutItem.id,
          creditsCount: checkoutItem.creditsCount,
          couponCode: appliedCoupon ? appliedCoupon.code : undefined,
          botRef: botRef || undefined,
        },
        { headers: getTelegramAuthHeaders(userId) }
      );

      if (res.data?.success) {
        setPaymentSuccess(res.data.message || `${checkoutItem.name} activated using your Balance!`);
        fetchUser();
        refreshCatalog();
        setTimeout(handleClose, 2600);
      }
    } catch (err: any) {
      setPaymentError(err.response?.data?.error || 'Could not complete payment from Balance.');
    } finally {
      setPaymentLoading(false);
    }
  };

  const handleVerifyUpiCheckout = async () => {
    if (!checkoutItem || !userId) return;
    if (!paymentId.trim()) {
      setPaymentError('Please enter your 12-digit UTR or FamPay Transaction ID.');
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
            paymentId: paymentId.trim(),
          },
          { headers: getTelegramAuthHeaders(userId) }
        );
        if (res.data?.success) {
          setPaymentSuccess(res.data.message || 'Super Subscription activated for 3 months!');
          fetchUser();
          refreshCatalog();
          setPaymentId('');
          setTimeout(handleClose, 3000);
        }
        return;
      }

      const res = await axios.post(
        '/api/shop/verify-payment',
        {
          telegramId: userId,
          productId: checkoutItem.id,
          amount: checkoutItem.price,
          paymentId: paymentId.trim(),
          creditsCount: checkoutItem.creditsCount,
          couponCode: appliedCoupon ? appliedCoupon.code : undefined,
          botRef: botRef || undefined,
        },
        { headers: getTelegramAuthHeaders(userId) }
      );

      if (res.data?.success) {
        setPaymentSuccess(`Payment verified. ${checkoutItem.name} has been added to your account.`);
        fetchUser();
        refreshCatalog();
        setPaymentId('');
        setTimeout(handleClose, 3000);
      }
    } catch (err: any) {
      setPaymentError(
        err.response?.data?.error ||
          'Payment verification failed. Check your 12-digit UTR or FamPay Transaction ID and try again.'
      );
    } finally {
      setPaymentLoading(false);
    }
  };

  const activeUpiHandle = superSubStatus?.upiId || 'send2ayush@fam';
  const checkoutUpiUrl = checkoutItem
    ? buildUpiPayUrl({
        upiId: activeUpiHandle,
        payeeName: 'Encore XOSINT',
        amount: checkoutItem.price,
      })
    : '';
  const checkoutQrUrl = useLocalQrDataUrl(checkoutUpiUrl);

  const navLinks = [
    { to: buildStorePath(''), end: true, label: 'Overview', mobileLabel: 'Home', icon: LayoutGrid },
    { to: buildStorePath('memberships'), end: false, label: 'Memberships', mobileLabel: 'Plans', icon: Crown },
    { to: buildStorePath('credits'), end: false, label: 'Credits', mobileLabel: 'Credits', icon: Zap },
    { to: buildStorePath('wallet'), end: false, label: 'Wallet', mobileLabel: 'Wallet', icon: Wallet },
    { to: buildStorePath('activity'), end: false, label: 'Activity', mobileLabel: 'Activity', icon: History },
  ];

  return (
    <div className="min-h-screen relative overflow-x-hidden font-sans text-slate-900 antialiased pb-24 md:pb-12 selection:bg-slate-900 selection:text-white">
      {/* Subtle Ambient Translucent Backdrop */}
      <div
        aria-hidden="true"
        className="fixed inset-0 -z-10 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle at 12% 14%, rgba(186, 230, 253, 0.55) 0%, transparent 45%), radial-gradient(circle at 88% 18%, rgba(167, 243, 208, 0.45) 0%, transparent 42%), radial-gradient(circle at 50% 88%, rgba(199, 210, 254, 0.48) 0%, transparent 50%), linear-gradient(160deg, #f1f5f9 0%, #f8fafc 50%, #eef2ff 100%)',
        }}
      />

      {/* Sticky 3-Zone Frosted Glass Top Bar */}
      <header className="sticky top-0 z-30 border-b border-white/70 bg-white/55 backdrop-blur-xl">
        <div className="max-w-5xl mx-auto px-4 h-14 flex items-center justify-between gap-8">
          {/* Zone 1: Back + Brand Title */}
          <div className="flex items-center gap-2.5 shrink-0">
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
              className="w-8 h-8 rounded-full border border-white/80 bg-white/70 hover:bg-white flex items-center justify-center text-slate-700 cursor-pointer transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <NavLink
              to={buildStorePath('')}
              className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
            >
              Encore Store
            </NavLink>
          </div>

          {/* Zone 2: Desktop Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {navLinks.map((item) => (
              <NavLink
                key={item.label}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `py-1 whitespace-nowrap shrink-0 transition-colors border-b-2 ${
                    isActive
                      ? 'text-slate-950 font-semibold border-slate-900'
                      : 'text-slate-600 hover:text-slate-950 border-transparent'
                  }`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>

          {/* Zone 3: Primary Action (Wallet Balance CTA) */}
          <button
            type="button"
            onClick={() => goToStorePage('wallet')}
            className="h-9 px-3.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-2 tabular-nums whitespace-nowrap shrink-0 cursor-pointer transition-colors shadow-sm"
          >
            <Wallet className="w-3.5 h-3.5 text-emerald-300" />
            <span>₹{inrBalance.toFixed(2)}</span>
          </button>
        </div>
      </header>

      {/* Main Page Viewport */}
      <main className="max-w-5xl mx-auto px-4 pt-6">
        <Outlet />
      </main>

      {/* Compact Mobile Frosted Bottom Navigation Dock (< 15% viewport height) */}
      <nav
        aria-label="Store sections"
        className="md:hidden fixed bottom-3 left-3 right-3 z-30 glass-panel rounded-2xl px-1.5 py-1.5 grid grid-cols-5 gap-1"
      >
        {navLinks.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.label}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                `h-11 rounded-xl flex flex-col items-center justify-center gap-0.5 text-[11px] font-semibold whitespace-nowrap transition-colors ${
                  isActive
                    ? 'bg-slate-900 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-white/60 hover:text-slate-950'
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.mobileLabel}</span>
            </NavLink>
          );
        })}
      </nav>

      {/* ===================== UNIFIED FROSTED GLASS CHECKOUT SHEET ===================== */}
      {checkoutItem && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/45 backdrop-blur-sm flex items-end sm:items-center justify-center sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white/85 backdrop-blur-2xl w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl border border-white/80 max-h-[92vh] flex flex-col overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200/60 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">Order Checkout</p>
                <h3 className="text-base font-bold text-slate-900 truncate">{checkoutItem.name}</h3>
              </div>
              <button
                type="button"
                onClick={handleClose}
                aria-label="Close checkout"
                className="w-9 h-9 rounded-full border border-slate-200/80 bg-white/70 hover:bg-white flex items-center justify-center text-slate-600 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4">
              {/* Price Breakdown */}
              <div className="bg-white/70 rounded-2xl border border-white/80 p-4 flex items-center justify-between">
                <div className="text-xs text-slate-600">
                  <span>Payable Total</span>
                  {checkoutItem.discount && checkoutItem.discount > 0 ? (
                    <p className="text-emerald-700 font-semibold mt-0.5 tabular-nums">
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
                      className="flex-1 h-10 px-3.5 rounded-xl border border-slate-200/90 bg-white/80 text-xs font-mono font-semibold uppercase text-slate-900 disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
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
                        className="h-10 px-3.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Remove
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => applyCouponByCode(couponCode)}
                        disabled={couponValLoading}
                        className="h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                      >
                        {couponValLoading ? '...' : 'Apply'}
                      </button>
                    )}
                  </div>
                  {couponValError && <p className="text-xs text-rose-600">{couponValError}</p>}
                  {couponValSuccess && <p className="text-xs text-emerald-700 font-medium">{couponValSuccess}</p>}
                </div>
              )}

              {/* Method Tabs */}
              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-200/60 rounded-2xl">
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutMethod('balance');
                    setPaymentError(null);
                  }}
                  className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    checkoutMethod === 'balance'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Wallet className="w-3.5 h-3.5" />
                  <span className="tabular-nums">Balance (₹{inrBalance.toFixed(0)})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCheckoutMethod('upi');
                    setPaymentError(null);
                  }}
                  className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                    checkoutMethod === 'upi'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Direct UPI QR</span>
                </button>
              </div>

              {paymentSuccess && (
                <div className="p-3.5 rounded-2xl bg-emerald-50/90 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{paymentSuccess}</span>
                </div>
              )}

              {paymentError && (
                <div className="p-3.5 rounded-2xl bg-rose-50/90 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{paymentError}</span>
                </div>
              )}

              {checkoutMethod === 'balance' ? (
                <div className="space-y-4">
                  <div className="rounded-2xl bg-white/70 border border-white/80 p-4 space-y-2 text-xs">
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
                    <div className="border-t border-slate-200/70 pt-2 flex justify-between font-bold">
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
                      className="w-full h-11 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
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
                        more in your Wallet Balance.
                      </p>
                      <button
                        type="button"
                        onClick={() => handleJumpToTopUp(checkoutItem.price - inrBalance)}
                        className="w-full h-11 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Top Up Wallet Balance</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="bg-white/75 rounded-2xl border border-white/80 p-4 flex flex-col items-center gap-3 text-center">
                    <img
                      src={checkoutQrUrl}
                      alt="Checkout UPI QR Code"
                      className="w-40 h-40 rounded-2xl bg-white p-2 border border-slate-200/70"
                    />
                    <a
                      href={checkoutUpiUrl}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                    >
                      <span>Open UPI App to Pay ₹{checkoutItem.price}</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    <p className="text-[11px] text-slate-500 leading-snug">
                      Scan this QR code to pay exact ₹{checkoutItem.price}, then enter your UTR or FamPay Transaction ID below.
                    </p>
                  </div>

                  <div className="space-y-3">
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-slate-700">
                        12-Digit UTR or FamPay Transaction ID
                      </label>
                      <input
                        type="text"
                        value={paymentId}
                        onChange={(e) => setPaymentId(e.target.value)}
                        placeholder="e.g. 627546785553 or FMPIB..."
                        className="w-full h-11 px-3.5 rounded-2xl border border-slate-200/90 bg-white/80 text-sm font-mono font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                      />
                    </div>

                    <button
                      type="button"
                      disabled={paymentLoading}
                      onClick={handleVerifyUpiCheckout}
                      className="w-full h-11 rounded-2xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                    >
                      {paymentLoading ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Verifying Payment...</span>
                        </>
                      ) : (
                        <span>Verify & Activate Order</span>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function StoreLayout() {
  return (
    <StoreProvider>
      <StoreShell />
    </StoreProvider>
  );
}
