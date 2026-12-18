import * as THREE from 'three';
import { EARTH_RADIUS } from '../physics/flightModel';
import { AirportInfo, DynamicBuildingSpec } from '../types/geofs';
import { getCuratedOpen3dHkBuildings } from '../data/open3dHkBuildings';
import { buildGlobalAirportCityBuildings } from '../data/globalCityBuildings';
import {
  OpenBuildingSourceId,
  OpenMapSourceId,
  getMapSourceUrl,
  getTileFallbackChain,
  isBuiltInSatelliteSourceId,
} from '../data/openSourceMapCatalog';
import {
  SatelliteAbBenchmarkSnapshot,
  SatelliteAbBenchmarkTracker,
  SatelliteAbMode,
  loadSatelliteAbMode,
  resolveSatelliteTileRoute,
  saveSatelliteAbMode,
} from '../utils/satelliteAbBenchmark';
import { isClearedOfAirportCorridors } from '../utils/continuousSceneryStreamer';
import { QualityPresetConfig } from '../utils/performanceSystems';
import { GlobalTerrariumDemManager } from '../utils/terrariumDemProvider';
import { buildSurfaceHeadingQuaternion, latLonToVector3 } from './runwayModel';
import {
  SlippyTileBounds,
  hash2D,
  latLonToTileXY,
  sampleProceduralTerrainBiome,
  sampleProceduralTerrainElevation,
  tileXYToBounds,
} from './terrainElevation';
import {
  CLOUD_SHADOW_GLSL_FUNCTIONS,
  CLOUD_SHADOW_GLSL_UNIFORMS,
  accumulateMesoscaleCloudWindUv,
  computeCloudShadowStrength,
  createCloudDetailNoiseTexture,
} from './cloudShadowShader';
import {
  AtmosphereLightingState,
  computeAtmosphereLightingState,
} from './earthAtmosphere';
import { OCEAN_WATER_GLSL_HELPERS } from './oceanWater';

export type { SlippyTileBounds };
export { latLonToTileXY, tileXYToBounds, sampleProceduralTerrainElevation };

export interface MapPerformanceDiagnostics {
  activeMapSource: OpenMapSourceId;
  activeBuildingSource: OpenBuildingSourceId;
  activeMeshCount: number;
  innerMeshCount: number;
  outerMeshCount: number;
  cachedTiles: number;
  maxCacheSize: number;
  cachedDemTiles: number;
  pendingTileLoads: number;
  maxPendingTiles: number;
  queuedTileLoads: number;
  rebuildQueueLength: number;
  rebuildsLastSec: number;
  updateDurationMs: number;
  updateTimeRatioPct: number;
  throttledFramesCount: number;
  evictedOutOfRangeCount: number;
  tileLoadErrors: number;
  lastFallbackSource: OpenMapSourceId | null;
  recentLogs: string[];
  satelliteAb?: SatelliteAbBenchmarkSnapshot;
}

interface CachedTileEntry {
  key: string;
  texture: THREE.Texture;
  lastUsed: number;
}

interface TerrainTileSlot {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshStandardMaterial>;
  tileOrigin: THREE.Vector3;
  currentKey: string;
  zoom: number;
  segs: number;
  targetSegs: number;
  targetSatLoaded: number;
}

interface QueuedSlotTask {
  slot: TerrainTileSlot;
  z: number;
  x: number;
  y: number;
  isInner: boolean;
  priority: number;
  forceRebuild?: boolean;
}

interface QueuedTileTextureRequest {
  slot: TerrainTileSlot | null;
  z: number;
  x: number;
  y: number;
  slotKey: string;
  cacheKey: string;
  epoch: number;
  priority: number;
  onReady?: (tex: THREE.Texture, key: string) => void;
}

export interface GeoTerrainUpdateEnv {
  dt?: number;
  elapsedSec?: number;
  sunDir?: THREE.Vector3;
  timeOfDay?: 'noon' | 'sunset' | 'night';
  headingDeg?: number;
  speedMs?: number;
  windEastMs?: number;
  windNorthMs?: number;
  cloudDensity?: number;
  overcastDim?: number;
  wetness?: number;
  snowCover?: number;
  stormDarkness?: number;
  precipFogFactor?: number;
  lightningFlash?: number;
  cloudWindUv?: { u: number; v: number };
  cloudDetailWindUv?: { u: number; v: number };
  lightingState?: AtmosphereLightingState;
  sunElevationCos?: number;
}

/**
 * Heading-weighted tile streaming priority:
 * Prioritizes center tile first (0), then forward-cone Slippy tiles along aircraft heading
 * ahead of lateral/trailing tiles so fast low-pass & supersonic cruise stream horizon ahead cleanly.
 * Note: Slippy Y increases southward, so heading 0° (North) maps to (fx=0, fy=-1).
 */
export function computeTileStreamPriority(
  dx: number,
  dy: number,
  isInner: boolean,
  headingDeg: number = 0,
  speedMs: number = 0
): number {
  const lodBase = isInner ? 0 : 12;
  const manhattan = Math.abs(dx) + Math.abs(dy);
  if (manhattan === 0) return lodBase;

  const hdgRad = headingDeg * THREE.MathUtils.DEG2RAD;
  const fx = Math.sin(hdgRad);
  const fy = -Math.cos(hdgRad);
  const invLen = 1 / Math.hypot(dx, dy);
  const forwardDot = (dx * fx + dy * fy) * invLen; // +1 dead ahead, -1 behind
  const speedWeight = Math.min(1, Math.max(0.25, speedMs / 180));
  const headingBias = -forwardDot * 1.15 * speedWeight;
  return lodBase + manhattan + headingBias;
}

/**
 * Predicts forward horizon Slippy tile coordinates immediately ahead of the active 5x5 inner ring
 * (dx/dy around radius 3 along aircraft heading) so textures warm the LRU cache before tile crossing.
 */
