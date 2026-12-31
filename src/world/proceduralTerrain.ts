import type { EffectiveQualityLevel } from '../utils/performanceSystems';

export type WorldMapMode = 'satellite' | 'procedural';

export const WORLD_MAP_MODE_STORAGE_KEY = 'sky_command_world_map_mode_v1';
export const WORLD_SEED_STORAGE_KEY = 'sky_command_world_seed_v1';
export const DEFAULT_PROCEDURAL_SEED = 'APEX-2026';

export interface ProceduralQualityBudget {
  level: EffectiveQualityLevel;
  chunkSizeM: number;
  viewRadiusChunks: number;
  gridSegments: number;
  maxLoadsPerFrame: number;
  maxActiveChunks: number;
  waterSizeM: number;
  castGroundShadows: boolean;
}

export interface ProceduralRunwaySpec {
  centerX: number;
  centerZ: number;
  headingRad: number;
  lengthM: number;
  widthM: number;
  apronPaddingM: number;
  elevationM: number;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

export interface TerrainSurfaceQuery {
  getTerrainHeight(x: number, z: number): number;
  getTerrainNormal(x: number, z: number, out?: Vec3Like): Vec3Like;
}

export interface ProceduralTerrainSampler extends TerrainSurfaceQuery {
  readonly seed: string;
  readonly seedHash: number;
  readonly runway: ProceduralRunwaySpec;
  isWater(x: number, z: number): boolean;
  getSlopeGradients(x: number, z: number): { dhDx: number; dhDz: number };
}

export interface SweptDepenetrationInput {
  prevPos: Vec3Like;
  currPos: Vec3Like;
  velocity: Vec3Like;
  supportClearanceM: number;
  maxSingleFrameCorrectionM?: number;
  maxSubSteps?: number;
  query: TerrainSurfaceQuery;
  seaLevelM?: number;
}

export interface SweptDepenetrationResult {
  collided: boolean;
  wasSubStepped: boolean;
  subStepsUsed: number;
  clampedFromTunnel: boolean;
  correctedPos: Vec3Like;
  impactPos: Vec3Like;
  impactNormal: Vec3Like;
  surfaceHeightM: number;
  penetrationDepthM: number;
  correctionAppliedM: number;
  closingSpeedMs: number;
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore storage access errors in restricted contexts.
  }
  return null;
}

export function sanitizeProceduralSeed(raw: string | null | undefined): string {
  const cleaned = String(raw ?? '')
    .trim()
    .slice(0, 32)
    .replace(/\s+/g, '-');
  return cleaned.length > 0 ? cleaned : DEFAULT_PROCEDURAL_SEED;
}

export function generateRandomProceduralSeed(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `TER-${suffix}`;
}

export function loadWorldMapMode(): WorldMapMode {
  const storage = getSafeStorage();
  if (!storage) return 'satellite';
  const raw = storage.getItem(WORLD_MAP_MODE_STORAGE_KEY);
  return raw === 'procedural' ? 'procedural' : 'satellite';
}

export function saveWorldMapMode(mode: WorldMapMode): void {
  const storage = getSafeStorage();
  if (!storage) return;
  try {
    storage.setItem(WORLD_MAP_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore quota errors.
  }
}

export function loadProceduralSeed(): string {
  const storage = getSafeStorage();
  if (!storage) return DEFAULT_PROCEDURAL_SEED;
  return sanitizeProceduralSeed(storage.getItem(WORLD_SEED_STORAGE_KEY));
}

export function saveProceduralSeed(seed: string): string {
  const sanitized = sanitizeProceduralSeed(seed);
  const storage = getSafeStorage();
  if (storage) {
    try {
      storage.setItem(WORLD_SEED_STORAGE_KEY, sanitized);
    } catch {
      // Ignore quota errors.
    }
  }
  return sanitized;
}

export function hashSeedString(seed: string): number {
  const s = sanitizeProceduralSeed(seed);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 0x9e3779b9;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2D(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix | 0, 374761393) + Math.imul(iz | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1e-6)));
  return t * t * (3 - 2 * t);
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function valueNoise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = fade(x - ix);
  const fz = fade(z - iz);

  const a = hash2D(ix, iz, seed);
  const b = hash2D(ix + 1, iz, seed);
  const c = hash2D(ix, iz + 1, seed);
  const d = hash2D(ix + 1, iz + 1, seed);

  return lerp(lerp(a, b, fx), lerp(c, d, fx), fz) * 2 - 1;
}

function fbm2D(x: number, z: number, seed: number, octaves: number): number {
  let value = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    value += amplitude * valueNoise2D(x * frequency, z * frequency, seed + i * 1013);
    norm += amplitude;
    frequency *= 2.04;
    amplitude *= 0.5;
  }
  return norm > 0 ? value / norm : 0;
}

