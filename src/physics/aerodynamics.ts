import { getAircraftProfile } from '../data/aircraftConfigs';

export const ISA_SEA_LEVEL_DENSITY = 1.225;
export const GRAVITY_ACCEL = 9.80665;
export const RAD_TO_DEG = 180 / Math.PI;
export const DEG_TO_RAD = Math.PI / 180;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function smoothstep01(t: number): number {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
}

/**
 * Per-aircraft dimensionless aerodynamic polar & stability derivative configuration.
 * Aspect Ratio (AR), Oswald efficiency (e), drag-divergence Mach (M_dd),
 * lift slope, dihedral effect (C_l_beta), and weathercock directional stability (C_n_beta).
 */
export interface AircraftAeroPolar {
  aircraftId: string;
  wingAreaM2: number;
  referenceMassKg: number;
  wingLoadingFactor: number; // S / m_ref (m^2 / kg)
  aspectRatio: number;
  supersonicAspectRatio?: number; // Variable-sweep (F-14D) aft-sweep AR
  oswaldEfficiency: number;
  clZeroAoa: number;
  clAlphaPerRad: number;
  flapsClPerStage: number;
  criticalAoaDeg: number;
  postStallFloorRatio: number; // Retained fraction of CL_max in deep stall
  cd0CleanFloor: number;
  cdGear: number;
  cdFlapsPerStage: number;
  cdSpeedbrake: number;
  machDragDiv: number; // Transonic drag divergence Mach (M_dd)
  waveDragPeakCd: number; // Peak transonic/supersonic wave drag increment
  supersonicWaveDecay: number; // 0..1 wave drag attenuation at high supersonic / waverider regime
  dihedralClBeta: number; // Roll coupling from sideslip (rad/s per sin(beta))
  weathercockCnBeta: number; // Directional weathercock yaw restoring rate (rad/s per sin(beta))
  adverseYawFactor: number; // Adverse yaw tendency on roll entry
  cmAlphaStiffness: number; // Static longitudinal pitch stability restoring gain (1/s^2 per rad AoA excess)
  spinCouplingFactor: number; // Post-stall asymmetric wing-drop / yaw-roll spin tendency
  inertiaAxes: { pitch: number; roll: number; yaw: number }; // Normalized principal moments (Iyy, Ixx, Izz)
}

const AERO_POLARS: Record<string, AircraftAeroPolar> = {
  f16: {
    aircraftId: 'f16',
    wingAreaM2: 27.87,
    referenceMassKg: 10800,
    wingLoadingFactor: 27.87 / 10800,
    aspectRatio: 3.1,
    oswaldEfficiency: 0.78,
    clZeroAoa: 0.24,
    clAlphaPerRad: 4.15,
    flapsClPerStage: 0.22,
    criticalAoaDeg: 19.5,
    postStallFloorRatio: 0.32,
    cd0CleanFloor: 0.018,
    cdGear: 0.032,
    cdFlapsPerStage: 0.024,
    cdSpeedbrake: 0.12,
    machDragDiv: 0.92,
    waveDragPeakCd: 0.036,
    supersonicWaveDecay: 0.22,
    dihedralClBeta: 0.58,
    weathercockCnBeta: 1.45,
    adverseYawFactor: 0.14,
    cmAlphaStiffness: 1.55,
    spinCouplingFactor: 0.78,
    inertiaAxes: { pitch: 1.0, roll: 0.42, yaw: 1.18 },
  },
  f22: {
    aircraftId: 'f22',
    wingAreaM2: 78.04,
    referenceMassKg: 24200,
    wingLoadingFactor: 78.04 / 24200,
    aspectRatio: 2.38,
    oswaldEfficiency: 0.8,
    clZeroAoa: 0.22,
    clAlphaPerRad: 4.25,
    flapsClPerStage: 0.21,
    criticalAoaDeg: 34.0,
    postStallFloorRatio: 0.38,
    cd0CleanFloor: 0.0165,
    cdGear: 0.030,
    cdFlapsPerStage: 0.022,
    cdSpeedbrake: 0.11,
    machDragDiv: 0.95,
    waveDragPeakCd: 0.024,
    supersonicWaveDecay: 0.35,
    dihedralClBeta: 0.52,
    weathercockCnBeta: 1.65,
    adverseYawFactor: 0.1,
    cmAlphaStiffness: 1.35,
    spinCouplingFactor: 0.38,
    inertiaAxes: { pitch: 1.24, roll: 0.58, yaw: 1.48 },
  },
  su57: {
    aircraftId: 'su57',
    wingAreaM2: 78.8,
    referenceMassKg: 22800,
    wingLoadingFactor: 78.8 / 22800,
    aspectRatio: 2.52,
    oswaldEfficiency: 0.81,
    clZeroAoa: 0.23,
    clAlphaPerRad: 4.4,
    flapsClPerStage: 0.22,
    criticalAoaDeg: 36.0,
    postStallFloorRatio: 0.42,
    cd0CleanFloor: 0.017,
    cdGear: 0.030,
    cdFlapsPerStage: 0.022,
    cdSpeedbrake: 0.115,
    machDragDiv: 0.94,
    waveDragPeakCd: 0.028,
    supersonicWaveDecay: 0.3,
    dihedralClBeta: 0.5,
    weathercockCnBeta: 1.55,
    adverseYawFactor: 0.11,
    cmAlphaStiffness: 1.22,
    spinCouplingFactor: 0.44,
    inertiaAxes: { pitch: 1.22, roll: 0.56, yaw: 1.44 },
  },
  a10: {
    aircraftId: 'a10',
    wingAreaM2: 47.0,
    referenceMassKg: 14600,
    wingLoadingFactor: 47.0 / 14600,
    aspectRatio: 6.54,
    oswaldEfficiency: 0.83,
    clZeroAoa: 0.34,
    clAlphaPerRad: 4.85,
    flapsClPerStage: 0.28,
    criticalAoaDeg: 18.5,
    postStallFloorRatio: 0.29,
    cd0CleanFloor: 0.029,
    cdGear: 0.035,
    cdFlapsPerStage: 0.026,
    cdSpeedbrake: 0.16,
    machDragDiv: 0.57,
    waveDragPeakCd: 0.064,
    supersonicWaveDecay: 0.0,
    dihedralClBeta: 0.72, // Distinct dihedral on outer wing panels
    weathercockCnBeta: 1.75, // Twin vertical tails give rock-solid directional stability
    adverseYawFactor: 0.22,
    cmAlphaStiffness: 1.85,
    spinCouplingFactor: 0.62,
    inertiaAxes: { pitch: 1.12, roll: 0.95, yaw: 1.55 },
  },
  darkstar: {
    aircraftId: 'darkstar',
    wingAreaM2: 98.5,
    referenceMassKg: 31000,
    wingLoadingFactor: 98.5 / 31000,
    aspectRatio: 1.85,
    oswaldEfficiency: 0.72,
    clZeroAoa: 0.14,
    clAlphaPerRad: 3.35,
    flapsClPerStage: 0.16,
    criticalAoaDeg: 21.0,
    postStallFloorRatio: 0.3,
    cd0CleanFloor: 0.012,
    cdGear: 0.026,
    cdFlapsPerStage: 0.018,
    cdSpeedbrake: 0.095,
    machDragDiv: 0.98,
    waveDragPeakCd: 0.022,
    supersonicWaveDecay: 0.62, // Waverider rides bow shock above Mach 2.5
    dihedralClBeta: 0.42,
    weathercockCnBeta: 1.35,
    adverseYawFactor: 0.08,
    cmAlphaStiffness: 1.65,
    spinCouplingFactor: 0.55,
    inertiaAxes: { pitch: 1.72, roll: 0.48, yaw: 1.88 },
  },
  f14: {
    aircraftId: 'f14',
    wingAreaM2: 54.5,
    referenceMassKg: 24200,
    wingLoadingFactor: 54.5 / 24200,
    aspectRatio: 7.1, // Unswept 20 deg landing/loiter AR
    supersonicAspectRatio: 2.35, // Swept 68 deg dash AR
    oswaldEfficiency: 0.81,
    clZeroAoa: 0.26,
    clAlphaPerRad: 4.5,
    flapsClPerStage: 0.26,
    criticalAoaDeg: 22.0,
    postStallFloorRatio: 0.31,
    cd0CleanFloor: 0.0195,
    cdGear: 0.034,
    cdFlapsPerStage: 0.025,
    cdSpeedbrake: 0.125,
    machDragDiv: 0.91,
    waveDragPeakCd: 0.038,
    supersonicWaveDecay: 0.25,
    dihedralClBeta: 0.56,
    weathercockCnBeta: 1.5,
    adverseYawFactor: 0.16,
    cmAlphaStiffness: 1.48,
    spinCouplingFactor: 0.82, // Wide-spaced TF30/F110 nacelles add yaw inertia & spin sensitivity in deep stall
    inertiaAxes: { pitch: 1.28, roll: 0.72, yaw: 1.56 },
  },
  a350: {
    aircraftId: 'a350',
    wingAreaM2: 443.0,
    referenceMassKg: 196000,
    wingLoadingFactor: 443.0 / 196000,
    aspectRatio: 9.46,
    oswaldEfficiency: 0.85,
    clZeroAoa: 0.3,
    clAlphaPerRad: 5.25,
    flapsClPerStage: 0.34,
    criticalAoaDeg: 17.5,
    postStallFloorRatio: 0.28,
    cd0CleanFloor: 0.0168,
    cdGear: 0.038,
    cdFlapsPerStage: 0.030,
    cdSpeedbrake: 0.24,
    machDragDiv: 0.85,
    waveDragPeakCd: 0.068,
    supersonicWaveDecay: 0.0,
    dihedralClBeta: 0.82, // Swept wing + winglets strong dihedral stability
    weathercockCnBeta: 1.85,
    adverseYawFactor: 0.2,
    cmAlphaStiffness: 2.05,
    spinCouplingFactor: 0.42,
    inertiaAxes: { pitch: 2.35, roll: 2.45, yaw: 3.25 },
  },
  x15: {
    aircraftId: 'x15',
    wingAreaM2: 18.6,
    referenceMassKg: 9800,
    wingLoadingFactor: 18.6 / 9800,
    aspectRatio: 2.5,
    oswaldEfficiency: 0.72,
    clZeroAoa: 0.05,
    clAlphaPerRad: 2.85,
    flapsClPerStage: 0.24,
    criticalAoaDeg: 22.0,
    postStallFloorRatio: 0.26,
    cd0CleanFloor: 0.0145,
    cdGear: 0.036,
    cdFlapsPerStage: 0.03,
    cdSpeedbrake: 0.21,
    machDragDiv: 0.96,
    waveDragPeakCd: 0.026,
    supersonicWaveDecay: 0.48,
    dihedralClBeta: 0.36,
    weathercockCnBeta: 1.92, // Massive wedge vertical & ventral fins give strong hypersonic directional stability
    adverseYawFactor: 0.08,
    cmAlphaStiffness: 1.72,
    spinCouplingFactor: 0.48,
    inertiaAxes: { pitch: 1.58, roll: 0.36, yaw: 1.66 },
  },
};

export function getAircraftAeroPolar(aircraftId: string): AircraftAeroPolar {
  if (AERO_POLARS[aircraftId]) {
    return AERO_POLARS[aircraftId];
  }
  const profile = getAircraftProfile(aircraftId);
  const refMass = Math.max(1000, profile.emptyMassKg * 1.22);
  return {
    ...AERO_POLARS.f16,
    aircraftId,
    wingAreaM2: profile.wingAreaM2,
    referenceMassKg: refMass,
    wingLoadingFactor: profile.wingAreaM2 / refMass,
  };
}

/**
 * Effective wing Aspect Ratio accounting for Mach-scheduled variable wing sweep (F-14D).
 */
export function computeEffectiveAspectRatio(polar: AircraftAeroPolar, mach: number): number {
  if (!polar.supersonicAspectRatio) return polar.aspectRatio;
  const sweepT = smoothstep01((mach - 0.55) / 0.65);
  return polar.aspectRatio + (polar.supersonicAspectRatio - polar.aspectRatio) * sweepT;
}

/**
 * Effective geometric wingspan b = sqrt(AR_eff * S) in meters, accounting for F-14D sweep.
 */
export function computeEffectiveWingspanMeters(polar: AircraftAeroPolar, mach: number): number {
  const effAr = computeEffectiveAspectRatio(polar, mach);
  return Math.sqrt(Math.max(1.0, effAr * polar.wingAreaM2));
}

export interface GroundEffectResult {
  geRatio: number; // 0..1 normalized proximity cushion
  heightOverSpan: number; // dimensionless h / b
  liftBoost: number; // multiplier >= 1.0
  inducedDragMult: number; // multiplier in [0.45..1.0]
}

/**
 * Physically scaled Ground Effect (Wieselsberger / Hoerner height-over-span h/b model):
 * High-wingspan aircraft (e.g., A350 b~65m) experience ground cushion much higher AGL
 * than compact delta/fighter wings (F-16 b~9.3m, X-15 b~6.8m), with aspect-ratio scaling.
 */
