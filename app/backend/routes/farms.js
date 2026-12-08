/**
 * =============================================================================
 * Module: Poultry Farm Management & Automated Profit ML Routes
 * Authorship: Machine Learning & Farm Intelligence Team (ML_Project)
 * Component: /app/backend/routes/farms.js
 * Description: High-speed CRUD endpoints for multi-farm management with
 *              sub-millisecond in-memory ML profit estimation & resilient DB persistence.
 * =============================================================================
 */

const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Farm = require('../models/Farm');
const auth = require('../middleware/auth');
const { calculateProfitInstant, calculateBatchProfitForecast } = require('../services/profitEngine');

const JWT_SECRET = process.env.JWT_SECRET || 'agrimind_super_secret_jwt_key_2026';
const isDbConnected = () => mongoose.connection.readyState === 1;

function extractOptionalUser(req) {
  const authHeader = req.header('Authorization') || req.header('x-auth-token');
  if (!authHeader) return null;
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
  if (!token) return null;
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    return decoded.user || decoded;
  } catch {
    return null;
  }
}

// Fast In-Memory ML Profit Engine (Instant <1ms response time)
function runProfitPrediction(data) {
  try {
    const result = calculateProfitInstant(data);
    return Promise.resolve(result);
  } catch (err) {
    return Promise.resolve({
      success: false,
      error: 'CALCULATION_ERROR',
      message: err.message
    });
  }
}

const { store } = require('../config/inMemoryStore');

// In-memory fallback map for instant offline resilience
const inMemoryFarms = store.farms;

