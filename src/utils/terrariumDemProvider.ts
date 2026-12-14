import type { AirportInfo } from '../types/geofs.ts';
import {
  latLonToTileXY,
  sampleProceduralTerrainBiome,
} from '../models/terrainElevation.ts';
import { latLonToSlippyFloat, wrapSlippyTileX } from './satelliteProjection.ts';

export const TERRARIUM_DEM_ZOOM = 11;
export const TERRARIUM_TILE_SIZE = 256;

export interface TerrariumDemTileRecord {
  key: string;
  z: number;
  x: number;
  y: number;
  elevations: Float32Array;
  lastUsed: number;
}

export interface BlendedTerrainBiomeSample {
  elev: number;
  landFactor: number;
  demLoaded: boolean;
}

export interface TerrariumDemStats {
  cachedTiles: number;
  pendingTiles: number;
  failedTiles: number;
  enabled: boolean;
}

/**
 * Decodes a single Mapzen / AWS Terrarium RGB pixel into elevation in meters:
 * elevation = (R * 256 + G + B / 256) - 32768
 */
export function decodeTerrariumRgb(r: number, g: number, b: number): number {
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return 0;
  }
  const elev = r * 256 + g + b / 256 - 32768;
  if (!Number.isFinite(elev)) return 0;
  return Math.max(-500, Math.min(8900, elev));
}

/**
 * Converts a 256x256 RGBA pixel buffer from a Terrarium PNG tile into Float32 meters.
 */
export function decodeTerrariumRgbaBuffer(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number = TERRARIUM_TILE_SIZE,
  height: number = TERRARIUM_TILE_SIZE
): Float32Array {
  const count = Math.max(0, width * height);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    const base = i * 4;
    if (base + 2 >= rgba.length) break;
    out[i] = decodeTerrariumRgb(rgba[base], rgba[base + 1], rgba[base + 2]);
  }
  return out;
}

/**
 * Keyless AWS Elevation Tiles (Terrarium PNG) URL builder.
 */
export function getTerrariumDemTileUrl(z: number, x: number, y: number): string {
  const clampedZ = Math.max(0, Math.min(15, Math.floor(z)));
  const n = Math.pow(2, clampedZ);
  const wx = wrapSlippyTileX(Math.floor(x), clampedZ);
  const cy = Math.max(0, Math.min(n - 1, Math.floor(y)));
  return `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${clampedZ}/${wx}/${cy}.png`;
}

/**
 * Samples a Float32 Terrarium elevation grid with smooth bilinear interpolation.
 * `u` and `vFromNorth` are normalized [0, 1) coordinates within the Slippy tile.
 */
export function sampleDemTileBilinear(
  elevations: Float32Array,
  u: number,
  vFromNorth: number,
  size: number = TERRARIUM_TILE_SIZE
): number {
  if (!elevations || elevations.length < size * size || size <= 1) {
    return elevations && elevations.length > 0 ? elevations[0] : 0;
  }
  const cu = Math.max(0, Math.min(0.999999, Number.isFinite(u) ? u : 0));
  const cv = Math.max(0, Math.min(0.999999, Number.isFinite(vFromNorth) ? vFromNorth : 0));
  const px = cu * (size - 1);
  const py = cv * (size - 1);
  const x0 = Math.floor(px);
  const y0 = Math.floor(py);
  const x1 = Math.min(size - 1, x0 + 1);
  const y1 = Math.min(size - 1, y0 + 1);
  const fx = px - x0;
  const fy = py - y0;

  const h00 = elevations[y0 * size + x0];
  const h10 = elevations[y0 * size + x1];
  const h01 = elevations[y1 * size + x0];
  const h11 = elevations[y1 * size + x1];

  const top = h00 + (h10 - h00) * fx;
  const bot = h01 + (h11 - h01) * fx;
  return top + (bot - top) * fy;
}

/**
 * Computes C1-smooth airport runway plateau flattening factor (0 inside 3.8 km,
 * smoothly ramping to 1 outside 7.2 km) plus local high-elevation plateau bias
 * so airports at inland mountain/plateau cities (e.g. Denver) blend smoothly into
 * surrounding real-world DEM elevations without steep terrain walls.
 */
