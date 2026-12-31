import * as THREE from 'three';
import { EARTH_RADIUS, ATMOSPHERE_ALTITUDE_METERS } from '../physics/flightModel';
import { latLonToVector3, buildSurfaceHeadingQuaternion } from './runwayModel';
import { DroneTarget, WaypointRing } from '../types/flight';
import {
  CLOUD_SHADOW_GLSL_FUNCTIONS,
  CLOUD_SHADOW_GLSL_UNIFORMS,
  computeCloudShadowStrength,
  createCloudDetailNoiseTexture,
} from './cloudShadowShader';
import {
  equirectangularRowToMercatorTile,
  getArcGisSatelliteTileUrl,
} from '../utils/satelliteProjection';
import {
  loadSatelliteAbMode,
  resolveSatelliteTileRoute,
} from '../utils/satelliteAbBenchmark';
import { OCEAN_WATER_GLSL_HELPERS } from './oceanWater';

let cachedEmptyCloudShadowTex: THREE.DataTexture | null = null;
function getFallbackCloudShadowTex(): THREE.DataTexture {
  if (!cachedEmptyCloudShadowTex) {
    cachedEmptyCloudShadowTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    cachedEmptyCloudShadowTex.needsUpdate = true;
  }
  return cachedEmptyCloudShadowTex;
}

// Map (lonDeg, latDeg) onto 4096x2048 equirectangular canvas pixels
function geoToPx(latDeg: number, lonDeg: number, width: number, height: number): [number, number] {
  const x = ((lonDeg + 180) / 360) * width;
  const y = ((90 - latDeg) / 180) * height;
  return [x, y];
}

