import { OpenMapSourceId, isBuiltInSatelliteSourceId } from '../data/openSourceMapCatalog.ts';

export type SatelliteAbMode = 'builtin' | 'custom_api';

export const DEFAULT_SATELLITE_AB_MODE: SatelliteAbMode = 'builtin';
export const SATELLITE_AB_MODE_STORAGE_KEY = 'sim_satellite_ab_mode_v1';
export const CUSTOM_SATELLITE_RUNTIME_STORAGE_KEY = 'sim_custom_satellite_runtime_v1';

export interface CustomSatelliteRuntimeConfig {
  tileUrlTemplate: string;
  apiKey: string;
  maxZoom: number;
  timeoutMs: number;
  configured: boolean;
  sourceKind: 'window' | 'env' | 'storage' | 'none';
  configError: string | null;
}

export interface SatelliteArmMetrics {
  arm: SatelliteAbMode;
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  avgLoadMs: number;
  lastLoadMs: number;
  cacheHits: number;
  cacheMisses: number;
  cacheHitRatePct: number;
  frameSamples: number;
  avgFps: number;
  low1Fps: number;
  lastError: string | null;
}

export interface SatelliteAbComparison {
  ready: boolean;
  winner: SatelliteAbMode | 'tie' | null;
  summaryText: string;
  canIsolateBuiltin: boolean;
}

export interface SatelliteAbBenchmarkSnapshot {
  activeMode: SatelliteAbMode;
  customConfig: CustomSatelliteRuntimeConfig;
  builtin: SatelliteArmMetrics;
  customApi: SatelliteArmMetrics;
  comparison: SatelliteAbComparison;
}

interface CustomSatelliteGlobal {
  __CUSTOM_SATELLITE_CONFIG__?: {
    tileUrlTemplate?: string;
    apiKey?: string;
    maxZoom?: number;
    timeoutMs?: number;
  };
}

export interface CustomConfigReadOverrides {
  windowConfig?: CustomSatelliteGlobal['__CUSTOM_SATELLITE_CONFIG__'];
  env?: Record<string, string | undefined>;
  storage?: { getItem: (key: string) => string | null };
}

export function isValidTileUrlTemplate(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  const hasAllowedScheme =
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/');
  if (!hasAllowedScheme) return false;
  return (
    (trimmed.includes('{z}') && trimmed.includes('{x}') && trimmed.includes('{y}')) ||
    trimmed.includes('{quadkey}')
  );
}

/**
 * Reads user-supplied custom satellite tile API settings strictly from runtime config or environment variables.
 * Never embeds or falls back to any hardcoded private key.
 */
