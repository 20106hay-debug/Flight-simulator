import * as THREE from 'three';

export type SurfaceArchetype =
  | 'tactical-fighter'
  | 'stealth-ram'
  | 'weathered-cas'
  | 'thermal-tiles'
  | 'inconel-rocket'
  | 'civilian-airliner'
  | 'titanium-nozzle'
  | 'landing-strut'
  | 'tire-tread';

export interface AircraftSurfacePbrMaps {
  normalMap: THREE.Texture;
  bumpMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  metalnessMap: THREE.Texture;
}

const registeredTextures = new Set<THREE.Texture>();
let currentMaxAnisotropy = 16;

const cachedSurfacePbrMaps: Partial<Record<SurfaceArchetype, AircraftSurfacePbrMaps>> = {};
const cachedAlbedoTextures = new Map<string, THREE.Texture>();
const cachedMaterialPool = new Map<string, THREE.Material>();
const sharedMaterialSet = new Set<THREE.Material>();

/**
 * Deterministic fast PRNG for crisp repeatable surface micro-grain, weathering, and fastener scatter.
 */
function createSeededRng(seedInit: number): () => number {
  let state = seedInit >>> 0;
  if (state === 0) state = 0x9e3779b9;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function getMaxAircraftTextureAnisotropy(): number {
  return currentMaxAnisotropy;
}

/**
 * Returns true if the material is owned by the global shared PBR cache and must NOT be disposed
 * when swapping or unloading individual aircraft instances.
 */
export function isSharedAircraftMaterial(mat: THREE.Material | null | undefined): boolean {
  return Boolean(mat && sharedMaterialSet.has(mat));
}

/**
 * Returns true if the texture is owned by the global shared procedural cache and must NOT be disposed
 * when swapping or unloading individual aircraft instances.
 */
export function isSharedAircraftTexture(tex: THREE.Texture | null | undefined): boolean {
  return Boolean(tex && registeredTextures.has(tex));
}

export function getAircraftMaterialCacheStats(): {
  sharedMaterials: number;
  sharedTextures: number;
} {
  return {
    sharedMaterials: sharedMaterialSet.size,
    sharedTextures: registeredTextures.size,
  };
}

/**
 * Adjusts anisotropy on shared procedural aircraft textures based on quality tier
 * without recreating CanvasTextures or causing frame hitches.
 */
export function applyAircraftTextureQualityTier(
  effectiveLevel: 'LOW' | 'MED' | 'HIGH',
  gpuMaxAnisotropy: number = 16
): number {
  const tierCap = effectiveLevel === 'LOW' ? 2 : effectiveLevel === 'MED' ? 4 : 16;
  const target = Math.max(1, Math.min(tierCap, Math.round(gpuMaxAnisotropy || 1)));
  setMaxAircraftTextureAnisotropy(target);
  return target;
}

/**
 * Synchronize anisotropic filtering across all cached & newly generated aircraft textures
 * using WebGLRenderer.capabilities.getMaxAnisotropy().
 */
export function setMaxAircraftTextureAnisotropy(maxAnisotropy: number): void {
  const clamped = Number.isFinite(maxAnisotropy)
    ? Math.max(1, Math.min(16, Math.round(maxAnisotropy)))
    : 8;
  currentMaxAnisotropy = clamped;
  for (const tex of registeredTextures) {
    if (tex.anisotropy !== clamped) {
      tex.anisotropy = clamped;
      tex.needsUpdate = true;
    }
  }
}

export function createHeadlessTextureFallback(colorHex = '#808080', isSrgb = false): THREE.DataTexture {
  const c = new THREE.Color(colorHex);
  const data = new Uint8Array([
    Math.round(c.r * 255),
    Math.round(c.g * 255),
    Math.round(c.b * 255),
    255,
  ]);
  const tex = new THREE.DataTexture(data, 1, 1);
  tex.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = currentMaxAnisotropy;
  tex.needsUpdate = true;
  registeredTextures.add(tex);
  return tex;
}

export function configureSurfaceTexture<T extends THREE.Texture>(
  tex: T,
  options: {
    isSrgb: boolean;
    repeatX?: number;
    repeatY?: number;
    wrapS?: THREE.Wrapping;
    wrapT?: THREE.Wrapping;
  }
): T {
  tex.colorSpace = options.isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = currentMaxAnisotropy;
  tex.wrapS = options.wrapS ?? THREE.RepeatWrapping;
  tex.wrapT = options.wrapT ?? THREE.RepeatWrapping;
  if (options.repeatX !== undefined || options.repeatY !== undefined) {
    tex.repeat.set(options.repeatX ?? 1, options.repeatY ?? 1);
  }
  tex.needsUpdate = true;
  registeredTextures.add(tex);
  return tex;
}

export function getCachedPbrMaterial<T extends THREE.Material>(
  key: string,
  factory: () => T
): T {
  const existing = cachedMaterialPool.get(key);
  if (existing) return existing as T;
  const created = factory();
  cachedMaterialPool.set(key, created);
  sharedMaterialSet.add(created);
  return created;
}

/**
 * Pure Sobel heightfield -> tangent-space RGB normal buffer converter (tileable wrap-around).
 * Neutral flat surface produces RGB (128, 128, 255).
 */
export function generateSobelNormalBuffer(
  heightRgba: Uint8ClampedArray,
  width: number,
  height: number,
  strength: number = 2.4
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  const sampleH = (x: number, y: number): number => {
    const wx = ((x % width) + width) % width;
    const wy = ((y % height) + height) % height;
    return heightRgba[(wy * width + wx) * 4] / 255;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tl = sampleH(x - 1, y - 1);
      const t = sampleH(x, y - 1);
      const tr = sampleH(x + 1, y - 1);
      const l = sampleH(x - 1, y);
      const r = sampleH(x + 1, y);
      const bl = sampleH(x - 1, y + 1);
      const b = sampleH(x, y + 1);
      const br = sampleH(x + 1, y + 1);

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = dY * strength;
      let nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * width + x) * 4;
      out[idx] = Math.max(0, Math.min(255, Math.round((nx * 0.5 + 0.5) * 255)));
      out[idx + 1] = Math.max(0, Math.min(255, Math.round((ny * 0.5 + 0.5) * 255)));
      out[idx + 2] = Math.max(0, Math.min(255, Math.round((nz * 0.5 + 0.5) * 255)));
      out[idx + 3] = 255;
    }
  }
  return out;
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  return [canvas, ctx];
}

function heightCanvasToNormalTexture(
  heightCanvas: HTMLCanvasElement,
  strength: number,
  repeatX: number,
  repeatY: number
): THREE.CanvasTexture {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const hCtx = heightCanvas.getContext('2d')!;
  const imgData = hCtx.getImageData(0, 0, w, h);
  const normalBytes = generateSobelNormalBuffer(imgData.data, w, h, strength);

  const [nCanvas, nCtx] = createCanvas(w, h);
  const nImg = nCtx.createImageData(w, h);
  nImg.data.set(normalBytes);
  nCtx.putImageData(nImg, 0, 0);

  return configureSurfaceTexture(new THREE.CanvasTexture(nCanvas), {
    isSrgb: false,
    repeatX,
    repeatY,
  });
}

function addSurfaceMicroGrain(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  seed: number,
  options: {
    streakCount: number;
    speckleCount: number;
    streakAlpha: number;
    speckleAlpha: number;
    horizontal?: boolean;
  }
): void {
  const rng = createSeededRng(seed);
  for (let i = 0; i < options.streakCount; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const len = 18 + rng() * 68;
    const bright = rng() > 0.5;
    ctx.fillStyle = bright
      ? `rgba(255,255,255,${(options.streakAlpha * (0.4 + rng() * 0.6)).toFixed(3)})`
      : `rgba(0,0,0,${(options.streakAlpha * (0.4 + rng() * 0.6)).toFixed(3)})`;
    if (options.horizontal) {
      ctx.fillRect(x, y, len, 1 + (rng() > 0.7 ? 1 : 0));
    } else {
      ctx.fillRect(x, y, 1 + (rng() > 0.7 ? 1 : 0), len);
    }
  }
  for (let i = 0; i < options.speckleCount; i++) {
    const x = rng() * w;
    const y = rng() * h;
    const s = 1 + (rng() > 0.75 ? 1 : 0);
    const bright = rng() > 0.5;
    ctx.fillStyle = bright
      ? `rgba(255,255,255,${(options.speckleAlpha * rng()).toFixed(3)})`
      : `rgba(0,0,0,${(options.speckleAlpha * rng()).toFixed(3)})`;
    ctx.fillRect(x, y, s, s);
  }
}

function drawRivetRow(
  ctx: CanvasRenderingContext2D,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  step: number,
  radius: number,
  fillStyle: string
): void {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const dist = Math.hypot(dx, dy);
  if (dist < 1) return;
  const count = Math.floor(dist / step);
  ctx.fillStyle = fillStyle;
  for (let i = 1; i < count; i++) {
    const t = i / count;
    const rx = x0 + dx * t;
    const ry = y0 + dy * t;
    ctx.fillRect(rx - radius * 0.5, ry - radius * 0.5, radius, radius);
  }
}

function drawLowVisStencil(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  label: string,
  color: string,
  sizePx: number = 10
): void {
  ctx.save();
  ctx.fillStyle = color;
  ctx.font = `bold ${sizePx}px monospace`;
  ctx.fillText(label, x, y);
  ctx.restore();
}

function drawLowVisStarRoundel(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  alpha: number = 0.24
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.5, radius * 0.09);

  // Side bars
  const barW = radius * 0.95;
  const barH = radius * 0.42;
  ctx.strokeRect(cx - radius - barW, cy - barH * 0.5, barW, barH);
  ctx.strokeRect(cx + radius, cy - barH * 0.5, barW, barH);
  ctx.fillRect(cx - radius - barW, cy - barH * 0.14, barW, barH * 0.28);
  ctx.fillRect(cx + radius, cy - barH * 0.14, barW, barH * 0.28);

  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const ang = (i * Math.PI) / 5 - Math.PI / 2;
    const r = i % 2 === 0 ? radius * 0.85 : radius * 0.34;
    const px = cx + Math.cos(ang) * r;
    const py = cy + Math.sin(ang) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawEjectionSeatTriangle(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number = 34,
  alpha: number = 0.72
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + size, y + size * 0.55);
  ctx.lineTo(x, y + size * 1.1);
  ctx.closePath();
  ctx.fillStyle = '#facc15';
  ctx.fill();
  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 2.4;
  ctx.stroke();
  ctx.fillStyle = '#1e293b';
  ctx.font = 'bold 6px monospace';
  ctx.fillText('DANGER', x + 3, y + size * 0.52);
  ctx.fillText('SEAT', x + 4, y + size * 0.72);
  ctx.restore();
}

