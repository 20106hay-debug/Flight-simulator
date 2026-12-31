import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import type { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { getAircraftProfile } from '../data/aircraftConfigs';
import type { EffectiveQualityLevel } from '../utils/performanceSystems';
import {
  applyAircraftTextureQualityTier,
  getAircraftSurfacePbrMaps,
  isSharedAircraftMaterial,
  isSharedAircraftTexture,
  type SurfaceArchetype,
} from './aircraftMaterials';
import {
  computeControlSurfaceBlowbackScale,
  computeLeadingEdgeFlapAngle,
  computeNozzleThermalEmissive,
  computeStabilatorPitchAngle,
  createAnimatedLandingGear,
  createRealisticExhaustSystem,
  type AircraftMeshBundle,
  type ExhaustNozzleSpec,
} from './jetShared';

export type AircraftForwardAxis = '-Z' | '+Z' | '+X' | '-X';
export type AircraftPbrLayer = 'fuselage' | 'coating' | 'canopy_glass' | 'nozzle_heat';

export const TRIPO_F16C_GLB_FILENAME = 'f-16c block 50 3d model.glb';
export const TRIPO_F16C_GLB_PUBLIC_PATH = `./models/${TRIPO_F16C_GLB_FILENAME}`;
export const TRIPO_F16C_GLB_FALLBACK_PATHS: readonly string[] = [
  TRIPO_F16C_GLB_PUBLIC_PATH,
  './models/ec702600-e1fd-45cf-8a3e-04d926471735.glb',
];

export interface GlbPerformanceBudget {
  level: EffectiveQualityLevel;
  isMobile: boolean;
  triangleCount: number;
  isHighPoly: boolean;
  maxTextureSize: number;
  maxAnisotropy: number;
  castShadow: boolean;
  receiveShadow: boolean;
  shadowRangeScale: number;
}

export interface ExternalAircraftModelSpec {
  aircraftId: string;
  /** Relative GLB path under base './' (optional: undefined = built-in only, zero 404 requests). */
  modelUrl?: string;
  /** Real-world nose-to-tail fuselage length in meters. */
  targetLengthMeters: number;
  /** Authored forward nose axis in the GLB file (corrected to engine standard -Z). */
  forwardAxis: AircraftForwardAxis;
  dualExhaust: boolean;
  isHypersonic?: boolean;
  surfaceArchetype: SurfaceArchetype;
  exhaustRadiusM: number;
  exhaustLengthM: number;
  exhaustColorHex: string;
  diamondColorHex: string;
  /** Optional explicit exhaust nozzle sockets when GLB lacks named exhaust_* nodes. */
  fallbackNozzleOffsets: ReadonlyArray<{ x: number; y: number; z: number }>;
}

export interface AircraftModelLoaderOptions {
  /** Optional explicit Draco decoder directory (e.g., './decoders/draco/' or CDN URL). */
  dracoDecoderPath?: string;
  /** Optional explicit KTX2/Basis transcoder directory (e.g., './decoders/basis/' or CDN URL). */
  ktx2TranscoderPath?: string;
  /** Active WebGLRenderer (only required when enabling KTX2Loader.detectSupport). */
  renderer?: THREE.WebGLRenderer;
  /** Override base URL for resolving relative paths (defaults to import.meta.env.BASE_URL / document.baseURI). */
  baseUrl?: string;
  /** Custom loader factory for deterministic unit tests. */
  loadGltf?: (resolvedUrl: string) => Promise<GLTF>;
  /** Optional warning sink (deduplicated once per URL). */
  warnOnce?: (message: string) => void;
}

export interface AircraftQualityTierConfig {
  level: EffectiveQualityLevel;
  maxAnisotropy: number;
  maxTextureSize: number;
  castShadow: boolean;
  receiveShadow: boolean;
  exhaustDiamondCap: number;
  heatHazeEnabled: boolean;
  clearcoatEnabled: boolean;
  /** Dynamic control-surface/cockpit update stride (1 = every frame, 2 = alternate frames). */
  dynamicPartUpdateStride: number;
  envMapIntensityScale: number;
}

export interface BoundAircraftRigNodes {
  fuselageFront: THREE.Object3D | null;
  fuselageMid: THREE.Object3D | null;
  fuselageRear: THREE.Object3D | null;
  wingLeft: THREE.Object3D | null;
  wingRight: THREE.Object3D | null;
  ejectionSeat: THREE.Object3D | null;
  nozzlePetals: THREE.Object3D[];
  intakeFan: THREE.Object3D | null;
  gearRoot: THREE.Object3D | null;
  gearNose: THREE.Object3D | null;
  gearLeft: THREE.Object3D | null;
  gearRight: THREE.Object3D | null;
  gearDoors: THREE.Object3D[];
  wheels: THREE.Object3D[];
  aileronLeft: THREE.Object3D | null;
  aileronRight: THREE.Object3D | null;
  flapLeft: THREE.Object3D | null;
  flapRight: THREE.Object3D | null;
  slatLeft: THREE.Object3D | null;
  slatRight: THREE.Object3D | null;
  elevatorLeft: THREE.Object3D | null;
  elevatorRight: THREE.Object3D | null;
  rudders: THREE.Object3D[];
  canards: THREE.Object3D[];
  airbrakes: THREE.Object3D[];
  nozzles: THREE.Object3D[];
  exhaustSockets: THREE.Object3D[];
  canopyGlassMeshes: THREE.Mesh[];
  cockpitInteriorMeshes: THREE.Object3D[];
  nozzleHeatMaterials: THREE.MeshStandardMaterial[];
  hasAuthoredGear: boolean;
  matchedFractureSlots: string[];
  meshCount: number;
  isMergedMesh: boolean;
  breakupFallbackMode: 'per-part' | 'whole-or-sliced';
}

export interface AircraftDisposalStats {
  geometries: number;
  materials: number;
  textures: number;
  totalDisposals: number;
}

const DEFAULT_AIRCRAFT_GLB_SPECS: Record<string, ExternalAircraftModelSpec> = {
  f16: {
    aircraftId: 'f16',
    modelUrl: TRIPO_F16C_GLB_PUBLIC_PATH,
    targetLengthMeters: 15.06,
    forwardAxis: '-Z',
    dualExhaust: false,
    surfaceArchetype: 'tactical-fighter',
    exhaustRadiusM: 0.46,
    exhaustLengthM: 4.8,
    exhaustColorHex: '#fb923c',
    diamondColorHex: '#bae6fd',
    fallbackNozzleOffsets: [{ x: 0, y: 0, z: 7.45 }],
  },
  f22: {
    aircraftId: 'f22',
    targetLengthMeters: 18.92,
    forwardAxis: '-Z',
    dualExhaust: true,
    surfaceArchetype: 'stealth-ram',
    exhaustRadiusM: 0.48,
    exhaustLengthM: 5.8,
    exhaustColorHex: '#fb923c',
    diamondColorHex: '#dbeafe',
    fallbackNozzleOffsets: [
      { x: -0.78, y: 0, z: 9.2 },
      { x: 0.78, y: 0, z: 9.2 },
    ],
  },
  su57: {
    aircraftId: 'su57',
    targetLengthMeters: 19.8,
    forwardAxis: '-Z',
    dualExhaust: true,
    surfaceArchetype: 'stealth-ram',
    exhaustRadiusM: 0.52,
    exhaustLengthM: 6.1,
    exhaustColorHex: '#fb923c',
    diamondColorHex: '#dbeafe',
    fallbackNozzleOffsets: [
      { x: -1.36, y: 0, z: 8.95 },
      { x: 1.36, y: 0, z: 8.95 },
    ],
  },
  a10: {
    aircraftId: 'a10',
    targetLengthMeters: 16.26,
    forwardAxis: '-Z',
    dualExhaust: true,
    surfaceArchetype: 'weathered-cas',
    exhaustRadiusM: 0.44,
    exhaustLengthM: 3.4,
    exhaustColorHex: '#f59e0b',
    diamondColorHex: '#fed7aa',
    fallbackNozzleOffsets: [
      { x: -1.92, y: 1.32, z: 4.95 },
      { x: 1.92, y: 1.32, z: 4.95 },
    ],
  },
  f14: {
    aircraftId: 'f14',
    targetLengthMeters: 19.1,
    forwardAxis: '-Z',
    dualExhaust: true,
    surfaceArchetype: 'tactical-fighter',
    exhaustRadiusM: 0.5,
    exhaustLengthM: 5.6,
    exhaustColorHex: '#fb923c',
    diamondColorHex: '#bae6fd',
    fallbackNozzleOffsets: [
      { x: -1.42, y: -0.14, z: 8.6 },
      { x: 1.42, y: -0.14, z: 8.6 },
    ],
  },
  darkstar: {
    aircraftId: 'darkstar',
    targetLengthMeters: 24.0,
    forwardAxis: '-Z',
    dualExhaust: true,
    isHypersonic: true,
    surfaceArchetype: 'thermal-tiles',
    exhaustRadiusM: 0.56,
    exhaustLengthM: 6.6,
    exhaustColorHex: '#38bdf8',
    diamondColorHex: '#e0f2fe',
    fallbackNozzleOffsets: [
      { x: -1.56, y: -0.04, z: 11.2 },
      { x: 1.56, y: -0.04, z: 11.2 },
    ],
  },
  a350: {
    aircraftId: 'a350',
    targetLengthMeters: 66.8,
    forwardAxis: '-Z',
    dualExhaust: true,
    surfaceArchetype: 'civilian-airliner',
    exhaustRadiusM: 1.15,
    exhaustLengthM: 7.4,
    exhaustColorHex: '#fdba74',
    diamondColorHex: '#fef3c7',
    fallbackNozzleOffsets: [
      { x: -9.6, y: -1.82, z: -0.95 },
      { x: 9.6, y: -1.82, z: -0.95 },
    ],
  },
  x15: {
    aircraftId: 'x15',
    targetLengthMeters: 15.45,
    forwardAxis: '-Z',
    dualExhaust: false,
    isHypersonic: true,
    surfaceArchetype: 'inconel-rocket',
    exhaustRadiusM: 0.42,
    exhaustLengthM: 6.8,
    exhaustColorHex: '#38bdf8',
    diamondColorHex: '#e0f2fe',
    fallbackNozzleOffsets: [{ x: 0, y: 0, z: 7.72 }],
  },
};

const customGlbUrlOverrides = new Map<string, string>();
const warnedMissingOrFailedUrls = new Set<string>();
const lastDisposalStats: AircraftDisposalStats = {
  geometries: 0,
  materials: 0,
  textures: 0,
  totalDisposals: 0,
};

let sharedDracoLoader: DRACOLoader | null = null;
let sharedDracoPath: string | null = null;
let sharedKtx2Loader: KTX2Loader | null = null;
let sharedKtx2Path: string | null = null;

function readEnvModelBaseUrl(): string | undefined {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    const raw = metaEnv?.VITE_AIRCRAFT_MODEL_BASE_URL?.trim();
    return raw ? raw : undefined;
  } catch {
    return undefined;
  }
}

