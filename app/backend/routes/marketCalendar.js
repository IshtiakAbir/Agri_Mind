/**
 * =============================================================================
 * Module: Bangladesh Broiler Market Value Calendar Route
 * Component: /app/backend/routes/marketCalendar.js
 * Description: Serves trained agrimind_bangladesh_broiler_market 365-day
 *              price forecasts, Red/Yellow/Green day-over-day movement
 *              calendar signals, AND integrates live Your Farm batch
 *              calculations (break-even, expected profit, harvest window)
 *              against the trained market ML output.
 * =============================================================================
 */

'use strict';

const express = require('express');
const router = express.Router();
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { DateTime } = require('luxon');
const jwt = require('jsonwebtoken');

const Batch = require('../models/Batch');
const Farm = require('../models/Farm');
const { store, DEMO_BATCH_ID, DEMO_FARM_ID } = require('../config/inMemoryStore');
const { calculateBatchProfitForecast } = require('../services/profitEngine');
const ageCalc = require('../utils/ageCalc');

const JWT_SECRET = process.env.JWT_SECRET || 'agrimind_super_secret_jwt_key_2026';

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const MODEL_DIR = path.join(REPO_ROOT, 'ml', 'models', 'agrimind_bangladesh_broiler_market');
const FORECAST_JSON_PATH = path.join(MODEL_DIR, 'latest_forecast_365d.json');
const PREDICT_SCRIPT_PATH = path.join(MODEL_DIR, 'predict.py');
const EXAMPLE_HISTORY_PATH = path.join(MODEL_DIR, 'example_history.csv');
const DATASET_CSV_PATH = path.join(REPO_ROOT, 'ml', 'data', 'AgriMind_Bangladesh_Broiler_Market_Data.csv');

let cachedPayload = null;

function resolvePythonExecutable() {
  const candidates = [
    process.env.MARKET_PYTHON_EXECUTABLE,
    path.join(REPO_ROOT, '.venv_market', 'bin', 'python'),
    path.join(REPO_ROOT, '.venv_market', 'Scripts', 'python.exe'),
    path.join(REPO_ROOT, '.venv312', 'bin', 'python'),
    'python3'
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (candidate === 'python3' || fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'python3';
}

function classifyMovement(prevPrice, currPrice, thresholdPct = 0.75) {
  if (!prevPrice || prevPrice <= 0) {
    return { direction: 'Unchanged', calendar_color: 'yellow', dod_change_bdt: 0, dod_change_pct: 0 };
  }
  const dodBdt = Number((currPrice - prevPrice).toFixed(2));
  const dodPct = Number((100 * (currPrice / prevPrice - 1)).toFixed(3));
  if (dodPct > thresholdPct) {
    return { direction: 'Increasing', calendar_color: 'green', dod_change_bdt: dodBdt, dod_change_pct: dodPct };
  }
  if (dodPct < -thresholdPct) {
    return { direction: 'Decreasing', calendar_color: 'red', dod_change_bdt: dodBdt, dod_change_pct: dodPct };
  }
  return { direction: 'Unchanged', calendar_color: 'yellow', dod_change_bdt: dodBdt, dod_change_pct: dodPct };
}

function loadRecentHistoricalDays(limitDays = 90, thresholdPct = 0.75) {
  if (!fs.existsSync(DATASET_CSV_PATH)) return [];
  const raw = fs.readFileSync(DATASET_CSV_PATH, 'utf8').trim();
  const lines = raw.split(/\r?\n/);
  if (lines.length < 2) return [];

  const header = lines[0].split(',');
  const dateIdx = header.indexOf('Date');
  const priceIdx = header.indexOf('Broiler_Price');
  if (dateIdx === -1 || priceIdx === -1) return [];

  const sliceStart = Math.max(1, lines.length - (limitDays + 1));
  const rows = [];
  for (let i = sliceStart; i < lines.length; i++) {
    const cols = lines[i].split(',');
    const dateStr = (cols[dateIdx] || '').trim();
    const price = Number(cols[priceIdx]);
    if (!dateStr || !Number.isFinite(price)) continue;
    rows.push({ dateStr, price });
  }

  const out = [];
  for (let i = 0; i < rows.length; i++) {
    const { dateStr, price } = rows[i];
    const prevPrice = i > 0 ? rows[i - 1].price : price;
    const [year, month, day] = dateStr.split('-').map(Number);
    const dt = DateTime.fromISO(dateStr, { zone: 'Asia/Dhaka' });
    const movement = classifyMovement(prevPrice, price, thresholdPct);

    out.push({
      horizon_days: 0,
      date: dateStr,
      year,
      month,
      day,
      day_of_week: dt.isValid ? dt.weekdayLong : '',
      predicted_price: Number(price.toFixed(2)),
      prev_day_price: Number(prevPrice.toFixed(2)),
      dod_change_bdt: movement.dod_change_bdt,
      dod_change_pct: movement.dod_change_pct,
      direction: movement.direction,
      calendar_color: movement.calendar_color,
      direction_source: 'historical_dataset',
      approx_range_low: Number(price.toFixed(2)),
      approx_range_high: Number(price.toFixed(2)),
      probabilities: null,
      is_historical: true
    });
  }
  return out;
}

function runPythonForecast() {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(PREDICT_SCRIPT_PATH) || !fs.existsSync(EXAMPLE_HISTORY_PATH)) {
      return reject(new Error('Broiler market model artifacts not found.'));
    }
    const pythonCmd = resolvePythonExecutable();
    execFile(
      pythonCmd,
      [PREDICT_SCRIPT_PATH, EXAMPLE_HISTORY_PATH, '--days', '365'],
      { cwd: MODEL_DIR, maxBuffer: 10 * 1024 * 1024, timeout: 30000 },
      (err, stdout, stderr) => {
        if (err) {
          return reject(new Error(stderr || err.message));
        }
        try {
          resolve(JSON.parse(stdout));
        } catch (parseErr) {
          reject(parseErr);
        }
      }
    );
  });
}