function ridged2D(x: number, z: number, seed: number, octaves: number): number {
  let value = 0;
  let amplitude = 0.55;
  let frequency = 1;
  let weight = 1;
  let norm = 0;

  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(valueNoise2D(x * frequency, z * frequency, seed + i * 1973));
    const ridge = n * n * weight;
    weight = Math.max(0.2, Math.min(1, ridge * 1.9));
    value += ridge * amplitude;
    norm += amplitude;
    frequency *= 2.11;
    amplitude *= 0.48;
  }
  return norm > 0 ? value / norm : 0;
}

function finiteOrZero(n: number): number {
  return Number.isFinite(n) ? n : 0;
}

export function getProceduralQualityBudget(level: EffectiveQualityLevel): ProceduralQualityBudget {
  switch (level) {
    case 'LOW':
      return {
        level: 'LOW',
        chunkSizeM: 1200,
        viewRadiusChunks: 2,
        gridSegments: 16,
        maxLoadsPerFrame: 2,
        maxActiveChunks: 25,
        waterSizeM: 18000,
        castGroundShadows: false,
      };
    case 'MED':
      return {
        level: 'MED',
        chunkSizeM: 1200,
        viewRadiusChunks: 3,
        gridSegments: 24,
        maxLoadsPerFrame: 3,
        maxActiveChunks: 49,
        waterSizeM: 24000,
        castGroundShadows: false,
      };
    case 'HIGH':
    default:
      return {
        level: 'HIGH',
        chunkSizeM: 1200,
        viewRadiusChunks: 4,
        gridSegments: 32,
        maxLoadsPerFrame: 4,
        maxActiveChunks: 81,
        waterSizeM: 32000,
        castGroundShadows: true,
      };
  }
}

export function getRunwaySpecForSeed(seed: string): ProceduralRunwaySpec {
  const hash = hashSeedString(seed);
  const rng = mulberry32(hash ^ 0x51f15e);
  // Keep runway near origin (0,0) with slight deterministic heading and elevation >= 12 m
  // so takeoff, landing, and crash tests are always immediately reachable.
  const headingDeg = Math.round((rng() * 180 - 90) / 5) * 5;
  const headingRad = (headingDeg * Math.PI) / 180;
  const elevationM = Math.round(18 + rng() * 34);

  return {
    centerX: 0,
    centerZ: 0,
    headingRad,
    lengthM: 2600,
    widthM: 76,
    apronPaddingM: 360,
    elevationM,
  };
}

/**
 * Signed distance factor to the flat runway rectangle (0 = on runway deck, 1 = natural terrain).
 */
export function getRunwayFlattenFactor(x: number, z: number, runway: ProceduralRunwaySpec): number {
  const dx = x - runway.centerX;
  const dz = z - runway.centerZ;
  const cosH = Math.cos(-runway.headingRad);
  const sinH = Math.sin(-runway.headingRad);
  // Local coordinates where +Z aligns along the runway centerline.
  const localX = dx * cosH - dz * sinH;
  const localZ = dx * sinH + dz * cosH;

  const halfW = runway.widthM * 0.5 + 90;
  const halfL = runway.lengthM * 0.5 + 220;

  const distX = Math.max(0, Math.abs(localX) - halfW);
  const distZ = Math.max(0, Math.abs(localZ) - halfL);
  const dist = Math.hypot(distX, distZ);

  if (dist <= 0) return 0;
  if (dist >= runway.apronPaddingM) return 1;
  return smoothstep(0, runway.apronPaddingM, dist);
}

/**
 * Creates a deterministic, infinite procedural terrain sampler combining
 * domain-warped continents/coastlines, river valleys, alpine ridges, and a
 * guaranteed flat runway platform. Shared by BOTH Three.js chunks and physics.
 */
