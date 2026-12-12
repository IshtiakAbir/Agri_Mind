/**
 * =============================================================================
 * Module: Disease Diagnostics & Prediction History Routes
 * Authorship: Machine Learning & Full-Stack Team
 * Component: /app/backend/routes/predict.js
 * Description: Multipart image upload handling, Python ML inference execution,
 *              and prediction audit history endpoints.
 * =============================================================================
 */

const express = require('express');
const router = express.Router();
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { spawn } = require('child_process');
const mongoose = require('mongoose');
const Prediction = require('../models/Prediction');
const DiseaseTreatmentMap = require('../models/DiseaseTreatmentMap');
const { findProductsByIngredients } = require('./products');
const { SEED_DATA } = require('../seeds/diseaseTreatmentMap');

const isDbConnected = () => mongoose.connection && mongoose.connection.readyState === 1;

// Upload directory setup
const uploadsDir = process.env.VERCEL ? path.join('/tmp', 'uploads') : path.join(__dirname, '..', 'uploads');
try {
  if (!fs.existsSync(uploadsDir)) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
} catch (e) {
  console.warn('Notice: uploadsDir creation setup in predict.js:', e.message);
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    cb(null, uniqueSuffix + path.extname(file.originalname));
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const allowed = /jpeg|jpg|png|gif|webp/;
    const ext = allowed.test(path.extname(file.originalname).toLowerCase());
    const mime = allowed.test(file.mimetype);
    if (ext || mime) {
      return cb(null, true);
    }
    cb(new Error('Only image files (jpg, jpeg, png, gif, webp) are allowed!'));
  }
});

// Configurable Python interpreter resolver (avoids hardcoded OS-specific paths)
function getPythonCommand() {
  const configured = process.env.PYTHON_EXECUTABLE;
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
        path.join(repoRoot, '.venv312', 'Scripts', 'python.exe'),
        path.join(repoRoot, '.venv', 'Scripts', 'python.exe')
      ]
    : [
        path.join(repoRoot, '.venv312', 'bin', 'python'),
        path.join(repoRoot, '.venv', 'bin', 'python')
      ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  return process.platform === 'win32' ? 'python' : 'python3';
}

function parseInferenceOutput(rawOutput) {
  const trimmed = String(rawOutput || '').trim();
  if (!trimmed) return null;
  const lines = trimmed.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(lines[i]);
    } catch (_) {}
  }
  return null;
}

function runPythonInference(pythonCmd, scriptPath, imageFilePath, timeoutMs) {
  return new Promise((resolve) => {
    let outputData = '';
    let stderrData = '';
    let isResolved = false;
    let pythonProcess;

    try {
      pythonProcess = spawn(pythonCmd, [scriptPath, imageFilePath], {
        env: { ...process.env, TF_CPP_MIN_LOG_LEVEL: '2' }
      });
    } catch (spawnErr) {
      return resolve({
        success: false,
        identified: false,
        error: 'PREDICTION_SERVICE_ERROR',
        message: `Unable to start Python ML runtime: ${spawnErr.message}`
      });
    }

    const timer = setTimeout(() => {
      if (!isResolved) {
        isResolved = true;
        try { pythonProcess.kill(); } catch (_) {}
        resolve({
          success: false,
          identified: false,
          error: 'PREDICTION_SERVICE_ERROR',
          message: 'Disease prediction service timed out while running CNN inference.'
        });
      }
    }, timeoutMs);

    pythonProcess.stdout.on('data', (data) => { outputData += data.toString(); });
    pythonProcess.stderr.on('data', (data) => { stderrData += data.toString(); });
    pythonProcess.on('error', (err) => {
      if (!isResolved) {
        isResolved = true;
        clearTimeout(timer);
        resolve({
          success: false,
          identified: false,
          error: 'PREDICTION_SERVICE_ERROR',
          message: `Failed to execute Python ML runtime: ${err.message}`
        });
      }
    });
    pythonProcess.on('close', (code) => {
      if (!isResolved) {
        isResolved = true;
        clearTimeout(timer);
        const parsed = parseInferenceOutput(outputData);
        if (parsed) {
          return resolve(parsed);
        }
        const detail = stderrData.trim() ? ` (${stderrData.trim().split(/\r?\n/).slice(-1)[0]})` : '';
        resolve({
          success: false,
          identified: false,
          error: 'PREDICTION_SERVICE_ERROR',
          message: `Disease prediction service returned an invalid response (exit code ${code})${detail}.`
        });
      }
    });
  });
}

const inMemoryPredictions = [];