export function computeGroundEffect(
  aglMeters: number,
  wingspanMeters: number,
  aspectRatio: number
): GroundEffectResult {
  const safeSpan = Math.max(3.0, Number.isFinite(wingspanMeters) ? wingspanMeters : 9.3);
  const safeAgl = Math.max(0, Number.isFinite(aglMeters) ? aglMeters : 0);
  const heightOverSpan = safeAgl / safeSpan;

  if (heightOverSpan >= 1.5) {
    return {
      geRatio: 0,
      heightOverSpan,
      liftBoost: 1.0,
      inducedDragMult: 1.0,
    };
  }

  const rawRatio = Math.exp(-2.15 * heightOverSpan);
  const cutoff = 1.0 - smoothstep01((heightOverSpan - 1.0) / 0.5);
  const geRatio = clamp(rawRatio * cutoff, 0, 1);

  const arFactor = clamp((aspectRatio - 2.5) / 7.0, 0, 1);
  const liftBoost = 1.0 + geRatio * (0.21 + 0.05 * arFactor);
  const inducedDragMult = Math.max(0.45, 1.0 - geRatio * (0.38 + 0.14 * arFactor));

  return {
    geRatio,
    heightOverSpan,
    liftBoost,
    inducedDragMult,
  };
}

export interface AircraftStructuralGLimits {
  maxG: number;
  minG: number;
}

/**
 * Per-aircraft structural Fly-by-Wire / airframe load-factor ratings (+G / -G).
 */
export function getAircraftStructuralGLimits(
  aircraftId: string,
  sasEnabled: boolean,
  aeroUpgradeMult: number = 1.0
): AircraftStructuralGLimits {
  const safeMult = Math.max(1.0, Number.isFinite(aeroUpgradeMult) ? aeroUpgradeMult : 1.0);
  switch (aircraftId) {
    case 'a350':
      return { maxG: sasEnabled ? 2.5 : 2.8, minG: sasEnabled ? -1.0 : -1.2 };
    case 'a10':
      return { maxG: sasEnabled ? 7.33 : 7.6, minG: sasEnabled ? -3.0 : -3.5 };
    case 'f14':
      return { maxG: sasEnabled ? 6.5 : 7.0, minG: sasEnabled ? -2.5 : -3.0 };
    case 'darkstar':
      return { maxG: sasEnabled ? 6.0 : 6.5, minG: sasEnabled ? -2.5 : -3.0 };
    case 'x15':
      return { maxG: sasEnabled ? 7.3 : 7.8, minG: sasEnabled ? -3.0 : -3.5 };
    default:
      // f16, f22, su57 high-G airframes
      return { maxG: sasEnabled ? 9.0 : 9.0 * safeMult, minG: sasEnabled ? -3.0 : -3.5 };
  }
}

export interface AircraftBrakeSpec {
  maxDecelMs2: number;
  fadeStartRatio: number;
  maxFadeLoss: number; // Fraction of braking force lost at 100% thermal saturation
}

/**
 * Per-aircraft wheel braking capability and high-temperature disc fade profile.
 */
export function getAircraftBrakeSpec(aircraftId: string): AircraftBrakeSpec {
  switch (aircraftId) {
    case 'a350':
      return { maxDecelMs2: 4.8, fadeStartRatio: 0.78, maxFadeLoss: 0.24 };
    case 'a10':
      return { maxDecelMs2: 5.3, fadeStartRatio: 0.74, maxFadeLoss: 0.28 };
    case 'x15':
      return { maxDecelMs2: 4.2, fadeStartRatio: 0.80, maxFadeLoss: 0.20 };
    case 'darkstar':
      return { maxDecelMs2: 5.2, fadeStartRatio: 0.78, maxFadeLoss: 0.24 };
    case 'f14':
      return { maxDecelMs2: 5.3, fadeStartRatio: 0.76, maxFadeLoss: 0.26 };
    default:
      return { maxDecelMs2: 5.5, fadeStartRatio: 0.78, maxFadeLoss: 0.22 };
  }
}

export interface AeroBuffetParams {
  stallBuffetIntensity: number;
  iasStallDepth: number;
  mach: number;
  qPa: number;
  aoaDeg: number;
  criticalAoaDeg: number;
  absGForce: number;
  maxStructuralG: number;
  isOnGround: boolean;
  isVacuumExempt: boolean;
  tvcActive: boolean;
  isWaverider?: boolean;
}

export interface AeroBuffetResult {
  totalBuffet: number; // 0..1 combined aerodynamic vibration intensity
  stallBuffet: number;
  transonicBuffet: number;
  maneuverBuffet: number;
}

/**
 * Combined aerodynamic buffet model:
 * - Pre-stall / deep-stall separation buffet
 * - Mild transonic shockwave buffet peaking around Mach 0.96–1.04
 * - Mild high-AoA / high-G maneuver buffet in dense air
 * Strictly zero in calm subsonic 1G cruise, on ground, or in near-vacuum.
 */
export function computeAeroBuffet(params: AeroBuffetParams): AeroBuffetResult {
  if (params.isOnGround || params.isVacuumExempt) {
    return { totalBuffet: 0, stallBuffet: 0, transonicBuffet: 0, maneuverBuffet: 0 };
  }

  const qScale = smoothstep01((Math.max(0, params.qPa) - 800) / 7200);
  const stallBuffet = params.tvcActive
    ? 0
    : clamp(Math.max(params.stallBuffetIntensity, params.iasStallDepth), 0, 1);

  // Transonic shock-wave buffet (peaks gently across Mach 0.94..1.05, attenuated on area-ruled/waverider airframes)
  let transonicBuffet = 0;
  if (params.mach > 0.86 && params.mach < 1.18 && qScale > 0.01) {
    const waveBell = Math.exp(-Math.pow((params.mach - 1.0) / 0.08, 2));
    const waveAtten = params.isWaverider ? 0.55 : 1.0;
    transonicBuffet = clamp(waveBell * 0.28 * qScale * waveAtten, 0, 0.35);
  }

  // Mild high-G / high-AoA dynamic-pressure buffet (strictly 0 in calm cruise < 72% limit)
  const aoaRatio = Math.abs(params.aoaDeg) / Math.max(8, params.criticalAoaDeg);
  const gRatio = Math.abs(params.absGForce) / Math.max(2.0, params.maxStructuralG);
  const aoaOnset = smoothstep01((aoaRatio - 0.72) / 0.28);
  const gOnset = smoothstep01((gRatio - 0.74) / 0.26);
  const maneuverBuffet = params.tvcActive
    ? 0
    : clamp(Math.max(aoaOnset, gOnset) * 0.22 * qScale, 0, 0.28);

  const totalBuffet = clamp(
    Math.max(stallBuffet, Math.min(1, transonicBuffet + maneuverBuffet * 0.75)),
    0,
    1
  );

  return { totalBuffet, stallBuffet, transonicBuffet, maneuverBuffet };
}

/**
 * Subtle transonic nose-down Mach tuck pitch-rate tendency (Mach 0.88–1.08),
 * strongly compensated by fly-by-wire SAS when engaged.
 */
export function computeMachTrimTuckRadS(
  mach: number,
  qPa: number,
  isCivilian: boolean,
  sasEnabled: boolean,
  hasTvc2D: boolean
): number {
  if (hasTvc2D || mach < 0.88 || mach > 1.18 || qPa < 1200) return 0;
  const bell = Math.exp(-Math.pow((mach - 0.99) / 0.085, 2));
  const qScale = smoothstep01((qPa - 1200) / 14000);
  const sasAtten = sasEnabled ? 0.24 : 1.0;
  const airframeFactor = isCivilian ? 1.35 : 0.75;
  return -0.045 * bell * qScale * sasAtten * airframeFactor;
}

export interface DynamicPressureResult {
  qPa: number; // Dynamic pressure q = 0.5 * rho * V^2 (Pascals)
  qKpa: number;
  qRatio: number; // q / q_ref (155 m/s sea-level reference)
  iasMs: number; // Indicated Airspeed (m/s)
  sqrtSigma: number; // sqrt(rho / rho_0)
}

export const REF_CRUISE_SPEED_MS = 155;
export const REF_CRUISE_Q_PA = 0.5 * ISA_SEA_LEVEL_DENSITY * REF_CRUISE_SPEED_MS * REF_CRUISE_SPEED_MS;
export const REF_CONTROL_SPEED_MS = 58;
export const REF_CONTROL_Q_PA = 0.5 * ISA_SEA_LEVEL_DENSITY * REF_CONTROL_SPEED_MS * REF_CONTROL_SPEED_MS;

export function computeDynamicPressure(densityKgM3: number, tasMs: number): DynamicPressureResult {
  const safeRho = Number.isFinite(densityKgM3) ? Math.max(1e-7, densityKgM3) : ISA_SEA_LEVEL_DENSITY;
  const safeTas = Number.isFinite(tasMs) ? Math.max(0, tasMs) : 0;
  const qPa = 0.5 * safeRho * safeTas * safeTas;
  const sqrtSigma = Math.sqrt(safeRho / ISA_SEA_LEVEL_DENSITY);
  return {
    qPa,
    qKpa: qPa / 1000,
    qRatio: qPa / REF_CRUISE_Q_PA,
    iasMs: safeTas * sqrtSigma,
    sqrtSigma,
  };
}

export interface AirflowAnglesResult {
  aoaRad: number;
  aoaDeg: number;
  betaRad: number;
  betaDeg: number;
}

/**
 * Compute aerodynamic Angle of Attack (alpha) and Sideslip Angle (beta)
 * strictly from relative airflow projections along body forward, up, and right axes.
 */
export function computeAirflowAngles(
  airFwd: number,
  airUp: number,
  airRight: number,
  airSpeed: number,
  maxAngleAoaDeg: number = 45,
  allowPostStallReverseFwd: boolean = false
): AirflowAnglesResult {
  if (!Number.isFinite(airSpeed) || airSpeed <= 3.0) {
    return { aoaRad: 0, aoaDeg: 0, betaRad: 0, betaDeg: 0 };
  }
  const denomFwd = allowPostStallReverseFwd ? airFwd : Math.max(1.0, airFwd);
  const rawAoaRad = Math.atan2(-airUp, denomFwd);
  const maxRad = maxAngleAoaDeg * DEG_TO_RAD;
  const aoaRad = clamp(rawAoaRad, -maxRad, maxRad);

  const betaFwd = Math.max(1.0, Math.hypot(airFwd, airUp));
  const betaRad = clamp(Math.atan2(airRight, betaFwd), -Math.PI * 0.48, Math.PI * 0.48);

  return {
    aoaRad,
    aoaDeg: aoaRad * RAD_TO_DEG,
    betaRad,
    betaDeg: betaRad * RAD_TO_DEG,
  };
}

export interface LiftCurveParams {
  polar: AircraftAeroPolar;
  aoaRad: number;
  aoaDeg: number;
  mach: number;
  flapsLevel: number;
  criticalAoaDeg: number;
  aeroUpgradeMult: number;
  hasTvc2D?: boolean;
  wasStalled?: boolean;
}

export interface LiftCurveResult {
  cl: number;
  clLinear: number;
  clMaxEstimate: number;
  boundaryRatio: number; // 0..1 approach into stall onset
  stallDepth: number; // 0..1 deep stall separation depth
  stallBuffetIntensity: number; // 0..1 aerodynamic stall buffet vibration
  compressibilityMult: number;
}

/**
 * Full C1-continuous lift curve C_L(alpha, Mach, flaps):
 * - Subsonic Prandtl-Glauert & supersonic Ackeret Mach lift-slope scaling
 * - Linear zone -> smooth non-linear CL_max crest -> post-stall flow separation collapse
 * - Flap camber boost + realistic stall hysteresis
 */
export function computeAeroLiftCurve(params: LiftCurveParams): LiftCurveResult {
  const {
    polar,
    aoaRad,
    aoaDeg,
    mach,
    flapsLevel,
    criticalAoaDeg,
    aeroUpgradeMult,
    hasTvc2D = false,
    wasStalled = false,
  } = params;

  // Compressibility adjustment: gentle Prandtl-Glauert rise subsonically, supersonic taper above M 1.15
  let compressibilityMult = 1.0;
  if (mach < 0.86) {
    compressibilityMult = 1.0 / Math.sqrt(Math.max(0.44, 1.0 - mach * mach * 0.72));
  } else if (mach <= 1.15) {
    compressibilityMult = 1.46 - (mach - 0.86) * 0.65;
  } else {
    compressibilityMult = Math.max(0.52, 1.27 / Math.pow(Math.max(1.0, mach), 0.34));
  }
  compressibilityMult = clamp(compressibilityMult, 0.52, 1.48);

  const absAoaDeg = Math.abs(aoaDeg);
  // Stall hysteresis: once wing separates, clean re-attachment requires ~2 deg lower AoA
  const effectiveCritDeg = wasStalled ? Math.max(10, criticalAoaDeg - 2.0) : criticalAoaDeg;
  const stallBoundaryStartDeg = effectiveCritDeg * 0.78;
  const boundaryRatio =
    absAoaDeg > stallBoundaryStartDeg
      ? clamp((absAoaDeg - stallBoundaryStartDeg) / Math.max(1.8, effectiveCritDeg - stallBoundaryStartDeg), 0, 1)
      : 0;

  // Smooth C1 non-linear crest roll-off as AoA approaches critical AoA
  const crestRollOff = 1.0 - 0.24 * (boundaryRatio * boundaryRatio);
  const effSlope = polar.clAlphaPerRad * compressibilityMult * crestRollOff * (1 + (aeroUpgradeMult - 1) * 0.35);

  const flapsCl = clamp(flapsLevel, 0, 3) * polar.flapsClPerStage;
  const clLinear = polar.clZeroAoa + flapsCl + aoaRad * effSlope;
  const critRad = effectiveCritDeg * DEG_TO_RAD;
  const clMaxEstimate = polar.clZeroAoa + flapsCl + critRad * polar.clAlphaPerRad * compressibilityMult * 0.76;

  let cl = clamp(clLinear, -1.35, hasTvc2D ? 1.85 : 1.72);
  let stallDepth = 0;

  if (absAoaDeg > effectiveCritDeg) {
    const excessDeg = absAoaDeg - effectiveCritDeg;
    stallDepth = smoothstep01(excessDeg / 5.2);
    // Separated airflow drops lift sharply toward postStallFloorRatio, blending into Newtonian sin(2*aoa) at extreme Cobra angles
    const dropFrac = Math.max(
      polar.postStallFloorRatio,
      1.0 - excessDeg * (hasTvc2D ? 0.028 : 0.052)
    );
    const newtonianBlend = smoothstep01((absAoaDeg - 42) / 30);
    const newtonianCl = Math.sin(2 * aoaRad) * 0.82;
    cl = cl * dropFrac * (1 - newtonianBlend) + newtonianCl * newtonianBlend;
  }

  // Pre-stall buffet begins at ~82% critical AoA and peaks during incipient stall
  const buffetPre = smoothstep01((absAoaDeg - effectiveCritDeg * 0.80) / Math.max(1.5, effectiveCritDeg * 0.20));
  const stallBuffetIntensity = clamp(Math.max(buffetPre * 0.65, stallDepth), 0, 1);

  return {
    cl,
    clLinear,
    clMaxEstimate,
    boundaryRatio,
    stallDepth,
    stallBuffetIntensity,
    compressibilityMult,
  };
}