export function createProceduralTerrainSampler(seed: string): ProceduralTerrainSampler {
  const cleanSeed = sanitizeProceduralSeed(seed);
  const seedHash = hashSeedString(cleanSeed);
  const runway = getRunwaySpecForSeed(cleanSeed);

  const warpSeed = seedHash + 4099;
  const continentSeed = seedHash + 8191;
  const ridgeSeed = seedHash + 16381;
  const riverSeed = seedHash + 32749;
  const detailSeed = seedHash + 65521;

  // Deterministic phase offset so every seed exposes distinct coastlines and ridges near origin.
  const rng = mulberry32(seedHash);
  const offsetX = (rng() - 0.5) * 60000;
  const offsetZ = (rng() - 0.5) * 60000;

  const rawNaturalHeight = (x: number, z: number): number => {
    const sx = x + offsetX;
    const sz = z + offsetZ;

    // Gentle domain warp for natural curved coastlines & valleys.
    const warpX = fbm2D(sx * 0.00014, sz * 0.00014, warpSeed, 2) * 1400;
    const warpZ = fbm2D(sx * 0.00014 + 19.3, sz * 0.00014 - 11.7, warpSeed + 71, 2) * 1400;
    const wx = sx + warpX;
    const wz = sz + warpZ;

    // Continental shelf (-1..1) controls deep ocean vs coastal plains vs uplands.
    const cont = fbm2D(wx * 0.000085, wz * 0.000085, continentSeed, 4);
    const oceanBlend = smoothstep(-0.18, 0.22, cont);
    const shelfHeight = lerp(-145, 78, oceanBlend);

    // Alpine ridged multifractal mountains (stronger further inland).
    const mountainMask = smoothstep(0.08, 0.45, cont);
    const ridges = ridged2D(wx * 0.00023, wz * 0.00023, ridgeSeed, 4);
    const alpineHeight = ridges * ridges * 980 * (0.35 + 0.65 * mountainMask);

    // Rolling foothills & coastal relief.
    const hills = fbm2D(wx * 0.00055, wz * 0.00055, detailSeed, 3) * 42 * smoothstep(-0.12, 0.16, cont);

    // Subtle river valley carving where river noise crosses zero.
    const riverNoise = Math.abs(fbm2D(wx * 0.00017, wz * 0.00017, riverSeed, 3));
    const riverCarveMask = 1 - smoothstep(0.0, 0.048, riverNoise);
    const landAboveSea = Math.max(0, shelfHeight + alpineHeight + hills);
    const riverCarve = riverCarveMask * Math.min(landAboveSea * 0.58 + 18, 120) * smoothstep(-0.08, 0.2, cont);

    // Guarantee dramatic coastal mountain peaks and ocean basins visible within ~15 km of the runway
    // while keeping the terrain infinite and seed-varied.
    const distFromRunway = Math.hypot(x - runway.centerX, z - runway.centerZ);
    const testPeakRing = smoothstep(2600, 5200, distFromRunway) * (1 - smoothstep(10500, 16000, distFromRunway));
    const peakAngleBias = Math.sin(Math.atan2(z, x) * 2 + (seedHash % 17));
    const ringBonus = testPeakRing * (peakAngleBias > 0.1 ? 340 * peakAngleBias * ridges : -90 * Math.abs(peakAngleBias));

    const h = shelfHeight + alpineHeight + hills - riverCarve + ringBonus;
    return finiteOrZero(Math.max(-220, Math.min(1850, h)));
  };

  const getTerrainHeight = (x: number, z: number): number => {
    const sx = finiteOrZero(x);
    const sz = finiteOrZero(z);
    const flatten = getRunwayFlattenFactor(sx, sz, runway);
    if (flatten <= 0) {
      return runway.elevationM;
    }
    const natural = rawNaturalHeight(sx, sz);
    if (flatten >= 1) {
      return natural;
    }
    return finiteOrZero(lerp(runway.elevationM, natural, flatten));
  };

  const getSlopeGradients = (x: number, z: number): { dhDx: number; dhDz: number } => {
    const eps = 2.0;
    const hL = getTerrainHeight(x - eps, z);
    const hR = getTerrainHeight(x + eps, z);
    const hD = getTerrainHeight(x, z - eps);
    const hU = getTerrainHeight(x, z + eps);
    return {
      dhDx: finiteOrZero((hR - hL) / (2 * eps)),
      dhDz: finiteOrZero((hU - hD) / (2 * eps)),
    };
  };

  const getTerrainNormal = (x: number, z: number, out?: Vec3Like): Vec3Like => {
    const { dhDx, dhDz } = getSlopeGradients(x, z);
    let nx = -dhDx;
    let ny = 1;
    let nz = -dhDz;
    const invLen = 1 / (Math.hypot(nx, ny, nz) || 1);
    nx = finiteOrZero(nx * invLen);
    ny = finiteOrZero(ny * invLen);
    nz = finiteOrZero(nz * invLen);
    if (out) {
      out.x = nx;
      out.y = ny;
      out.z = nz;
      return out;
    }
    return { x: nx, y: ny, z: nz };
  };

  const isWater = (x: number, z: number): boolean => getTerrainHeight(x, z) <= 0.0;

  return {
    seed: cleanSeed,
    seedHash,
    runway,
    getTerrainHeight,
    getTerrainNormal,
    isWater,
    getSlopeGradients,
  };
}

/**
 * Adaptive swept sub-stepped collision & depenetration check against a single
 * unified terrain height/normal query. Prevents fast supersonic dives from
 * tunneling underground or underwater between frames.
 */