export function getAircraftGlbModelSpec(aircraftId: string): ExternalAircraftModelSpec {
  const base = DEFAULT_AIRCRAFT_GLB_SPECS[aircraftId] ?? DEFAULT_AIRCRAFT_GLB_SPECS.f16;
  const overrideUrl = customGlbUrlOverrides.get(aircraftId);
  if (overrideUrl) {
    return { ...base, modelUrl: overrideUrl };
  }
  const envBase = readEnvModelBaseUrl();
  if (envBase) {
    const sep = envBase.endsWith('/') ? '' : '/';
    return { ...base, modelUrl: `${envBase}${sep}${aircraftId}.glb` };
  }
  return base;
}

/**
 * Registers or clears an optional external .glb URL for a given aircraft ID.
 * Passing null/empty reverts to the built-in procedural model cleanly (zero 404 requests).
 */
export function registerAircraftGlbUrl(aircraftId: string, url: string | null | undefined): void {
  const trimmed = url?.trim();
  if (!trimmed) {
    customGlbUrlOverrides.delete(aircraftId);
    return;
  }
  customGlbUrlOverrides.set(aircraftId, trimmed);
}

/**
 * Resolves model paths safely under Vite `base: './'` and GitHub Pages subpaths
 * (e.g., `https://user.github.io/repo/`). Preserves `blob:`, `data:`, and `http(s):` URLs verbatim.
 */
export function resolveAircraftModelUrl(rawUrl: string, baseUrlOverride?: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (/^(blob:|data:|https?:\/\/|\/\/)/i.test(trimmed)) {
    return trimmed;
  }

  let base = baseUrlOverride?.trim();
  if (!base) {
    try {
      const metaEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
      base = metaEnv?.BASE_URL;
    } catch {
      base = undefined;
    }
  }
  const encodeRelPath = (path: string): string => {
    try {
      return encodeURI(decodeURI(path));
    } catch {
      return encodeURI(path);
    }
  };

  if (!base || base === './') {
    if (typeof document !== 'undefined' && document.baseURI) {
      base = document.baseURI;
    } else {
      const encoded = encodeRelPath(trimmed);
      return encoded.startsWith('./')
        ? encoded
        : encoded.startsWith('/')
          ? `.${encoded}`
          : `./${encoded}`;
    }
  }

  // Absolute base URL (http(s)://... or file://...)
  if (/^(https?:\/\/|file:\/\/)/i.test(base)) {
    const rel = encodeRelPath(trimmed.replace(/^\/+/, ''));
    try {
      return new URL(rel, base.endsWith('/') ? base : `${base}/`).toString();
    } catch {
      return rel;
    }
  }

  // Relative subpath base (e.g. '/my-flight-sim/')
  const normBase = base.endsWith('/') ? base : `${base}/`;
  const rel = encodeRelPath(trimmed.replace(/^\.?\//, ''));
  return `${normBase}${rel}`;
}

export function getAircraftQualityConfig(
  effectiveLevel: EffectiveQualityLevel
): AircraftQualityTierConfig {
  switch (effectiveLevel) {
    case 'LOW':
      return {
        level: 'LOW',
        maxAnisotropy: 2,
        maxTextureSize: 512,
        castShadow: false,
        receiveShadow: false,
        exhaustDiamondCap: 3,
        heatHazeEnabled: false,
        clearcoatEnabled: false,
        dynamicPartUpdateStride: 2,
        envMapIntensityScale: 0.82,
      };
    case 'MED':
      return {
        level: 'MED',
        maxAnisotropy: 4,
        maxTextureSize: 1024,
        castShadow: true,
        receiveShadow: true,
        exhaustDiamondCap: 4,
        heatHazeEnabled: true,
        clearcoatEnabled: false,
        dynamicPartUpdateStride: 1,
        envMapIntensityScale: 0.94,
      };
    case 'HIGH':
    default:
      return {
        level: 'HIGH',
        maxAnisotropy: 16,
        maxTextureSize: 2048,
        castShadow: true,
        receiveShadow: true,
        exhaustDiamondCap: 5,
        heatHazeEnabled: true,
        clearcoatEnabled: true,
        dynamicPartUpdateStride: 1,
        envMapIntensityScale: 1.0,
      };
  }
}

/**
 * Detects mobile/tablet browsers safely (works in headless Node tests).
 */
export function isMobileLikeDevice(
  userAgent?: string,
  maxTouchPoints?: number
): boolean {
  const ua =
    userAgent ??
    (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
  const touch =
    maxTouchPoints ??
    (typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0);
  if (/android|iphone|ipad|ipod|mobile|blackberry|iemobile|opera mini/i.test(ua)) {
    return true;
  }
  return touch > 1 && /macintosh/i.test(ua);
}

/**
 * Counts total rendered triangles across an Object3D subtree.
 */
export function computeGlbTriangleCount(root: THREE.Object3D): number {
  let tris = 0;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    const g = obj.geometry;
    const count = g.index
      ? g.index.count
      : g.getAttribute('position')?.count ?? 0;
    const instances = obj instanceof THREE.InstancedMesh ? Math.max(1, obj.count) : 1;
    if (count >= 3) {
      tris += Math.floor(count / 3) * instances;
    }
  });
  return tris;
}

/**
 * Counts mesh, vertex, and triangle totals across an active aircraft Object3D for live HUD diagnostics.
 */
export function computeBundleGeometryStats(root: THREE.Object3D): {
  meshCount: number;
  vertexCount: number;
  triangleCount: number;
} {
  let meshCount = 0;
  let vertexCount = 0;
  let triangleCount = 0;
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.geometry) return;
    if (obj.name === 'exhaust_heat_haze' || obj.name.startsWith('aircraft_landing_light_cone')) return;
    const g = obj.geometry;
    const posCount = g.getAttribute('position')?.count ?? 0;
    const idxCount = g.index ? g.index.count : posCount;
    const instances = obj instanceof THREE.InstancedMesh ? Math.max(1, obj.count) : 1;
    meshCount += 1;
    vertexCount += posCount * instances;
    if (idxCount >= 3) {
      triangleCount += Math.floor(idxCount / 3) * instances;
    }
  });
  return { meshCount, vertexCount, triangleCount };
}