function drawSquadronBadge(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  color: string,
  alpha: number = 0.28
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2.0;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx + r * 0.85, cy - r * 0.35);
  ctx.lineTo(cx + r * 0.62, cy + r * 0.68);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx - r * 0.62, cy + r * 0.68);
  ctx.lineTo(cx - r * 0.85, cy - r * 0.35);
  ctx.closePath();
  ctx.stroke();
  // Stylized swept chevron inside shield
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.48, cy + r * 0.24);
  ctx.lineTo(cx, cy - r * 0.42);
  ctx.lineTo(cx + r * 0.48, cy + r * 0.24);
  ctx.lineTo(cx, cy + r * 0.04);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawHatchPaintChipping(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  rng: () => number
): void {
  ctx.save();
  ctx.fillStyle = 'rgba(226, 232, 240, 0.26)';
  for (let i = 0; i < 16; i++) {
    const edge = i % 4;
    const cx = edge < 2 ? x + rng() * w : edge === 2 ? x : x + w - 2;
    const cy = edge >= 2 ? y + rng() * h : edge === 0 ? y : y + h - 2;
    ctx.fillRect(cx - 1, cy - 1, 2 + rng() * 4, 1.5 + rng() * 2);
  }
  ctx.restore();
}

function drawAftTitaniumHeatTint(ctx: CanvasRenderingContext2D, size: number): void {
  ctx.save();
  const heatGrad = ctx.createLinearGradient(0, size * 0.82, 0, size);
  heatGrad.addColorStop(0, 'rgba(30, 64, 175, 0.0)');
  heatGrad.addColorStop(0.45, 'rgba(109, 40, 217, 0.08)');
  heatGrad.addColorStop(0.75, 'rgba(180, 83, 9, 0.10)');
  heatGrad.addColorStop(1, 'rgba(15, 23, 42, 0.18)');
  ctx.fillStyle = heatGrad;
  ctx.fillRect(0, size * 0.82, size, size * 0.18);
  ctx.restore();
}

