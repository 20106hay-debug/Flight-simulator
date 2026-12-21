import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import { computeNavBearingAndDistance } from '../physics/flightModel';
import { AirportInfo } from '../types/geofs';
import { EffectiveQualityLevel } from './performanceSystems';

export interface ApproachWaypoint {
  id: string;
  label: string;
  icao?: string;
  lat: number;
  lon: number;
  targetAltMeters: number;
  runwayHeadingDeg?: number;
  runwayDesignator?: string;
  region: 'HK/PRD' | 'TW' | 'APAC' | 'FIX';
  kind: 'airport' | 'iaf' | 'faf' | 'threshold' | 'corridor';
}

export interface ApproachGuidanceResult {
  airportIcao: string;
  runwayDesignator: string;
  runwayHeadingDeg: number;
  distanceMeters: number;
  bearingDeg: number;
  crossTrackMeters: number;
  localizerErrDeg: number;
  glideslopeTargetAltM: number;
  glideslopeDevM: number;
  glideslopeDevDeg: number;
  headingCorrDeg: number;
  altCorrMeters: number;
  etaSeconds: number;
  aligned: boolean;
  cueText: string;
}

export interface AirspaceQualityBudget {
  maxContacts: number;
  updateIntervalMs: number;
  showLabels: boolean;
  showTrail: boolean;
}

export interface AirspaceTrafficContact {
  id: string;
  callsign: string;
  lat: number;
  lon: number;
  headingDeg: number;
  altitudeMeters: number;
  speedMs: number;
  distanceMeters: number;
  bearingDeg: number;
  altDeltaMeters: number;
  altDeltaLabel: string;
  proximity: 'clear' | 'advisory' | 'alert';
  trail: Array<{ lat: number; lon: number }>;
}

/**
 * Wraps longitude cleanly into [-180, 180] degrees (handles international dateline crossing).
 */
export function wrapLonDeg(lon: number): number {
  if (!Number.isFinite(lon)) return 0;
  const wrapped = ((((lon + 180) % 360) + 360) % 360) - 180;
  return wrapped === -180 && lon > 0 ? 180 : wrapped;
}

/**
 * Shortest signed longitude delta (toLon - fromLon) in [-180, 180] degrees.
 */
export function shortestDeltaLonDeg(fromLon: number, toLon: number): number {
  const diff = ((((toLon - fromLon + 180) % 360) + 360) % 360) - 180;
  return diff === -180 ? 180 : diff;
}

/**
 * Clamps latitude into [-85, 85] and normalizes longitude across [-180, 180].
 */
export function normalizeGeoCoord(lat: number, lon: number): { lat: number; lon: number } {
  const safeLat = Number.isFinite(lat) ? Math.max(-85, Math.min(85, lat)) : 0;
  return { lat: safeLat, lon: wrapLonDeg(lon) };
}

/**
 * Spherical bearing/distance wrapper guaranteed safe across the antimeridian (±180°) and polar bounds.
 */
export function computeSafeBearingAndDistance(
  fromLat: number,
  fromLon: number,
  toLat: number,
  toLon: number
): { distanceMeters: number; bearingDeg: number } {
  const a = normalizeGeoCoord(fromLat, fromLon);
  const b = normalizeGeoCoord(toLat, toLon);
  return computeNavBearingAndDistance(a.lat, a.lon, b.lat, b.lon);
}

/**
 * Projects a WGS84 point forward by `distanceMeters` along `bearingDeg` (antimeridian-safe).
 */
export function projectGeoPoint(
  lat: number,
  lon: number,
  bearingDeg: number,
  distanceMeters: number
): { lat: number; lon: number } {
  const origin = normalizeGeoCoord(lat, lon);
  const R = 6371000;
  const angDist = Math.max(0, distanceMeters) / R;
  const brng = (bearingDeg * Math.PI) / 180;
  const phi1 = (origin.lat * Math.PI) / 180;
  const lam1 = (origin.lon * Math.PI) / 180;

  const sinPhi2 =
    Math.sin(phi1) * Math.cos(angDist) +
    Math.cos(phi1) * Math.sin(angDist) * Math.cos(brng);
  const phi2 = Math.asin(Math.max(-1, Math.min(1, sinPhi2)));
  const lam2 =
    lam1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(angDist) * Math.cos(phi1),
      Math.cos(angDist) - Math.sin(phi1) * Math.sin(phi2)
    );

  return normalizeGeoCoord((phi2 * 180) / Math.PI, (lam2 * 180) / Math.PI);
}

