import * as THREE from 'three';
import { AirportInfo } from '../types/geofs';
import {
  isPointOnPavedAirportSurface,
  sampleProceduralTerrainBiome,
} from './terrainElevation';

/**
 * Exact spatial fundamental wave number for 256m modular coordinate wrapping:
 * K_UNIT = 2 * PI / 256 = 0.02454369260617026 rad/m.
 * Every wave component uses integer multiples of K_UNIT on (x, y, z), guaranteeing
 * 100% continuous phase and analytical gradient across all Slippy tile boundaries.
 */
export const OCEAN_WAVE_K_UNIT = (2 * Math.PI) / 256;

export interface OceanWaterSurfaceState {
  isWater: boolean;
  depthRatio: number;      // 0 = shoreline / coastal shallows, 1 = deep open ocean
  shoreProximity: number;  // 1 near shoreline, 0 deep offshore or inland
  waveHeightM: number;     // Instantaneous dynamic wave displacement (meters)
}

export interface OceanHydrodynamicsParams {
  vLong: number;
  vLat: number;
  vNorm: number;
  dt: number;
  gearReady: boolean;
  throttleCmd: number;
  waveHeightM: number;
  windSpeedMs?: number;
  liftRelief?: number;
}

export interface OceanHydrodynamicsResult {
  vLong: number;
  vLat: number;
  vNorm: number;
  wavePitchImpulseRadS: number;
  waveRollImpulseRadS: number;
  sprayIntensity: number;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstepJS(edge0: number, edge1: number, x: number): number {
  const span = edge1 - edge0;
  if (Math.abs(span) < 1e-6) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / span);
  return t * t * (3 - 2 * t);
}

/**
 * Classifies whether a linear-RGB satellite pixel represents real ocean, bay, strait,
 * coral reef shelf, or inland lake water while rejecting:
 * - neutral grey asphalt / concrete runways & urban rooftops
 * - green forests / grassland
 * - bright clouds / alpine snow
 * - steep shadowed mountain cliffs (via slopeCos & elevMeters gating)
 */
export function classifySatellitePixelWaterProbability(
  rLinear: number,
  gLinear: number,
  bLinear: number,
  elevMeters: number,
  slopeCos: number = 1.0
): number {
  const r = Math.max(0, rLinear);
  const g = Math.max(0, gLinear);
  const b = Math.max(0, bLinear);

  const slopeGate = smoothstepJS(0.905, 0.975, slopeCos);
  if (slopeGate <= 0.001) return 0;

  const luma = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const chromaSpan = maxC - minC;

  // Reject clouds, surf whitecaps already bright, snow & bright concrete aprons
  const notBright = 1.0 - smoothstepJS(0.32, 0.56, luma);
  const notWhiteFlat = 1.0 - smoothstepJS(0.24, 0.42, minC) * (1.0 - smoothstepJS(0.03, 0.11, chromaSpan));

  // Reject neutral grey asphalt/runways/roofs where blue dominance over red/green is minimal
  const relBlueOverRed = (b - r) / Math.max(0.014, b + r * 0.55 + g * 0.25);
  const relBlueOverGreen = (b - g * 0.88) / Math.max(0.014, b + g * 0.45);
  const blueSignal = smoothstepJS(0.14, 0.34, relBlueOverRed) * smoothstepJS(-0.04, 0.16, relBlueOverGreen);

  // Also detect tropical turquoise coastal shallows / river mouths (high G & B vs low R, never leaf green)
  const tealRatio = (Math.min(g, b) - r * 1.12) / Math.max(0.014, g + b);
  const notFoliage = 1.0 - smoothstepJS(1.06, 1.24, g / Math.max(0.006, b));
  const turquoiseSignal = smoothstepJS(0.10, 0.28, tealRatio) * notFoliage;

  const satChromatic = clamp01(Math.max(blueSignal, turquoiseSignal * 0.92)) * notFoliage * notBright * notWhiteFlat;

  // Sea-level gate (ocean/bays/estuaries <= 2m..14m) + flat inland lakes/reservoirs up to 240m
  const seaLevelGate = 1.0 - smoothstepJS(1.2, 14.0, Math.max(0, elevMeters));
  const flatLakeGate =
    smoothstepJS(0.985, 0.998, slopeCos) *
    (1.0 - smoothstepJS(140.0, 260.0, Math.max(0, elevMeters))) *
    smoothstepJS(0.45, 0.72, satChromatic);

  const elevGate = Math.max(seaLevelGate, flatLakeGate * 0.85);
  return clamp01(satChromatic * slopeGate * elevGate);
}

