import * as THREE from 'three';
import { AircraftConfig, AircraftUpgradeLevel, FlightInputs, FlightState, StickSensitivity } from '../types/flight';
import { AirportInfo, AutopilotState } from '../types/geofs';
import { latLonToVector3 } from '../models/runwayModel';
import {
  isPointOnPavedAirportSurface,
  sampleProceduralTerrainElevation,
  sampleRenderedTileSurface,
} from '../models/terrainElevation';
import {
  applyWaterSurfaceHydrodynamics,
  evaluateWaterSurfaceState,
} from '../models/oceanWater';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import {
  AirframeContactPoint,
  computeGearTireDropProfile,
  computeTailstrikePitchLimitRad,
  getAircraftProfile,
} from '../data/aircraftConfigs';
import { computePlasmaHeatIntensity } from '../models/sr72Darkstar';
import {
  computeAeroBuffet,
  computeAeroLiftCurve,
  computeAeroMomentsAndStability,
  computeAirflowAngles,
  computeBrakeThermalStep,
  computeDragPolar,
  computeDynamicPressure,
  computeEffectiveAspectRatio,
  computeEffectiveWingspanMeters,
  computeGroundEffect,
  computeHypersonicStagnationHeat,
  computeMachTrimTuckRadS,
  computePropulsionThrustFactor,
  computeRcsControlBlend,
  createComponentAeroScratch,
  evaluateComponentAerodynamics,
  getAircraftAeroPolar,
  getAircraftBrakeSpec,
  getAircraftStructuralGLimits,
  stepAeroThermalState,
  stepRigidBodyAngularRates,
} from './aerodynamics';
import { getAutopilotEnvelope } from './aiAutopilot';
import { DynamicWindSample, stepAirframeIcing } from './weatherSystem';
import {
  SAFE_FINITE_MAX_G,
  SAFE_FINITE_MAX_RATE_RAD_S,
  SAFE_FINITE_MAX_SPEED_MS,
  finiteOr,
} from '../utils/flightLimits';

export type TerrainHeightFn = (latDeg: number, lonDeg: number) => number;
export type ExternalSurfaceProvider = (
  latDeg: number,
  lonDeg: number
) => { elevationMeters: number; dhNorth: number; dhEast: number } | null;

export const EARTH_RADIUS = 6371000; // True 1:1 Earth radius in meters (1 Three.js unit = 1 meter)
export const MIN_ALTITUDE = 2.0; // Landing gear wheel-to-ground clearance (meters)
export const ATMOSPHERE_ALTITUDE_METERS = 100000; // 100 km Kármán line atmosphere boundary
export const MAX_ALTITUDE = 120000; // Sub-orbital climb envelope up to 120 km (atmosphere ends at 100 km)
export const SEA_LEVEL_DENSITY = 1.225; // kg/m^3 (ISA sea level)

export interface AtmosphereSample {
  temperatureK: number;
  pressurePa: number;
  densityKgM3: number;
  densityRatio: number; // rho / rho0
  speedOfSoundMs: number;
}

const ISA_G0 = 9.80665;
const ISA_R = 287.05287;
const ISA_GAMMA = 1.4;

interface IsaLayerDef {
  hBase: number; // Geopotential base altitude (m)
  tBase: number; // Base temperature (K)
  lapse: number; // dT/dH (K/m)
  pBase: number; // Precomputed continuous base pressure (Pa)
}

// US Standard Atmosphere / ISA 1976 multi-layer definitions (0..84.852 km geopotential + lower thermosphere to 100 km)
const ISA_LAYERS: IsaLayerDef[] = (() => {
  const specs = [
    { hBase: 0, hTop: 11000, lapse: -0.0065 },       // Troposphere
    { hBase: 11000, hTop: 20000, lapse: 0.0 },       // Tropopause / Lower Stratosphere
    { hBase: 20000, hTop: 32000, lapse: 0.001 },     // Mid Stratosphere
    { hBase: 32000, hTop: 47000, lapse: 0.0028 },    // Upper Stratosphere
    { hBase: 47000, hTop: 51000, lapse: 0.0 },       // Stratopause
    { hBase: 51000, hTop: 71000, lapse: -0.0028 },   // Lower Mesosphere
    { hBase: 71000, hTop: 84852, lapse: -0.002 },    // Upper Mesosphere
    { hBase: 84852, hTop: 100000, lapse: 0.0018 },   // Lower Thermosphere taper to Kármán line
  ];
  const layers: IsaLayerDef[] = [];
  let curT = 288.15;
  let curP = 101325;
  for (const s of specs) {
    layers.push({ hBase: s.hBase, tBase: curT, lapse: s.lapse, pBase: curP });
    const dh = s.hTop - s.hBase;
    if (s.lapse === 0) {
      curP *= Math.exp((-ISA_G0 * dh) / (ISA_R * curT));
    } else {
      const nextT = curT + s.lapse * dh;
      curP *= Math.pow(nextT / curT, -ISA_G0 / (ISA_R * s.lapse));
      curT = nextT;
    }
  }
  return layers;
})();

// International Standard Atmosphere (ISA 1976) model with geopotential altitude extending continuously to 100 km Kármán line
export function computeAtmosphere(altitudeMeters: number): AtmosphereSample {
  const safeAlt = Number.isFinite(altitudeMeters) ? altitudeMeters : 0;
  const hGeom = Math.max(0, Math.min(ATMOSPHERE_ALTITUDE_METERS, safeAlt));
  // Convert geometric altitude to geopotential altitude H = (R_E * h) / (R_E + h)
  const hGeopot = (EARTH_RADIUS * hGeom) / (EARTH_RADIUS + hGeom);

  let layer = ISA_LAYERS[ISA_LAYERS.length - 1];
  for (let i = ISA_LAYERS.length - 1; i >= 0; i--) {
    if (hGeopot >= ISA_LAYERS[i].hBase) {
      layer = ISA_LAYERS[i];
      break;
    }
  }

  const dh = hGeopot - layer.hBase;
  const tempK = layer.tBase + layer.lapse * dh;
  const pressureBasePa =
    layer.lapse === 0
      ? layer.pBase * Math.exp((-ISA_G0 * dh) / (ISA_R * layer.tBase))
      : layer.pBase * Math.pow(tempK / layer.tBase, -ISA_G0 / (ISA_R * layer.lapse));

  // Beyond 100 km Kármán line, atmospheric density tapers smoothly to near-vacuum floor
  const karmanFade =
    safeAlt > ATMOSPHERE_ALTITUDE_METERS
      ? Math.exp(-(safeAlt - ATMOSPHERE_ALTITUDE_METERS) / 5000)
      : 1.0;
  const pressurePa = pressureBasePa * karmanFade;
  const densityKgM3 = Math.max(1e-6, (pressureBasePa / (ISA_R * tempK)) * karmanFade);
  const speedOfSoundMs = Math.sqrt(ISA_GAMMA * ISA_R * tempK);

  return {
    temperatureK: tempK,
    pressurePa,
    densityKgM3,
    densityRatio: densityKgM3 / SEA_LEVEL_DENSITY,
    speedOfSoundMs,
  };
}

export interface AltitudeWindSample {
  speedMs: number;
  speedKnots: number;
  directionDeg: number; // Meteorological FROM direction in degrees [0..359]
  eastMs: number;       // Blowing toward East (+u)
  northMs: number;      // Blowing toward North (+v)
  jetStreamFactor: number; // 0..1 intensity of tropopause jet core (~9–13 km)
  uvOffsetPerSec: { u: number; v: number };
}

export interface WeatherPhysicsControl {
  windOverride?: AltitudeWindSample | DynamicWindSample;
  runwayFrictionMult?: number;
  cloudDensity?: number;
  inCloudFactor?: number;
  precipitationType?: 'none' | 'rain' | 'storm' | 'snow';
  precipitationIntensity?: number;
  windGustKnots?: number;
  windShearIntensity?: number;
  verticalDraftMs?: number;
  antiIceEnabled?: boolean;
  visibilityMeters?: number;
}

// Physically grounded atmospheric altitude wind profile:
// boundary-layer Ekman friction near surface -> steady mid-tropospheric flow -> 11km Tropopause Jet Stream -> stratospheric taper
export function computeAltitudeWind(
  altitudeMeters: number,
  latitudeDeg: number = 25
): AltitudeWindSample {
  const h = Number.isFinite(altitudeMeters)
    ? Math.max(0, Math.min(ATMOSPHERE_ALTITUDE_METERS, altitudeMeters))
    : 0;
  const absLat = Number.isFinite(latitudeDeg) ? Math.min(90, Math.abs(latitudeDeg)) : 25;

  // Vertical speed profile (m/s)
  const boundaryRatio = 1 - Math.exp(-h / 1100);
  const baseTropoWind = 6.5 + 16.5 * boundaryRatio; // 6.5 m/s surface -> 23 m/s upper troposphere
  const jetDelta = (h - 11000) / 2600;
  const jetStreamFactor = Math.exp(-jetDelta * jetDelta);
  const jetLatitudeScale = 0.35 + 0.65 * Math.sin(Math.min(Math.PI, (absLat / 45) * (Math.PI * 0.5)));
  const jetBoostMs = 31.0 * jetStreamFactor * jetLatitudeScale;

  // Above 16km, wind gradually transitions from jet core to calmer stratospheric zonal flow
  const stratoTaper = h > 15000 ? Math.exp(-(h - 15000) / 28000) * 0.55 + 0.45 : 1.0;
  const speedMs = (baseTropoWind + jetBoostMs) * stratoTaper;

  // Tropical trade easterlies (<20 deg) blend smoothly into mid-latitude prevailing westerlies (>24 deg)
  // Plus realistic Ekman spiral clockwise veering (+22 deg) from ground to free atmosphere
  const ekmanVeerDeg = 22.0 * boundaryRatio;
  const tradeWeight = 1 - THREE.MathUtils.smoothstep(absLat, 16, 26);
  const westerlyFromDeg = 248 + ekmanVeerDeg; // ~248->270 deg (blowing ENE -> E)
  const easterlyFromDeg = 76 + ekmanVeerDeg * 0.6; // ~76->89 deg (blowing WSW -> W)

  // Blend vectors cleanly across subtropical ridge without wrapping artifacts
  const wRad = westerlyFromDeg * THREE.MathUtils.DEG2RAD;
  const eRad = easterlyFromDeg * THREE.MathUtils.DEG2RAD;
  const wEast = -Math.sin(wRad);
  const wNorth = -Math.cos(wRad);
  const eEast = -Math.sin(eRad);
  const eNorth = -Math.cos(eRad);

  const vecEast = THREE.MathUtils.lerp(wEast, eEast, tradeWeight);
  const vecNorth = THREE.MathUtils.lerp(wNorth, eNorth, tradeWeight);
  const vecLen = Math.hypot(vecEast, vecNorth) || 1;
  const unitEast = vecEast / vecLen;
  const unitNorth = vecNorth / vecLen;

  const eastMs = unitEast * speedMs;
  const northMs = unitNorth * speedMs;

  // Meteorological "wind FROM" azimuth
  const toAzimuthDeg = (Math.atan2(unitEast, unitNorth) * THREE.MathUtils.RAD2DEG + 360) % 360;
  const directionDeg = Math.round((toAzimuthDeg + 180) % 360);

  // Subtle cloud UV coordinate velocity per second scaled so surface ~0.0010/s and Jet Stream ~0.0072/s
  // Above 30km air density tapers UV advection smoothly so orbital view stays serene
  const densityVisScale = h > 24000 ? Math.max(0.22, Math.exp(-(h - 24000) / 26000)) : 1.0;
  const uvRate = 0.00014 * densityVisScale;

  return {
    speedMs: Number(speedMs.toFixed(2)),
    speedKnots: Math.round(speedMs * 1.94384),
    directionDeg,
    eastMs: Number(eastMs.toFixed(2)),
    northMs: Number(northMs.toFixed(2)),
    jetStreamFactor: Number(jetStreamFactor.toFixed(3)),
    uvOffsetPerSec: {
      u: eastMs * uvRate,
      v: northMs * uvRate,
    },
  };
}

// Wrap accumulated cloud UV offsets smoothly into [0, 1) to prevent Float32 precision loss
export function accumulateCloudWindUv(
  prevUv: { u: number; v: number },
  wind: AltitudeWindSample,
  dt: number
): { u: number; v: number } {
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.25, dt)) : 0;
  const wrap01 = (val: number) => {
    const mod = val % 1;
    return mod < 0 ? mod + 1 : mod;
  };
  return {
    u: wrap01(prevUv.u + wind.uvOffsetPerSec.u * safeDt),
    v: wrap01(prevUv.v + wind.uvOffsetPerSec.v * safeDt),
  };
}

