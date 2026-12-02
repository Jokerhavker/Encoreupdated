import React from 'react';
import { Link } from 'react-router-dom';
import {
  Crown,
  Zap,
  Wallet,
  History,
  Heart,
  Plus,
  ArrowUpRight,
  CheckCircle2,
  Ticket,
  RefreshCw,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';

export function ShopOverview() {
  const {
    userId,
    user,
    inrBalance,
    commands,
    subscriptionTiers,
    superSubStatus,
    publicCoupons,
    bonusOffers,
    isSuperSubscriber,
    vipDiscountPercent,
    refreshingUser,
    fetchUser,
    buildStorePath,
    goToStorePage,
    openCheckout,
  } = useStore();

  const sortedHistory = Array.isArray(user?.purchaseHistory) ? user.purchaseHistory : [];
  const tierCount = subscriptionTiers.length > 0 ? subscriptionTiers.length : 1;

  return (
    <div className="space-y-8">
      {/* Frosted Glass Account Hero */}
      <section className="glass-panel rounded-3xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2.5 max-w-xl">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span>{user?.firstName || 'Telegram Member'}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">#{userId}</span>
            {vipDiscountPercent > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700 font-semibold">
                  {vipDiscountPercent}% credit discount
                </span>
              </>
            )}
          </div>

          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 text-balance">
            {isSuperSubscriber
              ? 'Super Subscription Active'
              : user?.isPremium
              ? 'VIP Membership Active'
              : 'Encore Store & Wallet'}
          </h1>

          <p className="text-sm text-slate-600 leading-relaxed">
            {isSuperSubscriber
              ? 'Enjoy 10× daily credits across commands, priority privileges, and full VIP store savings.'
              : user?.isPremium
              ? 'Your private chat commands and store credit discounts are unlocked.'
              : 'Manage your wallet balance, unlock VIP memberships, or top up extra command credits.'}
          </p>

          {(user?.superSubExpiresAt || user?.premiumExpiresAt) && (user?.isPremium || isSuperSubscriber) && (
            <p className="text-xs text-slate-500">
              Plan valid until{' '}
              {new Date(user.superSubExpiresAt || user.premiumExpiresAt).toLocaleDateString('en-IN', {
                day: '2-digit',
                month: 'short',
                year: 'numeric',
              })}
            </p>
          )}
        </div>

        <div className="glass-panel-subtle rounded-2xl p-5 flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-stretch justify-between gap-4 lg:min-w-[260px]">
          <div className="flex items-start justify-between gap-4 w-full">
            <div>
              <p className="text-xs text-slate-500 font-medium">Wallet Balance</p>
              <p className="text-3xl font-bold text-slate-950 tabular-nums mt-0.5">
                ₹{inrBalance.toFixed(2)}
              </p>
            </div>
            <button
              type="button"
              onClick={fetchUser}
              disabled={refreshingUser}
              aria-label="Refresh profile"
              className="w-8 h-8 rounded-full border border-white/80 bg-white/70 hover:bg-white flex items-center justify-center text-slate-600 cursor-pointer shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshingUser ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="flex items-center gap-2 w-full">
            <button
              type="button"
              onClick={() => goToStorePage('wallet')}
              className="flex-1 h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Top Up</span>
            </button>
            <Link
              to={`/donate?userid=${userId}`}
              className="h-10 px-4 rounded-xl border border-white/80 bg-white/75 hover:bg-white text-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Heart className="w-3.5 h-3.5 text-rose-500" />
              <span>Donate</span>
            </Link>
          </div>
        </div>
      </section>

      {/* Active Bonus or Public Coupon Highlight Strip */}
      {(publicCoupons.length > 0 || (bonusOffers.enabled && bonusOffers.rules.length > 0)) && (
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {publicCoupons.length > 0 && (
            <div className="glass-panel rounded-3xl p-5 flex items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-700">
                  <Ticket className="w-4 h-4 shrink-0" />
                  <span>Public Promo Code Available</span>
                </div>
                <p className="text-base font-bold text-slate-950 truncate">
                  Use <span className="font-mono">{publicCoupons[0].code}</span> for{' '}
                  {publicCoupons[0].discountPercent}% OFF
                </p>
                <p className="text-xs text-slate-500 tabular-nums">
                  {publicCoupons[0].remainingUses} of {publicCoupons[0].maxUses} redemptions remaining
                </p>
              </div>
              <button
                type="button"
                onClick={() => goToStorePage('memberships')}
                className="h-10 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Use Coupon
              </button>
            </div>
          )}

          {bonusOffers.enabled && bonusOffers.rules.length > 0 && (
            <div className="glass-panel rounded-3xl p-5 flex items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                  <Wallet className="w-4 h-4 shrink-0" />
                  <span>Top-Up Bonus Offer</span>
                </div>
                <p className="text-base font-bold text-slate-950 truncate tabular-nums">
                  Get +{bonusOffers.rules[0].bonusPercent}% extra on ₹{bonusOffers.rules[0].minAmount}+ deposits
                </p>
                <p className="text-xs text-slate-500">
                  Credited automatically into your INR balance
                </p>
              </div>
              <button
                type="button"
                onClick={() => goToStorePage('wallet')}
                className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
              >
                Add Funds
              </button>
            </div>
          )}
        </section>
      )}

      {/* Featured Super Subscription Banner */}
      {superSubStatus?.available && (
        <section className="glass-panel-dark text-white rounded-3xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-3 max-w-xl">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
              <Crown className="w-4 h-4" />
              <span className="tabular-nums">
                Limited Release · {superSubStatus.remainingSlots} of {superSubStatus.maxSlots} slots left
              </span>
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-white">
              Super Subscription — 3 Months
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Unlock every restricted bot command, receive 10× daily credits across the bot, and enjoy full VIP privileges for 90 days.
            </p>
            <div className="flex flex-wrap gap-x-5 gap-y-1.5 pt-1 text-xs text-slate-200">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                10× Daily Credits
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                All Features Unlocked
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                25%+ Pack Discount
              </span>
            </div>
          </div>

          <div className="rounded-2xl bg-white/10 border border-white/15 p-5 flex flex-col sm:flex-row lg:flex-col items-start sm:items-center lg:items-stretch justify-between gap-4 lg:min-w-[230px]">
            <div>
              <p className="text-xs text-slate-300">One-time 3-month pass</p>
              <p className="text-3xl font-bold text-white tabular-nums mt-0.5">
                ₹{superSubStatus.price || 999}
              </p>
            </div>

            {isSuperSubscriber ? (
              <div className="h-10 px-4 rounded-xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap">
                <CheckCircle2 className="w-4 h-4" />
                Active on Account
              </div>
            ) : (
              <button
                type="button"
                onClick={() =>
                  openCheckout({
                    id: 'super_subscription',
                    name: 'Super Subscription (3 Months · 10× Credits)',
                    price: Number(superSubStatus.price || 999),
                    kind: 'super_sub',
                  })
                }
                className="h-11 px-5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold inline-flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer transition-colors"
              >
                <span>Checkout Super Sub</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </section>
      )}

      {/* Multi-Page Section Directory */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-slate-950">Store Sections</h2>
          <p className="text-xs text-slate-500">
            Choose a dedicated workspace below to browse plans, top up credits, or manage wallet transfers.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Link
            to={buildStorePath('memberships')}
            className="glass-panel rounded-3xl p-6 flex items-start justify-between gap-4 transition-transform hover:-translate-y-0.5"
          >
            <div className="space-y-1.5">
              <div className="w-10 h-10 rounded-2xl bg-slate-900 text-white flex items-center justify-center">
                <Crown className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-950 pt-1">Memberships & Coupons</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Compare {tierCount} monthly VIP tier{tierCount === 1 ? '' : 's'} and view active public promo codes.
              </p>
            </div>
            <ArrowUpRight className="w-5 h-5 text-slate-400 shrink-0" />
          </Link>

          <Link
            to={buildStorePath('credits')}
            className="glass-panel rounded-3xl p-6 flex items-start justify-between gap-4 transition-transform hover:-translate-y-0.5"
          >
            <div className="space-y-1.5">
              <div className="w-10 h-10 rounded-2xl bg-indigo-600 text-white flex items-center justify-center">
                <Zap className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-950 pt-1">Command Credit Packs</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Purchase non-expiring extra credits across {commands.length} supported API commands.
              </p>
            </div>
            <ArrowUpRight className="w-5 h-5 text-slate-400 shrink-0" />
          </Link>

          <Link
            to={buildStorePath('wallet')}
            className="glass-panel rounded-3xl p-6 flex items-start justify-between gap-4 transition-transform hover:-translate-y-0.5"
          >
            <div className="space-y-1.5">
              <div className="w-10 h-10 rounded-2xl bg-emerald-600 text-white flex items-center justify-center">
                <Wallet className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-950 pt-1">Wallet, Gift Cards & Transfers</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Top up via QR, redeem gift card balance codes, or transfer funds to another bot user.
              </p>
            </div>
            <ArrowUpRight className="w-5 h-5 text-slate-400 shrink-0" />
          </Link>

          <Link
            to={buildStorePath('activity')}
            className="glass-panel rounded-3xl p-6 flex items-start justify-between gap-4 transition-transform hover:-translate-y-0.5"
          >
            <div className="space-y-1.5">
              <div className="w-10 h-10 rounded-2xl bg-slate-700 text-white flex items-center justify-center">
                <History className="w-5 h-5" />
              </div>
              <h3 className="text-base font-bold text-slate-950 pt-1">Orders & Wallet Ledger</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Review {sortedHistory.length} store order{sortedHistory.length === 1 ? '' : 's'} and complete INR wallet history.
              </p>
            </div>
            <ArrowUpRight className="w-5 h-5 text-slate-400 shrink-0" />
          </Link>
        </div>
      </section>
    </div>
  );
}
