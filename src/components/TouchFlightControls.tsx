import React, { useRef, useState, useEffect, useCallback, useMemo } from 'react';
import { CameraViewMode, FlightInputs, StickSensitivity, WeaponMode } from '../types/flight';
import { getAircraftProfile } from '../data/aircraftConfigs';
import {
  computeTouchLayoutMetrics,
  SafeAreaInsets,
  TOUCH_DEVICE_PRESETS,
  TouchDevicePresetId,
  ZERO_SAFE_AREA,
} from '../utils/touchDeviceLayout';
import {
  Crosshair,
  Rocket,
  Camera,
  Volume2,
  VolumeX,
  Compass,
  Wrench,
  Smartphone,
  Flame,
  RotateCcw,
  Target,
  ShieldCheck,
  CloudRain,
  Film,
  Map as MapIcon,
  SlidersHorizontal,
  Activity,
  BookOpen,
  AlertTriangle,
} from 'lucide-react';
import { QualitySettingMode, EffectiveQualityLevel } from '../utils/performanceSystems';
import {
  SatelliteAbBenchmarkSnapshot,
  SatelliteAbMode,
  loadSatelliteAbMode,
  readCustomSatelliteRuntimeConfig,
} from '../utils/satelliteAbBenchmark';
import { MapPerformanceDiagnostics } from '../models/geoTerrainSystem';
import { DestinationGuidanceBar } from './DestinationGuidanceBar';
import { DestinationGuidanceTelemetry } from '../utils/destinationGuidance';
import { ApproachGuidanceResult } from '../utils/airspaceApproach';
import { FaultSystemSnapshot, FaultToggles } from '../physics/faultSystem';

interface TouchFlightControlsProps {
  qualityMode?: QualitySettingMode;
  effectiveQualityLevel?: EffectiveQualityLevel;
  onSelectQualityMode?: (mode: QualitySettingMode) => void;
  mapDiagnostics?: MapPerformanceDiagnostics | null;
  onSelectSatelliteAbMode?: (mode: SatelliteAbMode) => void;
  onResetSatelliteAb?: () => void;
  onReopenTutorial?: () => void;
  destinationGuidance?: DestinationGuidanceTelemetry | null;
  onSetDestination?: (query: string) => { ok: boolean; error?: string };
  onClearDestination?: () => void;
  onNextWaypoint?: () => void;
  approachGuidance?: ApproachGuidanceResult | null;
  faultSnapshot?: FaultSystemSnapshot | null;
  onToggleFault?: (key: keyof FaultToggles) => void;
  onRepairAll?: () => void;
  thermalTelemetry?: {
    mach: number;
    skinTempCelsius: number;
    thermalLoadRatio: number;
    thermalWarn: boolean;
  } | null;
  onInputsChange: (inputs: (prev: FlightInputs) => FlightInputs) => void;
  onFireCannon: (firing: boolean) => void;
  onLaunchMissile: () => void;
  onDeployFlare: () => void;
  onCycleTarget: () => void;
  onSelectWeaponMode: (mode: WeaponMode) => void;
  weaponMode: WeaponMode;
  flaresLeft: number;
  missilesLeft: number;
  throttleValue: number;
  engineN1?: number;
  cameraMode: CameraViewMode;
  onSelectCameraMode: (mode: CameraViewMode) => void;
  onToggleCamera: () => void;
  onResetCamera: () => void;
  onToggleAirbrake: () => void;
  onLevelWings: () => void;
  onOpenHangar: () => void;
  onOpenLauncher: () => void;
  onOpenNavMap: () => void;
  onOpenAutopilot: () => void;
  onToggleGear: () => void;
  onStepFlaps: () => void;
  onToggleWheelBrakes: () => void;
  gearDown: boolean;
  flapsLevel: number;
  wheelBrakes: boolean;
  isMuted: boolean;
  onToggleMute: () => void;
  airbrakeActive: boolean;
  stickSensitivity: StickSensitivity;
  onCycleSensitivity: () => void;
  sasEnabled: boolean;
  onToggleSas: () => void;
  pitchTrim: number;
  onAdjustTrim: (delta: number | 'reset') => void;
  bgLabel: string;
  onCycleBackground: () => void;
  weatherLabel: string;
  onOpenWeather: () => void;
  fdrBufferSec: number;
  isReplayActive: boolean;
  onOpenReplay: () => void;
  aircraftId?: string;
  cobraMode?: boolean;
  onToggleCobra?: () => void;
  reverseThrustActive?: boolean;
  onToggleReverseThrust?: () => void;
  isMinimapOpen?: boolean;
  onToggleMinimap?: () => void;
  audioVolume?: number;
  onChangeVolume?: (volume: number) => void;
  antiIceEnabled?: boolean;
  onToggleAntiIce?: () => void;
  icingLevel?: number;
}

function measureCssSafeAreaInsets(): SafeAreaInsets {
  if (typeof document === 'undefined' || !document.body) {
    return ZERO_SAFE_AREA;
  }
  const probe = document.createElement('div');
  probe.style.position = 'fixed';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  probe.style.paddingTop = 'env(safe-area-inset-top, 0px)';
  probe.style.paddingRight = 'env(safe-area-inset-right, 0px)';
  probe.style.paddingBottom = 'env(safe-area-inset-bottom, 0px)';
  probe.style.paddingLeft = 'env(safe-area-inset-left, 0px)';
  document.body.appendChild(probe);
  const cs = window.getComputedStyle(probe);
  const insets: SafeAreaInsets = {
    top: parseFloat(cs.paddingTop) || 0,
    right: parseFloat(cs.paddingRight) || 0,
    bottom: parseFloat(cs.paddingBottom) || 0,
    left: parseFloat(cs.paddingLeft) || 0,
  };
  document.body.removeChild(probe);
  return insets;
}

