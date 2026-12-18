import { wrapSlippyTileX } from '../utils/satelliteProjection.ts';

export type OpenMapSourceId =
  | 'arcgis_imagery'
  | 'eox_s2'
  | 'esri_street'
  | 'esri_dark'
  | 'osm_standard'
  | 'opentopomap'
  | 'carto_voyager'
  | 'carto_dark'
  | 'procedural_terrain';

export type OpenBuildingSourceId =
  | 'auto_priority'
  | 'open3dhk_osm'
  | 'osm_overpass_3d'
  | 'curated_city_3d'
  | 'procedural_3d'
  | 'off';

export type MapSourceSelectionMode = 'auto' | 'manual';

export interface OpenMapSourceMeta {
  id: OpenMapSourceId;
  label: string;
  shortLabel: string;
  description: string;
  attribution: string;
  maxZoom: number;
  isOfflineProcedural: boolean;
  fallbackOrder: OpenMapSourceId[];
  buildTileUrl: (z: number, x: number, y: number) => string | null;
}

export interface OpenBuildingSourceMeta {
  id: OpenBuildingSourceId;
  label: string;
  shortLabel: string;
  description: string;
  prioritizesLive3d: boolean;
  fallbackSource: OpenBuildingSourceId;
}

export interface GeoBoundingBoxRegionRule {
  id: string;
  name: string;
  shortName: string;
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
  priority: number;
  primaryMapSource: OpenMapSourceId;
  fallbackMapSources: OpenMapSourceId[];
  primaryBuildingSource: OpenBuildingSourceId;
  fallbackBuildingSource: OpenBuildingSourceId;
  hasLive3dPriority: boolean;
  description: string;
}

export interface MapSourcePreferences {
  mode: MapSourceSelectionMode;
  manualMapSource: OpenMapSourceId;
  manualBuildingSource: OpenBuildingSourceId;
}

export interface EffectiveMapSourceConfig {
  mode: MapSourceSelectionMode;
  region: GeoBoundingBoxRegionRule;
  activeMapSource: OpenMapSourceId;
  activeMapMeta: OpenMapSourceMeta;
  mapFallbackChain: OpenMapSourceId[];
  activeBuildingSource: OpenBuildingSourceId;
  activeBuildingMeta: OpenBuildingSourceMeta;
  buildingFallbackSource: OpenBuildingSourceId;
  prioritize3dBuildings: boolean;
}

export const MAP_SOURCE_PREFS_STORAGE_KEY = 'sim_open_map_prefs_v1';

// [BUILTIN-SATELLITE-ISOLATED] Built-in satellite tile sources grouped here so they can be toggled
// via A/B benchmark or cleanly removed once a custom satellite API is verified faster.
export const BUILTIN_SATELLITE_SOURCE_IDS: readonly OpenMapSourceId[] = [
  'arcgis_imagery',
  'eox_s2',
];

export function isBuiltInSatelliteSourceId(sourceId: OpenMapSourceId): boolean {
  return sourceId === 'arcgis_imagery' || sourceId === 'eox_s2';
}

export const DEFAULT_MAP_SOURCE_PREFS: MapSourcePreferences = {
  mode: 'auto',
  manualMapSource: 'arcgis_imagery',
  manualBuildingSource: 'auto_priority',
};

