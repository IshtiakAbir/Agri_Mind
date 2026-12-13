import React, { useState, useEffect, useMemo, useContext } from 'react';
import {
  CalendarDays, TrendingUp, TrendingDown, Minus, ChevronLeft, ChevronRight,
  RefreshCw, Sparkles, Info, AlertCircle, Activity, Scale, Target, Bird
} from 'lucide-react';
import { BatchContext } from '../context/BatchContext';
import { AuthContext } from '../context/AuthContext';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const MARKET_COLOR_STYLES = {
  green: {
    cell: 'bg-emerald-500/20 border-emerald-500/50 hover:bg-emerald-500/30 text-emerald-100',
    badge: 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300',
    dot: 'bg-emerald-400',
    accent: 'text-emerald-400',
    label: 'Increasing (Green)',
    shortLabel: 'UP',
    Icon: TrendingUp
  },
  yellow: {
    cell: 'bg-amber-400/15 border-amber-400/40 hover:bg-amber-400/30 text-amber-100',
    badge: 'bg-amber-400/20 border-amber-400/50 text-amber-300',
    dot: 'bg-amber-400',
    accent: 'text-amber-300',
    label: 'Stable / Unchanged (Yellow)',
    shortLabel: 'FLAT',
    Icon: Minus
  },
  red: {
    cell: 'bg-rose-500/20 border-rose-500/50 hover:bg-rose-500/30 text-rose-100',
    badge: 'bg-rose-500/20 border-rose-400/50 text-rose-300',
    dot: 'bg-rose-400',
    accent: 'text-rose-400',
    label: 'Decreasing (Red)',
    shortLabel: 'DOWN',
    Icon: TrendingDown
  }
};

const FARM_COLOR_STYLES = {
  green: {
    cell: 'bg-emerald-500/20 border-emerald-500/50 hover:bg-emerald-500/30 text-emerald-100',
    badge: 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300',
    dot: 'bg-emerald-400',
    accent: 'text-emerald-400',
    label: 'Optimal Profit (Green)',
    shortLabel: 'PROFIT+',
    Icon: TrendingUp
  },
  yellow: {
    cell: 'bg-amber-400/15 border-amber-400/40 hover:bg-amber-400/30 text-amber-100',
    badge: 'bg-amber-400/20 border-amber-400/50 text-amber-300',
    dot: 'bg-amber-400',
    accent: 'text-amber-300',
    label: 'Profitable / Below Target (Yellow)',
    shortLabel: 'HOLD',
    Icon: Minus
  },
  red: {
    cell: 'bg-rose-500/20 border-rose-500/50 hover:bg-rose-500/30 text-rose-100',
    badge: 'bg-rose-500/20 border-rose-400/50 text-rose-300',
    dot: 'bg-rose-400',
    accent: 'text-rose-400',
    label: 'Loss Risk / Below Cost (Red)',
    shortLabel: 'RISK',
    Icon: TrendingDown
  }
};

