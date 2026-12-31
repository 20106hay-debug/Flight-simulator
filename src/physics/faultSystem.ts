/**
 * Phase 8 / 9: Structural Overload, Aero-Thermal Accumulation & System Fault Model.
 * Pure, timer-free, zero-GC-friendly helper module shared by physics, HUD, audio, and UI.
 * Casual flights remain completely undisturbed unless extreme loads occur or faults are toggled on.
 */

export type FaultAlertLevel = 'nominal' | 'caution' | 'warning' | 'critical';

export interface FaultToggles {
  engineLimited: boolean;
  flapsJammed: boolean;
  gearStuck: boolean;
  hydraulicLag: boolean;
}

export interface StructuralThermalState {
  fatigueRatio: number; // 0..1 cumulative structural G-overload fatigue
  thermalAccumRatio: number; // 0..1 cumulative high-Mach / high-q aero-heating soak
  overGTimerSec: number;
  highHeatTimerSec: number;
}

export interface DamagedPartEntry {
  id: 'engine' | 'flaps' | 'gear' | 'hydraulic' | 'airframe' | 'thermal';
  label: string;
  lossPct: number; // 0..100 degradation / severity percentage
  level: FaultAlertLevel;
}

export interface FaultSystemSnapshot {
  toggles: FaultToggles;
  fatigueRatio: number;
  thermalAccumRatio: number;
  alertLevel: FaultAlertLevel;
  thrustMult: number; // 0.42 .. 1.0
  controlMult: number; // 0.42 .. 1.0
  flapsLocked: boolean;
  gearLocked: boolean;
  damagedParts: DamagedPartEntry[];
  landingAdvice: string;
  hasActiveIssue: boolean;
}

export function createDefaultFaultToggles(): FaultToggles {
  return {
    engineLimited: false,
    flapsJammed: false,
    gearStuck: false,
    hydraulicLag: false,
  };
}