export interface DragPolarParams {
  polar: AircraftAeroPolar;
  cl: number;
  mach: number;
  betaRad: number;
  qPa: number;
  gearDeployProgress: number;
  flapsLevel: number;
  spoilersDeployed: boolean;
  groundEffectRatio: number;
  /** Optional AR/span-scaled induced drag multiplier from computeGroundEffect() */
  groundEffectInducedMult?: number;
  boundaryRatio: number;
  stallDepth: number;
  aeroUpgradeMult: number;
  /** Optional thrust-matched sea-level CD0 calibration to align Vmax with aircraft envelope */
  calibratedCd0?: number;
  isScramjetHypersonic?: boolean;
  scramjetActive?: boolean;
  hasSupercruise?: boolean;
  aoaDeg?: number;
}

export interface DragPolarResult {
  cd0: number;
  cdConfig: number;
  cdInduced: number;
  cdWave: number;
  cdSideslip: number;
  totalCd: number;
  inducedK: number;
  effectiveAspectRatio: number;
  dragAccelMs2: number;
}

/**
 * Full dimensionless drag polar:
 * C_D = C_D0 + C_D,config + C_L^2 / (pi * AR_eff * e) * stallMult * (1 - GE) + C_D,wave(Mach) + C_D,beta
 * Scaled to aircraft acceleration via D/m = q * (S / m_ref) * C_D.
 */
export function computeDragPolar(params: DragPolarParams): DragPolarResult {
  const {
    polar,
    cl,
    mach,
    betaRad,
    qPa,
    gearDeployProgress,
    flapsLevel,
    spoilersDeployed,
    groundEffectRatio,
    groundEffectInducedMult,
    boundaryRatio,
    stallDepth,
    aeroUpgradeMult,
    calibratedCd0,
    isScramjetHypersonic = false,
    scramjetActive = false,
    hasSupercruise = false,
    aoaDeg = 0,
  } = params;

  const cd0 = calibratedCd0 ?? polar.cd0CleanFloor;

  // Configuration parasitic drag (landing gear + door hump, Fowler flaps, speedbrakes/spoilers)
  const gearProgress = clamp(gearDeployProgress, 0, 1);
  const gearDoorBump = Math.sin(gearProgress * Math.PI) * 0.004;
  const cdGear = polar.cdGear * gearProgress + gearDoorBump;
  const cdFlaps = clamp(flapsLevel, 0, 3) * polar.cdFlapsPerStage;
  const cdBrake = spoilersDeployed ? polar.cdSpeedbrake : 0;
  const cdConfig = cdGear + cdFlaps + cdBrake;

  // Sideslip broadside fuselage drag
  const sinBeta = Math.sin(betaRad);
  const cdSideslip = 0.28 * sinBeta * sinBeta;

  // True Wing Aspect Ratio & Oswald-efficiency Induced Drag: C_Di = C_L^2 / (pi * AR * e)
  const effectiveAspectRatio = computeEffectiveAspectRatio(polar, mach);
  const inducedK = 1.0 / (Math.PI * effectiveAspectRatio * polar.oswaldEfficiency);
  const preStallDragMult = 1.0 + boundaryRatio * boundaryRatio * 1.35;
  const stallDragMult = preStallDragMult + (3.8 - preStallDragMult) * stallDepth;
  const geInducedRelief =
    groundEffectInducedMult !== undefined
      ? clamp(groundEffectInducedMult, 0.45, 1.0)
      : 1.0 - clamp(groundEffectRatio, 0, 1) * 0.38;
  const waveriderRelief = isScramjetHypersonic && mach > 2.5 ? 0.58 : 1.0;

  // High-AoA Newtonian shock compression braking during atmospheric hypersonic reentry
  const reentryBluntAoaMult =
    mach > 2.0 && Math.abs(aoaDeg) > 9.0
      ? 1.0 + 0.55 * smoothstep01((mach - 2.0) / 2.6) * smoothstep01((Math.abs(aoaDeg) - 9.0) / 14.0)
      : 1.0;

  const cdInduced =
    (cl * cl * inducedK * stallDragMult * geInducedRelief * waveriderRelief * reentryBluntAoaMult) /
    Math.max(1.0, aeroUpgradeMult);

  // Transonic drag-divergence (M_dd) + sustained supersonic wave drag
  let cdWave = 0;
  if (mach > polar.machDragDiv) {
    const mOver = mach - polar.machDragDiv;
    // Rapid transonic drag rise across M_dd -> M 1.05
    const transonicSpan = Math.max(0.08, 1.06 - polar.machDragDiv);
    const transonicRamp = smoothstep01(mOver / transonicSpan);
    const transonicBump = Math.exp(-Math.pow((mach - 1.03) / 0.14, 2)) * 0.35;

    // Sustained supersonic wave drag (area-ruled supercruise / hypersonic waverider reduce high-Mach wave penalty)
    const supercruiseAtten = hasSupercruise ? 0.72 : 1.0;
    const scramWaveAtten = scramjetActive
      ? 1.0 - polar.supersonicWaveDecay * smoothstep01((mach - 2.2) / 1.8)
      : 1.0 - polar.supersonicWaveDecay * 0.45 * smoothstep01((mach - 1.4) / 1.5);

    const supersonicPlate =
      mach > 1.05
        ? (0.68 + 0.07 * Math.min(2.5, mach - 1.05)) * supercruiseAtten * scramWaveAtten
        : 0.68 * supercruiseAtten;

    cdWave = polar.waveDragPeakCd * (transonicRamp * supersonicPlate + transonicBump * supercruiseAtten) * reentryBluntAoaMult;
  }

  const totalCd = (cd0 + cdConfig + cdInduced + cdWave + cdSideslip) / (1 + (aeroUpgradeMult - 1) * 0.15);
  const dragAccelMs2 = Math.max(0, qPa) * polar.wingLoadingFactor * totalCd;

  return {
    cd0,
    cdConfig,
    cdInduced,
    cdWave,
    cdSideslip,
    totalCd,
    inducedK,
    effectiveAspectRatio,
    dragAccelMs2,
  };
}

export interface AeroMomentsParams {
  polar: AircraftAeroPolar;
  qPa: number;
  tasMs: number;
  mach: number;
  betaRad: number;
  rollCmd: number;
  bankSin: number;
  isOnGround: boolean;
  sasEnabled: boolean;
  hasTvc2D: boolean;
  smoothedThrottle: number;
  postStallTvcAuthority: number;
  inertiaScale: number;
  isCivilian: boolean;
}

export interface AeroMomentsResult {
  qAuthority: number; // 0..1 aerodynamic control surface effectiveness (no vacuum floor!)
  effectiveAuthority: number; // Combines qAuthority + TVC at low speed
  highSpeedStiffening: number; // Transonic/supersonic hinge-moment stiffening factor
  dihedralRollRateRadS: number; // Roll coupling from sideslip (C_l_beta)
  weathercockYawRateRadS: number; // Directional weathercock yaw into airflow (C_n_beta)
  adverseYawRateRadS: number; // Subtle adverse yaw from aileron roll entry
  pitchTau: number; // Dynamic-pressure & inertia-scaled rotational response lag
  rollTau: number;
  yawTau: number;
  qStabScale: number; // Dynamic-pressure stability scaling factor
}

/**
 * Compute dynamic-pressure-scaled control authority, dihedral roll coupling (C_l_beta),
 * weathercock directional stability (C_n_beta), adverse yaw, and rho*V-scaled damping lag.
 */
export function computeAeroMomentsAndStability(params: AeroMomentsParams): AeroMomentsResult {
  const {
    polar,
    qPa,
    tasMs,
    mach,
    betaRad,
    rollCmd,
    isOnGround,
    sasEnabled,
    hasTvc2D,
    smoothedThrottle,
    postStallTvcAuthority,
    inertiaScale,
    isCivilian,
  } = params;

  // Control authority scales smoothly with sqrt(q / q_control_ref) and genuinely lapses to 0 in thin upper atmosphere!
  const qNorm = Math.sqrt(Math.max(0, qPa) / REF_CONTROL_Q_PA);
  const thinAirFade = smoothstep01(qPa / 240); // Smooth fade to 0 below ~240 Pa (high stratosphere / mesosphere)
  const qAuthority = clamp(qNorm * (0.25 + 0.75 * thinAirFade), 0, 1.0);

  // 2D/3D TVC preserves pitch/yaw vectoring authority at low airspeed / post-stall as long as engines produce thrust
  const tvcPitchAuth =
    hasTvc2D && !isOnGround
      ? (0.58 + clamp(smoothedThrottle, 0, 1) * 0.42) * postStallTvcAuthority * smoothstep01(qPa / 45 + 0.45)
      : 0;
  const effectiveAuthority = Math.max(qAuthority, tvcPitchAuth);

  // Transonic hinge stiffening (civilian/subsonic wings stiffen sharply beyond M_dd; FBW fighters compensate partially)
  const machExcess = Math.max(0, mach - Math.max(0.75, polar.machDragDiv - 0.05));
  const stiffSlope = isCivilian ? 0.95 : 0.48;
  const highSpeedStiffening = 1.0 / (1.0 + machExcess * stiffSlope);

  // Aerodynamic dihedral roll-coupling & weathercock stability fade cleanly with dynamic pressure
  const sinBeta = Math.sin(betaRad);
  const qStabScale = clamp(Math.sqrt(Math.max(0, qPa) / REF_CRUISE_Q_PA), 0, 1.35) * thinAirFade;
  const dihedralRollRateRadS = !isOnGround
    ? polar.dihedralClBeta * sinBeta * qStabScale * (sasEnabled ? 0.65 : 1.0)
    : 0;
  const weathercockYawRateRadS = !isOnGround
    ? -polar.weathercockCnBeta * sinBeta * qStabScale
    : 0;

  // Adverse yaw on roll entry (rolling right -> left aileron down -> slight nose-left positive yaw rate)
  const adverseYawRateRadS = !isOnGround
    ? rollCmd * polar.adverseYawFactor * qAuthority * (sasEnabled ? 0.16 : 0.65)
    : 0;

  // Rotational damping time constants scale with airframe inertia AND rho * V damping
  // In thin air / slow flight, natural aerodynamic damping drops so rotational lag increases smoothly
  const aeroDampFactor = clamp(0.45 + 0.55 * qStabScale + (sasEnabled ? 0.25 : 0), 0.38, 1.35);
  const dampScale = 1.0 / aeroDampFactor;
  const basePitchTau = (sasEnabled ? 0.092 : 0.165) * inertiaScale;
  const baseRollTau = (sasEnabled ? 0.075 : 0.145) * inertiaScale;
  const baseYawTau = (sasEnabled ? 0.115 : 0.185) * inertiaScale;

  // Guard against extreme tasMs causing excessive sluggishness on ground taxi
  const groundDampAdj = isOnGround && tasMs < 35 ? 0.85 : dampScale;

  return {
    qAuthority,
    effectiveAuthority,
    highSpeedStiffening,
    dihedralRollRateRadS,
    weathercockYawRateRadS,
    adverseYawRateRadS,
    pitchTau: clamp(basePitchTau * groundDampAdj, 0.055, 0.45),
    rollTau: clamp(baseRollTau * groundDampAdj, 0.048, 0.42),
    yawTau: clamp(baseYawTau * groundDampAdj, 0.075, 0.5),
    qStabScale,
  };
}

export interface RcsControlBlendResult {
  aeroAuthorityWeight: number;
  rcsAuthority: number;
  rcsBlend: number;
  rcsActive: boolean;
}

/**
 * Dual-mode flight control transition for suborbital rocket planes (X-15):
 * Aerodynamic control surfaces dominate below ~22 km / q >= 2,200 Pa;
 * above 25 km into the near-vacuum Kármán line (100+ km), Ballistic Reaction Control
 * Thrusters (RCS) seamlessly preserve pitch, roll, and yaw authority.
 */
