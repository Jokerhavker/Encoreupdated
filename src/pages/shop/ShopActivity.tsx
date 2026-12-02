import React, { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, History, ShoppingBag } from 'lucide-react';
import { useStore } from '../../context/StoreContext';

export function ShopActivity() {
  const { user } = useStore();
  const [section, setSection] = useState<'orders' | 'ledger'>('orders');

  const sortedPurchaseHistory = useMemo(() => {
    const list = Array.isArray(user?.purchaseHistory) ? user.purchaseHistory : [];
    return [...list].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [user]);

  const sortedWalletHistory = useMemo(() => {
    const list = Array.isArray(user?.walletHistory) ? user.walletHistory : [];
    return [...list].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [user]);

  return (
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">Activity & Ledger</h1>
          <p className="text-xs sm:text-sm text-slate-600">
            Track your completed store orders, deposits, gift card redemptions, and transfers.
          </p>
        </div>

        <div className="glass-panel rounded-2xl p-1 flex items-center gap-1 w-fit">
          <button
            type="button"
            onClick={() => setSection('orders')}
            className={`h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              section === 'orders'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-white/60 hover:text-slate-950'
            }`}
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>Orders ({sortedPurchaseHistory.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSection('ledger')}
            className={`h-9 px-4 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              section === 'ledger'
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-white/60 hover:text-slate-950'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            <span>Wallet Ledger ({sortedWalletHistory.length})</span>
          </button>
        </div>
      </header>

      {section === 'orders' ? (
        <div className="glass-panel rounded-3xl overflow-hidden">
          {sortedPurchaseHistory.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              You have not completed any store purchases yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-200/60">
              {sortedPurchaseHistory.map((item: any, idx: number) => (
                <div
                  key={item._id || idx}
                  className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-950 truncate">
                      {item.productName || item.productId}
                    </p>
                    <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 mt-0.5 tabular-nums">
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
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[11px] text-slate-500">
                        {item.utr === 'WALLET_BALANCE'
                          ? 'Paid via Wallet Balance'
                          : `Ref: ${item.utr || item.transactionId || 'N/A'}`}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 tabular-nums">
                    <span className="text-sm font-bold text-slate-950">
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
      ) : (
        <div className="glass-panel rounded-3xl overflow-hidden">
          {sortedWalletHistory.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              No wallet deposits, gift cards, or transfers recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-200/60">
              {sortedWalletHistory.map((tx: any, idx: number) => {
                const isCredit =
                  tx.type === 'deposit' ||
                  tx.type === 'refund' ||
                  tx.type === 'gift_card' ||
                  tx.type === 'transfer_in' ||
                  (tx.type === 'admin_adjust' && Number(tx.amount) >= 0);

                return (
                  <div
                    key={tx._id || idx}
                    className="px-6 py-4 flex items-start justify-between gap-4"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 mt-0.5 ${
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
                        <p className="text-sm font-semibold text-slate-950 truncate">
                          {tx.description || tx.type}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 mt-0.5 tabular-nums">
                          <span>
                            {tx.date
                              ? new Date(tx.date).toLocaleDateString('en-IN', {
                                  day: '2-digit',
                                  month: 'short',
                                  year: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : '—'}
                          </span>
                          {tx.referenceId && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono text-[11px]">{tx.referenceId}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 tabular-nums">
                      <p
                        className={`text-sm font-bold ${
                          isCredit ? 'text-emerald-700' : 'text-slate-950'
                        }`}
                      >
                        {isCredit ? '+' : '-'}₹{Math.abs(Number(tx.amount || 0)).toFixed(2)}
                      </p>
                      {tx.balanceAfter !== undefined && (
                        <p className="text-xs text-slate-500 mt-0.5">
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
      )}
    </div>
  );
}