export function computeForwardPrefetchCoords(
  zoom: number,
  centerX: number,
  centerY: number,
  headingDeg: number,
  speedMs: number
): { z: number; x: number; y: number }[] {
  if (!Number.isFinite(speedMs) || speedMs < 42) return [];
  const n = 1 << zoom;
  const hdgRad = headingDeg * THREE.MathUtils.DEG2RAD;
  const fx = Math.sin(hdgRad);
  const fy = -Math.cos(hdgRad);
  const leadX = Math.round(fx * 3);
  const leadY = Math.round(fy * 3);
  const perpX = Math.abs(fx) >= Math.abs(fy) ? 0 : 1;
  const perpY = perpX === 0 ? 1 : 0;

  const candidates = [
    { dx: leadX, dy: leadY },
    { dx: leadX + perpX, dy: leadY + perpY },
    { dx: leadX - perpX, dy: leadY - perpY },
  ];
  const seen = new Set<string>();
  const out: { z: number; x: number; y: number }[] = [];
  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i];
    if (Math.abs(c.dx) <= 2 && Math.abs(c.dy) <= 2) continue;
    const wrappedX = (((centerX + c.dx) % n) + n) % n;
    const clampedY = Math.max(0, Math.min(n - 1, centerY + c.dy));
    const key = `${zoom}/${wrappedX}/${clampedY}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ z: zoom, x: wrappedX, y: clampedY });
    }
  }
  return out;
}

/**
 * Distance-based LOD gate for 3D city massing & landmarks:
 * - Within fullRadius (26km mobile / 36km desktop): all buildings visible.
 * - Within landmarkRadius (52km mobile / 72km desktop): only prominent skyline towers/landmarks visible.
 * - Beyond landmarkRadius: automatically hidden to preserve GPU/mobile frame pacing.
 */
export function computeBuildingLodTier(
  distMeters: number,
  isLandmark: boolean,
  isLowPower: boolean,
  fullRadiusOverride?: number,
  landmarkRadiusOverride?: number
): boolean {
  if (!Number.isFinite(distMeters) || distMeters < 0) return false;
  const fullRadius = fullRadiusOverride ?? (isLowPower ? 26000 : 36000);
  const landmarkRadius = landmarkRadiusOverride ?? (isLowPower ? 52000 : 72000);
  if (distMeters <= fullRadius) return true;
  if (isLandmark && distMeters <= landmarkRadius) return true;
  return false;
}

interface DynamicBuildingRecord {
  spec: DynamicBuildingSpec;
  matrix: THREE.Matrix4;
  color: THREE.Color;
  spireMatrix: THREE.Matrix4 | null;
  worldPos: THREE.Vector3;
  isLandmark: boolean;
}

interface DynamicRegionBucket {
  sectorKey?: string;
  centroid: THREE.Vector3;
  boundingRadiusM: number;
  records: DynamicBuildingRecord[];
}

interface AirportPropBucket {
  worldCenter: THREE.Vector3;
  sceneryMatrices: THREE.Matrix4[];
  sceneryColors: THREE.Color[];
  hangarMatrices: THREE.Matrix4[];
  treeMatrices: THREE.Matrix4[];
  treeColors: THREE.Color[];
}

// ES6 Class: GeoTerrainSystem — Slippy Map Tiles (ArcGIS World Imagery + Open-Source Maps + Offline Fallback),
// Keyless AWS Terrarium DEM Elevation, Multi-LOD Curved Spherical Mesh & InstancedMesh Procedural Scenery
export class GeoTerrainSystem {
  public readonly group = new THREE.Group();
  private readonly airports: AirportInfo[];
  private readonly demManager: GlobalTerrariumDemManager;
  private readonly ownsDemManager: boolean;
  private readonly unsubDemListener: () => void;
  private readonly fallbackTexture: THREE.Texture;
  private readonly textureLoader = new THREE.TextureLoader();
  private readonly tileCache = new Map<string, CachedTileEntry>();
  private readonly pendingKeys = new Set<string>();
  private readonly tileLoadQueue: QueuedTileTextureRequest[] = [];
  private readonly queuedTileKeys = new Set<string>();
  private maxCacheSize: number;
  private readonly maxAnisotropy: number;

  private readonly innerSlots: TerrainTileSlot[] = [];
  private readonly outerSlots: TerrainTileSlot[] = [];
  private readonly rebuildQueue: QueuedSlotTask[] = [];
  private readonly sceneryMesh: THREE.InstancedMesh;
  private readonly hangarsMesh: THREE.InstancedMesh;
  private readonly treesMesh: THREE.InstancedMesh;
  private readonly cloudPuffsMesh: THREE.InstancedMesh;
  private readonly dynamicBuildingsMesh: THREE.InstancedMesh;
  private readonly dynamicSpiresMesh: THREE.InstancedMesh;
  private readonly maxDynamicBuildings = 1024;
  private readonly maxDynamicSpires = 256;
  private readonly isLowPower: boolean;
  private terrainInnerSegs: number;
  private terrainOuterSegs: number;
  private demPrefetchIntervalFrames: number;
  private tilePumpIntervalFrames: number;
  private innerRebuildBudget: number;
  private outerRebuildBudget: number;
  private dynamicMaxPendingTiles: number;
  private buildingFullRadiusM: number;
  private buildingLandmarkRadiusM: number;
  private dynamicBuildingRenderCap: number;
  private sceneryLodRadiusM: number;
  private propLodRadiusM: number;
  private enableTerrainBump: boolean;
  private readonly dynamicBuckets: DynamicRegionBucket[] = [];
  private readonly airportPropBuckets: AirportPropBucket[] = [];
  private lodDirty = true;
  private lodLastOrigin = new THREE.Vector3(NaN, NaN, NaN);
  private activeMapSource: OpenMapSourceId = 'arcgis_imagery';
  private mapFallbackChain: OpenMapSourceId[] = getTileFallbackChain('arcgis_imagery');
  private activeBuildingSourceMode: OpenBuildingSourceId = 'auto_priority';
  private tileLoadErrors = 0;
  private lastFallbackTriggerSource: OpenMapSourceId | null = null;
  private readonly blockedTileSources = new Set<OpenMapSourceId>();
  private readonly probedTileSources = new Set<OpenMapSourceId>();
  private onMapFallbackCallback?: (info: {
    failedSource: OpenMapSourceId;
    fallbackSource: OpenMapSourceId;
  }) => void;
  private readonly abTracker = new SatelliteAbBenchmarkTracker(loadSatelliteAbMode());
  private readonly cloudBaseOffsets: { east: number; north: number; alt: number; sx: number; sy: number; sz: number; rot: number }[] = [];
  private cloudAnchorLat = NaN;
  private cloudAnchorLon = NaN;
  private cloudWindDriftEast = 0;
  private cloudWindDriftNorth = 0;
  private lastCloudDriftMs = 0;
  private readonly terrainBumpTex: THREE.Texture;
  private readonly buildingFacadeTex: THREE.Texture;

  // Shared environment uniforms across terrain tiles, 3D buildings & cumulus puffs
  private readonly uTime = { value: 0 };
  private readonly uSunDir = { value: new THREE.Vector3(0.4, 0.75, 0.35).normalize() };
  private readonly uHazeColor = { value: new THREE.Color('#78b4e8') };
  private readonly uCloudLitColor = { value: new THREE.Color('#ffffff') };
  private readonly uCloudShadeColor = { value: new THREE.Color('#809ec2') };
  private readonly uCloudOpacity = { value: 0.72 };
  private readonly uNightIntensity = { value: 0.0 };
  private readonly uAiTerrainAdjust = { value: new THREE.Vector3(1.0, 1.0, 1.0) };
  private readonly uWetness = { value: 0.0 };
  private readonly uSnowCover = { value: 0.0 };
  private readonly uOvercastFactor = { value: 0.0 };
  private readonly uPrecipFog = { value: 0.0 };
  private readonly uLightningFlash = { value: 0.0 };
  private readonly uCartographicMode = { value: 0.0 };
  private readonly uCloudMap: { value: THREE.Texture };
  private readonly uCloudDetailMap: { value: THREE.Texture };
  private readonly uCloudWindOffset = { value: new THREE.Vector2(0, 0) };
  private readonly uCloudDetailWindOffset = { value: new THREE.Vector2(0, 0) };
  private readonly uCloudCoverage = { value: 0.35 };
  private readonly uCloudShadowStrength = { value: 0.52 };
  private readonly uCloudShadowTint = { value: new THREE.Color('#566b8a') };
  private readonly uLocalShadowMix = { value: 0.88 };
  private readonly uWindVec = { value: new THREE.Vector2(6.0, 3.0) };
  private readonly uSkyReflectColor = { value: new THREE.Color('#64b5f6') };
  private readonly uOceanDetailLevel = { value: 1.0 };
  private readonly uInnerLatBounds = { value: new THREE.Vector2(-90, -90) };
  private readonly uInnerLonSpan = { value: new THREE.Vector2(0, -1) };
  private readonly ownedCloudFallbackTex: THREE.DataTexture | null;
  private readonly ownedCloudDetailTex: THREE.DataTexture | null;
  private localDetailWindUv = { u: 0, v: 0 };
  private readonly _tmpColor = new THREE.Color();
  private readonly _tmpUp = new THREE.Vector3();
  private readonly _tmpAxisY = new THREE.Vector3(0, 1, 0);
  private readonly _slotNormal = new THREE.Vector3();
  private readonly _slotEast = new THREE.Vector3();
  private readonly _slotNorth = new THREE.Vector3();
  private readonly _slotUp = new THREE.Vector3();
  private readonly _cloudDummy = new THREE.Object3D();
  private readonly _cloudUp = new THREE.Vector3();
  private readonly _cloudNorth = new THREE.Vector3();
  private readonly _cloudEast = new THREE.Vector3();
  private readonly _cloudQBase = new THREE.Quaternion();
  private readonly _cloudQYaw = new THREE.Quaternion();
  private readonly _cloudPos = new THREE.Vector3();

  private lastOriginX = 0;
  private lastOriginY = 0;
  private lastOriginZ = 0;
  private frameStamp = 0;
  private lastInnerKey = '';
  private lastOuterKey = '';
  private lastInnerCoord: { x: number; y: number } | null = null;
  private lastOuterCoord: { x: number; y: number } | null = null;
  private fastTeleportBoostFrames = 0;
  private teleportEpoch = 0;
  private hasInitialPopulate = false;
  private disposed = false;

  private lastUpdateDurationMs = 0;
  private smoothedUpdateDurationMs = 0;
  private smoothedFrameDtMs = 16.6;
  private throttledFramesCount = 0;
  private evictedOutOfRangeCount = 0;
  private rebuildsLastSec = 0;
  private rebuildsCounterWindow = 0;
  private rebuildsWindowStartMs = 0;
  private lastScheduledLat = NaN;
  private lastScheduledLon = NaN;
  private lastScheduledTimeMs = 0;
  private totalRebuildCount = 0;
  private readonly recentMapLogs: string[] = [];
  private lastDiagConsoleFrame = -300;

  constructor(
    airports: AirportInfo[],
    maxAnisotropy: number = 4,
    isSoftwareGl: boolean = false,
    cloudTextures?: { cloudsTexture?: THREE.Texture; cloudDetailTexture?: THREE.Texture },
    demManager?: GlobalTerrariumDemManager
  ) {
    this.group.name = 'geo_terrain_system';
    this.airports = airports;
    this.ownsDemManager = !demManager;
    this.demManager = demManager ?? new GlobalTerrariumDemManager();
    this.unsubDemListener = this.demManager.onTileLoaded((tile) => {
      this.handleDemTileLoaded(tile.z, tile.x, tile.y);
    });
    this.isLowPower =
      isSoftwareGl ||
      (typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)) ||
      (typeof window !== 'undefined' &&
        typeof navigator !== 'undefined' &&
        (navigator.maxTouchPoints ?? 0) > 0 &&
        Math.min(window.innerWidth || 9999, window.innerHeight || 9999) < 900);
    this.uOceanDetailLevel.value = isSoftwareGl ? 0.35 : this.isLowPower ? 0.6 : 1.0;
    this.terrainInnerSegs = isSoftwareGl ? 16 : this.isLowPower ? 24 : 36;
    this.terrainOuterSegs = isSoftwareGl ? 8 : this.isLowPower ? 12 : 18;
    this.demPrefetchIntervalFrames = isSoftwareGl ? 96 : this.isLowPower ? 60 : 32;
    this.tilePumpIntervalFrames = isSoftwareGl ? 6 : this.isLowPower ? 2 : 1;
    this.innerRebuildBudget = isSoftwareGl ? 2 : this.isLowPower ? 3 : 25;
    this.outerRebuildBudget = isSoftwareGl ? 1 : this.isLowPower ? 2 : 4;
    this.dynamicMaxPendingTiles = this.isLowPower ? 4 : 16;
    this.buildingFullRadiusM = isSoftwareGl ? 14000 : this.isLowPower ? 26000 : 36000;
    this.buildingLandmarkRadiusM = isSoftwareGl ? 32000 : this.isLowPower ? 52000 : 72000;
    this.dynamicBuildingRenderCap = isSoftwareGl ? 240 : this.isLowPower ? 520 : this.maxDynamicBuildings;
    this.sceneryLodRadiusM = isSoftwareGl ? 16000 : this.isLowPower ? 26000 : 38000;
    this.propLodRadiusM = isSoftwareGl ? 10000 : this.isLowPower ? 18000 : 26000;
    this.enableTerrainBump = !this.isLowPower && !isSoftwareGl;
    this.maxCacheSize = this.isLowPower ? 160 : 240;
    this.maxAnisotropy = Math.max(1, Math.min(this.isLowPower ? 4 : 16, maxAnisotropy));
    this.textureLoader.setCrossOrigin('anonymous');
    this.fallbackTexture = this.createOfflineSatelliteFallbackTexture();
    this.terrainBumpTex = this.createTerrainMicroBumpTexture();
    this.buildingFacadeTex = this.createBuildingFacadeTexture();

    if (cloudTextures?.cloudsTexture) {
      this.ownedCloudFallbackTex = null;
      this.uCloudMap = { value: cloudTextures.cloudsTexture };
    } else {
      const fb = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
      fb.needsUpdate = true;
      this.ownedCloudFallbackTex = fb;
      this.uCloudMap = { value: fb };
    }

    if (cloudTextures?.cloudDetailTexture) {
      this.ownedCloudDetailTex = null;
      this.uCloudDetailMap = { value: cloudTextures.cloudDetailTexture };
    } else {
      const dt = createCloudDetailNoiseTexture(128);
      this.ownedCloudDetailTex = dt;
      this.uCloudDetailMap = { value: dt };
    }

    // LOD 0: 5x5 high-detail tiles at zoom 13 (~22km x 22km around aircraft)
    for (let i = 0; i < 25; i++) {
      this.innerSlots.push(
        this.createTileSlot(13, this.terrainInnerSegs, 0, this.enableTerrainBump)
      );
    }
    // LOD 1: 5x5 outer horizon skirt at zoom 11 (~88km x 88km continuous elevation)
    for (let i = 0; i < 25; i++) {
      this.outerSlots.push(this.createTileSlot(11, this.terrainOuterSegs, 4, false));
    }

    // Pre-build spatial airport prop buckets (for distance LOD culling) + global city buildings
    this.initAirportPropBuckets();
    this.sceneryMesh = this.buildAirportSceneryInstancedMesh();
    this.hangarsMesh = this.buildAirportHangarsInstancedMesh();
    this.treesMesh = this.buildAirportTreesInstancedMesh();
    this.cloudPuffsMesh = this.buildVolumetricCloudClusterMesh();
    this.cloudPuffsMesh.visible = false;
    const { buildingsMesh, spiresMesh } = this.buildDynamicBuildingsMeshes();
    this.dynamicBuildingsMesh = buildingsMesh;
    this.dynamicSpiresMesh = spiresMesh;
    this.setDynamicBuildings(buildGlobalAirportCityBuildings(this.airports));
    this.group.add(
      this.sceneryMesh,
      this.hangarsMesh,
      this.treesMesh,
      this.dynamicBuildingsMesh,
      this.dynamicSpiresMesh
    );
  }

  private createTileSlot(zoom: number, segs: number, polyOffset: number, enableBump: boolean = true): TerrainTileSlot {
    const geo = new THREE.PlaneGeometry(1, 1, segs, segs);
    const vertCount = (segs + 1) * (segs + 1);
    geo.setAttribute('aTerrainData', new THREE.BufferAttribute(new Float32Array(vertCount * 2), 2));
    geo.setAttribute('aGeoCoord', new THREE.BufferAttribute(new Float32Array(vertCount * 2), 2));

    const uTileOrigin = { value: new THREE.Vector3() };
    const uTileModOrigin = { value: new THREE.Vector3() };
    const uSatLoaded = { value: 0.0 };
    const uTileZoom = { value: zoom };

    const mat = new THREE.MeshStandardMaterial({
      map: this.fallbackTexture,
      bumpMap: enableBump ? this.terrainBumpTex : null,
      bumpScale: zoom >= 13 ? 22 : 10,
      roughness: 0.9,
      metalness: 0.04,
      fog: false,
      polygonOffset: polyOffset !== 0,
      polygonOffsetFactor: polyOffset,
      polygonOffsetUnits: polyOffset,
    });
    mat.userData.uTileOrigin = uTileOrigin;
    mat.userData.uTileModOrigin = uTileModOrigin;
    mat.userData.uSatLoaded = uSatLoaded;
    mat.customProgramCacheKey = () => 'geo-terrain-biome-v18';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uTileOrigin = uTileOrigin;
      shader.uniforms.uTileModOrigin = uTileModOrigin;
      shader.uniforms.uSatLoaded = uSatLoaded;
      shader.uniforms.uTileZoom = uTileZoom;
      shader.uniforms.uTime = this.uTime;
      shader.uniforms.uSunDir = this.uSunDir;
      shader.uniforms.uHazeColor = this.uHazeColor;
      shader.uniforms.uNightIntensity = this.uNightIntensity;
      shader.uniforms.uAiTerrainAdjust = this.uAiTerrainAdjust;
      shader.uniforms.uWetness = this.uWetness;
      shader.uniforms.uSnowCover = this.uSnowCover;
      shader.uniforms.uOvercastFactor = this.uOvercastFactor;
      shader.uniforms.uPrecipFog = this.uPrecipFog;
      shader.uniforms.uLightningFlash = this.uLightningFlash;
      shader.uniforms.uCartographicMode = this.uCartographicMode;
      shader.uniforms.uWindVec = this.uWindVec;
      shader.uniforms.uSkyReflectColor = this.uSkyReflectColor;
      shader.uniforms.uOceanDetailLevel = this.uOceanDetailLevel;
      shader.uniforms.uInnerLatBounds = this.uInnerLatBounds;
      shader.uniforms.uInnerLonSpan = this.uInnerLonSpan;
      shader.uniforms.uCloudMap = this.uCloudMap;
      shader.uniforms.uCloudDetailMap = this.uCloudDetailMap;
      shader.uniforms.uCloudWindOffset = this.uCloudWindOffset;
      shader.uniforms.uCloudDetailWindOffset = this.uCloudDetailWindOffset;
      shader.uniforms.uCloudCoverage = this.uCloudCoverage;
      shader.uniforms.uCloudShadowStrength = this.uCloudShadowStrength;
      shader.uniforms.uCloudShadowTint = this.uCloudShadowTint;
      shader.uniforms.uLocalShadowMix = this.uLocalShadowMix;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
attribute vec2 aTerrainData;
attribute vec2 aGeoCoord;
uniform vec3 uTileOrigin;
uniform vec3 uTileModOrigin;
uniform float uTime;
uniform vec2 uWindVec;
uniform float uOceanDetailLevel;
uniform float uTileZoom;
varying vec3 vBiomeInfo;
varying vec2 vGeoCoord;
varying vec3 vTerrainContPos;
varying vec3 vRadialUp;
varying vec3 vWorldNormal;
varying vec3 vViewRadialUp;
varying vec3 vViewTangentE;
varying vec3 vViewTangentN;
varying vec3 vWorldToCam;

float computeVertOceanSwell(vec3 contPos, vec3 radialUp, float timeSec, vec2 windVec) {
  vec3 wUp = normalize(radialUp);
  vec3 wE = normalize(cross(vec3(0.0, 1.0, 0.0), wUp) + vec3(0.0001, 0.0, 0.0));
  vec3 wN = normalize(cross(wUp, wE));
  float windSpeed = clamp(length(windVec), 0.0, 35.0);
  float windAmp = 0.72 + smoothstep(2.0, 20.0, windSpeed) * 0.95;
  vec3 wind3D = wE * windVec.x + wN * windVec.y;
  float advect = 0.12 + windSpeed * 0.025;
  float kUnit = 0.02454369260617026;
  vec3 k1 = vec3(5.0, 3.0, -4.0) * kUnit;
  vec3 k2 = vec3(-4.0, 7.0, 5.0) * kUnit;
  float p1 = dot(k1, contPos) - timeSec * (1.20 + dot(k1, wind3D) * advect);
  float p2 = dot(k2, contPos) - timeSec * (1.62 + dot(k2, wind3D) * advect);
  return (0.14 * sin(p1) + 0.09 * cos(p2)) * windAmp;
}`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vec3 terrainRadialUp = normalize(uTileOrigin + transformed);
vec3 preContPos = uTileModOrigin + transformed;
if (uOceanDetailLevel > 0.75 && uTileZoom >= 12.5 && aTerrainData.y <= 0.01 && abs(aTerrainData.x) <= 0.05) {
  float deepWaterFade = 1.0 - smoothstep(0.0, 0.01, aTerrainData.y);
  float swellH = computeVertOceanSwell(preContPos, terrainRadialUp, uTime, uWindVec) * deepWaterFade;
  transformed += terrainRadialUp * swellH;
}
float terrainSlopeCos = clamp(dot(normalize(objectNormal), terrainRadialUp), 0.0, 1.0);
vec3 tangentE = normalize(cross(vec3(0.0, 1.0, 0.0), terrainRadialUp) + vec3(0.0001, 0.0, 0.0));
vec3 tangentN = normalize(cross(terrainRadialUp, tangentE));
vBiomeInfo = vec3(aTerrainData.x, aTerrainData.y, terrainSlopeCos);
vGeoCoord = aGeoCoord;
vTerrainContPos = uTileModOrigin + transformed;
vRadialUp = terrainRadialUp;
vWorldNormal = normalize(objectNormal);
vViewRadialUp = normalize(normalMatrix * terrainRadialUp);
vViewTangentE = normalize(normalMatrix * tangentE);
vViewTangentN = normalize(normalMatrix * tangentN);
vWorldToCam = cameraPosition - (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform float uSatLoaded;
uniform float uTileZoom;
uniform vec2 uInnerLatBounds;
uniform vec2 uInnerLonSpan;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uHazeColor;
uniform float uNightIntensity;
uniform vec3 uAiTerrainAdjust;
uniform float uWetness;
uniform float uSnowCover;
uniform float uOvercastFactor;
uniform float uPrecipFog;
uniform float uLightningFlash;
uniform float uCartographicMode;
uniform vec2 uWindVec;
uniform vec3 uSkyReflectColor;
uniform float uOceanDetailLevel;
${CLOUD_SHADOW_GLSL_UNIFORMS}
varying vec3 vBiomeInfo;
varying vec2 vGeoCoord;
varying vec3 vTerrainContPos;
varying vec3 vRadialUp;
varying vec3 vWorldNormal;
varying vec3 vViewRadialUp;
varying vec3 vViewTangentE;
varying vec3 vViewTangentN;
varying vec3 vWorldToCam;

float hashTerrain21(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

float noiseTerrain2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hashTerrain21(i), hashTerrain21(i + vec2(1.0, 0.0)), u.x),
    mix(hashTerrain21(i + vec2(0.0, 1.0)), hashTerrain21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}
${CLOUD_SHADOW_GLSL_FUNCTIONS}
${OCEAN_WATER_GLSL_HELPERS}`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
if (uTileZoom < 12.0 && uInnerLonSpan.y > 0.0) {
  float innerLonDiff = mod(vGeoCoord.y - uInnerLonSpan.x + 540.0, 360.0) - 180.0;
  if (vGeoCoord.x > uInnerLatBounds.x && vGeoCoord.x < uInnerLatBounds.y && abs(innerLonDiff) < uInnerLonSpan.y) {
    discard;
  }
}
float geoWaterMask = 0.0;
float geoSatWater = 0.0;
float geoWaterDepth = 0.0;
float geoShoreFoam = 0.0;
{
  float elev = vBiomeInfo.x;
  float landMask = clamp(vBiomeInfo.y, 0.0, 1.0);
  float slopeCos = clamp(vBiomeInfo.z, 0.0, 1.0);
  float steepRock = smoothstep(0.955, 0.78, slopeCos);

  // Hybrid Satellite + Procedural Land/Water Masking (ArcGIS sea/bay detection fused with terrain elevation)
  vec3 rawSatRgb = diffuseColor.rgb;
  float satWaterProb = uSatLoaded > 0.01 ? classifySatWaterMask(rawSatRgb, elev, slopeCos) : 0.0;
  float hybridWaterMask = computeHybridWaterMaskGLSL(satWaterProb, landMask, elev, uSatLoaded);
  float effectiveLandMask = max(landMask * (1.0 - hybridWaterMask * 0.85), 1.0 - hybridWaterMask);

  // World-space multi-scale detail coordinates (keeps ground crisp even below 300m AGL down to 2m flare)
  vec2 worldXz = vTerrainContPos.xz + vec2(vTerrainContPos.y * 0.37);
  float detailCoarse = noiseTerrain2(worldXz * 0.014);
  float detailFine = noiseTerrain2(worldXz * 0.058 + vec2(detailCoarse * 1.4));
  float fragCamDist = length(vViewPosition);
  float nearDetailFade = 1.0 - smoothstep(160.0, 1750.0, fragCamDist);
  float ultraNearFade = 1.0 - smoothstep(28.0, 340.0, fragCamDist);
  float microSoil = nearDetailFade > 0.01 ? noiseTerrain2(worldXz * 0.28 + vec2(detailFine * 1.1)) : 0.5;
  float fineAggregate = ultraNearFade > 0.01 ? noiseTerrain2(worldXz * 1.25 + vec2(microSoil * 0.7)) : 0.5;
  float ultraGravel = ultraNearFade > 0.01 ? noiseTerrain2(worldXz * 3.8 + vec2(fineAggregate * 0.5)) : 0.5;
  float ultraRoofGrain = (ultraNearFade > 0.01 || nearDetailFade > 0.05) ? noiseTerrain2(worldXz * 2.6 + vec2(fineAggregate * 0.4)) : 0.5;
  float nearTurfDelta = (microSoil - 0.5) * 0.28 * nearDetailFade + (fineAggregate - 0.5) * 0.25 * ultraNearFade + (ultraGravel - 0.5) * 0.14 * ultraNearFade;
  float microGrain = clamp(detailCoarse * 0.50 + detailFine * 0.50 + nearTurfDelta * 0.60, 0.0, 1.0);

  // Derivative micro-bump relief so close-range soil, grass, roofs & rock scree feel tactile
  float microNormalPerturb = 0.0;
  if (nearDetailFade > 0.01 && (uOceanDetailLevel > 0.65 || fragCamDist < 700.0)) {
    float microDx = noiseTerrain2((worldXz + vec2(0.75, 0.0)) * 0.46) - noiseTerrain2((worldXz - vec2(0.75, 0.0)) * 0.46);
    float microDz = noiseTerrain2((worldXz + vec2(0.0, 0.75)) * 0.46) - noiseTerrain2((worldXz - vec2(0.0, 0.75)) * 0.46);
    microNormalPerturb = (microDx * 0.72 + microDz * 0.52) * nearDetailFade * 0.34;
  }

  // Lowland agricultural crop parcels, mowed grass striping & suburban road/rooftop grid overlay
  float flatLowland = smoothstep(0.965, 0.995, slopeCos) * (1.0 - smoothstep(45.0, 145.0, elev)) * smoothstep(0.28, 0.6, effectiveLandMask);
  vec2 parcelCell = floor(worldXz * 0.011);
  float parcelTone = hashTerrain21(parcelCell);
  vec2 roadFrac = abs(fract(worldXz * 0.011) - 0.5);
  float roadMask = smoothstep(0.455, 0.495, max(roadFrac.x, roadFrac.y)) * flatLowland;
  float roofMosaic = smoothstep(0.58, 0.88, hashTerrain21(floor(worldXz * 0.045))) * flatLowland * (1.0 - roadMask);
  float mowedStripe = (sin((worldXz.x + worldXz.y * 0.5) * 0.28) * 0.5 + 0.5) * flatLowland * nearDetailFade;

  // Seamless world-space bathymetry & ocean current variation (eliminates rectangular satellite tile exposure seams)
  float procDepth = 1.0 - smoothstep(0.0, 0.19, landMask);
  float maskDepth = smoothstep(0.18, 0.92, hybridWaterMask);
  float depthFactor = clamp(mix(procDepth, maskDepth, mix(0.42, 0.88, uSatLoaded)), 0.0, 1.0);
  float oceanCurrent = noiseTerrain2(worldXz * 0.0022 + vec2(detailCoarse * 0.65));
  vec3 deepOcean = mix(vec3(0.010, 0.058, 0.165), vec3(0.016, 0.088, 0.215), oceanCurrent);
  vec3 midOcean = mix(vec3(0.018, 0.148, 0.285), vec3(0.026, 0.185, 0.325), oceanCurrent);
  vec3 coastalSea = vec3(0.048, 0.315, 0.435);
  vec3 oceanCol = mix(coastalSea, mix(midOcean, deepOcean, smoothstep(0.32, 0.92, depthFactor)), smoothstep(0.08, 0.82, depthFactor));
  // Subtle coastal reef scatter strictly at extreme margin without transferring square tile seams into bay water
  vec3 satUnderwaterTint = clamp(rawSatRgb * vec3(0.68, 1.02, 1.18), vec3(0.01), vec3(0.44));
  float shallowReefMix = (1.0 - smoothstep(0.04, 0.30, depthFactor)) * 0.14 * uSatLoaded * smoothstep(0.28, 0.78, satWaterProb);
  oceanCol = mix(oceanCol, satUnderwaterTint, shallowReefMix);

  // Dual-wave shoreline breaking surf foam & wind-driven open-water whitecaps (tile-continuous 3D harmonics)
  vec3 waveSampleColor = computeOceanWaveGradient3D(vTerrainContPos, vRadialUp, uTime, uWindVec, fragCamDist, uOceanDetailLevel);
  float procShoreBand = smoothstep(0.070, 0.142, landMask) * (1.0 - smoothstep(0.145, 0.245, landMask));
  float satShoreBand = smoothstep(0.12, 0.36, hybridWaterMask) * (1.0 - smoothstep(0.40, 0.68, hybridWaterMask));
  float shoreLineBand = clamp(max(procShoreBand * (1.0 - 0.90 * uSatLoaded), satShoreBand * 0.65), 0.0, 1.0);
  float kUnit = 0.02454369260617026;
  float surfPhaseA = dot(vTerrainContPos, vec3(7.0, -5.0, 6.0) * kUnit) - uTime * 1.55;
  float surfPhaseB = dot(vTerrainContPos, vec3(-13.0, 9.0, -11.0) * kUnit) - uTime * 2.15;
  float surfPattern = (sin(surfPhaseA) * 0.5 + 0.5) * (0.62 + 0.38 * (sin(surfPhaseB) * 0.5 + 0.5));
  float foamAmount = clamp(shoreLineBand * (0.24 + 0.66 * surfPattern) + waveSampleColor.z * hybridWaterMask * 0.48, 0.0, 0.94);
  oceanCol = mix(oceanCol, vec3(0.86, 0.94, 0.99), foamAmount * 0.80);

  // Rock sedimentary strata, talus scree & gully crevice AO along steep mountain slopes
  float rockStrata = sin(elev * 0.24 + detailCoarse * 4.1) * 0.5 + 0.5;
  float creviceAo = 1.0 - steepRock * smoothstep(0.45, 0.85, detailFine) * 0.24;
  vec3 sandCol = mix(vec3(0.55, 0.50, 0.37), vec3(0.68, 0.62, 0.49), clamp(detailFine + nearTurfDelta, 0.0, 1.0));
  vec3 grassCol = mix(vec3(0.135, 0.255, 0.115), vec3(0.245, 0.365, 0.175), microGrain);
  grassCol *= (0.93 + 0.14 * mowedStripe);
  grassCol = mix(grassCol, grassCol * (0.85 + 0.28 * parcelTone), flatLowland * 0.44);
  grassCol = mix(grassCol, vec3(0.35, 0.36, 0.34) * (0.90 + 0.18 * ultraRoofGrain), roadMask * 0.46);
  grassCol = mix(grassCol, vec3(0.41, 0.43, 0.45) * (0.84 + 0.26 * ultraRoofGrain), roofMosaic * 0.26 * nearDetailFade);

  vec3 forestCol = mix(vec3(0.070, 0.170, 0.082), vec3(0.155, 0.275, 0.140), microGrain);
  vec3 rockCol = mix(vec3(0.25, 0.23, 0.21), vec3(0.45, 0.41, 0.37), clamp(detailFine * 0.62 + rockStrata * 0.38 + nearTurfDelta * 0.85, 0.0, 1.0));
  vec3 alpineCol = mix(vec3(0.62, 0.64, 0.68), vec3(0.88, 0.91, 0.95), detailFine);

  vec3 landCol = mix(grassCol, forestCol, smoothstep(30.0, 180.0, elev));
  landCol = mix(landCol, rockCol, max(steepRock, smoothstep(205.0, 440.0, elev) * 0.78));
  landCol = mix(landCol, alpineCol, smoothstep(460.0, 680.0, elev) * (0.45 + 0.55 * (1.0 - steepRock)));

  float beachBand = (1.0 - smoothstep(0.0, 6.5, elev)) * smoothstep(0.06, 0.38, effectiveLandMask);
  float wetSand = beachBand * (1.0 - smoothstep(0.0, 1.9, elev)) * smoothstep(0.08, 0.24, effectiveLandMask);
  landCol = mix(landCol, sandCol * (1.0 - 0.28 * wetSand), beachBand * 0.80);

  // Directional terrain relief hill-shading & micro-normal bump for crisp ridges, cliffs & close ground
  vec3 sun = normalize(uSunDir);
  float hillDot = dot(normalize(vWorldNormal), sun);
  float rawRelief = clamp(0.68 + hillDot * 0.44 - steepRock * 0.14 + microNormalPerturb, 0.44, 1.22) * creviceAo;
  float reliefShade = mix(rawRelief, (0.74 + hillDot * 0.14 - steepRock * 0.10 + microNormalPerturb * 0.5) * creviceAo, clamp(uOvercastFactor, 0.0, 1.0));
  landCol *= reliefShade;

  float landBlend = clamp(1.0 - hybridWaterMask, 0.0, 1.0);
  vec3 procColor = mix(oceanCol, landCol, landBlend);
  vec3 landFallback = rawSatRgb * (0.78 + 0.28 * microGrain) * reliefShade;
  vec3 fallbackShaded = mix(oceanCol, mix(landFallback, procColor, 0.58), landBlend);
  float nearSatMicro = nearTurfDelta * 0.54 + (ultraRoofGrain - 0.5) * 0.24 * ultraNearFade * flatLowland;
  // Crisp micro-contrast boost on satellite imagery so roads, runways, fields, and coastlines pop naturally
  vec3 satSharpenedRgb = clamp((rawSatRgb - 0.46) * 1.08 + 0.46, 0.0, 1.0);
  vec3 satLandShaded = mix(
    satSharpenedRgb * (0.91 + 0.20 * detailFine + nearSatMicro) * (0.84 + 0.18 * reliefShade) * creviceAo,
    landCol * 1.12,
    steepRock * 0.36
  );

  // Grazing-angle anti-stretch micro-synthesis: prevents blurry oblique satellite pixel smearing during low-pass & flare
  float grazingRatio = 1.0 - clamp(abs(dot(normalize(vWorldToCam), normalize(vRadialUp))), 0.0, 1.0);
  float lowAltAntiStretch = (1.0 - smoothstep(95.0, 1180.0, fragCamDist)) * smoothstep(0.24, 0.80, grazingRatio) * landBlend;
  vec3 antiStretchCol = mix(landCol, procColor, 0.36);
  satLandShaded = mix(satLandShaded, antiStretchCol, lowAltAntiStretch * 0.72);
  vec3 satWaterCol = mix(
    clamp(rawSatRgb * (0.88 + 0.12 * reliefShade), vec3(0.01), vec3(0.55)),
    oceanCol,
    0.14
  );
  vec3 satShaded = mix(satWaterCol, satLandShaded, landBlend);
  if (uCartographicMode > 0.5) {
    // Preserve legible street/contour/dark cartographic map style with subtle topographic relief shading
    vec3 cartoCol = rawSatRgb * clamp(0.84 + hillDot * 0.22 - steepRock * 0.10, 0.62, 1.15);
    satShaded = mix(satShaded, cartoCol, clamp(uCartographicMode, 0.0, 1.0));
  }

  vec3 blended = mix(fallbackShaded, satShaded, uSatLoaded);
  // Subtle AI-tuned regional terrain contrast & foliage/ocean richness (kept natural globally)
  float contrastScale = uAiTerrainAdjust.x;
  float foliageBoost = uAiTerrainAdjust.y;
  float oceanBoost = uAiTerrainAdjust.z;
  blended = clamp((blended - 0.5) * contrastScale + 0.5, 0.0, 1.0);
  if (uCartographicMode <= 0.5) {
    blended.g *= mix(1.0, foliageBoost, smoothstep(0.18, 0.72, effectiveLandMask) * landBlend);
    blended.b *= mix(1.0, oceanBoost, hybridWaterMask);
  }

  // Real-time weather surface state: rain wetness & snow cover accumulation (snow strictly on dry land)
  if (uWetness > 0.01) {
    float wetLand = clamp(uWetness * landBlend * (0.55 + 0.45 * flatLowland), 0.0, 1.0);
    float puddleNoise = smoothstep(0.46, 0.78, microGrain) * flatLowland;
    blended = mix(blended, blended * 0.64, wetLand * (0.55 + 0.35 * puddleNoise));
  }
  if (uSnowCover > 0.01) {
    float snowMask = clamp(uSnowCover * landBlend * (1.0 - steepRock * 0.68) * (0.68 + 0.32 * microGrain), 0.0, 0.94);
    vec3 snowTint = vec3(0.84, 0.89, 0.95) * (0.78 + 0.22 * hillDot);
    blended = mix(blended, snowTint, snowMask);
  }
  diffuseColor.rgb = blended;

  geoWaterMask = hybridWaterMask;
  geoSatWater = satWaterProb;
  geoWaterDepth = depthFactor;
  geoShoreFoam = foamAmount;
}`
        )
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
{
  float landMaskN = clamp(1.0 - geoWaterMask, 0.0, 1.0);
  float distN = length(vViewPosition);
  float nearFadeN = (1.0 - smoothstep(140.0, 1450.0, distN)) * smoothstep(0.12, 0.45, landMaskN);
  if (nearFadeN > 0.01) {
    vec2 worldXzN = vTerrainContPos.xz + vec2(vTerrainContPos.y * 0.37);
    float epsN = 0.75;
    float nxA = noiseTerrain2((worldXzN + vec2(epsN, 0.0)) * 0.48);
    float nxB = noiseTerrain2((worldXzN - vec2(epsN, 0.0)) * 0.48);
    float nzA = noiseTerrain2((worldXzN + vec2(0.0, epsN)) * 0.48);
    float nzB = noiseTerrain2((worldXzN - vec2(0.0, epsN)) * 0.48);
    float microSlopeStrength = (0.48 + (1.0 - clamp(vBiomeInfo.z, 0.0, 1.0)) * 0.52) * nearFadeN;
    normal = normalize(normal + (vViewTangentE * (nxB - nxA) + vViewTangentN * (nzB - nzA)) * microSlopeStrength);
  }
  if (geoWaterMask > 0.02) {
    vec3 oceanGradN = computeOceanWaveGradient3D(vTerrainContPos, vRadialUp, uTime, uWindVec, distN, uOceanDetailLevel);
    float waveAmpScaleN = (0.58 + 0.62 * geoWaterDepth) * (1.0 - geoShoreFoam * 0.40);
    vec3 viewWaveN = normalize(
      vViewRadialUp
      - vViewTangentE * (oceanGradN.x * waveAmpScaleN)
      - vViewTangentN * (oceanGradN.y * waveAmpScaleN)
    );
    normal = normalize(mix(normal, viewWaveN, smoothstep(0.04, 0.42, geoWaterMask)));
  }
}`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
{
  float landMask = clamp(1.0 - geoWaterMask, 0.0, 1.0);
  float wetLand = clamp(uWetness * landMask * (0.5 + 0.5 * smoothstep(0.92, 0.995, vBiomeInfo.z)), 0.0, 1.0);
  float snowRough = clamp(uSnowCover * landMask, 0.0, 1.0);
  vec2 worldXzR = vTerrainContPos.xz + vec2(vTerrainContPos.y * 0.37);
  float nearMicroR = (noiseTerrain2(worldXzR * 0.28) - 0.5) * 0.16 * (1.0 - smoothstep(120.0, 1100.0, length(vViewPosition)));
  roughnessFactor = clamp(roughnessFactor + nearMicroR, 0.22, 0.98);
  roughnessFactor = mix(roughnessFactor, 0.16, wetLand * 0.88);
  roughnessFactor = mix(roughnessFactor, 0.76, snowRough * 0.75);

  float windChopRough = smoothstep(2.0, 22.0, length(uWindVec));
  float waterRough = mix(mix(0.068, 0.165, windChopRough), 0.72, clamp(geoShoreFoam, 0.0, 1.0));
  roughnessFactor = mix(roughnessFactor, waterRough, geoWaterMask);
}`
        )
        .replace(
          '#include <opaque_fragment>',
          `{
  float elev = vBiomeInfo.x;
  float slopeCos = clamp(vBiomeInfo.z, 0.0, 1.0);
  float waterMask = geoWaterMask;
  float landMask = clamp(1.0 - waterMask, 0.0, 1.0);
  vec3 viewDir = normalize(vWorldToCam);
  vec3 upN = normalize(vRadialUp);
  vec3 sun = normalize(uSunDir);
  float camDist = length(vViewPosition);

  // Semi-transparent volumetric cloud layer shadow pass projected along uSunDir onto terrain & ocean
  float cloudShadow = evaluateCloudShadowFactor(upN, elev, sun, uTime);

  if (waterMask > 0.02) {
    vec3 wE = normalize(cross(vec3(0.0, 1.0, 0.0), upN) + vec3(0.0001, 0.0, 0.0));
    vec3 wN = normalize(cross(upN, wE));
    vec3 wGrad = computeOceanWaveGradient3D(vTerrainContPos, upN, uTime, uWindVec, camDist, uOceanDetailLevel);
    float wAmp = (0.65 + 0.60 * geoWaterDepth) * (1.0 - geoShoreFoam * 0.40);
    vec3 waveN = normalize(upN - wE * (wGrad.x * wAmp) - wN * (wGrad.y * wAmp));

    // Physical Schlick Fresnel sky/atmosphere reflection modulated by wave reflection ray elevation
    float ndotv = clamp(dot(viewDir, waveN), 0.0, 1.0);
    float fresnel = 0.025 + 0.975 * pow(1.0 - ndotv, 4.4);
    vec3 reflRay = reflect(-viewDir, waveN);
    float reflHorizonMix = pow(1.0 - clamp(dot(reflRay, upN), 0.0, 1.0), 2.1);
    vec3 reflEnv = mix(uSkyReflectColor * 0.74, uHazeColor * 1.12, clamp(reflHorizonMix, 0.0, 1.0));
    float reflAtten = (1.0 - cloudShadow * 0.50) * (1.0 - geoShoreFoam * 0.65) * (1.0 - uNightIntensity * 0.65);
    outgoingLight = mix(outgoingLight, reflEnv, clamp(fresnel * 0.68 * waterMask * reflAtten, 0.0, 0.92));

    // Two-lobe solar sun-glint: narrow sparkling highlight core + broader ripple shimmer track
    vec3 halfVec = normalize(sun + viewDir);
    float ndoth = max(0.0, dot(waveN, halfVec));
    float sunVis = smoothstep(-0.04, 0.22, dot(upN, sun));
    float tightCore = pow(ndoth, 240.0) * 1.45;
    float shimmerPath = pow(ndoth, 36.0) * 0.26;
    float glintWeatherMask = (1.0 - uOvercastFactor * 0.78) * (1.0 - cloudShadow * 0.90) * (1.0 - uNightIntensity * 0.85) * (1.0 - geoShoreFoam * 0.72);
    vec3 sunTint = mix(vec3(1.0, 0.78, 0.52), vec3(1.0, 0.95, 0.84), clamp(dot(upN, sun) * 1.6, 0.0, 1.0));
    outgoingLight += sunTint * ((tightCore + shimmerPath) * sunVis * waterMask * glintWeatherMask);
  } else if (uWetness > 0.05) {
    // Rain-slicked terrain & road puddle grazing sky Fresnel reflection
    float flatLand = smoothstep(0.93, 0.995, slopeCos) * smoothstep(0.20, 0.55, landMask);
    float wetFresnel = pow(1.0 - max(0.0, dot(viewDir, upN)), 3.2);
    outgoingLight += uHazeColor * (wetFresnel * 0.26 * uWetness * flatLand * (1.0 - cloudShadow * 0.55));
  }

  // Apply semi-transparent atmospheric cloud shadow attenuation before night emission & aerial haze
  outgoingLight *= mix(vec3(1.0), uCloudShadowTint, cloudShadow);

  // Storm sheet lightning flash grazing relief highlights
  if (uLightningFlash > 0.01) {
    float flashRim = 0.45 + 0.55 * max(0.0, dot(normalize(vWorldNormal), upN));
    outgoingLight += vec3(0.76, 0.86, 1.0) * (uLightningFlash * 0.28 * flashRim);
  }

  // Realistic sodium-vapor night street grids & urban window clusters over dry flat lowlands (masked off water!)
  if (uNightIntensity > 0.02 && landMask > 0.12) {
    float flatLowland = smoothstep(0.955, 0.992, slopeCos) * (1.0 - smoothstep(45.0, 155.0, elev)) * smoothstep(0.24, 0.58, landMask);
    vec2 cityCoord = (vTerrainContPos.xz + vec2(vTerrainContPos.y * 0.37)) * 0.011;
    vec2 district = floor(cityCoord * 0.25);
    float districtDensity = smoothstep(0.45, 0.92, hashTerrain21(district));
    vec2 roadFrac = abs(fract(cityCoord) - 0.5);
    float arterial = smoothstep(0.458, 0.495, max(roadFrac.x, roadFrac.y));
    float windowSpark = smoothstep(0.68, 0.98, hashTerrain21(floor(cityCoord * 4.5)));
    float streetLamp = smoothstep(0.35, 0.85, sin(cityCoord.x * 31.4) * sin(cityCoord.y * 31.4) * 0.5 + 0.5);
    float lightPower = (arterial * (0.45 + 0.55 * streetLamp) + windowSpark * 0.42) * flatLowland * districtDensity;
    vec3 amberLamp = vec3(1.0, 0.72, 0.30);
    vec3 coolLed = vec3(0.82, 0.92, 1.0);
    vec3 cityGlow = mix(amberLamp, coolLed, hashTerrain21(floor(cityCoord * 2.0)) * 0.35);
    outgoingLight += cityGlow * lightPower * uNightIntensity * 1.15;
  }

  // Smooth optical-depth aerial-perspective haze (preserves crisp close flare zone & seamlessly merges horizon into SkyDome)
  float hazeNear = mix(15500.0, 4400.0, clamp(uPrecipFog, 0.0, 1.0));
  float hazeFar = mix(49000.0, 18500.0, clamp(uPrecipFog, 0.0, 1.0));
  float hazeLinear = smoothstep(hazeNear, hazeFar, camDist);
  float hazeOptical = 1.0 - exp(-max(0.0, camDist - hazeNear * 0.65) / mix(22000.0, 7600.0, clamp(uPrecipFog, 0.0, 1.0)));
  float aerialHaze = clamp(mix(hazeLinear, hazeOptical, 0.56) * 0.975, 0.0, 0.985);
  outgoingLight = mix(outgoingLight, uHazeColor, aerialHaze);
}
#include <opaque_fragment>`
        );
    };

    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    mesh.renderOrder = zoom >= 12 ? 0 : -1;
    this.group.add(mesh);
    return {
      mesh,
      tileOrigin: new THREE.Vector3(),
      currentKey: '',
      zoom,
      segs,
      targetSegs: segs,
      targetSatLoaded: 0,
    };
  }

  public setQualityConfig(preset: QualityPresetConfig): void {
    this.demManager.setMaxPending(preset.demMaxPending);
    this.demPrefetchIntervalFrames = Math.max(12, Math.round(preset.demPrefetchIntervalFrames));
    this.tilePumpIntervalFrames = Math.max(1, Math.round(preset.tilePumpIntervalFrames ?? 1));
    this.innerRebuildBudget = Math.max(1, Math.round(preset.terrainInnerRebuildBudget));
    this.outerRebuildBudget = Math.max(1, Math.round(preset.terrainOuterRebuildBudget));
    this.dynamicMaxPendingTiles = Math.max(1, Math.round(preset.maxPendingTiles));
    this.uOceanDetailLevel.value = preset.oceanDetailLevel;
    if (preset.maxTileCacheSize && preset.maxTileCacheSize > 0) {
      this.maxCacheSize = preset.maxTileCacheSize;
      this.evictOldestIfNeeded();
    }

    const lodChanged =
      this.buildingFullRadiusM !== preset.buildingFullRadiusM ||
      this.buildingLandmarkRadiusM !== preset.buildingLandmarkRadiusM ||
      this.dynamicBuildingRenderCap !== preset.maxDynamicBuildings ||
      this.sceneryLodRadiusM !== preset.sceneryLodM ||
      this.propLodRadiusM !== preset.propLodM;

    this.buildingFullRadiusM = preset.buildingFullRadiusM;
    this.buildingLandmarkRadiusM = preset.buildingLandmarkRadiusM;
    this.dynamicBuildingRenderCap = Math.max(
      16,
      Math.min(this.maxDynamicBuildings, preset.maxDynamicBuildings)
    );
    this.sceneryLodRadiusM = preset.sceneryLodM;
    this.propLodRadiusM = preset.propLodM;

    if (lodChanged) {
      this.lodDirty = true;
    }

    if (this.enableTerrainBump !== preset.enableTerrainBump) {
      this.enableTerrainBump = preset.enableTerrainBump;
      const nextBump = preset.enableTerrainBump ? this.terrainBumpTex : null;
      for (let i = 0; i < this.innerSlots.length; i++) {
        const mat = this.innerSlots[i].mesh.material;
        if (mat.bumpMap !== nextBump) {
          mat.bumpMap = nextBump;
          mat.needsUpdate = true;
        }
      }
    }

    const queueResolutionSwap = (
      slots: TerrainTileSlot[],
      nextSegs: number,
      isInner: boolean,
      basePriority: number
    ) => {
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        slot.targetSegs = nextSegs;
        if (!slot.currentKey || slot.segs === nextSegs) continue;
        const parts = slot.currentKey.split('/');
        if (parts.length !== 3) continue;
        const z = Number(parts[0]);
        const x = Number(parts[1]);
        const y = Number(parts[2]);
        if (!Number.isFinite(z) || !Number.isFinite(x) || !Number.isFinite(y)) continue;
        const alreadyQueued = this.rebuildQueue.some(
          (t) => t.slot === slot && t.z === z && t.x === x && t.y === y
        );
        if (!alreadyQueued) {
          this.rebuildQueue.push({
            slot,
            z,
            x,
            y,
            isInner,
            priority: basePriority + i * 0.15,
            forceRebuild: true,
          });
        }
      }
    };

    if (preset.terrainInnerSegs !== this.terrainInnerSegs) {
      this.terrainInnerSegs = preset.terrainInnerSegs;
      queueResolutionSwap(this.innerSlots, preset.terrainInnerSegs, true, 1.5);
    }
    if (preset.terrainOuterSegs !== this.terrainOuterSegs) {
      this.terrainOuterSegs = preset.terrainOuterSegs;
      queueResolutionSwap(this.outerSlots, preset.terrainOuterSegs, false, 15.0);
    }
    if (this.rebuildQueue.length > 1) {
      this.rebuildQueue.sort((a, b) => a.priority - b.priority);
    }
  }

  private createTerrainMicroBumpTexture(): THREE.Texture {
    if (typeof document === 'undefined') {
      const fb = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
      fb.needsUpdate = true;
      return fb;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#808080';
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 650; i++) {
      const x = hash2D(i, 3.1) * 512;
      const y = hash2D(i, 7.3) * 512;
      const r = 4 + hash2D(i, 11.9) * 26;
      const tone = Math.round(90 + hash2D(i, 17.7) * 90);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgb(${tone},${tone},${tone})`);
      g.addColorStop(1, 'rgba(128,128,128,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(6, 6);
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = this.maxAnisotropy;
    return tex;
  }

  private createBuildingFacadeTexture(): THREE.Texture {
    if (typeof document === 'undefined') {
      const fb = new THREE.DataTexture(new Uint8Array([203, 213, 225, 255]), 1, 1);
      fb.needsUpdate = true;
      return fb;
    }
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, 0, 256, 256);
    for (let y = 8; y < 248; y += 16) {
      for (let x = 8; x < 248; x += 16) {
        const lit = hash2D(x * 3, y * 7) > 0.62;
        ctx.fillStyle = lit ? '#bae6fd' : '#334155';
        ctx.fillRect(x, y, 10, 10);
      }
      ctx.fillStyle = 'rgba(15,23,42,0.18)';
      ctx.fillRect(0, y + 12, 256, 2);
    }
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.anisotropy = this.maxAnisotropy;
    return tex;
  }

  private createOfflineSatelliteFallbackTexture(): THREE.Texture {
    if (typeof document === 'undefined') {
      const fb = new THREE.DataTexture(new Uint8Array([56, 85, 54, 255]), 1, 1);
      fb.needsUpdate = true;
      return fb;
    }
    const size = 1024;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d')!;

    // Base temperate coastal-lowland foliage gradient
    const baseGrad = ctx.createLinearGradient(0, 0, size, size);
    baseGrad.addColorStop(0, '#2a462d');
    baseGrad.addColorStop(0.5, '#385536');
    baseGrad.addColorStop(1, '#2f4931');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, size, size);

    // Organic soft biome patches (forest, pasture, alluvial plain, hillside)
    const patches = ['#243f27', '#415c3a', '#4d6643', '#314d33', '#5a6747', '#2b4530'];
    for (let i = 0; i < 480; i++) {
      const cx = hash2D(i, 1.1) * size;
      const cy = hash2D(i, 2.7) * size;
      const rx = 28 + hash2D(i, 4.3) * 110;
      const ry = 22 + hash2D(i, 6.1) * 90;
      const rot = hash2D(i, 8.9) * Math.PI;
      ctx.fillStyle = patches[i % patches.length];
      ctx.globalAlpha = 0.22 + hash2D(i, 10.3) * 0.26;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, rot, 0, Math.PI * 2);
      ctx.fill();
    }

    // Photorealistic agricultural field parcels & suburban urban block mosaic
    for (let i = 0; i < 1100; i++) {
      const x = hash2D(i * 3, 12.1) * size;
      const y = hash2D(i * 3, 14.7) * size;
      const w = 10 + hash2D(i, 16.3) * 32;
      const h = 10 + hash2D(i, 18.9) * 28;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate((hash2D(i, 23.1) - 0.5) * 0.22);
      const tone = i % 7 === 0 ? 'rgba(148, 152, 142, 0.28)' : i % 3 === 0 ? 'rgba(92, 114, 72, 0.24)' : 'rgba(56, 82, 52, 0.26)';
      ctx.fillStyle = tone;
      ctx.fillRect(-w * 0.5, -h * 0.5, w, h);
      ctx.strokeStyle = 'rgba(180, 185, 168, 0.14)';
      ctx.lineWidth = 0.7;
      ctx.strokeRect(-w * 0.5, -h * 0.5, w, h);
      ctx.restore();
    }

    // Braided river channels & arterial highways
    ctx.globalAlpha = 0.34;
    ctx.strokeStyle = '#6f877d';
    ctx.lineWidth = 3.5;
    for (let r = 0; r < 5; r++) {
      ctx.beginPath();
      let px = 0;
      let py = 110 + r * 195;
      ctx.moveTo(px, py);
      for (let s = 1; s <= 18; s++) {
        px = (s / 18) * size;
        py += (hash2D(r * 19 + s, 21.3) - 0.5) * 48;
        ctx.lineTo(px, py);
      }
      ctx.stroke();
    }

    // Subtle crisp highway & town road network lines
    ctx.globalAlpha = 0.22;
    ctx.strokeStyle = '#b4bcae';
    ctx.lineWidth = 1.4;
    for (let k = 0; k < 10; k++) {
      const x0 = hash2D(k, 41.3) * size;
      const y0 = hash2D(k, 43.9) * size;
      const ang = hash2D(k, 47.1) * Math.PI;
      ctx.beginPath();
      ctx.moveTo(x0 - Math.cos(ang) * 400, y0 - Math.sin(ang) * 400);
      ctx.lineTo(x0 + Math.cos(ang) * 400, y0 + Math.sin(ang) * 400);
      ctx.stroke();
    }
    ctx.globalAlpha = 1.0;

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.anisotropy = this.maxAnisotropy;
    return tex;
  }

  private createUnifiedBuildingMaterial(): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.44,
      metalness: 0.30,
      fog: false,
    });
    mat.customProgramCacheKey = () => 'unified-building-atmo-v9';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uHazeColor = this.uHazeColor;
      shader.uniforms.uNightIntensity = this.uNightIntensity;
      shader.uniforms.uPrecipFog = this.uPrecipFog;
      shader.uniforms.uLightningFlash = this.uLightningFlash;
      shader.uniforms.uTime = this.uTime;
      shader.uniforms.uSunDir = this.uSunDir;
      shader.uniforms.uCloudMap = this.uCloudMap;
      shader.uniforms.uCloudDetailMap = this.uCloudDetailMap;
      shader.uniforms.uCloudWindOffset = this.uCloudWindOffset;
      shader.uniforms.uCloudDetailWindOffset = this.uCloudDetailWindOffset;
      shader.uniforms.uCloudCoverage = this.uCloudCoverage;
      shader.uniforms.uCloudShadowStrength = this.uCloudShadowStrength;
      shader.uniforms.uCloudShadowTint = this.uCloudShadowTint;
      shader.uniforms.uLocalShadowMix = this.uLocalShadowMix;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vBldgMeters;
varying vec3 vBldgLocalNorm;
varying float vBldgSeed;
varying vec3 vBldgRadialN;
varying float vBldgHeightFrac;
varying vec2 vBldgUv;
varying float vBldgScaleY;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
#ifdef USE_INSTANCING
  vec3 bldgScale = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
  vBldgMeters = position * bldgScale;
  vBldgScaleY = bldgScale.y;
  vBldgSeed = fract(sin(dot(instanceMatrix[3].xyz, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  vBldgRadialN = normalize(instanceMatrix[3].xyz);
#else
  vBldgMeters = position * 40.0;
  vBldgScaleY = 40.0;
  vBldgSeed = 0.5;
  vBldgRadialN = vec3(0.0, 1.0, 0.0);
#endif
vBldgHeightFrac = clamp(position.y + 0.5, 0.0, 1.0);
vBldgUv = uv;
vBldgLocalNorm = normal;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uHazeColor;
uniform float uNightIntensity;
uniform float uPrecipFog;
uniform float uLightningFlash;
uniform float uTime;
uniform vec3 uSunDir;
${CLOUD_SHADOW_GLSL_UNIFORMS}
varying vec3 vBldgMeters;
varying vec3 vBldgLocalNorm;
varying float vBldgSeed;
varying vec3 vBldgRadialN;
varying float vBldgHeightFrac;
varying vec2 vBldgUv;
varying float vBldgScaleY;
float bldgHash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
${CLOUD_SHADOW_GLSL_FUNCTIONS}`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
{
  bool isRoof = abs(vBldgLocalNorm.y) > 0.6;
  float storyCoord = vBldgMeters.y / 4.2;
  float horizCoord = (abs(vBldgLocalNorm.x) > 0.5 ? vBldgMeters.z : vBldgMeters.x) / 3.8;
  float fy = fract(storyCoord);
  float fx = fract(horizCoord);
  float isWindow = smoothstep(0.14, 0.24, fy) * (1.0 - smoothstep(0.76, 0.86, fy))
                 * smoothstep(0.10, 0.20, fx) * (1.0 - smoothstep(0.80, 0.90, fx));
  float distAA = 1.0 - smoothstep(900.0, 4800.0, length(vViewPosition));
  float bayTone = bldgHash21(floor(vec2(horizCoord * 0.5, storyCoord)) + vec2(vBldgSeed * 29.0, 7.0));
  vec3 tint = clamp(diffuseColor.rgb, vec3(0.18), vec3(0.92));
  vec3 frameCol = mix(vec3(0.24, 0.28, 0.34), tint * 0.42, 0.55);
  vec3 glassCol = mix(vec3(0.10, 0.20, 0.30), vec3(0.20, 0.34, 0.46), bayTone) * (0.72 + 0.42 * tint);
  float winMix = mix(0.68, isWindow, distAA);
  vec3 facadeCol = mix(frameCol, glassCol, winMix);
  float mechBand = smoothstep(0.90, 1.0, abs(fract(storyCoord / 14.0) - 0.5) * 2.0);
  facadeCol *= (1.0 - mechBand * 0.28);

  // Grounding base ambient occlusion so towers sit solidly on city blocks
  float baseAo = mix(0.64, 1.0, smoothstep(0.0, 0.14, vBldgHeightFrac));
  facadeCol *= baseAo;

  // Detailed rooftop tar/gravel surface, parapet wall trim, HVAC units & tall-tower helipad ring
  vec2 roofUvD = abs(vBldgUv - 0.5);
  float parapet = smoothstep(0.41, 0.47, max(roofUvD.x, roofUvD.y));
  float roofGrain = bldgHash21(floor(vBldgUv * 18.0) + vec2(vBldgSeed * 19.0, 3.0));
  vec3 roofCol = mix(frameCol * (0.64 + 0.18 * roofGrain), frameCol * 0.48, parapet);
  float hvacBox = step(0.72, bldgHash21(floor(vBldgUv * 4.0) + vec2(vBldgSeed * 13.0, 11.0))) * (1.0 - parapet);
  roofCol = mix(roofCol, frameCol * 0.92, hvacBox * 0.55);
  if (vBldgScaleY > 68.0 && vBldgSeed > 0.35) {
    float rDist = length(vBldgUv - 0.5);
    float padRing = smoothstep(0.20, 0.22, rDist) * (1.0 - smoothstep(0.24, 0.26, rDist));
    roofCol = mix(roofCol, vec3(0.85, 0.75, 0.22), padRing * 0.8);
  }

  vec3 dayResult = isRoof ? roofCol : facadeCol;
  // Darken structural concrete & glass cleanly at night so lit office bands pop naturally
  diffuseColor.rgb = dayResult * mix(1.0, 0.22, uNightIntensity);
}`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
{
  bool isRoofR = abs(vBldgLocalNorm.y) > 0.6;
  if (!isRoofR) {
    float storyCoordR = vBldgMeters.y / 4.2;
    float horizCoordR = (abs(vBldgLocalNorm.x) > 0.5 ? vBldgMeters.z : vBldgMeters.x) / 3.8;
    float isWinR = smoothstep(0.14, 0.24, fract(storyCoordR)) * (1.0 - smoothstep(0.76, 0.86, fract(storyCoordR)))
                 * smoothstep(0.10, 0.20, fract(horizCoordR)) * (1.0 - smoothstep(0.80, 0.90, fract(horizCoordR)));
    roughnessFactor = mix(0.72, 0.14, isWinR);
  } else {
    roughnessFactor = 0.86;
  }
}`
        )
        .replace(
          '#include <opaque_fragment>',
          `{
  // Synchronize 3D city buildings with overhead volumetric cloud shadows
  float bldgCloudShadow = evaluateCloudShadowFactor(normalize(vBldgRadialN), 45.0, normalize(uSunDir), uTime);
  outgoingLight *= mix(vec3(1.0), uCloudShadowTint, bldgCloudShadow * 0.90);

  bool isRoof = abs(vBldgLocalNorm.y) > 0.6;
  if (!isRoof) {
    // Daytime sky-Fresnel specular reflection across glass curtain walls
    vec3 bView = normalize(vViewPosition);
    float bFresnel = pow(1.0 - clamp(abs(dot(normalize(normal), bView)), 0.0, 1.0), 3.0);
    float glassMask = 1.0 - smoothstep(0.25, 0.65, roughnessFactor);
    outgoingLight += uHazeColor * (bFresnel * 0.34 * glassMask * (1.0 - uNightIntensity * 0.72));
  }

  if (!isRoof && uNightIntensity > 0.02) {
    float storyCoord = vBldgMeters.y / 4.2;
    float horizCoord = (abs(vBldgLocalNorm.x) > 0.5 ? vBldgMeters.z : vBldgMeters.x) / 3.8;
    float fy = fract(storyCoord);
    float fx = fract(horizCoord);
    float winBand = smoothstep(0.22, 0.32, fy) * (1.0 - smoothstep(0.70, 0.80, fy));
    float bayCol = smoothstep(0.12, 0.22, fx) * (1.0 - smoothstep(0.78, 0.88, fx));
    float distAA = 1.0 - smoothstep(900.0, 5200.0, length(vViewPosition));
    float floorActive = step(0.46, bldgHash21(vec2(floor(storyCoord), vBldgSeed * 91.0)));
    float suiteLit = smoothstep(0.35, 0.85, bldgHash21(floor(vec2(horizCoord * 0.33, storyCoord)) + vec2(vBldgSeed * 43.0, 19.0)));
    float mask = winBand * mix(0.62, bayCol, distAA) * floorActive * suiteLit;
    vec3 warmOffice = vec3(1.0, 0.78, 0.42);
    vec3 coolOffice = vec3(0.68, 0.88, 1.0);
    vec3 nightCol = mix(warmOffice, coolOffice, step(0.55, bldgHash21(vec2(floor(storyCoord * 0.5), vBldgSeed * 17.0))));
    outgoingLight += nightCol * mask * uNightIntensity * 0.92;
  } else if (isRoof && vBldgScaleY > 92.0 && uNightIntensity > 0.05) {
    // Red aviation obstruction strobes on tall skyscraper roof corners
    vec2 rEdge = abs(vBldgUv - 0.5);
    float cornerBeacon = smoothstep(0.43, 0.48, min(rEdge.x, rEdge.y));
    float strobeBeat = pow(0.5 + 0.5 * sin(uTime * 2.4 + vBldgSeed * 6.283), 4.0);
    outgoingLight += vec3(1.0, 0.16, 0.12) * cornerBeacon * strobeBeat * uNightIntensity * 1.4;
  }

  outgoingLight += vec3(0.76, 0.86, 1.0) * (uLightningFlash * 0.22);
  float bDist = length(vViewPosition);
  float bNear = mix(14000.0, 4200.0, clamp(uPrecipFog, 0.0, 1.0));
  float bFar = mix(46000.0, 17500.0, clamp(uPrecipFog, 0.0, 1.0));
  float bLinear = smoothstep(bNear, bFar, bDist);
  float bOptical = 1.0 - exp(-max(0.0, bDist - bNear * 0.65) / mix(21000.0, 7500.0, clamp(uPrecipFog, 0.0, 1.0)));
  float bHaze = clamp(mix(bLinear, bOptical, 0.55) * 0.95, 0.0, 0.96);
  outgoingLight = mix(outgoingLight, uHazeColor, bHaze);
}
#include <opaque_fragment>`
        );
    };
    return mat;
  }

  private buildDynamicBuildingsMeshes(): {
    buildingsMesh: THREE.InstancedMesh;
    spiresMesh: THREE.InstancedMesh;
  } {
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const mat = this.createUnifiedBuildingMaterial();
    const buildingsMesh = new THREE.InstancedMesh(boxGeo, mat, this.maxDynamicBuildings);
    buildingsMesh.name = 'open3dhk_and_ai_buildings';
    buildingsMesh.receiveShadow = true;
    buildingsMesh.frustumCulled = false;
    buildingsMesh.count = 0;

    const spireGeo = new THREE.CylinderGeometry(0.18, 0.72, 1, 6);
    const spiresMesh = new THREE.InstancedMesh(spireGeo, mat, this.maxDynamicSpires);
    spiresMesh.name = 'open3dhk_and_ai_spires';
    spiresMesh.receiveShadow = true;
    spiresMesh.frustumCulled = false;
    spiresMesh.count = 0;

    return { buildingsMesh, spiresMesh };
  }

  public setAiMapOptimization(opt: {
    terrainContrast?: number;
    foliageVibrancy?: number;
    oceanClarity?: number;
  }) {
    this.uAiTerrainAdjust.value.set(
      Math.max(0.9, Math.min(1.32, opt.terrainContrast ?? 1.0)),
      Math.max(0.9, Math.min(1.32, opt.foliageVibrancy ?? 1.0)),
      Math.max(0.9, Math.min(1.32, opt.oceanClarity ?? 1.0))
    );
  }

  private sampleTerrainBiome(latDeg: number, lonDeg: number): { elev: number; landFactor: number } {
    return this.demManager.sampleBiomeAt(latDeg, lonDeg, this.airports);
  }

  private sampleTerrainElevation(latDeg: number, lonDeg: number): number {
    return this.demManager.sampleBiomeAt(latDeg, lonDeg, this.airports).elev;
  }

  private handleDemTileLoaded(z: number, x: number, y: number): void {
    if (this.disposed) return;
    const demBounds = tileXYToBounds(z, x, y);

    const scheduleIfOverlaps = (slots: TerrainTileSlot[], isInner: boolean) => {
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        if (!slot.currentKey) continue;
        const parts = slot.currentKey.split('/');
        if (parts.length !== 3) continue;
        const sz = Number(parts[0]);
        const sx = Number(parts[1]);
        const sy = Number(parts[2]);
        if (!Number.isFinite(sz) || !Number.isFinite(sx) || !Number.isFinite(sy)) continue;
        const sb = tileXYToBounds(sz, sx, sy);
        const overlaps =
          sb.west < demBounds.east &&
          sb.east > demBounds.west &&
          sb.south < demBounds.north &&
          sb.north > demBounds.south;
        if (!overlaps) continue;
        const alreadyQueued = this.rebuildQueue.some(
          (t) => t.slot === slot && t.z === sz && t.x === sx && t.y === sy
        );
        if (!alreadyQueued) {
          this.rebuildQueue.push({
            slot,
            z: sz,
            x: sx,
            y: sy,
            isInner,
            priority: isInner ? 2.0 : 14.0,
            forceRebuild: true,
          });
        }
      }
    };

    scheduleIfOverlaps(this.innerSlots, true);
    scheduleIfOverlaps(this.outerSlots, false);

    // Re-anchor dynamic 3D buildings inside the newly loaded DEM tile onto true ground elevation
    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3();
    const worldPos = new THREE.Vector3();
    const qRot = new THREE.Quaternion();
    let anyBuildingMoved = false;
    for (let b = 0; b < this.dynamicBuckets.length; b++) {
      const bucket = this.dynamicBuckets[b];
      for (let i = 0; i < bucket.records.length; i++) {
        const rec = bucket.records[i];
        const bLat = rec.spec.lat;
        const bLon = rec.spec.lon;
        if (
          bLat >= demBounds.south &&
          bLat <= demBounds.north &&
          bLon >= demBounds.west &&
          bLon <= demBounds.east
        ) {
          bucket.records[i] = this.buildDynamicBuildingRecord(
            rec.spec,
            dummy,
            up,
            worldPos,
            qRot
          ).record;
          anyBuildingMoved = true;
        }
      }
    }
    if (anyBuildingMoved) {
      this.lodDirty = true;
    }
  }

  private buildDynamicBuildingRecord(
    b: DynamicBuildingSpec,
    dummy: THREE.Object3D,
    up: THREE.Vector3,
    worldPos: THREE.Vector3,
    qRot: THREE.Quaternion
  ): { record: DynamicBuildingRecord; bucketKey: string } {
    const lat = Math.max(-85, Math.min(85, b.lat));
    const lon = b.lon;
    const surfacePos = latLonToVector3(lat, lon, 0);
    up.copy(surfacePos).normalize();
    qRot.copy(buildSurfaceHeadingQuaternion(up, b.yawDeg ?? 0));

    const groundElev = this.sampleTerrainElevation(lat, lon);
    const height = Math.max(14, Math.min(840, b.heightM));
    const width = Math.max(14, Math.min(240, b.widthM));
    const depth = Math.max(14, Math.min(240, b.depthM));

    // Place base slightly anchored (-1.8m) so hillside facades never float above curved tiles
    worldPos.copy(up).multiplyScalar(EARTH_RADIUS + groundElev + height * 0.5 - 1.8);
    dummy.position.copy(worldPos);
    dummy.quaternion.copy(qRot);
    dummy.scale.set(width, height, depth);
    dummy.updateMatrix();
    const matrix = dummy.matrix.clone();
    const color = new THREE.Color(b.colorHex || '#cdd8e4');

    let spireMatrix: THREE.Matrix4 | null = null;
    if (b.style === 'supertall' || b.style === 'bridge_pylon') {
      const spireH = b.style === 'bridge_pylon' ? height * 0.16 : height * 0.24;
      worldPos.copy(up).multiplyScalar(EARTH_RADIUS + groundElev + height + spireH * 0.5 - 2.2);
      dummy.position.copy(worldPos);
      dummy.quaternion.copy(qRot);
      dummy.scale.set(width * 0.52, spireH, depth * 0.52);
      dummy.updateMatrix();
      spireMatrix = dummy.matrix.clone();
    }

    const isLandmark =
      height >= 180 ||
      b.style === 'supertall' ||
      b.style === 'bridge_pylon' ||
      b.style === 'landmark';

    return {
      record: {
        spec: b,
        matrix,
        color,
        spireMatrix,
        worldPos: surfacePos,
        isLandmark,
      },
      bucketKey: `${Math.floor((lat + 90) * 2)}:${Math.floor((lon + 180) * 2)}`,
    };
  }

  private finalizeBucket(recs: DynamicBuildingRecord[], sectorKey?: string): DynamicRegionBucket {
    const centroid = new THREE.Vector3();
    for (let i = 0; i < recs.length; i++) {
      centroid.add(recs[i].worldPos);
    }
    centroid.divideScalar(Math.max(1, recs.length));
    let maxRadius = 0;
    for (let i = 0; i < recs.length; i++) {
      const d = recs[i].worldPos.distanceTo(centroid);
      if (d > maxRadius) maxRadius = d;
    }
    return {
      sectorKey,
      centroid,
      boundingRadiusM: maxRadius + 500,
      records: recs,
    };
  }

  public setDynamicBuildings(buildings: DynamicBuildingSpec[]) {
    // Preserve incrementally streamed regional sectors while replacing curated/base buckets
    const preservedStreamBuckets = this.dynamicBuckets.filter((b) =>
      b.sectorKey?.startsWith('stream:')
    );
    this.dynamicBuckets.length = 0;

    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3();
    const worldPos = new THREE.Vector3();
    const qRot = new THREE.Quaternion();
    const bucketMap = new Map<string, DynamicBuildingRecord[]>();

    for (let i = 0; i < buildings.length; i++) {
      const { record, bucketKey } = this.buildDynamicBuildingRecord(
        buildings[i],
        dummy,
        up,
        worldPos,
        qRot
      );
      let list = bucketMap.get(bucketKey);
      if (!list) {
        list = [];
        bucketMap.set(bucketKey, list);
      }
      list.push(record);
    }

    for (const recs of bucketMap.values()) {
      this.dynamicBuckets.push(this.finalizeBucket(recs));
    }
    for (let i = 0; i < preservedStreamBuckets.length; i++) {
      this.dynamicBuckets.push(preservedStreamBuckets[i]);
    }

    this.lodDirty = true;
    const seedOrigin = Number.isFinite(this.lodLastOrigin.x)
      ? this.lodLastOrigin
      : this.airports.length > 0
      ? latLonToVector3(this.airports[0].lat, this.airports[0].lon, 0)
      : new THREE.Vector3(0, EARTH_RADIUS, 0);
    this.updateLodVisibility(seedOrigin, true);
  }

  /**
   * Incrementally inserts or updates a single regional scenery sector without rebuilding
   * global curated landmarks, preventing frame hiccups during continuous world flight.
   */
  public upsertDynamicBuildingSector(sectorKey: string, buildings: DynamicBuildingSpec[]) {
    const fullKey = sectorKey.startsWith('stream:') ? sectorKey : `stream:${sectorKey}`;
    const existingIdx = this.dynamicBuckets.findIndex((b) => b.sectorKey === fullKey);

    if (!buildings || buildings.length === 0) {
      if (existingIdx !== -1) {
        this.dynamicBuckets.splice(existingIdx, 1);
        this.lodDirty = true;
      }
      return;
    }

    // Enforce runway corridor safety & per-sector cap (prioritize tallest landmarks) to keep frame times flat
    const safeSorted = buildings
      .filter((b) => isClearedOfAirportCorridors(b.lat, b.lon, this.airports))
      .sort((a, b) => b.heightM - a.heightM)
      .slice(0, this.isLowPower ? 48 : 80);

    if (safeSorted.length === 0) {
      if (existingIdx !== -1) {
        this.dynamicBuckets.splice(existingIdx, 1);
        this.lodDirty = true;
      }
      return;
    }

    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3();
    const worldPos = new THREE.Vector3();
    const qRot = new THREE.Quaternion();
    const recs: DynamicBuildingRecord[] = [];
    for (let i = 0; i < safeSorted.length; i++) {
      recs.push(this.buildDynamicBuildingRecord(safeSorted[i], dummy, up, worldPos, qRot).record);
    }
    const bucket = this.finalizeBucket(recs, fullKey);
    if (existingIdx !== -1) {
      this.dynamicBuckets[existingIdx] = bucket;
    } else {
      this.dynamicBuckets.push(bucket);
    }
    this.lodDirty = true;
  }

  public setMapFallbackListener(
    cb?: (info: { failedSource: OpenMapSourceId; fallbackSource: OpenMapSourceId }) => void
  ) {
    this.onMapFallbackCallback = cb;
  }

  public setMapSourceConfig(
    sourceId: OpenMapSourceId,
    fallbackChain?: OpenMapSourceId[],
    buildingSource?: OpenBuildingSourceId
  ) {
    const resolvedChain = getTileFallbackChain(sourceId, fallbackChain);
    const mapChanged = this.activeMapSource !== sourceId;
    this.activeMapSource = sourceId;
    this.mapFallbackChain = resolvedChain;
    this.uCartographicMode.value =
      sourceId === 'osm_standard' ||
      sourceId === 'opentopomap' ||
      sourceId === 'carto_voyager' ||
      sourceId === 'carto_dark' ||
      sourceId === 'esri_street' ||
      sourceId === 'esri_dark'
        ? 1.0
        : 0.0;

    if (buildingSource && buildingSource !== this.activeBuildingSourceMode) {
      this.activeBuildingSourceMode = buildingSource;
      this.lodDirty = true;
      if (Number.isFinite(this.lodLastOrigin.x)) {
        this.updateLodVisibility(this.lodLastOrigin, true);
      }
    }

    if (mapChanged) {
      this.reloadActiveMapSlots();
    }
  }

  private getTileCacheKey(sourceId: OpenMapSourceId, slotKey: string): string {
    if (isBuiltInSatelliteSourceId(sourceId) && this.abTracker.getMode() === 'custom_api') {
      return `custom_api:${sourceId}:${slotKey}`;
    }
    return `${sourceId}:${slotKey}`;
  }

  private reloadActiveMapSlots(): void {
    this.teleportEpoch++;
    this.pendingKeys.clear();
    this.tileLoadQueue.length = 0;
    this.queuedTileKeys.clear();
    this.lastFallbackTriggerSource = null;

    const collectPrioritized = (
      slots: TerrainTileSlot[],
      centerCoord: { x: number; y: number } | null,
      basePriority: number
    ) => {
      const items: {
        slot: TerrainTileSlot;
        z: number;
        x: number;
        y: number;
        priority: number;
      }[] = [];
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        if (!slot.currentKey) continue;
        const parts = slot.currentKey.split('/');
        if (parts.length !== 3) continue;
        const z = Number(parts[0]);
        const x = Number(parts[1]);
        const y = Number(parts[2]);
        if (!Number.isFinite(z) || !Number.isFinite(x) || !Number.isFinite(y)) continue;
        let dist = i * 0.1;
        if (centerCoord) {
          const n = 1 << z;
          let dx = x - centerCoord.x;
          if (dx > n / 2) dx -= n;
          if (dx < -n / 2) dx += n;
          const dy = y - centerCoord.y;
          dist = Math.hypot(dx, dy);
        }
        items.push({ slot, z, x, y, priority: basePriority + dist });
      }
      items.sort((a, b) => a.priority - b.priority);
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        this.requestTileTexture(item.slot, item.z, item.x, item.y, item.priority);
      }
    };

    collectPrioritized(this.innerSlots, this.lastInnerCoord, 0);
    collectPrioritized(this.outerSlots, this.lastOuterCoord, 20);
    this.pumpTileLoadQueue();
  }

  public getSatelliteAbMode(): SatelliteAbMode {
    return this.abTracker.getMode();
  }

  public setSatelliteAbMode(mode: SatelliteAbMode): SatelliteAbBenchmarkSnapshot {
    saveSatelliteAbMode(mode);
    this.abTracker.setMode(mode);
    const snap = this.abTracker.getSnapshot();
    this.pushMapDiagLog(
      mode === 'custom_api'
        ? snap.customConfig.configured
          ? 'A/B 切換：自申請衛星圖磚 API'
          : `A/B 切換：自申請 API（${snap.customConfig.configError || '未設定'}）`
        : 'A/B 切換：內建衛星圖磚（ArcGIS / EOX）',
      true
    );
    if (isBuiltInSatelliteSourceId(this.activeMapSource)) {
      this.reloadActiveMapSlots();
    }
    return this.abTracker.getSnapshot();
  }

  public resetSatelliteAbBenchmark(): SatelliteAbBenchmarkSnapshot {
    for (const [k, entry] of this.tileCache.entries()) {
      if (
        k.startsWith('custom_api:') ||
        k.startsWith('arcgis_imagery:') ||
        k.startsWith('eox_s2:')
      ) {
        entry.texture.dispose();
        this.tileCache.delete(k);
      }
    }
    this.abTracker.reset();
    this.pushMapDiagLog('A/B 實測數據與衛星快取已重置', true);
    if (isBuiltInSatelliteSourceId(this.activeMapSource)) {
      this.reloadActiveMapSlots();
    }
    return this.abTracker.getSnapshot();
  }

  public recordSatelliteAbFrameDt(dtSec: number): void {
    this.abTracker.recordFrameDt(dtSec);
  }

  public getSatelliteAbSnapshot(): SatelliteAbBenchmarkSnapshot {
    return this.abTracker.getSnapshot();
  }

  public getDemStats() {
    return this.demManager.getStats();
  }

  public getMapTileStatus(): {
    activeMapSource: OpenMapSourceId;
    activeBuildingSource: OpenBuildingSourceId;
    cachedTiles: number;
    tileLoadErrors: number;
    lastFallbackSource: OpenMapSourceId | null;
    pendingTileLoads: number;
    queuedTileLoads: number;
  } {
    return {
      activeMapSource: this.activeMapSource,
      activeBuildingSource: this.activeBuildingSourceMode,
      cachedTiles: this.tileCache.size,
      tileLoadErrors: this.tileLoadErrors,
      lastFallbackSource: this.lastFallbackTriggerSource,
      pendingTileLoads: this.pendingKeys.size,
      queuedTileLoads: this.tileLoadQueue.length,
    };
  }

  public getMapPerformanceDiagnostics(): MapPerformanceDiagnostics {
    const demStats = this.demManager.getStats();
    const ratio = (this.smoothedUpdateDurationMs / Math.max(1, this.smoothedFrameDtMs)) * 100;
    return {
      activeMapSource: this.activeMapSource,
      activeBuildingSource: this.activeBuildingSourceMode,
      activeMeshCount: this.innerSlots.length + this.outerSlots.length,
      innerMeshCount: this.innerSlots.length,
      outerMeshCount: this.outerSlots.length,
      cachedTiles: this.tileCache.size,
      maxCacheSize: this.maxCacheSize,
      cachedDemTiles: demStats.cachedTiles,
      pendingTileLoads: this.pendingKeys.size,
      maxPendingTiles: this.dynamicMaxPendingTiles,
      queuedTileLoads: this.tileLoadQueue.length,
      rebuildQueueLength: this.rebuildQueue.length,
      rebuildsLastSec: this.rebuildsLastSec,
      updateDurationMs: Number(this.smoothedUpdateDurationMs.toFixed(2)),
      updateTimeRatioPct: Math.min(100, Math.max(0, Number(ratio.toFixed(1)))),
      throttledFramesCount: this.throttledFramesCount,
      evictedOutOfRangeCount: this.evictedOutOfRangeCount,
      tileLoadErrors: this.tileLoadErrors,
      lastFallbackSource: this.lastFallbackTriggerSource,
      recentLogs: this.recentMapLogs.slice(),
      satelliteAb: this.abTracker.getSnapshot(),
    };
  }

  private pushMapDiagLog(entry: string, emitConsole: boolean = false): void {
    const formatted = `[f${this.frameStamp}] ${entry}`;
    this.recentMapLogs.push(formatted);
    if (this.recentMapLogs.length > 8) {
      this.recentMapLogs.shift();
    }
    if (emitConsole && typeof console !== 'undefined' && typeof console.info === 'function') {
      console.info(`[MapDiag] ${formatted}`);
    }
  }

  /**
   * Evicts distant procedural scenery sectors from memory when the aircraft moves away.
   */
  public evictDynamicBuildingSectors(sectorKeys: string[]): number {
    if (!sectorKeys || sectorKeys.length === 0) return 0;
    const removeSet = new Set(
      sectorKeys.map((k) => (k.startsWith('stream:') ? k : `stream:${k}`))
    );
    let removed = 0;
    for (let i = this.dynamicBuckets.length - 1; i >= 0; i--) {
      const sk = this.dynamicBuckets[i].sectorKey;
      if (sk && removeSet.has(sk)) {
        this.dynamicBuckets.splice(i, 1);
        removed++;
      }
    }
    if (removed > 0) {
      this.lodDirty = true;
    }
    return removed;
  }

  public getDynamicBuildingBucketStats(): {
    totalBuckets: number;
    totalRecords: number;
    streamedBuckets: number;
    streamedRecords: number;
  } {
    let totalRecords = 0;
    let streamedBuckets = 0;
    let streamedRecords = 0;
    for (let i = 0; i < this.dynamicBuckets.length; i++) {
      const b = this.dynamicBuckets[i];
      totalRecords += b.records.length;
      if (b.sectorKey?.startsWith('stream:')) {
        streamedBuckets++;
        streamedRecords += b.records.length;
      }
    }
    return {
      totalBuckets: this.dynamicBuckets.length,
      totalRecords,
      streamedBuckets,
      streamedRecords,
    };
  }

  public getLodVisibleCounts(): {
    dynamicBuildings: number;
    dynamicSpires: number;
    scenery: number;
    hangars: number;
    trees: number;
  } {
    return {
      dynamicBuildings: this.dynamicBuildingsMesh.count,
      dynamicSpires: this.dynamicSpiresMesh.count,
      scenery: this.sceneryMesh.count,
      hangars: this.hangarsMesh.count,
      trees: this.treesMesh.count,
    };
  }

  private initAirportPropBuckets() {
    this.airportPropBuckets.length = 0;
    const buildingsPerAirport = 48;
    const hangarsPerAirport = 10;
    const treesPerAirport = 90;

    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3();
    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    const worldPos = new THREE.Vector3();
    const qApt = new THREE.Quaternion();

    for (let a = 0; a < this.airports.length; a++) {
      const apt = this.airports[a];
      const aptCenter = latLonToVector3(apt.lat, apt.lon, 0);
      up.copy(aptCenter).normalize();
      qApt.copy(buildSurfaceHeadingQuaternion(up, apt.runwayHeadingDeg));
      fwd.set(0, 0, -1).applyQuaternion(qApt);
      right.set(1, 0, 0).applyQuaternion(qApt);

      const sceneryMatrices: THREE.Matrix4[] = [];
      const sceneryColors: THREE.Color[] = [];
      for (let b = 0; b < buildingsPerAirport; b++) {
        const s1 = hash2D(a * 97 + b, 1.3);
        const s2 = hash2D(a * 97 + b, 5.7);
        const s3 = hash2D(a * 97 + b, 9.1);
        const side = b % 2 === 0 ? 1 : -1;
        const lateralDist = side > 0 ? 520 + s1 * 2100 : -(260 + s1 * 2100);
        const alongDist = (s2 - 0.5) * 4800;
        const width = 28 + s3 * 56;
        const depth = 28 + hash2D(b, a + 11) * 56;
        const height = 16 + Math.pow(s3, 1.8) * 115;

        worldPos
          .copy(aptCenter)
          .addScaledVector(right, lateralDist)
          .addScaledVector(fwd, alongDist)
          .normalize();
        const bLat = Math.asin(Math.max(-1, Math.min(1, worldPos.y))) * THREE.MathUtils.RAD2DEG;
        const bLon = Math.atan2(-worldPos.z, worldPos.x) * THREE.MathUtils.RAD2DEG;
        const groundElev = sampleProceduralTerrainElevation(bLat, bLon, this.airports);
        worldPos.multiplyScalar(EARTH_RADIUS + groundElev + height * 0.5 - 1.5);

        dummy.position.copy(worldPos);
        dummy.quaternion.copy(qApt);
        dummy.scale.set(width, height, depth);
        dummy.updateMatrix();
        sceneryMatrices.push(dummy.matrix.clone());
        const shade = 0.65 + s1 * 0.32;
        sceneryColors.push(new THREE.Color().setRGB(shade * 0.94, shade * 0.98, shade * 1.04));
      }

      const hangarMatrices: THREE.Matrix4[] = [];
      for (let h = 0; h < hangarsPerAirport; h++) {
        const along = -680 + h * 155;
        const latOff = 385 + (h % 2) * 58;
        worldPos
          .copy(aptCenter)
          .addScaledVector(right, latOff)
          .addScaledVector(fwd, along)
          .normalize();
        const hLat = Math.asin(Math.max(-1, Math.min(1, worldPos.y))) * THREE.MathUtils.RAD2DEG;
        const hLon = Math.atan2(-worldPos.z, worldPos.x) * THREE.MathUtils.RAD2DEG;
        const groundElev = sampleProceduralTerrainElevation(hLat, hLon, this.airports);
        worldPos.multiplyScalar(EARTH_RADIUS + groundElev - 0.5);
        dummy.position.copy(worldPos);
        dummy.quaternion.copy(qApt);
        dummy.scale.set(42, 22, 54);
        dummy.updateMatrix();
        hangarMatrices.push(dummy.matrix.clone());
      }

      const treeMatrices: THREE.Matrix4[] = [];
      const treeColors: THREE.Color[] = [];
      for (let t = 0; t < treesPerAirport; t++) {
        const s1 = hash2D(a * 131 + t, 2.1);
        const s2 = hash2D(a * 131 + t, 6.7);
        const s3 = hash2D(a * 131 + t, 9.9);
        const side = t % 2 === 0 ? 1 : -1;
        const lateral = side > 0 ? 410 + s1 * 1800 : -(160 + s1 * 1800);
        const along = (s2 - 0.5) * 5200;
        const rad = 5 + s3 * 6;
        const height = 10 + s3 * 14;

        worldPos
          .copy(aptCenter)
          .addScaledVector(right, lateral)
          .addScaledVector(fwd, along)
          .normalize();
        const tLat = Math.asin(Math.max(-1, Math.min(1, worldPos.y))) * THREE.MathUtils.RAD2DEG;
        const tLon = Math.atan2(-worldPos.z, worldPos.x) * THREE.MathUtils.RAD2DEG;
        const groundElev = sampleProceduralTerrainElevation(tLat, tLon, this.airports);
        worldPos.multiplyScalar(EARTH_RADIUS + groundElev + height * 0.45 - 0.8);
        dummy.position.copy(worldPos);
        dummy.quaternion.copy(qApt);
        dummy.scale.set(rad, height, rad);
        dummy.updateMatrix();
        treeMatrices.push(dummy.matrix.clone());
        treeColors.push(new THREE.Color().setRGB(0.14 + s1 * 0.08, 0.30 + s2 * 0.14, 0.12 + s3 * 0.06));
      }

      this.airportPropBuckets.push({
        worldCenter: aptCenter,
        sceneryMatrices,
        sceneryColors,
        hangarMatrices,
        treeMatrices,
        treeColors,
      });
    }
  }

  public updateLodVisibility(originPos: THREE.Vector3, force: boolean = false) {
    if (!force && !this.lodDirty && Number.isFinite(this.lodLastOrigin.x)) {
      if (this.lodLastOrigin.distanceToSquared(originPos) < 350 * 350) {
        return;
      }
    }
    this.lodDirty = false;
    this.lodLastOrigin.copy(originPos);

    const maxLandmarkRadius = this.buildingLandmarkRadiusM;
    const renderCap = Math.min(this.maxDynamicBuildings, this.dynamicBuildingRenderCap);
    let bIdx = 0;
    let sIdx = 0;

    if (this.activeBuildingSourceMode !== 'off') {
      for (let b = 0; b < this.dynamicBuckets.length; b++) {
        const bucket = this.dynamicBuckets[b];
        const bucketDist = bucket.centroid.distanceTo(originPos);
        if (bucketDist > maxLandmarkRadius + bucket.boundingRadiusM) continue;

        const recs = bucket.records;
        for (let i = 0; i < recs.length; i++) {
          const rec = recs[i];
          const dist = rec.worldPos.distanceTo(originPos);
          if (
            !computeBuildingLodTier(
              dist,
              rec.isLandmark,
              this.isLowPower,
              this.buildingFullRadiusM,
              this.buildingLandmarkRadiusM
            )
          ) {
            continue;
          }

          if (bIdx < renderCap) {
            this.dynamicBuildingsMesh.setMatrixAt(bIdx, rec.matrix);
            this.dynamicBuildingsMesh.setColorAt(bIdx, rec.color);
            bIdx++;
          }
          if (rec.spireMatrix && sIdx < this.maxDynamicSpires) {
            this.dynamicSpiresMesh.setMatrixAt(sIdx, rec.spireMatrix);
            this.dynamicSpiresMesh.setColorAt(sIdx, rec.color);
            sIdx++;
          }
        }
      }
    }

    this.dynamicBuildingsMesh.count = bIdx;
    this.dynamicBuildingsMesh.instanceMatrix.needsUpdate = true;
    if (this.dynamicBuildingsMesh.instanceColor) {
      this.dynamicBuildingsMesh.instanceColor.needsUpdate = true;
    }

    this.dynamicSpiresMesh.count = sIdx;
    this.dynamicSpiresMesh.instanceMatrix.needsUpdate = true;
    if (this.dynamicSpiresMesh.instanceColor) {
      this.dynamicSpiresMesh.instanceColor.needsUpdate = true;
    }

    const sceneryLodM = this.sceneryLodRadiusM;
    const propLodM = this.propLodRadiusM;
    let scIdx = 0;
    let hgIdx = 0;
    let trIdx = 0;

    for (let a = 0; a < this.airportPropBuckets.length; a++) {
      const bucket = this.airportPropBuckets[a];
      const dist = bucket.worldCenter.distanceTo(originPos);
      if (dist <= sceneryLodM) {
        for (let i = 0; i < bucket.sceneryMatrices.length; i++) {
          this.sceneryMesh.setMatrixAt(scIdx, bucket.sceneryMatrices[i]);
          this.sceneryMesh.setColorAt(scIdx, bucket.sceneryColors[i]);
          scIdx++;
        }
      }
      if (dist <= propLodM) {
        for (let i = 0; i < bucket.hangarMatrices.length; i++) {
          this.hangarsMesh.setMatrixAt(hgIdx++, bucket.hangarMatrices[i]);
        }
        for (let i = 0; i < bucket.treeMatrices.length; i++) {
          this.treesMesh.setMatrixAt(trIdx, bucket.treeMatrices[i]);
          this.treesMesh.setColorAt(trIdx, bucket.treeColors[i]);
          trIdx++;
        }
      }
    }

    this.sceneryMesh.count = scIdx;
    this.sceneryMesh.instanceMatrix.needsUpdate = true;
    if (this.sceneryMesh.instanceColor) this.sceneryMesh.instanceColor.needsUpdate = true;

    this.hangarsMesh.count = hgIdx;
    this.hangarsMesh.instanceMatrix.needsUpdate = true;

    this.treesMesh.count = trIdx;
    this.treesMesh.instanceMatrix.needsUpdate = true;
    if (this.treesMesh.instanceColor) this.treesMesh.instanceColor.needsUpdate = true;
  }

  private buildAirportSceneryInstancedMesh(): THREE.InstancedMesh {
    const buildingsPerAirport = 48;
    const totalCount = this.airports.length * buildingsPerAirport;
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const mat = this.createUnifiedBuildingMaterial();
    const instanced = new THREE.InstancedMesh(boxGeo, mat, totalCount);
    instanced.name = 'instanced_airport_city_blocks';
    instanced.receiveShadow = true;
    instanced.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const up = new THREE.Vector3();
    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    const worldPos = new THREE.Vector3();
    const qApt = new THREE.Quaternion();

    let instanceIdx = 0;
    for (let a = 0; a < this.airports.length; a++) {
      const apt = this.airports[a];
      const aptCenter = latLonToVector3(apt.lat, apt.lon, 0);
      up.copy(aptCenter).normalize();
      qApt.copy(buildSurfaceHeadingQuaternion(up, apt.runwayHeadingDeg));
      fwd.set(0, 0, -1).applyQuaternion(qApt);
      right.set(1, 0, 0).applyQuaternion(qApt);

      for (let b = 0; b < buildingsPerAirport; b++) {
        const s1 = hash2D(a * 97 + b, 1.3);
        const s2 = hash2D(a * 97 + b, 5.7);
        const s3 = hash2D(a * 97 + b, 9.1);

        // Place buildings strictly outside runway/taxiway/apron corridor (X > 520m or X < -260m)
        const side = b % 2 === 0 ? 1 : -1;
        const lateralDist = side > 0 ? 520 + s1 * 2100 : -(260 + s1 * 2100);
        const alongDist = (s2 - 0.5) * 4800;

        const width = 28 + s3 * 56;
        const depth = 28 + hash2D(b, a + 11) * 56;
        const height = 16 + Math.pow(s3, 1.8) * 115;

        worldPos
          .copy(aptCenter)
          .addScaledVector(right, lateralDist)
          .addScaledVector(fwd, alongDist)
          .normalize();
        const bLat = Math.asin(Math.max(-1, Math.min(1, worldPos.y))) * THREE.MathUtils.RAD2DEG;
        const bLon = Math.atan2(-worldPos.z, worldPos.x) * THREE.MathUtils.RAD2DEG;
        const groundElev = sampleProceduralTerrainElevation(bLat, bLon, this.airports);
        worldPos.multiplyScalar(EARTH_RADIUS + groundElev + height * 0.5 - 1.5);

        dummy.position.copy(worldPos);
        dummy.quaternion.copy(qApt);
        dummy.scale.set(width, height, depth);
        dummy.updateMatrix();
        instanced.setMatrixAt(instanceIdx, dummy.matrix);

        const shade = 0.65 + s1 * 0.32;
        color.setRGB(shade * 0.94, shade * 0.98, shade * 1.04);
        instanced.setColorAt(instanceIdx, color);
        instanceIdx++;
      }
    }

    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    instanced.computeBoundingSphere();
    return instanced;
  }

  private buildAirportHangarsInstancedMesh(): THREE.InstancedMesh {
    const hangarsPerAirport = 10;
    const totalCount = this.airports.length * hangarsPerAirport;
    const hangarGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 10, 1, false, 0, Math.PI);
    hangarGeo.rotateZ(Math.PI / 2);
    hangarGeo.rotateY(Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.52,
      metalness: 0.42,
      fog: false,
    });
    mat.customProgramCacheKey = () => 'hangar-unified-atmo-v1';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uHazeColor = this.uHazeColor;
      shader.uniforms.uNightIntensity = this.uNightIntensity;
      shader.uniforms.uPrecipFog = this.uPrecipFog;
      shader.uniforms.uSnowCover = this.uSnowCover;
      shader.uniforms.uWetness = this.uWetness;
      shader.uniforms.uLightningFlash = this.uLightningFlash;
      shader.uniforms.uTime = this.uTime;
      shader.uniforms.uSunDir = this.uSunDir;
      shader.uniforms.uCloudMap = this.uCloudMap;
      shader.uniforms.uCloudDetailMap = this.uCloudDetailMap;
      shader.uniforms.uCloudWindOffset = this.uCloudWindOffset;
      shader.uniforms.uCloudDetailWindOffset = this.uCloudDetailWindOffset;
      shader.uniforms.uCloudCoverage = this.uCloudCoverage;
      shader.uniforms.uCloudShadowStrength = this.uCloudShadowStrength;
      shader.uniforms.uCloudShadowTint = this.uCloudShadowTint;
      shader.uniforms.uLocalShadowMix = this.uLocalShadowMix;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vHangarLocal;