export function computeRcsControlBlend(
  qPa: number,
  altitudeMeters: number,
  hasRcsThrusters: boolean,
  isOnGround: boolean = false
): RcsControlBlendResult {
  const safeQ = Number.isFinite(qPa) ? Math.max(0, qPa) : 0;
  const safeAlt = Number.isFinite(altitudeMeters) ? Math.max(0, altitudeMeters) : 0;
  const aeroAuthorityWeight = clamp(Math.sqrt(safeQ / 2200), 0, 1);

  if (!hasRcsThrusters || isOnGround) {
    return {
      aeroAuthorityWeight,
      rcsAuthority: 0,
      rcsBlend: 0,
      rcsActive: false,
    };
  }

  const thinQBlend = smoothstep01((2200 - safeQ) / 1850);
  const altBlend = smoothstep01((safeAlt - 22000) / 8500);
  const rcsBlend = clamp(Math.max(altBlend, thinQBlend * 0.94), 0, 1);
  const rcsAuthority = rcsBlend * 0.9;

  return {
    aeroAuthorityWeight,
    rcsAuthority,
    rcsBlend,
    rcsActive: rcsBlend > 0.08,
  };
}

export interface PropulsionThrustParams {
  densityRatio: number;
  mach: number;
  hasAfterburner: boolean;
  isAfterburner: boolean;
  isCivilian: boolean;
  smoothedThrottle: number;
  supercruiseMach: number;
  isScramjetHypersonic: boolean;
  scramjetActive: boolean;
  scramjetMinMach: number;
  maxMach: number;
  hasRocketEngine?: boolean;
  unlimitedLimits?: boolean;
}

/**
 * Computes realistic altitude density lapse, subsonic high-bypass turbofan falloff vs
 * supersonic inlet ram recovery, supercruise dry schedule, TBCC scramjet surge,
 * and self-oxidizing liquid rocket thrust (XLR99) into near-vacuum.
 */
export function computePropulsionThrustFactor(params: PropulsionThrustParams): {
  throttleFactor: number;
  densityAndMachMult: number;
  supercruiseMult: number;
  scramjetMult: number;
} {
  const {
    densityRatio,
    mach,
    hasAfterburner,
    isAfterburner,
    isCivilian,
    smoothedThrottle,
    supercruiseMach,
    scramjetActive,
    scramjetMinMach,
    maxMach,
    hasRocketEngine = false,
    unlimitedLimits = false,
  } = params;

  if (hasRocketEngine) {
    const throttleFactor =
      smoothedThrottle <= 0.02
        ? 0
        : smoothedThrottle > 0.85
        ? 0.85 + (smoothedThrottle - 0.85) * 2.1
        : smoothedThrottle;
    // Liquid rocket carries internal LOX/ammonia oxidizer: thrust grows slightly as ambient back-pressure drops toward vacuum
    const vacuumExpansion = 1.0 + 0.14 * smoothstep01((1.0 - clamp(densityRatio, 0, 1)) / 0.92);
    const rocketMaxGov = Math.max(5.5, maxMach - 0.14);
    const machGovernor =
      !unlimitedLimits && mach > rocketMaxGov
        ? Math.max(0.02, 1.0 - (mach - rocketMaxGov) * 3.8)
        : 1.0;

    return {
      throttleFactor: Number.isFinite(throttleFactor) ? throttleFactor : 0,
      densityAndMachMult: Number.isFinite(vacuumExpansion * machGovernor) ? vacuumExpansion * machGovernor : 1.0,
      supercruiseMult: 1.0,
      scramjetMult: 1.0,
    };
  }

  const throttleFactor = isAfterburner
    ? 0.85 + (smoothedThrottle - 0.85) * 2.6
    : smoothedThrottle;

  // High-bypass turbofans (airliners / A-10) lose net thrust with forward speed above M 0.55;
  // supersonic low-bypass turbofans recover inlet pressure via oblique shock compression up to M 2.0.
  const bypassSpeedLapse = isCivilian || !hasAfterburner
    ? Math.max(0.62, 1.0 - Math.max(0, mach - 0.42) * 0.42)
    : 1.0 + Math.min(0.38, mach * 0.145);

  const densityExp = isCivilian ? 0.78 : 0.72;
  const baseLapse = Math.max(0.05, Math.pow(Math.max(1e-6, densityRatio), densityExp) * bypassSpeedLapse);

  let supercruiseMult = 1.0;
  if (supercruiseMach > 1.0 && !isAfterburner && smoothedThrottle >= 0.72) {
    const dryBoost = 1.0 + 0.34 * clamp((mach - 0.75) / 0.55, 0, 1);
    const scFloor = supercruiseMach - 0.08;
    const scGovernor =
      !unlimitedLimits && mach > scFloor ? Math.max(0.24, 1.0 - (mach - scFloor) * 3.8) : 1.0;
    supercruiseMult = dryBoost * scGovernor;
  }

  const scramMaxGov = Math.max(3.5, maxMach - 0.12);
  const densityAndMachMult = scramjetActive ? Math.max(baseLapse, 0.58) : baseLapse;
  const scramjetBoost = scramjetActive
    ? 1.0 + 1.45 * Math.min(1, (mach - scramjetMinMach) / 1.2)
    : 1.0;
  const scramjetGovernor =
    !unlimitedLimits && scramjetActive && mach > scramMaxGov
      ? Math.max(0.02, 1.0 - (mach - scramMaxGov) * 4.5)
      : 1.0;

  const scMult = scramjetBoost * scramjetGovernor;
  return {
    throttleFactor: Number.isFinite(throttleFactor) ? throttleFactor : 0,
    densityAndMachMult: Number.isFinite(densityAndMachMult) ? densityAndMachMult : 1.0,
    supercruiseMult: Number.isFinite(supercruiseMult) ? supercruiseMult : 1.0,
    scramjetMult: Number.isFinite(scMult) ? scMult : 1.0,
  };
}

export interface RigidBodyAngularStepParams {
  dt: number;
  polar: AircraftAeroPolar;
  omegaPitch: number;
  omegaRoll: number;
  omegaYaw: number;
  desiredPitchRate: number;
  desiredRollRate: number;
  desiredYawRate: number;
  pitchTau: number;
  rollTau: number;
  yawTau: number;
  aoaDeg: number;
  criticalAoaDeg: number;
  betaRad: number;
  stallDepth: number;
  qStabScale: number;
  isOnGround: boolean;
  sasEnabled: boolean;
  hasTvc2D: boolean;
  simTimeSec: number;
  rollCmd: number;
  yawCmd: number;
  unlimitedLimits?: boolean;
}

/**
 * 6-DOF Rigid-Body Euler Rotational Equations (Zero-GC scalar return):
 * Computes next angular rates from principal moments of inertia (Ixx, Iyy, Izz),
 * Euler gyroscopic cross-coupling omega x (I * omega), aerodynamic pitch restoring &
 * stall nose-drop stability (Cm_alpha), and asymmetric stall/spin wing-drop coupling.
 */
export function stepRigidBodyAngularRates(params: RigidBodyAngularStepParams): {
  pitchRate: number;
  rollRate: number;
  yawRate: number;
} {
  const {
    dt,
    polar,
    omegaPitch,
    omegaRoll,
    omegaYaw,
    desiredPitchRate,
    desiredRollRate,
    desiredYawRate,
    pitchTau,
    rollTau,
    yawTau,
    aoaDeg,
    criticalAoaDeg,
    betaRad,
    stallDepth,
    qStabScale,
    isOnGround,
    sasEnabled,
    hasTvc2D,
    simTimeSec,
    rollCmd,
    yawCmd,
    unlimitedLimits = false,
  } = params;

  const Iyy = Math.max(0.4, polar.inertiaAxes.pitch);
  const Ixx = Math.max(0.25, polar.inertiaAxes.roll);
  const Izz = Math.max(0.5, polar.inertiaAxes.yaw);

  // Actuator + aerodynamic restoring tracking toward desired angular rate
  const pitchFollow = 1 - Math.exp(-dt / Math.max(0.02, pitchTau));
  const rollFollow = 1 - Math.exp(-dt / Math.max(0.02, rollTau));
  const yawFollow = 1 - Math.exp(-dt / Math.max(0.02, yawTau));

  let nextP = omegaPitch + (desiredPitchRate - omegaPitch) * pitchFollow;
  let nextR = omegaRoll + (desiredRollRate - omegaRoll) * rollFollow;
  let nextY = omegaYaw + (desiredYawRate - omegaYaw) * yawFollow;

  if (!isOnGround) {
    // 1. Euler rigid-body gyroscopic cross-coupling: tau_gyro = -(omega x (I * omega)) / I
    // Note: body axes mapping: +X = right wing (pitch rate omegaPitch), -Z = forward (roll rate -omegaRoll), +Y = up (yaw rate omegaYaw)
    // Attenuated smoothly by FBW SAS rate stabilization; fully alive with SAS OFF or Cobra post-stall.
    const gyroDamp = sasEnabled ? 0.16 : 0.62;
    const wX = omegaPitch;
    const wY = omegaYaw;
    const wZ = -omegaRoll;

    const gyroAlphaX = ((Iyy - Izz) * wY * wZ) / Ixx; // Coupled roll-pitch precession
    const gyroAlphaY = ((Izz - Ixx) * wZ * wX) / Iyy; // Adverse yaw-roll inertial coupling
    const gyroAlphaZ = ((Ixx - Iyy) * wX * wY) / Izz; // Roll coupling during yawed pitch

    nextP += clamp(gyroAlphaX * gyroDamp * dt, -0.35 * dt, 0.35 * dt);
    nextY += clamp(gyroAlphaY * gyroDamp * dt, -0.45 * dt, 0.45 * dt);
    nextR -= clamp(gyroAlphaZ * gyroDamp * dt, -0.55 * dt, 0.55 * dt);

    // 2. Longitudinal static pitch stability & deep-stall nose-drop restoring torque (Cm_alpha)
    if (!hasTvc2D && qStabScale > 0.05) {
      const aoaExcessRad = Math.max(0, Math.abs(aoaDeg) - criticalAoaDeg * 0.92) * DEG_TO_RAD;
      if (aoaExcessRad > 0.005) {
        const signAoa = aoaDeg >= 0 ? 1 : -1;
        const restoreWeight = sasEnabled ? 0.25 : 0.72;
        const cmPitchAccel =
          -signAoa * polar.cmAlphaStiffness * aoaExcessRad * qStabScale * restoreWeight / Math.sqrt(Iyy);
        nextP += clamp(cmPitchAccel * dt, -0.6 * dt, 0.6 * dt);
      }
    }

    // 3. Asymmetric stall wing-drop & incipient spin yaw-roll coupling
    if (!hasTvc2D && stallDepth > 0.12 && qStabScale > 0.05) {
      const sasSpinAtten = sasEnabled ? 0.24 : 1.0;
      const asymBias =
        Math.sin(betaRad) * 1.45 +
        yawCmd * 0.65 +
        rollCmd * 0.45 +
        Math.sin(simTimeSec * 2.7 + polar.aspectRatio) * 0.28;
      const spinDrive = stallDepth * polar.spinCouplingFactor * sasSpinAtten * qStabScale;
      nextR += clamp(asymBias * spinDrive * 1.15 * dt, -1.8 * dt, 1.8 * dt);
      nextY += clamp(-asymBias * spinDrive * 0.55 * dt, -1.1 * dt, 1.1 * dt);
    }
  }

  const pCap = unlimitedLimits ? 18.0 : 6.5;
  const rCap = unlimitedLimits ? 18.0 : 8.5;
  const yCap = unlimitedLimits ? 18.0 : 5.0;
  return {
    pitchRate: Number.isFinite(nextP) ? clamp(nextP, -pCap, pCap) : 0,
    rollRate: Number.isFinite(nextR) ? clamp(nextR, -rCap, rCap) : 0,
    yawRate: Number.isFinite(nextY) ? clamp(nextY, -yCap, yCap) : 0,
  };
}

export interface HypersonicStagnationHeatParams {
  mach: number;
  glowStartMach: number;
  densityRatio: number;
  isScramjetHypersonic: boolean;
  isOnGround: boolean;
  aoaDeg?: number;
}

/**
 * Physical convective stagnation heating model (Sutton-Graves inspired):
 * Peaks brightly during dense stratospheric/mesospheric reentry (20–55 km)
 * and tapers cleanly to 0 in hard near-vacuum above the Kármán line (> 85–100 km).
 */
export function computeHypersonicStagnationHeat(params: HypersonicStagnationHeatParams): number {
  const {
    mach,
    glowStartMach,
    densityRatio,
    isScramjetHypersonic,
    isOnGround,
    aoaDeg = 0,
  } = params;

  if (glowStartMach <= 0 || mach <= glowStartMach || isOnGround) {
    return 0;
  }

  const safeRho = Number.isFinite(densityRatio) ? Math.max(0, densityRatio) : 0;
  const machHeat = smoothstep01((mach - glowStartMach) / 2.0);
  const vacuumFade = smoothstep01((safeRho - 3e-6) / 5.5e-5);
  if (isScramjetHypersonic) {
    return Number((machHeat * vacuumFade).toFixed(3));
  }

  // Smooth vacuum cutoff above ~85-100 km (densityRatio < ~3e-6) with strong reentry peak in 20–55 km
  const densityHeatingScale = clamp(Math.pow(safeRho / 0.0022, 0.42), 0, 1.0) * vacuumFade;
  const windwardFlareBoost = 1.0 + 0.15 * smoothstep01((Math.abs(aoaDeg) - 8) / 14);
  return Number(clamp(machHeat * densityHeatingScale * windwardFlareBoost, 0, 1.0).toFixed(3));
}