async function getMarketForecastData(forceRefresh = false) {
  if (cachedPayload && !forceRefresh) {
    return cachedPayload;
  }

  let forecastJson;
  if (forceRefresh || !fs.existsSync(FORECAST_JSON_PATH)) {
    forecastJson = await runPythonForecast();
  } else {
    forecastJson = JSON.parse(fs.readFileSync(FORECAST_JSON_PATH, 'utf8'));
  }

  const thresholdVal = Number(forecastJson.dod_threshold_value) || 0.75;
  const historicalDays = loadRecentHistoricalDays(90, thresholdVal);
  const forecastDays = (forecastJson.forecasts || []).map((entry) => ({
    ...entry,
    is_historical: false
  }));

  const dayMap = new Map();
  for (const h of historicalDays) dayMap.set(h.date, h);
  for (const f of forecastDays) dayMap.set(f.date, f);

  const allDays = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));
  const availableMonths = Array.from(new Set(allDays.map((d) => d.date.slice(0, 7)))).sort();

  const colorCounts = { green: 0, yellow: 0, red: 0 };
  for (const f of forecastDays) {
    if (colorCounts[f.calendar_color] !== undefined) {
      colorCounts[f.calendar_color] += 1;
    }
  }

  cachedPayload = {
    modelId: 'agrimind_bangladesh_broiler_market',
    modelName: forecastJson.model_name,
    sourceMode: forecastJson.source_mode,
    priceType: forecastJson.price_type,
    originDate: forecastJson.origin_date,
    originPrice: forecastJson.origin_price,
    currency: forecastJson.currency || 'BDT',
    unit: forecastJson.unit || 'kg',
    forecastDaysCount: forecastJson.forecast_days || forecastDays.length,
    priceModel: forecastJson.price_model,
    nextdayDirectionModel: forecastJson.nextday_direction_model,
    calendarDirectionModel: forecastJson.calendar_direction_model,
    dodThresholdMode: forecastJson.dod_threshold_mode || 'pct',
    dodThresholdValue: thresholdVal,
    colorLegend: forecastJson.color_legend || {
      Increasing: 'green',
      Decreasing: 'red',
      Unchanged: 'yellow'
    },
    colorCounts,
    warning: forecastJson.warning,
    availableMonths,
    days: allDays
  };

  return cachedPayload;
}

function getOptionalUser(req) {
  try {
    const authHeader = req.header('Authorization');
    const token = authHeader && authHeader.startsWith('Bearer ')
      ? authHeader.split(' ')[1]
      : req.header('x-auth-token');
    if (!token) return null;
    const decoded = jwt.verify(token, JWT_SECRET);
    return decoded.user || decoded;
  } catch {
    return null;
  }
}