/**
 * Curated Hong Kong / Pearl River Delta & popular regional approach/navigation presets.
 */
export const APPROACH_WAYPOINT_PRESETS: readonly ApproachWaypoint[] = [
  {
    id: 'vhhh-07l',
    label: 'VHHH 香港 07L',
    icao: 'VHHH',
    lat: 22.308,
    lon: 113.9185,
    targetAltMeters: 9,
    runwayHeadingDeg: 70,
    runwayDesignator: '07L / 25R',
    region: 'HK/PRD',
    kind: 'airport',
  },
  {
    id: 'hk-victoria',
    label: '維港航路點',
    lat: 22.2932,
    lon: 114.1694,
    targetAltMeters: 450,
    region: 'HK/PRD',
    kind: 'corridor',
  },
  {
    id: 'vmmc-macau',
    label: 'VMMC 澳門',
    icao: 'VMMC',
    lat: 22.1496,
    lon: 113.5915,
    targetAltMeters: 6,
    runwayHeadingDeg: 162,
    runwayDesignator: '16 / 34',
    region: 'HK/PRD',
    kind: 'airport',
  },
  {
    id: 'zgsz-shenzhen',
    label: 'ZGSZ 深圳寶安',
    icao: 'ZGSZ',
    lat: 22.6393,
    lon: 113.8107,
    targetAltMeters: 4,
    runwayHeadingDeg: 152,
    runwayDesignator: '15 / 33',
    region: 'HK/PRD',
    kind: 'airport',
  },
  {
    id: 'zggg-guangzhou',
    label: 'ZGGG 廣州白雲',
    icao: 'ZGGG',
    lat: 23.3924,
    lon: 113.2988,
    targetAltMeters: 15,
    runwayHeadingDeg: 20,
    runwayDesignator: '02L / 20R',
    region: 'HK/PRD',
    kind: 'airport',
  },
  {
    id: 'rctp-05l',
    label: 'RCTP 桃園 05L',
    icao: 'RCTP',
    lat: 25.0797,
    lon: 121.2342,
    targetAltMeters: 33,
    runwayHeadingDeg: 53,
    runwayDesignator: '05L / 23R',
    region: 'TW',
    kind: 'airport',
  },
  {
    id: 'rcss-10',
    label: 'RCSS 松山 10',
    icao: 'RCSS',
    lat: 25.0697,
    lon: 121.5525,
    targetAltMeters: 6,
    runwayHeadingDeg: 100,
    runwayDesignator: '10 / 28',
    region: 'TW',
    kind: 'airport',
  },
  {
    id: 'rjtt-16l',
    label: 'RJTT 羽田 16L',
    icao: 'RJTT',
    lat: 35.5494,
    lon: 139.7798,
    targetAltMeters: 6,
    runwayHeadingDeg: 160,
    runwayDesignator: '16L / 34R',
    region: 'APAC',
    kind: 'airport',
  },
];

/**
 * Generates standard 3-leg approach sequence (IAF 10km -> FAF 4km -> Threshold) aligned to runway centerline.
 */