/**
 * Fuses procedural bathymetry (landFactor) with real-time ArcGIS satellite pixel
 * water detection when imagery is loaded, keeping terrain and coastal airports seamless.
 */
export function computeHybridWaterMask(
  satWaterProb: number,
  procLandFactor: number,
  elevMeters: number,
  satLoaded: number
): number {
  const procWater = 1.0 - smoothstepJS(0.02, 0.20, clamp01(procLandFactor));
  if (satLoaded <= 0.01) {
    return procWater;
  }

  // On sea-level pixels (including coastal harbors inside airport 3.8km flatten aprons),
  // strong satellite chromatic water probability overrides flattened placeholder land.
  const seaLevelAllow = 1.0 - smoothstepJS(0.8, 12.0, Math.max(0, elevMeters));
  const cleanSat = smoothstepJS(0.08, 0.26, satWaterProb) * satWaterProb;
  const satMask = clamp01(cleanSat * (0.35 + 0.65 * seaLevelAllow));

  // Preserve open ocean outside imagery coverage while suppressing false green-land procedural ocean if ArcGIS shows dry terrain
  const blendedProc = procWater * (1.0 - 0.55 * smoothstepJS(0.12, 0.38, procLandFactor));
  const hybrid = Math.max(satMask, blendedProc * (0.65 + 0.35 * satWaterProb));
  return clamp01(procWater + (hybrid - procWater) * clamp01(satLoaded));
}

/**
 * Deterministic multi-octave wind-advected ocean surface wave displacement (meters).
 * Periodic across 256m modular coordinates for seamless multi-tile surface continuity.
 */
export function computeOceanWaveHeightM(
  xMeters: number,
  zMeters: number,
  timeSec: number,
  windEastMs: number = 6,
  windNorthMs: number = 3
): number {
  const windSpeed = Math.min(35, Math.hypot(windEastMs, windNorthMs));
  const windAmp = 0.75 + smoothstepJS(2, 22, windSpeed) * 1.45;
  const dirE = windSpeed > 0.2 ? windEastMs / windSpeed : 0.85;
  const dirN = windSpeed > 0.2 ? windNorthMs / windSpeed : 0.52;
  const advectScale = 0.22 + windSpeed * 0.045;

  const k1x = 5 * OCEAN_WAVE_K_UNIT;
  const k1z = -4 * OCEAN_WAVE_K_UNIT;
  const k2x = -4 * OCEAN_WAVE_K_UNIT;
  const k2z = 5 * OCEAN_WAVE_K_UNIT;
  const k3x = 11 * OCEAN_WAVE_K_UNIT;
  const k3z = 9 * OCEAN_WAVE_K_UNIT;

  const phase1 = xMeters * k1x + zMeters * k1z - timeSec * (1.15 + advectScale * (0.5 * dirE - 0.4 * dirN));
  const phase2 = xMeters * k2x + zMeters * k2z - timeSec * (1.58 + advectScale * (-0.4 * dirE + 0.5 * dirN));
  const phase3 = xMeters * k3x + zMeters * k3z - timeSec * (2.35 + advectScale * 0.6);

  const rawWave =
    0.11 * Math.sin(phase1) +
    0.07 * Math.cos(phase2) +
    0.032 * Math.sin(phase3);
  return rawWave * windAmp;
}

/**
 * Evaluates whether the aircraft is currently positioned over an ocean, sea bay, or channel
 * (strictly excluding paved airport runways/taxiways/aprons) along with water depth & dynamic swell.
 */