function formatMonthLabel(ym) {
  if (!ym || !/^\d{4}-\d{2}$/.test(ym)) return ym || '';
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

function formatCompactBDT(val) {
  const num = Number(val || 0);
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '+';
  if (abs >= 100000) return `${sign}৳${(abs / 1000).toFixed(0)}k`;
  if (abs >= 1000) return `${sign}৳${(abs / 1000).toFixed(1)}k`;
  return `${sign}৳${Math.round(abs)}`;
}

export default function BroilerMarketCalendar({ activeFarm = null, activeFarmId = null, onOpenYourFarm = null }) {
  const { activeBatch, operatingDate } = useContext(BatchContext);
  const { token } = useContext(AuthContext);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [selectedMonth, setSelectedMonth] = useState('');
  const [selectedDate, setSelectedDate] = useState('');
  const [calendarMode, setCalendarMode] = useState('farm'); // 'farm' | 'market'
  const [expanded, setExpanded] = useState(true);

  const loadCalendar = async (forceRefresh = false) => {
    if (forceRefresh) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const authToken = token || localStorage.getItem('token');
      const headers = {
        'Content-Type': 'application/json',
        ...(authToken ? { Authorization: `Bearer ${authToken}` } : {})
      };

      const res = await fetch('/api/market-calendar/compare', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          batch: activeBatch || undefined,
          batchId: activeBatch?._id || undefined,
          farmId: activeFarm?._id || activeFarmId || undefined,
          farmName: activeFarm?.farmName || undefined,
          operatingDate: operatingDate || undefined,
          refresh: forceRefresh
        })
      });

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.message || 'Unable to load broiler market forecast.');
      }

      setData(json);
      if (!json.farmComparison && calendarMode === 'farm') {
        setCalendarMode('market');
      }

      const defaultDate = json.today?.date || json.todayDate || json.days?.[0]?.date || '';
      const defaultMonth = defaultDate ? defaultDate.slice(0, 7) : (json.availableMonths?.[0] || '');
      setSelectedDate((prev) => (prev && !forceRefresh ? prev : defaultDate));
      setSelectedMonth((prev) => (prev && !forceRefresh ? prev : defaultMonth));
    } catch (err) {
      setError(err.message || 'Failed to load market calendar.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadCalendar(false);
  }, [
    activeBatch?._id,
    activeBatch?.cumulativeMortality,
    activeBatch?.cumulativeFeedKg,
    activeBatch?.cumulativeFeedCost,
    activeBatch?.cumulativeMedicineCost,
    activeBatch?.expectedSalePricePerKg,
    activeBatch?.targetHarvestWeightKg,
    activeFarm?._id,
    activeFarmId,
    operatingDate
  ]);

  const effectiveMode = data?.farmComparison ? calendarMode : 'market';
  const styleMap = effectiveMode === 'farm' ? FARM_COLOR_STYLES : MARKET_COLOR_STYLES;

  const dayByDate = useMemo(() => {
    const map = new Map();
    if (data?.days) {
      for (const d of data.days) {
        map.set(d.date, d);
      }
    }
    return map;
  }, [data]);

  const getColorKey = (entry) => {
    if (!entry) return 'yellow';
    return effectiveMode === 'farm'
      ? (entry.farm_calendar_color || entry.calendar_color || 'yellow')
      : (entry.calendar_color || 'yellow');
  };

  const monthStats = useMemo(() => {
    if (!data?.days || !selectedMonth) {
      return { green: 0, yellow: 0, red: 0, avg: null, min: null, max: null, rows: [] };
    }
    const rows = data.days.filter((d) => d.date.startsWith(selectedMonth));
    const counts = { green: 0, yellow: 0, red: 0 };
    let min = Infinity;
    let max = -Infinity;
    let sum = 0;

    for (const r of rows) {
      const ck = getColorKey(r);
      if (counts[ck] !== undefined) counts[ck] += 1;
      if (r.predicted_price < min) min = r.predicted_price;
      if (r.predicted_price > max) max = r.predicted_price;
      sum += r.predicted_price;
    }

    return {
      ...counts,
      avg: rows.length ? (sum / rows.length).toFixed(2) : null,
      min: rows.length ? min.toFixed(2) : null,
      max: rows.length ? max.toFixed(2) : null,
      rows
    };
  }, [data, selectedMonth, effectiveMode]);

  const calendarCells = useMemo(() => {
    if (!selectedMonth || !/^\d{4}-\d{2}$/.test(selectedMonth)) return [];
    const [year, month] = selectedMonth.split('-').map(Number);
    const firstDow = new Date(year, month - 1, 1).getDay();
    const daysInMonth = new Date(year, month, 0).getDate();

    const cells = [];
    for (let i = 0; i < firstDow; i++) {
      cells.push({ empty: true, key: `pad-${i}` });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const mm = String(month).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      const dateStr = `${year}-${mm}-${dd}`;
      cells.push({
        empty: false,
        key: dateStr,
        day,
        dateStr,
        entry: dayByDate.get(dateStr) || null
      });
    }
    return cells;
  }, [selectedMonth, dayByDate]);

  const availableMonths = data?.availableMonths || [];
  const monthIdx = availableMonths.indexOf(selectedMonth);
  const canPrev = monthIdx > 0;
  const canNext = monthIdx !== -1 && monthIdx < availableMonths.length - 1;

  const todayEntry = data?.today || null;
  const activeEntry = dayByDate.get(selectedDate) || todayEntry;
  const todayStyle = styleMap[getColorKey(todayEntry)] || styleMap.yellow;
  const activeStyle = styleMap[getColorKey(activeEntry)] || styleMap.yellow;
  const TodayIcon = todayStyle.Icon;
  const ActiveIcon = activeStyle.Icon;
  const farmComp = data?.farmComparison || null;

  const handleJumpToday = () => {
    if (!todayEntry) return;
    setSelectedDate(todayEntry.date);
    setSelectedMonth(todayEntry.date.slice(0, 7));
  };

  const handleJumpHarvest = () => {
    const hDate = farmComp?.harvestDate;
    if (!hDate) return;
    setSelectedDate(hDate);
    setSelectedMonth(hDate.slice(0, 7));
  };

  if (loading) {
    return (
      <div className="glass-panel rounded-3xl p-6 border border-slate-800 flex items-center justify-center gap-3 text-xs text-slate-400">
        <RefreshCw className="w-4 h-4 text-emerald-400 animate-spin" />
        <span>Comparing Your Farm telemetry with agrimind_bangladesh_broiler_market ML...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="glass-panel rounded-3xl p-5 border border-rose-500/30 bg-rose-500/5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 text-xs text-rose-300">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
        <button
          onClick={() => loadCalendar(false)}
          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  return (
    <section className="glass-panel rounded-3xl border border-emerald-500/25 bg-gradient-to-br from-slate-900/95 via-slate-900/80 to-emerald-950/20 p-5 sm:p-7 space-y-6 shadow-2xl">
      {/* ── Top Bar: Model Identity + Today's Market Value ── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
              <Sparkles className="w-3.5 h-3.5" />
              agrimind_bangladesh_broiler_market
            </span>
            <span className="px-2.5 py-1 rounded-full text-[10px] font-semibold bg-slate-800/90 border border-slate-700 text-slate-300">
              {data.priceModel} + {data.calendarDirectionModel}
            </span>
            {farmComp && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-semibold bg-cyan-500/15 border border-cyan-500/35 text-cyan-300">
                <Scale className="w-3 h-3" />
                Synced with {farmComp.batchName} ({farmComp.isDemoFarm ? 'Sample Farm' : farmComp.farmName})
              </span>
            )}
          </div>
          <h3 className="text-xl sm:text-2xl font-extrabold text-slate-100 flex items-center gap-2.5">
            <CalendarDays className="w-6 h-6 text-emerald-400 shrink-0" />
            Bangladesh Broiler Market &amp; Farm Profit Calendar
          </h3>
          <p className="text-xs text-slate-400 max-w-2xl">
            Compares your farm&apos;s live flock costs, mortality, and break-even price against trained {data.priceType} ML forecasts ({data.currency}/{data.unit}) to output Red / Yellow / Green action signals.
          </p>
        </div>

        {/* Today's Market Value Highlight Card */}
        {todayEntry && (
          <div className={`rounded-2xl border p-4 sm:px-5 min-w-[290px] ${todayStyle.badge} bg-slate-950/75 backdrop-blur-md shadow-xl`}>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-300">
                Today&apos;s Market Value
              </span>
              <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${todayStyle.badge}`}>
                <TodayIcon className="w-3 h-3" />
                {todayStyle.shortLabel}
              </span>
            </div>

            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-black text-white">
                ৳{Number(todayEntry.predicted_price).toFixed(2)}
              </span>
              <span className="text-xs text-slate-400">/ {data.unit}</span>
              <span className={`ml-auto text-xs font-bold ${todayStyle.accent}`}>
                {todayEntry.dod_change_bdt >= 0 ? '+' : ''}৳{Number(todayEntry.dod_change_bdt).toFixed(2)} ({todayEntry.dod_change_pct >= 0 ? '+' : ''}{Number(todayEntry.dod_change_pct).toFixed(2)}%)
              </span>
            </div>

            {farmComp?.todayVsMarket && (
              <div className="mt-2 pt-2 border-t border-slate-800/80 flex items-center justify-between text-[11px]">
                <span className="text-slate-300">
                  Farm Profit Today:{' '}
                  <strong className={farmComp.todayVsMarket.farmProfitAtMarket >= 0 ? 'text-emerald-300' : 'text-rose-300'}>
                    ৳{Math.round(farmComp.todayVsMarket.farmProfitAtMarket).toLocaleString()}
                  </strong>
                </span>
                <span className="text-slate-400">
                  Break-even: <strong className="text-slate-200">৳{farmComp.breakEvenPricePerKg}</strong>
                </span>
              </div>
            )}

            <div className="mt-1.5 flex items-center justify-between text-[10px] text-slate-400">
              <span>{todayEntry.date} ({todayEntry.day_of_week})</span>
              <span>Range: ৳{todayEntry.approx_range_low}–৳{todayEntry.approx_range_high}</span>
            </div>
          </div>
        )}
      </div>

      {/* ── Your Farm Overall Calculation vs Market ML Comparison Strip ── */}
      {farmComp && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 pt-2 border-t border-slate-800/80">
          {/* Card 1: Your Farm Baseline */}
          <div className="p-3.5 rounded-2xl bg-slate-950/65 border border-slate-800 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="font-semibold flex items-center gap-1.5">
                <Bird className="w-3.5 h-3.5 text-cyan-400" /> Your Farm Plan
              </span>
              <span className="text-[10px] text-slate-500">
                Day {farmComp.currentAgeDays}/{farmComp.cycleLengthDays}
              </span>
            </div>
            <div className={`text-lg font-extrabold ${farmComp.plannedProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
              ৳{Math.round(farmComp.plannedProfit).toLocaleString()}
            </div>
            <p className="text-[11px] text-slate-400">
              Target: <strong className="text-slate-200">৳{farmComp.plannedSalePricePerKg}/kg</strong> · {farmComp.survivingBirds.toLocaleString()} birds
            </p>
          </div>

          {/* Card 2: Farm Break-Even vs Market */}
          <div className="p-3.5 rounded-2xl bg-slate-950/65 border border-slate-800 space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="font-semibold flex items-center gap-1.5">
                <Scale className="w-3.5 h-3.5 text-amber-300" /> Break-Even Cost
              </span>
              <span className="text-[10px] text-slate-500">
                Cost ৳{Math.round(farmComp.projectedTotalCost).toLocaleString()}
              </span>
            </div>
            <div className="text-lg font-extrabold text-slate-100">
              ৳{Number(farmComp.breakEvenPricePerKg).toFixed(2)}
              <span className="text-xs font-normal text-slate-400"> / kg</span>
            </div>
            {farmComp.todayVsMarket && (
              <p className={`text-[11px] font-semibold ${farmComp.todayVsMarket.marginAboveBreakEvenBdt >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                Today is {farmComp.todayVsMarket.marginAboveBreakEvenBdt >= 0 ? '+' : ''}৳{farmComp.todayVsMarket.marginAboveBreakEvenBdt}/kg ({farmComp.todayVsMarket.marginAboveBreakEvenPct >= 0 ? '+' : ''}{farmComp.todayVsMarket.marginAboveBreakEvenPct}%) vs cost
              </p>
            )}
          </div>

          {/* Card 3: Target Harvest Date Comparison */}
          {farmComp.harvestVsMarket && (
            <div className="p-3.5 rounded-2xl bg-slate-950/65 border border-slate-800 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span className="font-semibold flex items-center gap-1.5">
                  <Target className="w-3.5 h-3.5 text-emerald-400" /> Harvest ({farmComp.harvestVsMarket.date})
                </span>
                <button
                  type="button"
                  onClick={handleJumpHarvest}
                  className="text-[10px] text-emerald-400 hover:underline font-semibold"
                >
                  View
                </button>
              </div>
              <div className={`text-lg font-extrabold ${farmComp.harvestVsMarket.farmProfitAtMarket >= 0 ? 'text-emerald-300' : 'text-rose-400'}`}>
                ৳{Math.round(farmComp.harvestVsMarket.farmProfitAtMarket).toLocaleString()}
              </div>
              <p className="text-[11px] text-slate-400">
                ML Price: <strong className="text-slate-200">৳{farmComp.harvestVsMarket.marketPricePerKg}/kg</strong> ({farmComp.harvestVsMarket.profitDiffVsPlan >= 0 ? '+' : ''}৳{Math.round(farmComp.harvestVsMarket.profitDiffVsPlan).toLocaleString()} vs plan)
              </p>
            </div>
          )}

          {/* Card 4: Optimal Sell Window */}
          {farmComp.bestSellDay && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/35 space-y-1">
              <div className="flex items-center justify-between text-[11px] text-emerald-300">
                <span className="font-bold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5" /> Best Sell Day
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedDate(farmComp.bestSellDay.date);
                    setSelectedMonth(farmComp.bestSellDay.date.slice(0, 7));
                  }}
                  className="text-[10px] text-emerald-300 hover:underline font-bold"
                >
                  Select
                </button>
              </div>
              <div className="text-lg font-extrabold text-white">
                {farmComp.bestSellDay.date}
              </div>
              <p className="text-[11px] text-emerald-200/90">
                ৳{farmComp.bestSellDay.marketPricePerKg}/kg → Profit <strong>৳{Math.round(farmComp.bestSellDay.farmProfitAtMarket).toLocaleString()}</strong>
                {farmComp.bestSellDay.gainVsToday !== 0 && (
                  <span> ({farmComp.bestSellDay.gainVsToday >= 0 ? '+' : ''}৳{Math.round(farmComp.bestSellDay.gainVsToday).toLocaleString()} vs today)</span>
                )}
              </p>
            </div>
          )}
        </div>
      )}

      {/* ── Controls & Legend ── */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
        {/* Color Mode Switcher + Legend */}
        <div className="flex flex-wrap items-center gap-2.5 text-[11px]">
          {farmComp && (
            <div className="inline-flex rounded-xl bg-slate-950 border border-slate-800 p-1">
              <button
                type="button"
                onClick={() => setCalendarMode('farm')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-all ${
                  effectiveMode === 'farm'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Farm Profit Signal
              </button>
              <button
                type="button"
                onClick={() => setCalendarMode('market')}
                className={`px-2.5 py-1 rounded-lg font-bold transition-all ${
                  effectiveMode === 'market'
                    ? 'bg-emerald-500 text-slate-950'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Market ML Trend
              </button>
            </div>
          )}

          {effectiveMode === 'farm' ? (
            <>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-semibold">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                Green: Beats Target / High Margin
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400/15 border border-amber-400/40 text-amber-300 font-semibold">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                Yellow: Profitable (&lt; Target)
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 font-semibold">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-400" />
                Red: Loss Risk (&lt; Break-Even)
              </span>
            </>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 font-semibold">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                Green: Increasing (&gt; +{data.dodThresholdValue}%)
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-400/15 border border-amber-400/40 text-amber-300 font-semibold">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
                Yellow: Stable (±{data.dodThresholdValue}%)
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 font-semibold">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-400" />
                Red: Decreasing (&lt; -{data.dodThresholdValue}%)
              </span>
            </>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={handleJumpToday}
            className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold transition-colors"
          >
            Jump to Today
          </button>
          {onOpenYourFarm && (
            <button
              type="button"
              onClick={onOpenYourFarm}
              className="px-3 py-1.5 rounded-xl bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/35 text-xs font-semibold transition-colors"
            >
              Adjust Farm Costs
            </button>
          )}
          <button
            type="button"
            onClick={() => loadCalendar(true)}
            disabled={refreshing}
            className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/35 text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Running ML...' : 'Refresh ML'}</span>
          </button>
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 text-xs font-semibold transition-colors"
          >
            {expanded ? 'Hide Calendar' : 'Show Calendar'}
          </button>
        </div>
      </div>

      {/* ── Calendar Grid & Selected Day Inspector ── */}
      {expanded && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Calendar Panel */}
          <div className="xl:col-span-8 rounded-2xl bg-slate-950/60 border border-slate-800 p-4 space-y-4">
            {/* Month Navigator */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!canPrev}
                  onClick={() => canPrev && setSelectedMonth(availableMonths[monthIdx - 1])}
                  className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed"
                  aria-label="Previous month"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <select
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(e.target.value)}
                  className="bg-slate-900 border border-slate-700 rounded-xl px-3.5 py-2 text-xs sm:text-sm font-bold text-slate-100 focus:outline-none focus:border-emerald-500"
                >
                  {availableMonths.map((ym) => (
                    <option key={ym} value={ym}>
                      {formatMonthLabel(ym)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!canNext}
                  onClick={() => canNext && setSelectedMonth(availableMonths[monthIdx + 1])}
                  className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:bg-slate-800 disabled:opacity-35 disabled:cursor-not-allowed"
                  aria-label="Next month"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>

              {/* Monthly Summary Pills */}
              <div className="flex items-center gap-2 text-[11px] text-slate-300 flex-wrap">
                <span className="px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 font-bold">
                  {monthStats.green} Green
                </span>
                <span className="px-2 py-1 rounded-lg bg-amber-400/15 text-amber-300 font-bold">
                  {monthStats.yellow} Yellow
                </span>
                <span className="px-2 py-1 rounded-lg bg-rose-500/15 text-rose-300 font-bold">
                  {monthStats.red} Red
                </span>
                {monthStats.avg && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-800 text-slate-300">
                    Avg: <strong className="text-white">৳{monthStats.avg}</strong>
                  </span>
                )}
              </div>
            </div>

            {/* Weekday Header */}
            <div className="grid grid-cols-7 gap-1.5 text-center">
              {WEEKDAYS.map((dayName, idx) => (
                <div
                  key={dayName}
                  className={`py-1.5 text-[11px] font-bold uppercase tracking-wider ${
                    idx === 5 || idx === 6 ? 'text-amber-300/80' : 'text-slate-400'
                  }`}
                >
                  {dayName}
                </div>
              ))}
            </div>

            {/* Days Matrix */}
            <div className="grid grid-cols-7 gap-1.5">
              {calendarCells.map((cell) => {
                if (cell.empty) {
                  return <div key={cell.key} className="h-20 sm:h-24 rounded-xl bg-slate-900/25 border border-slate-900/60" />;
                }

                const entry = cell.entry;
                if (!entry) {
                  return (
                    <div
                      key={cell.key}
                      className="h-20 sm:h-24 rounded-xl bg-slate-900/40 border border-slate-800/60 p-1.5 flex flex-col justify-between text-slate-600"
                    >
                      <span className="text-[11px] font-semibold">{cell.day}</span>
                      <span className="text-[10px] self-end">—</span>
                    </div>
                  );
                }

                const style = styleMap[getColorKey(entry)] || styleMap.yellow;
                const isToday = entry.date === data.todayDate || entry.date === todayEntry?.date;
                const isHarvest = Boolean(entry.is_harvest_date);
                const isSelected = entry.date === selectedDate;

                return (
                  <button
                    key={cell.key}
                    type="button"
                    onClick={() => setSelectedDate(entry.date)}
                    className={`h-20 sm:h-24 rounded-xl border p-1.5 sm:p-2 flex flex-col justify-between text-left transition-all cursor-pointer relative ${style.cell} ${
                      isSelected ? 'ring-2 ring-white shadow-lg scale-[1.02] z-10' : ''
                    } ${isToday && !isSelected ? 'ring-2 ring-emerald-400/80' : ''}`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span className="text-[11px] sm:text-xs font-extrabold">{cell.day}</span>
                      <span className={`w-2 h-2 rounded-full ${style.dot}`} />
                    </div>

                    <div className="flex flex-wrap gap-0.5">
                      {isToday && (
                        <span className="text-[8px] sm:text-[9px] font-black uppercase tracking-tight px-1 py-0.5 rounded bg-slate-950/85 text-emerald-300">
                          Today
                        </span>
                      )}
                      {isHarvest && (
                        <span className="text-[8px] sm:text-[9px] font-black uppercase tracking-tight px-1 py-0.5 rounded bg-cyan-950/90 text-cyan-300 border border-cyan-500/40">
                          Harvest
                        </span>
                      )}
                    </div>

                    <div className="w-full space-y-0.5">
                      <div className="flex items-baseline justify-between w-full gap-0.5">
                        <span className="text-[11px] sm:text-xs font-black text-white">
                          ৳{Math.round(entry.predicted_price)}
                        </span>
                        <span className="hidden sm:inline text-[9px] font-semibold opacity-85">
                          {entry.dod_change_pct >= 0 ? '+' : ''}{Number(entry.dod_change_pct).toFixed(1)}%
                        </span>
                      </div>
                      {effectiveMode === 'farm' && entry.farm_profit_at_market != null && (
                        <div className="hidden sm:block text-[9px] font-bold truncate opacity-95">
                          {formatCompactBDT(entry.farm_profit_at_market)}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Day Details Panel */}
          <div className="xl:col-span-4 rounded-2xl bg-slate-950/70 border border-slate-800 p-5 flex flex-col justify-between space-y-5">
            {activeEntry ? (
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
                  <div>
                    <p className="text-[11px] uppercase tracking-wider font-semibold text-slate-400">
                      {activeEntry.is_historical ? 'Recorded Market Value' : 'ML Forecasted Market Value'}
                    </p>
                    <h4 className="text-lg font-extrabold text-slate-100 mt-0.5 flex items-center gap-2">
                      <span>{activeEntry.date}</span>
                      {activeEntry.is_harvest_date && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">
                          Harvest
                        </span>
                      )}
                    </h4>
                    <p className="text-xs text-slate-400">{activeEntry.day_of_week}</p>
                  </div>
                  <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${activeStyle.badge}`}>
                    <ActiveIcon className="w-3.5 h-3.5" />
                    {activeStyle.shortLabel}
                  </span>
                </div>

                {/* Price & Farm Comparison Box */}
                <div className="p-4 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-2">
                  <div className="flex items-baseline justify-between">
                    <span className="text-xs text-slate-400">Market ML Price</span>
                    <span className="text-2xl font-black text-white">
                      ৳{Number(activeEntry.predicted_price).toFixed(2)}
                      <span className="text-xs font-normal text-slate-400"> / {data.unit}</span>
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Day-over-Day (Market)</span>
                    <span className={`font-bold ${MARKET_COLOR_STYLES[activeEntry.calendar_color]?.accent || 'text-slate-200'}`}>
                      {activeEntry.dod_change_bdt >= 0 ? '+' : ''}৳{Number(activeEntry.dod_change_bdt).toFixed(2)} ({activeEntry.dod_change_pct >= 0 ? '+' : ''}{Number(activeEntry.dod_change_pct).toFixed(2)}%)
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400">Expected Range</span>
                    <span className="font-semibold text-slate-200">
                      ৳{Number(activeEntry.approx_range_low).toFixed(2)} – ৳{Number(activeEntry.approx_range_high).toFixed(2)}
                    </span>
                  </div>

                  {farmComp && activeEntry.farm_profit_at_market != null && (
                    <div className="pt-2.5 mt-2 border-t border-slate-800 space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-300 font-semibold">Farm Profit at This Price</span>
                        <span className={`font-extrabold ${activeEntry.farm_profit_at_market >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          ৳{Math.round(activeEntry.farm_profit_at_market).toLocaleString()}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">vs. Farm Target (৳{farmComp.plannedSalePricePerKg}/kg)</span>
                        <span className={`font-semibold ${activeEntry.profit_diff_vs_plan >= 0 ? 'text-emerald-400' : 'text-amber-300'}`}>
                          {activeEntry.profit_diff_vs_plan >= 0 ? '+' : ''}৳{Math.round(activeEntry.profit_diff_vs_plan).toLocaleString()}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">vs. Break-Even (৳{farmComp.breakEvenPricePerKg}/kg)</span>
                        <span className={`font-semibold ${activeEntry.margin_above_breakeven_bdt >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {activeEntry.margin_above_breakeven_bdt >= 0 ? '+' : ''}৳{activeEntry.margin_above_breakeven_bdt}/kg
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-slate-400">Farm Signal</span>
                        <span className={`font-bold text-right ${FARM_COLOR_STYLES[activeEntry.farm_calendar_color]?.accent || 'text-slate-200'}`}>
                          {activeEntry.farm_signal}
                        </span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Direction Classifier Probabilities */}
                {activeEntry.probabilities && (
                  <div className="space-y-2.5">
                    <p className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-emerald-400" />
                      Market ML Movement Probabilities
                    </p>
                    {[
                      { key: 'Increasing', label: 'Green (Price Rising)', bar: 'bg-emerald-500' },
                      { key: 'Unchanged', label: 'Yellow (Stable)', bar: 'bg-amber-400' },
                      { key: 'Decreasing', label: 'Red (Price Falling)', bar: 'bg-rose-500' }
                    ].map(({ key, label, bar }) => {
                      const pct = Math.round((activeEntry.probabilities[key] || 0) * 100);
                      return (
                        <div key={key} className="space-y-1">
                          <div className="flex justify-between text-[11px]">
                            <span className="text-slate-300">{label}</span>
                            <span className="font-bold text-slate-200">{pct}%</span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-900 overflow-hidden border border-slate-800">
                            <div className={`h-full ${bar} rounded-full`} style={{ width: `${pct}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-400">Select any day on the calendar to inspect market value details.</p>
            )}

            {/* Month Price Range & Warning */}
            <div className="space-y-2 pt-3 border-t border-slate-800 text-[11px] text-slate-400">
              {monthStats.min && monthStats.max && (
                <div className="flex justify-between text-slate-300">
                  <span>{formatMonthLabel(selectedMonth)} Range:</span>
                  <span className="font-bold">৳{monthStats.min} – ৳{monthStats.max}</span>
                </div>
              )}
              <div className="flex items-start gap-2 p-2.5 rounded-xl bg-slate-900/70 border border-slate-800/80 text-[10px] leading-relaxed text-slate-400">
                <Info className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                <span>
                  Origin: {data.originDate} (৳{data.originPrice}/kg). {data.warning}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