function earthRand(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function drawGeoPolygon(
  ctx: CanvasRenderingContext2D,
  coords: [number, number][], // [lat, lon]
  width: number,
  height: number,
  fill: string
) {
  if (coords.length < 3) return;
  ctx.fillStyle = fill;
  ctx.beginPath();
  // Subdivide coastline segments with deterministic organic fjord/cape perturbation
  const pts: [number, number][] = [];
  for (let i = 0; i < coords.length; i++) {
    const [latA, lonA] = coords[i];
    const [latB, lonB] = coords[(i + 1) % coords.length];
    pts.push([latA, lonA]);
    for (let s = 1; s <= 3; s++) {
      const t = s / 4;
      const jitterLat = (earthRand(latA * 13 + lonB * 7 + s) - 0.5) * 1.4;
      const jitterLon = (earthRand(lonA * 17 + latB * 11 + s) - 0.5) * 1.8;
      pts.push([
        latA + (latB - latA) * t + jitterLat,
        lonA + (lonB - lonA) * t + jitterLon,
      ]);
    }
  }
  pts.forEach(([lat, lon], idx) => {
    const [px, py] = geoToPx(lat, lon, width, height);
    if (idx === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.closePath();
  ctx.fill();
}

// Generate 2048x1024 photorealistic Earth Texture with bathymetric ocean depths, organic coastlines & biome gradients
export function createProceduralEarthTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 1024;
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d')!;

  // Deep bathymetric ocean gradient
  const oceanGrad = ctx.createLinearGradient(0, 0, 0, height);
  oceanGrad.addColorStop(0, '#07162b');
  oceanGrad.addColorStop(0.25, '#092442');
  oceanGrad.addColorStop(0.5, '#0a3357');
  oceanGrad.addColorStop(0.75, '#092442');
  oceanGrad.addColorStop(1, '#071426');
  ctx.fillStyle = oceanGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle deep-ocean ridges & current shading
  for (let i = 0; i < 65; i++) {
    const px = earthRand(i * 5 + 1) * width;
    const py = 120 + earthRand(i * 5 + 2) * (height - 240);
    const rx = 60 + earthRand(i * 5 + 3) * 160;
    const ry = 25 + earthRand(i * 5 + 4) * 70;
    const g = ctx.createRadialGradient(px, py, 0, px, py, rx);
    g.addColorStop(0, i % 2 === 0 ? 'rgba(18, 86, 128, 0.22)' : 'rgba(5, 20, 42, 0.24)');
    g.addColorStop(1, 'rgba(10, 40, 75, 0)');
    ctx.fillStyle = g;
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(1, ry / rx);
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Feathered shallow turquoise coastal shelves around major regions
  const shelfPatches: [number, number, number, number][] = [
    [24, 120, 145, 115], // East China Sea / Taiwan
    [35, 138, 130, 100], // Japan coast
    [1, 104, 170, 115],  // Maritime SE Asia
    [52, 0, 145, 95],    // North Sea / UK
    [38, -75, 135, 95],  // US East Coast
    [25, 55, 115, 75],   // Persian Gulf
    [-33, 151, 95, 70],  // SE Australia
  ];
  for (const [lat, lon, rx, ry] of shelfPatches) {
    const [px, py] = geoToPx(lat, lon, width, height);
    const g = ctx.createRadialGradient(px, py, rx * 0.15, px, py, rx);
    g.addColorStop(0, 'rgba(24, 108, 142, 0.72)');
    g.addColorStop(0.65, 'rgba(18, 82, 118, 0.35)');
    g.addColorStop(1, 'rgba(10, 45, 78, 0)');
    ctx.fillStyle = g;
    ctx.save();
    ctx.translate(px, py);
    ctx.scale(1, ry / rx);
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // North America
  drawGeoPolygon(
    ctx,
    [
      [70, -162], [70, -135], [68, -95], [62, -75], [52, -55], [44, -66], [40, -73],
      [30, -81], [25, -80], [29, -90], [26, -97], [19, -96], [14, -84], [8, -78],
      [15, -93], [22, -106], [32, -117], [38, -123], [48, -125], [58, -137], [60, -150], [64, -166],
    ],
    width,
    height,
    '#2c572b'
  );

  // Greenland
  drawGeoPolygon(
    ctx,
    [[82, -35], [76, -18], [68, -28], [60, -44], [66, -54], [76, -68], [81, -55]],
    width,
    height,
    '#d8e6f2'
  );

  // South America
  drawGeoPolygon(
    ctx,
    [
      [11, -74], [10, -62], [5, -52], [-5, -35], [-16, -39], [-24, -45], [-35, -55],
      [-46, -66], [-55, -67], [-52, -74], [-40, -74], [-22, -70], [-12, -77], [-2, -81], [6, -78],
    ],
    width,
    height,
    '#235426'
  );

  // Europe
  drawGeoPolygon(
    ctx,
    [
      [71, 28], [68, 45], [60, 58], [47, 40], [42, 28], [38, 22], [40, 15], [43, 5],
      [36, -6], [43, -9], [48, -4], [53, 5], [58, 8], [64, 10],
    ],
    width,
    height,
    '#376533'
  );

  // UK & Ireland
  drawGeoPolygon(
    ctx,
    [[58.5, -5], [57, -2], [53, 1.5], [50.2, -5.2], [54, -4.5]],
    width,
    height,
    '#3d6e37'
  );

  // Africa
  drawGeoPolygon(
    ctx,
    [
      [36, -6], [37, 10], [31, 32], [22, 37], [12, 51], [2, 45], [-10, 40], [-26, 33],
      [-34, 20], [-25, 14], [-10, 13], [4, 9], [5, -8], [14, -17], [26, -14],
    ],
    width,
    height,
    '#556633'
  );

  // Asia
  drawGeoPolygon(
    ctx,
    [
      [73, 60], [74, 105], [70, 145], [66, 174], [58, 162], [53, 141], [42, 131],
      [35, 129], [39, 121], [31, 122], [23, 117], [20, 107], [12, 109], [2, 103.5],
      [8, 98], [16, 96], [22, 91], [15, 80], [8, 77], [23, 68], [25, 56], [13, 45],
      [30, 34], [36, 35], [41, 29], [46, 48], [60, 58],
    ],
    width,
    height,
    '#325e2e'
  );

  // Taiwan (exact geo footprint)
  drawGeoPolygon(
    ctx,
    [[25.3, 121.5], [24.5, 121.85], [22.0, 120.85], [22.8, 120.2], [24.2, 120.5], [25.15, 121.2]],
    width,
    height,
    '#3c7435'
  );

  // Japan Archipelago
  drawGeoPolygon(
    ctx,
    [[45.2, 141.8], [43.2, 145.5], [40.8, 141.5], [38.2, 141.0], [35.4, 140.4], [34.2, 136.5], [31.5, 130.6], [33.8, 130.0], [37.0, 136.8], [41.5, 140.0]],
    width,
    height,
    '#3a7135'
  );

  // Indonesia / Borneo / New Guinea
  drawGeoPolygon(ctx, [[5.5, 95.3], [1.2, 104.2], [-6.5, 106], [-8.5, 115], [-6.0, 105.5]], width, height, '#265928');
  drawGeoPolygon(ctx, [[6.5, 116], [1.5, 118], [-3.2, 115], [-2.5, 110], [2.5, 109.5]], width, height, '#265928');
  drawGeoPolygon(ctx, [[-1.5, 131], [-4.5, 141], [-9.5, 148], [-6.5, 146], [-2.5, 138]], width, height, '#295d2b');

  // Australia
  drawGeoPolygon(
    ctx,
    [
      [-12, 131], [-12, 142], [-20, 149], [-28, 153.5], [-37.5, 150], [-38, 141],
      [-34, 135], [-33, 121], [-34, 115], [-22, 114], [-15, 124],
    ],
    width,
    height,
    '#8e6534'
  );

  // Soft Radial Desert Belts (Sahara, Arabian, Gobi, Central Australia)
  const deserts: [number, number, number, number, number][] = [
    [23, 13, 225, 82, -0.05],   // Sahara
    [24, 46, 95, 55, 0.25],     // Arabian Peninsula
    [41, 95, 140, 52, -0.1],    // Gobi
    [-25, 132, 105, 50, 0.05],  // Australian Outback
    [33, -110, 68, 45, 0.3],    // Southwest US / Sonora
  ];
  for (const [lat, lon, rx, ry, rot] of deserts) {
    const [px, py] = geoToPx(lat, lon, width, height);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, rx * 0.12, 0, 0, rx);
    g.addColorStop(0, 'rgba(202, 172, 116, 0.94)');
    g.addColorStop(0.65, 'rgba(176, 146, 95, 0.65)');
    g.addColorStop(1, 'rgba(140, 120, 80, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Feathered Mountain Ridge Snow Highlights (Himalayas, Rockies, Andes, Alps)
  const ridges: [number, number, number, number, number][] = [
    [32, 86, 115, 36, 0.22],   // Tibetan Plateau / Himalayas
    [46, 10, 44, 16, 0.1],     // European Alps
    [45, -112, 38, 105, -0.25],// Rockies
    [-20, -69, 28, 135, 0.1],  // Andes
  ];
  for (const [lat, lon, rx, ry, rot] of ridges) {
    const [px, py] = geoToPx(lat, lon, width, height);
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(rot);
    ctx.scale(1, ry / rx);
    const g = ctx.createRadialGradient(0, 0, rx * 0.06, 0, 0, rx);
    g.addColorStop(0, 'rgba(235, 243, 250, 0.92)');
    g.addColorStop(0.55, 'rgba(148, 162, 175, 0.55)');
    g.addColorStop(1, 'rgba(90, 100, 95, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Organic micro-biome speckles over land for orbital surface texture richness
  for (let i = 0; i < 1200; i++) {
    const px = earthRand(i * 11 + 3) * width;
    const py = 70 + earthRand(i * 11 + 7) * (height - 140);
    const r = 4 + earthRand(i * 11 + 13) * 16;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(20, 48, 22, 0.12)' : 'rgba(180, 196, 150, 0.08)';
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Polar ice caps (feathered Arctic & Antarctica)
  const arcticGrad = ctx.createLinearGradient(0, 0, 0, height * 0.06);
  arcticGrad.addColorStop(0, '#eef6ff');
  arcticGrad.addColorStop(1, 'rgba(238, 246, 255, 0)');
  ctx.fillStyle = arcticGrad;
  ctx.fillRect(0, 0, width, Math.round(height * 0.06));

  const antGrad = ctx.createLinearGradient(0, height * 0.89, 0, height);
  antGrad.addColorStop(0, 'rgba(238, 246, 255, 0)');
  antGrad.addColorStop(0.25, '#eef6ff');
  antGrad.addColorStop(1, '#ffffff');
  ctx.fillStyle = antGrad;
  ctx.fillRect(0, Math.round(height * 0.89), width, Math.round(height * 0.11));

  // Subtle aviation lat/lon graticule
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.lineWidth = 1;
  for (let lat = -75; lat <= 75; lat += 15) {
    const [, py] = geoToPx(lat, 0, width, height);
    ctx.beginPath();
    ctx.moveTo(0, py);
    ctx.lineTo(width, py);
    ctx.stroke();
  }
  for (let lon = -165; lon <= 165; lon += 15) {
    const [px] = geoToPx(0, lon, width, height);
    ctx.beginPath();
    ctx.moveTo(px, 0);
    ctx.lineTo(px, height);
    ctx.stroke();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = 8;

  // [BUILTIN-SATELLITE-ISOLATED] Asynchronously upgrade base canvas with global satellite imagery (z=2, 16 CORS tiles)
  // reprojected from Web Mercator to equirectangular coordinates. Respects active A/B mode so custom_api never leaks built-in tiles.
  if (typeof Image !== 'undefined') {
    let textureDisposed = false;
    const pendingImages: HTMLImageElement[] = [];
    texture.addEventListener('dispose', () => {
      textureDisposed = true;
      for (const pending of pendingImages) {
        pending.onload = null;
        pending.onerror = null;
        pending.src = '';
      }
      pendingImages.length = 0;
    });

    const abMode = loadSatelliteAbMode();
    const zoom = 2;
    const gridCount = 4; // 2^2
    const tileColsWidth = width / gridCount;
    const rowMap = new Array<{ tileY: number; srcY: number } | null>(height);
    for (let py = 0; py < height; py++) {
      rowMap[py] = equirectangularRowToMercatorTile(py, height, zoom, 256);
    }

    for (let ty = 0; ty < gridCount; ty++) {
      for (let tx = 0; tx < gridCount; tx++) {
        const route = resolveSatelliteTileRoute({
          abMode,
          sourceId: 'arcgis_imagery',
          z: zoom,
          x: tx,
          y: ty,
          builtInUrl: getArcGisSatelliteTileUrl(zoom, tx, ty),
        });
        if (!route.url) continue;
        const img = new Image();
        img.crossOrigin = 'anonymous';
        pendingImages.push(img);
        img.onload = () => {
          if (textureDisposed) return;
          const imgW = img.naturalWidth || 256;
          const imgH = img.naturalHeight || 256;
          const scaleY = imgH / 256;
          const destX = tx * tileColsWidth;
          for (let py = 0; py < height; py++) {
            const slice = rowMap[py];
            if (!slice || slice.tileY !== ty) continue;
            const sy = Math.min(imgH - 1, Math.floor(slice.srcY * scaleY));
            ctx.drawImage(img, 0, sy, imgW, 1, destX, py, tileColsWidth, 1);
          }
          texture.needsUpdate = true;
          const idx = pendingImages.indexOf(img);
          if (idx !== -1) pendingImages.splice(idx, 1);
        };
        img.onerror = () => {
          const idx = pendingImages.indexOf(img);
          if (idx !== -1) pendingImages.splice(idx, 1);
        };
        img.src = route.url;
      }
    }
  }

  return texture;
}

// Generate repeating procedural terrain micro-relief bump texture
export function createProceduralBumpTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 512, 512);

  for (let i = 0; i < 1800; i++) {
    const x = Math.random() * 512;
    const y = Math.random() * 512;
    const r = 4 + Math.random() * 18;
    const shade = Math.round(105 + Math.random() * 50);
    ctx.fillStyle = `rgba(${shade}, ${shade}, ${shade}, 0.25)`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(24, 12);
  return texture;
}

// Deterministic seeded PRNG for consistent seamless fractal cloud generation
function cloudNoiseRand(seed: number): number {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

// Generate seamless tileable multi-octave fractal Clouds Texture
export function createProceduralCloudsTexture(): THREE.Texture {
  if (typeof document === 'undefined') {
    const fallback = new THREE.DataTexture(new Uint8Array([255, 255, 255, 180]), 1, 1);
    fallback.wrapS = THREE.RepeatWrapping;
    fallback.wrapT = THREE.RepeatWrapping;
    fallback.needsUpdate = true;
    return fallback;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 2048;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d')!;
  const w = canvas.width;
  const h = canvas.height;

  ctx.clearRect(0, 0, w, h);

  const paintSoftPuff = (cx: number, cy: number, rx: number, ry: number, rot: number, alpha: number) => {
    // Polar taper prevents harsh pinch or clipping if vertical wind V wraps near 0/1
    const polarFade = Math.sin((Math.max(24, Math.min(h - 24, cy)) / h) * Math.PI);
    const effAlpha = Math.max(0.01, Math.min(0.85, alpha * Math.pow(polarFade, 0.55)));

    for (const wrapX of [-w, 0, w]) {
      const px = cx + wrapX;
      if (px + rx < -40 || px - rx > w + 40) continue;
      ctx.save();
      ctx.translate(px, cy);
      ctx.rotate(rot);
      ctx.scale(1, ry / Math.max(1, rx));
      const grad = ctx.createRadialGradient(0, 0, rx * 0.08, 0, 0, rx);
      grad.addColorStop(0, `rgba(255, 255, 255, ${effAlpha.toFixed(3)})`);
      grad.addColorStop(0.45, `rgba(250, 252, 255, ${(effAlpha * 0.58).toFixed(3)})`);
      grad.addColorStop(0.78, `rgba(240, 246, 255, ${(effAlpha * 0.18).toFixed(3)})`);
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, rx, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  };

  // Layer 1: Broad synoptic moisture fronts & subtropical convergence bands
  for (let band = 0; band < 7; band++) {
    const startX = cloudNoiseRand(band * 13 + 1) * w;
    const baseY = h * (0.18 + cloudNoiseRand(band * 13 + 2) * 0.64);
    const dir = band % 2 === 0 ? 1 : -1;
    for (let s = 0; s < 36; s++) {
      const t = s / 36;
      const px = (startX + t * 760) % w;
      const py = baseY + Math.sin(t * Math.PI * 1.6 + band) * 68 * dir;
      const rx = 55 + cloudNoiseRand(band * 97 + s * 3) * 110;
      const ry = 26 + cloudNoiseRand(band * 97 + s * 3 + 1) * 52;
      const rot = dir * 0.35 + (cloudNoiseRand(band * 97 + s * 3 + 2) - 0.5) * 0.5;
      paintSoftPuff(px, py, rx, ry, rot, 0.16 + cloudNoiseRand(band * 41 + s) * 0.14);
    }
  }

  // Layer 2: Multi-scale cumulus clusters (mid-level billowing puffs)
  for (let i = 0; i < 420; i++) {
    const cx = cloudNoiseRand(i * 7 + 11) * w;
    const cy = 72 + cloudNoiseRand(i * 7 + 12) * (h - 144);
    const rx = 26 + cloudNoiseRand(i * 7 + 13) * 86;
    const ry = 14 + cloudNoiseRand(i * 7 + 14) * 38;
    const rot = (cloudNoiseRand(i * 7 + 15) - 0.5) * 0.7;
    const alpha = 0.14 + cloudNoiseRand(i * 7 + 16) * 0.24;
    paintSoftPuff(cx, cy, rx, ry, rot, alpha);
  }

  // Layer 3: Extratropical cyclone comma systems
  const cyclones: [number, number, number][] = [
    [620, 390, 1],
    [1480, 610, -1],
    [1040, 290, 1],
  ];
  for (let c = 0; c < cyclones.length; c++) {
    const [sx, sy, spin] = cyclones[c];
    for (let arm = 0; arm < 3; arm++) {
      for (let step = 0; step < 28; step++) {
        const a = arm * ((Math.PI * 2) / 3) + step * 0.17 * spin;
        const r = 14 + step * 8.5;
        const px = sx + Math.cos(a) * r * 1.35;
        const py = sy + Math.sin(a) * r * 0.72;
        const puffR = 24 + (1 - step / 28) * 34 + cloudNoiseRand(c * 100 + arm * 30 + step) * 18;
        paintSoftPuff(px, py, puffR * 1.3, puffR * 0.75, a + 0.4, 0.19);
      }
    }
  }

  // Layer 4: High-altitude wispy cirrus streaks & bright convective tops
  for (let i = 0; i < 240; i++) {
    const cx = cloudNoiseRand(i * 11 + 501) * w;
    const cy = 64 + cloudNoiseRand(i * 11 + 502) * (h - 128);
    const rx = 38 + cloudNoiseRand(i * 11 + 503) * 95;
    const ry = 6 + cloudNoiseRand(i * 11 + 504) * 13;
    const rot = (cloudNoiseRand(i * 11 + 505) - 0.5) * 0.28;
    paintSoftPuff(cx, cy, rx, ry, rot, 0.10 + cloudNoiseRand(i * 11 + 506) * 0.14);
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

export interface CloudWeatherInput {
  cloudDensity?: number;
  overcastDim?: number;
  stormDarkness?: number;
  lightningFlash?: number;
  snowCover?: number;
  precipFogFactor?: number;
  detailWindUv?: { u: number; v: number };
  lightingState?: AtmosphereLightingState;
}

export interface AtmosphereLightingInput {
  earthUp: { x: number; y: number; z: number };
  timeOfDay: 'noon' | 'sunset' | 'night';
  cloudDensity?: number;
  overcastDim?: number;
  stormDarkness?: number;
  snowCover?: number;
  precipFogFactor?: number;
  lightningFlash?: number;
  altitudeMeters?: number;
  isMap3d?: boolean;
}

export interface AtmosphereLightingState {
  sunDir: { x: number; y: number; z: number };
  sunElevationCos: number;
  sunColorHex: string;
  sunIntensity: number;
  hemiSkyColorHex: string;
  hemiGroundColorHex: string;
  hemiIntensity: number;
  ambientIntensity: number;
  environmentIntensity: number;
  zenithColorHex: string;
  midSkyColorHex: string;
  horizonColorHex: string;
  sunGlowColorHex: string;
  cloudLitColorHex: string;
  cloudShadeColorHex: string;
  cloudSilverColorHex: string;
  hazeColorHex: string;
  fogDensity: number;
  nightFactor: number;
  daylightFactor: number;
  runwayNightMix: number;
  runwayFogBoost: number;
  spaceRatio: number;
}

const _atmoColA = new THREE.Color();
const _atmoColB = new THREE.Color();
const _atmoUp = new THREE.Vector3();
const _atmoNorth = new THREE.Vector3();
const _atmoEast = new THREE.Vector3();
const _atmoSun = new THREE.Vector3();

function lerpHex(baseHex: string, targetHex: string, t: number): string {
  _atmoColA.set(baseHex);
  if (t > 0.0001) {
    _atmoColB.set(targetHex);
    _atmoColA.lerp(_atmoColB, Math.max(0, Math.min(1, t)));
  }
  return `#${_atmoColA.getHexString()}`;
}

function clampAtmo01(v: number | undefined): number {
  if (v === undefined || !Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

/**
 * Pure single-source-of-truth atmospheric lighting & color solver.
 * Synchronizes directional sun vector (in local Earth-tangent frame), key/hemisphere/ambient
 * PBR lighting, SkyDome scattering stops, volumetric cloud colors, terrain aerial haze,
 * and low-visibility runway lighting boost across Noon / Sunset / Night and all weather states.
 */
export function computeAtmosphereLightingState(input: AtmosphereLightingInput): AtmosphereLightingState {
  _atmoUp.set(input.earthUp.x, input.earthUp.y, input.earthUp.z);
  if (_atmoUp.lengthSq() < 1e-8) {
    _atmoUp.set(0, 1, 0);
  } else {
    _atmoUp.normalize();
  }

  // Build local East / North tangent frame so sunset & noon sun elevations behave identically at every lat/lon
  _atmoNorth.set(0, 1, 0).addScaledVector(_atmoUp, -_atmoUp.y);
  if (_atmoNorth.lengthSq() < 1e-6) {
    _atmoNorth.set(0, 0, -1);
  } else {
    _atmoNorth.normalize();
  }
  _atmoEast.crossVectors(_atmoNorth, _atmoUp).normalize();

  const cloudDensity = clampAtmo01(input.cloudDensity ?? 0.35);
  const overcastDim = clampAtmo01(input.overcastDim);
  const stormDark = clampAtmo01(input.stormDarkness);
  const snowCover = clampAtmo01(input.snowCover);
  const precipFog = clampAtmo01(input.precipFogFactor);
  const flash = clampAtmo01(input.lightningFlash);
  const altM = Math.max(0, Number.isFinite(input.altitudeMeters) ? (input.altitudeMeters as number) : 0);

  const stratCurve = Math.max(0, Math.min(1, (altM - 13500) / (26000 - 13500)));
  const karmanCurve = Math.max(0, Math.min(1, (altM - 15000) / (ATMOSPHERE_ALTITUDE_METERS - 15000)));
  const spaceRatio = Math.min(1, Math.pow(karmanCurve, 0.85) * 0.62 + Math.pow(stratCurve, 1.35) * 0.42);
  const orbitalBlend = Math.max(0, Math.min(1, (altM - 30000) / 40000));

  const timeOfDay = input.timeOfDay;
  if (timeOfDay === 'noon') {
    _atmoSun
      .copy(_atmoUp).multiplyScalar(0.78)
      .addScaledVector(_atmoEast, 0.44)
      .addScaledVector(_atmoNorth, 0.44)
      .normalize();
  } else if (timeOfDay === 'sunset') {
    _atmoSun
      .copy(_atmoUp).multiplyScalar(0.15)
      .addScaledVector(_atmoEast, -0.88)
      .addScaledVector(_atmoNorth, -0.45)
      .normalize();
  } else {
    _atmoSun
      .copy(_atmoUp).multiplyScalar(-0.32)
      .addScaledVector(_atmoEast, 0.62)
      .addScaledVector(_atmoNorth, 0.72)
      .normalize();
  }
  const sunElevationCos = Math.max(-1, Math.min(1, _atmoSun.dot(_atmoUp)));

  const overcastSunScale = Math.max(0.24, 1 - overcastDim * 0.78);

  let sunColorHex = '#fff9ea';
  let sunIntensity = 2.35;
  let hemiSkyColorHex = '#7dd3fc';
  let hemiGroundColorHex = '#384b3c';
  let hemiIntensity = 1.15;
  let ambientIntensity = 0.44;
  let environmentIntensity = 0.72;
  let zenithColorHex = '#0b2f6a';
  let midSkyColorHex = '#3779c8';
  let horizonColorHex = '#9fd2f9';
  let sunGlowColorHex = '#fff4d2';
  let cloudLitColorHex = '#ffffff';
  let cloudShadeColorHex = '#7ca0c9';
  let cloudSilverColorHex = '#fff7dc';
  let nightFactor = 0.0;
  let baseDaylight = 1.0;

  if (timeOfDay === 'noon') {
    sunColorHex = lerpHex('#fff9ea', '#94a3b8', stormDark * 0.55);
    sunColorHex = lerpHex(sunColorHex, '#dbeafe', flash * 0.85);
    sunIntensity = 2.35 * overcastSunScale + flash * 2.2;

    hemiSkyColorHex = lerpHex('#7dd3fc', '#94a3b8', stormDark * 0.52);
    hemiSkyColorHex = lerpHex(hemiSkyColorHex, '#cbd5e1', overcastDim * 0.42);
    hemiGroundColorHex = lerpHex('#384b3c', '#2a3441', stormDark * 0.55);
    hemiGroundColorHex = lerpHex(hemiGroundColorHex, '#9aa8b8', snowCover * 0.35);
    hemiIntensity = 1.15 * Math.max(0.55, 1 - stormDark * 0.38) + flash * 0.95;
    ambientIntensity = 0.44 + flash * 0.35;
    environmentIntensity = 0.72 * Math.max(0.45, 1 - overcastDim * 0.45);

    zenithColorHex = lerpHex('#0b2f6a', '#293545', overcastDim * 0.85);
    midSkyColorHex = lerpHex('#3779c8', '#3d4c5e', overcastDim * 0.85);
    horizonColorHex = lerpHex('#9fd2f9', '#6e7b8a', overcastDim * 0.78);

    zenithColorHex = lerpHex(zenithColorHex, '#121824', stormDark * 0.65);
    midSkyColorHex = lerpHex(midSkyColorHex, '#242e3d', stormDark * 0.62);
    horizonColorHex = lerpHex(horizonColorHex, '#475569', stormDark * 0.62);
    horizonColorHex = lerpHex(horizonColorHex, '#cbd5e1', snowCover * 0.48);

    cloudLitColorHex = lerpHex('#ffffff', '#64748b', stormDark * 0.65);
    cloudShadeColorHex = lerpHex('#7ca0c9', '#1e293b', stormDark * 0.78);
    cloudSilverColorHex = lerpHex('#fff7dc', '#94a3b8', stormDark * 0.7);
    nightFactor = 0.0;
    baseDaylight = 1.0 - overcastDim * 0.35 - stormDark * 0.28;
  } else if (timeOfDay === 'sunset') {
    sunColorHex = lerpHex('#ff9e5e', '#94a3b8', stormDark * 0.48);
    sunColorHex = lerpHex(sunColorHex, '#dbeafe', flash * 0.85);
    sunIntensity = 2.25 * overcastSunScale + flash * 2.1;

    hemiSkyColorHex = lerpHex('#b47ec9', '#64748b', stormDark * 0.55);
    hemiGroundColorHex = lerpHex('#4a2923', '#272a36', stormDark * 0.5);
    hemiIntensity = 0.9 * Math.max(0.55, 1 - stormDark * 0.35) + flash * 0.9;
    ambientIntensity = 0.34 + flash * 0.3;
    environmentIntensity = 0.45 * Math.max(0.45, 1 - overcastDim * 0.4);

    zenithColorHex = lerpHex('#14193a', '#262b3d', overcastDim * 0.82);
    midSkyColorHex = lerpHex('#556192', '#474c63', overcastDim * 0.8);
    horizonColorHex = lerpHex('#df9368', '#756468', overcastDim * 0.72);

    zenithColorHex = lerpHex(zenithColorHex, '#111622', stormDark * 0.65);
    midSkyColorHex = lerpHex(midSkyColorHex, '#262c3b', stormDark * 0.62);
    horizonColorHex = lerpHex(horizonColorHex, '#4a4f5e', stormDark * 0.58);
    horizonColorHex = lerpHex(horizonColorHex, '#b8b2be', snowCover * 0.36);

    sunGlowColorHex = lerpHex('#ffb066', '#94a3b8', stormDark * 0.6);
    cloudLitColorHex = lerpHex('#ffcaa0', '#5b6170', stormDark * 0.68);
    cloudShadeColorHex = lerpHex('#5c4a6b', '#1e2433', stormDark * 0.78);
    cloudSilverColorHex = lerpHex('#ff8f45', '#7d7a8a', stormDark * 0.68);
    nightFactor = 0.42;
    baseDaylight = 0.44 - overcastDim * 0.14 - stormDark * 0.12;
  } else {
    sunColorHex = lerpHex('#7ea6e0', '#dbeafe', flash * 0.95);
    sunIntensity = 0.22 + flash * 2.2;

    hemiSkyColorHex = lerpHex('#1e293b', '#dbeafe', flash * 0.45);
    hemiGroundColorHex = '#050912';
    hemiIntensity = 0.22 + flash * 0.9;
    ambientIntensity = 0.12 + flash * 0.35;
    environmentIntensity = 0.14 + flash * 0.25;

    zenithColorHex = '#020617';
    midSkyColorHex = '#091124';
    horizonColorHex = lerpHex('#0e172a', '#283548', overcastDim * 0.35 + snowCover * 0.25);
    sunGlowColorHex = '#64748b';
    cloudLitColorHex = lerpHex('#758eb3', '#475569', stormDark * 0.55);
    cloudShadeColorHex = '#1a253b';
    cloudSilverColorHex = '#647fa8';
    nightFactor = 1.0;
    baseDaylight = 0.06 + flash * 0.28;
  }

  if (flash > 0.01) {
    horizonColorHex = lerpHex(horizonColorHex, '#cbd5e1', flash * (timeOfDay === 'night' ? 0.35 : 0.45));
    cloudLitColorHex = lerpHex(cloudLitColorHex, '#e0f2fe', flash * 0.75);
  }

  const hazeColorHex = horizonColorHex;
  const exoAtmoContrast = Math.max(0, Math.min(1, (altM - 22000) / 48000));
  if (timeOfDay !== 'night') {
    // Above weather & ozone, direct unfiltered sunlight sharpens metal/shadow contrast on Inconel-X
    sunIntensity = sunIntensity * (1.0 + exoAtmoContrast * 0.48) / Math.max(0.42, 1.0 - overcastDim * exoAtmoContrast * 0.58);
    hemiIntensity = hemiIntensity * (1.0 - exoAtmoContrast * 0.54);
    ambientIntensity = ambientIntensity * (1.0 - exoAtmoContrast * 0.45);
  }
  const fogDensity =
    (input.isMap3d ? 0.000003 : 0.000024 * (1 - orbitalBlend)) *
    (1 + precipFog * 2.15 + overcastDim * 0.45 + stormDark * 0.55) *
    Math.max(0, 1 - spaceRatio * 1.02);

  // Runway lights & approach beams automatically step up in twilight, night, AND low-visibility rain/fog/storm
  const baseRunwayVis = timeOfDay === 'night' ? 1.0 : timeOfDay === 'sunset' ? 0.86 : 0.42;
  const weatherVisBoost = precipFog * 0.48 + stormDark * 0.24 + overcastDim * 0.16;
  const runwayNightMix = Math.max(0.2, Math.min(1.0, baseRunwayVis + weatherVisBoost));
  const runwayFogBoost = Math.max(
    0,
    Math.min(1, precipFog * 0.78 + stormDark * 0.28 + (timeOfDay === 'night' ? 0.24 : timeOfDay === 'sunset' ? 0.14 : 0.0) + cloudDensity * 0.04)
  );

  return {
    sunDir: { x: _atmoSun.x, y: _atmoSun.y, z: _atmoSun.z },
    sunElevationCos,
    sunColorHex,
    sunIntensity,
    hemiSkyColorHex,
    hemiGroundColorHex,
    hemiIntensity,
    ambientIntensity,
    environmentIntensity,
    zenithColorHex,
    midSkyColorHex,
    horizonColorHex,
    sunGlowColorHex,
    cloudLitColorHex,
    cloudShadeColorHex,
    cloudSilverColorHex,
    hazeColorHex,
    fogDensity,
    nightFactor,
    daylightFactor: Math.max(0.05, Math.min(1.0, baseDaylight)),
    runwayNightMix,
    runwayFogBoost,
    spaceRatio,
  };
}

export interface VolumetricCloudLayerHandle {
  mesh: THREE.Mesh;
  update: (
    originPos: THREE.Vector3,
    sunDir: THREE.Vector3,
    windUvOffset: { u: number; v: number },
    timeOfDay: 'noon' | 'sunset' | 'night',
    opacity: number,
    altitudeMeters: number,
    elapsedSec: number,
    weather?: CloudWeatherInput
  ) => void;
  dispose: () => void;
}

// 14 km Volumetric Cloud Deck with Altitude Wind UV Advection, Multi-Octave Parallax & Solar Scattering
export function createVolumetricCloudLayerMesh(
  cloudsTexture: THREE.Texture,
  isSoftwareGl: boolean = false,
  cloudDetailTexture?: THREE.Texture
): VolumetricCloudLayerHandle {
  const ownedDetailTex = cloudDetailTexture ? null : createCloudDetailNoiseTexture(128);
  const effectiveDetailTex = cloudDetailTexture ?? ownedDetailTex!;

  const uniforms = {
    uCloudMap: { value: cloudsTexture },
    uCloudDetailMap: { value: effectiveDetailTex },
    uWindUvOffset: { value: new THREE.Vector2(0, 0) },
    uCloudDetailWindOffset: { value: new THREE.Vector2(0, 0) },
    uSunDir: { value: new THREE.Vector3(0.4, 0.75, 0.35).normalize() },
    uCloudOpacity: { value: 0.65 },
    uCloudCoverage: { value: 0.35 },
    uStormDarkness: { value: 0.0 },
    uLightningFlash: { value: 0.0 },
    uTime: { value: 0 },
    uAltitudeMeters: { value: 3800 },
    uLitColor: { value: new THREE.Color('#ffffff') },
    uShadeColor: { value: new THREE.Color('#7ca0c9') },
    uSilverColor: { value: new THREE.Color('#fff1d0') },
    uHazeColor: { value: new THREE.Color('#9fd2f9') },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    toneMapped: true,
    blending: THREE.NormalBlending,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec2 vUv;
      varying vec3 vSphereNormal;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vSphereNormal = normalize(normal);
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uCloudMap;
      uniform sampler2D uCloudDetailMap;
      uniform vec2 uWindUvOffset;
      uniform vec2 uCloudDetailWindOffset;
      uniform vec3 uSunDir;
      uniform float uCloudOpacity;
      uniform float uCloudCoverage;
      uniform float uStormDarkness;
      uniform float uLightningFlash;
      uniform float uTime;
      uniform float uAltitudeMeters;
      uniform vec3 uLitColor;
      uniform vec3 uShadeColor;
      uniform vec3 uSilverColor;
      uniform vec3 uHazeColor;
      varying vec2 vUv;
      varying vec3 vSphereNormal;
      varying vec3 vWorldPos;

      void main() {
        #include <logdepthbuf_fragment>
        vec2 baseUv = vUv + uWindUvOffset;
        vec2 upperUv = vUv * vec2(1.65, 1.45) + uWindUvOffset * 1.42 + vec2(0.19, 0.07 + uTime * 0.00018);

        vec4 baseTex = texture2D(uCloudMap, baseUv);
        vec4 upperTex = texture2D(uCloudMap, upperUv);

        // Mesoscale cumulus detail synced with terrain cloud shadow projection
        vec4 mesoDetail = texture2D(uCloudDetailMap, vUv * vec2(2048.0, 1024.0) + uCloudDetailWindOffset);
        vec4 mesoWisp = texture2D(uCloudDetailMap, vUv * vec2(4096.0, 2048.0) + uCloudDetailWindOffset * 1.38 + vec2(0.37, 0.21));
        float mesoMod = clamp(mesoDetail.r * 0.65 + mesoWisp.g * 0.35, 0.0, 1.0);

        // Directional derivative along sun vector for volumetric top/bottom self-shadowing
        vec3 sphereN = normalize(vSphereNormal);
        vec3 eastDir = normalize(cross(vec3(0.0, 1.0, 0.0), sphereN) + vec3(0.0001, 0.0, 0.0));
        vec3 northDir = normalize(cross(sphereN, eastDir));
        vec2 sunStep = vec2(dot(uSunDir, eastDir), dot(uSunDir, northDir)) * 0.0045;
        float sunSample = texture2D(uCloudMap, baseUv + sunStep).a;

        float macroRaw = clamp(baseTex.a * 0.72 + upperTex.a * 0.44, 0.0, 1.0);
        float rawDensity = clamp(macroRaw * 0.78 + mesoMod * 0.28, 0.0, 1.0);
        float coverBoost = mix(0.32, 1.45, clamp(uCloudCoverage, 0.0, 1.0));
        float lowThresh = mix(0.26, 0.015, clamp(uCloudCoverage, 0.0, 1.0));
        float highThresh = mix(0.92, 0.54, clamp(uCloudCoverage, 0.0, 1.0));
        float density = smoothstep(lowThresh, highThresh, clamp(rawDensity * coverBoost + uCloudCoverage * 0.14, 0.0, 1.0));
        if (density < 0.012 || uCloudOpacity < 0.01) discard;

        // Sun incidence & volumetric edge gradient
        float nDotSun = dot(sphereN, normalize(uSunDir));
        float dayLit = smoothstep(-0.28, 0.35, nDotSun);
        float reliefShadow = clamp(0.54 + (baseTex.a - sunSample) * 1.85 + (mesoDetail.r - 0.5) * 0.22, 0.18, 1.0);
        float litMix = clamp(reliefShadow * (0.28 + 0.72 * dayLit), 0.10, 1.0);

        vec3 viewDir = normalize(vWorldPos - cameraPosition);
        float forwardScatter = pow(max(0.0, dot(viewDir, normalize(uSunDir))), 7.0);
        float silverEdge = forwardScatter * (1.0 - density * 0.55) * (0.4 + 0.6 * dayLit) * (1.0 - uStormDarkness * 0.75);

        vec3 cloudColor = mix(uShadeColor, uLitColor, litMix);
        cloudColor += uSilverColor * silverEdge * 0.75;
        cloudColor += vec3(0.68, 0.80, 1.0) * (uLightningFlash * (0.25 + 0.55 * density));

        // Soft grazing angle fade & aerial haze blend near distant horizon
        float viewGrazing = abs(dot(viewDir, sphereN));
        float horizonFade = smoothstep(0.025, 0.26, viewGrazing);
        cloudColor = mix(uHazeColor, cloudColor, 0.35 + 0.65 * horizonFade);

        // Subtle altitude softening when flying directly through the 14km deck
        float deckDistFade = smoothstep(140.0, 1400.0, abs(uAltitudeMeters - 14000.0));

        float finalAlpha = density * uCloudOpacity * horizonFade * (0.35 + 0.65 * deckDistFade);
        gl_FragColor = vec4(cloudColor, finalAlpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  const segsW = isSoftwareGl ? 64 : 96;
  const segsH = isSoftwareGl ? 40 : 64;
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(EARTH_RADIUS + 14000, segsW, segsH),
    material
  );
  mesh.name = 'volumetric_cloud_layer';
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;

  const update = (
    originPos: THREE.Vector3,
    sunDir: THREE.Vector3,
    windUvOffset: { u: number; v: number },
    timeOfDay: 'noon' | 'sunset' | 'night',
    opacity: number,
    altitudeMeters: number,
    elapsedSec: number,
    weather?: CloudWeatherInput
  ) => {
    mesh.position.set(-originPos.x, -originPos.y, -originPos.z);
    uniforms.uWindUvOffset.value.set(windUvOffset.u, windUvOffset.v);
    if (weather?.detailWindUv) {
      uniforms.uCloudDetailWindOffset.value.set(weather.detailWindUv.u, weather.detailWindUv.v);
    }
    cloudsTexture.offset.set(windUvOffset.u, windUvOffset.v);
    uniforms.uSunDir.value.copy(sunDir).normalize();
    const cov = weather?.cloudDensity ?? 0.35;
    uniforms.uCloudCoverage.value = cov;
    uniforms.uStormDarkness.value = weather?.stormDarkness ?? 0.0;
    uniforms.uLightningFlash.value = weather?.lightningFlash ?? 0.0;
    uniforms.uCloudOpacity.value = Math.min(0.95, opacity * (0.18 + cov * 1.18));
    uniforms.uAltitudeMeters.value = altitudeMeters;
    uniforms.uTime.value = elapsedSec;

    if (weather?.lightingState) {
      uniforms.uLitColor.value.set(weather.lightingState.cloudLitColorHex);
      uniforms.uShadeColor.value.set(weather.lightingState.cloudShadeColorHex);
      uniforms.uSilverColor.value.set(weather.lightingState.cloudSilverColorHex);
      uniforms.uHazeColor.value.set(weather.lightingState.hazeColorHex);
    } else {
      const litState = computeAtmosphereLightingState({
        earthUp: originPos,
        timeOfDay,
        cloudDensity: cov,
        overcastDim: weather?.overcastDim,
        stormDarkness: weather?.stormDarkness,
        snowCover: weather?.snowCover,
        precipFogFactor: weather?.precipFogFactor,
        lightningFlash: weather?.lightningFlash,
        altitudeMeters,
      });
      uniforms.uLitColor.value.set(litState.cloudLitColorHex);
      uniforms.uShadeColor.value.set(litState.cloudShadeColorHex);
      uniforms.uSilverColor.value.set(litState.cloudSilverColorHex);
      uniforms.uHazeColor.value.set(litState.hazeColorHex);
    }
  };

  const dispose = () => {
    mesh.geometry.dispose();
    material.dispose();
    ownedDetailTex?.dispose();
  };

  return { mesh, update, dispose };
}

// Curved 160km x 160km Local Earth Surface Patch at exact EARTH_RADIUS
// Eliminates global SphereGeometry ~480m chord sagitta near runways and low-altitude flight
export interface LocalEarthSurfacePatch {
  mesh: THREE.Mesh;
  updatePatch: (latDeg: number, lonDeg: number, originPos: THREE.Vector3) => void;
  dispose: () => void;
}

export function createLocalEarthSurfacePatch(
  earthTexture: THREE.Texture,
  bumpTexture: THREE.Texture
): LocalEarthSurfacePatch {
  const segs = 48;
  const patchSizeMeters = 160000; // 160km x 160km high-precision horizon patch
  const halfSize = patchSizeMeters / 2;

  const geometry = new THREE.PlaneGeometry(patchSizeMeters, patchSizeMeters, segs, segs);
  const material = new THREE.MeshStandardMaterial({
    map: earthTexture,
    bumpMap: bumpTexture,
    bumpScale: 14,
    roughness: 0.72,
    metalness: 0.08,
    polygonOffset: true,
    polygonOffsetFactor: 1,
    polygonOffsetUnits: 1,
  });
  material.customProgramCacheKey = () => 'local-earth-patch-v2';
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vPatchNormalW;
varying vec3 vPatchWorldToCam;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vPatchNormalW = normalize(normal);
vPatchWorldToCam = cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vPatchNormalW;
varying vec3 vPatchWorldToCam;
${OCEAN_WATER_GLSL_HELPERS}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
{
  float pOcean = classifySatWaterMask(diffuseColor.rgb, 0.0, 1.0);
  roughnessFactor = mix(roughnessFactor, 0.14, pOcean);
}`
      )
      .replace(
        '#include <opaque_fragment>',
        `{
  float pOcean = classifySatWaterMask(diffuseColor.rgb, 0.0, 1.0);
  if (pOcean > 0.04) {
    vec3 pUp = normalize(vPatchNormalW);
    vec3 pView = normalize(vPatchWorldToCam);
    float pFresnel = 0.02 + 0.98 * pow(1.0 - clamp(dot(pView, pUp), 0.0, 1.0), 5.0);
    outgoingLight = mix(outgoingLight, vec3(0.48, 0.72, 0.95), pFresnel * 0.45 * pOcean);
  }
}
#include <opaque_fragment>`
      );
  };

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'local_earth_patch';
  mesh.frustumCulled = false;

  const posAttr = geometry.attributes.position as THREE.BufferAttribute;
  const normAttr = geometry.attributes.normal as THREE.BufferAttribute;
  const uvAttr = geometry.attributes.uv as THREE.BufferAttribute;

  const _centerNormal = new THREE.Vector3();
  const _north = new THREE.Vector3();
  const _east = new THREE.Vector3();
  const _worldPt = new THREE.Vector3();

  let lastSnapLat = NaN;
  let lastSnapLon = NaN;

  const updatePatch = (latDeg: number, lonDeg: number, originPos: THREE.Vector3) => {
    // Recompute curved sphere vertices only when jet moves > 4km from previous patch center
    const needRebuild =
      Number.isNaN(lastSnapLat) ||
      Math.abs(latDeg - lastSnapLat) > 0.04 ||
      Math.abs(lonDeg - lastSnapLon) > 0.04;

    if (needRebuild) {
      lastSnapLat = latDeg;
      lastSnapLon = lonDeg;
    }

    const snapLat = lastSnapLat;
    const snapLon = lastSnapLon;

    const snapPhi = (90 - snapLat) * THREE.MathUtils.DEG2RAD;
    const snapTheta = (snapLon + 180) * THREE.MathUtils.DEG2RAD;

    _centerNormal.set(
      -Math.sin(snapPhi) * Math.cos(snapTheta),
      Math.cos(snapPhi),
      Math.sin(snapPhi) * Math.sin(snapTheta)
    ).normalize();

    const northPole = new THREE.Vector3(0, 1, 0);
    _north.copy(northPole).sub(_centerNormal.clone().multiplyScalar(northPole.dot(_centerNormal)));
    if (_north.lengthSq() < 1e-6) {
      _north.set(0, 0, -1);
    } else {
      _north.normalize();
    }
    _east.copy(_north).cross(_centerNormal).normalize();

    const cols = segs + 1;
    const step = patchSizeMeters / segs;

    for (let iy = 0; iy < cols; iy++) {
      const nOff = halfSize - iy * step; // +North to -South
      for (let ix = 0; ix < cols; ix++) {
        const eOff = -halfSize + ix * step; // -West to +East
        const idx = iy * cols + ix;

        // Tangent point pushed onto sphere at exact EARTH_RADIUS
        _worldPt
          .copy(_centerNormal)
          .multiplyScalar(EARTH_RADIUS)
          .addScaledVector(_east, eOff)
          .addScaledVector(_north, nOff)
          .normalize()
          .multiplyScalar(EARTH_RADIUS);

        // Position in floating-origin world space (relative to aircraft physics.position)
        posAttr.setXYZ(
          idx,
          _worldPt.x - originPos.x,
          _worldPt.y - originPos.y,
          _worldPt.z - originPos.z
        );

        const ux = _worldPt.x / EARTH_RADIUS;
        const uy = Math.max(-1, Math.min(1, _worldPt.y / EARTH_RADIUS));
        const uz = _worldPt.z / EARTH_RADIUS;
        normAttr.setXYZ(idx, ux, uy, uz);

        if (needRebuild) {
          const vLat = Math.asin(uy) * THREE.MathUtils.RAD2DEG;
          let vLon = Math.atan2(-uz, ux) * THREE.MathUtils.RAD2DEG;
          // Unwrap longitude continuity relative to snapLon to prevent antimeridian seam
          while (vLon - snapLon > 180) vLon -= 360;
          while (vLon - snapLon < -180) vLon += 360;
          const u = (vLon + 180) / 360;
          const v = (vLat + 90) / 180;
          uvAttr.setXY(idx, u, v);
        }
      }
    }

    posAttr.needsUpdate = true;
    normAttr.needsUpdate = true;
    if (needRebuild) {
      uvAttr.needsUpdate = true;
    }
  };

  const dispose = () => {
    geometry.dispose();
    material.dispose();
  };

  return { mesh, updatePatch, dispose };
}

export interface PlanetCloudShadowEnv {
  windUvOffset: { u: number; v: number };
  detailWindUvOffset: { u: number; v: number };
  cloudDensity: number;
  overcastDim: number;
  stormDarkness: number;
  lightningFlash: number;
  elapsedSec: number;
  sunElevationCos?: number;
  precipFogFactor?: number;
  windEastMs?: number;
  windNorthMs?: number;
  skyReflectColorHex?: string;
}

export interface PlanetEarthMaterialHandle {
  material: THREE.MeshStandardMaterial;
  update: (
    sunDir: THREE.Vector3,
    hazeColorHex: string,
    timeOfDay: 'noon' | 'sunset' | 'night',
    altitudeMeters: number,
    opacity: number,
    cloudEnv?: PlanetCloudShadowEnv
  ) => void;
}

// Physically shaded 1:1 Planet Earth Surface Material:
// - Semi-transparent volumetric cloud layer shadow pass projected along uSunDir onto Earth's globe
// - Seamless radial atmospheric horizon haze matched 1:1 to SkyDome's ACESFilmic uHorizonColor
// - Chromatic ocean detection, wind-rippled specular sun glint, atmospheric Fresnel & coastal night lights
export function createPlanetEarthMaterial(
  earthTexture: THREE.Texture,
  bumpTexture: THREE.Texture | null,
  isSoftwareGl: boolean = false,
  cloudsTexture?: THREE.Texture,
  cloudDetailTexture?: THREE.Texture
): PlanetEarthMaterialHandle {
  const emptyTex = getFallbackCloudShadowTex();

  const uSunDir = { value: new THREE.Vector3(0.4, 0.75, 0.35).normalize() };
  const uHazeColor = { value: new THREE.Color('#9fd2f9') };
  const uSkyReflectColor = { value: new THREE.Color('#64b5f6') };
  const uNightFactor = { value: 0.0 };
  const uSpaceRatio = { value: 0.0 };
  const uPrecipFog = { value: 0.0 };
  const uOvercastFactor = { value: 0.0 };
  const uTime = { value: 0.0 };
  const uWindVec = { value: new THREE.Vector2(6.0, 3.0) };
  const uCloudMap = { value: cloudsTexture ?? emptyTex };
  const uCloudDetailMap = { value: cloudDetailTexture ?? emptyTex };
  const uCloudWindOffset = { value: new THREE.Vector2(0, 0) };
  const uCloudDetailWindOffset = { value: new THREE.Vector2(0, 0) };
  const uCloudCoverage = { value: 0.35 };
  const uCloudShadowStrength = { value: cloudsTexture ? 0.56 : 0.0 };
  const uCloudShadowTint = { value: new THREE.Color('#566b8a') };
  const uLocalShadowMix = { value: 0.36 };

  const material = new THREE.MeshStandardMaterial({
    map: earthTexture,
    bumpMap: isSoftwareGl ? null : bumpTexture,
    bumpScale: 1450,
    roughness: 0.68,
    metalness: 0.08,
    fog: false,
    transparent: false,
    opacity: 1.0,
    depthWrite: true,
  });

  material.customProgramCacheKey = () => 'planet-earth-atmo-v9';
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSunDir = uSunDir;
    shader.uniforms.uHazeColor = uHazeColor;
    shader.uniforms.uSkyReflectColor = uSkyReflectColor;
    shader.uniforms.uNightFactor = uNightFactor;
    shader.uniforms.uSpaceRatio = uSpaceRatio;
    shader.uniforms.uPrecipFog = uPrecipFog;
    shader.uniforms.uOvercastFactor = uOvercastFactor;
    shader.uniforms.uTime = uTime;
    shader.uniforms.uWindVec = uWindVec;
    shader.uniforms.uCloudMap = uCloudMap;
    shader.uniforms.uCloudDetailMap = uCloudDetailMap;
    shader.uniforms.uCloudWindOffset = uCloudWindOffset;
    shader.uniforms.uCloudDetailWindOffset = uCloudDetailWindOffset;
    shader.uniforms.uCloudCoverage = uCloudCoverage;
    shader.uniforms.uCloudShadowStrength = uCloudShadowStrength;
    shader.uniforms.uCloudShadowTint = uCloudShadowTint;
    shader.uniforms.uLocalShadowMix = uLocalShadowMix;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vPlanetNormal;
varying vec2 vPlanetUv;
varying vec3 vPlanetWorldToCam;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vPlanetNormal = normalize(position);
vPlanetUv = uv;
vPlanetWorldToCam = cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform vec3 uSunDir;
uniform vec3 uHazeColor;
uniform vec3 uSkyReflectColor;
uniform float uNightFactor;
uniform float uSpaceRatio;
uniform float uPrecipFog;
uniform float uOvercastFactor;
uniform float uTime;
uniform vec2 uWindVec;
${CLOUD_SHADOW_GLSL_UNIFORMS}
varying vec3 vPlanetNormal;
varying vec2 vPlanetUv;
varying vec3 vPlanetWorldToCam;

float earthHash21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
${CLOUD_SHADOW_GLSL_FUNCTIONS}
${OCEAN_WATER_GLSL_HELPERS}`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
float planetOceanMask = 0.0;
{
  float blueDiffMask = smoothstep(0.015, 0.12, diffuseColor.b - max(diffuseColor.r, diffuseColor.g * 0.90));
  float satMaskP = classifySatWaterMask(diffuseColor.rgb, 0.0, 1.0);
  planetOceanMask = max(blueDiffMask, satMaskP);
  float windChopP = smoothstep(2.0, 22.0, length(uWindVec));
  roughnessFactor = mix(roughnessFactor, mix(0.14, 0.24, windChopP), planetOceanMask);
}`
      )
      .replace(
        '#include <opaque_fragment>',
        `{
  vec3 pN = normalize(vPlanetNormal);
  vec3 sDir = normalize(uSunDir);
  vec3 wViewDir = normalize(vPlanetWorldToCam);
  float oceanMask = planetOceanMask;
  float landMask = 1.0 - oceanMask;

  // Volumetric cloud layer shadow projection pass onto global Earth surface (displaced along sun ray)
  float earthCloudShadow = evaluateCloudShadowFactor(pN, 0.0, sDir, uTime);

  if (oceanMask > 0.04) {
    // Wind-modulated orbital ocean wave shimmer + Schlick sky/limb Fresnel + solar sun glint
    vec3 wE = normalize(cross(vec3(0.0, 1.0, 0.0), pN) + vec3(0.0001, 0.0, 0.0));
    vec3 wN = normalize(cross(pN, wE));
    vec3 planetRipple = computeOceanWaveGradient3D(pN * 180.0, pN, uTime, uWindVec, 900.0, 0.5);
    vec3 waveN = normalize(pN - wE * (planetRipple.x * 0.35) - wN * (planetRipple.y * 0.35));
    float fresnelP = 0.02 + 0.98 * pow(1.0 - clamp(dot(wViewDir, waveN), 0.0, 1.0), 5.0);
    vec3 reflSkyP = mix(uSkyReflectColor, uHazeColor, smoothstep(0.15, 0.85, fresnelP));
    outgoingLight = mix(outgoingLight, reflSkyP, fresnelP * 0.42 * oceanMask * (1.0 - earthCloudShadow * 0.55) * (1.0 - uNightFactor * 0.65));

    vec3 halfP = normalize(sDir + wViewDir);
    float ndothP = max(0.0, dot(waveN, halfP));
    float sunVisP = smoothstep(-0.04, 0.22, dot(pN, sDir));
    float glintP = pow(ndothP, 180.0) * 1.10 + pow(ndothP, 28.0) * 0.18;
    float glintAttenP = (1.0 - earthCloudShadow * 0.88) * (1.0 - uOvercastFactor * 0.78) * (1.0 - uNightFactor * 0.85);
    outgoingLight += vec3(1.0, 0.92, 0.76) * (glintP * sunVisP * oceanMask * glintAttenP);
  }

  outgoingLight *= mix(vec3(1.0), uCloudShadowTint, earthCloudShadow);

  // Warm urban coastal/lowland night lights across Earth's dark hemisphere & night mode
  float darkTerm = smoothstep(0.18, -0.22, dot(pN, sDir));
  float nightMask = max(uNightFactor, darkTerm * 0.85);
  if (nightMask > 0.02 && landMask > 0.15) {
    vec2 metroGrid = vPlanetUv * vec2(420.0, 210.0);
    vec2 cell = floor(metroGrid);
    vec2 frac = abs(fract(metroGrid) - 0.5);
    float metroCluster = earthHash21(floor(vPlanetUv * vec2(78.0, 39.0)));
    float hub = smoothstep(0.68, 0.96, metroCluster);
    float fineStreet = smoothstep(0.42, 0.49, max(frac.x, frac.y));
    float nodeSpark = smoothstep(0.76, 0.98, earthHash21(cell));
    float cityGlow = (nodeSpark * 0.72 + fineStreet * 0.35) * hub * landMask * nightMask;
    outgoingLight += vec3(1.0, 0.72, 0.32) * cityGlow * 0.85;
  }

  // Smooth horizon atmospheric haze in low flight + crisp Rayleigh blue atmospheric limb at orbital altitude
  float earthCamDist = length(vViewPosition);
  float hazeNear = mix(22000.0, 11000.0, clamp(uPrecipFog, 0.0, 1.0));
  float hazeFar = mix(68000.0, 34000.0, clamp(uPrecipFog, 0.0, 1.0));
  float horizonHaze = smoothstep(hazeNear, hazeFar, earthCamDist) * (1.0 - uSpaceRatio * 0.92);
  outgoingLight = mix(outgoingLight, uHazeColor, horizonHaze);

  float limbGrazing = pow(1.0 - clamp(dot(wViewDir, pN), 0.0, 1.0), 4.0);
  float orbitalSun = smoothstep(-0.32, 0.48, dot(pN, sDir));
  float sunForward = pow(max(0.0, dot(-wViewDir, sDir)), 6.0);
  vec3 rayleighNight = vec3(0.05, 0.13, 0.34);
  vec3 rayleighDay = mix(vec3(0.20, 0.62, 1.0), vec3(0.76, 0.88, 1.0), sunForward * 0.42);
  vec3 rayleighLimbCol = mix(rayleighNight, rayleighDay, orbitalSun) * (1.0 - uNightFactor * 0.82);
  outgoingLight = mix(outgoingLight, rayleighLimbCol, clamp(limbGrazing * uSpaceRatio * 0.9, 0.0, 0.92));
}
#include <opaque_fragment>`
      );
  };

  const update = (
    sunDir: THREE.Vector3,
    hazeColorHex: string,
    timeOfDay: 'noon' | 'sunset' | 'night',
    altitudeMeters: number,
    opacity: number,
    cloudEnv?: PlanetCloudShadowEnv
  ) => {
    uSunDir.value.copy(sunDir).normalize();
    uHazeColor.value.set(hazeColorHex);
    if (cloudEnv?.skyReflectColorHex) {
      uSkyReflectColor.value.set(cloudEnv.skyReflectColorHex);
    } else {
      uSkyReflectColor.value.set(hazeColorHex);
    }
    uNightFactor.value = timeOfDay === 'night' ? 1.0 : timeOfDay === 'sunset' ? 0.36 : 0.0;
    uSpaceRatio.value = Math.max(
      0,
      Math.min(1, (altitudeMeters - 15000) / (ATMOSPHERE_ALTITUDE_METERS - 15000))
    );
    uPrecipFog.value = Math.max(0, Math.min(1, cloudEnv?.precipFogFactor ?? 0));
    uOvercastFactor.value = Math.max(0, Math.min(1, cloudEnv?.overcastDim ?? 0));
    uWindVec.value.set(cloudEnv?.windEastMs ?? 6.0, cloudEnv?.windNorthMs ?? 3.0);

    if (cloudEnv && cloudsTexture) {
      uTime.value = cloudEnv.elapsedSec;
      uCloudWindOffset.value.set(cloudEnv.windUvOffset.u, cloudEnv.windUvOffset.v);
      uCloudDetailWindOffset.value.set(cloudEnv.detailWindUvOffset.u, cloudEnv.detailWindUvOffset.v);
      uCloudCoverage.value = cloudEnv.cloudDensity;
      const sh = computeCloudShadowStrength({
        cloudDensity: cloudEnv.cloudDensity,
        overcastDim: cloudEnv.overcastDim,
        stormDarkness: cloudEnv.stormDarkness,
        lightningFlash: cloudEnv.lightningFlash,
        timeOfDay,
        sunElevationCos: cloudEnv.sunElevationCos ?? (timeOfDay === 'sunset' ? 0.15 : 0.78),
      });
      uCloudShadowStrength.value = sh.shadowStrength;
      uCloudShadowTint.value.set(sh.shadowTintHex);
    }

    const clampedOp = Math.max(0, Math.min(1, opacity));
    const needAlpha = clampedOp < 0.995;
    if (material.transparent !== needAlpha) {
      material.transparent = needAlpha;
      material.depthWrite = !needAlpha;
      material.needsUpdate = true;
    }
    material.opacity = clampedOp;
  };

  return { material, update };
}

// Atmosphere Glow Shader with logarithmic depth buffer chunks — exact 100 km Kármán Line Rayleigh Limb
export function createAtmosphereGlowMesh(): THREE.Group & {
  userData: { setOpacity?: (alpha: number) => void; setSunDir?: (dir: THREE.Vector3) => void };
} {
  const group = new THREE.Group();
  group.name = 'atmosphere_glow';

  const uOpacity = { value: 1.0 };
  const uSunDir = { value: new THREE.Vector3(0.4, 0.75, 0.35).normalize() };

  const vertexShader = `
    #include <common>
    #include <logdepthbuf_pars_vertex>
    varying vec3 vWorldPosition;
    varying vec3 vSphereCenter;
    void main() {
      vec4 worldPos = modelMatrix * vec4(position, 1.0);
      vWorldPosition = worldPos.xyz;
      vSphereCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      gl_Position = projectionMatrix * viewMatrix * worldPos;
      #include <logdepthbuf_vertex>
    }
  `;

  const makeLimbFragmentShader = (scaleHeightM: number, peakOpacity: number, isInnerBand: boolean) => `
    #include <common>
    #include <logdepthbuf_pars_fragment>
    uniform float uOpacity;
    uniform vec3 uSunDir;
    varying vec3 vWorldPosition;
    varying vec3 vSphereCenter;

    void main() {
      #include <logdepthbuf_fragment>
      vec3 ro = cameraPosition - vSphereCenter;
      vec3 rd = normalize(vWorldPosition - cameraPosition);

      // Analytical closest approach to Earth center along view ray:
      // Rays looking upward into zenith space (tClosest <= 0) produce zero haze overhead!
      float tClosest = -dot(ro, rd);
      if (tClosest <= 0.0) discard;

      vec3 pClosest = ro + rd * tClosest;
      float rClosest = length(pClosest);
      float limbAlt = rClosest - ${EARTH_RADIUS.toFixed(1)};
      if (limbAlt > 115000.0) discard;

      // Smooth fade at ground/low-altitude (<12 km) where SkyDome handles local haze, ramping cleanly into orbital limb
      float camAlt = max(0.0, length(ro) - ${EARTH_RADIUS.toFixed(1)});
      float orbitalWeight = smoothstep(9000.0, 32000.0, camAlt);
      if (orbitalWeight <= 0.005) discard;

      // Exponential Rayleigh optical depth hugging Earth's curvature (peaks tightly at 0..25 km above limb)
      float outerScatter = exp(-max(0.0, limbAlt) / ${scaleHeightM.toFixed(1)});
      float horizonMask = smoothstep(-28000.0, 2500.0, limbAlt);
      float density = outerScatter * horizonMask;

      // Solar day / twilight / night terminator modulation around the glowing limb
      vec3 limbNormal = pClosest / max(1.0, rClosest);
      float sunCos = dot(limbNormal, normalize(uSunDir));
      float dayScatter = smoothstep(-0.38, 0.35, sunCos);
      float twilightBand = exp(-pow((sunCos + 0.06) / 0.22, 2.0));

      vec3 limbCol = ${
        isInnerBand
          ? 'mix(vec3(0.28, 0.78, 1.0), vec3(0.58, 0.95, 1.0), outerScatter)'
          : 'mix(vec3(0.08, 0.38, 0.96), vec3(0.26, 0.74, 1.0), outerScatter)'
      };
      // Subtle forward Mie scatter when looking toward the Sun across the curved atmospheric limb
      float mieLimb = pow(max(0.0, dot(rd, normalize(uSunDir))), 12.0) * smoothstep(-0.22, 0.32, sunCos);
      limbCol = mix(limbCol, vec3(0.95, 0.56, 0.28), twilightBand * 0.45);
      limbCol += vec3(1.0, 0.9, 0.72) * (mieLimb * 0.38 * outerScatter);
      limbCol *= (0.14 + 0.86 * dayScatter);

      float alpha = clamp(density * ${peakOpacity.toFixed(3)} * orbitalWeight * uOpacity, 0.0, 0.96);
      if (alpha < 0.003) discard;
      gl_FragColor = vec4(limbCol, alpha);
    }
  `;

  const outerMaterial = new THREE.ShaderMaterial({
    uniforms: { uOpacity, uSunDir },
    vertexShader,
    fragmentShader: makeLimbFragmentShader(26000.0, 0.84, false),
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
  });

  // Exact 100 km Kármán atmosphere boundary sphere (EARTH_RADIUS + 100,000m)
  const outerGeo = new THREE.SphereGeometry(EARTH_RADIUS + ATMOSPHERE_ALTITUDE_METERS, 96, 64);
  const outerMesh = new THREE.Mesh(outerGeo, outerMaterial);
  outerMesh.name = 'karman_100km_atmosphere';
  outerMesh.renderOrder = -2;
  outerMesh.frustumCulled = false;
  group.add(outerMesh);

  // Tight 45 km stratospheric electric-cyan limb band hugging Earth's horizon
  const innerMaterial = new THREE.ShaderMaterial({
    uniforms: { uOpacity, uSunDir },
    vertexShader,
    fragmentShader: makeLimbFragmentShader(9500.0, 0.7, true),
    blending: THREE.AdditiveBlending,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
  });
  const innerGeo = new THREE.SphereGeometry(EARTH_RADIUS + 45000, 96, 64);
  const innerMesh = new THREE.Mesh(innerGeo, innerMaterial);
  innerMesh.renderOrder = -2;
  innerMesh.frustumCulled = false;
  group.add(innerMesh);

  group.userData.setOpacity = (alpha: number) => {
    uOpacity.value = Math.max(0, Math.min(1, alpha));
  };
  group.userData.setSunDir = (dir: THREE.Vector3) => {
    uSunDir.value.copy(dir).normalize();
  };

  return group;
}

// 3D Physical Rayleigh + Mie Atmospheric Scattering Sky Dome + Volumetric Wind-Drifted Cloud Layer
export function createSkyDomeMesh(): {
  mesh: THREE.Mesh;
  update: (
    earthUp: THREE.Vector3,
    sunDir: THREE.Vector3,
    altitudeMeters: number,
    timeOfDay: 'noon' | 'sunset' | 'night',
    mapBgActive: boolean,
    elapsedSec?: number,
    windUvOffset?: { u: number; v: number },
    weather?: CloudWeatherInput,
    cloudOctaves?: number
  ) => void;
} {
  const uniforms = {
    uEarthUp: { value: new THREE.Vector3(0, 1, 0) },
    uSunDir: { value: new THREE.Vector3(0.4, 0.75, 0.35).normalize() },
    uTime: { value: 0 },
    uSpaceRatio: { value: 0 },
    uHorizonDip: { value: -0.034 },
    uNightFactor: { value: 0.0 },
    uMapBgActive: { value: 1 },
    uZenithColor: { value: new THREE.Color('#0c3370') },
    uMidSkyColor: { value: new THREE.Color('#3576c4') },
    uHorizonColor: { value: new THREE.Color('#9ed0f8') },
    uSunGlowColor: { value: new THREE.Color('#fff5d6') },
    uCloudLitColor: { value: new THREE.Color('#ffffff') },
    uCloudShadeColor: { value: new THREE.Color('#6f8fb8') },
    uCloudIntensity: { value: 1.0 },
    uCloudDensity: { value: 0.35 },
    uOvercastDim: { value: 0.0 },
    uStormDarkness: { value: 0.0 },
    uLightningFlash: { value: 0.0 },
    uCloudWindOffset: { value: new THREE.Vector2(0, 0) },
    uAltitudeMeters: { value: 3800 },
    uCloudOctaves: { value: 5.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    toneMapped: true,
    vertexShader: `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPos;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform vec3 uEarthUp;
      uniform vec3 uSunDir;
      uniform float uTime;
      uniform float uSpaceRatio;
      uniform float uHorizonDip;
      uniform float uNightFactor;
      uniform float uMapBgActive;
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunGlowColor;
      uniform vec3 uCloudLitColor;
      uniform vec3 uCloudShadeColor;
      uniform float uCloudIntensity;
      uniform float uCloudDensity;
      uniform float uOvercastDim;
      uniform float uStormDarkness;
      uniform float uLightningFlash;
      uniform vec2 uCloudWindOffset;
      uniform float uAltitudeMeters;
      uniform float uCloudOctaves;
      varying vec3 vDir;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float noise2D(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
          mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbmClouds(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 5; i++) {
          if (float(i) >= uCloudOctaves) break;
          v += a * noise2D(p);
          p = p * 2.04 + vec2(11.3, 7.1);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        #include <logdepthbuf_fragment>
        vec3 dir = normalize(vDir);
        vec3 up = normalize(uEarthUp);
        vec3 sun = normalize(uSunDir);

        float elev = dot(dir, up);
        float relElev = elev - uHorizonDip;
        float lowSkyMix = smoothstep(0.0, 0.22, relElev);
        float highSkyMix = smoothstep(0.14, 0.64, relElev);
        // True cosmic void black (linear near-zero so ACES + sRGB remains deep space black overhead)
        vec3 spaceBlack = vec3(0.00012, 0.00018, 0.00045);

        // Unified 3-stop Rayleigh + Mie atmospheric gradient synchronized 1:1 with sceneFog & terrain haze
        vec3 baseSky = mix(uHorizonColor, uMidSkyColor, lowSkyMix);
        baseSky = mix(baseSky, uZenithColor, highSkyMix);
        float sunCos = max(0.0, dot(dir, sun));
        float horizonSunMask = smoothstep(0.0, 0.16, relElev) * (1.0 - uOvercastDim * 0.85);
        float mieHalo = (pow(sunCos, 9.0) * 0.30 + pow(sunCos, 96.0) * 0.72) * horizonSunMask;
        float sunDisk = smoothstep(0.99935, 0.99986, dot(dir, sun)) * horizonSunMask;
        vec3 scatteredSky = baseSky + uSunGlowColor * (mieHalo * (1.0 - uSpaceRatio * 0.78) + sunDisk * 1.45);

        // Volumetric domain-warped clouds driven by altitude wind UV offset & unified sky/sun palette
        float deckHeightFactor = 1.0 - smoothstep(9000.0, 22000.0, uAltitudeMeters);
        if (relElev > 0.012 && uCloudIntensity > 0.01 && uCloudDensity > 0.015 && uSpaceRatio < 0.85 && deckHeightFactor > 0.02) {
          vec3 refNorth = abs(up.y) < 0.99 ? normalize(cross(vec3(0.0, 1.0, 0.0), up)) : vec3(1.0, 0.0, 0.0);
          vec3 refEast = normalize(cross(up, refNorth));
          vec2 skyPlane = vec2(dot(dir, refEast), dot(dir, refNorth)) / max(0.13, relElev + 0.055);
          vec2 sunPlane = vec2(dot(sun, refEast), dot(sun, refNorth));

          vec2 windShift = uCloudWindOffset * 26.0;
          vec2 cloudCoord = skyPlane * 1.48 - windShift;
          vec2 warp = vec2(
            fbmClouds(cloudCoord * 0.55 + vec2(3.1, 8.4)),
            fbmClouds(cloudCoord * 0.55 + vec2(9.2, 2.7))
          ) * 0.32;

          float cumulusBase = fbmClouds(cloudCoord + warp);
          float cumulusSunSample = fbmClouds(cloudCoord + warp + normalize(sunPlane + vec2(0.001, 0.001)) * 0.14);
          float cirrusWisps = fbmClouds(skyPlane * 2.55 - windShift * 1.45 + vec2(17.0, 5.0));

          float densLow = mix(0.66, 0.23, clamp(uCloudDensity, 0.0, 1.0));
          float densHigh = mix(0.84, 0.54, clamp(uCloudDensity, 0.0, 1.0));
          float cloudDensity = smoothstep(densLow, densHigh, cumulusBase);
          float cirrusMask = smoothstep(mix(0.72, 0.44, uCloudDensity), 0.84, cirrusWisps) * 0.34;
          float totalMask = clamp(cloudDensity + cirrusMask * (1.0 - cloudDensity), 0.0, 1.0);

          totalMask *= smoothstep(0.012, 0.22, relElev) * (1.0 - smoothstep(0.62, 0.97, relElev));

          float selfLit = clamp(0.56 + (cumulusBase - cumulusSunSample) * 4.2, 0.14, 1.0);
          float silverLining = pow(sunCos, 6.0) * (1.0 - cloudDensity * 0.55) * (1.0 - uStormDarkness * 0.8);
          vec3 cloudTopCol = mix(uCloudLitColor, uSunGlowColor, 0.18 + pow(sunCos, 2.5) * 0.32);
          vec3 cloudCol = mix(uCloudShadeColor, cloudTopCol, selfLit) + uSunGlowColor * silverLining * 0.42;
          cloudCol += vec3(0.68, 0.82, 1.0) * (uLightningFlash * (0.4 + 0.65 * totalMask));

          float aerialHaze = smoothstep(0.02, 0.28, relElev);
          cloudCol = mix(uHorizonColor, cloudCol, 0.42 + 0.58 * aerialHaze);

          float opacityBoost = mix(0.42, 0.96, clamp(uCloudDensity, 0.0, 1.0));
          scatteredSky = mix(
            scatteredSky,
            cloudCol,
            clamp(totalMask * opacityBoost * uCloudIntensity * deckHeightFactor * (1.0 - uSpaceRatio), 0.0, 0.98)
          );
        }

        if (uLightningFlash > 0.01) {
          scatteredSky += vec3(0.32, 0.42, 0.62) * (uLightningFlash * 0.38 * (1.0 - uSpaceRatio));
        }

        // Sub-horizon ground-fade veil in lower atmosphere; above 30km preserve crisp curved limb boundary
        float belowHorizon = 1.0 - smoothstep(-0.045, 0.025, relElev);
        scatteredSky = mix(scatteredSky, uHorizonColor, belowHorizon * 0.92 * (1.0 - uSpaceRatio));

        // Zenith transitions smoothly to pure cosmic void black above ~18-65 km while preserving curved horizon Rayleigh band
        float stratSpaceFade = smoothstep(18000.0, 62000.0, uAltitudeMeters);
        float zenithSpaceMask = smoothstep(-0.02, mix(0.42, 0.055, stratSpaceFade), relElev);
        float localSpaceMix = clamp(max(uSpaceRatio * 0.92, stratSpaceFade * zenithSpaceMask), 0.0, 1.0);

        // Razor-sharp horizon electric-blue-to-cyan Rayleigh limb band visible from stratosphere/orbit (30-100+ km)
        float limbBandEnv = exp(-pow((relElev - 0.008) / mix(0.055, 0.018, uSpaceRatio), 2.0));
        float limbStratGain = smoothstep(18000.0, 48000.0, uAltitudeMeters);
        vec3 limbRayleigh = mix(vec3(0.14, 0.54, 1.0), vec3(0.42, 0.84, 1.0), smoothstep(0.025, 0.0, relElev));
        limbRayleigh *= (1.0 - uNightFactor * 0.86);

        vec3 finalSky = mix(scatteredSky, spaceBlack, localSpaceMix);
        finalSky += limbRayleigh * (limbBandEnv * limbStratGain * (1.0 - uOvercastDim * 0.5) * 0.65);

        // Keep pinpoint cosmic stars crisp in pure-black upper sky & night (never dimmed by spaceBlack mix!)
        float starSkyMask = max(uNightFactor * 0.85 * (1.0 - uCloudDensity * 0.85), max(uSpaceRatio, localSpaceMix));
        float starVis = starSkyMask * smoothstep(0.02, 0.24, relElev);
        if (starVis > 0.04) {
          vec3 starCell = floor(dir * 380.0);
          float starSeed = hash21(starCell.xy + starCell.z * 31.7);
          if (starSeed > 0.9915) {
            float twinkle = 0.78 + 0.22 * sin(uTime * 3.0 + starSeed * 90.0);
            finalSky += vec3(0.88, 0.94, 1.0) * ((starSeed - 0.9915) * 145.0) * starVis * twinkle;
          }
        }

        if (uMapBgActive > 0.5) {
          float skyAlpha = smoothstep(-0.012, 0.085, relElev);
          float spaceZenithOpaque = clamp(max(skyAlpha, uSpaceRatio * smoothstep(-0.015, 0.06, relElev)), 0.0, 1.0);
          gl_FragColor = vec4(finalSky, spaceZenithOpaque);
        } else {
          gl_FragColor = vec4(finalSky, 1.0);
        }
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  });

  // 4,500 km radius keeps SkyDome strictly behind Earth's curved horizon even well above 120 km orbital altitude
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(4500000, 48, 32), material);
  mesh.name = 'sky_dome';
  mesh.renderOrder = -6;
  mesh.frustumCulled = false;

  const update = (
    earthUp: THREE.Vector3,
    sunDir: THREE.Vector3,
    altitudeMeters: number,
    timeOfDay: 'noon' | 'sunset' | 'night',
    mapBgActive: boolean,
    elapsedSec: number = 0,
    windUvOffset?: { u: number; v: number },
    weather?: CloudWeatherInput,
    cloudOctaves?: number
  ) => {
    uniforms.uEarthUp.value.copy(earthUp).normalize();
    uniforms.uSunDir.value.copy(sunDir).normalize();
    uniforms.uTime.value = elapsedSec;
    uniforms.uAltitudeMeters.value = altitudeMeters;
    const safeAlt = Math.max(0, altitudeMeters);
    // Exact spherical horizon dip angle: -acos(R / (R + h)) with gentle low-altitude atmospheric refraction allowance
    const ratio = Math.min(1, EARTH_RADIUS / (EARTH_RADIUS + safeAlt));
    const refractionDip = 0.008 * Math.exp(-safeAlt / 25000);
    uniforms.uHorizonDip.value = -(Math.acos(ratio) + refractionDip);
    if (cloudOctaves !== undefined && Number.isFinite(cloudOctaves)) {
      uniforms.uCloudOctaves.value = Math.max(2, Math.min(5, Math.round(cloudOctaves)));
    }
    uniforms.uCloudDensity.value = weather?.cloudDensity ?? 0.35;
    uniforms.uOvercastDim.value = weather?.overcastDim ?? 0.0;
    uniforms.uStormDarkness.value = weather?.stormDarkness ?? 0.0;
    uniforms.uLightningFlash.value = weather?.lightningFlash ?? 0.0;

    if (windUvOffset) {
      uniforms.uCloudWindOffset.value.set(windUvOffset.u, windUvOffset.v);
    } else {
      uniforms.uCloudWindOffset.value.set(elapsedSec * 0.0012, elapsedSec * 0.0004);
    }

    const litState =
      weather?.lightingState ??
      computeAtmosphereLightingState({
        earthUp,
        timeOfDay,
        cloudDensity: uniforms.uCloudDensity.value,
        overcastDim: uniforms.uOvercastDim.value,
        stormDarkness: uniforms.uStormDarkness.value,
        snowCover: weather?.snowCover,
        precipFogFactor: weather?.precipFogFactor,
        lightningFlash: uniforms.uLightningFlash.value,
        altitudeMeters,
      });

    uniforms.uNightFactor.value = timeOfDay === 'night' ? 1.0 : timeOfDay === 'sunset' ? 0.25 : 0.0;
    uniforms.uSpaceRatio.value = litState.spaceRatio;
    uniforms.uMapBgActive.value = mapBgActive ? 1.0 : 0.0;

    const covScale = 0.55 + (weather?.cloudDensity ?? 0.35) * 0.9;
    uniforms.uZenithColor.value.set(litState.zenithColorHex);
    uniforms.uMidSkyColor.value.set(litState.midSkyColorHex);
    uniforms.uHorizonColor.value.set(litState.horizonColorHex);
    uniforms.uSunGlowColor.value.set(litState.sunGlowColorHex);
    uniforms.uCloudLitColor.value.set(litState.cloudLitColorHex);
    uniforms.uCloudShadeColor.value.set(litState.cloudShadeColorHex);

    if (timeOfDay === 'noon') {
      uniforms.uCloudIntensity.value = Math.min(1.4, 0.72 * covScale);
    } else if (timeOfDay === 'sunset') {
      uniforms.uCloudIntensity.value = Math.min(1.3, 0.65 * covScale);
    } else {
      uniforms.uCloudIntensity.value = Math.min(0.65, 0.24 * covScale);
    }
  };

  return { mesh, update };
}

// Create Distant Starfield at 16,000,000m - 20,000,000m with pixel stars
export function createStarfield(): THREE.Points {
  const starsCount = 2600;
  const geometry = new THREE.BufferGeometry();
  const positions = new Float32Array(starsCount * 3);
  const colors = new Float32Array(starsCount * 3);

  for (let i = 0; i < starsCount; i++) {
    const theta = Math.random() * Math.PI * 2;
    const phi = Math.acos(Math.random() * 2 - 1);
    const radius = 16000000 + Math.random() * 4000000;

    positions[i * 3] = radius * Math.sin(phi) * Math.cos(theta);
    positions[i * 3 + 1] = radius * Math.sin(phi) * Math.sin(theta);
    positions[i * 3 + 2] = radius * Math.cos(phi);

    const tint = Math.random();
    if (tint > 0.8) {
      colors[i * 3] = 0.8; colors[i * 3 + 1] = 0.9; colors[i * 3 + 2] = 1.0;
    } else if (tint < 0.2) {
      colors[i * 3] = 1.0; colors[i * 3 + 1] = 0.85; colors[i * 3 + 2] = 0.6;
    } else {
      colors[i * 3] = 0.95; colors[i * 3 + 1] = 0.95; colors[i * 3 + 2] = 0.95;
    }
  }

  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const material = new THREE.PointsMaterial({
    size: 2.0,
    sizeAttenuation: false,
    vertexColors: true,
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });

  const points = new THREE.Points(geometry, material);
  points.name = 'cosmic_starfield';
  points.renderOrder = -7;
  points.frustumCulled = false;
  return points;
}

// Create 1:1 Meter-Scale Drone Targets & Supersonic Challenge Rings in Taiwan, Japan & Equatorial airspace
export function createEarthAirSpaceEntities(): {
  droneTargets: DroneTarget[];
  droneGroup: THREE.Group;
  waypointRings: WaypointRing[];
  ringGroup: THREE.Group;
} {
  const droneTargets: DroneTarget[] = [];
  const droneGroup = new THREE.Group();
  droneGroup.name = 'target_drones';

  const waypointRings: WaypointRing[] = [];
  const ringGroup = new THREE.Group();
  ringGroup.name = 'waypoint_rings';

  const droneBodyMat = new THREE.MeshStandardMaterial({
    color: '#334155',
    metalness: 0.78,
    roughness: 0.28,
  });
  const droneTrimMat = new THREE.MeshStandardMaterial({
    color: '#dc2626',
    metalness: 0.62,
    roughness: 0.32,
    emissive: '#450a0a',
    emissiveIntensity: 0.65,
  });
  const droneCanopyMat = new THREE.MeshStandardMaterial({
    color: '#0f172a',
    metalness: 0.9,
    roughness: 0.12,
    emissive: '#38bdf8',
    emissiveIntensity: 0.18,
  });
  const droneNozzleMat = new THREE.MeshStandardMaterial({
    color: '#fb923c',
    emissive: '#f97316',
    emissiveIntensity: 1.5,
    metalness: 0.4,
    roughness: 0.2,
  });
  const droneReticleMat = new THREE.MeshBasicMaterial({
    color: '#ff3344',
    wireframe: true,
    transparent: true,
    opacity: 0.72,
  });

  // Shared stealth UAV geometries (zero redundant allocations)
  const fuseGeo = new THREE.CylinderGeometry(1.1, 1.45, 13.5, 10);
  fuseGeo.rotateX(Math.PI / 2);
  const noseGeo = new THREE.ConeGeometry(1.1, 4.6, 10);
  noseGeo.rotateX(-Math.PI / 2);
  const intakeGeo = new THREE.BoxGeometry(1.6, 0.75, 4.4);
  const nozzleGeo = new THREE.CylinderGeometry(0.95, 0.72, 1.4, 10);
  nozzleGeo.rotateX(Math.PI / 2);
  const reticleGeo = new THREE.TorusGeometry(20, 0.55, 6, 24);

  const sweptWingShape = new THREE.Shape();
  sweptWingShape.moveTo(0.8, 3.2);
  sweptWingShape.lineTo(13.0, -3.4);
  sweptWingShape.lineTo(13.0, -5.2);
  sweptWingShape.lineTo(0.8, -2.6);
  sweptWingShape.closePath();
  const singleWingGeo = new THREE.ExtrudeGeometry(sweptWingShape, {
    depth: 0.34,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.08,
    bevelSegments: 1,
  });
  singleWingGeo.rotateX(-Math.PI / 2);

  const tailFinGeo = new THREE.BoxGeometry(0.24, 3.4, 2.8);

  // Targets around Taiwan RCTP (25.08°N, 121.23°E) ahead along 053° climbout + Tokyo RJTT + US/Europe
  const rctpCenter = latLonToVector3(25.0797, 121.2342, 0);
  const rctpNorm = rctpCenter.clone().normalize();
  const rctpQ = buildSurfaceHeadingQuaternion(rctpNorm, 53);
  const rctpFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(rctpQ);
  const rctpRight = new THREE.Vector3(1, 0, 0).applyQuaternion(rctpQ);

  const droneGeos: { pos: THREE.Vector3 }[] = [
    { pos: rctpCenter.clone().addScaledVector(rctpFwd, 4200).addScaledVector(rctpRight, -350).normalize().multiplyScalar(EARTH_RADIUS + 3800) },
    { pos: rctpCenter.clone().addScaledVector(rctpFwd, 7400).addScaledVector(rctpRight, 550).normalize().multiplyScalar(EARTH_RADIUS + 4100) },
    { pos: rctpCenter.clone().addScaledVector(rctpFwd, 10800).addScaledVector(rctpRight, -700).normalize().multiplyScalar(EARTH_RADIUS + 4300) },
    { pos: rctpCenter.clone().addScaledVector(rctpFwd, 14500).addScaledVector(rctpRight, 850).normalize().multiplyScalar(EARTH_RADIUS + 3900) },
    { pos: latLonToVector3(25.25, 121.48, 3200) },
    { pos: latLonToVector3(25.35, 121.62, 4200) },
    { pos: latLonToVector3(25.02, 121.05, 2900) },
    { pos: latLonToVector3(25.45, 121.75, 4800) },
    { pos: latLonToVector3(35.59, 139.84, 2600) },
    { pos: latLonToVector3(35.48, 139.72, 3500) },
  ];

  droneGeos.forEach((cfg, i) => {
    const droneMesh = new THREE.Group();
    const fuselage = new THREE.Mesh(fuseGeo, droneBodyMat);
    const radome = new THREE.Mesh(noseGeo, droneTrimMat);
    radome.position.set(0, -0.08, -9.0);
    const dorsalIntake = new THREE.Mesh(intakeGeo, droneCanopyMat);
    dorsalIntake.position.set(0, 1.15, -2.1);

    const wingR = new THREE.Mesh(singleWingGeo, droneBodyMat);
    wingR.position.set(0, -0.15, 0.5);
    const wingL = new THREE.Mesh(singleWingGeo, droneBodyMat);
    wingL.scale.x = -1;
    wingL.position.set(0, -0.15, 0.5);

    const vTailR = new THREE.Mesh(tailFinGeo, droneTrimMat);
    vTailR.position.set(1.75, 1.35, 5.2);
    vTailR.rotation.z = -0.52;
    const vTailL = new THREE.Mesh(tailFinGeo, droneTrimMat);
    vTailL.position.set(-1.75, 1.35, 5.2);
    vTailL.rotation.z = 0.52;

    const nozzle = new THREE.Mesh(nozzleGeo, droneNozzleMat);
    nozzle.position.set(0, 0, 7.2);

    const ringMarker = new THREE.Mesh(reticleGeo, droneReticleMat);

    droneMesh.add(fuselage, radome, dorsalIntake, wingR, wingL, vTailR, vTailL, nozzle, ringMarker);
    droneMesh.position.copy(cfg.pos);
    droneMesh.lookAt(0, 0, 0);
    droneMesh.frustumCulled = false;
    droneGroup.add(droneMesh);

    droneTargets.push({
      id: i,
      position: { x: cfg.pos.x, y: cfg.pos.y, z: cfg.pos.z },
      health: 100,
      maxHealth: 100,
      radius: 18,
      active: true,
    });
  });

  // 16 Large 110m-diameter Supersonic Aerobatic Rings (55m radius)
  const ringGeo = new THREE.TorusGeometry(55, 2.2, 12, 32);
  const ringMat = new THREE.MeshStandardMaterial({
    color: '#00ffcc',
    emissive: '#006655',
    metalness: 0.5,
    roughness: 0.3,
  });

  const ringDefs: { pos: THREE.Vector3; lookDir: THREE.Vector3 }[] = [];

  // 8 sequential high-altitude rings ahead of initial RCTP 3800m spawn along 053 deg
  for (let i = 0; i < 8; i++) {
    const distAhead = 2200 + i * 1600;
    const altClimb = 3750 + Math.cos(i * 0.5) * 260;
    const lateral = Math.sin(i * 0.6) * 280;
    const raw = rctpCenter.clone().addScaledVector(rctpFwd, distAhead).addScaledVector(rctpRight, lateral);
    const pos = raw.normalize().multiplyScalar(EARTH_RADIUS + altClimb);
    ringDefs.push({ pos, lookDir: rctpFwd.clone() });
  }

  // 8 departure rings climbing out from RCTP runway threshold
  for (let i = 0; i < 8; i++) {
    const distAhead = 2800 + i * 1400;
    const altClimb = 350 + i * 240;
    const lateral = Math.sin(i * 0.7) * 260;
    const raw = rctpCenter
      .clone()
      .addScaledVector(rctpFwd, distAhead)
      .addScaledVector(rctpRight, lateral);
    const pos = raw.normalize().multiplyScalar(EARTH_RADIUS + altClimb);
    ringDefs.push({ pos, lookDir: rctpFwd.clone() });
  }

  ringDefs.forEach((def, i) => {
    const ringMesh = new THREE.Mesh(ringGeo, ringMat.clone());
    ringMesh.position.copy(def.pos);
    ringMesh.lookAt(def.pos.clone().add(def.lookDir));
    ringMesh.frustumCulled = false;
    ringGroup.add(ringMesh);

    waypointRings.push({
      id: i,
      position: { x: def.pos.x, y: def.pos.y, z: def.pos.z },
      radius: 58,
      passed: false,
      rotationY: 0,
    });
  });

  return { droneTargets, droneGroup, waypointRings, ringGroup };
}
