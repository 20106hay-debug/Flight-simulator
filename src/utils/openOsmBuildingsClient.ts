import type { AirportInfo, DynamicBuildingSpec } from '../types/geofs.ts';
import type { OpenBuildingSourceId } from '../data/openSourceMapCatalog.ts';
import { getCuratedOpen3dHkBuildings, isNearHongKongRegion } from '../data/open3dHkBuildings.ts';
import {
  generateSectorBuildings,
  isClearedOfAirportCorridors,
  quantizeScenerySector,
} from './continuousSceneryStreamer.ts';
import {
  isInVictoriaHarbourChannel,
  isLandElevationForBuilding,
  sampleProceduralTerrainBiome,
} from '../models/terrainElevation.ts';

export interface OverpassElement {
  id: number;
  center?: { lat: number; lon: number };
  bounds?: { minlat: number; minlon: number; maxlat: number; maxlon: number };
  tags?: Record<string, string>;
}

export interface OverpassPayload {
  elements?: OverpassElement[];
}

export interface OpenBuildingsQueryResult {
  source: string;
  fallbackUsed: boolean;
  buildings: DynamicBuildingSpec[];
}

const OVERPASS_MIRRORS = [
  'https://overpass.kumi.systems/api/interpreter',
  'https://overpass-api.de/api/interpreter',
];

/**
 * Pure parser converting OSM Overpass JSON elements into runway-safe DynamicBuildingSpec[].
 */
export function parseOverpassBuildingsPayload(
  payload: OverpassPayload | null | undefined,
  centerLat: number,
  airports: AirportInfo[],
  sourceTag: DynamicBuildingSpec['source'] = 'osm_3d',
  minHeightMeters: number = 10
): DynamicBuildingSpec[] {
  if (!payload || !Array.isArray(payload.elements)) return [];
  const cosLat = Math.max(0.25, Math.cos((centerLat * Math.PI) / 180));
  const out: DynamicBuildingSpec[] = [];

  for (let i = 0; i < payload.elements.length; i++) {
    const el = payload.elements[i];
    if (!el || !el.center) continue;
    const { lat, lon } = el.center;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (!isClearedOfAirportCorridors(lat, lon, airports)) continue;
    if (isInVictoriaHarbourChannel(lat, lon)) continue;
    const biome = sampleProceduralTerrainBiome(lat, lon, airports);
    if (!isLandElevationForBuilding(biome.elev, biome.landFactor, 0.32)) continue;

    const rawHeight = parseFloat(String(el.tags?.height || '').replace(/[^\d.]/g, ''));
    const rawLevels = parseFloat(
      String(el.tags?.['building:levels'] || '').replace(/[^\d.]/g, '')
    );
    const heightM =
      Number.isFinite(rawHeight) && rawHeight >= minHeightMeters
        ? Math.min(540, rawHeight)
        : Number.isFinite(rawLevels) && rawLevels >= 3
        ? Math.min(480, rawLevels * 3.3)
        : NaN;
    if (!Number.isFinite(heightM) || heightM < minHeightMeters) continue;

    let widthM = 32;
    let depthM = 32;
    if (el.bounds) {
      const bLatSpan = Math.abs(el.bounds.maxlat - el.bounds.minlat) * 111320;
      const bLonSpan = Math.abs(el.bounds.maxlon - el.bounds.minlon) * 111320 * cosLat;
      widthM = Math.max(16, Math.min(180, Math.round(bLonSpan || 32)));
      depthM = Math.max(16, Math.min(180, Math.round(bLatSpan || 32)));
    }

    const rawColor =
      typeof el.tags?.['building:colour'] === 'string' &&
      /^#[0-9a-fA-F]{6}$/.test(el.tags['building:colour'])
        ? el.tags['building:colour']
        : '#cfdbe6';

    out.push({
      id: `${sourceTag === 'open3dhk_csdi' ? 'open3dhk-live' : 'osm-3d'}-${el.id}`,
      name: el.tags?.['name:zh'] || el.tags?.name || `OSM 3D #${el.id}`,
      lat: Number(lat.toFixed(5)),
      lon: Number(lon.toFixed(5)),
      widthM,
      depthM,
      heightM: Math.round(heightM),
      yawDeg: 0,
      style: heightM >= 200 ? 'supertall' : heightM >= 75 ? 'tower' : 'podium',
      colorHex: rawColor,
      source: sourceTag,
    });
  }

  return out;
}

