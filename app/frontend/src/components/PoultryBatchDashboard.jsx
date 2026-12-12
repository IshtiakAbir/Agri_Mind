import React, { useState, useMemo, useEffect, useContext, useRef } from 'react';
import { BatchContext, computeClientProfitForecast } from '../context/BatchContext';
import {
  Calendar as CalendarIcon,
  CalendarDays,
  Clock,
  Check,
  CheckCheck,
  Syringe,
  Scale,
  Wheat,
  Droplets,
  Wind,
  Activity,
  ClipboardCheck,
  ChevronLeft,
  ChevronRight,
  Bell,
  Sparkles,
  Bird,
  ShieldCheck,
  Package,
  RotateCcw,
  ArrowRight,
  SlidersHorizontal,
  Info,
  TrendingUp,
  DollarSign,
  AlertCircle
} from 'lucide-react';

/**
 * =============================================================================
 * Module: Poultry Batch Calendar & Dynamic Daily Check-in System
 * Component: /app/frontend/src/components/PoultryBatchDashboard.jsx
 * Description: Interactive calendar-driven daily check-in, dynamic flock age
 *              updating automatically based on placement date, and predictive
 *              task reminders embedded directly in Batch Operations.
 * =============================================================================
 */

function getTodayYMD() {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}

/**
 * Calculates flock age and status for any target calendar date.
 * @param {string} targetDateStr - Target date in YYYY-MM-DD
 * @param {string} placementDateStr - Batch start date in YYYY-MM-DD
 * @param {number} initialAgeDays - Age of chicks on arrival day (default 0)
 */
function getFlockAgeForDate(targetDateStr, placementDateStr, initialAgeDays = 0) {
  if (!targetDateStr || !placementDateStr) {
    return { status: 'unknown', age: null, label: '--', shortLabel: '--' };
  }
  try {
    const [ty, tm, td] = targetDateStr.split('-').map(Number);
    const [py, pm, pd] = placementDateStr.split('-').map(Number);

    // Normalize to UTC midnight to avoid time-zone off-by-one errors
    const targetUtc = Date.UTC(ty, tm - 1, td);
    const placementUtc = Date.UTC(py, pm - 1, pd);
    const diffDays = Math.round((targetUtc - placementUtc) / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
      return {
        status: 'pre_placement',
        diffDays,
        age: null,
        label: 'Pre-Placement',
        shortLabel: 'Pre-Flock'
      };
    }

    const baseAge = Number.isFinite(Number(initialAgeDays)) ? Number(initialAgeDays) : 0;
    const age = baseAge + diffDays;
    return {
      status: 'active',
      diffDays,
      age,
      label: `Flock Age: Day ${age}`,
      shortLabel: `Day ${age}`
    };
  } catch {
    return { status: 'unknown', age: null, label: '--', shortLabel: '--' };
  }
}

function addDaysToDateStr(baseDateStr, days) {
  try {
    const [y, m, d] = baseDateStr.split('-').map(Number);
    const dateObj = new Date(Date.UTC(y, m - 1, d));
    dateObj.setUTCDate(dateObj.getUTCDate() + days);
    return dateObj.toISOString().split('T')[0];
  } catch {
    return baseDateStr;
  }
}

function normalizeDateToYMD(d, fallback = getTodayYMD()) {
  if (!d) return fallback;
  if (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.trim())) {
    return d.trim();
  }
  try {
    const dt = new Date(d);
    if (isNaN(dt.getTime())) return fallback;
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Dhaka',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(dt);
  } catch {
    return fallback;
  }
}

