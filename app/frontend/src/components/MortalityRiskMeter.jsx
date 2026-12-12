import React, { useState, useEffect, useCallback, useContext } from 'react';
import {
  Activity,
  RefreshCw,
  AlertTriangle,
  ShieldAlert,
  Info,
  CheckCircle2,
  Clock,
  FlaskConical,
} from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { BatchContext } from '../context/BatchContext';

const MISSING_FIELD_LABELS = {
  chicken_age_days: 'Chicken Age',
  chicken_type: 'Chicken Type',
  flock_size: 'Live Flock Size',
  temperature_c: 'Temperature',
  humidity_percent: 'Humidity',
  mean_temperature_3days_c: '3-Day Mean Temperature',
  feed_intake_per_bird_g: 'Daily Feed Usage',
  water_intake_per_bird_ml: 'Daily Water Usage',
  mortality_last_24h: '24h Mortality Log',
  mortality_recent_3days_count: '3-Day Mortality Log',
  mortality_last_7_days: '7-Day Mortality Log',
  disease_symptoms: 'Daily Health Observation',
};

function getNeedleAngle(status, riskLevel) {
  if (status !== 'ready') return 0;
  if (riskLevel === 'Low') return -60;
  if (riskLevel === 'Moderate') return 0;
  if (riskLevel === 'High') return 60;
  return 0;
}

function getRiskBadgeStyle(status, riskLevel) {
  if (status === 'insufficient_data') {
    return 'bg-slate-800/80 text-slate-300 border-slate-700';
  }
  if (status === 'service_error') {
    return 'bg-rose-500/10 text-rose-300 border-rose-500/30';
  }
  if (riskLevel === 'Low') {
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  }
  if (riskLevel === 'Moderate') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  }
  if (riskLevel === 'High') {
    return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
  }
  return 'bg-slate-800 text-slate-300 border-slate-700';
}

