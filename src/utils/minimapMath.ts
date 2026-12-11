import { computeNavBearingAndDistance } from '../physics/flightModel';
import { AiFlightPlan, AirportInfo, DynamicBuildingSpec } from '../types/geofs';
import { approxGeoDistanceMeters } from './continuousSceneryStreamer';

export type MinimapOrientation = 'heading-up' | 'north-up';
export type MinimapBaseStyle = 'terrain' | 'satellite' | 'tactical';

/**
 * Half-width radius presets (meters) from detailed terminal area (5 km) to regional overview (100 km).
 */
export const MINIMAP_ZOOM_RANGES_M = [5000, 12000, 25000, 50000, 100000] as const;

export interface MinimapProjectedPoint {
  x: number;
  y: number;
  eastMeters: number;
  northMeters: number;
  distMeters: number;
  withinBounds: boolean;
}

export interface MinimapRunwaySegment {
  icao: string;
  name: string;
  runwayDesignator: string;
  runwayHeadingDeg: number;
  cx: number;
  cy: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  distMeters: number;
}

export interface MinimapScaleBarInfo {
  meters: number;
  barWidthPx: number;
  label: string;
}

export interface MinimapBuildingMarker {
  lat: number;
  lon: number;
  maxHeightM: number;
  count: number;
  isLandmark: boolean;
  label?: string;
}

/**
 * Projects a WGS84 point onto the minimap canvas centered on (centerLat, centerLon).
 * Supports both North-Up and Heading-Up orientations cleanly across the antimeridian.
 */
export function projectGeoToMinimap(params: {
  lat: number;
  lon: number;
  centerLat: number;
  centerLon: number;
  headingDeg: number;
  orientation: MinimapOrientation;
  rangeMeters: number;
  widthPx: number;
  heightPx: number;
}): MinimapProjectedPoint {
  const {
    lat,
    lon,
    centerLat,
    centerLon,
    headingDeg,
    orientation,
    rangeMeters,
    widthPx,
    heightPx,
  } = params;

  const cosLat = Math.max(0.2, Math.cos((centerLat * Math.PI) / 180));
  const dLatDeg = lat - centerLat;
  let dLonDeg = lon - centerLon;
  if (dLonDeg > 180) dLonDeg -= 360;
  if (dLonDeg < -180) dLonDeg += 360;

  const northMeters = dLatDeg * 111320;
  const eastMeters = dLonDeg * 111320 * cosLat;
  const distMeters = Math.hypot(eastMeters, northMeters);

  const halfMinPx = Math.max(16, Math.min(widthPx, heightPx) * 0.5);
  const pxPerMeter = halfMinPx / Math.max(500, rangeMeters);

  let screenEast = eastMeters;
  let screenNorth = northMeters;

  if (orientation === 'heading-up') {
    const hdgRad = (headingDeg * Math.PI) / 180;
    const sinH = Math.sin(hdgRad);
    const cosH = Math.cos(hdgRad);
    screenEast = eastMeters * cosH - northMeters * sinH;
    screenNorth = eastMeters * sinH + northMeters * cosH;
  }

  const x = widthPx * 0.5 + screenEast * pxPerMeter;
  const y = heightPx * 0.5 - screenNorth * pxPerMeter;
  const withinBounds = x >= -24 && x <= widthPx + 24 && y >= -24 && y <= heightPx + 24;

  return {
    x,
    y,
    eastMeters,
    northMeters,
    distMeters,
    withinBounds,
  };
}

/**
 * Computes oriented runway threshold segment endpoints on the minimap canvas.
 */
export function computeRunwayMinimapGeometry(params: {
  airport: AirportInfo;
  centerLat: number;
  centerLon: number;
  headingDeg: number;
  orientation: MinimapOrientation;
  rangeMeters: number;
  widthPx: number;
  heightPx: number;
}): MinimapRunwaySegment | null {
  const { airport, centerLat, centerLon, headingDeg, orientation, rangeMeters, widthPx, heightPx } = params;
  const centerProj = projectGeoToMinimap({
    lat: airport.lat,
    lon: airport.lon,
    centerLat,
    centerLon,
    headingDeg,
    orientation,
    rangeMeters,
    widthPx,
    heightPx,
  });

  if (centerProj.distMeters > rangeMeters * 1.45) {
    return null;
  }

  const halfMinPx = Math.max(16, Math.min(widthPx, heightPx) * 0.5);
  const pxPerMeter = halfMinPx / Math.max(500, rangeMeters);
  const halfLenPx = Math.max(6, (airport.runwayLengthMeters * 0.5) * pxPerMeter);

  const relAngleDeg =
    orientation === 'heading-up'
      ? airport.runwayHeadingDeg - headingDeg
      : airport.runwayHeadingDeg;
  const rad = (relAngleDeg * Math.PI) / 180;
  const dx = Math.sin(rad) * halfLenPx;
  const dy = -Math.cos(rad) * halfLenPx;

  return {
    icao: airport.icao,
    name: airport.name,
    runwayDesignator: airport.runwayDesignator,
    runwayHeadingDeg: airport.runwayHeadingDeg,
    cx: centerProj.x,
    cy: centerProj.y,
    x1: centerProj.x - dx,
    y1: centerProj.y - dy,
    x2: centerProj.x + dx,
    y2: centerProj.y + dy,
    distMeters: centerProj.distMeters,
  };
}