export function isStaticOnlyHostingEnv(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const { protocol, hostname } = window.location;
    if (protocol === 'file:') return true;
    if (hostname.endsWith('.github.io')) return true;
    if (document.querySelectorAll('script[type="module"][src]').length === 0) {
      // Single-file static HTML build
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Keyless browser-native 3D OSM building client with LRU sector cache, rate limiting,
 * optional Express proxy fast-path, direct CORS Overpass API failover, and procedural fallback.
 * Runs 100% standalone on GitHub Pages with zero backend dependency.
 */
export class OpenOsmBuildingsClient {
  private readonly cache = new Map<
    string,
    { ts: number; result: OpenBuildingsQueryResult }
  >();
  private readonly maxCacheEntries = 64;
  private readonly cacheTtlMs = 10 * 60 * 1000;
  private lastDirectQueryAt = 0;
  private serverApiUnavailable = isStaticOnlyHostingEnv();
  private readonly fetchImpl: typeof fetch;

  constructor(fetchOverride?: typeof fetch) {
    this.fetchImpl =
      fetchOverride ??
      ((...args: Parameters<typeof fetch>) => fetch(...args));
  }

  private writeCache(key: string, result: OpenBuildingsQueryResult): void {
    if (this.cache.size >= this.maxCacheEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    this.cache.set(key, { ts: Date.now(), result });
  }

  private async queryOverpassDirectly(
    centerLat: number,
    centerLon: number,
    airports: AirportInfo[],
    sourceTag: DynamicBuildingSpec['source'] = 'osm_3d',
    minHeightMeters: number = 10
  ): Promise<DynamicBuildingSpec[] | null> {
    const now = Date.now();
    if (now - this.lastDirectQueryAt < 1600) {
      return null;
    }
    this.lastDirectQueryAt = now;

    const south = (centerLat - 0.015).toFixed(4);
    const west = (centerLon - 0.018).toFixed(4);
    const north = (centerLat + 0.015).toFixed(4);
    const east = (centerLon + 0.018).toFixed(4);
    const overpassQuery = `[out:json][timeout:4];(way["building"]["height"](${south},${west},${north},${east});way["building"]["building:levels"](${south},${west},${north},${east}););out center bb 65;`;

    for (const endpoint of OVERPASS_MIRRORS) {
      const controller = new AbortController();
      const timer =
        typeof setTimeout !== 'undefined'
          ? setTimeout(() => controller.abort(), 3800)
          : null;
      try {
        const url = `${endpoint}?data=${encodeURIComponent(overpassQuery)}`;
        const resp = await this.fetchImpl(url, {
          method: 'GET',
          mode: 'cors',
          signal: controller.signal,
        });
        if (!resp.ok) continue;
        const json = (await resp.json()) as OverpassPayload;
        const parsed = parseOverpassBuildingsPayload(
          json,
          centerLat,
          airports,
          sourceTag,
          minHeightMeters
        );
        if (parsed.length > 0) {
          return parsed;
        }
        return [];
      } catch {
        // Try next mirror or fall back cleanly
      } finally {
        if (timer !== null && typeof clearTimeout !== 'undefined') {
          clearTimeout(timer);
        }
      }
    }
    return null;
  }

  public async fetchSectorBuildings(
    lat: number,
    lon: number,
    buildingSource: OpenBuildingSourceId,
    airports: AirportInfo[]
  ): Promise<OpenBuildingsQueryResult> {
    if (
      buildingSource === 'off' ||
      buildingSource === 'curated_city_3d' ||
      buildingSource === 'procedural_3d'
    ) {
      return { source: buildingSource, fallbackUsed: false, buildings: [] };
    }

    const sector = quantizeScenerySector(lat, lon);
    const cacheKey = `${sector.sectorKey}:${buildingSource}`;
    const cached = this.cache.get(cacheKey);
    if (cached && Date.now() - cached.ts < this.cacheTtlMs) {
      return cached.result;
    }

    // Optional fast path when running with Express dev/Cloud Run server
    if (!this.serverApiUnavailable) {
      try {
        const res = await this.fetchImpl(
          `/api/open-buildings?lat=${lat.toFixed(4)}&lon=${lon.toFixed(
            4
          )}&source=${encodeURIComponent(buildingSource)}`
        );
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = (await res.json()) as {
            source?: string;
            fallbackUsed?: boolean;
            buildings?: DynamicBuildingSpec[];
          };
          if (Array.isArray(data.buildings) && data.buildings.length > 0) {
            const result: OpenBuildingsQueryResult = {
              source: data.source || 'osm_3d',
              fallbackUsed: Boolean(data.fallbackUsed),
              buildings: data.buildings,
            };
            this.writeCache(cacheKey, result);
            return result;
          }
        } else {
          // Disable redundant /api probes on static hosts (GitHub Pages / CDN)
          this.serverApiUnavailable = true;
        }
      } catch {
        this.serverApiUnavailable = true;
      }
    }

    // Direct keyless browser Overpass query (works directly from GitHub Pages)
    const live = await this.queryOverpassDirectly(
      sector.centerLat,
      sector.centerLon,
      airports,
      'osm_3d',
      10
    );
    if (live && live.length > 0) {
      const result: OpenBuildingsQueryResult = {
        source: isNearHongKongRegion(lat, lon) ? 'open3dhk_osm' : 'osm_3d',
        fallbackUsed: false,
        buildings: live,
      };
      this.writeCache(cacheKey, result);
      return result;
    }

    // Deterministic terrain-aware procedural 3D building fallback
    const procedural = generateSectorBuildings(
      sector.latIdx,
      sector.lonIdx,
      airports
    ).map((b) => ({ ...b, source: 'procedural_3d' as const }));
    const fallbackResult: OpenBuildingsQueryResult = {
      source: 'procedural_3d',
      fallbackUsed: true,
      buildings: procedural,
    };
    this.writeCache(cacheKey, fallbackResult);
    return fallbackResult;
  }

  public async fetchOpen3dHkBuildings(
    lat: number,
    lon: number,
    airports: AirportInfo[]
  ): Promise<{ label: string; buildings: DynamicBuildingSpec[] }> {
    const curated = getCuratedOpen3dHkBuildings();

    if (!this.serverApiUnavailable) {
      try {
        const res = await this.fetchImpl(
          `/api/open3dhk/buildings?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`
        );
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = (await res.json()) as {
            source?: string;
            buildings?: DynamicBuildingSpec[];
          };
          if (Array.isArray(data.buildings) && data.buildings.length > 0) {
            return {
              label:
                data.source === 'open3dhk_live_and_curated'
                  ? `Open3DHK 即時 (${data.buildings.length}棟)`
                  : `Open3DHK 精調 (${data.buildings.length}棟)`,
              buildings: data.buildings,
            };
          }
        } else {
          this.serverApiUnavailable = true;
        }
      } catch {
        this.serverApiUnavailable = true;
      }
    }

    if (isNearHongKongRegion(lat, lon)) {
      const live = await this.queryOverpassDirectly(
        lat,
        lon,
        airports,
        'open3dhk_csdi',
        28
      );
      if (live && live.length > 0) {
        const merged = [...curated, ...live];
        return {
          label: `Open3DHK 即時 (${merged.length}棟)`,
          buildings: merged,
        };
      }
    }

    return {
      label: `Open3DHK 精調 (${curated.length}棟)`,
      buildings: curated,
    };
  }
}