export const OPEN_MAP_SOURCES: Record<OpenMapSourceId, OpenMapSourceMeta> = {
  // [BUILTIN-SATELLITE-ISOLATED]
  arcgis_imagery: {
    id: 'arcgis_imagery',
    label: 'ArcGIS World Imagery（真實衛星）',
    shortLabel: 'ArcGIS 衛星',
    description: '高解析全球衛星空照圖磚，適配低空進場與地形地貌擬真渲染。',
    attribution: 'Esri / Maxar / Earthstar Geographics',
    maxZoom: 17,
    isOfflineProcedural: false,
    fallbackOrder: ['eox_s2', 'opentopomap', 'esri_street', 'procedural_terrain'],
    buildTileUrl: (z, x, y) => {
      const clampedZ = Math.max(0, Math.min(17, Math.floor(z)));
      const n = Math.pow(2, clampedZ);
      const wx = wrapSlippyTileX(Math.floor(x), clampedZ);
      const cy = Math.max(0, Math.min(n - 1, Math.floor(y)));
      return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${clampedZ}/${cy}/${wx}`;
    },
  },
  // [BUILTIN-SATELLITE-ISOLATED]
  eox_s2: {
    id: 'eox_s2',
    label: 'Sentinel-2 Cloudless（全球無雲衛星）',
    shortLabel: 'S2 無雲衛星',
    description: 'EOX 維護的免費開源全球 Sentinel-2 無雲衛星影像底圖（CORS 友善）。',
    attribution: 'Sentinel-2 cloudless by EOX IT Services GmbH',
    maxZoom: 14,
    isOfflineProcedural: false,
    fallbackOrder: ['arcgis_imagery', 'opentopomap', 'esri_street', 'procedural_terrain'],
    buildTileUrl: (z, x, y) => {
      const clampedZ = Math.max(0, Math.min(14, Math.floor(z)));
      const n = Math.pow(2, clampedZ);
      const wx = wrapSlippyTileX(Math.floor(x), clampedZ);
      const cy = Math.max(0, Math.min(n - 1, Math.floor(y)));
      return `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/${clampedZ}/${cy}/${wx}.jpg`;
    },
  },
  esri_street: {
    id: 'esri_street',
    label: 'Esri World Street（全球免金鑰街道航圖）',
    shortLabel: 'Esri 街道',
    description: '涵蓋全球道路、海岸線、機場與都市紋理的免金鑰航圖底圖。',
    attribution: 'Esri / OpenStreetMap / GIS User Community',
    maxZoom: 17,
    isOfflineProcedural: false,
    fallbackOrder: ['opentopomap', 'arcgis_imagery', 'procedural_terrain'],
    buildTileUrl: (z, x, y) => {
      const clampedZ = Math.max(0, Math.min(17, Math.floor(z)));
      const n = Math.pow(2, clampedZ);
      const wx = wrapSlippyTileX(Math.floor(x), clampedZ);
      const cy = Math.max(0, Math.min(n - 1, Math.floor(y)));
      return `https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${clampedZ}/${cy}/${wx}`;
    },
  },
  esri_dark: {
    id: 'esri_dark',
    label: 'Esri Dark Gray（免金鑰深色夜間航圖）',
    shortLabel: 'Esri 暗色',
    description: '低反光深灰夜航圖層，凸顯跑道燈光、地形輪廓與都會夜燈。',
    attribution: 'Esri / HERE / Garmin / OpenStreetMap',
    maxZoom: 16,
    isOfflineProcedural: false,
    fallbackOrder: ['esri_street', 'opentopomap', 'procedural_terrain'],
    buildTileUrl: (z, x, y) => {
      const clampedZ = Math.max(0, Math.min(16, Math.floor(z)));
      const n = Math.pow(2, clampedZ);
      const wx = wrapSlippyTileX(Math.floor(x), clampedZ);
      const cy = Math.max(0, Math.min(n - 1, Math.floor(y)));
      return `https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${clampedZ}/${cy}/${wx}`;
    },
  },
  osm_standard: {
    id: 'osm_standard',
    label: 'OpenStreetMap Standard（OSM 開源地圖）',
    shortLabel: 'OSM 街道圖',
    description: '全球社群維護的開源道路、海岸線、跑道與城區圖磚（限流時自動切至 Esri 街道）。',
    attribution: 'OpenStreetMap contributors',
    maxZoom: 17,
    isOfflineProcedural: false,
    fallbackOrder: ['esri_street', 'opentopomap', 'arcgis_imagery', 'procedural_terrain'],
    buildTileUrl: (z, x, y) => {
      const clampedZ = Math.max(0, Math.min(17, Math.floor(z)));
      const n = Math.pow(2, clampedZ);
      const wx = wrapSlippyTileX(Math.floor(x), clampedZ);
      const cy = Math.max(0, Math.min(n - 1, Math.floor(y)));
      return `https://tile.openstreetmap.org/${clampedZ}/${wx}/${cy}.png`;
    },
  },
  opentopomap: {
    id: 'opentopomap',
    label: 'OpenTopoMap（開源等高線地形）',
    shortLabel: 'OpenTopo 地形',
    description: '基於 SRTM 高程與 OSM 的開源等高線山地與山谷航圖。',
    attribution: 'OpenTopoMap (CC-BY-SA)',
    maxZoom: 16,
    isOfflineProcedural: false,
    fallbackOrder: ['esri_street', 'arcgis_imagery', 'procedural_terrain'],
    buildTileUrl: (z, x, y) => {
      const clampedZ = Math.max(0, Math.min(16, Math.floor(z)));
      const n = Math.pow(2, clampedZ);
      const wx = wrapSlippyTileX(Math.floor(x), clampedZ);
      const cy = Math.max(0, Math.min(n - 1, Math.floor(y)));
      return `https://tile.opentopomap.org/${clampedZ}/${wx}/${cy}.png`;
    },
  },
  carto_voyager: {
    id: 'carto_voyager',
    label: 'CARTO Voyager（開源清晰導航）',
    shortLabel: 'CARTO 導航',
    description: '高對比水陸邊界與道路網格，夜間與儀表飛行極易辨識（限流時自動備援 Esri 街道）。',
    attribution: 'CARTO / OpenStreetMap',
    maxZoom: 17,
    isOfflineProcedural: false,
    fallbackOrder: ['esri_street', 'opentopomap', 'arcgis_imagery', 'procedural_terrain'],
    buildTileUrl: (z, x, y) => {
      const clampedZ = Math.max(0, Math.min(17, Math.floor(z)));
      const n = Math.pow(2, clampedZ);
      const wx = wrapSlippyTileX(Math.floor(x), clampedZ);
      const cy = Math.max(0, Math.min(n - 1, Math.floor(y)));
      return `https://basemaps.cartocdn.com/rastertiles/voyager/${clampedZ}/${wx}/${cy}.png`;
    },
  },
  carto_dark: {
    id: 'carto_dark',
    label: 'CARTO Dark（深色夜間航圖）',
    shortLabel: 'CARTO 暗色',
    description: '高反差深色航圖底圖，凸顯都會燈火與夜間 IFR 航路（限流時自動備援 Esri 暗色）。',
    attribution: 'CARTO Dark Matter / OpenStreetMap',
    maxZoom: 17,
    isOfflineProcedural: false,
    fallbackOrder: ['esri_dark', 'esri_street', 'opentopomap', 'procedural_terrain'],
    buildTileUrl: (z, x, y) => {
      const clampedZ = Math.max(0, Math.min(17, Math.floor(z)));
      const n = Math.pow(2, clampedZ);
      const wx = wrapSlippyTileX(Math.floor(x), clampedZ);
      const cy = Math.max(0, Math.min(n - 1, Math.floor(y)));
      return `https://basemaps.cartocdn.com/rastertiles/dark_all/${clampedZ}/${wx}/${cy}.png`;
    },
  },
  procedural_terrain: {
    id: 'procedural_terrain',
    label: '程序化高程地貌圖層（離線備援）',
    shortLabel: '離線地貌',
    description: '純本地運算的山脈、海岸與農田高程紋理，斷網或圖磚限流時無縫接手。',
    attribution: 'Local Terrain Engine',
    maxZoom: 17,
    isOfflineProcedural: true,
    fallbackOrder: [],
    buildTileUrl: () => null,
  },
};