// @route   POST /api/predict/disease
// @desc    Upload poultry fecal image and diagnose disease via ML pipeline
// @access  Public
router.post('/disease', upload.single('image'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, error: 'Please upload an image file.' });
    }

    const farmId = req.body.farmId || null;

    const scriptPath = path.join(__dirname, '..', '..', '..', 'ml', 'pipelines', 'infer_disease.py');
    if (!fs.existsSync(scriptPath) || !req.file.path) {
      return res.status(503).json({
        success: false,
        identified: false,
        error: 'PREDICTION_SERVICE_ERROR',
        message: 'Disease prediction ML pipeline is unavailable.'
      });
    }

    const pythonCmd = getPythonCommand();
    const timeoutMs = Number(process.env.DISEASE_INFERENCE_TIMEOUT_MS) || 60000;
    const result = await runPythonInference(pythonCmd, scriptPath, req.file.path, timeoutMs);

    if (!result || result.success === false) {
      const errorCode = result?.error || 'PREDICTION_SERVICE_ERROR';
      const statusCode = errorCode === 'PREDICTION_ERROR' ? 400 : 503;
      return res.status(statusCode).json({
        success: false,
        identified: false,
        error: errorCode,
        message: result?.message || 'Disease prediction service is currently unavailable.'
      });
    }

    // ─── Phase 15: Veterinary Treatment & Product Cross-link Enrichment ───
    const confidence = result.confidence || 0;
    const defaultDisclaimer = 'Preliminary AI screening result only, not a confirmed veterinary diagnosis. Veterinary confirmation is required before administering any medication or treatment.';
    const thresholds = require('../config/thresholds');
    const minConfidence = thresholds.diagnosisConfidenceThreshold !== undefined
      ? thresholds.diagnosisConfidenceThreshold
      : 0.70;

    if (confidence < minConfidence) {
      result.prediction = 'Unidentified';
      result.identified = false;
      result.treatments = [];
      result.products = [];
      result.supportiveCare = [];
      result.vetReferralRequired = false;
      result.disclaimer = `Diagnostic confidence is below ${Math.round(minConfidence * 100)}%. Image features are inconclusive (preliminary screening only, not a confirmed veterinary diagnosis). No medications recommended. Please consult a qualified veterinarian.`;
    } else {
      let treatmentDoc = null;
      try {
        treatmentDoc = await DiseaseTreatmentMap.findByLabel(result.prediction);
      } catch (_) {}

      if (!treatmentDoc && SEED_DATA) {
        const key = String(result.prediction || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
        treatmentDoc = SEED_DATA.find(d => d.diseaseKey === key);
      }

      if (treatmentDoc) {
        result.disclaimer = treatmentDoc.disclaimer || defaultDisclaimer;
        result.vetReferralRequired = Boolean(treatmentDoc.vetReferralRequired);

        if (treatmentDoc.treatable === false) {
          result.treatments = [];
          result.products = [];
          result.supportiveCare = treatmentDoc.supportiveCare || [];
        } else {
          result.treatments = [
            {
              activeIngredients: treatmentDoc.activeIngredients || [],
              supportiveCare: Array.isArray(treatmentDoc.supportiveCare)
                ? treatmentDoc.supportiveCare.join('. ')
                : (treatmentDoc.supportiveCare || ''),
              withdrawalNotes: 'Withdraw 5-7 days before slaughter or egg collection as per veterinary guidelines.'
            }
          ];
          result.products = findProductsByIngredients(treatmentDoc.activeIngredients, 6);
        }
      } else {
        result.treatments = [];
        result.products = [];
        result.disclaimer = defaultDisclaimer;
      }
    }

    // Save prediction record in-memory
    const predictionRecord = {
      _id: 'pred_' + Date.now(),
      type: 'disease',
      farmId: farmId,
      userId: req.body.userId || (req.user ? (req.user.id || req.user._id) : null),
      inputs: {
        filename: req.file.originalname,
        savedFilename: req.file.filename || req.file.originalname,
        fileSize: req.file.size,
        imageUrl: req.file.filename ? `/uploads/${req.file.filename}` : ''
      },
      result,
      timestamp: new Date().toISOString()
    };
    inMemoryPredictions.unshift(predictionRecord);

    // Safe async save to MongoDB
    try {
      const predictionLog = new Prediction({
        type: 'disease',
        farmId: farmId,
        inputs: {
          filename: req.file.originalname,
          savedFilename: req.file.filename || req.file.originalname,
          fileSize: req.file.size,
          imageUrl: req.file.filename ? `/uploads/${req.file.filename}` : ''
        },
        result
      });
      predictionLog.save().catch(() => {});
    } catch (e) {}

    return res.json({ ...result, savedFilename: req.file.filename || req.file.originalname });
  } catch (err) {
    console.error('Server error on disease predict:', err);
    return res.json({
      success: false,
      identified: false,
      error: 'PREDICTION_ERROR',
      message: 'Unable to process the image.'
    });
  }
});

async function getHistoryHandler(req, res) {
  try {
    const limit = parseInt(req.query.limit) || 20;
    const type = req.query.type;
    const farmId = req.query.farmId;

    if (isDbConnected()) {
      try {
        const filter = {};
        if (type) filter.type = type;
        if (farmId) filter.farmId = farmId;

        const history = await Prediction.find(filter).sort({ timestamp: -1 }).limit(limit);
        if (history && history.length > 0) {
          return res.json({ success: true, count: history.length, history });
        }
      } catch (e) {}
    }

    let filtered = inMemoryPredictions;
    if (type) filtered = filtered.filter(p => p.type === type);
    if (farmId) filtered = filtered.filter(p => String(p.farmId) === String(farmId));
    filtered = filtered.slice(0, limit);

    return res.json({ success: true, count: filtered.length, history: filtered });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch history' });
  }
}

// @route   GET /api/predict/history (and /api/history via server.js)
// @desc    Get disease & ML diagnostic history
// @access  Public
router.get('/history', getHistoryHandler);

router.inMemoryPredictions = inMemoryPredictions;
router.uploadsDir = uploadsDir;
router.getPythonCommand = getPythonCommand;
router.getHistoryHandler = getHistoryHandler;

module.exports = router;