export function createInitialStructuralThermalState(): StructuralThermalState {
  return {
    fatigueRatio: 0,
    thermalAccumRatio: 0,
    overGTimerSec: 0,
    highHeatTimerSec: 0,
  };
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function escalateLevel(a: FaultAlertLevel, b: FaultAlertLevel): FaultAlertLevel {
  const rank: Record<FaultAlertLevel, number> = {
    nominal: 0,
    caution: 1,
    warning: 2,
    critical: 3,
  };
  return rank[b] > rank[a] ? b : a;
}

export interface FaultStepInput {
  dt: number;
  isOnGround: boolean;
  gForce: number;
  maxSafeG: number;
  mach: number;
  dynamicPressureKpa: number;
  thermalLoadRatio: number;
  isCivilian?: boolean;
  unlimitedLimits?: boolean;
}

/**
 * Advances structural fatigue and aero-thermal accumulation.
 * Normal casual flying stays at 0 fatigue / 0 thermal soak so beginners are never penalized.
 */
export function stepStructuralThermalState(
  prev: StructuralThermalState,
  input: FaultStepInput
): StructuralThermalState {
  const dt = Math.max(0, Math.min(0.25, Number.isFinite(input.dt) ? input.dt : 0));
  if (dt <= 0) return prev;

  const maxSafeG = Math.max(2.3, Number.isFinite(input.maxSafeG) ? input.maxSafeG : 9.0);
  const absG = Math.abs(Number.isFinite(input.gForce) ? input.gForce : 1.0);
  const qKpa = Math.max(0, Number.isFinite(input.dynamicPressureKpa) ? input.dynamicPressureKpa : 0);
  const heatRatio = clamp01(input.thermalLoadRatio);
  const mach = Math.max(0, Number.isFinite(input.mach) ? input.mach : 0);

  let overGTimerSec = prev.overGTimerSec;
  let fatigueRatio = prev.fatigueRatio;

  if (input.unlimitedLimits) {
    // Unlimited Limits: clear & bypass over-G fatigue and aero-thermal overload accumulation
    overGTimerSec = 0;
    fatigueRatio = 0;
  } else if (!input.isOnGround && absG > maxSafeG * 0.94) {
    overGTimerSec += dt;
    const excessNorm = clamp01((absG - maxSafeG * 0.94) / Math.max(1.0, maxSafeG * 0.35));
    const qStress = qKpa > 55 ? clamp01((qKpa - 55) / 60) * 0.45 : 0;
    const civMult = input.isCivilian ? 1.35 : 1.0;
    fatigueRatio = clamp01(fatigueRatio + (0.018 + excessNorm * 0.055 + qStress * 0.03) * civMult * dt);
  } else {
    overGTimerSec = Math.max(0, overGTimerSec - dt * 1.6);
  }

  let highHeatTimerSec = prev.highHeatTimerSec;
  let thermalAccumRatio = prev.thermalAccumRatio;
  const highHeatActive =
    !input.unlimitedLimits && !input.isOnGround && (heatRatio >= 0.68 || (mach > 2.4 && qKpa > 42));

  if (input.unlimitedLimits) {
    highHeatTimerSec = 0;
    thermalAccumRatio = 0;
  } else if (highHeatActive) {
    highHeatTimerSec += dt;
    const heatExcess = clamp01((Math.max(heatRatio, 0.68) - 0.68) / 0.32);
    thermalAccumRatio = clamp01(thermalAccumRatio + (0.016 + heatExcess * 0.055) * dt);
  } else {
    highHeatTimerSec = Math.max(0, highHeatTimerSec - dt * 1.2);
    // Thermal soak dissipates smoothly once back inside cool subsonic envelope
    thermalAccumRatio = clamp01(thermalAccumRatio - dt * 0.025);
  }

  return {
    fatigueRatio: Number(fatigueRatio.toFixed(4)),
    thermalAccumRatio: Number(thermalAccumRatio.toFixed(4)),
    overGTimerSec: Number(overGTimerSec.toFixed(3)),
    highHeatTimerSec: Number(highHeatTimerSec.toFixed(3)),
  };
}

/**
 * Evaluates physical degradation multipliers, alert level, damaged subsystems,
 * and emergency landing advice from active fault toggles + fatigue/thermal soak.
 */
export function computeFaultSnapshot(
  toggles: FaultToggles,
  accum: StructuralThermalState,
  instantThermalLoadRatio: number = 0,
  unlimitedLimits: boolean = false
): FaultSystemSnapshot {
  const damagedParts: DamagedPartEntry[] = [];
  let alertLevel: FaultAlertLevel = 'nominal';
  let thrustMult = 1.0;
  let controlMult = 1.0;
  const adviceParts: string[] = [];

  if (toggles.engineLimited) {
    thrustMult *= 0.52;
    const lvl: FaultAlertLevel = 'warning';
    alertLevel = escalateLevel(alertLevel, lvl);
    damagedParts.push({ id: 'engine', label: '單發推力', lossPct: 48, level: lvl });
    adviceParts.push('保持較高進場空速與長跑道下滑');
  }

  if (toggles.hydraulicLag) {
    controlMult *= 0.52;
    const lvl: FaultAlertLevel = 'warning';
    alertLevel = escalateLevel(alertLevel, lvl);
    damagedParts.push({ id: 'hydraulic', label: '液壓系統', lossPct: 48, level: lvl });
    adviceParts.push('提早配平並避免大滾轉修正');
  }

  if (toggles.flapsJammed) {
    const lvl: FaultAlertLevel = 'caution';
    alertLevel = escalateLevel(alertLevel, lvl);
    damagedParts.push({ id: 'flaps', label: '襟翼卡滯', lossPct: 100, level: lvl });
    adviceParts.push('提高進場速 +20KT 並延長煞停距離');
  }

  if (toggles.gearStuck) {
    const lvl: FaultAlertLevel = 'critical';
    alertLevel = escalateLevel(alertLevel, lvl);
    damagedParts.push({ id: 'gear', label: '起落架鎖死', lossPct: 100, level: lvl });
    adviceParts.push('執行機腹迫降：極低下降率平飄觸地並關油門');
  }

  const fat = unlimitedLimits ? 0 : clamp01(accum.fatigueRatio);
  if (!unlimitedLimits && fat >= 0.18) {
    const lossMult = 1 - fat * 0.28;
    controlMult *= lossMult;
    const fatPct = Math.round(fat * 100);
    const lvl: FaultAlertLevel = fat >= 0.72 ? 'critical' : fat >= 0.42 ? 'warning' : 'caution';
    alertLevel = escalateLevel(alertLevel, lvl);
    damagedParts.push({ id: 'airframe', label: '機體疲勞', lossPct: fatPct, level: lvl });
    if (fat >= 0.42) adviceParts.push('限制拉桿 G 力，建議儘速返場維修');
  }

  const effHeat = unlimitedLimits
    ? 0
    : Math.max(clamp01(accum.thermalAccumRatio), clamp01(instantThermalLoadRatio));
  if (!unlimitedLimits && effHeat >= 0.65) {
    const heatPenalty = clamp01((effHeat - 0.65) / 0.35);
    thrustMult *= 1 - heatPenalty * 0.22;
    controlMult *= 1 - heatPenalty * 0.14;
    const heatPct = Math.round(effHeat * 100);
    const lvl: FaultAlertLevel = effHeat >= 0.9 ? 'critical' : effHeat >= 0.78 ? 'warning' : 'caution';
    alertLevel = escalateLevel(alertLevel, lvl);
    damagedParts.push({ id: 'thermal', label: '氣動過熱', lossPct: heatPct, level: lvl });
    adviceParts.push('收小油門並爬升至稀薄高空降溫');
  }

  const clampedThrust = Number(Math.max(0.42, Math.min(1.0, thrustMult)).toFixed(3));
  const clampedControl = Number(Math.max(0.42, Math.min(1.0, controlMult)).toFixed(3));

  return {
    toggles: { ...toggles },
    fatigueRatio: fat,
    thermalAccumRatio: clamp01(accum.thermalAccumRatio),
    alertLevel,
    thrustMult: clampedThrust,
    controlMult: clampedControl,
    flapsLocked: toggles.flapsJammed,
    gearLocked: toggles.gearStuck,
    damagedParts,
    landingAdvice: adviceParts.length > 0 ? adviceParts.slice(0, 2).join('；') : '',
    hasActiveIssue: damagedParts.length > 0,
  };
}
