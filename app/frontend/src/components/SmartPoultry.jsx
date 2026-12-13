/**
 * =============================================================================
 * Module: Your Farm — Flock Management Section
 * Component: /app/frontend/src/components/SmartPoultry.jsx
 * Description: Master container for "Your Farm" — shows farm selector,
 *              Farm Summary dashboard with cards, and BatchDashboard for
 *              flock batch lifecycle telemetry.
 * Route: /your-farm (protected; requires login)
 * =============================================================================
 */

import React, { useState, useEffect, useContext, useCallback } from 'react';
import {
  Bird, Warehouse, MapPin, Plus, Check,
  LayoutDashboard, RefreshCw, X, AlertCircle
} from 'lucide-react';
import { BatchContext } from '../context/BatchContext';
import { AuthContext } from '../context/AuthContext';
import BatchDashboard from './BatchDashboard';
import FarmSummary from './FarmSummary';
import ErrorBoundary from './ErrorBoundary';

export default function SmartPoultry({ activeFarmId, setActiveFarmId, setActiveTab }) {
  const { batches, fetchBatches } = useContext(BatchContext);
  const { user, token } = useContext(AuthContext);
  const [farms, setFarms] = useState([]);
  const [loading, setLoading] = useState(true);
  const [activeFarm, setActiveFarm] = useState(null);
  const [view, setView] = useState('batches'); // Default to Batch Operations

  // Create Farm modal state
  const [showCreateFarm, setShowCreateFarm] = useState(false);
  const [creatingFarm, setCreatingFarm] = useState(false);
  const [farmError, setFarmError] = useState(null);
  const [farmForm, setFarmForm] = useState({
    farmName: '',
    ownerName: '',
    phoneNumber: '',
    city: 'Dhaka',
    country: 'Bangladesh',
    chickenType: 'Broiler',
    initialChickens: 1000,
    flockPurchaseCost: 45000,
  });

  useEffect(() => {
    if (user) {
      setFarmForm(prev => ({
        ...prev,
        ownerName: prev.ownerName || user.name || '',
        phoneNumber: prev.phoneNumber || user.mobile || '',
      }));
    }
  }, [user]);

  const fetchFarms = useCallback(async () => {
    const authToken = token || localStorage.getItem('token');
    if (!authToken) {
      setFarms([]);
      setActiveFarm(null);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const res = await fetch('/api/farms', {
        headers: { 'Authorization': `Bearer ${authToken}` }
      });
      const data = await res.json();
      if (data.success && Array.isArray(data.farms) && data.farms.length > 0) {
        setFarms(data.farms);
        let current = null;
        if (activeFarmId) {
          current = data.farms.find(f => f._id === activeFarmId);
        }
        if (!current) {
          current = data.farms[0];
          setActiveFarmId(current._id);
          localStorage.setItem('farmId', current._id);
        }
        setActiveFarm(current);
        fetchBatches(current._id);
      } else {
        setFarms([]);
        setActiveFarm(null);
        setActiveFarmId(null);
        localStorage.removeItem('farmId');
      }
    } catch {
      setFarms([]);
      setActiveFarm(null);
    } finally {
      setLoading(false);
    }
  }, [token, activeFarmId, setActiveFarmId, fetchBatches]);

  useEffect(() => {
    fetchFarms();
  }, [user?.id, token]);

  const handleSelectFarm = (farm) => {
    setActiveFarm(farm);
    setActiveFarmId(farm._id);
    localStorage.setItem('farmId', farm._id);
    fetchBatches(farm._id);
    setView('summary');
  };

  const handleCreateFarm = async (e) => {
    e.preventDefault();
    setFarmError(null);
    if (!farmForm.farmName.trim()) {
      setFarmError('Please enter a farm name.');
      return;
    }
    const authToken = token || localStorage.getItem('token');
    if (!authToken) {
      setFarmError('Please sign in to create a farm.');
      return;
    }
    setCreatingFarm(true);
    try {
      const res = await fetch('/api/farms', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${authToken}`
        },
        body: JSON.stringify({
          ...farmForm,
          farmName: farmForm.farmName.trim(),
          ownerName: (farmForm.ownerName || user?.name || '').trim(),
          phoneNumber: (farmForm.phoneNumber || user?.mobile || '').trim(),
          initialChickens: Number(farmForm.initialChickens) || 1000,
          flockPurchaseCost: Number(farmForm.flockPurchaseCost) || 0,
        })
      });
      const data = await res.json();
      if (data.success && data.farm) {
        const created = data.farm;
        setFarms(prev => [created, ...prev]);
        setActiveFarm(created);
        setActiveFarmId(created._id);
        localStorage.setItem('farmId', created._id);
        setShowCreateFarm(false);
        setFarmForm(prev => ({ ...prev, farmName: '' }));
        fetchBatches(created._id);
      } else {
        setFarmError(data.error || data.message || 'Failed to create farm.');
      }
    } catch (err) {
      setFarmError(err.message || 'Network error creating farm.');
    } finally {
      setCreatingFarm(false);
    }
  };

  const renderCreateFarmModal = () => {
    if (!showCreateFarm) return null;
    return (
      <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/80 backdrop-blur-md flex items-center justify-center p-4">
        <div className="w-full max-w-lg bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                <Warehouse className="w-4 h-4 text-emerald-400" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-100">Create Your Poultry Farm</h3>
                <p className="text-[11px] text-slate-400">Private to your account only</p>
              </div>
            </div>
            <button
              onClick={() => setShowCreateFarm(false)}
              className="p-2 rounded-xl text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={handleCreateFarm} className="p-6 space-y-4 text-left">
            {farmError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
                <span>{farmError}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1.5">Farm Name *</label>
              <input
                type="text"
                required
                placeholder="e.g. Rahman Poultry Agro"
                value={farmForm.farmName}
                onChange={(e) => setFarmForm({ ...farmForm, farmName: e.target.value })}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Owner Name *</label>
                <input
                  type="text"
                  required
                  value={farmForm.ownerName}
                  onChange={(e) => setFarmForm({ ...farmForm, ownerName: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Phone Number *</label>
                <input
                  type="text"
                  required
                  value={farmForm.phoneNumber}
                  onChange={(e) => setFarmForm({ ...farmForm, phoneNumber: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">City / District</label>
                <input
                  type="text"
                  value={farmForm.city}
                  onChange={(e) => setFarmForm({ ...farmForm, city: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Chicken Breed *</label>
                <select
                  value={farmForm.chickenType}
                  onChange={(e) => setFarmForm({ ...farmForm, chickenType: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
                >
                  {['Broiler', 'Sonali', 'Desi', 'Cock', 'Layer'].map(b => (
                    <option key={b} value={b}>{b}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Chicken Population (Birds) *</label>
                <input
                  type="number"
                  min="1"
                  required
                  value={farmForm.initialChickens}
                  onChange={(e) => setFarmForm({ ...farmForm, initialChickens: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1.5">Flock Purchase Cost (BDT ৳) *</label>
                <input
                  type="number"
                  min="0"
                  required
                  placeholder="Total ৳ spent to buy chicks"
                  value={farmForm.flockPurchaseCost}
                  onChange={(e) => setFarmForm({ ...farmForm, flockPurchaseCost: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
                />
                <span className="text-[10px] text-slate-500 mt-1 block">
                  {Number(farmForm.initialChickens) > 0
                    ? `≈ ৳${((Number(farmForm.flockPurchaseCost) || 0) / Number(farmForm.initialChickens)).toFixed(1)} per bird`
                    : 'Total taka spent on buying this flock'}
                </span>
              </div>
            </div>

            <div className="pt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateFarm(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingFarm}
                className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 text-xs font-bold shadow-lg disabled:opacity-50"
              >
                {creatingFarm ? 'Creating...' : 'Create Farm'}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center space-y-3">
          <RefreshCw className="w-8 h-8 text-emerald-400 animate-spin mx-auto" />
          <p className="text-sm text-slate-400">Loading Your Farm...</p>
        </div>
      </div>
    );
  }

  // No farms yet — inviting empty state with Create Farm CTA
  if (farms.length === 0) {
    return (
      <div className="max-w-2xl mx-auto text-center space-y-8 py-16 animate-fade-in">
        <div className="w-24 h-24 rounded-3xl bg-gradient-to-tr from-emerald-500/20 to-teal-500/10 border border-emerald-500/30 flex items-center justify-center mx-auto shadow-xl">
          <Bird className="w-12 h-12 text-emerald-400" />
        </div>
        <div className="space-y-3">
          <h2 className="text-3xl font-extrabold text-slate-100">You don't have a farm yet</h2>
          <p className="text-slate-400 text-base max-w-md mx-auto leading-relaxed">
            Create your first poultry farm to unlock batch management, daily check-ins, AI diagnostics, and profit forecasting.
          </p>
        </div>
        <div>
          <button
            onClick={() => setShowCreateFarm(true)}
            className="px-6 py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-bold text-sm inline-flex items-center gap-2 shadow-xl shadow-emerald-950/60 transition-all hover:scale-[1.02] cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Create Your First Farm
          </button>
        </div>
        {renderCreateFarmModal()}
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-fade-in">
      {/* Farm Switcher — always visible so a one-farm user can discover creating a second farm */}
      <div className="glass-panel rounded-2xl p-4 border border-slate-800">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wider flex items-center gap-1.5">
            <Warehouse className="w-3.5 h-3.5 text-emerald-400" /> Your Farms ({farms.length})
          </h3>
          <button
            onClick={() => setShowCreateFarm(true)}
            className="px-3 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-emerald-400 text-xs font-bold flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add Farm
          </button>
        </div>
        <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
          {farms.map(f => {
            const isActive = f._id === activeFarm?._id;
            return (
              <button
                key={f._id}
                onClick={() => handleSelectFarm(f)}
                className={`px-4 py-2.5 rounded-xl border text-left shrink-0 transition-all ${
                  isActive
                    ? 'bg-emerald-500/15 border-emerald-500/50 shadow-lg'
                    : 'bg-slate-900/80 border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-slate-950/60 border border-slate-800 text-emerald-400">
                    {f.chickenType}
                  </span>
                  <span className="text-xs font-bold text-slate-100 truncate max-w-[150px]">{f.farmName}</span>
                  {isActive && <Check className="w-3 h-3 text-emerald-400" />}
                </div>
                <p className="text-[10px] text-slate-500 mt-1 flex items-center gap-1">
                  <MapPin className="w-2.5 h-2.5" /> {f.city}
                </p>
              </button>
            );
          })}
        </div>
      </div>

      {/* View Switcher */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => setView('batches')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
            view === 'batches'
              ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 shadow-md shadow-emerald-950/40 font-extrabold'
              : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          <Bird className="w-3.5 h-3.5" /> Batch Operations
        </button>
        <button
          onClick={() => setView('summary')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer ${
            view === 'summary'
              ? 'bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 shadow-md shadow-emerald-950/40 font-extrabold'
              : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          <LayoutDashboard className="w-3.5 h-3.5" /> Farm Summary
        </button>
      </div>

      {/* Content */}
      <ErrorBoundary fallbackTitle="Flock View Temporarily Unavailable">
        {view === 'summary' && (
          <FarmSummary
            farm={activeFarm}
            batches={batches.filter(b => String(b.farmId?._id || b.farmId) === String(activeFarm?._id))}
            onNavigateToBatch={(batchId) => setView('batches')}
            onNavigateToDiagnosis={() => setActiveTab && setActiveTab('disease')}
            onOpenMarketCalendar={() => setActiveTab && setActiveTab('market')}
          />
        )}
        {view === 'batches' && (
          <BatchDashboard
            activeFarmId={activeFarm?._id || activeFarmId}
            setActiveFarmId={setActiveFarmId}
            onOpenMarketCalendar={() => setActiveTab && setActiveTab('market')}
          />
        )}
      </ErrorBoundary>

      {renderCreateFarmModal()}
    </div>
  );
}