function buildArchetypePbrMaps(archetype: SurfaceArchetype): AircraftSurfacePbrMaps {
  const size = archetype === 'landing-strut' ? 512 : 1024;
  const repeat = archetype === 'thermal-tiles' ? 3 : archetype === 'civilian-airliner' ? 2 : archetype === 'tire-tread' ? 1 : 2;
  const repeatY = archetype === 'civilian-airliner' ? 1 : repeat;

  const [hCanvas, hCtx] = createCanvas(size, size);
  const [rCanvas, rCtx] = createCanvas(size, size);
  const [mCanvas, mCtx] = createCanvas(size, size);

  if (archetype === 'stealth-ram') {
    // RAM stealth panels: putty-sealed low-RCS joints, sawtooth edge bands, minimal exposed fasteners
    hCtx.fillStyle = '#848484';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#626262'; // ~0.38 satin metallic RAM base
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#b8b8b8'; // ~0.72 metallic RAM sheen
    mCtx.fillRect(0, 0, size, size);

    addSurfaceMicroGrain(hCtx, size, size, 2201, {
      streakCount: 450,
      speckleCount: 2800,
      streakAlpha: 0.04,
      speckleAlpha: 0.045,
    });
    addSurfaceMicroGrain(rCtx, size, size, 2202, {
      streakCount: 300,
      speckleCount: 2200,
      streakAlpha: 0.08,
      speckleAlpha: 0.08,
    });

    // Subtle recessed stealth panel seams with raised edge bevel for crisp Sobel 3D relief
    for (let x = 128; x < size; x += 256) {
      hCtx.strokeStyle = '#505050';
      hCtx.lineWidth = 2.2;
      hCtx.beginPath();
      hCtx.moveTo(x, 0);
      hCtx.lineTo(x, size);
      hCtx.stroke();
      hCtx.strokeStyle = '#929292';
      hCtx.lineWidth = 1.2;
      hCtx.beginPath();
      hCtx.moveTo(x + 2.2, 0);
      hCtx.lineTo(x + 2.2, size);
      hCtx.stroke();
    }
    for (let y = 96; y < size; y += 192) {
      hCtx.strokeStyle = '#505050';
      hCtx.lineWidth = 2.2;
      hCtx.beginPath();
      hCtx.moveTo(0, y);
      hCtx.lineTo(size, y);
      hCtx.stroke();
      hCtx.strokeStyle = '#929292';
      hCtx.lineWidth = 1.2;
      hCtx.beginPath();
      hCtx.moveTo(0, y + 2.2);
      hCtx.lineTo(size, y + 2.2);
      hCtx.stroke();
    }

    // Sawtooth dielectric RAM edge tape bands (distinct matte roughness + low metalness contrast!)
    const drawSawtoothDataBand = (yPos: number, toothW: number, toothH: number) => {
      const tracePath = (ctx: CanvasRenderingContext2D) => {
        ctx.beginPath();
        ctx.moveTo(0, yPos);
        for (let x = 0; x <= size; x += toothW) {
          ctx.lineTo(x + toothW * 0.5, yPos - toothH);
          ctx.lineTo(x + toothW, yPos);
        }
        ctx.lineTo(size, yPos + 10);
        for (let x = size; x >= 0; x -= toothW) {
          ctx.lineTo(x - toothW * 0.5, yPos + 10 + toothH * 0.55);
          ctx.lineTo(x - toothW, yPos + 10);
        }
        ctx.closePath();
      };
      hCtx.fillStyle = '#969696';
      tracePath(hCtx);
      hCtx.fill();

      rCtx.fillStyle = '#9e9e9e'; // Matte dielectric RAM tape (~0.62 roughness)
      tracePath(rCtx);
      rCtx.fill();

      mCtx.fillStyle = '#383838'; // Low dielectric metalness (~0.22)
      tracePath(mCtx);
      mCtx.fill();
    };

    drawSawtoothDataBand(192, 48, 22);
    drawSawtoothDataBand(512, 56, 26);
    drawSawtoothDataBand(824, 48, 22);

    // Flush diamond access bays
    for (const [hx, hy, hw, hh] of [
      [272, 288, 192, 124],
      [620, 608, 216, 136],
    ]) {
      hCtx.strokeStyle = '#484848';
      hCtx.lineWidth = 3;
      hCtx.strokeRect(hx, hy, hw, hh);
      rCtx.strokeStyle = '#a8a8a8';
      rCtx.lineWidth = 8;
      rCtx.strokeRect(hx, hy, hw, hh);
      mCtx.strokeStyle = '#404040';
      mCtx.lineWidth = 8;
      mCtx.strokeRect(hx, hy, hw, hh);
    }

    // Subtle recessed fasteners
    hCtx.fillStyle = '#606060';
    for (let y = 192; y < size; y += 320) {
      for (let x = 24; x < size; x += 32) {
        hCtx.fillRect(x, y - 4, 2.5, 2.5);
      }
    }
  } else if (archetype === 'weathered-cas') {
    // Rugged CAS aircraft: deep overlapping panel lines, domed industrial rivets, oil/soot & bare chipped edges
    hCtx.fillStyle = '#848484';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#c8c8c8'; // Matte tactical paint (~0.78 roughness)
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#242424'; // Matte paint (~0.14 metalness)
    mCtx.fillRect(0, 0, size, size);

    addSurfaceMicroGrain(hCtx, size, size, 1001, {
      streakCount: 700,
      speckleCount: 4200,
      streakAlpha: 0.07,
      speckleAlpha: 0.08,
    });
    addSurfaceMicroGrain(rCtx, size, size, 1002, {
      streakCount: 520,
      speckleCount: 3000,
      streakAlpha: 0.11,
      speckleAlpha: 0.09,
    });

    // Overlapping skin panels with subtle step relief
    const rng = createSeededRng(1008);
    for (let i = 0; i < 22; i++) {
      const px = Math.floor(rng() * 8) * 128;
      const py = Math.floor(rng() * 8) * 128;
      const pw = 128 * (1 + (i % 2));
      const ph = 128;
      hCtx.fillStyle = i % 2 === 0 ? '#8d8d8d' : '#7b7b7b';
      hCtx.fillRect(px, py, pw, ph);
      rCtx.fillStyle = i % 3 === 0 ? '#b2b2b2' : '#d6d6d6';
      rCtx.fillRect(px, py, pw, ph);
    }

    // Deep panel seams + beveled plate lip + chipped bare aluminum edges
    for (let y = 64; y < size; y += 128) {
      hCtx.strokeStyle = '#2c2c2c';
      hCtx.lineWidth = 3;
      hCtx.beginPath();
      hCtx.moveTo(0, y);
      hCtx.lineTo(size, y);
      hCtx.stroke();
      hCtx.strokeStyle = '#9c9c9c';
      hCtx.lineWidth = 1.4;
      hCtx.beginPath();
      hCtx.moveTo(0, y + 2.5);
      hCtx.lineTo(size, y + 2.5);
      hCtx.stroke();
      rCtx.strokeStyle = '#dedede';
      rCtx.lineWidth = 4;
      rCtx.beginPath();
      rCtx.moveTo(0, y);
      rCtx.lineTo(size, y);
      rCtx.stroke();
    }
    for (let x = 96; x < size; x += 128) {
      hCtx.strokeStyle = '#2c2c2c';
      hCtx.lineWidth = 2.6;
      hCtx.beginPath();
      hCtx.moveTo(x, 0);
      hCtx.lineTo(x, size);
      hCtx.stroke();
      hCtx.strokeStyle = '#9a9a9a';
      hCtx.lineWidth = 1.2;
      hCtx.beginPath();
      hCtx.moveTo(x + 2.2, 0);
      hCtx.lineTo(x + 2.2, size);
      hCtx.stroke();
    }

    // Prominent dual-row domed rivets + bare metallic heads
    for (let y = 64; y < size; y += 128) {
      drawRivetRow(hCtx, 0, y - 7, size, y - 7, 18, 3, '#c4c4c4');
      drawRivetRow(hCtx, 0, y + 7, size, y + 7, 18, 3, '#c4c4c4');
      drawRivetRow(mCtx, 0, y - 7, size, y - 7, 18, 3, '#b8b8b8');
      drawRivetRow(rCtx, 0, y - 7, size, y - 7, 18, 3, '#5c5c5c');
    }
    // Chipped bare aluminum patches near inspection doors
    for (let i = 0; i < 36; i++) {
      const cx = (i * 157) % (size - 32);
      const cy = (i * 103) % (size - 24);
      mCtx.fillStyle = '#cfcfcf'; // Exposed aluminum chip
      mCtx.fillRect(cx, cy, 14, 4);
      rCtx.fillStyle = '#525252';
      rCtx.fillRect(cx, cy, 14, 4);
    }
  } else if (archetype === 'thermal-tiles') {
    // Hypersonic staggered TPS tiles with recessed expansion gaps & metallic retainer clips
    hCtx.fillStyle = '#929292';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#d4d4d4'; // Matte carbon-carbon TPS (~0.83 roughness)
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#3c3c3c'; // Low metalness (~0.24)
    mCtx.fillRect(0, 0, size, size);

    const rng = createSeededRng(7272);
    const tileH = 64;
    const tileW = 96;
    for (let row = 0; row < size / tileH; row++) {
      const y = row * tileH;
      const offset = (row % 2) * (tileW / 2);
      for (let col = -1; col < size / tileW + 2; col++) {
        const x = col * tileW + offset;
        const hVal = 136 + Math.floor(rng() * 18);
        const rVal = 196 + Math.floor(rng() * 40);
        const mVal = 48 + Math.floor(rng() * 28);
        hCtx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
        hCtx.fillRect(x + 2, y + 2, tileW - 4, tileH - 4);
        rCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
        rCtx.fillRect(x + 2, y + 2, tileW - 4, tileH - 4);
        mCtx.fillStyle = `rgb(${mVal},${mVal},${mVal})`;
        mCtx.fillRect(x + 2, y + 2, tileW - 4, tileH - 4);

        // Metallic corner titanium fastener dots
        hCtx.fillStyle = '#686868';
        hCtx.fillRect(x + 6, y + 6, 3, 3);
        hCtx.fillRect(x + tileW - 9, y + tileH - 9, 3, 3);
        mCtx.fillStyle = '#b4b4b4';
        mCtx.fillRect(x + 6, y + 6, 3, 3);
        mCtx.fillRect(x + tileW - 9, y + tileH - 9, 3, 3);
      }
    }
    addSurfaceMicroGrain(hCtx, size, size, 7273, {
      streakCount: 420,
      speckleCount: 4500,
      streakAlpha: 0.05,
      speckleAlpha: 0.08,
    });
    hCtx.strokeStyle = '#303030';
    hCtx.lineWidth = 3;
    for (let y = 0; y < size; y += tileH) {
      hCtx.beginPath();
      hCtx.moveTo(0, y);
      hCtx.lineTo(size, y);
      hCtx.stroke();
    }
  } else if (archetype === 'civilian-airliner') {
    // Sleek composite barrel rings, crisp fuselage doors/latches, glossy clearcoat finish
    hCtx.fillStyle = '#848484';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#404040'; // Smooth glossy clearcoat (~0.25 roughness)
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#2e2e2e'; // Composite CFRP base (~0.18 metalness)
    mCtx.fillRect(0, 0, size, size);

    addSurfaceMicroGrain(hCtx, size, size, 3501, {
      streakCount: 280,
      speckleCount: 1600,
      streakAlpha: 0.025,
      speckleAlpha: 0.03,
      horizontal: true,
    });

    // Subtle pressurized barrel ring joints, stringer seams & micro-bevel highlights
    for (let y = 64; y < size; y += 96) {
      hCtx.strokeStyle = '#5a5a5a';
      hCtx.lineWidth = 2;
      hCtx.beginPath();
      hCtx.moveTo(0, y);
      hCtx.lineTo(size, y);
      hCtx.stroke();
      hCtx.strokeStyle = '#909090';
      hCtx.lineWidth = 1;
      hCtx.beginPath();
      hCtx.moveTo(0, y + 1.8);
      hCtx.lineTo(size, y + 1.8);
      hCtx.stroke();
    }
    for (let x = 64; x < size; x += 128) {
      hCtx.strokeStyle = '#5e5e5e';
      hCtx.lineWidth = 2;
      hCtx.beginPath();
      hCtx.moveTo(x, 0);
      hCtx.lineTo(x, size);
      hCtx.stroke();
      hCtx.strokeStyle = '#8e8e8e';
      hCtx.lineWidth = 1;
      hCtx.beginPath();
      hCtx.moveTo(x + 1.8, 0);
      hCtx.lineTo(x + 1.8, size);
      hCtx.stroke();
    }

    // Crisp recessed passenger/service door frames & metallic handles
    for (let i = 0; i < 4; i++) {
      const dx = 120 + i * 240;
      const dy = 480;
      hCtx.strokeStyle = '#383838';
      hCtx.lineWidth = 3;
      hCtx.strokeRect(dx, dy, 64, 118);
      mCtx.fillStyle = '#dcdcdc'; // Brushed steel door handle & hinge plate
      mCtx.fillRect(dx + 46, dy + 54, 10, 18);
      rCtx.fillStyle = '#2c2c2c';
      rCtx.fillRect(dx + 46, dy + 54, 10, 18);
    }

    // Flush rivets along barrel seams
    for (let y = 64; y < size; y += 96) {
      drawRivetRow(hCtx, 0, y - 4, size, y - 4, 24, 2, '#9e9e9e');
    }
  } else if (archetype === 'titanium-nozzle') {
    // Heat-tempered machined titanium nozzle leaves & axial brushed ridges
    hCtx.fillStyle = '#808080';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#424242'; // Brushed hot alloy (~0.26 roughness)
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#eaeaea'; // High metalness (~0.92)
    mCtx.fillRect(0, 0, size, size);

    addSurfaceMicroGrain(hCtx, size, size, 9001, {
      streakCount: 950,
      speckleCount: 1800,
      streakAlpha: 0.08,
      speckleAlpha: 0.05,
      horizontal: false,
    });

    // Machined overlapping nozzle petal grooves & reinforcing ribs
    for (let x = 0; x < size; x += 64) {
      hCtx.fillStyle = '#404040';
      hCtx.fillRect(x, 0, 6, size);
      hCtx.fillStyle = '#a8a8a8';
      hCtx.fillRect(x + 8, 0, 8, size);
      hCtx.fillStyle = '#929292';
      hCtx.fillRect(x + 28, 0, 6, size);
      rCtx.fillStyle = '#6e6e6e';
      rCtx.fillRect(x, 0, 6, size);
    }
    // Carbon soot roughening near trailing lip
    const sootGrad = rCtx.createLinearGradient(0, size * 0.65, 0, size);
    sootGrad.addColorStop(0, 'rgba(175,175,175,0)');
    sootGrad.addColorStop(1, 'rgba(175,175,175,0.85)');
    rCtx.fillStyle = sootGrad;
    rCtx.fillRect(0, size * 0.65, size, size * 0.35);

    const mSootGrad = mCtx.createLinearGradient(0, size * 0.72, 0, size);
    mSootGrad.addColorStop(0, 'rgba(90,90,90,0)');
    mSootGrad.addColorStop(1, 'rgba(90,90,90,0.75)');
    mCtx.fillStyle = mSootGrad;
    mCtx.fillRect(0, size * 0.72, size, size * 0.28);
  } else if (archetype === 'landing-strut') {
    // Painted aluminum oleo housing, machined steel collars, hydraulic fittings
    hCtx.fillStyle = '#848484';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#565656';
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#989898';
    mCtx.fillRect(0, 0, size, size);

    addSurfaceMicroGrain(hCtx, size, size, 4401, {
      streakCount: 380,
      speckleCount: 1400,
      streakAlpha: 0.06,
      speckleAlpha: 0.05,
      horizontal: true,
    });
    for (let y = 32; y < size; y += 64) {
      hCtx.fillStyle = '#484848';
      hCtx.fillRect(0, y, size, 4);
      hCtx.fillStyle = '#a4a4a4';
      hCtx.fillRect(0, y + 4, size, 3);
      mCtx.fillStyle = '#e0e0e0';
      mCtx.fillRect(0, y + 4, size, 6);
    }
  } else if (archetype === 'tire-tread') {
    // Deep circumferential rubber tread channels & sidewall micro-ribs
    hCtx.fillStyle = '#8e8e8e';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#d8d8d8'; // Vulcanized rubber (~0.85 roughness)
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#121212'; // Non-metallic rubber (~0.07)
    mCtx.fillRect(0, 0, size, size);

    addSurfaceMicroGrain(hCtx, size, size, 5501, {
      streakCount: 400,
      speckleCount: 5000,
      streakAlpha: 0.05,
      speckleAlpha: 0.09,
    });
    for (let x = 96; x < size - 80; x += 148) {
      hCtx.fillStyle = '#282828';
      hCtx.fillRect(x, 0, 44, size);
      rCtx.fillStyle = '#f0f0f0';
      rCtx.fillRect(x, 0, 44, size);
    }
    for (let y = 0; y < size; y += 48) {
      hCtx.fillStyle = '#484848';
      hCtx.fillRect(0, y, 80, 10);
      hCtx.fillRect(size - 80, y, 80, 10);
    }
  } else if (archetype === 'inconel-rocket') {
    // High-temp Inconel-X nickel-chromium superalloy barrel sections, thermal expansion ribs & machined rivets
    hCtx.fillStyle = '#828282';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#727272'; // Satin heat-oxidized nickel superalloy (~0.45 roughness for crisp sun rim highlights)
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#cccccc'; // High Inconel-X superalloy metalness (~0.80)
    mCtx.fillRect(0, 0, size, size);

    addSurfaceMicroGrain(hCtx, size, size, 1515, {
      streakCount: 740,
      speckleCount: 4200,
      streakAlpha: 0.06,
      speckleAlpha: 0.065,
      horizontal: true,
    });
    addSurfaceMicroGrain(rCtx, size, size, 1516, {
      streakCount: 540,
      speckleCount: 2800,
      streakAlpha: 0.12,
      speckleAlpha: 0.10,
      horizontal: true,
    });

    const rng = createSeededRng(1519);
    for (let i = 0; i < 36; i++) {
      const px = Math.floor(rng() * 8) * 128;
      const py = Math.floor(rng() * 8) * 128;
      const pw = 128;
      const ph = 64 + (i % 2) * 64;
      const rV = 94 + Math.floor(rng() * 76);
      const mV = 166 + Math.floor(rng() * 70);
      rCtx.fillStyle = `rgb(${rV},${rV},${rV})`;
      rCtx.fillRect(px, py, pw, ph);
      mCtx.fillStyle = `rgb(${mV},${mV},${mV})`;
      mCtx.fillRect(px, py, pw, ph);
    }

    // Axial Inconel barrel ring seams + thermal slip-joint expansion notches
    for (let x = 64; x < size; x += 128) {
      hCtx.strokeStyle = '#242424';
      hCtx.lineWidth = 3.0;
      hCtx.beginPath();
      hCtx.moveTo(x, 0);
      hCtx.lineTo(x, size);
      hCtx.stroke();
      hCtx.strokeStyle = '#c4c4c4';
      hCtx.lineWidth = 1.5;
      hCtx.beginPath();
      hCtx.moveTo(x + 2.8, 0);
      hCtx.lineTo(x + 2.8, size);
      hCtx.stroke();
      drawRivetRow(hCtx, x - 6, 0, x - 6, size, 18, 2.2, '#c8c8c8');
      drawRivetRow(hCtx, x + 7, 0, x + 7, size, 18, 2.2, '#c8c8c8');
      drawRivetRow(mCtx, x - 6, 0, x - 6, size, 18, 2.2, '#ececec');
    }
    for (let y = 96; y < size; y += 128) {
      hCtx.strokeStyle = '#2c2c2c';
      hCtx.lineWidth = 2.4;
      hCtx.beginPath();
      hCtx.moveTo(0, y);
      hCtx.lineTo(size, y);
      hCtx.stroke();
      drawRivetRow(hCtx, 0, y - 5, size, y - 5, 22, 2.0, '#c0c0c0');
    }

    // Recessed cryogenic LOX / ammonia umbilical plates & RCS thruster bezel collars
    for (const [hx, hy, hw, hh] of [
      [192, 210, 112, 74],
      [576, 460, 128, 84],
      [320, 740, 118, 76],
    ]) {
      hCtx.strokeStyle = '#282828';
      hCtx.lineWidth = 2.6;
      hCtx.strokeRect(hx, hy, hw, hh);
      mCtx.fillStyle = '#e5e5e5';
      mCtx.fillRect(hx + 10, hy + 10, 18, 12);
      rCtx.fillStyle = '#383838';
      rCtx.fillRect(hx + 10, hy + 10, 18, 12);
    }
  } else {
    // Default 'tactical-fighter' (F-16C / F-14D): crisp asymmetric plates, access hatches, brushed alloy & rivets
    hCtx.fillStyle = '#848484';
    hCtx.fillRect(0, 0, size, size);
    rCtx.fillStyle = '#5e5e5e'; // ~0.37 tactical metallic satin
    rCtx.fillRect(0, 0, size, size);
    mCtx.fillStyle = '#a8a8a8'; // ~0.66 base metallic sheen
    mCtx.fillRect(0, 0, size, size);

    addSurfaceMicroGrain(hCtx, size, size, 1614, {
      streakCount: 680,
      speckleCount: 3200,
      streakAlpha: 0.05,
      speckleAlpha: 0.055,
      horizontal: true,
    });
    addSurfaceMicroGrain(rCtx, size, size, 1615, {
      streakCount: 420,
      speckleCount: 2400,
      streakAlpha: 0.09,
      speckleAlpha: 0.08,
      horizontal: true,
    });

    // Panel-to-panel tonal roughness/metalness variation (breaks plastic uniformity completely!)
    const rng = createSeededRng(1618);
    for (let i = 0; i < 28; i++) {
      const px = Math.floor(rng() * 8) * 128;
      const py = Math.floor(rng() * 8) * 128;
      const pw = 128 + (i % 3) * 64;
      const ph = 64 + (i % 2) * 64;
      const rV = 74 + Math.floor(rng() * 58);
      const mV = 128 + Math.floor(rng() * 72);
      rCtx.fillStyle = `rgb(${rV},${rV},${rV})`;
      rCtx.fillRect(px, py, pw, ph);
      mCtx.fillStyle = `rgb(${mV},${mV},${mV})`;
      mCtx.fillRect(px, py, pw, ph);
    }

    // Crisp panel seams with sheet-metal bevel edge highlight
    for (let y = 64; y < size; y += 128) {
      hCtx.strokeStyle = '#363636';
      hCtx.lineWidth = 2.4;
      hCtx.beginPath();
      hCtx.moveTo(0, y);
      hCtx.lineTo(size, y);
      hCtx.stroke();
      hCtx.strokeStyle = '#9e9e9e';
      hCtx.lineWidth = 1.2;
      hCtx.beginPath();
      hCtx.moveTo(0, y + 2.2);
      hCtx.lineTo(size, y + 2.2);
      hCtx.stroke();
    }
    for (let x = 96; x < size; x += 192) {
      hCtx.strokeStyle = '#363636';
      hCtx.lineWidth = 2.4;
      hCtx.beginPath();
      hCtx.moveTo(x, 0);
      hCtx.lineTo(x, size);
      hCtx.stroke();
      hCtx.strokeStyle = '#9a9a9a';
      hCtx.lineWidth = 1.2;
      hCtx.beginPath();
      hCtx.moveTo(x + 2.2, 0);
      hCtx.lineTo(x + 2.2, size);
      hCtx.stroke();
    }

    // Avionics / maintenance inspection hatches with fastener frames
    for (const [hx, hy, hw, hh] of [
      [216, 268, 136, 86],
      [618, 528, 152, 98],
      [148, 780, 118, 72],
    ]) {
      hCtx.strokeStyle = '#303030';
      hCtx.lineWidth = 2.4;
      hCtx.strokeRect(hx, hy, hw, hh);
      hCtx.fillStyle = '#a4a4a4';
      hCtx.fillRect(hx + 8, hy + 8, 22, 9);
      mCtx.fillStyle = '#dcdcdc'; // Bare metal latch
      mCtx.fillRect(hx + 8, hy + 8, 22, 9);
      rCtx.fillStyle = '#343434';
      rCtx.fillRect(hx + 8, hy + 8, 22, 9);
    }

    // Dual-row flush rivets along horizontal & vertical seams
    for (let y = 64; y < size; y += 128) {
      drawRivetRow(hCtx, 0, y - 5, size, y - 5, 22, 2.2, '#b6b6b6');
      drawRivetRow(hCtx, 0, y + 5, size, y + 5, 22, 2.2, '#b6b6b6');
      drawRivetRow(mCtx, 0, y - 5, size, y - 5, 22, 2.2, '#d8d8d8');
    }
    for (let x = 96; x < size; x += 192) {
      drawRivetRow(hCtx, x - 5, 0, x - 5, size, 26, 2.0, '#b0b0b0');
      drawRivetRow(mCtx, x - 5, 0, x - 5, size, 26, 2.0, '#d0d0d0');
    }
  }

  const normalMap = heightCanvasToNormalTexture(
    hCanvas,
    archetype === 'stealth-ram' ? 1.8 : archetype === 'weathered-cas' ? 3.1 : archetype === 'inconel-rocket' ? 2.8 : 2.4,
    repeat,
    repeatY
  );
  const bumpMap = configureSurfaceTexture(new THREE.CanvasTexture(hCanvas), {
    isSrgb: false,
    repeatX: repeat,
    repeatY,
  });
  const roughnessMap = configureSurfaceTexture(new THREE.CanvasTexture(rCanvas), {
    isSrgb: false,
    repeatX: repeat,
    repeatY,
  });
  const metalnessMap = configureSurfaceTexture(new THREE.CanvasTexture(mCanvas), {
    isSrgb: false,
    repeatX: repeat,
    repeatY,
  });

  return { normalMap, bumpMap, roughnessMap, metalnessMap };
}