export function readCustomSatelliteRuntimeConfig(
  overrides?: CustomConfigReadOverrides
): CustomSatelliteRuntimeConfig {
  let rawTemplate = '';
  let rawKey = '';
  let maxZoom = 17;
  let timeoutMs = 6500;
  let sourceKind: CustomSatelliteRuntimeConfig['sourceKind'] = 'none';

  const winCfg =
    overrides?.windowConfig ??
    (typeof window !== 'undefined'
      ? (window as unknown as CustomSatelliteGlobal).__CUSTOM_SATELLITE_CONFIG__
      : undefined);

  if (winCfg && typeof winCfg.tileUrlTemplate === 'string' && winCfg.tileUrlTemplate.trim()) {
    rawTemplate = winCfg.tileUrlTemplate.trim();
    rawKey = typeof winCfg.apiKey === 'string' ? winCfg.apiKey.trim() : '';
    if (typeof winCfg.maxZoom === 'number' && Number.isFinite(winCfg.maxZoom)) {
      maxZoom = Math.max(1, Math.min(20, Math.round(winCfg.maxZoom)));
    }
    if (typeof winCfg.timeoutMs === 'number' && Number.isFinite(winCfg.timeoutMs)) {
      timeoutMs = Math.max(1000, Math.min(20000, Math.round(winCfg.timeoutMs)));
    }
    sourceKind = 'window';
  }

  if (!rawTemplate) {
    const metaEnv =
      overrides?.env ??
      ((typeof import.meta !== 'undefined' &&
        (import.meta as unknown as { env?: Record<string, string | undefined> }).env) ||
        undefined);
    const envTpl = metaEnv?.VITE_CUSTOM_SATELLITE_TILE_URL?.trim() || '';
    const envKey = metaEnv?.VITE_CUSTOM_SATELLITE_API_KEY?.trim() || '';
    if (envTpl) {
      rawTemplate = envTpl;
      rawKey = envKey;
      sourceKind = 'env';
    }
  }

  if (!rawTemplate) {
    try {
      const store =
        overrides?.storage ??
        (typeof localStorage !== 'undefined' ? localStorage : undefined);
      const rawStored = store?.getItem(CUSTOM_SATELLITE_RUNTIME_STORAGE_KEY);
      if (rawStored) {
        const parsed = JSON.parse(rawStored) as {
          tileUrlTemplate?: unknown;
          apiKey?: unknown;
          maxZoom?: unknown;
          timeoutMs?: unknown;
        };
        if (typeof parsed.tileUrlTemplate === 'string' && parsed.tileUrlTemplate.trim()) {
          rawTemplate = parsed.tileUrlTemplate.trim();
          rawKey = typeof parsed.apiKey === 'string' ? parsed.apiKey.trim() : '';
          if (typeof parsed.maxZoom === 'number' && Number.isFinite(parsed.maxZoom)) {
            maxZoom = Math.max(1, Math.min(20, Math.round(parsed.maxZoom)));
          }
          if (typeof parsed.timeoutMs === 'number' && Number.isFinite(parsed.timeoutMs)) {
            timeoutMs = Math.max(1000, Math.min(20000, Math.round(parsed.timeoutMs)));
          }
          sourceKind = 'storage';
        }
      }
    } catch {
      // Ignore malformed storage payload
    }
  }

  if (!rawTemplate) {
    return {
      tileUrlTemplate: '',
      apiKey: '',
      maxZoom,
      timeoutMs,
      configured: false,
      sourceKind: 'none',
      configError: '尚未設定自申請衛星圖磚 API（VITE_CUSTOM_SATELLITE_TILE_URL）',
    };
  }

  if (!isValidTileUrlTemplate(rawTemplate)) {
    return {
      tileUrlTemplate: rawTemplate,
      apiKey: rawKey,
      maxZoom,
      timeoutMs,
      configured: false,
      sourceKind,
      configError: '自申請 API URL 格式無效（需含 {z}/{x}/{y} 與 https:// 或 / 開頭）',
    };
  }

  const requiresKeyPlaceholder =
    rawTemplate.includes('{key}') || rawTemplate.includes('{apiKey}');
  if (requiresKeyPlaceholder && !rawKey) {
    return {
      tileUrlTemplate: rawTemplate,
      apiKey: '',
      maxZoom,
      timeoutMs,
      configured: false,
      sourceKind,
      configError: 'URL 模板含有 {key}，但未提供 VITE_CUSTOM_SATELLITE_API_KEY',
    };
  }

  return {
    tileUrlTemplate: rawTemplate,
    apiKey: rawKey,
    maxZoom,
    timeoutMs,
    configured: true,
    sourceKind,
    configError: null,
  };
}

function tileXYToQuadkey(z: number, x: number, y: number): string {
  let quad = '';
  for (let i = z; i > 0; i--) {
    let digit = 0;
    const mask = 1 << (i - 1);
    if ((x & mask) !== 0) digit += 1;
    if ((y & mask) !== 0) digit += 2;
    quad += String(digit);
  }
  return quad;
}

