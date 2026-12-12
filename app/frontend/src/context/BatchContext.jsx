/**
 * =============================================================================
 * Module: Batch Context Provider for Smart Poultry Lifecycle
 * Component: /app/frontend/src/context/BatchContext.jsx
 * Description: Manages flock batch selection, multi-farm batch queries,
 *              active batch dashboard state, and CRUD mutations.
 * =============================================================================
 */

import React, { createContext, useState, useEffect, useContext, useCallback } from 'react';
import { AuthContext } from './AuthContext';

export const BatchContext = createContext();

export function getTodayDhakaYMD() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function normalizeBatchArrivalYMD(batch) {
  const raw = batch?.batchStartDate || batch?.startDate;
  if (!raw) return getTodayDhakaYMD();
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(raw));
  } catch {
    return getTodayDhakaYMD();
  }
}

export function addDaysYMD(ymd, deltaDays) {
  try {
    const [y, m, d] = String(ymd).split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
    return dt.toISOString().slice(0, 10);
  } catch {
    return ymd;
  }
}

export function computeClientElapsedDays(batch, operatingDateYmd = null) {
  if (!batch || (!batch.batchStartDate && !batch.startDate)) return 0;
  try {
    const startYmd = normalizeBatchArrivalYMD(batch);
    const refYmd = operatingDateYmd && /^\d{4}-\d{2}-\d{2}$/.test(operatingDateYmd)
      ? operatingDateYmd
      : getTodayDhakaYMD();
    const [sy, sm, sd] = startYmd.split('-').map(Number);
    const [ty, tm, td] = refYmd.split('-').map(Number);
    return Math.max(
      0,
      Math.floor((Date.UTC(ty, tm - 1, td) - Date.UTC(sy, sm - 1, sd)) / (1000 * 60 * 60 * 24))
    );
  } catch {
    return 0;
  }
}

/**
 * Computes current age in whole calendar days in Asia/Dhaka timezone,
 * mirroring backend utils/ageCalc.js so age always increments after midnight/24h.
 */
export function computeClientAgeDays(batch, operatingDateYmd = null) {
  if (!batch || (!batch.batchStartDate && !batch.startDate)) {
    return batch?.currentAge ?? batch?.currentAgeDays ?? 0;
  }
  const elapsedDays = computeClientElapsedDays(batch, operatingDateYmd);
  return Number(batch.initialAverageAgeDays || 0) + elapsedDays;
}

/**
 * Mirrors backend services/profitEngine.js calculateBatchProfitForecast for instant
 * client-side preview inside Daily Check-in before/after saving.
 */
