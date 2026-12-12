import * as THREE from 'three';
import { AirportInfo } from '../types/geofs';

export type GoogleElevationZoneBand =
  | 'sea_level'
  | 'coastal_flat'
  | 'hill_slope'
  | 'highland'
  | 'alpine';

export interface ElevationSamplePatch {
  cacheKey: string;
  centerLat: number;
  centerLon: number;
  stepDegLat: number;
  stepDegLon: number;
  stepMeters: number;
  hCenter: number;
  hNorth: number;
  hSouth: number;
  hEast: number;
  hWest: number;
  dhNorth: number;
  dhEast: number;
  slopeCos: number;
  elevationBand: GoogleElevationZoneBand;
  timestamp: number;
}

export interface GoogleElevationResult {
  elevation: number;
}

export interface GoogleElevationService {
  getElevationForLocations(
    request: { locations: { lat: number; lng: number }[] },
    callback: (results: GoogleElevationResult[] | null, status: string) => void
  ): void;
}

export function computeAdaptiveSampleParams(
  altitudeMeters: number,
  speedMs: number = 0
): {
  stepMeters: number;
  refreshIntervalMs: number;
  minMoveM: number;
  lookAheadMeters: number;
} {
  const safeAlt = Math.max(0, altitudeMeters);
  const safeSpeed = Math.max(0, speedMs);
  const stepMeters =
    safeAlt < 60
      ? 18
      : safeAlt < 400
      ? 24 + (safeAlt / 400) * 14
      : Math.min(64, 38 + (safeAlt - 400) * 0.015);
  const refreshIntervalMs = safeAlt < 120 ? 160 : safeSpeed > 180 ? 240 : 340;
  const minMoveM = safeAlt < 120 ? 8 : Math.min(48, 14 + safeSpeed * 0.12);
  const lookAheadMeters =
    safeAlt > 12 && safeSpeed > 32 ? Math.min(520, (safeSpeed - 32) * 1.45) : 0;

  return {
    stepMeters: Math.round(stepMeters),
    refreshIntervalMs,
    minMoveM,
    lookAheadMeters,
  };
}

export function projectLookAheadLatLon(
  latDeg: number,
  lonDeg: number,
  headingDeg: number,
  leadMeters: number
): { lat: number; lon: number } {
  if (!Number.isFinite(leadMeters) || Math.abs(leadMeters) < 0.5) {
    return { lat: latDeg, lon: lonDeg };
  }
  const hdgRad = headingDeg * THREE.MathUtils.DEG2RAD;
  const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
  const dNorthM = Math.cos(hdgRad) * leadMeters;
  const dEastM = Math.sin(hdgRad) * leadMeters;
  return {
    lat: Math.max(-85, Math.min(85, latDeg + dNorthM / 111320)),
    lon: lonDeg + dEastM / (111320 * cosLat),
  };
}

export function classifyElevationZone(
  elevationMsl: number,
  slopeCos: number
): GoogleElevationZoneBand {
  if (elevationMsl <= 2.5) return 'sea_level';
  if (elevationMsl >= 1650) return 'alpine';
  if (elevationMsl >= 620) return 'highland';
  if (slopeCos < 0.96 || elevationMsl >= 120) return 'hill_slope';
  return 'coastal_flat';
}

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export interface ElevationVisualHint {
  elevationMsl: number;
  elevationBand: GoogleElevationZoneBand;
  slopeCos: number;
  slopeDeg: number;
  terrainContrastBoost: number;
  coastalMistFactor: number;
  alpineCrispFactor: number;
}

/**
 * Throttled asynchronous Google Maps ElevationService tracker with LRU spatial caching,
 * multi-patch IDW interpolation, and heading-velocity look-ahead prefetching so real-world
 * hills, ridges & coastlines in Google Maps 3D mode yield smooth terrain alignment & shading.
 */
