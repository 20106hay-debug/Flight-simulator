import * as THREE from 'three';
import { AirportInfo } from '../types/geofs';

export interface SlippyTileBounds {
  west: number;
  east: number;
  north: number;
  south: number;
}

export function latLonToTileXY(latDeg: number, lonDeg: number, zoom: number): { x: number; y: number } {
  const n = 1 << zoom;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, latDeg));
  const latRad = clampedLat * THREE.MathUtils.DEG2RAD;
  const rawX = Math.floor(((lonDeg + 180) / 360) * n);
  const x = ((rawX % n) + n) % n;
  const rawY = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  const y = Math.max(0, Math.min(n - 1, rawY));
  return { x, y };
}

export function tileXYToBounds(zoom: number, x: number, y: number): SlippyTileBounds {
  const n = 1 << zoom;
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const northRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n)));
  const southRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n)));
  return {
    west,
    east,
    north: northRad * THREE.MathUtils.RAD2DEG,
    south: southRad * THREE.MathUtils.RAD2DEG,
  };
}

export function hash2D(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

// Procedural mountain / ridgeline elevation with smooth flattening around global airport runways
// Uses C1-smooth ridge profiles so physics wheel/slope normals match rendered terrain triangles cleanly.
export function sampleProceduralTerrainElevation(
  latDeg: number,
  lonDeg: number,
  airports: AirportInfo[]
): number {
  let airportFlatten = 1.0;
  const cosLat = Math.max(0.2, Math.cos(latDeg * THREE.MathUtils.DEG2RAD));
  for (let i = 0; i < airports.length; i++) {
    const apt = airports[i];
    const dLat = Math.abs(latDeg - apt.lat);
    if (dLat > 0.075) continue;
    const dLon = Math.abs(lonDeg - apt.lon) * cosLat;
    if (dLon > 0.075) continue;
    const approxMeters = Math.hypot(dLat, dLon) * 111320;
    if (approxMeters < 3800) {
      return 0;
    }
    if (approxMeters < 7200) {
      const t = (approxMeters - 3800) / 3400;
      const smooth = t * t * (3 - 2 * t);
      if (smooth < airportFlatten) airportFlatten = smooth;
    }
  }

  const sx = lonDeg * 9.5;
  const sy = latDeg * 9.5;
  const broad = valueNoise2D(sx * 0.45, sy * 0.45);
  const r1Raw = valueNoise2D(sx * 1.4, sy * 1.4) * 2.0 - 1.0;
  const r2Raw = valueNoise2D(sx * 3.1 + 17.3, sy * 3.1 - 9.1) * 2.0 - 1.0;
  const ridge1 = 1.0 - Math.sqrt(r1Raw * r1Raw + 0.008);
  const ridge2 = 1.0 - Math.sqrt(r2Raw * r2Raw + 0.008);
  const landMask = Math.max(0, (broad - 0.34) / 0.66);
  const rawMeters = landMask * (180 + ridge1 * 520 + ridge2 * 240);
  return rawMeters * airportFlatten;
}
