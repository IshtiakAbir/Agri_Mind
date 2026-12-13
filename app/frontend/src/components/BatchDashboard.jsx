import { createPortal } from 'react-dom';
/**
 * =============================================================================
 * Module: Unified Batch Dashboard (Full Flock Operations Hub)
 * Component: /app/frontend/src/components/BatchDashboard.jsx
 * Description: Combines Farm & Batch selection, real-time StatusBanner,
 *              AgeEnvironmentCard, DailyCheckInCard, GuidanceBox,
 *              MilestoneTimeline, Rolling Profit Forecast, and Batch Closeout.
 * =============================================================================
 */

import React, { useState, useContext } from 'react';
import {
  Bird,
  TrendingUp,
  DollarSign,
  Calendar,
  AlertTriangle,
  RefreshCw,
  Plus,
  ChevronDown,
  Archive,
  Sparkles,
  Layers,
  Clock,
  ShieldCheck,
  Activity,
  ArrowUpRight,
  Info
} from 'lucide-react';
import { BatchContext, computeClientProfitForecast } from '../context/BatchContext';
import { AuthContext } from '../context/AuthContext';
import StatusBanner from './StatusBanner';
import AgeEnvironmentCard from './AgeEnvironmentCard';
import GuidanceBox from './GuidanceBox';
import BatchWizard from './BatchWizard';
import BatchCloseModal from './BatchCloseModal';
import PoultryBatchDashboard from './PoultryBatchDashboard';
import MortalityRiskMeter from './MortalityRiskMeter';
import OperatingDateControl from './OperatingDateControl';
import ErrorBoundary from './ErrorBoundary';
import FarmMarketComparisonBox from './FarmMarketComparisonBox';