// @route   POST /api/farms
// @desc    Register a new poultry farm & calculate ML profit instantly
// @access  Private
router.post('/', auth, async (req, res) => {
  try {
    const currentUserId = req.user.id || req.user._id;
    const {
      farmName,
      ownerName,
      phoneNumber,
      country,
      city,
      chickenType,
      initialChickens,
      flockPurchaseCost,
      averageChickens,
      ageMonths,
      feedKg,
      mortality,
      feedPricePerKg,
      averageMarketEggPrice,
      averageMarketChickenPrice,
      medicineCost,
      vaccinationCost,
      laborCost,
      electricityCost,
      waterCost,
      transportCost,
      otherCost
    } = req.body;

    const resolvedOwnerName = (ownerName || req.user.name || '').trim();
    const resolvedPhone = String(phoneNumber || req.user.mobile || '').trim();

    if (!farmName || !farmName.trim()) {
      return res.status(400).json({ success: false, error: 'Farm name is required.' });
    }
    if (!resolvedOwnerName) {
      return res.status(400).json({ success: false, error: 'Owner name is required.' });
    }
    if (!resolvedPhone) {
      return res.status(400).json({ success: false, error: 'Phone number is mandatory.' });
    }

    const profitResult = await runProfitPrediction(req.body);

    const parsedInitialChickens = parseInt(initialChickens) || 1700;
    const parsedFlockPurchaseCost = parseFloat(flockPurchaseCost) || 0;

    const farmData = {
      farmName: farmName.trim(),
      ownerName: resolvedOwnerName,
      phoneNumber: resolvedPhone,
      country: (country || 'Bangladesh').trim(),
      city: (city || 'Dhaka').trim(),
      chickenType: chickenType || 'Broiler',
      initialChickens: parsedInitialChickens,
      flockPurchaseCost: parsedFlockPurchaseCost,
      averageChickens: parseInt(averageChickens) || Math.max(1, parsedInitialChickens - 50),
      ageMonths: parseFloat(ageMonths) || 2,
      feedKg: parseFloat(feedKg) || 5500,
      mortality: parseFloat(mortality) || 50,
      feedPricePerKg: parseFloat(feedPricePerKg) || 53.25,
      averageMarketEggPrice: parseFloat(req.body.averageMarketEggPrice ?? req.body.eggPrice ?? req.body.egg_price) || 12.0,
      averageMarketChickenPrice: parseFloat(averageMarketChickenPrice) || 195.0,
      eggsProduced: parseFloat(req.body.eggsProduced ?? req.body.eggs_produced ?? req.body.totalEggs) || 0,
      brokenEggs: parseFloat(req.body.brokenEggs ?? req.body.broken_eggs) || 0,
      eggsSold: parseFloat(req.body.eggsSold ?? req.body.eggs_sold) || 0,
      brokenEggPrice: parseFloat(req.body.brokenEggPrice ?? req.body.broken_egg_price) || 0,
      eggPrice: parseFloat(req.body.eggPrice ?? req.body.egg_price ?? req.body.averageMarketEggPrice) || 12.0,
      medicineCost: parseFloat(medicineCost) || 30000,
      vaccinationCost: parseFloat(vaccinationCost) || 12000,
      laborCost: parseFloat(laborCost) || 48000,
      electricityCost: parseFloat(electricityCost) || 21000,
      waterCost: parseFloat(waterCost) || 6000,
      transportCost: parseFloat(transportCost) || 15000,
      otherCost: parseFloat(otherCost) || 9000,
      profitResult,
      totalChickens: parseInt(initialChickens) || 1700,
      location: `${(city || 'Dhaka').trim()}, ${(country || 'Bangladesh').trim()}`,
      userId: currentUserId
    };

    if (isDbConnected()) {
      try {
        const newFarm = new Farm(farmData);
        const savedFarm = await newFarm.save();
        inMemoryFarms.set(savedFarm._id.toString(), savedFarm.toObject());
        return res.status(201).json({ success: true, farm: savedFarm });
      } catch (dbErr) {
        console.warn('MongoDB farm save fallback:', dbErr.message);
      }
    }

    const memoryId = new mongoose.Types.ObjectId().toString();
    const memoryFarm = { _id: memoryId, ...farmData, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    inMemoryFarms.set(memoryId, memoryFarm);
    return res.status(201).json({ success: true, farm: memoryFarm });
  } catch (err) {
    console.error('Error creating farm:', err);
    return res.status(500).json({ success: false, error: 'Failed to create farm.' });
  }
});

// @route   GET /api/farms
// @desc    Get poultry farms owned by the authenticated user (or aggregate public stats when unauthenticated)
// @access  Private for farm records; aggregate stats only when unauthenticated
router.get('/', async (req, res) => {
  try {
    const authUser = extractOptionalUser(req);

    // Unauthenticated requests only receive aggregate platform counts, never another farmer's records
    if (!authUser) {
      let totalFarms = 0;
      let totalBirds = 0;
      if (isDbConnected()) {
        try {
          const statsDocs = await Farm.find().select('initialChickens totalChickens').lean();
          totalFarms = statsDocs.length;
          totalBirds = statsDocs.reduce((s, f) => s + (f.initialChickens || f.totalChickens || 0), 0);
          return res.json({ success: true, count: 0, farms: [], stats: { totalFarms, totalBirds } });
        } catch (_) {}
      }
      const memList = Array.from(inMemoryFarms.values());
      totalFarms = memList.length;
      totalBirds = memList.reduce((s, f) => s + (f.initialChickens || f.totalChickens || 0), 0);
      return res.json({ success: true, count: 0, farms: [], stats: { totalFarms, totalBirds } });
    }

    const currentUserId = authUser.id || authUser._id;

    if (isDbConnected()) {
      try {
        const farms = await Farm.find({ userId: currentUserId }).sort({ createdAt: -1 });
        const list = (farms || []).map(f => {
          const obj = f.toObject ? f.toObject() : f;
          obj.profitResult = calculateProfitInstant(obj);
          inMemoryFarms.set(obj._id.toString(), obj);
          return obj;
        });
        return res.json({ success: true, count: list.length, farms: list });
      } catch (dbErr) {
        console.warn('DB farm list fallback:', dbErr.message);
      }
    }

    const list = Array.from(inMemoryFarms.values())
      .filter(f => f.userId && String(f.userId) === String(currentUserId))
      .map(f => ({ ...f, profitResult: calculateProfitInstant(f) }))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    return res.json({ success: true, count: list.length, farms: list });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to fetch farms.' });
  }
});

// @route   GET /api/farms/:id
// @desc    Get single poultry farm by ID (owned by current user)
// @access  Private
router.get('/:id', auth, async (req, res) => {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user._id;
    let farm = null;

    if (isDbConnected()) {
      try {
        const dbFarm = await Farm.findById(id);
        if (dbFarm) farm = dbFarm.toObject ? dbFarm.toObject() : dbFarm;
      } catch (e) {}
    }

    if (!farm && !isDbConnected()) {
      farm = inMemoryFarms.get(id);
    }

    if (!farm) {
      return res.status(404).json({ success: false, error: 'Farm not found.' });
    }

    if (!farm.userId || String(farm.userId) !== String(currentUserId)) {
      return res.status(403).json({ success: false, error: 'Access denied: You do not own this farm.' });
    }

    farm.profitResult = calculateProfitInstant(farm);
    return res.json({ success: true, farm });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to fetch farm.' });
  }
});