export function getAircraftSurfacePbrMaps(archetype: SurfaceArchetype): AircraftSurfacePbrMaps {
  const existing = cachedSurfacePbrMaps[archetype];
  if (existing) return existing;

  if (typeof document === 'undefined') {
    const neutralNormal = createHeadlessTextureFallback('#8080ff', false);
    const neutralBump = createHeadlessTextureFallback('#808080', false);
    const neutralRough = createHeadlessTextureFallback(
      archetype === 'weathered-cas' || archetype === 'thermal-tiles'
        ? '#d0d0d0'
        : archetype === 'inconel-rocket'
        ? '#929292'
        : '#707070',
      false
    );
    const neutralMetal = createHeadlessTextureFallback(
      archetype === 'weathered-cas' || archetype === 'civilian-airliner'
        ? '#303030'
        : archetype === 'inconel-rocket'
        ? '#bcbcbc'
        : '#b0b0b0',
      false
    );
    const bundle: AircraftSurfacePbrMaps = {
      normalMap: neutralNormal,
      bumpMap: neutralBump,
      roughnessMap: neutralRough,
      metalnessMap: neutralMetal,
    };
    cachedSurfacePbrMaps[archetype] = bundle;
    return bundle;
  }

  const bundle = buildArchetypePbrMaps(archetype);
  cachedSurfacePbrMaps[archetype] = bundle;
  return bundle;
}

/**
 * 1024x1024 Tactical / Have Glass / Thunderbirds Jet Skin Albedo (cached per hullHex).
 */