export default function PoultryBatchDashboard({
  batch = null,
  dashboardData = null,
  onRefresh = null
}) {
  const { submitDailyLog, updateBatchTask, operatingDate } = useContext(BatchContext) || {};
  const todayStr = operatingDate || getTodayYMD();

  // ─── 1. Batch Identity & Date Configuration ──────────────────────────────────
  const initialPlacementDate = useMemo(() => {
    if (batch?.batchStartDate) {
      return normalizeDateToYMD(batch.batchStartDate, todayStr);
    }
    return batch?.startDate ? normalizeDateToYMD(batch.startDate, todayStr) : todayStr;
  }, [batch?.batchStartDate, batch?.startDate]);

  const [startDate, setStartDate] = useState(initialPlacementDate);
  const [initialAge, setInitialAge] = useState(() => Number(batch?.initialAverageAgeDays ?? 0));
  const [referenceDate, setReferenceDate] = useState(todayStr);
  const [selectedDateStr, setSelectedDateStr] = useState(todayStr);
  const [showAllEvents, setShowAllEvents] = useState(false);
  const isManualRefDateRef = useRef(false);

  // Sync calendar reference & selected date with centralized Farm Operating Date
  useEffect(() => {
    if (operatingDate && /^\d{4}-\d{2}-\d{2}$/.test(operatingDate)) {
      isManualRefDateRef.current = operatingDate !== getTodayYMD();
      setReferenceDate(operatingDate);
      setSelectedDateStr(operatingDate);
      const [oy, om] = operatingDate.split('-').map(Number);
      setCurrentMonth({ year: oy, month: om - 1 });
    }
  }, [operatingDate]);

  useEffect(() => {
    setShowAllEvents(false);
  }, [batch?._id]);

  const [currentMonth, setCurrentMonth] = useState(() => {
    const [y, m] = todayStr.split('-').map(Number);
    return { year: y, month: m - 1 };
  });

  useEffect(() => {
    setStartDate(initialPlacementDate);
    setInitialAge(Number(batch?.initialAverageAgeDays ?? 0));
  }, [batch?._id, initialPlacementDate, batch?.initialAverageAgeDays]);

  // Auto-advance referenceDate when crossing midnight (24h boundary) or returning to tab
  useEffect(() => {
    let lastKnownToday = getTodayYMD();

    const checkDayRollover = () => {
      const currentToday = getTodayYMD();
      if (currentToday !== lastKnownToday) {
        const previousToday = lastKnownToday;
        lastKnownToday = currentToday;
        if (!isManualRefDateRef.current) {
          setReferenceDate(currentToday);
          setSelectedDateStr(prev => (prev === previousToday ? currentToday : prev));
          const [ny, nm] = currentToday.split('-').map(Number);
          setCurrentMonth({ year: ny, month: nm - 1 });
        }
        if (typeof onRefresh === 'function') {
          onRefresh();
        }
      }
    };

    const timer = setInterval(checkDayRollover, 60 * 1000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkDayRollover();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('focus', checkDayRollover);

    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('focus', checkDayRollover);
    };
  }, [onRefresh]);

  const batchInfo = useMemo(() => {
    const resolvedFarmName =
      batch?.farmId?.farmName ||
      batch?.farmName ||
      'Your Farm';
    return {
      batchNumber: batch?.batchName || 'Flock Batch',
      breed: batch?.chickenType || 'Broiler',
      farmName: resolvedFarmName,
      initialFlockSize: batch?.initialChickens || 0,
      currentLiveBirds: dashboardData?.metrics?.liveBirds ?? (batch?.initialChickens ? Math.max(0, batch.initialChickens - (batch?.cumulativeMortality || 0)) : 0),
      targetHarvestDays: batch?.cycleLengthDays || 35,
      targetHarvestWeight: `${batch?.targetHarvestWeightKg || 2.10} kg`
    };
  }, [batch, dashboardData]);

  // ─── 2. Real-Time Dynamic Flock Age Calculation ─────────────────────────────
  // Current flock age on Reference Date ("Today")
  const currentFlockAgeInfo = useMemo(() => {
    return getFlockAgeForDate(referenceDate, startDate, initialAge);
  }, [referenceDate, startDate, initialAge]);

  // Flock age on whichever date is clicked on the calendar
  const selectedFlockAgeInfo = useMemo(() => {
    return getFlockAgeForDate(selectedDateStr, startDate, initialAge);
  }, [selectedDateStr, startDate, initialAge]);

  // ─── 3. Daily Check-in State (Synced to Active Batch Only) ──────────────────
  const [logs, setLogs] = useState({});

  useEffect(() => {
    const mapped = {};
    const combinedLogs = [
      ...(Array.isArray(dashboardData?.recentLogs) ? dashboardData.recentLogs : []),
      ...(dashboardData?.todayLog ? [dashboardData.todayLog] : [])
    ];
    for (const item of combinedLogs) {
      if (!item || !item.logDay) continue;
      const morningDone = Boolean(item.morning?.feedCompleted || item.morningRoutine?.completed);
      const eveningDone = Boolean(item.evening?.feedCompleted || item.eveningRoutine?.completed);
      mapped[item.logDay] = {
        completed: morningDone || eveningDone || (item.feedAmountKg > 0) || (item.feedCost > 0) || (item.medicineCost > 0) || (item.mortalityCount > 0),
        mortality: item.mortalityCount ?? 0,
        feedConsumed: item.feedAmountKg ?? 0,
        feedCost: item.feedCost ?? 0,
        medicineCost: item.medicineCost ?? 0,
        waterIntake: item.waterIntakeL ?? '',
        avgWeight: item.avgBodyWeightG ?? '',
        waterFlushed: Boolean(item.morning?.waterRefilled),
        ventilationChecked: false,
        litterChecked: false,
        notes: item.symptomNotes || item.notes || ''
      };
    }
    setLogs(mapped);
  }, [batch?._id, dashboardData?.recentLogs, dashboardData?.todayLog]);

  // Active form values for the selected calendar date
  const activeLog = logs[selectedDateStr] || {
    completed: false,
    mortality: '',
    feedConsumed: '',
    feedCost: '',
    medicineCost: '',
    waterIntake: '',
    avgWeight: '',
    waterFlushed: false,
    ventilationChecked: false,
    litterChecked: false,
    notes: ''
  };

  const [formValues, setFormValues] = useState(activeLog);
  const [saveSuccessNotice, setSaveSuccessNotice] = useState(false);
  const [saveErrorNotice, setSaveErrorNotice] = useState(null);
  const [savingLog, setSavingLog] = useState(false);
  const [completingTaskId, setCompletingTaskId] = useState(null);

  useEffect(() => {
    const existing = logs[selectedDateStr] || {
      completed: false,
      mortality: '',
      feedConsumed: '',
      feedCost: '',
      medicineCost: '',
      waterIntake: '',
      avgWeight: '',
      waterFlushed: false,
      ventilationChecked: false,
      litterChecked: false,
      notes: ''
    };
    setFormValues(existing);
    setSaveSuccessNotice(false);
    setSaveErrorNotice(null);
  }, [selectedDateStr, logs]);

  const handleFormChange = (field, value) => {
    setFormValues(prev => ({ ...prev, [field]: value }));
  };

  // Live profit forecast preview factoring mortality rate, feed cost, medicine cost & flock purchase cost
  const liveForecastPreview = useMemo(() => {
    if (!batch) return null;
    const existingDay = logs[selectedDateStr] || {};
    const prevMortality = Number(existingDay.mortality || 0);
    const prevFeedKg = Number(existingDay.feedConsumed || 0);
    const prevFeedCost = Number(existingDay.feedCost || 0);
    const prevMedCost = Number(existingDay.medicineCost || 0);

    const newMortality = Number(formValues.mortality) || 0;
    const newFeedKg = Number(formValues.feedConsumed) || 0;
    const feedPrice = Number(batch?.feedPricePerKg || batch?.feedCostPerKg || 0);
    const hasExplicitFeedCost = formValues.feedCost !== '' && formValues.feedCost !== null && formValues.feedCost !== undefined;
    const newFeedCost = hasExplicitFeedCost
      ? (Number(formValues.feedCost) || 0)
      : (newFeedKg > 0 && feedPrice > 0 ? Math.round(newFeedKg * feedPrice) : 0);
    const newMedCost = Number(formValues.medicineCost) || 0;

    return computeClientProfitForecast(batch, {
      cumulativeMortality: Math.max(0, (batch.cumulativeMortality || 0) + (newMortality - prevMortality)),
      cumulativeFeedKg: Math.max(0, (batch.cumulativeFeedKg || 0) + (newFeedKg - prevFeedKg)),
      cumulativeFeedCost: Math.max(0, (batch.cumulativeFeedCost || 0) + (newFeedCost - prevFeedCost)),
      cumulativeMedicineCost: Math.max(0, (batch.cumulativeMedicineCost || 0) + (newMedCost - prevMedCost)),
      currentAgeDays: currentFlockAgeInfo.status === 'active' ? currentFlockAgeInfo.age : (batch.currentAgeDays ?? 0),
    });
  }, [batch, logs, selectedDateStr, formValues, currentFlockAgeInfo]);

  const handleSaveCheckIn = async (e) => {
    e.preventDefault();
    setSaveErrorNotice(null);
    const mortalityNum = Number(formValues.mortality) || 0;
    const feedNum = Number(formValues.feedConsumed) || 0;
    const feedPrice = Number(batch?.feedPricePerKg || batch?.feedCostPerKg || 0);
    const hasExplicitFeedCost = formValues.feedCost !== '' && formValues.feedCost !== null && formValues.feedCost !== undefined;
    const feedCostNum = hasExplicitFeedCost
      ? (Number(formValues.feedCost) || 0)
      : (feedNum > 0 && feedPrice > 0 ? Math.round(feedNum * feedPrice) : 0);
    const medicineCostNum = Number(formValues.medicineCost) || 0;
    const waterIntakeNum = Number(formValues.waterIntake) || 0;
    const avgWeightNum = formValues.avgWeight !== '' && formValues.avgWeight != null ? Number(formValues.avgWeight) : null;

    if (batch?._id && typeof submitDailyLog === 'function') {
      setSavingLog(true);
      const hour = new Date().getHours();
      const session = hour < 12 ? 'morning' : 'evening';
      const result = await submitDailyLog(batch._id, {
        session,
        logDay: selectedDateStr,
        feedCompleted: true,
        waterRefilled: Boolean(formValues.waterFlushed),
        feedAmountKg: feedNum,
        feedCost: feedCostNum,
        medicineCost: medicineCostNum,
        waterIntakeL: waterIntakeNum,
        mortalityCount: mortalityNum,
        avgBodyWeightG: avgWeightNum,
        symptomNotes: formValues.notes || '',
        replaceDayTotals: true
      });
      setSavingLog(false);
      if (!result?.success) {
        setSaveErrorNotice(result?.message || 'Could not save daily check-in.');
        return;
      }
    }

    setLogs(prev => ({
      ...prev,
      [selectedDateStr]: {
        ...formValues,
        completed: true,
        mortality: mortalityNum,
        feedConsumed: feedNum,
        feedCost: feedCostNum,
        medicineCost: medicineCostNum,
        waterIntake: waterIntakeNum,
        avgWeight: avgWeightNum ?? 0
      }
    }));
    setSaveSuccessNotice(true);
    setTimeout(() => setSaveSuccessNotice(false), 3000);
  };

  const handleQuickCompleteReminder = async (task) => {
    if (!batch?._id || !task?._id || typeof updateBatchTask !== 'function') return;
    setCompletingTaskId(task._id);
    await updateBatchTask(batch._id, task._id, {
      status: task.status === 'Completed' ? 'Pending' : 'Completed'
    });
    setCompletingTaskId(null);
  };

  // ─── 4. Dynamic Predictive Task Schedule (Tied to Flock Age) ────────────────
  const taskTemplates = useMemo(() => [
    {
      id: 'task-1',
      targetFlockAge: 3,
      title: 'B1 Newcastle & Bronchitis Booster',
      category: 'Vaccination',
      icon: Syringe,
      badge: 'Critical Vaccine',
      badgeColor: 'rose',
      notes: 'Eye-drop or coarse spray route. Prepare skim milk stabiliser in clean non-chlorinated water.'
    },
    {
      id: 'task-2',
      targetFlockAge: 5,
      title: 'Flock Uniformity & Weight Sampling',
      category: 'Weighing',
      icon: Scale,
      badge: 'Upcoming',
      badgeColor: 'blue',
      notes: 'Sample 50 birds across 4 pen quadrants to evaluate initial growth rate against Cobb 500 curve.'
    },
    {
      id: 'task-3',
      targetFlockAge: 7,
      title: 'Gumboro (IBD Intermediate) Vaccine',
      category: 'Vaccination',
      icon: Syringe,
      badge: 'Critical Vaccine',
      badgeColor: 'rose',
      notes: 'Drinking water route with 2 hours water withholding before administration.'
    },
    {
      id: 'task-4',
      targetFlockAge: 9,
      title: 'Transition to Grower Pellet Feed',
      category: 'Nutrition',
      icon: Wheat,
      badge: 'Upcoming',
      badgeColor: 'indigo',
      notes: '50/50 blend of Crumble Starter and Grower Pellets for 48 hours before full switch.'
    },
    {
      id: 'task-5',
      targetFlockAge: 13,
      title: 'Ventilation Fan Step-Up Calibration',
      category: 'Environment',
      icon: Wind,
      badge: 'Upcoming',
      badgeColor: 'emerald',
      notes: 'Increase minimum ventilation CFM per bird to manage respiratory moisture and ammonia.'
    },
    {
      id: 'task-6',
      targetFlockAge: 17,
      title: 'Switch to Finisher Feed Formula',
      category: 'Nutrition',
      icon: Package,
      badge: 'Upcoming',
      badgeColor: 'indigo',
      notes: 'High-energy finisher formulation for optimal feed conversion ratio (FCR).'
    }
  ], []);

  // Compute exact task calendar date based on backend tasks or age milestones
  const scheduledTasks = useMemo(() => {
    const backendTasks = Array.isArray(dashboardData?.tasksDue) ? dashboardData.tasksDue : [];
    if (backendTasks.length > 0) {
      return backendTasks.map((t, idx) => {
        const dateStr = t.dueDate ? normalizeDateToYMD(t.dueDate, startDate) : addDaysToDateStr(startDate, t.dayNumber || t.targetAgeDays || 0);
        const ageNum = t.dayNumber ?? t.targetAgeDays ?? 0;
        return {
          _id: t._id,
          id: t._id || `db-task-${idx}`,
          title: t.title,
          category: t.category || 'Vaccination',
          icon: t.category === 'Weighing' ? Scale : t.category === 'Feed Transition' ? Wheat : Syringe,
          badge: t.status === 'Completed' ? 'Completed' : t.status === 'Overdue' ? 'Overdue' : (t.isCritical ? 'Critical' : 'Upcoming'),
          badgeColor: t.status === 'Completed' ? 'emerald' : t.status === 'Overdue' || t.isCritical ? 'rose' : 'blue',
          status: t.status || 'Pending',
          notes: t.instructions || t.description || '',
          date: dateStr,
          flockAge: ageNum,
        };
      });
    }

    return taskTemplates.map(tmpl => {
      const baseAge = Number.isFinite(Number(initialAge)) ? Number(initialAge) : 0;
      const daysAfterPlacement = Math.max(0, tmpl.targetFlockAge - baseAge);
      const taskDate = addDaysToDateStr(startDate, daysAfterPlacement);
      return {
        ...tmpl,
        status: 'Pending',
        date: taskDate,
        flockAge: tmpl.targetFlockAge
      };
    });
  }, [dashboardData?.tasksDue, taskTemplates, startDate, initialAge]);

  // Sort upcoming events chronologically and recalculate relative to operatingDate
  const upcomingEvents = useMemo(() => {
    const refYmd = operatingDate || referenceDate || todayStr;
    return [...scheduledTasks]
      .filter((t) => t.status !== 'Completed' && t.date >= refYmd)
      .sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.flockAge - b.flockAge));
  }, [scheduledTasks, operatingDate, referenceDate, todayStr]);

  const visibleUpcomingEvents = useMemo(() => {
    return showAllEvents ? upcomingEvents : upcomingEvents.slice(0, 3);
  }, [upcomingEvents, showAllEvents]);

  // Reminders relevant to the active check-in (overdue, due on selected date, or next upcoming)
  const checkInReminders = useMemo(() => {
    const pendingOrOverdue = scheduledTasks.filter(t => t.status !== 'Completed');
    const dueOrNear = pendingOrOverdue.filter(t => t.status === 'Overdue' || t.date >= selectedDateStr);
    const list = (dueOrNear.length > 0 ? dueOrNear : pendingOrOverdue).slice(0, 4);
    return list;
  }, [scheduledTasks, selectedDateStr]);

  const tasksByDate = useMemo(() => {
    const map = {};
    scheduledTasks.forEach(t => {
      if (!map[t.date]) map[t.date] = [];
      map[t.date].push(t);
    });
    return map;
  }, [scheduledTasks]);

  // ─── 5. Calendar Generation (Month Matrix) ──────────────────────────────────
  const monthNames = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  const calendarDays = useMemo(() => {
    const { year, month } = currentMonth;
    const firstDayOfMonth = new Date(year, month, 1);
    const lastDayOfMonth = new Date(year, month + 1, 0);

    // Monday as day 0 (ISO)
    let startDayOfWeek = firstDayOfMonth.getDay() - 1;
    if (startDayOfWeek === -1) startDayOfWeek = 6;

    const daysInMonth = lastDayOfMonth.getDate();
    const days = [];

    // Previous month padding
    const prevMonthLastDate = new Date(year, month, 0).getDate();
    for (let i = startDayOfWeek - 1; i >= 0; i--) {
      const pDay = prevMonthLastDate - i;
      const prevMonthIdx = month === 0 ? 11 : month - 1;
      const prevYear = month === 0 ? year - 1 : year;
      const dateStr = `${prevYear}-${String(prevMonthIdx + 1).padStart(2, '0')}-${String(pDay).padStart(2, '0')}`;
      days.push({
        dayNumber: pDay,
        dateStr,
        isCurrentMonth: false,
        isPadding: true
      });
    }

    // Current month days
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      days.push({
        dayNumber: d,
        dateStr,
        isCurrentMonth: true,
        isPadding: false
      });
    }

    // Trailing days padding
    const remaining = (7 - (days.length % 7)) % 7;
    for (let r = 1; r <= remaining; r++) {
      const nextMonthIdx = month === 11 ? 0 : month + 1;
      const nextYear = month === 11 ? year + 1 : year;
      const dateStr = `${nextYear}-${String(nextMonthIdx + 1).padStart(2, '0')}-${String(r).padStart(2, '0')}`;
      days.push({
        dayNumber: r,
        dateStr,
        isCurrentMonth: false,
        isPadding: true
      });
    }

    return days;
  }, [currentMonth]);

  const handlePrevMonth = () => {
    setCurrentMonth(prev => {
      if (prev.month === 0) return { year: prev.year - 1, month: 11 };
      return { year: prev.year, month: prev.month - 1 };
    });
  };

  const handleNextMonth = () => {
    setCurrentMonth(prev => {
      if (prev.month === 11) return { year: prev.year + 1, month: 0 };
      return { year: prev.year, month: prev.month + 1 };
    });
  };

  const handleResetToToday = () => {
    const today = getTodayYMD();
    isManualRefDateRef.current = false;
    setStartDate(initialPlacementDate);
    setReferenceDate(today);
    setSelectedDateStr(today);
    const [ry, rm] = today.split('-').map(Number);
    setCurrentMonth({ year: ry, month: rm - 1 });
  };

  const formattedSelectedDate = useMemo(() => {
    try {
      const [y, m, d] = selectedDateStr.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      return dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
    } catch {
      return selectedDateStr;
    }
  }, [selectedDateStr]);

  return (
    <div className="space-y-6 text-slate-100 font-sans animate-fade-in">
      {/* ─── 1. Top Dashboard Header & Dynamic Flock Age Widget ─── */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xl relative overflow-hidden">
        {/* Ambient glow */}
        <div className="absolute top-0 right-0 w-96 h-96 bg-gradient-to-bl from-indigo-500/10 via-emerald-500/5 to-transparent pointer-events-none rounded-full blur-3xl -mr-20 -mt-20" />

        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center relative z-10">
          {/* Left Column: Batch Identity & Placement Date Configuration */}
          <div className="min-w-0 md:col-span-7 space-y-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="px-3 py-1 rounded-xl bg-gradient-to-r from-indigo-600 to-indigo-500 text-white font-mono font-extrabold text-xs shadow-md tracking-wider">
                {batchInfo.batchNumber}
              </span>
              <span className="px-2.5 py-1 rounded-xl bg-slate-950 border border-slate-800 text-slate-300 text-xs font-semibold">
                {batchInfo.breed}
              </span>
              <span className="text-xs text-slate-400 font-medium">
                {batchInfo.farmName}
              </span>
            </div>

            {/* Date Configuration Inputs Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              {/* 1. Placement Date Input */}
              <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-1 flex items-center gap-1.5">
                  <CalendarDays className="w-3.5 h-3.5 text-emerald-400" />
                  Placement Date
                </span>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 hover:border-emerald-500 text-slate-100 text-xs font-extrabold rounded-lg px-2.5 py-1.5 focus:border-emerald-500 focus:outline-none transition-colors cursor-pointer"
                />
                <span className="text-[10px] text-slate-500 mt-1 block">Arrival day (Day {initialAge})</span>
              </div>

              {/* 2. Reference / Today Date Input */}
              <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-1 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-indigo-400" />
                  Current Date
                </span>
                <input
                  type="date"
                  value={referenceDate}
                  onChange={(e) => {
                    isManualRefDateRef.current = e.target.value !== getTodayYMD();
                    setReferenceDate(e.target.value);
                    setSelectedDateStr(e.target.value);
                  }}
                  className="w-full bg-slate-900 border border-slate-700 hover:border-indigo-500 text-slate-100 text-xs font-extrabold rounded-lg px-2.5 py-1.5 focus:border-indigo-500 focus:outline-none transition-colors cursor-pointer"
                />
                <span className="text-[10px] text-slate-500 mt-1 block">Live date (Asia/Dhaka)</span>
              </div>

              {/* 3. Initial Flock Age at Placement */}
              <div className="p-3 rounded-2xl bg-slate-950/80 border border-slate-800">
                <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-1 flex items-center gap-1.5">
                  <Bird className="w-3.5 h-3.5 text-amber-400" />
                  Initial Age (Days)
                </span>
                <input
                  type="number"
                  min="0"
                  max="300"
                  value={initialAge}
                  onChange={(e) => setInitialAge(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full bg-slate-900 border border-slate-700 hover:border-amber-500 text-slate-100 text-xs font-extrabold rounded-lg px-2.5 py-1.5 focus:border-amber-500 focus:outline-none transition-colors"
                />
                <span className="text-[10px] text-slate-500 mt-1 block">Age on placement date</span>
              </div>
            </div>
          </div>

          {/* Right Column: Prominent Dynamic Flock Age Widget */}
          <div className="md:col-span-5 flex justify-start md:justify-end">
            <div className="w-full sm:w-auto min-w-0 bg-gradient-to-br from-indigo-950/60 via-slate-900 to-emerald-950/40 border-2 border-indigo-500/50 rounded-2xl p-5 shadow-2xl relative">
              <div className="flex items-center justify-between gap-4 mb-2">
                <span className="text-[11px] uppercase tracking-wider font-extrabold text-indigo-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-indigo-400" />
                  Live Flock Age
                </span>
                <span className="inline-flex items-center gap-1.5 text-[10px] font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded-full">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                  Auto-Calculated
                </span>
              </div>

              {/* Big Prominent Flock Age Display */}
              <div className="flex items-baseline gap-2">
                <span className="text-3xl sm:text-4xl font-extrabold text-slate-100 tracking-tight">
                  {currentFlockAgeInfo.status === 'active'
                    ? `Flock Age: ${currentFlockAgeInfo.age}`
                    : 'Pre-Placement'}
                </span>
                {currentFlockAgeInfo.status === 'active' && (
                  <span className="text-base font-bold text-indigo-400">
                    Days
                  </span>
                )}
              </div>

              {/* Exact Formula Breakdown */}
              <div className="mt-2.5 p-2 rounded-xl bg-slate-950/80 border border-slate-800/80 text-[11px] space-y-1">
                <div className="flex items-center justify-between text-slate-400">
                  <span>Placement Date:</span>
                  <span className="font-mono text-emerald-400 font-bold">{startDate}</span>
                </div>
                <div className="flex items-center justify-between text-slate-400">
                  <span>Current / Target Date:</span>
                  <span className="font-mono text-indigo-300 font-bold">{referenceDate}</span>
                </div>
                <div className="flex items-center justify-between pt-1 border-t border-slate-800 text-slate-300 font-semibold">
                  <span>Computed Age:</span>
                  <span className="text-emerald-400 font-bold">
                    {currentFlockAgeInfo.status === 'active'
                      ? `Day ${currentFlockAgeInfo.age} (elapsed + initial)`
                      : 'Not yet placed'}
                  </span>
                </div>
              </div>

              {/* Harvest progress bar */}
              {currentFlockAgeInfo.status === 'active' && (
                <div className="mt-3">
                  <div className="flex justify-between text-[11px] text-slate-400 mb-1">
                    <span>Target: Day {batchInfo.targetHarvestDays}</span>
                    <span className="font-bold text-emerald-400">
                      {Math.min(100, Math.round((currentFlockAgeInfo.age / batchInfo.targetHarvestDays) * 100))}%
                    </span>
                  </div>
                  <div className="w-full bg-slate-950 rounded-full h-2 overflow-hidden border border-slate-800">
                    <div
                      className="bg-gradient-to-r from-indigo-500 via-teal-400 to-emerald-400 h-2 rounded-full transition-all duration-500 shadow-sm shadow-emerald-500/50"
                      style={{ width: `${Math.min(100, Math.round((currentFlockAgeInfo.age / batchInfo.targetHarvestDays) * 100))}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* ─── 2. Main Content Split View (Calendar Grid + Daily Check-in & Tasks) ─── */}
      <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-12 items-start">
        {/* ─── Left Area: Large Interactive Calendar (lg:col-span-7) ─── */}
        <div className="min-w-0 lg:col-span-5 space-y-4">
<div id="batch-calendar" className="min-w-0 scroll-mt-24 bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xl space-y-5">
          {/* Month Header & Controls */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-100 flex items-center gap-2">
                <CalendarIcon className="w-5 h-5 text-indigo-400" />
                {monthNames[currentMonth.month]} {currentMonth.year}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Each calendar date clearly displays its dynamic <strong className="text-slate-200">Flock Age</strong> calculated from the placement date.
              </p>
            </div>

            <div className="flex items-center gap-2 self-start sm:self-center">
              <button
                onClick={handleResetToToday}
                className="px-3 py-1.5 rounded-xl border border-slate-800 bg-slate-950 hover:bg-slate-800 text-xs font-semibold text-slate-300 transition-colors cursor-pointer"
              >
                Reset to Current
              </button>
              <div className="flex items-center rounded-xl border border-slate-800 bg-slate-950 p-0.5">
                <button
                  onClick={handlePrevMonth}
                  title="Previous Month"
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  onClick={handleNextMonth}
                  title="Next Month"
                  className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 hover:text-slate-200 transition-colors cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Calendar Status Legend */}
          <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-400 bg-slate-950/60 px-3.5 py-2.5 rounded-xl border border-slate-800">
            <span className="flex items-center gap-1.5 font-medium text-slate-300">
              <span className="w-4 h-4 rounded-full bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 flex items-center justify-center font-bold text-[9px]">
                ✓
              </span>
              Completed Routine
            </span>
            <span className="flex items-center gap-1.5 font-medium text-slate-300">
              <span className="w-3.5 h-3.5 rounded-md border-2 border-indigo-500 bg-indigo-500/20" />
              Active / Selected Date
            </span>
            <span className="flex items-center gap-1.5 font-medium text-slate-300">
              <span className="w-2 h-2 rounded-full bg-rose-400" />
              Vaccination Scheduled
            </span>
            <span className="flex items-center gap-1.5 font-medium text-slate-300">
              <span className="w-2 h-2 rounded-full bg-blue-400" />
              Weight Sampling
            </span>
          </div>

          {/* Days of Week Header (Mon - Sun) */}
          <div className="grid grid-cols-7 gap-1 sm:gap-2 text-center text-xs font-bold text-slate-500 uppercase tracking-wider">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(day => (
              <div key={day} className="py-1">
                {day}
              </div>
            ))}
          </div>

          {/* ─── Interactive Calendar Days Grid (Date-wise Flock Age Clearly Written) ─── */}
          <div className="grid grid-cols-7 gap-1 sm:gap-2">
            {calendarDays.map((cell, idx) => {
              const isSelected = cell.dateStr === selectedDateStr;
              const isRefToday = cell.dateStr === referenceDate;
              const isPlacementDay = cell.dateStr === startDate;
              const logData = logs[cell.dateStr];
              const isCompleted = Boolean(logData?.completed);
              const cellTasks = tasksByDate[cell.dateStr] || [];
              const ageInfo = getFlockAgeForDate(cell.dateStr, startDate, initialAge);

              return (
                <button
                  key={`${cell.dateStr}-${idx}`}
                  onClick={() => setSelectedDateStr(cell.dateStr)}
                  disabled={cell.isPadding}
                  className={`min-h-[60px] sm:min-h-[76px] min-w-0 p-1 sm:p-2 rounded-xl text-left flex flex-col justify-between transition-all relative cursor-pointer ${
                    cell.isPadding
                      ? 'opacity-20 bg-transparent border border-transparent cursor-not-allowed'
                      : isSelected
                      ? 'bg-slate-950 border-2 border-indigo-400 shadow-xl shadow-indigo-950/80 ring-2 ring-indigo-500/30'
                      : isCompleted
                      ? 'bg-slate-950/90 border border-emerald-500/40 hover:border-emerald-500'
                      : isRefToday
                      ? 'bg-slate-950 border-2 border-indigo-500/80 hover:border-indigo-400'
                      : 'bg-slate-950/50 border border-slate-800/80 hover:border-slate-700 hover:bg-slate-800/40'
                  }`}
                >
                  {/* Top Row: Calendar Date Number + Status Icon */}
                  <div className="flex items-center justify-between w-full">
                    <span className={`text-xs sm:text-sm font-extrabold ${
                      isSelected
                        ? 'text-indigo-300'
                        : isRefToday
                        ? 'text-indigo-400'
                        : isPlacementDay
                        ? 'text-emerald-400'
                        : 'text-slate-200'
                    }`}>
                      {cell.dayNumber}
                    </span>

                    {/* Completion or Placement Badge */}
                    {isCompleted ? (
                      <span
                        title="Daily Routine Completed"
                        className="w-4 h-4 rounded-full bg-emerald-500/20 border border-emerald-500/50 text-emerald-400 flex items-center justify-center font-bold text-[9px] shadow-xs"
                      >
                        ✓
                      </span>
                    ) : isPlacementDay ? (
                      <span
                        title="Flock Arrival / Placement Day"
                        className="px-1 py-0.2 rounded bg-emerald-500/20 text-emerald-300 text-[8px] font-bold uppercase"
                      >
                        Start
                      </span>
                    ) : isRefToday ? (
                      <span
                        title="Simulated Today"
                        className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse"
                      />
                    ) : null}
                  </div>

                  {/* Middle Row: DATE-WISE CLEARLY WRITTEN FLOCK AGE */}
                  {!cell.isPadding && (
                    <div className="my-1 w-full">
                      {ageInfo.status === 'active' ? (
                        <div className="space-y-0.5">
                          {/* Prominent Flock Age Label */}
                          <span className={`text-[10px] sm:text-[11px] font-extrabold leading-tight block ${
                            isSelected
                              ? 'text-indigo-300'
                              : isCompleted
                              ? 'text-emerald-400'
                              : 'text-indigo-200'
                          }`}>
                            Day {ageInfo.age}
                          </span>
                        </div>
                      ) : (
                        <span className="text-[9px] font-semibold text-slate-500 italic block">
                          Pre-Placement
                        </span>
                      )}
                    </div>
                  )}

                  {/* Bottom Row: Scheduled Intervention Dots */}
                  <div className="flex items-center gap-1 w-full overflow-hidden h-3">
                    {cellTasks.slice(0, 3).map((task, tIdx) => {
                      let dotColor = 'bg-blue-400';
                      if (task.category === 'Vaccination') dotColor = 'bg-rose-400';
                      else if (task.category === 'Nutrition') dotColor = 'bg-indigo-400';
                      else if (task.category === 'Environment') dotColor = 'bg-emerald-400';

                      return (
                        <span
                          key={task.id || tIdx}
                          title={`${task.category}: ${task.title}`}
                          className={`w-1.5 h-1.5 rounded-full ${dotColor} shrink-0`}
                        />
                      );
                    })}
                    {cellTasks.length > 3 && (
                      <span className="text-[8px] text-slate-500 font-bold leading-none">
                        +{cellTasks.length - 3}
                      </span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>


{/* Card 2: Upcoming Predictive Reminders */}
          <div id="batch-events" className="min-w-0 scroll-mt-24 bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-indigo-400" />
                <h3 className="text-sm font-bold text-slate-100">
                  Upcoming Predictive Reminders
                </h3>
              </div>
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-950 border border-slate-800 text-slate-400 font-mono">
                {upcomingEvents.length} Scheduled
              </span>
            </div>

            {/* Vertical Timeline */}
            <div className="space-y-3 transition-all duration-300">
              {visibleUpcomingEvents.length === 0 ? (
                <p className="text-xs text-slate-400 py-3 text-center">
                  No upcoming events from {operatingDate || referenceDate}.
                </p>
              ) : (
                visibleUpcomingEvents.map((task) => {
                  const IconComponent = task.icon || Activity;
                  const isSelectedTaskDate = task.date === selectedDateStr;

                  return (
                    <div
                      key={task.id}
                      onClick={() => setSelectedDateStr(task.date)}
                      className={`p-3 rounded-2xl border transition-all cursor-pointer flex items-start gap-3 ${
                        isSelectedTaskDate
                          ? 'bg-slate-950 border-indigo-500/80 shadow-md ring-1 ring-indigo-500/20'
                          : 'bg-slate-950/60 border-slate-800/80 hover:border-slate-700 hover:bg-slate-800/40'
                      }`}
                    >
                      <div className="w-8 h-8 rounded-xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center text-indigo-400 shrink-0 mt-0.5">
                        <IconComponent className="w-4 h-4" />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs font-bold text-slate-100 truncate">
                            {task.title}
                          </h4>
                          <span className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase tracking-wider shrink-0 ${
                            task.badgeColor === 'rose'
                              ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                              : task.badgeColor === 'amber'
                              ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                              : task.badgeColor === 'blue'
                              ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                              : 'bg-slate-800 text-slate-300 border border-slate-700'
                          }`}>
                            {task.badge}
                          </span>
                        </div>

                        <p className="text-[10px] text-slate-400 mt-0.5 line-clamp-1">
                          {task.notes}
                        </p>

                        <div className="flex items-center gap-2 mt-1.5 text-[10px] text-slate-500 font-mono">
                          <span className="text-slate-300 font-semibold">{task.date}</span>
                          <span>•</span>
                          <span className="text-indigo-400 font-bold">Flock Age: Day {task.flockAge}</span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {upcomingEvents.length > 3 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowAllEvents((prev) => !prev)}
                  className="w-full py-2 px-3 rounded-xl bg-slate-950 hover:bg-slate-800 border border-slate-800 text-indigo-300 text-xs font-semibold transition-colors cursor-pointer"
                >
                  {showAllEvents ? 'See Less' : `See More (${upcomingEvents.length - 3} more)`}
                </button>
              </div>
            )}
          </div>
</div>
{/* ─── Right Column: Stacked Cards for Daily Check-in & Upcoming Reminders (lg:col-span-5) ─── */}
        <div className="min-w-0 lg:col-span-7 space-y-4">
          <div id="batch-daily" className="scroll-mt-24" />
{/* Card 1: Daily Check-in Panel */}
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xl space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div>
                <div className="flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-emerald-400" />
                  <h3 className="text-sm font-bold text-slate-100">
                    Daily Check-in
                  </h3>
                  {selectedFlockAgeInfo.status === 'active' ? (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-500/40 text-indigo-300 font-mono font-bold">
                      Flock Age: Day {selectedFlockAgeInfo.age}
                    </span>
                  ) : (
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 border border-slate-700 text-slate-400 font-mono">
                      Pre-Placement
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-400 mt-1">
                  Target Date: <strong className="text-slate-200">{formattedSelectedDate}</strong>
                  {selectedFlockAgeInfo.status === 'active' && (
                    <span className="ml-1 text-slate-400">
                      ({selectedFlockAgeInfo.diffDays} days after placement on {startDate})
                    </span>
                  )}
                </p>
              </div>

              {logs[selectedDateStr]?.completed ? (
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-[11px] font-bold flex items-center gap-1">
                  <Check className="w-3 h-3" /> Logged
                </span>
              ) : (
                <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-bold">
                  Pending
                </span>
              )}
            </div>

            {/* Success / Error notifications */}
            {saveSuccessNotice && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2 animate-fadeIn">
                <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Daily log saved! Costs, mortality &amp; profit prediction updated.</span>
              </div>
            )}
            {saveErrorNotice && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{saveErrorNotice}</span>
              </div>
            )}

            <form onSubmit={handleSaveCheckIn} className="space-y-4">
              {/* Telemetry & Daily Cost Inputs Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">
                    Mortality (Birds)
                  </label>
                  <input
                    type="number"
                    min="0"
                    placeholder="e.g. 2"
                    value={formValues.mortality}
                    onChange={(e) => handleFormChange('mortality', e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">
                    Feed Intake (kg)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    placeholder="e.g. 50"
                    value={formValues.feedConsumed}
                    onChange={(e) => handleFormChange('feedConsumed', e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-emerald-400 uppercase tracking-wider block mb-1">
                    Feed Cost (BDT ৳)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    placeholder="e.g. 3250"
                    value={formValues.feedCost}
                    onChange={(e) => handleFormChange('feedCost', e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-amber-400 uppercase tracking-wider block mb-1">
                    Medicine Cost (BDT ৳)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    placeholder="e.g. 450"
                    value={formValues.medicineCost}
                    onChange={(e) => handleFormChange('medicineCost', e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 focus:border-amber-500 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">
                    Water Volume (L)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    placeholder="e.g. 260"
                    value={formValues.waterIntake}
                    onChange={(e) => handleFormChange('waterIntake', e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none transition-colors"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block mb-1">
                    Avg Weight (g)
                  </label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    placeholder="e.g. 60"
                    value={formValues.avgWeight}
                    onChange={(e) => handleFormChange('avgWeight', e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none transition-colors"
                  />
                </div>
              </div>

              {/* Live Predicted Forecast Preview inside Daily Check-in */}
              {liveForecastPreview && (
                <div className="p-3.5 rounded-2xl bg-slate-950/90 border border-emerald-500/30 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-1.5">
                      <TrendingUp className="w-3.5 h-3.5" />
                      Live Profit Forecast
                    </span>
                    <span className={`text-sm font-extrabold ${liveForecastPreview.predictedProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                      ৳ {liveForecastPreview.predictedProfit.toLocaleString()}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10px] text-slate-400 pt-1 border-t border-slate-800/80">
                    <div className="flex justify-between">
                      <span>Flock Purchase:</span>
                      <span className="text-slate-200 font-semibold">৳{liveForecastPreview.flockPurchaseCost.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Mortality Rate:</span>
                      <span className={`font-semibold ${liveForecastPreview.mortalityRatePct > 5 ? 'text-rose-400' : 'text-slate-200'}`}>
                        {liveForecastPreview.mortalityRatePct}%
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span>Feed Costs:</span>
                      <span className="text-slate-200 font-semibold">৳{liveForecastPreview.feedCostToDate.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Medicine Costs:</span>
                      <span className="text-slate-200 font-semibold">৳{liveForecastPreview.medicineCostToDate.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Spent To Date:</span>
                      <span className="text-amber-300 font-semibold">৳{liveForecastPreview.totalSpentToDate.toLocaleString()}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Proj. Revenue:</span>
                      <span className="text-slate-200 font-semibold">৳{liveForecastPreview.projectedRevenue.toLocaleString()}</span>
                    </div>
                  </div>
                </div>
              )}

              {/* Upcoming Predictive Reminders Inside Daily Check-in */}
              {checkInReminders.length > 0 && (
                <div className="p-3 rounded-2xl bg-slate-950/70 border border-indigo-500/25 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-indigo-300 uppercase tracking-wider flex items-center gap-1.5">
                      <Bell className="w-3.5 h-3.5 text-indigo-400" />
                      Upcoming Predictive Reminders
                    </span>
                    <span className="text-[10px] text-slate-500 font-mono">{checkInReminders.length} active</span>
                  </div>
                  <div className="space-y-1.5">
                    {checkInReminders.map((rem) => (
                      <div
                        key={rem.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-slate-900/90 border border-slate-800 text-[11px]"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-slate-200 truncate">{rem.title}</p>
                          <p className="text-[10px] text-slate-400 font-mono">
                            {rem.date} • Day {rem.flockAge}
                          </p>
                        </div>
                        {rem._id ? (
                          <button
                            type="button"
                            disabled={completingTaskId === rem._id}
                            onClick={() => handleQuickCompleteReminder(rem)}
                            className="px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
                          >
                            {completingTaskId === rem._id ? '...' : 'Done'}
                          </button>
                        ) : (
                          <span className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 font-bold shrink-0">
                            {rem.badge}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* House Hygiene & Biosecurity Checklist */}
              <div className="space-y-2 pt-1 border-t border-slate-800">
                <span className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider block">
                  Biosecurity Verification
                </span>

                <div className="space-y-1.5">
                  <label className="flex items-center gap-2 p-2 rounded-xl bg-slate-950/60 border border-slate-800/80 hover:border-slate-700 cursor-pointer text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={Boolean(formValues.waterFlushed)}
                      onChange={(e) => handleFormChange('waterFlushed', e.target.checked)}
                      className="rounded border-slate-700 text-indigo-600 focus:ring-indigo-500 bg-slate-900"
                    />
                    <span>Nipple drinker water lines flushed</span>
                  </label>

                  <label className="flex items-center gap-2 p-2 rounded-xl bg-slate-950/60 border border-slate-800/80 hover:border-slate-700 cursor-pointer text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={Boolean(formValues.ventilationChecked)}
                      onChange={(e) => handleFormChange('ventilationChecked', e.target.checked)}
                      className="rounded border-slate-700 text-indigo-600 focus:ring-indigo-500 bg-slate-900"
                    />
                    <span>Ventilation fans &amp; curtains calibrated</span>
                  </label>

                  <label className="flex items-center gap-2 p-2 rounded-xl bg-slate-950/60 border border-slate-800/80 hover:border-slate-700 cursor-pointer text-xs text-slate-300">
                    <input
                      type="checkbox"
                      checked={Boolean(formValues.litterChecked)}
                      onChange={(e) => handleFormChange('litterChecked', e.target.checked)}
                      className="rounded border-slate-700 text-indigo-600 focus:ring-indigo-500 bg-slate-900"
                    />
                    <span>Litter dryness &amp; ammonia odor verified</span>
                  </label>
                </div>
              </div>

              {/* Action Button */}
              <button
                type="submit"
                disabled={savingLog}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-950/40 transition-all cursor-pointer disabled:opacity-60"
              >
                <Check className="w-4 h-4" />
                {savingLog ? 'Saving & Updating Forecast...' : (logs[selectedDateStr]?.completed ? 'Update Daily Log & Forecast' : 'Save Daily Check-in & Forecast')}
              </button>
            </form>
          </div>


        </div>
      </div>
    </div>
  );
}
