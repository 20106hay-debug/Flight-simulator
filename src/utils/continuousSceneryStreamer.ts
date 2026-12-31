import { GLOBAL_AIRPORTS } from '../data/globalAirports.ts';
import { getCuratedOpen3dHkBuildings, isNearHongKongRegion } from '../data/open3dHkBuildings.ts';
import type { OpenBuildingSourceId } from '../data/openSourceMapCatalog.ts';
import { sampleProceduralTerrainBiome } from '../models/terrainElevation.ts';
import type { AirportInfo, DynamicBuildingSpec } from '../types/geofs.ts';

export const SCENERY_TRIGGER_DISTANCE_M = 2000;
export const SCENERY_SECTOR_DEG = 0.02;
export const MAX_STREAMED_SECTORS = 28;
export const SECTOR_EVICT_DISTANCE_M = 85000;

export interface RegionalOptimizationPreset {
  terrainContrast: number;
  foliageVibrancy: number;
  oceanClarity: number;
  summary: string;
}

export interface StreamedScenerySector {
  sectorKey: string;
  latIdx: number;
  lonIdx: number;
  centerLat: number;
  centerLon: number;
  buildings: DynamicBuildingSpec[];
  lastAccessTick: number;
}

export interface ContinuousSceneryStatus {
  enabled: boolean;
  cachedSectors: number;
  streamedBuildings: number;
  queuedSectors: number;
  distanceSinceTriggerM: number;
  nextTriggerInM: number;
  triggerThresholdM: number;
  lastSectorKey: string | null;
  lastSummary: string;
  totalAutoUpdates: number;
}

export interface SceneryStreamStepResult {
  triggered: boolean;
  optimization?: RegionalOptimizationPreset;
  upsertedSector?: {
    sectorKey: string;
    buildings: DynamicBuildingSpec[];
  };
  evictedSectorKeys: string[];
  needsOpen3dHkSync: boolean;
  needsLiveOsmSync: boolean;
  targetSectorKey: string;
  status: ContinuousSceneryStatus;
}