export const OPEN_BUILDING_SOURCES: Record<OpenBuildingSourceId, OpenBuildingSourceMeta> = {
  auto_priority: {
    id: 'auto_priority',
    label: '3D 建築分區優先（Open3DHK + OSM + 地標）',
    shortLabel: '3D 分區優先',
    description: '依經緯度優先載入 Open3DHK / OSM 實景高度擠出，缺資料時無縫補齊程序化建築。',
    prioritizesLive3d: true,
    fallbackSource: 'procedural_3d',
  },
  open3dhk_osm: {
    id: 'open3dhk_osm',
    label: 'Open3DHK + OSM 雙引擎 3D 建築',
    shortLabel: 'Open3DHK/OSM',
    description: '香港與珠三角優先載入 Open3DHK 高精度建築，其餘空域自動採用 OSM 3D 與都會天際線。',
    prioritizesLive3d: true,
    fallbackSource: 'curated_city_3d',
  },
  osm_overpass_3d: {
    id: 'osm_overpass_3d',
    label: 'OSM Overpass 全球 3D 建築擠出',
    shortLabel: 'OSM 3D 建築',
    description: '優先從 OpenStreetMap 提取建築輪廓與 height/levels 標籤並貼地立體擠出。',
    prioritizesLive3d: true,
    fallbackSource: 'procedural_3d',
  },
  curated_city_3d: {
    id: 'curated_city_3d',
    label: '全球機場都會精選 3D 天際線',
    shortLabel: '都會地標 3D',
    description: '載入全球重點機場周邊摩天大樓、跨海大橋與地標群，兼顧流暢幀率。',
    prioritizesLive3d: false,
    fallbackSource: 'procedural_3d',
  },
  procedural_3d: {
    id: 'procedural_3d',
    label: '地形自適應程序化 3D 建築（離線）',
    shortLabel: '程序化 3D',
    description: '依據地表高程與海陸掩碼即時生成貼地建築，嚴格避開水面與跑道淨空區。',
    prioritizesLive3d: false,
    fallbackSource: 'off',
  },
  off: {
    id: 'off',
    label: '關閉動態 3D 建築（極速模式）',
    shortLabel: '關閉 3D 建築',
    description: '停用動態建築擠出，僅保留跑道設施，適用於低功耗裝置。',
    prioritizesLive3d: false,
    fallbackSource: 'off',
  },
};