export function computeClientProfitForecast(batch = {}, overrides = {}) {
  const BREEDS = {
    Broiler: { defaultWeight: 2.10, optimalFCR: 1.60, baseLayRate: 0.0, avgPrice: 200 },
    Sonali: { defaultWeight: 1.15, optimalFCR: 2.45, baseLayRate: 0.60, avgPrice: 315 },
    Desi: { defaultWeight: 1.25, optimalFCR: 2.80, baseLayRate: 0.45, avgPrice: 385 },
    Cock: { defaultWeight: 1.15, optimalFCR: 2.70, baseLayRate: 0.0, avgPrice: 305 },
    Layer: { defaultWeight: 1.65, optimalFCR: 2.20, baseLayRate: 0.82, avgPrice: 150 },
  };
  const chickenType = (batch?.chickenType || 'Broiler').trim();
  const profile = BREEDS[chickenType] || BREEDS.Broiler;

  const initialChickens = Math.max(1, Number(batch?.initialChickens || 1));
  const cumulativeMortality = Math.max(
    0,
    Math.min(initialChickens, Number(overrides.cumulativeMortality ?? batch?.cumulativeMortality ?? 0))
  );
  const survivingBirds = Math.max(0, initialChickens - cumulativeMortality);
  const mortalityRate = cumulativeMortality / initialChickens;
  const mortalityRatePct = Math.round(mortalityRate * 10000) / 100;

  const explicitFlockCost = Number(overrides.flockPurchaseCost ?? batch?.flockPurchaseCost ?? 0);
  const perChickCost = Number(batch?.chickCostPerBird || 0);
  const flockPurchaseCost = Math.round(explicitFlockCost > 0 ? explicitFlockCost : perChickCost * initialChickens);

  const cumulativeFeedKg = Math.max(0, Number(overrides.cumulativeFeedKg ?? batch?.cumulativeFeedKg ?? 0));
  const rawFeedCost = overrides.cumulativeFeedCost ?? batch?.cumulativeFeedCost;
  const baseFeedPrice = Math.max(0, Number(batch?.feedPricePerKg || batch?.feedCostPerKg || 55));

  const cumulativeFeedCost = Math.round(
    Math.max(
      0,
      rawFeedCost !== undefined && rawFeedCost !== null && (Number(rawFeedCost) > 0 || cumulativeFeedKg === 0)
        ? Number(rawFeedCost)
        : cumulativeFeedKg * baseFeedPrice
    )
  );
  const effectiveFeedPricePerKg = (cumulativeFeedKg > 0 && cumulativeFeedCost > 0)
    ? (cumulativeFeedCost / cumulativeFeedKg)
    : baseFeedPrice;

  const cumulativeMedicineCost = Math.round(
    Math.max(0, Number(overrides.cumulativeMedicineCost ?? batch?.cumulativeMedicineCost ?? 0))
  );

  const totalSpentToDate = flockPurchaseCost + cumulativeFeedCost + cumulativeMedicineCost;

  const cycleLengthDays = Math.max(1, Number(batch?.cycleLengthDays || (chickenType === 'Layer' ? 365 : 35)));
  const currentAgeDays = Math.max(0, Number(overrides.currentAgeDays ?? batch?.currentAgeDays ?? batch?.currentAge ?? 0));
  const clampedAge = Math.min(cycleLengthDays, currentAgeDays);
  const remainingDays = Math.max(0, cycleLengthDays - clampedAge);

  const targetWeightKg = Math.max(0.1, Number(batch?.targetHarvestWeightKg || profile.defaultWeight));
  const salePricePerKg = Math.max(0, Number(batch?.expectedSalePricePerKg || profile.avgPrice));

  const chickenRevenue = survivingBirds * targetWeightKg * salePricePerKg * (chickenType === 'Layer' ? 0.35 : 1.0);
  const eggRevenue = chickenType === 'Layer'
    ? survivingBirds * profile.baseLayRate * Math.max(0, cycleLengthDays - 135) * 11.5
    : 0;
  const grossRevenue = chickenRevenue + eggRevenue;

  const excessMortalityPenalty = Math.max(0, (mortalityRate - 0.02) * 0.45);
  const projectedRevenue = Math.round(grossRevenue * Math.max(0.5, 1 - excessMortalityPenalty));

  const expectedCycleFeedCost = survivingBirds * targetWeightKg * profile.optimalFCR * effectiveFeedPricePerKg;
  const projectedRemainingFeedCost = remainingDays > 0
    ? Math.round(expectedCycleFeedCost * (remainingDays / cycleLengthDays))
    : 0;
  const projectedTotalFeedCost = Math.round(cumulativeFeedCost + projectedRemainingFeedCost);

  const projectedTotalCost = Math.round(flockPurchaseCost + projectedTotalFeedCost + cumulativeMedicineCost);
  const predictedProfit = Math.round(projectedRevenue - projectedTotalCost);
  const margin = Math.max(1500, Math.round(Math.abs(projectedRevenue) * 0.08));

  return {
    predictedProfit,
    low: predictedProfit - margin,
    high: predictedProfit + margin,
    projectedRevenue,
    projectedTotalCost,
    projectedTotalFeedCost,
    projectedRemainingFeedCost,
    totalSpentToDate,
    flockPurchaseCost,
    feedCostToDate: cumulativeFeedCost,
    medicineCostToDate: cumulativeMedicineCost,
    mortalityRatePct,
    survivingBirds,
  };
}