async function resolveFarmAndBatch({ user, batchId, farmId, inlineBatch, inlineFarmName }) {
  if (inlineBatch && typeof inlineBatch === 'object') {
    return {
      batch: inlineBatch,
      farmName: inlineFarmName || inlineBatch.farmName || 'Your Farm',
      isDemoFarm: false
    };
  }

  let batch = null;
  let farm = null;

  if (batchId) {
    try {
      batch = await Batch.findById(batchId);
    } catch (_) {}
    if (!batch) batch = store.getBatch(batchId);
  }

  if (!batch && farmId) {
    try {
      const list = await Batch.find({ farmId, status: 'Active' }).sort({ createdAt: -1 }).limit(1);
      batch = list[0] || null;
    } catch (_) {}
    if (!batch) {
      const memList = store.getBatchesByFarm(farmId);
      batch = memList.find((b) => b.status === 'Active') || memList[0] || null;
    }
  }

  if (!batch && user?.id) {
    try {
      const userFarms = await Farm.find({ userId: user.id }).sort({ createdAt: -1 });
      if (userFarms.length > 0) {
        farm = userFarms[0];
        const list = await Batch.find({ farmId: farm._id, status: 'Active' }).sort({ createdAt: -1 }).limit(1);
        batch = list[0] || null;
      }
    } catch (_) {}

    if (!batch) {
      const memFarms = Array.from(store.farms.values()).filter((f) => String(f.userId) === String(user.id));
      if (memFarms.length > 0) {
        farm = memFarms[0];
        const memBatches = store.getBatchesByFarm(farm._id);
        batch = memBatches.find((b) => b.status === 'Active') || memBatches[0] || null;
      }
    }
  }

  if (batch && !farm && batch.farmId) {
    try {
      farm = await Farm.findById(batch.farmId);
    } catch (_) {}
    if (!farm) farm = store.getFarm(batch.farmId);
  }

  if (batch) {
    return {
      batch: batch.toObject ? batch.toObject() : { ...batch },
      farmName: farm?.farmName || inlineFarmName || 'Your Farm',
      isDemoFarm: String(batch._id) === DEMO_BATCH_ID
    };
  }

  const demoBatch = store.getBatch(DEMO_BATCH_ID);
  const demoFarm = store.getFarm(DEMO_FARM_ID);
  if (demoBatch) {
    return {
      batch: { ...demoBatch },
      farmName: demoFarm?.farmName || 'Green Valley Agro (Sample Farm)',
      isDemoFarm: true
    };
  }

  return { batch: null, farmName: 'Your Farm', isDemoFarm: true };
}

function computeHarvestDateYmd(batch, currentAgeDays, todayDate) {
  const cycleLengthDays = Math.max(1, Number(batch.cycleLengthDays || (batch.chickenType === 'Layer' ? 365 : 35)));
  const remainingDays = Math.max(0, cycleLengthDays - currentAgeDays);
  const refDt = DateTime.fromISO(todayDate, { zone: 'Asia/Dhaka' });
  if (refDt.isValid) {
    return refDt.plus({ days: remainingDays }).toISODate();
  }
  return todayDate;
}