export function evaluateWaterSurfaceState(
  latDeg: number,
  lonDeg: number,
  airports: AirportInfo[],
  externalElevMeters?: number,
  timeSec: number = 0,
  windEastMs: number = 6,
  windNorthMs: number = 3
): OceanWaterSurfaceState {
  if (isPointOnPavedAirportSurface(latDeg, lonDeg, airports)) {
    return { isWater: false, depthRatio: 0, shoreProximity: 0, waveHeightM: 0 };
  }

  const biome = sampleProceduralTerrainBiome(latDeg, lonDeg, airports);
  const effElev = externalElevMeters !== undefined ? externalElevMeters : biome.elev;

  // Outside paved airport zones, sea-level water requires low elevation and coastal/ocean landFactor
  const isWater = effElev <= 0.18 && biome.landFactor < 0.22;
  if (!isWater) {
    return { isWater: false, depthRatio: 0, shoreProximity: 0, waveHeightM: 0 };
  }

  const depthRatio = clamp01(1.0 - biome.landFactor / 0.22);
  const shoreProximity = clamp01(1.0 - depthRatio);

  const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
  const xMeters = lonDeg * 111320 * cosLat;
  const zMeters = -latDeg * 111320;
  const waveAmpScale = 0.35 + 0.65 * depthRatio;
  const waveHeightM =
    computeOceanWaveHeightM(xMeters, zMeters, timeSec, windEastMs, windNorthMs) * waveAmpScale;

  return {
    isWater: true,
    depthRatio,
    shoreProximity,
    waveHeightM,
  };
}

/**
 * dt-stable hydrodynamic planing, buoyant wave bobbing, and submerged drag when
 * skimming or resting on water (never destroys airframe; allows hydroplane takeoff under thrust).
 */
export function applyWaterSurfaceHydrodynamics(
  params: OceanHydrodynamicsParams
): OceanHydrodynamicsResult {
  const safeDt = Math.max(0.001, Math.min(0.05, params.dt));
  const speedHoriz = Math.hypot(params.vLong, params.vLat);
  const gearDragMult = params.gearReady ? 1.85 : 1.0;
  const wingRelief = clamp01(params.liftRelief ?? 0);

  // Displacement drag peaks at low speed; as wing lift relieves weight & hull hydroplanes onto the step, submerged drag drops cleanly
  const planingLiftFraction = params.gearReady ? 0 : smoothstepJS(14, 42, speedHoriz);
  const displacementDrag = 0.38 * (1 - 0.84 * planingLiftFraction);
  const spraySkinDrag = Math.min(0.28, speedHoriz * (params.gearReady ? 0.011 : 0.00105));
  const immersionScale = params.gearReady ? 1.0 : 1.0 - wingRelief * 0.85;
  const hydroDragRate = (displacementDrag + spraySkinDrag) * gearDragMult * immersionScale;
  const longRetain = Math.exp(-hydroDragRate * safeDt);
  const latRetain = Math.exp(-(0.95 + hydroDragRate * 1.45) * safeDt);

  let nextVLong = params.vLong * longRetain;
  const nextVLat = params.vLat * latRetain;
  if (Math.abs(nextVLong) < 0.03 && params.throttleCmd < 0.08) {
    nextVLong = 0;
  }

  // Buoyant vertical cushioning + subtle wave heave restoring force (never pulls an ascending wing downward)
  const waveTargetVel = params.waveHeightM * 1.6;
  const normalDamp = Math.exp(-safeDt * 10.0);
  const nextVNorm =
    params.vNorm < 0
      ? Math.max(0, waveTargetVel * 0.25)
      : wingRelief > 0.88 && params.throttleCmd > 0.65
      ? params.vNorm
      : params.vNorm * normalDamp + waveTargetVel * (1 - normalDamp);

  const speedFactor = clamp01(speedHoriz / 45);
  const waveNorm = Math.max(-1, Math.min(1, params.waveHeightM / 0.35));
  const wavePitchImpulseRadS = waveNorm * (0.045 + 0.085 * speedFactor);
  const waveRollImpulseRadS =
    Math.sin(params.waveHeightM * 7.5 + (params.windSpeedMs ?? 5) * 0.2) *
    (0.03 + 0.06 * speedFactor);

  const sprayIntensity = clamp01((speedHoriz - 6) / 68);
  return {
    vLong: nextVLong,
    vLat: nextVLat,
    vNorm: nextVNorm,
    wavePitchImpulseRadS,
    waveRollImpulseRadS,
    sprayIntensity,
  };
}

/**
 * Shared GLSL shader library injected into GeoTerrainSystem, LocalEarthSurfacePatch,
 * and PlanetEarthMaterial for synchronized satellite+elevation water masking, seamless
 * wind-driven multi-octave ocean waves, bathymetry, surf foam, Fresnel sky reflection & sun glint.
 */
