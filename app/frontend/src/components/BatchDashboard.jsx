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
import ErrorBoundary from './ErrorBoundary';

export default function BatchDashboard({ activeFarmId, setActiveFarmId }) {
  const {
    batches,
    activeBatchId,
    activeBatch,
    dashboardData,
    loading,
    selectBatch,
    refreshActiveBatch
  } = useContext(BatchContext);

  const { language } = useContext(AuthContext);
  const [isWizardOpen, setIsWizardOpen] = useState(false);
  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);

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
  const profitProgress = dashboardData?.profitProgress || [];
  const latestForecast = (currentBatch?.latestForecast?.predictedProfit != null && currentBatch?.latestForecast?.projectedTotalCost != null)
    ? currentBatch.latestForecast
    : computeClientProfitForecast(currentBatch);

  return (
    <div className="space-y-6 animate-fadeIn pb-12">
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
                    {b.batchName} ({b.chickenType} • Day {b.currentAge ?? b.currentAgeDays ?? 0} • {b.status})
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
          
          {currentBatch?.status === 'Active' && (
            <button
              onClick={() => setIsCloseModalOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5" />
              Close Batch
            </button>
          )}

          <button
            onClick={() => setIsWizardOpen(true)}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 shadow-md shadow-emerald-950/40 transition-all cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New Flock
          </button>
        </div>
      </div>

      {/* ─── Real-time Status Banner ─── */}
      <ErrorBoundary fallbackTitle="Status Banner Unavailable">
        <StatusBanner
          batchId={currentBatch?._id}
          initialEvaluation={evaluation}
          weatherAlerts={alerts}
        />
      </ErrorBoundary>

      {/* ─── Core Calendar-Driven Daily Check-in & Predictive Reminders System ─── */}
      <ErrorBoundary fallbackTitle="Flock Calendar & Check-in System Unavailable">
        <PoultryBatchDashboard
          batch={currentBatch}
          dashboardData={dashboardData}
          onRefresh={refreshActiveBatch}
        />
      </ErrorBoundary>

      {/* ─── Environmental Telemetry & Rolling Profit Forecast ─── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 pt-2">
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
            </div>
          </div>
        </ErrorBoundary>
      </div>

      {/* ─── Everyday Profit Prediction Progress ─── */}
      <ErrorBoundary fallbackTitle="Profit Progress Unavailable">
        <div className="p-5 sm:p-6 rounded-3xl bg-slate-900 border border-slate-800 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400">
                <Activity className="w-4 h-4" />
              </div>
              <div>
                <h4 className="font-bold text-sm text-slate-100">
                  Everyday Profit Prediction Progress
                </h4>
                <p className="text-[11px] text-slate-400">
                  Tracks how daily mortality, feed costs, medicine costs, and flock purchase investment shift your predicted profit each day.
                </p>
              </div>
            </div>
            <span className="text-[11px] font-mono text-slate-400 bg-slate-950 border border-slate-800 px-3 py-1 rounded-xl self-start sm:self-center">
              {profitProgress.length} {profitProgress.length === 1 ? 'entry' : 'entries'}
            </span>
          </div>

          {profitProgress.length > 0 ? (
            <div className="space-y-4">
              {/* Visual Day-by-Day Bar Progress */}
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-7 gap-2.5">
                {profitProgress.slice(-14).map((entry, idx, arr) => {
                  const prevProfit = idx > 0 ? arr[idx - 1].predictedProfit : entry.predictedProfit;
                  const delta = entry.predictedProfit - prevProfit;
                  const maxAbs = Math.max(1, ...arr.map(e => Math.abs(e.predictedProfit || 0)));
                  const barPct = Math.max(12, Math.min(100, Math.round((Math.abs(entry.predictedProfit || 0) / maxAbs) * 100)));

                  return (
                    <div
                      key={`${entry.logDay}-${idx}`}
                      className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800 flex flex-col justify-between space-y-2"
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-bold text-indigo-300">Day {entry.ageOnDay ?? 0}</span>
                        <span className="text-slate-500 font-mono">{entry.logDay?.slice(5)}</span>
                      </div>

                      <div className="h-12 flex items-end">
                        <div
                          className={`w-full rounded-lg transition-all ${entry.predictedProfit >= 0 ? 'bg-gradient-to-t from-emerald-600/80 to-emerald-400/90' : 'bg-gradient-to-t from-rose-600/80 to-rose-400/90'}`}
                          style={{ height: `${barPct}%` }}
                        />
                      </div>

                      <div>
                        <div className={`text-xs font-extrabold ${entry.predictedProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          ৳{Math.round(entry.predictedProfit || 0).toLocaleString()}
                        </div>
                        <div className="text-[9px] text-slate-400 mt-0.5">
                          {entry.isBaseline ? (
                            <span>Initial baseline</span>
                          ) : (
                            <span className={delta >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                              {delta >= 0 ? '+' : ''}৳{Math.round(delta).toLocaleString()} vs prev
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Compact Daily Breakdown Table */}
              <div className="overflow-x-auto">
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400 uppercase text-[10px]">
                      <th className="py-2 pr-3">Date / Age</th>
                      <th className="py-2 px-3">Day Feed</th>
                      <th className="py-2 px-3">Day Medicine</th>
                      <th className="py-2 px-3">Mortality</th>
                      <th className="py-2 px-3">Total Spent</th>
                      <th className="py-2 pl-3 text-right">Predicted Profit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...profitProgress].reverse().slice(0, 10).map((row, idx) => (
                      <tr key={`${row.logDay}-row-${idx}`} className="border-b border-slate-800/50 text-slate-300">
                        <td className="py-2 pr-3 font-mono">
                          <span className="text-slate-200 font-semibold">{row.logDay}</span>{' '}
                          <span className="text-indigo-400">(Day {row.ageOnDay ?? 0})</span>
                        </td>
                        <td className="py-2 px-3">৳{Math.round(row.dayFeedCost || 0).toLocaleString()}</td>
                        <td className="py-2 px-3">৳{Math.round(row.dayMedicineCost || 0).toLocaleString()}</td>
                        <td className="py-2 px-3">{row.dayMortality || 0} ({row.mortalityRatePct ?? 0}%)</td>
                        <td className="py-2 px-3">৳{Math.round(row.totalSpentToDate || 0).toLocaleString()}</td>
                        <td className={`py-2 pl-3 text-right font-bold ${(row.predictedProfit || 0) >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          ৳{Math.round(row.predictedProfit || 0).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400">
              Submit your daily check-in above to track day-by-day profit prediction progress.
            </p>
          )}
        </div>
      </ErrorBoundary>

      {/* ─── Lifecycle Guidance Advice ─── */}
      <div>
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

      <BatchCloseModal
        batch={currentBatch}
        isOpen={isCloseModalOpen}
        onClose={() => setIsCloseModalOpen(false)}
        onBatchClosed={() => refreshActiveBatch()}
      />
    </div>
  );
}