// @route   PUT /api/farms/:id
// @desc    Update farm specs & recalculate ML profit instantly (owner only)
// @access  Private
router.put('/:id', auth, async (req, res) => {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user._id;
    const profitResult = await runProfitPrediction(req.body);

    const { userId: _ignoredUserId, ...safeBody } = req.body;
    const updateData = {
      ...safeBody,
      profitResult,
      updatedAt: new Date().toISOString()
    };

    if (isDbConnected()) {
      try {
        const existingDb = await Farm.findById(id);
        if (!existingDb) {
          return res.status(404).json({ success: false, error: 'Farm not found.' });
        }
        if (!existingDb.userId || String(existingDb.userId) !== String(currentUserId)) {
          return res.status(403).json({ success: false, error: 'Access denied: You do not own this farm.' });
        }
        const updatedFarm = await Farm.findByIdAndUpdate(id, updateData, { new: true, runValidators: true });
        if (updatedFarm) {
          inMemoryFarms.set(id, updatedFarm.toObject());
          return res.json({ success: true, farm: updatedFarm });
        }
      } catch (dbErr) {
        return res.status(500).json({ success: false, error: 'Failed to update farm.' });
      }
    }

    if (inMemoryFarms.has(id)) {
      const existing = inMemoryFarms.get(id);
      if (!existing.userId || String(existing.userId) !== String(currentUserId)) {
        return res.status(403).json({ success: false, error: 'Access denied: You do not own this farm.' });
      }
      const merged = { ...existing, ...updateData };
      inMemoryFarms.set(id, merged);
      return res.json({ success: true, farm: merged });
    }

    return res.status(404).json({ success: false, error: 'Farm not found.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to update farm.' });
  }
});

// @route   DELETE /api/farms/:id
// @desc    Delete a poultry farm (owner only)
// @access  Private
router.delete('/:id', auth, async (req, res) => {
  try {
    const { id } = req.params;
    const currentUserId = req.user.id || req.user._id;

    if (isDbConnected()) {
      try {
        const existingDb = await Farm.findById(id);
        if (!existingDb) {
          return res.status(404).json({ success: false, error: 'Farm not found.' });
        }
        if (!existingDb.userId || String(existingDb.userId) !== String(currentUserId)) {
          return res.status(403).json({ success: false, error: 'Access denied: You do not own this farm.' });
        }
        await Farm.findByIdAndDelete(id);
        inMemoryFarms.delete(id);
        return res.json({ success: true, message: 'Farm deleted successfully.' });
      } catch (e) {
        return res.status(500).json({ success: false, error: 'Failed to delete farm.' });
      }
    }

    const existingMem = inMemoryFarms.get(id);
    if (!existingMem) {
      return res.status(404).json({ success: false, error: 'Farm not found.' });
    }
    if (!existingMem.userId || String(existingMem.userId) !== String(currentUserId)) {
      return res.status(403).json({ success: false, error: 'Access denied: You do not own this farm.' });
    }
    inMemoryFarms.delete(id);
    return res.json({ success: true, message: 'Farm deleted successfully.' });
  } catch (err) {
    return res.status(500).json({ success: false, error: 'Failed to delete farm.' });
  }
});

module.exports = router;