function smoothstep01(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

// GeoFS-style exponential stick response curve with deadzone so small touches stay calm & accurate
export function shapeStickInput(
  raw: number,
  sensitivity: StickSensitivity = 'standard',
  deadzone: number = 0.07
): number {
  const clamped = Math.max(-1, Math.min(1, raw));
  const abs = Math.abs(clamped);
  if (abs <= deadzone) return 0;

  const sign = Math.sign(clamped);
  const normalized = (abs - deadzone) / (1 - deadzone);

  // Expo weight & authority scale tuned per mode:
  // 'soft': very gentle center for smooth GeoFS cruising & landings
  // 'standard': balanced GeoFS fly-by-wire feel
  // 'sport': crisp aerobatic response
  const config =
    sensitivity === 'soft'
      ? { expo: 0.72, scale: 0.72 }
      : sensitivity === 'sport'
      ? { expo: 0.42, scale: 1.0 }
      : { expo: 0.62, scale: 0.85 };

  const curved = normalized * (1 - config.expo) + Math.pow(normalized, 3) * config.expo;
  return sign * curved * config.scale;
}

// Pure helper: convert Cartesian position on Earth sphere to (lat, lon) in degrees
export function vector3ToLatLon(pos: { x: number; y: number; z: number }): { latitude: number; longitude: number } {
  const len = Math.hypot(pos.x, pos.y, pos.z) || 1;
  const uy = Math.max(-1, Math.min(1, pos.y / len));
  const ux = pos.x / len;
  const uz = pos.z / len;
  const latRad = Math.asin(uy);
  const lonRad = Math.atan2(-uz, ux);
  return {
    latitude: Number((latRad * THREE.MathUtils.RAD2DEG).toFixed(4)),
    longitude: Number((lonRad * THREE.MathUtils.RAD2DEG).toFixed(4)),
  };
}

// Pure helper: spherical Earth great-circle distance (meters) and initial true bearing (deg 0..359)
export function computeNavBearingAndDistance(
  fromLatDeg: number,
  fromLonDeg: number,
  toLatDeg: number,
  toLonDeg: number
): { distanceMeters: number; bearingDeg: number } {
  const phi1 = fromLatDeg * THREE.MathUtils.DEG2RAD;
  const phi2 = toLatDeg * THREE.MathUtils.DEG2RAD;
  const dPhi = (toLatDeg - fromLatDeg) * THREE.MathUtils.DEG2RAD;
  const dLambda = (toLonDeg - fromLonDeg) * THREE.MathUtils.DEG2RAD;

  const a =
    Math.sin(dPhi / 2) * Math.sin(dPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(dLambda / 2) * Math.sin(dLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  const distanceMeters = Math.round(EARTH_RADIUS * c);

  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const bearingDeg = (Math.round(Math.atan2(y, x) * THREE.MathUtils.RAD2DEG) + 360) % 360;

  return { distanceMeters, bearingDeg };
}

// Math scratch vectors to avoid GC in animation loop
const _vForward = new THREE.Vector3();
const _vUp = new THREE.Vector3();
const _vRight = new THREE.Vector3();
const _vGravity = new THREE.Vector3();
const _vLift = new THREE.Vector3();
const _vThrust = new THREE.Vector3();
const _vDrag = new THREE.Vector3();
const _vSideForce = new THREE.Vector3();
const _vPos = new THREE.Vector3();
const _vPostUp = new THREE.Vector3();
const _vSweptPrevPos = new THREE.Vector3();
const _vSweptSample = new THREE.Vector3();
const _vSweptUp = new THREE.Vector3();
const _vTotalAccel = new THREE.Vector3();
const _qRot = new THREE.Quaternion();
const _qGround = new THREE.Quaternion();
const _mat4 = new THREE.Matrix4();
const _tNorthPole = new THREE.Vector3(0, 1, 0);
const _tNorth = new THREE.Vector3();
const _tEast = new THREE.Vector3();
const _tNormal = new THREE.Vector3();
const _tPostNormal = new THREE.Vector3();
const _tSlopeFwd = new THREE.Vector3();
const _tSlopeRight = new THREE.Vector3();
const _tNegFwd = new THREE.Vector3();
const _tAccelTan = new THREE.Vector3();
const _wNorth = new THREE.Vector3();
const _wEast = new THREE.Vector3();
const _vWind = new THREE.Vector3();
const _vAirVel = new THREE.Vector3();
const _vAirDir = new THREE.Vector3();
const _vLiftDir = new THREE.Vector3();
const _vHorizVel = new THREE.Vector3();
const _axisLocalX = new THREE.Vector3(1, 0, 0);
const _axisLocalY = new THREE.Vector3(0, 1, 0);
const _axisLocalZ = new THREE.Vector3(0, 0, 1);

// Zero-GC scratch objects for sub-stepped 6-DOF integration, leveling, autopilot & telemetry
const _vTangent = new THREE.Vector3();
const _lvlFwd = new THREE.Vector3();
const _lvlHoriz = new THREE.Vector3();
const _lvlRight = new THREE.Vector3();
const _lvlNegFwd = new THREE.Vector3();
const _lvlMat = new THREE.Matrix4();
const _lvlQuat = new THREE.Quaternion();
const _telFwdHoriz = new THREE.Vector3();
const _telRightHoriz = new THREE.Vector3();
const _telNorth = new THREE.Vector3();
const _telEast = new THREE.Vector3();
const _telHoriz = new THREE.Vector3();
const _apFwd = new THREE.Vector3();
const _apRight = new THREE.Vector3();
const _apHoriz = new THREE.Vector3();
const _apNorth = new THREE.Vector3();
const _apEast = new THREE.Vector3();
const _apCmdScratch = {
  pitch: 0,
  roll: 0,
  yaw: 0,
  throttle: 0,
  airbrake: false,
};
interface SubstepTelemetry {
  speedKnots: number;
  iasKnots: number;
  tasKnots: number;
  airSpeed: number;
  mach: number;
  justSonicBoom: boolean;
  supercruiseActive: boolean;
  tvcActive: boolean;
  scramjetActive: boolean;
  turbIntensity: number;
  isCivilian: boolean;
  betaDeg: number;
  qKpa: number;
  effectiveCl: number;
  totalCd: number;
  stallBuffet: number;
  densityRatio: number;
  geRatio: number;
  mslMeters: number;
  postTargetAlt: number;
  capabilitiesIsScramjetHypersonic: boolean;
  hasRocketEngine: boolean;
  hasRcsThrusters: boolean;
  rcsActive: boolean;
  rcsBlend: number;
  rcsCommandPitch: number;
  rcsCommandRoll: number;
  rcsCommandYaw: number;
  thermalGlowIntensity: number;
  oatCelsius: number;
  stagnationTempCelsius: number;
  skinTempCelsius: number;
  thermalLoadRatio: number;
  thermalWarn: boolean;
  brakeTempRatio: number;
  icingLevel: number;
  inIcingConditions: boolean;
  antiIceEnabled: boolean;
}
const _substepOut: SubstepTelemetry = {
  speedKnots: 0,
  iasKnots: 0,
  tasKnots: 0,
  airSpeed: 0,
  mach: 0,
  justSonicBoom: false,
  supercruiseActive: false,
  tvcActive: false,
  scramjetActive: false,
  turbIntensity: 0,
  isCivilian: false,
  betaDeg: 0,
  qKpa: 0,
  effectiveCl: 0,
  totalCd: 0,
  stallBuffet: 0,
  densityRatio: 1,
  geRatio: 0,
  mslMeters: 0,
  postTargetAlt: 0,
  capabilitiesIsScramjetHypersonic: false,
  hasRocketEngine: false,
  hasRcsThrusters: false,
  rcsActive: false,
  rcsBlend: 0,
  rcsCommandPitch: 0,
  rcsCommandRoll: 0,
  rcsCommandYaw: 0,
  thermalGlowIntensity: 0,
  oatCelsius: 15,
  stagnationTempCelsius: 15,
  skinTempCelsius: 15,
  thermalLoadRatio: 0,
  thermalWarn: false,
  brakeTempRatio: 0,
  icingLevel: 0,
  inIcingConditions: false,
  antiIceEnabled: false,
};
const _componentAeroOut = createComponentAeroScratch();
const _componentAeroInput = {
  aircraftId: 'f16',
  polar: getAircraftAeroPolar('f16'),
  densityKgM3: 1.225,
  airFwdMs: 0,
  airUpMs: 0,
  airRightMs: 0,
  airSpeedMs: 0,
  omegaPitchRadS: 0,
  omegaRollRadS: 0,
  omegaYawRadS: 0,
  pitchCmd: 0,
  rollCmd: 0,
  yawCmd: 0,
  flapsLevel: 0,
  spoilersDeployed: false,
  gearDeployProgress: 0,
  mach: 0,
  criticalAoaDeg: 19.5,
  aeroUpgradeMult: 1,
  groundEffectRatio: 0,
  hasTvc2D: false,
  wasStalled: false,
};

// Multi-point ground footprint scratch vectors (Zero-GC)
const _fpOffset = new THREE.Vector3();
const _fpWorldPt = new THREE.Vector3();
const _fpUnitUp = new THREE.Vector3();
const _fpCenterNorm = new THREE.Vector3();
const _fpGearSurfacePt = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _fpMainMid = new THREE.Vector3();
const _fpSpanLong = new THREE.Vector3();
const _fpSpanLat = new THREE.Vector3();
const _fpWheelNorm = new THREE.Vector3();
const _fpGearScratch = [
  { x: 0, y: -1, z: -3.9 },
  { x: -1.35, y: -1, z: 1.25 },
  { x: 1.35, y: -1, z: 1.25 },
];

function extractExactLatLon(unitUp: THREE.Vector3): { latDeg: number; lonDeg: number } {
  const uy = Math.max(-1, Math.min(1, unitUp.y));
  const latDeg = Math.asin(uy) * THREE.MathUtils.RAD2DEG;
  const lonDeg = Math.atan2(-unitUp.z, unitUp.x) * THREE.MathUtils.RAD2DEG;
  return { latDeg, lonDeg };
}

export interface AircraftFlightCapabilities {
  hasTvc2D: boolean;
  hasTvc3D: boolean;
  maxAoaDeg: number;
  cobraMaxAoaDeg: number;
  supercruiseMach: number;
  postStallTvcAuthority: number;
  isScramjetHypersonic: boolean;
  hasRocketEngine: boolean;
  hasRcsThrusters: boolean;
  plasmaGlowStartMach: number;
  cannonRecoilMs2: number;
}

export function computeAircraftCapabilities(aircraftId: string): AircraftFlightCapabilities {
  const profile = getAircraftProfile(aircraftId);
  const vt = profile.vfxThresholds;
  return {
    hasTvc2D: vt.hasTvc2D,
    hasTvc3D: vt.hasTvc3D,
    maxAoaDeg: profile.maxAoaDeg,
    cobraMaxAoaDeg: profile.cobraMaxAoaDeg,
    supercruiseMach: vt.supercruiseMach,
    postStallTvcAuthority: vt.postStallTvcAuthority,
    isScramjetHypersonic: vt.isScramjetHypersonic,
    hasRocketEngine: Boolean(profile.hasRocketEngine ?? vt.hasRocketEngine),
    hasRcsThrusters: Boolean(profile.hasRcsThrusters ?? vt.hasRcsThrusters),
    plasmaGlowStartMach: vt.plasmaGlowStartMach,
    cannonRecoilMs2: vt.cannonRecoilMs2,
  };
}

/**
 * FLCS (Flight Control System) AoA & Load-Factor Command Limiter:
 * Smoothly attenuates nose-up command as AoA approaches maxAoaDeg (25° F-16 / 60° F-22 TVC)
 * or G approaches +9.0G, and nose-down command as G approaches -3.0G.
 */
export function computeFlcsPitchLimitFactor(
  pitchCmd: number,
  aoaDeg: number,
  gForce: number,
  sasEnabled: boolean,
  maxAoaDeg: number = 25.0,
  maxPositiveG: number = 9.0,
  maxNegativeG: number = -3.0
): number {
  if (!sasEnabled) return 1.0;
  if (pitchCmd > 0) {
    const aoaBand = maxAoaDeg > 35 ? 11.0 : 6.0;
    const aoaMargin = smoothstep01((maxAoaDeg - aoaDeg) / aoaBand);
    const gBand = maxPositiveG <= 4.0 ? 0.65 : 1.4;
    const gMargin = smoothstep01((maxPositiveG - gForce) / gBand);
    return Number(Math.min(aoaMargin, gMargin).toFixed(4));
  }
  if (pitchCmd < 0) {
    const negSpan = Math.abs(maxNegativeG);
    const negBand = negSpan <= 1.5 ? 0.55 : 1.15;
    const negGMargin = smoothstep01((gForce - maxNegativeG) / negBand);
    return Number(negGMargin.toFixed(4));
  }
  return 1.0;
}

/**
 * Compute initial oleo-pneumatic shock compression spike [0..1] on touchdown impact
 * driven by vertical sink rate, aircraft weight, and flare pitch attitude.
 */
export function computeOleoTouchdownSpike(
  verticalSinkMs: number,
  massKg: number,
  isMain: boolean,
  flarePitchRad: number = 0
): number {
  const safeSink = Number.isFinite(verticalSinkMs) ? Math.abs(verticalSinkMs) : 0;
  const safeMass = Number.isFinite(massKg) ? massKg : 14000;
  const weightRatio = THREE.MathUtils.clamp(safeMass / 12000, 0.90, 1.38);
  const flareFactor = THREE.MathUtils.clamp(flarePitchRad / 0.14, 0, 1);

  if (isMain) {
    const pitchLoad = 1.0 + flareFactor * 0.18;
    const raw = (0.34 * weightRatio + (safeSink / 4.3) * (0.62 * weightRatio)) * pitchLoad;
    return Number(THREE.MathUtils.clamp(raw, 0.32, 1.0).toFixed(4));
  }
  // Nosewheel absorbs minimal shock during a flared main-wheel-first landing until derotation
  const noseRelief = 1.0 - flareFactor * 0.75;
  const rawNose = (0.24 * weightRatio + (safeSink / 4.6) * (0.52 * weightRatio)) * noseRelief;
  return Number(THREE.MathUtils.clamp(rawNose, 0.04, 0.98).toFixed(4));
}

/**
 * Compute steady-state ground-roll oleo compression target [0..1] based on
 * aircraft mass, aerodynamic wing lift relief, braking pitch dive, and rotation pitch.
 */
export function computeOleoCompressionTarget(params: {
  massKg: number;
  liftRelief: number;
  wheelBrakes: boolean;
  groundPitchRad: number;
  isMain: boolean;
  roughRipple?: number;
}): number {
  const safeMass = Number.isFinite(params.massKg) ? params.massKg : 15000;
  const weightRatio = THREE.MathUtils.clamp(safeMass / 16000, 0.74, 1.48);
  const relief = THREE.MathUtils.clamp(Number.isFinite(params.liftRelief) ? params.liftRelief : 0, 0, 0.94);
  const pitchLiftOff = THREE.MathUtils.clamp(params.groundPitchRad / 0.085, 0, 1);
  const ripple = Number.isFinite(params.roughRipple ?? 0) ? (params.roughRipple ?? 0) : 0;

  if (params.isMain) {
    const staticBase = 0.28 * weightRatio * (1 - relief * 0.72);
    const pitchTransfer = pitchLiftOff * 0.14 * weightRatio;
    const brakeSquat = params.wheelBrakes ? 0.09 : 0;
    return Number(THREE.MathUtils.clamp(staticBase + pitchTransfer + brakeSquat + ripple, 0.06, 0.88).toFixed(4));
  }

  // Nose strut compresses under braking weight transfer, and unloads smoothly to 0 as nose rotates upward
  const staticNose = 0.24 * weightRatio * (1 - relief * 0.65) * (1 - pitchLiftOff);
  const brakeDive = params.wheelBrakes ? 0.22 * (1 - pitchLiftOff * 0.8) : 0;
  return Number(THREE.MathUtils.clamp(staticNose + brakeDive + ripple * (1 - pitchLiftOff), 0.0, 0.88).toFixed(4));
}

export type GroundContactOutcome = 'roll' | 'bounce' | 'belly-scrape';

export interface GroundContactImpactResult {
  outcome: GroundContactOutcome;
  isGrounded: boolean;
  reboundNormalVelMs: number;
  tangentialRetention: number;
  healthDelta: number;
  scrapeDecelMs2: number;
}

/**
 * Pure ground contact & impact classifier:
 * Distinguishes normal gear-down ground roll, oleo/airframe rebound bounce, and gear-up belly scrape
 * with zero crash or wreckage states so aircraft never penetrate terrain and always remain flyable.
 */
export function resolveGroundContactImpact(params: {
  gearDown: boolean;
  gearDeployProgress: number;
  normalVelocityMs: number;
  forwardSpeedMs: number;
  upDotNormal: number;
  fwdDotNormal: number;
  wasOnGround: boolean;
  durabilityMult: number;
}): GroundContactImpactResult {
  const sinkSpeed = Math.max(0, -params.normalVelocityMs);
  const gearReady = params.gearDown && params.gearDeployProgress >= 0.45;
  const uprightAttitude = params.upDotNormal >= 0.52 && params.fwdDotNormal >= -0.26;

  // 1. Upright landing gear deployed
  if (gearReady && uprightAttitude) {
    // Hard impact when airborne (> 6.4 m/s ~ 1,260 fpm) compresses & rebounds damped oleo struts
    if (!params.wasOnGround && sinkSpeed >= 6.4) {
      const rebound = Math.min(4.6, (sinkSpeed - 4.4) * 0.38);
      return {
        outcome: 'bounce',
        isGrounded: false,
        reboundNormalVelMs: rebound,
        tangentialRetention: 0.96,
        healthDelta: 0,
        scrapeDecelMs2: 0,
      };
    }

    // Normal touchdown (< 6.4 m/s) or continuous ground roll -> stays planted cleanly with full forward momentum
    return {
      outcome: 'roll',
      isGrounded: true,
      reboundNormalVelMs: 0,
      tangentialRetention: 1.0,
      healthDelta: 0,
      scrapeDecelMs2: 0,
    };
  }

  // 2. High-sink, steep nose-down, inverted, or gear-up airborne impact -> cushioned rebound without crash
  if (!params.wasOnGround && (sinkSpeed >= 5.2 || !uprightAttitude)) {
    return {
      outcome: 'bounce',
      isGrounded: false,
      reboundNormalVelMs: Math.min(5.2, Math.max(1.2, sinkSpeed * 0.28)),
      tangentialRetention: 0.88,
      healthDelta: 0,
      scrapeDecelMs2: 3.8,
    };
  }

  // 3. Belly landing / gear-up scrape / wingtip or tail graze
  return {
    outcome: 'belly-scrape',
    isGrounded: true,
    reboundNormalVelMs: 0,
    tangentialRetention: !params.wasOnGround ? 0.92 : 1.0,
    healthDelta: 0,
    scrapeDecelMs2: 3.8,
  };
}

/**
 * Pure Airbus-style FADEC Thrust Reverser Safety Interlock:
 * Strictly inhibits reverse thrust in flight, at high speed (> 105 m/s ~ 204 kt),
 * on water, or with gear retracted; only permits deployment on solid ground rollout.
 */
export function computeThrustReverserSafetyDecision(params: {
  hasThrustReverser: boolean;
  isOnGround: boolean;
  isOnWater: boolean;
  gearReady: boolean;
  speedMs: number;
  requestedReverseThrust: boolean;
  wheelBrakes: boolean;
  throttleCmd: number;
}): boolean {
  if (!params.hasThrustReverser) return false;
  if (!params.isOnGround || params.isOnWater) return false;
  if (!params.gearReady) return false;
  if (!Number.isFinite(params.speedMs) || params.speedMs <= 0.05 || params.speedMs > 105) return false;
  return Boolean(
    params.requestedReverseThrust ||
      (params.wheelBrakes && params.throttleCmd < 0.12 && params.speedMs > 7.0)
  );
}

/**
 * Strict dt-dependent ground rolling friction, exponential lateral cornering grip,
 * viscous tire/aero damping, and anti-skid wheel braking.
 */
export function applyGroundFrictionAndBrakes(params: {
  vLong: number;
  vLat: number;
  dt: number;
  isOnPavedRunway: boolean;
  wheelBrakes: boolean;
  gearReady: boolean;
  frictionMult: number;
  throttleCmd: number;
  extraScrapeDecelMs2?: number;
  reverseDecelMs2?: number;
  spoilersDeployed?: boolean;
  liftRelief?: number;
  brakeTempRatio?: number;
  brakeDecelMaxMs2?: number;
  brakeFadeStartRatio?: number;
  brakeMaxFadeLoss?: number;
}): { vLong: number; vLat: number } {
  const safeDt = Math.max(0.001, Math.min(params.dt, 0.05));
  const friction = THREE.MathUtils.clamp(params.frictionMult, 0.4, 1.0);
  // Aerodynamic lift unloading reduces effective tire normal force (weight-on-wheels)
  const relief = THREE.MathUtils.clamp(params.liftRelief ?? 0, 0, 0.94);
  const normalLoadMult = THREE.MathUtils.clamp(1.0 - relief * 0.28, 0.72, 1.0);
  // Mild high-temperature brake fade only near thermal saturation (> fadeStartRatio)
  const brakeTemp = THREE.MathUtils.clamp(params.brakeTempRatio ?? 0, 0, 1);
  const fadeStart = THREE.MathUtils.clamp(params.brakeFadeStartRatio ?? 0.78, 0.5, 0.98);
  const maxFadeLoss = THREE.MathUtils.clamp(params.brakeMaxFadeLoss ?? 0.22, 0, 0.45);
  const fadeProgress =
    brakeTemp > fadeStart
      ? THREE.MathUtils.clamp((brakeTemp - fadeStart) / Math.max(0.05, 1.0 - fadeStart), 0, 1)
      : 0;
  const brakeHeatMult = 1.0 - fadeProgress * maxFadeLoss;
  const maxBrakeDecel = Math.max(2.0, params.brakeDecelMaxMs2 ?? 5.5);

  // Lateral tire cornering grip decays sideslip exponentially per dt (scaled by weight-on-wheels)
  const latGripRate = (params.gearReady ? (params.wheelBrakes ? 18.0 : 11.0) : 4.8) * friction * (0.55 + 0.45 * normalLoadMult);
  let nextLat = params.vLat * Math.exp(-latGripRate * safeDt);

  // Longitudinal viscous damping + dt-scaled linear rolling/brake/reverse/scrape deceleration
  const viscousRate =
    (params.gearReady ? (params.isOnPavedRunway ? 0.006 : 0.014) : 0.045) +
    (params.wheelBrakes && params.gearReady ? 0.014 * friction * normalLoadMult * brakeHeatMult : 0) +
    (params.spoilersDeployed && params.gearReady ? 0.014 : 0);

  const dampedLong = params.vLong * Math.exp(-viscousRate * safeDt);
  const absLong = Math.abs(dampedLong);
  if (absLong <= 0.001) {
    return { vLong: 0, vLat: Math.abs(nextLat) < 0.001 ? 0 : nextLat };
  }

  const baseRollingDecel = (params.gearReady ? (params.isOnPavedRunway ? 0.16 : 0.28) : 3.8) * (0.65 + 0.35 * normalLoadMult);
  const brakeDecel = params.wheelBrakes && params.gearReady ? maxBrakeDecel * friction * normalLoadMult * brakeHeatMult : 0;
  const reverseDecel = Math.max(0, params.reverseDecelMs2 ?? 0);
  const scrapeDecel = params.extraScrapeDecelMs2 ?? 0;
  const totalLinearDecel = (baseRollingDecel + brakeDecel + reverseDecel + scrapeDecel) * safeDt;
  const nextAbsLong = Math.max(0, absLong - totalLinearDecel);

  let nextLong: number;
  if (nextAbsLong < 0.14 && (params.wheelBrakes || reverseDecel > 0.1) && params.throttleCmd < 0.1) {
    nextLong = 0;
    nextLat = 0;
  } else {
    nextLong = Math.sign(dampedLong) * nextAbsLong;
  }

  return { vLong: nextLong, vLat: nextLat };
}

export interface AtmosphericTurbulenceSample {
  intensity: number;       // 0..1 normalized buffet severity
  verticalAccelMs2: number;
  rollRateRadS: number;
  pitchRateRadS: number;
  yawRateRadS?: number;
}

/**
 * Deterministic multi-harmonic atmospheric turbulence & cloud-layer shear generator.
 * Scales smoothly with airspeed, boundary-layer terrain proximity, cloud density, and storm severity.
 */
export function computeAtmosphericTurbulence(params: {
  timeSec: number;
  altitudeMeters: number;
  airSpeedMs: number;
  windSpeedMs: number;
  cloudDensity: number;
  precipitationType?: 'none' | 'rain' | 'storm' | 'snow';
  precipitationIntensity?: number;
  windShearIntensity?: number;
  isOnGround: boolean;
}): AtmosphericTurbulenceSample {
  if (params.isOnGround || params.airSpeedMs < 24 || params.altitudeMeters > 22000) {
    return { intensity: 0, verticalAccelMs2: 0, rollRateRadS: 0, pitchRateRadS: 0, yawRateRadS: 0 };
  }

  const cloud = THREE.MathUtils.clamp(params.cloudDensity, 0, 1);
  const precipInt =
    params.precipitationType && params.precipitationType !== 'none'
      ? THREE.MathUtils.clamp(params.precipitationIntensity ?? 0, 0, 1)
      : 0;
  const isStorm = params.precipitationType === 'storm';

  // Boundary-layer thermal/mechanical chop (< 1,800m), cloud-deck shear (1,100..7,200m), and tropopause jetstream CAT (8.2..14.2km)
  const boundaryChop = Math.max(0, 1 - params.altitudeMeters / 1800) * (0.28 + Math.min(0.6, params.windSpeedMs / 35));
  const inCloudBand =
    params.altitudeMeters >= 1100 && params.altitudeMeters <= 7200
      ? Math.sin(((params.altitudeMeters - 1100) / 6100) * Math.PI)
      : 0;
  const cloudShear = inCloudBand * cloud * (isStorm ? 0.95 : 0.45);
  const jetDist = (params.altitudeMeters - 11000) / 2300;
  const jetBand = Math.exp(-jetDist * jetDist);
  const jetClearAirChop = jetBand * THREE.MathUtils.clamp((params.windSpeedMs - 14) / 38, 0, 0.72);
  const stormCore = (isStorm ? 0.65 : 0.25) * precipInt * Math.max(0, 1 - params.altitudeMeters / 12500);
  const externalShear = THREE.MathUtils.clamp(params.windShearIntensity ?? 0, 0, 1) * 0.45;
  const speedScale = THREE.MathUtils.clamp((params.airSpeedMs - 24) / 160, 0.15, 1.0);

  const rawIntensity =
    (boundaryChop * 0.45 + cloudShear * 0.65 + stormCore * 0.85 + jetClearAirChop * 0.48 + externalShear) *
    speedScale;
  const intensity = THREE.MathUtils.clamp(rawIntensity, 0, 1);
  if (intensity < 0.015) {
    return { intensity: 0, verticalAccelMs2: 0, rollRateRadS: 0, pitchRateRadS: 0, yawRateRadS: 0 };
  }

  const t = params.timeSec;
  const w1 = Math.sin(t * 3.7) * 0.55 + Math.sin(t * 8.3 + 1.1) * 0.45;
  const w2 = Math.cos(t * 4.9 + 0.7) * 0.6 + Math.sin(t * 10.7) * 0.4;
  const w3 = Math.sin(t * 2.9 + 2.3) * 0.65 + Math.cos(t * 7.1) * 0.35;
  const w4 = Math.sin(t * 2.1 + 1.4) * 0.58 + Math.cos(t * 6.3 + 0.5) * 0.42;

  return {
    intensity: Number(intensity.toFixed(4)),
    verticalAccelMs2: w1 * intensity * 3.8,
    rollRateRadS: w2 * intensity * 0.085,
    pitchRateRadS: w3 * intensity * 0.038,
    yawRateRadS: w4 * intensity * 0.042,
  };
}

export class FlightPhysics {
  public position: THREE.Vector3;
  public velocity: THREE.Vector3;
  public rotation: THREE.Quaternion;
  public speedKmh: number = 792;
  public altitude: number = 3802; // meters from Earth surface
  public gForce: number = 1.0;
  public aoaDeg: number = 2.0;
  public isStalled: boolean = false;
  public hadSonicBoom: boolean = false;
  public health: number = 100;
  public maxHealth: number = 100;
  public cannonAmmo: number = 800;
  public missilesLeft: number = 6;
  public flaresLeft: number = 24;

  // GeoFS flight surfaces and ground states
  public gearDown: boolean = false;
  public gearDeployProgress: number = 0.0; // 0 = retracted, 1 = fully extended
  public flapsLevel: number = 0; // 0, 1 (15°), 2 (30°), 3 (45°)
  public wheelBrakes: boolean = false;
  public isOnGround: boolean = false;
  public noseWheelSteerRad: number = 0;
  public gearCompression: number = 0;
  public mainGearCompression: number = 0;
  public noseGearCompression: number = 0;
  public isOnPavedRunway: boolean = true;
  public isOnWater: boolean = false;
  public waterDepthRatio: number = 0;
  public reverseThrustActive: boolean = false;
  public spoilersDeployed: boolean = false;

  // Real-time sloped terrain surface tracking
  public lastGroundElevation: number = 0;
  public lastGroundNormal: THREE.Vector3 = new THREE.Vector3(0, 1, 0);
  private terrainHeightFn: TerrainHeightFn = (lat, lon) =>
    sampleProceduralTerrainElevation(lat, lon, GLOBAL_AIRPORTS);
  private customTerrainActive: boolean = false;
  private renderedTileSegs: number = 36;
  private externalSurfaceProvider: ExternalSurfaceProvider | null = null;
  private terrainBiomeSampler:
    | ((latDeg: number, lonDeg: number, airports: AirportInfo[]) => { elev: number; landFactor: number })
    | null = null;
  private proceduralTerrainEnabled: boolean = true;

  // Smoothed actuator & turbine states (for realistic response & non-twitchy controls)
  private smoothedPitch: number = 0;
  private smoothedRoll: number = 0;
  private smoothedYaw: number = 0;
  private smoothedThrottle: number = 0.65;
  private smoothedApPitchDeg: number = 0;
  private apPitchInitialized: boolean = false;
  private apThrottleTrim: number = 0;
  private groundFlarePitchRad: number = 0;
  private angularPitchRate: number = 0;
  private angularRollRate: number = 0;
  private angularYawRate: number = 0;
  private airborneSeconds: number = 2.0;
  private lastLiftMag: number = 9.80665;
  private simTimeSec: number = 0;
  private skinTempCelsius: number = 14;
  private faultThrustMult: number = 1.0;
  private faultControlMult: number = 1.0;
  private faultFlapsLocked: boolean = false;
  private faultGearLocked: boolean = false;
  private structuralLiftScale: number = 1.0;
  private structuralExtraDrag: number = 0.0;
  private structuralPitchStabScale: number = 1.0;
  private structuralYawStabScale: number = 1.0;
  private structuralRollBias: number = 0.0;
  private structuralYawBias: number = 0.0;
  private structuralPitchBias: number = 0.0;
  private structuralForcedTumble: boolean = false;
  private unlimitedLimits: boolean = false;
  private brakeTempRatio: number = 0;
  public icingLevel: number = 0;
  public antiIceEnabled: boolean = false;
  private touchdownSeq: number = 0;
  private lastTouchdownEvent: { vsiFpm: number; grade: 'BUTTER' | 'GOOD' | 'HARD'; id: number } | null = null;
  private lastGroundScrape: {
    kind: AirframeContactPoint['kind'];
    intensity: number;
    localX: number;
    localY: number;
    localZ: number;
  } | null = null;
  public levelingActive: boolean = false;

  private aircraft: AircraftConfig;
  private upgrades: AircraftUpgradeLevel;

  constructor(aircraft: AircraftConfig, upgrades: AircraftUpgradeLevel) {
    this.aircraft = aircraft;
    this.upgrades = upgrades;
    const startPos = latLonToVector3(25.0797, 121.2342, 3800 + MIN_ALTITUDE);
    const startNormal = startPos.clone().normalize();
    this.position = startPos;
    this.lastGroundNormal.copy(startNormal);
    this.rotation = this.buildHeadingQuaternion(startNormal, 53, 0);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.rotation);
    this.velocity = fwd.multiplyScalar(220);
    this.altitude = 3800 + MIN_ALTITUDE;
    this.skinTempCelsius = Number((computeAtmosphere(3800).temperatureK - 273.15).toFixed(1));
    this.brakeTempRatio = 0;
    this.applyUpgrades();
  }

  public get quaternion(): THREE.Quaternion {
    return this.rotation;
  }

  public setTerrainHeightFn(fn: TerrainHeightFn) {
    this.terrainHeightFn = fn;
    this.customTerrainActive = true;
  }

  public setRenderedTileSegs(segs: number) {
    this.renderedTileSegs = Math.max(8, Math.round(segs));
  }

  public setExternalSurfaceProvider(provider: ExternalSurfaceProvider | null) {
    this.externalSurfaceProvider = provider;
  }

  public setTerrainBiomeSampler(
    sampler:
      | ((latDeg: number, lonDeg: number, airports: AirportInfo[]) => { elev: number; landFactor: number })
      | null
  ) {
    this.terrainBiomeSampler = sampler;
  }

  public setProceduralTerrainEnabled(enabled: boolean) {
    this.proceduralTerrainEnabled = enabled;
  }

  public getEffectiveSupportHeight(): number {
    const gg = getAircraftProfile(this.aircraft.id).gearGeometry;
    return computeGearTireDropProfile(
      gg,
      this.gearDeployProgress,
      this.mainGearCompression,
      this.noseGearCompression,
      this.groundFlarePitchRad
    ).effectiveSupportDropM;
  }

  private sampleRawElevationAt(latDeg: number, lonDeg: number): number {
    if (!this.proceduralTerrainEnabled) {
      return this.externalSurfaceProvider?.(latDeg, lonDeg)?.elevationMeters ?? 0;
    }
    if (!this.customTerrainActive) {
      return sampleRenderedTileSurface(
        latDeg,
        lonDeg,
        13,
        this.renderedTileSegs,
        GLOBAL_AIRPORTS,
        this.terrainBiomeSampler ?? undefined
      ).elevationMeters;
    }
    return this.terrainHeightFn(latDeg, lonDeg);
  }

  private sampleTerrainSurface(
    latDeg: number,
    lonDeg: number,
    earthUp: THREE.Vector3,
    outNormal: THREE.Vector3,
    wheelDrop: number = MIN_ALTITUDE
  ): { elevationMeters: number; slopeCos: number; targetCenterAlt: number } {
    _tNorth.copy(_tNorthPole).addScaledVector(earthUp, -_tNorthPole.dot(earthUp));
    if (_tNorth.lengthSq() < 1e-6) {
      _tNorth.set(0, 0, -1);
    } else {
      _tNorth.normalize();
    }
    _tEast.crossVectors(_tNorth, earthUp).normalize();

    if (!this.proceduralTerrainEnabled) {
      const ext = this.externalSurfaceProvider?.(latDeg, lonDeg);
      if (ext) {
        outNormal
          .copy(earthUp)
          .addScaledVector(_tEast, -ext.dhEast)
          .addScaledVector(_tNorth, -ext.dhNorth)
          .normalize();
        const slopeCos = Math.max(0.45, outNormal.dot(earthUp));
        return {
          elevationMeters: ext.elevationMeters,
          slopeCos,
          targetCenterAlt: ext.elevationMeters + wheelDrop / slopeCos,
        };
      }
      outNormal.copy(earthUp);
      return {
        elevationMeters: 0,
        slopeCos: 1,
        targetCenterAlt: wheelDrop,
      };
    }

    let elev: number;
    let dhNorth: number;
    let dhEast: number;

    if (!this.customTerrainActive) {
      // Match the exact zoom-13 PlaneGeometry triangle plane rendered by GeoTerrainSystem
      const tri = sampleRenderedTileSurface(
        latDeg,
        lonDeg,
        13,
        this.renderedTileSegs,
        GLOBAL_AIRPORTS,
        this.terrainBiomeSampler ?? undefined
      );
      elev = tri.elevationMeters;
      dhNorth = tri.dhNorth;
      dhEast = tri.dhEast;
    } else {
      elev = this.terrainHeightFn(latDeg, lonDeg);
      const stepMeters = 5.5;
      const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
      const dLat = stepMeters / 111320;
      const dLon = stepMeters / (111320 * cosLat);

      const hN = this.terrainHeightFn(latDeg + dLat, lonDeg);
      const hS = this.terrainHeightFn(latDeg - dLat, lonDeg);
      const hE = this.terrainHeightFn(latDeg, lonDeg + dLon);
      const hW = this.terrainHeightFn(latDeg, lonDeg - dLon);

      dhNorth = (hN - hS) / (2 * stepMeters);
      dhEast = (hE - hW) / (2 * stepMeters);
    }

    outNormal
      .copy(earthUp)
      .addScaledVector(_tEast, -dhEast)
      .addScaledVector(_tNorth, -dhNorth)
      .normalize();

    const slopeCos = Math.max(0.45, outNormal.dot(earthUp));
    const targetCenterAlt = elev + wheelDrop / slopeCos;
    return {
      elevationMeters: elev,
      slopeCos,
      targetCenterAlt,
    };
  }

  /**
   * Multi-point landing gear & per-aircraft 3D airframe envelope ground sampler (Zero-GC).
   * Prevents engine nacelles, exhaust nozzles, ventral fins, intakes, nose, belly, wingtips,
   * and landing gear from penetrating runways or terrain slopes.
   */
  private sampleFootprintSurface(
    cgPos: THREE.Vector3,
    earthUp: THREE.Vector3,
    rotation: THREE.Quaternion,
    wheelDrop: number,
    outNormal: THREE.Vector3
  ): {
    elevationMeters: number;
    slopeCos: number;
    targetCenterAlt: number;
    gearRequiredAlt: number;
    airframeRequiredAlt: number;
    limitingPoint: AirframeContactPoint | null;
  } {
    const centerCoords = extractExactLatLon(earthUp);
    const center = this.sampleTerrainSurface(
      centerCoords.latDeg,
      centerCoords.lonDeg,
      earthUp,
      _fpCenterNorm,
      wheelDrop
    );

    const profile = getAircraftProfile(this.aircraft.id);
    const gg = profile.gearGeometry;
    const gearProf = computeGearTireDropProfile(
      gg,
      this.gearDeployProgress,
      this.mainGearCompression,
      this.noseGearCompression,
      this.groundFlarePitchRad
    );

    let maxRequiredAlt = center.targetCenterAlt;
    let maxGearRequiredAlt = center.targetCenterAlt;
    let maxAirframeRequiredAlt = -Infinity;
    let limitingPoint: AirframeContactPoint | null = null;

    let hasAllGearSurfacePts = false;
    if (this.gearDeployProgress > 0.25) {
      _fpGearScratch[0].x = 0;
      _fpGearScratch[0].y = -gearProf.noseClearanceM;
      _fpGearScratch[0].z = gg.noseZ;
      _fpGearScratch[1].x = -gg.trackX;
      _fpGearScratch[1].y = -gearProf.mainClearanceM;
      _fpGearScratch[1].z = gg.mainZ;
      _fpGearScratch[2].x = gg.trackX;
      _fpGearScratch[2].y = -gearProf.mainClearanceM;
      _fpGearScratch[2].z = gg.mainZ;

      for (let i = 0; i < 3; i++) {
        const gp = _fpGearScratch[i];
        _fpOffset.set(gp.x, gp.y, gp.z).applyQuaternion(rotation);
        _fpWorldPt.copy(cgPos).add(_fpOffset);
        _fpUnitUp.copy(_fpWorldPt).normalize();
        const ptCoords = extractExactLatLon(_fpUnitUp);
        const ptElev = this.sampleRawElevationAt(ptCoords.latDeg, ptCoords.lonDeg);
        _fpGearSurfacePt[i].copy(_fpUnitUp).multiplyScalar(EARTH_RADIUS + ptElev);
        const requiredCgAlt = ptElev - _fpOffset.dot(earthUp);
        if (requiredCgAlt > maxGearRequiredAlt) {
          maxGearRequiredAlt = requiredCgAlt;
        }
        if (requiredCgAlt > maxRequiredAlt) {
          maxRequiredAlt = requiredCgAlt;
        }
      }
      hasAllGearSurfacePts = true;
    }

    const contactPts = profile.airframeContactPoints;
    for (let i = 0; i < contactPts.length; i++) {
      const pt = contactPts[i];
      _fpOffset.set(pt.x, pt.y, pt.z).applyQuaternion(rotation);
      _fpWorldPt.copy(cgPos).add(_fpOffset);
      _fpUnitUp.copy(_fpWorldPt).normalize();
      const ptCoords = extractExactLatLon(_fpUnitUp);
      const ptElev = this.sampleRawElevationAt(ptCoords.latDeg, ptCoords.lonDeg);
      const requiredCgAlt = ptElev - _fpOffset.dot(earthUp);
      if (requiredCgAlt > maxAirframeRequiredAlt) {
        maxAirframeRequiredAlt = requiredCgAlt;
        limitingPoint = pt;
      }
      if (requiredCgAlt > maxRequiredAlt) {
        maxRequiredAlt = requiredCgAlt;
      }
    }

    // Blend 3-wheel terrain contact plane normal with center gradient normal when coherent
    // so multi-wheel gear conforms flush across real slope transitions/crests while rejecting washboard chatter.
    outNormal.copy(_fpCenterNorm);
    if (hasAllGearSurfacePts && maxAirframeRequiredAlt < maxGearRequiredAlt - 0.02) {
      _fpMainMid.copy(_fpGearSurfacePt[1]).add(_fpGearSurfacePt[2]).multiplyScalar(0.5);
      _fpSpanLong.copy(_fpGearSurfacePt[0]).sub(_fpMainMid);
      _fpSpanLat.copy(_fpGearSurfacePt[2]).sub(_fpGearSurfacePt[1]);
      _fpWheelNorm.crossVectors(_fpSpanLat, _fpSpanLong);
      if (_fpWheelNorm.lengthSq() > 1e-4) {
        _fpWheelNorm.normalize();
        if (_fpWheelNorm.dot(earthUp) < 0) _fpWheelNorm.negate();
        const coherence = _fpWheelNorm.dot(_fpCenterNorm);
        if (_fpWheelNorm.dot(earthUp) >= 0.45 && coherence > 0.988) {
          const blendW = 0.28 * smoothstep01((coherence - 0.988) / 0.01);
          outNormal.copy(_fpCenterNorm).lerp(_fpWheelNorm, blendW).normalize();
        }
      }
    }

    const slopeCos = Math.max(0.45, outNormal.dot(earthUp));
    return {
      elevationMeters: center.elevationMeters,
      slopeCos,
      targetCenterAlt: maxRequiredAlt,
      gearRequiredAlt: maxGearRequiredAlt,
      airframeRequiredAlt: maxAirframeRequiredAlt,
      limitingPoint,
    };
  }

  // Place aircraft directly flush on terrain (including hillsides/slopes) facing headingDeg
  public placeOnGroundAt(latDeg: number, lonDeg: number, headingDeg: number, throttle: number = 0) {
    const initMainComp = 0.28;
    const initNoseComp = 0.24;
    const gg = getAircraftProfile(this.aircraft.id).gearGeometry;
    const gearProf = computeGearTireDropProfile(gg, 1.0, initMainComp, initNoseComp, 0);

    const seaPos = latLonToVector3(latDeg, lonDeg, 0);
    const earthUp = seaPos.clone().normalize();
    const slopeNormal = new THREE.Vector3();
    const { elevationMeters, targetCenterAlt } = this.sampleTerrainSurface(
      latDeg,
      lonDeg,
      earthUp,
      slopeNormal,
      gearProf.cgClearanceM
    );

    this.gearDown = true;
    this.gearDeployProgress = 1.0;
    this.mainGearCompression = initMainComp;
    this.noseGearCompression = initNoseComp;
    this.gearCompression = initMainComp;
    this.groundFlarePitchRad = 0;

    this.position.copy(earthUp).multiplyScalar(EARTH_RADIUS + targetCenterAlt);
    this.rotation.copy(this.buildHeadingQuaternion(slopeNormal, headingDeg, gearProf.oleoPitchTrimRad));

    // Refine placement against the 3-wheel & airframe footprint on sloped/curved terrain
    const refinedNormal = new THREE.Vector3();
    const footprint = this.sampleFootprintSurface(
      this.position,
      earthUp,
      this.rotation,
      gearProf.cgClearanceM,
      refinedNormal
    );
    const finalAlt = Math.max(targetCenterAlt, footprint.targetCenterAlt);
    this.position.copy(earthUp).multiplyScalar(EARTH_RADIUS + finalAlt);
    this.rotation.copy(this.buildHeadingQuaternion(refinedNormal, headingDeg, gearProf.oleoPitchTrimRad));

    this.velocity.set(0, 0, 0);
    this.speedKmh = 0;
    this.altitude = finalAlt;
    this.lastGroundElevation = elevationMeters;
    this.lastGroundNormal.copy(refinedNormal);
    this.flapsLevel = 1;
    this.isOnGround = true;
    const initWater = evaluateWaterSurfaceState(latDeg, lonDeg, GLOBAL_AIRPORTS, elevationMeters, this.simTimeSec);
    this.isOnWater = initWater.isWater;
    this.waterDepthRatio = initWater.depthRatio;
    this.isOnPavedRunway = !initWater.isWater && isPointOnPavedAirportSurface(latDeg, lonDeg, GLOBAL_AIRPORTS);
    this.noseWheelSteerRad = 0;
    this.reverseThrustActive = false;
    this.spoilersDeployed = false;
    this.airborneSeconds = 0;
    this.lastLiftMag = 0;
    this.lastTouchdownEvent = null;
    this.isStalled = false;
    this.angularPitchRate = 0;
    this.angularRollRate = 0;
    this.angularYawRate = 0;
    this.smoothedPitch = 0;
    this.smoothedRoll = 0;
    this.smoothedYaw = 0;
    this.smoothedThrottle = throttle;
    this.apThrottleTrim = 0;
    this.health = this.maxHealth;
    this.gForce = 1.0;
    this.skinTempCelsius = Number((computeAtmosphere(Math.max(0, elevationMeters)).temperatureK - 273.15).toFixed(1));
    this.brakeTempRatio = 0;
    this.icingLevel = 0;
  }

  // Slerp aircraft quaternion smoothly toward lastGroundNormal so wings & fuselage stay parallel to runway/slope
  public alignToGroundNormal(dt: number, speedMs: number): void {
    if (!this.isOnGround) return;

    const clampedDt = Math.max(0.001, Math.min(dt, 0.05));
    const groundNormal = _tPostNormal.copy(this.lastGroundNormal);
    if (groundNormal.lengthSq() < 1e-6) {
      groundNormal.copy(this.position).normalize();
    } else {
      groundNormal.normalize();
    }

    _vForward.set(0, 0, -1).applyQuaternion(this.rotation);
    _tSlopeFwd.copy(_vForward).addScaledVector(groundNormal, -_vForward.dot(groundNormal));
    if (_tSlopeFwd.lengthSq() < 1e-5) {
      _vRight.set(1, 0, 0).applyQuaternion(this.rotation);
      _tSlopeFwd.crossVectors(groundNormal, _vRight);
      if (_tSlopeFwd.lengthSq() < 1e-5) {
        _tSlopeFwd.set(0, 0, -1).addScaledVector(groundNormal, -groundNormal.z);
      }
    }
    _tSlopeFwd.normalize();
    _tSlopeRight.crossVectors(_tSlopeFwd, groundNormal).normalize();

    // True slope-relative pitch rotation from aerodynamic elevator + TVC authority,
    // strictly capped below physical tailstrike / engine-nacelle ground clearance angle.
    const profile = getAircraftProfile(this.aircraft.id);
    const caps = computeAircraftCapabilities(this.aircraft.id);
    const rawTailstrikeLimitRad = computeTailstrikePitchLimitRad(
      profile,
      this.gearDeployProgress,
      this.mainGearCompression
    );
    const tailstrikeLimitRad = this.isOnWater ? Math.max(rawTailstrikeLimitRad, 0.175) : rawTailstrikeLimitRad;
    const maxSafeGroundPitchRad = Math.max(0.08, tailstrikeLimitRad * 0.96);
    const aeroElevAuth = THREE.MathUtils.clamp((speedMs - 10) / 36, 0, 1);
    const qElevAuth = aeroElevAuth * (0.35 + 0.65 * aeroElevAuth);
    const tvcGroundAuth = caps.hasTvc2D ? THREE.MathUtils.clamp(this.smoothedThrottle * 0.48, 0, 0.48) : 0;
    const rotationAuth = Math.min(1.0, Math.max(qElevAuth, tvcGroundAuth));

    const prevGroundFlareRad = this.groundFlarePitchRad;
    const normalizedPitchStick = THREE.MathUtils.clamp(this.smoothedPitch / 0.68, 0, 1);
    const activeRotatePitch =
      normalizedPitchStick * maxSafeGroundPitchRad * rotationAuth * (this.wheelBrakes ? 0.25 : 1.0);
    const settleRate = this.wheelBrakes || normalizedPitchStick <= 0.01 ? 7.2 : 4.4;
    this.groundFlarePitchRad = THREE.MathUtils.lerp(
      this.groundFlarePitchRad,
      activeRotatePitch,
      1 - Math.exp(-clampedDt * settleRate)
    );
    this.groundFlarePitchRad = Math.min(this.groundFlarePitchRad, tailstrikeLimitRad);

    const oleoPitchTrimRad =
      this.gearDeployProgress > 0.85
        ? computeGearTireDropProfile(
            profile.gearGeometry,
            this.gearDeployProgress,
            this.mainGearCompression,
            this.noseGearCompression,
            this.groundFlarePitchRad
          ).oleoPitchTrimRad
        : 0;
    const flareMix = smoothstep01(this.groundFlarePitchRad / 0.08);
    const effectivePitchRad = oleoPitchTrimRad * (1 - flareMix) + this.groundFlarePitchRad;

    _tNegFwd.copy(_tSlopeFwd).negate();
    _mat4.makeBasis(_tSlopeRight, groundNormal, _tNegFwd);
    _qGround.setFromRotationMatrix(_mat4);
    if (Math.abs(effectivePitchRad) > 0.0004) {
      _qGround.multiply(_qRot.setFromAxisAngle(_axisLocalX, effectivePitchRad));
    }

    // Crisp GeoFS-style oleo-suspension Slerp: matches changing terrain slopes promptly without jitter
    const angleErrorRad = this.rotation.angleTo(_qGround);
    const slerpRate = THREE.MathUtils.lerp(14.0, 22.0, THREE.MathUtils.clamp(angleErrorRad / 0.2, 0, 1));
    const alignAlpha = THREE.MathUtils.clamp(1 - Math.exp(-clampedDt * slerpRate), 0.02, 0.78);
    this.rotation.slerp(_qGround, alignAlpha);
    this.rotation.normalize();

    // Keep angularPitchRate synchronized with ground rotation velocity so liftoff pitch motion never pauses
    const flareRateRadS = (this.groundFlarePitchRad - prevGroundFlareRad) / clampedDt;
    this.angularPitchRate = THREE.MathUtils.lerp(
      this.angularPitchRate,
      flareRateRadS,
      1 - Math.exp(-clampedDt * 14.0)
    );
  }

  public getControlSurfacesState(): { pitch: number; roll: number; yaw: number } {
    return {
      pitch: this.smoothedPitch,
      roll: this.smoothedRoll,
      yaw: this.smoothedYaw,
    };
  }

  public setAircraft(aircraft: AircraftConfig, upgrades: AircraftUpgradeLevel) {
    this.aircraft = aircraft;
    this.upgrades = upgrades;
    this.applyUpgrades();
    if (this.isOnGround) {
      const gg = getAircraftProfile(this.aircraft.id).gearGeometry;
      const gearProf = computeGearTireDropProfile(
        gg,
        this.gearDeployProgress,
        this.mainGearCompression,
        this.noseGearCompression,
        this.groundFlarePitchRad
      );
      const earthUp = _vPos.copy(this.position).normalize();
      const slopeCos = Math.max(0.45, this.lastGroundNormal.dot(earthUp));
      const targetCenterAlt = this.lastGroundElevation + gearProf.effectiveSupportDropM / slopeCos;
      this.position.copy(earthUp).multiplyScalar(EARTH_RADIUS + targetCenterAlt);
      this.altitude = targetCenterAlt;
      this.alignToGroundNormal(0.016, this.velocity.length());
    }
  }

  private applyUpgrades() {
    this.maxHealth = this.aircraft.baseStats.durability * (1 + this.upgrades.durability * 0.2);
    this.health = this.maxHealth;
    this.cannonAmmo = getAircraftProfile(this.aircraft.id).initialCannonAmmo;
    this.missilesLeft =
      this.aircraft.baseStats.missileCount > 0
        ? this.aircraft.baseStats.missileCount + this.upgrades.weapons * 2
        : 0;
  }

  // Helper: compute orthonormal tangent orientation aligned to magnetic heading at surface normal
  public buildHeadingQuaternion(normal: THREE.Vector3, headingDeg: number, glidePitchRad: number = 0): THREE.Quaternion {
    const northPole = new THREE.Vector3(0, 1, 0);
    const localNorth = northPole.clone().sub(normal.clone().multiplyScalar(northPole.dot(normal)));
    if (localNorth.lengthSq() < 1e-6) {
      localNorth.set(0, 0, -1);
    } else {
      localNorth.normalize();
    }
    const localEast = localNorth.clone().cross(normal).normalize();
    const hdgRad = headingDeg * THREE.MathUtils.DEG2RAD;
    const fwdHoriz = localNorth
      .clone()
      .multiplyScalar(Math.cos(hdgRad))
      .add(localEast.clone().multiplyScalar(Math.sin(hdgRad)))
      .normalize();
    const right = fwdHoriz.clone().cross(normal).normalize();

    const m = new THREE.Matrix4().makeBasis(right, normal, fwdHoriz.clone().negate());
    const q = new THREE.Quaternion().setFromRotationMatrix(m);
    if (glidePitchRad !== 0) {
      const qGlide = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), glidePitchRad);
      q.multiply(qGlide);
    }
    return q.normalize();
  }

  // GeoFS: Spawn aligned on Airport Runway start threshold ready for takeoff
  public spawnAtAirportRunway(airport: AirportInfo) {
    const initMainComp = 0.28;
    const initNoseComp = 0.24;
    const gg = getAircraftProfile(this.aircraft.id).gearGeometry;
    const gearProf = computeGearTireDropProfile(gg, 1.0, initMainComp, initNoseComp, 0);

    const aptCenter = latLonToVector3(airport.lat, airport.lon, gearProf.cgClearanceM);
    const normal = aptCenter.clone().normalize();
    const qAligned = this.buildHeadingQuaternion(normal, airport.runwayHeadingDeg, 0);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(qAligned);

    const startOffset = -airport.runwayLengthMeters * 0.42;
    const startPos = aptCenter.clone().addScaledVector(fwd, startOffset);
    const startNormal = startPos.clone().normalize();
    this.position.copy(startNormal).multiplyScalar(EARTH_RADIUS + gearProf.cgClearanceM);
    this.rotation.copy(
      this.buildHeadingQuaternion(startNormal, airport.runwayHeadingDeg, gearProf.oleoPitchTrimRad)
    );
    this.lastGroundElevation = 0;
    this.lastGroundNormal.copy(startNormal);

    this.velocity.set(0, 0, 0);
    this.speedKmh = 0;
    this.altitude = gearProf.cgClearanceM;
    this.gearDown = true;
    this.gearDeployProgress = 1.0;
    this.flapsLevel = 1;
    this.wheelBrakes = false;
    this.isOnGround = true;
    this.isOnWater = false;
    this.waterDepthRatio = 0;
    this.isOnPavedRunway = true;
    this.groundFlarePitchRad = 0;
    this.noseWheelSteerRad = 0;
    this.mainGearCompression = initMainComp;
    this.noseGearCompression = initNoseComp;
    this.gearCompression = initMainComp;
    this.reverseThrustActive = false;
    this.spoilersDeployed = false;
    this.airborneSeconds = 0;
    this.lastLiftMag = 0;
    this.lastTouchdownEvent = null;
    this.isStalled = false;
    this.angularPitchRate = 0;
    this.angularRollRate = 0;
    this.angularYawRate = 0;
    this.smoothedPitch = 0;
    this.smoothedRoll = 0;
    this.smoothedYaw = 0;
    this.health = this.maxHealth;
    this.gForce = 1.0;
    this.skinTempCelsius = 15;
    this.brakeTempRatio = 0;
    this.icingLevel = 0;
  }

  // GeoFS: Spawn on 5 Nautical Miles (9,260m) Final Approach to Runway on 3 deg ILS Glideslope
  public spawnAtAirportApproach(airport: AirportInfo) {
    const aptCenter = latLonToVector3(airport.lat, airport.lon, MIN_ALTITUDE);
    const aptNormal = aptCenter.clone().normalize();
    const qAligned = this.buildHeadingQuaternion(aptNormal, airport.runwayHeadingDeg, 0);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(qAligned);

    const approachDist = 9260;
    const approachAlt = MIN_ALTITUDE + 485;
    const rawApproach = aptCenter.clone().addScaledVector(fwd, -approachDist);
    const approachNormal = rawApproach.clone().normalize();
    this.position.copy(approachNormal).multiplyScalar(EARTH_RADIUS + approachAlt);

    this.rotation.copy(this.buildHeadingQuaternion(approachNormal, airport.runwayHeadingDeg, -0.052));

    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(this.rotation);
    const approachSpeedMs = 82; // ~160 knots stable final approach speed
    this.velocity.copy(forward).multiplyScalar(approachSpeedMs);
    this.speedKmh = approachSpeedMs * 3.6;
    this.altitude = approachAlt;
    this.gearDown = true;
    this.gearDeployProgress = 1.0;
    this.flapsLevel = 2;
    this.wheelBrakes = false;
    this.isOnGround = false;
    this.isOnWater = false;
    this.waterDepthRatio = 0;
    this.airborneSeconds = 3.0;
    this.lastLiftMag = 9.80665;
    this.lastTouchdownEvent = null;
    this.isStalled = false;
    this.angularPitchRate = 0;
    this.angularRollRate = 0;
    this.angularYawRate = 0;
    this.health = this.maxHealth;
    this.gForce = 1.0;
    this.skinTempCelsius = Number((computeAtmosphere(485).temperatureK - 273.15).toFixed(1));
    this.brakeTempRatio = 0;
    this.icingLevel = 0;
  }

  public setFaultConstraints(constraints: {
    thrustMult?: number;
    controlMult?: number;
    flapsLocked?: boolean;
    gearLocked?: boolean;
  }) {
    if (constraints.thrustMult !== undefined && Number.isFinite(constraints.thrustMult)) {
      this.faultThrustMult = THREE.MathUtils.clamp(constraints.thrustMult, 0.0, 1.0);
    }
    if (constraints.controlMult !== undefined && Number.isFinite(constraints.controlMult)) {
      this.faultControlMult = THREE.MathUtils.clamp(constraints.controlMult, 0.0, 1.0);
    }
    if (constraints.flapsLocked !== undefined) {
      this.faultFlapsLocked = Boolean(constraints.flapsLocked);
    }
    if (constraints.gearLocked !== undefined) {
      this.faultGearLocked = Boolean(constraints.gearLocked);
    }
  }

  public setStructuralDamageState(state: {
    liftScale: number;
    extraDragDelta: number;
    pitchStabilityScale: number;
    yawStabilityScale: number;
    rollBias: number;
    yawBias: number;
    pitchBias: number;
    forcedStallTumble: boolean;
  }) {
    this.structuralLiftScale = THREE.MathUtils.clamp(
      Number.isFinite(state.liftScale) ? state.liftScale : 1.0,
      0.0,
      1.0
    );
    this.structuralExtraDrag = THREE.MathUtils.clamp(
      Number.isFinite(state.extraDragDelta) ? state.extraDragDelta : 0.0,
      0.0,
      0.6
    );
    this.structuralPitchStabScale = THREE.MathUtils.clamp(
      Number.isFinite(state.pitchStabilityScale) ? state.pitchStabilityScale : 1.0,
      0.05,
      1.0
    );
    this.structuralYawStabScale = THREE.MathUtils.clamp(
      Number.isFinite(state.yawStabilityScale) ? state.yawStabilityScale : 1.0,
      0.05,
      1.0
    );
    this.structuralRollBias = THREE.MathUtils.clamp(
      Number.isFinite(state.rollBias) ? state.rollBias : 0.0,
      -1.5,
      1.5
    );
    this.structuralYawBias = THREE.MathUtils.clamp(
      Number.isFinite(state.yawBias) ? state.yawBias : 0.0,
      -1.2,
      1.2
    );
    this.structuralPitchBias = THREE.MathUtils.clamp(
      Number.isFinite(state.pitchBias) ? state.pitchBias : 0.0,
      -1.2,
      1.2
    );
    this.structuralForcedTumble = Boolean(state.forcedStallTumble);
    if (this.structuralForcedTumble || Math.abs(this.structuralRollBias) > 0.3) {
      this.levelingActive = false;
    }
  }

  public setUnlimitedLimits(enabled: boolean) {
    this.unlimitedLimits = Boolean(enabled);
  }

  public isUnlimitedLimits(): boolean {
    return this.unlimitedLimits;
  }

  public resetFaultConstraints(resetAngularMomentum: boolean = false) {
    this.faultThrustMult = 1.0;
    this.faultControlMult = 1.0;
    this.faultFlapsLocked = false;
    this.faultGearLocked = false;
    this.structuralLiftScale = 1.0;
    this.structuralExtraDrag = 0.0;
    this.structuralPitchStabScale = 1.0;
    this.structuralYawStabScale = 1.0;
    this.structuralRollBias = 0.0;
    this.structuralYawBias = 0.0;
    this.structuralPitchBias = 0.0;
    this.structuralForcedTumble = false;
    if (resetAngularMomentum) {
      this.angularPitchRate = 0;
      this.angularRollRate = 0;
      this.angularYawRate = 0;
      this.isStalled = false;
    }
    this.brakeTempRatio = 0;
    this.icingLevel = 0;
    this.skinTempCelsius = Number(
      (computeAtmosphere(Math.max(0, this.altitude)).temperatureK - 273.15).toFixed(1)
    );
  }

  public applyStructuralDamageBias(
    rollBias: number,
    yawBias: number,
    pitchBias: number,
    dt: number
  ) {
    if (this.isOnGround) return;
    const safeDt = THREE.MathUtils.clamp(Number.isFinite(dt) ? dt : 0.016, 0.001, 0.05);
    if (Number.isFinite(rollBias) && rollBias !== 0) {
      this.angularRollRate = THREE.MathUtils.clamp(
        this.angularRollRate + rollBias * 1.35 * safeDt,
        -6.5,
        6.5
      );
    }
    if (Number.isFinite(yawBias) && yawBias !== 0) {
      this.angularYawRate = THREE.MathUtils.clamp(
        this.angularYawRate + yawBias * 1.05 * safeDt,
        -4.5,
        4.5
      );
    }
    if (Number.isFinite(pitchBias) && pitchBias !== 0) {
      this.angularPitchRate = THREE.MathUtils.clamp(
        this.angularPitchRate + pitchBias * 0.95 * safeDt,
        -5.0,
        5.0
      );
    }
  }

  public toggleGear(): boolean {
    if (this.faultGearLocked && !this.gearDown) {
      return this.gearDown;
    }
    this.gearDown = !this.gearDown;
    return this.gearDown;
  }

  public setFlaps(level: number) {
    if (this.faultFlapsLocked) {
      return;
    }
    this.flapsLevel = Math.max(0, Math.min(3, level));
  }

  public setBrakes(brakes: boolean) {
    this.wheelBrakes = brakes;
  }

  public setAntiIce(enabled: boolean) {
    this.antiIceEnabled = enabled;
  }

  public toggleAntiIce(): boolean {
    this.antiIceEnabled = !this.antiIceEnabled;
    return this.antiIceEnabled;
  }

  public triggerLevelWings() {
    if (!this.isOnGround) {
      this.levelingActive = true;
    }
  }

  public update(
    dt: number,
    rawInputs: FlightInputs,
    autopilot?: AutopilotState,
    weatherControl?: WeatherPhysicsControl
  ): FlightState {
    // Strictly clamp dt (1ms .. 50ms) and sub-step <= 12.5ms for frame-rate-independent 6-DOF stability
    const totalDt = Number.isFinite(dt) ? Math.max(0.001, Math.min(dt, 0.05)) : 1 / 60;
    const subSteps = Math.max(1, Math.ceil(totalDt / 0.0125));
    const subDt = totalDt / subSteps;

    // Reset per-frame transient scrape & sonic-boom accumulators before sub-stepping
    this.lastGroundScrape = null;
    let frameJustSonicBoom = false;

    const frameCoords = vector3ToLatLon(this.position);
    const approxMslMeters = Math.max(0, this.altitude - MIN_ALTITUDE);
    const frameWind = weatherControl?.windOverride ?? computeAltitudeWind(approxMslMeters, frameCoords.latitude);

    for (let step = 0; step < subSteps; step++) {
      this.stepPhysicsSubstep(subDt, rawInputs, autopilot, weatherControl, frameWind, _substepOut);
      if (_substepOut.justSonicBoom) {
        frameJustSonicBoom = true;
      }
    }

    // Re-sync final aircraft axes & compute flight instrument telemetry once per rendered frame (Zero-GC)
    const finalEarthUp = _vPos.copy(this.position).normalize();
    _vForward.set(0, 0, -1).applyQuaternion(this.rotation).normalize();
    _vUp.set(0, 1, 0).applyQuaternion(this.rotation).normalize();
    _vRight.set(1, 0, 0).applyQuaternion(this.rotation).normalize();
    const finalAglMeters = Math.max(0, this.position.length() - EARTH_RADIUS - _substepOut.postTargetAlt);

    _telFwdHoriz.copy(_vForward).addScaledVector(finalEarthUp, -_vForward.dot(finalEarthUp));
    if (_telFwdHoriz.lengthSq() > 1e-6) _telFwdHoriz.normalize();
    else _telFwdHoriz.set(0, 0, -1);
    const pitchRad = Math.asin(Math.max(-1, Math.min(1, _vForward.dot(finalEarthUp))));
    const pitchDeg = pitchRad * THREE.MathUtils.RAD2DEG;

    _telRightHoriz.crossVectors(_telFwdHoriz, finalEarthUp).normalize();
    const rollRad = Math.atan2(_vRight.dot(finalEarthUp), _vRight.dot(_telRightHoriz));
    const rollDeg = rollRad * THREE.MathUtils.RAD2DEG;

    _telNorth.copy(_tNorthPole).addScaledVector(finalEarthUp, -_tNorthPole.dot(finalEarthUp));
    if (_telNorth.lengthSq() > 1e-6) _telNorth.normalize();
    else _telNorth.set(0, 0, -1);
    _telEast.crossVectors(_telNorth, finalEarthUp).normalize();
    const headingRad = Math.atan2(_telFwdHoriz.dot(_telEast), _telFwdHoriz.dot(_telNorth));
    let headingDeg = headingRad * THREE.MathUtils.RAD2DEG;
    if (headingDeg < 0) headingDeg += 360;

    const vsiMps = this.velocity.dot(finalEarthUp);
    const vsiFpm = Math.round(vsiMps * 196.85);

    _telHoriz.copy(this.velocity).addScaledVector(finalEarthUp, -vsiMps);
    const horizGroundSpeed = _telHoriz.length();
    const fpaDeg =
      this.isOnGround || horizGroundSpeed < 2.0
        ? pitchDeg
        : Math.atan2(vsiMps, horizGroundSpeed) * THREE.MathUtils.RAD2DEG;

    let driftDeg = 0;
    if (!this.isOnGround && horizGroundSpeed >= 4.0) {
      const trackRad = Math.atan2(_telHoriz.dot(_telEast), _telHoriz.dot(_telNorth));
      const trackDeg = (trackRad * THREE.MathUtils.RAD2DEG + 360) % 360;
      driftDeg = ((trackDeg - headingDeg + 540) % 360) - 180;
    }

    const { latitude, longitude } = vector3ToLatLon(this.position);
    const finalWind = weatherControl?.windOverride ?? computeAltitudeWind(_substepOut.mslMeters, latitude);

    return {
      position: { x: this.position.x, y: this.position.y, z: this.position.z },
      velocity: { x: this.velocity.x, y: this.velocity.y, z: this.velocity.z },
      speedKmh: Math.round(this.speedKmh),
      speedKnots: Math.round(_substepOut.speedKnots),
      iasKnots: Math.round(_substepOut.iasKnots),
      tasKnots: Math.round(_substepOut.tasKnots),
      tasMs: Number(_substepOut.airSpeed.toFixed(1)),
      mach: Number(_substepOut.mach.toFixed(2)),
      altitudeMeters: Math.round(finalAglMeters),
      altitudeFeet: Math.round(finalAglMeters * 3.28084),
      vsiFpm,
      aoaDeg: Number(this.aoaDeg.toFixed(1)),
      pitchDeg: Number(pitchDeg.toFixed(1)),
      rollDeg: Number(rollDeg.toFixed(1)),
      headingDeg: Math.round(headingDeg) % 360,
      fpaDeg: Number(fpaDeg.toFixed(1)),
      driftDeg: Number(driftDeg.toFixed(1)),
      groundEffectPct: Math.round(_substepOut.geRatio * 100),
      gForce: Number(this.gForce.toFixed(1)),
      throttle: this.smoothedThrottle,
      isStalled: this.isStalled,
      health: Math.max(0, Math.round(this.health)),
      maxHealth: Math.round(this.maxHealth),
      cannonAmmo: this.cannonAmmo,
      missilesLeft: this.missilesLeft,
      flaresLeft: this.flaresLeft,
      latitude: Number(latitude.toFixed(5)),
      longitude: Number(longitude.toFixed(5)),
      gearDown: this.gearDown,
      gearDeployProgress: Number(this.gearDeployProgress.toFixed(3)),
      flapsLevel: this.flapsLevel,
      wheelBrakes: this.wheelBrakes,
      isOnGround: this.isOnGround,
      noseWheelSteerRad: Number(this.noseWheelSteerRad.toFixed(3)),
      gearCompression: Number(this.gearCompression.toFixed(3)),
      mainGearCompression: Number(this.mainGearCompression.toFixed(3)),
      noseGearCompression: Number(this.noseGearCompression.toFixed(3)),
      windSpeedKnots: finalWind.speedKnots,
      windDirectionDeg: finalWind.directionDeg,
      justSonicBoom: frameJustSonicBoom,
      touchdownEvent: this.lastTouchdownEvent,
      supercruiseActive: _substepOut.supercruiseActive,
      tvcActive: _substepOut.tvcActive,
      scramjetActive: _substepOut.scramjetActive,
      plasmaHeatIntensity: _substepOut.capabilitiesIsScramjetHypersonic
        ? computePlasmaHeatIntensity(_substepOut.mach, undefined, _substepOut.densityRatio)
        : 0,
      turbulenceIntensity: _substepOut.turbIntensity,
      reverseThrustActive: this.reverseThrustActive,
      spoilersDeployed: this.spoilersDeployed,
      isCivilian: _substepOut.isCivilian,
      groundScrape: this.lastGroundScrape,
      betaDeg: Number(_substepOut.betaDeg.toFixed(1)),
      dynamicPressureKpa: Number(_substepOut.qKpa.toFixed(2)),
      liftCoeff: Number(_substepOut.effectiveCl.toFixed(3)),
      dragCoeff: Number(_substepOut.totalCd.toFixed(4)),
      stallBuffet: Number(_substepOut.stallBuffet.toFixed(2)),
      airDensityRatio: Number(_substepOut.densityRatio.toFixed(4)),
      isOnWater: this.isOnWater,
      waterDepthRatio: Number(this.waterDepthRatio.toFixed(3)),
      hasRocketEngine: _substepOut.hasRocketEngine,
      hasRcsThrusters: _substepOut.hasRcsThrusters,
      rcsActive: _substepOut.rcsActive,
      rcsBlend: Number(_substepOut.rcsBlend.toFixed(3)),
      rcsCommand: {
        pitch: Number(_substepOut.rcsCommandPitch.toFixed(3)),
        roll: Number(_substepOut.rcsCommandRoll.toFixed(3)),
        yaw: Number(_substepOut.rcsCommandYaw.toFixed(3)),
      },
      thermalGlowIntensity: Number(_substepOut.thermalGlowIntensity.toFixed(3)),
      oatCelsius: _substepOut.oatCelsius,
      stagnationTempCelsius: _substepOut.stagnationTempCelsius,
      skinTempCelsius: _substepOut.skinTempCelsius,
      thermalLoadRatio: _substepOut.thermalLoadRatio,
      thermalWarn: _substepOut.thermalWarn,
      brakeTempRatio: Number(_substepOut.brakeTempRatio.toFixed(3)),
      windGustKnots:
        weatherControl?.windGustKnots ??
        (weatherControl?.windOverride && 'gustKnots' in weatherControl.windOverride
          ? weatherControl.windOverride.gustKnots
          : finalWind.speedKnots),
      windShearIntensity:
        weatherControl?.windShearIntensity ??
        (weatherControl?.windOverride && 'shearIntensity' in weatherControl.windOverride
          ? weatherControl.windOverride.shearIntensity
          : 0),
      icingLevel: _substepOut.icingLevel,
      inIcingConditions: _substepOut.inIcingConditions,
      antiIceEnabled: _substepOut.antiIceEnabled,
      visibilityMeters: weatherControl?.visibilityMeters,
    };
  }

  private stepPhysicsSubstep(
    clampedDt: number,
    rawInputs: FlightInputs,
    autopilot: AutopilotState | undefined,
    weatherControl: WeatherPhysicsControl | undefined,
    wind: AltitudeWindSample,
    out: SubstepTelemetry
  ): void {
    this.simTimeSec += clampedDt;
    const frictionMult = THREE.MathUtils.clamp(weatherControl?.runwayFrictionMult ?? 1.0, 0.5, 1.0);
    const sasEnabled = rawInputs.sasEnabled !== false; // Fly-by-wire SAS ON by default
    const sensitivity = rawInputs.sensitivity || 'soft';
    const gravityAccel = 9.80665;

    // 0. Shape stick inputs with GeoFS deadzone + cubic expo, unless autopilot drives directly
    let pitchCmd = shapeStickInput(rawInputs.pitch, sensitivity);
    let rollCmd = shapeStickInput(rawInputs.roll, sensitivity);
    let yawCmd = shapeStickInput(rawInputs.yaw, sensitivity, 0.05);
    let throttleCmd = Math.max(0, Math.min(1, rawInputs.throttle));

    let apAirbrake = rawInputs.airbrake || Boolean(autopilot?.enabled && autopilot?.desiredAirbrake);
    const apReverseRequested = Boolean(autopilot?.enabled && autopilot?.desiredReverseThrust);
    if (autopilot?.enabled) {
      const apOut = this.applyAutopilotGuidance(
        pitchCmd,
        rollCmd,
        yawCmd,
        throttleCmd,
        apAirbrake,
        autopilot,
        clampedDt
      );
      pitchCmd = apOut.pitch;
      rollCmd = apOut.roll;
      yawCmd = apOut.yaw;
      throttleCmd = apOut.throttle;
      apAirbrake = apOut.airbrake;
    }

    const pitchTrim = Math.max(-0.35, Math.min(0.35, rawInputs.pitchTrim ?? 0));
    const profilePre = getAircraftProfile(this.aircraft.id);
    const isCivilian = Boolean(profilePre.isCivilian);
    const hasAfterburner = profilePre.hasAfterburner !== false;
    const hasThrustReverser = Boolean(profilePre.hasThrustReverser);
    const prevSpeedMs = this.velocity.length();
    const gearReadyNow = this.gearDown && this.gearDeployProgress >= 0.45;
    const canReverseNow = computeThrustReverserSafetyDecision({
      hasThrustReverser,
      isOnGround: this.isOnGround,
      isOnWater: this.isOnWater,
      gearReady: gearReadyNow,
      speedMs: prevSpeedMs,
      requestedReverseThrust: Boolean(rawInputs.reverseThrust || apReverseRequested),
      wheelBrakes: this.wheelBrakes,
      throttleCmd,
    });
    this.reverseThrustActive = canReverseNow;
    const spoilersNow =
      apAirbrake ||
      (isCivilian &&
        this.isOnGround &&
        !this.isOnWater &&
        (canReverseNow || (this.wheelBrakes && prevSpeedMs > 8.0)));
    this.spoilersDeployed = spoilersNow;

    // Smooth actuator & turbine spool lag (high-bypass turbofans spool more smoothly than fighter jets)
    const stickAlpha = 1 - Math.exp(-clampedDt / (isCivilian ? 0.165 : 0.125));
    const engineTau = hasAfterburner ? 0.26 : 0.65;
    const engineAlpha = 1 - Math.exp(-clampedDt / engineTau);
    const targetSpoolThrottle = canReverseNow
      ? Math.max(throttleCmd, rawInputs.reverseThrust || apReverseRequested ? 0.72 : 0.45)
      : throttleCmd;
    this.smoothedPitch += (pitchCmd - this.smoothedPitch) * stickAlpha;
    this.smoothedRoll += (rollCmd - this.smoothedRoll) * stickAlpha;
    this.smoothedYaw += (yawCmd - this.smoothedYaw) * stickAlpha;
    this.smoothedThrottle += (targetSpoolThrottle - this.smoothedThrottle) * engineAlpha;

    const engineMult = 1.0 + this.upgrades.engine * 0.14;
    const aeroMult = 1.0 + this.upgrades.aerodynamics * 0.12;
    const durMult = 1.0 + this.upgrades.durability * 0.15;

    // 1. Spherical Earth + 3D Sloped Multi-Point Terrain Height & ISA Atmosphere
    const distFromCenter = this.position.length();
    const earthUp = _vPos.copy(this.position).normalize();
    const wheelDrop = this.getEffectiveSupportHeight();
    const groundSample = this.sampleFootprintSurface(
      this.position,
      earthUp,
      this.rotation,
      wheelDrop,
      _tNormal
    );
    this.lastGroundElevation = groundSample.elevationMeters;
    if (!this.isOnGround) {
      this.lastGroundNormal.copy(_tNormal);
    }

    const preCoords = extractExactLatLon(earthUp);
    const preWaterState = evaluateWaterSurfaceState(
      preCoords.latDeg,
      preCoords.lonDeg,
      GLOBAL_AIRPORTS,
      groundSample.elevationMeters,
      this.simTimeSec,
      wind.eastMs,
      wind.northMs
    );
    const groundSurfaceAlt = groundSample.targetCenterAlt + (preWaterState.isWater ? preWaterState.waveHeightM : 0);
    const distAboveGround = distFromCenter - (EARTH_RADIUS + groundSurfaceAlt);
    this.altitude = Math.max(groundSurfaceAlt, distFromCenter - EARTH_RADIUS);
    const aglMeters = Math.max(0, distAboveGround);
    const mslMeters = Math.max(0, groundSample.elevationMeters + aglMeters);
    const atm = computeAtmosphere(mslMeters);

    // 1b. Local 3D Atmospheric Wind Vector (altitude profile or live weather panel override)
    _wNorth.copy(_tNorthPole).addScaledVector(earthUp, -_tNorthPole.dot(earthUp));
    if (_wNorth.lengthSq() < 1e-6) {
      _wNorth.set(0, 0, -1);
    } else {
      _wNorth.normalize();
    }
    _wEast.crossVectors(_wNorth, earthUp).normalize();
    _vWind.copy(_wEast).multiplyScalar(wind.eastMs).addScaledVector(_wNorth, wind.northMs);

    // 2. Local Aircraft Axes
    _mat4.makeRotationFromQuaternion(this.rotation);
    _vForward.set(0, 0, -1).applyQuaternion(this.rotation).normalize();
    _vUp.set(0, 1, 0).applyQuaternion(this.rotation).normalize();
    _vRight.set(1, 0, 0).applyQuaternion(this.rotation).normalize();

    // Animate landing gear deployment smoothly (~1.2 seconds full cycle)
    const gearTarget = this.gearDown ? 1.0 : 0.0;
    if (this.gearDeployProgress < gearTarget) {
      this.gearDeployProgress = Math.min(1.0, this.gearDeployProgress + clampedDt / 1.2);
    } else if (this.gearDeployProgress > gearTarget) {
      this.gearDeployProgress = Math.max(0.0, this.gearDeployProgress - clampedDt / 1.2);
    }

    // 3. Sloped Terrain & Ocean Water Touchdown, Hydrodynamic Planing, Bounce / Scrape & dt-Stable Friction
    const wasOnGround = this.isOnGround;
    const preIsOnWater = preWaterState.isWater;
    let extraScrapeDecelMs2 = 0;
    let waterWavePitchRate = 0;
    let waterWaveRollRate = 0;
    const prePitchUpRad = Math.asin(THREE.MathUtils.clamp(_vForward.dot(_tNormal), -1, 1));
    const normalVelocity = this.velocity.dot(_tNormal);
    const preAirframeContact =
      distAboveGround <= 0.12 &&
      groundSample.limitingPoint !== null &&
      groundSample.airframeRequiredAlt >= groundSample.gearRequiredAlt - 0.035;

    const capsPre = computeAircraftCapabilities(this.aircraft.id);
    const preFlapsStallSlope = isCivilian ? 0.21 : 0.16;
    const minPreFlightIasMs =
      this.aircraft.baseStats.stallSpeed /
      (1 + this.upgrades.aerodynamics * 0.08) /
      ((1.0 + this.flapsLevel * preFlapsStallSlope) * (rawInputs.difficulty === 'arcade' ? 1.28 : 1.0)) /
      3.6;

    // Decouple pitch attitude from liftoff: only true vertical lift >= weight allows takeoff climb
    const preVerticalLift = this.lastLiftMag * Math.max(0, _vUp.dot(_tNormal));
    const hasFlyingLift =
      preVerticalLift >= gravityAccel * groundSample.slopeCos * 0.995 &&
      this.velocity.length() > minPreFlightIasMs * 0.72;
    const wantsTakeoffClimb =
      (hasFlyingLift && (this.smoothedPitch > 0.01 || prePitchUpRad > 0.015 || normalVelocity > 0.05)) ||
      (normalVelocity > 1.2 && preVerticalLift >= gravityAccel * groundSample.slopeCos * 0.85);

    // When already airborne and climbing away cleanly, never snap back down into ground contact band
    const shouldEvaluatePreGround = wasOnGround
      ? distAboveGround <= (wantsTakeoffClimb ? 0.14 : 1.45)
      : (distAboveGround <= 0.14 && normalVelocity <= -0.05) ||
        (distAboveGround <= 0.01 && normalVelocity <= 0.02) ||
        (preAirframeContact && (!wantsTakeoffClimb || normalVelocity <= 0.05));

    if (shouldEvaluatePreGround) {
      const upDotNormal = _vUp.dot(_tNormal);
      const fwdDotNormal = _vForward.dot(_tNormal);
      const impact = resolveGroundContactImpact({
        gearDown: this.gearDown && !preAirframeContact,
        gearDeployProgress: preAirframeContact ? 0.0 : this.gearDeployProgress,
        normalVelocityMs: normalVelocity,
        forwardSpeedMs: this.velocity.length(),
        upDotNormal,
        fwdDotNormal,
        wasOnGround,
        durabilityMult: durMult,
      });

      extraScrapeDecelMs2 = impact.scrapeDecelMs2;
      if (preAirframeContact && groundSample.limitingPoint) {
        const fwdSpd = this.velocity.length();
        const scrapeIntensity = THREE.MathUtils.clamp((fwdSpd - 4) / 65, 0.15, 1.0);
        this.lastGroundScrape = {
          kind: groundSample.limitingPoint.kind,
          intensity: scrapeIntensity,
          localX: groundSample.limitingPoint.x,
          localY: groundSample.limitingPoint.y,
          localZ: groundSample.limitingPoint.z,
        };
        extraScrapeDecelMs2 = Math.max(extraScrapeDecelMs2, 3.6);
        // Solid terrain/runway tailstrike gently limits nose-up flare; compliant ocean water permits bow-up planing
        if (!preIsOnWater && (groundSample.limitingPoint.kind === 'engine' || groundSample.limitingPoint.kind === 'tail')) {
          const tsLimit = computeTailstrikePitchLimitRad(
            profilePre,
            this.gearDeployProgress,
            this.mainGearCompression
          );
          this.groundFlarePitchRad = Math.min(this.groundFlarePitchRad, tsLimit);
          if (this.angularPitchRate > 0) {
            this.angularPitchRate *= Math.exp(-clampedDt * 18.0);
          }
        }
      }

      if (impact.outcome === 'bounce' && !(preIsOnWater && Math.abs(normalVelocity) < 8.5)) {
        this.isOnGround = false;
        this.isOnWater = false;
        this.waterDepthRatio = 0;
        this.airborneSeconds = 0;
        if (distAboveGround < 0) {
          this.position.copy(earthUp).multiplyScalar(EARTH_RADIUS + groundSurfaceAlt);
          this.altitude = groundSurfaceAlt;
        }
        if (!wasOnGround && this.gearDown && !preIsOnWater) {
          const vsiFpm = Math.round(normalVelocity * 196.85);
          this.lastTouchdownEvent = { vsiFpm, grade: 'HARD', id: ++this.touchdownSeq };
        }
        const profileMassKg = getAircraftProfile(this.aircraft.id).emptyMassKg * 1.18;
        const impactMain = computeOleoTouchdownSpike(normalVelocity, profileMassKg, true, Math.max(0, prePitchUpRad));
        this.mainGearCompression = Math.max(this.mainGearCompression, impactMain);
        this.gearCompression = Math.max(this.gearCompression, impactMain);

        // Cushion non-upright / steep nose-down bounces smoothly toward terrain slope so plane stays controllable
        if (upDotNormal < 0.52 || fwdDotNormal < -0.18) {
          _tSlopeFwd.copy(_vForward).addScaledVector(_tNormal, -_vForward.dot(_tNormal));
          if (_tSlopeFwd.lengthSq() < 1e-6) {
            _tSlopeFwd.set(0, 0, -1).addScaledVector(_tNormal, -_tNormal.z);
          }
          _tSlopeFwd.normalize();
          _tSlopeRight.crossVectors(_tSlopeFwd, _tNormal).normalize();
          _tNegFwd.copy(_tSlopeFwd).negate();
          _mat4.makeBasis(_tSlopeRight, _tNormal, _tNegFwd);
          _qGround.setFromRotationMatrix(_mat4);
          this.rotation.slerp(_qGround, 0.36);
          this.rotation.normalize();
          this.angularPitchRate *= 0.45;
          this.angularRollRate *= 0.45;
        }

        // Reflect vertical energy via oleo rebound while preserving forward momentum (Zero-GC)
        _vTangent.copy(this.velocity).addScaledVector(_tNormal, -normalVelocity);
        _vTangent.multiplyScalar(impact.tangentialRetention);
        this.velocity.copy(_vTangent).addScaledVector(_tNormal, impact.reboundNormalVelMs);
      } else {
        // Normal gear roll, belly scrape, or ocean water planing
        if (wantsTakeoffClimb && normalVelocity > 0.08 && distAboveGround > 0.01) {
          // Rising cleanly off surface: release ground/water contact smoothly without resetting flare pitch
          this.isOnGround = false;
          this.isOnWater = false;
          this.waterDepthRatio = 0;
          this.groundFlarePitchRad *= Math.exp(-clampedDt * 8.0);
        } else {
          this.isOnGround = preIsOnWater ? true : impact.isGrounded;
          this.isOnWater = preIsOnWater;
          this.waterDepthRatio = preIsOnWater ? preWaterState.depthRatio : 0;
          if (preIsOnWater) {
            this.isOnPavedRunway = false;
          }

          if (distAboveGround < 0 || (!wantsTakeoffClimb && normalVelocity <= 0.08)) {
            this.position.copy(earthUp).multiplyScalar(EARTH_RADIUS + groundSurfaceAlt);
            this.altitude = groundSurfaceAlt;
          }

          if (!wasOnGround && this.airborneSeconds >= 1.5 && this.gearDown && !preIsOnWater) {
            const vsiFpm = Math.round(normalVelocity * 196.85);
            const absFpm = Math.abs(vsiFpm);
            const grade: 'BUTTER' | 'GOOD' | 'HARD' =
              absFpm <= 220 ? 'BUTTER' : absFpm <= 550 ? 'GOOD' : 'HARD';
            this.lastTouchdownEvent = { vsiFpm, grade, id: ++this.touchdownSeq };
          }
          if (!wasOnGround) {
            this.groundFlarePitchRad = THREE.MathUtils.clamp(
              Math.asin(Math.max(0, _vForward.dot(_tNormal))),
              0,
              0.21
            );
            const profileMassKg = getAircraftProfile(this.aircraft.id).emptyMassKg * 1.18;
            const impactMain = computeOleoTouchdownSpike(normalVelocity, profileMassKg, true, this.groundFlarePitchRad);
            const impactNose = computeOleoTouchdownSpike(normalVelocity, profileMassKg, false, this.groundFlarePitchRad);
            this.mainGearCompression = Math.max(this.mainGearCompression, impactMain);
            this.noseGearCompression = Math.max(this.noseGearCompression, impactNose);
            this.gearCompression = Math.max(this.gearCompression, impactMain);
          }
          this.airborneSeconds = 0;

          // Eliminate downward penetration immediately; softly bleed non-climbing upward hop instead of hard-zeroing
          const vNormRes = this.velocity.dot(_tNormal);
          if (vNormRes < 0) {
            this.velocity.addScaledVector(_tNormal, -vNormRes);
          } else if (!wantsTakeoffClimb && vNormRes > 0) {
            const bleedFrac = 1 - Math.exp(-clampedDt * (preIsOnWater ? 12.0 : 22.0));
            this.velocity.addScaledVector(_tNormal, -vNormRes * bleedFrac);
          }

          // Decompose ground velocity into longitudinal & lateral tangent directions
          _tSlopeFwd.copy(_vForward).addScaledVector(_tNormal, -_vForward.dot(_tNormal));
          if (_tSlopeFwd.lengthSq() < 1e-6) {
            _tSlopeFwd.set(0, 0, -1).addScaledVector(_tNormal, -_tNormal.z);
          }
          _tSlopeFwd.normalize();
          _tSlopeRight.crossVectors(_tSlopeFwd, _tNormal).normalize();

          if (preIsOnWater) {
            const waterSplashLongRetain =
              wasOnGround || normalVelocity >= -1.2 ? 1.0 : Math.max(0.95, impact.tangentialRetention);
            const waterSplashLatRetain = wasOnGround || normalVelocity >= -1.2 ? 1.0 : 0.96;
            const hydro = applyWaterSurfaceHydrodynamics({
              vLong: this.velocity.dot(_tSlopeFwd) * waterSplashLongRetain,
              vLat: this.velocity.dot(_tSlopeRight) * waterSplashLatRetain,
              vNorm: Math.max(0, this.velocity.dot(_tNormal)),
              dt: clampedDt,
              gearReady: this.gearDown && this.gearDeployProgress >= 0.45 && !preAirframeContact,
              throttleCmd,
              waveHeightM: preWaterState.waveHeightM,
              windSpeedMs: wind.speedMs,
              liftRelief: Math.min(0.95, Math.max(0, this.lastLiftMag / gravityAccel)),
            });
            waterWavePitchRate = hydro.wavePitchImpulseRadS;
            waterWaveRollRate = hydro.waveRollImpulseRadS;
            this.velocity
              .copy(_tSlopeFwd)
              .multiplyScalar(hydro.vLong)
              .addScaledVector(_tSlopeRight, hydro.vLat)
              .addScaledVector(_tNormal, hydro.vNorm);
          } else {
            const vNormKeep = Math.max(0, this.velocity.dot(_tNormal));
            const reverseDecelMs2 = canReverseNow
              ? (rawInputs.reverseThrust ? 6.8 : 4.5) * (0.58 + 0.42 * THREE.MathUtils.clamp(this.velocity.length() / 70, 0, 1))
              : 0;
            const brakeSpec = getAircraftBrakeSpec(this.aircraft.id);
            const dampedGround = applyGroundFrictionAndBrakes({
              vLong: this.velocity.dot(_tSlopeFwd) * impact.tangentialRetention,
              vLat: this.velocity.dot(_tSlopeRight) * impact.tangentialRetention,
              dt: clampedDt,
              isOnPavedRunway: this.isOnPavedRunway,
              wheelBrakes: this.wheelBrakes,
              gearReady: this.gearDown && this.gearDeployProgress >= 0.45 && !preAirframeContact,
              frictionMult,
              throttleCmd,
              extraScrapeDecelMs2,
              reverseDecelMs2,
              spoilersDeployed: spoilersNow,
              liftRelief: Math.min(0.94, Math.max(0, this.lastLiftMag / gravityAccel)),
              brakeTempRatio: this.brakeTempRatio,
              brakeDecelMaxMs2: brakeSpec.maxDecelMs2,
              brakeFadeStartRatio: brakeSpec.fadeStartRatio,
              brakeMaxFadeLoss: brakeSpec.maxFadeLoss,
            });
            this.velocity
              .copy(_tSlopeFwd)
              .multiplyScalar(dampedGround.vLong)
              .addScaledVector(_tSlopeRight, dampedGround.vLat)
              .addScaledVector(_tNormal, vNormKeep);
          }
        }
      }
    } else {
      this.isOnGround = false;
      this.isOnWater = false;
      this.waterDepthRatio = 0;
      this.groundFlarePitchRad *= Math.exp(-clampedDt * 8.0);
      this.airborneSeconds += clampedDt;
    }

    // 4. Ground Speed vs True Airspeed (TAS, IAS, Mach, Dynamic Pressure q) & Airflow Angles (AoA, Sideslip Beta)
    const groundSpeed = this.velocity.length();
    this.speedKmh = groundSpeed * 3.6;
    const speedKnots = this.speedKmh * 0.539957;

    // Gate surface crosswind smoothly on ground (< 18 m/s tire grip holds stationary parked jets steady)
    const windInfluence = this.isOnGround
      ? THREE.MathUtils.clamp((groundSpeed - 18) / 28, 0, 0.35)
      : 1.0;
    _vAirVel.copy(this.velocity).addScaledVector(_vWind, -windInfluence);

    const airSpeed = _vAirVel.length(); // True Airspeed (TAS) m/s relative to moving airmass
    const speed = groundSpeed;
    const dynP = computeDynamicPressure(atm.densityKgM3, airSpeed);
    const qBar = dynP.qPa;
    const qRatio = dynP.qRatio;
    const sqrtSigma = dynP.sqrtSigma;
    const iasMs = dynP.iasMs;
    const iasKnots = iasMs * 3.6 * 0.539957;
    const tasKnots = airSpeed * 3.6 * 0.539957;
    const mach = airSpeed / atm.speedOfSoundMs;

    let justSonicBoom = false;
    if (mach >= 1.0 && !this.hadSonicBoom) {
      this.hadSonicBoom = true;
      justSonicBoom = true;
    } else if (mach < 0.95) {
      this.hadSonicBoom = false;
    }

    const vFwd = this.velocity.dot(_vForward);
    const airFwd = _vAirVel.dot(_vForward);
    const airUp = _vAirVel.dot(_vUp);
    const airRight = _vAirVel.dot(_vRight);

    // True Angle of Attack (alpha) & Sideslip (beta) relative to airflow vector
    const capabilities = computeAircraftCapabilities(this.aircraft.id);
    const aeroPolar = getAircraftAeroPolar(this.aircraft.id);
    const tvcActive = capabilities.hasTvc2D && !this.isOnGround;
    const maxAngleAoaDeg = tvcActive ? 68 : 45;
    const airflow = computeAirflowAngles(airFwd, airUp, airRight, airSpeed, maxAngleAoaDeg, false);
    const rawAoaRad = airflow.aoaRad;
    const betaRad = airflow.betaRad;
    this.aoaDeg = airflow.aoaDeg;

    // 4b. Structural Airframe Icing & Anti-Ice Bleed-Air Shedding
    const activeAntiIce = weatherControl?.antiIceEnabled ?? rawInputs.antiIce ?? this.antiIceEnabled;
    this.antiIceEnabled = Boolean(activeAntiIce);
    const icingStep = stepAirframeIcing({
      prevIcingLevel: this.icingLevel,
      oatCelsius: atm.temperatureK - 273.15,
      skinTempCelsius: this.skinTempCelsius,
      cloudDensity: weatherControl?.cloudDensity ?? 0.25,
      inCloudFactor: weatherControl?.inCloudFactor ?? 0,
      precipitationType: weatherControl?.precipitationType ?? 'none',
      precipitationIntensity: weatherControl?.precipitationIntensity ?? 0,
      altitudeMeters: mslMeters,
      antiIceEnabled: this.antiIceEnabled,
      dt: clampedDt,
    });
    this.icingLevel = icingStep.icingLevel;

    // 5. Stall Physics: depends on BOTH IAS (dynamic pressure) and critical AoA with stall hysteresis
    // In exo-atmospheric ballistic RCS regime (> ~25 km), low IAS is normal near-vacuum physics rather than wing stall
    const rcsBlend = computeRcsControlBlend(qBar, mslMeters, capabilities.hasRcsThrusters, this.isOnGround);
    const ballisticVacuumExempt = rcsBlend.rcsActive || (capabilities.hasRcsThrusters && mslMeters > 23000 && qBar < 900);
    const isArcade = rawInputs.difficulty === 'arcade';
    const flapsStallSlope = isCivilian ? 0.21 : 0.16;
    const flapsStallFactor = (1.0 + this.flapsLevel * flapsStallSlope) * (isArcade ? 1.28 : 1.0);
    const baseCriticalAoa = tvcActive ? aeroPolar.criticalAoaDeg : Math.min(22.0, aeroPolar.criticalAoaDeg);
    const criticalAoaDeg = Math.max(
      9.0,
      (isArcade ? baseCriticalAoa + 8.0 : baseCriticalAoa) + this.flapsLevel * 1.5 - icingStep.criticalAoaLossDeg
    );
    const minFlightIasMs =
      (this.aircraft.baseStats.stallSpeed / (1 + this.upgrades.aerodynamics * 0.08) / flapsStallFactor / 3.6) *
      icingStep.stallSpeedMult;
    const iasHysteresisMult = this.isStalled ? 1.05 : 1.0;

    const iasStalled =
      !tvcActive &&
      !ballisticVacuumExempt &&
      iasMs < minFlightIasMs * iasHysteresisMult &&
      aglMeters > 12 &&
      !this.isOnGround;
    const effectiveAoaCrit = this.isStalled ? Math.max(10, criticalAoaDeg - 2.0) : criticalAoaDeg;
    const aoaStalled =
      !ballisticVacuumExempt &&
      Math.abs(this.aoaDeg) > effectiveAoaCrit &&
      airSpeed > 25 &&
      !this.isOnGround;
    const wasStalled = this.isStalled;
    this.isStalled = iasStalled || aoaStalled || (this.structuralForcedTumble && !this.isOnGround);
    const iasStallDepth =
      !tvcActive && !ballisticVacuumExempt && aglMeters > 12 && !this.isOnGround
        ? smoothstep01((minFlightIasMs * iasHysteresisMult - iasMs) / Math.max(4, minFlightIasMs * 0.18))
        : 0;

    // 6. Turbine / High-Bypass Turbofan / TBCC Scramjet / XLR99 Liquid Rocket Thrust
    const maxThrustAccel = this.aircraft.baseStats.acceleration * engineMult * 0.72 * this.faultThrustMult;
    const isAfterburner = hasAfterburner && this.smoothedThrottle > 0.85;
    const supercruiseActive =
      capabilities.supercruiseMach > 1.0 && !isAfterburner && mach >= 1.2 && !this.isOnGround;

    // SR-72 Darkstar TBCC Dual-Mode Scramjet ignites above 50,000 ft (15,240m) & Mach >= 2.95
    const profile = getAircraftProfile(this.aircraft.id);
    const scramMinAlt = profile.vfxThresholds.scramjetMinAltMeters || 15240;
    const scramMinMach = profile.vfxThresholds.scramjetMinMach || 2.95;
    const scramjetActive = Boolean(
      capabilities.isScramjetHypersonic &&
        mslMeters >= scramMinAlt &&
        mach >= scramMinMach &&
        this.smoothedThrottle > 0.72 &&
        !this.isOnGround
    );

    const propulsion = computePropulsionThrustFactor({
      densityRatio: atm.densityRatio,
      mach,
      hasAfterburner,
      isAfterburner,
      isCivilian,
      smoothedThrottle: this.smoothedThrottle,
      supercruiseMach: capabilities.supercruiseMach,
      isScramjetHypersonic: capabilities.isScramjetHypersonic,
      scramjetActive,
      scramjetMinMach: scramMinMach,
      maxMach: profile.maxMach,
      hasRocketEngine: capabilities.hasRocketEngine,
      unlimitedLimits: this.unlimitedLimits,
    });

    const reverserCowlOpenOnGround =
      hasThrustReverser &&
      this.isOnGround &&
      !this.isOnWater &&
      gearReadyNow &&
      prevSpeedMs <= 105 &&
      (canReverseNow || Boolean(rawInputs.reverseThrust));
    let thrustMag = reverserCowlOpenOnGround
      ? 0
      : maxThrustAccel *
        propulsion.throttleFactor *
        propulsion.densityAndMachMult *
        propulsion.supercruiseMult *
        propulsion.scramjetMult;
    if (rawInputs.firingCannon && this.cannonAmmo > 0 && capabilities.cannonRecoilMs2 > 0) {
      // Iconic A-10C GAU-8/A 30mm rotary cannon firing recoil slows airspeed noticeably!
      thrustMag -= capabilities.cannonRecoilMs2;
    }
    _vThrust.copy(_vForward).multiplyScalar(thrustMag);

    // 7. Aerodynamic Lift Curve: CL(alpha, Mach, flaps) -> L/m = q * (S / m_ref) * CL * GroundEffect(h/b, AR)
    const effectiveAr = computeEffectiveAspectRatio(aeroPolar, mach);
    const effectiveSpanM = computeEffectiveWingspanMeters(aeroPolar, mach);
    const groundEffect = computeGroundEffect(aglMeters, effectiveSpanM, effectiveAr);
    const geRatio = groundEffect.geRatio;
    const groundEffectBoost = groundEffect.liftBoost;

    const liftCurve = computeAeroLiftCurve({
      polar: aeroPolar,
      aoaRad: rawAoaRad,
      aoaDeg: this.aoaDeg,
      mach,
      flapsLevel: this.flapsLevel,
      criticalAoaDeg,
      aeroUpgradeMult: aeroMult,
      hasTvc2D: tvcActive,
      wasStalled,
    });
    const structuralLimits = getAircraftStructuralGLimits(this.aircraft.id, sasEnabled, aeroMult);
    const maxStructuralG = structuralLimits.maxG;
    const minStructuralG = structuralLimits.minG;

    const stallDepth = ballisticVacuumExempt ? 0 : Math.max(iasStallDepth, liftCurve.stallDepth);
    const buffet = computeAeroBuffet({
      stallBuffetIntensity: liftCurve.stallBuffetIntensity,
      iasStallDepth,
      mach,
      qPa: qBar,
      aoaDeg: this.aoaDeg,
      criticalAoaDeg,
      absGForce: Math.abs(this.gForce),
      maxStructuralG,
      isOnGround: this.isOnGround,
      isVacuumExempt: ballisticVacuumExempt,
      tvcActive,
      isWaverider: capabilities.isScramjetHypersonic,
    });
    const stallBuffet = buffet.totalBuffet;

    const spoilerLiftDump = this.isOnGround && spoilersNow ? 0.52 : 1.0;
    let liftMag =
      qBar *
      aeroPolar.wingLoadingFactor *
      liftCurve.cl *
      icingStep.liftMult *
      groundEffectBoost *
      spoilerLiftDump *
      this.structuralLiftScale;
    if (sasEnabled && !this.isOnGround && this.structuralLiftScale >= 0.72 && !this.structuralForcedTumble) {
      // C1-smooth Fly-by-Wire 1G trim blend (disabled when structural wing/fuselage damage occurs)
      const stickCenterWeight = 1 - smoothstep01((Math.abs(this.smoothedPitch) - 0.015) / 0.095);
      const speedAuthWeight = smoothstep01((iasMs - minFlightIasMs * 1.02) / Math.max(4, minFlightIasMs * 0.28));
      const trimBlend = 0.42 * stickCenterWeight * speedAuthWeight * (1 - stallDepth);
      if (trimBlend > 0.001) {
        const upAlign = Math.max(0, _vUp.dot(earthUp));
        const trimTargetLift = gravityAccel * upAlign * this.structuralLiftScale;
        liftMag = THREE.MathUtils.lerp(liftMag, trimTargetLift, trimBlend);
      }
    }

    // Per-aircraft structural FLCS fly-by-wire load-factor limiter (+2.5G/-1.0G A350 vs +6.5G F-14 vs +7.33G A-10 vs +9.0G F-16/F-22/Su-57)
    liftMag = THREE.MathUtils.clamp(liftMag, minStructuralG * gravityAccel, maxStructuralG * gravityAccel);
    if (this.structuralLiftScale <= 0.01) {
      liftMag = 0;
    }

    // Smoothly blend nosewheel lift relief during takeoff roll instead of hard threshold cutoff
    if (this.isOnGround) {
      const pitchRelease = Math.max(
        smoothstep01((this.smoothedPitch - 0.01) / 0.055),
        smoothstep01((prePitchUpRad - 0.015) / 0.045),
        smoothstep01((pitchTrim - 0.01) / 0.05),
        smoothstep01((groundSpeed - 95) / 22)
      );
      const noseHoldMaxLift = gravityAccel * groundSample.slopeCos * 0.90;
      if (liftMag > noseHoldMaxLift && pitchRelease < 1.0) {
        liftMag = THREE.MathUtils.lerp(noseHoldMaxLift, liftMag, pitchRelease);
      }
    }
    this.lastLiftMag = liftMag;

    // Lift acts strictly perpendicular to relative airflow vector (_vAirVel) in the aircraft lift plane
    if (airSpeed > 5) {
      _vAirDir.copy(_vAirVel).multiplyScalar(1 / airSpeed);
      _vLiftDir.copy(_vUp).addScaledVector(_vAirDir, -_vUp.dot(_vAirDir));
      if (_vLiftDir.lengthSq() > 1e-6) {
        _vLiftDir.normalize();
      } else {
        _vLiftDir.copy(_vUp);
      }
    } else {
      _vLiftDir.copy(_vUp);
    }
    _vLift.copy(_vLiftDir).multiplyScalar(liftMag);

    // 8. Full Aerodynamic Drag Polar: CD0 + CD_config + CL^2/(pi*AR*e) Induced Drag + Wave Drag + Sideslip
    const targetMaxSpeedMs = (this.aircraft.baseStats.maxSpeed / 3.6) * engineMult;
    const maxPowerAccel = maxThrustAccel * (hasAfterburner ? 1.24 : 1.0);
    const thrustMatchedCd0 = this.unlimitedLimits
      ? aeroPolar.cd0CleanFloor
      : Math.max(
          aeroPolar.cd0CleanFloor,
          (2.0 * maxPowerAccel) / (SEA_LEVEL_DENSITY * targetMaxSpeedMs * targetMaxSpeedMs * aeroPolar.wingLoadingFactor)
        );
    // Use effective load-matched CL for induced drag so SAS 1G trim matches real induced energy bleed
    const effectiveCl = qBar * aeroPolar.wingLoadingFactor > 0.05
      ? liftMag / (qBar * aeroPolar.wingLoadingFactor * groundEffectBoost * spoilerLiftDump)
      : liftCurve.cl;

    const dragPolar = computeDragPolar({
      polar: aeroPolar,
      cl: effectiveCl,
      mach,
      betaRad,
      qPa: qBar,
      gearDeployProgress: this.gearDeployProgress,
      flapsLevel: this.flapsLevel,
      spoilersDeployed: spoilersNow,
      groundEffectRatio: geRatio,
      groundEffectInducedMult: groundEffect.inducedDragMult,
      boundaryRatio: liftCurve.boundaryRatio,
      stallDepth,
      aeroUpgradeMult: aeroMult,
      calibratedCd0: thrustMatchedCd0,
      isScramjetHypersonic: capabilities.isScramjetHypersonic,
      scramjetActive,
      hasSupercruise: capabilities.supercruiseMach > 1.0,
      aoaDeg: this.aoaDeg,
    });

    // Evaluate per-component multi-angle aerodynamics (Zero-GC)
    _componentAeroInput.aircraftId = this.aircraft.id;
    _componentAeroInput.polar = aeroPolar;
    _componentAeroInput.densityKgM3 = atm.densityKgM3;
    _componentAeroInput.airFwdMs = airFwd;
    _componentAeroInput.airUpMs = airUp;
    _componentAeroInput.airRightMs = airRight;
    _componentAeroInput.airSpeedMs = airSpeed;
    _componentAeroInput.omegaPitchRadS = this.angularPitchRate;
    _componentAeroInput.omegaRollRadS = this.angularRollRate;
    _componentAeroInput.omegaYawRadS = this.angularYawRate;
    _componentAeroInput.pitchCmd = this.smoothedPitch + pitchTrim;
    _componentAeroInput.rollCmd = this.smoothedRoll;
    _componentAeroInput.yawCmd = this.smoothedYaw;
    _componentAeroInput.flapsLevel = this.flapsLevel;
    _componentAeroInput.spoilersDeployed = spoilersNow;
    _componentAeroInput.gearDeployProgress = this.gearDeployProgress;
    _componentAeroInput.mach = mach;
    _componentAeroInput.criticalAoaDeg = criticalAoaDeg;
    _componentAeroInput.aeroUpgradeMult = aeroMult;
    _componentAeroInput.groundEffectRatio = geRatio;
    _componentAeroInput.hasTvc2D = tvcActive;
    _componentAeroInput.wasStalled = wasStalled;
    evaluateComponentAerodynamics(_componentAeroInput, _componentAeroOut);

    const compExtraDragAccel =
      Math.max(0, qBar) *
      aeroPolar.wingLoadingFactor *
      (_componentAeroOut.totalComponentDeltaCd + icingStep.dragDeltaCd + this.structuralExtraDrag);
    const totalEffectiveCd =
      dragPolar.totalCd + _componentAeroOut.totalComponentDeltaCd + icingStep.dragDeltaCd + this.structuralExtraDrag;
    const combinedDragAccelMs2 = dragPolar.dragAccelMs2 + compExtraDragAccel;

    const diveSin = airSpeed > 1 && !this.isOnGround ? Math.max(0, -_vAirVel.dot(earthUp) / airSpeed) : 0;

    // Clamp drag impulse per dt so extreme speeds or large dt never reverse airspeed vector
    const safeDragAccel = airSpeed > 0.01 ? Math.min(combinedDragAccelMs2, (airSpeed * 0.85) / clampedDt) : 0;

    if (airSpeed > 0.01) {
      _vDrag.copy(_vAirVel).normalize().multiplyScalar(-safeDragAccel);
    } else {
      _vDrag.set(0, 0, 0);
    }

    // 9. Lateral Keel / Side Force against sideslip betaRad + fuselage/fin component crossflow
    const sideForceCoeff = -0.82 * Math.sin(betaRad) * (this.isOnGround ? 2.4 : 1.0);
    const sideSlipForce =
      qBar * aeroPolar.wingLoadingFactor * sideForceCoeff +
      (!this.isOnGround ? _componentAeroOut.sideForceAccelMs2 * 0.45 : 0) -
      (this.isOnGround ? airRight * 0.45 : airRight * 0.14 * Math.min(1.8, sqrtSigma));
    _vSideForce.copy(_vRight).multiplyScalar(sideSlipForce);

    // 10. Atmospheric Turbulence & Cloud-Layer Micro-Gust Perturbations
    const turb = computeAtmosphericTurbulence({
      timeSec: this.simTimeSec,
      altitudeMeters: mslMeters,
      airSpeedMs: airSpeed,
      windSpeedMs: wind.speedMs,
      cloudDensity: weatherControl?.cloudDensity ?? 0.25,
      precipitationType: weatherControl?.precipitationType,
      precipitationIntensity: weatherControl?.precipitationIntensity,
      windShearIntensity: weatherControl?.windShearIntensity,
      isOnGround: this.isOnGround,
    });

    // 11. Spherical Gravity + Potential-to-Kinetic Energy Exchange + Vertical Drafts
    const draftAccelMs2 = this.isOnGround ? 0 : (weatherControl?.verticalDraftMs ?? 0) * 0.55;
    _vGravity.copy(earthUp).multiplyScalar(-gravityAccel + turb.verticalAccelMs2 + draftAccelMs2);
    if (diveSin > 0.02 && !apAirbrake && airSpeed > 5) {
      const diveAssist = gravityAccel * 0.50 * diveSin;
      _vGravity.addScaledVector(_vForward, diveAssist);
    }

    // 12. Integrate Velocity & Position (preserving tangential downslope gravity & static brake hold)
    _vTotalAccel.copy(_vThrust).add(_vDrag).add(_vLift).add(_vSideForce).add(_vGravity);
    if (this.isOnGround) {
      const accelIntoSlope = _vTotalAccel.dot(_tNormal);
      if (accelIntoSlope < 0) {
        // Normal reaction balances downward gravity; upward lift & tangential slope acceleration remain free!
        _vTotalAccel.addScaledVector(_tNormal, -accelIntoSlope);
      }

      // Static wheel brake hold prevents slow creep on dry/paved slopes (never locks stationary on floating water)
      if (this.wheelBrakes && !preIsOnWater && throttleCmd < 0.12 && this.velocity.lengthSq() < 0.12) {
        const normalPart = _vTotalAccel.dot(_tNormal);
        _tAccelTan.copy(_vTotalAccel).addScaledVector(_tNormal, -normalPart);
        const maxStaticFriction = 0.85 * frictionMult * gravityAccel * groundSample.slopeCos;
        if (_tAccelTan.length() <= maxStaticFriction) {
          _vTotalAccel.addScaledVector(_tAccelTan, -1);
          this.velocity.set(0, 0, 0);
        }
      }
    }
    this.velocity.addScaledVector(_vTotalAccel, clampedDt);
    // Anti-NaN / anti-Infinity numerical guard (gameplay ceiling bypassed when unlimitedLimits is ON)
    if (
      !Number.isFinite(this.velocity.x) ||
      !Number.isFinite(this.velocity.y) ||
      !Number.isFinite(this.velocity.z)
    ) {
      this.velocity.set(0, 0, 0);
    } else {
      const velSq = this.velocity.lengthSq();
      if (velSq > SAFE_FINITE_MAX_SPEED_MS * SAFE_FINITE_MAX_SPEED_MS) {
        this.velocity.multiplyScalar(SAFE_FINITE_MAX_SPEED_MS / Math.sqrt(velSq));
      }
    }

    // Subtle pitch-plane airflow damping (kinetic energy preserved; sideslip/yaw aligned by aerodynamic Cn_beta)
    if (!this.isOnGround && airSpeed > 4.0) {
      _vAirVel.copy(this.velocity).addScaledVector(_vWind, -1);
      const fwdComp = _vAirVel.dot(_vForward);
      const upComp = _vAirVel.dot(_vUp);
      if (fwdComp > 0 && Math.abs(upComp) > 0.01) {
        const preAirSpeed = _vAirVel.length();
        const pitchSteerBlend = smoothstep01((Math.abs(this.smoothedPitch) - 0.06) / 0.20);
        const tvcPitchHold = tvcActive
          ? THREE.MathUtils.lerp(1.0, 0.03, pitchSteerBlend)
          : 1.0;
        const weathercockAlpha = (1 - Math.exp(-clampedDt * 0.95 * Math.min(1, qRatio))) * tvcPitchHold;
        _vAirVel.addScaledVector(_vUp, -upComp * Math.min(0.25, weathercockAlpha));
        const postAirSpeed = _vAirVel.length();
        if (postAirSpeed > 0.1) {
          _vAirVel.multiplyScalar(preAirSpeed / postAirSpeed);
        }
        this.velocity.copy(_vAirVel).add(_vWind);
      }
    }

    _vSweptPrevPos.copy(this.position);
    this.position.addScaledVector(this.velocity, clampedDt);

    // Swept sub-stepped terrain/ocean anti-tunneling guard for fast descents or narrow ridges
    const postWheelDrop = this.getEffectiveSupportHeight();
    const stepTravelSq = _vSweptSample.subVectors(this.position, _vSweptPrevPos).lengthSq();
    let sweptClamped = false;
    if (stepTravelSq > 36 && !this.isOnGround) {
      const stepTravel = Math.sqrt(stepTravelSq);
      const sweptSteps = Math.min(16, Math.max(2, Math.ceil(stepTravel / 6)));
      const prevAltEst = _vSweptPrevPos.length() - EARTH_RADIUS;
      if (prevAltEst < 2600 || this.position.length() - EARTH_RADIUS < 2600) {
        for (let si = 1; si < sweptSteps; si++) {
          const t = si / sweptSteps;
          _vSweptSample.lerpVectors(_vSweptPrevPos, this.position, t);
          const sDist = _vSweptSample.length();
          _vSweptUp.copy(_vSweptSample).divideScalar(sDist || 1);
          const sCoords = extractExactLatLon(_vSweptUp);
          const sElev = Math.max(0, this.sampleRawElevationAt(sCoords.latDeg, sCoords.lonDeg));
          if (Number.isFinite(sElev) && sDist <= EARTH_RADIUS + sElev + postWheelDrop) {
            const maxStepFix = Math.max(240, EARTH_RADIUS + sElev + postWheelDrop - sDist);
            const targetR = Math.min(sDist + maxStepFix, EARTH_RADIUS + sElev + postWheelDrop);
            this.position.copy(_vSweptUp).multiplyScalar(targetR);
            sweptClamped = true;
            break;
          }
        }
      }
    }

    // Post-integration multi-point terrain & ocean normal clamp: airframe & wheels stay flush on slopes/water
    const postUp = _vPostUp.copy(this.position).normalize();
    const postCoords = extractExactLatLon(postUp);
    const postSample = this.sampleFootprintSurface(
      this.position,
      postUp,
      this.rotation,
      postWheelDrop,
      _tPostNormal
    );
    void sweptClamped;
    const postWaterState = evaluateWaterSurfaceState(
      postCoords.latDeg,
      postCoords.lonDeg,
      GLOBAL_AIRPORTS,
      postSample.elevationMeters,
      this.simTimeSec,
      wind.eastMs,
      wind.northMs
    );
    this.isOnPavedRunway = !postWaterState.isWater && isPointOnPavedAirportSurface(postCoords.latDeg, postCoords.lonDeg, GLOBAL_AIRPORTS);
    const postTargetAlt = postSample.targetCenterAlt + (postWaterState.isWater ? postWaterState.waveHeightM : 0);
    const postNormalVel = this.velocity.dot(_tPostNormal);
    const postDist = this.position.length();
    const postPitchUpRad = Math.asin(THREE.MathUtils.clamp(_vForward.dot(_tPostNormal), -1, 1));

    this.lastGroundElevation = postSample.elevationMeters;
    if (wasOnGround && this.isOnGround && this.lastGroundNormal.lengthSq() > 1e-6) {
      const normalSmoothAlpha = THREE.MathUtils.clamp(1 - Math.exp(-clampedDt * 17.5), 0.10, 0.75);
      this.lastGroundNormal.lerp(_tPostNormal, normalSmoothAlpha).normalize();
    } else {
      this.lastGroundNormal.copy(_tPostNormal);
    }

    const postVerticalLift = liftMag * Math.max(0, _vLiftDir.dot(_tPostNormal));
    const postNetNormalAccel = _vTotalAccel.dot(_tPostNormal);
    const canSustainClimb =
      postVerticalLift >= gravityAccel * postSample.slopeCos * 0.996 ||
      (postNetNormalAccel > 0.15 && postVerticalLift >= gravityAccel * postSample.slopeCos * 0.94);

    const liftingOff =
      airSpeed > minFlightIasMs * 0.78 &&
      ((canSustainClimb &&
        (postNormalVel > 0.04 || postNetNormalAccel > 0.15) &&
        (postPitchUpRad > 0.012 || this.smoothedPitch > 0.01 || postNormalVel > 0.08)) ||
        (postNormalVel > 1.25 && postVerticalLift >= gravityAccel * postSample.slopeCos * 0.92));

    if (this.isOnGround) {
      if (liftingOff) {
        this.isOnGround = false;
        this.isOnWater = false;
        this.waterDepthRatio = 0;
      } else {
        this.isOnWater = postWaterState.isWater;
        this.waterDepthRatio = postWaterState.isWater ? postWaterState.depthRatio : 0;
        // Clamp downward penetration immediately; smoothly bleed non-climbing vertical velocity without jumping position
        if (postNormalVel < 0) {
          this.velocity.addScaledVector(_tPostNormal, -postNormalVel);
        } else if (postNormalVel > 0 && !canSustainClimb) {
          const bleed = 1 - Math.exp(-clampedDt * (postWaterState.isWater ? 12.0 : 20.0));
          this.velocity.addScaledVector(_tPostNormal, -postNormalVel * bleed);
        }
        const shouldFollowTerrain =
          postDist <= EARTH_RADIUS + postTargetAlt + 0.015 ||
          (!canSustainClimb && postDist <= EARTH_RADIUS + postTargetAlt + 0.42 && postNormalVel <= 0.12);
        if (shouldFollowTerrain) {
          this.position.copy(postUp).multiplyScalar(EARTH_RADIUS + postTargetAlt);
          this.altitude = postTargetAlt;
        }
      }
    } else if (postDist <= EARTH_RADIUS + postTargetAlt) {
      this.position.copy(postUp).multiplyScalar(EARTH_RADIUS + postTargetAlt);
      this.altitude = postTargetAlt;
      const postAirframeContact =
        postSample.limitingPoint !== null &&
        postSample.airframeRequiredAlt >= postSample.gearRequiredAlt - 0.035;
      if (postAirframeContact && postSample.limitingPoint) {
        const scrapeInt = THREE.MathUtils.clamp((this.velocity.length() - 4) / 65, 0.15, 1.0);
        this.lastGroundScrape = {
          kind: postSample.limitingPoint.kind,
          intensity: scrapeInt,
          localX: postSample.limitingPoint.x,
          localY: postSample.limitingPoint.y,
          localZ: postSample.limitingPoint.z,
        };
        if (!postWaterState.isWater && (postSample.limitingPoint.kind === 'engine' || postSample.limitingPoint.kind === 'tail')) {
          const tsLimit = computeTailstrikePitchLimitRad(
            profile,
            this.gearDeployProgress,
            this.mainGearCompression
          );
          this.groundFlarePitchRad = Math.min(this.groundFlarePitchRad, tsLimit);
          if (this.angularPitchRate > 0) {
            this.angularPitchRate *= Math.exp(-clampedDt * 22.0);
          }
        }
      }
      if (postNormalVel < -0.05) {
        const upDotNormal = _vUp.dot(_tPostNormal);
        const fwdDotNormal = _vForward.dot(_tPostNormal);
        const postImpact = resolveGroundContactImpact({
          gearDown: this.gearDown && !postAirframeContact,
          gearDeployProgress: postAirframeContact ? 0.0 : this.gearDeployProgress,
          normalVelocityMs: postNormalVel,
          forwardSpeedMs: this.velocity.length(),
          upDotNormal,
          fwdDotNormal,
          wasOnGround: false,
          durabilityMult: durMult,
        });
        if (postImpact.outcome === 'bounce' && !(postWaterState.isWater && Math.abs(postNormalVel) < 8.5)) {
          this.isOnGround = false;
          this.isOnWater = false;
          this.waterDepthRatio = 0;
          this.airborneSeconds = 0;
          if (this.gearDown && !postWaterState.isWater) {
            const vsiFpm = Math.round(postNormalVel * 196.85);
            this.lastTouchdownEvent = { vsiFpm, grade: 'HARD', id: ++this.touchdownSeq };
          }
          if (upDotNormal < 0.52 || fwdDotNormal < -0.18) {
            _tSlopeFwd.copy(_vForward).addScaledVector(_tPostNormal, -_vForward.dot(_tPostNormal));
            if (_tSlopeFwd.lengthSq() < 1e-6) {
              _tSlopeFwd.set(0, 0, -1).addScaledVector(_tPostNormal, -_tPostNormal.z);
            }
            _tSlopeFwd.normalize();
            _tSlopeRight.crossVectors(_tSlopeFwd, _tPostNormal).normalize();
            _tNegFwd.copy(_tSlopeFwd).negate();
            _mat4.makeBasis(_tSlopeRight, _tPostNormal, _tNegFwd);
            _qGround.setFromRotationMatrix(_mat4);
            this.rotation.slerp(_qGround, 0.36);
            this.rotation.normalize();
            this.angularPitchRate *= 0.45;
            this.angularRollRate *= 0.45;
          }
          const profileMassKg = profile.emptyMassKg * 1.18;
          const impactMain = computeOleoTouchdownSpike(postNormalVel, profileMassKg, true, Math.max(0, postPitchUpRad));
          this.mainGearCompression = Math.max(this.mainGearCompression, impactMain);
          this.gearCompression = Math.max(this.gearCompression, impactMain);
          _vTangent.copy(this.velocity).addScaledVector(_tPostNormal, -postNormalVel);
          _vTangent.multiplyScalar(postImpact.tangentialRetention);
          this.velocity.copy(_vTangent).addScaledVector(_tPostNormal, postImpact.reboundNormalVelMs);
        } else {
          this.isOnGround = postWaterState.isWater ? true : postImpact.isGrounded;
          this.isOnWater = postWaterState.isWater;
          this.waterDepthRatio = postWaterState.isWater ? postWaterState.depthRatio : 0;
          if (this.airborneSeconds >= 1.5 && this.gearDown && !postWaterState.isWater) {
            const vsiFpm = Math.round(postNormalVel * 196.85);
            const absFpm = Math.abs(vsiFpm);
            const grade: 'BUTTER' | 'GOOD' | 'HARD' =
              absFpm <= 220 ? 'BUTTER' : absFpm <= 550 ? 'GOOD' : 'HARD';
            this.lastTouchdownEvent = { vsiFpm, grade, id: ++this.touchdownSeq };
          }
          this.groundFlarePitchRad = THREE.MathUtils.clamp(
            Math.asin(Math.max(0, _vForward.dot(_tPostNormal))),
            0,
            0.21
          );
          const profileMassKg = profile.emptyMassKg * 1.18;
          const impactMain = computeOleoTouchdownSpike(postNormalVel, profileMassKg, true, this.groundFlarePitchRad);
          const impactNose = computeOleoTouchdownSpike(postNormalVel, profileMassKg, false, this.groundFlarePitchRad);
          this.mainGearCompression = Math.max(this.mainGearCompression, impactMain);
          this.noseGearCompression = Math.max(this.noseGearCompression, impactNose);
          this.gearCompression = Math.max(this.gearCompression, impactMain);
          this.airborneSeconds = 0;
          this.velocity.addScaledVector(_tPostNormal, -postNormalVel);
        }
      } else {
        if (postNormalVel < 0) {
          this.velocity.addScaledVector(_tPostNormal, -postNormalVel);
        }
        if (!liftingOff && postNormalVel <= 0.05) {
          this.isOnGround = true;
          this.isOnWater = postWaterState.isWater;
          this.waterDepthRatio = postWaterState.isWater ? postWaterState.depthRatio : 0;
          this.airborneSeconds = 0;
        }
      }
    } else {
      this.isOnWater = false;
      this.waterDepthRatio = 0;
    }

    // 12. Dynamic-Pressure Angular Dynamics, Dihedral Roll Coupling, Weathercock Stability & TVC
    const baseInertia = THREE.MathUtils.clamp(profile.emptyMassKg / 14500, 0.86, 1.38);
    const inertiaScale = baseInertia * (profile.inertiaMultiplier ?? 1.0);
    const bankSin = _vRight.dot(earthUp);
    const aeroMoments = computeAeroMomentsAndStability({
      polar: aeroPolar,
      qPa: qBar,
      tasMs: airSpeed,
      mach,
      betaRad,
      rollCmd: this.smoothedRoll,
      bankSin,
      isOnGround: this.isOnGround,
      sasEnabled,
      hasTvc2D: tvcActive,
      smoothedThrottle: this.smoothedThrottle,
      postStallTvcAuthority: capabilities.postStallTvcAuthority,
      inertiaScale,
      isCivilian,
    });
    const qAuthority = aeroMoments.qAuthority;
    const tvcAuthority = Math.max(aeroMoments.effectiveAuthority, rcsBlend.rcsAuthority);
    const rawStiffening = rcsBlend.rcsActive
      ? THREE.MathUtils.lerp(aeroMoments.highSpeedStiffening, 0.92, rcsBlend.rcsBlend)
      : aeroMoments.highSpeedStiffening;
    const highSpeedStiffening = this.unlimitedLimits ? Math.max(1.0, rawStiffening) : rawStiffening;

    // GeoFS-calibrated angular rates scaled by dynamic pressure, TVC, and transonic hinge stiffening
    const tvcCobraBoost = tvcActive && iasMs < 200 ? 1.48 : 1.0;
    const unlimitedRateBoost = this.unlimitedLimits ? 1.85 : 1.0;
    const maxPitchRate =
      this.aircraft.baseStats.turnRate *
      (tvcActive ? 0.92 * tvcCobraBoost : 0.72) *
      aeroMult *
      THREE.MathUtils.DEG2RAD *
      tvcAuthority *
      highSpeedStiffening *
      unlimitedRateBoost;
    const maxRollRate =
      this.aircraft.baseStats.rollRate *
      0.62 *
      aeroMult *
      THREE.MathUtils.DEG2RAD *
      tvcAuthority *
      highSpeedStiffening *
      unlimitedRateBoost;
    const maxYawRate =
      this.aircraft.baseStats.turnRate *
      (tvcActive ? 0.56 : 0.42) *
      THREE.MathUtils.DEG2RAD *
      tvcAuthority *
      unlimitedRateBoost;

    const rawPitchInput = this.smoothedPitch + pitchTrim;
    const effectiveMaxAoa = capabilities.maxAoaDeg;
    const flcsFactor =
      !this.unlimitedLimits && !this.isOnGround
        ? computeFlcsPitchLimitFactor(
            rawPitchInput,
            this.aoaDeg,
            this.gForce,
            sasEnabled,
            effectiveMaxAoa,
            maxStructuralG,
            minStructuralG
          )
        : 1.0;
    let desiredPitchRate = rawPitchInput * maxPitchRate * flcsFactor * this.faultControlMult * this.structuralPitchStabScale;
    if (!this.unlimitedLimits && sasEnabled && !this.isOnGround && !this.structuralForcedTumble && this.aoaDeg > effectiveMaxAoa) {
      // C1-smooth FLCS alpha unloader (zero derivative discontinuity at effectiveMaxAoa prevents chatter)
      const excessAoa = this.aoaDeg - effectiveMaxAoa;
      const unloadWeight = smoothstep01(excessAoa / 3.0);
      desiredPitchRate -= Math.min(0.32, excessAoa * 0.048) * unloadWeight;
    }
    let desiredRollRate =
      -this.smoothedRoll * maxRollRate * this.faultControlMult + aeroMoments.dihedralRollRateRadS * this.structuralLiftScale;
    // Coordinated-turn yaw + natural weathercock stability (lost when vertical tail or fuselage fails)
    const coordYaw = sasEnabled && !this.isOnGround && this.structuralYawStabScale >= 0.5 ? bankSin * 0.075 * qAuthority : 0;
    let desiredYawRate =
      -this.smoothedYaw * maxYawRate * this.faultControlMult * this.structuralYawStabScale +
      coordYaw +
      aeroMoments.weathercockYawRateRadS * this.structuralYawStabScale +
      aeroMoments.adverseYawRateRadS;
    if (!this.isOnGround && (this.structuralForcedTumble || this.structuralRollBias !== 0 || this.structuralPitchBias !== 0 || this.structuralYawBias !== 0)) {
      desiredRollRate += this.structuralRollBias * 2.1;
      desiredPitchRate += this.structuralPitchBias * 1.35;
      desiredYawRate += this.structuralYawBias * 1.25;
    }

    // Ground Nosewheel Steering (NWS): supports BOTH Q/E rudder AND A/D or touch joystick left/right while taxiing!
    if (this.isOnGround) {
      const rawGroundSteer = autopilot?.enabled
        ? THREE.MathUtils.clamp(yawCmd + rollCmd, -1, 1)
        : THREE.MathUtils.clamp(rawInputs.yaw + rawInputs.roll, -1, 1);
      const groundSteerCmd = Math.abs(rawGroundSteer) < 0.04 ? 0 : rawGroundSteer;
      const maxWheelSteerRad = THREE.MathUtils.lerp(
        isCivilian ? 0.52 : 0.62,
        isCivilian ? 0.12 : 0.18,
        THREE.MathUtils.clamp((speed - 14) / 48, 0, 1)
      );
      const targetSteerRad = this.gearDown ? -groundSteerCmd * maxWheelSteerRad : 0;
      const steerFollow = 1 - Math.exp(-clampedDt * (isCivilian ? 9.5 : 14));
      this.noseWheelSteerRad += (targetSteerRad - this.noseWheelSteerRad) * steerFollow;

      // Crisp taxi turn authority from initial roll (>= 0.15 m/s) tapering smoothly at takeoff speed
      const rollSign = vFwd >= -0.2 ? 1 : -1;
      const nwsSpeedFactor =
        speed >= 0.15
          ? THREE.MathUtils.clamp(0.35 + (speed / 5.5) * 0.65, 0.35, 1.0) *
            (1.0 - THREE.MathUtils.clamp((speed - 36) / 58, 0, 0.58))
          : 0;
      const maxGroundTurnRate = (isCivilian ? 0.62 : 1.05) * nwsSpeedFactor;
      desiredYawRate = -groundSteerCmd * rollSign * maxGroundTurnRate;
    } else {
      this.noseWheelSteerRad *= Math.exp(-clampedDt * 9);
    }

    // Oleo-pneumatic shock strut compression state (0..1) driven by aircraft weight, lift relief, braking dive, flare pitch & terrain bump ripple
    const curGroundPitchRad = Math.asin(Math.max(-1, Math.min(1, _vForward.dot(this.lastGroundNormal))));
    if (this.isOnGround && this.gearDown) {
      const liftRelief = THREE.MathUtils.clamp(liftMag / gravityAccel, 0, 0.94);
      const roughRipple =
        !this.isOnPavedRunway && speed > 4
          ? Math.sin(this.position.x * 0.7 + this.position.z * 0.7) * 0.045 * Math.min(1, speed / 22)
          : 0;
      const profileMassKg = getAircraftProfile(this.aircraft.id).emptyMassKg * 1.18;
      const mainTarget = computeOleoCompressionTarget({
        massKg: profileMassKg,
        liftRelief,
        wheelBrakes: this.wheelBrakes && speed > 1.5,
        groundPitchRad: curGroundPitchRad,
        isMain: true,
        roughRipple,
      });
      const noseTarget = computeOleoCompressionTarget({
        massKg: profileMassKg,
        liftRelief,
        wheelBrakes: this.wheelBrakes && speed > 1.5,
        groundPitchRad: curGroundPitchRad,
        isMain: false,
        roughRipple: roughRipple * 0.85,
      });
      const springFollow = 1 - Math.exp(-clampedDt * 7.2);
      this.mainGearCompression += (mainTarget - this.mainGearCompression) * springFollow;
      this.noseGearCompression += (noseTarget - this.noseGearCompression) * springFollow;
      this.gearCompression = Math.max(this.mainGearCompression, this.noseGearCompression);
    } else {
      const reboundDecay = Math.exp(-clampedDt * 8.0);
      this.mainGearCompression *= reboundDecay;
      this.noseGearCompression *= reboundDecay;
      this.gearCompression *= reboundDecay;
    }

    // Measure ground pitch relative to smoothed slope normal so downhill nose-down attitude isn't locked horizontal
    if (this.isOnGround) {
      // Grounded gear resists independent wing roll so roll commands cannot fight ground Slerp alignment
      // On water waves, introduce buoyant wave bobbing impulse in pitch and roll
      desiredRollRate = this.isOnWater ? waterWaveRollRate : 0;
      const noseDownCushion = smoothstep01(curGroundPitchRad / 0.025);
      if (desiredPitchRate < 0) {
        desiredPitchRate *= noseDownCushion;
      }
      const rawTsLimit = computeTailstrikePitchLimitRad(
        profile,
        this.gearDeployProgress,
        this.mainGearCompression
      );
      const tailstrikeLimitRad = this.isOnWater ? Math.max(rawTsLimit, 0.175) : rawTsLimit;
      const aeroElevAuth = smoothstep01((iasMs - 10) / 36);
      const tvcGroundAuth = capabilities.hasTvc2D ? THREE.MathUtils.clamp(this.smoothedThrottle * 0.48, 0, 0.48) : 0;
      const groundPitchAuth = Math.min(1.0, Math.max(aeroElevAuth * (0.35 + 0.65 * aeroElevAuth), tvcGroundAuth));
      if (desiredPitchRate > 0) {
        const tsCushion = smoothstep01((tailstrikeLimitRad - curGroundPitchRad) / Math.max(0.015, tailstrikeLimitRad * 0.14));
        desiredPitchRate *= groundPitchAuth * tsCushion;
      }
      if (this.isOnWater) {
        desiredPitchRate += waterWavePitchRate;
      }
    }

    if (!this.isOnGround) {
      // Subtle transonic nose-down Mach tuck pitch tendency (strongly damped by FBW SAS)
      const machTuckRate = computeMachTrimTuckRadS(mach, qBar, isCivilian, sasEnabled, tvcActive);
      if (machTuckRate !== 0) {
        desiredPitchRate += machTuckRate;
      }

      if (stallBuffet > 0.01) {
        // Combined stall separation + mild transonic/high-G maneuver aerodynamic buffet
        const stallWave = Math.sin(this.simTimeSec * 24.0) * 0.055 * buffet.stallBuffet;
        const speedWave =
          Math.sin(this.simTimeSec * 31.0) * 0.022 * (buffet.transonicBuffet + buffet.maneuverBuffet * 0.8);
        desiredPitchRate -= 0.24 * stallDepth + stallWave + speedWave;
        desiredRollRate +=
          Math.sin(this.simTimeSec * 4.2) * 0.28 * stallDepth +
          stallWave * 0.85 +
          Math.cos(this.simTimeSec * 27.0) * 0.018 * (buffet.transonicBuffet + buffet.maneuverBuffet);
      }
    }

    // Subtle atmospheric turbulence roll/pitch/yaw buffeting when airborne
    if (!this.isOnGround && turb.intensity > 0.015) {
      desiredRollRate += turb.rollRateRadS;
      desiredPitchRate += turb.pitchRateRadS;
      desiredYawRate += turb.yawRateRadS ?? 0;
    }

    // Cold-gas RCS thrusters yield crisp, predictable rotational tracking in near-vacuum
    const effectivePitchTau = rcsBlend.rcsActive
      ? THREE.MathUtils.lerp(aeroMoments.pitchTau, 0.165, rcsBlend.rcsBlend)
      : aeroMoments.pitchTau;
    const effectiveRollTau = rcsBlend.rcsActive
      ? THREE.MathUtils.lerp(aeroMoments.rollTau, 0.135, rcsBlend.rcsBlend)
      : aeroMoments.rollTau;
    const effectiveYawTau = rcsBlend.rcsActive
      ? THREE.MathUtils.lerp(aeroMoments.yawTau, 0.195, rcsBlend.rcsBlend)
      : aeroMoments.yawTau;

    // 6-DOF Rigid-Body Euler Angular Dynamics (Principal Moments of Inertia, Gyro Coupling, Cm_alpha & Spin Coupling)
    const nextRates = stepRigidBodyAngularRates({
      dt: clampedDt,
      polar: aeroPolar,
      omegaPitch: this.angularPitchRate,
      omegaRoll: this.angularRollRate,
      omegaYaw: this.angularYawRate,
      desiredPitchRate,
      desiredRollRate,
      desiredYawRate,
      pitchTau: effectivePitchTau,
      rollTau: effectiveRollTau,
      yawTau: effectiveYawTau,
      aoaDeg: this.aoaDeg,
      criticalAoaDeg,
      betaRad,
      stallDepth,
      qStabScale: aeroMoments.qStabScale,
      isOnGround: this.isOnGround,
      sasEnabled,
      hasTvc2D: tvcActive,
      simTimeSec: this.simTimeSec,
      rollCmd: this.smoothedRoll,
      yawCmd: this.smoothedYaw,
      unlimitedLimits: this.unlimitedLimits,
    });
    this.angularPitchRate = finiteOr(nextRates.pitchRate, 0);
    this.angularRollRate = finiteOr(nextRates.rollRate, 0);
    this.angularYawRate = finiteOr(nextRates.yawRate, 0);

    if (!this.isOnGround && !rcsBlend.rcsActive) {
      const compDampScale = sasEnabled ? 0.28 : 0.62;
      const pCap = this.unlimitedLimits ? SAFE_FINITE_MAX_RATE_RAD_S : 6.5;
      const rCap = this.unlimitedLimits ? SAFE_FINITE_MAX_RATE_RAD_S : 8.5;
      const yCap = this.unlimitedLimits ? SAFE_FINITE_MAX_RATE_RAD_S : 5.0;
      this.angularPitchRate = THREE.MathUtils.clamp(
        finiteOr(this.angularPitchRate + _componentAeroOut.pitchDampingAccelRadS2 * compDampScale * clampedDt, 0),
        -pCap,
        pCap
      );
      this.angularRollRate = THREE.MathUtils.clamp(
        finiteOr(this.angularRollRate + _componentAeroOut.rollDampingAccelRadS2 * compDampScale * clampedDt, 0),
        -rCap,
        rCap
      );
      this.angularYawRate = THREE.MathUtils.clamp(
        finiteOr(this.angularYawRate + _componentAeroOut.yawDampingAccelRadS2 * compDampScale * clampedDt, 0),
        -yCap,
        yCap
      );
    }

    if (this.isOnGround) {
      this.angularRollRate *= Math.exp(-clampedDt * 12);
      if (this.angularPitchRate < 0) {
        const settleBrake = 1 - smoothstep01(curGroundPitchRad / 0.02);
        this.angularPitchRate *= Math.exp(-clampedDt * (4.0 + settleBrake * 18.0));
      }
    }

    const pitchDelta = this.angularPitchRate * clampedDt;
    const rollDelta = this.angularRollRate * clampedDt;
    const yawDelta = this.angularYawRate * clampedDt;

    this.rotation.multiply(_qRot.setFromAxisAngle(_axisLocalX, pitchDelta));
    this.rotation.multiply(_qRot.setFromAxisAngle(_axisLocalZ, rollDelta));
    this.rotation.multiply(_qRot.setFromAxisAngle(_axisLocalY, yawDelta));
    this.rotation.normalize();

    if (this.isOnGround && Math.abs(yawDelta) > 1e-6 && speed > 0.05) {
      // Tire cornering grip redirects ground velocity track smoothly with nosewheel steering
      this.velocity.applyAxisAngle(this.lastGroundNormal, yawDelta);
    }

    // Gentle auto-level tendency only when SAS is on, airframe is structurally intact, and bank is small
    const structurallyIntactForLevel =
      this.structuralLiftScale >= 0.75 && !this.structuralForcedTumble && Math.abs(this.structuralRollBias) < 0.1;
    if (
      sasEnabled &&
      structurallyIntactForLevel &&
      !this.isOnGround &&
      !this.levelingActive &&
      Math.abs(this.smoothedRoll) < 0.02 &&
      Math.abs(bankSin) < 0.14
    ) {
      this.rotation.multiply(_qRot.setFromAxisAngle(_axisLocalZ, bankSin * 0.35 * clampedDt));
      this.rotation.normalize();
    }

    // Smooth gradual wings/horizon leveling triggered by Level Wings button (suppressed when severely damaged)
    if (this.levelingActive) {
      if (this.isOnGround || !structurallyIntactForLevel || Math.abs(rawInputs.pitch) > 0.15 || Math.abs(rawInputs.roll) > 0.15) {
        this.levelingActive = false;
      } else {
        _lvlFwd.set(0, 0, -1).applyQuaternion(this.rotation);
        _lvlHoriz.copy(_lvlFwd).addScaledVector(earthUp, -_lvlFwd.dot(earthUp));
        if (_lvlHoriz.lengthSq() < 1e-6) _lvlHoriz.set(0, 0, -1);
        else _lvlHoriz.normalize();
        _lvlRight.crossVectors(_lvlHoriz, earthUp).normalize();
        _lvlNegFwd.copy(_lvlHoriz).negate();
        _lvlMat.makeBasis(_lvlRight, earthUp, _lvlNegFwd);
        _lvlQuat.setFromRotationMatrix(_lvlMat).normalize();

        const angleRemaining = this.rotation.angleTo(_lvlQuat);
        const maxStepRad = 0.8 * clampedDt;
        const stepT = angleRemaining > 0.001 ? Math.min(1, maxStepRad / Math.max(angleRemaining, 0.22)) : 1;
        this.rotation.slerp(_lvlQuat, stepT);
        this.rotation.normalize();

        const damp = Math.exp(-clampedDt * 5.0);
        this.angularPitchRate *= damp;
        this.angularRollRate *= damp;
        this.angularYawRate *= damp;

        if (this.rotation.angleTo(_lvlQuat) < 0.008) {
          this.rotation.copy(_lvlQuat);
          this.levelingActive = false;
        }
      }
    }

    // Conform aircraft quaternion to lastGroundNormal via smooth Slerp while on the ground
    this.alignToGroundNormal(clampedDt, speed);

    // 13. Re-sync Updated Aircraft Axes & True Normal Load Factor
    const finalEarthUp = _vPos.copy(this.position).normalize();
    _vForward.set(0, 0, -1).applyQuaternion(this.rotation).normalize();
    _vUp.set(0, 1, 0).applyQuaternion(this.rotation).normalize();
    _vRight.set(1, 0, 0).applyQuaternion(this.rotation).normalize();

    const normalG = finiteOr(liftMag / gravityAccel, 1.0);
    const netAccelG = finiteOr(_vTotalAccel.dot(_vUp) / gravityAccel, 0.0);
    const maxGDisp = this.unlimitedLimits
      ? SAFE_FINITE_MAX_G
      : sasEnabled
      ? maxStructuralG
      : maxStructuralG + 0.5;
    const minGDisp = this.unlimitedLimits
      ? -SAFE_FINITE_MAX_G
      : sasEnabled
      ? minStructuralG
      : minStructuralG - 0.5;
    const rawDisplayedG = this.isOnGround
      ? 1.0
      : Math.max(minGDisp, Math.min(maxGDisp, normalG * 0.8 + (netAccelG + _vUp.dot(finalEarthUp)) * 0.2));
    this.gForce = finiteOr(
      THREE.MathUtils.lerp(this.gForce, finiteOr(rawDisplayedG, 1.0), 1 - Math.exp(-clampedDt / 0.08)),
      1.0
    );

    out.speedKnots = speedKnots;
    out.iasKnots = iasKnots;
    out.tasKnots = tasKnots;
    out.airSpeed = airSpeed;
    out.mach = mach;
    out.justSonicBoom = justSonicBoom;
    out.supercruiseActive = supercruiseActive;
    out.tvcActive = tvcActive;
    out.scramjetActive = scramjetActive;
    out.turbIntensity = turb.intensity;
    out.isCivilian = isCivilian;
    out.betaDeg = airflow.betaDeg;
    out.qKpa = dynP.qKpa;
    out.effectiveCl = effectiveCl;
    out.totalCd = totalEffectiveCd;
    out.stallBuffet = stallBuffet;
    out.densityRatio = atm.densityRatio;
    out.geRatio = geRatio;
    out.mslMeters = mslMeters;
    out.postTargetAlt = postTargetAlt;
    out.capabilitiesIsScramjetHypersonic = capabilities.isScramjetHypersonic;
    out.hasRocketEngine = capabilities.hasRocketEngine;
    out.hasRcsThrusters = capabilities.hasRcsThrusters;
    out.rcsActive = rcsBlend.rcsActive;
    out.rcsBlend = rcsBlend.rcsBlend;
    if (rcsBlend.rcsActive && !this.isOnGround) {
      const sasDampP = sasEnabled ? THREE.MathUtils.clamp((desiredPitchRate - this.angularPitchRate) * 1.4, -0.45, 0.45) : 0;
      const sasDampR = sasEnabled ? THREE.MathUtils.clamp((desiredRollRate - this.angularRollRate) * 0.65, -0.45, 0.45) : 0;
      const sasDampY = sasEnabled ? THREE.MathUtils.clamp((desiredYawRate - this.angularYawRate) * 1.4, -0.45, 0.45) : 0;
      out.rcsCommandPitch = THREE.MathUtils.clamp(this.smoothedPitch + sasDampP, -1, 1);
      out.rcsCommandRoll = THREE.MathUtils.clamp(this.smoothedRoll + sasDampR, -1, 1);
      out.rcsCommandYaw = THREE.MathUtils.clamp(this.smoothedYaw + sasDampY, -1, 1);
    } else {
      out.rcsCommandPitch = 0;
      out.rcsCommandRoll = 0;
      out.rcsCommandYaw = 0;
    }
    out.thermalGlowIntensity = computeHypersonicStagnationHeat({
      mach,
      glowStartMach: capabilities.plasmaGlowStartMach,
      densityRatio: atm.densityRatio,
      isScramjetHypersonic: capabilities.isScramjetHypersonic,
      isOnGround: this.isOnGround,
      aoaDeg: this.aoaDeg,
    });

    const thermalStep = stepAeroThermalState(
      this.skinTempCelsius,
      {
        aircraftId: this.aircraft.id,
        mach,
        tasMs: airSpeed,
        oatKelvin: atm.temperatureK,
        densityRatio: atm.densityRatio,
        aoaDeg: this.aoaDeg,
        isOnGround: this.isOnGround,
      },
      clampedDt
    );
    this.skinTempCelsius = thermalStep.skinTempCelsius;
    out.oatCelsius = thermalStep.oatCelsius;
    out.stagnationTempCelsius = thermalStep.stagnationTempCelsius;
    out.skinTempCelsius = thermalStep.skinTempCelsius;
    out.thermalLoadRatio = thermalStep.thermalLoadRatio;
    out.thermalWarn = thermalStep.thermalWarn;

    this.brakeTempRatio = computeBrakeThermalStep(
      this.brakeTempRatio,
      this.wheelBrakes && this.gearDown && this.gearDeployProgress > 0.45,
      this.isOnGround,
      this.isOnWater,
      speed,
      clampedDt
    );
    out.brakeTempRatio = this.brakeTempRatio;
    out.icingLevel = icingStep.icingLevel;
    out.inIcingConditions = icingStep.inIcingConditions;
    out.antiIceEnabled = this.antiIceEnabled;
  }

  // Damped Aircraft-Profile-Aware GeoFS & AI Route Autopilot PID Guidance (Zero-GC)
  private applyAutopilotGuidance(
    pitchCmd: number,
    rollCmd: number,
    yawCmd: number,
    throttleCmd: number,
    airbrake: boolean,
    ap: AutopilotState,
    dt: number
  ): typeof _apCmdScratch {
    _apCmdScratch.pitch = pitchCmd;
    _apCmdScratch.roll = rollCmd;
    _apCmdScratch.yaw = yawCmd;
    _apCmdScratch.throttle = throttleCmd;
    _apCmdScratch.airbrake = airbrake || Boolean(ap.desiredAirbrake);

    const activeAircraftId = ap.aircraftId || this.aircraft.id;
    const env = getAutopilotEnvelope(activeAircraftId);
    const earthUp = _vPos.copy(this.position).normalize();
    _apFwd.set(0, 0, -1).applyQuaternion(this.rotation).normalize();
    _apRight.set(1, 0, 0).applyQuaternion(this.rotation).normalize();
    const curAltMeters = Math.max(0, this.altitude - MIN_ALTITUDE);

    if (ap.headingHold) {
      _apHoriz.copy(_apFwd).addScaledVector(earthUp, -_apFwd.dot(earthUp));
      if (_apHoriz.lengthSq() > 1e-6) _apHoriz.normalize();
      else _apHoriz.set(0, 0, -1);

      _apNorth.copy(_tNorthPole).addScaledVector(earthUp, -_tNorthPole.dot(earthUp));
      if (_apNorth.lengthSq() < 1e-6) _apNorth.set(0, 0, -1);
      else _apNorth.normalize();
      _apEast.crossVectors(_apNorth, earthUp).normalize();
      const curHdg = (Math.atan2(_apHoriz.dot(_apEast), _apHoriz.dot(_apNorth)) * THREE.MathUtils.RAD2DEG + 360) % 360;

      let deltaHdg = ap.targetHeadingDeg - curHdg;
      if (deltaHdg > 180) deltaHdg -= 360;
      if (deltaHdg < -180) deltaHdg += 360;

      if (this.isOnGround) {
        _apCmdScratch.yaw = THREE.MathUtils.clamp(deltaHdg * 0.042, -0.75, 0.75);
        _apCmdScratch.roll = 0;
      } else {
        const envMaxBank = ap.maxBankDeg ?? env.maxBankDeg;
        const smallTurnCap = env.category === 'airliner' ? 22 : env.category === 'attacker' ? 26 : 28;
        const softMaxBank = Math.abs(deltaHdg) > 18 ? envMaxBank : Math.min(envMaxBank, smallTurnCap);
        const targetRightBankDeg = THREE.MathUtils.clamp(deltaHdg * env.headingGain, -softMaxBank, softMaxBank);
        const curRightBankDeg = -Math.asin(THREE.MathUtils.clamp(_apRight.dot(earthUp), -1, 1)) * THREE.MathUtils.RAD2DEG;
        const bankErrDeg = targetRightBankDeg - curRightBankDeg;
        const curRollRateDeg = this.angularRollRate * THREE.MathUtils.RAD2DEG;
        const rollAuthorityCap = THREE.MathUtils.clamp(0.76 * env.rollRateLimitGain, 0.48, 0.86);
        _apCmdScratch.roll = THREE.MathUtils.clamp(
          bankErrDeg * env.rollKp + curRollRateDeg * env.rollKd,
          -rollAuthorityCap,
          rollAuthorityCap
        );
      }
    }

    let desiredPitchDeg = 0;
    if (ap.altitudeHold || ap.targetPitchDeg !== undefined) {
      const curPitchDeg = Math.asin(THREE.MathUtils.clamp(_apFwd.dot(earthUp), -1, 1)) * THREE.MathUtils.RAD2DEG;
      const curSpeedMs = Math.max(40, this.velocity.length());
      const maxClimb = ap.maxClimbPitchDeg ?? env.maxClimbPitchDeg;
      const maxDescent = ap.maxDescentPitchDeg ?? env.maxDescentPitchDeg;

      let rawDesiredPitchDeg = 0;
      if (ap.targetPitchDeg !== undefined) {
        rawDesiredPitchDeg = THREE.MathUtils.clamp(ap.targetPitchDeg, maxDescent, maxClimb);
      } else {
        const altDelta = ap.targetAltitudeMeters - curAltMeters;
        // Smooth altitude-capture tapering near target eliminates overshoot & porpoising
        const absAltErr = Math.abs(altDelta);
        const captureTaper = absAltErr < 260 ? 0.72 + 0.28 * (absAltErr / 260) : 1.0;
        const desiredVsiMps = THREE.MathUtils.clamp(
          altDelta * env.altCaptureGain * captureTaper,
          env.maxVsiDescMps,
          env.maxVsiClimbMps
        );
        const desiredFpaDeg =
          Math.asin(THREE.MathUtils.clamp(desiredVsiMps / curSpeedMs, -0.42, 0.42)) * THREE.MathUtils.RAD2DEG;
        const curVsiMps = this.velocity.dot(earthUp);
        const vsiGain = env.category === 'airliner' ? 0.115 : 0.14;
        const vsiTrimDeg = THREE.MathUtils.clamp((desiredVsiMps - curVsiMps) * vsiGain, -3.8, 3.8);
        const levelTrimAoaDeg = THREE.MathUtils.clamp(
          Math.pow(155 / curSpeedMs, 2) * 1.35 * (this.flapsLevel > 0 ? 0.65 : 1.0),
          0.25,
          7.5
        );
        rawDesiredPitchDeg = THREE.MathUtils.clamp(
          desiredFpaDeg + levelTrimAoaDeg + vsiTrimDeg,
          maxDescent,
          maxClimb
        );
      }

      // Envelope anti-stall Alpha Floor protection (smoothly unloads pitch in dense atmosphere;
      // naturally exempts exo-atmospheric ballistic climbs/reentry where qBar aerodynamic authority fades)
      const alphaFloorDeg = Math.min(18.0, env.maxAoaDeg);
      const qBarApprox = 0.5 * computeAtmosphere(curAltMeters).densityKgM3 * curSpeedMs * curSpeedMs;
      const aeroAlphaAuthority =
        curAltMeters < 20000
          ? 1.0
          : THREE.MathUtils.clamp((qBarApprox - 420) / 1450, 0, 1);
      if (!this.isOnGround && aeroAlphaAuthority > 0.05 && this.aoaDeg > alphaFloorDeg) {
        const excessAoa = this.aoaDeg - alphaFloorDeg;
        rawDesiredPitchDeg = Math.min(
          rawDesiredPitchDeg,
          curPitchDeg - Math.min(8.0, excessAoa * 1.1) * aeroAlphaAuthority
        );
      }

      if (!this.apPitchInitialized) {
        this.smoothedApPitchDeg = this.isOnGround ? rawDesiredPitchDeg : curPitchDeg;
        this.apPitchInitialized = true;
      } else {
        const pitchSlewAlpha = 1 - Math.exp(-Math.max(0.001, dt) * env.pitchSlewHz);
        this.smoothedApPitchDeg = THREE.MathUtils.lerp(
          this.smoothedApPitchDeg,
          rawDesiredPitchDeg,
          pitchSlewAlpha
        );
      }
      desiredPitchDeg = THREE.MathUtils.clamp(this.smoothedApPitchDeg, maxDescent, maxClimb);

      if (this.isOnGround) {
        if (ap.targetPitchDeg !== undefined) {
          _apCmdScratch.pitch =
            ap.targetPitchDeg > 2.5
              ? THREE.MathUtils.clamp((ap.targetPitchDeg - curPitchDeg) * 0.11, 0, 0.72)
              : 0;
        } else {
          _apCmdScratch.pitch = curSpeedMs > 58 && ap.targetAltitudeMeters > curAltMeters + 40 ? 0.55 : 0;
        }
      } else {
        const curPitchRateDeg = this.angularPitchRate * THREE.MathUtils.RAD2DEG;
        const pitchAuthorityCap = env.category === 'airliner' ? 0.48 : 0.62;
        _apCmdScratch.pitch = THREE.MathUtils.clamp(
          (desiredPitchDeg - curPitchDeg) * env.pitchKp - curPitchRateDeg * env.pitchKd,
          -pitchAuthorityCap,
          pitchAuthorityCap
        );
      }
    } else {
      this.apPitchInitialized = false;
    }

    if (ap.speedHold) {
      const atm = computeAtmosphere(curAltMeters);
      const soundKt = atm.speedOfSoundMs * 1.943844;
      const curKnots = this.speedKmh * 0.539957;
      const curMach = curKnots / Math.max(200, soundKt);
      const isHypersonicHighSwitch = env.category === 'hypersonic' && curAltMeters >= 3500;
      const effectiveTargetKnots =
        ap.targetMach !== undefined && (curAltMeters >= 7620 || isHypersonicHighSwitch)
          ? Math.max(ap.targetSpeedKnots, ap.targetMach * soundKt)
          : ap.targetSpeedKnots;
      const speedDelta = effectiveTargetKnots - curKnots;
      const parkIdle = this.isOnGround && effectiveTargetKnots <= 5 && curKnots <= 6;
      const isTakeoffRoll =
        this.isOnGround && (ap.subPhase === 'RUNWAY_ROLL' || ap.subPhase === 'ROTATE');
      const isDescentOrApproach =
        ap.subPhase === 'TOD_DESCENT' ||
        ap.subPhase === 'HYP_DECEL' ||
        ap.subPhase === 'ILS_FINAL' ||
        ap.subPhase === 'ILS_CAPTURE' ||
        ap.subPhase === 'FLARE';

      let desiredThrottle = 0;
      if (parkIdle) {
        desiredThrottle = 0.0;
        this.apThrottleTrim = 0;
      } else if (isTakeoffRoll) {
        desiredThrottle = env.takeoffThrottle;
        this.apThrottleTrim = 0.12;
      } else {
        const climbBiasScale =
          env.category === 'airliner' ? 0.011 : env.category === 'hypersonic' ? 0.015 : 0.014;
        const speedGain =
          env.category === 'airliner' ? 0.012 : env.category === 'hypersonic' ? 0.012 : 0.015;
        const climbEnergyBias = !this.isOnGround
          ? THREE.MathUtils.clamp(desiredPitchDeg * climbBiasScale, -0.18, 0.24)
          : 0;

        let baseFeedforward = 0.56;
        if (isDescentOrApproach && speedDelta < -12) {
          baseFeedforward = 0.24;
          this.apThrottleTrim *= Math.exp(-Math.max(0.001, dt) * 1.6);
        } else {
          const machRatio = THREE.MathUtils.clamp(curMach / Math.max(0.4, env.cruiseMach), 0, 1.15);
          if (env.category === 'airliner') {
            baseFeedforward = 0.58 + 0.16 * machRatio;
          } else if (env.category === 'attacker') {
            baseFeedforward =
              0.54 + 0.18 * THREE.MathUtils.clamp(curKnots / Math.max(250, env.vCruiseTasKnots), 0, 1.15);
          } else if (env.category === 'fighter') {
            baseFeedforward = effectiveTargetKnots > 560 ? 0.74 : 0.62;
          } else {
            // Hypersonic (X-15 / Darkstar): smoothly blend XLR99 / scramjet thrust feedforward across climb & cruise Mach
            const targetMachVal = ap.targetMach ?? env.cruiseMach;
            const machDeficit = targetMachVal - curMach;
            const accelBlend = THREE.MathUtils.smoothstep(machDeficit, -0.06, 0.36);
            baseFeedforward =
              this.aircraft.id === 'x15'
                ? THREE.MathUtils.lerp(0.46, 0.88, accelBlend)
                : THREE.MathUtils.lerp(0.72, 0.90, accelBlend);
          }

          if (Math.abs(speedDelta) < 280) {
            const trimRate = env.category === 'hypersonic' ? 0.0011 : 0.0014;
            this.apThrottleTrim = THREE.MathUtils.clamp(
              this.apThrottleTrim + speedDelta * trimRate * dt,
              -0.26,
              0.36
            );
          }
        }

        let rawThrottle = baseFeedforward + this.apThrottleTrim + speedDelta * speedGain + climbEnergyBias;
        if (!env.allowAfterburnerClimb && speedDelta < 35) {
          rawThrottle = Math.min(rawThrottle, env.cruiseThrottleCeiling);
        } else if (
          env.allowAfterburnerClimb &&
          env.category === 'fighter' &&
          Math.abs(speedDelta) < 16 &&
          Math.abs(desiredPitchDeg) < 3.5 &&
          (effectiveTargetKnots <= 560 || computeAircraftCapabilities(this.aircraft.id).supercruiseMach > 1.0)
        ) {
          // Economical MIL / supercruise once settled on target cruise speed & altitude
          rawThrottle = Math.min(rawThrottle, 0.84);
        }

        if (env.category === 'hypersonic' && !isDescentOrApproach && !this.isOnGround && speedDelta > -45) {
          const sustainFloor = THREE.MathUtils.clamp(0.28 + speedDelta * 0.0045, 0.10, 0.42);
          rawThrottle = Math.max(rawThrottle, sustainFloor);
        }

        desiredThrottle = THREE.MathUtils.clamp(rawThrottle, 0.0, 1.0);
      }

      const slew = Math.min(1, dt * env.throttleSlewRate);
      _apCmdScratch.throttle = THREE.MathUtils.lerp(this.smoothedThrottle, desiredThrottle, slew);
      if (
        !this.isOnGround &&
        speedDelta < -env.airbrakeExcessKt &&
        (isDescentOrApproach || effectiveTargetKnots < Math.max(280, env.vClimbKnots * 0.85))
      ) {
        _apCmdScratch.airbrake = true;
      }
    } else {
      this.apThrottleTrim = 0;
    }

    return _apCmdScratch;
  }

  public resetPositionAboveEquator() {
    const startPos = latLonToVector3(25.0797, 121.2342, 3800 + MIN_ALTITUDE);
    const startNormal = startPos.clone().normalize();
    this.position.copy(startPos);
    this.lastGroundNormal.copy(startNormal);
    this.lastGroundElevation = 0;
    this.rotation.copy(this.buildHeadingQuaternion(startNormal, 53, 0));
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.rotation);
    this.velocity.copy(fwd).multiplyScalar(220);
    this.speedKmh = 792;
    this.health = this.maxHealth;
    this.isStalled = false;
    this.gearDown = false;
    this.gearDeployProgress = 0.0;
    this.flapsLevel = 0;
    this.wheelBrakes = false;
    this.isOnGround = false;
    this.isOnWater = false;
    this.waterDepthRatio = 0;
    this.gearCompression = 0;
    this.mainGearCompression = 0;
    this.noseGearCompression = 0;
    this.reverseThrustActive = false;
    this.spoilersDeployed = false;
    this.groundFlarePitchRad = 0;
    this.smoothedApPitchDeg = 0;
    this.apPitchInitialized = false;
    this.apThrottleTrim = 0;
    this.airborneSeconds = 2.0;
    this.lastTouchdownEvent = null;
    this.angularPitchRate = 0;
    this.angularRollRate = 0;
    this.angularYawRate = 0;
    this.levelingActive = false;
    this.skinTempCelsius = Number((computeAtmosphere(3800).temperatureK - 273.15).toFixed(1));
    this.brakeTempRatio = 0;
    this.icingLevel = 0;
  }

  /**
   * Cleanly respawn the aircraft at a specified world position and forward direction
   * (used by procedural terrain runway respawn & Seed regeneration).
   */
  public respawnAtWorldPose(
    worldPos: THREE.Vector3,
    forwardDir: THREE.Vector3,
    speedMs: number = 145,
    groundElevationM: number = 0
  ) {
    if (
      !Number.isFinite(worldPos.x) ||
      !Number.isFinite(worldPos.y) ||
      !Number.isFinite(worldPos.z)
    ) {
      this.resetPositionAboveEquator();
      return;
    }
    const safeGround = Number.isFinite(groundElevationM) ? groundElevationM : 0;
    const up = worldPos.clone().normalize();
    const fwd = forwardDir.clone().addScaledVector(up, -forwardDir.dot(up));
    if (fwd.lengthSq() < 1e-6) {
      fwd.set(1, 0, 0).addScaledVector(up, -up.x);
    }
    fwd.normalize();
    const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
    const negFwd = fwd.clone().negate();
    const basis = new THREE.Matrix4().makeBasis(right, up, negFwd);

    this.position.copy(worldPos);
    this.rotation.setFromRotationMatrix(basis).normalize();
    const safeSpeed = Number.isFinite(speedMs) ? Math.max(0, speedMs) : 145;
    this.velocity.copy(fwd).multiplyScalar(safeSpeed);
    this.speedKmh = Math.round(safeSpeed * 3.6);
    this.altitude = Math.max(safeGround, worldPos.length() - EARTH_RADIUS);
    this.lastGroundNormal.copy(up);
    this.lastGroundElevation = safeGround;
    this.health = this.maxHealth;
    this.isOnGround = false;
    this.isOnWater = false;
    this.waterDepthRatio = 0;
    this.gearDown = true;
    this.gearDeployProgress = 1.0;
    this.flapsLevel = 1;
    this.wheelBrakes = false;
    this.gearCompression = 0;
    this.mainGearCompression = 0;
    this.noseGearCompression = 0;
    this.reverseThrustActive = false;
    this.spoilersDeployed = false;
    this.groundFlarePitchRad = 0;
    this.smoothedApPitchDeg = 0;
    this.apPitchInitialized = false;
    this.apThrottleTrim = 0;
    this.airborneSeconds = 2.0;
    this.lastTouchdownEvent = null;
    this.lastGroundScrape = null;
    this.resetFaultConstraints(true);
    this.levelingActive = false;
    this.skinTempCelsius = Number(
      (computeAtmosphere(Math.max(0, this.altitude)).temperatureK - 273.15).toFixed(1)
    );
  }
}
