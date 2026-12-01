import { useState, useEffect, useCallback } from 'react';
import axios from 'axios';
import {
  Crown,
  Send,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Users,
  IndianRupee,
  Clock,
  ShieldCheck,
} from 'lucide-react';

interface BuyerRecord {
  _id: string;
  slotNumber: number;
  telegramId: string;
  username?: string;
  firstName?: string;
  amount: number;
  paymentId: string;
  utr?: string;
  txnId?: string;
  payer?: string;
  purchasedAt: string;
  expiresAt: string;
  source?: string;
}

interface ReminderStatus {
  status: 'sending' | 'completed';
  total: number;
  sent: number;
  failed: number;
  startedAt: string;
  completedAt?: string | null;
}

interface SuperSubAdminData {
  soldCount: number;
  maxSlots: number;
  remainingSlots: number;
  isSoldOut: boolean;
  price: number;
  durationDays: number;
  upiId: string;
  gatewayApi: string;
  totalRevenue: number;
  totalBotUsers: number;
  buyers: BuyerRecord[];
  reminderStatus: ReminderStatus | null;
}

export function SuperSubscription() {
  const [data, setData] = useState<SuperSubAdminData | null>(null);
  const [loading, setLoading] = useState(true);
  const [reminding, setReminding] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await axios.get('/api/admin/super-subscription');
      setData(res.data);
    } catch (err: any) {
      setErrorMsg(err.response?.data?.error || 'Failed to load Super Subscription data.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Poll while reminder broadcast is actively sending
  useEffect(() => {
    if (data?.reminderStatus?.status !== 'sending') return;
    const timer = setInterval(() => {
      fetchData(true);
    }, 3000);
    return () => clearInterval(timer);
  }, [data?.reminderStatus?.status, fetchData]);

  const handleRemindUsers = async () => {
    if (!data || data.isSoldOut) return;
    setErrorMsg('');
    setSuccessMsg('');
    setReminding(true);
    try {
      const res = await axios.post('/api/admin/super-subscription/remind');
      if (res.data?.success) {
        setSuccessMsg(
          res.data.message || `Reminder broadcast started for ${res.data.totalUsers || 0} bot users.`
        );
        await fetchData(true);
      }
    } catch (err: any) {
      setErrorMsg(err.response?.data?.error || 'Failed to trigger reminder broadcast.');
    } finally {
      setReminding(false);
    }
  };

  const soldCount = data?.soldCount ?? 0;
  const maxSlots = data?.maxSlots ?? 3;
  const remainingSlots = data?.remainingSlots ?? 3;
  const isSoldOut = data?.isSoldOut ?? false;
  const isBroadcasting = reminding || data?.reminderStatus?.status === 'sending';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
            <Crown className="w-5 h-5 text-amber-600" />
            <span>Limited-Time Super Subscription</span>
          </h2>
          <p className="text-sm text-gray-500 mt-0.5">
            First {maxSlots} buyers get all locked features and 10× daily credits for 3 months at ₹{data?.price ?? 999}.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={() => fetchData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-200 rounded-lg hover:bg-gray-50 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            onClick={handleRemindUsers}
            disabled={isSoldOut || isBroadcasting || loading}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-indigo-600 rounded-lg hover:bg-indigo-700 transition-colors cursor-pointer disabled:bg-gray-300 disabled:text-gray-500 disabled:cursor-not-allowed"
          >
            <Send className="w-4 h-4" />
            <span>
              {isSoldOut
                ? 'Offer Sold Out (3/3)'
                : isBroadcasting
                  ? 'Sending Reminders...'
                  : 'Remind users'}
            </span>
          </button>
        </div>
      </div>

      {/* Feedback Alerts */}
      {errorMsg && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {successMsg && (
        <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-800 flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* Metrics Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-gray-200 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-gray-500">Slots Sold</span>
            <Crown className="w-4 h-4 text-amber-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2 tabular-nums">
            <span className="text-2xl font-semibold text-gray-900">
              {loading ? '—' : `${soldCount} / ${maxSlots}`}
            </span>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            {[1, 2, 3].map((slot) => (
              <div
                key={slot}
                className={`h-1.5 rounded-sm ${
                  slot <= soldCount ? 'bg-indigo-600' : 'bg-gray-200'
                }`}
              />
            ))}
          </div>
        </div>

        <div className="bg-white border border-gray-200 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-gray-500">Remaining Slots</span>
            <Clock className="w-4 h-4 text-gray-400" />
          </div>
          <div className="mt-2 tabular-nums">
            <span className="text-2xl font-semibold text-gray-900">
              {loading ? '—' : remainingSlots}
            </span>
          </div>
          <p className="mt-2 text-xs text-gray-500">
            {isSoldOut
              ? 'CTA button removed from all bot messages'
              : 'CTA button active across all bot messages'}
          </p>
        </div>

        <div className="bg-white border border-gray-200 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-gray-500">Total Revenue</span>
            <IndianRupee className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="mt-2 tabular-nums">
            <span className="text-2xl font-semibold text-gray-900">
              {loading ? '—' : `₹${(data?.totalRevenue ?? 0).toLocaleString('en-IN')}`}
            </span>
          </div>
          <p className="mt-2 text-xs text-gray-500">
            ₹{data?.price ?? 999} × {soldCount} verified buyers
          </p>
        </div>

        <div className="bg-white border border-gray-200 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-gray-500">Offer Status</span>
            <ShieldCheck className="w-4 h-4 text-gray-400" />
          </div>
          <div className="mt-2">
            <span
              className={`text-2xl font-semibold ${
                isSoldOut ? 'text-red-600' : 'text-emerald-600'
              }`}
            >
              {loading ? '—' : isSoldOut ? 'Sold Out' : 'Live'}
            </span>
          </div>
          <p className="mt-2 text-xs text-gray-500">
            Eligible bot audience: {(data?.totalBotUsers ?? 0).toLocaleString('en-IN')} users
          </p>
        </div>
      </div>

      {/* Configuration & Broadcast Details */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-gray-900">Offer & Gateway Configuration</h3>
          <div className="grid grid-cols-2 gap-y-2.5 gap-x-4 text-xs border-t border-gray-100 pt-3">
            <div>
              <span className="text-gray-500 block">FamPay UPI ID</span>
              <span className="font-mono font-semibold text-gray-900">{data?.upiId || 'send2ayush@fam'}</span>
            </div>
            <div>
              <span className="text-gray-500 block">Verification Gateway</span>
              <span className="font-mono text-gray-800 break-all">fammapi.vercel.app/fampay</span>
            </div>
            <div>
              <span className="text-gray-500 block">Validity Duration</span>
              <span className="font-medium text-gray-900">3 Months ({data?.durationDays ?? 90} days)</span>
            </div>
            <div>
              <span className="text-gray-500 block">Command Allowance</span>
              <span className="font-medium text-gray-900">10× daily credits + all features unlocked</span>
            </div>
          </div>
        </div>

        <div className="bg-white border border-gray-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-gray-900 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-indigo-600" />
              <span>Private User Reminder Broadcast</span>
            </h3>
            {data?.reminderStatus && (
              <span className="text-xs font-medium text-gray-500 capitalize">
                {data.reminderStatus.status}
              </span>
            )}
          </div>

          <p className="text-xs text-gray-500 leading-relaxed">
            Clicking <span className="font-semibold text-gray-800">Remind users</span> sends a decorated private DM to all non-banned bot users who have not purchased yet, with an inline <span className="font-semibold text-gray-800">Buy Now</span> checkout button.
          </p>

          {data?.reminderStatus ? (
            <div className="grid grid-cols-3 gap-3 pt-2 border-t border-gray-100 text-xs tabular-nums">
              <div>
                <span className="text-gray-500 block">Targeted</span>
                <span className="font-semibold text-gray-900">{data.reminderStatus.total}</span>
              </div>
              <div>
                <span className="text-gray-500 block">Delivered</span>
                <span className="font-semibold text-emerald-600">{data.reminderStatus.sent}</span>
              </div>
              <div>
                <span className="text-gray-500 block">Failed / Blocked</span>
                <span className="font-semibold text-gray-700">{data.reminderStatus.failed}</span>
              </div>
            </div>
          ) : (
            <div className="pt-2 border-t border-gray-100 text-xs text-gray-400">
              No reminder broadcast has been triggered yet.
            </div>
          )}
        </div>
      </div>

      {/* Buyers Table */}
      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-gray-900">
            Super Subscription Buyers ({soldCount} / {maxSlots})
          </h3>
        </div>

        <div className="overflow-x-auto">
          {loading ? (
            <div className="p-10 text-center text-sm text-gray-400">Loading Super Subscription buyers...</div>
          ) : !data || data.buyers.length === 0 ? (
            <div className="p-10 text-center text-sm text-gray-500">
              No buyers yet. First {maxSlots} users to complete the ₹999 FamPay payment will appear here.
            </div>
          ) : (
            <table className="w-full text-left text-xs divide-y divide-gray-200">
              <thead className="bg-gray-50 text-gray-500 uppercase tracking-wider font-medium">
                <tr>
                  <th className="px-5 py-3">Slot</th>
                  <th className="px-5 py-3">User</th>
                  <th className="px-5 py-3">Telegram ID</th>
                  <th className="px-5 py-3">UTR / FamPay Txn ID</th>
                  <th className="px-5 py-3">Amount</th>
                  <th className="px-5 py-3">Source</th>
                  <th className="px-5 py-3">Purchased</th>
                  <th className="px-5 py-3">Expires</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 tabular-nums">
                {data.buyers.map((buyer) => (
                  <tr key={buyer._id} className="hover:bg-gray-50/60 transition-colors">
                    <td className="px-5 py-3.5 font-semibold text-indigo-700">
                      #{buyer.slotNumber} / {maxSlots}
                    </td>
                    <td className="px-5 py-3.5">
                      <div className="font-medium text-gray-900">
                        {buyer.firstName || 'Telegram User'}
                      </div>
                      {buyer.username && (
                        <div className="text-gray-500">@{buyer.username}</div>
                      )}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-gray-700">
                      {buyer.telegramId}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-gray-700">
                      <div>{buyer.utr || buyer.paymentId}</div>
                      {buyer.txnId && buyer.txnId !== buyer.utr && (
                        <div className="text-[11px] text-gray-400">ID: {buyer.txnId}</div>
                      )}
                    </td>
                    <td className="px-5 py-3.5 font-semibold text-gray-900">
                      ₹{buyer.amount}
                    </td>
                    <td className="px-5 py-3.5 capitalize text-gray-600">
                      {buyer.source || 'bot'}
                    </td>
                    <td className="px-5 py-3.5 text-gray-600">
                      {new Date(buyer.purchasedAt).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td className="px-5 py-3.5 text-gray-600">
                      {new Date(buyer.expiresAt).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
