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

/**
 * Minimal ArcGIS World Imagery tile URL builder for the low-res (z=2) global sphere backdrop.
 * All full multi-provider tile routing lives in `src/data/openSourceMapCatalog.ts`.
 */
export function getArcGisSatelliteTileUrl(z: number, x: number, y: number): string {
  const clampedZ = Math.max(0, Math.min(17, Math.floor(z)));
  const n = Math.pow(2, clampedZ);
  const wx = wrapSlippyTileX(Math.floor(x), clampedZ);
  const cy = Math.max(0, Math.min(n - 1, Math.floor(y)));
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${clampedZ}/${cy}/${wx}`;
}
