import React, { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, Search, Zap } from 'lucide-react';
import { useStore } from '../../context/StoreContext';

export function ShopCredits() {
  const { commands, user, loadingStore, vipDiscountPercent, openCheckout } = useStore();

  const [selectedQuantities, setSelectedQuantities] = useState<{ [key: string]: number }>({});
  const [validationErrors, setValidationErrors] = useState<{ [key: string]: string }>({});
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    if (commands.length === 0) return;
    setSelectedQuantities((prev) => {
      const next = { ...prev };
      commands.forEach((c: any) => {
        if (next[c.command] === undefined) {
          next[c.command] = c.minPurchaseCredits || 20;
        }
      });
      return next;
    });
  }, [commands]);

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

    openCheckout({
      id: cmd.command,
      name: `${qty} Credits for ${cmd.command}`,
      price: finalPrice,
      originalPrice,
      discount: discountAmt,
      creditsCount: qty,
      kind: 'credits',
    });
  };

  const filteredCommands = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return commands;
    return commands.filter(
      (c: any) =>
        String(c.command || '').toLowerCase().includes(q) ||
        String(c.description || '').toLowerCase().includes(q)
    );
  }, [commands, searchQuery]);

  return (
    <div className="space-y-6">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Zap className="w-3.5 h-3.5 text-indigo-600" />
            <span>Non-expiring balance</span>
            {vipDiscountPercent > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-700 font-semibold">
                  {vipDiscountPercent}% VIP savings applied
                </span>
              </>
            )}
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-950">
            Command Credit Packs
          </h1>
          <p className="text-xs sm:text-sm text-slate-600">
            Extra common credits activate automatically once daily credits run out.
          </p>
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search commands..."
            className="w-full h-10 pl-10 pr-4 rounded-2xl border border-white/80 bg-white/70 backdrop-blur-md text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/15"
          />
        </div>
      </header>

      {loadingStore ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-64 rounded-3xl glass-panel animate-pulse" />
          ))}
        </div>
      ) : filteredCommands.length === 0 ? (
        <div className="glass-panel rounded-3xl p-10 text-center text-sm text-slate-500">
          {commands.length === 0
            ? 'No command credit packages are currently enabled for sale.'
            : 'No commands match your search.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {filteredCommands.map((cmd: any) => {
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
                className="glass-panel rounded-3xl p-6 flex flex-col justify-between gap-5 transition-transform hover:-translate-y-0.5"
              >
                <div className="space-y-3.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <code className="text-base font-bold font-mono text-slate-950">
                        {cmd.command}
                      </code>
                      <p className="text-xs text-slate-600 mt-0.5 line-clamp-2">
                        {cmd.description || 'Extra query credits for this command'}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-slate-700 tabular-nums shrink-0">
                      ₹{unitPrice}/cr
                    </span>
                  </div>

                  <div className="text-xs text-slate-600 flex items-center justify-between pt-2.5 border-t border-slate-200/70">
                    <span>Extra Balance</span>
                    <span className="font-semibold text-slate-950 tabular-nums">
                      {currentBal} credits
                    </span>
                  </div>

                  {/* Stepper */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-600 font-medium">Quantity</span>
                      <span className="text-slate-500 tabular-nums">Min {minLimit}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleQuantityChange(cmd.command, qty - 10, minLimit)}
                        aria-label="Decrease credits"
                        className="w-10 h-10 rounded-xl border border-white/80 bg-white/70 hover:bg-white flex items-center justify-center text-slate-700 cursor-pointer transition-colors"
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
                        className="flex-1 h-10 rounded-xl border border-white/80 bg-white/80 text-center text-sm font-bold text-slate-950 tabular-nums focus:outline-none focus:ring-2 focus:ring-slate-900/15"
                      />
                      <button
                        type="button"
                        onClick={() => handleQuantityChange(cmd.command, qty + 10, minLimit)}
                        aria-label="Increase credits"
                        className="w-10 h-10 rounded-xl border border-white/80 bg-white/70 hover:bg-white flex items-center justify-center text-slate-700 cursor-pointer transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                    {errText && <p className="text-xs text-rose-600 font-medium">{errText}</p>}
                  </div>
                </div>

                <div className="space-y-3 pt-3 border-t border-slate-200/70">
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs text-slate-600">Payable Total</span>
                    <div className="flex items-baseline gap-2 tabular-nums">
                      {vipDiscountPercent > 0 && rawTotal > finalTotal && (
                        <span className="text-xs text-slate-400 line-through">
                          ₹{rawTotal.toFixed(2)}
                        </span>
                      )}
                      <span className="text-lg font-bold text-slate-950">
                        ₹{finalTotal.toFixed(2)}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleInitCreditsCheckout(cmd)}
                    className="w-full h-11 rounded-2xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    Buy {qty} Credits · ₹{finalTotal.toFixed(2)}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