function compareFarmWithMarket(marketData, { batch, farmName, isDemoFarm }, todayDate, operatingDate = null) {
  if (!batch) {
    return {
      days: marketData.days,
      farmComparison: null
    };
  }

  const refDate = operatingDate && /^\d{4}-\d{2}-\d{2}$/.test(operatingDate) ? operatingDate : todayDate;
  const refDt = DateTime.fromISO(refDate, { zone: 'Asia/Dhaka' });
  const computedAge = batch.batchStartDate
    ? ageCalc.currentAge(
        { ...batch, initialAverageAgeDays: Number(batch.initialAverageAgeDays || 0) },
        'Asia/Dhaka',
        refDt.isValid ? refDt : DateTime.now()
      ).ageDays
    : Number(batch.currentAgeDays ?? batch.currentAge ?? 0);

  const cycleLengthDays = Math.max(1, Number(batch.cycleLengthDays || (batch.chickenType === 'Layer' ? 365 : 35)));
  const remainingDays = Math.max(0, cycleLengthDays - computedAge);
  const harvestDate = computeHarvestDateYmd(batch, computedAge, refDate);

  const planned = calculateBatchProfitForecast(batch, { currentAgeDays: computedAge });
  const plannedSalePrice = planned.targetSalePricePerKg;
  const breakEvenPrice = planned.breakEvenPricePerKg;

  const farmColorCounts = { green: 0, yellow: 0, red: 0 };

  const enrichedDays = marketData.days.map((day) => {
    const atMarket = calculateBatchProfitForecast(batch, {
      currentAgeDays: computedAge,
      expectedSalePricePerKg: day.predicted_price
    });

    const profitDiff = Math.round(atMarket.predictedProfit - planned.predictedProfit);
    const priceDiff = Number((day.predicted_price - plannedSalePrice).toFixed(2));
    const marginAboveBreakEvenBdt = Number((day.predicted_price - breakEvenPrice).toFixed(2));
    const marginAboveBreakEvenPct = breakEvenPrice > 0
      ? Number((100 * (day.predicted_price / breakEvenPrice - 1)).toFixed(2))
      : 0;

    let farmColor = 'yellow';
    let farmSignal = 'Profitable — Below Farm Target';

    if (atMarket.predictedProfit < 0 || day.predicted_price < breakEvenPrice) {
      farmColor = 'red';
      farmSignal = 'Loss Risk — Below Break-Even';
    } else if (marginAboveBreakEvenPct < 3 && day.calendar_color === 'red') {
      farmColor = 'red';
      farmSignal = 'Thin Margin & Falling Market';
    } else if (
      day.predicted_price >= plannedSalePrice ||
      (marginAboveBreakEvenPct >= 8 && day.calendar_color === 'green')
    ) {
      farmColor = 'green';
      farmSignal = day.predicted_price >= plannedSalePrice
        ? 'Optimal Profit — Beats Farm Target'
        : 'Strong Margin & Rising Market';
    }

    if (!day.is_historical && farmColorCounts[farmColor] !== undefined) {
      farmColorCounts[farmColor] += 1;
    }

    return {
      ...day,
      farm_profit_at_market: atMarket.predictedProfit,
      farm_revenue_at_market: atMarket.projectedRevenue,
      profit_diff_vs_plan: profitDiff,
      price_diff_vs_plan: priceDiff,
      margin_above_breakeven_bdt: marginAboveBreakEvenBdt,
      margin_above_breakeven_pct: marginAboveBreakEvenPct,
      farm_calendar_color: farmColor,
      farm_signal: farmSignal,
      is_harvest_date: day.date === harvestDate
    };
  });

  const todayEntry =
    enrichedDays.find((d) => d.date === refDate) ||
    enrichedDays.find((d) => d.date === todayDate) ||
    enrichedDays.find((d) => !d.is_historical) ||
    enrichedDays[enrichedDays.length - 1] ||
    null;

  const harvestDt = DateTime.fromISO(harvestDate, { zone: 'Asia/Dhaka' });
  const windowStart = harvestDt.isValid
    ? DateTime.max(DateTime.fromISO(refDate, { zone: 'Asia/Dhaka' }), harvestDt.minus({ days: 5 })).toISODate()
    : refDate;
  const windowEnd = harvestDt.isValid
    ? harvestDt.plus({ days: 10 }).toISODate()
    : DateTime.fromISO(refDate, { zone: 'Asia/Dhaka' }).plus({ days: 35 }).toISODate();

  let windowCandidates = enrichedDays.filter(
    (d) => !d.is_historical && d.date >= windowStart && d.date <= windowEnd
  );
  if (windowCandidates.length === 0) {
    windowCandidates = enrichedDays.filter((d) => !d.is_historical && d.date >= refDate).slice(0, 35);
  }
  if (windowCandidates.length === 0) {
    windowCandidates = enrichedDays.filter((d) => !d.is_historical);
  }

  const bestSellDay = windowCandidates.reduce(
    (best, cur) => (!best || cur.farm_profit_at_market > best.farm_profit_at_market ? cur : best),
    null
  );

  const harvestEntry =
    enrichedDays.find((d) => d.date === harvestDate) ||
    windowCandidates[0] ||
    todayEntry;

  return {
    days: enrichedDays,
    today: todayEntry,
    farmComparison: {
      isDemoFarm,
      farmName,
      batchId: batch._id || null,
      batchName: batch.batchName || 'Active Flock',
      chickenType: batch.chickenType || 'Broiler',
      initialChickens: batch.initialChickens || 0,
      survivingBirds: planned.survivingBirds,
      mortalityRatePct: planned.mortalityRatePct,
      currentAgeDays: computedAge,
      cycleLengthDays,
      remainingDays,
      harvestDate,
      targetHarvestWeightKg: planned.targetWeightKg,
      effectiveMeatKg: planned.effectiveMeatKg,
      projectedTotalCost: planned.projectedTotalCost,
      totalSpentToDate: planned.totalSpentToDate,
      plannedSalePricePerKg: plannedSalePrice,
      breakEvenPricePerKg: breakEvenPrice,
      plannedProfit: planned.predictedProfit,
      plannedRevenue: planned.projectedRevenue,
      farmColorCounts,
      todayVsMarket: todayEntry
        ? {
            date: todayEntry.date,
            marketPricePerKg: todayEntry.predicted_price,
            marketColor: todayEntry.calendar_color,
            farmCalendarColor: todayEntry.farm_calendar_color,
            farmSignal: todayEntry.farm_signal,
            farmProfitAtMarket: todayEntry.farm_profit_at_market,
            profitDiffVsPlan: todayEntry.profit_diff_vs_plan,
            priceDiffVsPlan: todayEntry.price_diff_vs_plan,
            marginAboveBreakEvenBdt: todayEntry.margin_above_breakeven_bdt,
            marginAboveBreakEvenPct: todayEntry.margin_above_breakeven_pct
          }
        : null,
      harvestVsMarket: harvestEntry
        ? {
            date: harvestEntry.date,
            marketPricePerKg: harvestEntry.predicted_price,
            farmCalendarColor: harvestEntry.farm_calendar_color,
            farmSignal: harvestEntry.farm_signal,
            farmProfitAtMarket: harvestEntry.farm_profit_at_market,
            profitDiffVsPlan: harvestEntry.profit_diff_vs_plan
          }
        : null,
      bestSellDay: bestSellDay
        ? {
            date: bestSellDay.date,
            dayOfWeek: bestSellDay.day_of_week,
            marketPricePerKg: bestSellDay.predicted_price,
            farmCalendarColor: bestSellDay.farm_calendar_color,
            farmProfitAtMarket: bestSellDay.farm_profit_at_market,
            gainVsToday: todayEntry ? bestSellDay.farm_profit_at_market - todayEntry.farm_profit_at_market : 0
          }
        : null
    }
  };
}