export const BatchProvider = ({ children }) => {
  const { token, user } = useContext(AuthContext);

  const [batches, setBatches] = useState([]);
  const [activeBatchId, setActiveBatchId] = useState(() => localStorage.getItem('agri_active_batch_id') || null);
  const [activeBatch, setActiveBatch] = useState(null);
  const [dashboardData, setDashboardData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [operatingDatesMap, setOperatingDatesMap] = useState(() => {
    try {
      const saved = localStorage.getItem('agri_operating_dates_v1');
      return saved ? JSON.parse(saved) : {};
    } catch {
      return {};
    }
  });

  const activeScopeKey = activeBatch
    ? `${activeBatch.farmId?._id || activeBatch.farmId || 'default'}:${activeBatch._id}`
    : (activeBatchId ? `batch:${activeBatchId}` : null);
  const actualTodayDate = getTodayDhakaYMD();
  const arrivalYMD = activeBatch ? normalizeBatchArrivalYMD(activeBatch) : null;
  const rawOverrideDate = activeScopeKey ? operatingDatesMap[activeScopeKey] : null;
  const operatingDate = rawOverrideDate && (!arrivalYMD || rawOverrideDate >= arrivalYMD)
    ? rawOverrideDate
    : actualTodayDate;
  const isSimulatedDate = operatingDate !== actualTodayDate;

  const setOperatingDateForActive = useCallback((nextYmd) => {
    if (!activeScopeKey || !nextYmd || !/^\d{4}-\d{2}-\d{2}$/.test(nextYmd)) return;
    const clamped = arrivalYMD && nextYmd < arrivalYMD ? arrivalYMD : nextYmd;
    setOperatingDatesMap((prev) => {
      const updated = { ...prev, [activeScopeKey]: clamped };
      try { localStorage.setItem('agri_operating_dates_v1', JSON.stringify(updated)); } catch (_) {}
      return updated;
    });
  }, [activeScopeKey, arrivalYMD]);

  const stepOperatingDate = useCallback((deltaDays) => {
    const candidate = addDaysYMD(operatingDate, deltaDays);
    if (arrivalYMD && candidate < arrivalYMD) {
      setOperatingDateForActive(arrivalYMD);
      return;
    }
    setOperatingDateForActive(candidate);
  }, [operatingDate, arrivalYMD, setOperatingDateForActive]);

  const resetOperatingDate = useCallback(() => {
    if (!activeScopeKey) return;
    setOperatingDatesMap((prev) => {
      const updated = { ...prev };
      delete updated[activeScopeKey];
      try { localStorage.setItem('agri_operating_dates_v1', JSON.stringify(updated)); } catch (_) {}
      return updated;
    });
  }, [activeScopeKey]);

  // Helper for auth headers
  const getHeaders = useCallback(() => {
    const currentToken = token || localStorage.getItem('token');
    return {
      'Content-Type': 'application/json',
      ...(currentToken ? { 'Authorization': `Bearer ${currentToken}` } : {})
    };
  }, [token]);

  /**
   * Fetches full dashboard telemetry for the currently selected batch.
   */
  const fetchBatchDashboard = useCallback(async (batchId, opDate = operatingDate) => {
    if (!batchId) return;

    try {
      const qs = opDate ? `?operatingDate=${encodeURIComponent(opDate)}` : '';
      const res = await fetch(`/api/batches/${batchId}/dashboard${qs}`, { headers: getHeaders() });
      const data = await res.json();
      if (data.success && data.dashboard) {
        const d = data.dashboard;
        const stageObj = {
          ...(d.stageInfo?.stage || {}),
          ...(d.stageInfo || {}),
          stageName: d.stageInfo?.stage?.stageName || d.stageInfo?.stageName || 'Growing Phase',
        };
        const batchObj = d.batch || {};
        const computedAge = computeClientAgeDays(batchObj, opDate);
        const normalizedBatch = {
          ...batchObj,
          currentAge: computedAge,
          currentAgeDays: computedAge,
        };
        const liveBirds = normalizedBatch.liveBirdsEstimate ?? Math.max(0, (normalizedBatch.initialChickens || 0) - (normalizedBatch.cumulativeMortality || 0));

        let weatherData = d.weather || null;
        if (!weatherData) {
          try {
            const wRes = await fetch('/api/weather?city=Dhaka');
            const wJson = await wRes.json();
            if (wJson.success) {
              weatherData = {
                temperatureC: wJson.temperature,
                humidityPct: wJson.humidity,
                apparentTempC: wJson.apparentTemperature,
                heatIndexC: wJson.heatIndex,
                windKph: wJson.windSpeed,
                cityName: wJson.city
              };
            }
          } catch (_) {}
        }

        // Build the shape that BatchDashboard.jsx and child components expect
        setDashboardData({
          evaluation: {
            status: d.status || 'Looks Good',
            reasons: d.reasons || [],
            evaluatedAt: new Date().toISOString(),
          },
          weather: weatherData,
          metrics: { liveBirds },
          ageDays: normalizedBatch.currentAgeDays,
          stage: stageObj,
          tasksDue: d.upcomingTasks || [],
          alerts: d.alerts || [],
          todayLog: d.todayLog || null,
          recentLogs: d.recentLogs || [],
          profitProgress: d.profitProgress || [],
        });
        if (d.batch) {
          setActiveBatch(normalizedBatch);
          setBatches(prev => prev.map(b => (b._id === normalizedBatch._id ? { ...b, ...normalizedBatch } : b)));
        }
      } else if (data.success && data.batch) {
        // Fallback if backend returns flat shape
        setDashboardData(data);
        setActiveBatch(data.batch);
      }
    } catch (err) {
      console.warn('Dashboard fetch note:', err.message);
    }
  }, [getHeaders, operatingDate]);

  /**
   * Fetches all batches for the authenticated user (optionally filtered by farmId).
   */
  const fetchBatches = useCallback(async (farmId = null) => {
    const activeToken = token || localStorage.getItem('token');
    if (!activeToken) {
      setBatches([]);
      setActiveBatchId(null);
      setActiveBatch(null);
      setDashboardData(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      let url = '/api/batches';
      if (farmId) {
        url += `?farmId=${encodeURIComponent(farmId)}`;
      }

      const res = await fetch(url, { headers: getHeaders() });
      const data = await res.json();

      if (data.success && Array.isArray(data.batches)) {
        const normalizedBatches = data.batches.map(b => {
          const age = b.currentAge ?? b.currentAgeDays ?? computeClientAgeDays(b);
          return { ...b, currentAge: age, currentAgeDays: age };
        });
        setBatches(normalizedBatches);

        // Auto-select batch: either previously saved ID, or first active batch, or first batch
        const storedId = localStorage.getItem('agri_active_batch_id');
        let matched = normalizedBatches.find(b => b._id === storedId);

        if (!matched) {
          matched = normalizedBatches.find(b => b.status === 'Active') || normalizedBatches[0] || null;
        }

        if (matched) {
          setActiveBatchId(matched._id);
          setActiveBatch(matched);
          localStorage.setItem('agri_active_batch_id', matched._id);
          fetchBatchDashboard(matched._id);
        } else {
          setActiveBatchId(null);
          setActiveBatch(null);
          setDashboardData(null);
          localStorage.removeItem('agri_active_batch_id');
        }
      } else {
        setBatches([]);
        setActiveBatchId(null);
        setActiveBatch(null);
        setDashboardData(null);
      }
    } catch (err) {
      console.warn('Batch fetch note:', err.message);
      setError('Unable to load flock batches.');
    } finally {
      setLoading(false);
    }
  }, [token, getHeaders, fetchBatchDashboard]);

  /**
   * Selects an active batch and reloads its dashboard.
   */
  const selectBatch = useCallback((batchId) => {
    setActiveBatchId(batchId);
    if (batchId) {
      localStorage.setItem('agri_active_batch_id', batchId);
      const found = batches.find(b => b._id === batchId);
      if (found) setActiveBatch(found);
      fetchBatchDashboard(batchId);
    } else {
      localStorage.removeItem('agri_active_batch_id');
      setActiveBatch(null);
      setDashboardData(null);
    }
  }, [batches, fetchBatchDashboard]);

  /**
   * Creates a new flock batch via POST /api/batches.
   */
  const createBatch = async (batchPayload) => {
    try {
      const res = await fetch('/api/batches', {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(batchPayload)
      });
      const data = await res.json();
      if (data.success && data.batch) {
        setBatches(prev => [data.batch, ...prev]);
        selectBatch(data.batch._id);
        return { success: true, batch: data.batch };
      }
      return { success: false, message: data.message || 'Failed to create flock batch.' };
    } catch (err) {
      return { success: false, message: err.message || 'Network error while creating batch.' };
    }
  };

  /**
   * Submits daily morning or evening check-in log via POST /api/batches/:id/log.
   */
  const submitDailyLog = async (batchId, logPayload) => {
    try {
      const res = await fetch(`/api/batches/${batchId}/log`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(logPayload)
      });
      const data = await res.json();
      if (data.success) {
        // Refresh dashboard immediately to reflect updated live count, costs & profit progress
        await fetchBatchDashboard(batchId);
        return { success: true, log: data.log, batch: data.batch, forecast: data.forecast, metrics: data.metrics };
      }
      return { success: false, message: data.message || 'Failed to record check-in.' };
    } catch (err) {
      return { success: false, message: err.message || 'Network error during check-in.' };
    }
  };

  /**
   * Updates task status or notes via PATCH /api/batches/:id/tasks/:taskId.
   */
  const updateBatchTask = async (batchId, taskId, patchData) => {
    try {
      const res = await fetch(`/api/batches/${batchId}/tasks/${taskId}`, {
        method: 'PATCH',
        headers: getHeaders(),
        body: JSON.stringify({ taskId, ...patchData })
      });
      const data = await res.json();
      if (data.success) {
        await fetchBatchDashboard(batchId);
        return { success: true, task: data.task };
      }
      return { success: false, message: data.message || 'Failed to update task.' };
    } catch (err) {
      return { success: false, message: err.message || 'Network error updating task.' };
    }
  };

  /**
   * Closes a batch and computes final economics via POST /api/batches/:id/close.
   */
  const closeBatch = async (batchId, closePayload) => {
    try {
      const res = await fetch(`/api/batches/${batchId}/close`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(closePayload)
      });
      const data = await res.json();
      if (data.success && data.batch) {
        setBatches(prev => prev.map(b => b._id === batchId ? data.batch : b));
        if (activeBatchId === batchId) {
          setActiveBatch(data.batch);
        }
        return { success: true, batch: data.batch, summary: data.summary };
      }
      return { success: false, message: data.message || 'Failed to close batch.' };
    } catch (err) {
      return { success: false, message: err.message || 'Network error closing batch.' };
    }
  };

  // Initial load when user or token changes
  useEffect(() => {
    if (!token) {
      setBatches([]);
      setActiveBatchId(null);
      setActiveBatch(null);
      setDashboardData(null);
      return;
    }
    fetchBatches();
  }, [token, user?.id, fetchBatches]);

  // Automatically re-sync flock ages when crossing midnight / 24h boundary or returning to tab
  useEffect(() => {
    if (!token) return;
    const getDhakaDay = () => new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    let lastDay = getDhakaDay();

    const syncIfDayChanged = () => {
      const currentDay = getDhakaDay();
      if (currentDay !== lastDay) {
        lastDay = currentDay;
        setBatches(prev => prev.map(b => {
          const updatedAge = computeClientAgeDays(b);
          return { ...b, currentAge: updatedAge, currentAgeDays: updatedAge };
        }));
        if (activeBatchId) {
          fetchBatchDashboard(activeBatchId);
        }
      }
    };

    const intervalId = setInterval(syncIfDayChanged, 60 * 1000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        syncIfDayChanged();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', syncIfDayChanged);

    return () => {
      clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', syncIfDayChanged);
    };
  }, [token, activeBatchId, fetchBatchDashboard]);

  // Load dashboard whenever activeBatchId or operatingDate changes
  useEffect(() => {
    if (activeBatchId) {
      fetchBatchDashboard(activeBatchId, operatingDate);
    }
  }, [activeBatchId, operatingDate, fetchBatchDashboard]);

  return (
    <BatchContext.Provider
      value={{
        batches,
        activeBatchId,
        activeBatch,
        dashboardData,
        loading,
        error,
        operatingDate,
        actualTodayDate,
        isSimulatedDate,
        setOperatingDateForActive,
        stepOperatingDate,
        resetOperatingDate,
        fetchBatches,
        selectBatch,
        createBatch,
        submitDailyLog,
        updateBatchTask,
        closeBatch,
        refreshActiveBatch: () => fetchBatchDashboard(activeBatchId, operatingDate)
      }}
    >
      {children}
    </BatchContext.Provider>
  );
};