/**
 * Computes safe texture, anisotropy, and shadow budgets for external (e.g. 4K 560k-tri Tripo3D) GLB models.
 */
export function computeGlbPerformanceBudget(
  effectiveLevel: EffectiveQualityLevel,
  isMobile: boolean,
  triangleCount: number
): GlbPerformanceBudget {
  const safeTris = Number.isFinite(triangleCount) && triangleCount > 0 ? Math.floor(triangleCount) : 0;
  const isHighPoly = safeTris >= 180_000;
  const isExtremePoly = safeTris >= 350_000;

  if (effectiveLevel === 'LOW' || (isMobile && isHighPoly)) {
    return {
      level: effectiveLevel,
      isMobile,
      triangleCount: safeTris,
      isHighPoly,
      maxTextureSize: 512,
      maxAnisotropy: 2,
      castShadow: false,
      receiveShadow: false,
      shadowRangeScale: 0.55,
    };
  }
  if (effectiveLevel === 'MED' || isMobile) {
    return {
      level: effectiveLevel,
      isMobile,
      triangleCount: safeTris,
      isHighPoly,
      maxTextureSize: isHighPoly ? 1024 : 1024,
      maxAnisotropy: 4,
      castShadow: !isExtremePoly || !isMobile,
      receiveShadow: true,
      shadowRangeScale: isExtremePoly ? 0.65 : isHighPoly ? 0.72 : 0.85,
    };
  }
  return {
    level: effectiveLevel,
    isMobile,
    triangleCount: safeTris,
    isHighPoly,
    maxTextureSize: isHighPoly ? 2048 : 2048,
    maxAnisotropy: isExtremePoly ? 6 : isHighPoly ? 8 : 16,
    castShadow: true,
    receiveShadow: true,
    shadowRangeScale: isExtremePoly ? 0.72 : isHighPoly ? 0.82 : 1.0,
  };
}

/**
 * Downscales an oversized GLB texture (e.g. 4096×4096) in-place using an offscreen 2D canvas
 * to prevent GPU VRAM exhaustion on mobile devices and LOW/MED tiers.
 * Safe no-op in headless Node environments or for CORS-tainted images.
 */
export function downscaleGlbTextureIfNeeded(
  tex: THREE.Texture | null | undefined,
  maxSize: number
): boolean {
  if (!tex || isSharedAircraftTexture(tex) || maxSize <= 0) return false;
  if (typeof document === 'undefined') return false;
  const img = tex.image as
    | { width?: number; height?: number; naturalWidth?: number; naturalHeight?: number }
    | null
    | undefined;
  if (!img) return false;
  const w = Number(img.naturalWidth || img.width || 0);
  const h = Number(img.naturalHeight || img.height || 0);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return false;
  if (w <= maxSize && h <= maxSize) return false;

  const scale = maxSize / Math.max(w, h);
  const targetW = Math.max(64, Math.round(w * scale));
  const targetH = Math.max(64, Math.round(h * scale));
  try {
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return false;
    ctx.drawImage(tex.image as CanvasImageSource, 0, 0, targetW, targetH);
    const prev = tex.image as { close?: () => void } | null;
    if (prev && typeof prev.close === 'function') {
      try {
        prev.close();
      } catch {
        // Ignore ImageBitmap close errors
      }
    }
    tex.image = canvas;
    tex.generateMipmaps = true;
    tex.needsUpdate = true;
    return true;
  } catch {
    // CORS-tainted image or unsupported canvas source: leave untouched safely
    return false;
  }
}

export function getAircraftDisposalStats(): AircraftDisposalStats {
  return { ...lastDisposalStats };
}

export function resetAircraftLoaderWarnings(): void {
  warnedMissingOrFailedUrls.clear();
}

function emitSingleWarning(url: string, reason: unknown, customSink?: (msg: string) => void): void {
  if (warnedMissingOrFailedUrls.has(url)) return;
  warnedMissingOrFailedUrls.add(url);
  const detail = reason instanceof Error ? reason.message : String(reason);
  const msg = `[AircraftModelLoader] Failed to load "${url}" (${detail}). Falling back to built-in model.`;
  if (customSink) {
    customSink(msg);
  } else {
    console.warn(msg);
  }
}

async function configureOptionalDecoders(
  loader: GLTFLoader,
  options?: AircraftModelLoaderOptions
): Promise<void> {
  if (options?.dracoDecoderPath) {
    const decoderUrl = resolveAircraftModelUrl(options.dracoDecoderPath, options.baseUrl);
    if (!sharedDracoLoader || sharedDracoPath !== decoderUrl) {
      sharedDracoLoader?.dispose();
      const { DRACOLoader: DracoCtor } = await import('three/examples/jsm/loaders/DRACOLoader.js');
      sharedDracoLoader = new DracoCtor();
      sharedDracoLoader.setDecoderPath(decoderUrl.endsWith('/') ? decoderUrl : `${decoderUrl}/`);
      sharedDracoPath = decoderUrl;
    }
    loader.setDRACOLoader(sharedDracoLoader);
  }

  if (options?.ktx2TranscoderPath && options?.renderer) {
    const transcoderUrl = resolveAircraftModelUrl(options.ktx2TranscoderPath, options.baseUrl);
    if (!sharedKtx2Loader || sharedKtx2Path !== transcoderUrl) {
      sharedKtx2Loader?.dispose();
      const { KTX2Loader: Ktx2Ctor } = await import('three/examples/jsm/loaders/KTX2Loader.js');
      sharedKtx2Loader = new Ktx2Ctor();
      sharedKtx2Loader.setTranscoderPath(
        transcoderUrl.endsWith('/') ? transcoderUrl : `${transcoderUrl}/`
      );
      try {
        sharedKtx2Loader.detectSupport(options.renderer);
      } catch {
        // Safe no-op in headless/unsupported WebGL probes
      }
      sharedKtx2Path = transcoderUrl;
    }
    loader.setKTX2Loader(sharedKtx2Loader);
  }
}

/**
 * Releases singleton Draco/KTX2 worker loaders on application unmount.
 */
export function disposeAircraftLoaders(): void {
  sharedDracoLoader?.dispose();
  sharedDracoLoader = null;
  sharedDracoPath = null;
  sharedKtx2Loader?.dispose();
  sharedKtx2Loader = null;
  sharedKtx2Path = null;
}

const TEXTURE_MAP_KEYS = [
  'map',
  'normalMap',
  'bumpMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'clearcoatMap',
  'clearcoatNormalMap',
  'clearcoatRoughnessMap',
  'specularIntensityMap',
  'specularColorMap',
] as const;

/**
 * Safely disposes all unique geometries, non-shared materials, and non-shared textures
 * owned by an aircraft bundle while preserving global shared PBR caches.
 */
