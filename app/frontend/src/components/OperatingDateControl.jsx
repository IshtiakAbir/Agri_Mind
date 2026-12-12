import React, { useContext } from 'react';
import { Calendar, ChevronLeft, ChevronRight, RotateCcw, FlaskConical } from 'lucide-react';
import {
  BatchContext,
  computeClientAgeDays,
  computeClientElapsedDays,
  normalizeBatchArrivalYMD,
} from '../context/BatchContext';

export default function OperatingDateControl({ batch }) {
  const {
    operatingDate,
    isSimulatedDate,
    setOperatingDateForActive,
    stepOperatingDate,
    resetOperatingDate,
  } = useContext(BatchContext) || {};

  if (!batch) return null;

  const arrivalYMD = normalizeBatchArrivalYMD(batch);
  const ageDays = computeClientAgeDays(batch, operatingDate);
  const elapsedDays = computeClientElapsedDays(batch, operatingDate);
  const canGoPrev = operatingDate > arrivalYMD;

  return (
    <div className="p-3.5 sm:p-4 rounded-2xl bg-slate-900/90 border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <div className="w-8 h-8 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400 shrink-0">
            <Calendar className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-slate-100">Farm Operating Date</span>

            </div>
            <p className="text-[11px] text-slate-400">
              Chicken Age: <strong className="text-emerald-400">Day {ageDays}</strong>
              {' • '}
              Days Since Arrival: <strong className="text-slate-200">{elapsedDays} {elapsedDays === 1 ? 'day' : 'days'}</strong>
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => stepOperatingDate(-1)}
          disabled={!canGoPrev}
          title="Previous Day"
          className="px-2.5 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
          <span>Prev Day</span>
        </button>

        <input
          type="date"
          aria-label="Farm Operating Date"
          min={arrivalYMD}
          value={operatingDate}
          onChange={(e) => {
            if (e.target.value) setOperatingDateForActive(e.target.value);
          }}
          className="bg-slate-950 border border-slate-800 text-slate-100 text-xs font-mono rounded-xl px-2.5 py-1.5 focus:outline-none focus:border-indigo-500"
        />

        <button
          type="button"
          onClick={() => stepOperatingDate(1)}
          title="Next Day"
          className="px-2.5 py-1.5 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-200 text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
        >
          <span>Next Day</span>
          <ChevronRight className="w-3.5 h-3.5" />
        </button>

        {isSimulatedDate && (
          <button
            type="button"
            onClick={resetOperatingDate}
            className="px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset to Today&apos;s Date</span>
          </button>
        )}
      </div>
    </div>
  );
}