export default function MortalityRiskMeter({ batch, dashboardData, weather }) {
  const { token } = useContext(AuthContext) || {};
  const { operatingDate, isSimulatedDate } = useContext(BatchContext) || {};
  const batchId = batch?._id;
  const farmId = batch?.farmId;

  const [assessment, setAssessment] = useState(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);

  useEffect(() => {
    setAssessment(null);
    setErrorMsg(null);
  }, [batchId, farmId, operatingDate]);

  const fetchAssessment = useCallback(async () => {
    if (!batchId) return;
    const authToken = token || localStorage.getItem('token');
    if (!authToken) return;

    setLoading(true);
    setErrorMsg(null);
    try {
      const qs = operatingDate ? `?operatingDate=${encodeURIComponent(operatingDate)}` : '';
      const res = await fetch(`/api/batches/${batchId}/mortality-risk${qs}`, {
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const data = await res.json();
      if (!res.ok || data.success === false) {
        setAssessment(data);
        setErrorMsg(data.message || 'Mortality prediction service unavailable.');
      } else {
        setAssessment(data);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Unable to reach mortality risk service.');
    } finally {
      setLoading(false);
    }
  }, [batchId, token, operatingDate]);

  // Automatically assess when batch, operating date, or daily logs update
  const dashboardKey = `${dashboardData?.todayLog?.updatedAt || ''}:${batch?.updatedAt || ''}:${batch?.cumulativeMortality ?? ''}:${batch?.cumulativeFeedKg ?? ''}`;
  useEffect(() => {
    fetchAssessment();
  }, [fetchAssessment, dashboardKey]);

  if (!batchId) return null;

  const status = errorMsg ? 'service_error' : (assessment?.status || (loading ? 'loading' : 'insufficient_data'));
  const riskLevel = assessment?.riskLevel || null;
  const needleAngle = getNeedleAngle(status, riskLevel);
  const indicators = assessment?.observedIndicators || {};
  const missingFields = assessment?.missingFields || [];

  const displayTempC = indicators.temperatureC ?? weather?.temperatureC ?? weather?.temperature ?? null;
  const displayHumidityPct = indicators.humidityPercent ?? weather?.humidityPct ?? weather?.humidity ?? null;
  const isWeatherProxy = indicators.weatherProxyUsed ?? (displayTempC != null || displayHumidityPct != null);

  return (
    <div className="p-5 sm:p-6 rounded-3xl bg-slate-900 border border-slate-800 space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0">
            <Activity className="w-4 h-4" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="font-bold text-sm text-slate-100">
                AI Mortality Risk Meter
              </h4>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-semibold">
                Forecast: Next 7 Days
              </span>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                Experimental
              </span>

            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Automatic 7-day CatBoost V4 flock mortality risk screening for {batch.batchName}
            </p>
          </div>
        </div>
      </div>

      {/* Main Gauge + Status Area */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
        {/* Semicircular SVG Gauge */}
        <div className="lg:col-span-5 flex flex-col items-center justify-center p-4 rounded-2xl bg-slate-950/70 border border-slate-800/80">
          <div className="w-full max-w-[260px]">
            <svg viewBox="0 0 240 140" className="w-full h-auto overflow-visible" role="img" aria-label="Mortality Risk Semicircular Gauge">
              {/* Green Segment: Low Risk (-90° to -30°) */}
              <path
                d="M 25 120 A 95 95 0 0 1 72.5 37.7"
                fill="none"
                stroke={status === 'ready' ? '#10b981' : '#334155'}
                strokeOpacity={status === 'ready' ? (riskLevel === 'Low' ? 1 : 0.35) : 0.45}
                strokeWidth="18"
                strokeLinecap="round"
              />
              {/* Amber Segment: Moderate Risk (-30° to +30°) */}
              <path
                d="M 79.5 34.0 A 95 95 0 0 1 160.5 34.0"
                fill="none"
                stroke={status === 'ready' ? '#f59e0b' : '#334155'}
                strokeOpacity={status === 'ready' ? (riskLevel === 'Moderate' ? 1 : 0.35) : 0.45}
                strokeWidth="18"
                strokeLinecap="round"
              />
              {/* Red Segment: High Risk (+30° to +90°) */}
              <path
                d="M 167.5 37.7 A 95 95 0 0 1 215 120"
                fill="none"
                stroke={status === 'ready' ? '#f43f5e' : '#334155'}
                strokeOpacity={status === 'ready' ? (riskLevel === 'High' ? 1 : 0.35) : 0.45}
                strokeWidth="18"
                strokeLinecap="round"
              />

              {/* Segment Labels */}
              <text x="26" y="136" textAnchor="middle" className="fill-emerald-400 text-[9px] font-semibold">Low</text>
              <text x="120" y="15" textAnchor="middle" className="fill-amber-400 text-[9px] font-semibold">Moderate</text>
              <text x="214" y="136" textAnchor="middle" className="fill-rose-400 text-[9px] font-semibold">High</text>

              {/* Animated Needle */}
              <g
                style={{
                  transform: `rotate(${needleAngle}deg)`,
                  transformOrigin: '120px 120px',
                  transition: 'transform 700ms cubic-bezier(0.22, 1, 0.36, 1)',
                }}
              >
                <line
                  x1="120"
                  y1="120"
                  x2="120"
                  y2="38"
                  stroke={status === 'ready' ? '#f8fafc' : '#64748b'}
                  strokeWidth="3.5"
                  strokeLinecap="round"
                />
                <circle cx="120" cy="120" r="7" fill="#f8fafc" stroke="#0f172a" strokeWidth="2.5" />
              </g>
            </svg>
          </div>

          {/* Risk Category Badge */}
          <div className="mt-2 text-center space-y-1.5">
            {loading && !assessment ? (
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold border bg-slate-800 text-slate-300 border-slate-700">
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                Evaluating batch telemetry...
              </span>
            ) : (
              <span className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-extrabold border ${getRiskBadgeStyle(status, riskLevel)}`}>
                {status === 'ready' && riskLevel === 'Low' && <CheckCircle2 className="w-3.5 h-3.5" />}
                {status === 'ready' && riskLevel === 'Moderate' && <AlertTriangle className="w-3.5 h-3.5" />}
                {status === 'ready' && riskLevel === 'High' && <ShieldAlert className="w-3.5 h-3.5" />}
                {status === 'ready'
                  ? `${riskLevel} Risk`
                  : status === 'service_error'
                  ? 'Prediction Service Unavailable'
                  : 'Insufficient Data'}
              </span>
            )}

            {assessment?.assessmentTimestamp && (
              <p className="text-[10px] text-slate-500 flex items-center justify-center gap-1">
                <Clock className="w-3 h-3" />
                Last updated: {new Date(assessment.assessmentTimestamp).toLocaleString()}
              </p>
            )}
          </div>
        </div>

        {/* Right Panel: State Details & Observed Batch Indicators */}
        <div className="lg:col-span-7 space-y-4">
          {status === 'service_error' && (
            <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 space-y-1">
              <div className="font-bold flex items-center gap-1.5 text-rose-300">
                <ShieldAlert className="w-4 h-4" />
                <span>Mortality Prediction Service Unavailable</span>
              </div>
              <p>{errorMsg}</p>
            </div>
          )}

          {status === 'insufficient_data' && (
            <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-bold text-slate-200 flex items-center gap-1.5">
                  <Info className="w-4 h-4 text-amber-400" />
                  Automatic Assessment Pending
                </span>
                {assessment?.dataCompleteness && (
                  <span className="text-[10px] font-mono text-slate-400">
                    {assessment.dataCompleteness.provided}/{assessment.dataCompleteness.required} inputs ({assessment.dataCompleteness.percent}%)
                  </span>
                )}
              </div>
              <p className="text-slate-300 leading-relaxed">
                Risk assessment will appear automatically when sufficient farm records are available.
              </p>
              {missingFields.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {missingFields.map((field) => (
                    <span
                      key={field}
                      className="px-2 py-0.5 rounded-md bg-amber-500/10 border border-amber-500/20 text-amber-300 text-[10px]"
                    >
                      {MISSING_FIELD_LABELS[field] || field}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {status === 'ready' && assessment?.classProbabilities && (
            <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800/80 space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-semibold text-slate-300 uppercase tracking-wider">
                  Model Class Confidence Scores
                </span>
                <span className="text-slate-500 font-mono text-[10px]">
                  {assessment.modelSource}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {['Low', 'Moderate', 'High'].map((cls) => {
                  const prob = assessment.classProbabilities?.[cls];
                  const pct = prob != null ? `${(prob * 100).toFixed(1)}%` : '--';
                  return (
                    <div key={cls} className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 text-center">
                      <div className="text-[10px] text-slate-400">{cls}</div>
                      <div className="text-sm font-bold text-slate-100 mt-0.5">{pct}</div>
                    </div>
                  );
                })}
              </div>
              {riskLevel === 'Low' && (
                <p className="text-[11px] text-emerald-300/90 pt-1">
                  A Low Risk result does not guarantee the flock is safe or disease-free.
                </p>
              )}
            </div>
          )}

          {/* Observed Batch Indicators (only actual available values) */}
          <div className="space-y-2">
            <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
              Observed Farm &amp; Batch Indicators
            </span>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 text-xs">
              <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
                <div className="text-[10px] text-slate-400">Current Population</div>
                <div className="font-bold text-slate-100 mt-0.5">
                  {indicators.currentPopulation != null ? `${indicators.currentPopulation.toLocaleString()} birds` : 'Not recorded'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
                <div className="text-[10px] text-slate-400">Batch Age</div>
                <div className="font-bold text-slate-100 mt-0.5">
                  {indicators.batchAgeDays != null ? `Day ${indicators.batchAgeDays}` : 'Not recorded'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
                <div className="text-[10px] text-slate-400">
                  Temperature {isSimulatedDate ? '(Current weather proxy)' : isWeatherProxy ? '(Outdoor proxy)' : ''}
                </div>
                <div className="font-bold text-slate-100 mt-0.5">
                  {displayTempC != null ? `${displayTempC}°C` : 'Not available'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
                <div className="text-[10px] text-slate-400">
                  Humidity {isSimulatedDate ? '(Current weather proxy)' : isWeatherProxy ? '(Outdoor proxy)' : ''}
                </div>
                <div className="font-bold text-slate-100 mt-0.5">
                  {displayHumidityPct != null ? `${displayHumidityPct}%` : 'Not available'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
                <div className="text-[10px] text-slate-400">Recent Mortality (24h / 7d)</div>
                <div className="font-bold text-slate-100 mt-0.5">
                  {indicators.recentMortality24h != null
                    ? `${indicators.recentMortality24h} / ${indicators.recentMortality7Days ?? '--'} birds`
                    : 'No daily log'}
                </div>
              </div>
              <div className="p-2.5 rounded-xl bg-slate-950/70 border border-slate-800/80">
                <div className="text-[10px] text-slate-400">Feed / Water Intake</div>
                <div className="font-bold text-slate-100 mt-0.5">
                  {indicators.feedIntakePerBirdG != null
                    ? `${indicators.feedIntakePerBirdG} g / ${indicators.waterIntakePerBirdMl ?? '--'} mL`
                    : 'Not recorded'}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Experimental Disclaimer */}
      <div className="p-3 rounded-xl bg-slate-950/90 border border-slate-800/80 flex items-start gap-2 text-[11px] text-slate-400">
        <Info className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          Experimental mortality risk assessment based on synthetic training data. This is not a validated veterinary forecast.
        </p>
      </div>
    </div>
  );
}