/**
 * Global extensible bounding-box region routing table.
 * Higher `priority` matches first when bounding boxes overlap;
 * `global_default` guarantees every (lat, lon) coordinate on Earth resolves cleanly.
 */
export const GLOBAL_MAP_REGION_RULES: GeoBoundingBoxRegionRule[] = [
  {
    id: 'hk_prd',
    name: '香港／維多利亞港與珠三角空域',
    shortName: '香港 Open3DHK',
    minLat: 22.05,
    maxLat: 22.62,
    minLon: 113.75,
    maxLon: 114.52,
    priority: 100,
    primaryMapSource: 'arcgis_imagery',
    fallbackMapSources: ['eox_s2', 'esri_street', 'opentopomap', 'procedural_terrain'],
    primaryBuildingSource: 'open3dhk_osm',
    fallbackBuildingSource: 'curated_city_3d',
    hasLive3dPriority: true,
    description: '優先啟用 Open3DHK 精調地標與 OSM 實景高度擠出，搭配 ArcGIS 高解析衛星圖磚。',
  },
  {
    id: 'taiwan',
    name: '台灣本島及澎湖空域',
    shortName: '台灣空域',
    minLat: 21.8,
    maxLat: 25.4,
    minLon: 119.3,
    maxLon: 122.1,
    priority: 90,
    primaryMapSource: 'arcgis_imagery',
    fallbackMapSources: ['eox_s2', 'opentopomap', 'esri_street', 'procedural_terrain'],
    primaryBuildingSource: 'auto_priority',
    fallbackBuildingSource: 'procedural_3d',
    hasLive3dPriority: true,
    description: '台北盆地與主要都會區優先採用 OSM 3D 建築擠出，山脈區自動補齊等高線與地標。',
  },
  {
    id: 'japan_korea',
    name: '日本與韓國東亞都會走廊',
    shortName: '日韓都會區',
    minLat: 30.0,
    maxLat: 45.8,
    minLon: 126.0,
    maxLon: 146.0,
    priority: 80,
    primaryMapSource: 'arcgis_imagery',
    fallbackMapSources: ['eox_s2', 'esri_street', 'opentopomap', 'procedural_terrain'],
    primaryBuildingSource: 'osm_overpass_3d',
    fallbackBuildingSource: 'curated_city_3d',
    hasLive3dPriority: true,
    description: '東京／大阪／首爾圈優先載入 OSM 3D 高度建築與機場天際線群。',
  },
  {
    id: 'se_asia',
    name: '新加坡與東南亞海峽走廊',
    shortName: '東南亞走廊',
    minLat: -10.0,
    maxLat: 20.0,
    minLon: 95.0,
    maxLon: 128.0,
    priority: 70,
    primaryMapSource: 'arcgis_imagery',
    fallbackMapSources: ['eox_s2', 'esri_street', 'opentopomap', 'procedural_terrain'],
    primaryBuildingSource: 'auto_priority',
    fallbackBuildingSource: 'curated_city_3d',
    hasLive3dPriority: true,
    description: '新加坡／曼谷／馬尼拉群島區域優先載入 3D 建築與沿岸衛星空照。',
  },
  {
    id: 'europe',
    name: '歐洲大陸與不列顛空域',
    shortName: '歐洲 OSM 3D',
    minLat: 35.0,
    maxLat: 71.5,
    minLon: -12.0,
    maxLon: 40.0,
    priority: 75,
    primaryMapSource: 'arcgis_imagery',
    fallbackMapSources: ['eox_s2', 'opentopomap', 'esri_street', 'procedural_terrain'],
    primaryBuildingSource: 'osm_overpass_3d',
    fallbackBuildingSource: 'curated_city_3d',
    hasLive3dPriority: true,
    description: '歐洲高密度 OSM 3D 建築資料優先擠出，阿爾卑斯山域可自動備援地形圖層。',
  },
  {
    id: 'north_america',
    name: '北美洲與跨洲航線空域',
    shortName: '北美 3D 走廊',
    minLat: 24.0,
    maxLat: 72.0,
    minLon: -170.0,
    maxLon: -52.0,
    priority: 75,
    primaryMapSource: 'arcgis_imagery',
    fallbackMapSources: ['eox_s2', 'opentopomap', 'esri_street', 'procedural_terrain'],
    primaryBuildingSource: 'osm_overpass_3d',
    fallbackBuildingSource: 'curated_city_3d',
    hasLive3dPriority: true,
    description: '紐約／舊金山／洛杉磯等都會空域優先載入 OSM 3D 建築與地標群。',
  },
  {
    id: 'middle_east',
    name: '中東與波斯灣空域',
    shortName: '中東航線',
    minLat: 12.0,
    maxLat: 38.0,
    minLon: 34.0,
    maxLon: 62.0,
    priority: 65,
    primaryMapSource: 'arcgis_imagery',
    fallbackMapSources: ['eox_s2', 'esri_street', 'opentopomap', 'procedural_terrain'],
    primaryBuildingSource: 'auto_priority',
    fallbackBuildingSource: 'curated_city_3d',
    hasLive3dPriority: true,
    description: '杜拜與波斯灣沿岸摩天建築群優先載入 3D 高度資料與沙漠衛星空照。',
  },
  {
    id: 'oceania',
    name: '大洋洲與紐澳空域',
    shortName: '紐澳空域',
    minLat: -48.0,
    maxLat: -10.0,
    minLon: 110.0,
    maxLon: 180.0,
    priority: 65,
    primaryMapSource: 'arcgis_imagery',
    fallbackMapSources: ['eox_s2', 'opentopomap', 'esri_street', 'procedural_terrain'],
    primaryBuildingSource: 'auto_priority',
    fallbackBuildingSource: 'curated_city_3d',
    hasLive3dPriority: true,
    description: '雪梨／奧克蘭港灣與沿海都市圈 3D 建築優先載入。',
  },
  {
    id: 'global_default',
    name: '全球通用底線規則（Global Default）',
    shortName: '全球底線',
    minLat: -90,
    maxLat: 90,
    minLon: -180,
    maxLon: 180,
    priority: 0,
    primaryMapSource: 'arcgis_imagery',
    fallbackMapSources: ['eox_s2', 'esri_street', 'opentopomap', 'procedural_terrain'],
    primaryBuildingSource: 'auto_priority',
    fallbackBuildingSource: 'procedural_3d',
    hasLive3dPriority: true,
    description: '覆蓋地球全經緯度的通用底線規則：自動優先 3D 建築，無覆蓋區平滑退回程序化地形。',
  },
];