export const TouchFlightControls: React.FC<TouchFlightControlsProps> = ({
  onInputsChange,
  onFireCannon,
  onLaunchMissile,
  onDeployFlare,
  onCycleTarget,
  onSelectWeaponMode,
  weaponMode,
  flaresLeft,
  missilesLeft,
  throttleValue,
  engineN1,
  cameraMode,
  onSelectCameraMode,
  onToggleCamera,
  onResetCamera,
  onToggleAirbrake,
  onLevelWings,
  onOpenHangar,
  onOpenLauncher,
  onOpenNavMap,
  onOpenAutopilot,
  onToggleGear,
  onStepFlaps,
  onToggleWheelBrakes,
  gearDown,
  flapsLevel,
  wheelBrakes,
  isMuted,
  onToggleMute,
  airbrakeActive,
  stickSensitivity,
  onCycleSensitivity,
  sasEnabled,
  onToggleSas,
  pitchTrim,
  onAdjustTrim,
  bgLabel,
  onCycleBackground,
  weatherLabel,
  onOpenWeather,
  fdrBufferSec,
  isReplayActive,
  onOpenReplay,
  aircraftId = 'f16',
  cobraMode = false,
  onToggleCobra,
  reverseThrustActive = false,
  onToggleReverseThrust,
  isMinimapOpen = false,
  onToggleMinimap,
  audioVolume = 0.8,
  onChangeVolume,
  antiIceEnabled = false,
  onToggleAntiIce,
  icingLevel = 0,
  qualityMode = 'auto',
  effectiveQualityLevel = 'HIGH',
  onSelectQualityMode,
  mapDiagnostics = null,
  onSelectSatelliteAbMode,
  onResetSatelliteAb,
  onReopenTutorial,
  destinationGuidance = null,
  onSetDestination,
  onClearDestination,
  onNextWaypoint,
  approachGuidance = null,
  faultSnapshot = null,
  onToggleFault,
  onRepairAll,
  thermalTelemetry = null,
}) => {
  const abSnapshot: SatelliteAbBenchmarkSnapshot = useMemo(() => {
    if (mapDiagnostics?.satelliteAb) return mapDiagnostics.satelliteAb;
    const customConfig = readCustomSatelliteRuntimeConfig();
    const fallbackMode = loadSatelliteAbMode();
    return {
      activeMode: fallbackMode,
      customConfig,
      builtin: {
        arm: 'builtin',
        successCount: 0,
        failureCount: 0,
        timeoutCount: 0,
        avgLoadMs: 0,
        lastLoadMs: 0,
        cacheHits: 0,
        cacheMisses: 0,
        cacheHitRatePct: 0,
        frameSamples: 0,
        avgFps: 0,
        low1Fps: 0,
        lastError: null,
      },
      customApi: {
        arm: 'custom_api',
        successCount: 0,
        failureCount: 0,
        timeoutCount: 0,
        avgLoadMs: 0,
        lastLoadMs: 0,
        cacheHits: 0,
        cacheMisses: 0,
        cacheHitRatePct: 0,
        frameSamples: 0,
        avgFps: 0,
        low1Fps: 0,
        lastError: customConfig.configError,
      },
      comparison: {
        ready: false,
        winner: null,
        summaryText: '請分別切換「內建衛星」與「自申請 API」飛行取樣以產生對比結論',
        canIsolateBuiltin: false,
      },
    };
  }, [mapDiagnostics]);
  const abCustomError =
    abSnapshot.activeMode === 'custom_api'
      ? abSnapshot.customConfig.configError || abSnapshot.customApi.lastError
      : abSnapshot.customConfig.configError;
  const aircraftProfile = getAircraftProfile(aircraftId);
  const isCivilian = Boolean(aircraftProfile.isCivilian);
  const hasWeapons =
    !isCivilian && (aircraftProfile.baseStats.cannonRate > 0 || aircraftProfile.baseStats.missileCount > 0);
  const hasAfterburner = aircraftProfile.hasAfterburner !== false;
  const hasThrustReverser = Boolean(aircraftProfile.hasThrustReverser);
  const joystickBaseRef = useRef<HTMLDivElement>(null);
  const [joystickPos, setJoystickPos] = useState({ x: 0, y: 0 });
  const [joystickActive, setJoystickActive] = useState(false);
  const joystickPointerId = useRef<number | null>(null);

  const throttleTrackRef = useRef<HTMLDivElement>(null);
  const [throttleVal, setThrottleVal] = useState(throttleValue);
  const [isDraggingThrottle, setIsDraggingThrottle] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [desktopPreviewMenuOpen, setDesktopPreviewMenuOpen] = useState(false);
  const [desktopQualityMenuOpen, setDesktopQualityMenuOpen] = useState(false);
  const [desktopFaultMenuOpen, setDesktopFaultMenuOpen] = useState(false);
  const [devicePreviewPreset, setDevicePreviewPreset] = useState<TouchDevicePresetId>('auto');
  const [viewportMetrics, setViewportMetrics] = useState(() => ({
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 720,
    hasCoarsePointer:
      typeof window !== 'undefined' && typeof window.matchMedia === 'function'
        ? window.matchMedia('(pointer: coarse)').matches
        : false,
    safeArea: ZERO_SAFE_AREA,
  }));

  const throttlePointerId = useRef<number | null>(null);
  const cannonPointerId = useRef<number | null>(null);
  const leftRudderPointerId = useRef<number | null>(null);
  const rightRudderPointerId = useRef<number | null>(null);
  const pressedKeysRef = useRef<Set<string>>(new Set());
  const [cannonPressed, setCannonPressed] = useState(false);

  useEffect(() => {
    const syncViewport = () => {
      setViewportMetrics({
        width: window.innerWidth,
        height: window.innerHeight,
        hasCoarsePointer:
          typeof window.matchMedia === 'function'
            ? window.matchMedia('(pointer: coarse)').matches
            : false,
        safeArea: measureCssSafeAreaInsets(),
      });
    };
    syncViewport();
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    return () => {
      window.removeEventListener('resize', syncViewport);
      window.removeEventListener('orientationchange', syncViewport);
    };
  }, []);

  const layoutMetrics = useMemo(
    () =>
      computeTouchLayoutMetrics({
        presetId: devicePreviewPreset,
        viewportWidth: viewportMetrics.width,
        viewportHeight: viewportMetrics.height,
        safeArea: viewportMetrics.safeArea,
        hasCoarsePointer: viewportMetrics.hasCoarsePointer,
      }),
    [devicePreviewPreset, viewportMetrics]
  );

  const activeDeviceKind = layoutMetrics.deviceKind;
  const activePresetMeta = useMemo(
    () =>
      TOUCH_DEVICE_PRESETS.find((p) => p.id === activeDeviceKind) ??
      TOUCH_DEVICE_PRESETS[0],
    [activeDeviceKind]
  );

  useEffect(() => {
    if (throttlePointerId.current === null) {
      setThrottleVal(throttleValue);
    }
  }, [throttleValue]);

  const setThrottlePreset = useCallback(
    (val: number) => {
      const clamped = Math.max(0, Math.min(1, val));
      setThrottleVal(clamped);
      onInputsChange((prev) => ({ ...prev, throttle: clamped }));
    },
    [onInputsChange]
  );

  const handleSelectDevicePreview = useCallback((nextId: TouchDevicePresetId) => {
    setDevicePreviewPreset(nextId);
    setDesktopPreviewMenuOpen(false);
    setDesktopQualityMenuOpen(false);
  }, []);

  const fireButtonAction = (e: React.PointerEvent<HTMLButtonElement>, action: () => void) => {
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.blur();
    action();
  };

  // Multi-touch independent Pointer Events for Joystick (allows simultaneous GUN / MSL / Throttle!)
  const updateJoystick = useCallback(
    (clientX: number, clientY: number) => {
      if (!joystickBaseRef.current) return;
      const rect = joystickBaseRef.current.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;

      // Dynamic radius based on element width so simulated & physical viewports feel identically smooth
      const maxRadius = Math.max(28, rect.width * 0.43);
      let dx = clientX - centerX;
      let dy = clientY - centerY;
      const distance = Math.hypot(dx, dy);

      if (distance > maxRadius) {
        dx = (dx / distance) * maxRadius;
        dy = (dy / distance) * maxRadius;
      }

      setJoystickPos({ x: dx, y: dy });

      const normRoll = dx / maxRadius;
      const normPitch = dy / maxRadius;

      onInputsChange((prev) => ({
        ...prev,
        roll: normRoll,
        pitch: normPitch,
      }));
    },
    [onInputsChange]
  );

  const handleJoystickPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (joystickPointerId.current !== null) return;
    joystickPointerId.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events without capture target
    }
    setJoystickActive(true);
    updateJoystick(e.clientX, e.clientY);
  };

  const handleJoystickPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joystickPointerId.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    updateJoystick(e.clientX, e.clientY);
  };

  const handleJoystickPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (joystickPointerId.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    joystickPointerId.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    setJoystickActive(false);
    setJoystickPos({ x: 0, y: 0 });
    onInputsChange((prev) => ({ ...prev, roll: 0, pitch: 0 }));
  };

  // Multi-touch independent Pointer Events for Throttle
  const updateThrottle = useCallback(
    (clientY: number) => {
      if (!throttleTrackRef.current) return;
      const rect = throttleTrackRef.current.getBoundingClientRect();
      const height = rect.height;
      const relY = Math.max(0, Math.min(height, clientY - rect.top));
      const clamped = Math.max(0.0, Math.min(1.0, 1.0 - relY / height));
      setThrottleVal(clamped);
      onInputsChange((prev) => ({ ...prev, throttle: clamped }));
    },
    [onInputsChange]
  );

  const handleThrottlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (throttlePointerId.current !== null) return;
    throttlePointerId.current = e.pointerId;
    setIsDraggingThrottle(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    updateThrottle(e.clientY);
  };

  const handleThrottlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (throttlePointerId.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    updateThrottle(e.clientY);
  };

  const handleThrottlePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (throttlePointerId.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    throttlePointerId.current = null;
    setIsDraggingThrottle(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
  };

  // Multi-touch independent Pointer Events for Cannon Hold Button
  const handleCannonPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    cannonPointerId.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    setCannonPressed(true);
    onFireCannon(true);
  };

  const handleCannonPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (cannonPointerId.current !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    cannonPointerId.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }
    setCannonPressed(false);
    onFireCannon(false);
  };

  // Concurrent Keyboard + Multi-Touch Axis Arbitration
  useEffect(() => {
    const syncKeyboardAxes = (changedCode: string) => {
      const keys = pressedKeysRef.current;
      const isPitchKey =
        changedCode === 'KeyW' ||
        changedCode === 'ArrowUp' ||
        changedCode === 'KeyS' ||
        changedCode === 'ArrowDown';
      const isRollKey =
        changedCode === 'KeyA' ||
        changedCode === 'ArrowLeft' ||
        changedCode === 'KeyD' ||
        changedCode === 'ArrowRight';
      const isYawKey = changedCode === 'KeyQ' || changedCode === 'KeyE';

      if (!isPitchKey && !isRollKey && !isYawKey) return;

      onInputsChange((prev) => {
        const next = { ...prev };
        if (isPitchKey && joystickPointerId.current === null) {
          const up = keys.has('KeyW') || keys.has('ArrowUp');
          const down = keys.has('KeyS') || keys.has('ArrowDown');
          next.pitch = (up ? 0.75 : 0) + (down ? -0.75 : 0);
        }
        if (isRollKey && joystickPointerId.current === null) {
          const right = keys.has('KeyD') || keys.has('ArrowRight');
          const left = keys.has('KeyA') || keys.has('ArrowLeft');
          next.roll = (right ? 0.75 : 0) + (left ? -0.75 : 0);
        }
        if (isYawKey && leftRudderPointerId.current === null && rightRudderPointerId.current === null) {
          const yawRight = keys.has('KeyE');
          const yawLeft = keys.has('KeyQ');
          next.yaw = (yawRight ? 0.85 : 0) + (yawLeft ? -0.85 : 0);
        }
        return next;
      });
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Tab') {
        e.preventDefault();
        onCycleTarget();
        return;
      }
      if (e.code === 'Space' || e.code === 'Enter') {
        e.preventDefault();
      }
      if (e.repeat) return;

      pressedKeysRef.current.add(e.code);
      syncKeyboardAxes(e.code);

      if (e.code === 'Space') {
        setCannonPressed(true);
        onFireCannon(true);
      } else if (e.code === 'Enter' || e.code === 'KeyJ') {
        onLaunchMissile();
      } else if (e.code === 'KeyX') {
        onDeployFlare();
      } else if (e.code === 'KeyC') {
        onToggleCamera();
      } else if (e.code === 'KeyR') {
        onResetCamera();
      } else if (e.code === 'KeyV') {
        onToggleAirbrake();
      } else if (e.code === 'KeyM' && onToggleMinimap) {
        onToggleMinimap();
      } else if (e.code === 'Digit1') {
        setThrottlePreset(0.0);
      } else if (e.code === 'Digit2') {
        setThrottlePreset(0.45);
      } else if (e.code === 'Digit3') {
        setThrottlePreset(0.75);
      } else if (e.code === 'Digit4') {
        setThrottlePreset(1.0);
      } else if (e.code === 'Equal' || e.code === 'NumpadAdd') {
        onInputsChange((p) => {
          const next = Math.min(1, Number((p.throttle + 0.06).toFixed(2)));
          setThrottleVal(next);
          return { ...p, throttle: next };
        });
      } else if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
        onInputsChange((p) => {
          const next = Math.max(0, Number((p.throttle - 0.06).toFixed(2)));
          setThrottleVal(next);
          return { ...p, throttle: next };
        });
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      pressedKeysRef.current.delete(e.code);
      syncKeyboardAxes(e.code);

      if (e.code === 'Space') {
        if (cannonPointerId.current === null) {
          setCannonPressed(false);
          onFireCannon(false);
        }
      }
    };

    const resetAllConcurrentInputs = () => {
      pressedKeysRef.current.clear();
      joystickPointerId.current = null;
      throttlePointerId.current = null;
      setIsDraggingThrottle(false);
      cannonPointerId.current = null;
      leftRudderPointerId.current = null;
      rightRudderPointerId.current = null;
      setJoystickActive(false);
      setJoystickPos({ x: 0, y: 0 });
      setCannonPressed(false);
      onFireCannon(false);
      onInputsChange((p) => ({ ...p, pitch: 0, roll: 0, yaw: 0 }));
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', resetAllConcurrentInputs);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', resetAllConcurrentInputs);
    };
  }, [
    onInputsChange,
    onFireCannon,
    onLaunchMissile,
    onDeployFlare,
    onCycleTarget,
    onToggleCamera,
    onResetCamera,
    onToggleAirbrake,
    onToggleMinimap,
    setThrottlePreset,
  ]);

  const sensLabel =
    stickSensitivity === 'soft' ? '柔和' : stickSensitivity === 'sport' ? '靈敏' : '標準';

  if (isReplayActive) {
    return null;
  }

  // Device-kind tailored Tailwind layout presets for crisp, non-overlapping thumb ergonomics
  const isIpad = activeDeviceKind === 'ipad';
  const isMindOne = activeDeviceKind === 'ikko_mindone';
  const isPhoneLandscape = activeDeviceKind === 'phone_landscape';
  const isDesktop = layoutMetrics.isDesktopFullDeck;

  const mobileBarWrapperPositionCls = isIpad
    ? 'flex left-1/2 bottom-[max(1.125rem,calc(env(safe-area-inset-bottom,0px)+0.75rem))] max-w-[calc(100%-340px)]'
    : isMindOne
    ? 'flex left-[42%] max-w-[144px]'
    : isPhoneLandscape
    ? 'flex left-[46.5%] max-w-[calc(100%-280px)]'
    : isDesktop
    ? 'hidden'
    : 'flex left-[43.5%] min-[430px]:left-1/2 max-w-[calc(100%-16px)]';

  const mobileBarSurfaceCls = isIpad
    ? 'flex-nowrap gap-1.5 px-2.5 py-1.5 w-auto'
    : isMindOne
    ? 'flex-wrap gap-0.5 px-1 py-0.5 w-[138px]'
    : isPhoneLandscape
    ? 'flex-nowrap gap-1 px-2 py-1 w-auto'
    : 'flex-wrap sm:flex-nowrap gap-1 md:gap-1.5 px-1 py-1 w-[156px] min-[400px]:w-[164px] sm:w-auto';

  const mobileBarBtnCls = isIpad
    ? 'min-h-[36px] px-2.5 py-1 text-[11px]'
    : isMindOne
    ? 'min-h-[24px] px-1 py-0.5 text-[8px]'
    : isPhoneLandscape
    ? 'min-h-[30px] px-2 py-1 text-[9.5px]'
    : 'min-h-[29px] sm:min-h-[34px] px-1 md:px-2 py-0.5 sm:py-1 text-[8.5px] md:text-[10px]';

  const leftClusterPosCls = isIpad
    ? 'left-[max(1.5rem,env(safe-area-inset-left,0px))] bottom-[max(1.125rem,calc(env(safe-area-inset-bottom,0px)+0.75rem))]'
    : isPhoneLandscape
    ? 'left-[max(0.75rem,env(safe-area-inset-left,0px))]'
    : isDesktop
    ? 'left-16 bottom-[max(1.25rem,calc(env(safe-area-inset-bottom,0px)+0.85rem))]'
    : 'left-[max(0.375rem,env(safe-area-inset-left,0px))]';

  const rudderBtnCls = isIpad
    ? 'min-h-[34px] px-2.5 py-1 text-[10px]'
    : isMindOne
    ? 'min-h-[24px] px-1.5 py-0.5 text-[8.5px]'
    : isPhoneLandscape
    ? 'min-h-[28px] px-2 py-0.5 text-[9.5px]'
    : isDesktop
    ? 'min-h-[32px] px-2.5 py-1 text-[10px]'
    : 'min-h-[28px] px-1.5 py-0.5 text-[9px]';

  const joystickSizeCls = isIpad
    ? 'w-28 h-28'
    : isMindOne
    ? 'w-[72px] h-[72px]'
    : isPhoneLandscape
    ? 'w-24 h-24'
    : isDesktop
    ? 'w-36 h-36'
    : 'w-[84px] h-[84px] min-[410px]:w-[94px] min-[410px]:h-[94px]';

  const joystickKnobCls = isIpad
    ? 'w-11 h-11'
    : isMindOne
    ? 'w-8 h-8'
    : isPhoneLandscape
    ? 'w-10 h-10'
    : isDesktop
    ? 'w-14 h-14'
    : 'w-10 h-10';

  const rightClusterPosCls = isIpad
    ? 'right-[max(1.5rem,env(safe-area-inset-right,0px))] bottom-[max(1.125rem,calc(env(safe-area-inset-bottom,0px)+0.75rem))] gap-2'
    : isMindOne
    ? 'right-[max(0.375rem,env(safe-area-inset-right,0px))] gap-1'
    : isPhoneLandscape
    ? 'right-[max(0.75rem,env(safe-area-inset-right,0px))] gap-1.5'
    : isDesktop
    ? 'right-4 bottom-[max(1.25rem,calc(env(safe-area-inset-bottom,0px)+0.85rem))] gap-2.5'
    : 'right-[max(0.375rem,env(safe-area-inset-right,0px))] gap-1';

  const rightActionGroupCls = isIpad || isPhoneLandscape
    ? 'flex flex-row gap-1.5 items-end'
    : isDesktop
    ? 'flex flex-col gap-2 items-end'
    : 'flex flex-col gap-1 items-end';

  const utilityWidthCls = isIpad
    ? 'w-[60px]'
    : isMindOne
    ? 'w-[68px]'
    : isPhoneLandscape
    ? 'w-[54px]'
    : isDesktop
    ? 'w-auto'
    : 'w-[52px]';

  const utilityBtnCls = isIpad
    ? 'min-h-[30px] px-1.5 py-1 text-[10px]'
    : isMindOne
    ? 'min-h-[22px] px-1 py-0.5 text-[8px]'
    : isPhoneLandscape
    ? 'min-h-[26px] px-1.5 py-0.5 text-[9px]'
    : isDesktop
    ? 'px-2.5 py-1 text-[10px]'
    : 'min-h-[26px] px-1 py-0.5 text-[8.5px]';

  const weaponBtnSizeCls = isIpad
    ? 'w-12 h-12'
    : isMindOne
    ? 'w-[34px] h-[34px]'
    : isPhoneLandscape
    ? 'w-[42px] h-[42px]'
    : isDesktop
    ? 'w-16 h-16'
    : 'w-[44px] h-[44px]';

  const detentBtnCls = isIpad
    ? 'min-h-[28px] px-1.5 py-1 text-[9px]'
    : isMindOne
    ? 'min-h-[20px] px-1 py-0.5 text-[7.5px]'
    : isPhoneLandscape
    ? 'min-h-[22px] px-1 py-0.5 text-[8px]'
    : isDesktop
    ? 'px-1.5 py-1 text-[8.5px]'
    : 'min-h-[24px] px-1 py-0.5 text-[8px]';

  const throttleTrackCls = isIpad
    ? 'w-12 h-36'
    : isMindOne
    ? 'w-8 h-[88px]'
    : isPhoneLandscape
    ? 'w-10 h-24'
    : isDesktop
    ? 'w-14 h-48'
    : 'w-9 h-[108px] min-[410px]:h-[118px]';

  return (
    <div className="absolute inset-0 z-30 pointer-events-none select-none touch-none">
      <div
        data-testid={layoutMetrics.isSimulated ? 'device-preview-frame' : undefined}
        data-device-kind={activeDeviceKind}
        className={
          layoutMetrics.isSimulated
            ? 'absolute left-1/2 top-1/2 pointer-events-none border-2 border-cyan-400/80 rounded-2xl shadow-[0_0_0_9999px_rgba(2,6,23,0.48),0_0_28px_rgba(34,211,238,0.28)] overflow-hidden'
            : 'absolute inset-0 pointer-events-none'
        }
        style={
          layoutMetrics.isSimulated
            ? {
                width: `${layoutMetrics.frameWidth}px`,
                height: `${layoutMetrics.frameHeight}px`,
                transform: `translate(-50%, -50%) scale(${layoutMetrics.frameScale})`,
                transformOrigin: 'center center',
              }
            : undefined
        }
      >
        {/* Active Simulated Device Preview Banner */}
        {layoutMetrics.isSimulated && (
          <div
            data-testid="device-preview-banner"
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute top-2 left-1/2 -translate-x-1/2 z-40 pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-950/92 border border-cyan-400/75 text-[10px] font-bold text-cyan-200 shadow-lg whitespace-nowrap"
          >
            <Smartphone className="w-3 h-3 text-cyan-400 shrink-0" />
            <span>
              預覽: {activePresetMeta.label} ({activePresetMeta.aspectLabel})
            </span>
            <button
              data-testid="device-preview-exit-btn"
              onClick={() => handleSelectDevicePreview('auto')}
              className="ml-1 px-1.5 py-0.5 rounded bg-cyan-400 text-slate-950 text-[9px] font-black hover:bg-cyan-300 active:scale-95"
            >
              恢復自動
            </button>
          </div>
        )}

        {/* Mobile / Tablet / Preview Compact Flight Bar + Anchored "更多" Popover (Flush Bottom Center) */}
        <div
          data-testid="mobile-flight-bar-wrapper"
          className={`${mobileBarWrapperPositionCls} flex-col items-center absolute bottom-[max(0.5rem,calc(env(safe-area-inset-bottom,0px)+0.4rem))] -translate-x-1/2 pointer-events-none ${
            moreMenuOpen ? 'z-50' : 'z-30'
          }`}
        >
          {moreMenuOpen && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={
                layoutMetrics.isSimulated
                  ? { maxHeight: `${layoutMetrics.moreMenuMaxHeight}px` }
                  : undefined
              }
              className={`pointer-events-auto mb-2 ${
                isMindOne ? 'w-[292px] p-2 gap-1.5' : 'w-[320px] p-2.5 gap-2'
              } max-w-[90vw] max-h-[calc(100dvh-108px)] overflow-y-auto bg-black/92 border border-emerald-500/50 rounded-xl shadow-2xl flex flex-col`}
            >
              {/* Multi-Device Layout Preview Switcher */}
              <div
                data-testid="device-preview-switcher-mobile"
                className="p-1.5 rounded-lg bg-slate-950/90 border border-cyan-500/40 flex flex-col gap-1"
              >
                <div className="flex items-center justify-between text-[10px] font-bold text-cyan-300">
                  <span className="flex items-center gap-1">
                    <Smartphone className="w-3 h-3 shrink-0" />
                    <span>裝置佈局預覽</span>
                  </span>
                  <span className="text-[9px] text-emerald-300/90">
                    目前: {activePresetMeta.shortLabel}
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {TOUCH_DEVICE_PRESETS.map((preset) => {
                    const isSelected = devicePreviewPreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        data-testid={`device-preset-btn-${preset.id}`}
                        onPointerDown={(e) => fireButtonAction(e, () => handleSelectDevicePreview(preset.id))}
                        title={preset.description}
                        className={`min-h-[26px] px-1 py-0.5 rounded text-[9px] font-bold border truncate ${
                          isSelected
                            ? 'bg-cyan-400 text-slate-950 border-cyan-200'
                            : 'bg-zinc-900 text-cyan-200 border-cyan-500/30'
                        }`}
                      >
                        {preset.shortLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Quality Preset Selector (AUTO / LOW / MED / HIGH) + Live Map Diagnostics */}
              <div
                data-testid="quality-settings-mobile"
                className="p-1.5 rounded-lg bg-slate-950/90 border border-emerald-500/40 flex flex-col gap-1.5"
              >
                <div className="flex items-center justify-between text-[10px] font-bold text-emerald-300">
                  <span className="flex items-center gap-1">
                    <SlidersHorizontal className="w-3 h-3 shrink-0" />
                    <span>畫質設定</span>
                  </span>
                  <span
                    data-testid="quality-effective-status-mobile"
                    className="text-[9px] text-amber-300 font-mono"
                  >
                    {qualityMode === 'auto'
                      ? `AUTO -> ${effectiveQualityLevel}`
                      : `手動 · ${effectiveQualityLevel}`}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {(
                    [
                      { id: 'auto', label: 'AUTO' },
                      { id: 'low', label: 'LOW' },
                      { id: 'med', label: 'MED' },
                      { id: 'high', label: 'HIGH' },
                    ] as { id: QualitySettingMode; label: string }[]
                  ).map((opt) => {
                    const isSelected = qualityMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        data-testid={`quality-btn-${opt.id}`}
                        onPointerDown={(e) =>
                          fireButtonAction(e, () => onSelectQualityMode?.(opt.id))
                        }
                        className={`min-h-[26px] px-1 py-0.5 rounded text-[9px] font-bold border transition-colors ${
                          isSelected
                            ? 'bg-emerald-400 text-slate-950 border-emerald-200'
                            : 'bg-zinc-900 text-emerald-200 border-emerald-500/35'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
                <div
                  data-testid="map-diagnostics-mobile"
                  className="px-1.5 py-1 rounded bg-black/70 border border-emerald-500/25 text-[9px] text-zinc-300 font-mono grid grid-cols-2 gap-x-2 gap-y-0.5"
                >
                  <div className="flex items-center gap-1 col-span-2 text-cyan-300 font-bold">
                    <Activity className="w-2.5 h-2.5 shrink-0" />
                    <span>地圖用量與耗時診斷</span>
                  </div>
                  <span className="truncate">
                    網格: {mapDiagnostics?.activeMeshCount ?? 50}塊 (內
                    {mapDiagnostics?.innerMeshCount ?? 25}/外
                    {mapDiagnostics?.outerMeshCount ?? 25})
                  </span>
                  <span className="truncate text-right tabular-nums">
                    快取: {mapDiagnostics?.cachedTiles ?? 0}/
                    {mapDiagnostics?.maxCacheSize ?? 80} (載:
                    {mapDiagnostics?.pendingTileLoads ?? 0})
                  </span>
                  <span className="truncate tabular-nums text-amber-300">
                    耗時: {(mapDiagnostics?.updateDurationMs ?? 0).toFixed(2)}ms (
                    {(mapDiagnostics?.updateTimeRatioPct ?? 0).toFixed(1)}%)
                  </span>
                  <span className="truncate text-right tabular-nums text-emerald-300">
                    {(mapDiagnostics?.throttledFramesCount ?? 0) > 0
                      ? '位移節流生效'
                      : '節流就緒'}{' '}
                    · 清:{mapDiagnostics?.evictedOutOfRangeCount ?? 0}張
                  </span>
                  {mapDiagnostics?.recentLogs && mapDiagnostics.recentLogs.length > 0 && (
                    <span className="col-span-2 truncate text-[8px] text-zinc-400">
                      日誌: {mapDiagnostics.recentLogs[mapDiagnostics.recentLogs.length - 1]}
                    </span>
                  )}
                </div>
                <div
                  data-testid="satellite-ab-panel-mobile"
                  className="px-1.5 py-1.5 rounded bg-black/75 border border-sky-500/30 text-[9px] font-mono text-zinc-200 flex flex-col gap-1"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-sky-300 font-bold">衛星圖磚 A/B 實測</span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        data-testid="ab-mode-builtin-mobile"
                        onPointerDown={(e) =>
                          fireButtonAction(e, () => onSelectSatelliteAbMode?.('builtin'))
                        }
                        className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${
                          abSnapshot.activeMode === 'builtin'
                            ? 'bg-sky-400 text-slate-950 border-sky-200'
                            : 'bg-zinc-900 text-sky-200 border-sky-500/35'
                        }`}
                      >
                        內建衛星
                      </button>
                      <button
                        type="button"
                        data-testid="ab-mode-custom-mobile"
                        onPointerDown={(e) =>
                          fireButtonAction(e, () => onSelectSatelliteAbMode?.('custom_api'))
                        }
                        className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${
                          abSnapshot.activeMode === 'custom_api'
                            ? 'bg-amber-400 text-slate-950 border-amber-200'
                            : 'bg-zinc-900 text-amber-200 border-amber-500/35'
                        }`}
                      >
                        自申請 API
                      </button>
                      <button
                        type="button"
                        data-testid="ab-reset-mobile"
                        onPointerDown={(e) =>
                          fireButtonAction(e, () => onResetSatelliteAb?.())
                        }
                        className="px-1.5 py-0.5 rounded border border-zinc-600 bg-zinc-900 text-zinc-300 text-[9px]"
                      >
                        重置
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1 text-[8px] tabular-nums">
                    <div className="p-1 rounded bg-slate-950/90 border border-sky-500/20">
                      <div className="text-sky-300 font-bold">內建衛星</div>
                      <div>
                        載入 {abSnapshot.builtin.avgLoadMs.toFixed(0)}ms · 錯/逾{' '}
                        {abSnapshot.builtin.failureCount}/{abSnapshot.builtin.timeoutCount}
                      </div>
                      <div>
                        命中 {abSnapshot.builtin.cacheHitRatePct.toFixed(0)}% · FPS{' '}
                        {abSnapshot.builtin.avgFps.toFixed(1)}/{abSnapshot.builtin.low1Fps.toFixed(1)}
                      </div>
                    </div>
                    <div className="p-1 rounded bg-slate-950/90 border border-amber-500/20">
                      <div className="text-amber-300 font-bold">自申請 API</div>
                      <div>
                        載入 {abSnapshot.customApi.avgLoadMs.toFixed(0)}ms · 錯/逾{' '}
                        {abSnapshot.customApi.failureCount}/{abSnapshot.customApi.timeoutCount}
                      </div>
                      <div>
                        命中 {abSnapshot.customApi.cacheHitRatePct.toFixed(0)}% · FPS{' '}
                        {abSnapshot.customApi.avgFps.toFixed(1)}/{abSnapshot.customApi.low1Fps.toFixed(1)}
                      </div>
                    </div>
                  </div>
                  <div className="text-[8px] text-emerald-300 truncate">
                    結論：{abSnapshot.comparison.summaryText}
                  </div>
                  {abCustomError && (
                    <div
                      data-testid="satellite-ab-custom-error-mobile"
                      className="px-1.5 py-1 rounded bg-amber-950/85 border border-amber-500/50 text-[8px] text-amber-200 leading-tight"
                    >
                      {abCustomError}
                    </div>
                  )}
                </div>
                {thermalTelemetry && (
                  <div
                    data-testid="mobile-aero-thermal-status"
                    className="px-1.5 py-1 rounded bg-black/70 border border-emerald-500/25 text-[9px] font-mono flex items-center justify-between gap-2 tabular-nums"
                  >
                    <span className="text-zinc-300 font-bold">
                      氣動熱 · M {thermalTelemetry.mach.toFixed(2)}
                    </span>
                    <span
                      className={
                        thermalTelemetry.thermalWarn
                          ? 'text-red-400 font-black animate-pulse'
                          : thermalTelemetry.thermalLoadRatio >= 0.55
                          ? 'text-amber-300 font-bold'
                          : 'text-cyan-300 font-bold'
                      }
                    >
                      蒙皮 {Math.round(thermalTelemetry.skinTempCelsius)}°C · 熱負荷{' '}
                      {Math.min(100, Math.round(thermalTelemetry.thermalLoadRatio * 100))}%
                    </span>
                  </div>
                )}
                {faultSnapshot && onToggleFault && onRepairAll && (
                  <div
                    data-testid="mobile-fault-controls"
                    className="p-1.5 rounded bg-black/75 border border-amber-500/35 space-y-1 text-[9px] font-mono"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-amber-300 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>故障模擬與維修</span>
                      </span>
                      <button
                        data-testid="btn-repair-all-mobile"
                        onPointerDown={(e) => fireButtonAction(e, onRepairAll)}
                        className="px-2 py-0.5 rounded bg-emerald-600 text-black font-black"
                      >
                        全面維修
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {([
                        { k: 'engineLimited', label: '單發受限' },
                        { k: 'flapsJammed', label: '襟翼卡滯' },
                        { k: 'gearStuck', label: '起落架鎖死' },
                        { k: 'hydraulicLag', label: '液壓遲緩' },
                      ] as const).map((item) => {
                        const active = faultSnapshot.toggles[item.k];
                        return (
                          <button
                            key={item.k}
                            data-testid={`fault-toggle-${item.k}-mobile`}
                            onPointerDown={(e) => fireButtonAction(e, () => onToggleFault(item.k))}
                            className={`py-1 rounded font-bold border ${
                              active
                                ? 'bg-red-600 text-white border-red-300'
                                : 'bg-zinc-900 text-zinc-300 border-zinc-700'
                            }`}
                          >
                            {item.label} {active ? 'ON' : 'OFF'}
                          </button>
                        );
                      })}
                    </div>
                    {faultSnapshot.landingAdvice && (
                      <div className="text-[8px] text-amber-200 leading-snug">
                        進場建議：{faultSnapshot.landingAdvice}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-1.5 flex-wrap">
                {(['chase', 'cockpit', 'orbit', 'flyby'] as CameraViewMode[]).map((mode) => (
                  <button
                    key={mode}
                    onPointerDown={(e) => fireButtonAction(e, () => onSelectCameraMode(mode))}
                    className={`min-h-[30px] px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase ${
                      cameraMode === mode
                        ? 'bg-emerald-400 text-black'
                        : 'bg-zinc-900 text-emerald-300 border border-emerald-500/30'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
                <button
                  onPointerDown={(e) => fireButtonAction(e, onResetCamera)}
                  className="min-h-[30px] flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-sky-950/90 text-sky-300 border border-sky-400/50"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>重設</span>
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                <button
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenLauncher();
                  }}
                  className="min-h-[32px] px-2 py-1 bg-emerald-950/90 border border-emerald-400 text-emerald-300 rounded-lg text-[10px] font-bold"
                >
                  開啟器
                </button>
                <button
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenNavMap();
                  }}
                  className="min-h-[32px] px-2 py-1 bg-teal-950/90 border border-teal-400 text-teal-300 rounded-lg text-[10px] font-bold"
                >
                  導航地圖
                </button>
                <button
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenAutopilot();
                  }}
                  className="min-h-[32px] px-2 py-1 bg-zinc-900 border border-emerald-500/40 text-emerald-300 rounded-lg text-[10px] font-bold"
                >
                  自駕 AP
                </button>
                <button
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onOpenHangar();
                  }}
                  className="min-h-[32px] px-2 py-1 bg-sky-950/90 border border-sky-400 text-sky-300 rounded-lg text-[10px] font-bold"
                >
                  機庫
                </button>
                <button
                  onPointerDown={(e) => fireButtonAction(e, onCycleBackground)}
                  className="min-h-[32px] px-2 py-1 bg-sky-950/90 border border-sky-400/50 text-sky-300 rounded-lg text-[10px] font-bold truncate"
                >
                  {bgLabel}
                </button>
                <button
                  onPointerDown={(e) => fireButtonAction(e, onCycleSensitivity)}
                  className="min-h-[32px] px-2 py-1 bg-zinc-900 border border-cyan-500/40 text-cyan-300 rounded-lg text-[10px] font-bold"
                >
                  手感:{sensLabel}
                </button>
                <button
                  onPointerDown={(e) => fireButtonAction(e, onToggleSas)}
                  className={`min-h-[32px] px-2 py-1 rounded-lg text-[10px] font-bold border ${
                    sasEnabled
                      ? 'bg-emerald-600/80 text-white border-emerald-400'
                      : 'bg-zinc-900 text-zinc-400 border-zinc-700'
                  }`}
                >
                  FBW
                </button>
                <button
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setMoreMenuOpen(false);
                    onToggleMute();
                  }}
                  className="min-h-[32px] px-2 py-1 bg-zinc-900 border border-emerald-500/40 text-emerald-300 rounded-lg text-[10px] font-bold flex items-center justify-center gap-1"
                >
                  {isMuted ? <VolumeX className="w-3 h-3 text-red-400" /> : <Volume2 className="w-3 h-3" />}
                  <span>{isMuted ? '靜音' : '音效'}</span>
                </button>
              </div>

              {(onToggleAntiIce || onChangeVolume) && (
                <div className="flex items-center justify-between gap-2 px-1.5 py-1 rounded-lg bg-zinc-900/85 border border-zinc-800">
                  {onToggleAntiIce && (
                    <button
                      data-testid="btn-anti-ice-mobile"
                      onPointerDown={(e) => fireButtonAction(e, onToggleAntiIce)}
                      className={`min-h-[28px] px-2 py-1 rounded-lg text-[10px] font-bold border shrink-0 ${
                        antiIceEnabled
                          ? 'bg-cyan-400 text-black border-cyan-200'
                          : icingLevel >= 0.15
                          ? 'bg-amber-950/90 text-amber-200 border-amber-400 animate-pulse'
                          : 'bg-zinc-950 text-cyan-300 border-cyan-500/40'
                      }`}
                    >
                      {antiIceEnabled
                        ? '防冰 ON'
                        : icingLevel >= 0.08
                        ? `除冰 ${Math.round(icingLevel * 100)}%`
                        : '防冰 (I)'}
                    </button>
                  )}
                  {onChangeVolume && (
                    <label className="flex items-center gap-1.5 flex-1 min-w-0 text-[10px] text-emerald-300 font-bold">
                      <span className="shrink-0">音量</span>
                      <input
                        data-testid="audio-volume-slider-mobile"
                        aria-label="主音量"
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={isMuted ? 0 : Math.round(audioVolume * 100)}
                        onPointerDown={(e) => e.stopPropagation()}
                        onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
                        className="w-full accent-emerald-400 cursor-pointer"
                      />
                      <span className="w-7 text-right tabular-nums shrink-0">
                        {isMuted ? 0 : Math.round(audioVolume * 100)}%
                      </span>
                    </label>
                  )}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {hasWeapons &&
                    (['cannon', 'aim9', 'bvr'] as WeaponMode[]).map((w) => (
                      <button
                        key={w}
                        onPointerDown={(e) => fireButtonAction(e, () => onSelectWeaponMode(w))}
                        className={`min-h-[28px] px-2.5 py-1 rounded-lg text-[10px] font-bold uppercase whitespace-nowrap ${
                          weaponMode === w
                            ? 'bg-amber-400 text-black'
                            : 'bg-zinc-900 text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {w === 'cannon' ? '機砲' : w === 'aim9' ? 'AIM-9' : 'BVR'}
                      </button>
                    ))}
                  {aircraftId === 'su57' && onToggleCobra && (
                    <button
                      data-testid="btn-cobra-mobile"
                      onPointerDown={(e) => fireButtonAction(e, onToggleCobra)}
                      className={`min-h-[28px] px-2 py-1 rounded-lg text-[10px] font-bold border whitespace-nowrap ${
                        cobraMode
                          ? 'bg-fuchsia-500 text-white border-fuchsia-300'
                          : 'bg-zinc-900 text-fuchsia-300 border-fuchsia-500/40'
                      }`}
                    >
                      眼鏡蛇
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    data-testid="weather-toggle-btn-mobile"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onOpenWeather();
                    }}
                    className="min-h-[28px] px-2 py-1 bg-sky-950/90 border border-sky-400/60 text-sky-300 rounded-lg text-[10px] font-bold flex items-center gap-1 whitespace-nowrap"
                  >
                    <CloudRain className="w-3 h-3 shrink-0" />
                    <span>{weatherLabel}</span>
                  </button>
                  <button
                    data-testid="fdr-toggle-btn-mobile"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      onOpenReplay();
                    }}
                    className="min-h-[28px] px-2 py-1 bg-amber-950/90 border border-amber-400/65 text-amber-300 rounded-lg text-[10px] font-bold flex items-center gap-1 tabular-nums whitespace-nowrap"
                  >
                    <Film className="w-3 h-3 shrink-0" />
                    <span>黑盒子 {Math.min(60, Math.round(fdrBufferSec))}s</span>
                  </button>
                  {onToggleMinimap && (
                    <button
                      data-testid="minimap-toggle-btn-mobile-more"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onToggleMinimap();
                      }}
                      className={`min-h-[28px] px-2 py-1 rounded-lg text-[10px] font-bold border flex items-center gap-1 whitespace-nowrap ${
                        isMinimapOpen
                          ? 'bg-emerald-400 text-black border-emerald-200'
                          : 'bg-teal-950/90 border-teal-400/65 text-teal-200'
                      }`}
                    >
                      <MapIcon className="w-3 h-3 shrink-0" />
                      <span>小地圖</span>
                    </button>
                  )}
                  {onReopenTutorial && (
                    <button
                      data-testid="btn-reopen-tutorial-mobile"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onReopenTutorial();
                      }}
                      className="min-h-[28px] px-2 py-1 bg-emerald-950/90 border border-emerald-400/65 text-emerald-200 rounded-lg text-[10px] font-bold flex items-center gap-1 whitespace-nowrap"
                    >
                      <BookOpen className="w-3 h-3 shrink-0" />
                      <span>新手教學</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {!moreMenuOpen && onSetDestination && onClearDestination && (
            <div className="mb-1">
              <DestinationGuidanceBar
                variant="mobile_bar"
                guidance={destinationGuidance}
                onSetDestination={onSetDestination}
                onClearDestination={onClearDestination}
                onNextWaypoint={onNextWaypoint}
                approachGuidance={approachGuidance}
              />
            </div>
          )}

          <div
            data-testid="mobile-flight-bar"
            onPointerDown={(e) => e.stopPropagation()}
            className={`pointer-events-auto flex items-center justify-center ${mobileBarSurfaceCls} bg-black/82 border border-emerald-500/45 rounded-xl shadow-lg whitespace-nowrap max-w-full`}
          >
            <button
              onPointerDown={(e) => fireButtonAction(e, onToggleGear)}
              className={`${mobileBarBtnCls} rounded-lg font-bold border active:scale-95 ${
                gearDown
                  ? 'bg-emerald-600 text-black border-emerald-400'
                  : 'bg-zinc-900 text-zinc-300 border-zinc-700'
              }`}
            >
              輪{gearDown ? 'DN' : 'UP'}
            </button>
            <button
              onPointerDown={(e) => fireButtonAction(e, onStepFlaps)}
              className={`${mobileBarBtnCls} rounded-lg font-bold bg-zinc-900 text-emerald-300 border border-emerald-500/40 active:scale-95`}
            >
              襟{flapsLevel * 15}°
            </button>
            <button
              onPointerDown={(e) => fireButtonAction(e, onToggleWheelBrakes)}
              className={`${mobileBarBtnCls} rounded-lg font-bold border active:scale-95 ${
                wheelBrakes
                  ? 'bg-red-600 text-white border-red-400'
                  : 'bg-zinc-900 text-zinc-400 border-zinc-700'
              }`}
            >
              煞{wheelBrakes ? 'ON' : 'OFF'}
            </button>
            <button
              onPointerDown={(e) => fireButtonAction(e, onToggleCamera)}
              className={`${mobileBarBtnCls} rounded-lg font-bold uppercase bg-zinc-900 text-sky-300 border border-sky-400/40 active:scale-95`}
            >
              {cameraMode}
            </button>
            <button
              onPointerDown={(e) => fireButtonAction(e, onLevelWings)}
              className={`${mobileBarBtnCls} rounded-lg font-bold bg-zinc-900 text-emerald-300 border border-emerald-500/40 active:scale-95`}
            >
              改平
            </button>
            {onToggleMinimap && (
              <button
                data-testid="minimap-toggle-btn-mobile"
                onPointerDown={(e) => fireButtonAction(e, onToggleMinimap)}
                className={`${mobileBarBtnCls} rounded-lg font-bold border active:scale-95 flex items-center gap-0.5 ${
                  isMinimapOpen
                    ? 'bg-emerald-400 text-black border-emerald-200'
                    : 'bg-teal-950/90 text-teal-200 border-teal-400/55'
                }`}
              >
                <MapIcon className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                <span>圖</span>
              </button>
            )}
            <button
              data-testid="btn-mobile-more"
              onPointerDown={(e) => fireButtonAction(e, () => setMoreMenuOpen((v) => !v))}
              className={`${mobileBarBtnCls} rounded-lg font-bold border active:scale-95 ${
                moreMenuOpen
                  ? 'bg-emerald-400 text-black border-emerald-300'
                  : 'bg-emerald-950/90 text-emerald-300 border-emerald-400/60'
              }`}
            >
              更多{moreMenuOpen ? '▾' : '▴'}
            </button>
          </div>
        </div>

        {/* Bottom Center Multi-Function Control Deck (Large Desktop >=1200x641 in auto mode) */}
        <div
          data-testid="desktop-control-deck"
          className={`${
            isDesktop ? 'flex' : 'hidden'
          } absolute bottom-[max(1.25rem,calc(env(safe-area-inset-bottom,0px)+1rem))] left-1/2 -translate-x-1/2 w-max flex-col items-center gap-1.5 pointer-events-none z-30 max-w-[calc(100vw-360px)]`}
        >
          {desktopFaultMenuOpen && faultSnapshot && onToggleFault && onRepairAll && (
            <div
              data-testid="desktop-fault-popover"
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto mb-1 p-2.5 rounded-xl bg-slate-950/95 border border-amber-400/60 shadow-2xl space-y-2 min-w-[330px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>故障模擬與結構／熱負荷狀態</span>
                </span>
                <button
                  data-testid="btn-repair-all-desktop"
                  onClick={() => onRepairAll()}
                  className="px-2 py-0.5 rounded bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-[10px] font-black"
                >
                  一鍵全面維修
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {([
                  { k: 'engineLimited', label: '單發受限' },
                  { k: 'flapsJammed', label: '襟翼卡滯' },
                  { k: 'gearStuck', label: '起落架故障' },
                  { k: 'hydraulicLag', label: '液壓遲緩' },
                ] as const).map((item) => {
                  const active = faultSnapshot.toggles[item.k];
                  return (
                    <button
                      key={item.k}
                      data-testid={`fault-toggle-${item.k}-desktop`}
                      onClick={() => onToggleFault(item.k)}
                      className={`px-2 py-1 rounded text-[10px] font-bold border transition-colors ${
                        active
                          ? 'bg-red-600 text-white border-red-300'
                          : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-amber-400/60'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center justify-between text-[9px] text-zinc-300 font-mono tabular-nums">
                <span>機體疲勞 {Math.round(faultSnapshot.fatigueRatio * 100)}%</span>
                <span>熱負荷累積 {Math.round(faultSnapshot.thermalAccumRatio * 100)}%</span>
                <span>推力 {Math.round(faultSnapshot.thrustMult * 100)}% · 舵面 {Math.round(faultSnapshot.controlMult * 100)}%</span>
              </div>
              {faultSnapshot.landingAdvice && (
                <div className="px-2 py-1 rounded bg-amber-950/75 border border-amber-500/40 text-[9px] text-amber-200">
                  進場建議：{faultSnapshot.landingAdvice}
                </div>
              )}
            </div>
          )}

          {desktopPreviewMenuOpen && (
            <div
              data-testid="device-preview-switcher-desktop"
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto mb-1 px-3 py-2 rounded-xl bg-slate-950/95 border border-cyan-400/60 shadow-2xl flex items-center gap-1.5"
            >
              <span className="text-[10px] font-bold text-cyan-300 flex items-center gap-1 mr-1 whitespace-nowrap">
                <Smartphone className="w-3.5 h-3.5" />
                <span>模擬觸控機型：</span>
              </span>
              {TOUCH_DEVICE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  data-testid={`desktop-device-preset-${preset.id}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    handleSelectDevicePreview(preset.id);
                  }}
                  title={preset.description}
                  className={`px-2 py-1 rounded-lg text-[10px] font-bold border whitespace-nowrap transition-colors ${
                    devicePreviewPreset === preset.id
                      ? 'bg-cyan-400 text-slate-950 border-cyan-200'
                      : 'bg-zinc-900 text-cyan-200 border-cyan-500/35 hover:bg-cyan-950'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          )}

          {desktopQualityMenuOpen && (
            <div
              data-testid="quality-settings-desktop"
              onPointerDown={(e) => e.stopPropagation()}
              className="pointer-events-auto mb-1 px-3 py-2 rounded-xl bg-slate-950/95 border border-emerald-400/60 shadow-2xl flex flex-col gap-1.5 min-w-[380px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold text-emerald-300 flex items-center gap-1 whitespace-nowrap">
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>畫質與效能模式：</span>
                </span>
                <div className="flex items-center gap-1">
                  {(
                    [
                      { id: 'auto', label: 'AUTO' },
                      { id: 'low', label: 'LOW' },
                      { id: 'med', label: 'MED' },
                      { id: 'high', label: 'HIGH' },
                    ] as { id: QualitySettingMode; label: string }[]
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      data-testid={`desktop-quality-btn-${opt.id}`}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onSelectQualityMode?.(opt.id);
                      }}
                      className={`px-2 py-0.5 rounded-lg text-[10px] font-bold border whitespace-nowrap transition-colors ${
                        qualityMode === opt.id
                          ? 'bg-emerald-400 text-slate-950 border-emerald-200'
                          : 'bg-zinc-900 text-emerald-200 border-emerald-500/35 hover:bg-emerald-950'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <span
                  data-testid="quality-effective-status-desktop"
                  className="text-[10px] font-mono font-bold text-amber-300 whitespace-nowrap"
                >
                  {qualityMode === 'auto'
                    ? `AUTO -> ${effectiveQualityLevel}`
                    : `手動 · ${effectiveQualityLevel}`}
                </span>
              </div>
              <div
                data-testid="map-diagnostics-desktop"
                className="px-2 py-1 rounded-lg bg-black/75 border border-emerald-500/30 text-[10px] font-mono text-zinc-300 flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5"
              >
                <span className="text-cyan-300 font-bold flex items-center gap-1">
                  <Activity className="w-3 h-3" />
                  <span>
                    網格 {mapDiagnostics?.activeMeshCount ?? 50} (內
                    {mapDiagnostics?.innerMeshCount ?? 25}/外
                    {mapDiagnostics?.outerMeshCount ?? 25})
                  </span>
                </span>
                <span className="tabular-nums">
                  快取 {mapDiagnostics?.cachedTiles ?? 0}/
                  {mapDiagnostics?.maxCacheSize ?? 80} (載入中{' '}
                  {mapDiagnostics?.pendingTileLoads ?? 0}/佇列{' '}
                  {mapDiagnostics?.queuedTileLoads ?? 0})
                </span>
                <span className="tabular-nums text-amber-300">
                  更新 {(mapDiagnostics?.updateDurationMs ?? 0).toFixed(2)}ms (
                  {(mapDiagnostics?.updateTimeRatioPct ?? 0).toFixed(1)}%)
                </span>
                <span className="tabular-nums text-emerald-300">
                  節流 {mapDiagnostics?.throttledFramesCount ?? 0}幀 · 清理{' '}
                  {mapDiagnostics?.evictedOutOfRangeCount ?? 0}張
                </span>
                {mapDiagnostics?.recentLogs && mapDiagnostics.recentLogs.length > 0 && (
                  <span className="w-full truncate text-[9px] text-zinc-400">
                    運行日誌: {mapDiagnostics.recentLogs[mapDiagnostics.recentLogs.length - 1]}
                  </span>
                )}
              </div>
              <div
                data-testid="satellite-ab-panel-desktop"
                className="px-2 py-1.5 rounded-lg bg-black/80 border border-sky-500/30 text-[10px] font-mono text-zinc-200 flex flex-col gap-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sky-300 font-bold">衛星圖磚 A/B 實測對照</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      data-testid="ab-mode-builtin-desktop"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onSelectSatelliteAbMode?.('builtin');
                      }}
                      className={`px-2 py-0.5 rounded border text-[9px] font-bold transition-colors ${
                        abSnapshot.activeMode === 'builtin'
                          ? 'bg-sky-400 text-slate-950 border-sky-200'
                          : 'bg-zinc-900 text-sky-200 border-sky-500/35 hover:bg-sky-950'
                      }`}
                    >
                      內建衛星
                    </button>
                    <button
                      type="button"
                      data-testid="ab-mode-custom-desktop"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onSelectSatelliteAbMode?.('custom_api');
                      }}
                      className={`px-2 py-0.5 rounded border text-[9px] font-bold transition-colors ${
                        abSnapshot.activeMode === 'custom_api'
                          ? 'bg-amber-400 text-slate-950 border-amber-200'
                          : 'bg-zinc-900 text-amber-200 border-amber-500/35 hover:bg-amber-950'
                      }`}
                    >
                      自申請 API
                    </button>
                    <button
                      type="button"
                      data-testid="ab-reset-desktop"
                      onClick={(e) => {
                        e.currentTarget.blur();
                        onResetSatelliteAb?.();
                      }}
                      className="px-2 py-0.5 rounded border border-zinc-600 bg-zinc-900 text-zinc-300 text-[9px] hover:bg-zinc-800"
                    >
                      重置
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-1.5 text-[9px] tabular-nums">
                  <div className="px-2 py-1 rounded bg-slate-950/90 border border-sky-500/25">
                    <div className="text-sky-300 font-bold">內建衛星 (ArcGIS / EOX)</div>
                    <div>
                      均載 {abSnapshot.builtin.avgLoadMs.toFixed(1)}ms · 失敗/逾時{' '}
                      {abSnapshot.builtin.failureCount}/{abSnapshot.builtin.timeoutCount}
                    </div>
                    <div>
                      命中率 {abSnapshot.builtin.cacheHitRatePct.toFixed(1)}% · FPS{' '}
                      {abSnapshot.builtin.avgFps.toFixed(1)} / 1%Low{' '}
                      {abSnapshot.builtin.low1Fps.toFixed(1)}
                    </div>
                  </div>
                  <div className="px-2 py-1 rounded bg-slate-950/90 border border-amber-500/25">
                    <div className="text-amber-300 font-bold">自申請 API (環境/執行期設定)</div>
                    <div>
                      均載 {abSnapshot.customApi.avgLoadMs.toFixed(1)}ms · 失敗/逾時{' '}
                      {abSnapshot.customApi.failureCount}/{abSnapshot.customApi.timeoutCount}
                    </div>
                    <div>
                      命中率 {abSnapshot.customApi.cacheHitRatePct.toFixed(1)}% · FPS{' '}
                      {abSnapshot.customApi.avgFps.toFixed(1)} / 1%Low{' '}
                      {abSnapshot.customApi.low1Fps.toFixed(1)}
                    </div>
                  </div>
                </div>
                <div className="text-[9px] text-emerald-300">
                  實測結論：{abSnapshot.comparison.summaryText}
                </div>
                {abCustomError && (
                  <div
                    data-testid="satellite-ab-custom-error-desktop"
                    className="px-2 py-1 rounded bg-amber-950/85 border border-amber-500/50 text-[9px] text-amber-200 leading-snug"
                  >
                    {abCustomError}（請於 .env 設定 VITE_CUSTOM_SATELLITE_TILE_URL 與 VITE_CUSTOM_SATELLITE_API_KEY，或設定執行期 window.__CUSTOM_SATELLITE_CONFIG__）
                  </div>
                )}
              </div>
            </div>
          )}

          {onSetDestination && onClearDestination && (
            <DestinationGuidanceBar
              variant="desktop_deck"
              guidance={destinationGuidance}
              onSetDestination={onSetDestination}
              onClearDestination={onClearDestination}
              onNextWaypoint={onNextWaypoint}
              approachGuidance={approachGuidance}
            />
          )}

          {/* Row 1: Camera Views + Flight Surfaces + FBW/Sensitivity + Weapons */}
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="pointer-events-auto flex flex-wrap items-center justify-center gap-1 bg-black/75 px-2 py-1 border border-emerald-500/35 rounded-lg"
          >
            {(['chase', 'cockpit', 'orbit', 'flyby'] as CameraViewMode[]).map((mode) => (
              <button
                key={mode}
                onPointerDown={(e) => fireButtonAction(e, () => onSelectCameraMode(mode))}
                className={`px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold uppercase transition-colors ${
                  cameraMode === mode
                    ? 'bg-emerald-400 text-black'
                    : 'bg-zinc-900 text-emerald-300 border border-emerald-500/30 hover:bg-emerald-950'
                }`}
              >
                {mode}
              </button>
            ))}
            <button
              onPointerDown={(e) => fireButtonAction(e, onResetCamera)}
              title="重設鏡頭方向 (R / 雙擊畫面)"
              className="flex items-center gap-0.5 px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold bg-sky-950/90 text-sky-300 border border-sky-400/50 hover:bg-sky-900"
            >
              <RotateCcw className="w-3 h-3" />
              <span className="hidden md:inline [@media(max-height:520px)]:hidden">重設鏡頭</span>
            </button>

            <div className="w-px h-3.5 bg-emerald-500/30 mx-0.5 hidden sm:block" />

            <button
              onPointerDown={(e) => fireButtonAction(e, onCycleSensitivity)}
              title="切換搖桿靈敏度曲線 (GeoFS 柔和 / 標準 / 靈敏)"
              className="px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold bg-zinc-900 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-950"
            >
              手感:{sensLabel}
            </button>
            <button
              onPointerDown={(e) => fireButtonAction(e, onToggleSas)}
              title="線傳增穩系統 (FBW SAS)"
              className={`flex items-center gap-0.5 px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold border ${
                sasEnabled
                  ? 'bg-emerald-600/80 text-white border-emerald-400'
                  : 'bg-zinc-900 text-zinc-400 border-zinc-700'
              }`}
            >
              <ShieldCheck className="w-3 h-3" />
              <span>FBW</span>
            </button>
            {aircraftId === 'su57' && onToggleCobra && (
              <button
                data-testid="btn-cobra-desktop"
                onPointerDown={(e) => fireButtonAction(e, onToggleCobra)}
                title="Su-57 眼鏡蛇 110° 過失速機動模式 (K)"
                className={`px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold border ${
                  cobraMode
                    ? 'bg-fuchsia-500 text-white border-fuchsia-300'
                    : 'bg-zinc-900 text-fuchsia-300 border-fuchsia-500/45 hover:bg-fuchsia-950'
                }`}
              >
                COBRA (K)
              </button>
            )}
            <button
              onPointerDown={(e) => fireButtonAction(e, onCycleBackground)}
              title="切換背景地圖 (Google 混合 / 衛星 / 地形 / 3D 地球)"
              className="px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold bg-sky-950/90 text-sky-300 border border-sky-400/50 hover:bg-sky-900"
            >
              {bgLabel}
            </button>
            <button
              data-testid="weather-toggle-btn"
              onPointerDown={(e) => fireButtonAction(e, onOpenWeather)}
              title="開啟即時氣象控制面板 (雲層 / 風場 / 降雨 / 雷暴 / 降雪)"
              className="flex items-center gap-1 px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold bg-cyan-950/90 text-cyan-300 border border-cyan-400/55 hover:bg-cyan-900"
            >
              <CloudRain className="w-3 h-3" />
              <span>{weatherLabel}</span>
            </button>

            <button
              onPointerDown={(e) => fireButtonAction(e, onStepFlaps)}
              className="px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold bg-zinc-900 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-950"
            >
              襟翼 {flapsLevel * 15}°
            </button>
            <button
              onPointerDown={(e) => fireButtonAction(e, onToggleWheelBrakes)}
              className={`px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold border ${
                wheelBrakes
                  ? 'bg-red-600 text-white border-red-400'
                  : 'bg-zinc-900 text-zinc-400 border-zinc-700'
              }`}
            >
              輪煞 {wheelBrakes ? 'ON' : 'OFF'}
            </button>

            {onToggleAntiIce && (
              <button
                data-testid="btn-anti-ice-desktop"
                onPointerDown={(e) => fireButtonAction(e, onToggleAntiIce)}
                title="機翼前緣熱防冰與風擋除霧除冰開關 (I)"
                className={`px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold border transition-colors ${
                  antiIceEnabled
                    ? 'bg-cyan-400 text-black border-cyan-200'
                    : icingLevel >= 0.15
                    ? 'bg-amber-950/90 text-amber-200 border-amber-400 animate-pulse'
                    : 'bg-zinc-900 text-cyan-300 border-cyan-500/40 hover:bg-cyan-950'
                }`}
              >
                {antiIceEnabled
                  ? '防冰 ON'
                  : icingLevel >= 0.08
                  ? `結冰 ${Math.round(icingLevel * 100)}%`
                  : '防冰 (I)'}
              </button>
            )}

            {hasWeapons && (
              <>
                <div className="w-px h-3.5 bg-emerald-500/30 mx-0.5 hidden sm:block" />
                {(['cannon', 'aim9', 'bvr'] as WeaponMode[]).map((w) => (
                  <button
                    key={w}
                    onPointerDown={(e) => fireButtonAction(e, () => onSelectWeaponMode(w))}
                    className={`px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold uppercase ${
                      weaponMode === w
                        ? 'bg-amber-400 text-black'
                        : 'bg-zinc-900 text-amber-300 border border-amber-500/30'
                    }`}
                  >
                    {w === 'cannon' ? '機砲' : w === 'aim9' ? 'AIM-9' : 'BVR'}
                  </button>
                ))}
              </>
            )}
          </div>

          {/* Row 2: Main Core Systems Bar + Trim + Device Layout Preview Switcher */}
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 [@media(max-height:520px)]:gap-1 bg-black/75 p-1.5 [@media(max-height:520px)]:p-1 border border-emerald-500/40 rounded-xl shadow-[0_0_15px_rgba(0,0,0,0.5)]"
          >
            <button
              onClick={onOpenLauncher}
              className="flex items-center gap-1 px-2.5 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 bg-emerald-950/90 border border-emerald-400 text-emerald-300 rounded-lg text-xs [@media(max-height:520px)]:text-[10px] font-bold hover:bg-emerald-900 active:scale-95 transition-all"
            >
              <Compass className="w-3.5 h-3.5 text-emerald-400" />
              <span className="hidden sm:inline">開啟器</span>
            </button>

            <button
              onClick={onOpenNavMap}
              className="flex items-center gap-1 px-2.5 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 bg-teal-950/85 border border-teal-400 text-teal-300 rounded-lg text-xs [@media(max-height:520px)]:text-[10px] font-bold hover:bg-teal-900 active:scale-95 transition-all"
            >
              <span>導航地圖</span>
            </button>

            {onToggleMinimap && (
              <button
                data-testid="minimap-toggle-btn"
                onClick={onToggleMinimap}
                title="切換即時戰術小地圖 (M)"
                className={`flex items-center gap-1 px-2.5 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 rounded-lg text-xs [@media(max-height:520px)]:text-[10px] font-bold border active:scale-95 transition-all ${
                  isMinimapOpen
                    ? 'bg-emerald-400 text-black border-emerald-200 shadow-[0_0_10px_rgba(16,185,129,0.4)]'
                    : 'bg-teal-950/85 border-teal-400/60 text-teal-200 hover:bg-teal-900'
                }`}
              >
                <MapIcon className="w-3.5 h-3.5" />
                <span>小地圖</span>
              </button>
            )}

            <button
              onClick={onOpenAutopilot}
              className="flex items-center gap-1 px-2.5 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 bg-zinc-900 border border-emerald-500/40 text-emerald-300 rounded-lg text-xs [@media(max-height:520px)]:text-[10px] font-bold hover:bg-emerald-950 active:scale-95 transition-all"
            >
              <span>自駕 AP</span>
            </button>

            <button
              onPointerDown={(e) => fireButtonAction(e, onToggleGear)}
              className={`flex items-center gap-1 px-2.5 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 rounded-lg text-xs [@media(max-height:520px)]:text-[10px] font-bold border transition-all active:scale-95 ${
                gearDown
                  ? 'bg-emerald-600 text-black border-emerald-400'
                  : 'bg-zinc-900 text-zinc-400 border-zinc-700'
              }`}
            >
              <span>起落架 {gearDown ? 'DN' : 'UP'}</span>
            </button>

            <button
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenHangar();
              }}
              className="flex items-center gap-1 px-2.5 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 bg-sky-950/85 border border-sky-400 text-sky-300 rounded-lg text-xs [@media(max-height:520px)]:text-[10px] font-bold hover:bg-sky-900 active:scale-95 transition-all"
            >
              <Wrench className="w-3.5 h-3.5 text-sky-400" />
              <span className="hidden sm:inline">機庫</span>
            </button>

            <button
              onPointerDown={(e) => fireButtonAction(e, onLevelWings)}
              className="flex items-center gap-1 px-2 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 bg-zinc-900 border border-emerald-500/40 text-emerald-300 rounded-lg text-xs [@media(max-height:520px)]:text-[10px] font-semibold hover:bg-emerald-950 active:scale-95 transition-all"
            >
              <Camera className="w-3.5 h-3.5 hidden" />
              <span className="hidden md:inline [@media(max-height:520px)]:hidden">平衡姿態</span>
              <span className="md:hidden [@media(max-height:520px)]:inline">改平</span>
            </button>

            {/* Pitch Trim Fine Controls (desktop) */}
            <div className="hidden lg:flex items-center gap-0.5 bg-zinc-900/90 border border-emerald-500/30 rounded-lg px-1 py-0.5 text-[10px]">
              <button
                onPointerDown={(e) => fireButtonAction(e, () => onAdjustTrim(-0.04))}
                title="機頭下壓配平"
                className="px-1 py-0.5 text-emerald-300 hover:bg-emerald-900/60 rounded font-bold"
              >
                T-
              </button>
              <button
                onPointerDown={(e) => fireButtonAction(e, () => onAdjustTrim('reset'))}
                title="重設配平"
                className="px-1 py-0.5 text-amber-300 font-mono"
              >
                {pitchTrim === 0 ? 'TRM' : `${pitchTrim > 0 ? '+' : ''}${Math.round(pitchTrim * 100)}`}
              </button>
              <button
                onPointerDown={(e) => fireButtonAction(e, () => onAdjustTrim(0.04))}
                title="機頭上仰配平"
                className="px-1 py-0.5 text-emerald-300 hover:bg-emerald-900/60 rounded font-bold"
              >
                T+
              </button>
            </div>

            <div className="flex items-center gap-1 bg-zinc-900/90 border border-emerald-500/40 rounded-lg px-1.5 py-1">
              <button
                data-testid="audio-mute-btn"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onToggleMute();
                }}
                title={isMuted ? '解除靜音' : '靜音'}
                aria-label={isMuted ? '解除靜音' : '靜音'}
                className="text-emerald-300 hover:text-white active:scale-95 transition-all"
              >
                {isMuted ? <VolumeX className="w-3.5 h-3.5 text-red-400" /> : <Volume2 className="w-3.5 h-3.5" />}
              </button>
              {onChangeVolume && (
                <input
                  data-testid="audio-volume-slider"
                  aria-label="主音量"
                  title={`主音量 ${isMuted ? 0 : Math.round(audioVolume * 100)}%`}
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={isMuted ? 0 : Math.round(audioVolume * 100)}
                  onPointerDown={(e) => e.stopPropagation()}
                  onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
                  className="w-12 h-1.5 accent-emerald-400 cursor-pointer"
                />
              )}
            </div>

            <button
              data-testid="fdr-toggle-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                onOpenReplay();
              }}
              title="開啟黑盒子 60 秒飛行資料重播 (FDR)"
              className="flex items-center gap-1 px-2 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 bg-amber-950/85 border border-amber-400/65 text-amber-300 rounded-lg text-xs [@media(max-height:520px)]:text-[10px] font-bold hover:bg-amber-900 active:scale-95 transition-all tabular-nums"
            >
              <Film className="w-3.5 h-3.5 text-amber-400" />
              <span>黑盒子 {Math.min(60, Math.round(fdrBufferSec))}s</span>
            </button>

            <button
              data-testid="quality-toggle-btn-desktop"
              onClick={(e) => {
                e.currentTarget.blur();
                setDesktopPreviewMenuOpen(false);
                setDesktopQualityMenuOpen((v) => !v);
              }}
              title="切換畫質設定 (AUTO / LOW / MED / HIGH) 與地圖耗時診斷"
              className={`flex items-center gap-1 px-2 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 rounded-lg text-[11px] font-semibold border active:scale-95 transition-all whitespace-nowrap ${
                desktopQualityMenuOpen
                  ? 'bg-emerald-400 text-slate-950 border-emerald-200'
                  : 'bg-emerald-950/85 border-emerald-500/60 text-emerald-300 hover:bg-emerald-900'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">
                {qualityMode === 'auto' ? `AUTO·${effectiveQualityLevel}` : effectiveQualityLevel}
              </span>
            </button>

            <button
              data-testid="device-preview-toggle-btn"
              onClick={(e) => {
                e.currentTarget.blur();
                setDesktopQualityMenuOpen(false);
                setDesktopPreviewMenuOpen((v) => !v);
              }}
              title="切換模擬手機 / 平板觸控版面預覽 (iPad / iKKO MindOne / 手機)"
              className={`flex items-center gap-1 px-2 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 rounded-lg text-[11px] font-semibold border active:scale-95 transition-all whitespace-nowrap ${
                desktopPreviewMenuOpen
                  ? 'bg-cyan-400 text-slate-950 border-cyan-200'
                  : 'bg-cyan-950/85 border-cyan-500/60 text-cyan-300 hover:bg-cyan-900'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">預覽</span>
            </button>

            {faultSnapshot && onToggleFault && onRepairAll && (
              <button
                data-testid="desktop-fault-toggle-btn"
                onClick={(e) => {
                  e.currentTarget.blur();
                  setDesktopPreviewMenuOpen(false);
                  setDesktopQualityMenuOpen(false);
                  setDesktopFaultMenuOpen((v) => !v);
                }}
                title="故障模擬、疲勞／氣動熱狀態與一鍵維修"
                className={`flex items-center gap-1 px-2 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 rounded-lg text-[11px] font-semibold border active:scale-95 transition-all whitespace-nowrap ${
                  faultSnapshot.hasActiveIssue
                    ? 'bg-red-700 text-white border-red-300 animate-pulse'
                    : desktopFaultMenuOpen
                    ? 'bg-amber-400 text-slate-950 border-amber-200'
                    : 'bg-amber-950/85 border-amber-500/60 text-amber-300 hover:bg-amber-900'
                }`}
              >
                <AlertTriangle className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">故障</span>
              </button>
            )}

            {onReopenTutorial && (
              <button
                data-testid="btn-reopen-tutorial-desktop"
                onClick={(e) => {
                  e.currentTarget.blur();
                  onReopenTutorial();
                }}
                title="重新開啟新手教學導覽"
                className="flex items-center gap-1 px-2 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 rounded-lg text-[11px] font-semibold border bg-emerald-950/85 border-emerald-500/60 text-emerald-300 hover:bg-emerald-900 active:scale-95 transition-all whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">教學</span>
              </button>
            )}
          </div>
        </div>

        {/* Bottom Left: Rudder Yaw Pedals + Multi-Touch Virtual Flight Joystick */}
        <div
          data-testid="left-flight-cluster"
          className={`absolute bottom-[max(0.5rem,calc(env(safe-area-inset-bottom,0px)+0.4rem))] ${leftClusterPosCls} flex flex-col items-center gap-1 pointer-events-auto z-30`}
        >
          {isDesktop && (
            <span className="text-[9px] font-bold text-emerald-400/85 tracking-wider whitespace-nowrap pointer-events-none">
              俯仰 / 滾轉滑行轉向 · 雙指射擊
            </span>
          )}
          <div className="flex items-center gap-1">
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                leftRudderPointerId.current = e.pointerId;
                try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
                onInputsChange((p) => ({ ...p, yaw: -0.85 }));
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                if (leftRudderPointerId.current === e.pointerId) {
                  leftRudderPointerId.current = null;
                  onInputsChange((p) => ({
                    ...p,
                    yaw: rightRudderPointerId.current !== null ? 0.85 : pressedKeysRef.current.has('KeyE') ? 0.85 : 0,
                  }));
                }
              }}
              onPointerCancel={() => {
                leftRudderPointerId.current = null;
                onInputsChange((p) => ({ ...p, yaw: rightRudderPointerId.current !== null ? 0.85 : 0 }));
              }}
              onLostPointerCapture={() => {
                leftRudderPointerId.current = null;
                onInputsChange((p) => ({ ...p, yaw: rightRudderPointerId.current !== null ? 0.85 : 0 }));
              }}
              className={`${rudderBtnCls} bg-black/75 border border-emerald-500/45 rounded-lg font-bold text-emerald-300 active:bg-emerald-500 active:text-black whitespace-nowrap`}
            >
              ◀ 左舵 {isDesktop && <span>Q</span>}
            </button>
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                rightRudderPointerId.current = e.pointerId;
                try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
                onInputsChange((p) => ({ ...p, yaw: 0.85 }));
              }}
              onPointerUp={(e) => {
                e.stopPropagation();
                if (rightRudderPointerId.current === e.pointerId) {
                  rightRudderPointerId.current = null;
                  onInputsChange((p) => ({
                    ...p,
                    yaw: leftRudderPointerId.current !== null ? -0.85 : pressedKeysRef.current.has('KeyQ') ? -0.85 : 0,
                  }));
                }
              }}
              onPointerCancel={() => {
                rightRudderPointerId.current = null;
                onInputsChange((p) => ({ ...p, yaw: leftRudderPointerId.current !== null ? -0.85 : 0 }));
              }}
              onLostPointerCapture={() => {
                rightRudderPointerId.current = null;
                onInputsChange((p) => ({ ...p, yaw: leftRudderPointerId.current !== null ? -0.85 : 0 }));
              }}
              className={`${rudderBtnCls} bg-black/75 border border-emerald-500/45 rounded-lg font-bold text-emerald-300 active:bg-emerald-500 active:text-black whitespace-nowrap`}
            >
              右舵 {isDesktop && <span>E </span>}▶
            </button>
          </div>

          <div
            ref={joystickBaseRef}
            data-testid="virtual-joystick"
            onPointerDown={handleJoystickPointerDown}
            onPointerMove={handleJoystickPointerMove}
            onPointerUp={handleJoystickPointerEnd}
            onPointerCancel={handleJoystickPointerEnd}
            onLostPointerCapture={handleJoystickPointerEnd}
            className={`relative ${joystickSizeCls} rounded-full border-2 touch-none ${
              joystickActive ? 'border-emerald-400 bg-emerald-950/60' : 'border-emerald-500/35 bg-black/65'
            } flex items-center justify-center transition-colors shadow-[0_0_15px_rgba(16,185,129,0.15)]`}
          >
            {/* Deadzone Ring & Crosshair */}
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div className="w-full h-px bg-emerald-500/20" />
              <div className="absolute h-full w-px bg-emerald-500/20" />
              <div className="w-6 h-6 rounded-full border border-emerald-400/25" />
            </div>

            <div
              className={`${joystickKnobCls} rounded-full border-2 flex items-center justify-center pointer-events-none ${
                joystickActive
                  ? 'border-emerald-300 bg-emerald-500/60 shadow-[0_0_12px_#10b981]'
                  : 'border-emerald-400/60 bg-emerald-700/40'
              }`}
              style={{
                transform: `translate(${joystickPos.x}px, ${joystickPos.y}px)`,
              }}
            >
              <div className="w-3 h-3 rounded-full bg-emerald-400" />
            </div>
          </div>
        </div>

        {/* Bottom Right: Combat & Multi-Function Throttle Column */}
        <div
          data-testid="right-combat-cluster"
          className={`absolute bottom-[max(0.5rem,calc(env(safe-area-inset-bottom,0px)+0.4rem))] ${rightClusterPosCls} flex items-end pointer-events-auto z-30`}
        >
          <div className={rightActionGroupCls}>
            {/* Neat Vertical Column: Target Cycle, Airbrake/Spoilers, Thrust Reverser & Countermeasure Flares */}
            <div className={`${utilityWidthCls} flex flex-col items-end`}>
              <div className="flex flex-col gap-1 items-stretch w-full">
                {hasWeapons && (
                  <button
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onCycleTarget();
                    }}
                    title="切換鎖定目標 (Tab)"
                    className={`${utilityBtnCls} rounded-lg bg-black/75 border border-red-400/50 text-red-300 flex items-center justify-center gap-0.5 font-bold whitespace-nowrap active:scale-95 active:bg-red-500 active:text-white`}
                  >
                    <Target className="w-2.5 h-2.5 text-red-400 shrink-0" />
                    <span>目標</span>
                  </button>
                )}

                <button
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onToggleAirbrake();
                  }}
                  className={`${utilityBtnCls} rounded-lg font-bold border whitespace-nowrap transition-all active:scale-95 ${
                    airbrakeActive
                      ? 'bg-amber-500 text-black border-amber-300'
                      : 'bg-black/75 text-emerald-300 border-emerald-500/40'
                  }`}
                >
                  {isDesktop
                    ? isCivilian
                      ? '擾流板 (SPLR)'
                      : '減速板 (BRAKE)'
                    : isCivilian
                    ? '擾流'
                    : '減速'}
                </button>

                {hasThrustReverser && onToggleReverseThrust && (
                  <button
                    data-testid="btn-reverse-thrust"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onToggleReverseThrust();
                    }}
                    title="地面落地反推力減速 (REV)"
                    className={`${utilityBtnCls} rounded-lg font-bold border whitespace-nowrap transition-all active:scale-95 ${
                      reverseThrustActive
                        ? 'bg-amber-400 text-black border-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.5)]'
                        : 'bg-sky-950/85 text-sky-300 border-sky-400/50'
                    }`}
                  >
                    {isDesktop ? '反推力 (REV)' : '反推'}
                  </button>
                )}

                {hasWeapons && (
                  <button
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onDeployFlare();
                    }}
                    className={`${utilityBtnCls} rounded-lg bg-orange-950/85 border border-orange-400 text-orange-300 flex items-center justify-center gap-0.5 font-bold whitespace-nowrap active:scale-95 active:bg-orange-500 active:text-black`}
                  >
                    <Flame className="w-2.5 h-2.5 text-orange-400 shrink-0" />
                    <span>{isMindOne ? `焰${flaresLeft}` : `熱焰(${flaresLeft})`}</span>
                  </button>
                )}
              </div>
            </div>

            {hasWeapons && (
              <div className={`flex ${isMindOne ? 'flex-row gap-1' : 'flex-col gap-1'} items-center`}>
                {/* Cannon Hold Button — Independent Pointer Capture */}
                <button
                  data-testid="btn-fire-gun"
                  onPointerDown={handleCannonPointerDown}
                  onPointerUp={handleCannonPointerEnd}
                  onPointerCancel={handleCannonPointerEnd}
                  onLostPointerCapture={handleCannonPointerEnd}
                  className={`${weaponBtnSizeCls} rounded-full border-2 flex flex-col items-center justify-center touch-none transition-transform ${
                    cannonPressed
                      ? 'bg-red-600 text-white border-red-300 scale-95'
                      : 'bg-red-950/85 border-red-500 text-red-300'
                  }`}
                >
                  <Crosshair className="w-3.5 h-3.5 text-red-400 pointer-events-none" />
                  <span className="text-[8px] font-bold mt-0.5 pointer-events-none">GUN</span>
                </button>

                {/* Missile Launch Button */}
                <button
                  data-testid="btn-launch-missile"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onLaunchMissile();
                  }}
                  className={`${weaponBtnSizeCls} rounded-full bg-sky-950/85 border-2 border-sky-400 text-sky-200 flex flex-col items-center justify-center touch-none active:scale-95 active:bg-sky-500 active:text-white transition-all`}
                >
                  <Rocket className="w-3.5 h-3.5 text-sky-400 pointer-events-none" />
                  <span className="text-[7.5px] font-bold mt-0.5 pointer-events-none">
                    {isMindOne ? `M(${missilesLeft})` : `MSL(${missilesLeft})`}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Quick Throttle Detent Presets */}
          <div className={`flex flex-col gap-1 ${isMindOne ? 'pb-3' : 'pb-4'}`}>
            {[
              { label: hasAfterburner ? 'AB' : 'TOGA', val: 1.0, activeCls: hasAfterburner ? 'border-red-400 text-red-300' : 'border-sky-400 text-sky-300' },
              { label: 'CRZ', val: 0.75, activeCls: 'border-emerald-400 text-emerald-300' },
              { label: 'APP', val: 0.45, activeCls: 'border-sky-400 text-sky-300' },
              { label: 'IDLE', val: 0.0, activeCls: 'border-zinc-500 text-zinc-300' },
            ].map((preset) => (
              <button
                key={preset.label}
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setThrottlePreset(preset.val);
                }}
                className={`${detentBtnCls} rounded-md bg-black/75 border font-black hover:bg-zinc-800 active:scale-95 ${
                  Math.abs(throttleVal - preset.val) < 0.06
                    ? `${preset.activeCls} bg-zinc-800`
                    : 'border-zinc-700 text-zinc-400'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* Stepless Throttle Slider */}
          <div className="flex flex-col items-center">
            <div
              ref={throttleTrackRef}
              data-testid="throttle-slider"
              onPointerDown={handleThrottlePointerDown}
              onPointerMove={handleThrottlePointerMove}
              onPointerUp={handleThrottlePointerEnd}
              onPointerCancel={handleThrottlePointerEnd}
              onLostPointerCapture={handleThrottlePointerEnd}
              className={`relative ${throttleTrackCls} bg-black/75 border-2 border-emerald-500/40 rounded-lg p-1.5 flex flex-col justify-end select-none touch-none`}
            >
              <div className={`absolute inset-x-0 top-0 h-[15%] ${hasAfterburner ? 'bg-red-500/20 border-b border-red-500/50' : 'bg-sky-500/20 border-b border-sky-500/50'} flex items-center justify-center pointer-events-none`}>
                <span className={`text-[8px] font-bold ${hasAfterburner ? 'text-red-400' : 'text-sky-300'}`}>
                  {hasAfterburner ? 'AB' : 'TOGA'}
                </span>
              </div>
              <div className="absolute inset-x-0 top-[15%] h-[30%] bg-emerald-500/10 border-b border-emerald-500/30 flex items-center justify-center pointer-events-none">
                <span className="text-[8px] text-emerald-400">{hasAfterburner ? 'MIL' : 'CLB'}</span>
              </div>

              <div
                className={`w-full rounded pointer-events-none ${
                  isDraggingThrottle ? '' : 'transition-all duration-100'
                } ${
                  throttleVal > 0.85
                    ? 'bg-gradient-to-t from-emerald-500 via-amber-400 to-red-500'
                    : 'bg-emerald-500'
                }`}
                style={{ height: `${throttleVal * 100}%` }}
              />

              {engineN1 !== undefined && (
                <div
                  className="absolute left-1 right-1 h-0.5 bg-amber-300/90 pointer-events-none"
                  style={{ bottom: `calc(${Math.max(0, Math.min(1, engineN1)) * 100}% - 1px)` }}
                />
              )}

              <div
                className="absolute left-0 right-0 h-3.5 bg-emerald-300 border border-white rounded shadow flex items-center justify-center pointer-events-none"
                style={{ bottom: `calc(${throttleVal * 100}% - 7px)` }}
              >
                <div className="w-5 h-0.5 bg-black" />
              </div>
            </div>
            <span className={`${isMindOne ? 'text-[7.5px]' : 'text-[8.5px] sm:text-[9.5px]'} whitespace-nowrap font-bold text-emerald-300 mt-1 px-1 py-0.5 rounded bg-black/65 border border-emerald-500/25`}>
              油門 {Math.round(throttleVal * 100)}%
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