export interface AeroThermalTargetParams {
  aircraftId: string;
  mach: number;
  tasMs: number;
  oatKelvin: number;
  densityRatio: number;
  aoaDeg?: number;
  isOnGround?: boolean;
}

export interface AeroThermalTargetResult {
  oatCelsius: number;
  stagnationTempCelsius: number;
  equilibriumSkinTempCelsius: number;
  ambientFloorCelsius: number;
  maxLimitCelsius: number;
  isHypersonic: boolean;
}

export function getAircraftThermalLimits(aircraftId: string): {
  recoveryFactor: number;
  ambientFloorC: number;
  maxLimitC: number;
  isHypersonic: boolean;
} {
  switch (aircraftId) {
    case 'x15':
      return { recoveryFactor: 0.94, ambientFloorC: 90, maxLimitC: 1200, isHypersonic: true };
    case 'darkstar':
      return { recoveryFactor: 0.94, ambientFloorC: 120, maxLimitC: 1480, isHypersonic: true };
    case 'a350':
      return { recoveryFactor: 0.90, ambientFloorC: 25, maxLimitC: 95, isHypersonic: false };
    case 'a10':
      return { recoveryFactor: 0.88, ambientFloorC: 25, maxLimitC: 110, isHypersonic: false };
    default:
      return { recoveryFactor: 0.93, ambientFloorC: 35, maxLimitC: 185, isHypersonic: false };
  }
}

/**
 * Computes physically grounded ISA ambient static temperature (OAT), compressible nose/inlet
 * stagnation temperature (TAT), and density-weighted radiative-convective skin equilibrium (°C).
 * - Fighters at Mach 2.0 in stratosphere (-56.5°C) yield ~105–128°C TAT.
 * - Subsonic high-altitude cruise yields ~-28°C to +15°C TAT.
 * - X-15 / Darkstar hypersonic flight reaches 1,000–1,450°C+ in 20–55 km dense air and cools toward OAT at subsonic speeds or near-vacuum.
 */
export function computeAeroThermalTarget(params: AeroThermalTargetParams): AeroThermalTargetResult {
  const safeOatK = Number.isFinite(params.oatKelvin) ? clamp(params.oatKelvin, 140, 350) : 288.15;
  const oatCelsius = safeOatK - 273.15;
  const safeMach = Number.isFinite(params.mach) ? Math.max(0, params.mach) : 0;
  const safeTas = Number.isFinite(params.tasMs) ? Math.max(0, params.tasMs) : 0;
  const safeRho = Number.isFinite(params.densityRatio) ? Math.max(0, params.densityRatio) : 0;
  const absAoa = Number.isFinite(params.aoaDeg) ? Math.abs(params.aoaDeg!) : 0;

  const spec = getAircraftThermalLimits(params.aircraftId);
  // Real-gas stagnation recovery T0 = T_oat * (1 + 0.2 * r * M^2)
  const idealStagK = safeOatK * (1 + 0.2 * spec.recoveryFactor * safeMach * safeMach);
  const idealStagC = idealStagK - 273.15;

  if (!spec.isHypersonic) {
    // Subtle kinetic friction & dynamic-pressure heating boost on supersonic fighters while staying realistic at Mach 2.0
    const windwardGain = 1 + 0.04 * smoothstep01((absAoa - 10) / 14);
    const stagC = oatCelsius + Math.max(0, idealStagC - oatCelsius) * windwardGain;
    const densitySkinBlend = 0.86 + 0.12 * smoothstep01((safeRho - 0.05) / 0.45);
    const eqSkinC = oatCelsius + (stagC - oatCelsius) * densitySkinBlend;
    return {
      oatCelsius: Number(oatCelsius.toFixed(1)),
      stagnationTempCelsius: Number(stagC.toFixed(1)),
      equilibriumSkinTempCelsius: Number(eqSkinC.toFixed(1)),
      ambientFloorCelsius: spec.ambientFloorC,
      maxLimitCelsius: spec.maxLimitC,
      isHypersonic: false,
    };
  }

  // Hypersonic convective-radiative equilibrium:
  // Dissociation + blackbody radiation (sigma * eps * T^4) keeps X-15 nose near 1,000-1,250°C at M5.5-6.7
  // and tapers smoothly back to OAT in calm subsonic flight or rarefied near-vacuum (> 85-100 km).
  const vacuumFade = smoothstep01((safeRho - 3e-6) / 5.5e-5);
  const convectiveFluxRatio = clamp(Math.pow(safeRho / 0.0018, 0.36), 0, 1.0) * vacuumFade;
  const realGasCooling =
    1 -
    0.29 * smoothstep01((safeMach - 2.2) / 4.5) -
    0.27 * smoothstep01((safeMach - 6.5) / 3.8);
  const windwardFlare = 1 + 0.11 * smoothstep01((absAoa - 8) / 14);
  const hyperExcess = Math.max(0, idealStagC - oatCelsius) * realGasCooling * windwardFlare;

  // Below Mach 1.6, hypersonic aircraft still experience normal compressible TAT recovery
  const subsonicExcess = Math.max(0, idealStagC - oatCelsius);
  const hyperBlend = smoothstep01((safeMach - 1.5) / 1.1);
  const effectiveDensityScale = 1 - hyperBlend + hyperBlend * convectiveFluxRatio;

  // Include mild speed-based convective term for high TAS even at cool stratopause
  const tasHeatingC = Math.pow(Math.max(0, safeTas - 500) / 1600, 1.45) * 260 * convectiveFluxRatio;
  const stagC =
    oatCelsius +
    (subsonicExcess * (1 - hyperBlend) + hyperExcess * hyperBlend) * effectiveDensityScale +
    tasHeatingC;
  const skinEqFactor = 0.92 - 0.06 * (1 - clamp(safeRho / 0.02, 0, 1));
  const eqSkinC = oatCelsius + (stagC - oatCelsius) * skinEqFactor;

  return {
    oatCelsius: Number(oatCelsius.toFixed(1)),
    stagnationTempCelsius: Number(stagC.toFixed(1)),
    equilibriumSkinTempCelsius: Number(eqSkinC.toFixed(1)),
    ambientFloorCelsius: spec.ambientFloorC,
    maxLimitCelsius: spec.maxLimitC,
    isHypersonic: true,
  };
}

export interface AeroThermalStepResult {
  oatCelsius: number;
  stagnationTempCelsius: number;
  skinTempCelsius: number;
  thermalLoadRatio: number;
  thermalWarn: boolean;
}

/**
 * Steps airframe skin temperature smoothly toward convective-radiative equilibrium
 * and computes normalized thermal structural load [0..1.25] + warning flag (> 85%).
 */
export function stepAeroThermalState(
  prevSkinTempC: number,
  params: AeroThermalTargetParams,
  dt: number
): AeroThermalStepResult {
  const target = computeAeroThermalTarget(params);
  const clampedDt = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.25);
  const safePrev = Number.isFinite(prevSkinTempC) ? prevSkinTempC : target.equilibriumSkinTempCelsius;
  const heating = target.equilibriumSkinTempCelsius >= safePrev;
  const densityRate = 0.28 + 0.92 * clamp(Math.pow(Math.max(0, params.densityRatio), 0.32), 0, 1);
  const tauSec = heating ? 2.4 / densityRate : 3.8 / (0.45 + densityRate * 0.65);
  const alpha = 1 - Math.exp(-clampedDt / Math.max(0.65, tauSec));
  const nextSkinTempC = safePrev + (target.equilibriumSkinTempCelsius - safePrev) * alpha;

  const spanC = Math.max(10, target.maxLimitCelsius - target.ambientFloorCelsius);
  const thermalLoadRatio = clamp((nextSkinTempC - target.ambientFloorCelsius) / spanC, 0, 1.25);
  return {
    oatCelsius: target.oatCelsius,
    stagnationTempCelsius: target.stagnationTempCelsius,
    skinTempCelsius: Number(nextSkinTempC.toFixed(1)),
    thermalLoadRatio: Number(thermalLoadRatio.toFixed(3)),
    thermalWarn: thermalLoadRatio >= 0.85,
  };
}

/**
 * Integrates wheel brake disc thermal state [0..1]:
 * heats under kinetic braking on dry/paved ground and cools via forced airflow.
 */
export function computeBrakeThermalStep(
  prevTempRatio: number,
  wheelBrakes: boolean,
  isOnGround: boolean,
  isOnWater: boolean,
  groundSpeedMs: number,
  dt: number
): number {
  const safePrev = Number.isFinite(prevTempRatio) ? clamp(prevTempRatio, 0, 1) : 0;
  const clampedDt = clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.25);
  const speed = Number.isFinite(groundSpeedMs) ? Math.max(0, groundSpeedMs) : 0;

  if (wheelBrakes && isOnGround && !isOnWater && speed > 3.0) {
    const heatRate = 0.06 + 0.36 * clamp(speed / 72, 0, 1.6);
    return Number(clamp(safePrev + heatRate * clampedDt, 0, 1).toFixed(4));
  }

  const coolRate = 0.045 + 0.0042 * clamp(speed, 0, 150);
  return Number(clamp(safePrev - coolRate * clampedDt, 0, 1).toFixed(4));
}

// ============================================================================
// Component-Based Multi-Angle Aerodynamics (Zero-GC per-substep evaluation)
// ============================================================================

export type AeroComponentKind =
  | 'fuselage'
  | 'wing_left'
  | 'wing_right'
  | 'aileron_left'
  | 'aileron_right'
  | 'flaps_slats'
  | 'horiz_stab'
  | 'vert_stab'
  | 'speedbrake'
  | 'landing_gear';

export interface AeroComponentSpec {
  id: AeroComponentKind;
  areaM2: number;
  armX: number; // +X right wing (m)
  armY: number; // +Y up (m)
  armZ: number; // +Z aft (m)
  frontalAreaM2?: number;
  broadsideAreaM2?: number;
  planformAreaM2?: number;
  dihedralDeg?: number;
  sweepDeg?: number;
  cd0Share: number;
}

export interface AircraftAeroComponentLayout {
  aircraftId: string;
  fuselageFrontalM2: number;
  fuselageBroadsideM2: number;
  fuselagePlanformM2: number;
  fuselageCdBase: number;
  wingSpanArmM: number; // Lateral moment arm to wing MAC (+X / -X)
  wingAreaEachM2: number;
  wingDihedralRad: number;
  wingBaseSweepDeg: number;
  aileronAreaEachM2: number;
  aileronArmX: number;
  flapsAreaM2: number;
  horizStabAreaM2: number;
  horizStabArmZ: number;
  vertStabAreaM2: number;
  vertStabArmY: number;
  vertStabArmZ: number;
  speedbrakeAreaM2: number;
  speedbrakeMachWaveMult: number;
  gearStrutWheelAreaM2: number;
  gearDoorAreaM2: number;
  components: readonly AeroComponentSpec[];
}