export class GoogleElevationTerrainTracker {
  private service: GoogleElevationService | null = null;
  private patch: ElevationSamplePatch | null = null;
  private readonly patchCache = new Map<string, ElevationSamplePatch>();
  private readonly maxCacheSize = 96;
  private readonly cacheTtlMs = 120_000;
  private cacheHits = 0;
  private cacheMisses = 0;
  private inFlight = false;
  private disabledDueToError = false;
  private lastQueryTime = 0;
  private lastQueryLat = NaN;
  private lastQueryLon = NaN;
  private readonly airports: AirportInfo[];
  private baseReferenceMsl = 0;
  private airportGroundCache = new Map<string, number>();
  private pendingAirportIcaos = new Set<string>();

  constructor(
    airports: AirportInfo[],
    initialRefMsl: number = 0,
    serviceOverride?: GoogleElevationService
  ) {
    this.airports = airports;
    this.baseReferenceMsl = initialRefMsl;
    if (serviceOverride) {
      this.service = serviceOverride;
    }
  }

  public setBaseReferenceMsl(msl: number) {
    this.baseReferenceMsl = msl;
  }

  public getBaseReferenceMsl(): number {
    return this.baseReferenceMsl;
  }

  public getAirportGroundMsl(icao: string): number | null {
    return this.airportGroundCache.get(icao) ?? null;
  }

  public getCacheSize(): number {
    return this.patchCache.size;
  }

  public getCacheStats(): { size: number; maxSize: number; hits: number; misses: number } {
    return {
      size: this.patchCache.size,
      maxSize: this.maxCacheSize,
      hits: this.cacheHits,
      misses: this.cacheMisses,
    };
  }

  public clearCache(): void {
    this.patchCache.clear();
    this.patch = null;
    this.cacheHits = 0;
    this.cacheMisses = 0;
  }

  private resolveService(): GoogleElevationService | null {
    if (this.service) return this.service;
    if (typeof window === 'undefined') return null;
    const gMaps = (
      window as unknown as { google?: { maps?: { ElevationService?: new () => GoogleElevationService } } }
    ).google?.maps;
    if (!gMaps?.ElevationService) return null;
    this.service = new gMaps.ElevationService();
    return this.service;
  }

  private makePatchCacheKey(latDeg: number, lonDeg: number, stepMeters: number): string {
    const gridM = Math.max(40, stepMeters * 2);
    const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
    const cellLat = Math.round((latDeg * 111320) / gridM);
    const cellLon = Math.round((lonDeg * 111320 * cosLat) / gridM);
    const tier = stepMeters < 30 ? 0 : 1;
    return `${tier}:${cellLat}:${cellLon}`;
  }