export function buildAirportApproachFixes(airport: AirportInfo): ApproachWaypoint[] {
  const reciprocal = (airport.runwayHeadingDeg + 180) % 360;
  const iafCoord = projectGeoPoint(airport.lat, airport.lon, reciprocal, 10000);
  const fafCoord = projectGeoPoint(airport.lat, airport.lon, reciprocal, 4000);
  const primaryRwy = (airport.runwayDesignator.split('/')[0] || 'RWY').trim();
  const baseElev = airport.elevationMeters || 0;
  const tan3Deg = Math.tan((3 * Math.PI) / 180);

  return [
    {
      id: `${airport.icao}-iaf`,
      label: `${airport.icao} IAF ${primaryRwy}`,
      icao: airport.icao,
      lat: iafCoord.lat,
      lon: iafCoord.lon,
      targetAltMeters: Math.round(baseElev + 10000 * tan3Deg),
      runwayHeadingDeg: airport.runwayHeadingDeg,
      runwayDesignator: airport.runwayDesignator,
      region: 'FIX',
      kind: 'iaf',
    },
    {
      id: `${airport.icao}-faf`,
      label: `${airport.icao} FAF ${primaryRwy}`,
      icao: airport.icao,
      lat: fafCoord.lat,
      lon: fafCoord.lon,
      targetAltMeters: Math.round(baseElev + 4000 * tan3Deg),
      runwayHeadingDeg: airport.runwayHeadingDeg,
      runwayDesignator: airport.runwayDesignator,
      region: 'FIX',
      kind: 'faf',
    },
    {
      id: `${airport.icao}-thr`,
      label: `${airport.icao} ${primaryRwy} 跑道`,
      icao: airport.icao,
      lat: airport.lat,
      lon: airport.lon,
      targetAltMeters: Math.round(baseElev),
      runwayHeadingDeg: airport.runwayHeadingDeg,
      runwayDesignator: airport.runwayDesignator,
      region: 'FIX',
      kind: 'threshold',
    },
  ];
}

export function formatEtaLabel(etaSeconds: number): string {
  if (!Number.isFinite(etaSeconds) || etaSeconds <= 0) return '--';
  const clamped = Math.min(35999, Math.round(etaSeconds));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    return `${h}h${String(m % 60).padStart(2, '0')}m`;
  }
  return `${m}m${String(s).padStart(2, '0')}s`;
}

/**
 * Computes runway localizer alignment, 3° glideslope deviation, ETA, and concise correction cue.
 */
export function computeApproachGuidance(params: {
  aircraftLat: number;
  aircraftLon: number;
  aircraftAltMeters: number;
  aircraftHeadingDeg: number;
  groundSpeedMs: number;
  airport: AirportInfo;
}): ApproachGuidanceResult {
  const {
    aircraftLat,
    aircraftLon,
    aircraftAltMeters,
    aircraftHeadingDeg,
    groundSpeedMs,
    airport,
  } = params;
  const { bearingDeg, distanceMeters } = computeSafeBearingAndDistance(
    aircraftLat,
    aircraftLon,
    airport.lat,
    airport.lon
  );
  const primaryRwy = (airport.runwayDesignator.split('/')[0] || airport.runwayDesignator).trim();
  const localizerErrDeg = ((bearingDeg - airport.runwayHeadingDeg + 540) % 360) - 180;
  const crossTrackMeters = Math.round(
    Math.sin((localizerErrDeg * Math.PI) / 180) * distanceMeters
  );
  const targetGsAltM =
    (airport.elevationMeters || 0) +
    Math.min(distanceMeters, 28000) * Math.tan((3 * Math.PI) / 180);
  const glideslopeDevM = Math.round(aircraftAltMeters - targetGsAltM);
  const glideslopeDevDeg =
    Number(
      (
        (Math.atan2(
          aircraftAltMeters - (airport.elevationMeters || 0),
          Math.max(120, distanceMeters)
        ) *
          180) /
          Math.PI -
        3.0
      ).toFixed(2)
    );
  const headingCorrDeg = Math.round(((bearingDeg - aircraftHeadingDeg + 540) % 360) - 180);
  const altCorrMeters = -glideslopeDevM;
  const effSpeedMs = Math.max(45, Number.isFinite(groundSpeedMs) ? groundSpeedMs : 120);
  const etaSeconds = Math.round(distanceMeters / effSpeedMs);
  const aligned =
    Math.abs(localizerErrDeg) <= 6 &&
    Math.abs(glideslopeDevDeg) <= 1.2 &&
    distanceMeters <= 32000;

  const hdgPart =
    Math.abs(headingCorrDeg) <= 4
      ? '航向對齊'
      : headingCorrDeg > 0
      ? `右修 ${headingCorrDeg}°`
      : `左修 ${Math.abs(headingCorrDeg)}°`;
  const altPart =
    Math.abs(altCorrMeters) <= 45
      ? '下滑道佳'
      : altCorrMeters > 0
      ? `爬升 ${altCorrMeters}m`
      : `下高 ${Math.abs(altCorrMeters)}m`;
  const cueText = aligned
    ? `對齊 ${primaryRwy} · ETA ${formatEtaLabel(etaSeconds)}`
    : `${hdgPart} · ${altPart} · ETA ${formatEtaLabel(etaSeconds)}`;

  return {
    airportIcao: airport.icao,
    runwayDesignator: primaryRwy,
    runwayHeadingDeg: airport.runwayHeadingDeg,
    distanceMeters,
    bearingDeg,
    crossTrackMeters,
    localizerErrDeg: Number(localizerErrDeg.toFixed(1)),
    glideslopeTargetAltM: Math.round(targetGsAltM),
    glideslopeDevM,
    glideslopeDevDeg,
    headingCorrDeg,
    altCorrMeters,
    etaSeconds,
    aligned,
    cueText,
  };
}