export function disposeAircraftBundle(
  bundle: AircraftMeshBundle | null | undefined
): { geometries: number; materials: number; textures: number } {
  if (!bundle) return { geometries: 0, materials: 0, textures: 0 };

  const disposedGeometries = new Set<THREE.BufferGeometry>();
  const disposedMaterials = new Set<THREE.Material>();
  const disposedTextures = new Set<THREE.Texture>();

  bundle.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Line || obj instanceof THREE.Points) {
      const geo = obj.geometry;
      if (geo instanceof THREE.BufferGeometry && !disposedGeometries.has(geo)) {
        disposedGeometries.add(geo);
        geo.dispose();
      }

      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat || disposedMaterials.has(mat)) continue;
        if (isSharedAircraftMaterial(mat)) continue;

        disposedMaterials.add(mat);
        const rec = mat as unknown as Record<string, unknown>;
        for (const texKey of TEXTURE_MAP_KEYS) {
          const maybeTex = rec[texKey];
          if (
            maybeTex instanceof THREE.Texture &&
            !disposedTextures.has(maybeTex) &&
            !isSharedAircraftTexture(maybeTex)
          ) {
            disposedTextures.add(maybeTex);
            maybeTex.dispose();
          }
        }
        mat.dispose();
      }
    }
  });

  if (bundle.dispose) {
    bundle.dispose();
  }

  const result = {
    geometries: disposedGeometries.size,
    materials: disposedMaterials.size,
    textures: disposedTextures.size,
  };
  lastDisposalStats.geometries += result.geometries;
  lastDisposalStats.materials += result.materials;
  lastDisposalStats.textures += result.textures;
  lastDisposalStats.totalDisposals += 1;
  return result;
}

/**
 * Classifies a mesh/material name into one of 4 unified aircraft PBR layers.
 */
export function classifyAircraftPbrLayer(
  meshName: string,
  materialName: string = ''
): AircraftPbrLayer {
  const token = `${meshName} ${materialName}`.toLowerCase();
  if (/canopy|cockpit_glass|windshield|hud_glass|visor|glass/.test(token)) {
    return 'canopy_glass';
  }
  if (/nozzle|exhaust_ring|afterburner_ring|turbine|burner|petal|tvc/.test(token)) {
    return 'nozzle_heat';
  }
  if (/stripe|livery|decal|roundel|wingtip|fin_cap|coat|paint|tail_art|trim/.test(token)) {
    return 'coating';
  }
  return 'fuselage';
}

function getForwardAxisCorrectionRad(axis: AircraftForwardAxis): number {
  switch (axis) {
    case '+Z':
      return Math.PI;
    case '+X':
      return Math.PI / 2;
    case '-X':
      return -Math.PI / 2;
    case '-Z':
    default:
      return 0;
  }
}

/**
 * Ensures curved aircraft geometry has smooth vertex normals (no blocky flat-shaded seams).
 */
export function ensureSmoothNormals(geometry: THREE.BufferGeometry): void {
  if (!geometry.getAttribute('position')) return;
  if (!geometry.getAttribute('normal')) {
    geometry.computeVertexNormals();
  }
}

/**
 * Shared anti-seam & PBR layering pass applied to both built-in procedural aircraft and
 * external GLTF/GLB models so surface response is cohesive across fuselage, coating, glass, and nozzles.
 */
export function applyUnifiedAircraftPbrPass(
  root: THREE.Object3D,
  options: {
    archetype: SurfaceArchetype;
    isExternalGlb: boolean;
    castShadow?: boolean;
    receiveShadow?: boolean;
    maxTextureSize?: number;
    maxAnisotropy?: number;
  }
): {
  canopyGlassMeshes: THREE.Mesh[];
  nozzleHeatMaterials: THREE.MeshStandardMaterial[];
  layeredCount: number;
  downscaledTextures: number;
} {
  const canopyGlassMeshes: THREE.Mesh[] = [];
  const nozzleHeatMaterials: THREE.MeshStandardMaterial[] = [];
  const sharedMaps = getAircraftSurfacePbrMaps(options.archetype);
  const nozzleMaps = getAircraftSurfacePbrMaps('titanium-nozzle');
  const upgradedDisposed = new Set<THREE.Material>();
  let layeredCount = 0;
  let downscaledTextures = 0;

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.name === 'exhaust_heat_haze' || obj.renderOrder >= 5) return;

    ensureSmoothNormals(obj.geometry);
    if (options.castShadow !== undefined) obj.castShadow = options.castShadow;
    if (options.receiveShadow !== undefined) obj.receiveShadow = options.receiveShadow;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const nextMats: THREE.Material[] = mats.map((rawMat) => {
      if (!rawMat) return rawMat;
      if (rawMat instanceof THREE.ShaderMaterial || rawMat instanceof THREE.MeshBasicMaterial) {
        return rawMat;
      }

      const layer = classifyAircraftPbrLayer(obj.name, rawMat.name);
      const isShared = isSharedAircraftMaterial(rawMat);
      // Avoid mutating global shared materials for external GLB meshes; clone once only if needed.
      let mat =
        options.isExternalGlb && isShared ? rawMat.clone() : rawMat;

      if (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) {
        if (mat.flatShading) {
          mat.flatShading = false;
          mat.needsUpdate = true;
        }
        // Apply capped anisotropic filtering & downscale oversized 4K textures on external GLB maps
        if (options.isExternalGlb) {
          const targetAniso = options.maxAnisotropy
            ? Math.max(1, Math.min(16, options.maxAnisotropy))
            : Math.max(4, Math.min(16, (THREE.Texture as unknown as { DEFAULT_ANISOTROPY?: number }).DEFAULT_ANISOTROPY ?? 8));
          const maxTex = options.maxTextureSize ?? 2048;
          for (const tex of [
            mat.map,
            mat.normalMap,
            mat.roughnessMap,
            mat.metalnessMap,
            mat.emissiveMap,
            mat.aoMap,
          ]) {
            if (!tex) continue;
            if (!isSharedAircraftTexture(tex) && downscaleGlbTextureIfNeeded(tex, maxTex)) {
              downscaledTextures++;
            }
            if (tex.anisotropy !== targetAniso) {
              tex.anisotropy = Math.min(targetAniso, options.maxAnisotropy ? targetAniso : Math.max(tex.anisotropy, targetAniso));
              tex.needsUpdate = true;
            }
          }
        }
        mat.userData.aircraftPbrLayer = layer;
        if (typeof mat.userData.baseEnvMapIntensity !== 'number') {
          mat.userData.baseEnvMapIntensity = mat.envMapIntensity || 1.15;
        }

        if (layer === 'canopy_glass') {
          // Auto-upgrade plain GLB MeshStandardMaterial glass to coated iridescent MeshPhysicalMaterial
          if (options.isExternalGlb && !(mat instanceof THREE.MeshPhysicalMaterial)) {
            const phys = new THREE.MeshPhysicalMaterial({
              name: mat.name,
              color: mat.color.clone(),
              map: mat.map,
              normalMap: mat.normalMap,
              roughnessMap: mat.roughnessMap,
              metalness: Math.max(mat.metalness, 0.2),
              roughness: 0.05,
              transparent: true,
              opacity: Math.min(mat.opacity || 0.44, 0.48),
              depthWrite: false,
              clearcoat: 1.0,
              clearcoatRoughness: 0.03,
              reflectivity: 1.0,
              iridescence: 0.72,
              iridescenceIOR: 1.42,
              iridescenceThicknessMinimum: 220,
              iridescenceThicknessMaximum: 500,
              envMapIntensity: 1.95,
              side: THREE.DoubleSide,
            });
            phys.userData.aircraftPbrLayer = 'canopy_glass';
            phys.userData.baseEnvMapIntensity = 1.95;
            if (!isSharedAircraftMaterial(mat) && !upgradedDisposed.has(mat)) {
              upgradedDisposed.add(mat);
              mat.dispose();
            }
            mat = phys;
          } else {
            mat.transparent = true;
            mat.depthWrite = false;
            mat.opacity = Math.min(mat.opacity || 0.42, 0.48);
            mat.roughness = Math.min(mat.roughness, 0.06);
            mat.metalness = Math.max(mat.metalness, 0.22);
            mat.envMapIntensity = Math.max(mat.envMapIntensity, 1.85);
            mat.userData.baseEnvMapIntensity = mat.envMapIntensity;
            if (mat instanceof THREE.MeshPhysicalMaterial) {
              mat.clearcoat = 1.0;
              mat.clearcoatRoughness = 0.035;
              mat.iridescence = Math.max(mat.iridescence, 0.65);
              mat.iridescenceIOR = 1.42;
            }
          }
          obj.renderOrder = Math.min(obj.renderOrder || 2, 2);
          canopyGlassMeshes.push(obj);
        } else if (layer === 'nozzle_heat') {
          if (options.isExternalGlb) {
            if (!mat.normalMap) mat.normalMap = nozzleMaps.normalMap;
            if (!mat.roughnessMap) mat.roughnessMap = nozzleMaps.roughnessMap;
            if (!mat.metalnessMap) mat.metalnessMap = nozzleMaps.metalnessMap;
            mat.metalness = Math.max(mat.metalness, 0.9);
            mat.roughness = Math.min(mat.roughness, 0.58);
          }
          mat.envMapIntensity = Math.max(mat.envMapIntensity, 1.45);
          mat.userData.baseEnvMapIntensity = mat.envMapIntensity;
          if (options.isExternalGlb) {
            nozzleHeatMaterials.push(mat);
          }
        } else if (layer === 'coating') {
          if (options.isExternalGlb) {
            if (!mat.normalMap) mat.normalMap = sharedMaps.normalMap;
            if (!mat.roughnessMap) mat.roughnessMap = sharedMaps.roughnessMap;
          }
          mat.roughness = Math.min(Math.max(mat.roughness, 0.2), 0.55);
          if (mat instanceof THREE.MeshPhysicalMaterial) {
            mat.clearcoat = Math.max(mat.clearcoat, 0.58);
            mat.clearcoatRoughness = Math.min(mat.clearcoatRoughness || 0.2, 0.22);
          }
          mat.envMapIntensity = Math.max(mat.envMapIntensity, 1.18);
          mat.userData.baseEnvMapIntensity = mat.envMapIntensity;
        } else if (options.isExternalGlb) {
          // fuselage layer: attach shared archetype PBR detail maps only when GLB omits them
          if (!mat.normalMap) mat.normalMap = sharedMaps.normalMap;
          if (!mat.roughnessMap) mat.roughnessMap = sharedMaps.roughnessMap;
          if (!mat.metalnessMap) mat.metalnessMap = sharedMaps.metalnessMap;
          mat.roughness = Math.max(0.28, Math.min(mat.roughness || 0.46, 0.72));
          mat.envMapIntensity = Math.max(mat.envMapIntensity || 1.0, 1.12);
          mat.userData.baseEnvMapIntensity = mat.envMapIntensity;
        }

        layeredCount++;
      }

      return mat;
    });

    obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
  });

  return { canopyGlassMeshes, nozzleHeatMaterials, layeredCount, downscaledTextures };
}

