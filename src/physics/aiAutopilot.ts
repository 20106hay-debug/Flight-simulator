import type { AirportInfo, AiFlightPlan, AiRouteEndpoint, AiRouteWaypoint, FlightPhase } from '../types/geofs.ts';
import type { FlightState } from '../types/flight.ts';
import { type AutopilotCategory, getAircraftProfile } from '../data/aircraftConfigs.ts';

export type { AutopilotCategory };

const EARTH_RADIUS_M = 6371000;
const DEG2RAD = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const GRAVITY_MS2 = 9.80665;
const ILS_GLIDESLOPE_DEG = 3.0;
const ILS_GLIDESLOPE_TAN = Math.tan(ILS_GLIDESLOPE_DEG * DEG2RAD);
export const HIGH_ALT_MACH_SWITCH_METERS = 7620; // 25,000 ft IAS -> Mach/TAS crossover

export function computeIsaSpeedAndDensity(altitudeMeters: number): {
  densityRatio: number;
  speedOfSoundMs: number;
  speedOfSoundKnots: number;
} {
  const h = Math.max(0, Math.min(100000, Number.isFinite(altitudeMeters) ? altitudeMeters : 0));
  const g0 = 9.80665;
  const R = 287.058;
  const gamma = 1.4;
  let tempK = 288.15;
  let pressurePa = 101325;

  if (h <= 11000) {
    const lapse = -0.0065;
    tempK = 288.15 + lapse * h;
    pressurePa = 101325 * Math.pow(tempK / 288.15, -g0 / (lapse * R));
  } else if (h <= 20000) {
    tempK = 216.65;
    pressurePa = 22632.1 * Math.exp((-g0 * (h - 11000)) / (R * tempK));
  } else if (h <= 32000) {
    const lapse = 0.001;
    tempK = 216.65 + lapse * (h - 20000);
    pressurePa = 5474.89 * Math.pow(tempK / 216.65, -g0 / (lapse * R));
  } else if (h <= 50000) {
    tempK = 228.65 + 0.0023 * (h - 32000);
    pressurePa = 868.02 * Math.exp(-(h - 32000) / 6900);
  } else if (h <= 85000) {
    tempK = 270.0 - 0.00237 * (h - 50000);
    pressurePa = 63.9 * Math.exp(-(h - 50000) / 6200);
  } else {
    tempK = 187.0 + 0.0018 * (h - 85000);
    pressurePa = 0.226 * Math.exp(-(h - 85000) / 5600);
  }

  const densityKgM3 = Math.max(1e-6, pressurePa / (R * tempK));
  const densityRatio = densityKgM3 / 1.225;
  const speedOfSoundMs = Math.sqrt(gamma * R * tempK);
  return {
    densityRatio,
    speedOfSoundMs,
    speedOfSoundKnots: speedOfSoundMs * 1.943844,
  };
}

export function convertIasToTasKnots(iasKnots: number, altitudeMeters: number): number {
  const { densityRatio } = computeIsaSpeedAndDensity(altitudeMeters);
  return iasKnots / Math.sqrt(Math.max(0.015, densityRatio));
}

export function convertMachToTasKnots(mach: number, altitudeMeters: number): number {
  const { speedOfSoundKnots } = computeIsaSpeedAndDensity(altitudeMeters);
  return mach * speedOfSoundKnots;
}

export interface AutopilotEnvelope {
  aircraftId: string;
  category: AutopilotCategory;
  profileLabel: string;
  strategyBadge: string;
  summaryTag: string;
  isCivilian: boolean;
  hasThrustReverser: boolean;
  vRotateKnots: number;
  vClimbKnots: number;
  vCruiseKnots: number;
  vCruiseTasKnots: number;
  climbMach: number;
  cruiseMach: number;
  cruiseAltMeters: number;
  vApproachKnots: number;
  vTouchdownKnots: number;
  takeoffFlapsLevel: number;
  maxBankDeg: number;
  maxClimbPitchDeg: number;
  maxDescentPitchDeg: number;
  takeoffRotatePitchDeg: number;
  flarePitchDeg: number;
  maxAoaDeg: number;
  rollRateLimitGain: number;
  // Category-differentiated control & energy management profile
  takeoffThrottle: number;
  allowAfterburnerClimb: boolean;
  cruiseThrottleCeiling: number;
  headingGain: number;
  rollKp: number;
  rollKd: number;
  pitchSlewHz: number;
  pitchKp: number;
  pitchKd: number;
  maxVsiClimbMps: number;
  maxVsiDescMps: number;
  altCaptureGain: number;
  throttleSlewRate: number;
  leadTurnAnticipationMult: number;
  maxLeadTurnMeters: number;
  turnSpeedReductionRatio: number;
  decelBufferMult: number;
  airbrakeExcessKt: number;
  flareAltitudeM: number;
  terrainClearanceM: number;
  approachCaptureRadiusM: number;
  iafDistanceMaxM: number;
}

