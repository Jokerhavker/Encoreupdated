import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import axios from 'axios';
import {
  Wallet,
  Gift,
  Send,
  Heart,
  ExternalLink,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowDownLeft,
  ArrowUpRight,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { getTelegramAuthHeaders, useStore } from '../../context/StoreContext';
import { buildUpiPayUrl, useLocalQrDataUrl } from '../../utils/upiQr';

export function ShopWallet() {
  const {
    userId,
    user,
    inrBalance,
    superSubStatus,
    bonusOffers,
    depositPrefillAmount,
    fetchUser,
    buildStorePath,
  } = useStore();

  const [walletAction, setWalletAction] = useState<'topup' | 'giftcard' | 'transfer'>('topup');

  // Top-up state
  const [depositAmount, setDepositAmount] = useState<string>(depositPrefillAmount || '100');
  const [depositUtr, setDepositUtr] = useState('');
  const [depositLoading, setDepositLoading] = useState(false);
  const [depositError, setDepositError] = useState<string | null>(null);
  const [depositSuccess, setDepositSuccess] = useState<string | null>(null);

  // Gift card state
  const [giftCode, setGiftCode] = useState('');
  const [giftLoading, setGiftLoading] = useState(false);
  const [giftError, setGiftError] = useState<string | null>(null);
  const [giftSuccess, setGiftSuccess] = useState<string | null>(null);

  // Transfer state (20% fee)
  const [recipientInput, setRecipientInput] = useState('');
  const [verifiedRecipient, setVerifiedRecipient] = useState<{
    telegramId: string;
    firstName: string;
    username?: string;
  } | null>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [transferAmount, setTransferAmount] = useState('100');
  const [transferLoading, setTransferLoading] = useState(false);
  const [transferError, setTransferError] = useState<string | null>(null);
  const [transferSuccess, setTransferSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (depositPrefillAmount) {
      setDepositAmount(depositPrefillAmount);
    }
  }, [depositPrefillAmount]);

  const parsedDepositAmount = Math.max(1, Number(depositAmount) || 0);
  const depositUpiHandle = superSubStatus?.upiId || 'send2ayush@fam';
  const depositUpiUrl = buildUpiPayUrl({
    upiId: depositUpiHandle,
    payeeName: 'Encore XOSINT',
    amount: parsedDepositAmount,
  });
  const depositQrUrl = useLocalQrDataUrl(depositUpiUrl);

  // Live deposit bonus preview
  const matchedDepositBonus = useMemo(() => {
    if (!bonusOffers.enabled || !Array.isArray(bonusOffers.rules)) return null;
    const valid = bonusOffers.rules
      .filter((r) => parsedDepositAmount >= Number(r.minAmount))
      .sort((a, b) => Number(b.bonusPercent) - Number(a.bonusPercent));
    if (valid.length === 0) return null;
    const best = valid[0];
    const bonusAmt = Math.round(((parsedDepositAmount * Number(best.bonusPercent)) / 100) * 100) / 100;
    return {
      percent: Number(best.bonusPercent),
      bonusAmt,
      totalCredited: Math.round((parsedDepositAmount + bonusAmt) * 100) / 100,
    };
  }, [bonusOffers, parsedDepositAmount]);

  // Transfer 20% fee calculation
  const parsedTransferAmount = Math.max(0, Number(transferAmount) || 0);
  const transferFeeAmount = Math.round(parsedTransferAmount * 0.2 * 100) / 100;
  const transferNetReceived = Math.max(
    0,
    Math.round((parsedTransferAmount - transferFeeAmount) * 100) / 100
  );

  const handleWalletDeposit = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericAmt = Number(depositAmount);
    if (!Number.isFinite(numericAmt) || numericAmt <= 0) {
      setDepositError('Enter a valid amount in INR.');
      return;
    }
    if (!depositUtr.trim()) {
      setDepositError('Please enter your 12-digit UTR or FamPay Transaction ID.');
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
          paymentId: depositUtr.trim(),
        },
        { headers: getTelegramAuthHeaders(userId) }
      );
      if (res.data?.success) {
        setDepositSuccess(res.data.message || `₹${numericAmt.toFixed(2)} credited to your wallet!`);
        setDepositUtr('');
        fetchUser();
      }
    } catch (err: any) {
      setDepositError(
        err.response?.data?.error ||
          'Deposit verification failed. Please double-check your 12-digit UTR or FamPay Transaction ID.'
      );
    } finally {
      setDepositLoading(false);
    }
  };

  const handleRedeemGiftCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!giftCode.trim()) {
      setGiftError('Enter a valid gift card code.');
      return;
    }
    setGiftLoading(true);
    setGiftError(null);
    setGiftSuccess(null);

    try {
      const res = await axios.post(
        '/api/wallet/redeem-gift-card',
        {
          telegramId: userId,
          code: giftCode.trim().toUpperCase(),
        },
        { headers: getTelegramAuthHeaders(userId) }
      );
      if (res.data?.success) {
        setGiftSuccess(res.data.message || 'Gift card redeemed successfully!');
        setGiftCode('');
        fetchUser();
      }
    } catch (err: any) {
      setGiftError(err.response?.data?.error || 'Could not redeem gift card.');
    } finally {
      setGiftLoading(false);
    }
  };

  const handleLookupRecipient = async () => {
    const target = recipientInput.trim();
    if (!target) {
      setLookupError('Enter a Telegram User ID or @username.');
      setVerifiedRecipient(null);
      return;
    }
    setLookupLoading(true);
    setLookupError(null);
    try {
      const res = await axios.get(
        `/api/wallet/recipient-lookup?target=${encodeURIComponent(target)}`,
        { headers: getTelegramAuthHeaders(userId) }
      );
      if (res.data?.found) {
        setVerifiedRecipient(res.data.recipient);
      }
    } catch (err: any) {
      setVerifiedRecipient(null);
      setLookupError(err.response?.data?.error || 'Recipient not found.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleTransferBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!recipientInput.trim()) {
      setTransferError('Enter a recipient Telegram ID or @username.');
      return;
    }
    if (!Number.isFinite(parsedTransferAmount) || parsedTransferAmount < 1) {
      setTransferError('Minimum transfer amount is ₹1.');
      return;
    }
    if (parsedTransferAmount > inrBalance) {
      setTransferError(`Insufficient wallet balance. Available: ₹${inrBalance.toFixed(2)}`);
      return;
    }

    setTransferLoading(true);
    setTransferError(null);
    setTransferSuccess(null);

    try {
      const res = await axios.post(
        '/api/wallet/transfer',
        {
          telegramId: userId,
          recipient: recipientInput.trim(),
          amount: parsedTransferAmount,
        },
        { headers: getTelegramAuthHeaders(userId) }
      );
      if (res.data?.success) {
        setTransferSuccess(res.data.message || 'Transfer completed!');
        setRecipientInput('');
        setVerifiedRecipient(null);
        setTransferAmount('100');
        fetchUser();
      }
    } catch (err: any) {
      setTransferError(err.response?.data?.error || 'Transfer failed.');
    } finally {
      setTransferLoading(false);
    }
  };

  const recentLedger = useMemo(() => {
    const list = Array.isArray(user?.walletHistory) ? user.walletHistory : [];
    return [...list]
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 8);
  }, [user]);

  return (
    <div className="space-y-6">
      {/* Dark Frosted Wallet Balance Card */}
      <section className="glass-panel-dark text-white rounded-3xl p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-300">Available INR Balance</p>
          <p className="text-4xl font-bold text-white tabular-nums mt-1">
            ₹{inrBalance.toFixed(2)}
          </p>
          <p className="text-xs text-slate-300 mt-2">
            Use balance for instant store orders, gift card redemptions, transfers, and donations.
          </p>
        </div>

        <Link
          to={`/donate?userid=${userId}`}
          className="h-10 px-4 rounded-2xl bg-white/15 hover:bg-white/25 border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap self-start sm:self-center transition-colors"
        >
          <Heart className="w-4 h-4 text-rose-400" />
          <span>Donate with Balance</span>
        </Link>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Main Interactive Wallet Workspace */}
        <div className="lg:col-span-7 space-y-4">
          {/* Segmented Switcher */}
          <div className="glass-panel rounded-2xl p-1.5 grid grid-cols-3 gap-1">
            {[
              { id: 'topup', label: 'Top Up', icon: Wallet },
              { id: 'giftcard', label: 'Gift Card', icon: Gift },
              { id: 'transfer', label: 'Transfer', icon: Send },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = walletAction === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setWalletAction(tab.id as any)}
                  className={`h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                    active
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-white/60 hover:text-slate-950'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* 1. TOP UP VIA UPI QR */}
          {walletAction === 'topup' && (
            <form onSubmit={handleWalletDeposit} className="glass-panel rounded-3xl p-6 space-y-5">
              <div>
                <h2 className="text-lg font-bold text-slate-950">Top Up INR Balance</h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Scan the QR code to pay exact amount, then enter your 12-digit UTR or FamPay Transaction ID.
                </p>
              </div>

              {bonusOffers.enabled && bonusOffers.rules.length > 0 && (
                <div className="rounded-2xl bg-emerald-50/85 border border-emerald-200/80 p-3.5 space-y-1.5">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800">
                    <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Active Top-Up Bonus Offers</span>
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-emerald-800 tabular-nums">
                    {bonusOffers.rules.map((r) => (
                      <span key={r.id}>
                        +{r.bonusPercent}% extra on ₹{r.minAmount}+
                      </span>
                    ))}
                  </div>
                  {matchedDepositBonus && (
                    <p className="text-xs font-semibold text-emerald-900 pt-1 border-t border-emerald-200/70 tabular-nums">
                      Pay ₹{parsedDepositAmount.toFixed(2)} → Receive ₹
                      {matchedDepositBonus.totalCredited.toFixed(2)} (includes ₹
                      {matchedDepositBonus.bonusAmt.toFixed(2)} bonus)
                    </p>
                  )}
                </div>
              )}

              {depositSuccess && (
                <div className="p-3.5 rounded-2xl bg-emerald-50/90 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{depositSuccess}</span>
                </div>
              )}

              {depositError && (
                <div className="p-3.5 rounded-2xl bg-rose-50/90 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{depositError}</span>
                </div>
              )}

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
                          : 'bg-white/70 text-slate-700 border-white/80 hover:bg-white'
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
                  className="w-full h-11 px-3.5 rounded-2xl border border-white/80 bg-white/80 text-sm font-semibold text-slate-950 tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <div className="glass-panel-subtle rounded-2xl p-4 flex flex-col sm:flex-row items-center gap-4">
                <img
                  src={depositQrUrl}
                  alt="UPI Deposit QR"
                  className="w-36 h-36 rounded-2xl bg-white p-1.5 border border-slate-200/70 shrink-0"
                />
                <div className="space-y-2 text-center sm:text-left min-w-0 flex-1">
                  <div>
                    <p className="text-xs font-medium text-slate-500">Scan QR Code to Pay</p>
                    <p className="text-2xl font-bold text-slate-950 tabular-nums mt-0.5">
                      ₹{parsedDepositAmount}
                    </p>
                  </div>
                  <a
                    href={depositUpiUrl}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                  >
                    <span>Open in UPI App</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                  <p className="text-[11px] text-slate-500 leading-snug">
                    After paying exact ₹{parsedDepositAmount}, paste your 12-digit UTR or FamPay Transaction ID below.
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    12-Digit UTR or FamPay Transaction ID
                  </label>
                  <input
                    type="text"
                    value={depositUtr}
                    onChange={(e) => setDepositUtr(e.target.value)}
                    placeholder="Enter 12-digit UTR or FamPay Txn ID (e.g. FMPIB...)"
                    className="w-full h-11 px-3.5 rounded-2xl border border-white/80 bg-white/80 text-sm font-mono font-semibold text-slate-950 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                  />
                </div>

                <button
                  type="submit"
                  disabled={depositLoading}
                  className="w-full h-11 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  {depositLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying Payment...</span>
                    </>
                  ) : (
                    <span>
                      Verify Payment · Add ₹
                      {matchedDepositBonus
                        ? matchedDepositBonus.totalCredited.toFixed(2)
                        : parsedDepositAmount}
                    </span>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* 2. REDEEM GIFT CARD */}
          {walletAction === 'giftcard' && (
            <form onSubmit={handleRedeemGiftCard} className="glass-panel rounded-3xl p-6 space-y-5">
              <div>
                <h2 className="text-lg font-bold text-slate-950">Redeem Gift Card</h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Enter a valid gift card code issued by the administrator to credit instant INR balance.
                </p>
              </div>

              {giftSuccess && (
                <div className="p-3.5 rounded-2xl bg-emerald-50/90 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{giftSuccess}</span>
                </div>
              )}

              {giftError && (
                <div className="p-3.5 rounded-2xl bg-rose-50/90 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{giftError}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Gift Card Code
                </label>
                <input
                  type="text"
                  value={giftCode}
                  onChange={(e) => setGiftCode(e.target.value.toUpperCase())}
                  placeholder="e.g. ENX-A1B2-C3D4"
                  className="w-full h-11 px-3.5 rounded-2xl border border-white/80 bg-white/80 text-sm font-mono font-bold uppercase text-slate-950 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={giftLoading || !giftCode.trim()}
                className="w-full h-11 rounded-2xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {giftLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Redeeming Code...</span>
                  </>
                ) : (
                  <>
                    <Gift className="w-4 h-4" />
                    <span>Redeem Gift Card</span>
                  </>
                )}
              </button>
            </form>
          )}

          {/* 3. TRANSFER BALANCE TO ANOTHER USER (20% FEE) */}
          {walletAction === 'transfer' && (
            <form onSubmit={handleTransferBalance} className="glass-panel rounded-3xl p-6 space-y-5">
              <div>
                <h2 className="text-lg font-bold text-slate-950">Transfer Wallet Balance</h2>
                <p className="text-xs text-slate-600 mt-0.5">
                  Send balance directly to any bot user. A 20% transfer fee applies on every transfer.
                </p>
              </div>

              {transferSuccess && (
                <div className="p-3.5 rounded-2xl bg-emerald-50/90 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <span>{transferSuccess}</span>
                </div>
              )}

              {transferError && (
                <div className="p-3.5 rounded-2xl bg-rose-50/90 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>{transferError}</span>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  Recipient Telegram ID or @username
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={recipientInput}
                    onChange={(e) => {
                      setRecipientInput(e.target.value);
                      setVerifiedRecipient(null);
                      setLookupError(null);
                    }}
                    placeholder="e.g. 8241699347 or @username"
                    className="flex-1 h-11 px-3.5 rounded-2xl border border-white/80 bg-white/80 text-sm font-mono text-slate-950 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                    required
                  />
                  <button
                    type="button"
                    onClick={handleLookupRecipient}
                    disabled={lookupLoading || !recipientInput.trim()}
                    className="h-11 px-4 rounded-2xl border border-white/80 bg-white/75 hover:bg-white text-xs font-semibold text-slate-800 whitespace-nowrap cursor-pointer disabled:opacity-50"
                  >
                    {lookupLoading ? 'Checking...' : 'Check User'}
                  </button>
                </div>
                {lookupError && <p className="text-xs text-rose-600">{lookupError}</p>}
                {verifiedRecipient && (
                  <div className="flex items-center gap-2 text-xs text-emerald-800 bg-emerald-50/80 border border-emerald-200/80 rounded-xl px-3 py-2">
                    <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      Recipient verified: <strong>{verifiedRecipient.firstName}</strong>{' '}
                      <span className="font-mono">
                        ({verifiedRecipient.telegramId}
                        {verifiedRecipient.username ? ` · @${verifiedRecipient.username}` : ''})
                      </span>
                    </span>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Amount to Transfer (₹ INR)
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {[50, 100, 250, 500].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setTransferAmount(String(amt))}
                      className={`h-9 rounded-xl text-xs font-semibold tabular-nums border cursor-pointer transition-colors ${
                        Number(transferAmount) === amt
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white/70 text-slate-700 border-white/80 hover:bg-white'
                      }`}
                    >
                      ₹{amt}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={transferAmount}
                  onChange={(e) => setTransferAmount(e.target.value)}
                  placeholder="Enter INR amount"
                  className="w-full h-11 px-3.5 rounded-2xl border border-white/80 bg-white/80 text-sm font-semibold text-slate-950 tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                  required
                />
              </div>

              {/* Transparent 20% Fee Preview */}
              <div className="glass-panel-subtle rounded-2xl p-4 space-y-2 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Debited from Your Balance</span>
                  <span className="font-semibold text-slate-950 tabular-nums">
                    ₹{parsedTransferAmount.toFixed(2)}
                  </span>
                </div>
                <div className="flex justify-between text-amber-700">
                  <span>Transfer Fee (20%)</span>
                  <span className="font-semibold tabular-nums">-₹{transferFeeAmount.toFixed(2)}</span>
                </div>
                <div className="border-t border-slate-200/70 pt-2 flex justify-between font-bold text-slate-950">
                  <span>Recipient Receives</span>
                  <span className="text-emerald-700 tabular-nums">
                    ₹{transferNetReceived.toFixed(2)}
                  </span>
                </div>
              </div>

              <button
                type="submit"
                disabled={transferLoading || inrBalance < parsedTransferAmount || parsedTransferAmount < 1}
                className="w-full h-11 rounded-2xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {transferLoading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Transferring Funds...</span>
                  </>
                ) : (
                  <>
                    <Send className="w-4 h-4" />
                    <span>
                      Send ₹{parsedTransferAmount.toFixed(2)} (User gets ₹
                      {transferNetReceived.toFixed(2)})
                    </span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        {/* Right Column: Recent Wallet Movements */}
        <div className="lg:col-span-5">
          <div className="glass-panel rounded-3xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-950">Recent Wallet Activity</h3>
              <Link
                to={buildStorePath('activity')}
                className="text-xs font-semibold text-slate-700 hover:text-slate-950 underline"
              >
                View all
              </Link>
            </div>

            {recentLedger.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No wallet deposits, gift cards, or transfers yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-200/60 max-h-[520px] overflow-y-auto pr-1">
                {recentLedger.map((tx: any, idx: number) => {
                  const isCredit =
                    (tx.type === 'deposit' ||
                      tx.type === 'refund' ||
                      tx.type === 'gift_card' ||
                      tx.type === 'transfer_in' ||
                      (tx.type === 'admin_adjust' && Number(tx.amount) >= 0));
                  return (
                    <div key={tx._id || idx} className="py-3.5 flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        <div
                          className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
                            isCredit
                              ? 'bg-emerald-500/15 text-emerald-700'
                              : 'bg-slate-200/70 text-slate-700'
                          }`}
                        >
                          {isCredit ? (
                            <ArrowDownLeft className="w-4 h-4" />
                          ) : (
                            <ArrowUpRight className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-950 truncate">
                            {tx.description || tx.type}
                          </p>
                          <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                            {tx.date
                              ? new Date(tx.date).toLocaleDateString('en-IN', {
                                  day: '2-digit',
                                  month: 'short',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : ''}
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0 tabular-nums">
                        <p
                          className={`text-xs font-bold ${
                            isCredit ? 'text-emerald-700' : 'text-slate-900'
                          }`}
                        >
                          {isCredit ? '+' : '-'}₹{Math.abs(Number(tx.amount || 0)).toFixed(2)}
                        </p>
                        {tx.balanceAfter !== undefined && (
                          <p className="text-[10px] text-slate-500 mt-0.5">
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
    </div>
  );
}