export function computeAirportDemFlattenProfile(
  latDeg: number,
  lonDeg: number,
  airports: AirportInfo[]
): { flattenFactor: number; plateauBiasMeters: number } {
  let flattenFactor = 1.0;
  let plateauBiasMeters = 0;
  const cosLat = Math.max(0.2, Math.cos((latDeg * Math.PI) / 180));

  for (let i = 0; i < airports.length; i++) {
    const apt = airports[i];
    const dLat = Math.abs(latDeg - apt.lat);
    if (dLat > 0.24) continue;
    const dLon = Math.abs(lonDeg - apt.lon) * cosLat;
    if (dLon > 0.24) continue;

    const approxMeters = Math.hypot(dLat, dLon) * 111320;
    if (approxMeters < 3800) {
      return { flattenFactor: 0, plateauBiasMeters: apt.elevationMeters };
    }
    if (approxMeters < 7800) {
      const t = (approxMeters - 3800) / 4000;
      const smooth = t * t * (3 - 2 * t);
      if (smooth < flattenFactor) flattenFactor = smooth;
    }
    if (apt.elevationMeters > 85 && approxMeters < 24000) {
      const decay = 1 - Math.max(0, Math.min(1, (approxMeters - 7800) / 16200));
      const smoothDecay = decay * decay * (3 - 2 * decay);
      const bias = apt.elevationMeters * smoothDecay;
      if (bias > plateauBiasMeters) plateauBiasMeters = bias;
    }
  }

  return { flattenFactor, plateauBiasMeters };
}

/**
 * Fuses real Terrarium DEM elevation with procedural fallback & airport runway flattening.
 */
export function fuseDemWithProceduralBiome(
  latDeg: number,
  lonDeg: number,
  airports: AirportInfo[],
  rawDemMeters: number | null
): BlendedTerrainBiomeSample {
  const proc = sampleProceduralTerrainBiome(latDeg, lonDeg, airports);
  if (rawDemMeters === null || !Number.isFinite(rawDemMeters)) {
    return {
      elev: proc.elev,
      landFactor: proc.landFactor,
      demLoaded: false,
    };
  }

  const { flattenFactor, plateauBiasMeters } = computeAirportDemFlattenProfile(
    latDeg,
    lonDeg,
    airports
  );
  if (flattenFactor <= 0.0001) {
    return {
      elev: 0,
      landFactor: 1.0,
      demLoaded: true,
    };
  }

  const seaClampedDem = Math.max(0, rawDemMeters);
  const biasAdjustedDem =
    plateauBiasMeters > 0 ? Math.max(0, seaClampedDem - plateauBiasMeters) : seaClampedDem;
  const elev = biasAdjustedDem * flattenFactor;

  let landFactor: number;
  if (elev > 1.2) {
    landFactor = Math.max(0.48, Math.min(1.0, (elev - 0.5) / 6.5));
  } else if (seaClampedDem > 0.25) {
    landFactor = Math.max(0.32, Math.min(0.75, 0.32 + seaClampedDem * 0.35));
  } else {
    // Sea-level pixel in DEM: keep open ocean low (0.04) while allowing coastal urban aprons
    // where procedural landFactor was high to remain distinguishable by satellite water masking
    landFactor = proc.landFactor > 0.45 ? 0.22 : 0.04;
  }

  if (flattenFactor < 1.0) {
    landFactor = Math.max(landFactor, 1.0 - flattenFactor);
  }

  return {
    elev,
    landFactor,
    demLoaded: true,
  };
}

export type DemTileFetcher = (
  url: string,
  signal: AbortSignal
) => Promise<Float32Array | null>;

let sharedDemDecodeCanvas: HTMLCanvasElement | null = null;
let sharedDemDecodeCtx: CanvasRenderingContext2D | null = null;

function getSharedDemDecodeContext(
  w: number,
  h: number
): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  if (!sharedDemDecodeCanvas) {
    sharedDemDecodeCanvas = document.createElement('canvas');
    sharedDemDecodeCtx = sharedDemDecodeCanvas.getContext('2d', {
      willReadFrequently: true,
    });
  }
  if (sharedDemDecodeCanvas.width !== w) sharedDemDecodeCanvas.width = w;
  if (sharedDemDecodeCanvas.height !== h) sharedDemDecodeCanvas.height = h;
  return sharedDemDecodeCtx;
}

