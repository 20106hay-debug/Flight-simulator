import * as THREE from 'three';
import type { AirportInfo } from '../types/geofs.ts';

export interface SlippyTileBounds {
  west: number;
  east: number;
  north: number;
  south: number;
}

export function latLonToTileXY(latDeg: number, lonDeg: number, zoom: number): { x: number; y: number } {
  const n = 1 << zoom;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, latDeg));
  const latRad = clampedLat * THREE.MathUtils.DEG2RAD;
  const rawX = Math.floor(((lonDeg + 180) / 360) * n);
  const x = ((rawX % n) + n) % n;
  const rawY = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  const y = Math.max(0, Math.min(n - 1, rawY));
  return { x, y };
}

export function tileXYToBounds(zoom: number, x: number, y: number): SlippyTileBounds {
  const n = 1 << zoom;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const northRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n)));
  const southRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n)));
  return {
    west,
    east,
    north: northRad * THREE.MathUtils.RAD2DEG,
    south: southRad * THREE.MathUtils.RAD2DEG,
  };
}

export function hash2D(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function computeAirportFlattenAndRawTerrain(
  latDeg: number,
  lonDeg: number,
  airports: AirportInfo[]
): { elev: number; landFactor: number } {
  let airportFlatten = 1.0;
  const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
  for (let i = 0; i < airports.length; i++) {
    const apt = airports[i];
    const dLat = Math.abs(latDeg - apt.lat);
    if (dLat > 0.075) continue;
    const dLon = Math.abs(lonDeg - apt.lon) * cosLat;
    if (dLon > 0.075) continue;
    const approxMeters = Math.hypot(dLat, dLon) * 111320;
    if (approxMeters < 3800) {
      return { elev: 0, landFactor: 1.0 };
    }
    if (approxMeters < 7200) {
      const t = (approxMeters - 3800) / 3400;
      const smooth = t * t * (3 - 2 * t);
      if (smooth < airportFlatten) airportFlatten = smooth;
    }
  }

  const sx = lonDeg * 9.5;
  const sy = latDeg * 9.5;
  const broad = valueNoise2D(sx * 0.45, sy * 0.45);
  const r1Raw = valueNoise2D(sx * 1.4, sy * 1.4) * 2.0 - 1.0;
  const r2Raw = valueNoise2D(sx * 3.1 + 17.3, sy * 3.1 - 9.1) * 2.0 - 1.0;
  const r3Raw = valueNoise2D(sx * 6.8 - 11.7, sy * 6.8 + 23.4) * 2.0 - 1.0;
  const ridge1 = 1.0 - Math.sqrt(r1Raw * r1Raw + 0.008);
  const ridge2 = 1.0 - Math.sqrt(r2Raw * r2Raw + 0.008);
  const ridge3 = 1.0 - Math.sqrt(r3Raw * r3Raw + 0.012);
  const erosionFactor = 0.78 + 0.22 * Math.abs(valueNoise2D(sx * 2.25 + 5.1, sy * 2.25 - 4.7) * 2.0 - 1.0);
  const landMask = Math.max(0, (broad - 0.34) / 0.66);
  const rawMeters = landMask * (155 + (ridge1 * 520 + ridge2 * 240 + ridge3 * 95) * erosionFactor);
  let elev = rawMeters * airportFlatten;
  let landFactor = Math.max(1 - airportFlatten, Math.min(1, landMask * 2.8));

  // Hong Kong Open3DHK coastal & harbour topographic shaping (Victoria Harbour, Central/TST flats, Victoria Peak & Lion Rock)
  if (latDeg >= 22.18 && latDeg <= 22.42 && lonDeg >= 113.88 && lonDeg <= 114.32) {
    // 1. Smooth urban coastal reclamation apron for Central/Wan Chai & Kowloon Open3DHK skyscrapers
    const inCentralShore = latDeg >= 22.275 && latDeg <= 22.286 && lonDeg >= 114.148 && lonDeg <= 114.216;
    const inKowloonShore = latDeg >= 22.295 && latDeg <= 22.332 && lonDeg >= 114.156 && lonDeg <= 114.228;
    if (inCentralShore || inKowloonShore) {
      elev = Math.min(elev, 18) * 0.55 + 6;
      landFactor = Math.max(landFactor, 0.92);
    }

    // 2. Victoria Peak (552m) & Lion Rock (495m) iconic backdrop ridges
    const dPeak = Math.hypot((latDeg - 22.2712) * 111320, (lonDeg - 114.1498) * 102800);
    if (dPeak < 2100) {
      const peakShape = Math.cos((dPeak / 2100) * Math.PI * 0.5);
      elev = Math.max(elev, 520 * peakShape * peakShape);
      landFactor = Math.max(landFactor, Math.min(1, peakShape * 1.4));
    }
    const dLion = Math.hypot((latDeg - 22.3526) * 111320, (lonDeg - 114.1869) * 102800);
    if (dLion < 2600) {
      const lionShape = Math.cos((dLion / 2600) * Math.PI * 0.5);
      elev = Math.max(elev, 485 * lionShape * lionShape);
      landFactor = Math.max(landFactor, Math.min(1, lionShape * 1.4));
    }

    // 3. Victoria Harbour deep shipping channel carved cleanly from Western Anchorage to Lei Yue Mun
    const harbourCenterLat = 22.2902 + Math.sin((lonDeg - 114.155) * 28) * 0.0014;
    const harbourDistLat = Math.abs(latDeg - harbourCenterLat);
    if (lonDeg >= 114.105 && lonDeg <= 114.235 && harbourDistLat < 0.0056) {
      const channelFactor = Math.max(0, Math.min(1, (0.0056 - harbourDistLat) / 0.0024));
      elev *= 1 - channelFactor;
      landFactor *= 1 - channelFactor;
    }
  }

  // Major real-world coastal city land cores so procedural continent noise doesn't place inland downtowns in ocean
  const cityLandPads: ReadonlyArray<[number, number, number, number, number]> = [
    [25.00, 25.07, 121.48, 121.60, 12],     // Taipei Basin (Xinyi / Zhongzheng)
    [40.695, 40.785, -74.022, -73.962, 11], // Manhattan (Lower & Midtown)
    [37.775, 37.808, -122.425, -122.385, 14], // San Francisco Downtown
    [51.495, 51.530, -0.115, 0.005, 10],    // London City & Canary Wharf
    [-33.882, -33.854, 151.195, 151.222, 12], // Sydney CBD (south of harbour)
  ];
  for (let i = 0; i < cityLandPads.length; i++) {
    const [minLat, maxLat, minLon, maxLon, baseElev] = cityLandPads[i];
    if (latDeg >= minLat && latDeg <= maxLat && lonDeg >= minLon && lonDeg <= maxLon) {
      elev = Math.max(elev * 0.6 + baseElev * 0.4, baseElev);
      landFactor = Math.max(landFactor, 0.88);
    }
  }

  return { elev, landFactor };
}

/**
 * Shared ocean / sea-level building placement guard:
 * strictly rejects buildings on water, sea level (elevation <= 0), or low-landFactor coastal water.
 */
export function isLandElevationForBuilding(
  elev: number,
  landFactor: number,
  minLandFactor: number = 0.32
): boolean {
  return (
    Number.isFinite(elev) &&
    Number.isFinite(landFactor) &&
    elev > 0 &&
    landFactor >= minLandFactor
  );
}

/**
 * Returns true if coordinates fall inside the Hong Kong Victoria Harbour deep shipping channel.
 */
export function isInVictoriaHarbourChannel(latDeg: number, lonDeg: number): boolean {
  if (lonDeg < 114.105 || lonDeg > 114.235) return false;
  const harbourCenterLat = 22.2902 + Math.sin((lonDeg - 114.155) * 28) * 0.0014;
  return Math.abs(latDeg - harbourCenterLat) < 0.0056;
}

// Procedural mountain / ridgeline elevation with smooth flattening around global airport runways
// Uses C1-smooth ridge profiles so physics wheel/slope normals match rendered terrain triangles cleanly.
export function sampleProceduralTerrainElevation(
  latDeg: number,
  lonDeg: number,
  airports: AirportInfo[]
): number {
  return computeAirportFlattenAndRawTerrain(latDeg, lonDeg, airports).elev;
}

export function sampleProceduralTerrainBiome(
  latDeg: number,
  lonDeg: number,
  airports: AirportInfo[]
): { elev: number; landFactor: number } {
  return computeAirportFlattenAndRawTerrain(latDeg, lonDeg, airports);
}

/**
 * Checks whether (latDeg, lonDeg) lies within a paved airport runway, taxiway, or apron zone.
 */
export function isPointOnPavedAirportSurface(
  latDeg: number,
  lonDeg: number,
  airports: AirportInfo[]
): boolean {
  const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
  for (let i = 0; i < airports.length; i++) {
    const apt = airports[i];
    const dNorth = (latDeg - apt.lat) * 111320;
    if (Math.abs(dNorth) > 2600) continue;
    const dEast = (lonDeg - apt.lon) * 111320 * cosLat;
    if (Math.abs(dEast) > 2600) continue;

    const hdgRad = apt.runwayHeadingDeg * THREE.MathUtils.DEG2RAD;
    const along = dNorth * Math.cos(hdgRad) + dEast * Math.sin(hdgRad);
    const across = -dNorth * Math.sin(hdgRad) + dEast * Math.cos(hdgRad);

    const halfLen = apt.runwayLengthMeters * 0.54;
    if (Math.abs(along) <= halfLen && across >= -110 && across <= 420) {
      return true;
    }
  }
  return false;
}

/**
 * Computes exact barycentric elevation (meters) and slope gradients (dhNorth, dhEast)
 * on the identical zoom-13 PlaneGeometry triangle grid rendered by GeoTerrainSystem,
 * ensuring aircraft landing gear sits 0.00m flush and parallel to the visible 3D terrain mesh.
 */
export function sampleRenderedTileSurface(
  latDeg: number,
  lonDeg: number,
  zoom: number,
  segs: number,
  airports: AirportInfo[],
  customBiomeSampler?: (
    latDeg: number,
    lonDeg: number,
    airports: AirportInfo[]
  ) => { elev: number; landFactor: number }
): { elevationMeters: number; dhNorth: number; dhEast: number } {
  const { x, y } = latLonToTileXY(latDeg, lonDeg, zoom);
  const bounds = tileXYToBounds(zoom, x, y);

  const lonSpan = Math.max(1e-7, bounds.east - bounds.west);
  const latSpan = Math.max(1e-7, bounds.north - bounds.south);

  const u = Math.max(0, Math.min(1, (lonDeg - bounds.west) / lonSpan));
  const vFromNorth = Math.max(0, Math.min(1, (bounds.north - latDeg) / latSpan));

  const gx = Math.min(segs - 1, Math.floor(u * segs));
  const gy = Math.min(segs - 1, Math.floor(vFromNorth * segs));

  const fx = u * segs - gx;
  const fy = vFromNorth * segs - gy;

  const lon0 = bounds.west + (gx / segs) * lonSpan;
  const lon1 = bounds.west + ((gx + 1) / segs) * lonSpan;
  const latN = bounds.north - (gy / segs) * latSpan;
  const latS = bounds.north - ((gy + 1) / segs) * latSpan;

  const sampleElev = (la: number, lo: number) =>
    customBiomeSampler
      ? customBiomeSampler(la, lo, airports).elev
      : sampleProceduralTerrainElevation(la, lo, airports);

  const hNW = sampleElev(latN, lon0);
  const hNE = sampleElev(latN, lon1);
  const hSW = sampleElev(latS, lon0);
  const hSE = sampleElev(latS, lon1);

  const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
  const cellWidthM = (lonSpan / segs) * 111320 * cosLat;
  const cellHeightM = (latSpan / segs) * 111320;

  let elevationMeters: number;
  let dhEast: number;
  let dhNorth: number;

  // Matches Three.js PlaneGeometry quad triangulation: (NW, SW, NE) and (SW, SE, NE)
  if (fx + fy <= 1) {
    elevationMeters = (1 - fx - fy) * hNW + fx * hNE + fy * hSW;
    dhEast = (hNE - hNW) / Math.max(1, cellWidthM);
    dhNorth = (hNW - hSW) / Math.max(1, cellHeightM);
  } else {
    elevationMeters = (1 - fx) * hSW + (1 - fy) * hNE + (fx + fy - 1) * hSE;
    dhEast = (hSE - hSW) / Math.max(1, cellWidthM);
    dhNorth = (hNE - hSE) / Math.max(1, cellHeightM);
  }

  return { elevationMeters, dhNorth, dhEast };
}

export type TerrainSurfaceBand =
  | 'deep_water'
  | 'coastal_shelf'
  | 'shore_sand'
  | 'lowland_urban'
  | 'forest_slope'
  | 'rock_ridge'
  | 'alpine_snow';

export interface TerrainSurfaceClassification {
  band: TerrainSurfaceBand;
  slopeCos: number;
  slopeDeg: number;
  waterWeight: number;
  coastalWaterDepth: number;
  beachWeight: number;
  lowlandWeight: number;
  grassWeight: number;
  forestWeight: number;
  rockWeight: number;
  alpineWeight: number;
  aridWeight: number;
  moisture: number;
  urbanDensity: number;
  reliefContrast: number;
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
 * Classifies a terrain point by combining elevation, slope cosine, coastal landMask,
 * and deterministic latitude/spatial moisture variation for consistent PBR & map shading.
 */
export function classifyTerrainSurface(
  latDeg: number,
  lonDeg: number,
  elevMeters: number,
  landFactor: number,
  slopeCos: number = 1.0
): TerrainSurfaceClassification {
  const clampedLand = clamp01(landFactor);
  const clampedSlope = clamp01(slopeCos);
  const slopeDeg = Math.acos(clampedSlope) * THREE.MathUtils.RAD2DEG;

  const absLat = Math.abs(latDeg);
  const subtropicalDryBelt =
    Math.exp(-Math.pow((absLat - 25.5) / 11.5, 2)) *
    clamp01(0.55 - 0.45 * (valueNoise2D(lonDeg * 0.9 + 11.2, latDeg * 0.9 - 3.4) * 2 - 1));
  const moisture = clamp01(
    0.48 +
      0.34 * (valueNoise2D(lonDeg * 2.1 + 4.3, latDeg * 2.1 - 1.9) * 2 - 1) +
      0.18 * (1 - absLat / 90) -
      0.26 * subtropicalDryBelt
  );
  const latSnowDrop = Math.max(0, (absLat - 42) * 5.2);
  const effectiveElev = elevMeters + latSnowDrop;

  const waterWeight = clamp01(1 - smoothstepJS(0.06, 0.28, clampedLand));
  const coastalWaterDepth = waterWeight * (1 - smoothstepJS(0.0, 0.16, clampedLand));
  const landPresence = 1 - waterWeight;

  const beachWeight =
    landPresence *
    (1 - smoothstepJS(0.5, 7.5, Math.max(0, elevMeters))) *
    smoothstepJS(0.05, 0.42, clampedLand);

  const steepRock = smoothstepJS(0.955, 0.78, clampedSlope);
  const rockByElev = smoothstepJS(210, 440, effectiveElev) * 0.78;
  const rockWeight = landPresence * Math.max(steepRock, rockByElev);

  const alpineWeight =
    landPresence *
    smoothstepJS(460, 680, effectiveElev) *
    (0.45 + 0.55 * (1 - steepRock));

  const forestWeight =
    landPresence *
    smoothstepJS(28, 175, Math.max(0, elevMeters)) *
    (1 - rockWeight * 0.75) *
    (1 - alpineWeight * 0.85) *
    (0.65 + 0.35 * moisture);

  const flatLowland =
    landPresence *
    smoothstepJS(0.96, 0.995, clampedSlope) *
    (1 - smoothstepJS(45, 145, Math.max(0, elevMeters))) *
    smoothstepJS(0.28, 0.62, clampedLand);
  const lowlandWeight = Math.max(
    0,
    landPresence * (1 - beachWeight) * (1 - forestWeight) * (1 - rockWeight) * (1 - alpineWeight)
  );

  const urbanNoise = valueNoise2D(lonDeg * 14.2 + 9.4, latDeg * 14.2 - 6.1);
  const urbanDensity = clamp01(flatLowland * smoothstepJS(0.32, 0.78, urbanNoise));
  const grassWeight = clamp01(lowlandWeight * (1 - urbanDensity * 0.65) * (0.45 + 0.55 * moisture));
  const aridWeight = clamp01(landPresence * (1 - moisture) * (1 - alpineWeight) * 0.85);
  const reliefContrast = Number(
    clamp01(steepRock * 0.55 + Math.min(1, Math.max(0, elevMeters) / 900) * 0.35 + (1 - clampedSlope) * 0.45).toFixed(3)
  );

  let band: TerrainSurfaceBand = 'lowland_urban';
  if (waterWeight > 0.65) {
    band = clampedLand < 0.08 ? 'deep_water' : 'coastal_shelf';
  } else if (beachWeight > 0.45) {
    band = 'shore_sand';
  } else if (alpineWeight >= 0.45) {
    band = 'alpine_snow';
  } else if (rockWeight >= 0.48) {
    band = 'rock_ridge';
  } else if (forestWeight >= 0.35 && flatLowland < 0.4) {
    band = 'forest_slope';
  }

  return {
    band,
    slopeCos: clampedSlope,
    slopeDeg,
    waterWeight,
    coastalWaterDepth,
    beachWeight,
    lowlandWeight,
    grassWeight,
    forestWeight,
    rockWeight,
    alpineWeight,
    aridWeight,
    moisture,
    urbanDensity,
    reliefContrast,
  };
}

/**
 * Samples procedural terrain height, slope gradients, slopeCos, and landcover classification
 * using a symmetric central-difference cross around (latDeg, lonDeg).
 */
export function sampleProceduralTerrainSurface(
  latDeg: number,
  lonDeg: number,
  airports: AirportInfo[],
  stepMeters: number = 28
): {
  elev: number;
  landFactor: number;
  dhNorth: number;
  dhEast: number;
  slopeCos: number;
  classification: TerrainSurfaceClassification;
} {
  const center = sampleProceduralTerrainBiome(latDeg, lonDeg, airports);
  const clampedStep = Math.max(8, Math.min(200, stepMeters));
  const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
  const dLat = clampedStep / 111320;
  const dLon = clampedStep / (111320 * cosLat);

  const hN = sampleProceduralTerrainElevation(latDeg + dLat, lonDeg, airports);
  const hS = sampleProceduralTerrainElevation(latDeg - dLat, lonDeg, airports);
  const hE = sampleProceduralTerrainElevation(latDeg, lonDeg + dLon, airports);
  const hW = sampleProceduralTerrainElevation(latDeg, lonDeg - dLon, airports);

  const dhNorth = (hN - hS) / (2 * clampedStep);
  const dhEast = (hE - hW) / (2 * clampedStep);
  const slopeCos = clamp01(1 / Math.sqrt(1 + dhNorth * dhNorth + dhEast * dhEast));
  const classification = classifyTerrainSurface(
    latDeg,
    lonDeg,
    center.elev,
    center.landFactor,
    slopeCos
  );

  return {
    elev: center.elev,
    landFactor: center.landFactor,
    dhNorth,
    dhEast,
    slopeCos,
    classification,
  };
}