const COMPONENT_LAYOUTS: Record<string, AircraftAeroComponentLayout> = {
  f16: {
    aircraftId: 'f16',
    fuselageFrontalM2: 2.35,
    fuselageBroadsideM2: 14.5,
    fuselagePlanformM2: 16.2,
    fuselageCdBase: 0.0068,
    wingSpanArmM: 2.38,
    wingAreaEachM2: 13.94,
    wingDihedralRad: 0 * DEG_TO_RAD,
    wingBaseSweepDeg: 40,
    aileronAreaEachM2: 1.65,
    aileronArmX: 3.15,
    flapsAreaM2: 3.8,
    horizStabAreaM2: 5.9,
    horizStabArmZ: 5.6,
    vertStabAreaM2: 5.1,
    vertStabArmY: 1.65,
    vertStabArmZ: 5.8,
    speedbrakeAreaM2: 1.35,
    speedbrakeMachWaveMult: 1.25,
    gearStrutWheelAreaM2: 0.92,
    gearDoorAreaM2: 0.42,
    components: [
      { id: 'fuselage', areaM2: 2.35, armX: 0, armY: 0, armZ: 0.15, frontalAreaM2: 2.35, broadsideAreaM2: 14.5, planformAreaM2: 16.2, cd0Share: 0.0068 },
      { id: 'wing_left', areaM2: 13.94, armX: -2.38, armY: -0.04, armZ: 0.95, dihedralDeg: 0, sweepDeg: 40, cd0Share: 0.0038 },
      { id: 'wing_right', areaM2: 13.94, armX: 2.38, armY: -0.04, armZ: 0.95, dihedralDeg: 0, sweepDeg: 40, cd0Share: 0.0038 },
      { id: 'aileron_left', areaM2: 1.65, armX: -3.15, armY: -0.05, armZ: 2.45, cd0Share: 0.0004 },
      { id: 'aileron_right', areaM2: 1.65, armX: 3.15, armY: -0.05, armZ: 2.45, cd0Share: 0.0004 },
      { id: 'flaps_slats', areaM2: 3.8, armX: 0, armY: -0.04, armZ: 1.85, cd0Share: 0.0005 },
      { id: 'horiz_stab', areaM2: 5.9, armX: 0, armY: 0.08, armZ: 5.6, cd0Share: 0.0012 },
      { id: 'vert_stab', areaM2: 5.1, armX: 0, armY: 1.65, armZ: 5.8, cd0Share: 0.0011 },
      { id: 'speedbrake', areaM2: 1.35, armX: 0, armY: 0.25, armZ: 6.2, cd0Share: 0 },
      { id: 'landing_gear', areaM2: 1.34, armX: 0, armY: -1.05, armZ: -0.25, cd0Share: 0 },
    ],
  },
  f22: {
    aircraftId: 'f22',
    fuselageFrontalM2: 4.1,
    fuselageBroadsideM2: 20.5,
    fuselagePlanformM2: 28.4,
    fuselageCdBase: 0.0059,
    wingSpanArmM: 3.25,
    wingAreaEachM2: 39.02,
    wingDihedralRad: -0.5 * DEG_TO_RAD,
    wingBaseSweepDeg: 42,
    aileronAreaEachM2: 3.1,
    aileronArmX: 4.5,
    flapsAreaM2: 8.6,
    horizStabAreaM2: 12.4,
    horizStabArmZ: 7.4,
    vertStabAreaM2: 10.6,
    vertStabArmY: 1.75,
    vertStabArmZ: 7.2,
    speedbrakeAreaM2: 2.8,
    speedbrakeMachWaveMult: 1.22,
    gearStrutWheelAreaM2: 1.48,
    gearDoorAreaM2: 0.72,
    components: [
      { id: 'fuselage', areaM2: 4.1, armX: 0, armY: 0, armZ: 0.2, frontalAreaM2: 4.1, broadsideAreaM2: 20.5, planformAreaM2: 28.4, cd0Share: 0.0059 },
      { id: 'wing_left', areaM2: 39.02, armX: -3.25, armY: -0.02, armZ: 1.15, dihedralDeg: -0.5, sweepDeg: 42, cd0Share: 0.0034 },
      { id: 'wing_right', areaM2: 39.02, armX: 3.25, armY: -0.02, armZ: 1.15, dihedralDeg: -0.5, sweepDeg: 42, cd0Share: 0.0034 },
      { id: 'aileron_left', areaM2: 3.1, armX: -4.5, armY: -0.04, armZ: 3.1, cd0Share: 0.0004 },
      { id: 'aileron_right', areaM2: 3.1, armX: 4.5, armY: -0.04, armZ: 3.1, cd0Share: 0.0004 },
      { id: 'flaps_slats', areaM2: 8.6, armX: 0, armY: -0.02, armZ: 2.2, cd0Share: 0.0006 },
      { id: 'horiz_stab', areaM2: 12.4, armX: 0, armY: 0.05, armZ: 7.4, cd0Share: 0.0012 },
      { id: 'vert_stab', areaM2: 10.6, armX: 0, armY: 1.75, armZ: 7.2, cd0Share: 0.0012 },
      { id: 'speedbrake', areaM2: 2.8, armX: 0, armY: 0.3, armZ: 4.8, cd0Share: 0 },
      { id: 'landing_gear', areaM2: 2.2, armX: 0, armY: -1.05, armZ: -0.35, cd0Share: 0 },
    ],
  },
  su57: {
    aircraftId: 'su57',
    fuselageFrontalM2: 4.0,
    fuselageBroadsideM2: 19.2,
    fuselagePlanformM2: 31.0,
    fuselageCdBase: 0.0061,
    wingSpanArmM: 3.35,
    wingAreaEachM2: 39.4,
    wingDihedralRad: 0.5 * DEG_TO_RAD,
    wingBaseSweepDeg: 43,
    aileronAreaEachM2: 3.2,
    aileronArmX: 4.65,
    flapsAreaM2: 9.1,
    horizStabAreaM2: 11.8,
    horizStabArmZ: 7.5,
    vertStabAreaM2: 9.8,
    vertStabArmY: 1.55,
    vertStabArmZ: 7.1,
    speedbrakeAreaM2: 2.75,
    speedbrakeMachWaveMult: 1.24,
    gearStrutWheelAreaM2: 1.52,
    gearDoorAreaM2: 0.74,
    components: [
      { id: 'fuselage', areaM2: 4.0, armX: 0, armY: 0, armZ: 0.15, frontalAreaM2: 4.0, broadsideAreaM2: 19.2, planformAreaM2: 31.0, cd0Share: 0.0061 },
      { id: 'wing_left', areaM2: 39.4, armX: -3.35, armY: 0.0, armZ: 1.05, dihedralDeg: 0.5, sweepDeg: 43, cd0Share: 0.0036 },
      { id: 'wing_right', areaM2: 39.4, armX: 3.35, armY: 0.0, armZ: 1.05, dihedralDeg: 0.5, sweepDeg: 43, cd0Share: 0.0036 },
      { id: 'aileron_left', areaM2: 3.2, armX: -4.65, armY: -0.02, armZ: 3.05, cd0Share: 0.0004 },
      { id: 'aileron_right', areaM2: 3.2, armX: 4.65, armY: -0.02, armZ: 3.05, cd0Share: 0.0004 },
      { id: 'flaps_slats', areaM2: 9.1, armX: 0, armY: 0.0, armZ: 2.1, cd0Share: 0.0006 },
      { id: 'horiz_stab', areaM2: 11.8, armX: 0, armY: 0.02, armZ: 7.5, cd0Share: 0.0012 },
      { id: 'vert_stab', areaM2: 9.8, armX: 0, armY: 1.55, armZ: 7.1, cd0Share: 0.0011 },
      { id: 'speedbrake', areaM2: 2.75, armX: 0, armY: 0.28, armZ: 4.5, cd0Share: 0 },
      { id: 'landing_gear', areaM2: 2.26, armX: 0, armY: -1.1, armZ: -0.3, cd0Share: 0 },
    ],
  },
  a10: {
    aircraftId: 'a10',
    fuselageFrontalM2: 3.9,
    fuselageBroadsideM2: 22.8,
    fuselagePlanformM2: 19.6,
    fuselageCdBase: 0.0115,
    wingSpanArmM: 4.25,
    wingAreaEachM2: 23.5,
    wingDihedralRad: 6.5 * DEG_TO_RAD,
    wingBaseSweepDeg: 4,
    aileronAreaEachM2: 2.55,
    aileronArmX: 6.2,
    flapsAreaM2: 7.4,
    horizStabAreaM2: 9.8,
    horizStabArmZ: 6.8,
    vertStabAreaM2: 8.6,
    vertStabArmY: 1.35,
    vertStabArmZ: 6.9,
    speedbrakeAreaM2: 3.4,
    speedbrakeMachWaveMult: 1.05,
    gearStrutWheelAreaM2: 1.44,
    gearDoorAreaM2: 0.56,
    components: [
      { id: 'fuselage', areaM2: 3.9, armX: 0, armY: 0, armZ: 0.0, frontalAreaM2: 3.9, broadsideAreaM2: 22.8, planformAreaM2: 19.6, cd0Share: 0.0115 },
      { id: 'wing_left', areaM2: 23.5, armX: -4.25, armY: -0.25, armZ: -0.3, dihedralDeg: 6.5, sweepDeg: 4, cd0Share: 0.0056 },
      { id: 'wing_right', areaM2: 23.5, armX: 4.25, armY: -0.25, armZ: -0.3, dihedralDeg: 6.5, sweepDeg: 4, cd0Share: 0.0056 },
      { id: 'aileron_left', areaM2: 2.55, armX: -6.2, armY: -0.18, armZ: 0.65, cd0Share: 0.0006 },
      { id: 'aileron_right', areaM2: 2.55, armX: 6.2, armY: -0.18, armZ: 0.65, cd0Share: 0.0006 },
      { id: 'flaps_slats', areaM2: 7.4, armX: 0, armY: -0.24, armZ: 0.7, cd0Share: 0.0011 },
      { id: 'horiz_stab', areaM2: 9.8, armX: 0, armY: 0.45, armZ: 6.8, cd0Share: 0.0021 },
      { id: 'vert_stab', areaM2: 8.6, armX: 0, armY: 1.35, armZ: 6.9, cd0Share: 0.0019 },
      { id: 'speedbrake', areaM2: 3.4, armX: 0, armY: -0.2, armZ: 0.85, cd0Share: 0 },
      { id: 'landing_gear', areaM2: 2.0, armX: 0, armY: -1.1, armZ: -1.2, cd0Share: 0 },
    ],
  },
  darkstar: {
    aircraftId: 'darkstar',
    fuselageFrontalM2: 3.3,
    fuselageBroadsideM2: 21.4,
    fuselagePlanformM2: 44.5,
    fuselageCdBase: 0.0046,
    wingSpanArmM: 3.45,
    wingAreaEachM2: 49.25,
    wingDihedralRad: 0 * DEG_TO_RAD,
    wingBaseSweepDeg: 62,
    aileronAreaEachM2: 2.8,
    aileronArmX: 4.4,
    flapsAreaM2: 6.4,
    horizStabAreaM2: 10.2,
    horizStabArmZ: 8.6,
    vertStabAreaM2: 7.6,
    vertStabArmY: 1.45,
    vertStabArmZ: 9.5,
    speedbrakeAreaM2: 2.4,
    speedbrakeMachWaveMult: 1.42,
    gearStrutWheelAreaM2: 1.42,
    gearDoorAreaM2: 0.68,
    components: [
      { id: 'fuselage', areaM2: 3.3, armX: 0, armY: 0, armZ: 0.4, frontalAreaM2: 3.3, broadsideAreaM2: 21.4, planformAreaM2: 44.5, cd0Share: 0.0046 },
      { id: 'wing_left', areaM2: 49.25, armX: -3.45, armY: -0.08, armZ: 3.4, dihedralDeg: 0, sweepDeg: 62, cd0Share: 0.0024 },
      { id: 'wing_right', areaM2: 49.25, armX: 3.45, armY: -0.08, armZ: 3.4, dihedralDeg: 0, sweepDeg: 62, cd0Share: 0.0024 },
      { id: 'aileron_left', areaM2: 2.8, armX: -4.4, armY: -0.08, armZ: 7.6, cd0Share: 0.0003 },
      { id: 'aileron_right', areaM2: 2.8, armX: 4.4, armY: -0.08, armZ: 7.6, cd0Share: 0.0003 },
      { id: 'flaps_slats', areaM2: 6.4, armX: 0, armY: -0.08, armZ: 6.8, cd0Share: 0.0004 },
      { id: 'horiz_stab', areaM2: 10.2, armX: 0, armY: -0.06, armZ: 8.6, cd0Share: 0.0009 },
      { id: 'vert_stab', areaM2: 7.6, armX: 0, armY: 1.45, armZ: 9.5, cd0Share: 0.0007 },
      { id: 'speedbrake', areaM2: 2.4, armX: 0, armY: 0.12, armZ: 8.2, cd0Share: 0 },
      { id: 'landing_gear', areaM2: 2.1, armX: 0, armY: -1.1, armZ: -0.4, cd0Share: 0 },
    ],
  },
  f14: {
    aircraftId: 'f14',
    fuselageFrontalM2: 3.9,
    fuselageBroadsideM2: 21.8,
    fuselagePlanformM2: 27.6,
    fuselageCdBase: 0.0074,
    wingSpanArmM: 4.65, // Unswept 20 deg MAC lateral arm; swept 68 deg contracts dynamically
    wingAreaEachM2: 27.25,
    wingDihedralRad: -0.8 * DEG_TO_RAD,
    wingBaseSweepDeg: 20,
    aileronAreaEachM2: 2.25,
    aileronArmX: 4.1,
    flapsAreaM2: 6.8,
    horizStabAreaM2: 12.6,
    horizStabArmZ: 6.9,
    vertStabAreaM2: 9.4,
    vertStabArmY: 1.58,
    vertStabArmZ: 7.0,
    speedbrakeAreaM2: 2.45,
    speedbrakeMachWaveMult: 1.28,
    gearStrutWheelAreaM2: 1.56,
    gearDoorAreaM2: 0.72,
    components: [
      { id: 'fuselage', areaM2: 3.9, armX: 0, armY: 0, armZ: 0.25, frontalAreaM2: 3.9, broadsideAreaM2: 21.8, planformAreaM2: 27.6, cd0Share: 0.0074 },
      { id: 'wing_left', areaM2: 27.25, armX: -4.65, armY: 0.08, armZ: 0.75, dihedralDeg: -0.8, sweepDeg: 20, cd0Share: 0.004 },
      { id: 'wing_right', areaM2: 27.25, armX: 4.65, armY: 0.08, armZ: 0.75, dihedralDeg: -0.8, sweepDeg: 20, cd0Share: 0.004 },
      { id: 'aileron_left', areaM2: 2.25, armX: -4.1, armY: 0.08, armZ: 1.9, cd0Share: 0.0004 },
      { id: 'aileron_right', areaM2: 2.25, armX: 4.1, armY: 0.08, armZ: 1.9, cd0Share: 0.0004 },
      { id: 'flaps_slats', areaM2: 6.8, armX: 0, armY: 0.06, armZ: 1.6, cd0Share: 0.0007 },
      { id: 'horiz_stab', areaM2: 12.6, armX: 0, armY: -0.04, armZ: 6.9, cd0Share: 0.0014 },
      { id: 'vert_stab', areaM2: 9.4, armX: 0, armY: 1.58, armZ: 7.0, cd0Share: 0.0012 },
      { id: 'speedbrake', areaM2: 2.45, armX: 0, armY: 0.24, armZ: 6.8, cd0Share: 0 },
      { id: 'landing_gear', areaM2: 2.28, armX: 0, armY: -1.12, armZ: -0.45, cd0Share: 0 },
    ],
  },
  a350: {
    aircraftId: 'a350',
    fuselageFrontalM2: 28.4,
    fuselageBroadsideM2: 335.0,
    fuselagePlanformM2: 342.0,
    fuselageCdBase: 0.0064,
    wingSpanArmM: 14.8,
    wingAreaEachM2: 221.5,
    wingDihedralRad: 5.8 * DEG_TO_RAD,
    wingBaseSweepDeg: 31.9,
    aileronAreaEachM2: 12.6,
    aileronArmX: 22.8,
    flapsAreaM2: 68.0,
    horizStabAreaM2: 74.0,
    horizStabArmZ: 28.5,
    vertStabAreaM2: 52.0,
    vertStabArmY: 5.8,
    vertStabArmZ: 27.6,
    speedbrakeAreaM2: 34.0,
    speedbrakeMachWaveMult: 1.18,
    gearStrutWheelAreaM2: 14.5,
    gearDoorAreaM2: 5.8,
    components: [
      { id: 'fuselage', areaM2: 28.4, armX: 0, armY: 0, armZ: 0.0, frontalAreaM2: 28.4, broadsideAreaM2: 335.0, planformAreaM2: 342.0, cd0Share: 0.0064 },
      { id: 'wing_left', areaM2: 221.5, armX: -14.8, armY: -0.5, armZ: 1.8, dihedralDeg: 5.8, sweepDeg: 31.9, cd0Share: 0.0036 },
      { id: 'wing_right', areaM2: 221.5, armX: 14.8, armY: -0.5, armZ: 1.8, dihedralDeg: 5.8, sweepDeg: 31.9, cd0Share: 0.0036 },
      { id: 'aileron_left', areaM2: 12.6, armX: -22.8, armY: 0.2, armZ: 7.4, cd0Share: 0.0003 },
      { id: 'aileron_right', areaM2: 12.6, armX: 22.8, armY: 0.2, armZ: 7.4, cd0Share: 0.0003 },
      { id: 'flaps_slats', areaM2: 68.0, armX: 0, armY: -0.45, armZ: 3.4, cd0Share: 0.0006 },
      { id: 'horiz_stab', areaM2: 74.0, armX: 0, armY: 0.45, armZ: 28.5, cd0Share: 0.0011 },
      { id: 'vert_stab', areaM2: 52.0, armX: 0, armY: 5.8, armZ: 27.6, cd0Share: 0.0009 },
      { id: 'speedbrake', areaM2: 34.0, armX: 0, armY: 0.1, armZ: 2.9, cd0Share: 0 },
      { id: 'landing_gear', areaM2: 20.3, armX: 0, armY: -2.9, armZ: 0.4, cd0Share: 0 },
    ],
  },
  x15: {
    aircraftId: 'x15',
    fuselageFrontalM2: 1.75,
    fuselageBroadsideM2: 17.8,
    fuselagePlanformM2: 16.4,
    fuselageCdBase: 0.0056,
    wingSpanArmM: 1.72,
    wingAreaEachM2: 9.3,
    wingDihedralRad: 0,
    wingBaseSweepDeg: 25,
    aileronAreaEachM2: 0.85,
    aileronArmX: 2.15,
    flapsAreaM2: 2.1,
    horizStabAreaM2: 4.8,
    horizStabArmZ: 6.45,
    vertStabAreaM2: 5.6, // Massive wedge dorsal + ventral fins
    vertStabArmY: 1.15,
    vertStabArmZ: 6.3,
    speedbrakeAreaM2: 1.85,
    speedbrakeMachWaveMult: 1.55,
    gearStrutWheelAreaM2: 0.72,
    gearDoorAreaM2: 0.26,
    components: [
      { id: 'fuselage', areaM2: 1.75, armX: 0, armY: 0, armZ: 0.1, frontalAreaM2: 1.75, broadsideAreaM2: 17.8, planformAreaM2: 16.4, cd0Share: 0.0056 },
      { id: 'wing_left', areaM2: 9.3, armX: -1.72, armY: 0.0, armZ: 2.2, dihedralDeg: 0, sweepDeg: 25, cd0Share: 0.0028 },
      { id: 'wing_right', areaM2: 9.3, armX: 1.72, armY: 0.0, armZ: 2.2, dihedralDeg: 0, sweepDeg: 25, cd0Share: 0.0028 },
      { id: 'aileron_left', areaM2: 0.85, armX: -2.15, armY: 0.0, armZ: 6.45, cd0Share: 0.0003 },
      { id: 'aileron_right', areaM2: 0.85, armX: 2.15, armY: 0.0, armZ: 6.45, cd0Share: 0.0003 },
      { id: 'flaps_slats', areaM2: 2.1, armX: 0, armY: 0.0, armZ: 2.9, cd0Share: 0.0004 },
      { id: 'horiz_stab', areaM2: 4.8, armX: 0, armY: -0.05, armZ: 6.45, cd0Share: 0.0011 },
      { id: 'vert_stab', areaM2: 5.6, armX: 0, armY: 1.15, armZ: 6.3, cd0Share: 0.0012 },
      { id: 'speedbrake', areaM2: 1.85, armX: 0, armY: 0.0, armZ: 6.8, cd0Share: 0 },
      { id: 'landing_gear', areaM2: 0.98, armX: 0, armY: -0.9, armZ: 0.2, cd0Share: 0 },
    ],
  },
};