function normalizeNodeToken(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\s.\-/]+/g, '_')
    .replace(/__+/g, '_')
    .replace(/^_|_$/g, '');
}

/**
 * Binds GLTF nodes by standard naming conventions & fuzzy Tripo3D/Blender aliases
 * across all 19 standardized F-16 fracture/animation slots, plus fallback detection
 * for merged single-mesh GLB models.
 */
export function bindAircraftRigNodes(root: THREE.Object3D): BoundAircraftRigNodes {
  const nodes: BoundAircraftRigNodes = {
    fuselageFront: null,
    fuselageMid: null,
    fuselageRear: null,
    wingLeft: null,
    wingRight: null,
    ejectionSeat: null,
    nozzlePetals: [],
    intakeFan: null,
    gearRoot: null,
    gearNose: null,
    gearLeft: null,
    gearRight: null,
    gearDoors: [],
    wheels: [],
    aileronLeft: null,
    aileronRight: null,
    flapLeft: null,
    flapRight: null,
    slatLeft: null,
    slatRight: null,
    elevatorLeft: null,
    elevatorRight: null,
    rudders: [],
    canards: [],
    airbrakes: [],
    nozzles: [],
    exhaustSockets: [],
    canopyGlassMeshes: [],
    cockpitInteriorMeshes: [],
    nozzleHeatMaterials: [],
    hasAuthoredGear: false,
    matchedFractureSlots: [],
    meshCount: 0,
    isMergedMesh: false,
    breakupFallbackMode: 'whole-or-sliced',
  };

  const matched = new Set<string>();
  const markSlot = (obj: THREE.Object3D, slot: string) => {
    matched.add(slot);
    obj.userData.fractureSlot = slot;
    if (!obj.userData.originalGlbName) {
      obj.userData.originalGlbName = obj.name;
    }
  };

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      nodes.meshCount += 1;
    }
    const raw = obj.name;
    if (!raw) return;
    const name = normalizeNodeToken(raw);

    // 1. Fuselage sections
    if (!nodes.fuselageFront && /(fuselage_front|front_fuselage|nose_fuselage|forward_fuselage|fuselage_fwd)/.test(name)) {
      nodes.fuselageFront = obj;
      markSlot(obj, 'fuselage_front');
    } else if (!nodes.fuselageMid && /(fuselage_mid|mid_fuselage|center_fuselage|fuselage_center|main_fuselage)/.test(name)) {
      nodes.fuselageMid = obj;
      markSlot(obj, 'fuselage_mid');
    } else if (!nodes.fuselageRear && /(fuselage_rear|rear_fuselage|fuselage_aft|aft_fuselage|tail_boom|tail_section)/.test(name)) {
      nodes.fuselageRear = obj;
      markSlot(obj, 'fuselage_rear');
    }

    // 2. Main wings
    if (!nodes.wingLeft && /(^|_)(wing_l|wing_left|l_wing|left_wing)($|_)/.test(name)) {
      nodes.wingLeft = obj;
      markSlot(obj, 'wing_l');
    } else if (!nodes.wingRight && /(^|_)(wing_r|wing_right|r_wing|right_wing)($|_)/.test(name)) {
      nodes.wingRight = obj;
      markSlot(obj, 'wing_r');
    }

    // 3. Landing gear
    if (!nodes.gearRoot && /^(gear_root|landing_gear|gear_group)$/.test(name)) {
      nodes.gearRoot = obj;
    } else if (!nodes.gearNose && /(landing_gear_nose|gear_nose|nose_gear|front_gear)/.test(name)) {
      nodes.gearNose = obj;
      markSlot(obj, 'landing_gear_nose');
    } else if (!nodes.gearLeft && /(landing_gear_l|landing_gear_left|gear_l|gear_left|main_gear_l|left_gear)/.test(name)) {
      nodes.gearLeft = obj;
      markSlot(obj, 'landing_gear_l');
    } else if (!nodes.gearRight && /(landing_gear_r|landing_gear_right|gear_r|gear_right|main_gear_r|right_gear)/.test(name)) {
      nodes.gearRight = obj;
      markSlot(obj, 'landing_gear_r');
    } else if (/(gear_door|wheel_door|bay_door)/.test(name)) {
      nodes.gearDoors.push(obj);
    } else if (/^wheel/.test(name) || /_wheel/.test(name)) {
      nodes.wheels.push(obj);
    }

    // 4. Control surfaces
    if (!nodes.aileronLeft && /(aileron_l|aileron_left|l_aileron|left_aileron)/.test(name)) {
      nodes.aileronLeft = obj;
      markSlot(obj, 'aileron_l');
    } else if (!nodes.aileronRight && /(aileron_r|aileron_right|r_aileron|right_aileron)/.test(name)) {
      nodes.aileronRight = obj;
      markSlot(obj, 'aileron_r');
    } else if (!nodes.flapLeft && !/le_flap/.test(name) && /(flap_l|flap_left|l_flap|left_flap)/.test(name)) {
      nodes.flapLeft = obj;
      markSlot(obj, 'flap_l');
    } else if (!nodes.flapRight && !/le_flap/.test(name) && /(flap_r|flap_right|r_flap|right_flap)/.test(name)) {
      nodes.flapRight = obj;
      markSlot(obj, 'flap_r');
    } else if (!nodes.slatLeft && /(slat_l|slat_left|le_flap_l|leading_edge_flap_l)/.test(name)) {
      nodes.slatLeft = obj;
    } else if (!nodes.slatRight && /(slat_r|slat_right|le_flap_r|leading_edge_flap_r)/.test(name)) {
      nodes.slatRight = obj;
    } else if (!nodes.elevatorLeft && /(elevator_l|elevator_left|stabilator_l|stabilator_left|tailplane_l|tailplane_left|hstab_l)/.test(name)) {
      nodes.elevatorLeft = obj;
      markSlot(obj, 'stabilator_l');
    } else if (!nodes.elevatorRight && /(elevator_r|elevator_right|stabilator_r|stabilator_right|tailplane_r|tailplane_right|hstab_r)/.test(name)) {
      nodes.elevatorRight = obj;
      markSlot(obj, 'stabilator_r');
    } else if (/(rudder|fin_rudder|vtail_rudder)/.test(name)) {
      nodes.rudders.push(obj);
      markSlot(obj, 'rudder');
    } else if (/canard/.test(name)) {
      nodes.canards.push(obj);
    } else if (/(airbrake|speedbrake|dive_brake)/.test(name)) {
      nodes.airbrakes.push(obj);
    }

    // 5. Cockpit & propulsion
    if (!nodes.ejectionSeat && /(ejection_seat|eject_seat|aces_ii|aces2|pilot_seat)/.test(name)) {
      nodes.ejectionSeat = obj;
      markSlot(obj, 'ejection_seat');
      nodes.cockpitInteriorMeshes.push(obj);
    } else if (/(cockpit_interior|cockpit_tub|hud_glass)/.test(name)) {
      nodes.cockpitInteriorMeshes.push(obj);
    }

    if (/(canopy_glass|cockpit_glass|windshield|bubble_canopy)/.test(name)) {
      markSlot(obj, 'canopy_glass');
    }

    if (/(nozzle_petal|f110_petal|exhaust_petal|iris_petal|turkey_feather)/.test(name)) {
      nodes.nozzlePetals.push(obj);
      markSlot(obj, 'nozzle_petals');
    } else if (/^(nozzle|tvc_nozzle|vector_nozzle)/.test(name)) {
      nodes.nozzles.push(obj);
    }

    if (!nodes.intakeFan && /(intake_fan|compressor_fan|fan_blade|engine_fan|turbine_fan)/.test(name)) {
      nodes.intakeFan = obj;
      markSlot(obj, 'intake_fan');
    }

    if (/(exhaust_socket|exhaust_l|exhaust_r|exhaust_center|afterburner_mount|engine_exit)/.test(name)) {
      nodes.exhaustSockets.push(obj);
    }
  });

  nodes.hasAuthoredGear = Boolean(
    nodes.gearRoot || nodes.gearNose || nodes.gearLeft || nodes.gearRight
  );
  nodes.matchedFractureSlots = Array.from(matched);
  const detachableMatches = [
    nodes.fuselageRear,
    nodes.wingLeft,
    nodes.wingRight,
    nodes.elevatorLeft,
    nodes.elevatorRight,
  ].filter(Boolean).length;
  nodes.isMergedMesh = nodes.meshCount <= 1 || detachableMatches === 0;
  nodes.breakupFallbackMode = nodes.isMergedMesh ? 'whole-or-sliced' : 'per-part';
  return nodes;
}