varying vec3 vHangarRadialN;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vHangarLocal = position;
#ifdef USE_INSTANCING
  vHangarRadialN = normalize(instanceMatrix[3].xyz);
#else
  vHangarRadialN = vec3(0.0, 1.0, 0.0);
#endif`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uHazeColor;
uniform float uNightIntensity;
uniform float uPrecipFog;
uniform float uSnowCover;
uniform float uWetness;
uniform float uLightningFlash;
uniform float uTime;
uniform vec3 uSunDir;
${CLOUD_SHADOW_GLSL_UNIFORMS}
varying vec3 vHangarLocal;
varying vec3 vHangarRadialN;
${CLOUD_SHADOW_GLSL_FUNCTIONS}`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  float rib = sin(vHangarLocal.z * 52.0) * 0.045;
  diffuseColor.rgb *= (0.94 + rib);
  if (uSnowCover > 0.02) {
    float topSnow = smoothstep(0.18, 0.45, vHangarLocal.y) * uSnowCover * 0.85;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.90, 0.95), topSnow);
  }
}`
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `#include <roughnessmap_fragment>
roughnessFactor = mix(roughnessFactor, 0.22, uWetness * 0.72);`
        )
        .replace(
          '#include <opaque_fragment>',
          `{
  float hShadow = evaluateCloudShadowFactor(normalize(vHangarRadialN), 10.0, normalize(uSunDir), uTime);
  outgoingLight *= mix(vec3(1.0), uCloudShadowTint, hShadow * 0.88);
  if (uNightIntensity > 0.02) {
    float apronDoorSpill = smoothstep(0.35, 0.5, abs(vHangarLocal.z)) * (1.0 - smoothstep(0.05, 0.25, vHangarLocal.y));
    outgoingLight += vec3(1.0, 0.82, 0.52) * apronDoorSpill * uNightIntensity * 0.75;
  }
  outgoingLight += vec3(0.76, 0.86, 1.0) * (uLightningFlash * 0.20);
  float hDist = length(vViewPosition);
  float hNear = mix(14000.0, 3200.0, clamp(uPrecipFog, 0.0, 1.0));
  float hFar = mix(42000.0, 12000.0, clamp(uPrecipFog, 0.0, 1.0));
  outgoingLight = mix(outgoingLight, uHazeColor, smoothstep(hNear, hFar, hDist));
}
#include <opaque_fragment>`
        );
    };
    const instanced = new THREE.InstancedMesh(hangarGeo, mat, totalCount);
    instanced.name = 'instanced_airport_hangars';
    instanced.receiveShadow = true;
    instanced.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const up = new THREE.Vector3();
    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    const worldPos = new THREE.Vector3();
    const qApt = new THREE.Quaternion();

    let idx = 0;
    for (let a = 0; a < this.airports.length; a++) {
      const apt = this.airports[a];
      const aptCenter = latLonToVector3(apt.lat, apt.lon, 0);
      up.copy(aptCenter).normalize();
      qApt.copy(buildSurfaceHeadingQuaternion(up, apt.runwayHeadingDeg));
      fwd.set(0, 0, -1).applyQuaternion(qApt);
      right.set(1, 0, 0).applyQuaternion(qApt);

      for (let h = 0; h < hangarsPerAirport; h++) {
        const along = -680 + h * 155;
        const latOff = 385 + (h % 2) * 58;
        worldPos
          .copy(aptCenter)
          .addScaledVector(right, latOff)
          .addScaledVector(fwd, along)
          .normalize();
        const hLat = Math.asin(Math.max(-1, Math.min(1, worldPos.y))) * THREE.MathUtils.RAD2DEG;
        const hLon = Math.atan2(-worldPos.z, worldPos.x) * THREE.MathUtils.RAD2DEG;
        const groundElev = sampleProceduralTerrainElevation(hLat, hLon, this.airports);
        worldPos.multiplyScalar(EARTH_RADIUS + groundElev - 0.5);
        dummy.position.copy(worldPos);
        dummy.quaternion.copy(qApt);
        dummy.scale.set(42, 22, 54);
        dummy.updateMatrix();
        instanced.setMatrixAt(idx++, dummy.matrix);
      }
    }
    instanced.instanceMatrix.needsUpdate = true;
    instanced.computeBoundingSphere();
    return instanced;
  }

  private buildAirportTreesInstancedMesh(): THREE.InstancedMesh {
    const treesPerAirport = 90;
    const totalCount = this.airports.length * treesPerAirport;
    // Composite 2-tier conifer canopy + trunk geometry merged into 1 single InstancedMesh draw call
    const lowerCrown = new THREE.ConeGeometry(1.0, 1.35, 6);
    lowerCrown.translate(0, 0.05, 0);
    const upperCrown = new THREE.ConeGeometry(0.72, 1.15, 6);
    upperCrown.rotateY(Math.PI / 6);
    upperCrown.translate(0, 0.72, 0);
    const trunk = new THREE.CylinderGeometry(0.16, 0.24, 0.6, 5);
    trunk.translate(0, -0.78, 0);

    const parts = [lowerCrown.toNonIndexed(), upperCrown.toNonIndexed(), trunk.toNonIndexed()];
    let totalVerts = 0;
    for (const p of parts) totalVerts += p.attributes.position.count;
    const posArr = new Float32Array(totalVerts * 3);
    const normArr = new Float32Array(totalVerts * 3);
    let offset = 0;
    for (const p of parts) {
      const pPos = p.attributes.position.array as Float32Array;
      const pNorm = p.attributes.normal.array as Float32Array;
      posArr.set(pPos, offset * 3);
      normArr.set(pNorm, offset * 3);
      offset += p.attributes.position.count;
      p.dispose();
    }
    lowerCrown.dispose();
    upperCrown.dispose();
    trunk.dispose();

    const treeGeo = new THREE.BufferGeometry();
    treeGeo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
    treeGeo.setAttribute('normal', new THREE.BufferAttribute(normArr, 3));

    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.9,
      metalness: 0.02,
      fog: false,
    });
    mat.customProgramCacheKey = () => 'tree-unified-atmo-v2';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uHazeColor = this.uHazeColor;
      shader.uniforms.uPrecipFog = this.uPrecipFog;
      shader.uniforms.uSnowCover = this.uSnowCover;
      shader.uniforms.uLightningFlash = this.uLightningFlash;
      shader.uniforms.uTime = this.uTime;
      shader.uniforms.uSunDir = this.uSunDir;
      shader.uniforms.uCloudMap = this.uCloudMap;
      shader.uniforms.uCloudDetailMap = this.uCloudDetailMap;
      shader.uniforms.uCloudWindOffset = this.uCloudWindOffset;
      shader.uniforms.uCloudDetailWindOffset = this.uCloudDetailWindOffset;
      shader.uniforms.uCloudCoverage = this.uCloudCoverage;
      shader.uniforms.uCloudShadowStrength = this.uCloudShadowStrength;
      shader.uniforms.uCloudShadowTint = this.uCloudShadowTint;
      shader.uniforms.uLocalShadowMix = this.uLocalShadowMix;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vTreeLocal;