async function defaultBrowserDemTileFetcher(
  url: string,
  signal: AbortSignal
): Promise<Float32Array | null> {
  if (typeof fetch === 'undefined' || typeof document === 'undefined') {
    return null;
  }
  const resp = await fetch(url, { mode: 'cors', signal });
  if (!resp.ok) return null;
  const blob = await resp.blob();
  if (signal.aborted) return null;

  let rgba: Uint8ClampedArray | null = null;
  let w = TERRARIUM_TILE_SIZE;
  let h = TERRARIUM_TILE_SIZE;

  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    try {
      w = bitmap.width || TERRARIUM_TILE_SIZE;
      h = bitmap.height || TERRARIUM_TILE_SIZE;
      const ctx = getSharedDemDecodeContext(w, h);
      if (ctx) {
        ctx.drawImage(bitmap, 0, 0, w, h);
        rgba = ctx.getImageData(0, 0, w, h).data;
      }
    } finally {
      bitmap.close?.();
    }
  } else if (typeof Image !== 'undefined') {
    const objUrl = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('DEM image decode failed'));
        el.src = objUrl;
      });
      w = img.naturalWidth || TERRARIUM_TILE_SIZE;
      h = img.naturalHeight || TERRARIUM_TILE_SIZE;
      const ctx = getSharedDemDecodeContext(w, h);
      if (ctx) {
        ctx.drawImage(img, 0, 0, w, h);
        rgba = ctx.getImageData(0, 0, w, h).data;
      }
    } finally {
      URL.revokeObjectURL(objUrl);
    }
  }

  if (!rgba) return null;
  return decodeTerrariumRgbaBuffer(rgba, w, h);
}

/**
 * Non-blocking global Terrarium DEM manager with LRU tile cache, concurrency cap,
 * failure backoff, and automatic terrain slot invalidation callbacks.
 */
export class GlobalTerrariumDemManager {
  private readonly cache = new Map<string, TerrariumDemTileRecord>();
  private readonly pending = new Set<string>();
  private readonly failedAt = new Map<string, number>();
  private readonly listeners = new Set<(tile: { z: number; x: number; y: number }) => void>();
  private readonly maxCacheTiles: number;
  private maxPending: number;
  private readonly failureCooldownMs: number;
  private readonly fetcher: DemTileFetcher;
  private readonly zoom: number;
  private enabled = true;
  private stamp = 0;
  private disposed = false;

  constructor(options?: {
    zoom?: number;
    maxCacheTiles?: number;
    maxPending?: number;
    failureCooldownMs?: number;
    fetcher?: DemTileFetcher;
  }) {
    const isMobile =
      typeof navigator !== 'undefined' &&
      /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent);
    this.zoom = options?.zoom ?? TERRARIUM_DEM_ZOOM;
    this.maxCacheTiles = options?.maxCacheTiles ?? 96;
    this.maxPending = options?.maxPending ?? (isMobile ? 3 : 4);
    this.failureCooldownMs = options?.failureCooldownMs ?? 45_000;
    this.fetcher = options?.fetcher ?? defaultBrowserDemTileFetcher;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setMaxPending(maxPending: number): void {
    if (!Number.isFinite(maxPending)) return;
    this.maxPending = Math.max(1, Math.min(8, Math.round(maxPending)));
  }

  public onTileLoaded(
    cb: (tile: { z: number; x: number; y: number }) => void
  ): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  public getStats(): TerrariumDemStats {
    return {
      cachedTiles: this.cache.size,
      pendingTiles: this.pending.size,
      failedTiles: this.failedAt.size,
      enabled: this.enabled,
    };
  }

  public seedTile(z: number, x: number, y: number, elevations: Float32Array): void {
    const n = 1 << z;
    const wx = wrapSlippyTileX(x, z);
    const cy = Math.max(0, Math.min(n - 1, y));
    const key = `${z}/${wx}/${cy}`;
    this.evictOldestIfNeeded();
    this.cache.set(key, {
      key,
      z,
      x: wx,
      y: cy,
      elevations,
      lastUsed: ++this.stamp,
    });
  }

  public hasTileForLatLon(latDeg: number, lonDeg: number): boolean {
    const coord = latLonToTileXY(latDeg, lonDeg, this.zoom);
    return this.cache.has(`${this.zoom}/${coord.x}/${coord.y}`);
  }

  /**
   * Synchronously samples raw cached DEM meters at (latDeg, lonDeg), returning null
   * if the covering DEM tile has not been decoded yet.
   */
  public sampleRawCachedMeters(latDeg: number, lonDeg: number): number | null {
    if (!this.enabled) return null;
    const coord = latLonToTileXY(latDeg, lonDeg, this.zoom);
    const key = `${this.zoom}/${coord.x}/${coord.y}`;
    const record = this.cache.get(key);
    if (!record) return null;
    record.lastUsed = ++this.stamp;

    const slippy = latLonToSlippyFloat(latDeg, lonDeg, this.zoom);
    const u = slippy.x - Math.floor(slippy.x);
    const v = slippy.y - Math.floor(slippy.y);
    return sampleDemTileBilinear(record.elevations, u, v, TERRARIUM_TILE_SIZE);
  }