/**
 * Detects whether a Tripo3D/external GLB export is rotated 90° horizontally (fuselage along X instead of Z).
 * Honors explicit axis overrides when provided.
 */
export function detectGlbForwardAxis(
  root: THREE.Object3D,
  fallbackAxis: AircraftForwardAxis = '-Z'
): AircraftForwardAxis {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return fallbackAxis;
  const size = new THREE.Vector3();
  box.getSize(size);
  // Typical jet fighter length/wingspan ratio is ~1.35..1.9; if X dominates Z strongly, model is sideways.
  if (size.x > size.z * 1.25 && size.x > size.y * 1.5) {
    return fallbackAxis === '-X' ? '-X' : '+X';
  }
  return fallbackAxis;
}

/**
 * Normalizes an arbitrary GLTF root's forward axis, uniform scale, and origin datum
 * so nose points strictly toward -Z and bottom aligns with the physics gear footprint.
 */
export function normalizeGlbTransform(
  root: THREE.Object3D,
  spec: ExternalAircraftModelSpec,
  wheelBottomOffsetM: number,
  bellyBottomOffsetM: number,
  hasAuthoredGear: boolean,
  autoDetectAxis: boolean = false
): {
  scaleFactor: number;
  normalizedSize: THREE.Vector3;
  wrapper: THREE.Group;
  modelPivot: THREE.Group;
  effectiveForwardAxis: AircraftForwardAxis;
} {
  const effectiveForwardAxis = autoDetectAxis
    ? detectGlbForwardAxis(root, spec.forwardAxis)
    : spec.forwardAxis;

  const wrapper = new THREE.Group();
  wrapper.name = `external_glb_${spec.aircraftId}`;

  const axisGroup = new THREE.Group();
  axisGroup.rotation.y = getForwardAxisCorrectionRad(effectiveForwardAxis);
  axisGroup.add(root);
  axisGroup.updateMatrixWorld(true);

  const rawBox = new THREE.Box3().setFromObject(axisGroup);
  const rawSize = new THREE.Vector3();
  const rawCenter = new THREE.Vector3();
  rawBox.getSize(rawSize);
  rawBox.getCenter(rawCenter);

  const refLength = Math.max(rawSize.z, rawSize.x, rawSize.y, 0.001);
  const scaleFactor = spec.targetLengthMeters / refLength;

  // Center X and Z around fuselage datum; align bottom to either extended wheels or belly datum.
  const targetBottomY = hasAuthoredGear ? -wheelBottomOffsetM : -bellyBottomOffsetM;
  const minY = Number.isFinite(rawBox.min.y) ? rawBox.min.y : 0;

  axisGroup.position.set(-rawCenter.x, -minY, -rawCenter.z);
  const modelPivot = new THREE.Group();
  modelPivot.name = 'glb_normalized_pivot';
  modelPivot.scale.setScalar(scaleFactor);
  modelPivot.position.y = targetBottomY;
  modelPivot.add(axisGroup);
  wrapper.add(modelPivot);
  wrapper.updateMatrixWorld(true);

  const normalizedSize = rawSize.clone().multiplyScalar(scaleFactor);
  return { scaleFactor, normalizedSize, wrapper, modelPivot, effectiveForwardAxis };
}

/**
 * Applies active quality-tier settings (shadows, anisotropy, heat haze, Mach diamonds, clearcoat,
 * envMap intensity, and dynamic update stride) onto an AircraftMeshBundle without rebuilding meshes.
 */
export function applyAircraftBundleQuality(
  bundle: AircraftMeshBundle | null | undefined,
  effectiveLevel: EffectiveQualityLevel,
  gpuMaxAnisotropy: number = 16
): AircraftQualityTierConfig {
  const cfg = getAircraftQualityConfig(effectiveLevel);
  applyAircraftTextureQualityTier(effectiveLevel, gpuMaxAnisotropy);
  if (!bundle) return cfg;

  const isGlb = bundle.modelSource === 'external-glb';
  const glbTris =
    typeof bundle.group.userData.triangleCount === 'number'
      ? bundle.group.userData.triangleCount
      : isGlb
        ? computeGlbTriangleCount(bundle.group)
        : 0;
  const glbBudget = isGlb
    ? computeGlbPerformanceBudget(effectiveLevel, isMobileLikeDevice(), glbTris)
    : null;
  if (glbBudget) {
    bundle.group.userData.glbPerformanceBudget = glbBudget;
  }

  const effectiveCastShadow = glbBudget ? glbBudget.castShadow : cfg.castShadow;
  const effectiveReceiveShadow = glbBudget ? glbBudget.receiveShadow : cfg.receiveShadow;
  const effectiveAniso = glbBudget
    ? Math.min(glbBudget.maxAnisotropy, gpuMaxAnisotropy)
    : Math.min(cfg.maxAnisotropy, gpuMaxAnisotropy);

  bundle.group.userData.setExhaustDiamondCap?.(cfg.exhaustDiamondCap);
  bundle.group.userData.setExhaustBounceLightEnabled?.(effectiveLevel !== 'LOW');
  bundle.group.userData.aircraftQualityLevel = effectiveLevel;
  bundle.group.userData.dynamicPartUpdateStride = cfg.dynamicPartUpdateStride;

  for (let i = 0; i < bundle.heatHazeMeshes.length; i++) {
    if (!cfg.heatHazeEnabled) {
      bundle.heatHazeMeshes[i].visible = false;
    }
  }

  bundle.group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    if (obj.renderOrder >= 5 || obj.name === 'exhaust_heat_haze') return;
    if (obj.userData.noShadow || obj.name.startsWith('aircraft_landing_light_cone')) {
      obj.castShadow = false;
      obj.receiveShadow = false;
    } else if (obj.userData.disableSelfShadow) {
      obj.castShadow = effectiveCastShadow;
      obj.receiveShadow = false;
    } else {
      obj.castShadow = effectiveCastShadow;
      obj.receiveShadow = effectiveReceiveShadow;
    }

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial)) {
        continue;
      }
      if (isGlb && glbBudget) {
        for (const tex of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.emissiveMap, mat.aoMap]) {
          if (!tex || isSharedAircraftTexture(tex)) continue;
          if (tex.anisotropy > effectiveAniso) {
            tex.anisotropy = Math.max(1, effectiveAniso);
            tex.needsUpdate = true;
          }
        }
      }
      const baseEnv =
        typeof mat.userData.baseEnvMapIntensity === 'number'
          ? mat.userData.baseEnvMapIntensity
          : mat.envMapIntensity || 1.0;
      mat.envMapIntensity = baseEnv * cfg.envMapIntensityScale;
      if (mat instanceof THREE.MeshPhysicalMaterial) {
        if (mat.userData.aircraftPbrLayer === 'coating') {
          mat.clearcoat = cfg.clearcoatEnabled ? 0.58 : 0.0;
        }
      }
    }
  });

  return cfg;
}

