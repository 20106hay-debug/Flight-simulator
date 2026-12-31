/**
 * 3D Earth Fighter Flight Simulator (GeoFS 1:1 Scale)
 * 3D 地球戰機飛行模擬器 - 1:1 等比例地球、F-16C 雷鳥、手勢鏡頭與多功控制
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { DynamicSkyEnvController } from './models/dynamicSkyEnv';
import { APIProvider } from '@vis.gl/react-google-maps';
import { Settings, Wrench } from 'lucide-react';
import { SettingsPanel } from './components/SettingsPanel';
import { AirframeDamageHud } from './components/AirframeDamageHud';
import {
  AIRCRAFT_REGISTRY,
  buildAircraftMesh,
  loadCustomGlbAircraft,
  createAircraftGroundShadow,
  getAircraftAeroGeometry,
  setMaxAircraftTextureAnisotropy,
  AircraftMeshBundle,
} from './models/fighterJets';
import {
  applyAircraftBundleQuality,
  computeBundleGeometryStats,
  disposeAircraftBundle,
  disposeAircraftLoaders,
  getAircraftGlbModelSpec,
  loadAircraftModelWithFallback,
  TRIPO_F16C_GLB_FALLBACK_PATHS,
} from './models/aircraftModelLoader';
import {
  SoftbodyBreakupController,
  type SoftbodyStatusSnapshot,
} from './models/softbodyBreakupController';
import {
  buildPaperDollSnapshot,
  createInitialSoftbodyDamageState,
  loadSoftbodyBreakupEnabled,
  saveSoftbodyBreakupEnabled,
} from './physics/softbodyBreakup';
import { getAircraftProfile, computeGearTireDropProfile } from './data/aircraftConfigs';
import {
  createProceduralEarthTexture,
  createProceduralBumpTexture,
  createProceduralCloudsTexture,
  createVolumetricCloudLayerMesh,
  createAtmosphereGlowMesh,
  createPlanetEarthMaterial,
  createSkyDomeMesh,
  createStarfield,
  createEarthAirSpaceEntities,
  computeAtmosphereLightingState,
} from './models/earthAtmosphere';
import {
  createCloudDetailNoiseTexture,
  accumulateMesoscaleCloudWindUv,
} from './models/cloudShadowShader';
import { GeoTerrainSystem, MapPerformanceDiagnostics } from './models/geoTerrainSystem';
import { createVolumetricClouds360System } from './models/volumetricClouds360';
import {
  VfxObjectPool,
  LowAltWakeInstancedSystem,
  WingtipVortexRibbonSystem,
  MachVaporConeSystem,
  AdaptiveQualityController,
  QualityPresetConfig,
  QualitySettingMode,
  EffectiveQualityLevel,
  QUALITY_MODE_STORAGE_KEY,
  parseQualitySettingMode,
  computeTireSkidTrigger,
  computeAeroVaporState,
  computeLowAltWakeTrigger,
} from './utils/performanceSystems';
import { SatelliteAbMode } from './utils/satelliteAbBenchmark';
import {
  FlightPhysics,
  EARTH_RADIUS,
  MIN_ALTITUDE,
  ATMOSPHERE_ALTITUDE_METERS,
  computeAtmosphere,
  computeAltitudeWind,
  accumulateCloudWindUv,
} from './physics/flightModel';
import {
  createChaseCameraState,
  updateChaseCameraRig,
  computeSmoothChaseTargetFov,
  applyCameraDragDelta,
  wrapSignedCameraDeg,
  computeFreeOrbitCameraFrame,
  applyFlybyLookOffsets,
  createCameraTransitionState,
  triggerCameraTransition,
  blendCameraPoseTransition,
  computeAircraftCameraBounds,
  computeAircraftSolidBounds,
  computeExteriorNearPlane,
  clampCameraAboveSurface,
  type AircraftCameraBounds,
} from './physics/chaseCamera';
import {
  generateRandomProceduralSeed,
  loadProceduralSeed,
  loadWorldMapMode,
  sanitizeProceduralSeed,
  saveProceduralSeed,
  saveWorldMapMode,
  type WorldMapMode,
} from './world/proceduralTerrain';
import {
  ProceduralTerrainChunkManager,
  type ProceduralWorldDiagnostics,
} from './world/proceduralTerrainChunks';
import {
  AircraftUpgradeLevel,
  CameraViewMode,
  FlightInputs,
  FlightState,
  DroneTarget,
  WaypointRing,
  WeaponMode,
  StickSensitivity,
} from './types/flight';
import { AviationHUD, HudNotice, TargetScreenPos } from './components/AviationHUD';
import { TouchFlightControls } from './components/TouchFlightControls';
import { HangarModal } from './components/HangarModal';
import { MiniMapRadar } from './components/MiniMapRadar';
import { LiveMinimapPanel } from './components/LiveMinimapPanel';
import { computeFlightAlertState, soundEngine } from './audio/soundEffects';
import { optimizeMapLocally, planOfflineAiRoute } from './utils/offlineFlightPlanner';
import {
  ContinuousSceneryStatus,
  ContinuousSceneryStreamer,
} from './utils/continuousSceneryStreamer';
import { GameLauncherModal } from './components/GameLauncherModal';
import { GLOBAL_AIRPORTS } from './data/globalAirports';
import {
  buildGlobalAirportRunwayBundles,
  updateAirportRunwayLights,
  disposeRunwayBundles,
  AirportRunwayBundle,
  latLonToVector3,
} from './models/runwayModel';
import {
  sampleProceduralTerrainElevation,
  sampleProceduralTerrainBiome,
  sampleProceduralTerrainSurface,
} from './models/terrainElevation';
import { evaluateWaterSurfaceState } from './models/oceanWater';
import { GeoFSNavMapModal } from './components/GeoFSNavMapModal';
import { AutopilotPanel } from './components/AutopilotPanel';
import {
  GoogleMapsBackground,
  GoogleMapBgLayer,
  Map3DCameraPose,
} from './components/GoogleMapsBackground';
import { MapErrorBoundary } from './components/MapErrorBoundary';
import { GoogleElevationTerrainTracker } from './utils/googleElevationTerrain';
import {
  AiFlightPlan,
  AiMapOptimization,
  AirportInfo,
  AutopilotState,
  DynamicBuildingSpec,
  FlightSurfaceControls,
} from './types/geofs';
import {
  computeAutonomousGuidance,
  evaluateAutopilotManualOverride,
  getAutopilotEnvelope,
} from './physics/aiAutopilot';
import { getCuratedOpen3dHkBuildings, isNearHongKongRegion } from './data/open3dHkBuildings';
import { buildGlobalAirportCityBuildings } from './data/globalCityBuildings';
import { GlobalTerrariumDemManager } from './utils/terrariumDemProvider';
import {
  OpenOsmBuildingsClient,
  isStaticOnlyHostingEnv,
} from './utils/openOsmBuildingsClient';
import {
  DEFAULT_MAP_SOURCE_PREFS,
  EffectiveMapSourceConfig,
  MapSourcePreferences,
  OPEN_MAP_SOURCES,
  OpenBuildingSourceId,
  loadMapSourcePreferences,
  resolveEffectiveMapConfig,
  saveMapSourcePreferences,
} from './data/openSourceMapCatalog';
import {
  AchievementDef,
  AchievementProgressSnapshot,
  createAchievementTrackerState,
  loadUnlockedAchievements,
  saveUnlockedAchievements,
  stepAchievementTracker,
} from './physics/achievements';
import { createPrecipitationSystem } from './models/precipitationSystem';
import { WeatherControlPanel } from './components/WeatherControlPanel';
import {
  DEFAULT_WEATHER_STATE,
  WEATHER_PRESETS,
  WeatherState,
  computeIfrVisibilityMeters,
  computeWeatherShaderParams,
  createInitialSmoothWeatherVisualState,
  evaluateLowAltitudeSafetyCue,
  resolveDynamicWeatherWind,
  resolveWeatherWind,
  stepSmoothWeatherTransition,
} from './physics/weatherSystem';
import {
  FaultSystemSnapshot,
  FaultToggles,
  computeFaultSnapshot,
  createDefaultFaultToggles,
  createInitialStructuralThermalState,
  stepStructuralThermalState,
} from './physics/faultSystem';
import { loadUnlimitedLimits, saveUnlimitedLimits } from './utils/flightLimits';
import {
  FdrBufferSummary,
  FdrTelemetryPoint,
  FlightDataRecorder,
  LandingDebriefReport,
  ReplaySpeedMultiplier,
  advanceReplayCursor,
  createEmptyFdrFrame,
} from './physics/flightDataRecorder';
import { FlightDataRecorderBar, ReplayCameraSource } from './components/FlightDataRecorderBar';
import { LandingDebriefCard } from './components/LandingDebriefCard';
import {
  createPilotHeadState,
  computePilotHeadDynamics,
  computeCollimatedHudProjection,
  computeCanopyWeatherState,
  getAircraftCanopyOpticsSpec,
  CollimatedHudOpticsState,
  NdcCorner,
} from './physics/cockpitOptics';
import {
  finishBootSplash,
  reportBootError,
  reportBootMilestone,
  scheduleSmoothBootFinish,
} from './utils/bootProgress';
import { OnboardingTutorialCard } from './components/OnboardingTutorialCard';
import {
  ONBOARDING_TUTORIAL_STEPS,
  TUTORIAL_COMPLETED_STORAGE_KEY,
  clampTutorialStepIndex,
  getNextTutorialStepIndex,
  shouldAutoOpenTutorial,
} from './utils/onboardingTutorial';
import {
  ActiveDestinationTarget,
  DestinationGuidanceTelemetry,
  computeDestinationGuidance,
  resolveDestinationInput,
} from './utils/destinationGuidance';
import {
  APPROACH_WAYPOINT_PRESETS,
  AirspaceTrafficContact,
  ApproachGuidanceResult,
  buildAirportApproachFixes,
  computeAirspaceTraffic,
  computeApproachGuidance,
  findAirportByIcao,
  getAirspaceQualityBudget,
} from './utils/airspaceApproach';

const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

function safeReadStorage(key: string): string | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage.getItem(key) : null;
  } catch {
    return null;
  }
}

function safeWriteStorage(key: string, value: string): void {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // Ignore storage quota or private-mode security errors
  }
}

function safeParseJson<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as T) : fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement>(null);

  const [quotaExceeded, setQuotaExceeded] = useState(false);

  const [credits, setCredits] = useState<number>(() => {
    const saved = safeReadStorage('sim_credits');
    const parsed = saved ? parseInt(saved, 10) : 1500;
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 1500;
  });

  const [score, setScore] = useState<number>(0);

  const [unlockedAircraftIds, setUnlockedAircraftIds] = useState<string[]>(() => {
    const allJets = ['f16', 'f22', 'su57', 'a10', 'darkstar', 'f14', 'a350', 'x15'];
    const saved = safeReadStorage('sim_unlocked_jets');
    if (!saved) return allJets;
    try {
      const parsed = JSON.parse(saved) as string[];
      return Array.isArray(parsed) ? Array.from(new Set([...parsed, ...allJets])) : allJets;
    } catch {
      return allJets;
    }
  });

  const [currentAircraftId, setCurrentAircraftId] = useState<string>(() => {
    const jetParam = new URLSearchParams(window.location.search).get('jet');
    if (jetParam && AIRCRAFT_REGISTRY.some((a) => a.id === jetParam)) {
      return jetParam;
    }
    const saved = safeReadStorage('sim_current_jet');
    return saved && AIRCRAFT_REGISTRY.some((a) => a.id === saved) ? saved : 'f16';
  });

  const [upgradesMap, setUpgradesMap] = useState<Record<string, AircraftUpgradeLevel>>(() => {
    const defaults: Record<string, AircraftUpgradeLevel> = {
      f16: { engine: 1, aerodynamics: 1, durability: 1, weapons: 1 },
      f22: { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 },
      su57: { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 },
      a10: { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 },
      darkstar: { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 },
      f14: { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 },
      a350: { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 },
      x15: { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 },
    };
    const parsed = safeParseJson<Record<string, AircraftUpgradeLevel>>(
      safeReadStorage('sim_upgrades'),
      defaults
    );
    return { ...defaults, ...parsed };
  });

  const [selectedPaintMap, setSelectedPaintMap] = useState<Record<string, number>>(() => {
    const defaults = { f16: 0, f22: 0, su57: 0, a10: 0, darkstar: 0, f14: 0, a350: 0, x15: 0 };
    const parsed = safeParseJson<Record<string, number>>(
      safeReadStorage('sim_paints'),
      defaults
    );
    return { ...defaults, ...parsed };
  });

  const [customGlbName, setCustomGlbName] = useState<string | null>(null);
  const [activeModelInfo, setActiveModelInfo] = useState<{
    source: 'glb' | 'procedural';
    label: string;
    meshes: number;
    vertices: number;
  }>({ source: 'procedural', label: 'F-16C', meshes: 0, vertices: 0 });
  const [isBootComplete, setIsBootComplete] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isHangarOpen, setIsHangarOpen] = useState(false);
  const [isLauncherOpen, setIsLauncherOpen] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') !== '1';
  });
  const [isNavMapOpen, setIsNavMapOpen] = useState(false);
  const [isAutopilotPanelOpen, setIsAutopilotPanelOpen] = useState(false);
  const [navAirport, setNavAirport] = useState<AirportInfo | null>(GLOBAL_AIRPORTS[0]);
  const [autopilotState, setAutopilotState] = useState<AutopilotState>(() => {
    const initEnv = getAutopilotEnvelope(currentAircraftId);
    return {
      enabled: false,
      headingHold: false,
      targetHeadingDeg: 53,
      altitudeHold: false,
      targetAltitudeMeters: initEnv.cruiseAltMeters,
      speedHold: false,
      targetSpeedKnots: initEnv.vCruiseTasKnots,
      targetMach: initEnv.cruiseMach,
      aircraftId: initEnv.aircraftId,
      category: initEnv.category,
      profileLabel: initEnv.profileLabel,
      strategyBadge: initEnv.strategyBadge,
    };
  });
  const [flightSurfaces, setFlightSurfaces] = useState<FlightSurfaceControls>({
    flapsLevel: 0,
    gearDown: false,
    wheelBrakes: false,
  });
  const [activeFlightPlan, setActiveFlightPlan] = useState<AiFlightPlan | null>(null);
  const [routeTelemetry, setRouteTelemetry] = useState<{
    remainingDistanceMeters: number;
    etaSeconds: number;
    statusLabel: string;
    profileLabel?: string;
  } | null>(null);
  const [dynamicBuildingCount, setDynamicBuildingCount] = useState<number>(
    () => buildGlobalAirportCityBuildings().length
  );
  const [open3dHkStatus, setOpen3dHkStatus] = useState<string>('Open3DHK 已就緒');
  const [aiMapSummary, setAiMapSummary] = useState<string | null>(
    '常駐自動生成已啟用：隨航跡每 2.0 km 優化區域地貌與 3D 建築'
  );
  const [aiError, setAiError] = useState<string | null>(null);
  const [isPlanningRoute, setIsPlanningRoute] = useState(false);
  const [isOptimizingMap, setIsOptimizingMap] = useState(false);
  const [autoMapEnhance, setAutoMapEnhance] = useState<boolean>(true);
  const autoMapEnhanceRef = useRef<boolean>(true);
  autoMapEnhanceRef.current = autoMapEnhance;
  const [isMinimapOpen, setIsMinimapOpen] = useState<boolean>(false);
  const isMinimapOpenRef = useRef<boolean>(false);
  isMinimapOpenRef.current = isMinimapOpen;
  const [navModalInitialIcao, setNavModalInitialIcao] = useState<string | undefined>(undefined);
  const sceneryStreamerRef = useRef<ContinuousSceneryStreamer>(
    new ContinuousSceneryStreamer({ enabled: true, triggerThresholdM: 2000 })
  );
  const [sceneryStatus, setSceneryStatus] = useState<ContinuousSceneryStatus | null>(null);
  const [minimapBuildings, setMinimapBuildings] = useState<DynamicBuildingSpec[]>(
    () => buildGlobalAirportCityBuildings()
  );
  const [mapSourcePrefs, setMapSourcePrefs] = useState<MapSourcePreferences>(() =>
    loadMapSourcePreferences()
  );
  const mapSourcePrefsRef = useRef<MapSourcePreferences>(mapSourcePrefs);
  mapSourcePrefsRef.current = mapSourcePrefs;
  const [effectiveMapConfig, setEffectiveMapConfig] = useState<EffectiveMapSourceConfig>(() =>
    resolveEffectiveMapConfig(25.08, 121.23, loadMapSourcePreferences())
  );
  const effectiveMapConfigRef = useRef<EffectiveMapSourceConfig>(effectiveMapConfig);
  effectiveMapConfigRef.current = effectiveMapConfig;
  const lastResolvedRegionIdRef = useRef<string>(effectiveMapConfig.region.id);
  const [mapFallbackNotice, setMapFallbackNotice] = useState<string | null>(null);
  const openBuildingsFetchInFlightRef = useRef<boolean>(false);
  const osmBuildingsClientLazyRef = useRef<OpenOsmBuildingsClient | null>(null);
  if (osmBuildingsClientLazyRef.current === null) {
    osmBuildingsClientLazyRef.current = new OpenOsmBuildingsClient();
  }
  const osmBuildingsClientRef = osmBuildingsClientLazyRef as React.MutableRefObject<OpenOsmBuildingsClient>;

  const [timeOfDay, setTimeOfDay] = useState<'noon' | 'sunset' | 'night'>('noon');
  const [isMuted, setIsMuted] = useState(false);
  const [bgMode, setBgMode] = useState<'google_maps' | 'globe_3d'>(() => {
    if (!GOOGLE_MAPS_API_KEY) return 'globe_3d';
    return loadMapSourcePreferences().mode === 'manual' ? 'globe_3d' : 'google_maps';
  });
  const [mapLayer, setMapLayer] = useState<GoogleMapBgLayer>('3d_satellite');
  const [cameraMode, setCameraMode] = useState<CameraViewMode>('chase');
  const [weaponMode, setWeaponMode] = useState<WeaponMode>('aim9');
  const [airbrakeActive, setAirbrakeActive] = useState(false);
  const [throttleDisplay, setThrottleDisplay] = useState(0.65);
  const lastCommandedThrottleRef = useRef(0.65);
  const [cameraOrbitDeg, setCameraOrbitDeg] = useState({ azimuth: 0, elevation: 9 });
  const [stickSensitivity, setStickSensitivity] = useState<StickSensitivity>('soft');
  const [sasEnabled, setSasEnabled] = useState(true);
  const [pitchTrim, setPitchTrim] = useState(0);
  const [hudNotice, setHudNotice] = useState<HudNotice | null>(null);
  const hudNoticeTimerRef = useRef<number | null>(null);
  const [weatherState, setWeatherState] = useState<WeatherState>(DEFAULT_WEATHER_STATE);
  const weatherStateRef = useRef<WeatherState>(weatherState);
  weatherStateRef.current = weatherState;
  const [isWeatherPanelOpen, setIsWeatherPanelOpen] = useState(false);
  const [activeMetar, setActiveMetar] = useState<string>('FEW 35% · NSW');
  const latestMetarRef = useRef<string>('FEW 35% · NSW');
  const [antiIceEnabled, setAntiIceEnabled] = useState(false);
  const antiIceRef = useRef(false);
  const [audioVolume, setAudioVolume] = useState<number>(() => soundEngine.getVolume());
  const [qualityMode, setQualityMode] = useState<QualitySettingMode>(() =>
    parseQualitySettingMode(safeReadStorage(QUALITY_MODE_STORAGE_KEY))
  );
  const qualityModeRef = useRef<QualitySettingMode>(qualityMode);
  qualityModeRef.current = qualityMode;
  const [effectiveQualityLevel, setEffectiveQualityLevel] = useState<EffectiveQualityLevel>(() =>
    qualityMode === 'low' ? 'LOW' : qualityMode === 'med' ? 'MED' : 'HIGH'
  );
  const effectiveQualityLevelRef = useRef<EffectiveQualityLevel>(effectiveQualityLevel);
  const qualityControllerRef = useRef<AdaptiveQualityController | null>(null);
  const [mapDiagnostics, setMapDiagnostics] = useState<MapPerformanceDiagnostics | null>(null);
  const [worldMapMode, setWorldMapMode] = useState<WorldMapMode>(() => loadWorldMapMode());
  const worldMapModeRef = useRef<WorldMapMode>(worldMapMode);
  worldMapModeRef.current = worldMapMode;
  const [proceduralSeed, setProceduralSeed] = useState<string>(() => loadProceduralSeed());
  const proceduralSeedRef = useRef<string>(proceduralSeed);
  proceduralSeedRef.current = proceduralSeed;
  const [proceduralStats, setProceduralStats] = useState<ProceduralWorldDiagnostics | null>(null);
  const proceduralWorldRef = useRef<ProceduralTerrainChunkManager | null>(null);
  const lastProceduralStatsSyncMsRef = useRef<number>(0);
  const [cockpitOptics, setCockpitOptics] = useState<CollimatedHudOpticsState | null>(null);
  const pilotHeadStateRef = useRef(createPilotHeadState());
  const [isTutorialOpen, setIsTutorialOpen] = useState<boolean>(() =>
    shouldAutoOpenTutorial(safeReadStorage(TUTORIAL_COMPLETED_STORAGE_KEY))
  );
  const [tutorialStepIndex, setTutorialStepIndex] = useState<number>(0);
  const activeDestinationRef = useRef<ActiveDestinationTarget | null>(null);
  const [destinationGuidance, setDestinationGuidance] =
    useState<DestinationGuidanceTelemetry | null>(null);
  const [airspaceContacts, setAirspaceContacts] = useState<AirspaceTrafficContact[]>([]);
  const [approachGuidance, setApproachGuidance] = useState<ApproachGuidanceResult | null>(null);
  const waypointCycleIdxRef = useRef<number>(0);
  const lastAirspaceUpdateMsRef = useRef<number>(0);
  const latestCoordsRef = useRef<{ lat: number; lon: number; headingDeg: number }>({
    lat: 25.08,
    lon: 121.23,
    headingDeg: 53,
  });
  // Phase 8 / 9: Structural overload, aero-thermal soak & switchable faults
  const faultTogglesRef = useRef<FaultToggles>(createDefaultFaultToggles());
  const structuralThermalRef = useRef(createInitialStructuralThermalState());
  const [faultSnapshot, setFaultSnapshot] = useState<FaultSystemSnapshot>(() =>
    computeFaultSnapshot(createDefaultFaultToggles(), createInitialStructuralThermalState(), 0)
  );
  const faultSnapshotRef = useRef<FaultSystemSnapshot>(faultSnapshot);
  faultSnapshotRef.current = faultSnapshot;
  const lastFaultSigRef = useRef<string>('');
  // Unlimited Flight Limits (預設開啟 = 解除限制，寫入 localStorage)
  const [unlimitedLimits, setUnlimitedLimits] = useState<boolean>(() => loadUnlimitedLimits());
  const unlimitedLimitsRef = useRef<boolean>(unlimitedLimits);
  unlimitedLimitsRef.current = unlimitedLimits;
  // Soft-body Denting & Component Breakup Mode (persisted via localStorage)
  const [softbodyBreakupEnabled, setSoftbodyBreakupEnabled] = useState<boolean>(() =>
    loadSoftbodyBreakupEnabled()
  );
  const softbodyBreakupEnabledRef = useRef<boolean>(softbodyBreakupEnabled);
  softbodyBreakupEnabledRef.current = softbodyBreakupEnabled;
  const [softbodyStatus, setSoftbodyStatus] = useState<SoftbodyStatusSnapshot>(() => ({
    enabled: false,
    dentCount: 0,
    detachedCount: 0,
    airframeHealthPct: 100,
    detachedLabels: [],
    hasDamage: false,
    lastHitLabel: null,
    lastSeverity: 'none',
    paperDoll: buildPaperDollSnapshot(createInitialSoftbodyDamageState()),
    tornPanelsCount: 0,
    groundMarksCount: 0,
    rapier: {
      engine: 'fallback',
      initialized: false,
      worldActive: false,
      bodyCount: 0,
      jointCount: 0,
      debrisCount: 0,
      panelJointCount: 0,
      maxSubsteps: 3,
      fixedDt: 1 / 60,
      lastStepMs: 0,
      groundAltitudeM: 0,
    },
  }));
  const lastSoftbodySigRef = useRef<string>('');

  useEffect(() => {
    const unlockAudio = () => {
      soundEngine.unlock();
    };
    window.addEventListener('pointerdown', unlockAudio, { once: true, passive: true });
    window.addEventListener('touchstart', unlockAudio, { once: true, passive: true });
    window.addEventListener('keydown', unlockAudio, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlockAudio);
      window.removeEventListener('touchstart', unlockAudio);
      window.removeEventListener('keydown', unlockAudio);
    };
  }, []);

  // 60-Second Black-Box Flight Data Recorder (FDR) & Replay Controls (lazy-init avoids per-render GC churn)
  const fdrRecorderLazyRef = useRef<FlightDataRecorder | null>(null);
  if (fdrRecorderLazyRef.current === null) {
    fdrRecorderLazyRef.current = new FlightDataRecorder(60, 0.05);
  }
  const fdrRecorderRef = fdrRecorderLazyRef as React.MutableRefObject<FlightDataRecorder>;
  const simClockSecRef = useRef<number>(0);
  const [fdrBufferSec, setFdrBufferSec] = useState<number>(0);
  const [isReplayActive, setIsReplayActive] = useState<boolean>(false);
  const replayActiveRef = useRef<boolean>(false);
  const [replayPlaying, setReplayPlaying] = useState<boolean>(false);
  const replayPlayingRef = useRef<boolean>(false);
  const [replaySpeed, setReplaySpeed] = useState<ReplaySpeedMultiplier>(1);
  const replaySpeedRef = useRef<ReplaySpeedMultiplier>(1);
  const [replayLoop, setReplayLoop] = useState<boolean>(true);
  const replayLoopRef = useRef<boolean>(true);
  const [replayCameraSource, setReplayCameraSource] = useState<ReplayCameraSource>('recorded');
  const replayCameraSourceRef = useRef<ReplayCameraSource>('recorded');
  const replayStartSecRef = useRef<number>(0);
  const replayEndSecRef = useRef<number>(0);
  const replayCursorSecRef = useRef<number>(0);
  const [replayDurationSec, setReplayDurationSec] = useState<number>(0);
  const [replayCursorOffsetSec, setReplayCursorOffsetSec] = useState<number>(0);
  const [fdrSummary, setFdrSummary] = useState<FdrBufferSummary>(() =>
    fdrRecorderRef.current.getSummary()
  );
  const [fdrTelemetrySeries, setFdrTelemetrySeries] = useState<FdrTelemetryPoint[]>([]);
  const [landingDebrief, setLandingDebrief] = useState<LandingDebriefReport | null>(null);

  const achievementTrackerRef = useRef(createAchievementTrackerState(loadUnlockedAchievements()));
  const [achievementProgress, setAchievementProgress] = useState<AchievementProgressSnapshot>(() => ({
    unlockedIds: Array.from(achievementTrackerRef.current.unlockedIds),
    airborneDistanceMeters: 0,
    rollProgressPct: 0,
  }));
  const latestAchievementSnapshotRef = useRef<AchievementProgressSnapshot>(achievementProgress);
  const [activeAchievement, setActiveAchievement] = useState<AchievementDef | null>(null);
  const activeAchievementRef = useRef<AchievementDef | null>(null);
  const achievementQueueRef = useRef<AchievementDef[]>([]);
  const achievementTimerRef = useRef<number | null>(null);

  const showNextAchievementBanner = useCallback((next: AchievementDef | null) => {
    if (achievementTimerRef.current !== null) {
      window.clearTimeout(achievementTimerRef.current);
      achievementTimerRef.current = null;
    }
    activeAchievementRef.current = next;
    setActiveAchievement(next);
    if (next) {
      achievementTimerRef.current = window.setTimeout(() => {
        const queued = achievementQueueRef.current.shift() ?? null;
        showNextAchievementBanner(queued);
      }, 4800);
    }
  }, []);

  const dismissActiveAchievement = useCallback(() => {
    const queued = achievementQueueRef.current.shift() ?? null;
    showNextAchievementBanner(queued);
  }, [showNextAchievementBanner]);

  const enqueueAchievements = useCallback(
    (defs: AchievementDef[]) => {
      if (defs.length === 0) return;
      if (!activeAchievementRef.current) {
        const [first, ...rest] = defs;
        achievementQueueRef.current.push(...rest);
        showNextAchievementBanner(first);
      } else {
        achievementQueueRef.current.push(...defs);
      }
    },
    [showNextAchievementBanner]
  );

  const enqueueAchievementsRef = useRef(enqueueAchievements);
  enqueueAchievementsRef.current = enqueueAchievements;

  const showHudNotice = useCallback(
    (text: string, tone: HudNotice['tone'] = 'emerald', durationMs: number = 3200) => {
      setHudNotice({ text, tone });
      if (hudNoticeTimerRef.current !== null) {
        window.clearTimeout(hudNoticeTimerRef.current);
      }
      hudNoticeTimerRef.current = window.setTimeout(() => {
        setHudNotice(null);
        hudNoticeTimerRef.current = null;
      }, durationMs);
    },
    []
  );

  const initJetConfig = AIRCRAFT_REGISTRY.find((a) => a.id === currentAircraftId) || AIRCRAFT_REGISTRY[0];
  const initJetUpgrades = upgradesMap[currentAircraftId] || { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 };
  const initMaxHealth = Math.round(initJetConfig.baseStats.durability * (1 + initJetUpgrades.durability * 0.2));
  const initMissilesLeft =
    initJetConfig.baseStats.missileCount > 0
      ? initJetConfig.baseStats.missileCount + initJetUpgrades.weapons * 2
      : 0;

  const [flightState, setFlightState] = useState<FlightState>({
    position: { x: 0, y: EARTH_RADIUS + 3802, z: 0 },
    velocity: { x: 0, y: 0, z: -220 },
    speedKmh: 792,
    speedKnots: 428,
    iasKnots: 353,
    mach: 0.65,
    altitudeMeters: 3800,
    altitudeFeet: 12467,
    vsiFpm: 0,
    aoaDeg: 2.0,
    pitchDeg: 0,
    rollDeg: 0,
    headingDeg: 53,
    gForce: 1.0,
    throttle: 0.65,
    isStalled: false,
    health: initMaxHealth,
    maxHealth: initMaxHealth,
    cannonAmmo: currentAircraftId === 'a10' ? 1174 : 800,
    missilesLeft: initMissilesLeft,
    flaresLeft: 24,
    latitude: 25.08,
    longitude: 121.23,
    gearDown: false,
    gearDeployProgress: 0,
    flapsLevel: 0,
    wheelBrakes: false,
    isOnGround: false,
    isOnWater: false,
    windSpeedKnots: 19,
    windDirectionDeg: 258,
  });

  const [activeTarget, setActiveTarget] = useState<DroneTarget | null>(null);
  const [targetDistance, setTargetDistance] = useState<number | null>(null);
  const [targetScreenPos, setTargetScreenPos] = useState<TargetScreenPos | null>(null);
  const [waypointRingsList, setWaypointRingsList] = useState<WaypointRing[]>([]);

  // Mutable Refs read inside single-mount WebGL animation loop
  const inputsRef = useRef<FlightInputs>({
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.65,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
    pitchTrim: 0,
    sasEnabled: true,
    sensitivity: 'soft',
    difficulty: 'realistic',
    reverseThrust: false,
    antiIce: false,
  });
  const preferredTargetIdRef = useRef<number | null>(null);

  const aircraftCamBoundsRef = useRef<AircraftCameraBounds>(
    computeAircraftCameraBounds(10.3, 5.7, 15.8)
  );
  const camOrbitRef = useRef({
    yawOffset: 0,
    pitchOffset: 0.22,
    distance: aircraftCamBoundsRef.current.defaultDistanceM,
  });
  const flybyLookRef = useRef({
    yawOffset: 0,
    pitchOffset: 0,
  });

  const cameraModeRef = useRef<CameraViewMode>(cameraMode);
  useEffect(() => {
    cameraModeRef.current = cameraMode;
    jetBundleRef.current?.setCockpitMode(cameraMode === 'cockpit');
  }, [cameraMode]);

  const weaponModeRef = useRef<WeaponMode>(weaponMode);
  useEffect(() => {
    weaponModeRef.current = weaponMode;
  }, [weaponMode]);

  const currentAircraftIdRef = useRef<string>(currentAircraftId);
  useEffect(() => {
    currentAircraftIdRef.current = currentAircraftId;
  }, [currentAircraftId]);

  const timeOfDayRef = useRef<'noon' | 'sunset' | 'night'>(timeOfDay);
  timeOfDayRef.current = timeOfDay;
  const snapCameraRef = useRef<boolean>(false);
  const handleReturnToBaseRef = useRef<(() => void) | null>(null);

  const mapBgActiveRef = useRef<boolean>(bgMode === 'google_maps' && Boolean(GOOGLE_MAPS_API_KEY) && !quotaExceeded);
  useEffect(() => {
    mapBgActiveRef.current = bgMode === 'google_maps' && Boolean(GOOGLE_MAPS_API_KEY) && !quotaExceeded;
  }, [bgMode, quotaExceeded]);

  const mapLayerRef = useRef<GoogleMapBgLayer>(mapLayer);
  useEffect(() => {
    mapLayerRef.current = mapLayer;
  }, [mapLayer]);

  const navAirportRef = useRef<AirportInfo | null>(navAirport);
  useEffect(() => {
    navAirportRef.current = navAirport;
  }, [navAirport]);

  const map3dPoseRef = useRef<Map3DCameraPose>({
    lat: 25.0797,
    lng: 121.2342,
    altitude: 3840,
    heading: 53,
    tilt: 80,
    roll: 0,
    fov: 65,
  });
  const map3dSyncTickRef = useRef<(() => void) | null>(null);

  const autopilotRef = useRef<AutopilotState>(autopilotState);
  const apManualSpeedOverrideRef = useRef<boolean>(false);
  useEffect(() => {
    autopilotRef.current = autopilotState;
  }, [autopilotState]);

  const physicsRef = useRef<FlightPhysics | null>(null);
  const geoTerrainRef = useRef<GeoTerrainSystem | null>(null);
  const aiFlightPlanRef = useRef<AiFlightPlan | null>(null);
  const dynamicBuildingsRef = useRef<DynamicBuildingSpec[]>(buildGlobalAirportCityBuildings());
  const open3dHkLoadedRef = useRef<boolean>(false);
  const open3dHkFetchingRef = useRef<boolean>(false);
  const completedPlanNoticeRef = useRef<string | null>(null);
  const latestAutonomousTelemetryRef = useRef<{
    remainingDistanceMeters: number;
    etaSeconds: number;
    statusLabel: string;
    phase: AiFlightPlan['phase'];
    profileLabel?: string;
  } | null>(null);
  const elevTrackerRef = useRef<GoogleElevationTerrainTracker | null>(null);
  const jetBundleRef = useRef<AircraftMeshBundle | null>(null);
  const aircraftLoadTokenRef = useRef<number>(0);
  const activeCustomGlbBlobUrlRef = useRef<string | null>(null);
  const aircraftMaxAnisotropyRef = useRef<number>(8);
  const aircraftAnimFrameCounterRef = useRef<number>(0);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const cloudsMeshRef = useRef<THREE.Mesh | null>(null);
  const airportBundlesRef = useRef<AirportRunwayBundle[]>([]);
  const flybyStationWorldRef = useRef<THREE.Vector3 | null>(null);
  const vfxPoolRef = useRef<VfxObjectPool | null>(null);
  const softbodyRef = useRef<SoftbodyBreakupController | null>(null);
  const softbodyShakeRef = useRef<number>(0);
  const wingtipVortexRef = useRef<WingtipVortexRibbonSystem | null>(null);
  const dronesRef = useRef<DroneTarget[]>([]);
  const ringsRef = useRef<WaypointRing[]>([]);
  const droneGroupRef = useRef<THREE.Group | null>(null);
  const ringGroupRef = useRef<THREE.Group | null>(null);
  const activeTargetRef = useRef<DroneTarget | null>(null);
  const lastTouchdownIdRef = useRef<number>(0);
  const prevLockedTargetIdRef = useRef<number | null>(null);
  const wasAboveKarmanRef = useRef<boolean>(false);

  const mergeDynamicBuildings = useCallback((incoming: DynamicBuildingSpec[]) => {
    if (!incoming || incoming.length === 0) return;
    const byId = new Map<string, DynamicBuildingSpec>();
    for (const b of dynamicBuildingsRef.current) {
      byId.set(b.id, b);
    }
    for (const b of incoming) {
      byId.set(b.id, b);
    }
    const merged = Array.from(byId.values());
    dynamicBuildingsRef.current = merged;
    geoTerrainRef.current?.setDynamicBuildings(merged);
    const streamed = sceneryStreamerRef.current.getAllStreamedBuildings();
    setDynamicBuildingCount(merged.length + streamed.length);
    setMinimapBuildings([...merged, ...streamed]);
  }, []);

  const syncOpen3dHkBuildings = useCallback(
    async (lat: number, lon: number) => {
      if (open3dHkFetchingRef.current) return;
      open3dHkFetchingRef.current = true;
      try {
        const res = await osmBuildingsClientRef.current.fetchOpen3dHkBuildings(
          lat,
          lon,
          GLOBAL_AIRPORTS
        );
        if (res.buildings.length > 0) {
          mergeDynamicBuildings(res.buildings);
          open3dHkLoadedRef.current = true;
          setOpen3dHkStatus(res.label);
        }
      } catch {
        const curated = getCuratedOpen3dHkBuildings();
        mergeDynamicBuildings(curated);
        open3dHkLoadedRef.current = true;
        setOpen3dHkStatus(`Open3DHK 精調 (${curated.length}棟)`);
      } finally {
        open3dHkFetchingRef.current = false;
      }
    },
    [mergeDynamicBuildings]
  );

  const syncOpenBuildingsSector = useCallback(
    async (
      lat: number,
      lon: number,
      sectorKey: string,
      buildingSource: OpenBuildingSourceId
    ) => {
      if (openBuildingsFetchInFlightRef.current) return;
      if (buildingSource === 'off' || buildingSource === 'curated_city_3d' || buildingSource === 'procedural_3d') {
        return;
      }
      openBuildingsFetchInFlightRef.current = true;
      try {
        const data = await osmBuildingsClientRef.current.fetchSectorBuildings(
          lat,
          lon,
          buildingSource,
          GLOBAL_AIRPORTS
        );
        if (Array.isArray(data.buildings) && data.buildings.length > 0) {
          sceneryStreamerRef.current.replaceSectorWithLiveBuildings(
            sectorKey,
            lat,
            lon,
            data.buildings
          );
          geoTerrainRef.current?.upsertDynamicBuildingSector(sectorKey, data.buildings);
          const streamed = sceneryStreamerRef.current.getAllStreamedBuildings();
          setDynamicBuildingCount(dynamicBuildingsRef.current.length + streamed.length);
          if (isMinimapOpenRef.current) {
            setMinimapBuildings([...dynamicBuildingsRef.current, ...streamed]);
          }
          if (data.fallbackUsed) {
            setMapFallbackNotice('3D 建築自動補齊：地形程序化建築');
          }
        }
      } catch {
        // Keep existing deterministic sector buildings on network error
      } finally {
        openBuildingsFetchInFlightRef.current = false;
      }
    },
    []
  );

  const applyMapPreferencesNow = useCallback(
    (
      nextPrefs: MapSourcePreferences,
      noticePrefix?: string,
      coordsOverride?: {
        lat: number;
        lon: number;
        headingDeg?: number;
        speedMs?: number;
        altitudeMeters?: number;
      }
    ) => {
      const curLat = coordsOverride?.lat ?? flightState.latitude ?? 25.08;
      const curLon = coordsOverride?.lon ?? flightState.longitude ?? 121.23;
      const curHeading = coordsOverride?.headingDeg ?? flightState.headingDeg ?? 0;
      const curSpeedMs = coordsOverride?.speedMs ?? (flightState.speedKmh ?? 0) / 3.6;
      const curAltM = coordsOverride?.altitudeMeters ?? flightState.altitudeMeters ?? 0;
      mapSourcePrefsRef.current = nextPrefs;
      setMapSourcePrefs(nextPrefs);
      saveMapSourcePreferences(nextPrefs);
      setMapFallbackNotice(null);

      const resolved = resolveEffectiveMapConfig(curLat, curLon, nextPrefs);
      lastResolvedRegionIdRef.current = resolved.region.id;
      setEffectiveMapConfig(resolved);

      geoTerrainRef.current?.setMapSourceConfig(
        resolved.activeMapSource,
        resolved.mapFallbackChain,
        resolved.activeBuildingSource
      );
      sceneryStreamerRef.current.setBuildingSourceMode(resolved.activeBuildingSource);

      if (
        resolved.activeBuildingSource === 'off' ||
        resolved.activeBuildingSource === 'curated_city_3d'
      ) {
        const cleared = sceneryStreamerRef.current.clearStreamedSectors();
        if (cleared.length > 0) {
          geoTerrainRef.current?.evictDynamicBuildingSectors(cleared);
        }
        const baseCount =
          resolved.activeBuildingSource === 'off' ? 0 : dynamicBuildingsRef.current.length;
        setDynamicBuildingCount(baseCount);
        setMinimapBuildings(
          resolved.activeBuildingSource === 'off' ? [] : [...dynamicBuildingsRef.current]
        );
      } else {
        const step = sceneryStreamerRef.current.step({
          lat: curLat,
          lon: curLon,
          headingDeg: curHeading,
          speedMs: curSpeedMs,
          altitudeMeters: curAltM,
          forceImmediate: true,
          buildingSourceMode: resolved.activeBuildingSource,
        });
        if (step.upsertedSector) {
          geoTerrainRef.current?.upsertDynamicBuildingSector(
            step.upsertedSector.sectorKey,
            step.upsertedSector.buildings
          );
        }
        const streamed = sceneryStreamerRef.current.getAllStreamedBuildings();
        setDynamicBuildingCount(dynamicBuildingsRef.current.length + streamed.length);
        setMinimapBuildings([...dynamicBuildingsRef.current, ...streamed]);
        if (step.needsLiveOsmSync) {
          void syncOpenBuildingsSector(
            curLat,
            curLon,
            step.targetSectorKey,
            resolved.activeBuildingSource
          );
        }
      }

      if (noticePrefix) {
        showHudNotice(
          `${noticePrefix}：${resolved.region.shortName} · ${resolved.activeMapMeta.shortLabel} / ${resolved.activeBuildingMeta.shortLabel}`,
          'sky',
          3200
        );
      }
    },
    [
      flightState.altitudeMeters,
      flightState.headingDeg,
      flightState.latitude,
      flightState.longitude,
      flightState.speedKmh,
      showHudNotice,
      syncOpenBuildingsSector,
    ]
  );

  const handleChangeMapPrefs = useCallback(
    (next: MapSourcePreferences) => {
      if (next.mode === 'manual') {
        setBgMode('globe_3d');
      }
      applyMapPreferencesNow(next, '🗺️ 已切換開源來源');
    },
    [applyMapPreferencesNow]
  );

  const handleResetMapPrefsToAuto = useCallback(() => {
    applyMapPreferencesNow({ ...DEFAULT_MAP_SOURCE_PREFS }, '🌏 已切回經緯度自動分區');
  }, [applyMapPreferencesNow]);

  useEffect(() => {
    safeWriteStorage('sim_credits', credits.toString());
  }, [credits]);

  useEffect(() => {
    safeWriteStorage('sim_unlocked_jets', JSON.stringify(unlockedAircraftIds));
  }, [unlockedAircraftIds]);

  useEffect(() => {
    safeWriteStorage('sim_current_jet', currentAircraftId);
  }, [currentAircraftId]);

  useEffect(() => {
    safeWriteStorage('sim_upgrades', JSON.stringify(upgradesMap));
  }, [upgradesMap]);

  useEffect(() => {
    safeWriteStorage('sim_paints', JSON.stringify(selectedPaintMap));
  }, [selectedPaintMap]);

  const handleSelectQualityMode = useCallback((nextMode: QualitySettingMode) => {
    setQualityMode(nextMode);
    qualityModeRef.current = nextMode;
    safeWriteStorage(QUALITY_MODE_STORAGE_KEY, nextMode);
    const controller = qualityControllerRef.current;
    if (controller) {
      controller.setQualityMode(nextMode);
    } else if (nextMode !== 'auto') {
      const level: EffectiveQualityLevel =
        nextMode === 'low' ? 'LOW' : nextMode === 'med' ? 'MED' : 'HIGH';
      effectiveQualityLevelRef.current = level;
      setEffectiveQualityLevel(level);
    }
    const latestDiag = geoTerrainRef.current?.getMapPerformanceDiagnostics();
    if (latestDiag) {
      if (typeof window !== 'undefined') {
        (window as unknown as { __flightMapDiagnostics?: MapPerformanceDiagnostics }).__flightMapDiagnostics =
          latestDiag;
      }
      setMapDiagnostics(latestDiag);
    }
  }, []);

  const handleSelectSatelliteAbMode = useCallback(
    (mode: SatelliteAbMode) => {
      setBgMode('globe_3d');
      const snap = geoTerrainRef.current?.setSatelliteAbMode(mode);
      const latestDiag = geoTerrainRef.current?.getMapPerformanceDiagnostics();
      if (latestDiag) {
        if (typeof window !== 'undefined') {
          (
            window as unknown as {
              __flightMapDiagnostics?: MapPerformanceDiagnostics;
            }
          ).__flightMapDiagnostics = latestDiag;
        }
        setMapDiagnostics(latestDiag);
      }
      if (snap) {
        if (mode === 'custom_api' && !snap.customConfig.configured) {
          showHudNotice(
            `⚠️ ${snap.customConfig.configError || '尚未設定自申請衛星圖磚 API（VITE_CUSTOM_SATELLITE_TILE_URL）'}`,
            'amber',
            4500
          );
        } else {
          showHudNotice(
            mode === 'custom_api'
              ? '🛰️ 已切換至「自申請 API」衛星圖磚（A/B 實測中）'
              : '🛰️ 已切換至「內建衛星」圖磚（A/B 對照組）',
            'sky',
            2800
          );
        }
      }
    },
    [showHudNotice]
  );

  const handleResetSatelliteAb = useCallback(() => {
    geoTerrainRef.current?.resetSatelliteAbBenchmark();
    const latestDiag = geoTerrainRef.current?.getMapPerformanceDiagnostics();
    if (latestDiag) {
      if (typeof window !== 'undefined') {
        (
          window as unknown as {
            __flightMapDiagnostics?: MapPerformanceDiagnostics;
          }
        ).__flightMapDiagnostics = latestDiag;
      }
      setMapDiagnostics(latestDiag);
    }
    showHudNotice('🔄 已重置衛星圖磚 A/B 實測數據', 'sky', 2200);
  }, [showHudNotice]);

  useEffect(() => {
    const handleQuota = () => setQuotaExceeded(true);
    const handleExternalMapScriptError = () => {
      setBgMode((prev) => {
        if (prev === 'google_maps') {
          showHudNotice('⚠️ Google 3D 地圖發生瀏覽器相容性錯誤，已自動切換為高解析 3D 衛星地球圖層', 'amber', 4200);
          return 'globe_3d';
        }
        return prev;
      });
    };
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    window.addEventListener('external-map-script-error', handleExternalMapScriptError);
    return () => {
      window.removeEventListener('gmp-quota-exceeded', handleQuota);
      window.removeEventListener('external-map-script-error', handleExternalMapScriptError);
    };
  }, [showHudNotice]);

  const switchAircraftInScene = useCallback((jetId: string, paintIdx: number) => {
    if (!sceneRef.current || !physicsRef.current) return;
    const loadToken = ++aircraftLoadTokenRef.current;
    const currentJet = AIRCRAFT_REGISTRY.find((a) => a.id === jetId) || AIRCRAFT_REGISTRY[0];
    const upgrades = upgradesMap[jetId] || { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 };

    if (activeCustomGlbBlobUrlRef.current) {
      URL.revokeObjectURL(activeCustomGlbBlobUrlRef.current);
      activeCustomGlbBlobUrlRef.current = null;
    }

    physicsRef.current.setAircraft(currentJet, upgrades);
    physicsRef.current.resetFaultConstraints(true);

    if (jetBundleRef.current) {
      sceneRef.current.remove(jetBundleRef.current.group);
      disposeAircraftBundle(jetBundleRef.current);
      jetBundleRef.current = null;
    }

    const newBundle = buildAircraftMesh(jetId, paintIdx);
    newBundle.updateGear(
      physicsRef.current.gearDeployProgress,
      0,
      physicsRef.current.gearCompression,
      physicsRef.current.noseWheelSteerRad
    );
    newBundle.setCockpitMode(cameraModeRef.current === 'cockpit');
    applyAircraftBundleQuality(
      newBundle,
      effectiveQualityLevelRef.current,
      aircraftMaxAnisotropyRef.current
    );
    sceneRef.current.add(newBundle.group);
    jetBundleRef.current = newBundle;
    softbodyRef.current?.attachAircraft(newBundle.group);
    softbodyShakeRef.current = 0;
    lastSoftbodySigRef.current = '';
    if (softbodyRef.current) {
      setSoftbodyStatus(softbodyRef.current.getStatusSnapshot());
    }
    const statsInit = computeBundleGeometryStats(newBundle.group);
    setActiveModelInfo({
      source: 'procedural',
      label: jetId.toUpperCase(),
      meshes: statsInit.meshCount,
      vertices: statsInit.vertexCount,
    });
    setCustomGlbName(null);

    // Default / configured external GLB hot-swap (tries primary + fallback filenames for F-16C)
    const glbSpec = getAircraftGlbModelSpec(jetId);
    const candidateUrls =
      jetId === 'f16' && (!glbSpec.modelUrl || glbSpec.modelUrl === TRIPO_F16C_GLB_FALLBACK_PATHS[0])
        ? TRIPO_F16C_GLB_FALLBACK_PATHS
        : glbSpec.modelUrl
          ? [glbSpec.modelUrl]
          : [];
    if (candidateUrls.length > 0) {
      void (async () => {
        for (const candidateUrl of candidateUrls) {
          const { bundle: loadedBundle, usedFallback, resolvedUrl } =
            await loadAircraftModelWithFallback(jetId, () => newBundle, {
              explicitModelUrl: candidateUrl,
              autoDetectForwardAxis: true,
              qualityLevel: effectiveQualityLevelRef.current,
              gpuMaxAnisotropy: aircraftMaxAnisotropyRef.current,
            });
          if (usedFallback) continue;
          if (
            loadToken !== aircraftLoadTokenRef.current ||
            !sceneRef.current ||
            !physicsRef.current
          ) {
            disposeAircraftBundle(loadedBundle);
            return;
          }
          if (jetBundleRef.current) {
            sceneRef.current.remove(jetBundleRef.current.group);
            disposeAircraftBundle(jetBundleRef.current);
          }
          loadedBundle.updateGear(
            physicsRef.current.gearDeployProgress,
            0,
            physicsRef.current.gearCompression,
            physicsRef.current.noseWheelSteerRad
          );
          loadedBundle.setCockpitMode(cameraModeRef.current === 'cockpit');
          applyAircraftBundleQuality(
            loadedBundle,
            effectiveQualityLevelRef.current,
            aircraftMaxAnisotropyRef.current
          );
          sceneRef.current.add(loadedBundle.group);
          jetBundleRef.current = loadedBundle;
          softbodyRef.current?.attachAircraft(loadedBundle.group);
          const loadedBounds = computeAircraftSolidBounds(loadedBundle.group);
          aircraftCamBoundsRef.current = loadedBounds;
          camOrbitRef.current.distance = loadedBounds.defaultDistanceM;
          snapCameraRef.current = true;
          const glbStats = computeBundleGeometryStats(loadedBundle.group);
          const labelName = resolvedUrl
            ? decodeURIComponent(resolvedUrl.split('/').pop() || `${jetId}.glb`)
            : `${jetId}.glb`;
          setCustomGlbName(labelName);
          setActiveModelInfo({
            source: 'glb',
            label: jetId.toUpperCase(),
            meshes: glbStats.meshCount,
            vertices: glbStats.vertexCount,
          });
          return;
        }
      })();
    }

    const jetProfile = getAircraftProfile(jetId);
    const nextBounds = computeAircraftSolidBounds(newBundle.group);
    aircraftCamBoundsRef.current = nextBounds;
    inputsRef.current.reverseThrust = false;
    camOrbitRef.current.distance = nextBounds.defaultDistanceM;
    snapCameraRef.current = true;
    wingtipVortexRef.current?.clear();
    if (jetProfile.isCivilian || (jetProfile.baseStats.cannonRate <= 0 && jetProfile.baseStats.missileCount <= 0)) {
      inputsRef.current.firingCannon = false;
      preferredTargetIdRef.current = null;
      activeTargetRef.current = null;
    }
    const nextEnv = getAutopilotEnvelope(jetId);
    setAutopilotState((prev) => {
      const nextAp: AutopilotState = {
        ...prev,
        aircraftId: nextEnv.aircraftId,
        category: nextEnv.category,
        profileLabel: nextEnv.profileLabel,
        strategyBadge: nextEnv.strategyBadge,
        ...(prev.enabled || aiFlightPlanRef.current
          ? {}
          : {
              targetAltitudeMeters: nextEnv.cruiseAltMeters,
              targetSpeedKnots: nextEnv.vCruiseTasKnots,
              targetMach: nextEnv.cruiseMach,
            }),
      };
      autopilotRef.current = nextAp;
      return nextAp;
    });
  }, [upgradesMap]);

  const handleUploadCustomGlb = useCallback(
    async (url: string, fileName: string, targetJetId?: string) => {
      if (!sceneRef.current || !physicsRef.current) {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        return;
      }
      const loadToken = ++aircraftLoadTokenRef.current;
      const effectiveJetId = targetJetId || currentAircraftId;
      const spec = getAircraftGlbModelSpec(effectiveJetId);
      if (targetJetId && targetJetId !== currentAircraftId) {
        const nextJet = AIRCRAFT_REGISTRY.find((a) => a.id === targetJetId);
        if (nextJet) {
          const upgrades = upgradesMap[targetJetId] || { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 };
          physicsRef.current.setAircraft(nextJet, upgrades);
          setCurrentAircraftId(targetJetId);
        }
      }
      try {
        const customBundle = await loadCustomGlbAircraft(url, {
          aircraftId: effectiveJetId,
          targetLengthMeters: spec.targetLengthMeters,
          dualExhaust: spec.dualExhaust,
          autoDetectForwardAxis: true,
          qualityLevel: effectiveQualityLevelRef.current,
          gpuMaxAnisotropy: aircraftMaxAnisotropyRef.current,
        });
        if (
          loadToken !== aircraftLoadTokenRef.current ||
          !sceneRef.current ||
          !physicsRef.current
        ) {
          disposeAircraftBundle(customBundle);
          if (url.startsWith('blob:') && url !== activeCustomGlbBlobUrlRef.current) {
            URL.revokeObjectURL(url);
          }
          return;
        }
        if (activeCustomGlbBlobUrlRef.current && activeCustomGlbBlobUrlRef.current !== url) {
          URL.revokeObjectURL(activeCustomGlbBlobUrlRef.current);
        }
        activeCustomGlbBlobUrlRef.current = url.startsWith('blob:') ? url : null;

        if (jetBundleRef.current) {
          sceneRef.current.remove(jetBundleRef.current.group);
          disposeAircraftBundle(jetBundleRef.current);
        }
        physicsRef.current.resetFaultConstraints(true);
        customBundle.updateGear(
          physicsRef.current.gearDeployProgress,
          0,
          physicsRef.current.gearCompression,
          physicsRef.current.noseWheelSteerRad
        );
        customBundle.setCockpitMode(cameraModeRef.current === 'cockpit');
        applyAircraftBundleQuality(
          customBundle,
          effectiveQualityLevelRef.current,
          aircraftMaxAnisotropyRef.current
        );
        sceneRef.current.add(customBundle.group);
        jetBundleRef.current = customBundle;
        softbodyRef.current?.attachAircraft(customBundle.group);
        softbodyShakeRef.current = 0;
        lastSoftbodySigRef.current = '';
        if (softbodyRef.current) {
          setSoftbodyStatus(softbodyRef.current.getStatusSnapshot());
        }
        const customBounds = computeAircraftSolidBounds(customBundle.group);
        aircraftCamBoundsRef.current = customBounds;
        camOrbitRef.current.distance = customBounds.defaultDistanceM;
        snapCameraRef.current = true;
        setCustomGlbName(fileName);
        const glbStats = computeBundleGeometryStats(customBundle.group);
        setActiveModelInfo({
          source: 'glb',
          label: effectiveJetId.toUpperCase(),
          meshes: glbStats.meshCount,
          vertices: glbStats.vertexCount,
        });
        const triCount = glbStats.triangleCount;
        const isMerged = Boolean(customBundle.group.userData.isMergedMesh);
        const budget = customBundle.group.userData.glbPerformanceBudget as
          | { maxTextureSize?: number; isHighPoly?: boolean }
          | undefined;
        const modeLabel = isMerged ? '整機／分段殘骸模式' : '分件斷裂模式';
        const perfHint = budget?.isHighPoly
          ? `（已限制貼圖 ≤ ${budget.maxTextureSize ?? 1024}px 防卡頓）`
          : '';
        showHudNotice(
          `✅ 已載入 ${fileName}${triCount > 0 ? ` · ${Math.round(triCount / 1000)}k 面` : ''} · ${modeLabel}${perfHint}`,
          'emerald',
          4200
        );
      } catch {
        if (url.startsWith('blob:') && url !== activeCustomGlbBlobUrlRef.current) {
          URL.revokeObjectURL(url);
        }
        showHudNotice(
          `⚠️ 找不到或無法解析 ${fileName}；請確認已放入 public/models/ 或直接拖放本機 .glb 檔案`,
          'amber',
          4600
        );
      }
    },
    [currentAircraftId, showHudNotice, upgradesMap]
  );

  const handleResetCamera = useCallback(() => {
    const isCockpit = cameraModeRef.current === 'cockpit';
    const defaultDist = aircraftCamBoundsRef.current.defaultDistanceM;
    camOrbitRef.current = {
      yawOffset: 0,
      pitchOffset: isCockpit ? 0 : 0.22,
      distance: defaultDist,
    };
    flybyLookRef.current = { yawOffset: 0, pitchOffset: 0 };
    setCameraOrbitDeg({ azimuth: 0, elevation: isCockpit ? 0 : 13 });
  }, []);

  // Single-mount Three.js Simulation (Floating Origin + 1:1 Earth Scale + GeoFS Drag Camera)
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    reportBootMilestone(22, 'HUD 儀表板、更多選單與新手教學模組就緒');

    let disposed = false;
    let rafId = 0;
    let softwareTimerId = 0;
    const cleanups: Array<() => void> = [];

    const yieldBootFrame = () =>
      new Promise<void>((resolve) => {
        if (disposed) {
          resolve();
          return;
        }
        if (document.visibilityState === 'hidden') {
          window.setTimeout(resolve, 0);
          return;
        }
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        requestAnimationFrame(finish);
        window.setTimeout(finish, 34);
      });

    const bootSimulation = async () => {
      try {
        await yieldBootFrame();
        if (disposed) return;
        reportBootMilestone(28, '操控介面、目的地指示器與自動駕駛就緒');

        const isSoftwareGl = (() => {
          const gl = document.createElement('canvas').getContext('webgl2');
          if (!gl) return true;
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
          const gpu = String(gl.getParameter(param));
          gl.getExtension('WEBGL_lose_context')?.loseContext();
          return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
        })();
        const isMobileViewport =
          isSoftwareGl ||
          /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent) ||
          ((navigator.maxTouchPoints ?? 0) > 0 && Math.min(window.innerWidth || 9999, window.innerHeight || 9999) < 900);

        let renderer: THREE.WebGLRenderer;

        const afterDraw = isSoftwareGl
          ? (fn: FrameRequestCallback) => {
              const gl = renderer.getContext() as WebGL2RenderingContext;
              const sync = typeof gl.fenceSync === 'function' ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
              gl.flush();
              if (!sync) {
                softwareTimerId = window.setTimeout(() => {
                  if (!disposed) rafId = requestAnimationFrame(fn);
                }, 16);
                return softwareTimerId;
              }
              const poll = () => {
                if (disposed) {
                  gl.deleteSync(sync);
                  return;
                }
                const status = gl.getSyncParameter(sync, gl.SYNC_STATUS);
                if (status === gl.UNSIGNALED) {
                  softwareTimerId = window.setTimeout(poll, 4);
                } else {
                  gl.deleteSync(sync);
                  softwareTimerId = window.setTimeout(() => {
                    if (!disposed) rafId = requestAnimationFrame(fn);
                  }, 16);
                }
              };
              softwareTimerId = window.setTimeout(poll, 4);
              return softwareTimerId;
            }
          : (fn: FrameRequestCallback) => {
              rafId = requestAnimationFrame(fn);
              return rafId;
            };

        const scene = new THREE.Scene();
        const sceneFog = new THREE.FogExp2(0x9fd2f9, 0.000014);
        scene.fog = sceneFog;
        sceneRef.current = scene;

        const vw = Math.max(1, window.innerWidth || 390);
        const vh = Math.max(1, window.innerHeight || 667);

        const camera = new THREE.PerspectiveCamera(
          65,
          vw / vh,
          0.5,
          25000000
        );
        camera.position.set(0, 7.5, 33);
        const chaseCamState = createChaseCameraState();
        const camTransitionState = createCameraTransitionState(cameraModeRef.current);

        try {
          renderer = new THREE.WebGLRenderer({
            antialias: !isSoftwareGl,
            alpha: true,
            logarithmicDepthBuffer: true,
            powerPreference: 'high-performance',
          });
        } catch {
          try {
            renderer = new THREE.WebGLRenderer({
              antialias: false,
              alpha: true,
              powerPreference: 'default',
            });
          } catch {
            reportBootError('瀏覽器 WebGL 無法初始化，請啟用硬體加速後重新整理');
            showHudNotice('⚠️ 瀏覽器 WebGL 無法初始化，請啟用硬體加速後重新整理', 'amber', 6000);
            return;
          }
        }
        cleanups.push(() => renderer.dispose());

        renderer.setClearColor(0x000000, 0);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = 1.15;
        renderer.shadowMap.enabled = !isSoftwareGl;
        renderer.shadowMap.type = THREE.PCFShadowMap ?? THREE.BasicShadowMap;
        const gpuMaxAniso = renderer.capabilities.getMaxAnisotropy();
        aircraftMaxAnisotropyRef.current = gpuMaxAniso;
        setMaxAircraftTextureAnisotropy(gpuMaxAniso);
        renderer.setPixelRatio(
          isSoftwareGl ? 1.0 : Math.min(window.devicePixelRatio || 1, isMobileViewport ? 1.25 : 1.5)
        );
        renderer.setSize(vw, vh);
        renderer.domElement.style.touchAction = 'none';

        mountEl.innerHTML = '';
        mountEl.appendChild(renderer.domElement);

        // Dynamic atmospheric HDR PMREM environment (sky zenith + horizon + sun disc + cloud band + ocean/land bounce)
        const skyEnvCtrl = new DynamicSkyEnvController(renderer, scene);
        skyEnvCtrl.update(
          {
            sunDir: { x: 0.45, y: 0.65, z: 0.35 },
            daylightFactor: timeOfDayRef.current === 'night' ? 0.08 : timeOfDayRef.current === 'sunset' ? 0.42 : 1.0,
            altitudeMeters: 1500,
            cloudCoverage: 0.25,
            isOverOcean: false,
            qualityLevel: isSoftwareGl ? 'LOW' : 'HIGH',
            isSoftwareGl,
          },
          true
        );
        scene.environmentIntensity = 0.85;
        cleanups.push(() => skyEnvCtrl.dispose());

        reportBootMilestone(36, 'WebGL 渲染器、相機與反射環境建立完成');

        // Lighting
        const sunLight = new THREE.DirectionalLight(0xfffaed, 2.2);
        sunLight.position.set(50, 75, 40);
        sunLight.target.position.set(0, 0, 0);
        sunLight.castShadow = !isSoftwareGl;
        const shadowSize = isMobileViewport ? 1024 : 2048;
        sunLight.shadow.mapSize.set(shadowSize, shadowSize);
        sunLight.shadow.camera.near = 25;
        sunLight.shadow.camera.far = 145;
        const d = 16;
        sunLight.shadow.camera.left = -d;
        sunLight.shadow.camera.right = d;
        sunLight.shadow.camera.top = d;
        sunLight.shadow.camera.bottom = -d;
        sunLight.shadow.bias = -0.00018;
        sunLight.shadow.normalBias = 0.032;
        sunLight.shadow.radius = 2.0;
        sunLightRef.current = sunLight;
        scene.add(sunLight);
        scene.add(sunLight.target);

        const hemiLight = new THREE.HemisphereLight(0x7dd3fc, 0x334155, 1.15);
        hemiLightRef.current = hemiLight;
        scene.add(hemiLight);

        const ambientFill = new THREE.AmbientLight(0xe2e8f0, 0.48);
        scene.add(ambientFill);

        // 0. Physical Rayleigh + Mie Atmospheric Scattering Sky Dome
        const skyDome = createSkyDomeMesh();
        scene.add(skyDome.mesh);

        reportBootMilestone(42, '場景光影與大氣散射天空建立完成');
        await yieldBootFrame();
        if (disposed) return;

        // 1. Physics & Initial Fighter Jet / Cockpit
        const demManager = new GlobalTerrariumDemManager();
        cleanups.push(() => demManager.dispose());

        const initId = currentAircraftId;
        const initialJet = AIRCRAFT_REGISTRY.find((a) => a.id === initId) || AIRCRAFT_REGISTRY[0];
        const initialUpgrades = upgradesMap[initId] || { engine: 1, aerodynamics: 1, durability: 1, weapons: 1 };
        const physics = new FlightPhysics(initialJet, initialUpgrades);
        const elevTracker = new GoogleElevationTerrainTracker(
          GLOBAL_AIRPORTS,
          navAirportRef.current?.elevationMeters ?? 33
        );
        elevTrackerRef.current = elevTracker;
        physics.setRenderedTileSegs(isSoftwareGl ? 24 : 48);
        physics.setTerrainBiomeSampler((lat, lon, airports) =>
          demManager.sampleBiomeAt(lat, lon, airports)
        );
        physics.setExternalSurfaceProvider((lat, lon) => {
          const proc = proceduralWorldRef.current;
          if (worldMapModeRef.current === 'procedural' && proc && proc.isEnabled()) {
            return proc.sampleAtLatLon(lat, lon);
          }
          return elevTracker.sampleAt(lat, lon);
        });
        physics.setUnlimitedLimits(unlimitedLimitsRef.current);
        physicsRef.current = physics;

        reportBootMilestone(50, '飛行物理引擎與高程採樣模組就緒');

        const initialPaintIdx = selectedPaintMap[initId] || 0;
        const jetBundle = buildAircraftMesh(initId, initialPaintIdx);
        jetBundle.setCockpitMode(cameraModeRef.current === 'cockpit');
        jetBundleRef.current = jetBundle;
        scene.add(jetBundle.group);
        const bootStats = computeBundleGeometryStats(jetBundle.group);
        setActiveModelInfo({
          source: 'procedural',
          label: initId.toUpperCase(),
          meshes: bootStats.meshCount,
          vertices: bootStats.vertexCount,
        });
        const initCamBounds = computeAircraftSolidBounds(jetBundle.group);
        aircraftCamBoundsRef.current = initCamBounds;
        camOrbitRef.current.distance = initCamBounds.defaultDistanceM;
        camera.fov = 50;
        camera.near = computeExteriorNearPlane(
          initCamBounds.defaultDistanceM,
          initCamBounds.minDistanceM
        );
        camera.updateProjectionMatrix();

        // Force-attempt default external GLB on boot (removes & disposes procedural mesh so zero overlap)
        const bootLoadToken = aircraftLoadTokenRef.current;
        const bootGlbSpec = getAircraftGlbModelSpec(initId);
        const bootCandidates =
          initId === 'f16' && (!bootGlbSpec.modelUrl || bootGlbSpec.modelUrl === TRIPO_F16C_GLB_FALLBACK_PATHS[0])
            ? TRIPO_F16C_GLB_FALLBACK_PATHS
            : bootGlbSpec.modelUrl
              ? [bootGlbSpec.modelUrl]
              : [];
        if (bootCandidates.length > 0) {
          void (async () => {
            for (const candidateUrl of bootCandidates) {
              const { bundle: loadedBundle, usedFallback, resolvedUrl } =
                await loadAircraftModelWithFallback(initId, () => jetBundle, {
                  explicitModelUrl: candidateUrl,
                  autoDetectForwardAxis: true,
                  qualityLevel: isSoftwareGl ? 'LOW' : effectiveQualityLevelRef.current,
                  gpuMaxAnisotropy: aircraftMaxAnisotropyRef.current,
                });
              if (usedFallback) continue;
              if (disposed || bootLoadToken !== aircraftLoadTokenRef.current) {
                disposeAircraftBundle(loadedBundle);
                return;
              }
              if (jetBundleRef.current) {
                scene.remove(jetBundleRef.current.group);
                disposeAircraftBundle(jetBundleRef.current);
              }
              loadedBundle.updateGear(
                physics.gearDeployProgress,
                0,
                physics.gearCompression,
                physics.noseWheelSteerRad
              );
              loadedBundle.setCockpitMode(cameraModeRef.current === 'cockpit');
              applyAircraftBundleQuality(
                loadedBundle,
                isSoftwareGl ? 'LOW' : effectiveQualityLevelRef.current,
                aircraftMaxAnisotropyRef.current
              );
              scene.add(loadedBundle.group);
              jetBundleRef.current = loadedBundle;
              softbodyRef.current?.attachAircraft(loadedBundle.group);
              const loadedBounds = computeAircraftSolidBounds(loadedBundle.group);
              aircraftCamBoundsRef.current = loadedBounds;
              camOrbitRef.current.distance = loadedBounds.defaultDistanceM;
              snapCameraRef.current = true;
              const glbStats = computeBundleGeometryStats(loadedBundle.group);
              const decodedName = resolvedUrl
                ? decodeURIComponent(resolvedUrl.split('/').pop() || `${initId}.glb`)
                : `${initId}.glb`;
              setCustomGlbName(decodedName);
              setActiveModelInfo({
                source: 'glb',
                label: initId.toUpperCase(),
                meshes: glbStats.meshCount,
                vertices: glbStats.vertexCount,
              });
              return;
            }
          })();
        }
        cleanups.push(() => {
          aircraftLoadTokenRef.current += 1;
          if (activeCustomGlbBlobUrlRef.current) {
            URL.revokeObjectURL(activeCustomGlbBlobUrlRef.current);
            activeCustomGlbBlobUrlRef.current = null;
          }
          if (jetBundleRef.current) {
            scene.remove(jetBundleRef.current.group);
            disposeAircraftBundle(jetBundleRef.current);
            jetBundleRef.current = null;
          }
          disposeAircraftLoaders();
        });

        // Soft Ground Contact Shadow projected flush onto runway / terrain beneath aircraft
        const groundShadow = createAircraftGroundShadow();
        scene.add(groundShadow.mesh);

        // Zero-GC VFX Object Pool (bullets, missiles, flares, explosions, smoke puffs & sonic shockwaves)
        const vfxPool = new VfxObjectPool(scene);
        vfxPoolRef.current = vfxPool;
        cleanups.push(() => vfxPool.dispose());
        const softbodyCtrl = new SoftbodyBreakupController(scene);
        softbodyCtrl.setEnabled(softbodyBreakupEnabledRef.current);
        softbodyCtrl.attachAircraft(jetBundle.group);
        softbodyRef.current = softbodyCtrl;
        cleanups.push(() => {
          softbodyRef.current = null;
          softbodyCtrl.dispose();
        });
        const lowAltWakeSystem = new LowAltWakeInstancedSystem(scene);
        cleanups.push(() => lowAltWakeSystem.dispose());
        const wingtipVortexRibbons = new WingtipVortexRibbonSystem(scene);
        wingtipVortexRef.current = wingtipVortexRibbons;
        cleanups.push(() => {
          wingtipVortexRef.current = null;
          wingtipVortexRibbons.dispose();
        });
        const machVaporCone = new MachVaporConeSystem(scene);
        cleanups.push(() => machVaporCone.dispose());

        reportBootMilestone(56, '飛機模型、座艙與尾焰特效系統完成');
        await yieldBootFrame();
        if (disposed) return;

        // 2. 1:1 Global Earth Sphere, GeoTerrainSystem, Runways & Weather Systems
        const earthTexture = createProceduralEarthTexture();
        const earthBumpTexture = createProceduralBumpTexture();
        const cloudsTexture = createProceduralCloudsTexture();
        const cloudDetailTexture = createCloudDetailNoiseTexture(256);
        cleanups.push(() => {
          cloudsTexture.dispose();
          cloudDetailTexture.dispose();
        });
        const planetEarth = createPlanetEarthMaterial(
          earthTexture,
          earthBumpTexture,
          isSoftwareGl,
          cloudsTexture,
          cloudDetailTexture
        );
        const earthMat = planetEarth.material;
        earthMat.polygonOffset = true;
        earthMat.polygonOffsetFactor = 6;
        earthMat.polygonOffsetUnits = 6;
        const earthMesh = new THREE.Mesh(
          new THREE.SphereGeometry(
            EARTH_RADIUS - 2200,
            isMobileViewport ? 96 : 160,
            isMobileViewport ? 64 : 112
          ),
          earthMat
        );
        earthMesh.name = 'planet_earth';
        earthMesh.renderOrder = -3;
        earthMesh.frustumCulled = false;
        scene.add(earthMesh);
        cleanups.push(() => {
          earthMesh.geometry.dispose();
          earthMat.dispose();
          earthTexture.dispose();
          earthBumpTexture.dispose();
        });

        reportBootMilestone(64, '3D 地球球體與全球雲層材質建立完成');
        await yieldBootFrame();
        if (disposed) return;

        const geoTerrain = new GeoTerrainSystem(
          GLOBAL_AIRPORTS,
          renderer.capabilities.getMaxAnisotropy(),
          isSoftwareGl,
          { cloudsTexture, cloudDetailTexture },
          demManager
        );
        geoTerrainRef.current = geoTerrain;
        cleanups.push(() => {
          geoTerrainRef.current = null;
          geoTerrain.dispose();
        });

        const proceduralWorld = new ProceduralTerrainChunkManager(
          proceduralSeedRef.current,
          effectiveQualityLevelRef.current
        );
        proceduralWorld.setAnchorFromSurfacePoint(physics.position);
        scene.add(proceduralWorld.group);
        proceduralWorldRef.current = proceduralWorld;
        if (worldMapModeRef.current === 'procedural') {
          proceduralWorld.setEnabled(true);
          physics.setProceduralTerrainEnabled(false);
          const spawnPos = new THREE.Vector3();
          const spawnFwd = new THREE.Vector3();
          const { elevationM } = proceduralWorld.getRunwaySpawnWorld(140, spawnPos, spawnFwd);
          physics.respawnAtWorldPose(spawnPos, spawnFwd, 145, elevationM);
          elevTracker.setBaseReferenceMsl(elevationM);
          proceduralWorld.ensureImmediateChunksAround(spawnPos, 2, spawnPos);
          proceduralWorld.update(spawnPos, spawnPos);
          snapCameraRef.current = true;
          const bootSnap = physics.update(0.001, inputsRef.current, autopilotRef.current);
          setFlightState(bootSnap);
          setFlightSurfaces({ gearDown: true, flapsLevel: 1, wheelBrakes: false });
          const diag = proceduralWorld.getDiagnostics();
          (window as unknown as { __proceduralWorldDiag?: ProceduralWorldDiagnostics }).__proceduralWorldDiag =
            diag;
          setProceduralStats(diag);
        }
        cleanups.push(() => {
          proceduralWorldRef.current = null;
          scene.remove(proceduralWorld.group);
          proceduralWorld.dispose();
        });

        let activeQualityPreset!: QualityPresetConfig;
        const applyQualityPreset = (preset: QualityPresetConfig) => {
          activeQualityPreset = preset;
          geoTerrain.setQualityConfig(preset);
          proceduralWorld.setQualityLevel(preset.effectiveLevel);
          vfxPool.setParticleBudgetScale(preset.particleCapScale);
          softbodyCtrl.setQualityLevel(preset.effectiveLevel);
          wingtipVortexRibbons.setQualityScale(preset.particleCapScale);
          lowAltWakeSystem.setParticleBudgetScale(preset.particleCapScale);
          const shadowEnabled = !isSoftwareGl && preset.enableShadows;
          if (renderer.shadowMap.enabled !== shadowEnabled) {
            renderer.shadowMap.enabled = shadowEnabled;
            renderer.shadowMap.needsUpdate = true;
          }
          sunLight.castShadow = shadowEnabled;
          applyAircraftBundleQuality(
            jetBundleRef.current,
            preset.effectiveLevel,
            aircraftMaxAnisotropyRef.current
          );
          if (effectiveQualityLevelRef.current !== preset.effectiveLevel) {
            effectiveQualityLevelRef.current = preset.effectiveLevel;
            setEffectiveQualityLevel(preset.effectiveLevel);
          }
        };
        const qualityController = new AdaptiveQualityController(renderer, {
          isSoftwareGl,
          initialMode: qualityModeRef.current,
          onTierChange: (preset) => applyQualityPreset(preset),
        });
        qualityControllerRef.current = qualityController;
        cleanups.push(() => {
          qualityControllerRef.current = null;
        });
        activeQualityPreset = qualityController.getPreset();
        applyQualityPreset(activeQualityPreset);

        // Real-World 1:1 Meter Airport Runways (terrain-aligned height + pulsating additive lights)
        const airportBundles = buildGlobalAirportRunwayBundles(GLOBAL_AIRPORTS, {
          getGroundElevationMeters: (lat, lon) => sampleProceduralTerrainElevation(lat, lon, GLOBAL_AIRPORTS),
        });
        airportBundlesRef.current = airportBundles;
        cleanups.push(() => disposeRunwayBundles(airportBundles));
        for (const bundle of airportBundles) {
          bundle.group.frustumCulled = false;
          scene.add(bundle.group);
        }

        // Volumetric 14 km Cloud Deck, 360° Multi-Layer Cloud Sea & Precipitation Particles
        const cloudLayer = createVolumetricCloudLayerMesh(cloudsTexture, isSoftwareGl, cloudDetailTexture);
        const cloudsMesh = cloudLayer.mesh;
        cloudsMeshRef.current = cloudsMesh;
        scene.add(cloudsMesh);
        cleanups.push(() => cloudLayer.dispose());

        const volumetricClouds360 = createVolumetricClouds360System(isSoftwareGl, isMobileViewport);
        scene.add(volumetricClouds360.mesh);
        cleanups.push(() => volumetricClouds360.dispose());

        const precipSystem = createPrecipitationSystem(isSoftwareGl);
        scene.add(precipSystem.group);
        cleanups.push(() => precipSystem.dispose());

        // Rayleigh Atmosphere Halo (exact 100 km Kármán Line boundary)
        const atmosphereMesh = createAtmosphereGlowMesh();
        scene.add(atmosphereMesh);

        // Distant Cosmic Starfield
        const starfield = createStarfield();
        scene.add(starfield);
        cleanups.push(() => {
          atmosphereMesh.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.geometry.dispose();
              if (Array.isArray(child.material)) {
                for (const m of child.material) m.dispose();
              } else {
                child.material.dispose();
              }
            }
          });
          starfield.geometry.dispose();
          if (Array.isArray(starfield.material)) {
            for (const m of starfield.material) m.dispose();
          } else {
            starfield.material.dispose();
          }
        });

        reportBootMilestone(70, '地形網格、跑道與天氣系統初始化完成');
        await yieldBootFrame();
        if (disposed) return;

        // 3. Radar/Minimap Entities & Non-Blocking Background Map Tile Streaming
        const { droneTargets, droneGroup, waypointRings, ringGroup } = createEarthAirSpaceEntities();
        dronesRef.current = droneTargets;
        ringsRef.current = waypointRings;
        droneGroupRef.current = droneGroup;
        ringGroupRef.current = ringGroup;
        setWaypointRingsList([...waypointRings]);
        scene.add(droneGroup);
        scene.add(ringGroup);

        const initCfg = resolveEffectiveMapConfig(25.08, 121.23, mapSourcePrefsRef.current);
        reportBootMilestone(78, '空域雷達目標與地圖圖資設定完成');
        geoTerrain.setMapSourceConfig(
          initCfg.activeMapSource,
          initCfg.mapFallbackChain,
          initCfg.activeBuildingSource
        );
        geoTerrain.setMapFallbackListener(({ failedSource, fallbackSource }) => {
          setMapFallbackNotice(
            `圖磚自動備援：${OPEN_MAP_SOURCES[failedSource].shortLabel} → ${OPEN_MAP_SOURCES[fallbackSource].shortLabel}`
          );
        });
        geoTerrain.setDynamicBuildings(dynamicBuildingsRef.current);
        scene.add(geoTerrain.group);

        reportBootMilestone(84, '背景非同步圖資與小地圖串流啟動');
        await yieldBootFrame();
        if (disposed) return;

    const _tmpDroneVec = new THREE.Vector3();
    const _projTargetVec = new THREE.Vector3();
    const _tmpZeroVel = new THREE.Vector3(0, 0, 0);
    const _tmpTipPos = new THREE.Vector3();
    const _tmpTipLeftPos = new THREE.Vector3();
    const _tmpTipRightPos = new THREE.Vector3();
    const _tmpNozzlePos = new THREE.Vector3();
    const _tmpWakeGroundPos = new THREE.Vector3();
    const _tmpHeadYaw = new THREE.Quaternion();
    const _tmpHeadPitch = new THREE.Quaternion();
    const _tmpTiltQuat = new THREE.Quaternion();
    const _invJetQuat = new THREE.Quaternion();
    const _tmpSunLocal = new THREE.Vector3();
    const _localGroundNorm = new THREE.Vector3(0, 1, 0);
    const _exhaustGroundClearance = {
      cgHeightAboveGroundM: 0,
      localGroundNormal: _localGroundNorm,
    };
    const _axisY = new THREE.Vector3(0, 1, 0);
    const _axisX = new THREE.Vector3(1, 0, 0);
    const _axisZ = new THREE.Vector3(0, 0, 1);
    const _tmpCombinerWorld = new THREE.Vector3();
    const _tmpBoresightWorld = new THREE.Vector3();
    const _tmpBoresightNdc: NdcCorner = { x: 0, y: 0, z: 0 };
    const _combinerNdcCorners: [NdcCorner, NdcCorner, NdcCorner, NdcCorner] = [
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
    ];

    const handleDroneKill = (drone: DroneTarget, rewardCredits: number, rewardScore: number) => {
      drone.active = false;
      soundEngine.playExplosion();
      _tmpDroneVec.set(drone.position.x, drone.position.y, drone.position.z);
      vfxPool.spawnExplosion(_tmpDroneVec, physics.position);
      setCredits((c) => c + rewardCredits);
      setScore((s) => s + rewardScore);

      const allDestroyed = dronesRef.current.every((d) => !d.active);
      if (allDestroyed) {
        const curOrigin = physics.position;
        const curUp = curOrigin.clone().normalize();
        const curFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(physics.rotation);
        const curHorizFwd = curFwd.clone().sub(curUp.clone().multiplyScalar(curFwd.dot(curUp)));
        if (curHorizFwd.lengthSq() < 1e-4) curHorizFwd.set(0, 0, -1);
        else curHorizFwd.normalize();
        const curRight = curHorizFwd.clone().cross(curUp).normalize();
        const targetRadius = Math.max(EARTH_RADIUS + 2200, curOrigin.length());

        dronesRef.current.forEach((d, idx) => {
          const distAhead = 4200 + idx * 1400;
          const lateral = ((idx % 2 === 0 ? 1 : -1) * (350 + (idx % 4) * 280));
          const pos = curOrigin
            .clone()
            .addScaledVector(curHorizFwd, distAhead)
            .addScaledVector(curRight, lateral)
            .normalize()
            .multiplyScalar(targetRadius + (idx % 3 - 1) * 320);
          d.position = { x: pos.x, y: pos.y, z: pos.z };
          d.health = d.maxHealth;
          d.active = true;
        });
        setCredits((c) => c + 1000);
        showHudNotice('🎯 目標全數擊墜！新無人機編隊已進入空域 +$1,000', 'emerald', 4200);
      } else {
        showHudNotice(`💥 TARGET SPLASH! +$${rewardCredits}`, 'amber', 2200);
      }
    };

    // 7. GeoFS-style Unrestricted 360° Touch/Mouse Drag Camera Orbit & Zoom Listeners on Canvas
    const domEl = renderer.domElement;
    let isDraggingMouse = false;
    let lastMouseX = 0;
    let lastMouseY = 0;
    let activeTouchId: number | null = null;
    let lastTouchX = 0;
    let lastTouchY = 0;
    let pinchStartDist = 0;
    let pinchStartZoom = 34;

    const clearDragInteractionState = () => {
      isDraggingMouse = false;
      activeTouchId = null;
      pinchStartDist = 0;
    };

    const applyActiveCameraDrag = (dx: number, dy: number, yawSens: number, pitchSens: number) => {
      const activeMode =
        replayActiveRef.current && replayCameraSourceRef.current === 'free'
          ? 'orbit'
          : cameraModeRef.current;
      if (activeMode === 'flyby') {
        applyCameraDragDelta(flybyLookRef.current, dx, dy, yawSens, pitchSens);
      } else {
        applyCameraDragDelta(camOrbitRef.current, dx, dy, yawSens, pitchSens);
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 && e.button !== 2) return;
      if (activeTouchId !== null) return;
      isDraggingMouse = true;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!isDraggingMouse) return;
      if ((e.buttons & 5) === 0) {
        isDraggingMouse = false;
        return;
      }
      const dx = e.clientX - lastMouseX;
      const dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      applyActiveCameraDrag(dx, dy, 0.006, 0.005);
    };

    const onMouseUp = () => {
      isDraggingMouse = false;
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const b = aircraftCamBoundsRef.current;
      const cur = camOrbitRef.current.distance;
      const stepScale = Math.max(0.015, cur * 0.0018);
      camOrbitRef.current.distance = THREE.MathUtils.clamp(
        cur + e.deltaY * stepScale,
        b.minDistanceM,
        b.maxDistanceM
      );
    };

    const onDblClick = () => {
      const isCockpit = cameraModeRef.current === 'cockpit';
      const defaultDist = aircraftCamBoundsRef.current.defaultDistanceM;
      camOrbitRef.current = { yawOffset: 0, pitchOffset: isCockpit ? 0 : 0.22, distance: defaultDist };
      flybyLookRef.current = { yawOffset: 0, pitchOffset: 0 };
      setCameraOrbitDeg({ azimuth: 0, elevation: isCockpit ? 0 : 13 });
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.targetTouches.length === 1) {
        const t = e.targetTouches[0];
        pinchStartDist = 0;
        activeTouchId = t.identifier;
        lastTouchX = t.clientX;
        lastTouchY = t.clientY;
      } else if (e.targetTouches.length >= 2) {
        activeTouchId = null;
        const dx = e.targetTouches[0].clientX - e.targetTouches[1].clientX;
        const dy = e.targetTouches[0].clientY - e.targetTouches[1].clientY;
        pinchStartDist = Math.hypot(dx, dy);
        pinchStartZoom = camOrbitRef.current.distance;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.targetTouches.length === 1) {
        const t = e.targetTouches[0];
        if (activeTouchId === null || t.identifier !== activeTouchId) {
          activeTouchId = t.identifier;
          lastTouchX = t.clientX;
          lastTouchY = t.clientY;
          return;
        }
        const dx = t.clientX - lastTouchX;
        const dy = t.clientY - lastTouchY;
        lastTouchX = t.clientX;
        lastTouchY = t.clientY;
        applyActiveCameraDrag(dx, dy, 0.007, 0.006);
      } else if (e.targetTouches.length === 2 && pinchStartDist > 10) {
        const dx = e.targetTouches[0].clientX - e.targetTouches[1].clientX;
        const dy = e.targetTouches[0].clientY - e.targetTouches[1].clientY;
        const curDist = Math.hypot(dx, dy);
        const ratio = pinchStartDist / Math.max(curDist, 10);
        const b = aircraftCamBoundsRef.current;
        camOrbitRef.current.distance = THREE.MathUtils.clamp(
          pinchStartZoom * ratio,
          b.minDistanceM,
          b.maxDistanceM
        );
      }
    };

    const onTouchEndOrCancel = (e: TouchEvent) => {
      if (e.targetTouches.length === 0) {
        activeTouchId = null;
        pinchStartDist = 0;
        return;
      }
      if (e.targetTouches.length === 1) {
        pinchStartDist = 0;
        const remaining = e.targetTouches[0];
        if (activeTouchId !== remaining.identifier) {
          activeTouchId = remaining.identifier;
          lastTouchX = remaining.clientX;
          lastTouchY = remaining.clientY;
        }
        return;
      }
      let stillActive = false;
      for (let i = 0; i < e.targetTouches.length; i++) {
        if (e.targetTouches[i].identifier === activeTouchId) {
          stillActive = true;
          break;
        }
      }
      if (!stillActive) {
        activeTouchId = null;
      }
    };

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') {
        clearDragInteractionState();
        soundEngine.suspend();
      } else {
        soundEngine.resume();
      }
    };
    const onPageHide = () => {
      clearDragInteractionState();
      soundEngine.suspend();
    };

    domEl.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    domEl.addEventListener('contextmenu', onContextMenu);
    domEl.addEventListener('wheel', onWheel, { passive: false });
    domEl.addEventListener('dblclick', onDblClick);
    domEl.addEventListener('touchstart', onTouchStart, { passive: true });
    domEl.addEventListener('touchmove', onTouchMove, { passive: true });
    domEl.addEventListener('touchend', onTouchEndOrCancel);
    domEl.addEventListener('touchcancel', onTouchEndOrCancel);
    window.addEventListener('blur', clearDragInteractionState);
    window.addEventListener('pagehide', onPageHide);
    document.addEventListener('visibilitychange', onVisibilityChange);
    cleanups.push(() => {
      domEl.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      domEl.removeEventListener('contextmenu', onContextMenu);
      domEl.removeEventListener('wheel', onWheel);
      domEl.removeEventListener('dblclick', onDblClick);
      domEl.removeEventListener('touchstart', onTouchStart);
      domEl.removeEventListener('touchmove', onTouchMove);
      domEl.removeEventListener('touchend', onTouchEndOrCancel);
      domEl.removeEventListener('touchcancel', onTouchEndOrCancel);
      window.removeEventListener('blur', clearDragInteractionState);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    });

    // Scratch vectors inside animation loop
    const _camTarget = new THREE.Vector3();
    const _camPos = new THREE.Vector3();
    const _sbCamOffset = new THREE.Vector3();
    const _orbitCamUp = new THREE.Vector3(0, 1, 0);
    const _flybyRelPos = new THREE.Vector3();
    const _vForward = new THREE.Vector3();
    const _vUp = new THREE.Vector3();
    const _vRight = new THREE.Vector3();
    const _earthUp = new THREE.Vector3();
    const _horizFwd = new THREE.Vector3();
    const _horizRight = new THREE.Vector3();
    const _sunDir = new THREE.Vector3();
    const _camWorldPos = new THREE.Vector3();
    const _camUp = new THREE.Vector3();
    const _camNorth = new THREE.Vector3();
    const _camEast = new THREE.Vector3();
    const _camFwd = new THREE.Vector3();
    const _camRight = new THREE.Vector3();
    const _camLocalUp = new THREE.Vector3();
    const _camHoriz = new THREE.Vector3();
    const _camRZero = new THREE.Vector3();
    const _camUZero = new THREE.Vector3();
    const _groundNormal = new THREE.Vector3(0, 1, 0);
    const _shadowNegFwd = new THREE.Vector3();
    const _shadowBasisMat = new THREE.Matrix4();
    const _skidGroundBase = new THREE.Vector3();
    const _skidWheelPos = new THREE.Vector3();
    const _revVel = new THREE.Vector3();
    const _revPos = new THREE.Vector3();
    let cannonCooldown = 0;
    let lastTime = performance.now();
    let hudUpdateCounter = 0;
    let hudSyncTick = 0;
    let lastOrbitAz = -999;
    let lastOrbitEl = -999;
    let pendingFlightCredits = 0;
    let contrailCounter = 0;
    let tireSkidBurstTimer = 0;
    let prevSkidOnGround = false;
    let tireSkidEmitCooldown = 0;
    let tireSkidSmokeToggle = 0;
    let touchdownCameraJolt = 0;
    let sonicBoomCameraJolt = 0;
    let cannonShakeTimer = 0;
    let prevScramjetActive = false;
    let prevRcsActive = false;
    let prevAfterburnerActive = inputsRef.current.throttle > 0.85;
    let prevReverseThrustActive = false;
    let abTransitionCooldown = 0;
    let sonicBoomCooldown = 0;
    let revEmitCooldown = 0;
    let bellyScrapeCooldown = 0;
    let thunderCooldown = 0;
    let prevInCloudFactor = 0;
    let smoothWxVisual = createInitialSmoothWeatherVisualState();
    let prevWasCockpit = cameraModeRef.current === 'cockpit';
    let prevCamModeForTransition: CameraViewMode = cameraModeRef.current;
    let lastOpticsBundle: unknown = null;
    let lastSentOptics: CollimatedHudOpticsState | null = null;
    let latestCockpitOptics: CollimatedHudOpticsState | null = null;
    let cloudWindUv = { u: 0, v: 0 };
    let cloudDetailWindUv = { u: 0, v: 0 };

    const _fdrScratch = createEmptyFdrFrame();
    const _replaySample = createEmptyFdrFrame();
    const _activeOrigin = new THREE.Vector3();
    const _activeJetQuat = new THREE.Quaternion();
    const _activeVel = new THREE.Vector3();
    const _replayFlightState: FlightState = {
      position: { x: 0, y: EARTH_RADIUS + 3802, z: 0 },
      velocity: { x: 0, y: 0, z: -220 },
      speedKmh: 0,
      speedKnots: 0,
      iasKnots: 0,
      mach: 0,
      altitudeMeters: 0,
      altitudeFeet: 0,
      vsiFpm: 0,
      aoaDeg: 0,
      pitchDeg: 0,
      rollDeg: 0,
      headingDeg: 0,
      gForce: 1,
      throttle: 0,
      isStalled: false,
      health: 100,
      maxHealth: 100,
      cannonAmmo: 800,
      missilesLeft: 6,
      flaresLeft: 24,
      latitude: 25.08,
      longitude: 121.23,
      gearDown: false,
      gearDeployProgress: 0,
      flapsLevel: 0,
      wheelBrakes: false,
      isOnGround: false,
      isOnWater: false,
      windSpeedKnots: 0,
      windDirectionDeg: 0,
      driftDeg: 0,
      fpaDeg: 0,
      tasKnots: 0,
      gearCompression: 0,
      noseWheelSteerRad: 0,
      scramjetActive: false,
      plasmaHeatIntensity: 0,
      turbulenceIntensity: 0,
    };

    function tick() {
      if (disposed) return;
      try {
      const now = performance.now();
      const rawDtSec = (now - lastTime) / 1000;
      const dt = Number.isFinite(rawDtSec) ? Math.max(0.001, Math.min(rawDtSec, 0.05)) : 1 / 60;
      lastTime = now;
      const elapsedSec = now * 0.001;

      const isReplaying = replayActiveRef.current;
      const isProceduralWorld = worldMapModeRef.current === 'procedural';
      const isMapBg = !isProceduralWorld && mapBgActiveRef.current;
      const isMap3d = !isProceduralWorld && isMapBg && mapLayerRef.current !== '2d_hybrid';
      const wx = weatherStateRef.current;

      let state: FlightState;
      let ctrlPitch = inputsRef.current.pitch;
      let ctrlRoll = inputsRef.current.roll;
      let ctrlYaw = inputsRef.current.yaw;
      let ctrlAirbrake = inputsRef.current.airbrake;
      let curLatDeg = 25.08;
      let curLonDeg = 121.23;

      if (isReplaying) {
        if (replayPlayingRef.current) {
          const step = advanceReplayCursor(
            replayCursorSecRef.current,
            dt,
            replaySpeedRef.current,
            replayStartSecRef.current,
            replayEndSecRef.current,
            replayLoopRef.current
          );
          replayCursorSecRef.current = step.nextCursorSec;
          if (step.isPlaying !== replayPlayingRef.current) {
            replayPlayingRef.current = step.isPlaying;
            setReplayPlaying(step.isPlaying);
          }
        }

        fdrRecorderRef.current.sampleInto(replayCursorSecRef.current, _replaySample);
        _activeOrigin.set(_replaySample.posX, _replaySample.posY, _replaySample.posZ);
        _activeVel.set(_replaySample.velX, _replaySample.velY, _replaySample.velZ);
        _activeJetQuat.set(
          _replaySample.quatX,
          _replaySample.quatY,
          _replaySample.quatZ,
          _replaySample.quatW
        );
        _groundNormal.copy(_activeOrigin).normalize();

        _replayFlightState.position.x = _replaySample.posX;
        _replayFlightState.position.y = _replaySample.posY;
        _replayFlightState.position.z = _replaySample.posZ;
        _replayFlightState.velocity.x = _replaySample.velX;
        _replayFlightState.velocity.y = _replaySample.velY;
        _replayFlightState.velocity.z = _replaySample.velZ;
        _replayFlightState.speedKmh = Math.round(_replaySample.speedKmh);
        _replayFlightState.speedKnots = Math.round(_replaySample.speedKnots);
        _replayFlightState.iasKnots = Math.round(_replaySample.iasKnots);
        _replayFlightState.tasKnots = Math.round(_replaySample.tasKnots);
        _replayFlightState.mach = Number(_replaySample.mach.toFixed(2));
        _replayFlightState.altitudeMeters = Math.round(_replaySample.altitudeMeters);
        _replayFlightState.altitudeFeet = Math.round(_replaySample.altitudeFeet);
        _replayFlightState.vsiFpm = Math.round(_replaySample.vsiFpm);
        _replayFlightState.aoaDeg = Number(_replaySample.aoaDeg.toFixed(1));
        _replayFlightState.pitchDeg = Number(_replaySample.pitchDeg.toFixed(1));
        _replayFlightState.rollDeg = Number(_replaySample.rollDeg.toFixed(1));
        _replayFlightState.headingDeg = Math.round(_replaySample.headingDeg) % 360;
        _replayFlightState.gForce = Number(_replaySample.gForce.toFixed(1));
        _replayFlightState.throttle = _replaySample.throttle;
        _replayFlightState.isStalled = false;
        _replayFlightState.health = physics.health;
        _replayFlightState.maxHealth = physics.maxHealth;
        _replayFlightState.cannonAmmo = physics.cannonAmmo;
        _replayFlightState.missilesLeft = physics.missilesLeft;
        _replayFlightState.flaresLeft = physics.flaresLeft;
        _replayFlightState.latitude = _replaySample.latitude;
        _replayFlightState.longitude = _replaySample.longitude;
        _replayFlightState.gearDown = _replaySample.gearDown;
        _replayFlightState.gearDeployProgress = _replaySample.gearDeployProgress;
        _replayFlightState.flapsLevel = _replaySample.flapsLevel;
        _replayFlightState.wheelBrakes = _replaySample.wheelBrakes;
        _replayFlightState.isOnGround = _replaySample.isOnGround;
        _replayFlightState.isOnWater = false;
        _replayFlightState.windSpeedKnots = Math.round(_replaySample.windSpeedKnots);
        _replayFlightState.windDirectionDeg = Math.round(_replaySample.windDirectionDeg);
        _replayFlightState.driftDeg = Number(_replaySample.driftDeg.toFixed(1));
        _replayFlightState.fpaDeg = Number(_replaySample.fpaDeg.toFixed(1));
        _replayFlightState.gearCompression = _replaySample.gearCompression;
        _replayFlightState.noseWheelSteerRad = _replaySample.noseWheelSteerRad;
        _replayFlightState.airDensityRatio = _replaySample.airDensityRatio;
        _replayFlightState.thermalGlowIntensity = _replaySample.thermalGlowIntensity;
        _replayFlightState.plasmaHeatIntensity = _replaySample.plasmaHeatIntensity;
        _replayFlightState.oatCelsius = _replaySample.oatCelsius;
        _replayFlightState.stagnationTempCelsius = _replaySample.stagnationTempCelsius;
        _replayFlightState.skinTempCelsius = _replaySample.skinTempCelsius;
        _replayFlightState.thermalLoadRatio = _replaySample.thermalLoadRatio;
        _replayFlightState.thermalWarn = _replaySample.thermalLoadRatio >= 0.85;
        _replayFlightState.brakeTempRatio = _replaySample.brakeTempRatio;
        _replayFlightState.rcsActive = _replaySample.rcsActive;
        _replayFlightState.rcsCommand = {
          pitch: _replaySample.rcsPitch,
          roll: _replaySample.rcsRoll,
          yaw: _replaySample.rcsYaw,
        };

        ctrlPitch = _replaySample.pitchInput;
        ctrlRoll = _replaySample.rollInput;
        ctrlYaw = _replaySample.yawInput;
        ctrlAirbrake = _replaySample.airbrake;
        state = _replayFlightState;

        soundEngine.setStallAlarm(false);
        soundEngine.setOverspeedAlarm(false);
        soundEngine.setGpwsAlarm(false);
        soundEngine.setThermalWarning(false);
        soundEngine.setIcingCaution(false);
        soundEngine.setSystemFaultAlarm('nominal');
        const replayProfile = getAircraftProfile(currentAircraftIdRef.current);
        const replayHasAfterburner = replayProfile.hasAfterburner !== false;
        const replayIsRocket = Boolean(replayProfile.hasRocketEngine);
        const replayCamMode =
          replayCameraSourceRef.current === 'recorded' ? _replaySample.camMode : 'orbit';
        if (replayPlayingRef.current) {
          soundEngine.updateEngine(
            state.throttle,
            state.speedKmh / 2400,
            state.mach,
            ctrlAirbrake,
            state.gearDown,
            state.aoaDeg,
            0,
            state.isOnGround,
            replayHasAfterburner,
            Boolean(state.reverseThrustActive),
            state.airDensityRatio ?? 1.0,
            true,
            replayIsRocket,
            0,
            {
              aircraftId: currentAircraftIdRef.current,
              inCockpit: replayCamMode === 'cockpit',
              scramjetActive: Boolean(state.scramjetActive),
              precipitationType: wx.precipitationType,
              precipitationIntensity: wx.precipitationIntensity,
            }
          );
        } else {
          soundEngine.updateEngine(
            0,
            0,
            0,
            false,
            false,
            0,
            0,
            state.isOnGround,
            replayHasAfterburner,
            false,
            1.0,
            true,
            replayIsRocket,
            0,
            { aircraftId: currentAircraftIdRef.current, inCockpit: replayCamMode === 'cockpit' }
          );
        }
        soundEngine.updateGroundRoll(dt, 0, false, false, true, false);

        _earthUp.copy(_activeOrigin).normalize();
        curLatDeg = _replaySample.latitude;
        curLonDeg = _replaySample.longitude;
      } else {
        // 1. Update 6-DoF Spherical Flight Physics (match visible terrain system & real-time weather)
        simClockSecRef.current += dt;
        physics.setProceduralTerrainEnabled(!isMap3d && !isProceduralWorld);

        // Bump-free manual pilot stick takeover when AP is engaged
        if (autopilotRef.current.enabled) {
          const override = evaluateAutopilotManualOverride({
            enabled: autopilotRef.current.enabled,
            routeActive: autopilotRef.current.routeActive,
            pitchInput: inputsRef.current.pitch,
            rollInput: inputsRef.current.roll,
            yawInput: inputsRef.current.yaw,
            isOnGround: physics.isOnGround,
          });
          if (override.disengageAp) {
            aiFlightPlanRef.current = null;
            latestAutonomousTelemetryRef.current = null;
            completedPlanNoticeRef.current = null;
            apManualSpeedOverrideRef.current = false;
            const nextAp: AutopilotState = {
              ...autopilotRef.current,
              enabled: false,
              routeActive: false,
              targetPitchDeg: undefined,
            };
            autopilotRef.current = nextAp;
            setAutopilotState(nextAp);
            setActiveFlightPlan(null);
            setRouteTelemetry(null);
            showHudNotice('🕹️ 手動操縱接管：已平順解除自動駕駛', 'amber', 2800);
          }
        }

        const prePosLen = physics.position.length() || EARTH_RADIUS;
        const preAltM = Math.max(0, prePosLen - EARTH_RADIUS);
        const preLatDeg =
          Math.asin(Math.max(-1, Math.min(1, physics.position.y / prePosLen))) *
          THREE.MathUtils.RAD2DEG;
        const preLonDeg =
          Math.atan2(-physics.position.z, physics.position.x) * THREE.MathUtils.RAD2DEG;
        const preWind = resolveDynamicWeatherWind(
          computeAltitudeWind(preAltM, preLatDeg),
          wx,
          preAltM,
          {
            timeSec: simClockSecRef.current,
            latDeg: preLatDeg,
            lonDeg: preLonDeg,
            isOnGround: physics.isOnGround,
            aglMeters: Math.max(0, physics.altitude - physics.lastGroundElevation),
          }
        );
        const preWxShader = computeWeatherShaderParams(wx, elapsedSec, preAltM);
        const preVisMeters = computeIfrVisibilityMeters(preWxShader, prevInCloudFactor, preAltM);

        state = physics.update(dt, inputsRef.current, autopilotRef.current, {
          windOverride: preWind,
          runwayFrictionMult: preWxShader.runwayFrictionMult,
          cloudDensity: wx.cloudDensity,
          inCloudFactor: prevInCloudFactor,
          precipitationType: wx.precipitationType,
          precipitationIntensity: wx.precipitationIntensity,
          windGustKnots: preWind.gustKnots,
          windShearIntensity: preWind.shearIntensity,
          verticalDraftMs: preWind.verticalDraftMs,
          antiIceEnabled: antiIceRef.current,
          visibilityMeters: preVisMeters,
        });
        _activeOrigin.copy(physics.position);
        _activeJetQuat.copy(physics.rotation);
        _activeVel.copy(physics.velocity);
        _groundNormal.copy(physics.lastGroundNormal);
        const surfCtrl = physics.getControlSurfacesState();
        ctrlPitch = surfCtrl.pitch;
        ctrlRoll = surfCtrl.roll;
        ctrlYaw = surfCtrl.yaw;

        // Evaluate Flight Maneuver & Distance Achievements
        const achStep = stepAchievementTracker(achievementTrackerRef.current, state, dt);
        latestAchievementSnapshotRef.current = achStep.snapshot;
        if (achStep.newlyUnlocked.length > 0) {
          saveUnlockedAchievements(achStep.snapshot.unlockedIds);
          const totalCr = achStep.newlyUnlocked.reduce((sum, a) => sum + a.rewardCredits, 0);
          if (totalCr > 0) {
            setCredits((c) => c + totalCr);
          }
          soundEngine.playRingPass();
          setAchievementProgress(achStep.snapshot);
          enqueueAchievementsRef.current(achStep.newlyUnlocked);
        }

        // Autonomous AI Origin->Destination route guidance controller
        if (aiFlightPlanRef.current && autopilotRef.current.enabled) {
          const plan = aiFlightPlanRef.current;
          const cmd = computeAutonomousGuidance(
            {
              ...state,
              groundElevationMeters: physics.lastGroundElevation,
            },
            plan,
            {
              aircraftId: currentAircraftIdRef.current,
              unlimitedLimits: unlimitedLimitsRef.current,
            }
          );
          plan.activeWaypointIndex = cmd.nextWaypointIndex;
          plan.phase = cmd.phase;
          plan.statusLabel = cmd.statusLabel;

          autopilotRef.current = {
            enabled: true,
            headingHold: true,
            targetHeadingDeg: cmd.targetHeadingDeg,
            altitudeHold: true,
            targetAltitudeMeters: cmd.targetAltitudeMeters,
            speedHold: !apManualSpeedOverrideRef.current,
            targetSpeedKnots: cmd.targetSpeedKnots,
            targetMach: cmd.targetMach,
            targetPitchDeg: cmd.targetPitchDeg,
            routeActive: true,
            aircraftId: currentAircraftIdRef.current,
            category: cmd.category,
            profileLabel: cmd.profileLabel,
            strategyBadge: cmd.strategyBadge,
            maxBankDeg: cmd.maxBankDeg,
            maxClimbPitchDeg: cmd.maxClimbPitchDeg,
            maxDescentPitchDeg: cmd.maxDescentPitchDeg,
            desiredAirbrake: cmd.desiredAirbrake,
            desiredReverseThrust: cmd.desiredReverseThrust,
            subPhase: cmd.subPhase,
          };

          let surfaceChanged = false;
          if (cmd.desiredGearDown !== physics.gearDown) {
            physics.toggleGear();
            soundEngine.playGearActuation(physics.gearDown);
            surfaceChanged = true;
          }
          if (cmd.desiredFlapsLevel !== physics.flapsLevel) {
            physics.setFlaps(cmd.desiredFlapsLevel);
            soundEngine.playFlapActuation();
            surfaceChanged = true;
          }
          if (cmd.desiredBrakes !== physics.wheelBrakes) {
            physics.setBrakes(cmd.desiredBrakes);
            surfaceChanged = true;
          }
          if (surfaceChanged) {
            setFlightSurfaces({
              gearDown: physics.gearDown,
              flapsLevel: physics.flapsLevel,
              wheelBrakes: physics.wheelBrakes,
            });
          }

          latestAutonomousTelemetryRef.current = {
            remainingDistanceMeters: cmd.remainingDistanceMeters,
            etaSeconds: cmd.etaSeconds,
            statusLabel: cmd.statusLabel,
            phase: cmd.phase,
            profileLabel: cmd.profileLabel,
          };

          if (cmd.completed && completedPlanNoticeRef.current !== plan.id) {
            completedPlanNoticeRef.current = plan.id;
            showHudNotice(cmd.statusLabel, 'emerald', 4800);
          }
        } else {
          latestAutonomousTelemetryRef.current = null;
        }

        // Refresh real-world ElevationService 5-point slope patch while low/grounded in Google Maps 3D
        _earthUp.copy(_activeOrigin).normalize();
        curLatDeg = Math.asin(Math.max(-1, Math.min(1, _earthUp.y))) * THREE.MathUtils.RAD2DEG;
        curLonDeg = Math.atan2(-_earthUp.z, _earthUp.x) * THREE.MathUtils.RAD2DEG;
        elevTracker.maybeRefresh(
          curLatDeg,
          curLonDeg,
          state.altitudeMeters,
          isMap3d,
          state.headingDeg,
          state.speedKmh / 3.6
        );

        const liveAudioProfile = getAircraftProfile(currentAircraftIdRef.current);
        const hasAfterburner = liveAudioProfile.hasAfterburner !== false;
        const isRocketEngine = Boolean(liveAudioProfile.hasRocketEngine);
        const rcsCmd = state.rcsCommand;
        const rcsActivity =
          state.rcsActive && rcsCmd
            ? Math.max(Math.abs(rcsCmd.pitch), Math.abs(rcsCmd.roll), Math.abs(rcsCmd.yaw))
            : 0;
        soundEngine.updateEngine(
          state.throttle,
          state.speedKmh / 2400,
          state.mach,
          inputsRef.current.airbrake,
          state.gearDown,
          state.aoaDeg,
          state.turbulenceIntensity ?? 0,
          state.isOnGround,
          hasAfterburner,
          Boolean(state.reverseThrustActive),
          state.airDensityRatio ?? 1.0,
          physics.isOnPavedRunway,
          isRocketEngine,
          rcsActivity,
          {
            aircraftId: currentAircraftIdRef.current,
            inCockpit: cameraModeRef.current === 'cockpit',
            scramjetActive: Boolean(state.scramjetActive),
            precipitationType: wx.precipitationType,
            precipitationIntensity: wx.precipitationIntensity,
            windShearIntensity: state.windShearIntensity ?? 0,
            inCloudFactor: prevInCloudFactor,
            icingLevel: state.icingLevel ?? 0,
            dynamicPressureKpa: state.dynamicPressureKpa ?? 0,
          }
        );
        soundEngine.updateGroundRoll(
          dt,
          state.speedKmh / 3.6,
          state.isOnGround,
          Boolean(state.isOnWater),
          physics.isOnPavedRunway,
          state.wheelBrakes
        );
        const maxSafeG = liveAudioProfile.isCivilian ? 2.5 : 9.0;
        const isUnlimited = unlimitedLimitsRef.current;
        const flightAlerts = computeFlightAlertState({
          isOnGround: state.isOnGround,
          isStalled: state.isStalled,
          aoaDeg: state.aoaDeg,
          mach: state.mach,
          maxMach: liveAudioProfile.maxMach,
          speedKmh: state.speedKmh,
          maxSpeedKmh: liveAudioProfile.baseStats.maxSpeed,
          gForce: state.gForce,
          maxSafeG,
          unlimitedLimits: isUnlimited,
        });
        soundEngine.setStallAlarm(flightAlerts.stallActive, flightAlerts.stallProximity);
        soundEngine.setOverspeedAlarm(flightAlerts.overspeedActive);
        soundEngine.setThermalWarning(
          !isUnlimited && Boolean(state.thermalWarn) && !state.isOnGround,
          isUnlimited ? 0 : state.thermalLoadRatio ?? 0
        );
        soundEngine.setIcingCaution(
          (state.icingLevel ?? 0) >= 0.25 && !antiIceRef.current && !state.isOnGround
        );
        // Phase 8 / 9: Advance structural fatigue & thermal accumulation
        structuralThermalRef.current = stepStructuralThermalState(structuralThermalRef.current, {
          dt,
          isOnGround: state.isOnGround,
          gForce: state.gForce,
          maxSafeG,
          mach: state.mach,
          dynamicPressureKpa: state.dynamicPressureKpa ?? 0,
          thermalLoadRatio: state.thermalLoadRatio ?? 0,
          isCivilian: Boolean(liveAudioProfile.isCivilian),
          unlimitedLimits: isUnlimited,
        });
        const nextFaultSnap = computeFaultSnapshot(
          faultTogglesRef.current,
          structuralThermalRef.current,
          state.thermalLoadRatio ?? 0,
          isUnlimited
        );
        const sbBias = softbodyRef.current?.getAeroBias();
        physics.setFaultConstraints({
          thrustMult: nextFaultSnap.thrustMult * (sbBias ? sbBias.thrustScale : 1),
          controlMult: nextFaultSnap.controlMult * (sbBias ? sbBias.controlScale : 1),
          flapsLocked: nextFaultSnap.flapsLocked,
          gearLocked: nextFaultSnap.gearLocked || Boolean(sbBias?.gearDisabled),
        });
        if (sbBias) {
          physics.setStructuralDamageState({
            liftScale: sbBias.liftScale,
            extraDragDelta: sbBias.extraDragDelta,
            pitchStabilityScale: sbBias.pitchStabilityScale,
            yawStabilityScale: sbBias.yawStabilityScale,
            rollBias: sbBias.rollBias,
            yawBias: sbBias.yawBias,
            pitchBias: sbBias.pitchBias,
            forcedStallTumble: sbBias.forcedStallTumble,
          });
        }
        if (sbBias && !state.isOnGround && (sbBias.rollBias !== 0 || sbBias.yawBias !== 0 || sbBias.pitchBias !== 0)) {
          physics.applyStructuralDamageBias(
            sbBias.rollBias,
            sbBias.yawBias,
            sbBias.pitchBias,
            dt
          );
        }
        soundEngine.setSystemFaultAlarm(
          state.isOnGround ? 'nominal' : nextFaultSnap.alertLevel
        );
        (window as unknown as { __flightFaultDiag?: Record<string, unknown> }).__flightFaultDiag = {
          alertLevel: nextFaultSnap.alertLevel,
          thrustMult: nextFaultSnap.thrustMult,
          controlMult: nextFaultSnap.controlMult,
          fatigueRatio: nextFaultSnap.fatigueRatio,
          thermalAccumRatio: nextFaultSnap.thermalAccumRatio,
          flapsLocked: nextFaultSnap.flapsLocked,
          gearLocked: nextFaultSnap.gearLocked,
          damagedParts: nextFaultSnap.damagedParts.map((p) => `${p.id}:${p.lossPct}%`),
          hasActiveIssue: nextFaultSnap.hasActiveIssue,
        };
        const faultSig = `${nextFaultSnap.alertLevel}|${nextFaultSnap.hasActiveIssue ? 1 : 0}|${nextFaultSnap.thrustMult}|${nextFaultSnap.controlMult}|${nextFaultSnap.flapsLocked ? 1 : 0}|${nextFaultSnap.gearLocked ? 1 : 0}|${Math.round(nextFaultSnap.fatigueRatio * 100)}|${Math.round(nextFaultSnap.thermalAccumRatio * 100)}|${nextFaultSnap.damagedParts.map((p) => `${p.id}:${p.lossPct}`).join(',')}`;
        if (faultSig !== lastFaultSigRef.current) {
          lastFaultSigRef.current = faultSig;
          faultSnapshotRef.current = nextFaultSnap;
          setFaultSnapshot(nextFaultSnap);
        }
        soundEngine.setGForceFeedback(state.gForce, maxSafeG, isUnlimited);
        (window as unknown as { __flightLimitsDiag?: Record<string, unknown> }).__flightLimitsDiag = {
          unlimitedLimits: isUnlimited,
          blackoutAlpha:
            !isUnlimited && state.gForce > 5.5 ? Math.min(0.86, (state.gForce - 5.5) / 3.8) : 0,
          redoutAlpha:
            !isUnlimited && state.gForce < -1.5
              ? Math.min(0.68, Math.abs(state.gForce + 1.5) / 2.2)
              : 0,
          gForce: state.gForce,
          aoaDeg: state.aoaDeg,
          mach: state.mach,
          speedKnots: state.speedKnots,
          overspeedActive: flightAlerts.overspeedActive,
          highGActive: flightAlerts.highGActive,
        };
        const lowAltCue = evaluateLowAltitudeSafetyCue({
          isOnGround: state.isOnGround,
          gearDown: state.gearDown,
          altitudeMeters: state.altitudeMeters,
          vsiFpm: state.vsiFpm,
          speedKmh: state.speedKmh,
        });
        soundEngine.setGpwsAlarm(lowAltCue.gpwsPullUp);

        abTransitionCooldown = Math.max(0, abTransitionCooldown - dt);
        sonicBoomCooldown = Math.max(0, sonicBoomCooldown - dt);
        const nowAfterburnerActive = hasAfterburner && state.throttle > 0.85;
        if (nowAfterburnerActive !== prevAfterburnerActive && abTransitionCooldown <= 0) {
          soundEngine.playAfterburnerTransition(nowAfterburnerActive);
          abTransitionCooldown = 0.35;
        }
        prevAfterburnerActive = nowAfterburnerActive;

        const nowRevActive = Boolean(state.reverseThrustActive);
        if (nowRevActive !== prevReverseThrustActive) {
          soundEngine.playReverserTransition(nowRevActive);
          prevReverseThrustActive = nowRevActive;
        }
        if (!state.isOnGround && state.altitudeMeters > 25 && inputsRef.current.reverseThrust) {
          inputsRef.current.reverseThrust = false;
        }

        bellyScrapeCooldown = Math.max(0, bellyScrapeCooldown - dt);
        const onWaterNow = Boolean(state.isOnWater);
        const activeScrape = state.groundScrape;
        if (
          (activeScrape && state.speedKmh > 18) ||
          (state.isOnGround && !state.gearDown && state.speedKmh > 25) ||
          (onWaterNow && state.speedKmh > 22)
        ) {
          if (bellyScrapeCooldown <= 0) {
            const scrapeInt = activeScrape
              ? activeScrape.intensity
              : THREE.MathUtils.clamp((state.speedKmh - 22) / 200, 0.22, 1.0);
            if (!onWaterNow) {
              soundEngine.playBellyScrape(scrapeInt);
            }
            bellyScrapeCooldown = onWaterNow ? 0.065 : 0.085;
            if (activeScrape && softbodyRef.current?.isEnabled()) {
              const scrapeSpeedMs = Math.max(4.0, (state.speedKmh / 3.6) * 0.16 * scrapeInt);
              softbodyRef.current.applyImpact({
                origin: _activeOrigin,
                aircraftQuat: _activeJetQuat,
                aircraftVel: _activeVel,
                localPoint: new THREE.Vector3(
                  activeScrape.localX,
                  activeScrape.localY,
                  activeScrape.localZ
                ),
                localNormal: new THREE.Vector3(0, 1, 0),
                impactSpeedMs: scrapeSpeedMs,
                groundAltitudeM: physics.lastGroundElevation,
                partHint:
                  activeScrape.kind === 'engine'
                    ? 'engine'
                    : activeScrape.kind === 'tail'
                    ? 'tail'
                    : activeScrape.kind === 'wingtip'
                    ? 'wing'
                    : activeScrape.kind === 'nose'
                    ? 'nose'
                    : scrapeSpeedMs >= 14
                    ? 'fuselage'
                    : 'belly',
                isWater: onWaterNow,
                callbacks: {
                  spawnParticle: vfxPool.spawnSmokePuff.bind(vfxPool),
                  onCameraShake: (amp) => {
                    softbodyShakeRef.current = Math.max(softbodyShakeRef.current, amp);
                  },
                  onImpactSfx: (intensity, isBreakup) => {
                    soundEngine.playStructuralImpact(intensity, isBreakup);
                  },
                },
              });
            }
            if (activeScrape) {
              _vForward.set(0, 0, -1).applyQuaternion(_activeJetQuat);
              _vUp.set(0, 1, 0).applyQuaternion(_activeJetQuat);
              _vRight.set(1, 0, 0).applyQuaternion(_activeJetQuat);
              _tmpTipPos
                .copy(_activeOrigin)
                .addScaledVector(_vRight, activeScrape.localX)
                .addScaledVector(_vUp, activeScrape.localY)
                .addScaledVector(_vForward, -activeScrape.localZ);
              vfxPool.spawnSmokePuff(
                _tmpTipPos,
                _activeOrigin,
                _activeVel,
                onWaterNow ? 0.55 + scrapeInt * 0.45 : 0.28 + scrapeInt * 0.24,
                onWaterNow ? 0.48 : 0.22,
                onWaterNow
                  ? '#e0f2fe'
                  : activeScrape.kind === 'engine' || activeScrape.kind === 'tail'
                  ? '#fb923c'
                  : '#fde047'
              );
              vfxPool.spawnSmokePuff(
                _tmpTipPos,
                _activeOrigin,
                _activeVel,
                onWaterNow ? 0.72 + scrapeInt * 0.55 : 0.42 + scrapeInt * 0.35,
                onWaterNow ? 0.78 : 0.55,
                onWaterNow ? '#f0f9ff' : physics.isOnPavedRunway ? '#94a3b8' : '#a8a29e'
              );
              if (!onWaterNow && softbodyRef.current?.isEnabled()) {
                softbodyRef.current.recordGroundMark(
                  _activeOrigin,
                  _tmpTipPos,
                  _vForward,
                  physics.lastGroundElevation,
                  'scrape',
                  scrapeInt
                );
              }
            } else {
              const localSlopeCos = Math.max(0.45, _groundNormal.dot(_earthUp));
              const scrapeProfile = getAircraftProfile(currentAircraftIdRef.current);
              const scrapeGearDrop = computeGearTireDropProfile(
                scrapeProfile.gearGeometry,
                state.gearDeployProgress,
                state.mainGearCompression ?? state.gearCompression ?? 0,
                state.noseGearCompression ?? state.gearCompression ?? 0
              );
              const dropToGround = state.altitudeMeters * localSlopeCos + scrapeGearDrop.effectiveSupportDropM;
              _tmpTipPos.copy(_activeOrigin).addScaledVector(_groundNormal, -dropToGround);
              vfxPool.spawnSmokePuff(
                _tmpTipPos,
                _activeOrigin,
                _activeVel,
                onWaterNow ? 0.65 + scrapeInt * 0.55 : 0.45 + scrapeInt * 0.4,
                onWaterNow ? 0.72 : 0.65,
                onWaterNow ? '#e0f2fe' : physics.isOnPavedRunway ? '#94a3b8' : '#a8a29e'
              );
              if (!onWaterNow && softbodyRef.current?.isEnabled()) {
                softbodyRef.current.recordGroundMark(
                  _activeOrigin,
                  _tmpTipPos,
                  _vForward,
                  physics.lastGroundElevation,
                  'scrape',
                  scrapeInt
                );
              }
            }
          }
        }

        if (state.justSonicBoom && sonicBoomCooldown <= 0) {
          sonicBoomCooldown = 4.0;
          sonicBoomCameraJolt = 0.65;
          soundEngine.playSonicBoom();
          vfxPool.spawnShockwave(_activeOrigin, _activeOrigin, _activeJetQuat);
          showHudNotice('💥 SONIC BOOM! 突破音障 MACH 1.0+', 'sky', 3200);
        }
        if (state.touchdownEvent && state.touchdownEvent.id > lastTouchdownIdRef.current) {
          lastTouchdownIdRef.current = state.touchdownEvent.id;
          if (!state.isOnWater) {
            const td = state.touchdownEvent;
            const absSinkFpm = Math.abs(td.vsiFpm);
            const sinkIntensity = THREE.MathUtils.clamp(0.32 + absSinkFpm / 900, 0.35, 1.0);
            soundEngine.playTouchdown(sinkIntensity, physics.isOnPavedRunway);
            touchdownCameraJolt = THREE.MathUtils.clamp(0.16 + absSinkFpm / 950, 0.16, 0.56);
            const sinkSpeedMs = absSinkFpm / 196.85;
            if (softbodyRef.current?.isEnabled() && sinkSpeedMs >= 4.2) {
              const sbRes = softbodyRef.current.applyImpact({
                origin: _activeOrigin,
                aircraftQuat: _activeJetQuat,
                aircraftVel: _activeVel,
                localPoint: new THREE.Vector3(0, -1.2, 0.3),
                localNormal: new THREE.Vector3(0, 1, 0),
                impactSpeedMs: sinkSpeedMs,
                groundAltitudeM: physics.lastGroundElevation,
                partHint: 'gear',
                isWater: false,
                force: true,
                callbacks: {
                  spawnParticle: vfxPool.spawnSmokePuff.bind(vfxPool),
                  onCameraShake: (amp) => {
                    softbodyShakeRef.current = Math.max(softbodyShakeRef.current, amp);
                  },
                  onImpactSfx: (intensity, isBreakup) => {
                    soundEngine.playStructuralImpact(intensity, isBreakup);
                  },
                },
              });
              if (sbRes?.severity === 'breakup') {
                showHudNotice(
                  `💥 結構斷裂：${sbRes.newlyDetached.length} 個部位脫落！可點擊「一鍵修復」還原`,
                  'amber',
                  3600
                );
              }
            }
            if (softbodyRef.current?.isEnabled()) {
              _vForward.set(0, 0, -1).applyQuaternion(_activeJetQuat);
              softbodyRef.current.recordGroundMark(
                _activeOrigin,
                _activeOrigin,
                _vForward,
                physics.lastGroundElevation,
                'tire',
                sinkIntensity
              );
            }
            tireSkidBurstTimer = Math.max(
              tireSkidBurstTimer,
              THREE.MathUtils.clamp(0.85 + absSinkFpm / 780, 0.85, 1.75)
            );
            tireSkidEmitCooldown = 0;
            if (td.grade === 'BUTTER') {
              setCredits((c) => c + 400);
              showHudNotice(`🧈 BUTTER LANDING! (${td.vsiFpm} fpm) · +$400`, 'emerald', 4000);
            } else if (td.grade === 'GOOD') {
              setCredits((c) => c + 200);
              showHudNotice(`🛬 GOOD LANDING! (${td.vsiFpm} fpm) · +$200`, 'sky', 3600);
            } else {
              showHudNotice(`⚠️ HARD LANDING! (${td.vsiFpm} fpm)`, 'amber', 3600);
            }
            fdrRecorderRef.current.recordTouchdown(td.vsiFpm);
            const liveProfileForDebrief = getAircraftProfile(currentAircraftIdRef.current);
            setLandingDebrief(
              fdrRecorderRef.current.buildDebriefReport({
                touchdownVsiFpm: td.vsiFpm,
                maxSafeG: liveProfileForDebrief.isCivilian ? 2.5 : 9.0,
                hasActiveFault: faultSnapshotRef.current.hasActiveIssue,
              })
            );
          }
        }
      }
      const origin = _activeOrigin;
      if (softbodyRef.current) {
        const sbCtrl = softbodyRef.current;
        sbCtrl.update(
          dt,
          origin,
          _activeJetQuat,
          _activeVel,
          physics.lastGroundElevation,
          Boolean(state.isOnWater),
          vfxPool.spawnSmokePuff.bind(vfxPool)
        );
        const sbSnap = sbCtrl.getStatusSnapshot();
        const sbSig = `${sbSnap.enabled ? 1 : 0}|${sbSnap.dentCount}|${sbSnap.detachedCount}|${sbSnap.airframeHealthPct}|${sbSnap.tornPanelsCount}|${sbSnap.groundMarksCount}|${sbSnap.paperDoll.liftPct}|${sbSnap.paperDoll.thrustPct}|${sbSnap.paperDoll.rollDir ?? ''}|${sbSnap.lastSeverity}|${sbSnap.detachedLabels.join(',')}`;
        if (sbSig !== lastSoftbodySigRef.current) {
          lastSoftbodySigRef.current = sbSig;
          setSoftbodyStatus(sbSnap);
        }
        const winSb = window as unknown as {
          __softbodyDiag?: Record<string, unknown>;
          __softbodyTestImpact?: (opts?: {
            speedMs?: number;
            localX?: number;
            localY?: number;
            localZ?: number;
            partHint?: 'nose' | 'wing' | 'tail' | 'engine' | 'gear' | 'belly' | 'left_wing' | 'right_wing' | 'fuselage' | 'fuselage_aft';
          }) => unknown;
        };
        winSb.__softbodyDiag = {
          ...sbSnap,
          availableParts: sbCtrl.getAvailablePartIds(),
          aeroBias: sbCtrl.getAeroBias(),
        };
        winSb.__softbodyTestImpact = (opts = {}) => {
          const res = sbCtrl.applyImpact({
            origin: _activeOrigin,
            aircraftQuat: _activeJetQuat,
            aircraftVel: _activeVel,
            localPoint: new THREE.Vector3(
              opts.localX ?? 3.4,
              opts.localY ?? 0,
              opts.localZ ?? 0.3
            ),
            localNormal: new THREE.Vector3(0, 1, 0),
            impactSpeedMs: opts.speedMs ?? 19,
            groundAltitudeM: physics.lastGroundElevation,
            partHint: opts.partHint ?? 'right_wing',
            isWater: Boolean(state.isOnWater),
            force: true,
            callbacks: {
              spawnParticle: vfxPool.spawnSmokePuff.bind(vfxPool),
              onCameraShake: (amp) => {
                softbodyShakeRef.current = Math.max(softbodyShakeRef.current, amp);
              },
              onImpactSfx: (intensity, isBreakup) => {
                soundEngine.playStructuralImpact(intensity, isBreakup);
              },
            },
          });
          return res;
        };
      }

      // 2. Altitude Volumetric Wind UV Advection, Weather Shaders, Lighting & Precipitation
      const altWind = resolveDynamicWeatherWind(
        computeAltitudeWind(state.altitudeMeters, state.latitude),
        wx,
        state.altitudeMeters,
        {
          timeSec: simClockSecRef.current,
          latDeg: state.latitude,
          lonDeg: state.longitude,
          isOnGround: state.isOnGround,
          aglMeters: state.altitudeMeters,
        }
      );
      const postWx = computeWeatherShaderParams(wx, elapsedSec, state.altitudeMeters);
      latestMetarRef.current = postWx.metarCode;
      if (!isReplaying) {
        cloudWindUv = accumulateCloudWindUv(cloudWindUv, altWind, dt);
        cloudDetailWindUv = accumulateMesoscaleCloudWindUv(
          cloudDetailWindUv,
          altWind.eastMs,
          altWind.northMs,
          dt
        );
      }

      _earthUp.copy(origin).normalize();
      const atmo = computeAtmosphereLightingState({
        earthUp: _earthUp,
        timeOfDay: timeOfDayRef.current,
        cloudDensity: wx.cloudDensity,
        overcastDim: postWx.overcastDim,
        stormDarkness: postWx.stormDarkness,
        snowCover: postWx.snowCover,
        precipFogFactor: postWx.precipFogFactor,
        lightningFlash: postWx.lightningFlash,
        altitudeMeters: state.altitudeMeters,
        isMap3d,
      });

      const starMat = starfield.material as THREE.PointsMaterial;
      const spaceRatio = atmo.spaceRatio;
      const cloudVisSuppression = Math.max(0.12, 1 - postWx.cloudCoverage * 0.88);
      _sunDir.set(atmo.sunDir.x, atmo.sunDir.y, atmo.sunDir.z);
      sunLight.position.copy(_sunDir).multiplyScalar(85);
      sunLight.color.set(atmo.sunColorHex);
      sunLight.intensity = atmo.sunIntensity;
      hemiLight.color.set(atmo.hemiSkyColorHex);
      hemiLight.groundColor.set(atmo.hemiGroundColorHex);
      hemiLight.intensity = atmo.hemiIntensity;
      ambientFill.intensity = atmo.ambientIntensity + smoothWxVisual.ambientScatterBoost;
      const envDayFactor =
        timeOfDayRef.current === 'night' ? 0.06 : timeOfDayRef.current === 'sunset' ? 0.42 : 1.0;
      skyEnvCtrl.update({
        sunDir: { x: _sunDir.x, y: _sunDir.y, z: _sunDir.z },
        daylightFactor: envDayFactor,
        altitudeMeters: state.altitudeMeters,
        cloudCoverage: postWx.cloudCoverage,
        isOverOcean: physics.lastGroundElevation <= 2 && state.altitudeMeters > 20,
        qualityLevel: activeQualityPreset.effectiveLevel,
        isSoftwareGl,
      });
      scene.environmentIntensity =
        activeQualityPreset.effectiveLevel === 'LOW'
          ? 0.34
          : !activeQualityPreset.enableHeavyPost
            ? Math.max(0.55, atmo.environmentIntensity * 0.85)
            : Math.max(0.75, atmo.environmentIntensity * 1.12);
      // Dynamically tighten sun self-shadow frustum snugly around the active aircraft bounding radius
      const activeBoundsRadius = aircraftCamBoundsRef.current?.radiusM || 9.0;
      const glbShadowScale =
        (jetBundleRef.current?.group.userData.glbPerformanceBudget as { shadowRangeScale?: number } | undefined)
          ?.shadowRangeScale ?? 1.0;
      const tightShadowHalf = Math.max(8, Math.min(48, activeBoundsRadius * 1.65 * glbShadowScale));
      if (Math.abs(sunLight.shadow.camera.right - tightShadowHalf) > 0.75) {
        sunLight.shadow.camera.left = -tightShadowHalf;
        sunLight.shadow.camera.right = tightShadowHalf;
        sunLight.shadow.camera.top = tightShadowHalf;
        sunLight.shadow.camera.bottom = -tightShadowHalf;
        sunLight.shadow.camera.near = Math.max(15, 85 - tightShadowHalf * 2.6);
        sunLight.shadow.camera.far = 85 + tightShadowHalf * 2.6;
        sunLight.shadow.camera.updateProjectionMatrix();
      }
      sunLight.castShadow =
        !isSoftwareGl && activeQualityPreset.enableShadows && timeOfDayRef.current !== 'night';

      if (timeOfDayRef.current === 'noon') {
        const suborbitalStarBoost = Math.max(0, Math.min(1, (state.altitudeMeters - 18000) / 34000));
        starMat.opacity =
          (isMap3d
            ? Math.max(0, (state.altitudeMeters - 36000) / 42000) * 0.94
            : Math.max(spaceRatio, suborbitalStarBoost) * 0.98) *
          (spaceRatio > 0.25 || state.altitudeMeters > 18000 ? 1 : cloudVisSuppression);
      } else if (timeOfDayRef.current === 'sunset') {
        starMat.opacity =
          (isMap3d
            ? Math.max(0, (state.altitudeMeters - 28000) / 42000) * 0.94
            : Math.max(0.48, spaceRatio * 0.98)) *
          (spaceRatio > 0.25 || state.altitudeMeters > 18000 ? 1 : cloudVisSuppression);
      } else {
        starMat.opacity =
          (isMap3d ? Math.max(0.28, spaceRatio * 0.98) : 0.98) *
          (spaceRatio > 0.25 || state.altitudeMeters > 18000 ? 1 : cloudVisSuppression);
      }

      const orbitalBlend = Math.max(0, Math.min(1, (state.altitudeMeters - 30000) / 40000));
      const atmoDayFactor =
        timeOfDayRef.current === 'night' ? 0.025 : timeOfDayRef.current === 'sunset' ? 0.36 : 1.0;
      const cloudDayOpacity =
        timeOfDayRef.current === 'night' ? 0.24 : timeOfDayRef.current === 'sunset' ? 0.58 : 0.64;
      const wxCloudScale = 0.16 + postWx.cloudCoverage * 1.18;
      const globalCloudPresetScale = 0.55 + 0.45 * activeQualityPreset.cloudDensityScale;
      let effectiveCloudOpacity = Math.min(0.95, cloudDayOpacity * wxCloudScale * globalCloudPresetScale);
      let terrainVisible = false;
      let earthOpacity = 1.0;

      if (isProceduralWorld) {
        earthMesh.visible = false;
        earthOpacity = 0;
        atmosphereMesh.visible = false;
        cloudsMesh.visible = postWx.cloudCoverage > 0.03;
        effectiveCloudOpacity = Math.min(0.95, cloudDayOpacity * wxCloudScale * globalCloudPresetScale);
        terrainVisible = false;
      } else if (isMap3d) {
        earthMesh.visible = false;
        earthOpacity = 0;
        atmosphereMesh.visible = false;
        cloudsMesh.visible = false;
        effectiveCloudOpacity = 0;
        terrainVisible = false;
      } else if (isMapBg) {
        earthOpacity = Math.min(1.0, orbitalBlend * 1.05);
        earthMesh.visible = orbitalBlend > 0.02;
        const showAtmosphereInBg =
          activeQualityPreset.enableAtmosphereHalo &&
          (orbitalBlend > 0.04 || state.altitudeMeters > 8800);
        atmosphereMesh.visible = showAtmosphereInBg;
        if (showAtmosphereInBg) {
          atmosphereMesh.userData.setOpacity?.(orbitalBlend * orbitalBlend * atmoDayFactor);
          atmosphereMesh.userData.setSunDir?.(_sunDir);
        }
        cloudsMesh.visible = orbitalBlend > 0.06 && postWx.cloudCoverage > 0.03;
        effectiveCloudOpacity =
          orbitalBlend * Math.min(0.95, cloudDayOpacity * wxCloudScale * globalCloudPresetScale);
        terrainVisible = false;
      } else {
        earthOpacity = 1.0;
        earthMesh.visible = true;
        terrainVisible = orbitalBlend < 0.85;
        const showAtmosphereOrbitalLimb =
          activeQualityPreset.enableAtmosphereHalo && state.altitudeMeters > 8800;
        atmosphereMesh.visible = showAtmosphereOrbitalLimb;
        if (showAtmosphereOrbitalLimb) {
          atmosphereMesh.userData.setOpacity?.(atmoDayFactor);
          atmosphereMesh.userData.setSunDir?.(_sunDir);
        }
        cloudsMesh.visible = postWx.cloudCoverage > 0.03;
        effectiveCloudOpacity = Math.min(0.95, cloudDayOpacity * wxCloudScale * globalCloudPresetScale);
      }

      sceneFog.color.set(atmo.hazeColorHex);
      sceneFog.density = atmo.fogDensity;

      const sharedCloudEnv = {
        windUvOffset: cloudWindUv,
        detailWindUvOffset: cloudDetailWindUv,
        cloudDensity: wx.cloudDensity,
        overcastDim: postWx.overcastDim,
        stormDarkness: postWx.stormDarkness,
        lightningFlash: postWx.lightningFlash,
        precipFogFactor: postWx.precipFogFactor,
        snowCover: postWx.snowCover,
        sunElevationCos: atmo.sunElevationCos,
        lightingState: atmo,
        elapsedSec,
        windEastMs: altWind.eastMs,
        windNorthMs: altWind.northMs,
        skyReflectColorHex: atmo.midSkyColorHex,
      };
      planetEarth.update(_sunDir, atmo.hazeColorHex, timeOfDayRef.current, state.altitudeMeters, earthOpacity, sharedCloudEnv);

      geoTerrain.update(state.latitude, state.longitude, origin, terrainVisible, {
        dt,
        elapsedSec,
        sunDir: _sunDir,
        timeOfDay: timeOfDayRef.current,
        headingDeg: state.headingDeg,
        speedMs: state.speedKmh / 3.6,
        windEastMs: altWind.eastMs,
        windNorthMs: altWind.northMs,
        cloudDensity: wx.cloudDensity,
        overcastDim: postWx.overcastDim,
        wetness: postWx.wetness,
        snowCover: postWx.snowCover,
        stormDarkness: postWx.stormDarkness,
        precipFogFactor: postWx.precipFogFactor,
        lightningFlash: postWx.lightningFlash,
        cloudWindUv,
        cloudDetailWindUv,
        lightingState: atmo,
        sunElevationCos: atmo.sunElevationCos,
      });

      proceduralWorld.update(origin, origin);
      if (isProceduralWorld && now - lastProceduralStatsSyncMsRef.current >= 350) {
        lastProceduralStatsSyncMsRef.current = now;
        const procDiag = proceduralWorld.getDiagnostics();
        (window as unknown as { __proceduralWorldDiag?: ProceduralWorldDiagnostics }).__proceduralWorldDiag =
          procDiag;
        setProceduralStats(procDiag);
      }

      const cloudWeatherArg = {
        cloudDensity: wx.cloudDensity,
        overcastDim: postWx.overcastDim,
        stormDarkness: postWx.stormDarkness,
        lightningFlash: postWx.lightningFlash,
        snowCover: postWx.snowCover,
        precipFogFactor: postWx.precipFogFactor,
        detailWindUv: cloudDetailWindUv,
        lightingState: atmo,
      };

      earthMesh.position.set(-origin.x, -origin.y, -origin.z);
      atmosphereMesh.position.set(-origin.x, -origin.y, -origin.z);
      cloudLayer.update(
        origin,
        _sunDir,
        cloudWindUv,
        timeOfDayRef.current,
        effectiveCloudOpacity,
        state.altitudeMeters,
        elapsedSec,
        cloudWeatherArg
      );

      const clouds360Visible =
        activeQualityPreset.enableVolumetricClouds360 &&
        orbitalBlend < 0.85 &&
        postWx.cloudCoverage > 0.025;
      const clouds360OpacityScale = isMapBg ? Math.max(0, 1 - orbitalBlend * 1.15) * (isMap3d ? 0.92 : 0.85) : 1.0;
      const cloud360Immersion = volumetricClouds360.update({
        originPos: origin,
        cameraPos: camera.position,
        sunDir: _sunDir,
        dt: isReplaying && !replayPlayingRef.current ? 0 : dt,
        elapsedSec,
        windEastMs: altWind.eastMs,
        windNorthMs: altWind.northMs,
        cloudCoverage: postWx.cloudCoverage,
        stormDarkness: postWx.stormDarkness,
        overcastDim: postWx.overcastDim,
        lightningFlash: postWx.lightningFlash,
        altitudeMeters: state.altitudeMeters,
        timeOfDay: timeOfDayRef.current,
        lightingState: atmo,
        visible: clouds360Visible,
        opacityScale: clouds360OpacityScale,
        densityScale: activeQualityPreset.cloudDensityScale,
        qualityLevel: activeQualityPreset.effectiveLevel,
      });
      const rawInCloudFactor = clouds360Visible ? cloud360Immersion.inCloudFactor : 0;
      const rawCloudFogBoost = clouds360Visible ? cloud360Immersion.fogDensityBoost : 0;
      const smoothVisMeters = computeIfrVisibilityMeters(postWx, rawInCloudFactor, state.altitudeMeters);
      const wxStep = stepSmoothWeatherTransition(smoothWxVisual, {
        dt: isReplaying && !replayPlayingRef.current ? 0 : dt,
        baseFogDensity: atmo.fogDensity,
        baseHazeColorHex: atmo.hazeColorHex,
        cloudLitColorHex: atmo.cloudLitColorHex,
        cloudFogDensityBoost: rawCloudFogBoost,
        targetInCloudFactor: rawInCloudFactor,
        precipFogFactor: postWx.precipFogFactor,
        stormDarkness: postWx.stormDarkness,
        visibilityMeters: smoothVisMeters,
        altitudeMeters: state.altitudeMeters,
      });
      smoothWxVisual = wxStep.state;
      sceneFog.color.set(wxStep.fogColorHex);
      sceneFog.density = smoothWxVisual.fogDensity;
      prevInCloudFactor = smoothWxVisual.inCloudFactor;
      if (typeof window !== 'undefined' && hudUpdateCounter % 4 === 0) {
        const afterburnerOrders = (jetBundleRef.current?.afterburnerFlames ?? []).map((m) => m.renderOrder);
        (window as unknown as { __flightWxDiag?: Record<string, unknown> }).__flightWxDiag = {
          preset: wx.preset,
          fogDensity: Number(smoothWxVisual.fogDensity.toFixed(6)),
          fogColorHex: wxStep.fogColorHex,
          inCloudFactor: Number(smoothWxVisual.inCloudFactor.toFixed(3)),
          ambientScatterBoost: Number(smoothWxVisual.ambientScatterBoost.toFixed(3)),
          farClipScale: Number(smoothWxVisual.farClipScale.toFixed(3)),
          visibilityMeters: smoothVisMeters,
          windShearIntensity: Number((altWind.shearIntensity ?? 0).toFixed(3)),
          qualityLevel: activeQualityPreset.effectiveLevel,
          cloudRenderOrder: volumetricClouds360.mesh.renderOrder,
          precipRenderOrder: precipSystem.group.children.map((c) => c.renderOrder),
          afterburnerRenderOrders: afterburnerOrders,
          clouds360Visible,
          cloudInstanceCount: volumetricClouds360.instances.length,
        };
      }
      thunderCooldown = Math.max(0, thunderCooldown - dt);
      if (!isReplaying && postWx.lightningFlash > 0.78 && thunderCooldown <= 0) {
        soundEngine.playDistantThunder(0.55 + wx.precipitationIntensity * 0.45);
        thunderCooldown = 3.2;
      }

      const activeCamModeForWx =
        isReplaying && replayCameraSourceRef.current === 'recorded'
          ? _replaySample.camMode
          : isReplaying
          ? 'orbit'
          : cameraModeRef.current;

      precipSystem.update({
        dt: isReplaying && !replayPlayingRef.current ? 0 : dt,
        precipitationType: wx.precipitationType,
        intensity: wx.precipitationIntensity,
        fallSpeedMs: postWx.precipFallSpeedMs,
        windEastMs: altWind.eastMs,
        windNorthMs: altWind.northMs,
        aircraftVelocity: _activeVel,
        earthUp: _earthUp,
        altitudeMeters: state.altitudeMeters,
        lightningFlash: postWx.lightningFlash,
        daylightFactor: atmo.daylightFactor,
        inCockpit: activeCamModeForWx === 'cockpit',
        densityScale: activeQualityPreset.vfxDensityScale,
        qualityLevel: activeQualityPreset.effectiveLevel,
      });

      const horizonDistSq = (isMap3d ? 28000 : 260000) * (isMap3d ? 28000 : 260000);
      const showRunwaysIn3d = !isProceduralWorld && (!isMap3d || state.altitudeMeters < 2800);
      const baseRefMsl = elevTracker.getBaseReferenceMsl();
      for (const aptBundle of airportBundlesRef.current) {
        const dSq = aptBundle.worldCenter.distanceToSquared(origin);
        aptBundle.group.visible = showRunwaysIn3d && dSq < horizonDistSq;
        if (aptBundle.group.visible) {
          aptBundle.group.position.copy(aptBundle.worldCenter).sub(origin);
          if (isMap3d) {
            const liveAptMsl = elevTracker.getAirportGroundMsl(aptBundle.airport.icao);
            if (liveAptMsl !== null) {
              const elevDelta = liveAptMsl - baseRefMsl;
              if (Math.abs(elevDelta) > 0.05) {
                _vUp.copy(aptBundle.worldCenter).normalize();
                aptBundle.group.position.addScaledVector(_vUp, elevDelta);
              }
            }
          }
          let airfieldBase = aptBundle.group.userData._airfieldBase as THREE.Object3D | null | undefined;
          if (airfieldBase === undefined) {
            airfieldBase = aptBundle.group.getObjectByName('airfield_base') ?? null;
            aptBundle.group.userData._airfieldBase = airfieldBase;
          }
          if (airfieldBase) {
            airfieldBase.visible = !isMap3d;
          }
        }
      }

      updateAirportRunwayLights(airportBundlesRef.current, elapsedSec, atmo.runwayNightMix, {
        fogBoost: atmo.runwayFogBoost,
        daylightFactor: atmo.daylightFactor,
        wetness: postWx.wetness,
        snowCover: postWx.snowCover,
        hazeColorHex: atmo.hazeColorHex,
        lightningFlash: postWx.lightningFlash,
        aircraftWorldPos: origin,
        overcastDim: postWx.overcastDim,
      });

      // 100 km Kármán atmosphere boundary notice
      const isAboveKarman = state.altitudeMeters >= ATMOSPHERE_ALTITUDE_METERS;
      if (isAboveKarman && !wasAboveKarmanRef.current) {
        wasAboveKarmanRef.current = true;
        showHudNotice('🌌 突破 100 km 卡門線大氣層邊界！進入太空軌道', 'sky', 3600);
      } else if (!isAboveKarman && wasAboveKarmanRef.current && state.altitudeMeters < ATMOSPHERE_ALTITUDE_METERS - 2500) {
        wasAboveKarmanRef.current = false;
        showHudNotice('☄️ 重返 100 km 大氣層內', 'amber', 2800);
      }

      const showSkyOverlayIn3d =
        postWx.cloudCoverage > 0.42 || postWx.stormDarkness > 0.12 || postWx.snowCover > 0.12;
      skyDome.mesh.visible = !isMap3d || showSkyOverlayIn3d;
      if (skyDome.mesh.visible) {
        const skyCloudOctaves =
          activeQualityPreset.effectiveLevel === 'LOW'
            ? 3
            : activeQualityPreset.effectiveLevel === 'MED'
              ? 4
              : 5;
        skyDome.update(
          _earthUp,
          _sunDir,
          state.altitudeMeters,
          timeOfDayRef.current,
          isMap3d || (isMapBg && orbitalBlend < 0.85),
          elapsedSec,
          cloudWindUv,
          cloudWeatherArg,
          skyCloudOctaves
        );
      }

      // 3. Player Jet always sits at Floating Origin (0, 0, 0)
      const aeroGeo = getAircraftAeroGeometry(currentAircraftIdRef.current);
      const liveProfile = getAircraftProfile(currentAircraftIdRef.current);
      const liveGearDrop = computeGearTireDropProfile(
        liveProfile.gearGeometry,
        state.gearDeployProgress,
        state.mainGearCompression ?? state.gearCompression ?? 0,
        state.noseGearCompression ?? state.gearCompression ?? 0
      );
      const effectiveDrop = liveGearDrop.effectiveSupportDropM;
      _vForward.set(0, 0, -1).applyQuaternion(_activeJetQuat);
      const sunFacingScore = THREE.MathUtils.clamp(_sunDir.dot(_vForward), 0, 1);

      if (jetBundleRef.current) {
        const {
          group,
          muzzleFlash,
          updateGear,
          updateExhaust,
          updateSurfaces,
          updateCockpit,
          updateHypersonicState,
          setCockpitMode,
        } = jetBundleRef.current;
        const activeCamMode =
          isReplaying && replayCameraSourceRef.current === 'recorded'
            ? _replaySample.camMode
            : isReplaying
            ? 'orbit'
            : cameraModeRef.current;
        setCockpitMode(activeCamMode === 'cockpit');

        group.position.set(0, 0, 0);
        group.quaternion.copy(_activeJetQuat);

        const speedMs = state.speedKmh / 3.6;
        const wheelSpinDelta =
          state.isOnGround && (!isReplaying || replayPlayingRef.current)
            ? (speedMs * dt * (isReplaying ? replaySpeedRef.current : 1)) /
              Math.max(0.18, aeroGeo.gearGeometry.wheelRadiusM)
            : 0;
        updateGear(
          state.gearDeployProgress,
          wheelSpinDelta,
          state.mainGearCompression ?? state.gearCompression ?? 0,
          state.noseWheelSteerRad ?? 0,
          state.noseGearCompression,
          state.brakeTempRatio ?? 0
        );
        _invJetQuat.copy(_activeJetQuat).invert();
        _localGroundNorm.copy(_groundNormal).applyQuaternion(_invJetQuat).normalize();
        const exhaustSlopeCos = Math.max(0.45, _groundNormal.dot(_earthUp));
        _exhaustGroundClearance.cgHeightAboveGroundM =
          state.altitudeMeters * exhaustSlopeCos + effectiveDrop;
        const liveAirDensity = state.airDensityRatio ?? computeAtmosphere(state.altitudeMeters).densityRatio;
        const exhaustDiamondCap =
          activeQualityPreset.effectiveLevel === 'LOW'
            ? 3
            : activeQualityPreset.effectiveLevel === 'MED'
              ? 4
              : 5;
        group.userData.setExhaustDiamondCap?.(exhaustDiamondCap);
        updateExhaust(
          state.throttle,
          state.mach,
          now * 0.001,
          liveAirDensity,
          state.altitudeMeters,
          _exhaustGroundClearance
        );
        if (!activeQualityPreset.enableHeatHaze) {
          for (let i = 0; i < jetBundleRef.current.heatHazeMeshes.length; i++) {
            jetBundleRef.current.heatHazeMeshes[i].visible = false;
          }
        }
        aircraftAnimFrameCounterRef.current = (aircraftAnimFrameCounterRef.current + 1) & 0x3fffffff;
        const surfaceStride = Math.max(1, Number(group.userData.dynamicPartUpdateStride) || 1);
        if (aircraftAnimFrameCounterRef.current % surfaceStride === 0) {
          updateSurfaces(
            ctrlPitch,
            ctrlRoll,
            ctrlYaw,
            state.flapsLevel,
            ctrlAirbrake,
            now * 0.001,
            state.aoaDeg,
            weaponModeRef.current === 'bvr',
            !isReplaying &&
              !liveProfile.isCivilian &&
              liveProfile.baseStats.cannonRate > 0 &&
              inputsRef.current.firingCannon &&
              physics.cannonAmmo > 0,
            state.mach,
            false,
            dt,
            Boolean(state.reverseThrustActive),
            state.isOnGround,
            liveAirDensity
          );
        }
        updateHypersonicState?.({
          rcsActive: Boolean(state.rcsActive),
          rcsPitch: state.rcsCommand?.pitch ?? 0,
          rcsRoll: state.rcsCommand?.roll ?? 0,
          rcsYaw: state.rcsCommand?.yaw ?? 0,
          thermalGlowIntensity: state.thermalGlowIntensity ?? 0,
          timeSec: elapsedSec,
        });
        const cockpitGlassSpec = getAircraftCanopyOpticsSpec(currentAircraftIdRef.current);
        const canopyWx = computeCanopyWeatherState({
          precipitationType: wx.precipitationType,
          precipitationIntensity: wx.precipitationIntensity,
          cloudDensity: wx.cloudDensity,
          altitudeMeters: state.altitudeMeters,
          speedKmh: state.speedKmh,
          daylightFactor: atmo.daylightFactor,
          sunFacingScore,
          hasWipers: cockpitGlassSpec.hasWipers,
          timeSec: elapsedSec,
          icingLevel: state.icingLevel ?? 0,
          antiIceEnabled: Boolean(state.antiIceEnabled),
        });
        _tmpSunLocal.copy(_sunDir).applyQuaternion(_invJetQuat).normalize();
        const cockpitSafetyCue = evaluateLowAltitudeSafetyCue({
          isOnGround: state.isOnGround,
          gearDown: state.gearDown,
          altitudeMeters: state.altitudeMeters,
          vsiFpm: state.vsiFpm,
          speedKmh: state.speedKmh,
        });
        const enableGlassReflections =
          activeQualityPreset.effectiveLevel !== 'LOW' && activeQualityPreset.enableHeavyPost;
        updateCockpit?.({
          inCockpit: activeCamMode === 'cockpit',
          daylightFactor: atmo.daylightFactor,
          isStalled: state.isStalled,
          gForce: state.gForce,
          throttle: state.throttle,
          gearTransit: state.gearDeployProgress > 0.015 && state.gearDeployProgress < 0.985,
          timeSec: elapsedSec,
          pitch: ctrlPitch,
          roll: ctrlRoll,
          yaw: ctrlYaw,
          gearDown: state.gearDown,
          gpwsActive: cockpitSafetyCue.gpwsPullUp,
          airbrake: ctrlAirbrake,
          pitchDeg: state.pitchDeg,
          rollDeg: state.rollDeg,
          headingDeg: state.headingDeg,
          aoaDeg: state.aoaDeg,
          speedKmh: state.speedKmh,
          mach: state.mach,
          hasLockedTarget: Boolean(activeTargetRef.current),
          weatherWetness: Math.max(canopyWx.wetness, cloud360Immersion.cloudMist * 0.32),
          isPrecipSnow: canopyWx.snowMix > 0.1,
          cloudMist: Math.max(canopyWx.cloudMist, cloud360Immersion.cloudMist),
          sunGlare: canopyWx.sunGlare,
          sunDirLocalX: _tmpSunLocal.x,
          sunDirLocalY: _tmpSunLocal.y,
          sunDirLocalZ: _tmpSunLocal.z,
          wiperActive: canopyWx.wiperActive,
          wiperPhase: canopyWx.wiperPhase,
          wiperAngleRad: canopyWx.wiperAngleRad,
          defogLevel: canopyWx.defogLevel,
          rcsActive: Boolean(state.rcsActive),
          altitudeMeters: state.altitudeMeters,
          thermalGlowIntensity: state.thermalGlowIntensity ?? 0,
          oatCelsius: state.oatCelsius,
          stagnationTempCelsius: state.stagnationTempCelsius,
          skinTempCelsius: state.skinTempCelsius,
          thermalLoadRatio: state.thermalLoadRatio,
          thermalWarn: state.thermalWarn,
          enableReflections: enableGlassReflections,
        });

        muzzleFlash.intensity = Math.max(0, muzzleFlash.intensity - dt * 18);
      }

      const isScramjetNow = Boolean(state.scramjetActive);
      if (isScramjetNow && !prevScramjetActive && !isReplaying) {
        showHudNotice('🔥 TBCC 超燃衝壓引擎點火！衝刺馬赫 6.0 高超音速區間', 'sky', 3200);
      }
      prevScramjetActive = isScramjetNow;

      const isRcsNow = Boolean(state.rcsActive);
      if (isRcsNow && !prevRcsActive && !isReplaying) {
        showHudNotice('🛰️ 進入稀薄高空：X-15 彈道姿態推進器 (Ballistic RCS) 已接管', 'sky', 3200);
      }
      prevRcsActive = isRcsNow;

      // 3b. Project Ground Contact Shadow flush onto runway or sloped 3D terrain directly below wheels/belly
      if (!isReplaying) {
        _groundNormal.copy(physics.lastGroundNormal);
      }
      const slopeCos = Math.max(0.45, _groundNormal.dot(_earthUp));
      groundShadow.update(state.altitudeMeters);
      if (groundShadow.mesh.visible) {
        const dropAlongNormal = state.altitudeMeters * slopeCos + effectiveDrop - 0.026;
        groundShadow.mesh.position.copy(_groundNormal).multiplyScalar(-dropAlongNormal);
        _vForward.set(0, 0, -1).applyQuaternion(_activeJetQuat);
        _horizFwd.copy(_vForward).addScaledVector(_groundNormal, -_vForward.dot(_groundNormal));
        if (_horizFwd.lengthSq() < 1e-6) _horizFwd.set(0, 0, -1);
        else _horizFwd.normalize();
        _horizRight.crossVectors(_horizFwd, _groundNormal).normalize();
        _shadowNegFwd.copy(_horizFwd).negate();
        _shadowBasisMat.makeBasis(_horizRight, _groundNormal, _shadowNegFwd);
        groundShadow.mesh.quaternion.setFromRotationMatrix(_shadowBasisMat);
      }

      // 4. Sync 3D Drone & Ring groups into Floating Origin
      if (droneGroupRef.current) {
        for (const drone of dronesRef.current) {
          const child = droneGroupRef.current.children[drone.id];
          if (child) {
            child.visible = drone.active;
            if (drone.active) {
              child.position.set(
                drone.position.x - origin.x,
                drone.position.y - origin.y,
                drone.position.z - origin.z
              );
            }
          }
        }
      }

      if (ringGroupRef.current) {
        for (const ring of ringsRef.current) {
          const child = ringGroupRef.current.children[ring.id];
          if (child) {
            child.position.set(
              ring.position.x - origin.x,
              ring.position.y - origin.y,
              ring.position.z - origin.z
            );
          }
        }
      }

      // 5. Cannon Firing Simulation & Zero-GC Pooled VFX Update
      _vForward.set(0, 0, -1).applyQuaternion(_activeJetQuat);
      _vUp.set(0, 1, 0).applyQuaternion(_activeJetQuat);
      _vRight.set(1, 0, 0).applyQuaternion(_activeJetQuat);

      if (!isReplaying && !liveProfile.isCivilian && liveProfile.baseStats.cannonRate > 0 && inputsRef.current.firingCannon && physics.cannonAmmo > 0) {
        cannonCooldown -= dt;
        if (cannonCooldown <= 0) {
          const isA10 = currentAircraftIdRef.current === 'a10';
          cannonCooldown = isA10 ? 0.026 : 0.065;
          physics.cannonAmmo -= 1;
          if (isA10) {
            soundEngine.playGau8BrrrrtBurst();
            cannonShakeTimer = 0.08;
            if (jetBundleRef.current) {
              jetBundleRef.current.muzzleFlash.intensity = 9.5;
            }
            _tmpTipPos
              .copy(origin)
              .addScaledVector(_vRight, -0.14)
              .addScaledVector(_vUp, -0.34)
              .addScaledVector(_vForward, 9.1);
            vfxPool.spawnSmokePuff(_tmpTipPos, origin, _activeVel, 0.36, 0.42, '#cbd5e1');
            vfxPool.spawnBullet(origin, _vForward, _activeVel, _activeJetQuat, _tmpTipPos, 0.0045);
          } else {
            soundEngine.playCannonBurst();
            if (jetBundleRef.current) {
              jetBundleRef.current.muzzleFlash.intensity = 4.0;
            }
            vfxPool.spawnBullet(origin, _vForward, _activeVel, _activeJetQuat);
          }
        }
      }

      // High-G Wingtip Condensation Vortices, Transonic Mach Vapor Cone & Contrails (zero-GC)
      contrailCounter++;
      const weatherHumidity = Math.min(
        1,
        0.24 + postWx.wetness * 0.55 + postWx.cloudCoverage * 0.35 + (wx.precipitationIntensity > 0 ? 0.25 : 0)
      );
      const estLengthM = Math.max(15, Math.abs(aeroGeo.gearGeometry.noseZ) * 2.25);
      machVaporCone.update(
        {
          isOnGround: state.isOnGround || !activeQualityPreset.enableMachVaporCone,
          mach: state.mach,
          altitudeMeters: state.altitudeMeters,
          airDensityRatio: state.airDensityRatio,
          weatherHumidity,
        },
        _activeJetQuat,
        estLengthM,
        aeroGeo.halfWingSpanM * 2,
        activeCamModeForWx === 'cockpit',
        elapsedSec,
        dt
      );
      const vaporState = computeAeroVaporState({
        isOnGround: state.isOnGround,
        altitudeMeters: state.altitudeMeters,
        gForce: state.gForce,
        aoaDeg: state.aoaDeg,
        mach: state.mach,
        iasKnots: state.iasKnots,
        weatherHumidity,
      });
      const vfxThresholds = getAircraftProfile(currentAircraftIdRef.current).vfxThresholds;
      const wingtipTriggerDeg = vfxThresholds.wingtipVortexAoaDeg;
      const isSu57HighAoa =
        currentAircraftIdRef.current === 'su57' && Math.abs(state.aoaDeg) > wingtipTriggerDeg;

      const emitWingtip =
        activeQualityPreset.enableWingtipVortex &&
        (vaporState.emitWingtipVortex ||
          (!state.isOnGround && Math.abs(state.aoaDeg) > wingtipTriggerDeg && state.iasKnots > 110));
      const contrailStepModulo = Math.max(2, activeQualityPreset.contrailStepModulo);
      if (emitWingtip) {
        const effVortexInt = Math.max(vaporState.vortexIntensity, Math.min(1, (Math.abs(state.aoaDeg) - wingtipTriggerDeg) / 10));
        const vortexHalfWidth = 0.2 + effVortexInt * 0.24;
        const vortexAge = 0.8 + effVortexInt * 0.65;
        _tmpTipLeftPos
          .copy(origin)
          .addScaledVector(_vRight, -aeroGeo.halfWingSpanM)
          .addScaledVector(_vForward, -aeroGeo.tipZOffsetM);
        _tmpTipRightPos
          .copy(origin)
          .addScaledVector(_vRight, aeroGeo.halfWingSpanM)
          .addScaledVector(_vForward, -aeroGeo.tipZOffsetM);
        wingtipVortexRibbons.emit(_tmpTipLeftPos, _tmpTipRightPos, _vRight, Math.max(0.25, effVortexInt), vortexAge, vortexHalfWidth);

        if (contrailCounter % contrailStepModulo === 0 && aeroGeo.lexOffsets && Math.abs(state.aoaDeg) > 12) {
          const vortexScale = 0.24 + effVortexInt * 0.28;
          for (let i = 0; i < aeroGeo.lexOffsets.length; i++) {
            const lex = aeroGeo.lexOffsets[i];
            _tmpTipPos
              .copy(origin)
              .addScaledVector(_vRight, lex.x)
              .addScaledVector(_vUp, lex.y)
              .addScaledVector(_vForward, -lex.z);
            vfxPool.spawnSmokePuff(
              _tmpTipPos,
              origin,
              _tmpZeroVel,
              vortexScale * (isSu57HighAoa ? 1.15 : 0.76),
              vortexAge * (isSu57HighAoa ? 1.05 : 0.72),
              '#ffffff'
            );
          }
        }
      } else {
        wingtipVortexRibbons.endTrail();
      }
      wingtipVortexRibbons.update(dt, origin);

      if (vaporState.emitContrail && contrailCounter % contrailStepModulo === 0) {
        const cScale = 0.36 + vaporState.contrailIntensity * 0.28;
        const cAge = 1.6 + vaporState.contrailIntensity * 1.1;
        for (let i = 0; i < aeroGeo.engineNozzleOffsets.length; i++) {
          const noz = aeroGeo.engineNozzleOffsets[i];
          _tmpNozzlePos
            .copy(origin)
            .addScaledVector(_vRight, noz.x)
            .addScaledVector(_vUp, noz.y)
            .addScaledVector(_vForward, -noz.z);
          vfxPool.spawnSmokePuff(_tmpNozzlePos, origin, _tmpZeroVel, cScale, cAge, '#ffffff');
        }
      } else if (
        Boolean(liveProfile.hasRocketEngine) &&
        !isReplaying &&
        state.throttle > 0.08 &&
        (state.airDensityRatio ?? 1) > 0.012 &&
        contrailCounter % contrailStepModulo === 0
      ) {
        // Dense lower-atmosphere / stratospheric LOX-ammonia XLR99 exhaust smoke trail (tapers out in near-vacuum > 30 km)
        const denseAtmoFactor = Math.min(1, Math.pow(state.airDensityRatio ?? 1, 0.35));
        const rScale = (0.34 + state.throttle * 0.28) * (0.6 + denseAtmoFactor * 0.4);
        const rAge = 1.25 + denseAtmoFactor * 1.05;
        for (let i = 0; i < aeroGeo.engineNozzleOffsets.length; i++) {
          const noz = aeroGeo.engineNozzleOffsets[i];
          _tmpNozzlePos
            .copy(origin)
            .addScaledVector(_vRight, noz.x)
            .addScaledVector(_vUp, noz.y)
            .addScaledVector(_vForward, -noz.z - 4.4);
          _revVel
            .copy(_activeVel)
            .multiplyScalar(0.18)
            .addScaledVector(_vForward, -32 * state.throttle);
          vfxPool.spawnSmokePuff(_tmpNozzlePos, origin, _revVel, rScale, rAge, '#e2e8f0', 0.16);
        }
      }

      // Cascade Thrust Reverser Forward-Outward Airflow Mist & Ground Spray Plumes (Zero-GC)
      revEmitCooldown -= dt;
      if (Boolean(state.reverseThrustActive) && state.isOnGround && state.speedKmh > 10 && revEmitCooldown <= 0) {
        revEmitCooldown = 0.042;
        const revDustColor = state.isOnWater
          ? '#e0f2fe'
          : physics.isOnPavedRunway
          ? '#e2e8f0'
          : '#c2b29b';
        const speedBlastScale = 0.72 + Math.min(0.65, state.speedKmh / 240);
        for (let i = 0; i < aeroGeo.engineNozzleOffsets.length; i++) {
          const noz = aeroGeo.engineNozzleOffsets[i];
          const sideSign = noz.x < 0 ? -1 : 1;
          // Emit from cascade slot ~3.2m forward of aft nozzle exit
          _revPos
            .copy(origin)
            .addScaledVector(_vRight, noz.x + sideSign * 0.9)
            .addScaledVector(_vUp, noz.y - 0.15)
            .addScaledVector(_vForward, -noz.z + 3.25);
          _revVel
            .copy(_activeVel)
            .multiplyScalar(0.35)
            .addScaledVector(_vForward, 18.0 + state.throttle * 10.0)
            .addScaledVector(_vRight, sideSign * (13.0 + state.throttle * 6.0))
            .addScaledVector(_vUp, 1.4);
          vfxPool.spawnSmokePuff(
            _revPos,
            origin,
            _revVel,
            0.88 * speedBlastScale,
            0.46,
            revDustColor
          );
        }
      }

      // Low-Altitude Supersonic Ocean Spray, Water Planing Plume & Desert Dust Wake (Single InstancedMesh)
      const wakeBiome = state.altitudeMeters < 45 ? sampleProceduralTerrainBiome(state.latitude, state.longitude, GLOBAL_AIRPORTS) : null;
      const waterSurface =
        state.altitudeMeters < 45
          ? evaluateWaterSurfaceState(
              state.latitude,
              state.longitude,
              GLOBAL_AIRPORTS,
              isReplaying ? 0 : physics.lastGroundElevation,
              elapsedSec,
              altWind.eastMs,
              altWind.northMs
            )
          : null;
      const isWakeOcean = Boolean(
        state.isOnWater ||
          waterSurface?.isWater ||
          (!physics.isOnPavedRunway && wakeBiome && wakeBiome.landFactor < 0.35)
      );
      const wakeTrigger = computeLowAltWakeTrigger(
        state.altitudeMeters,
        state.speedKmh / 3.6,
        state.isOnGround,
        isWakeOcean,
        {
          groundEffectPct: state.groundEffectPct,
          wetness: postWx.wetness,
          isOnWater: Boolean(state.isOnWater),
        }
      );
      if (wakeTrigger.active && (state.isOnWater || contrailCounter % contrailStepModulo === 0)) {
        _tmpWakeGroundPos.copy(origin).addScaledVector(_earthUp, -(state.altitudeMeters + effectiveDrop));
        lowAltWakeSystem.emit(_tmpWakeGroundPos, _earthUp, _vRight, _vForward, wakeTrigger.intensity, isWakeOcean);
      }
      lowAltWakeSystem.update(dt, origin);

      // Landing-gear tire skid marks & billowing scrub smoke (suppressed when floating/planing on water)
      if (state.isOnGround && !state.isOnWater && !prevSkidOnGround && state.gearDown) {
        tireSkidBurstTimer = Math.max(tireSkidBurstTimer, 0.95);
        tireSkidEmitCooldown = 0; // Immediate rubber smoke puff at exact wheel-touchdown instant
      } else if (tireSkidBurstTimer > 0) {
        tireSkidBurstTimer = Math.max(0, tireSkidBurstTimer - dt);
      }
      prevSkidOnGround = state.isOnGround && !state.isOnWater;

      const groundSpeedMs = state.speedKmh / 3.6;
      const surfaceType: 'paved' | 'terrain' = physics.isOnPavedRunway ? 'paved' : 'terrain';
      const skidDecision = state.isOnWater
        ? { active: false, intensity: 0, includeNoseWheel: false }
        : computeTireSkidTrigger({
            isOnGround: state.isOnGround,
            gearDown: state.gearDown,
            speedMs: groundSpeedMs,
            gearCompression: state.gearCompression ?? 0,
            wheelBrakes: state.wheelBrakes,
            noseWheelSteerRad: state.noseWheelSteerRad ?? 0,
            touchdownBurstRemaining: tireSkidBurstTimer,
            isOffRunway: !physics.isOnPavedRunway,
          });

      tireSkidEmitCooldown -= dt;
      if (skidDecision.active && tireSkidEmitCooldown <= 0) {
        const isBurst = tireSkidBurstTimer > 0;
        const emitInterval = THREE.MathUtils.clamp(0.052 - groundSpeedMs * 0.0005, 0.022, 0.052);
        tireSkidEmitCooldown = emitInterval;
        tireSkidSmokeToggle++;
        const emitSmoke = isBurst || tireSkidSmokeToggle % 2 === 0;
        const streakLen = Math.max(1.6, groundSpeedMs * emitInterval * 1.45);
        const dropToGround = state.altitudeMeters * slopeCos + effectiveDrop - 0.022;
        _skidGroundBase.copy(origin).addScaledVector(_groundNormal, -dropToGround);

        _horizFwd.copy(_vForward).addScaledVector(_groundNormal, -_vForward.dot(_groundNormal));
        if (_horizFwd.lengthSq() < 1e-6) _horizFwd.set(0, 0, -1);
        else _horizFwd.normalize();
        _horizRight.crossVectors(_horizFwd, _groundNormal).normalize();

        // Main gear left/right tires aligned to aircraft gearGeometry (±trackX, -mainZ forward)
        const trackX = aeroGeo.gearGeometry.trackX;
        const mainFwdOffset = -aeroGeo.gearGeometry.mainZ;
        const noseFwdOffset = -aeroGeo.gearGeometry.noseZ;
        for (const side of [-trackX, trackX]) {
          _skidWheelPos
            .copy(_skidGroundBase)
            .addScaledVector(_horizRight, side)
            .addScaledVector(_horizFwd, mainFwdOffset);
          vfxPool.spawnTireSkid(
            _skidWheelPos,
            origin,
            _horizFwd,
            _groundNormal,
            skidDecision.intensity,
            streakLen,
            emitSmoke,
            side < 0 ? -1 : 1,
            isBurst,
            surfaceType
          );
          if (isBurst && !state.isOnWater && softbodyRef.current?.isEnabled()) {
            softbodyRef.current.recordGroundMark(
              origin,
              _skidWheelPos,
              _horizFwd,
              physics.lastGroundElevation,
              'tire',
              skidDecision.intensity
            );
          }
        }

        // Nosewheel tire aligned to aircraft gearGeometry (-noseZ forward) during braking, cornering, or off-runway dust
        if (skidDecision.includeNoseWheel) {
          _skidWheelPos
            .copy(_skidGroundBase)
            .addScaledVector(_horizFwd, noseFwdOffset);
          vfxPool.spawnTireSkid(
            _skidWheelPos,
            origin,
            _horizFwd,
            _groundNormal,
            skidDecision.intensity * 0.8,
            streakLen,
            emitSmoke,
            0,
            false,
            surfaceType
          );
        }
      }

      vfxPool.update(
        dt,
        origin,
        _earthUp,
        dronesRef.current,
        hudUpdateCounter % 2 === 0,
        (drone, damage, rewardCredits, rewardScore) => {
          drone.health -= damage;
          if (drone.health <= 0) {
            handleDroneKill(drone, rewardCredits, rewardScore);
          }
        },
        isReplaying ? 0 : physics.lastGroundElevation
      );

      // 8. Check Supersonic Waypoint Rings (1:1 meters)
      for (const ring of ringsRef.current) {
        if (ring.passed) continue;
        _tmpDroneVec.set(ring.position.x, ring.position.y, ring.position.z);
        if (origin.distanceTo(_tmpDroneVec) < ring.radius + 12.0) {
          ring.passed = true;
          soundEngine.playRingPass();
          setCredits((c) => c + 150);
          setScore((s) => s + 250);
          if (ringGroupRef.current?.children[ring.id]) {
            const rMesh = ringGroupRef.current.children[ring.id] as THREE.Mesh;
            (rMesh.material as THREE.MeshStandardMaterial).emissive.set('#ffff00');
          }
        }
      }

      // 9. Drone Target Lock (prefers manually cycled target if active & within range)
      const maxLockDist = weaponModeRef.current === 'bvr' ? 22000 : 8500;
      let nearestDrone: DroneTarget | null = null;
      let minDist = Infinity;
      const prefId = preferredTargetIdRef.current;
      if (prefId !== null) {
        const preferred = dronesRef.current.find((d) => d.id === prefId && d.active);
        if (preferred) {
          _tmpDroneVec.set(preferred.position.x, preferred.position.y, preferred.position.z);
          const dist = origin.distanceTo(_tmpDroneVec);
          if (dist < maxLockDist) {
            nearestDrone = preferred;
            minDist = dist;
          }
        }
      }
      if (!nearestDrone) {
        for (const d of dronesRef.current) {
          if (!d.active) continue;
          _tmpDroneVec.set(d.position.x, d.position.y, d.position.z);
          const dist = origin.distanceTo(_tmpDroneVec);
          if (dist < minDist && dist < maxLockDist) {
            minDist = dist;
            nearestDrone = d;
          }
        }
      }
      if (nearestDrone && nearestDrone.id !== prevLockedTargetIdRef.current) {
        soundEngine.playTargetLock();
      }
      prevLockedTargetIdRef.current = nearestDrone ? nearestDrone.id : null;
      activeTargetRef.current = nearestDrone;
      latestCoordsRef.current = {
        lat: state.latitude,
        lon: state.longitude,
        headingDeg: state.headingDeg,
      };

      // 10. GeoFS Hand-Rotatable Camera Placement OR Black-Box Replay Camera Playback
      const mode: CameraViewMode = isReplaying
        ? replayCameraSourceRef.current === 'recorded'
          ? _replaySample.camMode
          : 'orbit'
        : cameraModeRef.current;
      const { yawOffset, pitchOffset, distance } = camOrbitRef.current;
      let cockpitVibAmp = 0;

      if (isReplaying && replayCameraSourceRef.current === 'recorded') {
        camera.position.set(_replaySample.camPosX, _replaySample.camPosY, _replaySample.camPosZ);
        camera.quaternion.set(
          _replaySample.camQuatX,
          _replaySample.camQuatY,
          _replaySample.camQuatZ,
          _replaySample.camQuatW
        );
        camera.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
        if (Math.abs(_replaySample.camFov - camera.fov) > 0.05) {
          camera.fov = _replaySample.camFov;
          camera.updateProjectionMatrix();
        }
      } else {
        if (mode !== prevCamModeForTransition) {
          if (!snapCameraRef.current) {
            triggerCameraTransition(
              camTransitionState,
              prevCamModeForTransition,
              mode,
              camera.position,
              camera.quaternion
            );
          }
          prevCamModeForTransition = mode;
        }
        const camBounds = aircraftCamBoundsRef.current;
        const worldAltM = origin.length() - EARTH_RADIUS;
        _sbCamOffset.set(0, 0, 0);
        softbodyRef.current?.getCameraTrackOffset(_sbCamOffset);
        if (mode === 'chase') {
          const shouldSnap = snapCameraRef.current;
          if (shouldSnap) {
            snapCameraRef.current = false;
          }
          updateChaseCameraRig(chaseCamState, {
            dt,
            isOnGround: state.isOnGround,
            snap: shouldSnap,
            distance,
            minDistanceM: camBounds.minDistanceM,
            yawOffset,
            pitchOffset,
            throttle: state.throttle,
            mach: state.mach,
            gForce: state.gForce,
            speedKmh: state.speedKmh,
            isOnPavedRunway: isReplaying ? true : physics.isOnPavedRunway,
            altitudeMeters: state.altitudeMeters,
            worldAltitudeMeters: worldAltM,
            slopeCos,
            effectiveDrop,
            vForward: _vForward,
            vRight: _vRight,
            vUp: _vUp,
            earthUp: _earthUp,
            groundNormal: _groundNormal,
          });
          camera.position.copy(chaseCamState.camPos).add(_sbCamOffset);
          camera.up.copy(chaseCamState.camUp);
          camera.lookAt(
            chaseCamState.camTarget.x + _sbCamOffset.x,
            chaseCamState.camTarget.y + _sbCamOffset.y,
            chaseCamState.camTarget.z + _sbCamOffset.z
          );
        } else if (mode === 'orbit') {
          chaseCamState.initialized = false;
          // Horizon-level unrestricted 360° spherical orbit (continuous pitch & yaw without pole flip)
          computeFreeOrbitCameraFrame(
            {
              distance,
              minDistanceM: camBounds.minDistanceM,
              yawOffset,
              pitchOffset,
              isOnGround: state.isOnGround,
              altitudeMeters: state.altitudeMeters,
              worldAltitudeMeters: worldAltM,
              slopeCos,
              effectiveDrop,
              vForward: _vForward,
              earthUp: _earthUp,
              groundNormal: _groundNormal,
            },
            _camPos,
            _orbitCamUp
          );
          camera.position.copy(_camPos).add(_sbCamOffset);
          camera.up.copy(_orbitCamUp);
          camera.lookAt(_sbCamOffset.x, _sbCamOffset.y, _sbCamOffset.z);
        } else if (mode === 'cockpit') {
          chaseCamState.initialized = false;
          // Pilot eye inside bubble canopy or widebody flight deck with DCS/MSFS-inspired neck inertia & look-into-turn physics
          const jetId = currentAircraftIdRef.current;
          const eyeOffset = liveProfile.cockpitEyeOffset;
          const cockpitRightOffset = eyeOffset ? eyeOffset.x : 0;
          const cockpitFwdOffset = eyeOffset
            ? -eyeOffset.z
            : jetId === 'f22'
            ? 4.58
            : jetId === 'su57'
            ? 4.62
            : jetId === 'a10'
            ? 4.25
            : jetId === 'darkstar'
            ? 3.88
            : jetId === 'f14'
            ? 5.15
            : 2.55;
          const cockpitUpOffset = eyeOffset
            ? eyeOffset.y
            : jetId === 'f22'
            ? 0.99
            : jetId === 'su57'
            ? 0.82
            : jetId === 'a10'
            ? 1.28
            : jetId === 'darkstar'
            ? 0.81
            : jetId === 'f14'
            ? 0.94
            : 0.97;
          const headOut = computePilotHeadDynamics(pilotHeadStateRef.current, {
            dt,
            isOnGround: state.isOnGround,
            gForce: state.gForce,
            throttle: state.throttle,
            mach: state.mach,
            rollInput: ctrlRoll,
            pitchInput: ctrlPitch,
            yawInput: ctrlYaw,
            rollDeg: state.rollDeg,
            driftDeg: state.driftDeg ?? 0,
            airbrake: ctrlAirbrake,
            turbulenceIntensity: state.turbulenceIntensity ?? 0,
            speedKmh: state.speedKmh,
            isOnPavedRunway: isReplaying ? true : physics.isOnPavedRunway,
            touchdownJolt: touchdownCameraJolt,
            aoaDeg: state.aoaDeg,
            isStalled: state.isStalled,
            sonicBoomImpulse: sonicBoomCameraJolt,
            cannonRecoilTimer: cannonShakeTimer,
            freeLookYawOffset: yawOffset,
            freeLookPitchOffset: pitchOffset,
            hasRocketEngine: Boolean(liveProfile.hasRocketEngine),
            thermalGlowIntensity: state.thermalGlowIntensity ?? 0,
            thermalLoadRatio: state.thermalLoadRatio ?? 0,
          });
          cockpitVibAmp = headOut.vibrationAmpM;

          _camPos
            .copy(_vUp)
            .multiplyScalar(cockpitUpOffset - headOut.verticalSagM)
            .addScaledVector(_vForward, cockpitFwdOffset - headOut.fwdSurgeM)
            .addScaledVector(_vRight, cockpitRightOffset + headOut.lateralLeanM);
          camera.position.copy(_camPos);

          _tmpHeadYaw.setFromAxisAngle(_axisY, -yawOffset + headOut.lookTurnYawRad);
          _tmpHeadPitch.setFromAxisAngle(_axisX, pitchOffset - 0.115 + headOut.lookTurnPitchRad);
          _tmpTiltQuat.setFromAxisAngle(_axisZ, headOut.bankTiltRad);
          camera.quaternion
            .copy(_activeJetQuat)
            .multiply(_tmpHeadYaw)
            .multiply(_tmpHeadPitch)
            .multiply(_tmpTiltQuat);
        } else {
          chaseCamState.initialized = false;
          // Fly-by tower/trackside camera: tracks pass by default and supports free 360° look pan/tilt on drag
          if (
            !flybyStationWorldRef.current ||
            flybyStationWorldRef.current.distanceTo(origin) > 850
          ) {
            flybyStationWorldRef.current = origin
              .clone()
              .addScaledVector(_vForward, 280)
              .addScaledVector(_vRight, 42)
              .addScaledVector(_earthUp, 14);
          }
          _flybyRelPos.copy(flybyStationWorldRef.current).sub(origin);
          applyFlybyLookOffsets(
            camera,
            _flybyRelPos,
            flybyLookRef.current.yawOffset,
            flybyLookRef.current.pitchOffset,
            _earthUp
          );
        }

        blendCameraPoseTransition(camTransitionState, camera, dt);

        // Dynamic FOV & near-plane scaling (tighter near plane when zoomed close prevents skin clipping)
        const targetNear =
          mode === 'cockpit'
            ? 0.08
            : computeExteriorNearPlane(distance, camBounds.minDistanceM);
        const targetFov = computeSmoothChaseTargetFov(mode, state.throttle, state.mach, state.gForce);
        const nextFov = THREE.MathUtils.damp(camera.fov, targetFov, 3.2, dt);
        if (Math.abs(nextFov - camera.fov) > 0.05 || Math.abs(camera.near - targetNear) > 0.01) {
          camera.near = targetNear;
          camera.fov = nextFov;
          camera.updateProjectionMatrix();
        }

        // Subtle transonic aerodynamic buffet, high-G airframe vibration, turbulence, ground roll, afterburner rumble (>85%), GAU-8 recoil & touchdown jolt
        const buffetWindow = Math.max(0, 1 - Math.abs(state.mach - 0.995) / 0.045);
        const highGShudder = !state.isOnGround ? Math.max(0, (state.gForce - 4.8) / 4.2) * 0.06 : 0;
        const abCameraRumble = state.throttle > 0.85 ? ((state.throttle - 0.85) / 0.15) * 0.042 : 0;
        const turbShake = !state.isOnGround ? (state.turbulenceIntensity ?? 0) * 0.055 : 0;
        const groundRollVib = mode === 'chase' ? chaseCamState.groundRollVibAmp : 0;
        if (touchdownCameraJolt > 0) {
          touchdownCameraJolt = Math.max(0, touchdownCameraJolt - dt * 1.6);
        }
        if (sonicBoomCameraJolt > 0) {
          sonicBoomCameraJolt = Math.max(0, sonicBoomCameraJolt - dt * 1.45);
        }
        if (cannonShakeTimer > 0) {
          cannonShakeTimer = Math.max(0, cannonShakeTimer - dt);
        }
        if (softbodyShakeRef.current > 0) {
          softbodyShakeRef.current = Math.max(0, softbodyShakeRef.current - dt * 1.9);
        }
        const softbodyJolt = softbodyShakeRef.current;
        const gauRecoilShake = cannonShakeTimer > 0 ? 0.052 * (cannonShakeTimer / 0.08) : 0;
        if (mode === 'cockpit') {
          if (!isReplaying && cockpitVibAmp > 0.0005) {
            camera.position.addScaledVector(_vUp, Math.sin(now * 0.09) * cockpitVibAmp);
            camera.position.addScaledVector(_vRight, Math.cos(now * 0.11) * cockpitVibAmp * 0.7);
          }
        } else if (
          !isReplaying &&
          mode !== 'flyby' &&
          ((buffetWindow > 0.05 && !state.isOnGround) ||
            highGShudder > 0.005 ||
            abCameraRumble > 0.005 ||
            turbShake > 0.003 ||
            groundRollVib > 0.002 ||
            touchdownCameraJolt > 0.005 ||
            softbodyJolt > 0.005 ||
            gauRecoilShake > 0.002)
        ) {
          const amp =
            buffetWindow * 0.085 +
            highGShudder +
            abCameraRumble +
            turbShake +
            groundRollVib +
            touchdownCameraJolt +
            softbodyJolt +
            gauRecoilShake;
          camera.position.addScaledVector(_vUp, Math.sin(now * 0.09) * amp);
          camera.position.addScaledVector(_vRight, Math.cos(now * 0.11) * amp * 0.7);
        }

        // Final safety anti-clipping clamp (after transition & shake) against fuselage, local terrain elevation, and sea level
        let camLocalGroundAltM: number | undefined;
        if (mode === 'chase' || mode === 'orbit') {
          const camDist = camera.position.length();
          if (camDist > 1e-4 && camDist < camBounds.minDistanceM) {
            camera.position.multiplyScalar(camBounds.minDistanceM / camDist);
          }
          if (worldAltM < 1500) {
            _camWorldPos.copy(origin).add(camera.position);
            if (isProceduralWorld && proceduralWorld.isEnabled()) {
              const pElev = proceduralWorld.getHeightAtWorldPos(_camWorldPos);
              if (Number.isFinite(pElev)) {
                camLocalGroundAltM = pElev;
              }
            } else {
              const cLen = _camWorldPos.length() || 1;
              const cLat = Math.asin(Math.max(-1, Math.min(1, _camWorldPos.y / cLen))) * THREE.MathUtils.RAD2DEG;
              const cLng = Math.atan2(-_camWorldPos.z, _camWorldPos.x) * THREE.MathUtils.RAD2DEG;
              const camSurf = elevTracker.sampleAt(cLat, cLng);
              if (camSurf && Number.isFinite(camSurf.elevationMeters)) {
                camLocalGroundAltM = camSurf.elevationMeters;
              }
            }
          }
          clampCameraAboveSurface(camera.position, {
            isOnGround: state.isOnGround,
            altitudeMeters: state.altitudeMeters,
            worldAltitudeMeters: worldAltM,
            slopeCos,
            effectiveDrop,
            earthUp: _earthUp,
            groundNormal: _groundNormal,
            cameraGroundAltM: camLocalGroundAltM,
            clearanceM: mode === 'chase' ? 1.4 : 1.15,
          });
        }
        (window as unknown as { __cameraDiag?: Record<string, unknown> }).__cameraDiag = {
          mode,
          aircraftId: currentAircraftIdRef.current,
          distance: Number(camOrbitRef.current.distance.toFixed(2)),
          actualCamDist: Number(camera.position.length().toFixed(2)),
          defaultDistanceM: camBounds.defaultDistanceM,
          minDistanceM: camBounds.minDistanceM,
          maxDistanceM: camBounds.maxDistanceM,
          fov: Number(camera.fov.toFixed(2)),
          near: Number(camera.near.toFixed(3)),
          camAboveSeaM: Number((worldAltM + camera.position.dot(_earthUp)).toFixed(2)),
          camAboveGroundM: Number(
            (state.altitudeMeters * slopeCos + effectiveDrop + camera.position.dot(_groundNormal)).toFixed(2)
          ),
          ...(camLocalGroundAltM !== undefined
            ? { camLocalGroundAltM: Number(camLocalGroundAltM.toFixed(2)) }
            : {}),
        };
      }

      // Collimated HUD Combiner Glass Screen-Space Projection & Infinity Parallax
      if (mode === 'cockpit' && jetBundleRef.current) {
        camera.updateMatrixWorld();
        jetBundleRef.current.group.updateMatrixWorld(true);
        const hudGlass = jetBundleRef.current.group.getObjectByName(
          'cockpit_hud_combiner_glass'
        ) as THREE.Mesh | undefined;
        if (hudGlass && hudGlass.geometry) {
          const params = (hudGlass.geometry as THREE.PlaneGeometry).parameters;
          const hw = (params?.width ?? 0.34) * 0.5;
          const hh = (params?.height ?? 0.23) * 0.5;
          const cornerOffsets: [number, number][] = [
            [-hw, hh],
            [hw, hh],
            [hw, -hh],
            [-hw, -hh],
          ];
          for (let i = 0; i < 4; i++) {
            _tmpCombinerWorld
              .set(cornerOffsets[i][0], cornerOffsets[i][1], 0)
              .applyMatrix4(hudGlass.matrixWorld)
              .project(camera);
            _combinerNdcCorners[i].x = _tmpCombinerWorld.x;
            _combinerNdcCorners[i].y = _tmpCombinerWorld.y;
            _combinerNdcCorners[i].z = _tmpCombinerWorld.z;
          }
          _tmpBoresightWorld.copy(_vForward).multiplyScalar(10000).project(camera);
          _tmpBoresightNdc.x = _tmpBoresightWorld.x;
          _tmpBoresightNdc.y = _tmpBoresightWorld.y;
          _tmpBoresightNdc.z = _tmpBoresightWorld.z;

          latestCockpitOptics = computeCollimatedHudProjection({
            cornersNdc: _combinerNdcCorners,
            boresightNdc: _tmpBoresightNdc,
            viewportWidth: window.innerWidth,
            viewportHeight: window.innerHeight,
            daylightFactor: atmo.daylightFactor,
            sunFacingScore,
          });
        } else {
          latestCockpitOptics = null;
        }
      } else {
        latestCockpitOptics = null;
      }

      // 10a. Record live 60-second rolling telemetry & camera pose into Zero-GC ring buffer
      if (!isReplaying) {
        _fdrScratch.posX = _activeOrigin.x;
        _fdrScratch.posY = _activeOrigin.y;
        _fdrScratch.posZ = _activeOrigin.z;
        _fdrScratch.velX = _activeVel.x;
        _fdrScratch.velY = _activeVel.y;
        _fdrScratch.velZ = _activeVel.z;
        _fdrScratch.quatX = _activeJetQuat.x;
        _fdrScratch.quatY = _activeJetQuat.y;
        _fdrScratch.quatZ = _activeJetQuat.z;
        _fdrScratch.quatW = _activeJetQuat.w;
        _fdrScratch.pitchInput = ctrlPitch;
        _fdrScratch.rollInput = ctrlRoll;
        _fdrScratch.yawInput = ctrlYaw;
        _fdrScratch.throttle = state.throttle;
        _fdrScratch.flapsLevel = state.flapsLevel;
        _fdrScratch.gearDeployProgress = state.gearDeployProgress;
        _fdrScratch.gearCompression = state.gearCompression ?? 0;
        _fdrScratch.noseWheelSteerRad = state.noseWheelSteerRad ?? 0;
        _fdrScratch.airbrake = ctrlAirbrake;
        _fdrScratch.speedKmh = state.speedKmh;
        _fdrScratch.speedKnots = state.speedKnots;
        _fdrScratch.iasKnots = state.iasKnots;
        _fdrScratch.tasKnots = state.tasKnots ?? state.speedKnots;
        _fdrScratch.mach = state.mach;
        _fdrScratch.altitudeMeters = state.altitudeMeters;
        _fdrScratch.altitudeFeet = state.altitudeFeet;
        _fdrScratch.vsiFpm = state.vsiFpm;
        _fdrScratch.aoaDeg = state.aoaDeg;
        _fdrScratch.pitchDeg = state.pitchDeg;
        _fdrScratch.rollDeg = state.rollDeg;
        _fdrScratch.headingDeg = state.headingDeg;
        _fdrScratch.gForce = state.gForce;
        _fdrScratch.latitude = state.latitude;
        _fdrScratch.longitude = state.longitude;
        _fdrScratch.gearDown = state.gearDown;
        _fdrScratch.wheelBrakes = state.wheelBrakes;
        _fdrScratch.isOnGround = state.isOnGround;
        _fdrScratch.windSpeedKnots = state.windSpeedKnots ?? 0;
        _fdrScratch.windDirectionDeg = state.windDirectionDeg ?? 0;
        _fdrScratch.driftDeg = state.driftDeg ?? 0;
        _fdrScratch.fpaDeg = state.fpaDeg ?? state.pitchDeg;
        _fdrScratch.airDensityRatio = state.airDensityRatio ?? 1;
        _fdrScratch.thermalGlowIntensity = state.thermalGlowIntensity ?? 0;
        _fdrScratch.plasmaHeatIntensity = state.plasmaHeatIntensity ?? 0;
        _fdrScratch.oatCelsius = state.oatCelsius ?? 15;
        _fdrScratch.stagnationTempCelsius = state.stagnationTempCelsius ?? 15;
        _fdrScratch.skinTempCelsius = state.skinTempCelsius ?? 15;
        _fdrScratch.thermalLoadRatio = state.thermalLoadRatio ?? 0;
        _fdrScratch.brakeTempRatio = state.brakeTempRatio ?? 0;
        _fdrScratch.rcsActive = Boolean(state.rcsActive);
        _fdrScratch.rcsPitch = state.rcsCommand?.pitch ?? 0;
        _fdrScratch.rcsRoll = state.rcsCommand?.roll ?? 0;
        _fdrScratch.rcsYaw = state.rcsCommand?.yaw ?? 0;
        _fdrScratch.camMode = mode;
        _fdrScratch.camPosX = camera.position.x;
        _fdrScratch.camPosY = camera.position.y;
        _fdrScratch.camPosZ = camera.position.z;
        _fdrScratch.camQuatX = camera.quaternion.x;
        _fdrScratch.camQuatY = camera.quaternion.y;
        _fdrScratch.camQuatZ = camera.quaternion.z;
        _fdrScratch.camQuatW = camera.quaternion.w;
        _fdrScratch.camFov = camera.fov;
        fdrRecorderRef.current.record(simClockSecRef.current, _fdrScratch);
      }

      // 10b. Sync Three.js camera pose -> Google Maps 3D (<Map3D>) at full double precision
      if (isMap3d) {
        _camWorldPos.copy(origin).add(camera.position);
        const camLen = _camWorldPos.length() || 1;
        _camUp.copy(_camWorldPos).divideScalar(camLen);

        const camLat = Math.asin(Math.max(-1, Math.min(1, _camUp.y))) * THREE.MathUtils.RAD2DEG;
        const camLng = Math.atan2(-_camUp.z, _camUp.x) * THREE.MathUtils.RAD2DEG;
        const camAltAgl = camLen - EARTH_RADIUS;

        // Match elevation of the closest airport within 75km (prefers live Google ElevationService ground height)
        let localElev = navAirportRef.current?.elevationMeters ?? 25;
        let closestAptDistSq = 75000 * 75000;
        let foundNearApt = false;
        let closestAptIcao: string | null = null;
        for (const aptBundle of airportBundlesRef.current) {
          const dSq = aptBundle.worldCenter.distanceToSquared(_camWorldPos);
          if (dSq < closestAptDistSq) {
            closestAptDistSq = dSq;
            localElev = elevTracker.getAirportGroundMsl(aptBundle.airport.icao) ?? aptBundle.airport.elevationMeters;
            closestAptIcao = aptBundle.airport.icao;
            foundNearApt = true;
          }
        }
        if (!foundNearApt) localElev = elevTracker.getBaseReferenceMsl();
        const elevWeight = Math.max(0, Math.min(1, 1 - (camAltAgl - 800) / 4200));
        const liveSurf = elevTracker.sampleAt(camLat, camLng);
        const minMap3dClearance = state.altitudeMeters < 18 ? 0.30 : 2.0;
        const baseMsl = liveSurf
          ? elevTracker.getBaseReferenceMsl()
          : (closestAptIcao ? (elevTracker.getAirportGroundMsl(closestAptIcao) ?? localElev) : localElev);
        const trueSurfaceMsl = liveSurf ? baseMsl + liveSurf.elevationMeters : baseMsl;
        const camAltMsl = Math.max(trueSurfaceMsl + minMap3dClearance, camAltAgl + baseMsl * elevWeight);

        // Orthonormal East-North-Up tangent basis at camera location
        _camNorth.set(0, 1, 0).addScaledVector(_camUp, -_camUp.y);
        if (_camNorth.lengthSq() < 1e-6) _camNorth.set(0, 0, -1);
        else _camNorth.normalize();
        _camEast.crossVectors(_camNorth, _camUp).normalize();

        camera.getWorldDirection(_camFwd);
        _camRight.set(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
        _camLocalUp.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();

        const dotUp = Math.max(-1, Math.min(1, _camFwd.dot(_camUp)));
        const tiltDeg = Math.acos(-dotUp) * THREE.MathUtils.RAD2DEG;

        _camHoriz.copy(_camFwd).addScaledVector(_camUp, -dotUp);
        if (_camHoriz.lengthSq() < 1e-5) {
          _camHoriz.copy(_camLocalUp).multiplyScalar(dotUp < 0 ? 1 : -1);
          _camHoriz.addScaledVector(_camUp, -_camHoriz.dot(_camUp));
        }
        if (_camHoriz.lengthSq() < 1e-6) {
          _camHoriz.copy(_camNorth);
        } else {
          _camHoriz.normalize();
        }
        const headingDeg =
          ((Math.atan2(_camHoriz.dot(_camEast), _camHoriz.dot(_camNorth)) * THREE.MathUtils.RAD2DEG) + 360) % 360;

        let rollDeg = 0;
        _camRZero.crossVectors(_camFwd, _camUp);
        if (_camRZero.lengthSq() > 1e-6) {
          _camRZero.normalize();
          _camUZero.crossVectors(_camRZero, _camFwd).normalize();
          rollDeg =
            Math.atan2(-_camRight.dot(_camUZero), _camRight.dot(_camRZero)) * THREE.MathUtils.RAD2DEG;
        }

        map3dPoseRef.current.lat = camLat;
        map3dPoseRef.current.lng = camLng;
        map3dPoseRef.current.altitude = camAltMsl;
        map3dPoseRef.current.heading = headingDeg;
        map3dPoseRef.current.tilt = tiltDeg;
        map3dPoseRef.current.roll = rollDeg;
        map3dPoseRef.current.fov = camera.fov;
        const mapBgModulo = Math.max(1, activeQualityPreset.mapBgUpdateIntervalFrames);
        if (mapBgModulo === 1 || contrailCounter % mapBgModulo === 0) {
          map3dSyncTickRef.current?.();
        }
      }

      // 11. Throttled React HUD Sync (~20Hz desktop / ~10Hz mobile)
      hudUpdateCounter++;
      const hudSyncModulo = isMobileViewport ? 6 : 3;
      if (hudUpdateCounter % hudSyncModulo === 0) {
        hudSyncTick++;
        if (isReplaying) {
          setFlightState({ ...state });
          setReplayCursorOffsetSec(
            Math.max(0, replayCursorSecRef.current - replayStartSecRef.current)
          );
          const activeAzRad = mode === 'flyby' ? flybyLookRef.current.yawOffset : yawOffset;
          const activeElRad = mode === 'flyby' ? flybyLookRef.current.pitchOffset : pitchOffset;
          const nextAz = wrapSignedCameraDeg(activeAzRad);
          const nextEl = wrapSignedCameraDeg(activeElRad);
          if (nextAz !== lastOrbitAz || nextEl !== lastOrbitEl) {
            lastOrbitAz = nextAz;
            lastOrbitEl = nextEl;
            setCameraOrbitDeg({ azimuth: nextAz, elevation: nextEl });
          }
        } else {
          if (autopilotRef.current.enabled && autopilotRef.current.speedHold) {
            inputsRef.current.throttle = state.throttle;
          }
          if (Math.abs(inputsRef.current.throttle - lastCommandedThrottleRef.current) > 0.002) {
            lastCommandedThrottleRef.current = inputsRef.current.throttle;
            setThrottleDisplay(inputsRef.current.throttle);
          }
          if (latestAutonomousTelemetryRef.current && aiFlightPlanRef.current) {
            const tel = latestAutonomousTelemetryRef.current;
            setRouteTelemetry({
              remainingDistanceMeters: tel.remainingDistanceMeters,
              etaSeconds: tel.etaSeconds,
              statusLabel: tel.statusLabel,
              profileLabel: tel.profileLabel,
            });
            setAutopilotState({ ...autopilotRef.current });
            setActiveFlightPlan((prev) =>
              prev &&
              prev.id === aiFlightPlanRef.current?.id &&
              prev.phase === tel.phase &&
              prev.activeWaypointIndex === aiFlightPlanRef.current?.activeWaypointIndex
                ? prev
                : aiFlightPlanRef.current
                ? { ...aiFlightPlanRef.current }
                : null
            );
          }
          if (
            hudSyncTick % 5 === 0 &&
            isNearHongKongRegion(curLatDeg, curLonDeg) &&
            !open3dHkLoadedRef.current
          ) {
            void syncOpen3dHkBuildings(curLatDeg, curLonDeg);
          }
          if (hudSyncTick === 1 || hudSyncTick % 4 === 0) {
            const liveMapCfg = resolveEffectiveMapConfig(
              curLatDeg,
              curLonDeg,
              mapSourcePrefsRef.current
            );
            const terrainMapStatus = geoTerrainRef.current?.getMapTileStatus();
            const mapDiag = geoTerrainRef.current?.getMapPerformanceDiagnostics();
            if (mapDiag) {
              if (typeof window !== 'undefined') {
                (window as unknown as { __flightMapDiagnostics?: MapPerformanceDiagnostics }).__flightMapDiagnostics =
                  mapDiag;
              }
              if (hudSyncTick === 1 || hudSyncTick % 8 === 0) {
                setMapDiagnostics(mapDiag);
              }
            }
            if (
              terrainMapStatus &&
              (terrainMapStatus.activeMapSource !== liveMapCfg.activeMapSource ||
                terrainMapStatus.activeBuildingSource !== liveMapCfg.activeBuildingSource)
            ) {
              geoTerrainRef.current?.setMapSourceConfig(
                liveMapCfg.activeMapSource,
                liveMapCfg.mapFallbackChain,
                liveMapCfg.activeBuildingSource
              );
            }
            if (lastResolvedRegionIdRef.current !== liveMapCfg.region.id) {
              lastResolvedRegionIdRef.current = liveMapCfg.region.id;
              setEffectiveMapConfig(liveMapCfg);
              if (mapSourcePrefsRef.current.mode === 'auto') {
                setMapFallbackNotice(null);
                showHudNotice(
                  `🌏 分區切換：${liveMapCfg.region.shortName} · ${liveMapCfg.activeMapMeta.shortLabel}`,
                  'sky',
                  2600
                );
              }
            } else if (
              effectiveMapConfigRef.current.activeMapSource !== liveMapCfg.activeMapSource ||
              effectiveMapConfigRef.current.activeBuildingSource !== liveMapCfg.activeBuildingSource ||
              effectiveMapConfigRef.current.mode !== liveMapCfg.mode
            ) {
              setEffectiveMapConfig(liveMapCfg);
            }

            const streamStep = sceneryStreamerRef.current.step({
              lat: curLatDeg,
              lon: curLonDeg,
              headingDeg: state.headingDeg,
              speedMs: state.speedKmh / 3.6,
              altitudeMeters: state.altitudeMeters,
              buildingSourceMode: liveMapCfg.activeBuildingSource,
            });
            if (streamStep.optimization) {
              geoTerrainRef.current?.setAiMapOptimization(streamStep.optimization);
              setAiMapSummary(
                `${streamStep.optimization.summary} (+${streamStep.status.streamedBuildings} 棟串流建築)`
              );
            }
            if (streamStep.upsertedSector) {
              geoTerrainRef.current?.upsertDynamicBuildingSector(
                streamStep.upsertedSector.sectorKey,
                streamStep.upsertedSector.buildings
              );
            }
            if (streamStep.evictedSectorKeys.length > 0) {
              geoTerrainRef.current?.evictDynamicBuildingSectors(streamStep.evictedSectorKeys);
            }
            if (streamStep.needsOpen3dHkSync && !open3dHkLoadedRef.current) {
              void syncOpen3dHkBuildings(curLatDeg, curLonDeg);
            }
            if (streamStep.needsLiveOsmSync) {
              void syncOpenBuildingsSector(
                curLatDeg,
                curLonDeg,
                streamStep.targetSectorKey,
                liveMapCfg.activeBuildingSource
              );
            }
            if (
              streamStep.triggered ||
              streamStep.upsertedSector ||
              streamStep.evictedSectorKeys.length > 0 ||
              hudSyncTick % 12 === 0
            ) {
              setSceneryStatus(streamStep.status);
              setDynamicBuildingCount(
                liveMapCfg.activeBuildingSource === 'off'
                  ? 0
                  : dynamicBuildingsRef.current.length + streamStep.status.streamedBuildings
              );
              if (
                isMinimapOpenRef.current &&
                (streamStep.upsertedSector || streamStep.evictedSectorKeys.length > 0)
              ) {
                setMinimapBuildings(
                  liveMapCfg.activeBuildingSource === 'off'
                    ? []
                    : [
                        ...dynamicBuildingsRef.current,
                        ...sceneryStreamerRef.current.getAllStreamedBuildings(),
                      ]
                );
              }
            }
          }
          if (hudSyncTick % 2 === 0) {
            setAchievementProgress(latestAchievementSnapshotRef.current);
            setActiveMetar((prev) => (prev === latestMetarRef.current ? prev : latestMetarRef.current));
            setFdrBufferSec(fdrRecorderRef.current.getDurationSec());
            const fdrPeaks = fdrRecorderRef.current.getSessionPeaks();
            (window as unknown as { __fdrDiag?: Record<string, unknown> }).__fdrDiag = {
              frameCount: fdrRecorderRef.current.getFrameCount(),
              capacity: fdrRecorderRef.current.capacity,
              durationSec: Number(fdrRecorderRef.current.getDurationSec().toFixed(2)),
              estimatedBytes: fdrRecorderRef.current.getEstimatedMemoryBytes(),
              peakMach: Number(fdrPeaks.peakMach.toFixed(2)),
              peakSpeedKnots: Math.round(fdrPeaks.peakSpeedKnots),
              peakG: Number(fdrPeaks.peakG.toFixed(2)),
              lastTouchdownVsiFpm: fdrPeaks.lastTouchdownVsiFpm,
              isReplayActive: replayActiveRef.current,
              telemetrySeriesLength: replayActiveRef.current ? undefined : 0,
            };
          }
          setFlightState(state);
          setActiveTarget(nearestDrone);
          setTargetDistance(nearestDrone ? minDist : null);
          if (nearestDrone) {
            _projTargetVec
              .set(
                nearestDrone.position.x - origin.x,
                nearestDrone.position.y - origin.y,
                nearestDrone.position.z - origin.z
              )
              .project(camera);
            const inFront = _projTargetVec.z >= -1 && _projTargetVec.z <= 1;
            const rawXPct = (_projTargetVec.x * 0.5 + 0.5) * 100;
            const rawYPct = (-_projTargetVec.y * 0.5 + 0.5) * 100;
            const xPct = inFront ? rawXPct : 100 - rawXPct;
            const yPct = inFront ? rawYPct : 88;
            const onScreen = inFront && rawXPct >= 6 && rawXPct <= 94 && rawYPct >= 10 && rawYPct <= 88;
            setTargetScreenPos({ xPct, yPct, onScreen });
          } else {
            setTargetScreenPos(null);
          }
          const activeAzRad = mode === 'flyby' ? flybyLookRef.current.yawOffset : yawOffset;
          const activeElRad = mode === 'flyby' ? flybyLookRef.current.pitchOffset : pitchOffset;
          const nextAz = wrapSignedCameraDeg(activeAzRad);
          const nextEl = wrapSignedCameraDeg(activeElRad);
          if (nextAz !== lastOrbitAz || nextEl !== lastOrbitEl) {
            lastOrbitAz = nextAz;
            lastOrbitEl = nextEl;
            setCameraOrbitDeg({ azimuth: nextAz, elevation: nextEl });
          }
          pendingFlightCredits += state.speedKnots * (isMobileViewport ? 0.002 : 0.001);
          if (hudSyncTick % 12 === 0 && pendingFlightCredits >= 1) {
            const wholeCredits = Math.floor(pendingFlightCredits);
            pendingFlightCredits -= wholeCredits;
            setCredits((c) => c + wholeCredits);
          }
          latestCoordsRef.current = {
            lat: state.latitude,
            lon: state.longitude,
            headingDeg: state.headingDeg,
          };
          const currentDestTarget = activeDestinationRef.current;
          if (currentDestTarget) {
            const nextGuidance = computeDestinationGuidance(
              state.latitude,
              state.longitude,
              state.headingDeg,
              currentDestTarget
            );
            if (typeof window !== 'undefined') {
              (
                window as unknown as {
                  __flightDestGuidance?: DestinationGuidanceTelemetry | null;
                }
              ).__flightDestGuidance = nextGuidance;
            }
            if (nextGuidance?.arrived) {
              activeDestinationRef.current = null;
              setDestinationGuidance(null);
              showHudNotice(`🎯 已抵達目的地：${nextGuidance.target.name}`, 'emerald', 3800);
            } else {
              setDestinationGuidance(nextGuidance);
            }
          }
          const approachTargetApt =
            findAirportByIcao(currentDestTarget?.icao) ?? navAirportRef.current;
          if (approachTargetApt) {
            setApproachGuidance(
              computeApproachGuidance({
                aircraftLat: state.latitude,
                aircraftLon: state.longitude,
                aircraftAltMeters: state.altitudeMeters,
                aircraftHeadingDeg: state.headingDeg,
                groundSpeedMs: state.speedKmh / 3.6,
                airport: approachTargetApt,
              })
            );
          } else {
            setApproachGuidance(null);
          }
          const airspaceBudget = getAirspaceQualityBudget(effectiveQualityLevelRef.current);
          if (now - lastAirspaceUpdateMsRef.current >= airspaceBudget.updateIntervalMs) {
            lastAirspaceUpdateMsRef.current = now;
            setAirspaceContacts(
              computeAirspaceTraffic({
                aircraftLat: state.latitude,
                aircraftLon: state.longitude,
                aircraftAltMeters: state.altitudeMeters,
                timeSec: simClockSecRef.current,
                qualityLevel: effectiveQualityLevelRef.current,
              })
            );
          }
        }
      }
      if (mode === 'cockpit') {
        const bundleChanged = jetBundleRef.current !== lastOpticsBundle;
        const opticsShifted =
          !lastSentOptics ||
          !latestCockpitOptics ||
          lastSentOptics.visible !== latestCockpitOptics.visible ||
          Math.abs(lastSentOptics.clipTopPct - latestCockpitOptics.clipTopPct) > 0.05 ||
          Math.abs(lastSentOptics.clipLeftPct - latestCockpitOptics.clipLeftPct) > 0.05 ||
          Math.abs(lastSentOptics.clipBottomPct - latestCockpitOptics.clipBottomPct) > 0.05 ||
          Math.abs(lastSentOptics.boresightYPct - latestCockpitOptics.boresightYPct) > 0.05 ||
          Math.abs(lastSentOptics.boresightXPct - latestCockpitOptics.boresightXPct) > 0.05;
        if (!prevWasCockpit || bundleChanged || opticsShifted || hudUpdateCounter % 4 === 0) {
          lastOpticsBundle = jetBundleRef.current;
          lastSentOptics = latestCockpitOptics;
          setCockpitOptics(latestCockpitOptics);
        }
        prevWasCockpit = true;
      } else if (prevWasCockpit) {
        prevWasCockpit = false;
        lastOpticsBundle = null;
        lastSentOptics = null;
        setCockpitOptics(null);
      }

      skyDome.mesh.position.copy(camera.position);
      qualityController.sampleFrame(dt);
      geoTerrain.recordSatelliteAbFrameDt(dt);
      renderer.render(scene, camera);
      if (!firstFrameBootReported) {
        firstFrameBootReported = true;
        const bootReadyWaitStartMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
        reportBootMilestone(96, '載入真實衛星圖磚中...');
        cancelSmoothBootFinish = scheduleSmoothBootFinish(
          () => {
            if (disposed) return;
            const checkSatelliteAndReveal = () => {
              if (disposed) return;
              const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
              const satReady =
                worldMapModeRef.current === 'procedural' || geoTerrain.hasInitialSatelliteTiles(1);
              // Bound wait to 6s so offline/blocked networks still recover cleanly instead of hanging at 98%
              if (satReady || nowMs - bootReadyWaitStartMs >= 6000) {
                setIsBootComplete(true);
                finishBootSplash();
                return;
              }
              bootSatTimerId = window.setTimeout(checkSatelliteAndReveal, 160);
            };
            checkSatelliteAndReveal();
          },
          { isSoftwareGl }
        );
      }
      afterDraw(tick);
      } catch (tickErr) {
        if (!firstFrameBootReported) {
          disposed = true;
          const msg = tickErr instanceof Error ? tickErr.message : String(tickErr || 'WebGL 首幀繪製失敗');
          reportBootError(msg);
          return;
        }
        throw tickErr;
      }
    }

    let firstFrameBootReported = false;
    let cancelSmoothBootFinish: (() => void) | null = null;
    let bootSatTimerId: number | null = null;
    cleanups.push(() => {
      cancelSmoothBootFinish?.();
      if (bootSatTimerId !== null) window.clearTimeout(bootSatTimerId);
    });
    const handleResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      qualityController.refreshRawDpr(window.devicePixelRatio || 1);
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);
    cleanups.push(() => window.removeEventListener('resize', handleResize));

    try {
      renderer.compile(scene, camera);
    } catch {
      // Non-fatal fallback: WebGL will lazily compile remaining programs on first draw
    }
    reportBootMilestone(95, '著色器／材質編譯完成，等待首幀繪製');

    rafId = requestAnimationFrame(tick);
      } catch (bootErr) {
        if (disposed) return;
        const msg = bootErr instanceof Error ? bootErr.message : String(bootErr || '3D 模擬器初始化失敗');
        reportBootError(msg);
      }
    };

    void bootSimulation();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      clearTimeout(softwareTimerId);
      if (hudNoticeTimerRef.current !== null) {
        window.clearTimeout(hudNoticeTimerRef.current);
        hudNoticeTimerRef.current = null;
      }
      if (achievementTimerRef.current !== null) {
        window.clearTimeout(achievementTimerRef.current);
        achievementTimerRef.current = null;
      }
      fdrRecorderRef.current.clear();
      for (let i = cleanups.length - 1; i >= 0; i--) {
        try {
          cleanups[i]();
        } catch {
          // Ignore individual disposal errors during teardown
        }
      }
    };
  }, []);

  // Missile Launch Action Handler (zero-GC pooled VFX)
  const handleLaunchMissile = useCallback(() => {
    const p = getAircraftProfile(currentAircraftIdRef.current);
    if (p.isCivilian || p.baseStats.missileCount <= 0) return;
    if (!physicsRef.current || !vfxPoolRef.current || physicsRef.current.missilesLeft <= 0) return;
    physicsRef.current.missilesLeft -= 1;
    soundEngine.playMissileLaunch();
    vfxPoolRef.current.spawnMissile(
      physicsRef.current.position,
      physicsRef.current.rotation,
      physicsRef.current.velocity,
      activeTargetRef.current,
      weaponModeRef.current === 'bvr'
    );
  }, []);

  // Deploy Decoy Countermeasure Flares (zero-GC pooled)
  const handleDeployFlare = useCallback(() => {
    const p = getAircraftProfile(currentAircraftIdRef.current);
    if (p.isCivilian || p.baseStats.missileCount <= 0) return;
    if (!physicsRef.current || !vfxPoolRef.current || physicsRef.current.flaresLeft <= 0) return;
    physicsRef.current.flaresLeft -= 1;
    soundEngine.playFlareLaunch();

    const origin = physicsRef.current.position;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(physicsRef.current.rotation);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(physicsRef.current.rotation);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(physicsRef.current.rotation);

    for (const side of [-1, 1]) {
      const worldPos = origin.clone().addScaledVector(fwd, -6.5).addScaledVector(up, -0.6);
      const ejectVel = physicsRef.current.velocity
        .clone()
        .addScaledVector(right, side * (22 + Math.random() * 10))
        .addScaledVector(up, -12 - Math.random() * 8)
        .addScaledVector(fwd, -15);
      vfxPoolRef.current.spawnFlare(worldPos, origin, ejectVel);
    }
  }, []);

  // Cycle locked drone target within weapon range
  const handleCycleTarget = useCallback(() => {
    if (!physicsRef.current) return;
    const origin = physicsRef.current.position;
    const maxLockDist = weaponModeRef.current === 'bvr' ? 22000 : 8500;
    const candidates = dronesRef.current
      .filter((d) => d.active)
      .map((d) => ({
        drone: d,
        dist: origin.distanceTo(new THREE.Vector3(d.position.x, d.position.y, d.position.z)),
      }))
      .filter((item) => item.dist < maxLockDist)
      .sort((a, b) => a.dist - b.dist);

    if (candidates.length === 0) {
      preferredTargetIdRef.current = null;
      return;
    }
    const curIdx = candidates.findIndex((c) => c.drone.id === activeTargetRef.current?.id);
    const next = candidates[(curIdx + 1) % candidates.length];
    preferredTargetIdRef.current = next.drone.id;
  }, []);

  const handleCycleSensitivity = useCallback(() => {
    const order: StickSensitivity[] = ['soft', 'standard', 'sport'];
    setStickSensitivity((prev) => {
      const next = order[(order.indexOf(prev) + 1) % order.length];
      inputsRef.current.sensitivity = next;
      return next;
    });
  }, []);

  const handleToggleSas = useCallback(() => {
    setSasEnabled((prev) => {
      const next = !prev;
      inputsRef.current.sasEnabled = next;
      return next;
    });
  }, []);

  const handleToggleReverseThrust = useCallback(() => {
    const profile = getAircraftProfile(currentAircraftIdRef.current);
    if (!profile.hasThrustReverser) return;
    const phys = physicsRef.current;
    const agl = phys ? Math.max(0, phys.altitude - phys.lastGroundElevation) : 0;
    const onGround = Boolean(phys?.isOnGround);
    const curSpeedKmh = phys?.speedKmh ?? 0;
    const next = !inputsRef.current.reverseThrust;

    if (next && !onGround && (agl > 15 || curSpeedKmh > 340)) {
      inputsRef.current.reverseThrust = false;
      showHudNotice(
        '🛡️ 高空/高速飛控安全鎖定：反推力僅限落地滑跑或低空低速接地時啟用',
        'amber',
        2600
      );
      return;
    }

    inputsRef.current.reverseThrust = next;
    if (next && !onGround) {
      showHudNotice('⚠️ 引擎反推力僅於落地觸地後自動啟用（已預備 REV）', 'amber', 2400);
    } else {
      showHudNotice(
        next ? '◀◀ Trent XWB 引擎反推力罩展開 (REV THRUST ACTIVE)' : '▶ 已收起引擎反推力整流罩',
        next ? 'amber' : 'emerald',
        2000
      );
    }
  }, [showHudNotice]);

  const handleAdjustTrim = useCallback((delta: number | 'reset') => {
    soundEngine.playTrimClick();
    setPitchTrim((prev) => {
      const next = delta === 'reset' ? 0 : Math.max(-0.35, Math.min(0.35, Number((prev + delta).toFixed(2))));
      inputsRef.current.pitchTrim = next;
      return next;
    });
  }, []);

  // Gradual Horizon / Wings-Level Recovery (smooth ~46 deg/s instead of instant snap)
  const handleLevelWings = useCallback(() => {
    if (!physicsRef.current) return;
    physicsRef.current.triggerLevelWings();
    showHudNotice('⚖️ 啟動平飛姿態恢復...', 'sky', 1600);
  }, [showHudNotice]);

  const handleToggleMute = useCallback(() => {
    soundEngine.unlock();
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    soundEngine.setMuted(nextMuted);
  }, [isMuted]);

  const handleChangeVolume = useCallback(
    (vol: number) => {
      soundEngine.unlock();
      const clamped = Math.max(0, Math.min(1, vol));
      setAudioVolume(clamped);
      soundEngine.setVolume(clamped);
      if (clamped > 0 && isMuted) {
        setIsMuted(false);
        soundEngine.setMuted(false);
      }
    },
    [isMuted]
  );

  const handleToggleAntiIce = useCallback(() => {
    soundEngine.unlock();
    const next = !antiIceRef.current;
    antiIceRef.current = next;
    inputsRef.current.antiIce = next;
    physicsRef.current?.setAntiIce(next);
    setAntiIceEnabled(next);
    soundEngine.playAntiIceToggle(next);
    showHudNotice(
      next ? '❄️ 已開啟機翼熱防冰與風擋除霜系統 (ANTI-ICE ON)' : '🧊 已關閉機翼防冰系統',
      next ? 'sky' : 'amber',
      2200
    );
  }, [showHudNotice]);

  const handleUnlockAircraft = (jetId: string, price: number) => {
    if (credits < price) return;
    setCredits((c) => c - price);
    setUnlockedAircraftIds((prev) => [...prev, jetId]);
    setCurrentAircraftId(jetId);
    switchAircraftInScene(jetId, selectedPaintMap[jetId] || 0);
  };

  const handleSelectAircraft = (jetId: string) => {
    setCurrentAircraftId(jetId);
    switchAircraftInScene(jetId, selectedPaintMap[jetId] || 0);
  };

  const handleUpgradeAircraft = (
    jetId: string,
    category: keyof AircraftUpgradeLevel,
    cost: number
  ) => {
    if (credits < cost) return;
    setCredits((c) => c - cost);
    setUpgradesMap((prev) => {
      const current = prev[jetId] || { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 };
      const updated = {
        ...prev,
        [jetId]: {
          ...current,
          [category]: Math.min(5, current[category] + 1),
        },
      };
      if (physicsRef.current) {
        const jet = AIRCRAFT_REGISTRY.find((a) => a.id === jetId) || AIRCRAFT_REGISTRY[0];
        physicsRef.current.setAircraft(jet, updated[jetId]);
      }
      return updated;
    });
  };

  const handleSelectPaint = (jetId: string, paintIndex: number) => {
    setSelectedPaintMap((prev) => ({ ...prev, [jetId]: paintIndex }));
    if (jetId === currentAircraftId) {
      switchAircraftInScene(jetId, paintIndex);
    }
  };

  const handleReturnToBase = useCallback(() => {
    const curPhysics = physicsRef.current;
    if (!curPhysics) return;
    const targetAirport = navAirportRef.current || GLOBAL_AIRPORTS[0];
    elevTrackerRef.current?.queryAirportGroundMsl(targetAirport);
    const knownMsl =
      elevTrackerRef.current?.getAirportGroundMsl(targetAirport.icao) ??
      targetAirport.elevationMeters;
    elevTrackerRef.current?.setBaseReferenceMsl(knownMsl);
    curPhysics.spawnAtAirportRunway(targetAirport);
    inputsRef.current.throttle = 0;
    lastCommandedThrottleRef.current = 0;
    setThrottleDisplay(0);
    setFlightSurfaces({ gearDown: true, flapsLevel: 1, wheelBrakes: false });
    snapCameraRef.current = true;
    flybyStationWorldRef.current = null;
    wingtipVortexRef.current?.clear();
    const resetSnap = curPhysics.update(0.001, inputsRef.current, autopilotRef.current);
    setFlightState(resetSnap);
    showHudNotice(`🛫 已返航重設於 ${targetAirport.icao} 跑道`, 'emerald', 2600);
  }, [showHudNotice]);
  handleReturnToBaseRef.current = handleReturnToBase;

  const handleTeleportRunway = useCallback((airport: AirportInfo) => {
    if (!physicsRef.current) return;
    elevTrackerRef.current?.queryAirportGroundMsl(airport);
    const knownMsl = elevTrackerRef.current?.getAirportGroundMsl(airport.icao) ?? airport.elevationMeters;
    elevTrackerRef.current?.setBaseReferenceMsl(knownMsl);
    physicsRef.current.spawnAtAirportRunway(airport);
    snapCameraRef.current = true;
    fdrRecorderRef.current.clear();
    simClockSecRef.current = 0;
    setFdrBufferSec(0);
    const snap = physicsRef.current.update(0.001, inputsRef.current, autopilotRef.current);
    setFlightState(snap);
    setNavAirport(airport);
    setFlightSurfaces({ gearDown: true, flapsLevel: 1, wheelBrakes: false });
    flybyStationWorldRef.current = null;
    setIsNavMapOpen(false);
    applyMapPreferencesNow(mapSourcePrefsRef.current, '✈️ 航域切換', {
      lat: snap.latitude,
      lon: snap.longitude,
      headingDeg: snap.headingDeg,
      speedMs: snap.speedKmh / 3.6,
      altitudeMeters: snap.altitudeMeters,
    });
  }, [applyMapPreferencesNow]);

  const handleTeleportApproach = useCallback((airport: AirportInfo) => {
    if (!physicsRef.current) return;
    elevTrackerRef.current?.queryAirportGroundMsl(airport);
    const knownMsl = elevTrackerRef.current?.getAirportGroundMsl(airport.icao) ?? airport.elevationMeters;
    elevTrackerRef.current?.setBaseReferenceMsl(knownMsl);
    physicsRef.current.spawnAtAirportApproach(airport);
    snapCameraRef.current = true;
    fdrRecorderRef.current.clear();
    simClockSecRef.current = 0;
    setFdrBufferSec(0);
    const snap = physicsRef.current.update(0.001, inputsRef.current, autopilotRef.current);
    setFlightState(snap);
    setNavAirport(airport);
    setFlightSurfaces({ gearDown: true, flapsLevel: 2, wheelBrakes: false });
    flybyStationWorldRef.current = null;
    setIsNavMapOpen(false);
    applyMapPreferencesNow(mapSourcePrefsRef.current, '✈️ 航域切換', {
      lat: snap.latitude,
      lon: snap.longitude,
      headingDeg: snap.headingDeg,
      speedMs: snap.speedKmh / 3.6,
      altitudeMeters: snap.altitudeMeters,
    });
  }, [applyMapPreferencesNow]);

  const handleSetNavWaypoint = useCallback(
    (airport: AirportInfo) => {
      setNavAirport(airport);
      navAirportRef.current = airport;
      const syncedTarget: ActiveDestinationTarget = {
        name: `${airport.icao} ${airport.city}`,
        lat: airport.lat,
        lon: airport.lon,
        icao: airport.icao,
        queryText: airport.icao,
      };
      activeDestinationRef.current = syncedTarget;
      const { lat: oLat, lon: oLon, headingDeg } = latestCoordsRef.current;
      const g = computeDestinationGuidance(oLat, oLon, headingDeg, syncedTarget);
      setDestinationGuidance(g);
      waypointCycleIdxRef.current = 0;
      setIsNavMapOpen(false);
    },
    []
  );

  const handleLaunchAiRoute = useCallback(
    async (params: {
      originQuery: string;
      useCurrentLocation: boolean;
      destQuery: string;
    }) => {
      setIsPlanningRoute(true);
      setAiError(null);
      try {
        const curJet = AIRCRAFT_REGISTRY.find((a) => a.id === currentAircraftId);
        const apEnv = getAutopilotEnvelope(currentAircraftId);
        const cruiseSpd = apEnv.vCruiseTasKnots;
        let data: AiFlightPlan | null = null;
        if (!isStaticOnlyHostingEnv()) {
          try {
            const ctrl = new AbortController();
            const timer = window.setTimeout(() => ctrl.abort(), 6500);
            try {
              const res = await fetch('/api/ai/flight-plan', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                signal: ctrl.signal,
                body: JSON.stringify({
                  originQuery: params.originQuery,
                  originCoords: {
                    lat: flightState.latitude,
                    lon: flightState.longitude,
                    altitudeMeters: flightState.altitudeMeters,
                  },
                  destQuery: params.destQuery,
                  aircraftId: currentAircraftId,
                  aircraftName: curJet?.name || 'F-16C',
                  aircraftCategory: apEnv.category,
                  maxCruiseAltMeters: apEnv.cruiseAltMeters,
                  cruiseSpeedKnots: cruiseSpd,
                }),
              });
              const contentType = res.headers.get('content-type') || '';
              if (res.ok && contentType.includes('application/json')) {
                data = (await res.json()) as AiFlightPlan;
              }
            } finally {
              window.clearTimeout(timer);
            }
          } catch {
            // Static GitHub Pages or offline mode: seamless local great-circle route fallback
          }
        }

        if (!data) {
          data = planOfflineAiRoute({
            originQuery: params.originQuery,
            useCurrentLocation: params.useCurrentLocation,
            originCoords: {
              lat: flightState.latitude,
              lon: flightState.longitude,
              altitudeMeters: flightState.altitudeMeters,
            },
            destQuery: params.destQuery,
            cruiseSpeedKnots: cruiseSpd,
            aircraftId: currentAircraftId,
          });
        }

        if (Array.isArray(data.aiBuildings) && data.aiBuildings.length > 0) {
          mergeDynamicBuildings(data.aiBuildings);
        }

        // If user explicitly chose an Origin other than current location, move aircraft to Origin
        if (!params.useCurrentLocation && physicsRef.current) {
          const matchedOriginApt = data.origin.icao
            ? GLOBAL_AIRPORTS.find((a) => a.icao === data.origin.icao)
            : undefined;
          if (matchedOriginApt) {
            physicsRef.current.spawnAtAirportRunway(matchedOriginApt);
            setFlightSurfaces({ gearDown: true, flapsLevel: 1, wheelBrakes: false });
          } else {
            const firstWp = data.waypoints[0] || data.destination;
            const originVec = latLonToVector3(data.origin.lat, data.origin.lon, 2400 + MIN_ALTITUDE);
            const up = originVec.clone().normalize();
            const brgRad = Math.atan2(
              Math.sin((firstWp.lon - data.origin.lon) * THREE.MathUtils.DEG2RAD) *
                Math.cos(firstWp.lat * THREE.MathUtils.DEG2RAD),
              Math.cos(data.origin.lat * THREE.MathUtils.DEG2RAD) *
                Math.sin(firstWp.lat * THREE.MathUtils.DEG2RAD) -
                Math.sin(data.origin.lat * THREE.MathUtils.DEG2RAD) *
                  Math.cos(firstWp.lat * THREE.MathUtils.DEG2RAD) *
                  Math.cos((firstWp.lon - data.origin.lon) * THREE.MathUtils.DEG2RAD)
            );
            const initialHdg = ((brgRad * THREE.MathUtils.RAD2DEG) + 360) % 360;
            physicsRef.current.position.copy(originVec);
            physicsRef.current.rotation.copy(
              physicsRef.current.buildHeadingQuaternion(up, initialHdg, 0)
            );
            const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(physicsRef.current.rotation);
            physicsRef.current.velocity.copy(fwd).multiplyScalar(195);
            physicsRef.current.isOnGround = false;
            physicsRef.current.gearDown = false;
            physicsRef.current.gearDeployProgress = 0;
            physicsRef.current.setFlaps(0);
            physicsRef.current.setBrakes(false);
            setFlightSurfaces({ gearDown: false, flapsLevel: 0, wheelBrakes: false });
          }
          snapCameraRef.current = true;
          flybyStationWorldRef.current = null;
        }

        // Sync HUD destination waypoint/ILS target
        const matchedDestApt = data.destination.icao
          ? GLOBAL_AIRPORTS.find((a) => a.icao === data.destination.icao)
          : undefined;
        if (matchedDestApt) {
          setNavAirport(matchedDestApt);
        } else {
          setNavAirport({
            icao: data.destination.icao || 'DEST',
            name: data.destination.name,
            city: data.destination.name,
            country: '',
            lat: data.destination.lat,
            lon: data.destination.lon,
            elevationMeters: data.destination.elevationMeters ?? 8,
            runwayHeadingDeg: data.destination.runwayHeadingDeg ?? 90,
            runwayLengthMeters: 3200,
            runwayDesignator: data.destination.runwayHeadingDeg !== undefined ? 'AI' : 'VFR',
          });
        }

        if (isNearHongKongRegion(data.destination.lat, data.destination.lon)) {
          void syncOpen3dHkBuildings(data.destination.lat, data.destination.lon);
        }

        completedPlanNoticeRef.current = null;
        apManualSpeedOverrideRef.current = false;
        aiFlightPlanRef.current = data;
        setActiveFlightPlan(data);

        const initCmd = computeAutonomousGuidance(
          physicsRef.current
            ? physicsRef.current.update(0.001, inputsRef.current)
            : flightState,
          data,
          { aircraftId: currentAircraftId, unlimitedLimits: unlimitedLimitsRef.current }
        );
        const nextAp: AutopilotState = {
          enabled: true,
          headingHold: true,
          targetHeadingDeg: initCmd.targetHeadingDeg,
          altitudeHold: true,
          targetAltitudeMeters: initCmd.targetAltitudeMeters,
          speedHold: true,
          targetSpeedKnots: initCmd.targetSpeedKnots,
          targetMach: initCmd.targetMach,
          targetPitchDeg: initCmd.targetPitchDeg,
          routeActive: true,
          aircraftId: currentAircraftId,
          category: initCmd.category,
          profileLabel: initCmd.profileLabel,
          strategyBadge: initCmd.strategyBadge,
          maxBankDeg: initCmd.maxBankDeg,
          maxClimbPitchDeg: initCmd.maxClimbPitchDeg,
          maxDescentPitchDeg: initCmd.maxDescentPitchDeg,
          desiredAirbrake: initCmd.desiredAirbrake,
          desiredReverseThrust: initCmd.desiredReverseThrust,
          subPhase: initCmd.subPhase,
        };
        autopilotRef.current = nextAp;
        setAutopilotState(nextAp);
        setRouteTelemetry({
          remainingDistanceMeters: initCmd.remainingDistanceMeters,
          etaSeconds: initCmd.etaSeconds,
          statusLabel: initCmd.statusLabel,
          profileLabel: initCmd.profileLabel,
        });
        showHudNotice(`🧭 AI 自動駕駛啟動（${initCmd.profileLabel}）→ ${data.destination.name}`, 'emerald', 3600);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '無法規劃 AI 航線';
        setAiError(msg);
      } finally {
        setIsPlanningRoute(false);
      }
    },
    [currentAircraftId, flightState, mergeDynamicBuildings, showHudNotice, syncOpen3dHkBuildings]
  );

  const handleCancelAiRoute = useCallback(() => {
    aiFlightPlanRef.current = null;
    latestAutonomousTelemetryRef.current = null;
    completedPlanNoticeRef.current = null;
    apManualSpeedOverrideRef.current = false;
    setActiveFlightPlan(null);
    setRouteTelemetry(null);
    const nextAp: AutopilotState = {
      ...autopilotRef.current,
      enabled: false,
      routeActive: false,
      targetPitchDeg: undefined,
    };
    autopilotRef.current = nextAp;
    setAutopilotState(nextAp);
    showHudNotice('🛑 已解除 AI 起終點自動駕駛', 'amber', 2400);
  }, [showHudNotice]);

  const handleToggleAutoMapEnhance = useCallback(() => {
    setAutoMapEnhance((prev) => {
      const next = !prev;
      sceneryStreamerRef.current.setEnabled(next);
      setSceneryStatus(
        sceneryStreamerRef.current.getStatus(flightState.latitude, flightState.longitude)
      );
      showHudNotice(
        next ? '✨ AI 常駐地圖優化與 3D 建築串流：已啟用 (AUTO)' : '⏸️ AI 常駐地圖串流：已暫停',
        next ? 'emerald' : 'amber',
        2600
      );
      return next;
    });
  }, [flightState.latitude, flightState.longitude, showHudNotice]);

  const handleOptimizeMapWithAi = useCallback(
    async (themePrompt: string) => {
      setIsOptimizingMap(true);
      setAiError(null);
      try {
        let data: AiMapOptimization | null = null;
        if (!isStaticOnlyHostingEnv()) {
          try {
            const res = await fetch('/api/ai/map-enhance', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                lat: flightState.latitude,
                lon: flightState.longitude,
                themePrompt,
              }),
            });
            const contentType = res.headers.get('content-type') || '';
            if (res.ok && contentType.includes('application/json')) {
              data = (await res.json()) as AiMapOptimization;
            }
          } catch {
            // Static GitHub Pages or offline mode: local scenery optimizer fallback
          }
        }

        if (!data) {
          data = optimizeMapLocally(flightState.latitude, flightState.longitude, themePrompt);
        }

        const streamBoost = sceneryStreamerRef.current.step({
          lat: flightState.latitude,
          lon: flightState.longitude,
          headingDeg: flightState.headingDeg,
          speedMs: flightState.speedKmh / 3.6,
          forceImmediate: true,
          themePrompt,
        });
        if (streamBoost.upsertedSector) {
          geoTerrainRef.current?.upsertDynamicBuildingSector(
            streamBoost.upsertedSector.sectorKey,
            streamBoost.upsertedSector.buildings
          );
        }

        geoTerrainRef.current?.setAiMapOptimization({
          terrainContrast: data.terrainContrast,
          foliageVibrancy: data.foliageVibrancy,
          oceanClarity: data.oceanClarity,
        });
        if (Array.isArray(data.buildings) && data.buildings.length > 0) {
          mergeDynamicBuildings(data.buildings);
        }
        setSceneryStatus(streamBoost.status);
        setAiMapSummary(
          `${data.summary} (+${Array.isArray(data.buildings) ? data.buildings.length : 0} 棟 3D 建築)`
        );
        showHudNotice(`✨ AI 地圖與 3D 建築優化完成`, 'sky', 3200);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'AI 地圖優化失敗';
        setAiError(msg);
      } finally {
        setIsOptimizingMap(false);
      }
    },
    [
      flightState.headingDeg,
      flightState.latitude,
      flightState.longitude,
      flightState.speedKmh,
      mergeDynamicBuildings,
      showHudNotice,
    ]
  );

  const handleVisitOpen3dHk = useCallback(async () => {
    if (!physicsRef.current) return;
    // Ensure unified 3D Earth + Open3DHK terrain shader pipeline is visible
    setBgMode('globe_3d');
    const harbourLat = 22.2906;
    const harbourLon = 114.132;
    const harbourVec = latLonToVector3(harbourLat, harbourLon, 480 + MIN_ALTITUDE);
    const up = harbourVec.clone().normalize();
    physicsRef.current.position.copy(harbourVec);
    physicsRef.current.lastGroundNormal.copy(up);
    physicsRef.current.rotation.copy(
      physicsRef.current.buildHeadingQuaternion(up, 94, 0)
    );
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(physicsRef.current.rotation);
    physicsRef.current.velocity.copy(fwd).multiplyScalar(132); // ~256 kt low-pass over Victoria Harbour
    physicsRef.current.speedKmh = 132 * 3.6;
    physicsRef.current.isOnGround = false;
    physicsRef.current.gearDown = false;
    physicsRef.current.gearDeployProgress = 0;
    physicsRef.current.setFlaps(0);
    physicsRef.current.setBrakes(false);
    inputsRef.current.throttle = 0.62;
    setThrottleDisplay(0.62);
    setFlightSurfaces({ gearDown: false, flapsLevel: 0, wheelBrakes: false });

    const vhhh = GLOBAL_AIRPORTS.find((a) => a.icao === 'VHHH') || null;
    if (vhhh) setNavAirport(vhhh);
    snapCameraRef.current = true;
    flybyStationWorldRef.current = null;

    const snap = physicsRef.current.update(0.001, inputsRef.current, autopilotRef.current);
    fdrRecorderRef.current.clear();
    simClockSecRef.current = 0;
    setFdrBufferSec(0);
    setFlightState(snap);
    showHudNotice('🇭🇰 已進入香港 Open3DHK 維多利亞港空域', 'sky', 3600);
    await syncOpen3dHkBuildings(22.2906, 114.165);
  }, [showHudNotice, syncOpen3dHkBuildings]);

  const handleToggleGear = useCallback(() => {
    if (!physicsRef.current) return;
    if (faultSnapshotRef.current.gearLocked && !physicsRef.current.gearDown) {
      showHudNotice('⚠️ 起落架故障鎖死，請準備機腹迫降或點擊「全面維修」', 'red', 3200);
      return;
    }
    const nextGear = physicsRef.current.toggleGear();
    soundEngine.playGearActuation(nextGear);
    setFlightSurfaces((prev) => ({ ...prev, gearDown: nextGear }));
  }, [showHudNotice]);

  const handleStepFlaps = useCallback(() => {
    if (!physicsRef.current) return;
    if (faultSnapshotRef.current.flapsLocked) {
      showHudNotice('⚠️ 襟翼卡滯無法調整，請提高進場空速或點擊「全面維修」', 'amber', 3200);
      return;
    }
    const nextLevel = ((flightSurfaces.flapsLevel + 1) % 4) as 0 | 1 | 2 | 3;
    physicsRef.current.setFlaps(nextLevel);
    soundEngine.playFlapActuation();
    setFlightSurfaces((prev) => ({ ...prev, flapsLevel: nextLevel }));
  }, [flightSurfaces.flapsLevel, showHudNotice]);

  const syncFaultSnapshotNow = useCallback((heatRatio: number) => {
    const nextSnap = computeFaultSnapshot(
      faultTogglesRef.current,
      structuralThermalRef.current,
      heatRatio,
      unlimitedLimitsRef.current
    );
    physicsRef.current?.setFaultConstraints({
      thrustMult: nextSnap.thrustMult,
      controlMult: nextSnap.controlMult,
      flapsLocked: nextSnap.flapsLocked,
      gearLocked: nextSnap.gearLocked,
    });
    faultSnapshotRef.current = nextSnap;
    lastFaultSigRef.current = `${nextSnap.alertLevel}|${nextSnap.hasActiveIssue ? 1 : 0}|${nextSnap.thrustMult}|${nextSnap.controlMult}|${nextSnap.flapsLocked ? 1 : 0}|${nextSnap.gearLocked ? 1 : 0}|${Math.round(nextSnap.fatigueRatio * 100)}|${Math.round(nextSnap.thermalAccumRatio * 100)}|${nextSnap.damagedParts.map((p) => `${p.id}:${p.lossPct}`).join(',')}`;
    setFaultSnapshot(nextSnap);
    (window as unknown as { __flightFaultDiag?: Record<string, unknown> }).__flightFaultDiag = {
      alertLevel: nextSnap.alertLevel,
      thrustMult: nextSnap.thrustMult,
      controlMult: nextSnap.controlMult,
      fatigueRatio: nextSnap.fatigueRatio,
      thermalAccumRatio: nextSnap.thermalAccumRatio,
      flapsLocked: nextSnap.flapsLocked,
      gearLocked: nextSnap.gearLocked,
      damagedParts: nextSnap.damagedParts.map((p) => `${p.id}:${p.lossPct}%`),
      hasActiveIssue: nextSnap.hasActiveIssue,
    };
    return nextSnap;
  }, []);

  const handleToggleFault = useCallback(
    (key: keyof FaultToggles) => {
      const next = {
        ...faultTogglesRef.current,
        [key]: !faultTogglesRef.current[key],
      };
      faultTogglesRef.current = next;
      const snap = syncFaultSnapshotNow(flightState.thermalLoadRatio ?? 0);
      if (flightState.isOnGround) {
        soundEngine.setSystemFaultAlarm('nominal');
      } else {
        soundEngine.setSystemFaultAlarm(snap.alertLevel);
      }
      const labelMap: Record<keyof FaultToggles, string> = {
        engineLimited: '單發推力受限',
        flapsJammed: '襟翼卡滯',
        gearStuck: '起落架無法放下',
        hydraulicLag: '液壓反應遲緩',
      };
      showHudNotice(
        next[key] ? `⚠️ 已啟用故障：${labelMap[key]}` : `✅ 已解除故障：${labelMap[key]}`,
        next[key] ? 'amber' : 'emerald',
        2600
      );
    },
    [flightState.isOnGround, flightState.thermalLoadRatio, showHudNotice, syncFaultSnapshotNow]
  );

  const handleRepairAll = useCallback(() => {
    faultTogglesRef.current = createDefaultFaultToggles();
    structuralThermalRef.current = createInitialStructuralThermalState();
    physicsRef.current?.resetFaultConstraints(true);
    softbodyRef.current?.repairAll();
    softbodyShakeRef.current = 0;
    lastSoftbodySigRef.current = '';
    if (softbodyRef.current) {
      setSoftbodyStatus(softbodyRef.current.getStatusSnapshot());
    }
    soundEngine.setSystemFaultAlarm('nominal');
    soundEngine.setThermalWarning(false, 0);
    syncFaultSnapshotNow(0);
    showHudNotice('🛠️ 已完成全面維修、結構還原與熱負荷重置，所有部位恢復正常', 'emerald', 3000);
  }, [showHudNotice, syncFaultSnapshotNow]);

  const handleRespawnProceduralRunway = useCallback(() => {
    const proc = proceduralWorldRef.current;
    const phys = physicsRef.current;
    if (!proc || !phys) return;
    if (!proc.hasAnchor()) {
      proc.setAnchorFromSurfacePoint(phys.position);
    }
    const spawnPos = new THREE.Vector3();
    const spawnFwd = new THREE.Vector3();
    const { elevationM } = proc.getRunwaySpawnWorld(140, spawnPos, spawnFwd);
    phys.setProceduralTerrainEnabled(false);
    phys.respawnAtWorldPose(spawnPos, spawnFwd, 145, elevationM);
    elevTrackerRef.current?.setBaseReferenceMsl(elevationM);
    softbodyRef.current?.repairAll();
    softbodyShakeRef.current = 0;
    lastSoftbodySigRef.current = '';
    if (softbodyRef.current) {
      setSoftbodyStatus(softbodyRef.current.getStatusSnapshot());
    }
    snapCameraRef.current = true;
    flybyStationWorldRef.current = null;
    wingtipVortexRef.current?.clear();
    // Synchronously fill core & surrounding chunks so frame 1 has complete runway + terrain
    proc.ensureImmediateChunksAround(spawnPos, 2, spawnPos);
    proc.update(spawnPos, spawnPos);
    const snap = phys.update(0.001, inputsRef.current, autopilotRef.current);
    setFlightState(snap);
    setFlightSurfaces({ gearDown: true, flapsLevel: 1, wheelBrakes: false });
    const diag = proc.getDiagnostics();
    (window as unknown as { __proceduralWorldDiag?: ProceduralWorldDiagnostics }).__proceduralWorldDiag =
      diag;
    setProceduralStats(diag);
    showHudNotice(
      `🛫 已重生於程序跑道上方（Seed: ${proc.getSeed()} · 跑道 ${elevationM}m）並修復機體`,
      'emerald',
      3000
    );
  }, [showHudNotice]);

  const handleQuickRefly = useCallback(() => {
    handleRepairAll();
    if (worldMapModeRef.current === 'procedural') {
      handleRespawnProceduralRunway();
    } else {
      handleReturnToBaseRef.current?.();
    }
  }, [handleRepairAll, handleRespawnProceduralRunway]);

  const handleSelectWorldMapMode = useCallback(
    (nextMode: WorldMapMode) => {
      worldMapModeRef.current = nextMode;
      setWorldMapMode(nextMode);
      saveWorldMapMode(nextMode);
      const proc = proceduralWorldRef.current;
      const phys = physicsRef.current;
      if (nextMode === 'procedural') {
        if (proc && phys) {
          proc.setAnchorFromSurfacePoint(phys.position);
          proc.setSeed(proceduralSeedRef.current);
          proc.setEnabled(true);
          phys.setProceduralTerrainEnabled(false);
          handleRespawnProceduralRunway();
        }
        showHudNotice('🏔️ 已切換至無限真實程序世界（可自訂 Seed 與跑道重生）', 'emerald', 3200);
      } else {
        if (proc) {
          proc.setEnabled(false);
          setProceduralStats(proc.getDiagnostics());
        }
        if (phys) {
          const isBg = mapBgActiveRef.current;
          const is3d = isBg && mapLayerRef.current !== '2d_hybrid';
          phys.setProceduralTerrainEnabled(!is3d);
          phys.resetPositionAboveEquator();
        }
        showHudNotice('🛰️ 已切回衛星地圖管線，程序區塊已卸載釋放', 'sky', 3000);
      }
    },
    [handleRespawnProceduralRunway, showHudNotice]
  );

  const handleApplyProceduralSeed = useCallback(
    (rawSeed: string) => {
      const clean = saveProceduralSeed(sanitizeProceduralSeed(rawSeed));
      proceduralSeedRef.current = clean;
      setProceduralSeed(clean);
      const proc = proceduralWorldRef.current;
      if (proc) {
        proc.setSeed(clean);
        if (worldMapModeRef.current === 'procedural') {
          handleRespawnProceduralRunway();
        } else {
          setProceduralStats(proc.getDiagnostics());
        }
      }
    },
    [handleRespawnProceduralRunway]
  );

  const handleRegenerateProceduralSeed = useCallback(() => {
    handleApplyProceduralSeed(generateRandomProceduralSeed());
  }, [handleApplyProceduralSeed]);

  const handleToggleSoftbodyBreakup = useCallback(() => {
    const next = !softbodyBreakupEnabledRef.current;
    softbodyBreakupEnabledRef.current = next;
    setSoftbodyBreakupEnabled(next);
    saveSoftbodyBreakupEnabled(next);
    if (softbodyRef.current) {
      softbodyRef.current.setEnabled(next);
      if (!next) {
        softbodyRef.current.repairAll();
        softbodyShakeRef.current = 0;
      }
      lastSoftbodySigRef.current = '';
      setSoftbodyStatus(softbodyRef.current.getStatusSnapshot());
    }
    showHudNotice(
      next
        ? '💥 已開啟柔體撞擊與斷裂模式（輕撞凹陷、重撞斷裂，右上可一鍵修復）'
        : '🛡️ 已關閉柔體撞擊與斷裂模式，機體已自動復原',
      next ? 'amber' : 'emerald',
      2800
    );
  }, [showHudNotice]);

  const handleToggleUnlimitedLimits = useCallback(() => {
    const next = !unlimitedLimitsRef.current;
    unlimitedLimitsRef.current = next;
    setUnlimitedLimits(next);
    saveUnlimitedLimits(next);
    physicsRef.current?.setUnlimitedLimits(next);
    if (next) {
      // Immediately clear residual blackout/redout, overload alarms, and fatigue accumulation
      structuralThermalRef.current = createInitialStructuralThermalState();
      soundEngine.setOverspeedAlarm(false);
      soundEngine.setThermalWarning(false, 0);
      soundEngine.setGForceFeedback(1.0, 9.0, true);
    }
    syncFaultSnapshotNow(next ? 0 : flightState.thermalLoadRatio ?? 0);
    (window as unknown as { __flightLimitsDiag?: Record<string, unknown> }).__flightLimitsDiag = {
      unlimitedLimits: next,
      blackoutAlpha:
        !next && flightState.gForce > 5.5 ? Math.min(0.86, (flightState.gForce - 5.5) / 3.8) : 0,
      redoutAlpha:
        !next && flightState.gForce < -1.5
          ? Math.min(0.68, Math.abs(flightState.gForce + 1.5) / 2.2)
          : 0,
      gForce: flightState.gForce,
      aoaDeg: flightState.aoaDeg,
      mach: flightState.mach,
      speedKnots: flightState.speedKnots,
      overspeedActive: false,
      highGActive: false,
    };
    showHudNotice(
      next
        ? '🛡️ 已開啟無限制模式（解除 G 力、紅黑視、攻角與速度上限）'
        : '⚖️ 已恢復擬真飛行限制（啟用 G 力、紅黑視、攻角與速度上限）',
      next ? 'emerald' : 'amber',
      2800
    );
  }, [flightState.aoaDeg, flightState.gForce, flightState.mach, flightState.speedKnots, flightState.thermalLoadRatio, showHudNotice, syncFaultSnapshotNow]);

  const handleToggleWheelBrakes = useCallback(() => {
    if (!physicsRef.current) return;
    const nextBrakes = !flightSurfaces.wheelBrakes;
    physicsRef.current.setBrakes(nextBrakes);
    setFlightSurfaces((prev) => ({ ...prev, wheelBrakes: nextBrakes }));
  }, [flightSurfaces.wheelBrakes]);

  const handleSkipOrFinishTutorial = useCallback(() => {
    safeWriteStorage(TUTORIAL_COMPLETED_STORAGE_KEY, '1');
    setIsTutorialOpen(false);
    showHudNotice('📘 已完成新手教學，隨時可於「更多」或底部「教學」重新開啟', 'emerald', 2600);
  }, [showHudNotice]);

  const handleReopenTutorial = useCallback(() => {
    setTutorialStepIndex(0);
    setIsTutorialOpen(true);
  }, []);

  const handleSetDestination = useCallback(
    (query: string): { ok: boolean; error?: string } => {
      const { lat: originLat, lon: originLon, headingDeg } = latestCoordsRef.current;
      const resolved = resolveDestinationInput(query, { lat: originLat, lon: originLon });
      if (!resolved) {
        return {
          ok: false,
          error: '找不到目的地，請輸入座標（如 25.03,121.56）、機場 ICAO（VHHH）或地標',
        };
      }
      activeDestinationRef.current = resolved;
      const matchedApt = findAirportByIcao(resolved.icao);
      if (matchedApt) {
        setNavAirport(matchedApt);
        navAirportRef.current = matchedApt;
        waypointCycleIdxRef.current = 0;
      }
      const initialGuidance = computeDestinationGuidance(
        originLat,
        originLon,
        headingDeg,
        resolved
      );
      setDestinationGuidance(initialGuidance);
      if (typeof window !== 'undefined') {
        (
          window as unknown as {
            __flightDestGuidance?: DestinationGuidanceTelemetry | null;
          }
        ).__flightDestGuidance = initialGuidance;
      }
      showHudNotice(`🧭 已設定目的地指向：${resolved.name}`, 'sky', 2800);
      return { ok: true };
    },
    [showHudNotice]
  );

  const handleClearDestination = useCallback(() => {
    activeDestinationRef.current = null;
    setDestinationGuidance(null);
    setApproachGuidance(null);
    waypointCycleIdxRef.current = 0;
    if (typeof window !== 'undefined') {
      (
        window as unknown as {
          __flightDestGuidance?: DestinationGuidanceTelemetry | null;
        }
      ).__flightDestGuidance = null;
    }
    showHudNotice('🧭 已清除目的地指向', 'amber', 2000);
  }, [showHudNotice]);

  const handleNextWaypoint = useCallback(() => {
    const { lat: oLat, lon: oLon, headingDeg } = latestCoordsRef.current;
    const activePlan = aiFlightPlanRef.current;
    const currentApt = navAirportRef.current;
    const routeList: ActiveDestinationTarget[] =
      activePlan && activePlan.waypoints.length > 0
        ? activePlan.waypoints.map((wp) => ({
            name: wp.name,
            lat: wp.lat,
            lon: wp.lon,
            icao: activePlan.destination.icao,
            queryText: wp.name,
          }))
        : currentApt
        ? buildAirportApproachFixes(currentApt).map((fx) => ({
            name: fx.label,
            lat: fx.lat,
            lon: fx.lon,
            icao: fx.icao,
            queryText: fx.label,
          }))
        : APPROACH_WAYPOINT_PRESETS.map((wp) => ({
            name: wp.label,
            lat: wp.lat,
            lon: wp.lon,
            icao: wp.icao,
            queryText: wp.icao || wp.label,
          }));
    if (routeList.length === 0) return;
    const nextIdx = waypointCycleIdxRef.current % routeList.length;
    waypointCycleIdxRef.current = (nextIdx + 1) % routeList.length;
    const nextTarget = routeList[nextIdx];
    activeDestinationRef.current = nextTarget;
    const matchedApt = findAirportByIcao(nextTarget.icao);
    if (matchedApt) {
      setNavAirport(matchedApt);
      navAirportRef.current = matchedApt;
    }
    const g = computeDestinationGuidance(oLat, oLon, headingDeg, nextTarget);
    setDestinationGuidance(g);
    if (typeof window !== 'undefined') {
      (
        window as unknown as {
          __flightDestGuidance?: DestinationGuidanceTelemetry | null;
        }
      ).__flightDestGuidance = g;
    }
    showHudNotice(`📍 切換航點：${nextTarget.name}`, 'sky', 2400);
  }, [showHudNotice]);

  // Flight Data Recorder (FDR) Replay Handlers
  const handleEnterReplay = useCallback(() => {
    const fdr = fdrRecorderRef.current;
    const range = fdr.getTimeRange();
    if (fdr.getFrameCount() < 2 || range.durationSec < 0.05) {
      showHudNotice('⏺ 黑盒子資料累積中，請先飛行至少 0.5 秒後再重播', 'amber', 2400);
      return;
    }
    inputsRef.current.firingCannon = false;
    replayStartSecRef.current = range.startSec;
    replayEndSecRef.current = range.endSec;
    replayCursorSecRef.current = range.startSec;
    replayActiveRef.current = true;
    replayPlayingRef.current = true;
    replayCameraSourceRef.current = 'recorded';
    setReplayDurationSec(range.durationSec);
    setReplayCursorOffsetSec(0);
    setFdrSummary(fdr.getSummary());
    const exported = fdr.exportTelemetrySeries(160);
    setFdrTelemetrySeries(exported);
    const liveProfile = getAircraftProfile(currentAircraftIdRef.current);
    setLandingDebrief((prev) =>
      prev ??
      fdr.buildDebriefReport({
        maxSafeG: liveProfile.isCivilian ? 2.5 : 9.0,
        hasActiveFault: faultSnapshotRef.current.hasActiveIssue,
      })
    );
    setReplayCameraSource('recorded');
    setReplayPlaying(true);
    setIsReplayActive(true);
    setIsWeatherPanelOpen(false);
    flybyStationWorldRef.current = null;
    const peaks = fdr.getSessionPeaks();
    (window as unknown as { __fdrDiag?: Record<string, unknown> }).__fdrDiag = {
      frameCount: fdr.getFrameCount(),
      capacity: fdr.capacity,
      durationSec: Number(range.durationSec.toFixed(2)),
      estimatedBytes: fdr.getEstimatedMemoryBytes(),
      peakMach: Number(peaks.peakMach.toFixed(2)),
      peakSpeedKnots: Math.round(peaks.peakSpeedKnots),
      peakG: Number(peaks.peakG.toFixed(2)),
      lastTouchdownVsiFpm: peaks.lastTouchdownVsiFpm,
      isReplayActive: true,
      telemetrySeriesLength: exported.length,
    };
    showHudNotice(`⏺ 進入黑盒子重播 (${range.durationSec.toFixed(1)}s 飛行資料)`, 'amber', 2600);
  }, [showHudNotice]);

  const handleExitReplay = useCallback(() => {
    replayActiveRef.current = false;
    replayPlayingRef.current = false;
    replayCursorSecRef.current = 0;
    setIsReplayActive(false);
    setReplayPlaying(false);
    setReplayCursorOffsetSec(0);
    setFdrTelemetrySeries([]);
    setLandingDebrief((prev) => (prev && prev.touchdownVsiFpm !== null ? prev : null));
    jetBundleRef.current?.setCockpitMode(cameraModeRef.current === 'cockpit');
    flybyStationWorldRef.current = null;
    const fdr = fdrRecorderRef.current;
    const peaks = fdr.getSessionPeaks();
    (window as unknown as { __fdrDiag?: Record<string, unknown> }).__fdrDiag = {
      frameCount: fdr.getFrameCount(),
      capacity: fdr.capacity,
      durationSec: Number(fdr.getDurationSec().toFixed(2)),
      estimatedBytes: fdr.getEstimatedMemoryBytes(),
      peakMach: Number(peaks.peakMach.toFixed(2)),
      peakSpeedKnots: Math.round(peaks.peakSpeedKnots),
      peakG: Number(peaks.peakG.toFixed(2)),
      lastTouchdownVsiFpm: peaks.lastTouchdownVsiFpm,
      isReplayActive: false,
      telemetrySeriesLength: 0,
    };
    showHudNotice('✈️ 返回即時飛行駕駛艙（已釋放重播暫存圖表）', 'emerald', 2200);
  }, [showHudNotice]);

  const handleClearFdrBuffer = useCallback(() => {
    replayActiveRef.current = false;
    replayPlayingRef.current = false;
    replayCursorSecRef.current = 0;
    fdrRecorderRef.current.clear();
    setIsReplayActive(false);
    setReplayPlaying(false);
    setReplayCursorOffsetSec(0);
    setReplayDurationSec(0);
    setFdrBufferSec(0);
    setFdrTelemetrySeries([]);
    setFdrSummary(fdrRecorderRef.current.getSummary());
    setLandingDebrief(null);
    jetBundleRef.current?.setCockpitMode(cameraModeRef.current === 'cockpit');
    flybyStationWorldRef.current = null;
    (window as unknown as { __fdrDiag?: Record<string, unknown> }).__fdrDiag = {
      frameCount: 0,
      capacity: fdrRecorderRef.current.capacity,
      durationSec: 0,
      estimatedBytes: fdrRecorderRef.current.getEstimatedMemoryBytes(),
      peakMach: 0,
      peakSpeedKnots: 0,
      peakG: 1,
      lastTouchdownVsiFpm: null,
      isReplayActive: false,
      telemetrySeriesLength: 0,
    };
    showHudNotice('🧹 已清除航跡環形緩衝區與評分暫存', 'sky', 2400);
  }, [showHudNotice]);

  const handleSeekReplayOffset = useCallback((offsetSec: number) => {
    const start = replayStartSecRef.current;
    const end = replayEndSecRef.current;
    const clamped = Math.max(start, Math.min(end, start + offsetSec));
    replayCursorSecRef.current = clamped;
    setReplayCursorOffsetSec(clamped - start);
  }, []);

  const handleStepReplaySec = useCallback((deltaSec: number) => {
    const start = replayStartSecRef.current;
    const end = replayEndSecRef.current;
    const next = Math.max(start, Math.min(end, replayCursorSecRef.current + deltaSec));
    replayCursorSecRef.current = next;
    setReplayCursorOffsetSec(next - start);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
      if (replayActiveRef.current) {
        if (e.key === 'Escape') {
          handleExitReplay();
        }
        return;
      }
      if (e.key === 'g' || e.key === 'G') {
        handleToggleGear();
      } else if (e.key === 'f' || e.key === 'F') {
        handleStepFlaps();
      } else if (e.key === 'b' || e.key === 'B') {
        handleToggleWheelBrakes();
      } else if (e.key === 'm' || e.key === 'M') {
        setIsNavMapOpen((prev) => !prev);
      } else if (e.key === 'p' || e.key === 'P') {
        setIsAutopilotPanelOpen((prev) => !prev);
      } else if (e.key === 'y' || e.key === 'Y') {
        handleToggleReverseThrust();
      } else if (e.key === 'i' || e.key === 'I') {
        handleToggleAntiIce();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleToggleGear,
    handleStepFlaps,
    handleToggleWheelBrakes,
    handleExitReplay,
    handleToggleReverseThrust,
    handleToggleAntiIce,
  ]);

  const hasActiveMaps = Boolean(GOOGLE_MAPS_API_KEY) && !quotaExceeded;
  const showGoogleMapsBg = worldMapMode !== 'procedural' && bgMode === 'google_maps' && hasActiveMaps;
  const bgLabel = !hasActiveMaps
    ? '3D地球'
    : bgMode === 'globe_3d'
    ? '背景:3D地球'
    : mapLayer === '3d_hybrid'
    ? '背景:3D混合'
    : mapLayer === '3d_satellite'
    ? '背景:3D衛星'
    : '背景:2D衛星';

  const handleCycleBackground = useCallback(() => {
    if (!hasActiveMaps) {
      setBgMode('globe_3d');
      const activeMeta = effectiveMapConfigRef.current.activeMapMeta;
      showHudNotice(
        `🛰️ 全球開源衛星＋真實高程 3D 地形啟用中：${activeMeta.shortLabel}（免金鑰）`,
        'sky',
        2600
      );
      return;
    }
    if (bgMode === 'google_maps') {
      if (mapLayer === '3d_satellite') setMapLayer('3d_hybrid');
      else if (mapLayer === '3d_hybrid') setMapLayer('2d_hybrid');
      else setBgMode('globe_3d');
    } else {
      setBgMode('google_maps');
      setMapLayer('3d_satellite');
    }
  }, [hasActiveMaps, bgMode, mapLayer, showHudNotice]);

  const activeWeatherPresetMeta = WEATHER_PRESETS.find((p) => p.id === weatherState.preset);
  const weatherLabel =
    weatherState.precipitationType === 'storm'
      ? '氣象:雷暴'
      : weatherState.precipitationType === 'snow'
      ? '氣象:降雪'
      : weatherState.precipitationType === 'rain'
      ? '氣象:降雨'
      : `氣象:${activeWeatherPresetMeta?.shortLabel ?? '自訂'}`;

  const handleMap3DError = useCallback(() => {
    setMapLayer((prev) => {
      if (prev === '3d_hybrid' || prev === '3d_satellite') {
        showHudNotice('⚠️ 3D 衛星地圖無法載入，已自動切換 2D 混合衛星圖', 'amber', 4200);
        return '2d_hybrid';
      }
      return prev;
    });
  }, [showHudNotice]);

  const appTree = (
    <div
      onClick={() => {
        soundEngine.init();
        soundEngine.resume();
      }}
      className="fixed inset-0 w-full h-full overflow-hidden bg-zinc-950 touch-none select-none"
    >
      {/* Google Maps Platform Quota Notice Banner (Required for Demo Key) */}
      {quotaExceeded && (
        <div className="bg-amber-50 border-b border-amber-200 text-amber-900 px-4 py-2.5 text-xs md:text-sm text-center sticky top-0 z-50 shadow-sm">
          <span>
            Google Maps Platform quota reached. If you are the app owner, visit{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold text-amber-950 hover:text-amber-800"
            >
              maps developer site
            </a>{' '}
            for instructions to update your account.
          </span>
        </div>
      )}

      {/* Live GeoFS-style Photorealistic 3D / 2D Google Maps Background Layer */}
      {showGoogleMapsBg && (() => {
        const bgWx = computeWeatherShaderParams(weatherState, 0, flightState.altitudeMeters);
        const bgAtmo = computeAtmosphereLightingState({
          earthUp: { x: 0, y: 1, z: 0 },
          timeOfDay,
          cloudDensity: bgWx.cloudCoverage,
          overcastDim: bgWx.overcastDim,
          stormDarkness: bgWx.stormDarkness,
          snowCover: bgWx.snowCover,
          precipFogFactor: bgWx.precipFogFactor,
          lightningFlash: bgWx.lightningFlash,
          altitudeMeters: flightState.altitudeMeters,
          isMap3d: mapLayer !== '2d_hybrid',
        });
        const elevHint = elevTrackerRef.current?.getSurfaceVisualHint(
          flightState.latitude,
          flightState.longitude
        );
        const procSurf = elevHint
          ? null
          : sampleProceduralTerrainSurface(
              flightState.latitude,
              flightState.longitude,
              GLOBAL_AIRPORTS
            );
        const terrainContext = elevHint
          ? {
              elevationBand: elevHint.elevationBand,
              slopeDeg: elevHint.slopeDeg,
              terrainContrastBoost: elevHint.terrainContrastBoost,
              coastalMistFactor: elevHint.coastalMistFactor,
              alpineCrispFactor: elevHint.alpineCrispFactor,
            }
          : procSurf
          ? {
              elevationBand: procSurf.classification.band,
              slopeDeg: procSurf.classification.slopeDeg,
              terrainContrastBoost: Number(
                Math.min(1, procSurf.classification.reliefContrast).toFixed(3)
              ),
              coastalMistFactor:
                procSurf.classification.waterWeight > 0.35
                  ? 0.5
                  : procSurf.classification.beachWeight > 0.25
                  ? 0.28
                  : 0.04,
              alpineCrispFactor: procSurf.classification.alpineWeight,
            }
          : undefined;
        return (
          <MapErrorBoundary
            onError={() => {
              setBgMode('globe_3d');
              showHudNotice('⚠️ 衛星背景切換至 3D 地球圖層', 'amber', 3200);
            }}
          >
            <GoogleMapsBackground
              latitude={flightState.latitude}
              longitude={flightState.longitude}
              altitudeMeters={flightState.altitudeMeters}
              headingDeg={flightState.headingDeg}
              pitchDeg={flightState.pitchDeg}
              rollDeg={flightState.rollDeg}
              speedMs={flightState.speedKmh / 3.6}
              mapLayer={mapLayer}
              timeOfDay={timeOfDay}
              weatherAtmosphere={{
                ...bgWx,
                wetness: bgWx.wetness,
                hazeColorHex: bgAtmo.hazeColorHex,
              }}
              terrainContext={terrainContext}
              cameraPoseRef={map3dPoseRef}
              cameraSyncTickRef={map3dSyncTickRef}
              onMap3DError={handleMap3DError}
            />
          </MapErrorBoundary>
        );
      })()}

      {/* 3D WebGL Canvas Container */}
      <div ref={canvasMountRef} className="absolute inset-0 z-10 w-full h-full" />

      {/* Hide HUD, menus, Settings, diagnostics, and modals until boot completes AND satellite tiles are ready */}
      {isBootComplete && (
      <>
      {/* Standalone Top-Right Settings Button (safe-area aware, non-overlapping with hud-top-right) */}
      {softbodyBreakupEnabled && (
        <button
          type="button"
          data-testid="softbody-repair-btn"
          aria-label="一鍵修復機體"
          onClick={handleRepairAll}
          className={`fixed top-[max(0.5rem,env(safe-area-inset-top,0px))] right-[calc(max(0.5rem,env(safe-area-inset-right,0px))+4.75rem)] z-50 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-black shadow-lg backdrop-blur-sm active:scale-95 transition-all ${
            softbodyStatus.detachedCount > 0
              ? 'bg-red-950/92 hover:bg-red-900 border-red-400 text-red-100 animate-pulse'
              : softbodyStatus.hasDamage
              ? 'bg-amber-950/92 hover:bg-amber-900 border-amber-400 text-amber-100'
              : 'bg-slate-950/90 hover:bg-orange-950/90 border-orange-500/60 text-orange-200'
          }`}
        >
          <Wrench className="w-3.5 h-3.5" />
          <span>
            {softbodyStatus.hasDamage
              ? `Repair ${softbodyStatus.airframeHealthPct}%`
              : 'Repair / 一鍵修復'}
          </span>
        </button>
      )}

      <AirframeDamageHud
        status={softbodyStatus}
        onRepairAll={handleRepairAll}
        onQuickRefly={handleQuickRefly}
      />

      <button
        type="button"
        data-testid="settings-btn-top-right"
        aria-label="開啟設定"
        onClick={() => setIsSettingsOpen((v) => !v)}
        className="fixed top-[max(0.5rem,env(safe-area-inset-top,0px))] right-[max(0.5rem,env(safe-area-inset-right,0px))] z-50 flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-950/90 hover:bg-emerald-950/90 border border-emerald-500/60 text-emerald-300 text-xs font-black shadow-lg backdrop-blur-sm active:scale-95 transition-all"
      >
        <Settings className="w-3.5 h-3.5" />
        <span>設定</span>
      </button>

      <div
        data-testid="active-model-badge"
        className={`pointer-events-none fixed top-[calc(max(0.5rem,env(safe-area-inset-top,0px))+2.4rem)] right-[max(0.5rem,env(safe-area-inset-right,0px))] z-40 px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold tracking-tight shadow backdrop-blur-sm ${
          activeModelInfo.source === 'glb'
            ? 'bg-emerald-950/85 border-emerald-400/60 text-emerald-200'
            : 'bg-amber-950/85 border-amber-400/50 text-amber-200'
        }`}
      >
        {`MODEL: ${activeModelInfo.source === 'glb' ? `GLB (${activeModelInfo.label})` : `PROCEDURAL (${activeModelInfo.label})`} · ${activeModelInfo.meshes}M / ${activeModelInfo.vertices >= 1000 ? `${(activeModelInfo.vertices / 1000).toFixed(1)}k` : activeModelInfo.vertices}V`}
      </div>

      <SettingsPanel
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        qualityMode={qualityMode}
        effectiveQualityLevel={effectiveQualityLevel}
        onSelectQualityMode={handleSelectQualityMode}
        isMuted={isMuted}
        onToggleMute={handleToggleMute}
        audioVolume={audioVolume}
        onChangeVolume={handleChangeVolume}
        antiIceEnabled={antiIceEnabled}
        onToggleAntiIce={handleToggleAntiIce}
        icingLevel={flightState.icingLevel ?? 0}
        unlimitedLimits={unlimitedLimits}
        onToggleUnlimitedLimits={handleToggleUnlimitedLimits}
        softbodyBreakupEnabled={softbodyBreakupEnabled}
        onToggleSoftbodyBreakup={handleToggleSoftbodyBreakup}
        mapDiagnostics={mapDiagnostics}
        onSelectSatelliteAbMode={handleSelectSatelliteAbMode}
        onResetSatelliteAb={handleResetSatelliteAb}
        onReopenTutorial={handleReopenTutorial}
        worldMapMode={worldMapMode}
        proceduralSeed={proceduralSeed}
        proceduralStats={proceduralStats}
        onSelectWorldMapMode={handleSelectWorldMapMode}
        onApplyProceduralSeed={handleApplyProceduralSeed}
        onRegenerateProceduralSeed={handleRegenerateProceduralSeed}
        onRespawnProceduralRunway={handleRespawnProceduralRunway}
        onResetAllSettings={() => {
          handleSelectQualityMode('auto');
          if (!unlimitedLimits) handleToggleUnlimitedLimits();
          if (softbodyBreakupEnabled) handleToggleSoftbodyBreakup();
          handleResetSatelliteAb();
          if (antiIceEnabled) handleToggleAntiIce();
          showHudNotice('🔄 已重設系統設定為預設值', 'emerald', 2200);
        }}
      />

      {/* Fighter Jet Aviation HUD & MFD (includes embedded Tactical MiniMapRadar in unified top-left stack) */}
      <div className="absolute inset-0 z-20 pointer-events-none">
        <AviationHUD
          flight={flightState}
          targetDrone={activeTarget}
          targetDistance={targetDistance}
          targetScreenPos={targetScreenPos}
          navAirport={navAirport}
          credits={credits}
          score={score}
          cameraMode={cameraMode}
          weaponMode={weaponMode}
          cameraOrbitDeg={cameraOrbitDeg}
          sasEnabled={sasEnabled}
          stickSensitivity={stickSensitivity}
          aircraftId={currentAircraftId}
          hudNotice={hudNotice}
          achievementProgress={achievementProgress}
          activeAchievement={activeAchievement}
          onDismissAchievement={dismissActiveAchievement}
          cockpitOptics={cockpitOptics}
          destinationGuidance={destinationGuidance}
          faultSnapshot={faultSnapshot}
          unlimitedLimits={unlimitedLimits}
          onReturnToBase={handleReturnToBase}
          miniMapSlot={
            <MiniMapRadar
              flight={flightState}
              waypointRings={waypointRingsList}
              destinationGuidance={destinationGuidance}
              airspaceContacts={airspaceContacts}
              embedded
            />
          }
          aiRouteHud={
            activeFlightPlan && routeTelemetry
              ? {
                  destinationName: activeFlightPlan.destination.name,
                  phase: activeFlightPlan.phase,
                  statusLabel: routeTelemetry.statusLabel,
                  remainingDistanceMeters: routeTelemetry.remainingDistanceMeters,
                  etaSeconds: routeTelemetry.etaSeconds,
                  profileLabel: routeTelemetry.profileLabel,
                }
              : null
          }
        />
      </div>

      {/* Mobile Touch & Multi-Function Flight Controls */}
      <div className="absolute inset-0 z-30 pointer-events-none">
        <TouchFlightControls
          onInputsChange={(updater) => {
            const prevThrottle = inputsRef.current.throttle;
            const nextInputs = updater(inputsRef.current);
            inputsRef.current = nextInputs;
            const throttleDelta = nextInputs.throttle - prevThrottle;
            if (autopilotRef.current.enabled && autopilotRef.current.speedHold) {
              const decision = evaluateAutopilotManualOverride({
                enabled: autopilotRef.current.enabled,
                routeActive: autopilotRef.current.routeActive,
                pitchInput: 0,
                rollInput: 0,
                manualThrottleDelta: throttleDelta,
              });
              if (decision.releaseSpeedHold) {
                apManualSpeedOverrideRef.current = true;
                const nextAp: AutopilotState = { ...autopilotRef.current, speedHold: false };
                autopilotRef.current = nextAp;
                setAutopilotState(nextAp);
                showHudNotice('🎚️ 手動油門介入：已切換至手動推力控制', 'sky', 2400);
              }
            }
            if (Math.abs(inputsRef.current.throttle - lastCommandedThrottleRef.current) > 0.001) {
              lastCommandedThrottleRef.current = inputsRef.current.throttle;
              setThrottleDisplay(inputsRef.current.throttle);
            }
          }}
          onFireCannon={(firing) => {
            inputsRef.current.firingCannon = firing;
          }}
          onLaunchMissile={handleLaunchMissile}
          onDeployFlare={handleDeployFlare}
          onCycleTarget={handleCycleTarget}
          onSelectWeaponMode={setWeaponMode}
          weaponMode={weaponMode}
          flaresLeft={flightState.flaresLeft}
          missilesLeft={flightState.missilesLeft}
          throttleValue={throttleDisplay}
          engineN1={flightState.throttle}
          cameraMode={cameraMode}
          onSelectCameraMode={(m) => {
            if (m === 'flyby') {
              flybyLookRef.current = { yawOffset: 0, pitchOffset: 0 };
            }
            setCameraMode(m);
            flybyStationWorldRef.current = null;
          }}
          onToggleCamera={() => {
            const order: CameraViewMode[] = ['chase', 'cockpit', 'orbit', 'flyby'];
            const next = order[(order.indexOf(cameraModeRef.current) + 1) % order.length];
            if (next === 'flyby') {
              flybyLookRef.current = { yawOffset: 0, pitchOffset: 0 };
            }
            setCameraMode(next);
            flybyStationWorldRef.current = null;
          }}
          onResetCamera={handleResetCamera}
          onToggleAirbrake={() => {
            const next = !airbrakeActive;
            setAirbrakeActive(next);
            inputsRef.current.airbrake = next;
            soundEngine.playAirbrakeActuation(next);
          }}
          onLevelWings={handleLevelWings}
          onOpenHangar={() => setIsHangarOpen(true)}
          onOpenLauncher={() => setIsLauncherOpen(true)}
          onOpenNavMap={() => setIsNavMapOpen(true)}
          onOpenAutopilot={() => setIsAutopilotPanelOpen(true)}
          onToggleGear={handleToggleGear}
          onStepFlaps={handleStepFlaps}
          onToggleWheelBrakes={handleToggleWheelBrakes}
          gearDown={flightSurfaces.gearDown}
          flapsLevel={flightSurfaces.flapsLevel}
          wheelBrakes={flightSurfaces.wheelBrakes}
          isMuted={isMuted}
          onToggleMute={handleToggleMute}
          audioVolume={audioVolume}
          onChangeVolume={handleChangeVolume}
          antiIceEnabled={antiIceEnabled}
          onToggleAntiIce={handleToggleAntiIce}
          icingLevel={flightState.icingLevel ?? 0}
          airbrakeActive={airbrakeActive}
          stickSensitivity={stickSensitivity}
          onCycleSensitivity={handleCycleSensitivity}
          sasEnabled={sasEnabled}
          onToggleSas={handleToggleSas}
          pitchTrim={pitchTrim}
          onAdjustTrim={handleAdjustTrim}
          bgLabel={bgLabel}
          onCycleBackground={handleCycleBackground}
          weatherLabel={weatherLabel}
          onOpenWeather={() => setIsWeatherPanelOpen((v) => !v)}
          fdrBufferSec={fdrBufferSec}
          isReplayActive={isReplayActive}
          onOpenReplay={handleEnterReplay}
          aircraftId={currentAircraftId}
          reverseThrustActive={Boolean(flightState.reverseThrustActive)}
          onToggleReverseThrust={handleToggleReverseThrust}
          isMinimapOpen={isMinimapOpen}
          qualityMode={qualityMode}
          effectiveQualityLevel={effectiveQualityLevel}
          onSelectQualityMode={handleSelectQualityMode}
          mapDiagnostics={mapDiagnostics}
          onSelectSatelliteAbMode={handleSelectSatelliteAbMode}
          onResetSatelliteAb={handleResetSatelliteAb}
          onReopenTutorial={handleReopenTutorial}
          destinationGuidance={destinationGuidance}
          onSetDestination={handleSetDestination}
          onClearDestination={handleClearDestination}
          onNextWaypoint={handleNextWaypoint}
          approachGuidance={approachGuidance}
          faultSnapshot={faultSnapshot}
          onToggleFault={handleToggleFault}
          onRepairAll={handleRepairAll}
          unlimitedLimits={unlimitedLimits}
          onToggleUnlimitedLimits={handleToggleUnlimitedLimits}
          thermalTelemetry={{
            mach: flightState.mach,
            skinTempCelsius: flightState.skinTempCelsius ?? flightState.oatCelsius ?? 15,
            thermalLoadRatio: flightState.thermalLoadRatio ?? 0,
            thermalWarn: Boolean(flightState.thermalWarn),
          }}
          onToggleMinimap={() =>
            setIsMinimapOpen((v) => {
              const next = !v;
              if (next) {
                setMinimapBuildings([
                  ...dynamicBuildingsRef.current,
                  ...sceneryStreamerRef.current.getAllStreamedBuildings(),
                ]);
              }
              return next;
            })
          }
        />
      </div>

      {/* Lightweight Non-Blocking Step-by-Step Onboarding Tutorial */}
      <OnboardingTutorialCard
        isOpen={isTutorialOpen}
        stepIndex={tutorialStepIndex}
        onPrevStep={() => setTutorialStepIndex((idx) => clampTutorialStepIndex(idx - 1))}
        onNextStep={() => {
          const next = getNextTutorialStepIndex(tutorialStepIndex, ONBOARDING_TUTORIAL_STEPS.length);
          if (next.completed) {
            handleSkipOrFinishTutorial();
          } else {
            setTutorialStepIndex(next.nextIndex);
          }
        }}
        onSkipOrFinish={handleSkipOrFinishTutorial}
      />

      {/* On-Demand Toggleable Live Tactical Minimap (Default hidden, opened on user demand) */}
      {isMinimapOpen && !isReplayActive && (
        <LiveMinimapPanel
          flight={flightState}
          navAirport={navAirport}
          activeFlightPlan={activeFlightPlan}
          destinationGuidance={destinationGuidance}
          airspaceContacts={airspaceContacts}
          approachGuidance={approachGuidance}
          effectiveQualityLevel={effectiveQualityLevel}
          dynamicBuildings={minimapBuildings}
          streamedSectorCount={sceneryStatus?.cachedSectors ?? 0}
          autoEnhanceEnabled={autoMapEnhance}
          effectiveMapConfig={effectiveMapConfig}
          mapPrefs={mapSourcePrefs}
          mapFallbackNotice={mapFallbackNotice}
          onChangeMapPrefs={handleChangeMapPrefs}
          onResetMapPrefsToAuto={handleResetMapPrefsToAuto}
          onSelectNavAirport={(apt) => {
            setNavAirport(apt);
            navAirportRef.current = apt;
            setNavModalInitialIcao(apt.icao);
            const syncedTarget: ActiveDestinationTarget = {
              name: `${apt.icao} ${apt.city}`,
              lat: apt.lat,
              lon: apt.lon,
              icao: apt.icao,
              queryText: apt.icao,
            };
            activeDestinationRef.current = syncedTarget;
            const { lat: oLat, lon: oLon, headingDeg } = latestCoordsRef.current;
            const g = computeDestinationGuidance(oLat, oLon, headingDeg, syncedTarget);
            setDestinationGuidance(g);
            if (typeof window !== 'undefined') {
              (
                window as unknown as {
                  __flightDestGuidance?: DestinationGuidanceTelemetry | null;
                }
              ).__flightDestGuidance = g;
            }
            waypointCycleIdxRef.current = 0;
            showHudNotice(`🧭 小地圖設定目標航點：${apt.icao} ${apt.city}`, 'emerald', 2400);
          }}
          onOpenFullNavMap={(icao) => {
            if (icao) setNavModalInitialIcao(icao);
            setIsNavMapOpen(true);
          }}
          onClearDestination={handleClearDestination}
          onClose={() => setIsMinimapOpen(false)}
        />
      )}

      {/* Black-Box Flight Data Recorder (FDR) Replay Control Bar */}
      {isReplayActive && (
        <FlightDataRecorderBar
          isPlaying={replayPlaying}
          speed={replaySpeed}
          loop={replayLoop}
          cursorOffsetSec={replayCursorOffsetSec}
          durationSec={replayDurationSec}
          cameraSource={replayCameraSource}
          summary={fdrSummary}
          telemetrySeries={fdrTelemetrySeries}
          liveTelemetry={{
            altitudeMeters: flightState.altitudeMeters,
            speedKnots: flightState.speedKnots,
            mach: flightState.mach,
            gForce: flightState.gForce,
          }}
          onTogglePlay={() => {
            if (!replayPlayingRef.current && replayCursorSecRef.current >= replayEndSecRef.current - 0.02) {
              replayCursorSecRef.current = replayStartSecRef.current;
              setReplayCursorOffsetSec(0);
            }
            const next = !replayPlayingRef.current;
            replayPlayingRef.current = next;
            setReplayPlaying(next);
          }}
          onSeekOffset={handleSeekReplayOffset}
          onStepSec={handleStepReplaySec}
          onSelectSpeed={(s) => {
            replaySpeedRef.current = s;
            setReplaySpeed(s);
          }}
          onToggleLoop={() => {
            const next = !replayLoopRef.current;
            replayLoopRef.current = next;
            setReplayLoop(next);
          }}
          onToggleCameraSource={() => {
            const next: ReplayCameraSource =
              replayCameraSourceRef.current === 'recorded' ? 'free' : 'recorded';
            replayCameraSourceRef.current = next;
            setReplayCameraSource(next);
          }}
          onExitReplay={handleExitReplay}
          debriefReport={landingDebrief}
          onClearBuffer={handleClearFdrBuffer}
        />
      )}

      {/* Landing Grade & Flight Debrief Card (appears after touchdown, non-blocking, clear of throttle & toolbar) */}
      {!isReplayActive && landingDebrief && (
        <div className="fixed left-1/2 -translate-x-1/2 bottom-[max(8.5rem,calc(env(safe-area-inset-bottom,0px)+8rem))] sm:bottom-[152px] z-40 pointer-events-none">
          <LandingDebriefCard
            report={landingDebrief}
            onOpenReplay={handleEnterReplay}
            onDismiss={() => setLandingDebrief(null)}
          />
        </div>
      )}

      {/* Real-Time Weather & Atmospheric Shader Control Panel */}
      {isWeatherPanelOpen && (
        <WeatherControlPanel
          weather={weatherState}
          activeWindKnots={flightState.windSpeedKnots ?? 0}
          activeWindDeg={flightState.windDirectionDeg ?? 0}
          metarCode={activeMetar}
          activeWindGustKnots={flightState.windGustKnots}
          windShearIntensity={flightState.windShearIntensity}
          visibilityMeters={flightState.visibilityMeters}
          icingLevel={flightState.icingLevel}
          inIcingConditions={flightState.inIcingConditions}
          antiIceEnabled={antiIceEnabled}
          onToggleAntiIce={handleToggleAntiIce}
          onChange={setWeatherState}
          onReset={() => setWeatherState(DEFAULT_WEATHER_STATE)}
          onClose={() => setIsWeatherPanelOpen(false)}
        />
      )}

      {/* GeoFS Navigation Map Modal */}
      {isNavMapOpen && (
        <GeoFSNavMapModal
          currentLat={flightState.latitude}
          currentLon={flightState.longitude}
          hasMapsKey={hasActiveMaps}
          initialSelectedIcao={navModalInitialIcao || navAirport?.icao}
          effectiveMapConfig={effectiveMapConfig}
          mapPrefs={mapSourcePrefs}
          mapFallbackNotice={mapFallbackNotice}
          onChangeMapPrefs={handleChangeMapPrefs}
          onResetMapPrefsToAuto={handleResetMapPrefsToAuto}
          onSpawnAtRunway={handleTeleportRunway}
          onSpawnAtApproach={handleTeleportApproach}
          onSetNavWaypoint={(apt) => {
            setNavModalInitialIcao(apt.icao);
            handleSetNavWaypoint(apt);
          }}
          onClose={() => setIsNavMapOpen(false)}
        />
      )}

      {/* GeoFS Autopilot & AI Map / Flight Surfaces Panel */}
      {isAutopilotPanelOpen && (
        <AutopilotPanel
          aircraftId={currentAircraftId}
          autopilot={autopilotState}
          onUpdateAutopilot={(updater) =>
            setAutopilotState((prev) => {
              const next = updater(prev);
              if (next.speedHold && !prev.speedHold) {
                apManualSpeedOverrideRef.current = false;
              }
              if (next.enabled && !prev.enabled) {
                apManualSpeedOverrideRef.current = false;
              }
              autopilotRef.current = next;
              return next;
            })
          }
          surfaces={flightSurfaces}
          onToggleGear={handleToggleGear}
          onStepFlaps={handleStepFlaps}
          onToggleWheelBrakes={handleToggleWheelBrakes}
          timeOfDay={timeOfDay}
          onChangeTimeOfDay={setTimeOfDay}
          activeFlightPlan={activeFlightPlan}
          routeTelemetry={routeTelemetry}
          onLaunchAiRoute={handleLaunchAiRoute}
          onCancelAiRoute={handleCancelAiRoute}
          onOptimizeMapWithAi={handleOptimizeMapWithAi}
          onVisitOpen3dHk={handleVisitOpen3dHk}
          dynamicBuildingCount={dynamicBuildingCount}
          open3dHkStatus={open3dHkStatus}
          aiMapSummary={aiMapSummary}
          aiError={aiError}
          isPlanningRoute={isPlanningRoute}
          isOptimizingMap={isOptimizingMap}
          autoMapEnhance={autoMapEnhance}
          onToggleAutoMapEnhance={handleToggleAutoMapEnhance}
          sceneryStatus={sceneryStatus}
          effectiveMapConfig={effectiveMapConfig}
          mapPrefs={mapSourcePrefs}
          mapFallbackNotice={mapFallbackNotice}
          onChangeMapPrefs={handleChangeMapPrefs}
          onResetMapPrefsToAuto={handleResetMapPrefsToAuto}
          destinationGuidance={destinationGuidance}
          onSetDestination={handleSetDestination}
          onClearDestination={handleClearDestination}
          onNextWaypoint={handleNextWaypoint}
          approachGuidance={approachGuidance}
          onClose={() => setIsAutopilotPanelOpen(false)}
        />
      )}

      {/* Game Launcher Modal (遊戲開啟器) */}
      {isLauncherOpen && (
        <GameLauncherModal
          currentAircraftId={currentAircraftId}
          unlockedAircraftIds={unlockedAircraftIds}
          onSelectAircraft={handleSelectAircraft}
          effectiveMapConfig={effectiveMapConfig}
          mapPrefs={mapSourcePrefs}
          mapFallbackNotice={mapFallbackNotice}
          onChangeMapPrefs={handleChangeMapPrefs}
          onResetMapPrefsToAuto={handleResetMapPrefsToAuto}
          onLaunchFlight={(mode, difficulty) => {
            inputsRef.current.difficulty = difficulty;
            setIsLauncherOpen(false);
            soundEngine.init();
            soundEngine.resume();
            if (worldMapModeRef.current === 'procedural') {
              // Preserve highest priority for procedural runway coordinates so launcher never reverts to 3,801 m
              handleRespawnProceduralRunway();
              return;
            }
            if (mode === 'dogfight' && physicsRef.current && dronesRef.current.length > 0) {
              const target = dronesRef.current.find((d) => d.active) || dronesRef.current[0];
              const dPos = new THREE.Vector3(target.position.x, target.position.y, target.position.z);
              const normal = dPos.clone().normalize();
              const q = physicsRef.current.buildHeadingQuaternion(normal, 0, 0);
              const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
              physicsRef.current.position.copy(dPos).addScaledVector(fwd, -1200).normalize().multiplyScalar(dPos.length());
              physicsRef.current.rotation.copy(q);
              physicsRef.current.velocity.copy(fwd).multiplyScalar(230);
              physicsRef.current.isOnGround = false;
              physicsRef.current.gearDown = false;
              snapCameraRef.current = true;
              setFlightSurfaces({ gearDown: false, flapsLevel: 0, wheelBrakes: false });
            } else if (mode === 'rings_challenge' && physicsRef.current && ringsRef.current.length > 0) {
              const ring = ringsRef.current[0];
              const rPos = new THREE.Vector3(ring.position.x, ring.position.y, ring.position.z);
              const normal = rPos.clone().normalize();
              const q = physicsRef.current.buildHeadingQuaternion(normal, 0, 0);
              const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
              physicsRef.current.position.copy(rPos).addScaledVector(fwd, -900).normalize().multiplyScalar(rPos.length());
              physicsRef.current.rotation.copy(q);
              physicsRef.current.velocity.copy(fwd).multiplyScalar(240);
              physicsRef.current.isOnGround = false;
              physicsRef.current.gearDown = false;
              snapCameraRef.current = true;
              setFlightSurfaces({ gearDown: false, flapsLevel: 0, wheelBrakes: false });
            }
          }}
          onOpenHangar={() => {
            setIsLauncherOpen(false);
            setIsHangarOpen(true);
          }}
          isMuted={isMuted}
          onToggleMute={handleToggleMute}
          credits={credits}
          score={score}
        />
      )}

      {/* Hangar & Upgrade System Modal */}
      {isHangarOpen && (
        <HangarModal
          currentAircraftId={currentAircraftId}
          unlockedAircraftIds={unlockedAircraftIds}
          upgradesMap={upgradesMap}
          selectedPaintMap={selectedPaintMap}
          credits={credits}
          customGlbName={customGlbName}
          onUploadCustomGlb={handleUploadCustomGlb}
          onClearCustomGlb={() => switchAircraftInScene(currentAircraftId, selectedPaintMap[currentAircraftId] || 0)}
          onSelectAircraft={handleSelectAircraft}
          onUnlockAircraft={handleUnlockAircraft}
          onUpgradeAircraft={handleUpgradeAircraft}
          onSelectPaint={handleSelectPaint}
          onClose={() => setIsHangarOpen(false)}
        />
      )}
      </>
      )}
    </div>
  );

  return GOOGLE_MAPS_API_KEY ? (
    <APIProvider
      apiKey={GOOGLE_MAPS_API_KEY}
      libraries={['maps3d', 'marker', 'elevation']}
      language="zh-TW"
      region="TW"
      onError={() => {
        setBgMode('globe_3d');
      }}
    >
      {appTree}
    </APIProvider>
  ) : (
    appTree
  );
}