/**
 * Chooses a clean metric distance scale bar fitting the current minimap zoom radius.
 */
export function computeMinimapScaleBar(
  rangeMeters: number,
  halfMinPx: number
): MinimapScaleBarInfo {
  const candidates = [500, 1000, 2000, 5000, 10000, 20000, 50000];
  const pxPerMeter = Math.max(1e-5, halfMinPx / Math.max(500, rangeMeters));

  let chosen = candidates[0];
  let bestDiff = Infinity;
  const targetPx = Math.min(84, Math.max(38, halfMinPx * 0.52));

  for (let i = 0; i < candidates.length; i++) {
    const w = candidates[i] * pxPerMeter;
    if (w < 22 || w > halfMinPx * 0.95) continue;
    const diff = Math.abs(w - targetPx);
    if (diff < bestDiff) {
      bestDiff = diff;
      chosen = candidates[i];
    }
  }

  const barWidthPx = Math.max(20, Math.round(chosen * pxPerMeter));
  const label = chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`;
  return {
    meters: chosen,
    barWidthPx,
    label,
  };
}

/**
 * Filters & clusters 3D building specs around the aircraft into landmarks + fast-draw urban blocks.
 */
export function aggregateMinimapBuildings(
  buildings: DynamicBuildingSpec[],
  centerLat: number,
  centerLon: number,
  rangeMeters: number
): MinimapBuildingMarker[] {
  const maxDistM = rangeMeters * 1.38;
  const clusterCellM = Math.max(280, rangeMeters * 0.045);
  const degStepLat = clusterCellM / 111320;
  const cosLat = Math.max(0.2, Math.cos((centerLat * Math.PI) / 180));
  const degStepLon = clusterCellM / (111320 * cosLat);

  const landmarks: MinimapBuildingMarker[] = [];
  const clusters = new Map<
    string,
    { sumLat: number; sumLon: number; maxHeightM: number; count: number }
  >();

  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const dist = approxGeoDistanceMeters(centerLat, centerLon, b.lat, b.lon);
    if (dist > maxDistM) continue;

    const isLandmark =
      b.heightM >= 195 ||
      b.style === 'supertall' ||
      b.style === 'bridge_pylon' ||
      b.style === 'landmark';

    if (isLandmark && landmarks.length < 48) {
      landmarks.push({
        lat: b.lat,
        lon: b.lon,
        maxHeightM: b.heightM,
        count: 1,
        isLandmark: true,
        label: b.name,
      });
      continue;
    }

    const gx = Math.round(b.lat / degStepLat);
    const gy = Math.round(b.lon / degStepLon);
    const key = `${gx}:${gy}`;
    const existing = clusters.get(key);
    if (existing) {
      existing.sumLat += b.lat;
      existing.sumLon += b.lon;
      existing.count++;
      if (b.heightM > existing.maxHeightM) existing.maxHeightM = b.heightM;
    } else {
      clusters.set(key, {
        sumLat: b.lat,
        sumLon: b.lon,
        maxHeightM: b.heightM,
        count: 1,
      });
    }
  }

  const out: MinimapBuildingMarker[] = [...landmarks];
  for (const c of clusters.values()) {
    out.push({
      lat: c.sumLat / c.count,
      lon: c.sumLon / c.count,
      maxHeightM: c.maxHeightM,
      count: c.count,
      isLandmark: false,
    });
  }
  return out;
}

/**
 * Picks an optimal ArcGIS slippy zoom level for the current minimap radius so satellite tiles stay sharp without over-fetching.
 */
export function selectMinimapSatelliteZoom(rangeMeters: number): number {
  if (rangeMeters <= 6000) return 13;
  if (rangeMeters <= 15000) return 12;
  if (rangeMeters <= 32000) return 11;
  if (rangeMeters <= 65000) return 10;
  return 9;
}

/**
 * Finds the closest rendered airport runway marker within `hitRadiusPx` of a user pointer tap on the minimap.
 */
export function findTappedAirportOnMinimap(
  tapX: number,
  tapY: number,
  runways: MinimapRunwaySegment[],
  airports: AirportInfo[],
  hitRadiusPx: number = 22
): AirportInfo | null {
  let bestIcao: string | null = null;
  let bestDist = hitRadiusPx;
  for (let i = 0; i < runways.length; i++) {
    const r = runways[i];
    const d = Math.hypot(tapX - r.cx, tapY - r.cy);
    if (d <= bestDist) {
      bestDist = d;
      bestIcao = r.icao;
    }
  }
  if (!bestIcao) return null;
  return airports.find((a) => a.icao === bestIcao) ?? null;
}

/**
 * Returns projected AI flight plan route waypoints + nav destination summary for canvas & HUD overlays.
 */
export function projectMinimapFlightPlan(params: {
  plan: AiFlightPlan | null;
  centerLat: number;
  centerLon: number;
  headingDeg: number;
  orientation: MinimapOrientation;
  rangeMeters: number;
  widthPx: number;
  heightPx: number;
}): {
  points: Array<MinimapProjectedPoint & { name: string; index: number; isActive: boolean }>;
  destBearingDeg: number | null;
  destDistanceMeters: number | null;
} {
  const { plan, centerLat, centerLon, headingDeg, orientation, rangeMeters, widthPx, heightPx } =
    params;
  if (!plan || !Array.isArray(plan.waypoints) || plan.waypoints.length === 0) {
    return { points: [], destBearingDeg: null, destDistanceMeters: null };
  }

  const points = plan.waypoints.map((wp, idx) => {
    const p = projectGeoToMinimap({
      lat: wp.lat,
      lon: wp.lon,
      centerLat,
      centerLon,
      headingDeg,
      orientation,
      rangeMeters,
      widthPx,
      heightPx,
    });
    return {
      ...p,
      name: wp.name,
      index: idx,
      isActive: idx === plan.activeWaypointIndex,
    };
  });

  const navDest = computeNavBearingAndDistance(
    centerLat,
    centerLon,
    plan.destination.lat,
    plan.destination.lon
  );

  return {
    points,
    destBearingDeg: navDest.bearingDeg,
    destDistanceMeters: navDest.distanceMeters,
  };
}

export const MINIMAP_CONTOUR_LEVELS_M = [100, 300, 600, 1200] as const;

export function isContourBoundary(
  centerElev: number,
  rightElev: number,
  downElev: number,
  levels: readonly number[] = MINIMAP_CONTOUR_LEVELS_M
): boolean {
  for (let i = 0; i < levels.length; i++) {
    const lvl = levels[i];
    if (
      (centerElev < lvl && (rightElev >= lvl || downElev >= lvl)) ||
      (centerElev >= lvl && (rightElev < lvl || downElev < lvl))
    ) {
      return true;
    }
  }
  return false;
}

export function parseRunwayEnds(designator: string): { rwy1: string; rwy2: string } {
  const cleaned = (designator || '').replace(/RWY/gi, '').trim();
  const parts = cleaned.split('/').map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return { rwy1: parts[0], rwy2: parts[1] };
  }
  if (parts.length === 1) {
    const match = parts[0].match(/^(\d{1,2})([LRC]?)$/i);
    if (match) {
      const n = parseInt(match[1], 10);
      const opp = ((n + 17) % 36) + 1;
      const suffix = match[2].toUpperCase();
      const oppSuffix = suffix === 'L' ? 'R' : suffix === 'R' ? 'L' : suffix;
      return {
        rwy1: `${String(n).padStart(2, '0')}${suffix}`,
        rwy2: `${String(opp).padStart(2, '0')}${oppSuffix}`,
      };
    }
    return { rwy1: parts[0], rwy2: '' };
  }
  return { rwy1: '', rwy2: '' };
}

export function panMinimapGeoCenter(params: {
  centerLat: number;
  centerLon: number;
  dxPx: number;
  dyPx: number;
  headingDeg: number;
  orientation: MinimapOrientation;
  rangeMeters: number;
  widthPx: number;
  heightPx: number;
}): { lat: number; lon: number } {
  const { centerLat, centerLon, dxPx, dyPx, headingDeg, orientation, rangeMeters, widthPx, heightPx } = params;
  const halfMinPx = Math.max(16, Math.min(widthPx, heightPx) * 0.5);
  const metersPerPx = Math.max(500, rangeMeters) / halfMinPx;

  // Dragging canvas right (+dxPx) shifts map view center West (-screenEast)
  // Dragging canvas down (+dyPx) shifts map view center North (+screenNorth)
  const screenEastM = -dxPx * metersPerPx;
  const screenNorthM = dyPx * metersPerPx;

  let eastMeters = screenEastM;
  let northMeters = screenNorthM;

  if (orientation === 'heading-up') {
    const hdgRad = (headingDeg * Math.PI) / 180;
    const sinH = Math.sin(hdgRad);
    const cosH = Math.cos(hdgRad);
    eastMeters = screenEastM * cosH + screenNorthM * sinH;
    northMeters = -screenEastM * sinH + screenNorthM * cosH;
  }

  const cosLat = Math.max(0.2, Math.cos((centerLat * Math.PI) / 180));
  const lat = Math.max(-85, Math.min(85, centerLat + northMeters / 111320));
  let lon = centerLon + eastMeters / (111320 * cosLat);
  if (lon > 180) lon -= 360;
  if (lon < -180) lon += 360;

  return { lat, lon };
}