varying vec3 vTreeRadialN;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vTreeLocal = position;
#ifdef USE_INSTANCING
  vTreeRadialN = normalize(instanceMatrix[3].xyz);
#else
  vTreeRadialN = vec3(0.0, 1.0, 0.0);
#endif`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uHazeColor;
uniform float uPrecipFog;
uniform float uSnowCover;
uniform float uLightningFlash;
uniform float uTime;
uniform vec3 uSunDir;
${CLOUD_SHADOW_GLSL_UNIFORMS}
varying vec3 vTreeLocal;
varying vec3 vTreeRadialN;
${CLOUD_SHADOW_GLSL_FUNCTIONS}`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  if (vTreeLocal.y < -0.52) {
    diffuseColor.rgb = vec3(0.24, 0.16, 0.11);
  } else {
    float crownBand = clamp((vTreeLocal.y + 0.6) / 1.9, 0.0, 1.0);
    diffuseColor.rgb *= (0.68 + 0.44 * crownBand);
    if (uSnowCover > 0.02) {
      float snowCap = smoothstep(0.32, 0.85, crownBand) * uSnowCover * 0.88;
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.89, 0.94), snowCap);
    }
  }
}`
        )
        .replace(
          '#include <opaque_fragment>',
          `{
  float tShadow = evaluateCloudShadowFactor(normalize(vTreeRadialN), 4.0, normalize(uSunDir), uTime);
  outgoingLight *= mix(vec3(1.0), uCloudShadowTint, tShadow * 0.88);
  outgoingLight += vec3(0.76, 0.86, 1.0) * (uLightningFlash * 0.16);
  float tDist = length(vViewPosition);
  float tNear = mix(14000.0, 4200.0, clamp(uPrecipFog, 0.0, 1.0));
  float tFar = mix(46000.0, 17500.0, clamp(uPrecipFog, 0.0, 1.0));
  float tLinear = smoothstep(tNear, tFar, tDist);
  float tOptical = 1.0 - exp(-max(0.0, tDist - tNear * 0.65) / mix(21000.0, 7500.0, clamp(uPrecipFog, 0.0, 1.0)));
  outgoingLight = mix(outgoingLight, uHazeColor, clamp(mix(tLinear, tOptical, 0.55) * 0.95, 0.0, 0.96));
}
#include <opaque_fragment>`
        );
    };
    const instanced = new THREE.InstancedMesh(treeGeo, mat, totalCount);
    instanced.name = 'instanced_airport_trees';
    instanced.frustumCulled = false;

    const dummy = new THREE.Object3D();
    const color = new THREE.Color();
    const up = new THREE.Vector3();
    const fwd = new THREE.Vector3();
    const right = new THREE.Vector3();
    const worldPos = new THREE.Vector3();
    const qApt = new THREE.Quaternion();
    const qYaw = new THREE.Quaternion();

    let idx = 0;
    for (let a = 0; a < this.airports.length; a++) {
      const apt = this.airports[a];
      const aptCenter = latLonToVector3(apt.lat, apt.lon, 0);
      up.copy(aptCenter).normalize();
      qApt.copy(buildSurfaceHeadingQuaternion(up, apt.runwayHeadingDeg));
      fwd.set(0, 0, -1).applyQuaternion(qApt);
      right.set(1, 0, 0).applyQuaternion(qApt);

      for (let t = 0; t < treesPerAirport; t++) {
        const s1 = hash2D(a * 131 + t, 2.1);
        const s2 = hash2D(a * 131 + t, 6.7);
        const s3 = hash2D(a * 131 + t, 9.9);
        const side = t % 2 === 0 ? 1 : -1;
        const lateral = side > 0 ? 410 + s1 * 1800 : -(160 + s1 * 1800);
        const along = (s2 - 0.5) * 5200;
        const rad = 4.6 + s3 * 5.8;
        const height = 8.5 + s3 * 12.5;

        worldPos
          .copy(aptCenter)
          .addScaledVector(right, lateral)
          .addScaledVector(fwd, along)
          .normalize();
        const tLat = Math.asin(Math.max(-1, Math.min(1, worldPos.y))) * THREE.MathUtils.RAD2DEG;
        const tLon = Math.atan2(-worldPos.z, worldPos.x) * THREE.MathUtils.RAD2DEG;
        const groundElev = sampleProceduralTerrainElevation(tLat, tLon, this.airports);
        worldPos.multiplyScalar(EARTH_RADIUS + groundElev + height * 0.44 - 0.6);
        dummy.position.copy(worldPos);
        qYaw.setFromAxisAngle(up, s1 * Math.PI * 2);
        dummy.quaternion.copy(qYaw).multiply(qApt);
        dummy.scale.set(rad, height * 0.55, rad);
        dummy.updateMatrix();
        instanced.setMatrixAt(idx, dummy.matrix);

        color.setRGB(0.14 + s1 * 0.08, 0.30 + s2 * 0.14, 0.12 + s3 * 0.06);
        instanced.setColorAt(idx, color);
        idx++;
      }
    }
    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    instanced.computeBoundingSphere();
    return instanced;
  }

  private buildVolumetricCloudClusterMesh(): THREE.InstancedMesh {
    const clusterCount = 46;
    const puffsPerCluster = 4;
    const total = clusterCount * puffsPerCluster;
    const puffGeo = new THREE.IcosahedronGeometry(1, 2);
    const mat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.96,
      metalness: 0.0,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      fog: false,
    });
    mat.customProgramCacheKey = () => 'volumetric-cumulus-puff-v3';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uCloudLitColor = this.uCloudLitColor;
      shader.uniforms.uCloudShadeColor = this.uCloudShadeColor;
      shader.uniforms.uCloudOpacity = this.uCloudOpacity;
      shader.uniforms.uHazeColor = this.uHazeColor;
      shader.uniforms.uPrecipFog = this.uPrecipFog;
      shader.uniforms.uLightningFlash = this.uLightningFlash;

      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