/**
 * GET /api/market-calendar
 */
router.get('/', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === 'true' || req.query.refresh === '1';
    const data = await getMarketForecastData(forceRefresh);
    const todayDate = DateTime.now().setZone('Asia/Dhaka').toISODate();
    const user = getOptionalUser(req);

    const farmCtx = await resolveFarmAndBatch({
      user,
      batchId: req.query.batchId,
      farmId: req.query.farmId
    });

    const compared = compareFarmWithMarket(
      data,
      farmCtx,
      todayDate,
      typeof req.query.operatingDate === 'string' ? req.query.operatingDate : null
    );

    const requestedMonth = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
      ? req.query.month
      : null;

    const filteredDays = requestedMonth
      ? compared.days.filter((d) => d.date.startsWith(requestedMonth))
      : compared.days;

    res.json({
      success: true,
      todayDate,
      ...data,
      today: compared.today || data.days[data.days.length - 1] || null,
      farmComparison: compared.farmComparison,
      days: filteredDays
    });
  } catch (err) {
    console.error('Market calendar error:', err);
    res.status(500).json({
      success: false,
      message: 'Failed to load Bangladesh Broiler Market calendar forecast.',
      error: err.message
    });
  }
});

/**
 * POST /api/market-calendar/compare
 * Accepts live active batch & farm overrides from Your Farm / Marketplace
 */
router.post('/compare', async (req, res) => {
  try {
    const { batch, farmName, batchId, farmId, operatingDate, month, refresh } = req.body || {};
    const forceRefresh = refresh === true || refresh === 'true' || refresh === '1';
    const data = await getMarketForecastData(forceRefresh);
    const todayDate = DateTime.now().setZone('Asia/Dhaka').toISODate();
    const user = getOptionalUser(req);

    const farmCtx = await resolveFarmAndBatch({
      user,
      batchId,
      farmId,
      inlineBatch: batch,
      inlineFarmName: farmName
    });

    const compared = compareFarmWithMarket(
      data,
      farmCtx,
      todayDate,
      typeof operatingDate === 'string' ? operatingDate : null
    );

    const requestedMonth = typeof month === 'string' && /^\d{4}-\d{2}$/.test(month) ? month : null;
    const filteredDays = requestedMonth
      ? compared.days.filter((d) => d.date.startsWith(requestedMonth))
      : compared.days;

    res.json({
      success: true,
      todayDate,
      ...data,
      today: compared.today || data.days[data.days.length - 1] || null,
      farmComparison: compared.farmComparison,
      days: filteredDays
    });
  } catch (err) {
    console.error('Market calendar comparison error:', err);
    res.status(500).json({
      success: false,
      message: 'Failed to compare farm telemetry with broiler market ML.',
      error: err.message
    });
  }
});

module.exports = router;