export function resolveTerrainImpactDepenetration(
  input: SweptDepenetrationInput
): SweptDepenetrationResult {
  const {
    prevPos,
    currPos,
    velocity,
    supportClearanceM,
    maxSingleFrameCorrectionM = 240,
    maxSubSteps = 16,
    query,
    seaLevelM = 0,
  } = input;

  const dx = finiteOrZero(currPos.x - prevPos.x);
  const dy = finiteOrZero(currPos.y - prevPos.y);
  const dz = finiteOrZero(currPos.z - prevPos.z);
  const travelDist = Math.hypot(dx, dy, dz);
  const clearance = Math.max(0, finiteOrZero(supportClearanceM));

  // Scale sub-steps so each sample spans <= 6 m when descending or moving rapidly.
  const subStepsUsed = Math.max(
    1,
    Math.min(maxSubSteps, Math.ceil(travelDist / 6))
  );
  const wasSubStepped = subStepsUsed > 1;

  for (let i = 1; i <= subStepsUsed; i++) {
    const t = i / subStepsUsed;
    const sx = prevPos.x + dx * t;
    const sy = prevPos.y + dy * t;
    const sz = prevPos.z + dz * t;

    const rawSurfaceH = query.getTerrainHeight(sx, sz);
    const surfaceH = Math.max(seaLevelM, finiteOrZero(rawSurfaceH));
    const minAllowedY = surfaceH + clearance;

    if (sy <= minAllowedY) {
      const normal = query.getTerrainNormal(sx, sz);
      // Use flat upward normal on water surfaces.
      if (rawSurfaceH < seaLevelM) {
        normal.x = 0;
        normal.y = 1;
        normal.z = 0;
      }

      const finalSurfaceH = Math.max(seaLevelM, finiteOrZero(query.getTerrainHeight(currPos.x, currPos.z)));
      const penetrationDepthM = Math.max(
        minAllowedY - sy,
        finalSurfaceH + clearance - currPos.y
      );

      // Push aircraft out along vertical/normal axis at the earliest contact x/z
      // or final x/z if already past the crest, capped by maxSingleFrameCorrectionM.
      const clampedFromTunnel = i < subStepsUsed;
      const targetX = clampedFromTunnel ? sx : currPos.x;
      const targetZ = clampedFromTunnel ? sz : currPos.z;
      const targetSurfaceH = Math.max(
        seaLevelM,
        finiteOrZero(query.getTerrainHeight(targetX, targetZ))
      );
      const rawCorrection = Math.max(0, targetSurfaceH + clearance - (clampedFromTunnel ? sy : currPos.y));
      const correctionAppliedM = Math.min(rawCorrection, Math.max(maxSingleFrameCorrectionM, penetrationDepthM));
      const safeY = Math.max(
        targetSurfaceH + clearance,
        (clampedFromTunnel ? sy : currPos.y) + correctionAppliedM
      );

      const closingSpeedMs = Math.max(
        0,
        -(velocity.x * normal.x + velocity.y * normal.y + velocity.z * normal.z)
      );

      return {
        collided: true,
        wasSubStepped,
        subStepsUsed: i,
        clampedFromTunnel,
        correctedPos: {
          x: finiteOrZero(targetX),
          y: finiteOrZero(safeY),
          z: finiteOrZero(targetZ),
        },
        impactPos: {
          x: finiteOrZero(sx),
          y: finiteOrZero(surfaceH),
          z: finiteOrZero(sz),
        },
        impactNormal: normal,
        surfaceHeightM: targetSurfaceH,
        penetrationDepthM: finiteOrZero(penetrationDepthM),
        correctionAppliedM: finiteOrZero(correctionAppliedM),
        closingSpeedMs: finiteOrZero(closingSpeedMs),
      };
    }
  }

  const endSurfaceH = Math.max(
    seaLevelM,
    finiteOrZero(query.getTerrainHeight(currPos.x, currPos.z))
  );
  return {
    collided: false,
    wasSubStepped,
    subStepsUsed,
    clampedFromTunnel: false,
    correctedPos: {
      x: finiteOrZero(currPos.x),
      y: finiteOrZero(currPos.y),
      z: finiteOrZero(currPos.z),
    },
    impactPos: {
      x: finiteOrZero(currPos.x),
      y: finiteOrZero(endSurfaceH),
      z: finiteOrZero(currPos.z),
    },
    impactNormal: query.getTerrainNormal(currPos.x, currPos.z),
    surfaceHeightM: endSurfaceH,
    penetrationDepthM: 0,
    correctionAppliedM: 0,
    closingSpeedMs: 0,
  };
}
