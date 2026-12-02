import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import axios from 'axios';
import { buildUpiPayUrl, useLocalQrDataUrl } from '../utils/upiQr';
import {
  Heart,
  QrCode,
  Clipboard,
  Check,
  Coins,
  Wallet,
  CheckCircle2,
  AlertCircle,
  Loader2,
  ArrowLeft,
  Plus,
  ExternalLink,
  Layers,
} from 'lucide-react';

function getTelegramAuthHeaders(tgId: string) {
  const initData = (window as any).Telegram?.WebApp?.initData || '';
  return {
    ...(tgId ? { 'x-telegram-id': tgId } : {}),
    ...(initData ? { 'x-telegram-init-data': initData } : {}),
  };
}

export default function Donate() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [userId, setUserId] = useState('');
  const [user, setUser] = useState<any>(null);
  const [activeTab, setActiveTab] = useState<'balance' | 'upi' | 'crypto'>('upi');
  const [config, setConfig] = useState<any>({
    payeeUpi: 'send2ayush@fam',
    cryptoCurrencyName: 'USDT (TRC-20)',
    cryptoWalletAddress: '',
    showCrypto: false,
  });

  // Balance Donation Form States
  const [balName, setBalName] = useState('');
  const [balAmount, setBalAmount] = useState('50');
  const [previousDonations, setPreviousDonations] = useState<any[]>([]);
  const [addToPrevious, setAddToPrevious] = useState(false);
  const [selectedDonationId, setSelectedDonationId] = useState('');

  // UPI Form States
  const [upiName, setUpiName] = useState('');
  const [upiAmount, setUpiAmount] = useState('');
  const [upiUtr, setUtrUpiState] = useState('');

  // Crypto Form States
  const [cryptoName, setCryptoName] = useState('');
  const [cryptoAmount, setCryptoAmount] = useState('');
  const [cryptoUtr, setCryptoUtr] = useState('');

  // Status / Feedback
  const [loading, setLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const fetchPreviousDonations = useCallback(async (tgId: string) => {
    if (!tgId) return;
    try {
      const res = await axios.get(`/api/donations/wallet-previous?telegramId=${encodeURIComponent(tgId)}`, {
        headers: getTelegramAuthHeaders(tgId),
      });
      const list = Array.isArray(res.data?.previousDonations) ? res.data.previousDonations : [];
      setPreviousDonations(list);
      if (list.length > 0) {
        setSelectedDonationId((prev) => (prev && list.some((d: any) => d._id === prev) ? prev : list[0]._id));
      } else {
        setAddToPrevious(false);
        setSelectedDonationId('');
      }
    } catch {
      setPreviousDonations([]);
    }
  }, []);

  const fetchUserBalance = useCallback(async (tgId: string) => {
    if (!tgId) return;
    try {
      const res = await axios.get(`/api/users/telegram/${tgId}`, {
        headers: getTelegramAuthHeaders(tgId),
      });
      if (res.data) {
        setUser(res.data);
        if (Number(res.data.inrBalance || 0) > 0) {
          setActiveTab((prev) => (prev === 'upi' ? 'balance' : prev));
        }
        if (res.data.firstName) {
          setBalName((prev) => prev || res.data.firstName);
          setUpiName((prev) => prev || res.data.firstName);
        }
        fetchPreviousDonations(tgId);
      }
    } catch {
      // Public visitors outside Telegram Mini App fall back smoothly to UPI / Crypto
    }
  }, [fetchPreviousDonations]);

  useEffect(() => {
    let uId = searchParams.get('userid') || '';
    if (!uId) {
      const tgUser = (window as any).Telegram?.WebApp?.initDataUnsafe?.user;
      if (tgUser?.id) {
        uId = String(tgUser.id);
      }
    }
    if (uId) {
      setUserId(uId);
      fetchUserBalance(uId);
    }

    const tgWebApp = (window as any).Telegram?.WebApp;
    if (tgWebApp?.ready) {
      tgWebApp.ready();
      tgWebApp.expand?.();
    }

    axios
      .get('/api/donations/config')
      .then((res) => {
        if (res.data) {
          setConfig(res.data);
        }
      })
      .catch((err) => console.error('Failed to load donation config', err));
  }, [searchParams, fetchUserBalance]);

  const copyText = (value: string, key: string) => {
    if (!value) return;
    navigator.clipboard.writeText(value);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const inrBalance = Number(user?.inrBalance || 0);
  const selectedPrevDonation =
    previousDonations.find((d) => d._id === selectedDonationId) || previousDonations[0] || null;

  const handleSelectMode = (mergeMode: boolean) => {
    setAddToPrevious(mergeMode);
    setErrorMsg('');
    if (mergeMode && selectedPrevDonation?.name) {
      setBalName(selectedPrevDonation.name);
    } else if (!mergeMode && user?.firstName) {
      setBalName(user.firstName);
    }
  };

  const handleBalanceSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId || !user) {
      setErrorMsg('Open Donate from the bot or Shop WebApp to verify your Wallet Balance.');
      return;
    }
    const amt = Number(balAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setErrorMsg('Please enter a valid INR donation amount.');
      return;
    }
    if (amt > inrBalance) {
      setErrorMsg(`Insufficient Wallet Balance. Available: ₹${inrBalance.toFixed(2)}`);
      return;
    }

    setLoading(true);
    setSuccessMsg('');
    setErrorMsg('');

    const useMerge = Boolean(addToPrevious && selectedPrevDonation);

    try {
      const res = await axios.post(
        '/api/donations/pay-with-balance',
        {
          telegramId: userId,
          name: balName.trim() || user.firstName || 'Anonymous',
          amount: amt,
          addToPrevious: useMerge,
          targetDonationId: useMerge ? selectedPrevDonation._id : undefined,
        },
        { headers: getTelegramAuthHeaders(userId) }
      );

      if (res.data?.success) {
        setSuccessMsg(
          res.data.message ||
            `Thank you! ₹${amt.toFixed(2)} donated from your Wallet Balance. The @encorexosint leaderboard is updated.`
        );
        setUser((prev: any) => (prev ? { ...prev, inrBalance: res.data.inrBalance } : prev));
        setBalAmount('');
        await fetchPreviousDonations(userId);
      }
    } catch (err: any) {
      setErrorMsg(err.response?.data?.error || 'Could not process balance donation.');
    } finally {
      setLoading(false);
    }
  };

  const handleUpiSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!upiAmount || isNaN(Number(upiAmount)) || Number(upiAmount) <= 0) {
      setErrorMsg('Please enter a valid INR amount.');
      return;
    }
    if (!upiUtr.trim()) {
      setErrorMsg('Please enter your 12-digit UTR or FamPay Transaction ID.');
      return;
    }

    setLoading(true);
    setSuccessMsg('');
    setErrorMsg('');

    try {
      const res = await axios.post('/api/donations/verify-upi', {
        name: upiName.trim() || 'Anonymous',
        amount: Number(upiAmount),
        utr: upiUtr.trim(),
      });

      if (res.data?.success) {
        setSuccessMsg(
          `Thank you! Your ₹${upiAmount} donation was verified and posted to the channel leaderboard.`
        );
        setUpiAmount('');
        setUtrUpiState('');
      } else {
        setErrorMsg('Verification failed. Please check your UTR or FamPay Transaction ID.');
      }
    } catch (err: any) {
      setErrorMsg(
        err.response?.data?.error ||
          'Payment not found or failed to verify. Check your 12-digit UTR or FamPay Transaction ID.'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleCryptoSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cryptoAmount || isNaN(Number(cryptoAmount)) || Number(cryptoAmount) <= 0) {
      setErrorMsg('Please specify a valid USD amount.');
      return;
    }
    if (!cryptoUtr.trim()) {
      setErrorMsg('Transaction hash is required for confirmation.');
      return;
    }

    setLoading(true);
    setSuccessMsg('');
    setErrorMsg('');

    try {
      const res = await axios.post('/api/donations/submit-crypto', {
        name: cryptoName.trim() || 'Anonymous',
        amount: Number(cryptoAmount),
        utr: cryptoUtr.trim(),
        cryptoCurrency: config.cryptoCurrencyName,
      });

      if (res.data?.success) {
        setSuccessMsg(
          `Received! Your $${cryptoAmount} (${config.cryptoCurrencyName}) donation is queued for admin approval.`
        );
        setCryptoAmount('');
        setCryptoUtr('');
      }
    } catch (err: any) {
      setErrorMsg(err.response?.data?.error || 'Submission failed.');
    } finally {
      setLoading(false);
    }
  };

  const payeeUpi =
    config.payeeUpi && config.payeeUpi !== 'ionfwarush@slc' ? config.payeeUpi : 'send2ayush@fam';
  const parsedUpiAmount = Number(upiAmount) > 0 ? Number(upiAmount) : undefined;
  const upiUrl = buildUpiPayUrl({
    upiId: payeeUpi,
    payeeName: 'Encore XOSINT',
    amount: parsedUpiAmount,
  });
  const upiQrImageUrl = useLocalQrDataUrl(upiUrl);
  const cryptoQrImageUrl = config.cryptoWalletAddress
    ? `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(
        config.cryptoWalletAddress
      )}`
    : '';

  const showCryptoTab = Boolean(config.showCrypto && config.cryptoWalletAddress);
  const showBalanceTab = Boolean(userId && user);

  return (
    <div className="min-h-screen bg-[#F6F7F9] text-slate-900 antialiased flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {/* Header */}
        <div className="px-6 py-5 bg-slate-900 text-white flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {userId && (
              <button
                type="button"
                onClick={() => navigate(`/shop?userid=${userId}`)}
                aria-label="Back to Store"
                className="w-9 h-9 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white shrink-0 cursor-pointer transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Heart className="w-4 h-4 text-rose-400 fill-rose-400 shrink-0" />
                <h1 className="text-base sm:text-lg font-bold tracking-tight truncate">
                  Support @encorexosint
                </h1>
              </div>
              <p className="text-xs text-slate-300 mt-0.5 truncate">
                Top donors appear live on the channel leaderboard
              </p>
            </div>
          </div>

          {showBalanceTab && (
            <div className="text-right shrink-0">
              <span className="text-[10px] uppercase tracking-wider text-slate-400 block">
                Balance
              </span>
              <span className="text-sm font-bold text-emerald-400 tabular-nums">
                ₹{inrBalance.toFixed(2)}
              </span>
            </div>
          )}
        </div>

        {/* Payment Method Tabs */}
        <div className="p-2 bg-slate-50 border-b border-slate-200 flex gap-1.5">
          {showBalanceTab && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('balance');
                setErrorMsg('');
                setSuccessMsg('');
              }}
              className={`flex-1 h-10 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'balance'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>Wallet Balance</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setActiveTab('upi');
              setErrorMsg('');
              setSuccessMsg('');
            }}
            className={`flex-1 h-10 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              activeTab === 'upi' ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>Direct UPI</span>
          </button>
          {showCryptoTab && (
            <button
              type="button"
              onClick={() => {
                setActiveTab('crypto');
                setErrorMsg('');
                setSuccessMsg('');
              }}
              className={`flex-1 h-10 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'crypto'
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Coins className="w-3.5 h-3.5" />
              <span>Crypto</span>
            </button>
          )}
        </div>

        <div className="p-6 space-y-4">
          {successMsg && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-medium flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>{successMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {activeTab === 'balance' && showBalanceTab && (
            <form onSubmit={handleBalanceSubmit} className="space-y-4">
              <div className="bg-slate-50 rounded-xl border border-slate-200 p-4 flex items-center justify-between">
                <div>
                  <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                    Available INR Balance
                  </p>
                  <p className="text-2xl font-bold text-slate-900 tabular-nums mt-0.5">
                    ₹{inrBalance.toFixed(2)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(`/shop/wallet?userid=${userId}`)}
                  className="h-9 px-3 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Top Up
                </button>
              </div>

              {previousDonations.length > 0 && selectedPrevDonation && (
                <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Leaderboard Donation Mode</span>
                    </span>
                    <span className="text-[11px] font-medium text-slate-500">
                      Telegram Wallet Only
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => handleSelectMode(false)}
                      className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        !addToPrevious
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span className="block text-xs font-semibold">New Entry</span>
                      <span
                        className={`block text-[11px] mt-0.5 ${
                          !addToPrevious ? 'text-slate-300' : 'text-slate-500'
                        }`}
                      >
                        Separate ₹{Number(balAmount || 0).toFixed(0)} row
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleSelectMode(true)}
                      className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        addToPrevious
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span className="block text-xs font-semibold">Add to Previous</span>
                      <span
                        className={`block text-[11px] mt-0.5 tabular-nums ${
                          addToPrevious ? 'text-emerald-100' : 'text-slate-500'
                        }`}
                      >
                        ₹{Number(selectedPrevDonation.amount || 0).toFixed(0)} → ₹
                        {(
                          Number(selectedPrevDonation.amount || 0) +
                          (Number(balAmount) > 0 ? Number(balAmount) : 0)
                        ).toFixed(0)}
                      </span>
                    </button>
                  </div>

                  {addToPrevious && previousDonations.length > 1 && (
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Select Previous Leaderboard Entry
                      </label>
                      <select
                        value={selectedPrevDonation._id}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setSelectedDonationId(nextId);
                          const match = previousDonations.find((d) => d._id === nextId);
                          if (match?.name) setBalName(match.name);
                        }}
                        className="w-full h-9 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                      >
                        {previousDonations.map((d) => (
                          <option key={d._id} value={d._id}>
                            {d.name} — Currently ₹{Number(d.amount || 0).toFixed(2)}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  {addToPrevious && (
                    <p className="text-[11px] text-emerald-700 font-medium">
                      Previous ₹{Number(selectedPrevDonation.amount || 0).toFixed(2)} + ₹
                      {(Number(balAmount) > 0 ? Number(balAmount) : 0).toFixed(2)} ={' '}
                      <strong className="tabular-nums">
                        ₹
                        {(
                          Number(selectedPrevDonation.amount || 0) +
                          (Number(balAmount) > 0 ? Number(balAmount) : 0)
                        ).toFixed(2)}
                      </strong>{' '}
                      on the leaderboard.
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Display Name on Leaderboard (Optional)
                </label>
                <input
                  type="text"
                  value={balName}
                  onChange={(e) => setBalName(e.target.value)}
                  placeholder="e.g. Ayush / Anonymous"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Donation Amount (₹ INR)
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {[25, 50, 100, 250].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setBalAmount(String(amt))}
                      className={`h-9 rounded-lg text-xs font-semibold tabular-nums border cursor-pointer transition-colors ${
                        Number(balAmount) === amt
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
                  step="0.01"
                  value={balAmount}
                  onChange={(e) => setBalAmount(e.target.value)}
                  placeholder="Enter INR amount"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <button
                type="submit"
                disabled={loading || inrBalance <= 0}
                className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Processing Donation...</span>
                  </>
                ) : addToPrevious && selectedPrevDonation ? (
                  <span>
                    Add ₹{Number(balAmount || 0).toFixed(2)} (New Total ₹
                    {(
                      Number(selectedPrevDonation.amount || 0) +
                      (Number(balAmount) > 0 ? Number(balAmount) : 0)
                    ).toFixed(2)}
                    )
                  </span>
                ) : (
                  <span>Donate ₹{Number(balAmount || 0).toFixed(2)} from Balance</span>
                )}
              </button>
            </form>
          )}

          {activeTab === 'upi' && (
            <form onSubmit={handleUpiSubmit} className="space-y-4">
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 flex flex-col items-center gap-3">
                <img
                  src={upiQrImageUrl}
                  alt="Donation UPI QR"
                  className="w-40 h-40 rounded-xl bg-white p-1.5 border border-slate-200"
                />
                <a
                  href={upiUrl}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 hover:text-emerald-800"
                >
                  <span>Open in UPI App</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
                <p className="text-[11px] text-slate-500 text-center leading-snug">
                  Scan this QR code with any UPI app, then enter your 12-digit UTR or FamPay Transaction ID below.
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Your Name / Alias (Optional)
                </label>
                <input
                  type="text"
                  value={upiName}
                  onChange={(e) => setUpiName(e.target.value)}
                  placeholder="e.g. John / Anonymous"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Contribution Amount (₹ INR)
                </label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={upiAmount}
                  onChange={(e) => setUpiAmount(e.target.value)}
                  placeholder="e.g. 50"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <div className="space-y-3 pt-1">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    12-Digit UTR or FamPay Transaction ID
                  </label>
                  <input
                    type="text"
                    value={upiUtr}
                    onChange={(e) => setUtrUpiState(e.target.value)}
                    placeholder="e.g. 627546785553 or FMPIB..."
                    className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm font-mono font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Verifying Payment...</span>
                    </>
                  ) : (
                    <span>Verify & Submit Donation</span>
                  )}
                </button>
              </div>
            </form>
          )}

          {activeTab === 'crypto' && showCryptoTab && (
            <form onSubmit={handleCryptoSubmit} className="space-y-4">
              <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 flex flex-col items-center gap-3">
                {cryptoQrImageUrl && (
                  <img
                    src={cryptoQrImageUrl}
                    alt="Crypto Wallet QR"
                    className="w-40 h-40 rounded-xl bg-white p-1.5 border border-slate-200"
                  />
                )}
                <div className="flex items-center gap-2 max-w-full">
                  <code className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-mono text-slate-800 truncate max-w-[260px]">
                    {config.cryptoWalletAddress}
                  </code>
                  <button
                    type="button"
                    onClick={() => copyText(config.cryptoWalletAddress, 'crypto')}
                    className="h-7 px-2 rounded-lg bg-white border border-slate-200 hover:bg-slate-100 text-xs text-slate-700 inline-flex items-center shrink-0 cursor-pointer"
                  >
                    {copiedKey === 'crypto' ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Clipboard className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
                <span className="text-xs text-slate-500">{config.cryptoCurrencyName} Wallet</span>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Your Name / Alias
                </label>
                <input
                  type="text"
                  value={cryptoName}
                  onChange={(e) => setCryptoName(e.target.value)}
                  placeholder="e.g. Satoshi"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Amount ($ USD)
                </label>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={cryptoAmount}
                  onChange={(e) => setCryptoAmount(e.target.value)}
                  placeholder="e.g. 10"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm font-semibold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Transaction Hash / TxID
                </label>
                <input
                  type="text"
                  value={cryptoUtr}
                  onChange={(e) => setCryptoUtr(e.target.value)}
                  placeholder="Paste transaction hash..."
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-200 text-sm font-mono text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 text-white text-sm font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Submitting...</span>
                  </>
                ) : (
                  <span>Submit Crypto Donation</span>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
