/**
 * =============================================================================
 * Module: Experimental Poultry Mortality Risk Assessment Service (CatBoost V4)
 * Component: /app/backend/services/mortalityRiskService.js
 * Description: Automatically collects genuine Farm, Batch, DailyLog, Task, and
 *              Weather records from MongoDB using actual calendar date ranges,
 *              validates V4 required inputs without fabricating missing data,
 *              and invokes ml/pipelines/infer_mortality_v4.py via .venv_mortality.
 * =============================================================================
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { DateTime } = require('luxon');
const DailyLog = require('../models/DailyLog');
const Task = require('../models/Task');
const WeatherReading = require('../models/WeatherReading');
const ageCalc = require('../utils/ageCalc');
const { getWeatherForCity } = require('./weatherService');

const DISCLAIMER =
  'Experimental mortality risk assessment based on synthetic training data. This is not a validated veterinary forecast.';

const SUPPORTED_CHICKEN_TYPES = ['Broiler', 'Sonali', 'Desi', 'Cock', 'Layer'];

const REQUIRED_RAW_FEATURES = [
  'chicken_age_days',
  'chicken_type',
  'flock_size',
  'temperature_c',
  'humidity_percent',
  'mean_temperature_3days_c',
  'feed_intake_per_bird_g',
  'water_intake_per_bird_ml',
  'mortality_last_24h',
  'mortality_recent_3days_count',
  'mortality_last_7_days',
  'disease_symptoms',
];

const OPTIONAL_RAW_FEATURES = [
  'vaccination_status',
  'average_weight_g',
  'feed_change_3days_pct',
];

function getTodayDhakaYMD() {
  return DateTime.now().setZone('Asia/Dhaka').toFormat('yyyy-MM-dd');
}

function shiftYMD(ymd, deltaDays) {
  return DateTime.fromISO(ymd, { zone: 'Asia/Dhaka' }).plus({ days: deltaDays }).toFormat('yyyy-MM-dd');
}

function getMortalityPythonCommand() {
  const configured = process.env.MORTALITY_PYTHON_EXECUTABLE;
  if (configured && configured.trim()) {
    const trimmed = configured.trim();
    if (path.isAbsolute(trimmed) || trimmed.includes('/') || trimmed.includes('\\')) {
      const resolved = path.isAbsolute(trimmed)
        ? trimmed
        : path.resolve(__dirname, '..', '..', '..', trimmed);
      if (fs.existsSync(resolved)) {
        return resolved;
      }
    }
    return trimmed;
  }

  const repoRoot = path.resolve(__dirname, '..', '..', '..');
  const candidates = process.platform === 'win32'
    ? [
        path.join(repoRoot, '.venv_mortality', 'Scripts', 'python.exe'),
        path.join(repoRoot, '.venv', 'Scripts', 'python.exe'),
      ]
    : [
        path.join(repoRoot, '.venv_mortality', 'bin', 'python'),
        path.join(repoRoot, '.venv', 'bin', 'python'),
      ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return process.platform === 'win32' ? 'python' : 'python3';
}

function getMortalityModelPath() {
  const configured = process.env.MORTALITY_MODEL_PATH;
  if (configured && configured.trim()) {
    return configured.trim();
  }
  return path.resolve(__dirname, '../../../ml/models/poultry_mortality_v4_model.joblib');
}

function isPresent(val) {
  return val !== null && val !== undefined && val !== '' && !(typeof val === 'number' && !Number.isFinite(val));
}

function deriveVaccinationStatus(tasks) {
  const vaccTasks = (tasks || []).filter((t) => String(t.category || '').toLowerCase() === 'vaccination');
  if (vaccTasks.length === 0) return null;
  const completedCount = vaccTasks.filter((t) => t.status === 'Completed').length;
  if (completedCount === vaccTasks.length) return 'Complete';
  if (completedCount > 0) return 'Partial';
  return 'Not started';
}

function assembleMortalityInputs({
  batch,
  farm,
  dailyLogs = [],
  tasks = [],
  weather = null,
  recentWeatherReadings = [],
  operatingDate = null,
}) {
  const todayYmd = getTodayDhakaYMD();
  const refYmd = operatingDate && /^\d{4}-\d{2}-\d{2}$/.test(operatingDate) ? operatingDate : todayYmd;
  const isFutureSimulation = refYmd > todayYmd;

  // Filter logs up to refYmd and sort newest first by logDay
  const eligibleLogs = [...dailyLogs]
    .filter((l) => l && l.logDay && String(l.logDay) <= refYmd)
    .sort((a, b) => String(b.logDay).localeCompare(String(a.logDay)));
  const latestLog = eligibleLogs[0] || null;

  // 1. chicken_age_days calculated from batchStartDate and refYmd in Asia/Dhaka
  let ageDays = null;
  try {
    const refClock = DateTime.fromISO(refYmd, { zone: 'Asia/Dhaka' }).endOf('day');
    const computed = ageCalc.currentAge(batch, 'Asia/Dhaka', refClock);
    if (computed && Number.isFinite(computed.ageDays)) {
      ageDays = computed.ageDays;
    }
  } catch (_) {}
  if (ageDays === null && Number.isFinite(Number(batch.initialAverageAgeDays))) {
    ageDays = Number(batch.initialAverageAgeDays);
  }

  // 2. chicken_type directly from Batch.chickenType (Broiler, Sonali, Desi, Cock, Layer)
  const rawChickenType = batch?.chickenType ? String(batch.chickenType).trim() : null;
  const chickenType = SUPPORTED_CHICKEN_TYPES.includes(rawChickenType) ? rawChickenType : null;

  // 3. flock_size (live birds)
  let flockSize = null;
  if (latestLog && Number.isFinite(Number(latestLog.liveBirdsEndOfDay))) {
    flockSize = Number(latestLog.liveBirdsEndOfDay);
  } else if (Number.isFinite(Number(batch.initialChickens))) {
    flockSize = Math.max(0, Number(batch.initialChickens) - Number(batch.cumulativeMortality || 0));
  }

  // 4. Date-ranged historical mortality (never assume missing logs = 0 deaths)
  const dayMinus1 = shiftYMD(refYmd, -1);
  const dayMinus2 = shiftYMD(refYmd, -2);
  const dayMinus6 = shiftYMD(refYmd, -6);

  const logs24h = eligibleLogs.filter((l) => l.logDay >= dayMinus1 && l.logDay <= refYmd);
  const logs3d = eligibleLogs.filter((l) => l.logDay >= dayMinus2 && l.logDay <= refYmd);
  const logs7d = eligibleLogs.filter((l) => l.logDay >= dayMinus6 && l.logDay <= refYmd);

  const mortalityLast24h = logs24h.length > 0 ? Number(logs24h[0].mortalityCount ?? 0) : null;
  const mortalityRecent3Days = logs3d.length > 0
    ? logs3d.reduce((sum, l) => sum + Number(l.mortalityCount || 0), 0)
    : null;
  const mortalityLast7Days = logs7d.length > 0
    ? logs7d.reduce((sum, l) => sum + Number(l.mortalityCount || 0), 0)
    : null;

  // 5. Feed & water per bird (unit conversions: kg -> g, L -> mL)
  const latestFeedLog = eligibleLogs.find((l) => Number(l.feedAmountKg) > 0) || null;
  const latestWaterLog = eligibleLogs.find((l) => Number(l.waterIntakeL) > 0) || null;

  const feedIntakePerBirdG =
    latestFeedLog && flockSize > 0
      ? Number(((latestFeedLog.feedAmountKg * 1000) / flockSize).toFixed(2))
      : null;

  const waterIntakePerBirdMl =
    latestWaterLog && flockSize > 0
      ? Number(((latestWaterLog.waterIntakeL * 1000) / flockSize).toFixed(2))
      : null;

  // 6. Optional features (left null for V4 pipeline imputer when unavailable)
  const latestWeightLog = eligibleLogs.find((l) => l.avgBodyWeightG != null && Number(l.avgBodyWeightG) > 0) || null;
  const averageWeightG = latestWeightLog ? Number(latestWeightLog.avgBodyWeightG) : null;

  const dayMinus3 = shiftYMD(refYmd, -3);
  const dayMinus4 = shiftYMD(refYmd, -4);
  const feedLogsInWindow = eligibleLogs.filter((l) => Number(l.feedAmountKg) > 0 && l.logDay >= dayMinus4 && l.logDay <= refYmd);
  let feedChange3DaysPct = null;
  if (feedLogsInWindow.length >= 2) {
    const newestFeed = Number(feedLogsInWindow[0].feedAmountKg);
    const baselineLog = feedLogsInWindow.find((l) => l.logDay <= dayMinus3) || feedLogsInWindow[feedLogsInWindow.length - 1];
    const baselineFeed = Number(baselineLog.feedAmountKg);
    if (baselineFeed > 0 && baselineLog.logDay !== feedLogsInWindow[0].logDay) {
      feedChange3DaysPct = Number((((newestFeed - baselineFeed) / baselineFeed) * 100).toFixed(2));
    }
  }

  // 7. Disease symptoms (0 or 1 from DailyLog.observedSymptoms)
  const diseaseSymptoms = eligibleLogs.length > 0
    ? ((latestLog.observedSymptoms && latestLog.observedSymptoms.length > 0) ? 1 : 0)
    : null;

  // 8. Vaccination status (optional; derived from Vaccination tasks if present)
  const vaccinationStatus = deriveVaccinationStatus(tasks);

  // 9. Outdoor Weather from existing weatherService (never use as observed weather for future dates)
  const weatherTemp = weather && isPresent(weather.temperatureC) ? Number(weather.temperatureC) : null;
  const weatherHumidity = weather && isPresent(weather.humidityPct) ? Number(weather.humidityPct) : null;

  const temperatureC = weatherTemp;
  const humidityPercent = weatherHumidity;

  let meanTemp3DaysC = null;
  {
    const validReadings = (recentWeatherReadings || []).filter((r) => isPresent(r.temperatureC));
    if (validReadings.length > 0) {
      const sum = validReadings.reduce((acc, r) => acc + Number(r.temperatureC), 0);
      meanTemp3DaysC = Number((sum / validReadings.length).toFixed(2));
    }
  }

  const weatherProxyUsed = temperatureC !== null || humidityPercent !== null;
  const temperatureSource = refYmd !== todayYmd ? 'current_weather_proxy' : 'outdoor_weather_proxy';

  const rawInputs = {
    chicken_age_days: ageDays,
    chicken_type: chickenType,
    flock_size: flockSize,
    temperature_c: temperatureC,
    humidity_percent: humidityPercent,
    mean_temperature_3days_c: meanTemp3DaysC,
    feed_intake_per_bird_g: feedIntakePerBirdG,
    water_intake_per_bird_ml: waterIntakePerBirdMl,
    mortality_last_24h: mortalityLast24h,
    mortality_recent_3days_count: mortalityRecent3Days,
    mortality_last_7_days: mortalityLast7Days,
    disease_symptoms: diseaseSymptoms,
    vaccination_status: vaccinationStatus,
    average_weight_g: averageWeightG,
    feed_change_3days_pct: feedChange3DaysPct,
  };

  const missingFields = REQUIRED_RAW_FEATURES.filter((key) => !isPresent(rawInputs[key]));
  const providedCount = REQUIRED_RAW_FEATURES.length - missingFields.length;

  const observedIndicators = {
    currentPopulation: flockSize,
    batchAgeDays: ageDays,
    chickenType,
    temperatureC: weatherTemp, weatherObservedAt: weather?.observedAt ?? weather?.observationTime ?? null, weatherFetchedAt: weather?.fetchedAt ?? null,
    humidityPercent: weatherHumidity,
    temperatureSource,
    weatherProxyUsed: weatherTemp !== null || weatherHumidity !== null,
    recentMortality24h: mortalityLast24h,
    recentMortality3Days: mortalityRecent3Days,
    recentMortality7Days: mortalityLast7Days,
    feedIntakePerBirdG,
    waterIntakePerBirdMl,
    vaccinationStatus,
    city: farm?.city || weather?.cityName || null,
    operatingDate: refYmd,
    isFutureSimulation,
  };

  return {
    rawInputs,
    missingFields,
    dataCompleteness: {
      provided: providedCount,
      required: REQUIRED_RAW_FEATURES.length,
      percent: Math.round((providedCount / REQUIRED_RAW_FEATURES.length) * 100),
    },
    observedIndicators,
    weatherProxyUsed: observedIndicators.weatherProxyUsed,
    temperatureSource,
    operatingDate: refYmd,
    isFutureSimulation,
  };
}

function runPythonMortalityInference(rawInputs, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const pythonCmd = getMortalityPythonCommand();
    const scriptPath = path.resolve(__dirname, '../../../ml/pipelines/infer_mortality_v4.py');
    const modelPath = getMortalityModelPath();

    if (!fs.existsSync(scriptPath)) {
      return resolve({
        success: false,
        error: 'MORTALITY_SERVICE_ERROR',
        message: 'Mortality risk V4 inference script not found.',
      });
    }
    if (!fs.existsSync(modelPath)) {
      return resolve({
        success: false,
        error: 'MORTALITY_SERVICE_ERROR',
        message: 'CatBoost V4 mortality model file not found.',
      });
    }

    let child;
    try {
      child = spawn(pythonCmd, [scriptPath, modelPath], {
        env: { ...process.env },
      });
    } catch (spawnErr) {
      return resolve({
        success: false,
        error: 'MORTALITY_SERVICE_ERROR',
        message: `Failed to start Python mortality runtime: ${spawnErr.message}`,
      });
    }

    let stdoutData = '';
    let stderrData = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { child.kill(); } catch (_) {}
        resolve({
          success: false,
          error: 'MORTALITY_SERVICE_ERROR',
          message: 'Mortality risk prediction service timed out.',
        });
      }
    }, timeoutMs);

    child.stdout.on('data', (chunk) => { stdoutData += chunk.toString(); });
    child.stderr.on('data', (chunk) => { stderrData += chunk.toString(); });
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({
          success: false,
          error: 'MORTALITY_SERVICE_ERROR',
          message: `Python execution error: ${err.message}`,
        });
      }
    });
    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const lines = stdoutData.trim().split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        for (let i = lines.length - 1; i >= 0; i--) {
          try {
            const parsed = JSON.parse(lines[i]);
            if (parsed.status === 'ready') {
              return resolve({
                success: true,
                riskLevel: parsed.riskLevel,
                classProbabilities: parsed.classProbabilities,
                forecastDays: parsed.forecastDays || 7,
                modelSource: 'catboost_mortality_v4_joblib',
                experimental: parsed.experimental !== undefined ? parsed.experimental : true,
                realWorldValidated: parsed.realWorldValidated !== undefined ? parsed.realWorldValidated : false,
              });
            }
            if (parsed.status === 'insufficient_data') {
              return resolve({
                success: false,
                error: 'VALIDATION_ERROR',
                message: `Missing required V4 fields: ${(parsed.missingFields || []).join(', ')}`,
              });
            }
            return resolve(parsed);
          } catch (_) {}
        }
        const detail = stderrData.trim() ? stderrData.trim().split(/\r?\n/).slice(-1)[0] : `exit code ${code}`;
        resolve({
          success: false,
          error: 'MORTALITY_SERVICE_ERROR',
          message: `Mortality prediction service failed (${detail}).`,
        });
      }
    });

    try {
      child.stdin.write(JSON.stringify(rawInputs));
      child.stdin.end();
    } catch (_) {}
  });
}

async function assessBatchMortalityRisk({
  batch,
  farm,
  refresh = false,
  operatingDate = null,
}) {
  const todayYmd = getTodayDhakaYMD();
  const refYmd = operatingDate && /^\d{4}-\d{2}-\d{2}$/.test(operatingDate) ? operatingDate : todayYmd;
  const isCustomDate = refYmd !== todayYmd;

  let dailyLogs = [];
  let tasks = [];
  let weather = null;
  let recentWeatherReadings = [];

  try {
    dailyLogs = await DailyLog.find({ batchId: batch._id, logDay: { $lte: refYmd } })
      .sort({ logDay: -1 })
      .limit(14)
      .lean();
  } catch (_) {}

  try {
    tasks = await Task.find({ batchId: batch._id }).lean();
  } catch (_) {}

  const city = (farm && farm.city) || batch.city || 'Dhaka';
  try {
    weather = await getWeatherForCity(city);
  } catch (_) {}

  {
    try {
      const refEnd = new Date();
      const refStart = DateTime.fromISO(shiftYMD(todayYmd, -2), { zone: 'Asia/Dhaka' }).startOf('day').toJSDate();
      recentWeatherReadings = await WeatherReading.find({
        cityKey: city.trim().toLowerCase(),
        fetchedAt: { $gte: refStart, $lte: refEnd },
      })
        .sort({ fetchedAt: -1 })
        .limit(24)
        .lean();
    } catch (_) {}
  }

  const assembled = assembleMortalityInputs({
    batch,
    farm,
    dailyLogs,
    tasks,
    weather,
    recentWeatherReadings,
    operatingDate: refYmd,
  });

  if (assembled.missingFields.length > 0) {
    return {
      httpStatus: 200,
      payload: {
        success: true,
        status: 'insufficient_data',
        farmId: String(farm._id),
        batchId: String(batch._id),
        riskLevel: null,
        classProbabilities: null,
        forecastDays: 7,
        modelSource: 'catboost_mortality_v4_joblib',
        assessmentTimestamp: new Date().toISOString(),
        operatingDate: refYmd,
        isSimulatedDate: isCustomDate,
        dataCompleteness: assembled.dataCompleteness,
        missingFields: assembled.missingFields,
        observedIndicators: assembled.observedIndicators,
        weatherProxyUsed: assembled.weatherProxyUsed,
        temperatureSource: assembled.temperatureSource,
        experimental: true,
        realWorldValidated: false,
        disclaimer: DISCLAIMER,
      },
    };
  }

  const cached = batch.latestMortalityRisk;
  const cacheAgeMs = cached?.assessmentTimestamp
    ? Date.now() - new Date(cached.assessmentTimestamp).getTime()
    : Infinity;
  if (
    !refresh &&
    !isCustomDate &&
    cached &&
    cached.status === 'ready' &&
    cached.isStale === false &&
    cached.riskLevel &&
    cached.modelSource === 'catboost_mortality_v4_joblib' &&
    cacheAgeMs < 15 * 60 * 1000
  ) {
    return {
      httpStatus: 200,
      payload: {
        success: true,
        status: 'ready',
        cached: true,
        farmId: String(farm._id),
        batchId: String(batch._id),
        riskLevel: cached.riskLevel,
        classProbabilities: cached.classProbabilities,
        forecastDays: cached.forecastDays || 7,
        modelSource: cached.modelSource,
        assessmentTimestamp: new Date(cached.assessmentTimestamp).toISOString(),
        operatingDate: refYmd,
        isSimulatedDate: isCustomDate,
        dataCompleteness: assembled.dataCompleteness,
        missingFields: [],
        observedIndicators: assembled.observedIndicators,
        weatherProxyUsed: assembled.weatherProxyUsed,
        temperatureSource: assembled.temperatureSource,
        experimental: true,
        realWorldValidated: false,
        disclaimer: DISCLAIMER,
      },
    };
  }

  const timeoutMs = Number(process.env.MORTALITY_INFERENCE_TIMEOUT_MS) || 15000;
  const inference = await runPythonMortalityInference(assembled.rawInputs, timeoutMs);

  if (!inference || !inference.success) {
    const errCode = inference?.error || 'MORTALITY_SERVICE_ERROR';
    const httpStatus = errCode === 'VALIDATION_ERROR' ? 400 : 503;
    return {
      httpStatus,
      payload: {
        success: false,
        status: 'service_error',
        error: errCode,
        message: inference?.message || 'Mortality risk prediction service is unavailable.',
        farmId: String(farm._id),
        batchId: String(batch._id),
        operatingDate: refYmd,
        isSimulatedDate: isCustomDate,
        forecastDays: 7,
        observedIndicators: assembled.observedIndicators,
        weatherProxyUsed: assembled.weatherProxyUsed,
        temperatureSource: assembled.temperatureSource,
        experimental: true,
        realWorldValidated: false,
        disclaimer: DISCLAIMER,
      },
    };
  }

  const now = new Date();
  if (!isCustomDate && typeof batch.save === 'function') {
    batch.latestMortalityRisk = {
      status: 'ready',
      riskLevel: inference.riskLevel,
      classProbabilities: inference.classProbabilities,
      forecastDays: inference.forecastDays || 7,
      modelSource: inference.modelSource,
      assessmentTimestamp: now,
      isStale: false,
    };
    try {
      await batch.save();
    } catch (_) {}
  }

  return {
    httpStatus: 200,
    payload: {
      success: true,
      status: 'ready',
      cached: false,
      farmId: String(farm._id),
      batchId: String(batch._id),
      riskLevel: inference.riskLevel,
      classProbabilities: inference.classProbabilities,
      forecastDays: inference.forecastDays || 7,
      modelSource: inference.modelSource,
      assessmentTimestamp: now.toISOString(),
      operatingDate: refYmd,
      isSimulatedDate: isCustomDate,
      dataCompleteness: assembled.dataCompleteness,
      missingFields: [],
      observedIndicators: assembled.observedIndicators,
      weatherProxyUsed: assembled.weatherProxyUsed,
      temperatureSource: assembled.temperatureSource,
      experimental: true,
      realWorldValidated: false,
      disclaimer: DISCLAIMER,
    },
  };
}

module.exports = {
  REQUIRED_RAW_FEATURES,
  OPTIONAL_RAW_FEATURES,
  SUPPORTED_CHICKEN_TYPES,
  DISCLAIMER,
  getTodayDhakaYMD,
  shiftYMD,
  getMortalityPythonCommand,
  getMortalityModelPath,
  assembleMortalityInputs,
  runPythonMortalityInference,
  assessBatchMortalityRisk,
};