export function getAircraftAeroComponents(aircraftId: string): AircraftAeroComponentLayout {
  if (COMPONENT_LAYOUTS[aircraftId]) {
    return COMPONENT_LAYOUTS[aircraftId];
  }
  const polar = getAircraftAeroPolar(aircraftId);
  const scale = Math.sqrt(Math.max(0.25, polar.wingAreaM2 / 27.87));
  return {
    ...COMPONENT_LAYOUTS.f16,
    aircraftId,
    wingAreaEachM2: polar.wingAreaM2 * 0.5,
    wingSpanArmM: 2.38 * scale,
  };
}

/**
 * F-14D Tomcat CADC (Central Air Data Computer) sweep schedule:
 * 0.0 = unswept 20 deg (flaps/subsonic < M 0.55), 1.0 = full aft 68 deg supersonic sweep.
 */
export function computeF14SweepFraction(
  mach: number,
  flapsLevel: number = 0,
  spoilersDeployed: boolean = false
): number {
  const machSweep = smoothstep01((mach - 0.55) / 0.65);
  if (flapsLevel > 0) {
    return Math.min(machSweep, Math.max(0, 0.12 - flapsLevel * 0.04));
  }
  return spoilersDeployed ? machSweep * 0.88 : machSweep;
}

export interface ComponentAeroEvalInput {
  aircraftId: string;
  polar: AircraftAeroPolar;
  densityKgM3: number;
  airFwdMs: number;
  airUpMs: number;
  airRightMs: number;
  airSpeedMs: number;
  omegaPitchRadS: number; // +X right-wing axis (nose up > 0)
  omegaRollRadS: number; // +Z aft axis (roll left > 0, roll right < 0)
  omegaYawRadS: number; // +Y up axis (nose left > 0)
  pitchCmd: number; // -1..+1 elevator/stabilator command
  rollCmd: number; // -1..+1 aileron command
  yawCmd: number; // -1..+1 rudder command
  flapsLevel: number; // 0..3
  spoilersDeployed: boolean;
  gearDeployProgress: number; // 0..1
  mach: number;
  criticalAoaDeg: number;
  aeroUpgradeMult: number;
  groundEffectRatio: number;
  hasTvc2D?: boolean;
  wasStalled?: boolean;
}

export interface ComponentAeroResult {
  // Wing left vs right local flow & differential aero
  wingLeftLocalAoaDeg: number;
  wingRightLocalAoaDeg: number;
  wingLeftCl: number;
  wingRightCl: number;
  wingLeftCd: number;
  wingRightCd: number;
  wingDifferentialLiftNorm: number; // Positive when left wing lifts more than right (rolls right < 0)
  // Component drag breakdown (referenced to main wing area S)
  cdFuselageCrossflow: number;
  cdWingDifferential: number;
  cdControlDeflection: number; // Elevator + Aileron + Rudder profile/induced drag
  cdSpeedbrakeDynamic: number;
  cdGearDynamic: number;
  totalComponentDeltaCd: number; // Incremental multi-angle drag from crossflow, deflections, asymmetric stall
  // Component angular damping & coupling accelerations (rad/s^2)
  rollDampingAccelRadS2: number; // Opposes omegaRoll (Cl_p) + yaw-roll coupling (Cl_r)
  pitchDampingAccelRadS2: number; // Tail local airflow pitch damping (Cm_q)
  yawDampingAccelRadS2: number; // Fin local airflow yaw damping (Cn_r) + adverse yaw
  sideForceAccelMs2: number; // Fuselage + fin crossflow lateral force
  // Dynamic F-14 sweep state
  sweepFraction: number;
  effectiveSweepDeg: number;
  effectiveWingSpanArmM: number;
  effectiveAspectRatio: number;
}

export function createComponentAeroScratch(): ComponentAeroResult {
  return {
    wingLeftLocalAoaDeg: 0,
    wingRightLocalAoaDeg: 0,
    wingLeftCl: 0,
    wingRightCl: 0,
    wingLeftCd: 0,
    wingRightCd: 0,
    wingDifferentialLiftNorm: 0,
    cdFuselageCrossflow: 0,
    cdWingDifferential: 0,
    cdControlDeflection: 0,
    cdSpeedbrakeDynamic: 0,
    cdGearDynamic: 0,
    totalComponentDeltaCd: 0,
    rollDampingAccelRadS2: 0,
    pitchDampingAccelRadS2: 0,
    yawDampingAccelRadS2: 0,
    sideForceAccelMs2: 0,
    sweepFraction: 0,
    effectiveSweepDeg: 0,
    effectiveWingSpanArmM: 0,
    effectiveAspectRatio: 0,
  };
}

const _defaultCompAeroOut = createComponentAeroScratch();

function evalLocalAirflowScalar(
  airFwdMs: number,
  airUpMs: number,
  airRightMs: number,
  omegaPitch: number,
  omegaRoll: number,
  omegaYaw: number,
  armX: number,
  armY: number,
  armZ: number
): { fwd: number; up: number; right: number; speedSq: number } {
  // v_rot = Omega x r in body coordinates (+X right, +Y up, +Z aft, _vForward = -Z)
  const vRotRight = omegaYaw * armZ - omegaRoll * armY;
  const vRotUp = omegaRoll * armX - omegaPitch * armZ;
  const vRotFwd = omegaYaw * armX - omegaPitch * armY;

  const fwd = airFwdMs + vRotFwd;
  const up = airUpMs + vRotUp;
  const right = airRightMs + vRotRight;
  return {
    fwd,
    up,
    right,
    speedSq: fwd * fwd + up * up + right * right,
  };
}

/**
 * Evaluates per-component multi-angle aerodynamic lift, crossflow drag, deflection drag,
 * F-14 dynamic sweep geometry, and rigid-body damping torques from local airflow vectors
 * V_local = V_air + Omega x r_i (strictly Zero-GC when `out` scratch object is supplied).
 */