export function createAircraftSkinTextureHiRes(hullHex: string): THREE.Texture {
  const key = `f16_skin_${hullHex}`;
  const cached = cachedAlbedoTextures.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback(hullHex, true);
    cachedAlbedoTextures.set(key, fb);
    return fb;
  }

  const size = 1024;
  const [canvas, ctx] = createCanvas(size, size);
  ctx.fillStyle = hullHex;
  ctx.fillRect(0, 0, size, size);

  const rng = createSeededRng(1605);
  for (let i = 0; i < 24; i++) {
    const x = Math.floor(rng() * 8) * 128;
    const y = Math.floor(rng() * 8) * 128;
    const w = 128 + (i % 3) * 64;
    const h = 64 + (i % 2) * 64;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.014)' : 'rgba(15,23,42,0.016)';
    ctx.fillRect(x, y, w, h);
  }

  addSurfaceMicroGrain(ctx, size, size, 1606, {
    streakCount: 640,
    speckleCount: 3800,
    streakAlpha: 0.022,
    speckleAlpha: 0.024,
    horizontal: true,
  });

  // Hydraulic / exhaust weathering streaks
  for (let i = 0; i < 20; i++) {
    const sx = (i * 137) % 940;
    const sy = (i * 128) % 880;
    const g = ctx.createLinearGradient(sx, sy, sx, sy + 96);
    g.addColorStop(0, 'rgba(15, 23, 42, 0.07)');
    g.addColorStop(1, 'rgba(15, 23, 42, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx, sy, 8 + (i % 3) * 4, 96);
  }

  // Crisp subtle panel seams + inspection hatches
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.14)';
  ctx.lineWidth = 1.4;
  for (let y = 64; y < size; y += 128) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  for (let x = 96; x < size; x += 192) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }
  ctx.strokeRect(216, 268, 136, 86);
  ctx.strokeRect(618, 528, 152, 98);

  // Dual-row flush rivets
  drawRivetRow(ctx, 0, 60, size, 60, 22, 2, 'rgba(15, 23, 42, 0.26)');
  for (let y = 192; y < size; y += 128) {
    drawRivetRow(ctx, 0, y - 5, size, y - 5, 22, 2, 'rgba(15, 23, 42, 0.24)');
  }

  // Hatch fastener frames + edge paint chipping from repeated maintenance
  drawHatchPaintChipping(ctx, 216, 268, 136, 86, rng);
  drawHatchPaintChipping(ctx, 618, 528, 152, 98, rng);

  // Subtle leading-edge rain/sand erosion along seam front lip
  ctx.fillStyle = 'rgba(203, 213, 225, 0.12)';
  for (let i = 0; i < 65; i++) {
    ctx.fillRect(rng() * size, 62 + rng() * 8, 2 + rng() * 6, 1.5);
  }

  // Airflow-oriented grease & hydraulic weeping streaks behind hinges
  for (let i = 0; i < 14; i++) {
    const sx = 64 + i * 70;
    const sy = (i * 173) % 720;
    const g = ctx.createLinearGradient(sx, sy, sx + 88, sy);
    g.addColorStop(0, 'rgba(15, 23, 42, 0.14)');
    g.addColorStop(1, 'rgba(15, 23, 42, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx, sy, 88, 2 + (i % 3));
  }

  // Subtle aft titanium heat bluing / scorch sheen
  drawAftTitaniumHeatTint(ctx, size);

  // Low-vis aviation warning stencils, ejection seat triangle, squadron badge & serial
  drawLowVisStencil(ctx, 226, 286, 'NO STEP', 'rgba(220, 38, 38, 0.44)', 11);
  drawLowVisStencil(ctx, 628, 546, 'RESCUE ->', 'rgba(234, 179, 8, 0.48)', 11);
  drawLowVisStencil(ctx, 152, 796, 'DANGER JET INTAKE', 'rgba(220, 38, 38, 0.36)', 10);
  drawLowVisStencil(ctx, 740, 212, 'AF 88-0541', 'rgba(15, 23, 42, 0.42)', 12);
  drawLowVisStencil(ctx, 740, 228, 'NO PUSH • LIFT HERE', 'rgba(15, 23, 42, 0.28)', 8);
  drawEjectionSeatTriangle(ctx, 392, 266, 30, 0.62);
  drawSquadronBadge(ctx, 840, 412, 28, '#334155', 0.26);
  drawLowVisStarRoundel(ctx, 496, 408, 28, '#cbd5e1', 0.24);

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    repeatX: 2,
    repeatY: 2,
  });
  cachedAlbedoTextures.set(key, tex);
  return tex;
}

/**
 * 1024x1024 F-22A Raptor Metallic Silver-Grey RAM & Sawtooth Tape Albedo.
 */
export function createF22RamSkinTextureHiRes(hullHex: string, sawtoothHex: string): THREE.Texture {
  const key = `f22_ram_${hullHex}_${sawtoothHex}`;
  const cached = cachedAlbedoTextures.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback(hullHex, true);
    cachedAlbedoTextures.set(key, fb);
    return fb;
  }

  const size = 1024;
  const [canvas, ctx] = createCanvas(size, size);
  ctx.fillStyle = hullHex;
  ctx.fillRect(0, 0, size, size);

  const rng = createSeededRng(2299);
  for (let i = 0; i < 28; i++) {
    const x = Math.floor(rng() * 8) * 128;
    const y = Math.floor(rng() * 8) * 128;
    const w = 128 + (i % 3) * 64;
    const h = 96 + (i % 3) * 32;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(226, 232, 240, 0.048)' : 'rgba(15, 23, 42, 0.052)';
    ctx.fillRect(x, y, w, h);
  }

  addSurfaceMicroGrain(ctx, size, size, 2298, {
    streakCount: 420,
    speckleCount: 3400,
    streakAlpha: 0.028,
    speckleAlpha: 0.038,
  });

  const drawSawtoothBand = (yPos: number, toothW: number, toothH: number) => {
    ctx.fillStyle = sawtoothHex;
    ctx.beginPath();
    ctx.moveTo(0, yPos);
    for (let x = 0; x <= size; x += toothW) {
      ctx.lineTo(x + toothW * 0.5, yPos - toothH);
      ctx.lineTo(x + toothW, yPos);
    }
    ctx.lineTo(size, yPos + 10);
    for (let x = size; x >= 0; x -= toothW) {
      ctx.lineTo(x - toothW * 0.5, yPos + 10 + toothH * 0.55);
      ctx.lineTo(x - toothW, yPos + 10);
    }
    ctx.closePath();
    ctx.fill();
  };

  drawSawtoothBand(192, 48, 22);
  drawSawtoothBand(512, 56, 26);
  drawSawtoothBand(824, 48, 22);

  // Sawtooth RAM access hatches + seam lines
  ctx.strokeStyle = sawtoothHex;
  ctx.lineWidth = 7;
  ctx.strokeRect(272, 288, 192, 124);
  ctx.strokeRect(620, 608, 216, 136);

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.24)';
  ctx.lineWidth = 1.8;
  for (let x = 128; x < size; x += 256) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }

  drawHatchPaintChipping(ctx, 272, 288, 192, 124, rng);
  drawHatchPaintChipping(ctx, 620, 608, 216, 136, rng);
  drawAftTitaniumHeatTint(ctx, size);

  drawLowVisStencil(ctx, 288, 320, 'NO STEP', 'rgba(226, 232, 240, 0.38)', 11);
  drawLowVisStencil(ctx, 288, 336, 'DO NOT PAINT RAM', 'rgba(226, 232, 240, 0.24)', 8);
  drawLowVisStencil(ctx, 636, 642, 'AF 07-146', 'rgba(226, 232, 240, 0.36)', 11);
  drawLowVisStencil(ctx, 636, 658, 'RESCUE ->', 'rgba(250, 204, 21, 0.34)', 9);
  drawEjectionSeatTriangle(ctx, 488, 302, 28, 0.44);
  drawSquadronBadge(ctx, 792, 356, 26, '#e2e8f0', 0.18);
  drawLowVisStarRoundel(ctx, 512, 360, 26, '#e2e8f0', 0.18);

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    repeatX: 2,
    repeatY: 2,
  });
  cachedAlbedoTextures.set(key, tex);
  return tex;
}

/**
 * 1024x1024 Su-57 Felon Pixelated Digital Splinter Camouflage Albedo.
 */
export function createSu57DigitalSplinterTextureHiRes(
  lightHex: string = '#8ba1b2',
  darkHex: string = '#3f4c58'
): THREE.Texture {
  const key = `su57_splinter_${lightHex}_${darkHex}`;
  const cached = cachedAlbedoTextures.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback(lightHex, true);
    cachedAlbedoTextures.set(key, fb);
    return fb;
  }

  const size = 1024;
  const [canvas, ctx] = createCanvas(size, size);
  ctx.fillStyle = lightHex;
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = '#6c7f90';
  const midBlocks = [
    [48, 36, 256, 176],
    [496, 72, 304, 192],
    [192, 416, 320, 216],
    [640, 512, 288, 240],
    [80, 768, 352, 184],
  ];
  for (const [bx, by, bw, bh] of midBlocks) {
    ctx.fillRect(bx, by, bw, bh);
    for (let s = 0; s < 5; s++) {
      ctx.fillRect(bx - 32 + s * 16, by + s * 28, 48, 28);
      ctx.fillRect(bx + bw - 16 - s * 12, by + bh - (s + 1) * 28, 44, 28);
    }
  }

  ctx.fillStyle = darkHex;
  const drawSplinterPoly = (pts: [number, number][]) => {
    ctx.beginPath();
    pts.forEach(([x, y], idx) => (idx === 0 ? ctx.moveTo(x * 2, y * 2) : ctx.lineTo(x * 2, y * 2)));
    ctx.closePath();
    ctx.fill();
  };
  drawSplinterPoly([
    [0, 56], [136, 24], [192, 128], [72, 184], [0, 144],
  ]);
  drawSplinterPoly([
    [224, 12], [416, 0], [464, 112], [312, 156], [248, 96],
  ]);
  drawSplinterPoly([
    [136, 220], [328, 188], [376, 304], [216, 344], [112, 296],
  ]);
  drawSplinterPoly([
    [392, 312], [512, 264], [512, 432], [352, 456], [320, 372],
  ]);
  drawSplinterPoly([
    [16, 352], [184, 344], [232, 464], [64, 512], [0, 448],
  ]);

  const pixelClusters = [
    [132, 48], [188, 112], [244, 88], [308, 144],
    [120, 228], [320, 200], [364, 292], [208, 336],
    [348, 368], [388, 304], [176, 360], [224, 452],
  ];
  for (let i = 0; i < pixelClusters.length; i++) {
    const [px, py] = [pixelClusters[i][0] * 2, pixelClusters[i][1] * 2];
    ctx.fillStyle = i % 2 === 0 ? darkHex : lightHex;
    ctx.fillRect(px, py, 32, 32);
    ctx.fillRect(px + 32, py + 32, 32, 32);
    ctx.fillRect(px - 32, py + 16, 32, 32);
    ctx.fillStyle = '#9db3c4';
    ctx.fillRect(px + 16, py - 24, 24, 24);
  }

  addSurfaceMicroGrain(ctx, size, size, 5701, {
    streakCount: 480,
    speckleCount: 3200,
    streakAlpha: 0.03,
    speckleAlpha: 0.035,
  });

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.26)';
  ctx.lineWidth = 2;
  for (let y = 64; y < size; y += 128) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  for (let x = 96; x < size; x += 192) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }

  drawLowVisStencil(ctx, 216, 280, 'ОПАСНО', 'rgba(220, 38, 38, 0.34)', 11);
  drawLowVisStencil(ctx, 712, 520, '054', 'rgba(14, 165, 233, 0.38)', 14);

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    repeatX: 2,
    repeatY: 2,
  });
  cachedAlbedoTextures.set(key, tex);
  return tex;
}