export function buildCustomSatelliteTileUrl(
  config: CustomSatelliteRuntimeConfig,
  z: number,
  x: number,
  y: number
): { ok: boolean; url: string | null; error: string | null } {
  if (!config.configured) {
    return {
      ok: false,
      url: null,
      error: config.configError || '自申請衛星 API 未設定',
    };
  }
  const clampedZ = Math.max(0, Math.min(config.maxZoom, Math.floor(z)));
  const n = Math.pow(2, clampedZ);
  const wx = ((Math.floor(x) % n) + n) % n;
  const cy = Math.max(0, Math.min(n - 1, Math.floor(y)));

  let url = config.tileUrlTemplate
    .replaceAll('{z}', String(clampedZ))
    .replaceAll('{x}', String(wx))
    .replaceAll('{y}', String(cy))
    .replaceAll('{quadkey}', tileXYToQuadkey(clampedZ, wx, cy));

  if (url.includes('{key}') || url.includes('{apiKey}')) {
    url = url
      .replaceAll('{key}', encodeURIComponent(config.apiKey))
      .replaceAll('{apiKey}', encodeURIComponent(config.apiKey));
  } else if (config.apiKey) {
    const sep = url.includes('?') ? '&' : '?';
    url = `${url}${sep}api_key=${encodeURIComponent(config.apiKey)}`;
  }

  return { ok: true, url, error: null };
}

export function resolveSatelliteTileRoute(params: {
  abMode: SatelliteAbMode;
  sourceId: OpenMapSourceId;
  z: number;
  x: number;
  y: number;
  builtInUrl: string | null;
  customConfig?: CustomSatelliteRuntimeConfig;
}): {
  url: string | null;
  armUsed: SatelliteAbMode | 'non_satellite';
  error: string | null;
} {
  if (!isBuiltInSatelliteSourceId(params.sourceId)) {
    return {
      url: params.builtInUrl,
      armUsed: 'non_satellite',
      error: null,
    };
  }

  if (params.abMode === 'custom_api') {
    const cfg = params.customConfig ?? readCustomSatelliteRuntimeConfig();
    const built = buildCustomSatelliteTileUrl(cfg, params.z, params.x, params.y);
    return {
      url: built.url,
      armUsed: 'custom_api',
      error: built.error,
    };
  }

  return {
    url: params.builtInUrl,
    armUsed: 'builtin',
    error: null,
  };
}

export function parseSatelliteAbMode(raw: string | null | undefined): SatelliteAbMode {
  return raw === 'custom_api' ? 'custom_api' : 'builtin';
}

export function loadSatelliteAbMode(storage?: {
  getItem: (key: string) => string | null;
}): SatelliteAbMode {
  try {
    const store =
      storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    return parseSatelliteAbMode(store?.getItem(SATELLITE_AB_MODE_STORAGE_KEY));
  } catch {
    return DEFAULT_SATELLITE_AB_MODE;
  }
}

export function saveSatelliteAbMode(
  mode: SatelliteAbMode,
  storage?: { setItem: (key: string, val: string) => void }
): void {
  try {
    const store =
      storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    store?.setItem(SATELLITE_AB_MODE_STORAGE_KEY, mode);
  } catch {
    // ignore storage errors
  }
}

interface ArmAccumulator {
  successCount: number;
  failureCount: number;
  timeoutCount: number;
  totalLoadMs: number;
  lastLoadMs: number;
  cacheHits: number;
  cacheMisses: number;
  lastError: string | null;
  dtRing: Float32Array;
  dtHead: number;
  dtCount: number;
  dtSumSec: number;
  dtScratch: number[];
}

function createArmAccumulator(ringCapacity: number = 240): ArmAccumulator {
  return {
    successCount: 0,
    failureCount: 0,
    timeoutCount: 0,
    totalLoadMs: 0,
    lastLoadMs: 0,
    cacheHits: 0,
    cacheMisses: 0,
    lastError: null,
    dtRing: new Float32Array(ringCapacity),
    dtHead: 0,
    dtCount: 0,
    dtSumSec: 0,
    dtScratch: [],
  };
}