/**
 * Loads an external GLTF/GLB aircraft model, normalizes axis/scale/origin, binds standard
 * mechanical/exhaust/canopy nodes, applies smooth normals & shared PBR material layering,
 * and returns a full AircraftMeshBundle ready for flight.
 */
export async function loadExternalGlbAircraft(
  url: string,
  aircraftId: string = 'f16',
  options?: AircraftModelLoaderOptions & {
    targetLengthMeters?: number;
    dualExhaust?: boolean;
    forwardAxis?: AircraftForwardAxis;
    autoDetectForwardAxis?: boolean;
    qualityLevel?: EffectiveQualityLevel;
    isMobile?: boolean;
    gpuMaxAnisotropy?: number;
  }
): Promise<AircraftMeshBundle> {
  const baseSpec = getAircraftGlbModelSpec(aircraftId);
  const spec: ExternalAircraftModelSpec = {
    ...baseSpec,
    targetLengthMeters: options?.targetLengthMeters ?? baseSpec.targetLengthMeters,
    dualExhaust: options?.dualExhaust ?? baseSpec.dualExhaust,
    forwardAxis: options?.forwardAxis ?? baseSpec.forwardAxis,
  };
  const resolvedUrl = resolveAircraftModelUrl(url, options?.baseUrl);

  let gltf: GLTF;
  if (options?.loadGltf) {
    gltf = await options.loadGltf(resolvedUrl);
  } else {
    const loader = new GLTFLoader();
    await configureOptionalDecoders(loader, options);
    gltf = await loader.loadAsync(resolvedUrl);
  }

  const root = gltf.scene;
  const rig = bindAircraftRigNodes(root);
  const triangleCount = computeGlbTriangleCount(root);
  const effectiveLevel: EffectiveQualityLevel = options?.qualityLevel ?? 'HIGH';
  const isMobile = options?.isMobile ?? isMobileLikeDevice();
  const glbBudget = computeGlbPerformanceBudget(effectiveLevel, isMobile, triangleCount);
  const cappedAniso = Math.min(glbBudget.maxAnisotropy, options?.gpuMaxAnisotropy ?? 16);
  const gearFootprint = getAircraftProfile(aircraftId).gearGeometry;

  const { wrapper, effectiveForwardAxis } = normalizeGlbTransform(
    root,
    spec,
    gearFootprint.wheelBottomOffsetM,
    gearFootprint.bellyBottomOffsetM,
    rig.hasAuthoredGear,
    Boolean(options?.autoDetectForwardAxis)
  );

  // Smooth normals, downscale 4K maps safely on mobile/LOW/MED, & apply unified PBR material layering
  const pbrResult = applyUnifiedAircraftPbrPass(root, {
    archetype: spec.surfaceArchetype,
    isExternalGlb: true,
    castShadow: glbBudget.castShadow,
    receiveShadow: glbBudget.receiveShadow,
    maxTextureSize: glbBudget.maxTextureSize,
    maxAnisotropy: cappedAniso,
  });
  rig.canopyGlassMeshes = pbrResult.canopyGlassMeshes;
  rig.nozzleHeatMaterials = pbrResult.nozzleHeatMaterials;

  // Bind exhaust/afterburner mount points to GLB authored sockets (or exact fallback offsets)
  wrapper.updateMatrixWorld(true);
  const exhaustSpecs: ExhaustNozzleSpec[] = [];
  if (rig.exhaustSockets.length > 0) {
    const socketPos = new THREE.Vector3();
    for (const socket of rig.exhaustSockets) {
      socket.getWorldPosition(socketPos);
      wrapper.worldToLocal(socketPos);
      exhaustSpecs.push({
        position: socketPos.clone(),
        radius: spec.exhaustRadiusM,
        length: spec.exhaustLengthM,
      });
    }
  } else {
    const offsets = spec.dualExhaust
      ? spec.fallbackNozzleOffsets
      : [spec.fallbackNozzleOffsets[0] ?? { x: 0, y: 0, z: spec.targetLengthMeters * 0.48 }];
    for (const off of offsets) {
      exhaustSpecs.push({
        position: new THREE.Vector3(off.x, off.y, off.z),
        radius: spec.exhaustRadiusM,
        length: spec.exhaustLengthM,
      });
    }
  }

  const exhaust = createRealisticExhaustSystem(
    wrapper,
    exhaustSpecs,
    spec.exhaustColorHex,
    spec.diamondColorHex
  );

  const muzzleFlash = new THREE.PointLight('#ffaa22', 0, 28);
  muzzleFlash.position.set(0, 0.2, -spec.targetLengthMeters * 0.48);
  wrapper.add(muzzleFlash);

  // Use authored landing gear nodes if present; otherwise attach precision-matched built-in gear
  let gearGroup: THREE.Group;
  let updateGear: AircraftMeshBundle['updateGear'];
  if (rig.hasAuthoredGear) {
    gearGroup = (rig.gearRoot instanceof THREE.Group ? rig.gearRoot : wrapper);
    const gearLegs = [rig.gearNose, rig.gearLeft, rig.gearRight].filter(
      (n): n is THREE.Object3D => Boolean(n)
    );
    const initGearRotX = gearLegs.map((n) => n.rotation.x);
    const initDoorRotZ = rig.gearDoors.map((n) => n.rotation.z);
    const initNoseRotY = rig.gearNose ? rig.gearNose.rotation.y : 0;

    updateGear = (progress, wheelSpinDeltaRad, _groundCompression = 0, steerAngleRad = 0) => {
      const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
      const retractRad = (1 - p) * (Math.PI * 0.49);
      for (let i = 0; i < gearLegs.length; i++) {
        gearLegs[i].rotation.x = initGearRotX[i] + retractRad;
        gearLegs[i].visible = p > 0.04;
      }
      for (let i = 0; i < rig.gearDoors.length; i++) {
        const sign = i % 2 === 0 ? 1 : -1;
        rig.gearDoors[i].rotation.z = initDoorRotZ[i] + sign * Math.sin(p * Math.PI) * 1.15;
      }
      if (rig.gearNose) {
        rig.gearNose.rotation.y = initNoseRotY + steerAngleRad;
      }
      if (Math.abs(wheelSpinDeltaRad) > 1e-5) {
        for (let i = 0; i < rig.wheels.length; i++) {
          rig.wheels[i].rotation.x += wheelSpinDeltaRad;
        }
      }
    };
  } else {
    const builtInGear = createAnimatedLandingGear(
      -gearFootprint.wheelBottomOffsetM,
      gearFootprint.noseZ,
      gearFootprint.mainZ,
      gearFootprint.trackX,
      gearFootprint.hipY,
      { mainHipXRatio: gearFootprint.mainHipXRatio }
    );
    wrapper.add(builtInGear.gearGroup);
    gearGroup = builtInGear.gearGroup;
    updateGear = builtInGear.update;
  }

  // Record base rotations for rigged control surfaces & nozzles
  const baseRot = new Map<THREE.Object3D, THREE.Euler>();
  const record = (obj: THREE.Object3D | null) => {
    if (obj && !baseRot.has(obj)) baseRot.set(obj, obj.rotation.clone());
  };
  record(rig.aileronLeft);
  record(rig.aileronRight);
  record(rig.flapLeft);
  record(rig.flapRight);
  record(rig.slatLeft);
  record(rig.slatRight);
  record(rig.elevatorLeft);
  record(rig.elevatorRight);
  rig.rudders.forEach(record);
  rig.canards.forEach(record);
  rig.airbrakes.forEach(record);
  rig.nozzles.forEach(record);

  const updateSurfaces: AircraftMeshBundle['updateSurfaces'] = (
    pitch,
    roll,
    yaw,
    flapsLevel,
    airbrake,
    _timeSec,
    aoaDeg = 0,
    _bayOpen,
    _firingCannon,
    mach = 0.65,
    _cobraActive,
    _dt,
    _reverseThrust,
    _isOnGround,
    airDensityRatio = 1.0
  ) => {
    const blowback = computeControlSurfaceBlowbackScale(mach, airDensityRatio);
    const aileronDef = THREE.MathUtils.clamp(roll, -1, 1) * 0.32 * blowback;
    const flapDef = Math.max(0, Math.min(3, flapsLevel)) * 0.14;
    const slatDef = computeLeadingEdgeFlapAngle(aoaDeg, flapsLevel);
    const elevDef = computeStabilatorPitchAngle(pitch) * blowback;
    const rudderDef = -THREE.MathUtils.clamp(yaw, -1, 1) * 0.36 * blowback;

    if (rig.aileronLeft) {
      rig.aileronLeft.rotation.x = (baseRot.get(rig.aileronLeft)?.x ?? 0) + aileronDef;
    }
    if (rig.aileronRight) {
      rig.aileronRight.rotation.x = (baseRot.get(rig.aileronRight)?.x ?? 0) - aileronDef;
    }
    if (rig.flapLeft) {
      rig.flapLeft.rotation.x = (baseRot.get(rig.flapLeft)?.x ?? 0) + flapDef;
    }
    if (rig.flapRight) {
      rig.flapRight.rotation.x = (baseRot.get(rig.flapRight)?.x ?? 0) + flapDef;
    }
    if (rig.slatLeft) {
      rig.slatLeft.rotation.x = (baseRot.get(rig.slatLeft)?.x ?? 0) + slatDef;
    }
    if (rig.slatRight) {
      rig.slatRight.rotation.x = (baseRot.get(rig.slatRight)?.x ?? 0) + slatDef;
    }
    if (rig.elevatorLeft) {
      rig.elevatorLeft.rotation.x = (baseRot.get(rig.elevatorLeft)?.x ?? 0) + elevDef;
    }
    if (rig.elevatorRight) {
      rig.elevatorRight.rotation.x = (baseRot.get(rig.elevatorRight)?.x ?? 0) + elevDef;
    }
    for (const r of rig.rudders) {
      r.rotation.y = (baseRot.get(r)?.y ?? 0) + rudderDef;
    }
    for (const c of rig.canards) {
      c.rotation.x = (baseRot.get(c)?.x ?? 0) - elevDef * 0.72;
    }
    const brakeDef = airbrake ? 0.58 : 0;
    for (const b of rig.airbrakes) {
      b.rotation.x = (baseRot.get(b)?.x ?? 0) + brakeDef;
    }
    for (const n of rig.nozzles) {
      n.rotation.x = (baseRot.get(n)?.x ?? 0) - THREE.MathUtils.clamp(pitch, -1, 1) * 0.16;
      n.rotation.y = (baseRot.get(n)?.y ?? 0) + THREE.MathUtils.clamp(yaw, -1, 1) * 0.12;
    }
  };

  const initNozzleScale = rig.nozzlePetals.map((n) => n.scale.clone());
  let intakeFanAngle = 0;
  let lastFanTimeSec = 0;

  const updateExhaust: AircraftMeshBundle['updateExhaust'] = (
    throttle,
    mach,
    timeSec,
    airDensityRatio,
    altitudeMeters,
    groundClearance
  ) => {
    exhaust.update(throttle, mach, timeSec, airDensityRatio, altitudeMeters, groundClearance);
    if (rig.nozzleHeatMaterials.length > 0) {
      const thermal = computeNozzleThermalEmissive(throttle, Boolean(spec.isHypersonic));
      for (let i = 0; i < rig.nozzleHeatMaterials.length; i++) {
        rig.nozzleHeatMaterials[i].emissive.set(thermal.colorHex);
        rig.nozzleHeatMaterials[i].emissiveIntensity = thermal.intensity;
      }
    }
    if (rig.nozzlePetals.length > 0) {
      const abOpen = Math.max(0, Math.min(1, (throttle - 0.5) / 0.5));
      const radial = 0.88 + abOpen * 0.24;
      for (let i = 0; i < rig.nozzlePetals.length; i++) {
        const s = initNozzleScale[i];
        rig.nozzlePetals[i].scale.set(s.x * radial, s.y * radial, s.z);
      }
    }
    if (rig.intakeFan) {
      const dtFan = Math.max(0, Math.min(0.1, timeSec - lastFanTimeSec));
      lastFanTimeSec = timeSec;
      intakeFanAngle = (intakeFanAngle + (10 + throttle * 55) * dtFan) % (Math.PI * 2);
      rig.intakeFan.rotation.z = intakeFanAngle;
    }
  };

  wrapper.userData.triangleCount = triangleCount;
  wrapper.userData.glbPerformanceBudget = glbBudget;
  wrapper.userData.isMergedMesh = rig.isMergedMesh;
  wrapper.userData.breakupFallbackMode = rig.breakupFallbackMode;
  wrapper.userData.effectiveForwardAxis = effectiveForwardAxis;
  wrapper.userData.matchedFractureSlots = rig.matchedFractureSlots;
  wrapper.userData.downscaledTextures = pbrResult.downscaledTextures;
  wrapper.userData.boundRigNodeCount = {
    exhaustSockets: rig.exhaustSockets.length,
    nozzles: rig.nozzles.length,
    nozzlePetals: rig.nozzlePetals.length,
    wheels: rig.wheels.length,
    hasAuthoredGear: rig.hasAuthoredGear,
    layeredPbrMeshes: pbrResult.layeredCount,
    matchedFractureSlots: rig.matchedFractureSlots.length,
    isMergedMesh: rig.isMergedMesh,
    breakupFallbackMode: rig.breakupFallbackMode,
  };

  return {
    group: wrapper,
    afterburnerFlames: exhaust.flames,
    heatHazeMeshes: exhaust.heatHazeMeshes,
    muzzleFlash,
    gearGroup,
    updateGear,
    updateExhaust,
    updateSurfaces,
    setCockpitMode: (inCockpit: boolean) => {
      for (const m of rig.canopyGlassMeshes) {
        m.visible = !inCockpit;
      }
      for (const m of rig.cockpitInteriorMeshes) {
        m.visible = inCockpit;
      }
    },
    modelSource: 'external-glb',
    modelUrl: resolvedUrl,
  };
}