/**
 * 1024x1024 A-10C Warthog Heavily Weathered Ghost Grey Albedo.
 */
export function createA10GhostGreyTextureHiRes(
  lightHex: string = '#7b8288',
  darkHex: string = '#5c6369'
): THREE.Texture {
  const key = `a10_skin_${lightHex}_${darkHex}`;
  const cached = cachedAlbedoTextures.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback(lightHex, true);
    cachedAlbedoTextures.set(key, fb);
    return fb;
  }

  const size = 1024;
  const [canvas, ctx] = createCanvas(size, size);
  ctx.fillStyle = lightHex;
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = darkHex;
  ctx.globalAlpha = 0.48;
  ctx.fillRect(0, 0, size, 352);
  ctx.fillRect(380, 440, 520, 296);
  ctx.fillRect(48, 680, 360, 280);
  ctx.globalAlpha = 1.0;

  addSurfaceMicroGrain(ctx, size, size, 1010, {
    streakCount: 720,
    speckleCount: 4600,
    streakAlpha: 0.045,
    speckleAlpha: 0.05,
  });

  // Industrial grime, oil leaks & chipped primer patches
  for (let i = 0; i < 42; i++) {
    const sx = (i * 157) % 960;
    const sy = (i * 107) % 900;
    const g = ctx.createLinearGradient(sx, sy, sx, sy + 120);
    g.addColorStop(0, 'rgba(18, 20, 24, 0.28)');
    g.addColorStop(1, 'rgba(18, 20, 24, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx, sy, 8 + (i % 4) * 5, 120);

    ctx.fillStyle = 'rgba(203, 213, 225, 0.22)';
    ctx.fillRect((sx + 36) % 980, (sy + 24) % 980, 14, 4);
  }

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.36)';
  ctx.lineWidth = 2.4;
  for (let y = 64; y < size; y += 128) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
    drawRivetRow(ctx, 0, y - 7, size, y - 7, 18, 2.5, 'rgba(15, 23, 42, 0.35)');
    drawRivetRow(ctx, 0, y + 7, size, y + 7, 18, 2.5, 'rgba(15, 23, 42, 0.35)');
  }
  for (let x = 96; x < size; x += 128) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }

  drawLowVisStencil(ctx, 130, 180, 'NO STEP', 'rgba(220, 38, 38, 0.34)', 12);
  drawLowVisStencil(ctx, 560, 690, 'AF 80-219', 'rgba(15, 23, 42, 0.42)', 12);

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    repeatX: 2,
    repeatY: 2,
  });
  cachedAlbedoTextures.set(key, tex);
  return tex;
}

/**
 * 1024x1024 SR-72 Darkstar Iron-Ball Black Carbon-Titanium Thermal Tile Albedo.
 */
export function createDarkstarThermalTileTextureHiRes(baseHex: string = '#14161a'): THREE.Texture {
  const key = `darkstar_tiles_${baseHex}`;
  const cached = cachedAlbedoTextures.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback(baseHex, true);
    cachedAlbedoTextures.set(key, fb);
    return fb;
  }

  const size = 1024;
  const [canvas, ctx] = createCanvas(size, size);
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  const rng = createSeededRng(7201);
  const tileH = 64;
  const tileW = 96;
  for (let row = 0; row < size / tileH; row++) {
    const y = row * tileH;
    const offset = (row % 2) * (tileW / 2);
    for (let col = -1; col < size / tileW + 2; col++) {
      const x = col * tileW + offset;
      const shade = Math.floor(rng() * 14);
      ctx.fillStyle = `rgb(${20 + shade}, ${22 + shade}, ${28 + shade})`;
      ctx.fillRect(x + 2, y + 2, tileW - 4, tileH - 4);
    }
  }

  addSurfaceMicroGrain(ctx, size, size, 7202, {
    streakCount: 380,
    speckleCount: 4000,
    streakAlpha: 0.035,
    speckleAlpha: 0.05,
  });

  ctx.strokeStyle = 'rgba(72, 78, 92, 0.36)';
  ctx.lineWidth = 2;
  for (let y = 0; y < size; y += tileH) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }

  for (let i = 0; i < 20; i++) {
    const sx = (i * 179) % 940;
    const sy = (i * 131) % 860;
    const g = ctx.createLinearGradient(sx, sy, sx, sy + 130);
    g.addColorStop(0, 'rgba(135, 96, 76, 0.16)');
    g.addColorStop(1, 'rgba(60, 48, 72, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx, sy, 12, 130);
  }

  drawLowVisStencil(ctx, 180, 410, 'CAUTION TPS TILE', 'rgba(148, 163, 184, 0.24)', 10);

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    repeatX: 3,
    repeatY: 3,
  });
  cachedAlbedoTextures.set(key, tex);
  return tex;
}

/**
 * 1024x1024 North American X-15A-2 Matte Obsidian Inconel-X / White Ablative Skin Albedo.
 */
export function createX15InconelSkinTextureHiRes(
  hullHex: string = '#12151a',
  accentHex: string = '#f59e0b'
): THREE.Texture {
  const key = `x15_inconel_${hullHex}_${accentHex}`;
  const cached = cachedAlbedoTextures.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback(hullHex, true);
    cachedAlbedoTextures.set(key, fb);
    return fb;
  }

  const size = 1024;
  const [canvas, ctx] = createCanvas(size, size);
  ctx.fillStyle = hullHex;
  ctx.fillRect(0, 0, size, size);

  const baseColor = new THREE.Color(hullHex);
  const isLightCoat = baseColor.r + baseColor.g + baseColor.b > 1.8;
  const rng = createSeededRng(1599);

  // Subtle Inconel-X alloy barrel plates & heat patina modulation
  for (let i = 0; i < 36; i++) {
    const x = Math.floor(rng() * 8) * 128;
    const y = Math.floor(rng() * 8) * 128;
    const w = 128;
    const h = 64 + (i % 2) * 64;
    ctx.fillStyle = isLightCoat
      ? i % 2 === 0
        ? 'rgba(15,23,42,0.032)'
        : 'rgba(255,255,255,0.05)'
      : i % 2 === 0
      ? 'rgba(148,163,184,0.055)'
      : 'rgba(2,6,23,0.12)';
    ctx.fillRect(x, y, w, h);
  }

  addSurfaceMicroGrain(ctx, size, size, 1598, {
    streakCount: 680,
    speckleCount: 4200,
    streakAlpha: 0.04,
    speckleAlpha: 0.052,
    horizontal: true,
  });

  // High-Mach thermal scorching & LOX cryogenic frost condensation streaks
  for (let i = 0; i < 24; i++) {
    const sx = (i * 143) % 920;
    const sy = (i * 119) % 860;
    const g = ctx.createLinearGradient(sx, sy, sx + 120, sy);
    g.addColorStop(0, isLightCoat ? 'rgba(71,85,105,0.16)' : 'rgba(217,119,6,0.10)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx, sy, 120, 6 + (i % 3) * 4);
  }

  // Barrel ring seams + crisp Inconel-X expansion lap highlights
  for (let x = 64; x < size; x += 128) {
    ctx.strokeStyle = isLightCoat ? 'rgba(15,23,42,0.28)' : 'rgba(2,6,23,0.48)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();

    ctx.strokeStyle = isLightCoat ? 'rgba(255,255,255,0.42)' : 'rgba(203,213,225,0.26)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x + 2.2, 0);
    ctx.lineTo(x + 2.2, size);
    ctx.stroke();

    drawRivetRow(ctx, x - 5, 0, x - 5, size, 18, 2.1, isLightCoat ? 'rgba(15,23,42,0.28)' : 'rgba(226,232,240,0.26)');
  }
  ctx.strokeStyle = isLightCoat ? 'rgba(15,23,42,0.24)' : 'rgba(148,163,184,0.26)';
  ctx.lineWidth = 2.0;
  for (let y = 96; y < size; y += 128) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }

  // Signature NASA / USAF X-15 research stripe & high-contrast yellow/white photogrammetry roll markers
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 880, size, 22);
  ctx.fillStyle = '#fde047';
  ctx.fillRect(0, 904, size, 6);
  ctx.fillStyle = isLightCoat ? '#0f172a' : '#ffffff';
  for (let tx = 32; tx < size; tx += 128) {
    ctx.fillRect(tx, 842, 20, 20);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(tx + 20, 842, 20, 20);
    ctx.fillStyle = isLightCoat ? '#0f172a' : '#ffffff';
  }

  const labelColor = isLightCoat ? 'rgba(15, 23, 42, 0.88)' : 'rgba(255, 255, 255, 0.92)';
  drawLowVisStencil(ctx, 176, 200, 'NASA  66671', labelColor, 16);
  drawLowVisStencil(ctx, 586, 445, 'U.S. AIR FORCE', labelColor, 15);
  drawLowVisStencil(ctx, 206, 725, 'XLR99 LOX / NH3', '#facc15', 12);
  drawLowVisStarRoundel(ctx, 470, 320, 28, isLightCoat ? '#1e293b' : '#ffffff', 0.56);

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    repeatX: 2,
    repeatY: 2,
  });
  cachedAlbedoTextures.set(key, tex);
  return tex;
}

/**
 * 1024x1024 Grumman F-14D Tomcat Tactical TPS Skin Albedo.
 */