const AIRCRAFT_AP_ENVELOPES: Record<string, AutopilotEnvelope> = {
  f16: {
    aircraftId: 'f16',
    category: 'fighter',
    profileLabel: '戰機敏捷戰術模式',
    strategyBadge: 'TACTICAL FIGHTER',
    summaryTag: '高滾轉坡度 · 動態領先轉彎 · 高空 Mach 1.1+ 巡航與減速板控速',
    isCivilian: false,
    hasThrustReverser: false,
    vRotateKnots: 148,
    vClimbKnots: 345,
    vCruiseKnots: 640,
    vCruiseTasKnots: 660,
    climbMach: 0.96,
    cruiseMach: 1.12,
    cruiseAltMeters: 9200,
    vApproachKnots: 146,
    vTouchdownKnots: 128,
    takeoffFlapsLevel: 1,
    maxBankDeg: 42,
    maxClimbPitchDeg: 18,
    maxDescentPitchDeg: -12,
    takeoffRotatePitchDeg: 11.5,
    flarePitchDeg: 5.5,
    maxAoaDeg: 18.5,
    rollRateLimitGain: 1.0,
    takeoffThrottle: 1.0,
    allowAfterburnerClimb: true,
    cruiseThrottleCeiling: 0.98,
    headingGain: 1.65,
    rollKp: 0.039,
    rollKd: 0.014,
    pitchSlewHz: 5.2,
    pitchKp: 0.066,
    pitchKd: 0.029,
    maxVsiClimbMps: 46,
    maxVsiDescMps: -30,
    altCaptureGain: 0.155,
    throttleSlewRate: 2.45,
    leadTurnAnticipationMult: 1.02,
    maxLeadTurnMeters: 28000,
    turnSpeedReductionRatio: 0.9,
    decelBufferMult: 1.0,
    airbrakeExcessKt: 24,
    flareAltitudeM: 18,
    terrainClearanceM: 580,
    approachCaptureRadiusM: 22000,
    iafDistanceMaxM: 16500,
  },
  f22: {
    aircraftId: 'f22',
    category: 'fighter',
    profileLabel: '戰機敏捷戰術模式',
    strategyBadge: 'TACTICAL FIGHTER',
    summaryTag: 'Mach 1.52 超音速巡航 · 大坡度戰術轉彎 · 向量精準進場',
    isCivilian: false,
    hasThrustReverser: false,
    vRotateKnots: 145,
    vClimbKnots: 365,
    vCruiseKnots: 870,
    vCruiseTasKnots: 885,
    climbMach: 1.32,
    cruiseMach: 1.52,
    cruiseAltMeters: 10800,
    vApproachKnots: 142,
    vTouchdownKnots: 124,
    takeoffFlapsLevel: 1,
    maxBankDeg: 44,
    maxClimbPitchDeg: 20,
    maxDescentPitchDeg: -13,
    takeoffRotatePitchDeg: 12.0,
    flarePitchDeg: 5.5,
    maxAoaDeg: 22.0,
    rollRateLimitGain: 1.05,
    takeoffThrottle: 1.0,
    allowAfterburnerClimb: true,
    cruiseThrottleCeiling: 0.98,
    headingGain: 1.72,
    rollKp: 0.041,
    rollKd: 0.014,
    pitchSlewHz: 5.4,
    pitchKp: 0.068,
    pitchKd: 0.028,
    maxVsiClimbMps: 52,
    maxVsiDescMps: -32,
    altCaptureGain: 0.16,
    throttleSlewRate: 2.55,
    leadTurnAnticipationMult: 1.04,
    maxLeadTurnMeters: 28000,
    turnSpeedReductionRatio: 0.9,
    decelBufferMult: 1.05,
    airbrakeExcessKt: 23,
    flareAltitudeM: 18,
    terrainClearanceM: 580,
    approachCaptureRadiusM: 22000,
    iafDistanceMaxM: 16500,
  },
  su57: {
    aircraftId: 'su57',
    category: 'fighter',
    profileLabel: '戰機敏捷戰術模式',
    strategyBadge: 'TACTICAL FIGHTER',
    summaryTag: 'Mach 1.42 超巡 + 3D 矢量敏捷轉向 · 高爬升率 · 短場精準進場',
    isCivilian: false,
    hasThrustReverser: false,
    vRotateKnots: 138,
    vClimbKnots: 355,
    vCruiseKnots: 815,
    vCruiseTasKnots: 825,
    climbMach: 1.24,
    cruiseMach: 1.42,
    cruiseAltMeters: 10500,
    vApproachKnots: 136,
    vTouchdownKnots: 118,
    takeoffFlapsLevel: 1,
    maxBankDeg: 45,
    maxClimbPitchDeg: 20,
    maxDescentPitchDeg: -13,
    takeoffRotatePitchDeg: 12.0,
    flarePitchDeg: 5.5,
    maxAoaDeg: 22.0,
    rollRateLimitGain: 1.05,
    takeoffThrottle: 1.0,
    allowAfterburnerClimb: true,
    cruiseThrottleCeiling: 0.98,
    headingGain: 1.75,
    rollKp: 0.042,
    rollKd: 0.014,
    pitchSlewHz: 5.6,
    pitchKp: 0.069,
    pitchKd: 0.028,
    maxVsiClimbMps: 54,
    maxVsiDescMps: -32,
    altCaptureGain: 0.16,
    throttleSlewRate: 2.6,
    leadTurnAnticipationMult: 1.02,
    maxLeadTurnMeters: 28000,
    turnSpeedReductionRatio: 0.89,
    decelBufferMult: 1.05,
    airbrakeExcessKt: 22,
    flareAltitudeM: 18,
    terrainClearanceM: 580,
    approachCaptureRadiusM: 22000,
    iafDistanceMaxM: 16500,
  },
  a10: {
    aircraftId: 'a10',
    category: 'attacker',
    profileLabel: '重裝低空精準模式',
    strategyBadge: 'LOW-ALT CAS',
    summaryTag: '高地形安全裕度 · 350kt 高效巡航 · 中低速精準進場',
    isCivilian: false,
    hasThrustReverser: false,
    vRotateKnots: 122,
    vClimbKnots: 235,
    vCruiseKnots: 295,
    vCruiseTasKnots: 355,
    climbMach: 0.46,
    cruiseMach: 0.56,
    cruiseAltMeters: 4200,
    vApproachKnots: 128,
    vTouchdownKnots: 112,
    takeoffFlapsLevel: 1,
    maxBankDeg: 32,
    maxClimbPitchDeg: 14,
    maxDescentPitchDeg: -10,
    takeoffRotatePitchDeg: 9.5,
    flarePitchDeg: 4.5,
    maxAoaDeg: 16.5,
    rollRateLimitGain: 0.85,
    takeoffThrottle: 0.96,
    allowAfterburnerClimb: false,
    cruiseThrottleCeiling: 0.94,
    headingGain: 1.4,
    rollKp: 0.031,
    rollKd: 0.018,
    pitchSlewHz: 3.4,
    pitchKp: 0.056,
    pitchKd: 0.037,
    maxVsiClimbMps: 22,
    maxVsiDescMps: -18,
    altCaptureGain: 0.13,
    throttleSlewRate: 1.85,
    leadTurnAnticipationMult: 1.0,
    maxLeadTurnMeters: 24000,
    turnSpeedReductionRatio: 0.93,
    decelBufferMult: 1.0,
    airbrakeExcessKt: 26,
    flareAltitudeM: 16,
    terrainClearanceM: 760,
    approachCaptureRadiusM: 20000,
    iafDistanceMaxM: 15000,
  },
  darkstar: {
    aircraftId: 'darkstar',
    category: 'hypersonic',
    profileLabel: '高超音速大提前量模式',
    strategyBadge: 'HYPERSONIC',
    summaryTag: 'Mach 4.75 高空超燃巡航 · 大提前量轉彎 · 智慧 TOD 能量管理',
    isCivilian: false,
    hasThrustReverser: false,
    vRotateKnots: 196,
    vClimbKnots: 480,
    vCruiseKnots: 2680,
    vCruiseTasKnots: 2740,
    climbMach: 3.9,
    cruiseMach: 4.75,
    cruiseAltMeters: 19500,
    vApproachKnots: 188,
    vTouchdownKnots: 164,
    takeoffFlapsLevel: 1,
    maxBankDeg: 36,
    maxClimbPitchDeg: 18,
    maxDescentPitchDeg: -11,
    takeoffRotatePitchDeg: 10.5,
    flarePitchDeg: 5.0,
    maxAoaDeg: 17.5,
    rollRateLimitGain: 0.9,
    takeoffThrottle: 1.0,
    allowAfterburnerClimb: true,
    cruiseThrottleCeiling: 1.0,
    headingGain: 1.35,
    rollKp: 0.034,
    rollKd: 0.017,
    pitchSlewHz: 3.5,
    pitchKp: 0.058,
    pitchKd: 0.035,
    maxVsiClimbMps: 76,
    maxVsiDescMps: -42,
    altCaptureGain: 0.125,
    throttleSlewRate: 2.35,
    leadTurnAnticipationMult: 1.48,
    maxLeadTurnMeters: 56000,
    turnSpeedReductionRatio: 0.86,
    decelBufferMult: 1.42,
    airbrakeExcessKt: 36,
    flareAltitudeM: 25,
    terrainClearanceM: 680,
    approachCaptureRadiusM: 27000,
    iafDistanceMaxM: 19500,
  },
  f14: {
    aircraftId: 'f14',
    category: 'fighter',
    profileLabel: '戰機敏捷戰術模式',
    strategyBadge: 'TACTICAL FIGHTER',
    summaryTag: '可變後掠翼 Mach 1.28 高速攔截 · 艦載精準進場下滑道',
    isCivilian: false,
    hasThrustReverser: false,
    vRotateKnots: 146,
    vClimbKnots: 350,
    vCruiseKnots: 735,
    vCruiseTasKnots: 745,
    climbMach: 1.1,
    cruiseMach: 1.28,
    cruiseAltMeters: 9800,
    vApproachKnots: 140,
    vTouchdownKnots: 122,
    takeoffFlapsLevel: 1,
    maxBankDeg: 40,
    maxClimbPitchDeg: 18,
    maxDescentPitchDeg: -12,
    takeoffRotatePitchDeg: 11.0,
    flarePitchDeg: 5.2,
    maxAoaDeg: 19.0,
    rollRateLimitGain: 0.95,
    takeoffThrottle: 1.0,
    allowAfterburnerClimb: true,
    cruiseThrottleCeiling: 0.98,
    headingGain: 1.58,
    rollKp: 0.037,
    rollKd: 0.015,
    pitchSlewHz: 4.8,
    pitchKp: 0.064,
    pitchKd: 0.03,
    maxVsiClimbMps: 44,
    maxVsiDescMps: -29,
    altCaptureGain: 0.15,
    throttleSlewRate: 2.35,
    leadTurnAnticipationMult: 1.04,
    maxLeadTurnMeters: 28000,
    turnSpeedReductionRatio: 0.9,
    decelBufferMult: 1.05,
    airbrakeExcessKt: 24,
    flareAltitudeM: 18,
    terrainClearanceM: 580,
    approachCaptureRadiusM: 22000,
    iafDistanceMaxM: 16500,
  },
  a350: {
    aircraftId: 'a350',
    category: 'airliner',
    profileLabel: '客機舒適航線模式',
    strategyBadge: 'AIRLINER COMFORT',
    summaryTag: '低坡度柔和俯仰 · Mach 0.85 高空經濟巡航 · 分段襟翼與反推減速',
    isCivilian: true,
    hasThrustReverser: true,
    vRotateKnots: 148,
    vClimbKnots: 285,
    vCruiseKnots: 490,
    vCruiseTasKnots: 492,
    climbMach: 0.81,
    cruiseMach: 0.85,
    cruiseAltMeters: 10600,
    vApproachKnots: 140,
    vTouchdownKnots: 126,
    takeoffFlapsLevel: 1,
    maxBankDeg: 25,
    maxClimbPitchDeg: 12,
    maxDescentPitchDeg: -8,
    takeoffRotatePitchDeg: 9.2,
    flarePitchDeg: 4.2,
    maxAoaDeg: 13.5,
    rollRateLimitGain: 0.65,
    takeoffThrottle: 0.92,
    allowAfterburnerClimb: false,
    cruiseThrottleCeiling: 0.9,
    headingGain: 1.15,
    rollKp: 0.025,
    rollKd: 0.017,
    pitchSlewHz: 2.3,
    pitchKp: 0.049,
    pitchKd: 0.038,
    maxVsiClimbMps: 18,
    maxVsiDescMps: -13,
    altCaptureGain: 0.105,
    throttleSlewRate: 1.25,
    leadTurnAnticipationMult: 1.14,
    maxLeadTurnMeters: 28000,
    turnSpeedReductionRatio: 0.96,
    decelBufferMult: 1.2,
    airbrakeExcessKt: 30,
    flareAltitudeM: 22,
    terrainClearanceM: 580,
    approachCaptureRadiusM: 22500,
    iafDistanceMaxM: 17500,
  },
  x15: {
    aircraftId: 'x15',
    category: 'hypersonic',
    profileLabel: '高超音速大提前量模式',
    strategyBadge: 'HYPERSONIC',
    summaryTag: 'Mach 4.95 平流層火箭巡航 · 熱管理自動調推 · 智慧 TOD 減速進場',
    isCivilian: false,
    hasThrustReverser: false,
    vRotateKnots: 192,
    vClimbKnots: 460,
    vCruiseKnots: 2820,
    vCruiseTasKnots: 2860,
    climbMach: 4.15,
    cruiseMach: 4.95,
    cruiseAltMeters: 28000,
    vApproachKnots: 215,
    vTouchdownKnots: 185,
    takeoffFlapsLevel: 1,
    maxBankDeg: 32,
    maxClimbPitchDeg: 22,
    maxDescentPitchDeg: -14,
    takeoffRotatePitchDeg: 10.2,
    flarePitchDeg: 6.4,
    maxAoaDeg: 18.0,
    rollRateLimitGain: 0.85,
    takeoffThrottle: 1.0,
    allowAfterburnerClimb: true,
    cruiseThrottleCeiling: 1.0,
    headingGain: 1.25,
    rollKp: 0.032,
    rollKd: 0.018,
    pitchSlewHz: 3.1,
    pitchKp: 0.056,
    pitchKd: 0.037,
    maxVsiClimbMps: 94,
    maxVsiDescMps: -48,
    altCaptureGain: 0.12,
    throttleSlewRate: 2.25,
    leadTurnAnticipationMult: 1.58,
    maxLeadTurnMeters: 64000,
    turnSpeedReductionRatio: 0.84,
    decelBufferMult: 1.52,
    airbrakeExcessKt: 40,
    flareAltitudeM: 28,
    terrainClearanceM: 680,
    approachCaptureRadiusM: 28000,
    iafDistanceMaxM: 21000,
  },
};

