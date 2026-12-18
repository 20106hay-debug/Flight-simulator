import { computeNavBearingAndDistance } from '../physics/flightModel';
import { resolveOfflineEndpoint } from './offlineFlightPlanner';

export interface ActiveDestinationTarget {
  name: string;
  lat: number;
  lon: number;
  icao?: string;
  queryText: string;
}

export interface DestinationGuidanceTelemetry {
  target: ActiveDestinationTarget;
  bearingDeg: number;
  relativeBearingDeg: number;
  distanceMeters: number;
  approaching: boolean;
  arrived: boolean;
  statusLabel: '已抵達' | '接近中' | '導航中';
  cardinalHint: string;
}

export interface QuickDestinationPreset {
  id: string;
  label: string;
  query: string;
}

export const QUICK_DESTINATION_PRESETS: readonly QuickDestinationPreset[] = [
  { id: 'vhhh', label: 'VHHH 香港', query: 'VHHH' },
  { id: 'victoria', label: '維多利亞港', query: '維多利亞港' },
  { id: 'tpe101', label: '台北 101', query: '台北101' },
  { id: 'rctp', label: 'RCTP 桃園', query: 'RCTP' },
  { id: 'rjtt', label: 'RJTT 東京', query: 'RJTT' },
];

export const DESTINATION_ARRIVAL_RADIUS_METERS = 450;
export const DESTINATION_APPROACHING_RADIUS_METERS = 2500;

/**
 * Resolves a user-entered destination query (coordinates like "25.03, 121.56",
 * ICAO code like "VHHH", or landmark name like "台北101") into a target coordinate.
 */
export function resolveDestinationInput(
  query: string,
  originCoords?: { lat: number; lon: number }
): ActiveDestinationTarget | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  // Support "lat, lon" or "lat lon" or "25.03N 121.56E"
  const hemiMatch = trimmed.match(
    /^(-?\d+(?:\.\d+)?)\s*([NSns])?\s*[,\s/]+\s*(-?\d+(?:\.\d+)?)\s*([EWew])?$/
  );
  if (hemiMatch) {
    let lat = Number(hemiMatch[1]);
    const ns = hemiMatch[2]?.toUpperCase();
    let lon = Number(hemiMatch[3]);
    const ew = hemiMatch[4]?.toUpperCase();
    if (ns === 'S') lat = -Math.abs(lat);
    if (ns === 'N') lat = Math.abs(lat);
    if (ew === 'W') lon = -Math.abs(lon);
    if (ew === 'E') lon = Math.abs(lon);
    if (
      Number.isFinite(lat) &&
      Number.isFinite(lon) &&
      lat >= -90 &&
      lat <= 90 &&
      lon >= -180 &&
      lon <= 180
    ) {
      const clampedLat = Math.max(-85, Math.min(85, lat));
      return {
        name: `座標 ${clampedLat.toFixed(3)}°, ${lon.toFixed(3)}°`,
        lat: clampedLat,
        lon,
        queryText: trimmed,
      };
    }
    return null;
  }

  const resolved = resolveOfflineEndpoint(trimmed, originCoords ?? { lat: 22.308, lon: 113.9185 });
  if (!resolved) return null;

  return {
    name: resolved.name,
    lat: resolved.lat,
    lon: resolved.lon,
    icao: resolved.icao,
    queryText: trimmed,
  };
}

/**
 * Computes signed relative bearing (-180..+180 deg) from current aircraft heading
 * so the HUD/UI directional arrow continuously rotates toward the destination.
 */
export function computeRelativeBearingDeg(targetBearingDeg: number, aircraftHeadingDeg: number): number {
  const diff = ((targetBearingDeg - aircraftHeadingDeg + 540) % 360) - 180;
  return diff === -180 ? 180 : diff;
}

export function formatRelativeTurnHint(relativeBearingDeg: number): string {
  const absDeg = Math.abs(relativeBearingDeg);
  if (absDeg <= 12) return '正前方';
  if (absDeg >= 165) return '正後方';
  const dir = relativeBearingDeg > 0 ? '右' : '左';
  return `${dir}偏 ${Math.round(absDeg)}°`;
}

export function formatDestinationDistance(distanceMeters: number): string {
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) return '0 m';
  if (distanceMeters >= 100000) return `${Math.round(distanceMeters / 1000)} km`;
  if (distanceMeters >= 1000) return `${(distanceMeters / 1000).toFixed(1)} km`;
  return `${Math.round(distanceMeters)} m`;
}

export function computeDestinationGuidance(
  aircraftLat: number,
  aircraftLon: number,
  aircraftHeadingDeg: number,
  target: ActiveDestinationTarget | null,
  arrivalRadiusMeters: number = DESTINATION_ARRIVAL_RADIUS_METERS,
  approachingRadiusMeters: number = DESTINATION_APPROACHING_RADIUS_METERS
): DestinationGuidanceTelemetry | null {
  if (!target) return null;
  const { bearingDeg, distanceMeters } = computeNavBearingAndDistance(
    aircraftLat,
    aircraftLon,
    target.lat,
    target.lon
  );
  const relativeBearingDeg = computeRelativeBearingDeg(bearingDeg, aircraftHeadingDeg);
  const arrived = distanceMeters <= arrivalRadiusMeters;
  const approaching = !arrived && distanceMeters <= approachingRadiusMeters;
  const statusLabel: DestinationGuidanceTelemetry['statusLabel'] = arrived
    ? '已抵達'
    : approaching
    ? '接近中'
    : '導航中';
  return {
    target,
    bearingDeg,
    relativeBearingDeg,
    distanceMeters,
    approaching,
    arrived,
    statusLabel,
    cardinalHint: formatRelativeTurnHint(relativeBearingDeg),
  };
}

export const RADAR_RANGE_STEPS_M = [5000, 15000, 40000, 120000] as const;

export function getNextRadarRangeMeters(currentRangeMeters: number): number {
  const idx = RADAR_RANGE_STEPS_M.indexOf(
    currentRangeMeters as (typeof RADAR_RANGE_STEPS_M)[number]
  );
  if (idx === -1) return RADAR_RANGE_STEPS_M[1];
  return RADAR_RANGE_STEPS_M[(idx + 1) % RADAR_RANGE_STEPS_M.length];
}

export function projectDestinationToRadarBlip(
  bearingDeg: number,
  distanceMeters: number,
  rangeMeters: number,
  radiusPx: number = 30
): { sx: number; sy: number; clamped: boolean } {
  const safeRange = Math.max(500, rangeMeters);
  const rad = (bearingDeg * Math.PI) / 180;
  const rawDistPx = (Math.max(0, distanceMeters) / safeRange) * radiusPx;
  const clamped = rawDistPx > radiusPx;
  const r = clamped ? radiusPx : rawDistPx;
  return {
    sx: Math.sin(rad) * r,
    sy: -Math.cos(rad) * r,
    clamped,
  };
}

