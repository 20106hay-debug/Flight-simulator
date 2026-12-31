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
  if (!base || base === './') {
    if (typeof document !== 'undefined' && document.baseURI) {
      base = document.baseURI;
    } else {
      return trimmed.startsWith('./')
        ? trimmed
        : trimmed.startsWith('/')
          ? `.${trimmed}`
          : `./${trimmed}`;
    }
  }

  // Absolute base URL (http(s)://... or file://...)
  if (/^(https?:\/\/|file:\/\/)/i.test(base)) {
    const rel = trimmed.replace(/^\/+/, '');
    try {
      return new URL(rel, base.endsWith('/') ? base : `${base}/`).toString();
    } catch {
      return rel;
    }
  }

  // Relative subpath base (e.g. '/my-flight-sim/')
  const normBase = base.endsWith('/') ? base : `${base}/`;
  const rel = trimmed.replace(/^\.?\//, '');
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
        maxTextureSize: 1024,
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
  }
): {
  canopyGlassMeshes: THREE.Mesh[];
  nozzleHeatMaterials: THREE.MeshStandardMaterial[];
  layeredCount: number;
} {
  const canopyGlassMeshes: THREE.Mesh[] = [];
  const nozzleHeatMaterials: THREE.MeshStandardMaterial[] = [];
  const sharedMaps = getAircraftSurfacePbrMaps(options.archetype);
  const nozzleMaps = getAircraftSurfacePbrMaps('titanium-nozzle');
  let layeredCount = 0;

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
        // Apply crisp anisotropic filtering across every external GLB texture map
        if (options.isExternalGlb) {
          const aniso = Math.max(4, Math.min(16, (THREE.Texture as unknown as { DEFAULT_ANISOTROPY?: number }).DEFAULT_ANISOTROPY ?? 8));
          for (const tex of [mat.map, mat.normalMap, mat.roughnessMap, mat.metalnessMap, mat.emissiveMap]) {
            if (tex && tex.anisotropy < aniso) {
              tex.anisotropy = aniso;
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

  return { canopyGlassMeshes, nozzleHeatMaterials, layeredCount };
}

/**
 * Binds GLTF nodes by standard naming conventions for gear, control surfaces, TVC nozzles,
 * afterburner mount sockets, and cockpit occlusion meshes.
 */
export function bindAircraftRigNodes(root: THREE.Object3D): BoundAircraftRigNodes {
  const nodes: BoundAircraftRigNodes = {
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
  };

  root.traverse((obj) => {
    const name = obj.name.toLowerCase();
    if (!name) return;

    if (!nodes.gearRoot && /^(gear_root|landing_gear|gear_group)$/.test(name)) {
      nodes.gearRoot = obj;
    } else if (!nodes.gearNose && /(gear_nose|nose_gear|front_gear)/.test(name)) {
      nodes.gearNose = obj;
    } else if (!nodes.gearLeft && /(gear_l|gear_left|main_gear_l|left_gear)/.test(name)) {
      nodes.gearLeft = obj;
    } else if (!nodes.gearRight && /(gear_r|gear_right|main_gear_r|right_gear)/.test(name)) {
      nodes.gearRight = obj;
    } else if (/(gear_door|wheel_door|bay_door)/.test(name)) {
      nodes.gearDoors.push(obj);
    } else if (/^wheel/.test(name) || /_wheel/.test(name)) {
      nodes.wheels.push(obj);
    }

    if (!nodes.aileronLeft && /(aileron_l|aileron_left|l_aileron)/.test(name)) {
      nodes.aileronLeft = obj;
    } else if (!nodes.aileronRight && /(aileron_r|aileron_right|r_aileron)/.test(name)) {
      nodes.aileronRight = obj;
    } else if (!nodes.flapLeft && /(flap_l|flap_left|l_flap)/.test(name)) {
      nodes.flapLeft = obj;
    } else if (!nodes.flapRight && /(flap_r|flap_right|r_flap)/.test(name)) {
      nodes.flapRight = obj;
    } else if (!nodes.slatLeft && /(slat_l|slat_left|le_flap_l)/.test(name)) {
      nodes.slatLeft = obj;
    } else if (!nodes.slatRight && /(slat_r|slat_right|le_flap_r)/.test(name)) {
      nodes.slatRight = obj;
    } else if (!nodes.elevatorLeft && /(elevator_l|stabilator_l|tailplane_l)/.test(name)) {
      nodes.elevatorLeft = obj;
    } else if (!nodes.elevatorRight && /(elevator_r|stabilator_r|tailplane_r)/.test(name)) {
      nodes.elevatorRight = obj;
    } else if (/(rudder|fin_rudder)/.test(name)) {
      nodes.rudders.push(obj);
    } else if (/canard/.test(name)) {
      nodes.canards.push(obj);
    } else if (/(airbrake|speedbrake|dive_brake)/.test(name)) {
      nodes.airbrakes.push(obj);
    } else if (/^(nozzle|tvc_nozzle|vector_nozzle)/.test(name)) {
      nodes.nozzles.push(obj);
    } else if (/(exhaust_socket|exhaust_l|exhaust_r|exhaust_center|afterburner_mount|engine_exit)/.test(name)) {
      nodes.exhaustSockets.push(obj);
    } else if (/(cockpit_interior|cockpit_tub|hud_glass|eject_seat)/.test(name)) {
      nodes.cockpitInteriorMeshes.push(obj);
    }
  });

  nodes.hasAuthoredGear = Boolean(
    nodes.gearRoot || nodes.gearNose || nodes.gearLeft || nodes.gearRight
  );
  return nodes;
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
  hasAuthoredGear: boolean
): { scaleFactor: number; normalizedSize: THREE.Vector3; wrapper: THREE.Group; modelPivot: THREE.Group } {
  const wrapper = new THREE.Group();
  wrapper.name = `external_glb_${spec.aircraftId}`;

  const axisGroup = new THREE.Group();
  axisGroup.rotation.y = getForwardAxisCorrectionRad(spec.forwardAxis);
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
  return { scaleFactor, normalizedSize, wrapper, modelPivot };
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
      obj.castShadow = cfg.castShadow;
      obj.receiveShadow = false;
    } else {
      obj.castShadow = cfg.castShadow;
      obj.receiveShadow = cfg.receiveShadow;
    }

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!(mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial)) {
        continue;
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
  const gearFootprint = getAircraftProfile(aircraftId).gearGeometry;

  const { wrapper } = normalizeGlbTransform(
    root,
    spec,
    gearFootprint.wheelBottomOffsetM,
    gearFootprint.bellyBottomOffsetM,
    rig.hasAuthoredGear
  );

  // Smooth normals & apply unified shared PBR material layering
  const pbrResult = applyUnifiedAircraftPbrPass(root, {
    archetype: spec.surfaceArchetype,
    isExternalGlb: true,
    castShadow: true,
    receiveShadow: true,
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
  };

  wrapper.userData.boundRigNodeCount = {
    exhaustSockets: rig.exhaustSockets.length,
    nozzles: rig.nozzles.length,
    wheels: rig.wheels.length,
    hasAuthoredGear: rig.hasAuthoredGear,
    layeredPbrMeshes: pbrResult.layeredCount,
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
  options?: AircraftModelLoaderOptions & { explicitModelUrl?: string }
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