  /**
   * Synchronous elevation + landFactor sampler used identically by GeoTerrainSystem
   * vertex generation AND FlightPhysics tire/ground collision.
   */
  public sampleBiomeAt(
    latDeg: number,
    lonDeg: number,
    airports: AirportInfo[]
  ): BlendedTerrainBiomeSample {
    const rawDem = this.sampleRawCachedMeters(latDeg, lonDeg);
    return fuseDemWithProceduralBiome(latDeg, lonDeg, airports, rawDem);
  }

  /**
   * Non-blocking background prefetch of Terrarium DEM tiles around `(latDeg, lonDeg)`.
   */
  public prefetchAround(latDeg: number, lonDeg: number, radiusTiles: number = 1): void {
    if (!this.enabled || this.disposed) return;
    if (typeof fetch === 'undefined') return;
    const center = latLonToTileXY(latDeg, lonDeg, this.zoom);
    const n = 1 << this.zoom;

    const coords: Array<{ x: number; y: number; dist: number }> = [];
    for (let dy = -radiusTiles; dy <= radiusTiles; dy++) {
      for (let dx = -radiusTiles; dx <= radiusTiles; dx++) {
        const wx = wrapSlippyTileX(center.x + dx, this.zoom);
        const cy = Math.max(0, Math.min(n - 1, center.y + dy));
        coords.push({ x: wx, y: cy, dist: Math.abs(dx) + Math.abs(dy) });
      }
    }
    coords.sort((a, b) => a.dist - b.dist);

    for (let i = 0; i < coords.length; i++) {
      if (this.pending.size >= this.maxPending) break;
      const { x, y } = coords[i];
      void this.ensureTileRequested(this.zoom, x, y);
    }
  }

  public async ensureTileRequested(
    z: number = this.zoom,
    x: number,
    y: number
  ): Promise<boolean> {
    if (!this.enabled || this.disposed) return false;
    const n = 1 << z;
    const wx = wrapSlippyTileX(x, z);
    const cy = Math.max(0, Math.min(n - 1, y));
    const key = `${z}/${wx}/${cy}`;

    if (this.cache.has(key)) {
      const rec = this.cache.get(key)!;
      rec.lastUsed = ++this.stamp;
      return true;
    }
    if (this.pending.has(key)) return false;

    const prevFail = this.failedAt.get(key);
    if (prevFail !== undefined && Date.now() - prevFail < this.failureCooldownMs) {
      return false;
    }
    if (this.pending.size >= this.maxPending) return false;

    this.pending.add(key);
    const controller = new AbortController();
    const timer =
      typeof setTimeout !== 'undefined'
        ? setTimeout(() => controller.abort(), 5500)
        : null;

    try {
      const url = getTerrariumDemTileUrl(z, wx, cy);
      const grid = await this.fetcher(url, controller.signal);
      if (this.disposed || !grid || grid.length === 0) {
        this.failedAt.set(key, Date.now());
        return false;
      }
      this.failedAt.delete(key);
      this.evictOldestIfNeeded();
      this.cache.set(key, {
        key,
        z,
        x: wx,
        y: cy,
        elevations: grid,
        lastUsed: ++this.stamp,
      });
      for (const cb of this.listeners) {
        try {
          cb({ z, x: wx, y: cy });
        } catch {
          // Isolate listener errors
        }
      }
      return true;
    } catch {
      this.failedAt.set(key, Date.now());
      return false;
    } finally {
      if (timer !== null && typeof clearTimeout !== 'undefined') {
        clearTimeout(timer);
      }
      this.pending.delete(key);
    }
  }

  private evictOldestIfNeeded(): void {
    if (this.cache.size < this.maxCacheTiles) return;
    let oldestKey: string | null = null;
    let oldestStamp = Infinity;
    for (const [k, rec] of this.cache.entries()) {
      if (rec.lastUsed < oldestStamp) {
        oldestStamp = rec.lastUsed;
        oldestKey = k;
      }
    }
    if (oldestKey) {
      this.cache.delete(oldestKey);
    }
  }

  public dispose(): void {
    this.disposed = true;
    this.cache.clear();
    this.pending.clear();
    this.failedAt.clear();
    this.listeners.clear();
  }
}
