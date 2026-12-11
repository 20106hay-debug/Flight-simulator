import * as THREE from 'three';
import { EARTH_RADIUS } from '../physics/flightModel';

export const CLOUD_LAYER_ALTITUDE_METERS = 14000;
export const MESO_CLOUD_ALTITUDE_METERS = 3600;

export interface CloudShadowStrengthInput {
  cloudDensity: number;
  overcastDim: number;
  stormDarkness: number;
  lightningFlash: number;
  timeOfDay: 'noon' | 'sunset' | 'night';
  sunElevationCos?: number;
}

export interface CloudShadowParams {
  shadowStrength: number;
  shadowTintHex: string;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function wrap01(v: number): number {
  const m = v % 1;
  return m < 0 ? m + 1 : m;
}

function periodicHash2D(ix: number, iy: number, periodX: number, periodY: number, seed: number): number {
  const wx = ((ix % periodX) + periodX) % periodX;
  const wy = ((iy % periodY) + periodY) % periodY;
  const n = Math.sin(wx * 127.1 + wy * 311.7 + seed * 74.7) * 43758.5453123;
  return n - Math.floor(n);
}

function samplePeriodicValueNoise(
  u: number,
  v: number,
  periodX: number,
  periodY: number,
  seed: number
): number {
  const x = u * periodX;
  const y = v * periodY;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = periodicHash2D(ix, iy, periodX, periodY, seed);
  const n10 = periodicHash2D(ix + 1, iy, periodX, periodY, seed);
  const n01 = periodicHash2D(ix, iy + 1, periodX, periodY, seed);
  const n11 = periodicHash2D(ix + 1, iy + 1, periodX, periodY, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

/**
 * Generates a 100% seamless, periodic 256x256 multi-octave cumulus cloud detail DataTexture:
 * - R: 4-octave billowy cumulus FBM (periods 4, 8, 16, 32)
 * - G: Higher-frequency edge erosion / wispy breakup (periods 8, 16, 32, 64)
 * - B: Softened penumbra density core for feathered ground shadow edges
 * - A: Combined optical cloud density
 * Zero external file dependencies; uses LinearFilter without mipmaps to prevent antimeridian quad seams.
 */
export function createCloudDetailNoiseTexture(size: number = 256): THREE.DataTexture {
  const safeSize = Math.max(32, Math.min(512, Math.round(size)));
  const count = safeSize * safeSize;
  const data = new Uint8Array(count * 4);
  const fbmBuf = new Float32Array(count);
  const wispBuf = new Float32Array(count);

  let fbmMin = Infinity;
  let fbmMax = -Infinity;
  let wispMin = Infinity;
  let wispMax = -Infinity;

  for (let y = 0; y < safeSize; y++) {
    const v = y / safeSize;
    for (let x = 0; x < safeSize; x++) {
      const u = x / safeSize;
      const idx = y * safeSize + x;

      const o1 = samplePeriodicValueNoise(u, v, 4, 4, 1.1);
      const o2 = samplePeriodicValueNoise(u, v, 8, 8, 2.3);
      const o3 = samplePeriodicValueNoise(u, v, 16, 16, 3.7);
      const o4 = samplePeriodicValueNoise(u, v, 32, 32, 5.1);
      const cumulusRaw = o1 * 0.52 + o2 * 0.27 + o3 * 0.14 + o4 * 0.07;
      fbmBuf[idx] = cumulusRaw;
      if (cumulusRaw < fbmMin) fbmMin = cumulusRaw;
      if (cumulusRaw > fbmMax) fbmMax = cumulusRaw;

      const w1 = samplePeriodicValueNoise(u, v, 8, 8, 7.9);
      const w2 = samplePeriodicValueNoise(u, v, 16, 16, 11.3);
      const w3 = samplePeriodicValueNoise(u, v, 32, 32, 13.7);
      const w4 = samplePeriodicValueNoise(u, v, 64, 64, 17.1);
      const wispRaw = w1 * 0.44 + w2 * 0.30 + w3 * 0.17 + w4 * 0.09;
      wispBuf[idx] = wispRaw;
      if (wispRaw < wispMin) wispMin = wispRaw;
      if (wispRaw > wispMax) wispMax = wispRaw;
    }
  }

  // Stretch both channels to full [0, 1] range so multi-octave averaging never washes out cumulus contrast
  const fbmSpan = Math.max(1e-4, fbmMax - fbmMin);
  const wispSpan = Math.max(1e-4, wispMax - wispMin);
  for (let idx = 0; idx < count; idx++) {
    const fNorm = clamp01((fbmBuf[idx] - fbmMin) / fbmSpan);
    // Gentle S-curve lifts dense cumulus domes and deepens clear sky troughs
    const cumulusBillow = fNorm * fNorm * (3 - 2 * fNorm);
    const wNorm = clamp01((wispBuf[idx] - wispMin) / wispSpan);
    fbmBuf[idx] = cumulusBillow;

    const p = idx * 4;
    data[p] = Math.round(cumulusBillow * 255);
    data[p + 1] = Math.round(wNorm * 255);
    data[p + 3] = Math.round(clamp01(cumulusBillow * 0.72 + wNorm * 0.28) * 255);
  }

  // 5x5 periodic box-blur pass into B channel for smooth optical penumbra
  for (let y = 0; y < safeSize; y++) {
    for (let x = 0; x < safeSize; x++) {
      let sum = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const sy = (y + dy + safeSize) % safeSize;
        for (let dx = -2; dx <= 2; dx++) {
          const sx = (x + dx + safeSize) % safeSize;
          sum += fbmBuf[sy * safeSize + sx];
        }
      }
      const p = (y * safeSize + x) * 4;
      data[p + 2] = Math.round(clamp01(sum / 25) * 255);
    }
  }

  const tex = new THREE.DataTexture(data, safeSize, safeSize, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Pure TS ray–sphere intersection matching the GLSL cloud shadow projection pass.
 * Projects a surface point along sunDir onto the spherical cloud shell at cloudAltMeters.
 */
export function intersectRayWithCloudShell(
  surfaceNormal: THREE.Vector3,
  surfaceAltMeters: number,
  sunDir: THREE.Vector3,
  cloudAltMeters: number = CLOUD_LAYER_ALTITUDE_METERS,
  out: THREE.Vector3 = new THREE.Vector3()
): THREE.Vector3 {
  const snx = surfaceNormal.x;
  const sny = surfaceNormal.y;
  const snz = surfaceNormal.z;
  const sLen = Math.hypot(snx, sny, snz) || 1;
  const nx = snx / sLen;
  const ny = sny / sLen;
  const nz = snz / sLen;

  const dl = Math.hypot(sunDir.x, sunDir.y, sunDir.z) || 1;
  const sx = sunDir.x / dl;
  const sy = sunDir.y / dl;
  const sz = sunDir.z / dl;

  const nDotS = nx * sx + ny * sy + nz * sz;
  const elevLift = Math.max(0, 0.16 - nDotS);
  let px = sx + nx * elevLift;
  let py = sy + ny * elevLift;
  let pz = sz + nz * elevLift;
  const pLen = Math.hypot(px, py, pz) || 1;
  px /= pLen;
  py /= pLen;
  pz /= pLen;

  const r0 = 1 + surfaceAltMeters / EARTH_RADIUS;
  const rc = 1 + cloudAltMeters / EARTH_RADIUS;
  const b = r0 * (nx * px + ny * py + nz * pz);
  const delta = Math.max(0, ((cloudAltMeters - surfaceAltMeters) / EARTH_RADIUS) * (r0 + rc));
  const t = -b + Math.sqrt(b * b + delta);

  return out.set(nx * r0 + px * t, ny * r0 + py * t, nz * r0 + pz * t).normalize();
}

/**
 * Advances local mesoscale cumulus shadow UV offsets in [0, 1) along true East (+u) and North (+v)
 * wind components across the 1536x768 global tile grid (~26km tile span at equator).
 */
export function accumulateMesoscaleCloudWindUv(
  prevUv: { u: number; v: number },
  windEastMs: number,
  windNorthMs: number,
  dt: number
): { u: number; v: number } {
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(0.25, dt)) : 0;
  // ~19,546m per tile on 2048x1024 grid; 1.8x visual drift scale keeps 2-5km cumulus shadows visibly drifting in flight
  const tileMeters = (2 * Math.PI * EARTH_RADIUS) / 2048;
  const speedScale = 1.8 / tileMeters;
  const du = (Number.isFinite(windEastMs) ? windEastMs : 0) * speedScale * safeDt;
  const dv = (Number.isFinite(windNorthMs) ? windNorthMs : 0) * speedScale * safeDt;
  return {
    u: wrap01(prevUv.u + du),
    v: wrap01(prevUv.v + dv),
  };
}

/**
 * Computes semi-transparent cloud shadow opacity & sky-bounce tint driven by real-time weather & time of day.
 */
export function computeCloudShadowStrength(input: CloudShadowStrengthInput): CloudShadowParams {
  const cov = clamp01(input.cloudDensity);
  const overcast = clamp01(input.overcastDim);
  const storm = clamp01(input.stormDarkness);
  const flash = clamp01(input.lightningFlash);

  if (input.timeOfDay === 'night') {
    return { shadowStrength: 0.0, shadowTintHex: '#334155' };
  }

  // Peak readable contrast in partly-cloudy..broken skies; softly diffused under full overcast
  const densityRamp = cov <= 0.02 ? 0 : Math.min(1, 0.56 + cov * 0.65);
  const overcastSoften = 1.0 - overcast * 0.16 - storm * 0.08;
  const sunCos = input.sunElevationCos ?? (input.timeOfDay === 'sunset' ? 0.35 : 0.85);
  const sunWindow = clamp01((sunCos - 0.02) / 0.22);
  const timeMult = input.timeOfDay === 'sunset' ? 0.72 : 1.0;
  const flashLift = 1.0 - flash * 0.65;

  const strength = clamp01(0.76 * densityRamp * overcastSoften * sunWindow * timeMult * flashLift);
  const tintHex =
    input.timeOfDay === 'sunset'
      ? '#3f3250'
      : storm > 0.35
      ? '#212d42'
      : '#2e4260';

  return {
    shadowStrength: Number(strength.toFixed(4)),
    shadowTintHex: tintHex,
  };
}

export const CLOUD_SHADOW_GLSL_UNIFORMS = /* glsl */ `
uniform sampler2D uCloudMap;
uniform sampler2D uCloudDetailMap;
uniform vec2 uCloudWindOffset;
uniform vec2 uCloudDetailWindOffset;
uniform float uCloudCoverage;
uniform float uCloudShadowStrength;
uniform vec3 uCloudShadowTint;
uniform float uLocalShadowMix;
`;

export const CLOUD_SHADOW_GLSL_FUNCTIONS = /* glsl */ `
vec3 projectRayToCloudShell(vec3 surfN, float surfAltM, vec3 sunDir, float cloudAltM) {
  float r0 = 1.0 + surfAltM / 6371000.0;
  float rc = 1.0 + cloudAltM / 6371000.0;
  float nDotS = dot(surfN, sunDir);
  vec3 projSun = normalize(sunDir + surfN * max(0.0, 0.16 - nDotS));
  float b = r0 * dot(surfN, projSun);
  float delta = max(0.0, (cloudAltM - surfAltM) / 6371000.0 * (r0 + rc));
  float t = -b + sqrt(b * b + delta);
  return normalize(surfN * r0 + projSun * t);
}

vec2 cloudSphereNormalToUv(vec3 n) {
  float az = (abs(n.x) + abs(n.z)) > 1e-5 ? atan(n.z, -n.x) : 0.0;
  float u = fract(az * 0.15915494309);
  float v = 1.0 - acos(clamp(n.y, -1.0, 1.0)) * 0.31830988618;
  return vec2(u, v);
}

float sampleVolumetricMacroCloudDensity(vec2 uv, float cov, float elapsedSec) {
  vec2 baseUv = uv + uCloudWindOffset;
  vec2 upperUv = uv * vec2(1.65, 1.45) + uCloudWindOffset * 1.42 + vec2(0.19, 0.07 + elapsedSec * 0.00018);
  float a0 = texture2D(uCloudMap, baseUv).a;
  float a1 = texture2D(uCloudMap, baseUv + vec2(0.0018, 0.0012)).a;
  float baseAlpha = 0.65 * a0 + 0.35 * a1;
  float upperAlpha = texture2D(uCloudMap, upperUv).a;
  float rawDensity = clamp(baseAlpha * 0.72 + upperAlpha * 0.44, 0.0, 1.0);
  float coverBoost = mix(0.32, 1.45, cov);
  float lowThresh = mix(0.26, 0.015, cov);
  float highThresh = mix(0.92, 0.54, cov);
  return smoothstep(lowThresh, highThresh, clamp(rawDensity * coverBoost + cov * 0.14, 0.0, 1.0));
}

float sampleVolumetricMesoCloudDensity(vec2 uv, float cov) {
  // 2048x1024 tiling yields ~19.5km tiles -> ~2-5km cumulus cloud shadow islands within 22km viewport
  vec2 mesoUv1 = uv * vec2(2048.0, 1024.0) + uCloudDetailWindOffset;
  vec2 mesoUv2 = uv * vec2(4096.0, 2048.0) + uCloudDetailWindOffset * 1.38 + vec2(0.37, 0.21);
  vec4 s1 = texture2D(uCloudDetailMap, mesoUv1);
  vec4 s2 = texture2D(uCloudDetailMap, mesoUv2);
  float baseCumulus = s1.r * 0.68 + s1.b * 0.32;
  float edgeErosion = (s2.g - 0.5) * 0.22;
  float raw = clamp(baseCumulus + edgeErosion, 0.0, 1.0);
  float lowT = mix(0.68, 0.12, cov);
  float highT = mix(0.84, 0.44, cov);
  return smoothstep(lowT, highT, raw);
}

float evaluateCloudShadowFactor(vec3 surfN, float surfAltM, vec3 sunDir, float elapsedSec) {
  float sunCos = dot(surfN, sunDir);
  float sunFade = smoothstep(0.02, 0.20, sunCos);
  float cov = clamp(uCloudCoverage, 0.0, 1.0);
  if (sunFade <= 0.001 || uCloudShadowStrength <= 0.001 || cov <= 0.02) {
    return 0.0;
  }

  vec3 macroHitN = projectRayToCloudShell(surfN, surfAltM, sunDir, 14000.0);
  vec2 macroUv = cloudSphereNormalToUv(macroHitN);
  float macroDensity = sampleVolumetricMacroCloudDensity(macroUv, cov, elapsedSec);

  float mesoFade = smoothstep(3900.0, 2900.0, surfAltM);
  float mesoDensity = 0.0;
  if (uLocalShadowMix > 0.01 && mesoFade > 0.01) {
    vec3 mesoHitN = projectRayToCloudShell(surfN, surfAltM, sunDir, 3600.0);
    vec2 mesoUv = cloudSphereNormalToUv(mesoHitN);
    mesoDensity = sampleVolumetricMesoCloudDensity(mesoUv, cov) * mesoFade;
  }

  float deckMix = clamp(mix(macroDensity, max(macroDensity * 0.22, mesoDensity), uLocalShadowMix), 0.0, 1.0);
  return clamp(deckMix * uCloudShadowStrength * 1.24 * sunFade, 0.0, 0.84);
}
`;
