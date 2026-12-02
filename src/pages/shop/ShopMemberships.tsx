import React, { useState } from 'react';
import {
  Crown,
  CheckCircle2,
  Zap,
  Lock,
  Ticket,
  Copy,
  Check,
  ArrowUpRight,
} from 'lucide-react';
import { useStore } from '../../context/StoreContext';

export function ShopMemberships() {
  const {
    user,
    shopSettings,
    subscriptionTiers,
    superSubStatus,
    publicCoupons,
    loadingStore,
    isSuperSubscriber,
    currentUserTierPrice,
    openCheckout,
  } = useStore();

  const [copiedCoupon, setCopiedCoupon] = useState<string | null>(null);

  const tiersList =
    subscriptionTiers.length > 0
      ? subscriptionTiers
      : [
          {
            id: 'premium',
            name: 'VIP Monthly Pass',
            price: shopSettings.premiumMonthlyPrice || 80,
            discountPercent: shopSettings.premiumDiscountPercent || 15,
            commands: [],
          },
        ];

  const resolveTierLabel = (tierId: string) => {
    if (tierId === 'all') return 'All Subscription Tiers';
    if (tierId === 'premium') return 'VIP Monthly Pass';
    return subscriptionTiers.find((t: any) => t.id === tierId)?.name || tierId;
  };

  const handleCopyCoupon = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCoupon(code);
    setTimeout(() => setCopiedCoupon(null), 1600);
  };

  return (
    <div className="space-y-8">
      <header className="space-y-1">
        <h1 className="text-2xl font-bold tracking-tight text-slate-950">Membership Plans</h1>
        <p className="text-xs sm:text-sm text-slate-600">
          Unlock private chat API lookups, extra monthly credits, and automatic credit pack discounts.
        </p>
      </header>

      {/* Public Discount Coupons Showcase (auto-hidden once limit expires) */}
      {publicCoupons.length > 0 && (
        <section className="glass-panel rounded-3xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Ticket className="w-4 h-4 text-amber-600" />
              <h2 className="text-sm font-bold text-slate-950">Active Public Promo Codes</h2>
            </div>
            <span className="text-xs text-slate-500">
              Tap Apply to use directly at checkout before redemptions run out
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {publicCoupons.map((coupon) => {
              const targetTier =
                coupon.tierId === 'all'
                  ? tiersList[0]
                  : tiersList.find((t: any) => t.id === coupon.tierId) || tiersList[0];

              const canQuickApply =
                targetTier &&
                !(user?.isPremium && user?.premiumTier === targetTier.id) &&
                !isSuperSubscriber;

              return (
                <div
                  key={coupon._id}
                  className="glass-panel-subtle rounded-2xl p-4 flex flex-col justify-between gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <code className="font-mono font-bold text-sm text-slate-950">
                          {coupon.code}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopyCoupon(coupon.code)}
                          aria-label={`Copy ${coupon.code}`}
                          className="w-7 h-7 rounded-lg bg-white/80 hover:bg-white border border-slate-200/80 flex items-center justify-center text-slate-600 cursor-pointer"
                        >
                          {copiedCoupon === coupon.code ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                      <p className="text-xs text-slate-500 mt-1">
                        {resolveTierLabel(coupon.tierId)} ·{' '}
                        <span className="tabular-nums font-medium text-slate-700">
                          {coupon.remainingUses}/{coupon.maxUses} left
                        </span>
                      </p>
                    </div>
                    <span className="text-sm font-bold text-amber-700 tabular-nums shrink-0">
                      {coupon.discountPercent}% OFF
                    </span>
                  </div>

                  {canQuickApply && (
                    <button
                      type="button"
                      onClick={() =>
                        openCheckout(
                          {
                            id: targetTier.id,
                            name: `${targetTier.name} (30 Days)`,
                            price: Number(targetTier.price),
                            originalPrice: Number(targetTier.price),
                            kind: 'subscription',
                          },
                          coupon.code
                        )
                      }
                      className="h-9 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <span>Apply on {targetTier.name}</span>
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Limited-Time Super Subscription */}
      {superSubStatus?.available && (
        <section className="glass-panel-dark text-white rounded-3xl p-6 sm:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="space-y-2.5 max-w-xl">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-300">
              <Crown className="w-4 h-4" />
              <span className="tabular-nums">
                Limited Offer · {superSubStatus.remainingSlots} of {superSubStatus.maxSlots} slots left
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-white">
              Super Subscription — 3 Months (10× Daily Credits)
            </h2>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Every bot feature unlocked, 10× normal daily credits on all commands, and 25%+ off credit packs for 90 days.
            </p>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <div className="text-right tabular-nums">
              <p className="text-[11px] text-slate-400">3-Month Pass</p>
              <p className="text-2xl font-bold text-white">₹{superSubStatus.price || 999}</p>
            </div>
            {isSuperSubscriber ? (
              <div className="h-11 px-4 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-xs font-semibold flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>Active</span>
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
                className="h-11 px-5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
              >
                <span>Buy Super Sub</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </section>
      )}

      {/* Subscription Tiers Grid */}
      {loadingStore ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-64 rounded-3xl glass-panel animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {tiersList.map((tier: any) => {
            const isOwned = user?.isPremium && user?.premiumTier === tier.id;
            const isLowerThanOwned =
              isSuperSubscriber ||
              (user?.isPremium && currentUserTierPrice > 0 && Number(tier.price) <= currentUserTierPrice);
            const disabled = isOwned || isLowerThanOwned;

            return (
              <div
                key={tier.id}
                className="glass-panel rounded-3xl p-6 flex flex-col justify-between gap-5 transition-transform hover:-translate-y-0.5"
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-medium text-slate-500">Monthly Plan</p>
                      <h3 className="text-lg font-bold text-slate-950 mt-0.5">{tier.name}</h3>
                    </div>
                    {isOwned && (
                      <span className="text-xs font-semibold text-emerald-700">Active</span>
                    )}
                  </div>

                  <div className="flex items-baseline gap-1.5">
                    <span className="text-3xl font-bold text-slate-950 tabular-nums">
                      ₹{tier.price}
                    </span>
                    <span className="text-xs text-slate-500">/ 30 days</span>
                  </div>

                  <ul className="space-y-2.5 text-xs text-slate-700 border-t border-slate-200/70 pt-4">
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>Private chat API commands unlocked</span>
                    </li>
                    <li className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="tabular-nums">
                        {tier.discountPercent || 0}% off all command credit packs
                      </span>
                    </li>
                    {Array.isArray(tier.commands) &&
                      tier.commands
                        .filter((c: any) => Number(c.bonusCommonCredits) > 0)
                        .slice(0, 4)
                        .map((c: any, idx: number) => (
                          <li key={idx} className="flex items-center gap-2">
                            <Zap className="w-4 h-4 text-amber-500 shrink-0" />
                            <span>
                              +{c.bonusCommonCredits} bonus credits for{' '}
                              <code className="font-mono font-semibold text-slate-950">
                                {c.command}
                              </code>
                            </span>
                          </li>
                        ))}
                  </ul>
                </div>

                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    openCheckout({
                      id: tier.id,
                      name: `${tier.name} (30 Days)`,
                      price: Number(tier.price),
                      originalPrice: Number(tier.price),
                      kind: 'subscription',
                    })
                  }
                  className={`w-full h-11 rounded-2xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors ${
                    disabled
                      ? 'bg-slate-200/70 text-slate-400 cursor-not-allowed'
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
    </div>
  );
}
