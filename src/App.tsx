/**
 * 3D Earth Fighter Flight Simulator (GeoFS 1:1 Scale)
 * 3D 地球戰機飛行模擬器 - 1:1 等比例地球、F-16C 雷鳥、手勢鏡頭與多功控制
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as THREE from 'three';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  AIRCRAFT_REGISTRY,
  buildAircraftMesh,
  loadCustomGlbAircraft,
  createAircraftGroundShadow,
  AircraftMeshBundle,
} from './models/fighterJets';
import {
  createProceduralEarthTexture,
  createProceduralBumpTexture,
  createProceduralCloudsTexture,
  createAtmosphereGlowMesh,
  createSkyDomeMesh,
  createStarfield,
  createEarthAirSpaceEntities,
} from './models/earthAtmosphere';
import { GeoTerrainSystem } from './models/geoTerrainSystem';
import { VfxObjectPool, DynamicResolutionScaler } from './utils/performanceSystems';
import {
  FlightPhysics,
  EARTH_RADIUS,
  MIN_ALTITUDE,
  ATMOSPHERE_ALTITUDE_METERS,
} from './physics/flightModel';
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
import { AviationHUD, HudNotice } from './components/AviationHUD';
import { TouchFlightControls } from './components/TouchFlightControls';
import { HangarModal } from './components/HangarModal';
import { MiniMapRadar } from './components/MiniMapRadar';
import { soundEngine } from './audio/soundEffects';
import { downloadStandaloneHtml } from './utils/exportStandaloneHtml';
import { GameLauncherModal } from './components/GameLauncherModal';
import { GLOBAL_AIRPORTS } from './data/globalAirports';
import { buildGlobalAirportRunwayBundles, AirportRunwayBundle } from './models/runwayModel';
import { GeoFSNavMapModal } from './components/GeoFSNavMapModal';
import { AutopilotPanel } from './components/AutopilotPanel';
import {
  GoogleMapsBackground,
  GoogleMapBgLayer,
  Map3DCameraPose,
} from './components/GoogleMapsBackground';
import { AirportInfo, AutopilotState, FlightSurfaceControls } from './types/geofs';

const GOOGLE_MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement>(null);

  const [quotaExceeded, setQuotaExceeded] = useState(false);

  const [credits, setCredits] = useState<number>(() => {
    const saved = localStorage.getItem('sim_credits');
    return saved ? parseInt(saved, 10) : 1500;
  });

  const [score, setScore] = useState<number>(0);

  const [unlockedAircraftIds, setUnlockedAircraftIds] = useState<string[]>(() => {
    const saved = localStorage.getItem('sim_unlocked_jets');
    return saved ? JSON.parse(saved) : ['f16'];
  });

  const [currentAircraftId, setCurrentAircraftId] = useState<string>(() => {
    const saved = localStorage.getItem('sim_current_jet');
    return saved || 'f16';
  });

  const [upgradesMap, setUpgradesMap] = useState<Record<string, AircraftUpgradeLevel>>(() => {
    const saved = localStorage.getItem('sim_upgrades');
    return saved
      ? JSON.parse(saved)
      : {
          f16: { engine: 1, aerodynamics: 1, durability: 1, weapons: 1 },
          f22: { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 },
          su57: { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 },
          a10: { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 },
          darkstar: { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 },
        };
  });

  const [selectedPaintMap, setSelectedPaintMap] = useState<Record<string, number>>(() => {
    const saved = localStorage.getItem('sim_paints');
    return saved ? JSON.parse(saved) : { f16: 0, f22: 0, su57: 0, a10: 0, darkstar: 0 };
  });

  const [customGlbName, setCustomGlbName] = useState<string | null>(null);
  const [isHangarOpen, setIsHangarOpen] = useState(false);
  const [isLauncherOpen, setIsLauncherOpen] = useState<boolean>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('autostart') !== '1';
  });
  const [isNavMapOpen, setIsNavMapOpen] = useState(false);
  const [isAutopilotPanelOpen, setIsAutopilotPanelOpen] = useState(false);
  const [navAirport, setNavAirport] = useState<AirportInfo | null>(GLOBAL_AIRPORTS[0]);
  const [autopilotState, setAutopilotState] = useState<AutopilotState>({
    enabled: false,
    headingHold: false,
    targetHeadingDeg: 53,
    altitudeHold: false,
    targetAltitudeMeters: 3000,
    speedHold: false,
    targetSpeedKnots: 350,
  });
  const [flightSurfaces, setFlightSurfaces] = useState<FlightSurfaceControls>({
    flapsLevel: 0,
    gearDown: false,
    wheelBrakes: false,
  });
  const [timeOfDay, setTimeOfDay] = useState<'noon' | 'sunset' | 'night'>('noon');
  const [isMuted, setIsMuted] = useState(false);
  const [bgMode, setBgMode] = useState<'google_maps' | 'globe_3d'>(() =>
    GOOGLE_MAPS_API_KEY ? 'google_maps' : 'globe_3d'
  );
  const [mapLayer, setMapLayer] = useState<GoogleMapBgLayer>('3d_hybrid');
  const [cameraMode, setCameraMode] = useState<CameraViewMode>('chase');
  const [weaponMode, setWeaponMode] = useState<WeaponMode>('aim9');
  const [airbrakeActive, setAirbrakeActive] = useState(false);
  const [throttleDisplay, setThrottleDisplay] = useState(0.65);
  const [cameraOrbitDeg, setCameraOrbitDeg] = useState({ azimuth: 0, elevation: 9 });
  const [stickSensitivity, setStickSensitivity] = useState<StickSensitivity>('soft');
  const [sasEnabled, setSasEnabled] = useState(true);
  const [pitchTrim, setPitchTrim] = useState(0);
  const [hudNotice, setHudNotice] = useState<HudNotice | null>(null);
  const hudNoticeTimerRef = useRef<number | null>(null);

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
  });

  const [activeTarget, setActiveTarget] = useState<DroneTarget | null>(null);
  const [targetDistance, setTargetDistance] = useState<number | null>(null);
  const [droneTargetsList, setDroneTargetsList] = useState<DroneTarget[]>([]);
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
  });
  const preferredTargetIdRef = useRef<number | null>(null);

  const camOrbitRef = useRef({
    yawOffset: 0,
    pitchOffset: 0.16,
    distance: 34,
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

  const timeOfDayRef = useRef<'noon' | 'sunset' | 'night'>(timeOfDay);
  useEffect(() => {
    timeOfDayRef.current = timeOfDay;
  }, [timeOfDay]);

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
  useEffect(() => {
    autopilotRef.current = autopilotState;
  }, [autopilotState]);

  const physicsRef = useRef<FlightPhysics | null>(null);
  const jetBundleRef = useRef<AircraftMeshBundle | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const sunLightRef = useRef<THREE.DirectionalLight | null>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight | null>(null);
  const cloudsMeshRef = useRef<THREE.Mesh | null>(null);
  const airportBundlesRef = useRef<AirportRunwayBundle[]>([]);
  const flybyStationWorldRef = useRef<THREE.Vector3 | null>(null);
  const vfxPoolRef = useRef<VfxObjectPool | null>(null);
  const dronesRef = useRef<DroneTarget[]>([]);
  const ringsRef = useRef<WaypointRing[]>([]);
  const droneGroupRef = useRef<THREE.Group | null>(null);
  const ringGroupRef = useRef<THREE.Group | null>(null);
  const activeTargetRef = useRef<DroneTarget | null>(null);
  const lastTouchdownIdRef = useRef<number>(0);
  const prevLockedTargetIdRef = useRef<number | null>(null);
  const wasAboveKarmanRef = useRef<boolean>(false);

  useEffect(() => {
    localStorage.setItem('sim_credits', credits.toString());
  }, [credits]);

  useEffect(() => {
    localStorage.setItem('sim_unlocked_jets', JSON.stringify(unlockedAircraftIds));
  }, [unlockedAircraftIds]);

  useEffect(() => {
    localStorage.setItem('sim_current_jet', currentAircraftId);
  }, [currentAircraftId]);

  useEffect(() => {
    localStorage.setItem('sim_upgrades', JSON.stringify(upgradesMap));
  }, [upgradesMap]);

  useEffect(() => {
    localStorage.setItem('sim_paints', JSON.stringify(selectedPaintMap));
  }, [selectedPaintMap]);

  useEffect(() => {
    const handleQuota = () => setQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', handleQuota);
    return () => window.removeEventListener('gmp-quota-exceeded', handleQuota);
  }, []);

  const switchAircraftInScene = useCallback((jetId: string, paintIdx: number) => {
    if (!sceneRef.current || !physicsRef.current) return;
    const currentJet = AIRCRAFT_REGISTRY.find((a) => a.id === jetId) || AIRCRAFT_REGISTRY[0];
    const upgrades = upgradesMap[jetId] || { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 };

    physicsRef.current.setAircraft(currentJet, upgrades);

    if (jetBundleRef.current) {
      sceneRef.current.remove(jetBundleRef.current.group);
    }

    const newBundle = buildAircraftMesh(jetId, paintIdx);
    newBundle.updateGear(physicsRef.current.gearDeployProgress, 0);
    newBundle.setCockpitMode(cameraModeRef.current === 'cockpit');
    sceneRef.current.add(newBundle.group);
    jetBundleRef.current = newBundle;
    setCustomGlbName(null);
  }, [upgradesMap]);

  const handleUploadCustomGlb = useCallback(async (url: string, fileName: string) => {
    if (!sceneRef.current || !physicsRef.current) return;
    try {
      const customBundle = await loadCustomGlbAircraft(url);
      if (jetBundleRef.current) {
        sceneRef.current.remove(jetBundleRef.current.group);
      }
      customBundle.updateGear(physicsRef.current.gearDeployProgress, 0);
      customBundle.setCockpitMode(cameraModeRef.current === 'cockpit');
      sceneRef.current.add(customBundle.group);
      jetBundleRef.current = customBundle;
      setCustomGlbName(fileName);
    } catch {
      // Invalid GLB ignored safely
    }
  }, []);

  const handleResetCamera = useCallback(() => {
    camOrbitRef.current = {
      yawOffset: 0,
      pitchOffset: 0.16,
      distance: 34,
    };
    setCameraOrbitDeg({ azimuth: 0, elevation: 9 });
  }, []);

  // Single-mount Three.js Simulation (Floating Origin + 1:1 Earth Scale + GeoFS Drag Camera)
  useEffect(() => {
    const mountEl = canvasMountRef.current;
    if (!mountEl) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
      const gpu = String(gl.getParameter(param));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const afterDraw = isSoftwareGl
      ? (fn: FrameRequestCallback) => window.setTimeout(() => requestAnimationFrame(fn), 32)
      : (fn: FrameRequestCallback) => requestAnimationFrame(fn);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x3a7ec2, 0.0000042);
    sceneRef.current = scene;

    const camera = new THREE.PerspectiveCamera(
      65,
      window.innerWidth / window.innerHeight,
      0.5,
      25000000
    );

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      alpha: true,
      logarithmicDepthBuffer: true,
      powerPreference: 'high-performance',
    });
    renderer.setClearColor(0x000000, 0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    const resScaler = new DynamicResolutionScaler(renderer, isSoftwareGl);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.domElement.style.touchAction = 'none';

    mountEl.innerHTML = '';
    mountEl.appendChild(renderer.domElement);

    // Lighting
    const sunLight = new THREE.DirectionalLight(0xfffaed, 2.2);
    sunLight.position.set(800, 1200, 600);
    sunLightRef.current = sunLight;
    scene.add(sunLight);

    const hemiLight = new THREE.HemisphereLight(0x7dd3fc, 0x334155, 1.15);
    hemiLightRef.current = hemiLight;
    scene.add(hemiLight);

    const ambientFill = new THREE.AmbientLight(0xe2e8f0, 0.48);
    scene.add(ambientFill);

    // 0. Physical Rayleigh + Mie Atmospheric Scattering Sky Dome
    const skyDome = createSkyDomeMesh();
    scene.add(skyDome.mesh);

    // 1. 1:1 Global Earth Sphere (orbital view > 30 km toward 100 km Kármán line)
    const earthTexture = createProceduralEarthTexture();
    createProceduralBumpTexture();
    const earthMat = new THREE.MeshStandardMaterial({
      map: earthTexture,
      roughness: 0.65,
      metalness: 0.1,
      transparent: true,
      opacity: 1.0,
    });
    const earthMesh = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_RADIUS - 900, 192, 128),
      earthMat
    );
    earthMesh.name = 'planet_earth';
    earthMesh.frustumCulled = false;
    scene.add(earthMesh);

    // 1b. GeoTerrainSystem: Slippy Map Tiles (ArcGIS Satellite + Offline Fallback), Multi-LOD & InstancedMesh City Scenery
    const geoTerrain = new GeoTerrainSystem(
      GLOBAL_AIRPORTS,
      renderer.capabilities.getMaxAnisotropy()
    );
    scene.add(geoTerrain.group);

    // 1c. Real-World 1:1 Meter Airport Runways (InstancedMesh markings & lighting)
    const airportBundles = buildGlobalAirportRunwayBundles(GLOBAL_AIRPORTS);
    airportBundlesRef.current = airportBundles;
    for (const bundle of airportBundles) {
      bundle.group.frustumCulled = false;
      scene.add(bundle.group);
    }

    // 2. Stratospheric Cloud Layer (14 km AGL)
    const cloudsTexture = createProceduralCloudsTexture();
    const cloudsMat = new THREE.MeshStandardMaterial({
      map: cloudsTexture,
      transparent: true,
      opacity: 0.45,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const cloudsMesh = new THREE.Mesh(
      new THREE.SphereGeometry(EARTH_RADIUS + 14000, 64, 48),
      cloudsMat
    );
    cloudsMesh.frustumCulled = false;
    cloudsMeshRef.current = cloudsMesh;
    scene.add(cloudsMesh);

    // 3. Rayleigh Atmosphere Halo (exact 100 km Kármán Line boundary)
    const atmosphereMesh = createAtmosphereGlowMesh();
    scene.add(atmosphereMesh);

    // 4. Distant Cosmic Starfield
    const starfield = createStarfield();
    scene.add(starfield);

    // 5. 1:1 Meter Drones & Supersonic Waypoint Rings
    const { droneTargets, droneGroup, waypointRings, ringGroup } = createEarthAirSpaceEntities();
    dronesRef.current = droneTargets;
    ringsRef.current = waypointRings;
    droneGroupRef.current = droneGroup;
    ringGroupRef.current = ringGroup;
    setDroneTargetsList([...droneTargets]);
    setWaypointRingsList([...waypointRings]);
    scene.add(droneGroup);
    scene.add(ringGroup);

    // 6. Physics & Initial Fighter Jet
    const initId = currentAircraftId;
    const initialJet = AIRCRAFT_REGISTRY.find((a) => a.id === initId) || AIRCRAFT_REGISTRY[0];
    const initialUpgrades = upgradesMap[initId] || { engine: 1, aerodynamics: 1, durability: 1, weapons: 1 };
    const physics = new FlightPhysics(initialJet, initialUpgrades);
    physicsRef.current = physics;

    const initialPaintIdx = selectedPaintMap[initId] || 0;
    const jetBundle = buildAircraftMesh(initId, initialPaintIdx);
    jetBundle.setCockpitMode(cameraModeRef.current === 'cockpit');
    jetBundleRef.current = jetBundle;
    scene.add(jetBundle.group);

    // 6b. Soft Ground Contact Shadow projected flush onto runway / terrain beneath aircraft
    const groundShadow = createAircraftGroundShadow();
    scene.add(groundShadow.mesh);

    // Zero-GC VFX Object Pool (bullets, missiles, flares, explosions, smoke puffs & sonic shockwaves)
    const vfxPool = new VfxObjectPool(scene);
    vfxPoolRef.current = vfxPool;

    const _tmpDroneVec = new THREE.Vector3();
    const _tmpZeroVel = new THREE.Vector3(0, 0, 0);
    const _tmpTipPos = new THREE.Vector3();
    const _tmpHeadYaw = new THREE.Quaternion();
    const _tmpHeadPitch = new THREE.Quaternion();
    const _axisY = new THREE.Vector3(0, 1, 0);
    const _axisX = new THREE.Vector3(1, 0, 0);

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
      setDroneTargetsList([...dronesRef.current]);
    };

    // 7. GeoFS-style Touch/Mouse Drag Camera Orbit & Zoom Listeners on Canvas
    const domEl = renderer.domElement;
    let isDraggingMouse = false;
    let lastMouseX = 0;
    let lastMouseY = 0;
    let activeTouchId: number | null = null;
    let lastTouchX = 0;
    let lastTouchY = 0;
    let pinchStartDist = 0;
    let pinchStartZoom = 34;

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0 && e.button !== 2) return;
      isDraggingMouse = true;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
    };

    const onMouseMove = (e: MouseEvent) => {
      if (!isDraggingMouse) return;
      const dx = e.clientX - lastMouseX;
      const dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      camOrbitRef.current.yawOffset -= dx * 0.006;
      camOrbitRef.current.pitchOffset = Math.max(
        -1.25,
        Math.min(1.35, camOrbitRef.current.pitchOffset + dy * 0.005)
      );
    };

    const onMouseUp = () => {
      isDraggingMouse = false;
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      camOrbitRef.current.distance = Math.max(
        18,
        Math.min(150, camOrbitRef.current.distance + e.deltaY * 0.04)
      );
    };

    const onDblClick = () => {
      camOrbitRef.current = { yawOffset: 0, pitchOffset: 0.16, distance: 34 };
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.targetTouches.length === 1 && activeTouchId === null) {
        const t = e.targetTouches[0];
        activeTouchId = t.identifier;
        lastTouchX = t.clientX;
        lastTouchY = t.clientY;
      } else if (e.targetTouches.length === 2) {
        activeTouchId = null;
        const dx = e.targetTouches[0].clientX - e.targetTouches[1].clientX;
        const dy = e.targetTouches[0].clientY - e.targetTouches[1].clientY;
        pinchStartDist = Math.hypot(dx, dy);
        pinchStartZoom = camOrbitRef.current.distance;
      }
    };

    const onTouchMove = (e: TouchEvent) => {
      if (e.targetTouches.length === 1 && activeTouchId !== null) {
        for (let i = 0; i < e.targetTouches.length; i++) {
          const t = e.targetTouches[i];
          if (t.identifier === activeTouchId) {
            const dx = t.clientX - lastTouchX;
            const dy = t.clientY - lastTouchY;
            lastTouchX = t.clientX;
            lastTouchY = t.clientY;
            camOrbitRef.current.yawOffset -= dx * 0.007;
            camOrbitRef.current.pitchOffset = Math.max(
              -1.25,
              Math.min(1.35, camOrbitRef.current.pitchOffset + dy * 0.006)
            );
            break;
          }
        }
      } else if (e.targetTouches.length === 2 && pinchStartDist > 10) {
        const dx = e.targetTouches[0].clientX - e.targetTouches[1].clientX;
        const dy = e.targetTouches[0].clientY - e.targetTouches[1].clientY;
        const curDist = Math.hypot(dx, dy);
        const ratio = pinchStartDist / Math.max(curDist, 10);
        camOrbitRef.current.distance = Math.max(18, Math.min(150, pinchStartZoom * ratio));
      }
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (e.targetTouches.length === 0) {
        activeTouchId = null;
      }
    };

    domEl.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    domEl.addEventListener('wheel', onWheel, { passive: false });
    domEl.addEventListener('dblclick', onDblClick);
    domEl.addEventListener('touchstart', onTouchStart, { passive: true });
    domEl.addEventListener('touchmove', onTouchMove, { passive: true });
    domEl.addEventListener('touchend', onTouchEnd);

    // Scratch vectors inside animation loop
    const _camTarget = new THREE.Vector3();
    const _camPos = new THREE.Vector3();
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
    let cannonCooldown = 0;
    let disposed = false;
    let rafId = 0;
    let lastTime = performance.now();
    let hudUpdateCounter = 0;
    let contrailCounter = 0;

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      // 1. Update 6-DoF Spherical Flight Physics (match visible terrain system)
      const isMapBg = mapBgActiveRef.current;
      const isMap3d = isMapBg && mapLayerRef.current !== '2d_hybrid';
      physics.setProceduralTerrainEnabled(!isMap3d);

      const state = physics.update(dt, inputsRef.current, autopilotRef.current);
      const origin = physics.position;

      soundEngine.updateEngine(state.throttle, state.speedKmh / 2400);
      soundEngine.setStallAlarm(state.isStalled);

      if (state.justSonicBoom) {
        soundEngine.playSonicBoom();
        vfxPool.spawnShockwave(origin, origin, physics.rotation);
        showHudNotice('💥 SONIC BOOM! 突破音障 MACH 1.0+', 'sky', 3200);
      }
      if (state.touchdownEvent && state.touchdownEvent.id > lastTouchdownIdRef.current) {
        lastTouchdownIdRef.current = state.touchdownEvent.id;
        const td = state.touchdownEvent;
        if (td.grade === 'BUTTER') {
          setCredits((c) => c + 400);
          showHudNotice(`🧈 BUTTER LANDING! (${td.vsiFpm} fpm) · +$400`, 'emerald', 4000);
        } else if (td.grade === 'GOOD') {
          setCredits((c) => c + 200);
          showHudNotice(`🛬 GOOD LANDING! (${td.vsiFpm} fpm) · +$200`, 'sky', 3600);
        } else {
          showHudNotice(`⚠️ HARD LANDING! (${td.vsiFpm} fpm)`, 'amber', 3600);
        }
      }

      // 2. Position Globe, GeoTerrainSystem (Slippy Map + Multi-LOD), Clouds, Atmosphere & Runways via Floating Origin (-origin)
      const orbitalBlend = Math.max(0, Math.min(1, (state.altitudeMeters - 30000) / 40000));
      if (isMap3d) {
        // Google Maps 3D natively renders 3D terrain, buildings, airports, horizon sky & globe curvature
        earthMesh.visible = false;
        geoTerrain.update(state.latitude, state.longitude, origin, false);
        atmosphereMesh.visible = false;
        cloudsMesh.visible = false;
      } else if (isMapBg) {
        // Keep 2D Google Maps crisp below 30 km; blend 3D Earth & 100km atmosphere toward orbit
        earthMesh.visible = orbitalBlend > 0.02;
        earthMat.opacity = orbitalBlend * 0.94;
        geoTerrain.update(state.latitude, state.longitude, origin, false);
        atmosphereMesh.visible = orbitalBlend > 0.04;
        atmosphereMesh.userData.setOpacity?.(orbitalBlend * orbitalBlend);
        cloudsMesh.visible = orbitalBlend > 0.06;
        cloudsMat.opacity = orbitalBlend * 0.45;
      } else {
        earthMesh.visible = orbitalBlend > 0.02;
        earthMat.opacity = orbitalBlend;
        geoTerrain.update(state.latitude, state.longitude, origin, orbitalBlend < 0.85);
        atmosphereMesh.visible = true;
        atmosphereMesh.userData.setOpacity?.(1.0);
        cloudsMesh.visible = true;
        cloudsMat.opacity = 0.45;
      }

      earthMesh.position.set(-origin.x, -origin.y, -origin.z);
      atmosphereMesh.position.set(-origin.x, -origin.y, -origin.z);
      cloudsMesh.position.set(-origin.x, -origin.y, -origin.z);
      cloudsMesh.rotation.y += 0.00018 * dt;

      const horizonDistSq = (isMap3d ? 28000 : 260000) * (isMap3d ? 28000 : 260000);
      const showRunwaysIn3d = !isMap3d || state.altitudeMeters < 2800;
      for (const aptBundle of airportBundlesRef.current) {
        const dSq = aptBundle.worldCenter.distanceToSquared(origin);
        aptBundle.group.visible = showRunwaysIn3d && dSq < horizonDistSq;
        if (aptBundle.group.visible) {
          aptBundle.group.position.copy(aptBundle.worldCenter).sub(origin);
          const airfieldBase = aptBundle.group.getObjectByName('airfield_base');
          if (airfieldBase) {
            airfieldBase.visible = !isMap3d;
          }
        }
      }

      // 100 km Kármán atmosphere boundary notice
      const isAboveKarman = state.altitudeMeters >= ATMOSPHERE_ALTITUDE_METERS;
      if (isAboveKarman && !wasAboveKarmanRef.current) {
        wasAboveKarmanRef.current = true;
        showHudNotice('🌌 突破 100 km 卡門線大氣層邊界！進入太空軌道', 'sky', 3600);
      } else if (!isAboveKarman && wasAboveKarmanRef.current && state.altitudeMeters < ATMOSPHERE_ALTITUDE_METERS - 2500) {
        wasAboveKarmanRef.current = false;
        showHudNotice('☄️ 重返 100 km 大氣層內', 'amber', 2800);
      }

      // Dynamic solar direction, Rayleigh+Mie SkyDome & 100 km atmospheric space transition
      _earthUp.copy(origin).normalize();
      const starMat = starfield.material as THREE.PointsMaterial;
      const spaceRatio = Math.max(
        0,
        Math.min(1, (state.altitudeMeters - 15000) / (ATMOSPHERE_ALTITUDE_METERS - 15000))
      );
      if (timeOfDayRef.current === 'noon') {
        _sunDir.copy(_earthUp).multiplyScalar(0.85);
        _sunDir.x += 0.35;
        _sunDir.y += 0.1;
        _sunDir.z += 0.35;
        _sunDir.normalize();
        sunLight.position.copy(_sunDir).multiplyScalar(1000);
        starMat.opacity = isMap3d ? Math.max(0, (state.altitudeMeters - 38000) / 45000) * 0.9 : spaceRatio * 0.95;
        if (scene.fog instanceof THREE.FogExp2) {
          scene.fog.color.set('#3a7ec2');
          scene.fog.density = (isMap3d ? 0.0000004 : isMapBg ? 0.0000018 : 0.0000042) * (1 - spaceRatio * 0.96);
        }
      } else if (timeOfDayRef.current === 'sunset') {
        _sunDir.set(0.8, 0.12, -0.5).normalize();
        sunLight.position.copy(_sunDir).multiplyScalar(1000);
        starMat.opacity = isMap3d
          ? Math.max(0, (state.altitudeMeters - 30000) / 45000) * 0.9
          : Math.max(0.45, spaceRatio * 0.95);
        if (scene.fog instanceof THREE.FogExp2) {
          scene.fog.color.set('#b45339');
          scene.fog.density = (isMap3d ? 0.0000004 : isMapBg ? 0.0000016 : 0.0000038) * (1 - spaceRatio * 0.92);
        }
      } else {
        _sunDir.copy(_earthUp).multiplyScalar(-0.35).normalize();
        starMat.opacity = isMap3d ? Math.max(0.25, spaceRatio * 0.95) : 0.95;
        if (scene.fog instanceof THREE.FogExp2) {
          scene.fog.color.set('#020617');
          scene.fog.density = (isMap3d ? 0.0000004 : isMapBg ? 0.0000015 : 0.0000035) * (1 - spaceRatio * 0.9);
        }
      }
      skyDome.mesh.visible = !isMap3d;
      if (!isMap3d) {
        skyDome.update(
          _earthUp,
          _sunDir,
          state.altitudeMeters,
          timeOfDayRef.current,
          isMapBg && orbitalBlend < 0.85,
          now * 0.001
        );
      }

      // 3. Player Jet always sits at Floating Origin (0, 0, 0)
      if (jetBundleRef.current) {
        const { group, muzzleFlash, updateGear, updateExhaust, updateSurfaces } = jetBundleRef.current;
        group.position.set(0, 0, 0);
        group.quaternion.copy(physics.rotation);

        const speedMs = state.speedKmh / 3.6;
        const wheelSpinDelta = state.isOnGround ? (speedMs * dt) / 0.32 : 0;
        updateGear(state.gearDeployProgress, wheelSpinDelta);
        updateExhaust(state.throttle, state.mach, now * 0.001);
        updateSurfaces(
          inputsRef.current.pitch,
          inputsRef.current.roll,
          inputsRef.current.yaw,
          state.flapsLevel,
          inputsRef.current.airbrake,
          now * 0.001
        );

        muzzleFlash.intensity = Math.max(0, muzzleFlash.intensity - dt * 18);
      }

      // 3b. Project Ground Contact Shadow flush onto runway or sloped 3D terrain directly below wheels
      _groundNormal.copy(physics.lastGroundNormal);
      const slopeCos = Math.max(0.45, _groundNormal.dot(_earthUp));
      groundShadow.update(state.altitudeMeters);
      if (groundShadow.mesh.visible) {
        const dropAlongNormal = state.altitudeMeters * slopeCos + MIN_ALTITUDE - 0.04;
        groundShadow.mesh.position.copy(_groundNormal).multiplyScalar(-dropAlongNormal);
        _vForward.set(0, 0, -1).applyQuaternion(physics.rotation);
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
      _vForward.set(0, 0, -1).applyQuaternion(physics.rotation);
      _vUp.set(0, 1, 0).applyQuaternion(physics.rotation);
      _vRight.set(1, 0, 0).applyQuaternion(physics.rotation);

      if (inputsRef.current.firingCannon && physics.cannonAmmo > 0) {
        cannonCooldown -= dt;
        if (cannonCooldown <= 0) {
          cannonCooldown = 0.065;
          physics.cannonAmmo -= 1;
          soundEngine.playCannonBurst();
          if (jetBundleRef.current) {
            jetBundleRef.current.muzzleFlash.intensity = 4.0;
          }
          vfxPool.spawnBullet(origin, _vForward, physics.velocity, physics.rotation);
        }
      }

      // High-G / High-Altitude Wingtip Contrails (zero-GC pooled smoke puffs)
      contrailCounter++;
      if (
        !state.isOnGround &&
        contrailCounter % 3 === 0 &&
        (state.gForce > 4.2 || (state.altitudeMeters > 8000 && state.speedKnots > 220))
      ) {
        for (const side of [-4.8, 4.8]) {
          _tmpTipPos
            .copy(origin)
            .addScaledVector(_vRight, side)
            .addScaledVector(_vForward, -2.5);
          vfxPool.spawnSmokePuff(_tmpTipPos, origin, _tmpZeroVel, 0.42, 1.8, '#ffffff');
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
        }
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

      // 10. GeoFS Hand-Rotatable Camera Placement (Floating Origin: jet at (0,0,0))
      const mode = cameraModeRef.current;
      const { yawOffset, pitchOffset, distance } = camOrbitRef.current;

      if (mode === 'chase') {
        // Aircraft-relative directional basis rotated by user drag (azimuth & elevation)
        const effDist = state.isOnGround ? Math.max(16, distance * 0.72) : distance;
        const cosP = Math.cos(pitchOffset);
        const sinP = Math.sin(pitchOffset);
        const sinY = Math.sin(yawOffset);
        const cosY = Math.cos(yawOffset);

        _camPos
          .copy(_vForward).multiplyScalar(-cosP * cosY * effDist)
          .addScaledVector(_vRight, cosP * sinY * effDist)
          .addScaledVector(_vUp, sinP * effDist);

        // Keep chase camera strictly above the sloped ground plane so it never clips under hillsides/runways
        const minCamAboveSlope = -(state.altitudeMeters * slopeCos + MIN_ALTITUDE) + 0.85;
        const camGroundDot = _camPos.dot(_groundNormal);
        if (camGroundDot < minCamAboveSlope) {
          _camPos.addScaledVector(_groundNormal, minCamAboveSlope - camGroundDot);
        }

        camera.position.lerp(_camPos, 0.24);
        camera.up.copy(_vUp);
        _camTarget.copy(_vForward).multiplyScalar(18).addScaledVector(_vUp, state.isOnGround ? 0.55 : 1.5);
        camera.lookAt(_camTarget);
      } else if (mode === 'orbit') {
        // Horizon-level free spherical orbit (doesn't roll upside down with wings)
        _horizFwd.copy(_vForward).sub(_earthUp.clone().multiplyScalar(_vForward.dot(_earthUp)));
        if (_horizFwd.lengthSq() < 1e-5) _horizFwd.set(0, 0, -1);
        else _horizFwd.normalize();
        _horizRight.copy(_horizFwd).cross(_earthUp).normalize();

        const effDist = state.isOnGround ? Math.max(16, distance * 0.72) : distance;
        const cosP = Math.cos(pitchOffset);
        const sinP = Math.sin(pitchOffset);
        const sinY = Math.sin(yawOffset);
        const cosY = Math.cos(yawOffset);

        _camPos
          .copy(_horizFwd).multiplyScalar(-cosP * cosY * effDist)
          .addScaledVector(_horizRight, cosP * sinY * effDist)
          .addScaledVector(_earthUp, sinP * effDist);

        const minCamAboveSlope = -(state.altitudeMeters * slopeCos + MIN_ALTITUDE) + 0.75;
        const camGroundDot = _camPos.dot(_groundNormal);
        if (camGroundDot < minCamAboveSlope) {
          _camPos.addScaledVector(_groundNormal, minCamAboveSlope - camGroundDot);
        }

        camera.position.copy(_camPos);
        camera.up.copy(_earthUp);
        camera.lookAt(0, 0, 0);
      } else if (mode === 'cockpit') {
        // Pilot eye inside F-16 bubble canopy with mouse/touch head-look
        _camPos.copy(_vUp).multiplyScalar(1.05).addScaledVector(_vForward, 2.55);
        camera.position.copy(_camPos);

        _tmpHeadYaw.setFromAxisAngle(_axisY, -yawOffset);
        _tmpHeadPitch.setFromAxisAngle(_axisX, pitchOffset - 0.16);
        camera.quaternion.copy(physics.rotation).multiply(_tmpHeadYaw).multiply(_tmpHeadPitch);
      } else {
        // Fly-by tower/trackside camera: places static spot ahead-right of jet & tracks pass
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
        camera.position.copy(flybyStationWorldRef.current).sub(origin);
        camera.up.copy(_earthUp);
        camera.lookAt(0, 0, 0);
      }

      // Dynamic FOV Scaling with speed / Mach / afterburner (smooth speed-sense zoom)
      const abBoost = state.throttle > 0.85 ? (state.throttle - 0.85) * 26 : 0;
      const targetFov = mode === 'cockpit'
        ? 68 + Math.min(8, state.mach * 5)
        : THREE.MathUtils.clamp(62 + state.mach * 10.5 + abBoost, 62, 78);
      const nextFov = THREE.MathUtils.damp(camera.fov, targetFov, 4.5, dt);
      if (Math.abs(nextFov - camera.fov) > 0.05) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }

      // Subtle transonic aerodynamic buffet micro-shake (Mach 0.96 - 1.03; calms past supersonic)
      const buffetWindow = Math.max(0, 1 - Math.abs(state.mach - 0.995) / 0.045);
      if (buffetWindow > 0.05 && !state.isOnGround && mode !== 'flyby') {
        const amp = buffetWindow * 0.085;
        camera.position.addScaledVector(_vUp, Math.sin(now * 0.09) * amp);
        camera.position.addScaledVector(_vRight, Math.cos(now * 0.11) * amp);
      }

      // 10b. Sync Three.js camera pose -> Google Maps 3D (<Map3D>) at full double precision
      if (isMap3d) {
        _camWorldPos.copy(origin).add(camera.position);
        const camLen = _camWorldPos.length() || 1;
        _camUp.copy(_camWorldPos).divideScalar(camLen);

        const camLat = Math.asin(Math.max(-1, Math.min(1, _camUp.y))) * THREE.MathUtils.RAD2DEG;
        const camLng = Math.atan2(-_camUp.z, _camUp.x) * THREE.MathUtils.RAD2DEG;
        const camAltAgl = camLen - EARTH_RADIUS;

        // Match elevation of the closest airport within 75km (avoids wrong far-away airport bias & DEM near-clip voids)
        let localElev = navAirportRef.current?.elevationMeters ?? 25;
        let closestAptDistSq = 75000 * 75000;
        let foundNearApt = false;
        for (const aptBundle of airportBundlesRef.current) {
          const dSq = aptBundle.worldCenter.distanceToSquared(_camWorldPos);
          if (dSq < closestAptDistSq) {
            closestAptDistSq = dSq;
            localElev = aptBundle.airport.elevationMeters;
            foundNearApt = true;
          }
        }
        if (!foundNearApt) localElev = 25;
        const elevWeight = Math.max(0, Math.min(1, 1 - (camAltAgl - 800) / 4200));
        const minMap3dClearance = state.altitudeMeters < 24 ? 26 : 16;
        const camAltMsl = Math.max(localElev + minMap3dClearance, camAltAgl + localElev * elevWeight);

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
        map3dSyncTickRef.current?.();
      }

      // 11. Throttled React HUD Sync (~20Hz)
      hudUpdateCounter++;
      if (hudUpdateCounter % 3 === 0) {
        setFlightState(state);
        setActiveTarget(nearestDrone);
        setTargetDistance(nearestDrone ? minDist : null);
        setThrottleDisplay(state.throttle);
        setCameraOrbitDeg({
          azimuth: Math.round((yawOffset * THREE.MathUtils.RAD2DEG) % 360),
          elevation: Math.round(pitchOffset * THREE.MathUtils.RAD2DEG),
        });
        setCredits((c) => c + Math.round(state.speedKnots * 0.001));
      }

      skyDome.mesh.position.copy(camera.position);
      resScaler.sampleFrame(dt);
      renderer.render(scene, camera);
      rafId = afterDraw(tick);
    }

    rafId = afterDraw(tick);

    const handleResize = () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    };
    window.addEventListener('resize', handleResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      clearTimeout(rafId);
      window.removeEventListener('resize', handleResize);
      domEl.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      domEl.removeEventListener('wheel', onWheel);
      domEl.removeEventListener('dblclick', onDblClick);
      domEl.removeEventListener('touchstart', onTouchStart);
      domEl.removeEventListener('touchmove', onTouchMove);
      domEl.removeEventListener('touchend', onTouchEnd);
      geoTerrain.dispose();
      vfxPool.dispose();
      renderer.dispose();
    };
  }, []);

  // Missile Launch Action Handler (zero-GC pooled VFX)
  const handleLaunchMissile = useCallback(() => {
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

  const handleAdjustTrim = useCallback((delta: number | 'reset') => {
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
    soundEngine.init();
    soundEngine.resume();
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    soundEngine.setMuted(nextMuted);
  }, [isMuted]);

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

  useEffect(() => {
    if (!sunLightRef.current || !hemiLightRef.current) return;
    if (timeOfDay === 'noon') {
      sunLightRef.current.color.set('#fffaed');
      sunLightRef.current.intensity = 2.2;
      hemiLightRef.current.color.set('#38bdf8');
      hemiLightRef.current.groundColor.set('#020617');
      hemiLightRef.current.intensity = 0.9;
    } else if (timeOfDay === 'sunset') {
      sunLightRef.current.color.set('#ff7722');
      sunLightRef.current.intensity = 1.8;
      hemiLightRef.current.color.set('#fdba74');
      hemiLightRef.current.groundColor.set('#1e1b4b');
      hemiLightRef.current.intensity = 0.7;
    } else {
      sunLightRef.current.color.set('#4338ca');
      sunLightRef.current.intensity = 0.45;
      hemiLightRef.current.color.set('#1e293b');
      hemiLightRef.current.groundColor.set('#020617');
      hemiLightRef.current.intensity = 0.35;
    }
  }, [timeOfDay]);

  const handleTeleportRunway = useCallback((airport: AirportInfo) => {
    if (!physicsRef.current) return;
    physicsRef.current.spawnAtAirportRunway(airport);
    const snap = physicsRef.current.update(0.001, inputsRef.current, autopilotRef.current);
    setFlightState(snap);
    setNavAirport(airport);
    setFlightSurfaces({ gearDown: true, flapsLevel: 1, wheelBrakes: false });
    flybyStationWorldRef.current = null;
    setIsNavMapOpen(false);
  }, []);

  const handleTeleportApproach = useCallback((airport: AirportInfo) => {
    if (!physicsRef.current) return;
    physicsRef.current.spawnAtAirportApproach(airport);
    const snap = physicsRef.current.update(0.001, inputsRef.current, autopilotRef.current);
    setFlightState(snap);
    setNavAirport(airport);
    setFlightSurfaces({ gearDown: true, flapsLevel: 2, wheelBrakes: false });
    flybyStationWorldRef.current = null;
    setIsNavMapOpen(false);
  }, []);

  const handleSetNavWaypoint = useCallback((airport: AirportInfo) => {
    setNavAirport(airport);
    setIsNavMapOpen(false);
  }, []);

  const handleToggleGear = useCallback(() => {
    if (!physicsRef.current) return;
    const nextGear = physicsRef.current.toggleGear();
    setFlightSurfaces((prev) => ({ ...prev, gearDown: nextGear }));
  }, []);

  const handleStepFlaps = useCallback(() => {
    if (!physicsRef.current) return;
    const nextLevel = ((flightSurfaces.flapsLevel + 1) % 4) as 0 | 1 | 2 | 3;
    physicsRef.current.setFlaps(nextLevel);
    setFlightSurfaces((prev) => ({ ...prev, flapsLevel: nextLevel }));
  }, [flightSurfaces.flapsLevel]);

  const handleToggleWheelBrakes = useCallback(() => {
    if (!physicsRef.current) return;
    const nextBrakes = !flightSurfaces.wheelBrakes;
    physicsRef.current.setBrakes(nextBrakes);
    setFlightSurfaces((prev) => ({ ...prev, wheelBrakes: nextBrakes }));
  }, [flightSurfaces.wheelBrakes]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return;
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
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleToggleGear, handleStepFlaps, handleToggleWheelBrakes]);

  const hasActiveMaps = Boolean(GOOGLE_MAPS_API_KEY) && !quotaExceeded;
  const showGoogleMapsBg = bgMode === 'google_maps' && hasActiveMaps;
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
      return;
    }
    if (bgMode === 'google_maps') {
      if (mapLayer === '3d_hybrid') setMapLayer('3d_satellite');
      else if (mapLayer === '3d_satellite') setMapLayer('2d_hybrid');
      else setBgMode('globe_3d');
    } else {
      setBgMode('google_maps');
      setMapLayer('3d_hybrid');
    }
  }, [hasActiveMaps, bgMode, mapLayer]);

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
      className="relative w-screen h-screen overflow-hidden bg-zinc-950 touch-none select-none"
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
      {showGoogleMapsBg && (
        <GoogleMapsBackground
          latitude={flightState.latitude}
          longitude={flightState.longitude}
          altitudeMeters={flightState.altitudeMeters}
          headingDeg={flightState.headingDeg}
          mapLayer={mapLayer}
          cameraPoseRef={map3dPoseRef}
          cameraSyncTickRef={map3dSyncTickRef}
          onMap3DError={handleMap3DError}
        />
      )}

      {/* 3D WebGL Canvas Container */}
      <div ref={canvasMountRef} className="absolute inset-0 z-10 w-full h-full" />

      {/* Tactical MiniMap Radar */}
      <div className="absolute inset-0 z-20 pointer-events-none">
        <MiniMapRadar
          flight={flightState}
          droneTargets={droneTargetsList}
          waypointRings={waypointRingsList}
        />
      </div>

      {/* Fighter Jet Aviation HUD & MFD */}
      <div className="absolute inset-0 z-20 pointer-events-none">
        <AviationHUD
          flight={flightState}
          targetDrone={activeTarget}
          targetDistance={targetDistance}
          navAirport={navAirport}
          credits={credits}
          score={score}
          cameraMode={cameraMode}
          weaponMode={weaponMode}
          cameraOrbitDeg={cameraOrbitDeg}
          sasEnabled={sasEnabled}
          stickSensitivity={stickSensitivity}
          hudNotice={hudNotice}
        />
      </div>

      {/* Mobile Touch & Multi-Function Flight Controls */}
      <div className="absolute inset-0 z-20 pointer-events-none">
        <TouchFlightControls
          onInputsChange={(updater) => {
            inputsRef.current = updater(inputsRef.current);
            setThrottleDisplay(inputsRef.current.throttle);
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
          cameraMode={cameraMode}
          onSelectCameraMode={(m) => {
            setCameraMode(m);
            flybyStationWorldRef.current = null;
          }}
          onToggleCamera={() => {
            const order: CameraViewMode[] = ['chase', 'cockpit', 'orbit', 'flyby'];
            setCameraMode((prev) => order[(order.indexOf(prev) + 1) % order.length]);
            flybyStationWorldRef.current = null;
          }}
          onResetCamera={handleResetCamera}
          onToggleAirbrake={() => {
            const next = !airbrakeActive;
            setAirbrakeActive(next);
            inputsRef.current.airbrake = next;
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
          onExportStandalone={downloadStandaloneHtml}
          isMuted={isMuted}
          onToggleMute={handleToggleMute}
          airbrakeActive={airbrakeActive}
          stickSensitivity={stickSensitivity}
          onCycleSensitivity={handleCycleSensitivity}
          sasEnabled={sasEnabled}
          onToggleSas={handleToggleSas}
          pitchTrim={pitchTrim}
          onAdjustTrim={handleAdjustTrim}
          bgLabel={bgLabel}
          onCycleBackground={handleCycleBackground}
        />
      </div>

      {/* GeoFS Navigation Map Modal */}
      {isNavMapOpen && (
        <GeoFSNavMapModal
          currentLat={flightState.latitude}
          currentLon={flightState.longitude}
          hasMapsKey={hasActiveMaps}
          onSpawnAtRunway={handleTeleportRunway}
          onSpawnAtApproach={handleTeleportApproach}
          onSetNavWaypoint={handleSetNavWaypoint}
          onClose={() => setIsNavMapOpen(false)}
        />
      )}

      {/* GeoFS Autopilot & Flight Surfaces Panel */}
      {isAutopilotPanelOpen && (
        <AutopilotPanel
          autopilot={autopilotState}
          onUpdateAutopilot={setAutopilotState}
          surfaces={flightSurfaces}
          onToggleGear={handleToggleGear}
          onStepFlaps={handleStepFlaps}
          onToggleWheelBrakes={handleToggleWheelBrakes}
          timeOfDay={timeOfDay}
          onChangeTimeOfDay={setTimeOfDay}
          onClose={() => setIsAutopilotPanelOpen(false)}
        />
      )}

      {/* Game Launcher Modal (遊戲開啟器) */}
      {isLauncherOpen && (
        <GameLauncherModal
          currentAircraftId={currentAircraftId}
          unlockedAircraftIds={unlockedAircraftIds}
          onSelectAircraft={handleSelectAircraft}
          onLaunchFlight={(mode, difficulty) => {
            inputsRef.current.difficulty = difficulty;
            setIsLauncherOpen(false);
            soundEngine.init();
            soundEngine.resume();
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
              setFlightSurfaces({ gearDown: false, flapsLevel: 0, wheelBrakes: false });
            }
          }}
          onOpenHangar={() => {
            setIsLauncherOpen(false);
            setIsHangarOpen(true);
          }}
          onExportStandalone={downloadStandaloneHtml}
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
    </div>
  );

  return GOOGLE_MAPS_API_KEY ? (
    <APIProvider
      apiKey={GOOGLE_MAPS_API_KEY}
      libraries={['maps3d', 'marker']}
      language="zh-TW"
      region="TW"
    >
      {appTree}
    </APIProvider>
  ) : (
    appTree
  );
}