function computeArmMetrics(arm: SatelliteAbMode, acc: ArmAccumulator): SatelliteArmMetrics {
  const avgLoadMs =
    acc.successCount > 0 ? Number((acc.totalLoadMs / acc.successCount).toFixed(1)) : 0;
  const totalLookups = acc.cacheHits + acc.cacheMisses;
  const cacheHitRatePct =
    totalLookups > 0 ? Number(((acc.cacheHits / totalLookups) * 100).toFixed(1)) : 0;

  let avgFps = 0;
  let low1Fps = 0;
  if (acc.dtCount > 0 && acc.dtSumSec > 0.001) {
    avgFps = Number((acc.dtCount / acc.dtSumSec).toFixed(1));
    acc.dtScratch.length = acc.dtCount;
    for (let i = 0; i < acc.dtCount; i++) {
      acc.dtScratch[i] = acc.dtRing[i];
    }
    acc.dtScratch.sort((a, b) => b - a);
    const lowCount = Math.max(1, Math.ceil(acc.dtCount * 0.01));
    let slowSum = 0;
    for (let i = 0; i < lowCount; i++) {
      slowSum += acc.dtScratch[i];
    }
    const meanSlowDt = slowSum / lowCount;
    low1Fps = Number((1 / Math.max(0.001, meanSlowDt)).toFixed(1));
  }

  return {
    arm,
    successCount: acc.successCount,
    failureCount: acc.failureCount,
    timeoutCount: acc.timeoutCount,
    avgLoadMs,
    lastLoadMs: Number(acc.lastLoadMs.toFixed(1)),
    cacheHits: acc.cacheHits,
    cacheMisses: acc.cacheMisses,
    cacheHitRatePct,
    frameSamples: acc.dtCount,
    avgFps,
    low1Fps,
    lastError: acc.lastError,
  };
}

export function compareSatelliteArms(
  builtin: SatelliteArmMetrics,
  customApi: SatelliteArmMetrics
): SatelliteAbComparison {
  const builtinHasData = builtin.frameSamples >= 30 || builtin.successCount >= 4;
  const customHasData = customApi.frameSamples >= 30 || customApi.successCount >= 4;

  if (!builtinHasData && !customHasData) {
    return {
      ready: false,
      winner: null,
      summaryText: '請分別切換「內建衛星」與「自申請 API」飛行取樣以產生對比結論',
      canIsolateBuiltin: false,
    };
  }

  if (!customHasData) {
    return {
      ready: false,
      winner: null,
      summaryText: customApi.lastError
        ? `自申請 API 待排除錯誤：${customApi.lastError}`
        : '尚無「自申請 API」實測樣本，請切換測試或檢查環境設定',
      canIsolateBuiltin: false,
    };
  }

  if (!builtinHasData) {
    return {
      ready: false,
      winner: null,
      summaryText: '尚無「內建衛星」對照樣本，請切換「內建衛星」取樣後比對',
      canIsolateBuiltin: false,
    };
  }

  const customTotal = customApi.successCount + customApi.failureCount;
  const customFailRate = customTotal > 0 ? customApi.failureCount / customTotal : 0;
  const builtinTotal = builtin.successCount + builtin.failureCount;
  const builtinFailRate = builtinTotal > 0 ? builtin.failureCount / builtinTotal : 0;

  if (customFailRate >= 0.5 && builtinFailRate < 0.25) {
    return {
      ready: true,
      winner: 'builtin',
      summaryText: `內建衛星較穩定（自申請 API 失敗率 ${(customFailRate * 100).toFixed(0)}%）`,
      canIsolateBuiltin: false,
    };
  }

  const scoreArm = (m: SatelliteArmMetrics) => {
    const fpsScore = m.avgFps * 0.45 + m.low1Fps * 0.55;
    const latencyPenalty = Math.min(25, m.avgLoadMs / 60);
    const errPenalty = m.failureCount * 2.5 + m.timeoutCount * 4;
    return fpsScore - latencyPenalty - errPenalty;
  };

  const bScore = scoreArm(builtin);
  const cScore = scoreArm(customApi);
  const diff = cScore - bScore;

  if (Math.abs(diff) < 1.5) {
    return {
      ready: true,
      winner: 'tie',
      summaryText: `兩者流暢度接近（自申請 ${customApi.avgFps}/${customApi.low1Fps} FPS vs 內建 ${builtin.avgFps}/${builtin.low1Fps} FPS）`,
      canIsolateBuiltin: customFailRate < 0.1 && customApi.successCount >= 4,
    };
  }

  if (diff > 0) {
    return {
      ready: true,
      winner: 'custom_api',
      summaryText: `自申請 API 更流暢（均FPS ${customApi.avgFps} / 1%Low ${customApi.low1Fps} / 載入 ${customApi.avgLoadMs}ms），可移除內建圖磚`,
      canIsolateBuiltin: customFailRate < 0.15 && customApi.successCount >= 4,
    };
  }

  return {
    ready: true,
    winner: 'builtin',
    summaryText: `內建衛星目前較流暢（均FPS ${builtin.avgFps} / 1%Low ${builtin.low1Fps} vs 自申請 ${customApi.avgFps}/${customApi.low1Fps}）`,
    canIsolateBuiltin: false,
  };
}