export function evaluateComponentAerodynamics(
  input: ComponentAeroEvalInput,
  out: ComponentAeroResult = _defaultCompAeroOut
): ComponentAeroResult {
  const {
    aircraftId,
    polar,
    densityKgM3,
    airFwdMs,
    airUpMs,
    airRightMs,
    airSpeedMs,
    omegaPitchRadS,
    omegaRollRadS,
    omegaYawRadS,
    pitchCmd,
    rollCmd,
    yawCmd,
    flapsLevel,
    spoilersDeployed,
    gearDeployProgress,
    mach,
    criticalAoaDeg,
    aeroUpgradeMult,
    groundEffectRatio,
    hasTvc2D = false,
    wasStalled = false,
  } = input;

  const layout = getAircraftAeroComponents(aircraftId);
  const safeRho = Number.isFinite(densityKgM3) ? Math.max(1e-7, densityKgM3) : ISA_SEA_LEVEL_DENSITY;
  const safeSpeed = Number.isFinite(airSpeedMs) ? Math.max(0, airSpeedMs) : 0;
  const qCg = 0.5 * safeRho * safeSpeed * safeSpeed;

  // Dynamic sweep coupling for F-14D (20 deg -> 68 deg): adjusts lateral wing arm, chord efficiency & AR
  const sweepFraction =
    aircraftId === 'f14'
      ? computeF14SweepFraction(mach, flapsLevel, spoilersDeployed)
      : 0;
  const effectiveSweepDeg =
    aircraftId === 'f14'
      ? layout.wingBaseSweepDeg + sweepFraction * 48.0
      : layout.wingBaseSweepDeg;
  const effectiveWingSpanArmM =
    aircraftId === 'f14'
      ? layout.wingSpanArmM * (1.0 - 0.34 * sweepFraction)
      : layout.wingSpanArmM;
  const effectiveAspectRatio = computeEffectiveAspectRatio(polar, mach);

  out.sweepFraction = sweepFraction;
  out.effectiveSweepDeg = effectiveSweepDeg;
  out.effectiveWingSpanArmM = effectiveWingSpanArmM;
  out.effectiveAspectRatio = effectiveAspectRatio;

  if (safeSpeed < 4.0) {
    out.wingLeftLocalAoaDeg = 0;
    out.wingRightLocalAoaDeg = 0;
    out.wingLeftCl = 0;
    out.wingRightCl = 0;
    out.wingLeftCd = 0;
    out.wingRightCd = 0;
    out.wingDifferentialLiftNorm = 0;
    out.cdFuselageCrossflow = 0;
    out.cdWingDifferential = 0;
    out.cdControlDeflection = 0;
    out.cdSpeedbrakeDynamic = 0;
    out.cdGearDynamic = 0;
    out.totalComponentDeltaCd = 0;
    out.rollDampingAccelRadS2 = 0;
    out.pitchDampingAccelRadS2 = 0;
    out.yawDampingAccelRadS2 = 0;
    out.sideForceAccelMs2 = 0;
    return out;
  }

  const invQRefWing = qCg > 1 ? 1.0 / (qCg * polar.wingAreaM2) : 0;
  const sweepFactor = Math.cos(clamp(effectiveSweepDeg, 0, 72) * DEG_TO_RAD);

  // --------------------------------------------------------------------------
  // 1. Fuselage Component: dynamic projected area along (alpha, beta) crossflow
  // --------------------------------------------------------------------------
  const cgAlphaRad = Math.atan2(-airUpMs, Math.max(1.0, airFwdMs));
  const cgBetaRad = Math.atan2(airRightMs, Math.max(1.0, Math.hypot(airFwdMs, airUpMs)));
  const sinA = Math.sin(cgAlphaRad);
  const sinB = Math.sin(cgBetaRad);
  // Broadside side-flow + top/bottom planform crossflow scaled by component areas normalized to wingArea
  const fuseVerticalCrossArea = layout.fuselagePlanformM2 * sinA * sinA;
  const fuseSideCrossArea = layout.fuselageBroadsideM2 * sinB * sinB;
  const cdFuselageCrossflow =
    ((0.92 * fuseVerticalCrossArea + 1.08 * fuseSideCrossArea) / Math.max(1, polar.wingAreaM2)) * 0.42;

  // --------------------------------------------------------------------------
  // 2. Left & Right Main Wings at r_L = (-spanArm, y, z) and r_R = (+spanArm, y, z)
  // --------------------------------------------------------------------------
  const leftFlow = evalLocalAirflowScalar(
    airFwdMs,
    airUpMs,
    airRightMs,
    omegaPitchRadS,
    omegaRollRadS,
    omegaYawRadS,
    -effectiveWingSpanArmM,
    0,
    layout.components[1].armZ
  );
  const rightFlow = evalLocalAirflowScalar(
    airFwdMs,
    airUpMs,
    airRightMs,
    omegaPitchRadS,
    omegaRollRadS,
    omegaYawRadS,
    effectiveWingSpanArmM,
    0,
    layout.components[2].armZ
  );

  const leftAoaRad = clamp(Math.atan2(-leftFlow.up, Math.max(1.0, leftFlow.fwd)), -1.1, 1.1);
  const rightAoaRad = clamp(Math.atan2(-rightFlow.up, Math.max(1.0, rightFlow.fwd)), -1.1, 1.1);
  const leftAoaDeg = leftAoaRad * RAD_TO_DEG;
  const rightAoaDeg = rightAoaRad * RAD_TO_DEG;

  // Differential roll deflection shifts local wing camber slightly (+aileron on right increases right camber)
  const clampedRollCmd = clamp(rollCmd, -1, 1);
  const aileronDeltaRad = clampedRollCmd * 0.34;
  // Rolling right (rollCmd > 0): right aileron UP (-camber), left aileron DOWN (+camber)
  const leftWingEffAoaRad = leftAoaRad + aileronDeltaRad * 0.22;
  const rightWingEffAoaRad = rightAoaRad - aileronDeltaRad * 0.22;

  const sweepClSlopeMult = aircraftId === 'f14' ? 0.85 + 0.22 * sweepFactor : 1.0;
  const leftLiftCurve = computeAeroLiftCurve({
    polar,
    aoaRad: leftWingEffAoaRad,
    aoaDeg: leftWingEffAoaRad * RAD_TO_DEG,
    mach,
    flapsLevel,
    criticalAoaDeg,
    aeroUpgradeMult,
    hasTvc2D,
    wasStalled,
  });
  const rightLiftCurve = computeAeroLiftCurve({
    polar,
    aoaRad: rightWingEffAoaRad,
    aoaDeg: rightWingEffAoaRad * RAD_TO_DEG,
    mach,
    flapsLevel,
    criticalAoaDeg,
    aeroUpgradeMult,
    hasTvc2D,
    wasStalled,
  });

  const qLeft = 0.5 * safeRho * leftFlow.speedSq;
  const qRight = 0.5 * safeRho * rightFlow.speedSq;
  const wingAreaHalf = polar.wingAreaM2 * 0.5;
  const liftLeftN = qLeft * wingAreaHalf * leftLiftCurve.cl * sweepClSlopeMult;
  const liftRightN = qRight * wingAreaHalf * rightLiftCurve.cl * sweepClSlopeMult;

  const kWing = 1.0 / (Math.PI * effectiveAspectRatio * polar.oswaldEfficiency);
  const geMult = 1.0 - clamp(groundEffectRatio, 0, 1) * 0.38;
  const wingLeftCd = polar.cd0CleanFloor * 0.32 + leftLiftCurve.cl * leftLiftCurve.cl * kWing * geMult * (1 + leftLiftCurve.stallDepth * 1.8);
  const wingRightCd = polar.cd0CleanFloor * 0.32 + rightLiftCurve.cl * rightLiftCurve.cl * kWing * geMult * (1 + rightLiftCurve.stallDepth * 1.8);

  const avgPanelCd = 0.5 * (wingLeftCd + wingRightCd);
  const meanAoaRad = 0.5 * (leftWingEffAoaRad + rightWingEffAoaRad);
  const meanLiftRes = computeAeroLiftCurve({
    polar,
    aoaRad: meanAoaRad,
    aoaDeg: meanAoaRad * RAD_TO_DEG,
    mach,
    flapsLevel,
    criticalAoaDeg,
    aeroUpgradeMult,
    hasTvc2D,
    wasStalled,
  });
  const meanPanelCd = polar.cd0CleanFloor * 0.32 + meanLiftRes.cl * meanLiftRes.cl * kWing * geMult * (1 + meanLiftRes.stallDepth * 1.8);
  const cdWingDifferential = Math.max(0, avgPanelCd - meanPanelCd);

  out.wingLeftLocalAoaDeg = leftAoaDeg;
  out.wingRightLocalAoaDeg = rightAoaDeg;
  out.wingLeftCl = leftLiftCurve.cl;
  out.wingRightCl = rightLiftCurve.cl;
  out.wingLeftCd = wingLeftCd;
  out.wingRightCd = wingRightCd;
  out.wingDifferentialLiftNorm =
    liftLeftN + liftRightN !== 0 ? (liftLeftN - liftRightN) * invQRefWing : 0;

  // Rolling damping + yaw-roll coupling without double-counting commanded roll deflection
  const leftPureFlowLift =
    qLeft *
    wingAreaHalf *
    computeAeroLiftCurve({
      polar,
      aoaRad: leftAoaRad,
      aoaDeg: leftAoaDeg,
      mach,
      flapsLevel,
      criticalAoaDeg,
      aeroUpgradeMult,
      hasTvc2D,
      wasStalled,
    }).cl;
  const rightPureFlowLift =
    qRight *
    wingAreaHalf *
    computeAeroLiftCurve({
      polar,
      aoaRad: rightAoaRad,
      aoaDeg: rightAoaDeg,
      mach,
      flapsLevel,
      criticalAoaDeg,
      aeroUpgradeMult,
      hasTvc2D,
      wasStalled,
    }).cl;

  // Pure flow roll torque around +Z (right wing higher lift -> positive +Z left-roll restoring torque)
  const netRollTorqueNm = (rightPureFlowLift - leftPureFlowLift) * effectiveWingSpanArmM;
  const rollInertiaDenom = Math.max(4000, polar.referenceMassKg * effectiveWingSpanArmM * effectiveWingSpanArmM * 0.48);
  const rollDampingAccelRadS2 = clamp(netRollTorqueNm / rollInertiaDenom, -4.5, 4.5);

  // --------------------------------------------------------------------------
  // 3. Control Surface Deflection Drag (Ailerons, Elevators, Rudders)
  // --------------------------------------------------------------------------
  const clampedPitchCmd = clamp(pitchCmd, -1, 1);
  const clampedYawCmd = clamp(yawCmd, -1, 1);
  const elevDeflRad = clampedPitchCmd * 0.38;
  const rudDeflRad = clampedYawCmd * 0.42;

  const cdAil =
    ((2 * layout.aileronAreaEachM2) / Math.max(1, polar.wingAreaM2)) *
    0.85 *
    Math.sin(aileronDeltaRad) *
    Math.sin(aileronDeltaRad);
  const cdElev =
    (layout.horizStabAreaM2 / Math.max(1, polar.wingAreaM2)) *
    0.72 *
    Math.sin(elevDeflRad) *
    Math.sin(elevDeflRad);
  const cdRud =
    (layout.vertStabAreaM2 / Math.max(1, polar.wingAreaM2)) *
    0.78 *
    Math.sin(rudDeflRad) *
    Math.sin(rudDeflRad);
  const cdControlDeflection = cdAil + cdElev + cdRud;

  // --------------------------------------------------------------------------
  // 4. Horizontal & Vertical Stabilizers Local Tail Airflow Damping (Cm_q & Cn_r)
  // --------------------------------------------------------------------------
  const hTailFlow = evalLocalAirflowScalar(
    airFwdMs,
    airUpMs,
    airRightMs,
    omegaPitchRadS,
    omegaRollRadS,
    omegaYawRadS,
    0,
    0,
    layout.horizStabArmZ
  );
  const vTailFlow = evalLocalAirflowScalar(
    airFwdMs,
    airUpMs,
    airRightMs,
    omegaPitchRadS,
    omegaRollRadS,
    omegaYawRadS,
    0,
    layout.vertStabArmY,
    layout.vertStabArmZ
  );

  const qHTail = 0.5 * safeRho * hTailFlow.speedSq;
  const qVTail = 0.5 * safeRho * vTailFlow.speedSq;
  const hTailDeltaAoa = Math.atan2(-hTailFlow.up, Math.max(1, hTailFlow.fwd)) - cgAlphaRad;
  const vTailDeltaBeta =
    Math.atan2(vTailFlow.right, Math.max(1, Math.hypot(vTailFlow.fwd, vTailFlow.up))) - cgBetaRad;

  const tailPitchForceN = qHTail * layout.horizStabAreaM2 * 3.1 * hTailDeltaAoa;
  const pitchInertiaDenom = Math.max(12000, polar.referenceMassKg * layout.horizStabArmZ * layout.horizStabArmZ * 0.42);
  const pitchDampingAccelRadS2 = clamp(
    (-tailPitchForceN * layout.horizStabArmZ) / pitchInertiaDenom,
    -3.2,
    3.2
  );

  // Differential wing drag during roll also feeds subtle adverse yaw
  const finYawDampForceN = qVTail * layout.vertStabAreaM2 * 2.85 * vTailDeltaBeta;
  const finTotalSideForceN = qVTail * layout.vertStabAreaM2 * 2.4 * Math.sin(cgBetaRad + vTailDeltaBeta);
  const yawInertiaDenom = Math.max(15000, polar.referenceMassKg * layout.vertStabArmZ * layout.vertStabArmZ * 0.45);
  const yawDampingAccelRadS2 = clamp(
    (-finYawDampForceN * layout.vertStabArmZ) / yawInertiaDenom,
    -2.8,
    2.8
  );

  const sideForceAccelMs2 = clamp(
    (-finTotalSideForceN - qCg * layout.fuselageBroadsideM2 * 0.48 * sinB) / Math.max(1000, polar.referenceMassKg),
    -30,
    30
  );

  // --------------------------------------------------------------------------
  // 5. Speedbrake (with Mach compressibility surge) & Gear (strictly 0 when stowed)
  // --------------------------------------------------------------------------
  const machWaveBoost =
    mach > 0.8
      ? 1.0 + (layout.speedbrakeMachWaveMult - 1.0) * smoothstep01((mach - 0.8) / 0.45)
      : 1.0;
  const cdSpeedbrakeDynamic = spoilersDeployed
    ? (layout.speedbrakeAreaM2 / Math.max(1, polar.wingAreaM2)) * 1.15 * machWaveBoost
    : 0;

  const gp = clamp(gearDeployProgress, 0, 1);
  const cdGearDynamic =
    gp > 0.01
      ? ((layout.gearStrutWheelAreaM2 * gp + layout.gearDoorAreaM2 * Math.sin(gp * Math.PI) * 0.72) /
          Math.max(1, polar.wingAreaM2)) *
        0.92
      : 0;

  // Incremental delta Cd beyond baseline polar (fuselage crossflow + wing differential + control deflections)
  const totalComponentDeltaCd = cdFuselageCrossflow + cdWingDifferential + cdControlDeflection;

  out.cdFuselageCrossflow = cdFuselageCrossflow;
  out.cdWingDifferential = cdWingDifferential;
  out.cdControlDeflection = cdControlDeflection;
  out.cdSpeedbrakeDynamic = cdSpeedbrakeDynamic;
  out.cdGearDynamic = cdGearDynamic;
  out.totalComponentDeltaCd = totalComponentDeltaCd;
  out.rollDampingAccelRadS2 = rollDampingAccelRadS2 === 0 ? 0 : rollDampingAccelRadS2;
  out.pitchDampingAccelRadS2 = pitchDampingAccelRadS2 === 0 ? 0 : pitchDampingAccelRadS2;
  out.yawDampingAccelRadS2 = yawDampingAccelRadS2 === 0 ? 0 : yawDampingAccelRadS2;
  out.sideForceAccelMs2 = sideForceAccelMs2 === 0 ? 0 : sideForceAccelMs2;

  return out;
}