export function getAutopilotEnvelope(aircraftId?: string): AutopilotEnvelope {
  if (aircraftId && AIRCRAFT_AP_ENVELOPES[aircraftId]) {
    return AIRCRAFT_AP_ENVELOPES[aircraftId];
  }
  const profile = getAircraftProfile(aircraftId || 'f16');
  const isCiv = Boolean(profile.isCivilian);
  const isRocketOrScram = Boolean(profile.hasRocketEngine || profile.vfxThresholds.isScramjetHypersonic);
  const category: AutopilotCategory =
    profile.autopilotProfile?.category ??
    (isCiv ? 'airliner' : isRocketOrScram ? 'hypersonic' : profile.maxMach < 0.8 ? 'attacker' : 'fighter');
  const vStallKt = profile.baseStats.stallSpeed * 0.539957;
  const cruiseMach =
    isCiv
      ? Math.min(0.85, profile.maxMach * 0.95)
      : category === 'hypersonic'
      ? Math.min(5.2, profile.maxMach * 0.78)
      : category === 'attacker'
      ? Math.min(0.56, profile.maxMach * 0.9)
      : Math.max(0.95, Math.min(1.55, profile.maxMach * 0.62));
  const cruiseAltMeters = isCiv ? 10600 : category === 'hypersonic' ? 20000 : category === 'attacker' ? 4200 : 9400;
  const tasCruise = Math.round(convertMachToTasKnots(cruiseMach, cruiseAltMeters));

  return {
    aircraftId: profile.id,
    category,
    profileLabel:
      profile.autopilotProfile?.profileLabel ??
      (category === 'airliner'
        ? '客機舒適航線模式'
        : category === 'attacker'
        ? '重裝低空精準模式'
        : category === 'hypersonic'
        ? '高超音速大提前量模式'
        : '戰機敏捷戰術模式'),
    strategyBadge:
      profile.autopilotProfile?.strategyBadge ??
      (category === 'airliner'
        ? 'AIRLINER COMFORT'
        : category === 'attacker'
        ? 'LOW-ALT CAS'
        : category === 'hypersonic'
        ? 'HYPERSONIC'
        : 'TACTICAL FIGHTER'),
    summaryTag:
      profile.autopilotProfile?.summaryTag ??
      (category === 'airliner'
        ? '低坡度柔和俯仰 · 節油巡航階梯 · 分段襟翼與反推減速'
        : '自動依機型性能包絡線調控高空 Mach/TAS 與俯仰滾轉'),
    isCivilian: isCiv,
    hasThrustReverser: Boolean(profile.hasThrustReverser),
    vRotateKnots: Math.round(vStallKt * 1.24),
    vClimbKnots: Math.round(isCiv ? 285 : category === 'attacker' ? 235 : category === 'hypersonic' ? 460 : 345),
    vCruiseKnots: category === 'attacker' ? 295 : tasCruise,
    vCruiseTasKnots: category === 'attacker' ? Math.max(330, Math.min(375, tasCruise)) : tasCruise,
    climbMach: isCiv ? 0.81 : category === 'attacker' ? 0.46 : category === 'hypersonic' ? Math.max(3.6, cruiseMach * 0.84) : Math.max(0.92, cruiseMach * 0.88),
    cruiseMach,
    cruiseAltMeters,
    vApproachKnots: Math.round(vStallKt * 1.28),
    vTouchdownKnots: Math.round(vStallKt * 1.12),
    takeoffFlapsLevel: 1,
    maxBankDeg: isCiv ? 25 : category === 'attacker' ? 32 : category === 'hypersonic' ? 34 : 40,
    maxClimbPitchDeg: isCiv ? 12 : category === 'attacker' ? 14 : 18,
    maxDescentPitchDeg: isCiv ? -8 : category === 'attacker' ? -10 : -12,
    takeoffRotatePitchDeg: isCiv ? 9.2 : 11.2,
    flarePitchDeg: isCiv ? 4.2 : 5.2,
    maxAoaDeg: Math.min(22, profile.maxAoaDeg * 0.72),
    rollRateLimitGain: isCiv ? 0.65 : category === 'attacker' ? 0.85 : 1.0,
    takeoffThrottle: isCiv ? 0.92 : category === 'attacker' ? 0.96 : 1.0,
    allowAfterburnerClimb: !isCiv && category !== 'attacker',
    cruiseThrottleCeiling: isCiv ? 0.9 : category === 'attacker' ? 0.94 : 0.98,
    headingGain: isCiv ? 1.15 : category === 'attacker' ? 1.4 : category === 'hypersonic' ? 1.3 : 1.62,
    rollKp: isCiv ? 0.025 : 0.038,
    rollKd: isCiv ? 0.017 : 0.015,
    pitchSlewHz: isCiv ? 2.3 : category === 'attacker' ? 3.4 : 5.0,
    pitchKp: isCiv ? 0.049 : 0.064,
    pitchKd: isCiv ? 0.038 : 0.03,
    maxVsiClimbMps: isCiv ? 18 : category === 'attacker' ? 22 : category === 'hypersonic' ? 76 : 46,
    maxVsiDescMps: isCiv ? -13 : category === 'attacker' ? -18 : category === 'hypersonic' ? -42 : -30,
    altCaptureGain: isCiv ? 0.105 : category === 'attacker' ? 0.13 : 0.15,
    throttleSlewRate: isCiv ? 1.25 : category === 'attacker' ? 1.85 : 2.4,
    leadTurnAnticipationMult: category === 'hypersonic' ? 1.5 : isCiv ? 1.14 : 1.02,
    maxLeadTurnMeters: category === 'hypersonic' ? 56000 : 28000,
    turnSpeedReductionRatio: category === 'hypersonic' ? 0.86 : isCiv ? 0.96 : 0.9,
    decelBufferMult: category === 'hypersonic' ? 1.5 : isCiv ? 1.2 : 1.0,
    airbrakeExcessKt: isCiv ? 30 : category === 'hypersonic' ? 38 : 24,
    flareAltitudeM: isCiv ? 22 : category === 'hypersonic' ? 26 : 18,
    terrainClearanceM: category === 'attacker' ? 760 : category === 'hypersonic' ? 680 : 580,
    approachCaptureRadiusM: category === 'hypersonic' ? 27000 : 22000,
    iafDistanceMaxM: category === 'hypersonic' ? 19500 : 16500,
  };
}

export function normalizeHeadingDeg(deg: number): number {
  const m = deg % 360;
  return m < 0 ? m + 360 : m;
}

export function signedAngleDiffDeg(targetDeg: number, currentDeg: number): number {
  let d = normalizeHeadingDeg(targetDeg) - normalizeHeadingDeg(currentDeg);
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const p1 = lat1 * DEG2RAD;
  const p2 = lat2 * DEG2RAD;
  const dp = (lat2 - lat1) * DEG2RAD;
  const dl = (lon2 - lon1) * DEG2RAD;
  const a =
    Math.sin(dp / 2) * Math.sin(dp / 2) +
    Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

export function bearingDegrees(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const p1 = lat1 * DEG2RAD;
  const p2 = lat2 * DEG2RAD;
  const dl = (lon2 - lon1) * DEG2RAD;
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return normalizeHeadingDeg(Math.atan2(y, x) * RAD2DEG);
}

export function offsetPointMeters(
  lat: number,
  lon: number,
  bearingDeg: number,
  distanceMeters: number
): { lat: number; lon: number } {
  const angularDist = distanceMeters / EARTH_RADIUS_M;
  const brng = bearingDeg * DEG2RAD;
  const p1 = lat * DEG2RAD;
  const l1 = lon * DEG2RAD;

  const sinP2 =
    Math.sin(p1) * Math.cos(angularDist) +
    Math.cos(p1) * Math.sin(angularDist) * Math.cos(brng);
  const p2 = Math.asin(Math.max(-1, Math.min(1, sinP2)));
  const l2 =
    l1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(angularDist) * Math.cos(p1),
      Math.cos(angularDist) - Math.sin(p1) * Math.sin(p2)
    );

  return {
    lat: p2 * RAD2DEG,
    lon: ((l2 * RAD2DEG + 540) % 360) - 180,
  };
}

export function offsetLatLonByBearing(
  lat: number,
  lon: number,
  bearingDeg: number,
  distanceMeters: number
): { lat: number; lon: number } {
  return offsetPointMeters(lat, lon, bearingDeg, distanceMeters);
}

/**
 * Signed cross-track distance (meters) from a point (lat, lon) relative to a ray/segment
 * passing through (refLat, refLon) along `trackDeg`.
 * Positive XTE means aircraft sits to the RIGHT of the desired track.
 */
export function computeCrossTrackMeters(
  lat: number,
  lon: number,
  refLat: number,
  refLon: number,
  trackDeg: number
): { alongMeters: number; crossMeters: number } {
  const dist = haversineDistanceMeters(refLat, refLon, lat, lon);
  if (dist < 0.5) return { alongMeters: 0, crossMeters: 0 };
  const brng = bearingDegrees(refLat, refLon, lat, lon);
  const relRad = signedAngleDiffDeg(brng, trackDeg) * DEG2RAD;
  return {
    alongMeters: dist * Math.cos(relRad),
    crossMeters: dist * Math.sin(relRad),
  };
}

/**
 * Computes fly-by waypoint Lead-Turn anticipation distance (meters) from ground speed,
 * turn angle between incoming/outgoing tracks, and aircraft bank limit.
 */
export function computeLeadTurnDistanceMeters(
  groundSpeedMs: number,
  incomingTrackDeg: number,
  outgoingTrackDeg: number,
  maxBankDeg: number,
  options?: { anticipationMult?: number; maxLeadMeters?: number }
): number {
  const v = Math.max(45, groundSpeedMs);
  const bankRad = Math.max(12, Math.min(78, maxBankDeg)) * DEG2RAD;
  const turnRadiusM = (v * v) / (GRAVITY_MS2 * Math.tan(bankRad));
  const absDeltaRad = Math.abs(signedAngleDiffDeg(outgoingTrackDeg, incomingTrackDeg)) * DEG2RAD;
  if (absDeltaRad < 0.03) return 750;
  const halfTurn = Math.min(Math.PI * 0.46, absDeltaRad * 0.5);
  const mult = Math.max(0.8, options?.anticipationMult ?? 1.0);
  const maxLead = Math.max(1500, options?.maxLeadMeters ?? 28000);
  const rollInMarginM = v * (2.4 * mult); // smooth bank-in lead scaled by aircraft momentum
  const rawLead = turnRadiusM * Math.tan(halfTurn) * 1.06 * mult + rollInMarginM;
  return Math.max(650, Math.min(maxLead, rawLead));
}

/**
 * Applies meteorological Wind-Triangle crab correction so ground track tracks `desiredTrackDeg`
 * even under strong crosswinds. `windFromDeg` follows aviation METAR FROM azimuth convention.
 */