/**
 * Resolves rendering & update budgets strictly mapped to AUTO/LOW/MED/HIGH effective quality tiers.
 */
export function getAirspaceQualityBudget(level: EffectiveQualityLevel): AirspaceQualityBudget {
  switch (level) {
    case 'LOW':
      return { maxContacts: 4, updateIntervalMs: 900, showLabels: false, showTrail: false };
    case 'MED':
      return { maxContacts: 7, updateIntervalMs: 450, showLabels: true, showTrail: false };
    case 'HIGH':
    default:
      return { maxContacts: 10, updateIntervalMs: 250, showLabels: true, showTrail: true };
  }
}

interface AirspaceCorridorSeed {
  id: string;
  callsign: string;
  offsetNorthM: number;
  offsetEastM: number;
  headingDeg: number;
  speedMs: number;
  altOffsetM: number;
  cycleLenM: number;
}

const CORRIDOR_SEEDS: readonly AirspaceCorridorSeed[] = [
  { id: 'tx-1', callsign: 'CPA882', offsetNorthM: 6800, offsetEastM: 5200, headingDeg: 245, speedMs: 165, altOffsetM: 360, cycleLenM: 32000 },
  { id: 'tx-2', callsign: 'CAL008', offsetNorthM: -5400, offsetEastM: 8400, headingDeg: 35, speedMs: 182, altOffsetM: -240, cycleLenM: 36000 },
  { id: 'tx-3', callsign: 'EVA192', offsetNorthM: 11200, offsetEastM: -6400, headingDeg: 132, speedMs: 170, altOffsetM: 620, cycleLenM: 40000 },
  { id: 'tx-4', callsign: 'ANA844', offsetNorthM: -8900, offsetEastM: -7200, headingDeg: 62, speedMs: 190, altOffsetM: -520, cycleLenM: 42000 },
  { id: 'tx-5', callsign: 'HKE622', offsetNorthM: 3400, offsetEastM: -9500, headingDeg: 95, speedMs: 145, altOffsetM: 120, cycleLenM: 28000 },
  { id: 'tx-6', callsign: 'JAL029', offsetNorthM: 14500, offsetEastM: 2800, headingDeg: 198, speedMs: 205, altOffsetM: 940, cycleLenM: 48000 },
  { id: 'tx-7', callsign: 'SIA890', offsetNorthM: -12500, offsetEastM: 1900, headingDeg: 352, speedMs: 198, altOffsetM: -780, cycleLenM: 44000 },
  { id: 'tx-8', callsign: 'CSN301', offsetNorthM: 4200, offsetEastM: 14200, headingDeg: 274, speedMs: 158, altOffsetM: 410, cycleLenM: 38000 },
  { id: 'tx-9', callsign: 'CRK208', offsetNorthM: -3200, offsetEastM: -15800, headingDeg: 82, speedMs: 150, altOffsetM: -180, cycleLenM: 34000 },
  { id: 'tx-10', callsign: 'KAL604', offsetNorthM: 16200, offsetEastM: -11500, headingDeg: 145, speedMs: 210, altOffsetM: 1180, cycleLenM: 52000 },
  { id: 'tx-11', callsign: 'UAE384', offsetNorthM: -16800, offsetEastM: 12600, headingDeg: 318, speedMs: 215, altOffsetM: 1420, cycleLenM: 56000 },
  { id: 'tx-12', callsign: 'THA601', offsetNorthM: 9600, offsetEastM: 17400, headingDeg: 218, speedMs: 176, altOffsetM: -640, cycleLenM: 46000 },
];