export default function BatchDashboard({ activeFarmId, setActiveFarmId, onOpenMarketCalendar = null }) {
  const {
    batches,
    activeBatchId,
    activeBatch,
    dashboardData,
    loading,
    operatingDate,
    selectBatch,
    refreshActiveBatch
  } = useContext(BatchContext);

  const { language } = useContext(AuthContext);
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);

  const [railActive, setRailActive] = useState('batch-overview');

  React.useEffect(() => {
    const ids = [
      'batch-overview',
      'batch-risk',
      'batch-daily',
      'batch-calendar',
      'batch-events',
      'batch-finance',
      'batch-guidance',
      'batch-management'
    ];

    let frame = 0;

    const updateActive = () => {
      const sections = ids
        .map(id => ({
          id,
          element: document.getElementById(id)
        }))
        .filter(x => x.element)
        .map(x => ({
          id: x.id,
          top: x.element.getBoundingClientRect().top
        }))
        .sort((a,b) => a.top - b.top);

      if (!sections.length) return;

      const passed = sections.filter(x => x.top <= 140);

      setRailActive(
        passed.length
          ? passed[passed.length - 1].id
          : sections[0].id
      );
    };

    const onScroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(updateActive);
    };

    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onScroll);
    updateActive();

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onScroll);
    };
  }, [activeBatchId, loading]);


  // If no batches exist for farmer
  if (!loading && batches.length === 0) {
    return (
      <div className="space-y-6 animate-fadeIn">
        <div className="p-8 sm:p-12 rounded-3xl bg-gradient-to-b from-slate-900 via-slate-900 to-slate-950 border border-slate-800 text-center space-y-5">
          <div className="w-16 h-16 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 mx-auto flex items-center justify-center shadow-lg shadow-emerald-950/40">
            <Bird className="w-8 h-8 text-emerald-400" />
          </div>
          <div className="max-w-md mx-auto space-y-2">
            <h2 className="text-xl sm:text-2xl font-bold text-slate-100">
              No Active Poultry Flocks
            </h2>
            <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
              Start tracking flock growth, microclimate alerts, vaccination schedules,
              and rolling profit forecasts from day 0 to harvest.
            </p>
          </div>
          <div>
            <button
              onClick={() => setIsWizardOpen(true)}
              className="px-6 py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-bold text-sm inline-flex items-center gap-2 shadow-xl shadow-emerald-950/60 transition-all hover:scale-[1.02]"
            >
              <Plus className="w-4 h-4" />
              Onboard First Flock Batch
            </button>
          </div>
        </div>

        <BatchWizard
          isOpen={isWizardOpen}
          onClose={() => setIsWizardOpen(false)}
          defaultFarmId={activeFarmId}
        />
      </div>
    );
  }

  const currentBatch = activeBatch || batches[0];
  const evaluation = dashboardData?.evaluation || {
    status: dashboardData?.status || 'Looks Good',
    reasons: dashboardData?.reasons || []
  };
  const weather = dashboardData?.weather || null;
  const metrics = dashboardData?.metrics || {};
  const stage = dashboardData?.stage || {};
  const tasksDue = dashboardData?.tasksDue || [];
  const alerts = dashboardData?.alerts || [];
  const latestForecast = (currentBatch?.latestForecast?.predictedProfit != null && currentBatch?.latestForecast?.projectedTotalCost != null)
    ? currentBatch.latestForecast
    : computeClientProfitForecast(currentBatch);

  return (
    <div className="batch-ui-v2 min-w-0 space-y-6 animate-fadeIn pb-12">
      {/* ─── Header & Top Control Bar ─── */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-4 p-4 rounded-2xl bg-slate-900/80 border border-slate-800">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center shrink-0">
            <Bird className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
              Active Flock Batch
            </span>
            <div className="relative mt-0.5">
              <select
                value={activeBatchId || ''}
                onChange={(e) => selectBatch(e.target.value)}
                className="appearance-none bg-slate-950 border border-slate-800 text-slate-100 font-bold text-xs sm:text-sm rounded-xl py-1.5 pl-3 pr-8 focus:outline-none focus:border-emerald-500 transition-colors"
              >
                {batches.map((b) => (
                  <option key={b._id} value={b._id}>
                    {b.batchName} ({b.chickenType} • Day {b._id === currentBatch?._id ? (currentBatch.currentAge ?? b.currentAge ?? 0) : (b.currentAge ?? b.currentAgeDays ?? 0)} • {b.status})
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => refreshActiveBatch()}
            title="Refresh flock telemetry"
            className="p-2.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 text-xs transition-colors cursor-pointer"
          >
            <RefreshCw className="w-4 h-4 text-emerald-400" />
          </button>



          <button
            onClick={() => setIsWizardOpen(true)}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 shadow-md shadow-emerald-950/40 transition-all cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New Flock
          </button>
        </div>
      </div>

      {/* ─── Manual Farm Operating Date Control ─── */}
      <OperatingDateControl batch={currentBatch} />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-emerald-400">
            Farm workspace
          </p>
          <h2 className="mt-1 text-2xl font-bold text-slate-100 sm:text-3xl">
            Batch Operations
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            Monitor flock health, daily operations and financial performance.
          </p>
        </div>
        <span className="text-xs text-slate-500">
          {currentBatch?.batchName || 'Flock Batch'}
        </span>
      </div>


      <style>{`
        .batch-floating-rail-v5 {
          position: fixed;
          left: 14px;
          top: 50%;
          transform: translateY(-50%);
          width: 58px;
          padding: 6px;
          background: #0f172a;
          border: 1px solid #334155;
          border-radius: 18px;
          box-shadow: 0 12px 32px rgba(0,0,0,.35);
          z-index: 45;
        }

        .batch-floating-nav {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 5px;
        }

        .batch-floating-button {
          position: relative;
          display: flex;
          justify-content: center;
          align-items: center;
          width: 44px;
          height: 44px;
          border-radius: 12px;
          border: 1px solid transparent;
          color: #94a3b8;
          cursor: pointer;
          transition: background 180ms, color 180ms;
        }

        .batch-floating-button:hover,
        .batch-floating-button:focus-visible {
          background: rgba(16,185,129,.12);
          color: #34d399;
          border-color: rgba(16,185,129,.3);
        }

        .batch-floating-button[aria-current="location"] {
          background: #064e3b;
          color: #6ee7b7;
          border-color: #047857;
        }

        .batch-floating-tooltip {
          position: absolute;
          left: calc(100% + 14px);
          top: 50%;
          transform: translate(6px,-50%);
          background: #172334;
          color: #f1f5f9;
          border: 1px solid #334155;
          padding: 9px 14px;
          border-radius: 10px;
          font-size: 12px;
          font-weight: 600;
          white-space: nowrap;
          opacity: 0;
          visibility: hidden;
          pointer-events: none;
          transition: all 160ms ease;
          box-shadow: 0 8px 20px rgba(0,0,0,.35);
        }

        .batch-floating-button:hover .batch-floating-tooltip,
        .batch-floating-button:focus-visible .batch-floating-tooltip {
          opacity: 1;
          visibility: visible;
          transform: translate(0,-50%);
        }

        @media (min-width: 768px) {
          .batch-ui-v2 {
            margin-left: 76px;
            min-width: 0;
          }
        }

        @media (max-height: 560px) {
          .batch-floating-button {
            height: 32px;
          }

          .batch-floating-nav {
            gap: 2px;
          }
        }

        @media (max-width: 767px) {
          .batch-floating-rail-v5 {
            top: auto;
            bottom: 12px;
            left: 50%;
            transform: translateX(-50%);
            width: max-content;
            max-width: calc(100vw - 20px);
          }

          .batch-floating-nav {
            flex-direction: row;
            gap: 2px;
          }

          .batch-floating-button {
            width: 34px;
            height: 38px;
          }

          .batch-floating-tooltip {
            display: none;
          }

          .batch-ui-v2 {
            padding-bottom: 100px;
          }
        }

        @media (prefers-reduced-motion: reduce) {
          .batch-floating-button,
          .batch-floating-tooltip {
            transition: none;
          }
        }

        @media (min-width: 768px) {
          .batch-permanent-rail-v6 {
            position: fixed !important;
            left: 16px !important;
            top: 100px !important;
            bottom: auto !important;
            transform: none !important;
            width: 64px;
            padding: 8px 6px;
            border-radius: 16px;
            z-index: 50;
            background: #101827;
            border: 1px solid #28374b;
          }

          .batch-permanent-rail-v6 .batch-floating-nav {
            gap: 8px;
          }

          .batch-permanent-rail-v6 .batch-floating-button {
            width: 46px;
            height: clamp(28px, 6.2vh, 46px);
          }

          .batch-ui-v2 {
            margin-left: 80px;
          }
        }

        @media (max-height: 650px) and (min-width: 768px) {
          .batch-permanent-rail-v6 {
            top: 70px !important;
          }

          .batch-permanent-rail-v6 .batch-floating-nav {
            gap: 2px;
          }

          .batch-permanent-rail-v6 .batch-floating-button {
            height: 32px;
          }
        }

`}</style>

      {createPortal(
<aside className="batch-floating-rail-v5 batch-permanent-rail-v6">
        <nav aria-label="Batch sections"
          className="batch-floating-nav">

          {[
            ['batch-overview', 'Overview', Layers],
            ['batch-risk', 'AI Risk Assessment', ShieldCheck],
            ['batch-daily', 'Daily Operations', Activity],
            ['batch-calendar', 'Calendar', Calendar],
            ['batch-events', 'Upcoming Events', Clock],
            ['batch-finance', 'Finance', TrendingUp],
            ['batch-guidance', 'Guidance', Info],
            ['batch-management', 'Management', Archive]
          ].map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              aria-label={label}
              aria-current={railActive === id ? 'location' : undefined}
              className="batch-floating-button"
              onClick={() => {
                setRailActive(id);
                document.getElementById(id)?.scrollIntoView({
                  behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
                  block: 'start'
                });
              }}
            >
              <Icon className="w-5 h-5" />
              <span className="batch-floating-tooltip"
                aria-hidden="true">
                {label}
              </span>
            </button>
          ))}
        </nav>
      </aside>,
 document.body
)}



      {/* ─── Real-time Status Banner ─── */}
      <ErrorBoundary fallbackTitle="Status Banner Unavailable">
        <StatusBanner
          batchId={currentBatch?._id}
          initialEvaluation={evaluation}
          weatherAlerts={alerts}
        />
      </ErrorBoundary>

      {/* ─── Core Calendar-Driven Daily Check-in & Predictive Reminders System ─── */}

      <section id="batch-overview" className="scroll-mt-24 space-y-3">
        <div>
          <h3 className="text-base font-bold text-slate-100">Flock Overview</h3>
          <p className="text-xs text-slate-400">Current recorded batch statistics</p>
        </div>

        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            {
              label: 'Live Birds',
              value: metrics.liveBirds ?? (
                currentBatch?.initialChickens != null &&
                currentBatch?.cumulativeMortality != null
                  ? Math.max(0, currentBatch.initialChickens - currentBatch.cumulativeMortality)
                  : null
              ),
              Icon: Bird,
              color: 'text-emerald-400'
            },
            {
              label: 'Initial Flock',
              value: currentBatch?.initialChickens,
              Icon: Layers,
              color: 'text-sky-400'
            },
            {
              label: 'Recorded Mortality',
              value: currentBatch?.cumulativeMortality,
              Icon: Activity,
              color: 'text-amber-400'
            },
            {
              label: 'Recorded Feed (kg)',
              value: currentBatch?.cumulativeFeedKg,
              Icon: TrendingUp,
              color: 'text-teal-400'
            }
          ].map(({label, value, Icon, color}) => (
            <div key={label}
              className="min-w-0 rounded-2xl border border-slate-800 bg-slate-900 p-4 sm:p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-400">{label}</span>
                <Icon className={`h-5 w-5 shrink-0 ${color}`} />
              </div>
              <p className={`break-words text-xl font-bold sm:text-2xl ${color}`}>
                {value == null ? 'Not recorded' : Number(value).toLocaleString()}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section id="batch-risk" className="min-w-0 scroll-mt-24">
        <ErrorBoundary fallbackTitle="Mortality Risk Meter Unavailable">
        <MortalityRiskMeter
          batch={currentBatch}
          dashboardData={dashboardData}
          weather={weather}
        />
      </ErrorBoundary>
      </section>

      <div className="space-y-1">
        <h3 className="text-lg font-bold text-slate-100">Daily Farm Operations</h3>
        <p className="text-xs text-slate-400">
          Track daily consumption, flock records and scheduled activities.
        </p>
      </div>

      <ErrorBoundary fallbackTitle="Flock Calendar & Check-in System Unavailable">
        <PoultryBatchDashboard
          batch={currentBatch}
          dashboardData={dashboardData}
          onRefresh={refreshActiveBatch}
        />
      </ErrorBoundary>

      {/* ─── Environmental Telemetry & Rolling Profit Forecast ─── */}
      <div id="batch-finance" className="grid min-w-0 scroll-mt-24 grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <ErrorBoundary fallbackTitle="Flock Environment Card Unavailable">
            <AgeEnvironmentCard
              batch={currentBatch}
              dashboardData={dashboardData}
              weather={weather}
            />
          </ErrorBoundary>
        </div>

        {/* Rolling Profit Forecast Card */}
        <ErrorBoundary fallbackTitle="Profit Forecast Unavailable">
          <div className="p-5 rounded-3xl bg-slate-900 border border-slate-800 flex flex-col justify-between space-y-4 h-full">
            <div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
                    <TrendingUp className="w-4 h-4" />
                  </div>
                  <div>
                    <h4 className="font-bold text-xs sm:text-sm text-slate-100 flex items-center gap-1.5">
                      Profit Forecast
                      {latestForecast?.isStale && (
                        <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 font-normal">
                          Stale
                        </span>
                      )}
                    </h4>
                    <p className="text-[10px] text-slate-400">Live cost &amp; mortality projection</p>
                  </div>
                </div>
                <Sparkles className="w-4 h-4 text-emerald-400 opacity-60" />
              </div>

              <div className="mt-4 space-y-2">
                <div className={`text-2xl sm:text-3xl font-extrabold ${(latestForecast?.predictedProfit ?? 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  ৳ {Math.round(latestForecast?.predictedProfit ?? 0).toLocaleString()}
                </div>
                <p className="text-[11px] text-slate-400">
                  Projected Range:{' '}
                  <span className="text-slate-200 font-semibold">
                    {latestForecast?.low != null && latestForecast?.high != null
                      ? `৳ ${Math.round(latestForecast.low).toLocaleString()} – ৳ ${Math.round(latestForecast.high).toLocaleString()}`
                      : '±8% based on live costs & survival'}
                  </span>
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-800/80 space-y-1.5 text-[11px]">
              <div className="flex justify-between text-slate-400">
                <span>Flock Purchase Cost</span>
                <span className="text-slate-200 font-medium">৳{Math.round(latestForecast?.flockPurchaseCost ?? currentBatch?.flockPurchaseCost ?? 0).toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Feed Costs Spent</span>
                <span className="text-slate-200 font-medium">৳{Math.round(latestForecast?.feedCostToDate ?? currentBatch?.cumulativeFeedCost ?? 0).toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Medicine Costs Spent</span>
                <span className="text-slate-200 font-medium">৳{Math.round(latestForecast?.medicineCostToDate ?? currentBatch?.cumulativeMedicineCost ?? 0).toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Mortality Rate</span>
                <span className={`font-semibold ${(latestForecast?.mortalityRatePct ?? 0) > 5 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {latestForecast?.mortalityRatePct ?? 0}% ({currentBatch?.cumulativeMortality || 0}/{currentBatch?.initialChickens || 0})
                </span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Projected Total Cost</span>
                <span className="text-slate-200 font-medium">৳{Math.round(latestForecast?.projectedTotalCost ?? 0).toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-slate-400">
                <span>Projected Revenue</span>
                <span className="text-slate-200 font-medium">৳{Math.round(latestForecast?.projectedRevenue ?? 0).toLocaleString()}</span>
              </div>
              <div className="flex justify-between text-slate-400 pt-1 border-t border-slate-800/60">
                <span>Total Spent To Date</span>
                <span className="text-amber-300 font-semibold">৳{Math.round(latestForecast?.totalSpentToDate ?? 0).toLocaleString()}</span>
              </div>

              <FarmMarketComparisonBox
                batch={currentBatch}
                operatingDate={operatingDate}
                onOpenMarketCalendar={onOpenMarketCalendar}
              />
            </div>
          </div>
        </ErrorBoundary>
      </div>

      {/* ─── Experimental 7-Day AI Mortality Risk Meter ─── */}




      {/* ─── Lifecycle Guidance Advice ─── */}
      <div>
        <div id="batch-guidance" className="scroll-mt-24" />
        <ErrorBoundary fallbackTitle="Lifecycle Guidance Unavailable">
          <GuidanceBox
            stage={stage}
            batch={currentBatch}
            tasksDue={tasksDue}
          />
        </ErrorBoundary>
      </div>

      {/* ─── Modals ─── */}
      <BatchWizard
        isOpen={isWizardOpen}
        onClose={() => setIsWizardOpen(false)}
        defaultFarmId={activeFarmId}
        onBatchCreated={() => refreshActiveBatch()}
      />


      <section id="batch-management"
        className="scroll-mt-24 rounded-2xl border border-slate-800 bg-slate-900 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-slate-100">Batch Management</h3>
            <p className="mt-1 text-xs text-slate-400">
              Manage the final stage of this flock lifecycle.
            </p>
          </div>
          {currentBatch?.status === 'Active' && (
            <button
              onClick={() => setIsCloseModalOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5" />
              Close Batch
            </button>
          )}
        </div>
      </section>

<BatchCloseModal
        batch={currentBatch}
        isOpen={isCloseModalOpen}
        onClose={() => setIsCloseModalOpen(false)}
        onBatchClosed={() => refreshActiveBatch()}
      />
    </div>
  );
}