function streamHash(seed: number, salt: number): number {
  const n = Math.sin(seed * 127.1 + salt * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * Computes fast planar distance in meters between two WGS84 coordinates.
 */
export function approxGeoDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const midLatRad = ((lat1 + lat2) * 0.5 * Math.PI) / 180;
  const cosLat = Math.max(0.2, Math.cos(midLatRad));
  const dLatM = (lat2 - lat1) * 111320;
  let dLonDeg = lon2 - lon1;
  if (dLonDeg > 180) dLonDeg -= 360;
  if (dLonDeg < -180) dLonDeg += 360;
  const dLonM = dLonDeg * 111320 * cosLat;
  return Math.hypot(dLatM, dLonM);
}

/**
 * Quantizes (lat, lon) into a ~2.2 km spatial sector index and unique string key.
 */
export function quantizeScenerySector(latDeg: number, lonDeg: number): {
  latIdx: number;
  lonIdx: number;
  sectorKey: string;
  centerLat: number;
  centerLon: number;
} {
  const safeLat = Math.max(-84.5, Math.min(84.5, Number.isFinite(latDeg) ? latDeg : 25.08));
  const wrappedLon = ((((Number.isFinite(lonDeg) ? lonDeg : 121.23) + 180) % 360) + 360) % 360 - 180;
  const latIdx = Math.round(safeLat / SCENERY_SECTOR_DEG);
  const lonIdx = Math.round(wrappedLon / SCENERY_SECTOR_DEG);
  const centerLat = Number((latIdx * SCENERY_SECTOR_DEG).toFixed(4));
  const centerLon = Number((lonIdx * SCENERY_SECTOR_DEG).toFixed(4));
  return {
    latIdx,
    lonIdx,
    sectorKey: `${latIdx}:${lonIdx}`,
    centerLat,
    centerLon,
  };
}

/**
 * Strictly keeps generated 3D buildings outside airport runways, taxiways, and final approach paths.
 */
export function isClearedOfAirportCorridors(
  latDeg: number,
  lonDeg: number,
  airports: AirportInfo[] = GLOBAL_AIRPORTS
): boolean {
  const cosLat = Math.max(0.2, Math.cos((latDeg * Math.PI) / 180));
  for (let i = 0; i < airports.length; i++) {
    const apt = airports[i];
    const dNorth = (latDeg - apt.lat) * 111320;
    if (Math.abs(dNorth) > 4200) continue;
    let dLon = lonDeg - apt.lon;
    if (dLon > 180) dLon -= 360;
    if (dLon < -180) dLon += 360;
    const dEast = dLon * 111320 * cosLat;
    if (Math.abs(dEast) > 4200) continue;

    // Keep an inner circular safety buffer around airport facilities
    if (Math.hypot(dNorth, dEast) < 2350) {
      return false;
    }

    // Also guard the runway heading + extended final approach corridor
    const hdgRad = (apt.runwayHeadingDeg * Math.PI) / 180;
    const along = dNorth * Math.cos(hdgRad) + dEast * Math.sin(hdgRad);
    const across = -dNorth * Math.sin(hdgRad) + dEast * Math.cos(hdgRad);
    const halfGuardLen = Math.max(2400, apt.runwayLengthMeters * 0.5 + 1800);
    if (Math.abs(along) <= halfGuardLen && Math.abs(across) <= 1050) {
      return false;
    }
  }
  return true;
}

/**
 * Computes regional satellite contrast, foliage vibrancy, and ocean clarity parameters
 * from the aircraft's current biome, elevation, and optional user theme prompt.
 */
export function computeRegionalMapAtmosphere(
  latDeg: number,
  lonDeg: number,
  airports: AirportInfo[] = GLOBAL_AIRPORTS,
  themePrompt: string = ''
): RegionalOptimizationPreset {
  const biome = sampleProceduralTerrainBiome(latDeg, lonDeg, airports);
  const promptLower = themePrompt.trim().toLowerCase();

  let terrainContrast = 1.08;
  let foliageVibrancy = 1.10;
  let oceanClarity = 1.09;
  let summary = '區域衛星地貌對比與 3D 建築串流強化';

  if (biome.elev <= 1.2 || biome.landFactor < 0.45) {
    // Coastal / maritime airspace: crisp water specular & shoreline contrast
    terrainContrast = 1.11;
    foliageVibrancy = 1.08;
    oceanClarity = 1.18;
    summary = '海岸與洋面清晰度增強＋沿岸 3D 天際線串流';
  } else if (biome.elev > 320) {
    // Mountain / highland ridges
    terrainContrast = 1.15;
    foliageVibrancy = 1.14;
    oceanClarity = 1.08;
    summary = '高地山脈地形立體陰影與林相色階強化';
  } else if (isNearHongKongRegion(latDeg, lonDeg)) {
    terrainContrast = 1.12;
    foliageVibrancy = 1.12;
    oceanClarity = 1.16;
    summary = 'Open3DHK 維多利亞港與都市建築群動態強化';
  } else {
    // Lowland / urban corridor
    terrainContrast = 1.10;
    foliageVibrancy = 1.15;
    oceanClarity = 1.11;
    summary = '都會與平原衛星空照色彩飽和度與 3D 建築串流';
  }

  if (promptLower.includes('寫實') || promptLower.includes('攝影') || promptLower.includes('satellite')) {
    terrainContrast = Math.min(1.22, terrainContrast + 0.05);
    oceanClarity = Math.min(1.22, oceanClarity + 0.04);
  } else if (promptLower.includes('自然') || promptLower.includes('森林') || promptLower.includes('山')) {
    foliageVibrancy = Math.min(1.24, foliageVibrancy + 0.07);
    terrainContrast = Math.min(1.20, terrainContrast + 0.03);
  } else if (promptLower.includes('夜') || promptLower.includes('摩天') || promptLower.includes('urban')) {
    terrainContrast = Math.min(1.20, terrainContrast + 0.04);
  }

  return {
    terrainContrast: Number(terrainContrast.toFixed(3)),
    foliageVibrancy: Number(foliageVibrancy.toFixed(3)),
    oceanClarity: Number(oceanClarity.toFixed(3)),
    summary,
  };
}

/**
 * Generates deterministic, land-only, runway-safe 3D buildings for a quantized ~2.2 km sector.
 * Returns empty array over deep ocean or steep high-altitude peaks so buildings never float on water.
 */
export function generateSectorBuildings(
  latIdx: number,
  lonIdx: number,
  airports: AirportInfo[] = GLOBAL_AIRPORTS,
  themePrompt: string = ''
): DynamicBuildingSpec[] {
  const centerLat = Math.max(-84.5, Math.min(84.5, latIdx * SCENERY_SECTOR_DEG));
  const centerLon = (((lonIdx * SCENERY_SECTOR_DEG) + 180) % 360 + 360) % 360 - 180;
  const sectorKey = `${latIdx}:${lonIdx}`;

  // Determine urban proximity to calibrate skyline height & density
  let minHubDistM = Infinity;
  for (let i = 0; i < airports.length; i++) {
    const d = approxGeoDistanceMeters(centerLat, centerLon, airports[i].lat, airports[i].lon);
    if (d < minHubDistM) minHubDistM = d;
  }

  const promptLower = themePrompt.trim().toLowerCase();
  const skyBoost =
    promptLower.includes('摩天') || promptLower.includes('大樓') || promptLower.includes('skyline')
      ? 1.35
      : 1.0;

  const isMetro = minHubDistM < 36000;
  const isSuburban = minHubDistM < 95000;
  const candidateCount = isMetro ? 18 : isSuburban ? 13 : 9;

  const palette = [
    '#cbd6e2',
    '#d6dee6',
    '#bac8d6',
    '#d9d3c9',
    '#c4d2e0',
    '#dce3ea',
  ];

  const out: DynamicBuildingSpec[] = [];
  const seedBase = latIdx * 73856093 ^ lonIdx * 19349663;

  for (let i = 0; i < candidateCount; i++) {
    const s1 = streamHash(seedBase + i * 31, 1.7);
    const s2 = streamHash(seedBase + i * 31, 4.3);
    const s3 = streamHash(seedBase + i * 31, 7.9);
    const s4 = streamHash(seedBase + i * 31, 11.3);

    const lat = centerLat + (s1 - 0.5) * SCENERY_SECTOR_DEG * 0.92;
    const lon = centerLon + (s2 - 0.5) * SCENERY_SECTOR_DEG * 0.92;

    if (!isClearedOfAirportCorridors(lat, lon, airports)) continue;

    // Exclude open ocean, sea-level water (<= 0), rivers, and steep mountain peaks
    const biome = sampleProceduralTerrainBiome(lat, lon, airports);
    if (!Number.isFinite(biome.elev) || biome.elev <= 0 || biome.elev <= 1.2 || biome.landFactor < 0.46) continue;
    if (biome.elev > 1650) continue;

    // Avoid Hong Kong Victoria Harbour deep shipping channel
    if (
      lat >= 22.283 &&
      lat <= 22.299 &&
      lon >= 114.105 &&
      lon <= 114.235
    ) {
      continue;
    }

    const urbanScale = isMetro ? 1.0 : isSuburban ? 0.72 : 0.46;
    const baseHeight = (26 + Math.pow(s3, 1.55) * 145) * urbanScale * skyBoost;
    const heightM = Math.round(Math.max(18, Math.min(340, baseHeight)));
    const widthM = Math.round(24 + s4 * 34);
    const depthM = Math.round(24 + streamHash(seedBase + i * 19, 15.1) * 34);
    const style: DynamicBuildingSpec['style'] =
      heightM >= 195 ? 'supertall' : heightM >= 82 ? 'tower' : 'podium';

    out.push({
      id: `stream-${sectorKey}-${i}`,
      name: `區域 3D 建築 #${Math.abs(latIdx)}-${Math.abs(lonIdx)}-${i + 1}`,
      lat: Number(lat.toFixed(5)),
      lon: Number(lon.toFixed(5)),
      widthM,
      depthM,
      heightM,
      yawDeg: Math.round(s4 * 180),
      style,
      colorHex: palette[Math.floor(s1 * palette.length) % palette.length],
      source: 'procedural_3d',
    });
  }

  return out;
}

/**
 * Stateful, non-blocking continuous 3D scenery & map contrast streamer.
 * Automatically triggers when the aircraft travels >= triggerThresholdM (default 2.0 km)
 * or crosses into a new spatial sector, queues at most 1 sector generation per step,
 * and evicts stale far-away sectors to keep FPS & memory flat across long flights.
 */
export class ContinuousSceneryStreamer {
  private enabled: boolean;
  private readonly triggerThresholdM: number;
  private readonly maxSectors: number;
  private readonly evictDistanceM: number;
  private readonly airports: AirportInfo[];

  private hasInitialized = false;
  private lastTriggerLat = 0;
  private lastTriggerLon = 0;
  private accessCounter = 0;
  private totalAutoUpdates = 0;
  private lastSectorKey: string | null = null;
  private lastSummary = '常駐自動優化待機中';
  private hkSyncedThisVisit = false;
  private buildingSourceMode: OpenBuildingSourceId = 'auto_priority';
  private readonly liveOsmSyncedSectors = new Set<string>();

  private readonly activeSectors = new Map<string, StreamedScenerySector>();
  private readonly pendingQueue: Array<{ latIdx: number; lonIdx: number; sectorKey: string; themePrompt: string }> = [];
  private readonly pendingSet = new Set<string>();

  constructor(options?: {
    enabled?: boolean;
    triggerThresholdM?: number;
    maxSectors?: number;
    evictDistanceM?: number;
    airports?: AirportInfo[];
  }) {
    this.enabled = options?.enabled ?? true;
    this.triggerThresholdM = options?.triggerThresholdM ?? SCENERY_TRIGGER_DISTANCE_M;
    this.maxSectors = options?.maxSectors ?? MAX_STREAMED_SECTORS;
    this.evictDistanceM = options?.evictDistanceM ?? SECTOR_EVICT_DISTANCE_M;
    this.airports = options?.airports ?? GLOBAL_AIRPORTS;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): void {
    this.enabled = next;
    if (!next) {
      this.pendingQueue.length = 0;
      this.pendingSet.clear();
    }
  }

  public setBuildingSourceMode(mode: OpenBuildingSourceId): void {
    this.buildingSourceMode = mode;
    if (mode === 'off') {
      this.pendingQueue.length = 0;
      this.pendingSet.clear();
    }
  }

  public getBuildingSourceMode(): OpenBuildingSourceId {
    return this.buildingSourceMode;
  }

  public replaceSectorWithLiveBuildings(
    sectorKey: string,
    centerLat: number,
    centerLon: number,
    buildings: DynamicBuildingSpec[]
  ): void {
    const existing = this.activeSectors.get(sectorKey);
    const parts = sectorKey.split(':');
    const latIdx = existing?.latIdx ?? (Number(parts[0]) || 0);
    const lonIdx = existing?.lonIdx ?? (Number(parts[1]) || 0);
    this.activeSectors.set(sectorKey, {
      sectorKey,
      latIdx,
      lonIdx,
      centerLat: existing?.centerLat ?? centerLat,
      centerLon: existing?.centerLon ?? centerLon,
      buildings,
      lastAccessTick: ++this.accessCounter,
    });
  }

  public reset(): void {
    this.hasInitialized = false;
    this.activeSectors.clear();
    this.pendingQueue.length = 0;
    this.pendingSet.clear();
    this.liveOsmSyncedSectors.clear();
    this.accessCounter = 0;
    this.totalAutoUpdates = 0;
    this.lastSectorKey = null;
    this.hkSyncedThisVisit = false;
  }

  private enqueueSector(latIdx: number, lonIdx: number, themePrompt: string) {
    const sectorKey = `${latIdx}:${lonIdx}`;
    if (this.activeSectors.has(sectorKey)) {
      const existing = this.activeSectors.get(sectorKey)!;
      existing.lastAccessTick = ++this.accessCounter;
      return;
    }
    if (this.pendingSet.has(sectorKey)) return;
    this.pendingSet.add(sectorKey);
    this.pendingQueue.push({ latIdx, lonIdx, sectorKey, themePrompt });
  }

  private evictFarAndOverflowSectors(curLat: number, curLon: number): string[] {
    const evicted: string[] = [];

    for (const [key, sec] of this.activeSectors.entries()) {
      const distM = approxGeoDistanceMeters(curLat, curLon, sec.centerLat, sec.centerLon);
      if (distM > this.evictDistanceM) {
        this.activeSectors.delete(key);
        evicted.push(key);
      }
    }

    if (this.activeSectors.size > this.maxSectors) {
      const sorted = Array.from(this.activeSectors.values()).sort((a, b) => {
        const da = approxGeoDistanceMeters(curLat, curLon, a.centerLat, a.centerLon);
        const db = approxGeoDistanceMeters(curLat, curLon, b.centerLat, b.centerLon);
        // Prefer evicting farthest sectors first, breaking ties by oldest LRU
        if (Math.abs(db - da) > 2500) return db - da;
        return a.lastAccessTick - b.lastAccessTick;
      });
      const overflow = this.activeSectors.size - this.maxSectors;
      for (let i = 0; i < overflow; i++) {
        const drop = sorted[i];
        if (drop) {
          this.activeSectors.delete(drop.sectorKey);
          evicted.push(drop.sectorKey);
        }
      }
    }

    return evicted;
  }

  public getStreamedBuildingsCount(): number {
    let total = 0;
    for (const sec of this.activeSectors.values()) {
      total += sec.buildings.length;
    }
    return total;
  }

  public getAllStreamedBuildings(): DynamicBuildingSpec[] {
    const out: DynamicBuildingSpec[] = [];
    for (const sec of this.activeSectors.values()) {
      for (let i = 0; i < sec.buildings.length; i++) {
        out.push(sec.buildings[i]);
      }
    }
    return out;
  }

  public getStatus(curLat: number, curLon: number): ContinuousSceneryStatus {
    const dist = this.hasInitialized
      ? approxGeoDistanceMeters(this.lastTriggerLat, this.lastTriggerLon, curLat, curLon)
      : 0;
    return {
      enabled: this.enabled,
      cachedSectors: this.activeSectors.size,
      streamedBuildings: this.getStreamedBuildingsCount(),
      queuedSectors: this.pendingQueue.length,
      distanceSinceTriggerM: Math.round(dist),
      nextTriggerInM: Math.max(0, Math.round(this.triggerThresholdM - dist)),
      triggerThresholdM: this.triggerThresholdM,
      lastSectorKey: this.lastSectorKey,
      lastSummary: this.lastSummary,
      totalAutoUpdates: this.totalAutoUpdates,
    };
  }

  public clearStreamedSectors(): string[] {
    const keys = Array.from(this.activeSectors.keys());
    this.activeSectors.clear();
    this.pendingQueue.length = 0;
    this.pendingSet.clear();
    this.liveOsmSyncedSectors.clear();
    return keys;
  }

  /**
   * Advances the background streamer by a non-blocking slice.
   * Builds at most 1 queued sector per invocation (2 at supersonic > 320 m/s) and skips urban building generation above 14 km AGL.
   */
  public step(params: {
    lat: number;
    lon: number;
    headingDeg?: number;
    speedMs?: number;
    altitudeMeters?: number;
    forceImmediate?: boolean;
    themePrompt?: string;
    buildingSourceMode?: OpenBuildingSourceId;
  }): SceneryStreamStepResult {
    const lat = Math.max(-84.5, Math.min(84.5, Number.isFinite(params.lat) ? params.lat : 25.08));
    const lon = ((((Number.isFinite(params.lon) ? params.lon : 121.23) + 180) % 360) + 360) % 360 - 180;
    const headingDeg = params.headingDeg ?? 0;
    const speedMs = Math.max(0, params.speedMs ?? 0);
    const altitudeMeters = Math.max(0, params.altitudeMeters ?? 0);
    const themePrompt = params.themePrompt ?? '';
    const force = Boolean(params.forceImmediate);

    if (params.buildingSourceMode) {
      this.buildingSourceMode = params.buildingSourceMode;
    }
    const curSector = quantizeScenerySector(lat, lon);

    if (!this.enabled && !force) {
      return {
        triggered: false,
        evictedSectorKeys: [],
        needsOpen3dHkSync: false,
        needsLiveOsmSync: false,
        targetSectorKey: curSector.sectorKey,
        status: this.getStatus(lat, lon),
      };
    }

    const buildingsOff = this.buildingSourceMode === 'off';
    const curatedOnly = this.buildingSourceMode === 'curated_city_3d';
    const highAltitudeSkipBuildings = (!force && altitudeMeters > 14000) || buildingsOff || curatedOnly;

    // Prune stale queued tasks left far behind high-speed turns or teleports
    if (this.pendingQueue.length > 0) {
      for (let i = this.pendingQueue.length - 1; i >= 0; i--) {
        const task = this.pendingQueue[i];
        const qCenter = quantizeScenerySector(
          task.latIdx * SCENERY_SECTOR_DEG,
          task.lonIdx * SCENERY_SECTOR_DEG
        );
        const qDist = approxGeoDistanceMeters(lat, lon, qCenter.centerLat, qCenter.centerLon);
        if (qDist > this.evictDistanceM * 0.72) {
          this.pendingQueue.splice(i, 1);
          this.pendingSet.delete(task.sectorKey);
        }
      }
    }

    const movedMeters = this.hasInitialized
      ? approxGeoDistanceMeters(this.lastTriggerLat, this.lastTriggerLon, lat, lon)
      : Infinity;
    const sectorChanged = this.lastSectorKey !== curSector.sectorKey;
    const shouldTrigger =
      force ||
      !this.hasInitialized ||
      movedMeters >= this.triggerThresholdM ||
      (sectorChanged && movedMeters >= this.triggerThresholdM * 0.72);

    let optimization: RegionalOptimizationPreset | undefined;
    let needsOpen3dHkSync = false;
    let needsLiveOsmSync = false;

    if (shouldTrigger) {
      this.hasInitialized = true;
      this.lastTriggerLat = lat;
      this.lastTriggerLon = lon;
      this.lastSectorKey = curSector.sectorKey;
      this.totalAutoUpdates++;

      optimization = computeRegionalMapAtmosphere(lat, lon, this.airports, themePrompt);
      this.lastSummary = optimization.summary;

      if (!highAltitudeSkipBuildings && isNearHongKongRegion(lat, lon)) {
        if (!this.hkSyncedThisVisit) {
          this.hkSyncedThisVisit = true;
          needsOpen3dHkSync = true;
        }
      } else {
        this.hkSyncedThisVisit = false;
      }

      const wantsLiveOsm =
        this.buildingSourceMode === 'auto_priority' ||
        this.buildingSourceMode === 'open3dhk_osm' ||
        this.buildingSourceMode === 'osm_overpass_3d';

      if (
        !highAltitudeSkipBuildings &&
        wantsLiveOsm &&
        !this.liveOsmSyncedSectors.has(curSector.sectorKey)
      ) {
        this.liveOsmSyncedSectors.add(curSector.sectorKey);
        if (this.liveOsmSyncedSectors.size > 64) {
          const oldest = this.liveOsmSyncedSectors.values().next().value;
          if (oldest) this.liveOsmSyncedSectors.delete(oldest);
        }
        needsLiveOsmSync = true;
      }

      if (!highAltitudeSkipBuildings) {
        this.enqueueSector(curSector.latIdx, curSector.lonIdx, themePrompt);

        // Speed-adaptive forward prefetch so buildings appear smoothly ahead of fast aircraft
        if (speedMs >= 55) {
          const hdgRad = (headingDeg * Math.PI) / 180;
          const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
          const leadMeters = Math.max(2400, Math.min(12000, speedMs * 4.5));
          const leadLat = lat + (Math.cos(hdgRad) * leadMeters) / 111320;
          const leadLon = lon + (Math.sin(hdgRad) * leadMeters) / (111320 * cosLat);
          const leadSector = quantizeScenerySector(leadLat, leadLon);
          if (leadSector.sectorKey !== curSector.sectorKey) {
            this.enqueueSector(leadSector.latIdx, leadSector.lonIdx, themePrompt);
          }

          if (speedMs > 320) {
            const midMeters = leadMeters * 0.55;
            const midLat = lat + (Math.cos(hdgRad) * midMeters) / 111320;
            const midLon = lon + (Math.sin(hdgRad) * midMeters) / (111320 * cosLat);
            const midSector = quantizeScenerySector(midLat, midLon);
            if (
              midSector.sectorKey !== curSector.sectorKey &&
              midSector.sectorKey !== leadSector.sectorKey
            ) {
              this.enqueueSector(midSector.latIdx, midSector.lonIdx, themePrompt);
            }
          }
        }
      }
    }

    // Non-blocking frame budget: 1 sector per tick (2 at supersonic speeds), skipped above 14km AGL
    let upsertedSector: { sectorKey: string; buildings: DynamicBuildingSpec[] } | undefined;
    const maxBuildBudget = !highAltitudeSkipBuildings && speedMs > 320 ? 2 : 1;
    let builtCount = 0;

    while (!highAltitudeSkipBuildings && this.pendingQueue.length > 0 && builtCount < maxBuildBudget) {
      const task = this.pendingQueue.shift()!;
      this.pendingSet.delete(task.sectorKey);

      const buildings = generateSectorBuildings(
        task.latIdx,
        task.lonIdx,
        this.airports,
        task.themePrompt
      );
      const q = quantizeScenerySector(
        task.latIdx * SCENERY_SECTOR_DEG,
        task.lonIdx * SCENERY_SECTOR_DEG
      );

      this.activeSectors.set(task.sectorKey, {
        sectorKey: task.sectorKey,
        latIdx: task.latIdx,
        lonIdx: task.lonIdx,
        centerLat: q.centerLat,
        centerLon: q.centerLon,
        buildings,
        lastAccessTick: ++this.accessCounter,
      });

      upsertedSector = {
        sectorKey: task.sectorKey,
        buildings,
      };
      builtCount++;
    }

    if (builtCount === 0 && force && this.activeSectors.has(curSector.sectorKey)) {
      const refreshed = generateSectorBuildings(
        curSector.latIdx,
        curSector.lonIdx,
        this.airports,
        themePrompt
      );
      this.activeSectors.set(curSector.sectorKey, {
        sectorKey: curSector.sectorKey,
        latIdx: curSector.latIdx,
        lonIdx: curSector.lonIdx,
        centerLat: curSector.centerLat,
        centerLon: curSector.centerLon,
        buildings: refreshed,
        lastAccessTick: ++this.accessCounter,
      });
      upsertedSector = {
        sectorKey: curSector.sectorKey,
        buildings: refreshed,
      };
    }

    const evictedSectorKeys = this.evictFarAndOverflowSectors(lat, lon);

    return {
      triggered: shouldTrigger,
      optimization,
      upsertedSector,
      evictedSectorKeys,
      needsOpen3dHkSync,
      needsLiveOsmSync,
      targetSectorKey: curSector.sectorKey,
      status: this.getStatus(lat, lon),
    };
  }
}

export function getInitialCuratedBuildingsTotal(): number {
  return getCuratedOpen3dHkBuildings().length;
}