/**
 * Attempts to load the aircraft's configured external .glb model and safely falls back
 * to the supplied built-in bundle builder on missing files or decode errors (logging strictly once).
 */
export async function loadAircraftModelWithFallback(
  aircraftId: string,
  buildFallback: () => AircraftMeshBundle,
  options?: AircraftModelLoaderOptions & {
    explicitModelUrl?: string;
    autoDetectForwardAxis?: boolean;
    qualityLevel?: EffectiveQualityLevel;
    isMobile?: boolean;
    gpuMaxAnisotropy?: number;
  }
): Promise<{ bundle: AircraftMeshBundle; usedFallback: boolean; resolvedUrl?: string }> {
  const spec = getAircraftGlbModelSpec(aircraftId);
  const targetUrl = options?.explicitModelUrl?.trim() || spec.modelUrl;
  if (!targetUrl) {
    return { bundle: buildFallback(), usedFallback: true };
  }

  const resolvedUrl = resolveAircraftModelUrl(targetUrl, options?.baseUrl);
  try {
    const bundle = await loadExternalGlbAircraft(resolvedUrl, aircraftId, options);
    return { bundle, usedFallback: false, resolvedUrl };
  } catch (err) {
    emitSingleWarning(resolvedUrl, err, options?.warnOnce);
    return { bundle: buildFallback(), usedFallback: true, resolvedUrl };
  }
}
