import React, { useCallback, useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import {
  Wallet,
  Gift,
  Percent,
  Search,
  Plus,
  Trash2,
  Copy,
  Check,
  RefreshCw,
  ArrowUpRight,
  ArrowDownLeft,
  SlidersHorizontal,
  AlertCircle,
  CheckCircle2,
  Send,
} from 'lucide-react';

interface BonusRule {
  id: string;
  minAmount: number;
  bonusPercent: number;
  label?: string;
  isActive?: boolean;
}

interface GiftCardItem {
  _id: string;
  code: string;
  amount: number;
  maxRedemptions: number;
  redeemedCount: number;
  redeemedBy: Array<{
    telegramId: string;
    username?: string;
    firstName?: string;
    redeemedAt: string;
  }>;
  note?: string;
  isActive: boolean;
  expiresAt?: string | null;
  createdAt: string;
}

interface DepositLedgerRow {
  entryId?: string;
  telegramId: string;
  firstName?: string;
  username?: string;
  inrBalance?: number;
  type: 'deposit' | 'gift_card' | 'admin_adjust' | 'transfer_in' | 'transfer_out';
  amount: number;
  baseAmount?: number;
  bonusAmount?: number;
  feeAmount?: number;
  balanceAfter?: number;
  description?: string;
  referenceId?: string;
  status?: string;
  date: string;
}

export function Deposits() {
  const [loading, setLoading] = useState(true);
  const [records, setRecords] = useState<DepositLedgerRow[]>([]);
  const [giftCards, setGiftCards] = useState<GiftCardItem[]>([]);
  const [stats, setStats] = useState<any>({
    totalTopupCount: 0,
    totalDepositedBaseInr: 0,
    totalBonusInr: 0,
    totalGiftCardInr: 0,
    totalTransferFeesInr: 0,
    totalUserWalletHoldings: 0,
    activeGiftCardsCount: 0,
  });

  // Bonus Configurator State
  const [bonusEnabled, setBonusEnabled] = useState(false);
  const [bonusRules, setBonusRules] = useState<BonusRule[]>([]);
  const [newMinAmount, setNewMinAmount] = useState('100');
  const [newBonusPercent, setNewBonusPercent] = useState('10');
  const [newBonusLabel, setNewBonusLabel] = useState('');
  const [savingBonus, setSavingBonus] = useState(false);

  // Gift Card Form State
  const [gcCode, setGcCode] = useState('');
  const [gcAmount, setGcAmount] = useState('100');
  const [gcMaxRedemptions, setGcMaxRedemptions] = useState('1');
  const [gcExpiresDays, setGcExpiresDays] = useState('');
  const [gcNote, setGcNote] = useState('');
  const [creatingGc, setCreatingGc] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Manual Balance Adjustment State
  const [adjTelegramId, setAdjTelegramId] = useState('');
  const [adjOperation, setAdjOperation] = useState<'add' | 'deduct'>('add');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjNote, setAdjNote] = useState('');
  const [adjLoading, setAdjLoading] = useState(false);

  // Filter / Search State
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [activePanelTab, setActivePanelTab] = useState<'ledger' | 'bonus' | 'giftcards' | 'adjust'>('ledger');

  // Feedback banner
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const showBanner = (type: 'success' | 'error', text: string) => {
    setBanner({ type, text });
    setTimeout(() => setBanner(null), 4000);
  };

  const fetchDepositsData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await axios.get('/api/admin/deposits');
      setRecords(res.data?.records || []);
      setGiftCards(res.data?.giftCards || []);
      setStats(res.data?.stats || {});
      const bonusCfg = res.data?.bonusConfig || { enabled: false, rules: [] };
      setBonusEnabled(Boolean(bonusCfg.enabled));
      setBonusRules(Array.isArray(bonusCfg.rules) ? bonusCfg.rules : []);
    } catch (err: any) {
      showBanner('error', err.response?.data?.error || 'Failed to load deposits data.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchDepositsData();
  }, [fetchDepositsData]);

  const handleSaveBonusConfig = async (nextEnabled: boolean, nextRules: BonusRule[]) => {
    setSavingBonus(true);
    try {
      const res = await axios.post('/api/admin/deposits/bonus-config', {
        enabled: nextEnabled,
        rules: nextRules,
      });
      if (res.data?.success) {
        setBonusEnabled(Boolean(res.data.bonusConfig?.enabled));
        setBonusRules(res.data.bonusConfig?.rules || []);
        showBanner('success', 'Deposit bonus offer settings updated.');
      }
    } catch (err: any) {
      showBanner('error', err.response?.data?.error || 'Failed to save bonus configuration.');
    } finally {
      setSavingBonus(false);
    }
  };

  const handleAddBonusRule = async (e: React.FormEvent) => {
    e.preventDefault();
    const minAmt = Number(newMinAmount);
    const pct = Number(newBonusPercent);
    if (!Number.isFinite(minAmt) || minAmt <= 0 || !Number.isFinite(pct) || pct <= 0) {
      showBanner('error', 'Enter a valid minimum topup amount and bonus percentage.');
      return;
    }
    const nextRules = [
      ...bonusRules,
      {
        id: `rule_${Date.now()}`,
        minAmount: minAmt,
        bonusPercent: pct,
        label: newBonusLabel.trim() || `${pct}% bonus on ₹${minAmt}+ topup`,
        isActive: true,
      },
    ];
    setNewBonusLabel('');
    await handleSaveBonusConfig(true, nextRules);
  };

  const handleRemoveBonusRule = async (id: string) => {
    const nextRules = bonusRules.filter((r) => r.id !== id);
    await handleSaveBonusConfig(bonusEnabled, nextRules);
  };

  const handleCreateGiftCard = async (e: React.FormEvent) => {
    e.preventDefault();
    const amt = Number(gcAmount);
    const maxRedeem = Number(gcMaxRedemptions || 1);
    if (!Number.isFinite(amt) || amt < 1) {
      showBanner('error', 'Gift card amount must be at least ₹1.');
      return;
    }
    setCreatingGc(true);
    try {
      const res = await axios.post('/api/admin/gift-cards', {
        code: gcCode.trim().toUpperCase() || undefined,
        amount: amt,
        maxRedemptions: maxRedeem,
        expiresInDays: gcExpiresDays ? Number(gcExpiresDays) : undefined,
        note: gcNote.trim(),
      });
      if (res.data?.success) {
        setGcCode('');
        setGcNote('');
        setGiftCards((prev) => [res.data.giftCard, ...prev]);
        showBanner('success', `Gift card ${res.data.giftCard.code} created for ₹${amt.toFixed(2)}.`);
      }
    } catch (err: any) {
      showBanner('error', err.response?.data?.error || 'Failed to create gift card.');
    } finally {
      setCreatingGc(false);
    }
  };

  const handleToggleGiftCard = async (id: string) => {
    try {
      const res = await axios.post('/api/admin/gift-cards/toggle', { id });
      if (res.data?.success) {
        setGiftCards((prev) => prev.map((c) => (c._id === id ? res.data.giftCard : c)));
      }
    } catch (err: any) {
      showBanner('error', err.response?.data?.error || 'Failed to update gift card.');
    }
  };

  const handleDeleteGiftCard = async (id: string) => {
    if (!window.confirm('Delete this gift card permanently?')) return;
    try {
      await axios.delete(`/api/admin/gift-cards/${id}`);
      setGiftCards((prev) => prev.filter((c) => c._id !== id));
      showBanner('success', 'Gift card deleted.');
    } catch (err: any) {
      showBanner('error', err.response?.data?.error || 'Failed to delete gift card.');
    }
  };

  const handleManualAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjTelegramId.trim() || !adjAmount) {
      showBanner('error', 'Enter a Telegram User ID and INR amount.');
      return;
    }
    setAdjLoading(true);
    try {
      const res = await axios.post('/api/admin/deposits/manual-adjust', {
        telegramId: adjTelegramId.trim(),
        operation: adjOperation,
        amount: Number(adjAmount),
        note: adjNote.trim(),
      });
      if (res.data?.success) {
        showBanner('success', res.data.message || 'Balance updated.');
        setAdjAmount('');
        setAdjNote('');
        fetchDepositsData();
      }
    } catch (err: any) {
      showBanner('error', err.response?.data?.error || 'Adjustment failed.');
    } finally {
      setAdjLoading(false);
    }
  };

  const copyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    setCopiedCode(code);
    setTimeout(() => setCopiedCode(null), 1600);
  };

  const filteredRecords = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return records.filter((r) => {
      const matchesType = typeFilter === 'all' || r.type === typeFilter;
      const matchesQuery =
        !q ||
        String(r.telegramId || '').toLowerCase().includes(q) ||
        String(r.username || '').toLowerCase().includes(q) ||
        String(r.firstName || '').toLowerCase().includes(q) ||
        String(r.referenceId || '').toLowerCase().includes(q) ||
        String(r.description || '').toLowerCase().includes(q);
      return matchesType && matchesQuery;
    });
  }, [records, searchQuery, typeFilter]);

  const typeLabel = (t: DepositLedgerRow['type']) => {
    switch (t) {
      case 'deposit':
        return 'UPI Top-Up';
      case 'gift_card':
        return 'Gift Card';
      case 'transfer_in':
        return 'Transfer In';
      case 'transfer_out':
        return 'Transfer Out';
      case 'admin_adjust':
        return 'Admin Adjust';
      default:
        return t;
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Deposits, Bonus Offers & Gift Cards</h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Track user top-ups, configure deposit bonus percentages, and issue redeemable gift cards.
          </p>
        </div>
        <button
          type="button"
          onClick={fetchDepositsData}
          disabled={loading}
          className="h-9 px-3.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-50 text-xs font-medium text-gray-700 inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh Data</span>
        </button>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-lg border text-xs font-medium flex items-center gap-2 ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-700'
          }`}
        >
          {banner.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{banner.text}</span>
        </div>
      )}

      {/* KPI Grid */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-gray-200 rounded-xl p-4">
          <p className="text-xs text-gray-500 font-medium">UPI Top-Ups</p>
          <p className="text-2xl font-bold text-gray-900 tabular-nums mt-1">
            ₹{Number(stats.totalDepositedBaseInr || 0).toFixed(2)}
          </p>
          <p className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
            {stats.totalTopupCount || 0} transactions
          </p>
        </div>
        <div className="bg-white border border-gray-200 rounded-xl p-4">
          <p className="text-xs text-gray-500 font-medium">Bonus Credited</p>
          <p className="text-2xl font-bold text-emerald-600 tabular-nums mt-1">
            ₹{Number(stats.totalBonusInr || 0).toFixed(2)}
          </p>
          <p className="text-[11px] text-gray-400 mt-0.5">
            {bonusEnabled ? `${bonusRules.length} active rule(s)` : 'Offers paused'}
          </p>
        </div>
        <div className="bg-white border border-gray-200 rounded-xl p-4">
          <p className="text-xs text-gray-500 font-medium">Gift Cards Redeemed</p>
          <p className="text-2xl font-bold text-indigo-600 tabular-nums mt-1">
            ₹{Number(stats.totalGiftCardInr || 0).toFixed(2)}
          </p>
          <p className="text-[11px] text-gray-400 mt-0.5 tabular-nums">
            {stats.activeGiftCardsCount || 0} active codes
          </p>
        </div>
        <div className="bg-white border border-gray-200 rounded-xl p-4">
          <p className="text-xs text-gray-500 font-medium">Transfer Fees (20%)</p>
          <p className="text-2xl font-bold text-amber-600 tabular-nums mt-1">
            ₹{Number(stats.totalTransferFeesInr || 0).toFixed(2)}
          </p>
          <p className="text-[11px] text-gray-400 mt-0.5">Collected from P2P transfers</p>
        </div>
        <div className="bg-white border border-gray-200 rounded-xl p-4 col-span-2 lg:col-span-1">
          <p className="text-xs text-gray-500 font-medium">Total User Balances</p>
          <p className="text-2xl font-bold text-gray-900 tabular-nums mt-1">
            ₹{Number(stats.totalUserWalletHoldings || 0).toFixed(2)}
          </p>
          <p className="text-[11px] text-gray-400 mt-0.5">Held across wallets</p>
        </div>
      </div>

      {/* Section Switcher */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-white border border-gray-200 rounded-xl w-fit">
        {[
          { id: 'ledger', label: 'Top-Up Tracker', icon: Wallet },
          { id: 'bonus', label: 'Bonus Offers', icon: Percent },
          { id: 'giftcards', label: 'Gift Cards', icon: Gift },
          { id: 'adjust', label: 'Manual Balance Adjust', icon: SlidersHorizontal },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = activePanelTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActivePanelTab(tab.id as any)}
              className={`h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                active
                  ? 'bg-gray-900 text-white'
                  : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: TOP-UP TRACKER LEDGER */}
      {activePanelTab === 'ledger' && (
        <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-gray-900">Wallet Deposits & Movements</h3>
              <p className="text-xs text-gray-500">Latest 500 wallet credits, gift cards, and transfers</p>
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <select
                value={typeFilter}
                onChange={(e) => setTypeFilter(e.target.value)}
                className="h-9 px-3 rounded-lg border border-gray-200 text-xs font-medium text-gray-700 bg-white"
              >
                <option value="all">All Types</option>
                <option value="deposit">UPI Top-Ups</option>
                <option value="gift_card">Gift Cards</option>
                <option value="transfer_out">Transfers Out</option>
                <option value="transfer_in">Transfers In</option>
                <option value="admin_adjust">Admin Adjustments</option>
              </select>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search user ID, @user, UTR..."
                  className="h-9 pl-8 pr-3 rounded-lg border border-gray-200 text-xs text-gray-800 w-full sm:w-64 focus:outline-none focus:ring-2 focus:ring-gray-900/10"
                />
              </div>
            </div>
          </div>

          {loading ? (
            <div className="p-10 text-center text-xs text-gray-400">Loading deposit records...</div>
          ) : filteredRecords.length === 0 ? (
            <div className="p-10 text-center text-xs text-gray-400">
              No wallet deposit or transfer records match the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-gray-200 bg-gray-50 text-[11px] font-semibold text-gray-500 uppercase tracking-wider">
                    <th className="py-2.5 px-4">User</th>
                    <th className="py-2.5 px-4">Type</th>
                    <th className="py-2.5 px-4">Description / Reference</th>
                    <th className="py-2.5 px-4 text-right">Amount</th>
                    <th className="py-2.5 px-4 text-right">Bonus / Fee</th>
                    <th className="py-2.5 px-4 text-right">Balance After</th>
                    <th className="py-2.5 px-4 text-right">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 text-xs">
                  {filteredRecords.map((row, idx) => {
                    const isOut = row.type === 'transfer_out' || Number(row.amount) < 0;
                    return (
                      <tr key={row.entryId || idx} className="hover:bg-gray-50/70">
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <div className="font-semibold text-gray-900">
                            {row.firstName || 'Telegram User'}
                          </div>
                          <div className="text-[11px] text-gray-500 font-mono">
                            {row.telegramId}
                            {row.username ? ` · @${row.username}` : ''}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 font-medium text-gray-700">
                            {isOut ? (
                              <ArrowUpRight className="w-3.5 h-3.5 text-rose-600" />
                            ) : (
                              <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600" />
                            )}
                            {typeLabel(row.type)}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 max-w-xs">
                          <div className="text-gray-800 truncate" title={row.description}>
                            {row.description || '—'}
                          </div>
                          {row.referenceId && (
                            <div className="text-[11px] font-mono text-gray-400 truncate">
                              {row.referenceId}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap font-mono font-semibold tabular-nums">
                          <span className={isOut ? 'text-rose-600' : 'text-emerald-700'}>
                            {isOut && Number(row.amount) > 0 ? '-' : !isOut && Number(row.amount) > 0 ? '+' : ''}
                            ₹{Math.abs(Number(row.amount || 0)).toFixed(2)}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap font-mono tabular-nums text-[11px]">
                          {Number(row.bonusAmount) > 0 ? (
                            <span className="text-emerald-600 font-semibold">
                              +₹{Number(row.bonusAmount).toFixed(2)} bonus
                            </span>
                          ) : Number(row.feeAmount) > 0 ? (
                            <span className="text-amber-600 font-semibold">
                              ₹{Number(row.feeAmount).toFixed(2)} fee
                            </span>
                          ) : (
                            <span className="text-gray-400">—</span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap font-mono tabular-nums text-gray-700">
                          {row.balanceAfter !== undefined ? `₹${Number(row.balanceAfter).toFixed(2)}` : '—'}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap text-[11px] text-gray-500 tabular-nums">
                          {row.date
                            ? new Date(row.date).toLocaleString('en-IN', {
                                day: '2-digit',
                                month: 'short',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* TAB 2: BONUS OFFERS */}
      {activePanelTab === 'bonus' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleAddBonusRule}
            className="lg:col-span-5 bg-white border border-gray-200 rounded-xl p-5 space-y-4 h-fit"
          >
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">Top-Up Bonus Offer Rules</h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Automatically credit extra bonus % when users top up above a threshold.
                </p>
              </div>
              <button
                type="button"
                disabled={savingBonus}
                onClick={() => handleSaveBonusConfig(!bonusEnabled, bonusRules)}
                className={`h-8 px-3 rounded-lg text-xs font-semibold border cursor-pointer transition-colors ${
                  bonusEnabled
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : 'bg-gray-100 text-gray-600 border-gray-200'
                }`}
              >
                {bonusEnabled ? 'Enabled' : 'Paused'}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Minimum Top-Up (₹)
                </label>
                <input
                  type="number"
                  min={1}
                  value={newMinAmount}
                  onChange={(e) => setNewMinAmount(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-gray-200 text-sm font-mono tabular-nums"
                  placeholder="100"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Bonus Percent (%)
                </label>
                <input
                  type="number"
                  min={0.5}
                  max={200}
                  step="0.5"
                  value={newBonusPercent}
                  onChange={(e) => setNewBonusPercent(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-gray-200 text-sm font-mono tabular-nums"
                  placeholder="10"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Offer Label (Optional)
              </label>
              <input
                type="text"
                value={newBonusLabel}
                onChange={(e) => setNewBonusLabel(e.target.value)}
                className="w-full h-10 px-3 rounded-lg border border-gray-200 text-xs"
                placeholder="e.g. 10% Extra Bonus on ₹100+ Top-Up"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={savingBonus}
                className="flex-1 h-10 rounded-lg bg-gray-900 hover:bg-gray-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{savingBonus ? 'Saving...' : 'Add Bonus Rule'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewMinAmount('100');
                  setNewBonusPercent('10');
                  setNewBonusLabel('10% Extra Bonus on ₹100+ Top-Up');
                }}
                className="h-10 px-3 rounded-lg border border-gray-200 hover:bg-gray-50 text-xs font-medium text-gray-700 cursor-pointer whitespace-nowrap"
              >
                Preset 10% / ₹100
              </button>
            </div>
          </form>

          <div className="lg:col-span-7 bg-white border border-gray-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-sm font-semibold text-gray-900">
                Configured Tiers ({bonusRules.length})
              </h3>
              <span className="text-xs text-gray-500">
                Highest matching rule applies automatically
              </span>
            </div>

            {bonusRules.length === 0 ? (
              <div className="py-10 text-center text-xs text-gray-400">
                No top-up bonus rules configured yet. Add one on the left (e.g. 10% above ₹100).
              </div>
            ) : (
              <div className="divide-y divide-gray-100">
                {bonusRules
                  .slice()
                  .sort((a, b) => a.minAmount - b.minAmount)
                  .map((rule) => (
                    <div
                      key={rule.id}
                      className="py-3 flex items-center justify-between gap-4"
                    >
                      <div>
                        <p className="text-sm font-semibold text-gray-900 tabular-nums">
                          +{rule.bonusPercent}% Bonus on ₹{rule.minAmount}+ Top-Up
                        </p>
                        {rule.label && (
                          <p className="text-xs text-gray-500 mt-0.5">{rule.label}</p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveBonusRule(rule.id)}
                        className="p-2 rounded-lg text-gray-400 hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        title="Remove rule"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: GIFT CARDS */}
      {activePanelTab === 'giftcards' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <form
            onSubmit={handleCreateGiftCard}
            className="lg:col-span-4 bg-white border border-gray-200 rounded-xl p-5 space-y-4 h-fit"
          >
            <div className="border-b border-gray-100 pb-3">
              <h3 className="text-sm font-semibold text-gray-900">Create Gift Card</h3>
              <p className="text-xs text-gray-500 mt-0.5">
                Users redeem codes in Wallet to credit instant INR balance.
              </p>
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Gift Card Code (leave blank to auto-generate)
              </label>
              <input
                type="text"
                value={gcCode}
                onChange={(e) => setGcCode(e.target.value.toUpperCase())}
                placeholder="e.g. ENX-GIFT-500"
                className="w-full h-10 px-3 rounded-lg border border-gray-200 text-xs font-mono font-semibold uppercase"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Wallet Value (₹ INR)
                </label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={gcAmount}
                  onChange={(e) => setGcAmount(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-gray-200 text-sm font-mono tabular-nums"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Max Redemptions
                </label>
                <input
                  type="number"
                  min={1}
                  value={gcMaxRedemptions}
                  onChange={(e) => setGcMaxRedemptions(e.target.value)}
                  className="w-full h-10 px-3 rounded-lg border border-gray-200 text-sm font-mono tabular-nums"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Expires In Days (Optional)
                </label>
                <input
                  type="number"
                  min={1}
                  value={gcExpiresDays}
                  onChange={(e) => setGcExpiresDays(e.target.value)}
                  placeholder="Never"
                  className="w-full h-10 px-3 rounded-lg border border-gray-200 text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Note (Optional)
                </label>
                <input
                  type="text"
                  value={gcNote}
                  onChange={(e) => setGcNote(e.target.value)}
                  placeholder="Giveaway / Support"
                  className="w-full h-10 px-3 rounded-lg border border-gray-200 text-xs"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={creatingGc}
              className="w-full h-10 rounded-lg bg-gray-900 hover:bg-gray-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Gift className="w-3.5 h-3.5" />
              <span>{creatingGc ? 'Creating...' : 'Generate Gift Card'}</span>
            </button>
          </form>

          <div className="lg:col-span-8 bg-white border border-gray-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h3 className="text-sm font-semibold text-gray-900">
                Issued Gift Cards ({giftCards.length})
              </h3>
            </div>

            {giftCards.length === 0 ? (
              <div className="py-12 text-center text-xs text-gray-400">
                No gift cards issued yet. Create one using the form on the left.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {giftCards.map((card) => {
                  const exhausted = card.redeemedCount >= card.maxRedemptions;
                  return (
                    <div
                      key={card._id}
                      className={`border rounded-xl p-4 space-y-3 ${
                        card.isActive && !exhausted
                          ? 'bg-white border-gray-200'
                          : 'bg-gray-50 border-gray-200 opacity-75'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <code className="font-mono font-bold text-xs text-gray-900 bg-gray-100 px-2 py-1 rounded border border-gray-200 truncate">
                            {card.code}
                          </code>
                          <button
                            type="button"
                            onClick={() => copyCode(card.code)}
                            className="p-1.5 rounded border border-gray-200 hover:bg-gray-100 text-gray-600 cursor-pointer"
                            title="Copy code"
                          >
                            {copiedCode === card.code ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleToggleGiftCard(card._id)}
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded border cursor-pointer ${
                              card.isActive
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : 'bg-gray-100 text-gray-500 border-gray-200'
                            }`}
                          >
                            {card.isActive ? 'Active' : 'Disabled'}
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteGiftCard(card._id)}
                            className="p-1 text-gray-400 hover:text-rose-600 cursor-pointer"
                            title="Delete gift card"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="flex items-baseline justify-between text-xs">
                        <span className="text-lg font-bold text-gray-900 tabular-nums">
                          ₹{Number(card.amount).toFixed(2)}
                        </span>
                        <span className="font-mono text-gray-500 tabular-nums">
                          {card.redeemedCount} / {card.maxRedemptions} used
                        </span>
                      </div>

                      {(card.note || card.expiresAt) && (
                        <div className="text-[11px] text-gray-500 flex flex-wrap gap-x-2">
                          {card.note && <span>{card.note}</span>}
                          {card.expiresAt && (
                            <span>
                              · Exp {new Date(card.expiresAt).toLocaleDateString('en-IN')}
                            </span>
                          )}
                        </div>
                      )}

                      {Array.isArray(card.redeemedBy) && card.redeemedBy.length > 0 && (
                        <div className="pt-2 border-t border-gray-100 text-[11px] text-gray-500 space-y-0.5 max-h-20 overflow-y-auto">
                          {card.redeemedBy.map((r, i) => (
                            <div key={i} className="flex justify-between font-mono">
                              <span className="truncate">
                                {r.firstName || r.telegramId} ({r.telegramId})
                              </span>
                              <span>{new Date(r.redeemedAt).toLocaleDateString('en-IN')}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: MANUAL BALANCE ADJUSTMENT */}
      {activePanelTab === 'adjust' && (
        <form
          onSubmit={handleManualAdjust}
          className="max-w-lg bg-white border border-gray-200 rounded-xl p-6 space-y-4"
        >
          <div className="border-b border-gray-100 pb-3">
            <h3 className="text-sm font-semibold text-gray-900">Manual User Balance Adjustment</h3>
            <p className="text-xs text-gray-500 mt-0.5">
              Credit or deduct INR balance directly on any user account.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setAdjOperation('add')}
              className={`h-10 rounded-lg text-xs font-semibold border cursor-pointer ${
                adjOperation === 'add'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-white text-gray-700 border-gray-200'
              }`}
            >
              Add Balance (+)
            </button>
            <button
              type="button"
              onClick={() => setAdjOperation('deduct')}
              className={`h-10 rounded-lg text-xs font-semibold border cursor-pointer ${
                adjOperation === 'deduct'
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-white text-gray-700 border-gray-200'
              }`}
            >
              Deduct Balance (-)
            </button>
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              User Telegram ID
            </label>
            <input
              type="text"
              value={adjTelegramId}
              onChange={(e) => setAdjTelegramId(e.target.value)}
              placeholder="e.g. 714902844"
              className="w-full h-10 px-3 rounded-lg border border-gray-200 text-xs font-mono"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Amount (₹ INR)
            </label>
            <input
              type="number"
              min={1}
              step="0.01"
              value={adjAmount}
              onChange={(e) => setAdjAmount(e.target.value)}
              placeholder="100"
              className="w-full h-10 px-3 rounded-lg border border-gray-200 text-sm font-mono tabular-nums"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Reason / Note (Optional)
            </label>
            <input
              type="text"
              value={adjNote}
              onChange={(e) => setAdjNote(e.target.value)}
              placeholder="Manual UPI settlement / Refund"
              className="w-full h-10 px-3 rounded-lg border border-gray-200 text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={adjLoading}
            className="w-full h-10 rounded-lg bg-gray-900 hover:bg-gray-800 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>
              {adjLoading
                ? 'Processing...'
                : adjOperation === 'add'
                ? 'Credit INR Balance'
                : 'Deduct INR Balance'}
            </span>
          </button>
        </form>
      )}
    </div>
  );
}