  private putCachedPatch(patch: ElevationSamplePatch) {
    if (this.patchCache.has(patch.cacheKey)) {
      this.patchCache.delete(patch.cacheKey);
    } else if (this.patchCache.size >= this.maxCacheSize) {
      const oldestKey = this.patchCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.patchCache.delete(oldestKey);
      }
    }
    this.patchCache.set(patch.cacheKey, patch);
  }

  private findFreshCachedPatch(latDeg: number, lonDeg: number, maxDistM: number): ElevationSamplePatch | null {
    const tNow = nowMs();
    const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
    let best: ElevationSamplePatch | null = null;
    let bestDist = maxDistM;

    for (const [key, candidate] of this.patchCache.entries()) {
      if (tNow - candidate.timestamp > this.cacheTtlMs) {
        this.patchCache.delete(key);
        continue;
      }
      const d = Math.hypot(
        (latDeg - candidate.centerLat) * 111320,
        (lonDeg - candidate.centerLon) * 111320 * cosLat
      );
      if (d < bestDist) {
        bestDist = d;
        best = candidate;
      }
    }
    if (best) {
      // Refresh LRU recency
      this.patchCache.delete(best.cacheKey);
      this.patchCache.set(best.cacheKey, best);
    }
    return best;
  }

  private findNearbyFreshPatches(
    latDeg: number,
    lonDeg: number,
    maxDistM: number
  ): { patch: ElevationSamplePatch; dNorthM: number; dEastM: number; dist: number }[] {
    const tNow = nowMs();
    const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
    const matches: { patch: ElevationSamplePatch; dNorthM: number; dEastM: number; dist: number }[] = [];

    for (const [key, candidate] of this.patchCache.entries()) {
      if (tNow - candidate.timestamp > this.cacheTtlMs) {
        this.patchCache.delete(key);
        continue;
      }
      const dNorthM = (latDeg - candidate.centerLat) * 111320;
      const dEastM = (lonDeg - candidate.centerLon) * 111320 * cosLat;
      const dist = Math.hypot(dNorthM, dEastM);
      if (dist <= maxDistM) {
        matches.push({ patch: candidate, dNorthM, dEastM, dist });
      }
    }
    matches.sort((a, b) => a.dist - b.dist);
    return matches.slice(0, 4);
  }

  private getNearestAirportInZone(latDeg: number, lonDeg: number): AirportInfo | null {
    const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
    for (let i = 0; i < this.airports.length; i++) {
      const apt = this.airports[i];
      const dLat = Math.abs(latDeg - apt.lat);
      if (dLat > 0.025) continue;
      const dLon = Math.abs(lonDeg - apt.lon) * cosLat;
      if (dLon > 0.025) continue;
      const distM = Math.hypot(dLat, dLon) * 111320;
      if (distM < 2100) return apt;
    }
    return null;
  }

  private isInsideFlatRunwayZone(latDeg: number, lonDeg: number): boolean {
    return this.getNearestAirportInZone(latDeg, lonDeg) !== null;
  }

  public queryAirportGroundMsl(airport: AirportInfo) {
    if (
      this.disabledDueToError ||
      this.airportGroundCache.has(airport.icao) ||
      this.pendingAirportIcaos.has(airport.icao)
    ) {
      return;
    }
    const svc = this.resolveService();
    if (!svc) return;

    this.pendingAirportIcaos.add(airport.icao);
    try {
      svc.getElevationForLocations(
        { locations: [{ lat: airport.lat, lng: airport.lon }] },
        (results, status) => {
          try {
            this.pendingAirportIcaos.delete(airport.icao);
            if (status === 'OVER_QUERY_LIMIT' || status === 'REQUEST_DENIED') {
              this.disabledDueToError = true;
              return;
            }
            if (status === 'OK' && results && results.length > 0 && Number.isFinite(results[0].elevation)) {
              this.airportGroundCache.set(airport.icao, results[0].elevation);
            }
          } catch {
            this.pendingAirportIcaos.delete(airport.icao);
            this.disabledDueToError = true;
          }
        }
      );
    } catch {
      this.pendingAirportIcaos.delete(airport.icao);
    }
  }

  public maybeRefresh(
    latDeg: number,
    lonDeg: number,
    altitudeMeters: number,
    enabled: boolean,
    headingDeg: number = 0,
    speedMs: number = 0
  ) {
    if (!enabled || this.disabledDueToError || altitudeMeters > 2600) return;

    const nearApt = this.getNearestAirportInZone(latDeg, lonDeg);
    if (nearApt) {
      this.queryAirportGroundMsl(nearApt);
      const cachedMsl = this.airportGroundCache.get(nearApt.icao);
      if (cachedMsl !== undefined) {
        this.baseReferenceMsl = cachedMsl;
      }
      return;
    }

    const params = computeAdaptiveSampleParams(altitudeMeters, speedMs);
    const target = projectLookAheadLatLon(latDeg, lonDeg, headingDeg, params.lookAheadMeters);
    if (this.isInsideFlatRunwayZone(target.lat, target.lon)) {
      return;
    }

    // Reuse fresh LRU cached patch before hitting network
    const cachedPatch = this.findFreshCachedPatch(target.lat, target.lon, Math.max(45, params.stepMeters * 2.2));
    if (cachedPatch) {
      this.cacheHits++;
      this.patch = cachedPatch;
      return;
    }

    const now = nowMs();
    const cosLat = Math.max(0.2, Math.cos(target.lat * THREE.MathUtils.DEG2RAD));
    const movedM = Number.isNaN(this.lastQueryLat)
      ? Infinity
      : Math.hypot(
          (target.lat - this.lastQueryLat) * 111320,
          (target.lon - this.lastQueryLon) * 111320 * cosLat
        );

    const isTeleportJump = movedM > 15_000;
    if (!isTeleportJump && (this.inFlight || now - this.lastQueryTime < params.refreshIntervalMs)) return;
    if (movedM < params.minMoveM) return;
    this.cacheMisses++;

    const svc = this.resolveService();
    if (!svc) return;

    this.inFlight = true;
    this.lastQueryTime = now;
    this.lastQueryLat = target.lat;
    this.lastQueryLon = target.lon;

    const stepMeters = params.stepMeters;
    const dLat = stepMeters / 111320;
    const dLon = stepMeters / (111320 * cosLat);
    const cacheKey = this.makePatchCacheKey(target.lat, target.lon, stepMeters);

    const locations = [
      { lat: target.lat, lng: target.lon },
      { lat: target.lat + dLat, lng: target.lon },
      { lat: target.lat - dLat, lng: target.lon },
      { lat: target.lat, lng: target.lon + dLon },
      { lat: target.lat, lng: target.lon - dLon },
    ];

    try {
      svc.getElevationForLocations({ locations }, (results, status) => {
        try {
          if (status === 'OVER_QUERY_LIMIT' || status === 'REQUEST_DENIED') {
            this.disabledDueToError = true;
            return;
          }
          if (status !== 'OK' || !results || results.length < 5) return;

          const hC = results[0].elevation;
          const hN = results[1].elevation;
          const hS = results[2].elevation;
          const hE = results[3].elevation;
          const hW = results[4].elevation;
          if (
            !Number.isFinite(hC) ||
            !Number.isFinite(hN) ||
            !Number.isFinite(hS) ||
            !Number.isFinite(hE) ||
            !Number.isFinite(hW)
          ) {
            return;
          }

          const dhNorth = (hN - hS) / (2 * stepMeters);
          const dhEast = (hE - hW) / (2 * stepMeters);
          const slopeCos = Math.max(0.25, Math.min(1, 1 / Math.sqrt(1 + dhNorth * dhNorth + dhEast * dhEast)));
          const elevationBand = classifyElevationZone(hC, slopeCos);

          const nextPatch: ElevationSamplePatch = {
            cacheKey,
            centerLat: target.lat,
            centerLon: target.lon,
            stepDegLat: dLat,
            stepDegLon: dLon,
            stepMeters,
            hCenter: hC,
            hNorth: hN,
            hSouth: hS,
            hEast: hE,
            hWest: hW,
            dhNorth,
            dhEast,
            slopeCos,
            elevationBand,
            timestamp: nowMs(),
          };
          this.patch = nextPatch;
          this.putCachedPatch(nextPatch);
        } catch {
          this.disabledDueToError = true;
        } finally {
          this.inFlight = false;
        }
      });
    } catch {
      this.inFlight = false;
    }
  }

  public sampleAt(
    latDeg: number,
    lonDeg: number
  ): {
    elevationMeters: number;
    dhNorth: number;
    dhEast: number;
    slopeCos: number;
    elevationBand: GoogleElevationZoneBand;
  } | null {
    if (this.isInsideFlatRunwayZone(latDeg, lonDeg)) {
      return {
        elevationMeters: 0,
        dhNorth: 0,
        dhEast: 0,
        slopeCos: 1.0,
        elevationBand: 'coastal_flat',
      };
    }

    const nearby = this.findNearbyFreshPatches(latDeg, lonDeg, 1400);
    if (nearby.length > 0) {
      let weightSum = 0;
      let mslSum = 0;
      let dNorthSum = 0;
      let dEastSum = 0;

      for (let i = 0; i < nearby.length; i++) {
        const item = nearby[i];
        const w = 1 / Math.pow(item.dist + 45, 2);
        const scale = item.dist > 140 ? 140 / item.dist : 1.0;
        const mslSample =
          item.patch.hCenter +
          (item.dNorthM * item.patch.dhNorth + item.dEastM * item.patch.dhEast) * scale;
        const slopeDecay = item.dist > 180 ? Math.max(0, 1 - (item.dist - 180) / 800) : 1.0;
        mslSum += mslSample * w;
        dNorthSum += item.patch.dhNorth * slopeDecay * w;
        dEastSum += item.patch.dhEast * slopeDecay * w;
        weightSum += w;
      }

      const mslAtPos = mslSum / weightSum;
      const dhNorth = dNorthSum / weightSum;
      const dhEast = dEastSum / weightSum;
      const slopeCos = Math.max(0.25, Math.min(1, 1 / Math.sqrt(1 + dhNorth * dhNorth + dhEast * dhEast)));

      return {
        elevationMeters: mslAtPos - this.baseReferenceMsl,
        dhNorth,
        dhEast,
        slopeCos,
        elevationBand: classifyElevationZone(mslAtPos, slopeCos),
      };
    }

    const activePatch = this.patch;
    if (!activePatch) return null;

    const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
    const dNorthM = (latDeg - activePatch.centerLat) * 111320;
    const dEastM = (lonDeg - activePatch.centerLon) * 111320 * cosLat;
    const dist = Math.hypot(dNorthM, dEastM);
    if (dist > 1400) return null;

    const scale = dist > 140 ? 140 / dist : 1.0;
    const mslAtPos =
      activePatch.hCenter + (dNorthM * activePatch.dhNorth + dEastM * activePatch.dhEast) * scale;
    const slopeDecay = dist > 180 ? Math.max(0, 1 - (dist - 180) / 800) : 1.0;
    const dhNorth = activePatch.dhNorth * slopeDecay;
    const dhEast = activePatch.dhEast * slopeDecay;
    const slopeCos = Math.max(0.25, Math.min(1, 1 / Math.sqrt(1 + dhNorth * dhNorth + dhEast * dhEast)));

    return {
      elevationMeters: mslAtPos - this.baseReferenceMsl,
      dhNorth,
      dhEast,
      slopeCos,
      elevationBand: classifyElevationZone(mslAtPos, slopeCos),
    };
  }

  /**
   * Computes elevation- & slope-aware visual cues so GoogleMapsBackground can dynamically tune
   * mountain relief contrast, shoreline mist, and high-altitude clarity without API extra calls.
   */
  public getSurfaceVisualHint(latDeg: number, lonDeg: number): ElevationVisualHint {
    const sample = this.sampleAt(latDeg, lonDeg);
    if (!sample) {
      const msl = this.baseReferenceMsl;
      const band = classifyElevationZone(msl, 1.0);
      return {
        elevationMsl: msl,
        elevationBand: band,
        slopeCos: 1.0,
        slopeDeg: 0,
        terrainContrastBoost: 0,
        coastalMistFactor: band === 'sea_level' ? 0.45 : band === 'coastal_flat' ? 0.2 : 0,
        alpineCrispFactor: band === 'alpine' ? 0.6 : band === 'highland' ? 0.3 : 0,
      };
    }

    const msl = sample.elevationMeters + this.baseReferenceMsl;
    const slopeDeg = Math.acos(Math.max(0, Math.min(1, sample.slopeCos))) * THREE.MathUtils.RAD2DEG;
    const steepRatio = Math.max(0, Math.min(1, (1 - sample.slopeCos) / 0.22));
    const elevRatio = Math.max(0, Math.min(1, msl / 1600));
    const terrainContrastBoost = Number((steepRatio * 0.68 + elevRatio * 0.32).toFixed(3));
    const coastalMistFactor =
      sample.elevationBand === 'sea_level'
        ? 0.52
        : sample.elevationBand === 'coastal_flat'
        ? 0.24
        : 0.04;
    const alpineCrispFactor =
      sample.elevationBand === 'alpine'
        ? 0.75
        : sample.elevationBand === 'highland'
        ? 0.4
        : 0.0;

    return {
      elevationMsl: msl,
      elevationBand: sample.elevationBand,
      slopeCos: sample.slopeCos,
      slopeDeg: Number(slopeDeg.toFixed(1)),
      terrainContrastBoost,
      coastalMistFactor,
      alpineCrispFactor,
    };
  }
}
