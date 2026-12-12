/**
 * =============================================================================
 * Integration & Unit Tests: EfficientNetB3 Disease Prediction API
 * Component: /app/backend/routes/__tests__/predictDisease.test.js
 * Description: Verifies configurable Python interpreter resolution, real CNN
 *              inference via /api/predict/disease, confidence thresholding
 *              (< 0.70 -> Unidentified), invalid image handling, and
 *              prediction-service error handling without heuristic fallbacks.
 *              Mocks MongoDB persistence to avoid modifying production data.
 * =============================================================================
 */

'use strict';

const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');

// Mock MongoDB models so tests never touch production database records
jest.mock('../../models/Prediction', () => {
  return jest.fn().mockImplementation(() => ({
    save: jest.fn().mockResolvedValue(true)
  }));
});

jest.mock('../../models/DiseaseTreatmentMap', () => ({
  findByLabel: jest.fn().mockResolvedValue(null)
}));

const predictRouter = require('../predict');

function buildApp() {
  const app = express();
  app.use('/api/predict', predictRouter);
  return app;
}

function createTempPng(filePath, rgb = [20, 90, 220]) {
  const { PNG } = require('pngjs');
  const png = new PNG({ width: 64, height: 64 });
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      const idx = (png.width * y + x) << 2;
      png.data[idx] = rgb[0];
      png.data[idx + 1] = rgb[1];
      png.data[idx + 2] = rgb[2];
      png.data[idx + 3] = 255;
    }
  }
  fs.writeFileSync(filePath, PNG.sync.write(png));
}

describe('EfficientNetB3 Disease Prediction Integration', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agrimind-predict-test-'));
  const createdUploadFiles = [];
  const origEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...origEnv };
  });

  afterAll(() => {
    for (const filePath of createdUploadFiles) {
      try {
        if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
      } catch (_) {}
    }
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (_) {}
  });

  test('getPythonCommand() uses configured PYTHON_EXECUTABLE and auto-detects .venv312 when unset', () => {
    delete process.env.PYTHON_EXECUTABLE;
    const autoDetected = predictRouter.getPythonCommand();
    expect(autoDetected).toMatch(/\.venv312/);
    expect(fs.existsSync(autoDetected)).toBe(true);

    process.env.PYTHON_EXECUTABLE = autoDetected;
    expect(predictRouter.getPythonCommand()).toBe(autoDetected);
  });

  test('POST /api/predict/disease returns CNN prediction for valid poultry image', async () => {
    const sampleImage = path.resolve(__dirname, '..', '..', 'uploads', '1786448670431-216787906.jpg');
    expect(fs.existsSync(sampleImage)).toBe(true);

    const app = buildApp();
    const res = await request(app)
      .post('/api/predict/disease')
      .attach('image', sampleImage);

    if (res.body?.savedFilename) {
      createdUploadFiles.push(path.join(predictRouter.uploadsDir, res.body.savedFilename));
    }

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.identified).toBe(true);
    expect(res.body.model_source).toBe('keras_cnn_checkpoint');
    expect(res.body.prediction).toBe('Coccidiosis');
    expect(res.body.confidence).toBeGreaterThanOrEqual(0.70);
    expect(res.body.threshold).toBe(0.70);
    expect(res.body.probabilities).toHaveProperty('Coccidiosis');
    expect(res.body.probabilities).toHaveProperty('Healthy');
    expect(res.body.probabilities).toHaveProperty('Newcastle Disease');
    expect(res.body.probabilities).toHaveProperty('Salmonella');
    expect(Array.isArray(res.body.treatments)).toBe(true);
    expect(res.body.treatments.length).toBeGreaterThan(0);
    expect(Array.isArray(res.body.products)).toBe(true);
  }, 60000);

  test('POST /api/predict/disease returns Unidentified for unrelated image below 70% confidence', async () => {
    const unrelatedPath = path.join(tempDir, 'unrelated.png');
    createTempPng(unrelatedPath, [20, 90, 220]);

    const app = buildApp();
    const res = await request(app)
      .post('/api/predict/disease')
      .attach('image', unrelatedPath);

    if (res.body?.savedFilename) {
      createdUploadFiles.push(path.join(predictRouter.uploadsDir, res.body.savedFilename));
    }

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.identified).toBe(false);
    expect(res.body.prediction).toBe('Unidentified');
    expect(res.body.confidence).toBeLessThan(0.70);
    expect(res.body.treatments).toEqual([]);
    expect(res.body.products).toEqual([]);
  }, 60000);

  test('POST /api/predict/disease returns 400 PREDICTION_ERROR for corrupted image', async () => {
    const badPath = path.join(tempDir, 'corrupted.jpg');
    fs.writeFileSync(badPath, 'not a valid jpeg image');

    const app = buildApp();
    const res = await request(app)
      .post('/api/predict/disease')
      .attach('image', badPath);

    const uploaded = fs.readdirSync(predictRouter.uploadsDir)
      .filter(f => f.endsWith('.jpg'))
      .map(f => path.join(predictRouter.uploadsDir, f));
    // Clean up any newly created file matching the test run by checking mtime
    for (const f of uploaded) {
      try {
        const stat = fs.statSync(f);
        if (Date.now() - stat.mtimeMs < 15000 && stat.size < 100) {
          createdUploadFiles.push(f);
        }
      } catch (_) {}
    }

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.identified).toBe(false);
    expect(res.body.error).toBe('PREDICTION_ERROR');
  }, 30000);

  test('POST /api/predict/disease returns 503 PREDICTION_SERVICE_ERROR when model fails to load (no fallback)', async () => {
    const validPng = path.join(tempDir, 'sample.png');
    createTempPng(validPng, [120, 100, 80]);
    process.env.DISEASE_MODEL_PATH = path.join(tempDir, 'missing_model.keras');

    const app = buildApp();
    const res = await request(app)
      .post('/api/predict/disease')
      .attach('image', validPng);

    expect(res.status).toBe(503);
    expect(res.body.success).toBe(false);
    expect(res.body.identified).toBe(false);
    expect(res.body.error).toBe('PREDICTION_SERVICE_ERROR');
  }, 30000);
});