/**
 * Generates pure deterministic regional commercial airspace traffic tracks (no drones/UAVs, no timers).
 * Contacts wrap smoothly around the current operational anchor and across the antimeridian (±180°).
 */
export function computeAirspaceTraffic(params: {
  aircraftLat: number;
  aircraftLon: number;
  aircraftAltMeters: number;
  timeSec: number;
  qualityLevel: EffectiveQualityLevel;
}): AirspaceTrafficContact[] {
  const budget = getAirspaceQualityBudget(params.qualityLevel);
  const baseCoord = normalizeGeoCoord(params.aircraftLat, params.aircraftLon);
  const t = Number.isFinite(params.timeSec) ? params.timeSec : 0;
  // Quantize anchor gently so contacts move continuously past ownship instead of sticking rigidly
  const anchorLat = Math.round(baseCoord.lat * 2) / 2;
  const anchorLon = wrapLonDeg(Math.round(baseCoord.lon * 2) / 2);
  const baseAlt = Math.max(900, Math.min(11500, Math.round(params.aircraftAltMeters / 300) * 300 + 600));

  const out: AirspaceTrafficContact[] = [];
  const count = Math.min(budget.maxContacts, CORRIDOR_SEEDS.length);

  for (let i = 0; i < count; i++) {
    const seed = CORRIDOR_SEEDS[i];
    const travel = ((t * seed.speedMs) % seed.cycleLenM) - seed.cycleLenM * 0.5;
    const hdgRad = (seed.headingDeg * Math.PI) / 180;
    const northM = seed.offsetNorthM + Math.cos(hdgRad) * travel;
    const eastM = seed.offsetEastM + Math.sin(hdgRad) * travel;
    const cosLat = Math.max(0.2, Math.cos((anchorLat * Math.PI) / 180));
    const cLat = Math.max(-85, Math.min(85, anchorLat + northM / 111320));
    const cLon = wrapLonDeg(anchorLon + eastM / (111320 * cosLat));
    const altM = Math.max(450, baseAlt + seed.altOffsetM);

    const { bearingDeg, distanceMeters } = computeSafeBearingAndDistance(
      baseCoord.lat,
      baseCoord.lon,
      cLat,
      cLon
    );
    const altDeltaMeters = Math.round(altM - params.aircraftAltMeters);
    const altDeltaHundFt = Math.round((altDeltaMeters * 3.28084) / 100);
    const altDeltaLabel =
      altDeltaHundFt === 0
        ? '00'
        : altDeltaHundFt > 0
        ? `+${String(Math.min(99, altDeltaHundFt)).padStart(2, '0')}`
        : `-${String(Math.min(99, Math.abs(altDeltaHundFt))).padStart(2, '0')}`;

    const proximity: AirspaceTrafficContact['proximity'] =
      distanceMeters <= 3200 && Math.abs(altDeltaMeters) <= 450
        ? 'alert'
        : distanceMeters <= 7500 && Math.abs(altDeltaMeters) <= 900
        ? 'advisory'
        : 'clear';

    const trail: Array<{ lat: number; lon: number }> = [];
    if (budget.showTrail) {
      const recip = (seed.headingDeg + 180) % 360;
      trail.push(projectGeoPoint(cLat, cLon, recip, seed.speedMs * 18));
      trail.push(projectGeoPoint(cLat, cLon, recip, seed.speedMs * 36));
    }

    out.push({
      id: seed.id,
      callsign: seed.callsign,
      lat: cLat,
      lon: cLon,
      headingDeg: seed.headingDeg,
      altitudeMeters: altM,
      speedMs: seed.speedMs,
      distanceMeters,
      bearingDeg,
      altDeltaMeters,
      altDeltaLabel,
      proximity,
      trail,
    });
  }

  return out;
}

/**
 * Helper to look up matching AirportInfo for an ICAO target (returns null for landmarks/coords).
 */
export function findAirportByIcao(icao?: string): AirportInfo | null {
  if (!icao) return null;
  const upper = icao.trim().toUpperCase();
  return GLOBAL_AIRPORTS.find((a) => a.icao === upper) ?? null;
}