export const OPEN_MAP_SOURCE_LIST: OpenMapSourceMeta[] = Object.values(OPEN_MAP_SOURCES);
export const OPEN_BUILDING_SOURCE_LIST: OpenBuildingSourceMeta[] = Object.values(OPEN_BUILDING_SOURCES);

export function normalizeGeoCoords(latDeg: number, lonDeg: number): { lat: number; lon: number } {
  const safeLat = Math.max(-90, Math.min(90, Number.isFinite(latDeg) ? latDeg : 25.08));
  const rawLon = Number.isFinite(lonDeg) ? lonDeg : 121.23;
  const normLon = ((((rawLon + 180) % 360) + 360) % 360) - 180;
  return { lat: safeLat, lon: normLon };
}

export function matchesRegionRule(
  latDeg: number,
  lonDeg: number,
  rule: GeoBoundingBoxRegionRule
): boolean {
  const { lat, lon } = normalizeGeoCoords(latDeg, lonDeg);
  if (lat < rule.minLat || lat > rule.maxLat) return false;
  if (rule.minLon <= rule.maxLon) {
    return lon >= rule.minLon && lon <= rule.maxLon;
  }
  // Support antimeridian-crossing custom bounding boxes (e.g., 170 .. -170)
  return lon >= rule.minLon || lon <= rule.maxLon;
}