export const OCEAN_WATER_GLSL_HELPERS = /* glsl */ `
const float OCEAN_K_UNIT = 0.02454369260617026; // 2.0 * PI / 256.0

float classifySatWaterMask(vec3 linRgb, float elev, float slopeCos) {
  vec3 c = max(linRgb, vec3(0.0));
  float slopeGate = smoothstep(0.905, 0.975, slopeCos);
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  float maxC = max(c.r, max(c.g, c.b));
  float minC = min(c.r, min(c.g, c.b));
  float chromaSpan = maxC - minC;

  float notBright = 1.0 - smoothstep(0.38, 0.64, luma);
  float notWhiteFlat = 1.0 - smoothstep(0.26, 0.44, minC) * (1.0 - smoothstep(0.03, 0.11, chromaSpan));
  float notNeutralConcrete = smoothstep(0.004, 0.016, c.b - c.r);

  float relBlueRed = (c.b - c.r) / max(0.014, c.b + c.r * 0.55 + c.g * 0.25);
  float relBlueGreen = (c.b - c.g * 0.78) / max(0.014, c.b + c.g * 0.45);
  float blueSignal = smoothstep(0.08, 0.28, relBlueRed) * smoothstep(-0.10, 0.10, relBlueGreen);

  float seaLevelGate = 1.0 - smoothstep(1.2, 14.0, max(0.0, elev));
  float flatSeaZone = seaLevelGate * smoothstep(0.96, 0.995, slopeCos);
  float greenOverBlue = c.g / max(0.006, c.b);
  float foliageLimit = mix(1.10, mix(1.42, 1.62, 1.0 - smoothstep(0.008, 0.032, c.r)), flatSeaZone);
  float notFoliage = 1.0 - smoothstep(foliageLimit, foliageLimit + 0.18, greenOverBlue);
  float tealRatio = (min(c.g, c.b) - c.r * 1.04) / max(0.014, c.g + c.b);
  float turquoiseSignal = smoothstep(0.06, 0.20, tealRatio) * notFoliage * notNeutralConcrete;

  // Silty river-estuary sea water (e.g. coastal bays where B exceeds R and G slightly exceeds B)
  float blueOverRed = c.b / max(0.006, c.r);
  float estuaryWater = smoothstep(1.06, 1.32, blueOverRed) * flatSeaZone * notFoliage * notBright * notWhiteFlat;

  float satChromatic = clamp(max(max(blueSignal, turquoiseSignal * 0.98), estuaryWater * 0.96), 0.0, 1.0)
    * notFoliage * notBright * notWhiteFlat;
  float flatLakeGate = smoothstep(0.985, 0.998, slopeCos)
    * (1.0 - smoothstep(140.0, 260.0, max(0.0, elev)))
    * smoothstep(0.45, 0.72, satChromatic);
  float elevGate = max(seaLevelGate, flatLakeGate * 0.85);
  return clamp(satChromatic * slopeGate * elevGate, 0.0, 1.0);
}

float computeHybridWaterMaskGLSL(float satWaterProb, float procLandFactor, float elev, float satLoaded) {
  float procWater = 1.0 - smoothstep(0.02, 0.20, clamp(procLandFactor, 0.0, 1.0));
  if (satLoaded <= 0.01) {
    return procWater;
  }
  float seaLevelAllow = 1.0 - smoothstep(0.8, 12.0, max(0.0, elev));
  float cleanSat = smoothstep(0.06, 0.24, satWaterProb);
  float satMask = clamp(cleanSat * (0.35 + 0.65 * seaLevelAllow), 0.0, 1.0);
  float blendedProc = procWater * (1.0 - 0.55 * smoothstep(0.12, 0.38, clamp(procLandFactor, 0.0, 1.0)));
  float hybrid = max(satMask, blendedProc * (0.65 + 0.35 * smoothstep(0.15, 0.55, satWaterProb)));
  return clamp(mix(procWater, hybrid, clamp(satLoaded, 0.0, 1.0)), 0.0, 1.0);
}

float computeOceanVertexSwell3D(vec3 contPos, vec3 radialUp, float timeSec, vec2 windVec) {
  vec3 wUp = normalize(radialUp);
  vec3 wE = normalize(cross(vec3(0.0, 1.0, 0.0), wUp) + vec3(0.0001, 0.0, 0.0));
  vec3 wN = normalize(cross(wUp, wE));
  float windSpeed = clamp(length(windVec), 0.0, 35.0);
  float windAmp = 0.72 + smoothstep(2.0, 20.0, windSpeed) * 0.95;
  vec3 wind3D = wE * windVec.x + wN * windVec.y;
  float advect = 0.12 + windSpeed * 0.025;
  vec3 k1 = vec3(5.0, 3.0, -4.0) * OCEAN_K_UNIT;
  vec3 k2 = vec3(-4.0, 7.0, 5.0) * OCEAN_K_UNIT;
  float p1 = dot(k1, contPos) - timeSec * (1.20 + dot(k1, wind3D) * advect);
  float p2 = dot(k2, contPos) - timeSec * (1.62 + dot(k2, wind3D) * advect);
  return (0.14 * sin(p1) + 0.09 * cos(p2)) * windAmp;
}

// Computes exact C-infinity seamless tangent-space wave slopes (dH/dE, dH/dN) and crest foam
// using integer multiples of 2*PI/256 so adjacent tiles match with zero seams.
vec3 computeOceanWaveGradient3D(
  vec3 contPos,
  vec3 radialUp,
  float timeSec,
  vec2 windVec,
  float camDist,
  float detailLevel
) {
  vec3 wUp = normalize(radialUp);
  vec3 wE = normalize(cross(vec3(0.0, 1.0, 0.0), wUp) + vec3(0.0001, 0.0, 0.0));
  vec3 wN = normalize(cross(wUp, wE));

  float windSpeed = clamp(length(windVec), 0.0, 35.0);
  float windEnergy = 0.72 + smoothstep(2.0, 20.0, windSpeed) * 0.95;
  vec3 wind3D = wE * windVec.x + wN * windVec.y;
  float advect = 0.12 + windSpeed * 0.025;

  // Octave 1 & 2: Broad wind swells (active on all tiers, visible from mid/high altitude)
  vec3 k1 = vec3(5.0, 3.0, -4.0) * OCEAN_K_UNIT;
  vec3 k2 = vec3(-4.0, 7.0, 5.0) * OCEAN_K_UNIT;
  float a1 = 0.16 * windEnergy;
  float a2 = 0.11 * windEnergy;
  float p1 = dot(k1, contPos) - timeSec * (1.20 + dot(k1, wind3D) * advect);
  float p2 = dot(k2, contPos) - timeSec * (1.62 + dot(k2, wind3D) * advect);

  vec3 grad = k1 * (a1 * cos(p1)) + k2 * (a2 * cos(p2));
  float crestSum = sin(p1) * 0.55 + cos(p2) * 0.45;

  // Octave 3 & 4: Medium wind chop & surface glitter ripples (attenuated by distance to prevent aliasing)
  float midFade = 1.0 - smoothstep(2600.0, 15500.0, camDist);
  if (detailLevel > 0.65 && midFade > 0.02) {
    vec3 k3 = vec3(11.0, -9.0, 13.0) * OCEAN_K_UNIT;
    vec3 k4 = vec3(-17.0, 14.0, -19.0) * OCEAN_K_UNIT;
    float a3 = 0.068 * windEnergy * midFade;
    float a4 = 0.042 * windEnergy * midFade;
    float p3 = dot(k3, contPos) - timeSec * (2.35 + dot(k3, wind3D) * advect * 1.1);
    float p4 = dot(k4, contPos) - timeSec * (3.10 + dot(k4, wind3D) * advect * 1.2);
    grad += k3 * (a3 * cos(p3)) + k4 * (a4 * cos(p4));
    crestSum += sin(p3) * 0.30 + cos(p4) * 0.22;
  }

  // Octave 5: High-frequency capillary shimmer for low-pass & flare over sea (< 2600m)
  float nearFade = 1.0 - smoothstep(260.0, 2600.0, camDist);
  if (detailLevel > 0.65 && nearFade > 0.02) {
    vec3 k5 = vec3(31.0, -23.0, 29.0) * OCEAN_K_UNIT;
    float a5 = 0.024 * windEnergy * nearFade;
    float p5 = dot(k5, contPos) - timeSec * (4.4 + dot(k5, wind3D) * 0.08);
    grad += k5 * (a5 * cos(p5));
  }

  float dE = dot(grad, wE);
  float dN = dot(grad, wN);
  float whitecap = smoothstep(0.68, 1.18, crestSum) * smoothstep(8.0, 24.0, windSpeed);
  return vec3(dE, dN, whitecap);
}
`;