export function createF14TomcatSkinTextureHiRes(
  hullHex: string = '#8d969e',
  accentHex: string = '#1a1d21'
): THREE.Texture {
  const key = `f14_skin_${hullHex}_${accentHex}`;
  const cached = cachedAlbedoTextures.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback(hullHex, true);
    cachedAlbedoTextures.set(key, fb);
    return fb;
  }

  const size = 1024;
  const [canvas, ctx] = createCanvas(size, size);
  ctx.fillStyle = hullHex;
  ctx.fillRect(0, 0, size, size);

  const baseColor = new THREE.Color(hullHex);
  const patchDark = baseColor.clone().offsetHSL(0, 0, -0.055).getStyle();
  const patchLight = baseColor.clone().offsetHSL(0, 0, 0.045).getStyle();

  ctx.fillStyle = patchDark;
  ctx.fillRect(48, 64, 264, 184);
  ctx.fillRect(480, 256, 336, 216);
  ctx.fillRect(144, 640, 380, 192);
  ctx.fillStyle = patchLight;
  ctx.fillRect(640, 56, 296, 172);
  ctx.fillRect(104, 380, 256, 168);
  ctx.fillRect(620, 680, 308, 224);

  addSurfaceMicroGrain(ctx, size, size, 1401, {
    streakCount: 620,
    speckleCount: 3400,
    streakAlpha: 0.04,
    speckleAlpha: 0.045,
    horizontal: true,
  });

  // USN deck grime & hydraulic sweep marks
  for (let i = 0; i < 22; i++) {
    const sx = (i * 149) % 940;
    const sy = (i * 113) % 880;
    const g = ctx.createLinearGradient(sx, sy, sx, sy + 110);
    g.addColorStop(0, 'rgba(15, 23, 42, 0.14)');
    g.addColorStop(1, 'rgba(15, 23, 42, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(sx, sy, 8 + (i % 3) * 4, 110);
  }

  ctx.strokeStyle = 'rgba(15, 23, 42, 0.28)';
  ctx.lineWidth = 2;
  for (let y = 64; y < size; y += 128) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
    drawRivetRow(ctx, 0, y - 5, size, y - 5, 22, 2.2, 'rgba(15, 23, 42, 0.26)');
  }
  for (let x = 96; x < size; x += 192) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }

  // USN walkway stripe + danger markings + star roundel
  ctx.fillStyle = accentHex;
  ctx.fillRect(32, 896, 960, 18);
  drawLowVisStencil(ctx, 184, 240, 'DANGER INTAKE', 'rgba(220, 38, 38, 0.38)', 11);
  drawLowVisStencil(ctx, 688, 492, 'NO STEP', 'rgba(220, 38, 38, 0.36)', 11);
  drawLowVisStarRoundel(ctx, 480, 340, 30, '#e2e8f0', 0.24);

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    repeatX: 2,
    repeatY: 2,
  });
  cachedAlbedoTextures.set(key, tex);
  return tex;
}

/**
 * 1024x1024 Airbus A350-900 XWB Livery + Cabin Door/Hatch Outlines + Stencil Albedo.
 */
export function createA350LiveryTextureHiRes(
  hullHex: string,
  accentHex: string
): THREE.Texture {
  const key = `a350_livery_${hullHex}_${accentHex}_v2`;
  const cached = cachedAlbedoTextures.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback(hullHex, true);
    cachedAlbedoTextures.set(key, fb);
    return fb;
  }

  const size = 1024;
  const [canvas, ctx] = createCanvas(size, size);
  ctx.fillStyle = hullHex;
  ctx.fillRect(0, 0, size, size);

  addSurfaceMicroGrain(ctx, size, size, 3505, {
    streakCount: 280,
    speckleCount: 1600,
    streakAlpha: 0.016,
    speckleAlpha: 0.018,
    horizontal: true,
  });

  // Subtle composite fuselage barrel frame & stringer seams
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.09)';
  ctx.lineWidth = 1.4;
  for (let y = 32; y < size; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y);
    ctx.stroke();
  }
  for (let x = 48; x < size; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, size);
    ctx.stroke();
  }

  // UV convention for A350 fuselage loft:
  // X (0..1024) = nose (-33.4m) -> tail (+33.4m)
  // Y: 0 & 1024 = top crown, 256 = left midline, 512 = belly bottom, 768 = right midline
  // 1) Lower fuselage belly fairing + sleek sweeping Airbus XWB aft tail wave
  ctx.fillStyle = accentHex;
  // Belly center wrap (v ~ 0.37..0.63 -> canvasY 378..646)
  ctx.fillRect(60, 386, size - 60, 252);

  // Tapered nose belly blend
  ctx.beginPath();
  ctx.moveTo(28, 512);
  ctx.quadraticCurveTo(60, 412, 110, 386);
  ctx.lineTo(110, 638);
  ctx.quadraticCurveTo(60, 612, 28, 512);
  ctx.closePath();
  ctx.fill();

  // Left & Right sweeping aft cheatline wave rising from lower-mid cabin toward tailfin root
  // Left side (canvasY 256 midline -> top crown at 0)
  ctx.beginPath();
  ctx.moveTo(540, 388);
  ctx.bezierCurveTo(720, 382, 830, 280, 1024, 64);
  ctx.lineTo(1024, 388);
  ctx.closePath();
  ctx.fill();

  // Right side (canvasY 768 midline -> top crown at 1024)
  ctx.beginPath();
  ctx.moveTo(540, 636);
  ctx.bezierCurveTo(720, 642, 830, 744, 1024, 960);
  ctx.lineTo(1024, 636);
  ctx.closePath();
  ctx.fill();

  // Crisp streamlined lower-side pinstripe cheatline below cabin window beltline (L & R)
  ctx.strokeStyle = accentHex;
  ctx.lineWidth = 8;
  ctx.globalAlpha = 0.88;
  ctx.beginPath();
  ctx.moveTo(105, 316);
  ctx.bezierCurveTo(360, 316, 680, 318, 955, 198);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(105, 708);
  ctx.bezierCurveTo(360, 708, 680, 706, 955, 826);
  ctx.stroke();

  // Secondary thin aerodynamic silver-cyan accent filament
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 3;
  ctx.globalAlpha = 0.62;
  ctx.beginPath();
  ctx.moveTo(118, 304);
  ctx.bezierCurveTo(380, 304, 685, 304, 965, 178);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(118, 720);
  ctx.bezierCurveTo(380, 720, 685, 720, 965, 846);
  ctx.stroke();
  ctx.globalAlpha = 1.0;

  // 2) Cabin Entry / Service Doors on BOTH Left (canvasY ~ 230) and Right (canvasY ~ 794) sides
  const doorStationsX = [148, 348, 592, 816];
  for (const dx of doorStationsX) {
    for (const dy of [212, 756]) {
      const dh = 56;
      const dw = 24;
      ctx.fillStyle = 'rgba(226, 232, 240, 0.35)';
      ctx.fillRect(dx, dy, dw, dh);
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.55)';
      ctx.lineWidth = 2;
      ctx.strokeRect(dx, dy, dw, dh);
      ctx.strokeStyle = 'rgba(220, 38, 38, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(dx + 2, dy + 2, dw - 4, dh - 4);
      // Door porthole & flush latch handle
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(dx + 8, dy + 11, 8, 12);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(dx + 16, dy + 28, 4, 8);
    }
  }

  // Forward & Aft Cargo Compartment Doors (lower right fuselage canvasY ~ 668)
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.38)';
  ctx.lineWidth = 1.8;
  for (const cx of [220, 680]) {
    ctx.strokeRect(cx, 666, 44, 34);
  }

  // Nose pitot / static port calibration boxes (L & R)
  ctx.strokeStyle = 'rgba(220, 38, 38, 0.42)';
  ctx.lineWidth = 1.4;
  ctx.strokeRect(86, 256, 22, 16);
  ctx.strokeRect(86, 752, 22, 16);
  drawLowVisStencil(ctx, 162, 206, 'A350-900 XWB', 'rgba(15, 61, 122, 0.58)', 11);
  drawLowVisStencil(ctx, 162, 822, 'A350-900 XWB', 'rgba(15, 61, 122, 0.58)', 11);

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    repeatX: 1,
    repeatY: 1,
  });
  cachedAlbedoTextures.set(key, tex);
  return tex;
}

export function getTitaniumHeatTintTextureHiRes(): THREE.Texture {
  const key = 'titanium_heat_tint_hires';
  const cached = cachedAlbedoTextures.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback('#464e70', true);
    cachedAlbedoTextures.set(key, fb);
    return fb;
  }

  const size = 512;
  const [canvas, ctx] = createCanvas(size, size);
  const grad = ctx.createLinearGradient(0, 0, 0, size);
  grad.addColorStop(0.0, '#202630');
  grad.addColorStop(0.22, '#3d4c78');
  grad.addColorStop(0.48, '#6a4c82');
  grad.addColorStop(0.74, '#92684e');
  grad.addColorStop(0.92, '#2d282e');
  grad.addColorStop(1.0, '#14161b');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  addSurfaceMicroGrain(ctx, size, size, 9911, {
    streakCount: 550,
    speckleCount: 1500,
    streakAlpha: 0.06,
    speckleAlpha: 0.05,
    horizontal: false,
  });

  for (let x = 0; x < size; x += 32) {
    ctx.fillStyle = 'rgba(8, 10, 14, 0.42)';
    ctx.fillRect(x, 0, 5, size);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(x + 5, 0, 3, size);
  }

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.ClampToEdgeWrapping,
  });
  cachedAlbedoTextures.set(key, tex);
  return tex;
}

export function getTireTreadTextureHiRes(): THREE.Texture {
  const key = 'tire_tread_hires';
  const cached = cachedAlbedoTextures.get(key);
  if (cached) return cached;
  if (typeof document === 'undefined') {
    const fb = createHeadlessTextureFallback('#18181b', true);
    cachedAlbedoTextures.set(key, fb);
    return fb;
  }

  const w = 512;
  const h = 256;
  const [canvas, ctx] = createCanvas(w, h);
  ctx.fillStyle = '#15161b';
  ctx.fillRect(0, 0, w, h);

  addSurfaceMicroGrain(ctx, w, h, 5588, {
    streakCount: 220,
    speckleCount: 2400,
    streakAlpha: 0.04,
    speckleAlpha: 0.06,
  });

  ctx.fillStyle = '#272932';
  for (let x = 44; x < w - 38; x += 84) {
    ctx.fillRect(x, 0, 26, h);
  }
  ctx.fillStyle = '#1f2128';
  for (let y = 8; y < h; y += 24) {
    ctx.fillRect(8, y, 28, 12);
    ctx.fillRect(w - 36, y, 28, 12);
  }
  // Aircraft tire yellow slip-index stripe + chalk wear line
  ctx.fillStyle = 'rgba(234, 179, 8, 0.45)';
  ctx.fillRect(20, 0, 4, h);
  ctx.strokeStyle = '#09090b';
  ctx.lineWidth = 4;
  for (let y = 0; y < h; y += 24) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const tex = configureSurfaceTexture(new THREE.CanvasTexture(canvas), {
    isSrgb: true,
    wrapS: THREE.RepeatWrapping,
    wrapT: THREE.RepeatWrapping,
  });
  cachedAlbedoTextures.set(key, tex);
  return tex;
}

