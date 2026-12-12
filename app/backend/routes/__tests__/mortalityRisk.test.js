/**
 * =============================================================================
 * Integration & Unit Tests: Experimental 7-Day CatBoost V4 Mortality Risk API
 * Component: /app/backend/routes/__tests__/mortalityRisk.test.js
 * =============================================================================
 */

'use strict';

const express = require('express');
const fs = require('fs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const request = require('supertest');

const Batch = require('../../models/Batch');
const Farm = require('../../models/Farm');
const DailyLog = require('../../models/DailyLog');
const Task = require('../../models/Task');
const Alert = require('../../models/Alert');
const WeatherReading = require('../../models/WeatherReading');
jest.mock('../../services/weatherService', () => ({
  getWeatherForCity: jest.fn().mockResolvedValue({ temperatureC: 29.13, humidityPct: 79.51, cityName: 'Gazipur' }),
}));
const weatherService = require('../../services/weatherService');
const mortalityRiskService = require('../../services/mortalityRiskService');
const batchesRouter = require('../batches');

const JWT_SECRET = process.env.JWT_SECRET || 'agrimind_super_secret_jwt_key_2026';

function signUser(id, role = 'farmer') {
  return jwt.sign({ user: { id, role } }, JWT_SECRET, { expiresIn: '1h' });
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/batches', batchesRouter);
  return app;
}

describe('CatBoost V4 7-Day Mortality Risk Assessment API', () => {
  const userAId = new mongoose.Types.ObjectId().toString();
  const userBId = new mongoose.Types.ObjectId().toString();
  const farmAId = new mongoose.Types.ObjectId().toString();
  const batchAId = new mongoose.Types.ObjectId().toString();
  const batchNewId = new mongoose.Types.ObjectId().toString();
  const origEnv = { ...process.env };

  afterEach(() => {
    jest.restoreAllMocks();
    process.env = { ...origEnv };
  });

  test('getMortalityPythonCommand() resolves .venv_mortality separately from PYTHON_EXECUTABLE', () => {
    delete process.env.MORTALITY_PYTHON_EXECUTABLE;
    const cmd = mortalityRiskService.getMortalityPythonCommand();
    expect(cmd).toMatch(/\.venv_mortality/);
    expect(fs.existsSync(cmd)).toBe(true);
  });

  test('rejects unauthenticated requests with 401 and cross-farm user with 403', async () => {
    jest.spyOn(Batch, 'findById').mockResolvedValue({ _id: batchAId, farmId: farmAId, initialChickens: 1000 });
    jest.spyOn(Farm, 'findById').mockResolvedValue({ _id: farmAId, userId: userAId, city: 'Gazipur' });

    const app = buildApp();
    const unauth = await request(app).get(`/api/batches/${batchAId}/mortality-risk`);
    expect(unauth.status).toBe(401);

    const tokenB = signUser(userBId);
    const crossUser = await request(app)
      .get(`/api/batches/${batchAId}/mortality-risk`)
      .set('Authorization', `Bearer ${tokenB}`);
    expect(crossUser.status).toBe(403);
  });

  test('returns structured insufficient_data with weather observedIndicators for a new batch without DailyLogs', async () => {
    const newBatch = {
      _id: batchNewId,
      farmId: farmAId,
      batchName: 'New Empty Batch',
      chickenType: 'Sonali',
      initialChickens: 1200,
      initialAverageAgeDays: 2,
      batchStartDate: new Date(),
      cumulativeMortality: 0,
      latestMortalityRisk: { isStale: true },
    };
    jest.spyOn(Batch, 'findById').mockResolvedValue(newBatch);
    jest.spyOn(Farm, 'findById').mockResolvedValue({ _id: farmAId, userId: userAId, city: 'Gazipur' });
    jest.spyOn(DailyLog, 'find').mockReturnValue({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });
    jest.spyOn(Task, 'find').mockReturnValue({ lean: async () => [] });
    jest.spyOn(WeatherReading, 'find').mockReturnValue({ sort: () => ({ limit: () => ({ lean: async () => [] }) }) });
    weatherService.getWeatherForCity.mockResolvedValue({ temperatureC: 29.13, humidityPct: 79.51, cityName: 'Gazipur' });

    const app = buildApp();
    const res = await request(app)
      .get(`/api/batches/${batchNewId}/mortality-risk`)
      .set('Authorization', `Bearer ${signUser(userAId)}`);

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('insufficient_data');
    expect(res.body.riskLevel).toBeNull();
    expect(res.body.forecastDays).toBe(7);
    expect(res.body.modelSource).toBe('catboost_mortality_v4_joblib');
    expect(res.body.experimental).toBe(true);
    expect(res.body.observedIndicators.temperatureC).toBe(29.13);
    expect(res.body.observedIndicators.humidityPercent).toBe(79.51);
    expect(res.body.missingFields).toEqual(
      expect.arrayContaining(['feed_intake_per_bird_g', 'water_intake_per_bird_ml', 'mortality_last_24h', 'disease_symptoms'])
    );
  });

  test('runs real CatBoost V4 inference automatically from Batch + DailyLog + Weather (Sonali, no manual inputs)', async () => {
    const todayStr = mortalityRiskService.getTodayDhakaYMD();
    const validBatch = {
      _id: batchAId,
      farmId: farmAId,
      batchName: 'Sonali Batch 1',
      chickenType: 'Sonali',
      initialChickens: 3436,
      initialAverageAgeDays: 8,
      batchStartDate: new Date(),
      cumulativeMortality: 33,
      latestMortalityRisk: { isStale: true },
      save: jest.fn().mockResolvedValue(true),
    };

    const logs = [
      { logDay: todayStr, feedAmountKg: 68.54, waterIntakeL: 163.04, mortalityCount: 5, liveBirdsEndOfDay: 3403, avgBodyWeightG: 109.63, observedSymptoms: ['lethargy'] },
      { logDay: mortalityRiskService.shiftYMD(todayStr, -1), feedAmountKg: 67.0, waterIntakeL: 160.0, mortalityCount: 6, liveBirdsEndOfDay: 3408, observedSymptoms: [] },
      { logDay: mortalityRiskService.shiftYMD(todayStr, -2), feedAmountKg: 66.0, waterIntakeL: 158.0, mortalityCount: 5, liveBirdsEndOfDay: 3414, observedSymptoms: [] },
      { logDay: mortalityRiskService.shiftYMD(todayStr, -5), feedAmountKg: 62.0, waterIntakeL: 150.0, mortalityCount: 17, liveBirdsEndOfDay: 3419, observedSymptoms: [] },
    ];

    jest.spyOn(Batch, 'findById').mockResolvedValue(validBatch);
    jest.spyOn(Farm, 'findById').mockResolvedValue({ _id: farmAId, userId: userAId, city: 'Gazipur' });
    jest.spyOn(DailyLog, 'find').mockReturnValue({ sort: () => ({ limit: () => ({ lean: async () => logs }) }) });
    jest.spyOn(Task, 'find').mockReturnValue({ lean: async () => [] }); // optional vaccination_status=null
    jest.spyOn(WeatherReading, 'find').mockReturnValue({ sort: () => ({ limit: () => ({ lean: async () => [{ temperatureC: 28.84 }] }) }) });
    weatherService.getWeatherForCity.mockResolvedValue({ temperatureC: 29.13, humidityPct: 79.51, cityName: 'Gazipur' });

    const app = buildApp();
    const res = await request(app)
      .get(`/api/batches/${batchAId}/mortality-risk?refresh=true`)
      .set('Authorization', `Bearer ${signUser(userAId)}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.status).toBe('ready');
    expect(['Low', 'Moderate', 'High']).toContain(res.body.riskLevel);
    expect(res.body.forecastDays).toBe(7);
    expect(res.body.modelSource).toBe('catboost_mortality_v4_joblib');
    expect(res.body.weatherProxyUsed).toBe(true);
    expect(res.body.experimental).toBe(true);
    expect(res.body.realWorldValidated).toBe(false);
    expect(res.body.observedIndicators.temperatureC).toBe(29.13);
    expect(res.body.observedIndicators.humidityPercent).toBe(79.51);
    expect(res.body.classProbabilities).toHaveProperty('Low');
    expect(res.body.classProbabilities).toHaveProperty('Moderate');
    expect(res.body.classProbabilities).toHaveProperty('High');
    expect(validBatch.save).toHaveBeenCalled();
  }, 30000);

  test('returns 503 MORTALITY_SERVICE_ERROR when V4 model file fails to load (no fallback)', async () => {
    process.env.MORTALITY_MODEL_PATH = 'C:\\nonexistent\\missing_v4.joblib';
    const todayStr = mortalityRiskService.getTodayDhakaYMD();
    const validBatch = {
      _id: batchAId,
      farmId: farmAId,
      batchName: 'Broiler Batch 1',
      chickenType: 'Broiler',
      initialChickens: 1500,
      initialAverageAgeDays: 20,
      batchStartDate: new Date(),
      cumulativeMortality: 4,
      latestMortalityRisk: { isStale: true },
    };
    const logs = [
      { logDay: todayStr, feedAmountKg: 165, waterIntakeL: 330, mortalityCount: 1, liveBirdsEndOfDay: 1496, avgBodyWeightG: 950, observedSymptoms: [] },
    ];
    jest.spyOn(Batch, 'findById').mockResolvedValue(validBatch);
    jest.spyOn(Farm, 'findById').mockResolvedValue({ _id: farmAId, userId: userAId, city: 'Dhaka' });
    jest.spyOn(DailyLog, 'find').mockReturnValue({ sort: () => ({ limit: () => ({ lean: async () => logs }) }) });
    jest.spyOn(Task, 'find').mockReturnValue({ lean: async () => [{ category: 'Vaccination', status: 'Completed' }] });
    jest.spyOn(WeatherReading, 'find').mockReturnValue({ sort: () => ({ limit: () => ({ lean: async () => [{ temperatureC: 26.0 }] }) }) });
    weatherService.getWeatherForCity.mockResolvedValue({ temperatureC: 26.5, humidityPct: 62.0 });

    const app = buildApp();
    const res = await request(app)
      .get(`/api/batches/${batchAId}/mortality-risk?refresh=true`)
      .set('Authorization', `Bearer ${signUser(userAId)}`);

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.error).toBe('MORTALITY_SERVICE_ERROR');
  }, 30000);

  test('labels current weather as a proxy for future simulation operatingDate', () => {
    const assembled = mortalityRiskService.assembleMortalityInputs({
      batch: {
        _id: batchAId,
        farmId: farmAId,
        chickenType: 'Broiler',
        initialChickens: 1000,
        initialAverageAgeDays: 7,
        batchStartDate: new Date('2026-12-11T00:00:00Z'),
        cumulativeMortality: 0,
      },
      farm: { _id: farmAId, city: 'Dhaka' },
      dailyLogs: [],
      tasks: [],
      weather: { temperatureC: 28, humidityPct: 70 },
      operatingDate: '2099-01-15',
    });

    expect(assembled.isFutureSimulation).toBe(true);
    expect(assembled.rawInputs.temperature_c).toBe(28);
    expect(assembled.weatherProxyUsed).toBe(true);
    expect(assembled.temperatureSource).toBe('current_weather_proxy');
    expect(assembled.rawInputs.humidity_percent).toBe(70);
    expect(assembled.rawInputs.mortality_last_24h).toBeNull();
  });

  test('GET /api/batches/:id/dashboard?operatingDate computes age for selected date without mutating batchStartDate', async () => {
    const arrival = new Date('2026-12-11T00:00:00+06:00');
    const mockBatch = {
      _id: batchAId,
      farmId: farmAId,
      batchName: 'Sim Batch',
      chickenType: 'Broiler',
      initialChickens: 1000,
      initialAverageAgeDays: 7,
      batchStartDate: arrival,
      cycleLengthDays: 35,
      cumulativeMortality: 0,
      cumulativeFeedKg: 0,
      cumulativeFeedCost: 0,
      cumulativeMedicineCost: 0,
    };
    jest.spyOn(Batch, 'findById').mockResolvedValue(mockBatch);
    jest.spyOn(Farm, 'findById').mockResolvedValue({ _id: farmAId, userId: userAId, city: 'Dhaka' });
    jest.spyOn(DailyLog, 'findOne').mockResolvedValue(null);
    jest.spyOn(DailyLog, 'getRecentDays').mockResolvedValue([]);
    jest.spyOn(Task, 'find').mockImplementation((q) => {
      if (q && q.isCritical) return Promise.resolve([]);
      return { sort: () => ({ limit: async () => [] }) };
    });
    jest.spyOn(Alert, 'find').mockResolvedValue([]);

    const app = buildApp();
    const res = await request(app)
      .get(`/api/batches/${batchAId}/dashboard?operatingDate=2026-12-18`)
      .set('Authorization', `Bearer ${signUser(userAId)}`);

    expect(res.status).toBe(200);
    expect(res.body.dashboard.batch.currentAge).toBe(14);
    expect(mockBatch.batchStartDate).toEqual(arrival);
  });
});