varying vec3 vPuffLocalPos;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vPuffLocalPos = position;`
        );

      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec3 uCloudLitColor;
uniform vec3 uCloudShadeColor;
uniform float uCloudOpacity;
uniform vec3 uHazeColor;
uniform float uPrecipFog;
uniform float uLightningFlash;
varying vec3 vPuffLocalPos;`
        )
        .replace(
          '#include <dithering_fragment>',
          `{
  // Volumetric soft puff rim feathering + sunlit cloud top / flat-base shading + horizon haze blend
  vec3 viewDir = normalize(vViewPosition);
  float facing = clamp(abs(dot(normalize(normal), viewDir)), 0.0, 1.0);
  float softEdge = pow(facing, 1.45);
  float verticalLit = smoothstep(-0.75, 0.75, vPuffLocalPos.y);
  vec3 volCol = mix(uCloudShadeColor, uCloudLitColor, verticalLit);
  volCol += vec3(0.68, 0.82, 1.0) * (uLightningFlash * 0.42);
  float cDist = length(vViewPosition);
  float cNear = mix(10000.0, 3500.0, clamp(uPrecipFog, 0.0, 1.0));
  float cFar = mix(38000.0, 15000.0, clamp(uPrecipFog, 0.0, 1.0));
  float cHaze = smoothstep(cNear, cFar, cDist);
  gl_FragColor.rgb = mix(mix(gl_FragColor.rgb, volCol, 0.80), uHazeColor, cHaze * 0.85);
  gl_FragColor.a *= softEdge * uCloudOpacity * (1.0 - cHaze * 0.65);
}
#include <dithering_fragment>`
        );
    };

    const instanced = new THREE.InstancedMesh(puffGeo, mat, total);
    instanced.name = 'volumetric_cumulus_clouds';
    instanced.frustumCulled = false;

    for (let c = 0; c < clusterCount; c++) {
      const ang = (c / clusterCount) * Math.PI * 2 + hash2D(c, 4.1) * 0.3;
      const dist = 4800 + hash2D(c, 8.7) * 35000;
      const baseEast = Math.cos(ang) * dist;
      const baseNorth = Math.sin(ang) * dist;
      const baseAlt = 1950 + hash2D(c, 12.3) * 2400;

      for (let p = 0; p < puffsPerCluster; p++) {
        const ox = (hash2D(c * 13 + p, 1.9) - 0.5) * 950;
        const oy = (hash2D(c * 13 + p, 3.3) - 0.5) * 950;
        const oz = (hash2D(c * 13 + p, 5.1) - 0.3) * 260;
        this.cloudBaseOffsets.push({
          east: baseEast + ox,
          north: baseNorth + oy,
          alt: baseAlt + oz,
          sx: 500 + hash2D(c + p, 7.2) * 760,
          sy: 190 + hash2D(c + p, 9.4) * 230,
          sz: 440 + hash2D(c + p, 11.1) * 680,
          rot: hash2D(c * 5 + p, 13.7) * Math.PI,
        });
      }
    }

    return instanced;
  }

  private repositionCloudsAround(latDeg: number, lonDeg: number) {
    const centerPos = latLonToVector3(latDeg, lonDeg, 0);
    const up = this._cloudUp.copy(centerPos).normalize();
    const north = this._cloudNorth.set(0, 1, 0).addScaledVector(up, -up.y);
    if (north.lengthSq() < 1e-6) north.set(0, 0, -1);
    else north.normalize();
    const east = this._cloudEast.crossVectors(north, up).normalize();
    const dummy = this._cloudDummy;
    const qBase = this._cloudQBase.setFromUnitVectors(this._tmpAxisY, up);
    const qYaw = this._cloudQYaw;
    const pos = this._cloudPos;

    // Wrap wind drift smoothly inside [-38km..+38km] local domain so puffs stay populated all around aircraft
    const wrapRange = 76000;
    const wrapHalf = 38000;
    const wrapCoord = (val: number) => {
      const m = ((val + wrapHalf) % wrapRange + wrapRange) % wrapRange - wrapHalf;
      return m;
    };

    for (let i = 0; i < this.cloudBaseOffsets.length; i++) {
      const c = this.cloudBaseOffsets[i];
      const eOff = wrapCoord(c.east + this.cloudWindDriftEast);
      const nOff = wrapCoord(c.north + this.cloudWindDriftNorth);
      pos
        .copy(centerPos)
        .addScaledVector(east, eOff)
        .addScaledVector(north, nOff)
        .normalize()
        .multiplyScalar(EARTH_RADIUS + c.alt);
      dummy.position.copy(pos);
      qYaw.setFromAxisAngle(up, c.rot);
      dummy.quaternion.copy(qYaw).multiply(qBase);
      dummy.scale.set(c.sx, c.sy, c.sz);
      dummy.updateMatrix();
      this.cloudPuffsMesh.setMatrixAt(i, dummy.matrix);
    }
    this.cloudPuffsMesh.instanceMatrix.needsUpdate = true;
    this.cloudPuffsMesh.computeBoundingSphere();
    this.cloudAnchorLat = latDeg;
    this.cloudAnchorLon = lonDeg;
  }

  private getMaxPendingTiles(): number {
    return this.dynamicMaxPendingTiles;
  }

  private enqueueTileLoad(
    slot: TerrainTileSlot | null,
    z: number,
    x: number,
    y: number,
    reqEpoch: number,
    slotKey: string,
    cacheKey: string,
    priority: number,
    onReady?: (tex: THREE.Texture, key: string) => void
  ) {
    if (this.queuedTileKeys.has(cacheKey)) {
      if (slot) {
        for (let i = 0; i < this.tileLoadQueue.length; i++) {
          const item = this.tileLoadQueue[i];
          if (item.cacheKey === cacheKey && item.epoch === reqEpoch) {
            item.slot = slot;
            if (priority < item.priority) item.priority = priority;
            if (onReady) item.onReady = onReady;
            break;
          }
        }
      }
      return;
    }
    this.queuedTileKeys.add(cacheKey);
    this.tileLoadQueue.push({
      slot,
      z,
      x,
      y,
      slotKey,
      cacheKey,
      epoch: reqEpoch,
      priority,
      onReady,
    });
  }

  private pumpTileLoadQueue() {
    if (this.disposed || this.activeMapSource === 'procedural_terrain') return;
    const maxPending = this.getMaxPendingTiles();
    if (this.tileLoadQueue.length === 0 || this.pendingKeys.size >= maxPending) return;

    this.tileLoadQueue.sort((a, b) => a.priority - b.priority);
    while (this.tileLoadQueue.length > 0 && this.pendingKeys.size < maxPending) {
      const next = this.tileLoadQueue.shift()!;
      this.queuedTileKeys.delete(next.cacheKey);
      if (next.epoch !== this.teleportEpoch) continue;
      if (next.slot && next.slot.currentKey !== next.slotKey) continue;
      this.attemptTileLoadWithFallback(
        0,
        next.z,
        next.x,
        next.y,
        next.slot,
        next.epoch,
        next.slotKey,
        next.onReady,
        next.priority
      );
    }
  }

  private probeWatermarkOrBlockedSource(
    sourceId: OpenMapSourceId,
    url: string,
    epoch: number
  ) {
    if (
      typeof document === 'undefined' ||
      typeof fetch !== 'function' ||
      this.probedTileSources.has(sourceId)
    ) {
      return;
    }
    this.probedTileSources.add(sourceId);
    void (async () => {
      try {
        const res = await fetch(url, { mode: 'cors' });
        if (this.disposed || epoch !== this.teleportEpoch) return;
        const etag = res.headers.get('etag') || '';
        const xBlocked = res.headers.get('x-blocked') || '';
        const blob = await res.blob();
        const isStaticBlockTile =
          !res.ok ||
          etag.includes('wm-') ||
          xBlocked.length > 0 ||
          (sourceId === 'carto_dark' && blob.size === 2513) ||
          (sourceId === 'carto_voyager' && blob.size === 2049) ||
          (sourceId === 'osm_standard' && blob.size === 6725);
        if (!isStaticBlockTile) return;

        this.blockedTileSources.add(sourceId);
        // Evict any cached watermark/blocked tiles from this provider
        for (const [k, entry] of this.tileCache.entries()) {
          if (k.startsWith(`${sourceId}:`)) {
            entry.texture.dispose();
            this.tileCache.delete(k);
          }
        }
        if (this.activeMapSource === sourceId) {
          this.teleportEpoch++;
          this.pendingKeys.clear();
          this.tileLoadQueue.length = 0;
          this.queuedTileKeys.clear();
          const allSlots = [...this.innerSlots, ...this.outerSlots];
          for (let i = 0; i < allSlots.length; i++) {
            const s = allSlots[i];
            if (!s.currentKey) continue;
            const parts = s.currentKey.split('/');
            if (parts.length !== 3) continue;
            const sz = Number(parts[0]);
            const sx = Number(parts[1]);
            const sy = Number(parts[2]);
            if (Number.isFinite(sz) && Number.isFinite(sx) && Number.isFinite(sy)) {
              this.requestTileTexture(s, sz, sx, sy, i < 25 ? i * 0.2 : 20 + (i - 25) * 0.2);
            }
          }
          this.pumpTileLoadQueue();
        }
      } catch {
        // Ignore network/CORS errors during optional watermark probe; TextureLoader handles normal retry
      }
    })();
  }

  private attemptTileLoadWithFallback(
    chainIndex: number,
    z: number,
    x: number,
    y: number,
    slot: TerrainTileSlot | null,
    reqEpoch: number,
    slotKey: string,
    onReady?: (tex: THREE.Texture, key: string) => void,
    priority: number = 50
  ) {
    if (this.disposed || reqEpoch !== this.teleportEpoch) return;
    const sourceId = this.mapFallbackChain[chainIndex];
    if (!sourceId || sourceId === 'procedural_terrain') {
      this.pumpTileLoadQueue();
      return;
    }

    const activeAbMode = this.abTracker.getMode();
    if (
      activeAbMode === 'custom_api' &&
      chainIndex > 0 &&
      isBuiltInSatelliteSourceId(sourceId)
    ) {
      // Keep custom_api strictly isolated: never silently substitute built-in satellite sources
      this.attemptTileLoadWithFallback(
        chainIndex + 1,
        z,
        x,
        y,
        slot,
        reqEpoch,
        slotKey,
        onReady,
        priority
      );
      return;
    }

    if (this.blockedTileSources.has(sourceId)) {
      this.attemptTileLoadWithFallback(
        chainIndex + 1,
        z,
        x,
        y,
        slot,
        reqEpoch,
        slotKey,
        onReady,
        priority
      );
      return;
    }

    const route = resolveSatelliteTileRoute({
      abMode: activeAbMode,
      sourceId,
      z,
      x,
      y,
      builtInUrl: getMapSourceUrl(sourceId, z, x, y),
    });
    const url = route.url;
    if (!url) {
      if (route.armUsed === 'custom_api') {
        const errMsg = route.error || '自申請衛星圖磚 API 未設定';
        this.abTracker.recordTileLoadFailure('custom_api', false, errMsg);
        this.pushMapDiagLog(errMsg);
      }
      this.attemptTileLoadWithFallback(
        chainIndex + 1,
        z,
        x,
        y,
        slot,
        reqEpoch,
        slotKey,
        onReady,
        priority
      );
      return;
    }

    const cacheKey = this.getTileCacheKey(sourceId, `${z}/${x}/${y}`);
    const existing = this.tileCache.get(cacheKey);
    if (existing) {
      existing.lastUsed = this.frameStamp;
      if (route.armUsed !== 'non_satellite' && slot === null) {
        this.abTracker.recordCacheLookup(route.armUsed, true);
      }
      if (slot && slot.currentKey === slotKey) {
        slot.targetSatLoaded = 1.0;
        if (slot.mesh.material.map !== existing.texture) {
          slot.mesh.material.map = existing.texture;
          slot.mesh.material.needsUpdate = true;
        }
      }
      onReady?.(existing.texture, cacheKey);
      return;
    }

    if (this.pendingKeys.has(cacheKey)) return;
    const maxPending = this.getMaxPendingTiles();
    const skippedBlockedPrev =
      chainIndex > 0 && this.blockedTileSources.has(this.mapFallbackChain[chainIndex - 1]);
    if ((chainIndex === 0 || skippedBlockedPrev) && this.pendingKeys.size >= maxPending) {
      this.enqueueTileLoad(slot, z, x, y, reqEpoch, slotKey, cacheKey, priority, onReady);
      return;
    }
    this.pendingKeys.add(cacheKey);

    if (
      sourceId === 'carto_dark' ||
      sourceId === 'carto_voyager' ||
      sourceId === 'osm_standard'
    ) {
      this.probeWatermarkOrBlockedSource(sourceId, url, reqEpoch);
    }

    const loadStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const timeoutMs =
      route.armUsed === 'custom_api'
        ? Math.max(1500, this.abTracker.getSnapshot().customConfig.timeoutMs)
        : 8000;
    let settled = false;
    const timeoutTimer =
      typeof window !== 'undefined'
        ? window.setTimeout(() => {
            if (settled) return;
            settled = true;
            this.pendingKeys.delete(cacheKey);
            this.tileLoadErrors++;
            if (route.armUsed !== 'non_satellite') {
              this.abTracker.recordTileLoadFailure(
                route.armUsed,
                true,
                route.armUsed === 'custom_api'
                  ? `自申請 API 圖磚逾時（>${timeoutMs}ms）`
                  : '內建衛星圖磚逾時'
              );
            }
            this.attemptTileLoadWithFallback(
              chainIndex + 1,
              z,
              x,
              y,
              slot,
              reqEpoch,
              slotKey,
              onReady,
              priority
            );
          }, timeoutMs)
        : null;

    this.textureLoader.load(
      url,
      (tex) => {
        if (settled) {
          tex.dispose();
          return;
        }
        settled = true;
        if (timeoutTimer !== null && typeof window !== 'undefined') {
          window.clearTimeout(timeoutTimer);
        }
        this.pendingKeys.delete(cacheKey);
        if (this.disposed || reqEpoch !== this.teleportEpoch) {
          tex.dispose();
          this.pumpTileLoadQueue();
          return;
        }
        if (this.blockedTileSources.has(sourceId)) {
          tex.dispose();
          this.attemptTileLoadWithFallback(
            chainIndex + 1,
            z,
            x,
            y,
            slot,
            reqEpoch,
            slotKey,
            onReady,
            priority
          );
          return;
        }
        const elapsedMs =
          (typeof performance !== 'undefined' ? performance.now() : Date.now()) - loadStartMs;
        if (route.armUsed !== 'non_satellite') {
          this.abTracker.recordTileLoadSuccess(route.armUsed, elapsedMs);
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.generateMipmaps = true;
        tex.minFilter = THREE.LinearMipmapLinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.anisotropy = this.maxAnisotropy;

        this.tileCache.set(cacheKey, { key: cacheKey, texture: tex, lastUsed: this.frameStamp });
        this.evictOldestIfNeeded();

        if (chainIndex > 0 && this.lastFallbackTriggerSource !== sourceId) {
          this.lastFallbackTriggerSource = sourceId;
          this.onMapFallbackCallback?.({
            failedSource: this.mapFallbackChain[0],
            fallbackSource: sourceId,
          });
        }

        if (slot && slot.currentKey === slotKey) {
          slot.targetSatLoaded = 1.0;
          slot.mesh.material.map = tex;
          slot.mesh.material.needsUpdate = true;
        }
        onReady?.(tex, cacheKey);
        this.pumpTileLoadQueue();
      },
      undefined,
      () => {
        if (settled) return;
        settled = true;
        if (timeoutTimer !== null && typeof window !== 'undefined') {
          window.clearTimeout(timeoutTimer);
        }
        this.pendingKeys.delete(cacheKey);
        this.tileLoadErrors++;
        if (route.armUsed !== 'non_satellite') {
          this.abTracker.recordTileLoadFailure(
            route.armUsed,
            false,
            route.armUsed === 'custom_api'
              ? '自申請 API 圖磚載入失敗（請檢查 URL / 金鑰 / CORS）'
              : '內建衛星圖磚載入失敗'
          );
        }
        this.attemptTileLoadWithFallback(
          chainIndex + 1,
          z,
          x,
          y,
          slot,
          reqEpoch,
          slotKey,
          onReady,
          priority
        );
      }
    );
  }

  private loadTileToCache(
    z: number,
    x: number,
    y: number,
    onReady?: (tex: THREE.Texture, key: string) => void
  ) {
    if (this.activeMapSource === 'procedural_terrain') return;
    const slotKey = `${z}/${x}/${y}`;
    const cacheKey = this.getTileCacheKey(this.activeMapSource, slotKey);
    if (this.tileCache.has(cacheKey) || this.pendingKeys.has(cacheKey)) return;
    if (isBuiltInSatelliteSourceId(this.activeMapSource)) {
      this.abTracker.recordCacheLookup(this.abTracker.getMode(), false);
    }
    this.attemptTileLoadWithFallback(0, z, x, y, null, this.teleportEpoch, slotKey, onReady, 40);
  }

  private prefetchForwardTiles(
    z: number,
    centerX: number,
    centerY: number,
    headingDeg: number,
    speedMs: number
  ) {
    if (this.activeMapSource === 'procedural_terrain') return;
    const ahead = computeForwardPrefetchCoords(z, centerX, centerY, headingDeg, speedMs);
    const isSat = isBuiltInSatelliteSourceId(this.activeMapSource);
    for (let i = 0; i < ahead.length; i++) {
      const t = ahead[i];
      const key = this.getTileCacheKey(this.activeMapSource, `${t.z}/${t.x}/${t.y}`);
      const cached = this.tileCache.get(key);
      if (cached) {
        cached.lastUsed = this.frameStamp;
        if (isSat) this.abTracker.recordCacheLookup(this.abTracker.getMode(), true);
      } else {
        this.loadTileToCache(t.z, t.x, t.y);
      }
    }
  }

  private requestTileTexture(
    slot: TerrainTileSlot,
    z: number,
    x: number,
    y: number,
    priority: number = 10
  ) {
    const slotKey = `${z}/${x}/${y}`;
    if (this.activeMapSource === 'procedural_terrain') {
      slot.targetSatLoaded = 0.0;
      slot.mesh.material.userData.uSatLoaded.value = 0.0;
      if (slot.mesh.material.map !== this.fallbackTexture) {
        slot.mesh.material.map = this.fallbackTexture;
        slot.mesh.material.needsUpdate = true;
      }
      return;
    }

    const isSat = isBuiltInSatelliteSourceId(this.activeMapSource);
    const cacheKey = this.getTileCacheKey(this.activeMapSource, slotKey);
    const cached = this.tileCache.get(cacheKey);
    if (cached) {
      cached.lastUsed = this.frameStamp;
      if (isSat) this.abTracker.recordCacheLookup(this.abTracker.getMode(), true);
      slot.targetSatLoaded = 1.0;
      if (slot.mesh.material.userData.uSatLoaded.value < 0.4) {
        slot.mesh.material.userData.uSatLoaded.value = 0.75;
      }
      if (slot.mesh.material.map !== cached.texture) {
        slot.mesh.material.map = cached.texture;
        slot.mesh.material.needsUpdate = true;
      }
      return;
    }
    if (isSat) this.abTracker.recordCacheLookup(this.abTracker.getMode(), false);

    // Use immediate procedural fallback while open-source tile streams in and cross-fade smoothly on completion
    slot.targetSatLoaded = 0.0;
    slot.mesh.material.userData.uSatLoaded.value = 0.0;
    if (slot.mesh.material.map !== this.fallbackTexture) {
      slot.mesh.material.map = this.fallbackTexture;
      slot.mesh.material.needsUpdate = true;
    }

    this.attemptTileLoadWithFallback(0, z, x, y, slot, this.teleportEpoch, slotKey, undefined, priority);
  }

  private evictOldestIfNeeded(): number {
    if (this.tileCache.size <= this.maxCacheSize) return 0;
    const activeKeys = new Set<string>();
    const activeTextures = new Set<THREE.Texture>();
    for (let i = 0; i < this.innerSlots.length; i++) {
      if (this.innerSlots[i].currentKey) {
        activeKeys.add(this.getTileCacheKey(this.activeMapSource, this.innerSlots[i].currentKey));
      }
      const tex = this.innerSlots[i].mesh.material.map;
      if (tex && tex !== this.fallbackTexture) {
        activeTextures.add(tex);
      }
    }
    for (let i = 0; i < this.outerSlots.length; i++) {
      if (this.outerSlots[i].currentKey) {
        activeKeys.add(this.getTileCacheKey(this.activeMapSource, this.outerSlots[i].currentKey));
      }
      const tex = this.outerSlots[i].mesh.material.map;
      if (tex && tex !== this.fallbackTexture) {
        activeTextures.add(tex);
      }
    }

    let evicted = 0;
    while (this.tileCache.size > this.maxCacheSize) {
      let oldestKey: string | null = null;
      let oldestStamp = Infinity;
      for (const [k, entry] of this.tileCache.entries()) {
        if (activeKeys.has(k) || activeTextures.has(entry.texture)) continue;
        if (entry.lastUsed < oldestStamp) {
          oldestStamp = entry.lastUsed;
          oldestKey = k;
        }
      }
      if (!oldestKey) break;
      const old = this.tileCache.get(oldestKey);
      old?.texture.dispose();
      this.tileCache.delete(oldestKey);
      evicted++;
      this.evictedOutOfRangeCount++;
    }
    return evicted;
  }

  /**
   * Actively evicts cached tiles and cancels queued tile downloads that are outside
   * the active flight corridor (e.g. > 4 tiles away from aircraft in zoom-13/zoom-11).
   * Frees GPU texture memory immediately instead of waiting for cache overflow.
   */
  public evictOutOfRangeTiles(centerLat: number, centerLon: number): number {
    if (this.tileCache.size <= 25) return 0;
    const n13 = 1 << 13;
    const n11 = 1 << 11;
    const center13 = latLonToTileXY(centerLat, centerLon, 13);
    const center11 = latLonToTileXY(centerLat, centerLon, 11);

    const activeKeys = new Set<string>();
    const activeTextures = new Set<THREE.Texture>();
    for (let i = 0; i < this.innerSlots.length; i++) {
      if (this.innerSlots[i].currentKey) {
        activeKeys.add(this.getTileCacheKey(this.activeMapSource, this.innerSlots[i].currentKey));
      }
      const tex = this.innerSlots[i].mesh.material.map;
      if (tex && tex !== this.fallbackTexture) {
        activeTextures.add(tex);
      }
    }
    for (let i = 0; i < this.outerSlots.length; i++) {
      if (this.outerSlots[i].currentKey) {
        activeKeys.add(this.getTileCacheKey(this.activeMapSource, this.outerSlots[i].currentKey));
      }
      const tex = this.outerSlots[i].mesh.material.map;
      if (tex && tex !== this.fallbackTexture) {
        activeTextures.add(tex);
      }
    }

    let evicted = 0;
    const toRemove: string[] = [];

    for (const [k, entry] of this.tileCache.entries()) {
      if (activeKeys.has(k) || activeTextures.has(entry.texture)) continue;
      const colonIdx = k.lastIndexOf(':');
      const tilePart = colonIdx >= 0 ? k.slice(colonIdx + 1) : k;
      const parts = tilePart.split('/');
      if (parts.length !== 3) continue;
      const z = Number(parts[0]);
      const x = Number(parts[1]);
      const y = Number(parts[2]);
      if (!Number.isFinite(z) || !Number.isFinite(x) || !Number.isFinite(y)) continue;

      if (z === 13) {
        let dx = Math.abs(x - center13.x);
        if (dx > n13 / 2) dx = n13 - dx;
        const dy = Math.abs(y - center13.y);
        if (Math.max(dx, dy) > 4) {
          toRemove.push(k);
        }
      } else if (z === 11) {
        let dx = Math.abs(x - center11.x);
        if (dx > n11 / 2) dx = n11 - dx;
        const dy = Math.abs(y - center11.y);
        if (Math.max(dx, dy) > 4) {
          toRemove.push(k);
        }
      }
    }

    for (let i = 0; i < toRemove.length; i++) {
      const k = toRemove[i];
      const entry = this.tileCache.get(k);
      entry?.texture.dispose();
      this.tileCache.delete(k);
      evicted++;
      this.evictedOutOfRangeCount++;
    }

    // Prune stale out-of-range requests from download queue
    if (this.tileLoadQueue.length > 0) {
      for (let i = this.tileLoadQueue.length - 1; i >= 0; i--) {
        const item = this.tileLoadQueue[i];
        if (item.z === 13) {
          let dx = Math.abs(item.x - center13.x);
          if (dx > n13 / 2) dx = n13 - dx;
          const dy = Math.abs(item.y - center13.y);
          if (Math.max(dx, dy) > 4) {
            this.queuedTileKeys.delete(item.cacheKey);
            this.tileLoadQueue.splice(i, 1);
          }
        }
      }
    }

    if (evicted > 0) {
      this.pushMapDiagLog(
        `清理離區 ${evicted} 張瓦片 (剩 ${this.tileCache.size}/${this.maxCacheSize})`,
        evicted >= 4
      );
    }

    return evicted;
  }

  private recordUpdateMetrics(durationMs: number, dt: number) {
    this.lastUpdateDurationMs = durationMs;
    this.smoothedUpdateDurationMs =
      this.smoothedUpdateDurationMs === 0
        ? durationMs
        : this.smoothedUpdateDurationMs * 0.92 + durationMs * 0.08;
    const dtMs = Math.max(1, dt * 1000);
    this.smoothedFrameDtMs = this.smoothedFrameDtMs * 0.92 + dtMs * 0.08;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this.rebuildsWindowStartMs === 0) {
      this.rebuildsWindowStartMs = now;
    } else if (now - this.rebuildsWindowStartMs >= 1000) {
      this.rebuildsLastSec = this.rebuildsCounterWindow;
      this.rebuildsCounterWindow = 0;
      this.rebuildsWindowStartMs = now;
    }

    if (this.frameStamp - this.lastDiagConsoleFrame >= 300) {
      this.lastDiagConsoleFrame = this.frameStamp;
      const ratio = Math.min(
        100,
        Math.max(0, (this.smoothedUpdateDurationMs / Math.max(1, this.smoothedFrameDtMs)) * 100)
      );
      this.pushMapDiagLog(
        `網格:${this.innerSlots.length + this.outerSlots.length} 快取:${this.tileCache.size}/${this.maxCacheSize} 載入:${this.pendingKeys.size}/${this.dynamicMaxPendingTiles} 耗時:${this.smoothedUpdateDurationMs.toFixed(2)}ms(${ratio.toFixed(1)}%) 節流:${this.throttledFramesCount}`,
        true
      );
    }
  }

  private rebuildSlotGeometry(
    slot: TerrainTileSlot,
    z: number,
    x: number,
    y: number,
    isInner: boolean,
    forceRebuild: boolean = false,
    priority: number = 10
  ) {
    const n = 1 << z;
    const wrappedX = ((x % n) + n) % n;
    const clampedY = Math.max(0, Math.min(n - 1, y));
    const key = `${z}/${wrappedX}/${clampedY}`;
    const sameTileKey = slot.currentKey === key;
    if (sameTileKey && !forceRebuild && slot.segs === slot.targetSegs) return;

    if (slot.segs !== slot.targetSegs) {
      const nextSegs = Math.max(4, Math.round(slot.targetSegs));
      const newGeo = new THREE.PlaneGeometry(1, 1, nextSegs, nextSegs);
      const nextVertCount = (nextSegs + 1) * (nextSegs + 1);
      newGeo.setAttribute(
        'aTerrainData',
        new THREE.BufferAttribute(new Float32Array(nextVertCount * 2), 2)
      );
      newGeo.setAttribute(
        'aGeoCoord',
        new THREE.BufferAttribute(new Float32Array(nextVertCount * 2), 2)
      );
      const oldGeo = slot.mesh.geometry;
      slot.mesh.geometry = newGeo;
      oldGeo.dispose();
      slot.segs = nextSegs;
    }

    const bounds = tileXYToBounds(z, wrappedX, clampedY);
    const centerLat = (bounds.north + bounds.south) * 0.5;
    const centerLon = (bounds.west + bounds.east) * 0.5;
    slot.tileOrigin.copy(latLonToVector3(centerLat, centerLon, 0));
    slot.mesh.material.userData.uTileOrigin.value.copy(slot.tileOrigin);
    slot.mesh.material.userData.uTileModOrigin.value.set(
      ((slot.tileOrigin.x % 256) + 256) % 256,
      ((slot.tileOrigin.y % 256) + 256) % 256,
      ((slot.tileOrigin.z % 256) + 256) % 256
    );

    const ox = slot.tileOrigin.x;
    const oy = slot.tileOrigin.y;
    const oz = slot.tileOrigin.z;

    const geo = slot.mesh.geometry;
    const posAttr = geo.attributes.position as THREE.BufferAttribute;
    const normAttr = geo.attributes.normal as THREE.BufferAttribute;
    const uvAttr = geo.attributes.uv as THREE.BufferAttribute;
    const terrainAttr = geo.attributes.aTerrainData as THREE.BufferAttribute;
    const geoCoordAttr = geo.attributes.aGeoCoord as THREE.BufferAttribute;
    const segs = slot.segs;
    const cols = segs + 1;

    for (let iy = 0; iy < cols; iy++) {
      const v = 1 - iy / segs; // North (1) to South (0)
      const lat = bounds.south + v * (bounds.north - bounds.south);
      const phi = (90 - lat) * THREE.MathUtils.DEG2RAD;
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);

      for (let ix = 0; ix < cols; ix++) {
        const u = ix / segs; // West (0) to East (1)
        const lon = bounds.west + u * (bounds.east - bounds.west);
        const theta = (lon + 180) * THREE.MathUtils.DEG2RAD;

        const nx = -(sinPhi * Math.cos(theta));
        const ny = cosPhi;
        const nz = sinPhi * Math.sin(theta);

        // LOD 0 follows exact elevation; LOD 1 sits lower (-8.0m) with polygonOffset + inner-bounds discard to prevent shoreline Z-fighting
        const biome = this.sampleTerrainBiome(lat, lon);
        const elev = isInner ? biome.elev : biome.elev - 8.0;

        const r = EARTH_RADIUS + elev;
        const idx = iy * cols + ix;
        // Store coordinates relative to tileOrigin in Float32 for sub-millimeter precision near tires
        posAttr.setXYZ(idx, nx * r - ox, ny * r - oy, nz * r - oz);
        normAttr.setXYZ(idx, nx, ny, nz);
        uvAttr.setXY(idx, u, v);
        terrainAttr.setXY(idx, biome.elev, biome.landFactor);
        geoCoordAttr.setXY(idx, lat, lon);
      }
    }

    posAttr.needsUpdate = true;
    uvAttr.needsUpdate = true;
    terrainAttr.needsUpdate = true;
    geoCoordAttr.needsUpdate = true;
    geo.computeVertexNormals();

    // Seam-free tile-border normals: compute exact central-difference tangent normals on perimeter vertices
    // so adjacent zoom tiles share identical hill-shading across boundaries without crease artifacts
    const dLat = (bounds.north - bounds.south) / segs;
    const dLon = (bounds.east - bounds.west) / segs;
    const latStepM = dLat * THREE.MathUtils.DEG2RAD * EARTH_RADIUS;
    const tmpNormal = this._slotNormal;
    const tmpEast = this._slotEast;
    const tmpNorth = this._slotNorth;
    const tmpUp = this._slotUp;
    for (let iy = 0; iy < cols; iy++) {
      for (let ix = 0; ix < cols; ix++) {
        if (ix > 0 && ix < segs && iy > 0 && iy < segs) continue;
        const v = 1 - iy / segs;
        const u = ix / segs;
        const lat = bounds.south + v * (bounds.north - bounds.south);
        const lon = bounds.west + u * (bounds.east - bounds.west);
        const phi = (90 - lat) * THREE.MathUtils.DEG2RAD;
        const theta = (lon + 180) * THREE.MathUtils.DEG2RAD;
        const sinPhi = Math.sin(phi);
        tmpUp.set(-(sinPhi * Math.cos(theta)), Math.cos(phi), sinPhi * Math.sin(theta)).normalize();
        tmpNorth.set(0, 1, 0).addScaledVector(tmpUp, -tmpUp.y);
        if (tmpNorth.lengthSq() < 1e-6) tmpNorth.set(0, 0, -1);
        else tmpNorth.normalize();
        tmpEast.crossVectors(tmpNorth, tmpUp).normalize();

        const lonStepM = Math.max(5.0, dLon * THREE.MathUtils.DEG2RAD * EARTH_RADIUS * Math.max(0.2, sinPhi));
        const hE = this.sampleTerrainElevation(lat, lon + dLon);
        const hW = this.sampleTerrainElevation(lat, lon - dLon);
        const hN = this.sampleTerrainElevation(lat + dLat, lon);
        const hS = this.sampleTerrainElevation(lat - dLat, lon);
        const dhde = (hE - hW) / (2 * lonStepM);
        const dhdn = (hN - hS) / (2 * Math.max(5.0, latStepM));

        tmpNormal.copy(tmpUp).addScaledVector(tmpEast, -dhde).addScaledVector(tmpNorth, -dhdn).normalize();
        const idx = iy * cols + ix;
        normAttr.setXYZ(idx, tmpNormal.x, tmpNormal.y, tmpNormal.z);
      }
    }
    normAttr.needsUpdate = true;
    geo.computeBoundingSphere();
    slot.currentKey = key;
    this.rebuildsCounterWindow++;
    this.totalRebuildCount++;
    if (!sameTileKey) {
      this.requestTileTexture(slot, z, wrappedX, clampedY, priority);
    }
  }

  private scheduleSlotGrid(
    slots: TerrainTileSlot[],
    z: number,
    centerX: number,
    centerY: number,
    isInner: boolean,
    halfSpan: number = 2,
    headingDeg: number = 0,
    speedMs: number = 0
  ) {
    const n = 1 << z;
    const targets: { key: string; x: number; y: number; priority: number }[] = [];
    for (let dy = -halfSpan; dy <= halfSpan; dy++) {
      for (let dx = -halfSpan; dx <= halfSpan; dx++) {
        const wrappedX = (((centerX + dx) % n) + n) % n;
        const clampedY = Math.max(0, Math.min(n - 1, centerY + dy));
        const key = `${z}/${wrappedX}/${clampedY}`;
        const priority = computeTileStreamPriority(dx, dy, isInner, headingDeg, speedMs);
        targets.push({ key, x: wrappedX, y: clampedY, priority });
      }
    }

    // Keep tiles already loaded in slots so horizontal crossings only rebuild new edge tiles
    const targetKeys = new Set(targets.map((t) => t.key));
    const reusableSlots: TerrainTileSlot[] = [];
    const satisfiedKeys = new Set<string>();
    for (const slot of slots) {
      if (slot.currentKey && targetKeys.has(slot.currentKey) && !satisfiedKeys.has(slot.currentKey)) {
        satisfiedKeys.add(slot.currentKey);
      } else {
        reusableSlots.push(slot);
      }
    }

    // Remove stale queued work for slots about to be reassigned
    for (let i = this.rebuildQueue.length - 1; i >= 0; i--) {
      if (this.rebuildQueue[i].isInner === isInner) {
        this.rebuildQueue.splice(i, 1);
      }
    }

    const pendingTargets = targets
      .filter((t) => !satisfiedKeys.has(t.key))
      .sort((a, b) => a.priority - b.priority);

    for (let i = 0; i < pendingTargets.length && i < reusableSlots.length; i++) {
      const t = pendingTargets[i];
      this.rebuildQueue.push({
        slot: reusableSlots[i],
        z,
        x: t.x,
        y: t.y,
        isInner,
        priority: t.priority,
      });
    }
    this.rebuildQueue.sort((a, b) => a.priority - b.priority);
  }

  public update(
    latDeg: number,
    lonDeg: number,
    originPos: THREE.Vector3,
    visible: boolean,
    env?: GeoTerrainUpdateEnv
  ) {
    this.group.visible = visible;
    if (!visible) return;

    this.frameStamp++;
    const stepDt = Math.max(0.004, Math.min(0.1, env?.dt ?? 0.016));
    const headingDeg = env?.headingDeg ?? 0;
    const speedMs = env?.speedMs ?? 0;

    if (env) {
      if (env.elapsedSec !== undefined) this.uTime.value = env.elapsedSec;
      if (env.sunDir) this.uSunDir.value.copy(env.sunDir).normalize();

      this.uWetness.value = Math.max(0, Math.min(1, env.wetness ?? 0));
      this.uSnowCover.value = Math.max(0, Math.min(1, env.snowCover ?? 0));
      this.uOvercastFactor.value = Math.max(0, Math.min(1, env.overcastDim ?? 0));
      this.uPrecipFog.value = Math.max(0, Math.min(1, env.precipFogFactor ?? 0));
      this.uLightningFlash.value = Math.max(0, Math.min(1, env.lightningFlash ?? 0));

      const tod = env.timeOfDay ?? 'noon';
      this._tmpUp.copy(originPos).normalize();
      const litState =
        env.lightingState ??
        computeAtmosphereLightingState({
          earthUp: this._tmpUp,
          timeOfDay: tod,
          cloudDensity: env.cloudDensity ?? 0.35,
          overcastDim: this.uOvercastFactor.value,
          stormDarkness: env.stormDarkness ?? 0,
          snowCover: this.uSnowCover.value,
          precipFogFactor: this.uPrecipFog.value,
          lightningFlash: this.uLightningFlash.value,
        });

      this.uHazeColor.value.set(litState.hazeColorHex);
      this.uSkyReflectColor.value.set(litState.midSkyColorHex);
      this.uCloudLitColor.value.set(litState.cloudLitColorHex);
      this.uCloudShadeColor.value.set(litState.cloudShadeColorHex);
      this.uNightIntensity.value = litState.nightFactor;
      this.uWindVec.value.set(env.windEastMs ?? 6.0, env.windNorthMs ?? 3.0);
      this.uCloudOpacity.value = tod === 'night' ? 0.35 : tod === 'sunset' ? 0.80 : 0.85;

      const density = env.cloudDensity;
      if (density !== undefined) {
        const clampedDensity = Math.max(0, Math.min(1, density));
        this.cloudPuffsMesh.visible = false;
        this.uCloudOpacity.value *= 0.14 + clampedDensity * 1.15;
      } else {
        this.cloudPuffsMesh.visible = false;
      }
      const stormDark = Math.max(0, Math.min(1, env.stormDarkness ?? 0));
      const flashVal = this.uLightningFlash.value;
      if (env.dt && (env.windEastMs || env.windNorthMs)) {
        const dtClamped = Math.max(0, Math.min(0.25, env.dt));
        this.cloudWindDriftEast += (env.windEastMs ?? 0) * dtClamped * 1.35;
        this.cloudWindDriftNorth += (env.windNorthMs ?? 0) * dtClamped * 1.35;
      }

      if (env.cloudWindUv) {
        this.uCloudWindOffset.value.set(env.cloudWindUv.u, env.cloudWindUv.v);
      }
      if (env.cloudDetailWindUv) {
        this.localDetailWindUv = env.cloudDetailWindUv;
      } else if (env.dt && (env.windEastMs || env.windNorthMs)) {
        this.localDetailWindUv = accumulateMesoscaleCloudWindUv(
          this.localDetailWindUv,
          env.windEastMs ?? 0,
          env.windNorthMs ?? 0,
          env.dt
        );
      }
      this.uCloudDetailWindOffset.value.set(this.localDetailWindUv.u, this.localDetailWindUv.v);
      this.uCloudCoverage.value = Math.max(0, Math.min(1, env.cloudDensity ?? 0.35));

      const shadowCfg = computeCloudShadowStrength({
        cloudDensity: this.uCloudCoverage.value,
        overcastDim: this.uOvercastFactor.value,
        stormDarkness: stormDark,
        lightningFlash: flashVal,
        timeOfDay: tod,
        sunElevationCos: env.sunElevationCos ?? litState.sunElevationCos,
      });
      this.uCloudShadowStrength.value = shadowCfg.shadowStrength;
      this.uCloudShadowTint.value.set(shadowCfg.shadowTintHex);
    }

    const updateStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const nowMs = updateStartMs;
    const innerCenter = latLonToTileXY(latDeg, lonDeg, 13);
    const innerCenterKey = `13/${innerCenter.x}/${innerCenter.y}`;
    const cosLat = Math.max(0.1, Math.cos((latDeg * Math.PI) / 180));
    const distSinceLastCheckMeters = Number.isFinite(this.lastScheduledLat)
      ? Math.hypot(
          (latDeg - this.lastScheduledLat) * 111320,
          (lonDeg - this.lastScheduledLon) * 111320 * cosLat
        )
      : Infinity;
    const timeSinceLastCheckMs = nowMs - this.lastScheduledTimeMs;

    const canThrottleReschedule =
      this.hasInitialPopulate &&
      this.fastTeleportBoostFrames === 0 &&
      this.rebuildQueue.length === 0 &&
      innerCenterKey === this.lastInnerKey &&
      distSinceLastCheckMeters < 35 &&
      timeSinceLastCheckMs < 75;

    if (canThrottleReschedule) {
      this.throttledFramesCount++;
    } else {
      this.lastScheduledLat = latDeg;
      this.lastScheduledLon = lonDeg;
      this.lastScheduledTimeMs = nowMs;

      if (innerCenterKey !== this.lastInnerKey || this.frameStamp % 120 === 0) {
        this.evictOutOfRangeTiles(latDeg, lonDeg);
      }

      if (innerCenterKey !== this.lastInnerKey) {
        if (
          this.lastInnerCoord &&
          (Math.abs(innerCenter.x - this.lastInnerCoord.x) >= 3 ||
            Math.abs(innerCenter.y - this.lastInnerCoord.y) >= 3)
        ) {
          this.fastTeleportBoostFrames = 4;
          this.teleportEpoch++;
          this.pendingKeys.clear();
          this.tileLoadQueue.length = 0;
          this.queuedTileKeys.clear();
        }
        this.lastInnerCoord = innerCenter;
        this.lastInnerKey = innerCenterKey;

        // Update outer-skirt fragment discard footprint to match the active 5x5 zoom-13 inner grid (with ~55m overlap skirt)
        const n13 = 1 << 13;
        const westX = (((innerCenter.x - 2) % n13) + n13) % n13;
        const eastX = (((innerCenter.x + 2) % n13) + n13) % n13;
        const northY = Math.max(0, Math.min(n13 - 1, innerCenter.y - 2));
        const southY = Math.max(0, Math.min(n13 - 1, innerCenter.y + 2));
        const northBounds = tileXYToBounds(13, innerCenter.x, northY);
        const southBounds = tileXYToBounds(13, innerCenter.x, southY);
        const westBounds = tileXYToBounds(13, westX, innerCenter.y);
        const eastBounds = tileXYToBounds(13, eastX, innerCenter.y);
        const skirtShrinkDeg = 0.0005;
        let lonSpan = eastBounds.east - westBounds.west;
        if (lonSpan < 0) lonSpan += 360;
        let spanCenterLon = westBounds.west + lonSpan * 0.5;
        if (spanCenterLon > 180) spanCenterLon -= 360;
        this.uInnerLatBounds.value.set(
          southBounds.south + skirtShrinkDeg,
          northBounds.north - skirtShrinkDeg
        );
        this.uInnerLonSpan.value.set(
          spanCenterLon,
          Math.max(0, lonSpan * 0.5 - skirtShrinkDeg)
        );

        this.demManager.prefetchAround(latDeg, lonDeg, 1);
        this.scheduleSlotGrid(
          this.innerSlots,
          13,
          innerCenter.x,
          innerCenter.y,
          true,
          2,
          headingDeg,
          speedMs
        );
        if (
          (this.dynamicMaxPendingTiles > 2 || speedMs >= 160) &&
          this.pendingKeys.size < this.dynamicMaxPendingTiles &&
          this.tileLoadQueue.length === 0
        ) {
          this.prefetchForwardTiles(13, innerCenter.x, innerCenter.y, headingDeg, speedMs);
        }
      } else if (this.frameStamp % this.demPrefetchIntervalFrames === 0) {
        this.demManager.prefetchAround(latDeg, lonDeg, 1);
        if (
          speedMs >= (this.dynamicMaxPendingTiles <= 2 ? 160 : 42) &&
          this.pendingKeys.size < this.dynamicMaxPendingTiles &&
          this.tileLoadQueue.length === 0
        ) {
          this.prefetchForwardTiles(13, innerCenter.x, innerCenter.y, headingDeg, speedMs);
        }
      }

      const outerCenter = latLonToTileXY(latDeg, lonDeg, 11);
      const outerCenterKey = `11/${outerCenter.x}/${outerCenter.y}`;
      if (outerCenterKey !== this.lastOuterKey) {
        this.lastOuterCoord = outerCenter;
        this.lastOuterKey = outerCenterKey;
        this.scheduleSlotGrid(
          this.outerSlots,
          11,
          outerCenter.x,
          outerCenter.y,
          false,
          2,
          headingDeg,
          speedMs
        );
      }
    }

    // Populate all slots on very first visibility or after long-range airport teleport; otherwise keep inner zoom-13 gap-free and stream outer skirt incrementally
    if (this.rebuildQueue.length > 0) {
      if (!this.hasInitialPopulate || this.fastTeleportBoostFrames > 0) {
        while (this.rebuildQueue.length > 0) {
          const task = this.rebuildQueue.shift()!;
          this.rebuildSlotGeometry(
            task.slot,
            task.z,
            task.x,
            task.y,
            task.isInner,
            Boolean(task.forceRebuild),
            task.priority
          );
        }
        this.hasInitialPopulate = true;
        this.fastTeleportBoostFrames = 0;
      } else {
        const innerBudget = this.innerRebuildBudget;
        let innerProcessed = 0;
        while (
          this.rebuildQueue.length > 0 &&
          (this.rebuildQueue[0].isInner || this.rebuildQueue[0].priority <= 1.25) &&
          (innerProcessed < innerBudget || this.rebuildQueue[0].priority <= 0.5)
        ) {
          const task = this.rebuildQueue.shift()!;
          this.rebuildSlotGeometry(
            task.slot,
            task.z,
            task.x,
            task.y,
            task.isInner,
            Boolean(task.forceRebuild),
            task.priority
          );
          innerProcessed++;
        }
        const outerBudget = this.outerRebuildBudget;
        for (let i = 0; i < outerBudget && this.rebuildQueue.length > 0; i++) {
          const task = this.rebuildQueue.shift()!;
          this.rebuildSlotGeometry(
            task.slot,
            task.z,
            task.x,
            task.y,
            task.isInner,
            Boolean(task.forceRebuild),
            task.priority
          );
        }
      }
    }
    if (this.frameStamp % this.tilePumpIntervalFrames === 0 || this.fastTeleportBoostFrames > 0) {
      this.pumpTileLoadQueue();
    }

    // Double-precision per-tile floating origin offset (eliminates Float32 quantization at 6,371,000m!)
    const originChanged =
      originPos.x !== this.lastOriginX ||
      originPos.y !== this.lastOriginY ||
      originPos.z !== this.lastOriginZ;

    // Smooth progressive cross-fade of streamed satellite tiles (eliminates abrupt visual popping)
    const fadeRate = stepDt * 4.5;
    for (let i = 0; i < this.innerSlots.length; i++) {
      const slot = this.innerSlots[i];
      if (slot.currentKey) {
        slot.mesh.position.copy(slot.tileOrigin).sub(originPos);
        const curSat = slot.mesh.material.userData.uSatLoaded.value as number;
        if (curSat < slot.targetSatLoaded) {
          slot.mesh.material.userData.uSatLoaded.value = Math.min(slot.targetSatLoaded, curSat + fadeRate);
        }
      }
    }
    for (let i = 0; i < this.outerSlots.length; i++) {
      const slot = this.outerSlots[i];
      if (slot.currentKey) {
        slot.mesh.position.copy(slot.tileOrigin).sub(originPos);
        const curSat = slot.mesh.material.userData.uSatLoaded.value as number;
        if (curSat < slot.targetSatLoaded) {
          slot.mesh.material.userData.uSatLoaded.value = Math.min(slot.targetSatLoaded, curSat + fadeRate);
        }
      }
    }

    if (this.cloudPuffsMesh.visible) {
      const driftDelta = Math.hypot(this.cloudWindDriftEast, this.cloudWindDriftNorth) - this.lastCloudDriftMs;
      if (
        Number.isNaN(this.cloudAnchorLat) ||
        Math.hypot(latDeg - this.cloudAnchorLat, lonDeg - this.cloudAnchorLon) > 0.22 ||
        Math.abs(driftDelta) > 45
      ) {
        this.lastCloudDriftMs = Math.hypot(this.cloudWindDriftEast, this.cloudWindDriftNorth);
        this.repositionCloudsAround(latDeg, lonDeg);
      }
    }

    this.updateLodVisibility(originPos);

    if (originChanged) {
      this.sceneryMesh.position.set(-originPos.x, -originPos.y, -originPos.z);
      this.hangarsMesh.position.set(-originPos.x, -originPos.y, -originPos.z);
      this.treesMesh.position.set(-originPos.x, -originPos.y, -originPos.z);
      this.dynamicBuildingsMesh.position.set(-originPos.x, -originPos.y, -originPos.z);
      this.dynamicSpiresMesh.position.set(-originPos.x, -originPos.y, -originPos.z);
      this.cloudPuffsMesh.position.set(-originPos.x, -originPos.y, -originPos.z);
      this.lastOriginX = originPos.x;
      this.lastOriginY = originPos.y;
      this.lastOriginZ = originPos.z;
    }

    const updateEndMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.recordUpdateMetrics(updateEndMs - updateStartMs, stepDt);
  }

  public dispose() {
    this.disposed = true;
    this.unsubDemListener();
    if (this.ownsDemManager) {
      this.demManager.dispose();
    }
    this.rebuildQueue.length = 0;
    this.tileLoadQueue.length = 0;
    this.queuedTileKeys.clear();
    this.pendingKeys.clear();
    for (const slot of [...this.innerSlots, ...this.outerSlots]) {
      slot.mesh.geometry.dispose();
      slot.mesh.material.dispose();
    }
    for (const entry of this.tileCache.values()) {
      entry.texture.dispose();
    }
    this.tileCache.clear();
    this.fallbackTexture.dispose();
    this.terrainBumpTex.dispose();
    this.buildingFacadeTex.dispose();
    this.ownedCloudFallbackTex?.dispose();
    this.ownedCloudDetailTex?.dispose();
    for (const m of [
      this.sceneryMesh,
      this.hangarsMesh,
      this.treesMesh,
      this.dynamicBuildingsMesh,
      this.dynamicSpiresMesh,
      this.cloudPuffsMesh,
    ]) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  }
}
