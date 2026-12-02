import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import axios from 'axios';

export interface CheckoutItem {
  id: string;
  name: string;
  price: number;
  originalPrice?: number;
  discount?: number;
  creditsCount?: number;
  kind: 'super_sub' | 'subscription' | 'credits';
}

export interface PublicCoupon {
  _id: string;
  code: string;
  discountPercent: number;
  tierId: string;
  maxUses: number;
  usedCount: number;
  remainingUses: number;
}

export interface DepositBonusRule {
  id: string;
  minAmount: number;
  bonusPercent: number;
  label?: string;
}

export function getTelegramAuthHeaders(tgId: string) {
  const initData = (window as any).Telegram?.WebApp?.initData || '';
  return {
    ...(tgId ? { 'x-telegram-id': tgId } : {}),
    ...(initData ? { 'x-telegram-init-data': initData } : {}),
  };
}

interface StoreContextValue {
  userId: string;
  botRef: string;
  user: any;
  inrBalance: number;
  commands: any[];
  shopSettings: any;
  subscriptionTiers: any[];
  superSubStatus: any;
  publicCoupons: PublicCoupon[];
  bonusOffers: { enabled: boolean; rules: DepositBonusRule[] };
  loadingStore: boolean;
  refreshingUser: boolean;
  isSuperSubscriber: boolean;
  vipDiscountPercent: number;
  currentUserTierPrice: number;
  depositPrefillAmount: string;
  setDepositPrefillAmount: (amt: string) => void;
  fetchUser: () => Promise<void>;
  refreshCatalog: () => Promise<void>;
  buildStorePath: (subpath: string) => string;
  goToStorePage: (subpath: string) => void;
  checkoutItem: CheckoutItem | null;
  prefilledCouponCode: string;
  openCheckout: (item: CheckoutItem, prefillCoupon?: string) => void;
  closeCheckout: () => void;
  setCheckoutItem: React.Dispatch<React.SetStateAction<CheckoutItem | null>>;
}

const StoreContext = createContext<StoreContextValue | null>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();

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
  const [publicCoupons, setPublicCoupons] = useState<PublicCoupon[]>([]);
  const [bonusOffers, setBonusOffers] = useState<{ enabled: boolean; rules: DepositBonusRule[] }>({
    enabled: false,
    rules: [],
  });
  const [loadingStore, setLoadingStore] = useState(true);
  const [refreshingUser, setRefreshingUser] = useState(false);

  const [checkoutItem, setCheckoutItem] = useState<CheckoutItem | null>(null);
  const [prefilledCouponCode, setPrefilledCouponCode] = useState('');
  const [depositPrefillAmount, setDepositPrefillAmount] = useState('100');

  const botRef = searchParams.get('botRef') || '';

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
  }, [searchParams]);

  // Support legacy ?tab=wallet or ?tab=history redirects seamlessly into multi-page routes
  useEffect(() => {
    const tabParam = searchParams.get('tab');
    if (location.pathname === '/shop' && tabParam) {
      const cleanParams = new URLSearchParams(searchParams);
      cleanParams.delete('tab');
      const qs = cleanParams.toString();
      const suffix = qs ? `?${qs}` : '';
      if (tabParam === 'wallet') {
        navigate(`/shop/wallet${suffix}`, { replace: true });
      } else if (tabParam === 'history') {
        navigate(`/shop/activity${suffix}`, { replace: true });
      }
    }
  }, [location.pathname, searchParams, navigate]);

  const refreshCatalog = useCallback(async () => {
    setLoadingStore(true);
    try {
      const [cmdsRes, settingsRes, tiersRes, superRes, couponsRes, bonusRes] = await Promise.all([
        axios.get('/api/commands').catch(() => ({ data: [] })),
        axios.get('/api/shop/settings').catch(() => ({ data: null })),
        axios.get('/api/subscription-tiers').catch(() => ({ data: [] })),
        axios.get('/api/super-sub/status').catch(() => ({ data: null })),
        axios.get('/api/shop/public-coupons').catch(() => ({ data: [] })),
        axios.get('/api/wallet/bonus-offers').catch(() => ({ data: { enabled: false, rules: [] } })),
      ]);

      const purchasable = (cmdsRes.data || []).filter((c: any) => c.isCreditBased && c.isForSale);
      setCommands(purchasable);

      if (settingsRes.data) {
        setShopSettings({
          premiumMonthlyPrice: settingsRes.data.premiumMonthlyPrice ?? 80,
          premiumDailyBonus: settingsRes.data.premiumDailyBonus ?? 15,
          premiumDiscountPercent: settingsRes.data.premiumDiscountPercent ?? 10,
          premiumCommandBonuses: settingsRes.data.premiumCommandBonuses || [],
        });
      }
      if (Array.isArray(tiersRes.data)) setSubscriptionTiers(tiersRes.data);
      if (superRes.data) setSuperSubStatus(superRes.data);
      if (Array.isArray(couponsRes.data)) setPublicCoupons(couponsRes.data);
      if (bonusRes.data) {
        setBonusOffers({
          enabled: Boolean(bonusRes.data.enabled),
          rules: Array.isArray(bonusRes.data.rules) ? bonusRes.data.rules : [],
        });
      }
    } catch (err) {
      console.error('Failed loading store catalog:', err);
    } finally {
      setLoadingStore(false);
    }
  }, []);

  useEffect(() => {
    refreshCatalog();
  }, [refreshCatalog]);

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

  const buildStorePath = useCallback(
    (subpath: string) => {
      const params = new URLSearchParams();
      if (userId) params.set('userid', userId);
      if (botRef) params.set('botRef', botRef);
      const qs = params.toString();
      const normalized = subpath === '/' || subpath === '' ? '/shop' : `/shop/${subpath.replace(/^\//, '')}`;
      return qs ? `${normalized}?${qs}` : normalized;
    },
    [userId, botRef]
  );

  const goToStorePage = useCallback(
    (subpath: string) => {
      navigate(buildStorePath(subpath));
    },
    [navigate, buildStorePath]
  );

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

  const openCheckout = useCallback((item: CheckoutItem, prefillCoupon = '') => {
    setCheckoutItem(item);
    setPrefilledCouponCode(prefillCoupon);
  }, []);

  const closeCheckout = useCallback(() => {
    setCheckoutItem(null);
    setPrefilledCouponCode('');
  }, []);

  return (
    <StoreContext.Provider
      value={{
        userId,
        botRef,
        user,
        inrBalance,
        commands,
        shopSettings,
        subscriptionTiers,
        superSubStatus,
        publicCoupons,
        bonusOffers,
        loadingStore,
        refreshingUser,
        isSuperSubscriber,
        vipDiscountPercent,
        currentUserTierPrice,
        depositPrefillAmount,
        setDepositPrefillAmount,
        fetchUser,
        refreshCatalog,
        buildStorePath,
        goToStorePage,
        checkoutItem,
        prefilledCouponCode,
        openCheckout,
        closeCheckout,
        setCheckoutItem,
      }}
    >
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore must be used inside StoreProvider');
  return ctx;
}