export function resolveRegionRule(
  latDeg: number,
  lonDeg: number,
  customRules: GeoBoundingBoxRegionRule[] = GLOBAL_MAP_REGION_RULES
): GeoBoundingBoxRegionRule {
  let best: GeoBoundingBoxRegionRule | null = null;
  for (let i = 0; i < customRules.length; i++) {
    const r = customRules[i];
    if (!matchesRegionRule(latDeg, lonDeg, r)) continue;
    if (!best || r.priority > best.priority) {
      best = r;
    }
  }
  if (best) return best;
  const fallback =
    customRules.find((r) => r.id === 'global_default') ||
    GLOBAL_MAP_REGION_RULES[GLOBAL_MAP_REGION_RULES.length - 1];
  return fallback;
}

export function getMapSourceUrl(
  sourceId: OpenMapSourceId,
  z: number,
  x: number,
  y: number
): string | null {
  const meta = OPEN_MAP_SOURCES[sourceId] ?? OPEN_MAP_SOURCES.arcgis_imagery;
  return meta.buildTileUrl(z, x, y);
}

export function getTileFallbackChain(
  primarySourceId: OpenMapSourceId,
  regionFallbacks?: OpenMapSourceId[]
): OpenMapSourceId[] {
  const seen = new Set<OpenMapSourceId>();
  const chain: OpenMapSourceId[] = [];
  const pushUnique = (id: OpenMapSourceId | undefined) => {
    if (!id || seen.has(id) || !OPEN_MAP_SOURCES[id]) return;
    seen.add(id);
    chain.push(id);
  };
  pushUnique(primarySourceId);
  if (regionFallbacks) {
    for (const id of regionFallbacks) pushUnique(id);
  }
  const primaryMeta = OPEN_MAP_SOURCES[primarySourceId];
  if (primaryMeta) {
    for (const id of primaryMeta.fallbackOrder) pushUnique(id);
  }
  pushUnique('procedural_terrain');
  return chain;
}