/**
 * Tracks A/B telemetry between isolated built-in satellite tile sources and a user-supplied tile API.
 * Uses pre-allocated typed ring buffers for zero-GC FPS & 1% Low FPS calculation inside the rAF loop.
 */
export class SatelliteAbBenchmarkTracker {
  private activeMode: SatelliteAbMode;
  private builtinAcc = createArmAccumulator(240);
  private customAcc = createArmAccumulator(240);
  private customConfigCache: CustomSatelliteRuntimeConfig;

  constructor(initialMode: SatelliteAbMode = DEFAULT_SATELLITE_AB_MODE) {
    this.activeMode = initialMode;
    this.customConfigCache = readCustomSatelliteRuntimeConfig();
  }

  public getMode(): SatelliteAbMode {
    return this.activeMode;
  }

  public setMode(mode: SatelliteAbMode): void {
    this.activeMode = mode;
    if (mode === 'custom_api') {
      this.customConfigCache = readCustomSatelliteRuntimeConfig();
    }
  }

  public refreshCustomConfig(overrides?: CustomConfigReadOverrides): CustomSatelliteRuntimeConfig {
    this.customConfigCache = readCustomSatelliteRuntimeConfig(overrides);
    return this.customConfigCache;
  }

  public reset(): void {
    this.builtinAcc = createArmAccumulator(240);
    this.customAcc = createArmAccumulator(240);
    this.customConfigCache = readCustomSatelliteRuntimeConfig();
  }

  private getAcc(arm: SatelliteAbMode): ArmAccumulator {
    return arm === 'custom_api' ? this.customAcc : this.builtinAcc;
  }

  public recordFrameDt(dtSec: number): void {
    if (!Number.isFinite(dtSec) || dtSec <= 0.001) return;
    const clampedDt = Math.max(0.004, Math.min(0.25, dtSec));
    const acc = this.getAcc(this.activeMode);
    if (acc.dtCount === acc.dtRing.length) {
      acc.dtSumSec -= acc.dtRing[acc.dtHead];
    } else {
      acc.dtCount++;
    }
    acc.dtRing[acc.dtHead] = clampedDt;
    acc.dtSumSec += clampedDt;
    acc.dtHead = (acc.dtHead + 1) % acc.dtRing.length;
  }

  public recordCacheLookup(arm: SatelliteAbMode, hit: boolean): void {
    const acc = this.getAcc(arm);
    if (hit) acc.cacheHits++;
    else acc.cacheMisses++;
  }

  public recordTileLoadSuccess(arm: SatelliteAbMode, durationMs: number): void {
    const acc = this.getAcc(arm);
    const safeMs = Math.max(0, Number.isFinite(durationMs) ? durationMs : 0);
    acc.successCount++;
    acc.totalLoadMs += safeMs;
    acc.lastLoadMs = safeMs;
    acc.lastError = null;
  }

  public recordTileLoadFailure(
    arm: SatelliteAbMode,
    isTimeout: boolean,
    reason?: string
  ): void {
    const acc = this.getAcc(arm);
    acc.failureCount++;
    if (isTimeout) acc.timeoutCount++;
    if (reason) acc.lastError = reason;
  }

  public getSnapshot(): SatelliteAbBenchmarkSnapshot {
    const builtin = computeArmMetrics('builtin', this.builtinAcc);
    const customApi = computeArmMetrics('custom_api', this.customAcc);
    return {
      activeMode: this.activeMode,
      customConfig: this.customConfigCache,
      builtin,
      customApi,
      comparison: compareSatelliteArms(builtin, customApi),
    };
  }
}
