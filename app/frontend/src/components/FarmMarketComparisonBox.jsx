import React, { useState, useEffect, useContext } from 'react';
import { CalendarDays, Sparkles, ArrowUpRight } from 'lucide-react';
import { AuthContext } from '../context/AuthContext';

const SIGNAL_BADGES = {
  green: 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300',
  yellow: 'bg-amber-400/20 border-amber-400/40 text-amber-300',
  red: 'bg-rose-500/20 border-rose-500/40 text-rose-300'
};

export default function FarmMarketComparisonBox({
  batch,
  farmName,
  operatingDate = null,
  onOpenMarketCalendar = null
}) {
  const { token } = useContext(AuthContext);
  const [comparison, setComparison] = useState(null);

  useEffect(() => {
    if (!batch) {
      setComparison(null);
      return;
    }

    let cancelled = false;
    const authToken = token || localStorage.getItem('token');

    fetch('/api/market-calendar/compare', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
      },
      body: JSON.stringify({
        batch,
        batchId: batch._id,
        farmName,
        operatingDate
      })
    })
      .then((res) => res.json())
      .then((json) => {
        if (!cancelled && json?.success && json.farmComparison) {
          setComparison(json.farmComparison);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [
    batch?._id,
    batch?.cumulativeMortality,
    batch?.cumulativeFeedKg,
    batch?.cumulativeFeedCost,
    batch?.cumulativeMedicineCost,
    batch?.expectedSalePricePerKg,
    batch?.targetHarvestWeightKg,
    farmName,
    operatingDate,
    token
  ]);

  if (!comparison || !comparison.todayVsMarket) return null;

  const today = comparison.todayVsMarket;
  const best = comparison.bestSellDay;
  const badgeCls = SIGNAL_BADGES[today.farmCalendarColor] || SIGNAL_BADGES.yellow;

  return (
    <div className="mt-3 pt-3 border-t border-slate-800/80 space-y-2 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <span className="font-bold text-cyan-300 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5" />
          vs. Market ML
        </span>
        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeCls}`}>
          ৳{today.marketPricePerKg}/kg Today
        </span>
      </div>

      <div className="flex justify-between text-slate-400">
        <span>Your Break-Even</span>
        <span className="text-slate-200 font-semibold">৳{comparison.breakEvenPricePerKg}/kg</span>
      </div>

      <div className="flex justify-between text-slate-400">
        <span>Profit @ Today&apos;s ML</span>
        <span className={`font-bold ${today.farmProfitAtMarket >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
          ৳{Math.round(today.farmProfitAtMarket).toLocaleString()}
        </span>
      </div>

      {best && (
        <div className="flex justify-between text-slate-400">
          <span>Best Sell Day</span>
          <span className="text-emerald-300 font-semibold">
            {best.date} (৳{best.marketPricePerKg}/kg)
          </span>
        </div>
      )}

      {onOpenMarketCalendar && (
        <button
          type="button"
          onClick={onOpenMarketCalendar}
          className="w-full mt-1 py-1.5 px-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
        >
          <CalendarDays className="w-3.5 h-3.5" />
          <span>View Red/Yellow/Green Market Calendar</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