/**
 * Normalize ExtrudeGeometry planar UVs from raw shape meters to clean texture-tile units
 * so panel seams, rivets, and stencils render at uniform crisp scale across wings, tails, and fuselage.
 */
export function normalizeExtrudeWingUvs(
  geo: THREE.BufferGeometry,
  metersPerTile: number = 3.2
): THREE.BufferGeometry {
  const uvAttr = geo.getAttribute('uv');
  if (!uvAttr) return geo;
  const inv = 1 / Math.max(0.25, metersPerTile);
  for (let i = 0; i < uvAttr.count; i++) {
    uvAttr.setXY(i, uvAttr.getX(i) * inv, uvAttr.getY(i) * inv);
  }
  uvAttr.needsUpdate = true;
  return geo;
}

/**
 * Ensure geometries merged via mergeStaticPartGeometries retain valid UV coordinates
 * (generating box-projected UVs when a primitive lacks them) so hull materials display panel textures everywhere.
 */
export function ensurePlanarBoxUvs(geo: THREE.BufferGeometry, scaleMeters: number = 2.4): void {
  if (geo.getAttribute('uv')) return;
  const pos = geo.getAttribute('position');
  if (!pos) return;
  const norm = geo.getAttribute('normal');
  const uvs = new Float32Array(pos.count * 2);
  const inv = 1 / Math.max(0.25, scaleMeters);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const nx = norm ? Math.abs(norm.getX(i)) : 0;
    const ny = norm ? Math.abs(norm.getY(i)) : 1;
    const nz = norm ? Math.abs(norm.getZ(i)) : 0;

    if (ny >= nx && ny >= nz) {
      uvs[i * 2] = x * inv;
      uvs[i * 2 + 1] = z * inv;
    } else if (nx >= nz) {
      uvs[i * 2] = z * inv;
      uvs[i * 2 + 1] = y * inv;
    } else {
      uvs[i * 2] = x * inv;
      uvs[i * 2 + 1] = y * inv;
    }
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
}

export type CockpitSurfaceArchetype = 'matte-metal' | 'carbon-fiber' | 'vintage-panel';

export interface CockpitSurfacePbrMaps {
  map: THREE.Texture;
  normalMap: THREE.Texture;
  roughnessMap: THREE.Texture;
  metalnessMap: THREE.Texture;
}

const cachedCockpitPbrMaps: Partial<Record<CockpitSurfaceArchetype, CockpitSurfacePbrMaps>> = {};

export function getCockpitPbrMaps(archetype: CockpitSurfaceArchetype): CockpitSurfacePbrMaps {
  const cached = cachedCockpitPbrMaps[archetype];
  if (cached) return cached;

  if (typeof document === 'undefined') {
    const bundle: CockpitSurfacePbrMaps = {
      map: createHeadlessTextureFallback(
        archetype === 'carbon-fiber' ? '#12161e' : archetype === 'vintage-panel' ? '#1c2026' : '#26303d',
        true
      ),
      normalMap: createHeadlessTextureFallback('#8080ff', false),
      roughnessMap: createHeadlessTextureFallback(archetype === 'carbon-fiber' ? '#b0b0b0' : '#969696', false),
      metalnessMap: createHeadlessTextureFallback(archetype === 'matte-metal' ? '#b4b4b4' : '#303030', false),
    };
    cachedCockpitPbrMaps[archetype] = bundle;
    return bundle;
  }

  const size = 256;
  const [albedoC, albedoCtx] = createCanvas(size, size);
  const [heightC, heightCtx] = createCanvas(size, size);
  const [roughC, roughCtx] = createCanvas(size, size);
  const [metalC, metalCtx] = createCanvas(size, size);
  const rng = createSeededRng(
    archetype === 'carbon-fiber' ? 4021 : archetype === 'vintage-panel' ? 6047 : 2089
  );

  if (archetype === 'carbon-fiber') {
    albedoCtx.fillStyle = '#0d1118';
    albedoCtx.fillRect(0, 0, size, size);
    heightCtx.fillStyle = 'rgb(120,120,120)';
    heightCtx.fillRect(0, 0, size, size);
    roughCtx.fillStyle = 'rgb(165,165,165)';
    roughCtx.fillRect(0, 0, size, size);
    metalCtx.fillStyle = 'rgb(34,34,34)';
    metalCtx.fillRect(0, 0, size, size);

    // 2x2 twill diagonal carbon-fiber weave pattern
    const cell = 8;
    for (let y = 0; y < size; y += cell) {
      for (let x = 0; x < size; x += cell) {
        const phase = ((x / cell + y / cell) % 4 + 4) % 4;
        const isWarp = phase < 2;
        albedoCtx.fillStyle = isWarp ? '#171e29' : '#090c12';
        albedoCtx.fillRect(x, y, cell - 1, cell - 1);
        heightCtx.fillStyle = isWarp ? 'rgb(154,154,154)' : 'rgb(98,98,98)';
        heightCtx.fillRect(x, y, cell - 1, cell - 1);
        roughCtx.fillStyle = isWarp ? 'rgb(112,112,112)' : 'rgb(198,198,198)';
        roughCtx.fillRect(x, y, cell - 1, cell - 1);
      }
    }
  } else if (archetype === 'vintage-panel') {
    // 1960s NACA/NASA krinkle dark charcoal enamel console coat with panel joints
    albedoCtx.fillStyle = '#181c23';
    albedoCtx.fillRect(0, 0, size, size);
    heightCtx.fillStyle = 'rgb(128,128,128)';
    heightCtx.fillRect(0, 0, size, size);
    roughCtx.fillStyle = 'rgb(186,186,186)';
    roughCtx.fillRect(0, 0, size, size);
    metalCtx.fillStyle = 'rgb(72,72,72)';
    metalCtx.fillRect(0, 0, size, size);

    for (let i = 0; i < 2600; i++) {
      const px = rng() * size;
      const py = rng() * size;
      const bright = rng() > 0.5;
      albedoCtx.fillStyle = bright ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.12)';
      albedoCtx.fillRect(px, py, 2, 2);
      const hv = bright ? 148 : 108;
      heightCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
      heightCtx.fillRect(px, py, 2, 2);
    }

    // Panel seam lines & corner fastener dimples
    albedoCtx.strokeStyle = 'rgba(0,0,0,0.45)';
    albedoCtx.lineWidth = 2;
    albedoCtx.strokeRect(4, 4, size - 8, size - 8);
    heightCtx.strokeStyle = 'rgb(52,52,52)';
    heightCtx.lineWidth = 2;
    heightCtx.strokeRect(4, 4, size - 8, size - 8);

    for (const [fx, fy] of [
      [14, 14],
      [size - 14, 14],
      [14, size - 14],
      [size - 14, size - 14],
    ]) {
      albedoCtx.fillStyle = '#475569';
      albedoCtx.beginPath();
      albedoCtx.arc(fx, fy, 3.2, 0, Math.PI * 2);
      albedoCtx.fill();
      heightCtx.fillStyle = 'rgb(190,190,190)';
      heightCtx.beginPath();
      heightCtx.arc(fx, fy, 3.2, 0, Math.PI * 2);
      heightCtx.fill();
      metalCtx.fillStyle = 'rgb(210,210,210)';
      metalCtx.beginPath();
      metalCtx.arc(fx, fy, 3.2, 0, Math.PI * 2);
      metalCtx.fill();
    }
  } else {
    // Bead-blasted anodized cockpit structural metal
    albedoCtx.fillStyle = '#202937';
    albedoCtx.fillRect(0, 0, size, size);
    heightCtx.fillStyle = 'rgb(128,128,128)';
    heightCtx.fillRect(0, 0, size, size);
    roughCtx.fillStyle = 'rgb(122,122,122)';
    roughCtx.fillRect(0, 0, size, size);
    metalCtx.fillStyle = 'rgb(184,184,184)';
    metalCtx.fillRect(0, 0, size, size);

    addSurfaceMicroGrain(albedoCtx, size, size, 991, {
      streakCount: 160,
      speckleCount: 950,
      streakAlpha: 0.04,
      speckleAlpha: 0.04,
      horizontal: true,
    });
    for (let i = 0; i < 1200; i++) {
      const px = rng() * size;
      const py = rng() * size;
      const hv = rng() > 0.5 ? 140 : 114;
      heightCtx.fillStyle = `rgb(${hv},${hv},${hv})`;
      heightCtx.fillRect(px, py, 2, 1);
    }

    albedoCtx.strokeStyle = 'rgba(7, 10, 16, 0.52)';
    albedoCtx.lineWidth = 2;
    albedoCtx.strokeRect(2, 2, size - 4, size - 4);
    heightCtx.strokeStyle = 'rgb(64,64,64)';
    heightCtx.lineWidth = 2;
    heightCtx.strokeRect(2, 2, size - 4, size - 4);
  }

  const repeat = archetype === 'carbon-fiber' ? 3 : 2;
  const bundle: CockpitSurfacePbrMaps = {
    map: configureSurfaceTexture(new THREE.CanvasTexture(albedoC), {
      isSrgb: true,
      repeatX: repeat,
      repeatY: repeat,
    }),
    normalMap: heightCanvasToNormalTexture(heightC, archetype === 'carbon-fiber' ? 2.2 : 1.9, repeat, repeat),
    roughnessMap: configureSurfaceTexture(new THREE.CanvasTexture(roughC), {
      isSrgb: false,
      repeatX: repeat,
      repeatY: repeat,
    }),
    metalnessMap: configureSurfaceTexture(new THREE.CanvasTexture(metalC), {
      isSrgb: false,
      repeatX: repeat,
      repeatY: repeat,
    }),
  };

  cachedCockpitPbrMaps[archetype] = bundle;
  return bundle;
}