export function resolveEffectiveMapConfig(
  latDeg: number,
  lonDeg: number,
  prefs: MapSourcePreferences = DEFAULT_MAP_SOURCE_PREFS,
  customRules: GeoBoundingBoxRegionRule[] = GLOBAL_MAP_REGION_RULES
): EffectiveMapSourceConfig {
  const region = resolveRegionRule(latDeg, lonDeg, customRules);
  const mode: MapSourceSelectionMode = prefs.mode === 'manual' ? 'manual' : 'auto';

  const activeMapSource: OpenMapSourceId =
    mode === 'manual' && OPEN_MAP_SOURCES[prefs.manualMapSource]
      ? prefs.manualMapSource
      : region.primaryMapSource;
  const activeMapMeta = OPEN_MAP_SOURCES[activeMapSource];
  const mapFallbackChain = getTileFallbackChain(
    activeMapSource,
    mode === 'auto' ? region.fallbackMapSources : activeMapMeta.fallbackOrder
  );

  const activeBuildingSource: OpenBuildingSourceId =
    mode === 'manual' && OPEN_BUILDING_SOURCES[prefs.manualBuildingSource]
      ? prefs.manualBuildingSource
      : region.primaryBuildingSource;
  const activeBuildingMeta = OPEN_BUILDING_SOURCES[activeBuildingSource];
  const buildingFallbackSource =
    mode === 'auto' ? region.fallbackBuildingSource : activeBuildingMeta.fallbackSource;

  return {
    mode,
    region,
    activeMapSource,
    activeMapMeta,
    mapFallbackChain,
    activeBuildingSource,
    activeBuildingMeta,
    buildingFallbackSource,
    prioritize3dBuildings: activeBuildingMeta.prioritizesLive3d,
  };
}

export function isValidOpenMapSourceId(val: unknown): val is OpenMapSourceId {
  return typeof val === 'string' && val in OPEN_MAP_SOURCES;
}

export function isValidOpenBuildingSourceId(val: unknown): val is OpenBuildingSourceId {
  return typeof val === 'string' && val in OPEN_BUILDING_SOURCES;
}

export function sanitizeMapSourcePreferences(raw: unknown): MapSourcePreferences {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_MAP_SOURCE_PREFS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    mode: obj.mode === 'manual' ? 'manual' : 'auto',
    manualMapSource: isValidOpenMapSourceId(obj.manualMapSource)
      ? obj.manualMapSource
      : DEFAULT_MAP_SOURCE_PREFS.manualMapSource,
    manualBuildingSource: isValidOpenBuildingSourceId(obj.manualBuildingSource)
      ? obj.manualBuildingSource
      : DEFAULT_MAP_SOURCE_PREFS.manualBuildingSource,
  };
}

export function loadMapSourcePreferences(storage?: {
  getItem: (key: string) => string | null;
}): MapSourcePreferences {
  try {
    const store =
      storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store) return { ...DEFAULT_MAP_SOURCE_PREFS };
    const raw = store.getItem(MAP_SOURCE_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_MAP_SOURCE_PREFS };
    return sanitizeMapSourcePreferences(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_MAP_SOURCE_PREFS };
  }
}

export function saveMapSourcePreferences(
  prefs: MapSourcePreferences,
  storage?: { setItem: (key: string, val: string) => void }
): void {
  try {
    const store =
      storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    if (!store) return;
    store.setItem(
      MAP_SOURCE_PREFS_STORAGE_KEY,
      JSON.stringify(sanitizeMapSourcePreferences(prefs))
    );
  } catch {
    // ignore quota / storage sandbox issues
  }
}