export function computeWindCorrectedHeadingDeg(
  desiredTrackDeg: number,
  tasMs: number,
  windSpeedKnots: number,
  windFromDeg: number
): { headingDeg: number; crabAngleDeg: number; headwindMs: number } {
  const track = normalizeHeadingDeg(desiredTrackDeg);
  const windMs = Math.max(0, windSpeedKnots) * 0.514444;
  if (windMs < 0.3) {
    return { headingDeg: track, crabAngleDeg: 0, headwindMs: 0 };
  }
  const safeTas = Math.max(55, tasMs);
  // Wind blows TOWARD (windFromDeg + 180)
  const windToRad = normalizeHeadingDeg(windFromDeg + 180) * DEG2RAD;
  const trackRad = track * DEG2RAD;
  const wEast = Math.sin(windToRad) * windMs;
  const wNorth = Math.cos(windToRad) * windMs;

  // Crosswind (+right of track) pushes aircraft right -> aircraft crabs LEFT (negative crab angle)
  const trackEast = Math.sin(trackRad);
  const trackNorth = Math.cos(trackRad);
  const rightEast = Math.cos(trackRad);
  const rightNorth = -Math.sin(trackRad);

  const crosswindRightMs = wEast * rightEast + wNorth * rightNorth;
  const alongWindMs = wEast * trackEast + wNorth * trackNorth;
  const ratio = Math.max(-0.44, Math.min(0.44, crosswindRightMs / safeTas));
  const crabRad = -Math.asin(ratio);

  return {
    headingDeg: normalizeHeadingDeg(track + crabRad * RAD2DEG),
    crabAngleDeg: Number((crabRad * RAD2DEG).toFixed(2)),
    headwindMs: -alongWindMs,
  };
}

/**
 * Computes Top-of-Descent (TOD) distance along route before Final Approach Fix / threshold
 * assuming a smooth continuous descent profile plus aircraft/groundspeed-scaled deceleration lead.
 */
export function computeTopOfDescentMeters(
  cruiseAltMeters: number,
  targetIafAltMeters: number,
  cruiseKnots: number,
  options?: {
    decelBufferMult?: number;
    maxTodMeters?: number;
    descentAngleDeg?: number;
    groundSpeedMs?: number;
  }
): number {
  const altToLose = Math.max(0, cruiseAltMeters - targetIafAltMeters);
  const angleDeg = Math.max(2.6, Math.min(7.5, options?.descentAngleDeg ?? ILS_GLIDESLOPE_DEG));
  const glideTan = Math.tan(angleDeg * DEG2RAD);
  const glideDistM = altToLose / glideTan;
  const decelMult = Math.max(0.8, options?.decelBufferMult ?? 1.0);
  const maxTod = Math.max(20000, options?.maxTodMeters ?? 260000);
  const effectiveSpeedKt = Math.max(
    150,
    cruiseKnots,
    typeof options?.groundSpeedMs === 'number' && Number.isFinite(options.groundSpeedMs)
      ? options.groundSpeedMs * 1.943844
      : 0
  );
  const decelBufferM = Math.max(4500, (effectiveSpeedKt - 210) * 32) * decelMult;
  return Math.max(14000, Math.min(maxTod, glideDistM + decelBufferM));
}

/**
 * Resolves the active climb/cruise target airspeed (TAS knots) and target Mach number
 * with automatic IAS -> Mach/TAS crossover above 25,000 ft (7,620 m), plus thermal modulation
 * for hypersonic vehicles so thin-air high-altitude cruise sustains true Mach/TAS performance.
 */
export function resolveAutopilotCruiseTarget(params: {
  env: AutopilotEnvelope;
  phase: FlightPhase;
  altitudeMeters: number;
  waypointSpeedKnots?: number;
  remainingDistanceMeters?: number;
  thermalLoad?: number;
}): { targetSpeedKnots: number; targetMach: number } {
  const {
    env,
    phase,
    altitudeMeters,
    waypointSpeedKnots,
    remainingDistanceMeters = 500000,
    thermalLoad = 0,
  } = params;
  const { speedOfSoundKnots } = computeIsaSpeedAndDensity(altitudeMeters);

  if (env.category === 'attacker') {
    const iasBase = phase === 'CLIMB' ? env.vClimbKnots : env.vCruiseKnots;
    const tasFromIas = convertIasToTasKnots(iasBase, altitudeMeters);
    const cruiseTarget =
      phase === 'CRUISE'
        ? Math.max(325, Math.min(380, Math.max(env.vCruiseTasKnots, tasFromIas)))
        : Math.max(env.vClimbKnots, Math.min(360, tasFromIas));
    const finalKt = Math.round(cruiseTarget);
    return {
      targetSpeedKnots: finalKt,
      targetMach: Number((finalKt / Math.max(200, speedOfSoundKnots)).toFixed(3)),
    };
  }

  if (env.category === 'hypersonic') {
    const distScale =
      remainingDistanceMeters < 110000
        ? 0.78
        : remainingDistanceMeters < 180000
        ? 0.88
        : 1.0;
    const altMachRamp =
      altitudeMeters <= 3200
        ? 0
        : Math.min(1, (altitudeMeters - 3200) / 14500);
    const baseTargetMach = phase === 'CLIMB' ? env.climbMach : env.cruiseMach * distScale;
    const longHighBoost =
      phase === 'CRUISE' && altitudeMeters >= 21000 && remainingDistanceMeters > 360000 && thermalLoad < 0.72
        ? 0.25
        : 0;
    const thermalTrim = thermalLoad > 0.76 ? Math.min(0.65, (thermalLoad - 0.76) * 1.65) : 0;
    const desiredMach = Math.max(
      phase === 'CLIMB' ? 1.45 : 3.55,
      Math.min(5.5, baseTargetMach + longHighBoost - thermalTrim)
    );
    const lowAltClimbTas = Math.min(820, convertIasToTasKnots(env.vClimbKnots, altitudeMeters));
    const machTas = convertMachToTasKnots(desiredMach, altitudeMeters);
    const blendedKt = lowAltClimbTas + (Math.max(lowAltClimbTas, machTas) - lowAltClimbTas) * altMachRamp;
    const effectiveHypersonicKt =
      waypointSpeedKnots && waypointSpeedKnots > 0 && waypointSpeedKnots < blendedKt
        ? Math.max(240, waypointSpeedKnots)
        : blendedKt;
    const finalKt = Math.round(effectiveHypersonicKt);
    return {
      targetSpeedKnots: finalKt,
      targetMach: Number(Math.max(0.75, finalKt / Math.max(200, speedOfSoundKnots)).toFixed(3)),
    };
  }

  // Fighters & Airliners: IAS below 25,000 ft (7,620 m), smoothly transitioning to Target Mach / TAS above 25,000 ft
  const machSwitchBlend =
    altitudeMeters <= 5800
      ? 0
      : Math.min(1, (altitudeMeters - 5800) / (HIGH_ALT_MACH_SWITCH_METERS - 5800));
  const iasFloor = phase === 'CLIMB' ? env.vClimbKnots : env.category === 'airliner' ? 305 : 395;
  const iasTas = convertIasToTasKnots(iasFloor, altitudeMeters);
  const desiredMach = phase === 'CLIMB' ? env.climbMach : env.cruiseMach;
  const machTas = convertMachToTasKnots(desiredMach, altitudeMeters);

  // When cruising long distances even slightly below 25,000 ft (e.g. 6,000–7,500 m fighter cruise), maintain high cruise TAS
  const cruiseFloorKt =
    phase === 'CRUISE'
      ? env.category === 'airliner'
        ? Math.min(env.vCruiseTasKnots, machTas)
        : Math.max(env.vCruiseTasKnots * 0.94, Math.min(machTas, env.vCruiseTasKnots))
      : iasTas;

  const targetKt = Math.round(
    phase === 'CLIMB'
      ? Math.min(machTas, iasTas + (machTas - iasTas) * machSwitchBlend)
      : cruiseFloorKt + (machTas - cruiseFloorKt) * machSwitchBlend
  );
  return {
    targetSpeedKnots: targetKt,
    targetMach: Number(Math.max(0.45, targetKt / Math.max(200, speedOfSoundKnots)).toFixed(3)),
  };
}

const BUILTIN_LANDMARKS: Array<{
  name: string;
  lat: number;
  lon: number;
  aliases: string[];
}> = [
  {
    name: '香港維多利亞港 (Victoria Harbour • Open3DHK)',
    lat: 22.2908,
    lon: 114.1655,
    aliases: ['維多利亞港', '維港', 'victoria harbour', 'victoria', '中環', 'central', 'open3dhk'],
  },
  {
    name: '台北 101 大樓 (Taipei 101)',
    lat: 25.0339,
    lon: 121.5645,
    aliases: ['台北101', '101', 'taipei 101', '信義區', '台北市區'],
  },
  {
    name: '東京晴空塔 / 東京鐵塔空域 (Tokyo)',
    lat: 35.7101,
    lon: 139.8107,
    aliases: ['晴空塔', 'skytree', '東京鐵塔', 'tokyo tower'],
  },
  {
    name: '富士山火山口 (Mount Fuji)',
    lat: 35.3606,
    lon: 138.7274,
    aliases: ['富士山', 'mt fuji', 'fuji', 'mount fuji'],
  },
  {
    name: '紐約曼哈頓與自由女神 (Manhattan / Statue of Liberty)',
    lat: 40.7128,
    lon: -74.006,
    aliases: ['曼哈頓', 'manhattan', '自由女神', 'statue of liberty', 'nyc'],
  },
  {
    name: '巴黎艾菲爾鐵塔 (Eiffel Tower)',
    lat: 48.8584,
    lon: 2.2945,
    aliases: ['艾菲爾鐵塔', '巴黎鐵塔', 'eiffel', 'paris tower'],
  },
];

