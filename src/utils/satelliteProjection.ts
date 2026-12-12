const MAX_MERCATOR_LAT = 85.05112878;

export interface MercatorTileSlice {
  tileY: number;
  srcY: number;
}

/**
 * Maps an equirectangular canvas row `py` (0 = 90°N, canvasHeight = 90°S)
 * to Web Mercator slippy tile Y index and 256px tile pixel row `srcY`.
 * Returns null inside polar caps (|lat| > 85.0511°), preserving base polar ice.
 */
export function equirectangularRowToMercatorTile(
  py: number,
  canvasHeight: number,
  zoom: number = 2,
  tilePixelSize: number = 256
): MercatorTileSlice | null {
  if (canvasHeight <= 0 || py < 0 || py >= canvasHeight) return null;
  const latDeg = 90 - ((py + 0.5) / canvasHeight) * 180;
  if (Math.abs(latDeg) > MAX_MERCATOR_LAT) return null;

  const latRad = (latDeg * Math.PI) / 180;
  const n = Math.pow(2, zoom);
  const vMerc =
    (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2;
  const clampedV = Math.max(0, Math.min(0.999999, vMerc));
  const globalTileY = clampedV * n;
  const tileY = Math.min(n - 1, Math.max(0, Math.floor(globalTileY)));
  const srcY = Math.min(
    tilePixelSize - 1,
    Math.max(0, Math.floor((globalTileY - tileY) * tilePixelSize))
  );

  return { tileY, srcY };
}

/**
 * Converts geographic (lat, lon) into continuous Slippy Map tile coordinates at zoom `z`.
 */
export function latLonToSlippyFloat(
  latDeg: number,
  lonDeg: number,
  zoom: number
): { x: number; y: number } {
  const n = Math.pow(2, zoom);
  const clampedLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, latDeg));
  const latRad = (clampedLat * Math.PI) / 180;
  const x = ((lonDeg + 180) / 360) * n;
  const y =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return {
    x: ((x % n) + n) % n,
    y: Math.max(0, Math.min(n - 0.0001, y)),
  };
}

/**
 * Normalizes a slippy tile X index into [0, 2^zoom - 1] across the antimeridian.
 */
export function wrapSlippyTileX(tileX: number, zoom: number): number {
  const n = Math.pow(2, zoom);
  return ((tileX % n) + n) % n;
}

export function getOpenMapTileUrl(
  sourceId:
    | 'arcgis_imagery'
    | 'eox_s2'
    | 'esri_street'
    | 'esri_dark'
    | 'osm_standard'
    | 'opentopomap'
    | 'carto_voyager'
    | 'carto_dark'
    | 'procedural_terrain',
  z: number,
  x: number,
  y: number
): string | null {
  const maxZ =
    sourceId === 'opentopomap'
      ? 16
      : sourceId === 'eox_s2'
      ? 14
      : sourceId === 'esri_dark'
      ? 16
      : 17;
  const clampedZ = Math.max(0, Math.min(maxZ, Math.floor(z)));
  const n = Math.pow(2, clampedZ);
  const wx = wrapSlippyTileX(Math.floor(x), clampedZ);
  const cy = Math.max(0, Math.min(n - 1, Math.floor(y)));
  switch (sourceId) {
    case 'arcgis_imagery':
      return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${clampedZ}/${cy}/${wx}`;
    case 'eox_s2':
      return `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2020_3857/default/g/${clampedZ}/${cy}/${wx}.jpg`;
    case 'esri_street':
      return `https://services.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${clampedZ}/${cy}/${wx}`;
    case 'esri_dark':
      return `https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/${clampedZ}/${cy}/${wx}`;
    case 'osm_standard':
      return `https://tile.openstreetmap.org/${clampedZ}/${wx}/${cy}.png`;
    case 'opentopomap':
      return `https://tile.opentopomap.org/${clampedZ}/${wx}/${cy}.png`;
    case 'carto_voyager':
      return `https://basemaps.cartocdn.com/rastertiles/voyager/${clampedZ}/${wx}/${cy}.png`;
    case 'carto_dark':
      return `https://basemaps.cartocdn.com/rastertiles/dark_all/${clampedZ}/${wx}/${cy}.png`;
    case 'procedural_terrain':
      return null;
  }
}

export function getArcGisSatelliteTileUrl(z: number, x: number, y: number): string {
  return getOpenMapTileUrl('arcgis_imagery', z, x, y)!;
}