export function resolveLocalEndpoint(
  query: string,
  airports: AirportInfo[]
): AiRouteEndpoint | null {
  const trimmed = query.trim();
  const q = trimmed.toLowerCase();
  if (!q) return null;

  const coordMatch = trimmed.match(/^\s*(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if (coordMatch) {
    const lat = Math.max(-84.5, Math.min(84.5, Number(coordMatch[1])));
    const lon = ((Number(coordMatch[2]) + 540) % 360) - 180;
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      return {
        name: `座標 (${lat.toFixed(3)}°, ${lon.toFixed(3)}°)`,
        lat,
        lon,
      };
    }
  }

  const landmark = BUILTIN_LANDMARKS.find(
    (lm) =>
      lm.name.toLowerCase().includes(q) ||
      lm.aliases.some((alias) => q.includes(alias.toLowerCase()))
  );
  if (landmark) {
    return {
      name: landmark.name,
      lat: landmark.lat,
      lon: landmark.lon,
    };
  }

  const exactIcao = airports.find((a) => a.icao.toLowerCase() === q);
  if (exactIcao) {
    return {
      name: exactIcao.name,
      icao: exactIcao.icao,
      lat: exactIcao.lat,
      lon: exactIcao.lon,
      runwayHeadingDeg: exactIcao.runwayHeadingDeg,
      elevationMeters: exactIcao.elevationMeters,
    };
  }

  const partial = airports.find(
    (a) =>
      a.name.toLowerCase().includes(q) ||
      a.city.toLowerCase().includes(q) ||
      a.country.toLowerCase().includes(q)
  );
  if (partial) {
    return {
      name: partial.name,
      icao: partial.icao,
      lat: partial.lat,
      lon: partial.lon,
      runwayHeadingDeg: partial.runwayHeadingDeg,
      elevationMeters: partial.elevationMeters,
    };
  }

  return null;
}

export function buildDeterministicRoutePlan(
  origin: AiRouteEndpoint,
  destination: AiRouteEndpoint,
  cruiseSpeedKnots?: number,
  aircraftId?: string
): AiFlightPlan {
  const env = getAutopilotEnvelope(aircraftId);
  const totalDistM = haversineDistanceMeters(origin.lat, origin.lon, destination.lat, destination.lon);
  const rawTrack = bearingDegrees(origin.lat, origin.lon, destination.lat, destination.lon);
  const destHdg = destination.runwayHeadingDeg !== undefined ? destination.runwayHeadingDeg : rawTrack;
  const destElev = destination.elevationMeters ?? 8;

  const requestedCruise = cruiseSpeedKnots ?? env.vCruiseKnots;
  const shortRouteScale = totalDistM < 55000 ? 0.72 : totalDistM < 85000 ? 0.88 : 1.0;
  const cruiseCapKt =
    env.category === 'hypersonic'
      ? 3300
      : env.category === 'attacker'
      ? Math.max(env.vCruiseKnots, 310)
      : 1050;
  const cruiseSpd =
    env.category === 'attacker'
      ? Math.round(Math.min(310, env.vCruiseKnots))
      : Math.round(
          Math.max(env.vClimbKnots, Math.min(cruiseCapKt, requestedCruise * shortRouteScale))
        );

  // Adaptive cruise ceiling based on flight distance & aircraft envelope
  const cruiseAlt =
    totalDistM > 220000
      ? env.cruiseAltMeters
      : totalDistM > 95000
      ? Math.min(env.cruiseAltMeters, Math.max(3600, Math.round(env.cruiseAltMeters * 0.78)))
      : totalDistM > 38000
      ? Math.min(
          env.category === 'attacker' ? env.cruiseAltMeters : 4800,
          Math.max(2200, Math.round(totalDistM * 0.048))
        )
      : Math.max(1200, Math.round(totalDistM * 0.045));

  const waypoints: AiRouteWaypoint[] = [];
  const departDist = Math.min(Math.max(4800, totalDistM * 0.14), 16000);
  const departPt = offsetPointMeters(origin.lat, origin.lon, rawTrack, departDist);

  if (totalDistM > 18000) {
    waypoints.push({
      name: `${origin.icao || 'DEP'}_CLB`,
      lat: departPt.lat,
      lon: departPt.lon,
      altitudeMeters: Math.round(cruiseAlt * 0.58),
      speedKnots:
        env.category === 'hypersonic'
          ? Math.round(Math.min(cruiseSpd, Math.max(env.vClimbKnots * 1.85, 1150)))
          : Math.min(cruiseSpd, env.vClimbKnots),
      phase: 'CLIMB',
    });
  }

  const todLeadM = Math.min(
    totalDistM * (env.category === 'hypersonic' ? 0.36 : 0.38),
    computeTopOfDescentMeters(cruiseAlt, destElev + 780, env.vCruiseTasKnots, {
      decelBufferMult: env.decelBufferMult,
      descentAngleDeg: env.category === 'hypersonic' ? 5.2 : env.category === 'fighter' ? 4.4 : 3.0,
      maxTodMeters:
        env.category === 'hypersonic'
          ? 245000
          : env.category === 'fighter'
          ? 155000
          : env.category === 'attacker'
          ? 85000
          : 225000,
    })
  );
  if (totalDistM > 52000) {
    const midPt = offsetPointMeters(
      origin.lat,
      origin.lon,
      rawTrack,
      Math.max(departDist + 6000, totalDistM - todLeadM)
    );
    waypoints.push({
      name: 'TOD_CRZ',
      lat: midPt.lat,
      lon: midPt.lon,
      altitudeMeters: cruiseAlt,
      speedKnots: cruiseSpd,
      phase: 'CRUISE',
    });
  }

  // Hypersonic momentum deceleration gate on long routes so extreme Mach bleeds smoothly before IAF
  if (env.category === 'hypersonic' && totalDistM > 140000) {
    const decelDistFromDest = Math.min(totalDistM * 0.24, 52000);
    const decelPt = offsetPointMeters(
      origin.lat,
      origin.lon,
      rawTrack,
      Math.max(departDist + 14000, totalDistM - decelDistFromDest)
    );
    waypoints.push({
      name: 'HYP_DECEL',
      lat: decelPt.lat,
      lon: decelPt.lon,
      altitudeMeters: Math.max(destElev + 2600, Math.round(cruiseAlt * 0.25)),
      speedKnots: Math.round(env.vApproachKnots * 1.95),
      phase: 'DESCENT',
    });
  }

  // Approach IAF point behind runway threshold along extended runway centerline
  const approachBackBearing = normalizeHeadingDeg(destHdg + 180);
  const iafDist = Math.min(env.iafDistanceMaxM, Math.max(7500, totalDistM * 0.28));
  const iafPt = offsetPointMeters(destination.lat, destination.lon, approachBackBearing, iafDist);
  const iafAlt = Math.round(destElev + iafDist * ILS_GLIDESLOPE_TAN);
  const iafSpdMax = env.category === 'hypersonic' ? 320 : 225;
  waypoints.push({
    name: `${destination.icao || 'DEST'}_IAF`,
    lat: iafPt.lat,
    lon: iafPt.lon,
    altitudeMeters: iafAlt,
    speedKnots: Math.max(
      Math.round(env.vApproachKnots * 1.24),
      Math.min(iafSpdMax, Math.round(env.vApproachKnots * 1.42))
    ),
    phase: 'APPROACH',
  });

  // Final Runway Threshold point
  waypoints.push({
    name: `${destination.icao || 'DEST'}_RWY`,
    lat: destination.lat,
    lon: destination.lon,
    altitudeMeters: destElev,
    speedKnots: env.vApproachKnots,
    phase: 'LANDING',
  });

  const distKm = Math.round(totalDistM / 1000);
  const displayCruiseKt = env.category === 'attacker' ? env.vCruiseTasKnots : cruiseSpd;
  return {
    id: `plan-${Date.now()}`,
    origin,
    destination,
    waypoints,
    briefing: `${env.profileLabel} · ${origin.name} → ${destination.name}（${distKm} km · 巡航 ${cruiseAlt} m / M${env.cruiseMach.toFixed(2)} ${displayCruiseKt} KT · ILS 3° 進場）`,
    aiBuildings: [],
    activeWaypointIndex: 0,
    phase: 'TAKEOFF',
    statusLabel: `${env.profileLabel} · 自動起飛準備`,
  };
}

export interface AutonomousGuidanceCommand {
  category: AutopilotCategory;
  profileLabel: string;
  strategyBadge: string;
  targetHeadingDeg: number;
  targetAltitudeMeters: number;
  targetSpeedKnots: number;
  targetMach?: number;
  targetPitchDeg?: number;
  desiredGearDown: boolean;
  desiredFlapsLevel: number;
  desiredBrakes: boolean;
  desiredAirbrake: boolean;
  desiredReverseThrust: boolean;
  maxBankDeg: number;
  maxClimbPitchDeg: number;
  maxDescentPitchDeg: number;
  phase: FlightPhase;
  subPhase: string;
  nextWaypointIndex: number;
  remainingDistanceMeters: number;
  etaSeconds: number;
  statusLabel: string;
  completed: boolean;
}

export interface AutonomousGuidanceOptions {
  aircraftId?: string;
  unlimitedLimits?: boolean;
}

export interface AutopilotOverrideDecision {
  disengageAp: boolean;
  releaseSpeedHold: boolean;
  reason: 'STICK_OVERRIDE' | 'THROTTLE_OVERRIDE' | null;
}

export function evaluateAutopilotManualOverride(params: {
  enabled: boolean;
  routeActive?: boolean;
  pitchInput: number;
  rollInput: number;
  yawInput?: number;
  manualThrottleDelta?: number;
  isOnGround?: boolean;
}): AutopilotOverrideDecision {
  if (!params.enabled) {
    return { disengageAp: false, releaseSpeedHold: false, reason: null };
  }
  const stickActive =
    Math.abs(params.pitchInput) > 0.14 ||
    Math.abs(params.rollInput) > 0.14 ||
    (Boolean(params.isOnGround) && Math.abs(params.yawInput ?? 0) > 0.35);

  if (stickActive) {
    return {
      disengageAp: true,
      releaseSpeedHold: true,
      reason: 'STICK_OVERRIDE',
    };
  }

  if (Math.abs(params.manualThrottleDelta ?? 0) > 0.045) {
    return {
      disengageAp: false,
      releaseSpeedHold: true,
      reason: 'THROTTLE_OVERRIDE',
    };
  }

  return { disengageAp: false, releaseSpeedHold: false, reason: null };
}

export interface AutonomousGuidanceFlightInput {
  latitude: number;
  longitude: number;
  altitudeMeters: number;
  speedKnots: number;
  headingDeg: number;
  isOnGround: boolean;
  gearDown: boolean;
  flapsLevel: number;
  speedKmh?: number;
  iasKnots?: number;
  tasKnots?: number;
  tasMs?: number;
  mach?: number;
  vsiFpm?: number;
  windSpeedKnots?: number;
  windDirectionDeg?: number;
  groundElevationMeters?: number;
  thermalGlowIntensity?: number;
  plasmaHeatIntensity?: number;
}

export function computeAutonomousGuidance(
  state: AutonomousGuidanceFlightInput | FlightState,
  plan: AiFlightPlan,
  options?: AutonomousGuidanceOptions
): AutonomousGuidanceCommand {
  const baseEnv = getAutopilotEnvelope(options?.aircraftId);
  const unlimitedLimits = Boolean(options?.unlimitedLimits);
  const env = unlimitedLimits
    ? {
        ...baseEnv,
        maxBankDeg: Math.max(baseEnv.maxBankDeg, 75),
        maxClimbPitchDeg: Math.max(baseEnv.maxClimbPitchDeg, 45),
        maxDescentPitchDeg: Math.min(baseEnv.maxDescentPitchDeg, -35),
      }
    : baseEnv;
  const wps = plan.waypoints;
  if (!wps || wps.length === 0) {
    return {
      category: env.category,
      profileLabel: env.profileLabel,
      strategyBadge: env.strategyBadge,
      targetHeadingDeg: state.headingDeg,
      targetAltitudeMeters: state.altitudeMeters,
      targetSpeedKnots: env.vCruiseTasKnots,
      targetMach: env.cruiseMach,
      desiredGearDown: state.gearDown,
      desiredFlapsLevel: state.flapsLevel,
      desiredBrakes: false,
      desiredAirbrake: false,
      desiredReverseThrust: false,
      maxBankDeg: env.maxBankDeg,
      maxClimbPitchDeg: env.maxClimbPitchDeg,
      maxDescentPitchDeg: env.maxDescentPitchDeg,
      phase: 'COMPLETED',
      subPhase: 'HOLD',
      nextWaypointIndex: 0,
      remainingDistanceMeters: 0,
      etaSeconds: 0,
      statusLabel: '航線完成',
      completed: true,
    };
  }

  let wpIdx = Math.max(0, Math.min(wps.length - 1, plan.activeWaypointIndex));
  const finalWp = wps[wps.length - 1];
  const destElev = plan.destination.elevationMeters ?? finalWp.altitudeMeters ?? 0;
  const runwayHdg =
    plan.destination.runwayHeadingDeg !== undefined
      ? plan.destination.runwayHeadingDeg
      : bearingDegrees(state.latitude, state.longitude, finalWp.lat, finalWp.lon);
  const isFinalLeg = wpIdx === wps.length - 1;

  const speedKmhSafe =
    typeof state.speedKmh === 'number' && Number.isFinite(state.speedKmh)
      ? state.speedKmh
      : state.speedKnots * 1.852;
  const groundSpeedMs = Math.max(12, speedKmhSafe / 3.6);
  const tasMs = Math.max(45, state.tasMs ?? groundSpeedMs);
  const tasKnots =
    typeof state.tasKnots === 'number' && Number.isFinite(state.tasKnots)
      ? state.tasKnots
      : tasMs * 1.943844;
  const iasKnots = state.iasKnots ?? state.speedKnots;
  const windSpdKt = state.windSpeedKnots ?? 0;
  const windDirDeg = state.windDirectionDeg ?? 0;
  const thermalLoad = Math.max(
    state.thermalGlowIntensity ?? 0,
    state.plasmaHeatIntensity ?? 0
  );

  let activeWp = wps[wpIdx];
  let distToWp = haversineDistanceMeters(state.latitude, state.longitude, activeWp.lat, activeWp.lon);
  const distToDest = haversineDistanceMeters(state.latitude, state.longitude, finalWp.lat, finalWp.lon);

  // Compute incoming leg bearing for LNAV cross-track + profile-scaled lead-turn anticipation
  const prevRef =
    wpIdx > 0
      ? wps[wpIdx - 1]
      : { lat: plan.origin.lat, lon: plan.origin.lon };
  const legBearing = bearingDegrees(prevRef.lat, prevRef.lon, activeWp.lat, activeWp.lon);
  const directBearing = bearingDegrees(state.latitude, state.longitude, activeWp.lat, activeWp.lon);

  // Fly-By Lead Turn transition on intermediate waypoints (scaled by aircraft category & momentum)
  if (!isFinalLeg) {
    const nextWp = wps[wpIdx + 1];
    const outgoingBearing = bearingDegrees(activeWp.lat, activeWp.lon, nextWp.lat, nextWp.lon);
    const leadDist = computeLeadTurnDistanceMeters(
      groundSpeedMs,
      legBearing,
      outgoingBearing,
      env.maxBankDeg,
      {
        anticipationMult: env.leadTurnAnticipationMult,
        maxLeadMeters: env.maxLeadTurnMeters,
      }
    );
    const passedWaypointPlane =
      Math.abs(signedAngleDiffDeg(directBearing, legBearing)) > 98 &&
      distToWp < Math.max(leadDist * 1.45, 18000);
    if (distToWp <= leadDist || passedWaypointPlane) {
      wpIdx = wpIdx + 1;
      activeWp = wps[wpIdx];
      distToWp = haversineDistanceMeters(state.latitude, state.longitude, activeWp.lat, activeWp.lon);
    }
  }

  // Remaining route distance
  let remainingDistanceMeters = distToWp;
  for (let i = wpIdx; i < wps.length - 1; i++) {
    remainingDistanceMeters += haversineDistanceMeters(wps[i].lat, wps[i].lon, wps[i + 1].lat, wps[i + 1].lon);
  }
  const etaSeconds = remainingDistanceMeters / Math.max(45, groundSpeedMs);

  // =========================================================================
  // 1. STAGED AUTOMATIC TAKEOFF (RUNWAY_ROLL -> ROTATE -> CLIMB_OUT)
  // =========================================================================
  const distFromOrigin = haversineDistanceMeters(state.latitude, state.longitude, plan.origin.lat, plan.origin.lon);
  const originDepartureHeading = bearingDegrees(plan.origin.lat, plan.origin.lon, wps[0].lat, wps[0].lon);

  if (state.isOnGround && wpIdx === 0 && distFromOrigin < 4800) {
    const readyToRotate = iasKnots >= env.vRotateKnots;
    const rawRwyHdg = plan.origin.runwayHeadingDeg ?? originDepartureHeading;
    const alignDiff = Math.abs(signedAngleDiffDeg(rawRwyHdg, state.headingDeg));
    const rwyTrack = alignDiff < 32 ? rawRwyHdg : originDepartureHeading;

    return {
      category: env.category,
      profileLabel: env.profileLabel,
      strategyBadge: env.strategyBadge,
      targetHeadingDeg: rwyTrack,
      targetAltitudeMeters: Math.max(activeWp.altitudeMeters, 1500),
      targetSpeedKnots: Math.max(env.vClimbKnots, activeWp.speedKnots),
      targetPitchDeg: readyToRotate ? env.takeoffRotatePitchDeg : 0.4,
      desiredGearDown: true,
      desiredFlapsLevel: env.takeoffFlapsLevel,
      desiredBrakes: false,
      desiredAirbrake: false,
      desiredReverseThrust: false,
      maxBankDeg: 10,
      maxClimbPitchDeg: env.maxClimbPitchDeg,
      maxDescentPitchDeg: env.maxDescentPitchDeg,
      phase: 'TAKEOFF',
      subPhase: readyToRotate ? 'ROTATE' : 'RUNWAY_ROLL',
      nextWaypointIndex: wpIdx,
      remainingDistanceMeters,
      etaSeconds,
      statusLabel: readyToRotate
        ? `🛫 VR ${env.vRotateKnots}KT 離地抬輪 (${env.takeoffRotatePitchDeg.toFixed(1)}°)`
        : env.category === 'airliner'
        ? `🛫 FLEX/TOGA 跑道平穩滑跑 (${Math.round(iasKnots)} / VR ${env.vRotateKnots} KT)`
        : `🛫 跑道全推加速滑跑 (${Math.round(iasKnots)} / VR ${env.vRotateKnots} KT)`,
      completed: false,
    };
  }

  const groundElevRaw = (state as AutonomousGuidanceFlightInput).groundElevationMeters;
  const terrainFloorElev =
    typeof groundElevRaw === 'number' && Number.isFinite(groundElevRaw) ? groundElevRaw : 0;

  // Positive-rate initial climbout cleanup
  if (
    !state.isOnGround &&
    wpIdx === 0 &&
    distFromOrigin < 12000 &&
    state.altitudeMeters < terrainFloorElev + 650
  ) {
    const aglMeters = state.altitudeMeters - terrainFloorElev;
    const positiveRate = (state.vsiFpm ?? 0) > 250 && aglMeters > 22;
    const gearUp = positiveRate ? false : state.gearDown;
    const flapsUpThreshold = env.category === 'airliner' ? 210 : 165;
    const flapsUp =
      aglMeters > flapsUpThreshold && iasKnots > env.vRotateKnots + (env.category === 'airliner' ? 44 : 38)
        ? 0
        : state.flapsLevel;
    const windCorr = computeWindCorrectedHeadingDeg(directBearing, tasMs, windSpdKt, windDirDeg);

    return {
      category: env.category,
      profileLabel: env.profileLabel,
      strategyBadge: env.strategyBadge,
      targetHeadingDeg: windCorr.headingDeg,
      targetAltitudeMeters: Math.max(activeWp.altitudeMeters, terrainFloorElev + Math.max(550, env.terrainClearanceM)),
      targetSpeedKnots: Math.max(env.vClimbKnots, activeWp.speedKnots),
      targetPitchDeg: env.takeoffRotatePitchDeg + (env.category === 'airliner' ? 0.8 : 1.2),
      desiredGearDown: gearUp,
      desiredFlapsLevel: flapsUp,
      desiredBrakes: false,
      desiredAirbrake: false,
      desiredReverseThrust: false,
      maxBankDeg: Math.min(env.category === 'airliner' ? 18 : 24, env.maxBankDeg),
      maxClimbPitchDeg: env.maxClimbPitchDeg,
      maxDescentPitchDeg: env.maxDescentPitchDeg,
      phase: 'CLIMB',
      subPhase: positiveRate ? 'POSITIVE_RATE_CLEANUP' : 'INITIAL_CLIMB',
      nextWaypointIndex: wpIdx,
      remainingDistanceMeters,
      etaSeconds,
      statusLabel: !gearUp
        ? `🛫 正爬升收輪 (${Math.round(state.altitudeMeters)} m · ${Math.round(iasKnots)} KT)`
        : `🛫 離地爬升中 (${Math.round(state.altitudeMeters)} m)`,
      completed: false,
    };
  }

  // =========================================================================
  // 2. FINAL APPROACH, 3° ILS LOCALIZER/GLIDESLOPE, FLARE & ROLLOUT
  //    (Non-runway landmarks complete cleanly on overflight)
  // =========================================================================
  const hasRunwayDestination = plan.destination.runwayHeadingDeg !== undefined;
  if (!hasRunwayDestination && wpIdx === wps.length - 1 && distToDest < 1200) {
    return {
      category: env.category,
      profileLabel: env.profileLabel,
      strategyBadge: env.strategyBadge,
      targetHeadingDeg: state.headingDeg,
      targetAltitudeMeters: Math.max(550, state.altitudeMeters),
      targetSpeedKnots: env.vCruiseKnots,
      desiredGearDown: false,
      desiredFlapsLevel: 0,
      desiredBrakes: false,
      desiredAirbrake: false,
      desiredReverseThrust: false,
      maxBankDeg: env.maxBankDeg,
      maxClimbPitchDeg: env.maxClimbPitchDeg,
      maxDescentPitchDeg: env.maxDescentPitchDeg,
      phase: 'COMPLETED',
      subPhase: 'OVERFLIGHT_COMPLETE',
      nextWaypointIndex: wpIdx,
      remainingDistanceMeters: 0,
      etaSeconds: 0,
      statusLabel: `✅ 已抵達目標空域：${plan.destination.name}`,
      completed: true,
    };
  }

  const onFinalOrLandingPhase =
    hasRunwayDestination &&
    (wpIdx === wps.length - 1 || (activeWp.phase === 'APPROACH' && distToDest < env.approachCaptureRadiusM + 2000));

  if (onFinalOrLandingPhase && distToDest < env.approachCaptureRadiusM) {
    // Ground Rollout after touchdown
    if (state.isOnGround && wpIdx === wps.length - 1) {
      const stopComplete = state.speedKnots <= 10;
      const useReversers = env.hasThrustReverser && state.speedKnots > 36 && !stopComplete;
      const deploySpoilers = state.speedKnots > 14 && !stopComplete;

      return {
        category: env.category,
        profileLabel: env.profileLabel,
        strategyBadge: env.strategyBadge,
        targetHeadingDeg: runwayHdg,
        targetAltitudeMeters: destElev,
        targetSpeedKnots: 0,
        targetPitchDeg: 0,
        desiredGearDown: true,
        desiredFlapsLevel: stopComplete ? 0 : 3,
        desiredBrakes: true,
        desiredAirbrake: deploySpoilers,
        desiredReverseThrust: useReversers,
        maxBankDeg: 8,
        maxClimbPitchDeg: 4,
        maxDescentPitchDeg: -4,
        phase: stopComplete ? 'COMPLETED' : 'LANDING',
        subPhase: stopComplete ? 'PARKED' : useReversers ? 'REVERSER_ROLLOUT' : 'BRAKE_ROLLOUT',
        nextWaypointIndex: wpIdx,
        remainingDistanceMeters: 0,
        etaSeconds: 0,
        statusLabel: stopComplete
          ? `✅ 已安全降落並完全煞停於 ${plan.destination.icao || plan.destination.name}`
          : useReversers
          ? `🛬 觸地擾流板 + 反推力煞車減速中 (${Math.round(state.speedKnots)} KT)`
          : `🛬 觸地跑道對中煞車滾行 (${Math.round(state.speedKnots)} KT)`,
        completed: stopComplete,
      };
    }

    // 3° ILS Localizer + Glideslope tracking
    const { alongMeters, crossMeters } = computeCrossTrackMeters(
      state.latitude,
      state.longitude,
      finalWp.lat,
      finalWp.lon,
      runwayHdg
    );
    const distBeforeThreshold = Math.max(0, -alongMeters);
    const useLocCenterline = distBeforeThreshold > 280 && Math.abs(crossMeters) < 4600 && alongMeters < 150;
    const maxLocInterceptDeg = distBeforeThreshold < 1800 ? 15 : env.category === 'airliner' ? 24 : 28;
    const locCorrectionDeg = useLocCenterline
      ? Math.max(
          -maxLocInterceptDeg,
          Math.min(
            maxLocInterceptDeg,
            -Math.atan2(crossMeters, Math.max(950, distBeforeThreshold * 0.42)) * RAD2DEG
          )
        )
      : 0;
    const desiredTrack = useLocCenterline
      ? normalizeHeadingDeg(runwayHdg + locCorrectionDeg)
      : directBearing;

    const windCorr = computeWindCorrectedHeadingDeg(desiredTrack, tasMs, windSpdKt, windDirDeg);

    // 3° Glideslope elevation profile with terrain clearance floor prior to final fix
    const gsHeightAboveThreshold = Math.min(env.category === 'hypersonic' ? 1250 : 950, distBeforeThreshold * ILS_GLIDESLOPE_TAN);
    const gsRawAlt = destElev + gsHeightAboveThreshold;
    const gsTargetAlt =
      distToDest >= 4200 ? Math.max(gsRawAlt, terrainFloorElev + (env.category === 'attacker' ? 180 : 120)) : gsRawAlt;

    // Aircraft-category staged Flaps (1 -> 2 -> 3) & Landing Gear extension
    const flapsStage2Dist = env.category === 'airliner' ? 15500 : env.category === 'hypersonic' ? 16500 : 13500;
    const flapsStage3Dist = env.category === 'airliner' ? 9800 : env.category === 'hypersonic' ? 10500 : 8500;
    const desiredFlapsLevel =
      distToDest < flapsStage3Dist || iasKnots < env.vApproachKnots * 1.18
        ? 3
        : distToDest < flapsStage2Dist || iasKnots < env.vApproachKnots * 1.32
        ? 2
        : 1;
    const gearDownDist = env.category === 'airliner' ? 11800 : 10500;
    const desiredGearDown = distToDest < gearDownDist || state.altitudeMeters < destElev + 720;

    // Target approach airspeed decelerates cleanly by aircraft envelope
    const outerAppFactor = env.category === 'hypersonic' ? 1.46 : env.category === 'airliner' ? 1.34 : 1.30;
    const midAppFactor = env.category === 'hypersonic' ? 1.18 : 1.12;
    const approachTargetSpd =
      distToDest > 12500
        ? Math.round(env.vApproachKnots * outerAppFactor)
        : distToDest > 4500
        ? Math.round(env.vApproachKnots * midAppFactor)
        : env.vApproachKnots;

    const heightAboveRwy = state.altitudeMeters - destElev;
    const inFlareWindow = !state.isOnGround && heightAboveRwy <= env.flareAltitudeM && distToDest < 2600;
    const speedExcessKt = iasKnots - approachTargetSpd;
    const wantAirbrakeInApp =
      !inFlareWindow && speedExcessKt > Math.min(26, env.airbrakeExcessKt) && heightAboveRwy > 105;

    if (inFlareWindow) {
      return {
        category: env.category,
        profileLabel: env.profileLabel,
        strategyBadge: env.strategyBadge,
        targetHeadingDeg: windCorr.headingDeg,
        targetAltitudeMeters: Math.max(destElev, 1),
        targetSpeedKnots: Math.max(75, env.vTouchdownKnots - 14),
        targetPitchDeg: env.flarePitchDeg,
        desiredGearDown: true,
        desiredFlapsLevel: 3,
        desiredBrakes: false,
        desiredAirbrake: false,
        desiredReverseThrust: false,
        maxBankDeg: 8,
        maxClimbPitchDeg: 8,
        maxDescentPitchDeg: -4,
        phase: 'LANDING',
        subPhase: 'FLARE',
        nextWaypointIndex: wpIdx,
        remainingDistanceMeters,
        etaSeconds,
        statusLabel: `🛬 ILS 拉平接地 FLARE (${Math.round(state.altitudeMeters)} m · ${Math.round(iasKnots)} KT)`,
        completed: false,
      };
    }

    // Glideslope FPA command (VSI-damped around -3.0 deg to prevent glideslope porpoising)
    const altErrM = gsTargetAlt - state.altitudeMeters;
    const curVsiMs = ((state.vsiFpm ?? 0) * 0.3048) / 60;
    const desiredVsiMs = Math.max(-18, Math.min(6, -tasMs * ILS_GLIDESLOPE_TAN + altErrM * 0.24));
    const vsiDampDeg =
      typeof state.vsiFpm === 'number' && Number.isFinite(state.vsiFpm)
        ? Math.max(-3.0, Math.min(3.0, ((desiredVsiMs - curVsiMs) / Math.max(45, tasMs)) * RAD2DEG * 0.65))
        : 0;
    const gsFpaDeg = Math.max(-6.8, Math.min(3.2, -ILS_GLIDESLOPE_DEG + altErrM * 0.024 + vsiDampDeg));
    const speedRatio = Math.max(0.7, env.vApproachKnots / Math.max(90, iasKnots));
    const approachPitchDeg = Math.max(-6.5, Math.min(7.5, gsFpaDeg + 2.6 * speedRatio));

    return {
      category: env.category,
      profileLabel: env.profileLabel,
      strategyBadge: env.strategyBadge,
      targetHeadingDeg: windCorr.headingDeg,
      targetAltitudeMeters: gsTargetAlt,
      targetSpeedKnots: approachTargetSpd,
      targetPitchDeg: Number(approachPitchDeg.toFixed(2)),
      desiredGearDown,
      desiredFlapsLevel,
      desiredBrakes: false,
      desiredAirbrake: wantAirbrakeInApp,
      desiredReverseThrust: false,
      maxBankDeg:
        distToDest < 2400 ? 12 : distToDest < 5200 ? 18 : Math.min(26, env.maxBankDeg),
      maxClimbPitchDeg: 10,
      maxDescentPitchDeg: env.maxDescentPitchDeg,
      phase: distToDest < 2600 ? 'LANDING' : 'APPROACH',
      subPhase: distToDest < 9000 ? 'ILS_FINAL' : 'ILS_CAPTURE',
      nextWaypointIndex: wpIdx,
      remainingDistanceMeters,
      etaSeconds,
      statusLabel:
        distToDest < 9000
          ? `🛬 ILS 3° 最終進場 (距跑道 ${(distToDest / 1000).toFixed(1)} km · 襟翼${desiredFlapsLevel})`
          : `🧭 ILS 進場截獲 (距跑道 ${(distToDest / 1000).toFixed(1)} km · 偏航修正 ${windCorr.crabAngleDeg >= 0 ? '+' : ''}${windCorr.crabAngleDeg.toFixed(0)}°)`,
      completed: false,
    };
  }

  // =========================================================================
  // 3. EN-ROUTE LNAV + TOP-OF-DESCENT (TOD) + WIND-CRAB + TURN COORDINATION
  // =========================================================================
  const legPos = computeCrossTrackMeters(state.latitude, state.longitude, prevRef.lat, prevRef.lon, legBearing);
  const useLegLnav = distToWp > 3500 && Math.abs(signedAngleDiffDeg(directBearing, legBearing)) < 55;
  const xteGainDist = Math.max(2400, groundSpeedMs * (env.category === 'hypersonic' ? 20 : 16));
  const maxInterceptDeg = env.category === 'airliner' ? 22 : 26;
  const interceptCorrDeg = useLegLnav
    ? Math.max(-maxInterceptDeg, Math.min(maxInterceptDeg, -Math.atan2(legPos.crossMeters, xteGainDist) * RAD2DEG))
    : 0;
  const targetTrackDeg = useLegLnav
    ? normalizeHeadingDeg(legBearing + interceptCorrDeg)
    : directBearing;

  const windCorr = computeWindCorrectedHeadingDeg(targetTrackDeg, tasMs, windSpdKt, windDirDeg);

  // Aircraft & groundspeed-aware TOD calculation: hold full Mach/TAS cruise until TOD deceleration window
  const planTotalDistM = haversineDistanceMeters(plan.origin.lat, plan.origin.lon, finalWp.lat, finalWp.lon);
  const cruiseAltRef = Math.max(activeWp.altitudeMeters, state.altitudeMeters);
  const resolvedEnroute = resolveAutopilotCruiseTarget({
    env,
    phase: activeWp.phase === 'CLIMB' ? 'CLIMB' : 'CRUISE',
    altitudeMeters: cruiseAltRef,
    waypointSpeedKnots: activeWp.speedKnots,
    remainingDistanceMeters,
    thermalLoad,
  });

  const maxCategoryTodM =
    env.category === 'hypersonic'
      ? Math.min(250000, Math.max(125000, 95000 + groundSpeedMs * 112))
      : env.category === 'fighter'
      ? Math.min(155000, Math.max(70000, 52000 + groundSpeedMs * 135))
      : env.category === 'attacker'
      ? 85000
      : 225000;
  const routeTodFractionCap = Math.max(
    env.approachCaptureRadiusM + 18000,
    planTotalDistM * (env.category === 'hypersonic' ? 0.38 : 0.42)
  );
  const todDistM = Math.min(
    routeTodFractionCap,
    computeTopOfDescentMeters(cruiseAltRef, destElev + 780, resolvedEnroute.targetSpeedKnots, {
      decelBufferMult: env.decelBufferMult,
      descentAngleDeg: env.category === 'hypersonic' ? 5.2 : env.category === 'fighter' ? 4.4 : 3.0,
      groundSpeedMs,
      maxTodMeters: maxCategoryTodM,
    })
  );

  let targetAlt = activeWp.altitudeMeters;
  let phase: FlightPhase = activeWp.phase;
  let subPhase: string = phase;
  let targetSpd = resolvedEnroute.targetSpeedKnots;
  let targetMach: number | undefined = resolvedEnroute.targetMach;

  if (phase === 'DESCENT' || (distToDest <= todDistM && distToDest > env.approachCaptureRadiusM)) {
    phase = 'DESCENT';
    subPhase = activeWp.name === 'HYP_DECEL' ? 'HYP_DECEL' : 'TOD_DESCENT';
    const todDescentTan = Math.tan(
      (env.category === 'hypersonic' ? 5.2 : env.category === 'fighter' ? 4.4 : ILS_GLIDESLOPE_DEG) * DEG2RAD
    );
    const todProfileAlt = destElev + 780 + Math.max(0, distToDest - 16000) * todDescentTan;
    targetAlt = Math.min(targetAlt, Math.max(destElev + 780, todProfileAlt));

    const todFloorSpd = Math.round(env.vApproachKnots * (env.category === 'hypersonic' ? 1.55 : 1.45));
    const todSpanM = Math.max(12000, todDistM - env.approachCaptureRadiusM);
    const todProgress = Math.max(0, Math.min(1, (distToDest - env.approachCaptureRadiusM) / todSpanM));
    const cruiseTopKt = Math.max(todFloorSpd + 40, resolvedEnroute.targetSpeedKnots);
    const steppedSpd = Math.round(todFloorSpd + (cruiseTopKt - todFloorSpd) * Math.pow(todProgress, 0.82));
    const wpGateBlend =
      activeWp.phase === 'DESCENT' && distToWp < 32000
        ? Math.max(0, Math.min(1, (32000 - distToWp) / 24000))
        : 0;
    const gateCappedSpd =
      activeWp.phase === 'DESCENT'
        ? Math.min(steppedSpd, Math.max(todFloorSpd, activeWp.speedKnots))
        : steppedSpd;
    targetSpd = Math.round(steppedSpd + (gateCappedSpd - steppedSpd) * wpGateBlend);
    targetMach = undefined;
  } else if (phase === 'CLIMB') {
    const climbTarget = resolveAutopilotCruiseTarget({
      env,
      phase: 'CLIMB',
      altitudeMeters: state.altitudeMeters,
      waypointSpeedKnots: activeWp.speedKnots,
      remainingDistanceMeters,
      thermalLoad,
    });
    targetSpd = climbTarget.targetSpeedKnots;
    targetMach = climbTarget.targetMach;
    if (state.altitudeMeters >= activeWp.altitudeMeters - 260) {
      phase = 'CRUISE';
      subPhase = 'CRUISE_ALT_HOLD';
      const cruiseTarget = resolveAutopilotCruiseTarget({
        env,
        phase: 'CRUISE',
        altitudeMeters: state.altitudeMeters,
        waypointSpeedKnots: activeWp.speedKnots,
        remainingDistanceMeters,
        thermalLoad,
      });
      targetSpd = cruiseTarget.targetSpeedKnots;
      targetMach = cruiseTarget.targetMach;
    }
  } else if (phase === 'APPROACH') {
    targetSpd = activeWp.speedKnots;
    targetMach = undefined;
  }

  // Turn speed coordination during large heading changes to reduce turn radius & eliminate overshoot
  const turnAngleAbs = Math.abs(signedAngleDiffDeg(windCorr.headingDeg, state.headingDeg));
  if (turnAngleAbs > 24 && (phase === 'CRUISE' || phase === 'CLIMB')) {
    const turnBlend = Math.min(1, (turnAngleAbs - 24) / 66);
    const minSafeCruiseKt = Math.round(env.vClimbKnots * 0.92);
    const reducedSpd = Math.round(targetSpd * (1 - (1 - env.turnSpeedReductionRatio) * turnBlend));
    targetSpd = Math.min(targetSpd, Math.max(minSafeCruiseKt, reducedSpd));
    if (targetMach !== undefined) {
      const { speedOfSoundKnots } = computeIsaSpeedAndDensity(state.altitudeMeters);
      targetMach = Number(Math.max(0.45, targetSpd / Math.max(200, speedOfSoundKnots)).toFixed(3));
    }
  }

  // En-route terrain clearance floor (extra low-alt safety margin for A-10 CAS)
  const enrouteTerrainFloor =
    terrainFloorElev + (phase === 'DESCENT' ? Math.max(420, env.terrainClearanceM - 160) : env.terrainClearanceM);
  targetAlt = Math.max(targetAlt, enrouteTerrainFloor);

  // High-altitude thin-air bank limit tapering (> 16 km) keeps stratospheric/suborbital turns smooth
  const highAltBankCap = unlimitedLimits
    ? env.maxBankDeg
    : state.altitudeMeters > 16000
    ? Math.max(22, env.maxBankDeg - (state.altitudeMeters - 16000) / 2200)
    : env.maxBankDeg;

  const speedExcess = Math.max(iasKnots - targetSpd, tasKnots - targetSpd);
  const wantAirbrake =
    phase === 'DESCENT' && speedExcess > env.airbrakeExcessKt && state.altitudeMeters > terrainFloorElev + 550;
  const distKm = (remainingDistanceMeters / 1000).toFixed(1);
  const etaMin = Math.max(1, Math.round(etaSeconds / 60));

  const phaseText =
    phase === 'CLIMB'
      ? '爬升前往'
      : phase === 'DESCENT'
      ? 'TOD 下降中'
      : phase === 'APPROACH'
      ? '進場定位'
      : 'LNAV 巡航';

  return {
    category: env.category,
    profileLabel: env.profileLabel,
    strategyBadge: env.strategyBadge,
    targetHeadingDeg: windCorr.headingDeg,
    targetAltitudeMeters: targetAlt,
    targetSpeedKnots: targetSpd,
    targetMach,
    desiredGearDown: false,
    desiredFlapsLevel:
      state.altitudeMeters < terrainFloorElev + 320 && iasKnots < env.vRotateKnots + 30
        ? env.takeoffFlapsLevel
        : 0,
    desiredBrakes: false,
    desiredAirbrake: wantAirbrake,
    desiredReverseThrust: false,
    maxBankDeg: Math.round(highAltBankCap),
    maxClimbPitchDeg: env.maxClimbPitchDeg,
    maxDescentPitchDeg: env.maxDescentPitchDeg,
    phase,
    subPhase,
    nextWaypointIndex: wpIdx,
    remainingDistanceMeters,
    etaSeconds,
    statusLabel: `✈️ ${phaseText} ${activeWp.name} · 剩餘 ${distKm} km (~${etaMin} 分)`,
    completed: false,
  };
}
