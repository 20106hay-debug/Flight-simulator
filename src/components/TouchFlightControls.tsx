import React, { useRef, useState, useEffect, useCallback } from 'react';
import { CameraViewMode, FlightInputs, StickSensitivity, WeaponMode } from '../types/flight';
import { getAircraftProfile } from '../data/aircraftConfigs';
import {
  Crosshair,
  Rocket,
  Camera,
  Volume2,
  VolumeX,
  Compass,
  Wrench,
  Download,
  Flame,
  RotateCcw,
  Target,
  ShieldCheck,
  CloudRain,
  Film,
  Map as MapIcon,
} from 'lucide-react';

interface TouchFlightControlsProps {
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
  onExportStandalone: () => void;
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
  onExportStandalone,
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
}) => {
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
  const throttlePointerId = useRef<number | null>(null);

  const cannonPointerId = useRef<number | null>(null);
  const leftRudderPointerId = useRef<number | null>(null);
  const rightRudderPointerId = useRef<number | null>(null);
  const pressedKeysRef = useRef<Set<string>>(new Set());
  const [cannonPressed, setCannonPressed] = useState(false);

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

  // Multi-touch independent Pointer Events for Joystick (allows simultaneous GUN / MSL / Throttle!)
  const updateJoystick = useCallback(
    (clientX: number, clientY: number) => {
      if (!joystickBaseRef.current) return;
      const rect = joystickBaseRef.current.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;

      // Dynamic radius based on element width so mobile & desktop feel identically smooth
      const maxRadius = Math.max(36, rect.width * 0.43);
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

  // Concurrent Keyboard + Multi-Touch Axis Arbitration (WASD, Q/E Yaw, Space Gun, Enter/J Missile, Tab Target, X Flares, C/R Cam, 1-4 Throttle)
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

  return (
    <div className="absolute inset-0 z-30 pointer-events-none select-none touch-none">
      {/* Mobile / Landscape / Tablet / Preview Compact Flight Bar + Anchored "更多" Popover (Flush Bottom Center) */}
      <div
        data-testid="mobile-flight-bar-wrapper"
        className="flex min-[1200px]:[@media(min-height:641px)]:hidden flex-col items-center absolute bottom-[max(0.5rem,calc(env(safe-area-inset-bottom,0px)+0.4rem))] left-[45%] min-[430px]:left-1/2 [@media(min-width:640px)_and_(max-width:860px)]:left-[43.5%] min-[861px]:left-1/2 -translate-x-1/2 max-w-[calc(100vw-16px)] pointer-events-auto z-30"
      >
        {moreMenuOpen && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="mb-2 w-[320px] max-w-[90vw] max-h-[calc(100dvh-108px)] overflow-y-auto bg-black/92 border border-emerald-500/50 rounded-xl p-2.5 shadow-2xl flex flex-col gap-2"
          >
            <div className="flex items-center justify-between gap-1.5 flex-wrap">
              {(['chase', 'cockpit', 'orbit', 'flyby'] as CameraViewMode[]).map((mode) => (
                <button
                  key={mode}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectCameraMode(mode);
                  }}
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
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onResetCamera();
                }}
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
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onCycleBackground();
                }}
                className="min-h-[32px] px-2 py-1 bg-sky-950/90 border border-sky-400/50 text-sky-300 rounded-lg text-[10px] font-bold truncate"
              >
                {bgLabel}
              </button>
              <button
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onCycleSensitivity();
                }}
                className="min-h-[32px] px-2 py-1 bg-zinc-900 border border-cyan-500/40 text-cyan-300 rounded-lg text-[10px] font-bold"
              >
                手感:{sensLabel}
              </button>
              <button
                onPointerDown={(e) => {
                  e.stopPropagation();
                  onToggleSas();
                }}
                className={`min-h-[32px] px-2 py-1 rounded-lg text-[10px] font-bold border ${
                  sasEnabled
                    ? 'bg-emerald-600/80 text-white border-emerald-400'
                    : 'bg-zinc-900 text-zinc-400 border-zinc-700'
                }`}
              >
                FBW
              </button>
              <button
                onClick={() => {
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
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onToggleAntiIce();
                    }}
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
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onSelectWeaponMode(w);
                      }}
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
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onToggleCobra();
                    }}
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
                <button
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onExportStandalone();
                  }}
                  className="min-h-[28px] px-2 py-1 bg-amber-950/90 border border-amber-500/60 text-amber-300 rounded-lg text-[10px] font-semibold whitespace-nowrap"
                >
                  輸出網站檔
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
              </div>
            </div>
          </div>
        )}

        <div
          data-testid="mobile-flight-bar"
          className="flex flex-wrap sm:flex-nowrap items-center justify-center gap-1 md:gap-1.5 bg-black/82 px-1.5 py-1 border border-emerald-500/45 rounded-xl shadow-lg whitespace-nowrap w-[142px] min-[400px]:w-[158px] sm:w-auto max-w-full"
        >
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              onToggleGear();
            }}
            className={`min-h-[30px] sm:min-h-[34px] px-1.5 md:px-2 py-0.5 sm:py-1 rounded-lg text-[9px] md:text-[10px] font-bold border active:scale-95 ${
              gearDown
                ? 'bg-emerald-600 text-black border-emerald-400'
                : 'bg-zinc-900 text-zinc-300 border-zinc-700'
            }`}
          >
            輪{gearDown ? 'DN' : 'UP'}
          </button>
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              onStepFlaps();
            }}
            className="min-h-[30px] sm:min-h-[34px] px-1.5 md:px-2 py-0.5 sm:py-1 rounded-lg text-[9px] md:text-[10px] font-bold bg-zinc-900 text-emerald-300 border border-emerald-500/40 active:scale-95"
          >
            襟{flapsLevel * 15}°
          </button>
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              onToggleWheelBrakes();
            }}
            className={`min-h-[30px] sm:min-h-[34px] px-1.5 md:px-2 py-0.5 sm:py-1 rounded-lg text-[9px] md:text-[10px] font-bold border active:scale-95 ${
              wheelBrakes
                ? 'bg-red-600 text-white border-red-400'
                : 'bg-zinc-900 text-zinc-400 border-zinc-700'
            }`}
          >
            煞{wheelBrakes ? 'ON' : 'OFF'}
          </button>
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              onToggleCamera();
            }}
            className="min-h-[30px] sm:min-h-[34px] px-1.5 md:px-2 py-0.5 sm:py-1 rounded-lg text-[9px] md:text-[10px] font-bold uppercase bg-zinc-900 text-sky-300 border border-sky-400/40 active:scale-95"
          >
            {cameraMode}
          </button>
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              onLevelWings();
            }}
            className="min-h-[30px] sm:min-h-[34px] px-1.5 md:px-2 py-0.5 sm:py-1 rounded-lg text-[9px] md:text-[10px] font-bold bg-zinc-900 text-emerald-300 border border-emerald-500/40 active:scale-95"
          >
            改平
          </button>
          {onToggleMinimap && (
            <button
              data-testid="minimap-toggle-btn-mobile"
              onPointerDown={(e) => {
                e.stopPropagation();
                onToggleMinimap();
              }}
              className={`min-h-[30px] sm:min-h-[34px] px-1.5 md:px-2 py-0.5 sm:py-1 rounded-lg text-[9px] md:text-[10px] font-bold border active:scale-95 flex items-center gap-0.5 ${
                isMinimapOpen
                  ? 'bg-emerald-400 text-black border-emerald-200'
                  : 'bg-teal-950/90 text-teal-200 border-teal-400/55'
              }`}
            >
              <MapIcon className="w-3 h-3" />
              <span>圖</span>
            </button>
          )}
          <button
            data-testid="btn-mobile-more"
            onPointerDown={(e) => {
              e.stopPropagation();
              setMoreMenuOpen((v) => !v);
            }}
            className={`min-h-[30px] sm:min-h-[34px] px-1.5 md:px-2 py-0.5 sm:py-1 rounded-lg text-[9px] md:text-[10px] font-bold border active:scale-95 ${
              moreMenuOpen
                ? 'bg-emerald-400 text-black border-emerald-300'
                : 'bg-emerald-950/90 text-emerald-300 border-emerald-400/60'
            }`}
          >
            更多{moreMenuOpen ? '▾' : '▴'}
          </button>
        </div>
      </div>

      {/* Bottom Center Multi-Function Control Deck (Large Desktop >=1200x641 only - No backdrop-blur over WebGL) */}
      <div
        data-testid="desktop-control-deck"
        className="hidden min-[1200px]:[@media(min-height:641px)]:flex absolute bottom-[max(1.25rem,calc(env(safe-area-inset-bottom,0px)+1rem))] left-1/2 -translate-x-1/2 w-max flex-col items-center gap-1.5 pointer-events-auto z-30 max-w-[calc(100vw-440px)]"
      >
        {/* Row 1: Camera Views + Flight Surfaces + FBW/Sensitivity + Weapons */}
        <div className="flex flex-wrap items-center justify-center gap-1 bg-black/75 px-2 py-1 border border-emerald-500/35 rounded-lg">
          {(['chase', 'cockpit', 'orbit', 'flyby'] as CameraViewMode[]).map((mode) => (
            <button
              key={mode}
              onPointerDown={(e) => {
                e.stopPropagation();
                onSelectCameraMode(mode);
              }}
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
            onPointerDown={(e) => {
              e.stopPropagation();
              onResetCamera();
            }}
            title="重設鏡頭方向 (R / 雙擊畫面)"
            className="flex items-center gap-0.5 px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold bg-sky-950/90 text-sky-300 border border-sky-400/50 hover:bg-sky-900"
          >
            <RotateCcw className="w-3 h-3" />
            <span className="hidden md:inline [@media(max-height:520px)]:hidden">重設鏡頭</span>
          </button>

          <div className="w-px h-3.5 bg-emerald-500/30 mx-0.5 hidden sm:block" />

          {/* Stick Sensitivity & Fly-By-Wire SAS */}
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              onCycleSensitivity();
            }}
            title="切換搖桿靈敏度曲線 (GeoFS 柔和 / 標準 / 靈敏)"
            className="px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold bg-zinc-900 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-950"
          >
            手感:{sensLabel}
          </button>
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              onToggleSas();
            }}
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
              onPointerDown={(e) => {
                e.stopPropagation();
                onToggleCobra();
              }}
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
            onPointerDown={(e) => {
              e.stopPropagation();
              onCycleBackground();
            }}
            title="切換背景地圖 (Google 混合 / 衛星 / 地形 / 3D 地球)"
            className="px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold bg-sky-950/90 text-sky-300 border border-sky-400/50 hover:bg-sky-900"
          >
            {bgLabel}
          </button>
          <button
            data-testid="weather-toggle-btn"
            onPointerDown={(e) => {
              e.stopPropagation();
              onOpenWeather();
            }}
            title="開啟即時氣象控制面板 (雲層 / 風場 / 降雨 / 雷暴 / 降雪)"
            className="flex items-center gap-1 px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold bg-cyan-950/90 text-cyan-300 border border-cyan-400/55 hover:bg-cyan-900"
          >
            <CloudRain className="w-3 h-3" />
            <span>{weatherLabel}</span>
          </button>

          {/* Flaps & Brakes */}
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              onStepFlaps();
            }}
            className="px-1.5 py-0.5 [@media(max-height:520px)]:px-1 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold bg-zinc-900 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-950"
          >
            襟翼 {flapsLevel * 15}°
          </button>
          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              onToggleWheelBrakes();
            }}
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
              onPointerDown={(e) => {
                e.stopPropagation();
                onToggleAntiIce();
              }}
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

              {/* Weapon Mode Switcher */}
              {(['cannon', 'aim9', 'bvr'] as WeaponMode[]).map((w) => (
                <button
                  key={w}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    onSelectWeaponMode(w);
                  }}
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

        {/* Row 2: Main Core Systems Bar + Trim */}
        <div className="flex flex-wrap items-center justify-center gap-1.5 [@media(max-height:520px)]:gap-1 bg-black/75 p-1.5 [@media(max-height:520px)]:p-1 border border-emerald-500/40 rounded-xl shadow-[0_0_15px_rgba(0,0,0,0.5)]">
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
            onPointerDown={(e) => {
              e.stopPropagation();
              onToggleGear();
            }}
            className={`flex items-center gap-1 px-2.5 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 rounded-lg text-xs [@media(max-height:520px)]:text-[10px] font-bold border transition-all active:scale-95 ${
              gearDown
                ? 'bg-emerald-600 text-black border-emerald-400'
                : 'bg-zinc-900 text-zinc-400 border-zinc-700'
            }`}
          >
            <span>起落架 {gearDown ? 'DN' : 'UP'}</span>
          </button>

          <button
            onClick={onOpenHangar}
            className="flex items-center gap-1 px-2.5 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 bg-sky-950/85 border border-sky-400 text-sky-300 rounded-lg text-xs [@media(max-height:520px)]:text-[10px] font-bold hover:bg-sky-900 active:scale-95 transition-all"
          >
            <Wrench className="w-3.5 h-3.5 text-sky-400" />
            <span className="hidden sm:inline">機庫</span>
          </button>

          <button
            onPointerDown={(e) => {
              e.stopPropagation();
              onLevelWings();
            }}
            className="flex items-center gap-1 px-2 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 bg-zinc-900 border border-emerald-500/40 text-emerald-300 rounded-lg text-xs [@media(max-height:520px)]:text-[10px] font-semibold hover:bg-emerald-950 active:scale-95 transition-all"
          >
            <Camera className="w-3.5 h-3.5 hidden" />
            <span className="hidden md:inline [@media(max-height:520px)]:hidden">平衡姿態</span>
            <span className="md:hidden [@media(max-height:520px)]:inline">改平</span>
          </button>

          {/* Pitch Trim Fine Controls (desktop) */}
          <div className="hidden lg:flex items-center gap-0.5 bg-zinc-900/90 border border-emerald-500/30 rounded-lg px-1 py-0.5 text-[10px]">
            <button
              onPointerDown={(e) => {
                e.stopPropagation();
                onAdjustTrim(-0.04);
              }}
              title="機頭下壓配平"
              className="px-1 py-0.5 text-emerald-300 hover:bg-emerald-900/60 rounded font-bold"
            >
              T-
            </button>
            <button
              onPointerDown={(e) => {
                e.stopPropagation();
                onAdjustTrim('reset');
              }}
              title="重設配平"
              className="px-1 py-0.5 text-amber-300 font-mono"
            >
              {pitchTrim === 0 ? 'TRM' : `${pitchTrim > 0 ? '+' : ''}${Math.round(pitchTrim * 100)}`}
            </button>
            <button
              onPointerDown={(e) => {
                e.stopPropagation();
                onAdjustTrim(0.04);
              }}
              title="機頭上仰配平"
              className="px-1 py-0.5 text-emerald-300 hover:bg-emerald-900/60 rounded font-bold"
            >
              T+
            </button>
          </div>

          <div className="flex items-center gap-1 bg-zinc-900/90 border border-emerald-500/40 rounded-lg px-1.5 py-1">
            <button
              data-testid="audio-mute-btn"
              onClick={onToggleMute}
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
            onClick={onOpenReplay}
            title="開啟黑盒子 60 秒飛行資料重播 (FDR)"
            className="flex items-center gap-1 px-2 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 bg-amber-950/85 border border-amber-400/65 text-amber-300 rounded-lg text-xs [@media(max-height:520px)]:text-[10px] font-bold hover:bg-amber-900 active:scale-95 transition-all tabular-nums"
          >
            <Film className="w-3.5 h-3.5 text-amber-400" />
            <span>黑盒子 {Math.min(60, Math.round(fdrBufferSec))}s</span>
          </button>

          <button
            data-testid="export-github-html-btn"
            onClick={onExportStandalone}
            title="輸出 GitHub Pages 單一完整網站檔 (index.html，含真實衛星 3D 地球)"
            className="flex items-center gap-1 px-2 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 bg-amber-950/85 border border-amber-500/60 text-amber-300 rounded-lg text-xs font-semibold hover:bg-amber-900 active:scale-95 transition-all"
          >
            <Download className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden lg:inline">輸出網站</span>
          </button>
        </div>
      </div>

      {/* Bottom Left: Rudder Yaw Pedals + Multi-Touch Virtual Flight Joystick (clears Google logo & safe area) */}
      <div
        data-testid="left-flight-cluster"
        className="absolute bottom-[max(0.5rem,calc(env(safe-area-inset-bottom,0px)+0.4rem))] min-[1200px]:[@media(min-height:641px)]:bottom-[max(1.25rem,calc(env(safe-area-inset-bottom,0px)+0.85rem))] left-[max(0.375rem,env(safe-area-inset-left,0px))] sm:left-[max(0.75rem,env(safe-area-inset-left,0px))] min-[1200px]:[@media(min-height:641px)]:left-16 flex flex-col items-center gap-1 sm:gap-1.5 pointer-events-auto z-30"
      >
        <span className="hidden min-[1200px]:[@media(min-height:641px)]:block text-[9px] font-bold text-emerald-400/85 tracking-wider whitespace-nowrap pointer-events-none">
          俯仰 / 滾轉滑行轉向 · 雙指射擊
        </span>
        <div className="flex items-center gap-1 sm:gap-1.5">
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
            className="min-h-[28px] sm:min-h-[32px] px-1.5 sm:px-2 min-[1200px]:px-2.5 py-0.5 sm:py-1 bg-black/75 border border-emerald-500/45 rounded-lg text-[9px] sm:text-[10px] font-bold text-emerald-300 active:bg-emerald-500 active:text-black"
          >
            ◀ 左舵 <span className="hidden min-[1200px]:inline">Q</span>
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
            className="min-h-[28px] sm:min-h-[32px] px-1.5 sm:px-2 min-[1200px]:px-2.5 py-0.5 sm:py-1 bg-black/75 border border-emerald-500/45 rounded-lg text-[9px] sm:text-[10px] font-bold text-emerald-300 active:bg-emerald-500 active:text-black"
          >
            右舵 <span className="hidden min-[1200px]:inline">E </span>▶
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
          className={`relative w-[84px] h-[84px] min-[410px]:w-[94px] min-[410px]:h-[94px] sm:w-28 sm:h-28 [@media(max-height:500px)]:w-24 [@media(max-height:500px)]:h-24 min-[1200px]:[@media(min-height:641px)]:w-36 min-[1200px]:[@media(min-height:641px)]:h-36 rounded-full border-2 touch-none ${
            joystickActive ? 'border-emerald-400 bg-emerald-950/60' : 'border-emerald-500/35 bg-black/65'
          } flex items-center justify-center transition-colors shadow-[0_0_15px_rgba(16,185,129,0.15)]`}
        >
          {/* Deadzone Ring & Crosshair */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-full h-px bg-emerald-500/20" />
            <div className="absolute h-full w-px bg-emerald-500/20" />
            <div className="w-6 h-6 sm:w-7 sm:h-7 min-[1200px]:w-8 min-[1200px]:h-8 rounded-full border border-emerald-400/25" />
          </div>

          <div
            className={`w-10 h-10 sm:w-11 sm:h-11 min-[1200px]:[@media(min-height:641px)]:w-14 min-[1200px]:[@media(min-height:641px)]:h-14 rounded-full border-2 flex items-center justify-center pointer-events-none ${
              joystickActive
                ? 'border-emerald-300 bg-emerald-500/60 shadow-[0_0_12px_#10b981]'
                : 'border-emerald-400/60 bg-emerald-700/40'
            }`}
            style={{
              transform: `translate(${joystickPos.x}px, ${joystickPos.y}px)`,
            }}
          >
            <div className="w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full bg-emerald-400" />
          </div>
        </div>
      </div>

      {/* Bottom Right: Combat & Multi-Function Throttle Column (clears Google copyright strip & safe area) */}
      <div
        data-testid="right-combat-cluster"
        className="absolute bottom-[max(0.5rem,calc(env(safe-area-inset-bottom,0px)+0.4rem))] min-[1200px]:[@media(min-height:641px)]:bottom-[max(1.25rem,calc(env(safe-area-inset-bottom,0px)+0.85rem))] right-[max(0.375rem,env(safe-area-inset-right,0px))] sm:right-[max(0.75rem,env(safe-area-inset-right,0px))] min-[1200px]:[@media(min-height:641px)]:right-4 flex items-end gap-1 sm:gap-1.5 min-[1200px]:[@media(min-height:641px)]:gap-2.5 pointer-events-auto z-30"
      >
        <div className="flex flex-col sm:flex-row min-[1200px]:[@media(min-height:641px)]:flex-col gap-1 sm:gap-1.5 min-[1200px]:[@media(min-height:641px)]:gap-2 items-end">
          {/* Neat Vertical Column: Target Cycle, Airbrake/Spoilers, Thrust Reverser & Countermeasure Flares */}
          <div className="flex flex-col gap-1 min-[1200px]:[@media(min-height:641px)]:gap-1.5 items-stretch w-[52px] sm:w-[58px] min-[1200px]:[@media(min-height:641px)]:w-auto min-[1200px]:[@media(min-height:641px)]:items-end">
            {hasWeapons && (
              <button
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onCycleTarget();
                }}
                title="切換鎖定目標 (Tab)"
                className="min-h-[26px] sm:min-h-[28px] min-[1200px]:[@media(min-height:641px)]:min-h-0 px-1 sm:px-1.5 min-[1200px]:[@media(min-height:641px)]:px-2 py-0.5 sm:py-1 rounded-lg bg-black/75 border border-red-400/50 text-red-300 flex items-center justify-center gap-0.5 sm:gap-1 text-[8.5px] sm:text-[9px] min-[1200px]:[@media(min-height:641px)]:text-[10px] font-bold whitespace-nowrap active:scale-95 active:bg-red-500 active:text-white"
              >
                <Target className="w-2.5 h-2.5 sm:w-3 sm:h-3 text-red-400 shrink-0" />
                <span>目標</span>
              </button>
            )}

            <button
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggleAirbrake();
              }}
              className={`min-h-[26px] sm:min-h-[28px] min-[1200px]:[@media(min-height:641px)]:min-h-0 px-1 sm:px-1.5 min-[1200px]:[@media(min-height:641px)]:px-2.5 py-0.5 sm:py-1 rounded-lg text-[8.5px] sm:text-[9px] min-[1200px]:[@media(min-height:641px)]:text-[10px] font-bold border whitespace-nowrap transition-all active:scale-95 ${
                airbrakeActive
                  ? 'bg-amber-500 text-black border-amber-300'
                  : 'bg-black/75 text-emerald-300 border-emerald-500/40'
              }`}
            >
              <span className="hidden min-[1200px]:[@media(min-height:641px)]:inline">
                {isCivilian ? '擾流板 (SPLR)' : '減速板 (BRAKE)'}
              </span>
              <span className="min-[1200px]:[@media(min-height:641px)]:hidden">
                {isCivilian ? '擾流' : '減速'}
              </span>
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
                className={`min-h-[26px] sm:min-h-[28px] min-[1200px]:[@media(min-height:641px)]:min-h-0 px-1 sm:px-1.5 min-[1200px]:[@media(min-height:641px)]:px-2.5 py-0.5 sm:py-1 rounded-lg text-[8.5px] sm:text-[9px] min-[1200px]:[@media(min-height:641px)]:text-[10px] font-bold border whitespace-nowrap transition-all active:scale-95 ${
                  reverseThrustActive
                    ? 'bg-amber-400 text-black border-amber-200 shadow-[0_0_12px_rgba(251,191,36,0.5)]'
                    : 'bg-sky-950/85 text-sky-300 border-sky-400/50'
                }`}
              >
                <span className="hidden min-[1200px]:[@media(min-height:641px)]:inline">反推力 (REV)</span>
                <span className="min-[1200px]:[@media(min-height:641px)]:hidden">反推</span>
              </button>
            )}

            {hasWeapons && (
              <button
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onDeployFlare();
                }}
                className="min-h-[26px] sm:min-h-[28px] min-[1200px]:[@media(min-height:641px)]:min-h-0 px-1 sm:px-1.5 min-[1200px]:[@media(min-height:641px)]:px-2.5 py-0.5 sm:py-1 min-[1200px]:[@media(min-height:641px)]:py-1.5 rounded-lg bg-orange-950/85 border border-orange-400 text-orange-300 flex items-center justify-center gap-0.5 text-[8.5px] sm:text-[9px] min-[1200px]:[@media(min-height:641px)]:text-[10px] font-bold whitespace-nowrap active:scale-95 active:bg-orange-500 active:text-black"
              >
                <Flame className="w-2.5 h-2.5 sm:w-3 sm:h-3 min-[1200px]:[@media(min-height:641px)]:w-3.5 min-[1200px]:[@media(min-height:641px)]:h-3.5 text-orange-400 shrink-0" />
                <span>熱焰({flaresLeft})</span>
              </button>
            )}
          </div>

          {hasWeapons && (
            <div className="flex flex-col gap-1 sm:gap-1.5 min-[1200px]:[@media(min-height:641px)]:gap-2 items-center min-[1200px]:[@media(min-height:641px)]:items-end">
              {/* Cannon Hold Button — Independent Pointer Capture so it fires while steering! */}
              <button
                data-testid="btn-fire-gun"
                onPointerDown={handleCannonPointerDown}
                onPointerUp={handleCannonPointerEnd}
                onPointerCancel={handleCannonPointerEnd}
                onLostPointerCapture={handleCannonPointerEnd}
                className={`w-[44px] h-[44px] sm:w-[48px] sm:h-[48px] min-[1200px]:[@media(min-height:641px)]:w-16 min-[1200px]:[@media(min-height:641px)]:h-16 rounded-full border-2 flex flex-col items-center justify-center touch-none transition-transform ${
                  cannonPressed
                    ? 'bg-red-600 text-white border-red-300 scale-95'
                    : 'bg-red-950/85 border-red-500 text-red-300'
                }`}
              >
                <Crosshair className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-red-400 pointer-events-none" />
                <span className="text-[8.5px] sm:text-[9px] font-bold mt-0.5 pointer-events-none">GUN</span>
              </button>

              {/* Missile Launch Button — Instant onPointerDown so it fires immediately while steering! */}
              <button
                data-testid="btn-launch-missile"
                onPointerDown={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onLaunchMissile();
                }}
                className="w-[44px] h-[44px] sm:w-[48px] sm:h-[48px] min-[1200px]:[@media(min-height:641px)]:w-16 min-[1200px]:[@media(min-height:641px)]:h-16 rounded-full bg-sky-950/85 border-2 border-sky-400 text-sky-200 flex flex-col items-center justify-center touch-none active:scale-95 active:bg-sky-500 active:text-white transition-all"
              >
                <Rocket className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-sky-400 pointer-events-none" />
                <span className="text-[8px] sm:text-[8.5px] font-bold mt-0.5 pointer-events-none">MSL({missilesLeft})</span>
              </button>
            </div>
          )}
        </div>

        {/* Quick Throttle Detent Presets */}
        <div className="flex flex-col gap-1 min-[1200px]:[@media(min-height:641px)]:gap-1.5 pb-4 sm:pb-5 [@media(max-height:500px)]:pb-3.5">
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
              className={`min-h-[24px] sm:min-h-[26px] min-[1200px]:[@media(min-height:641px)]:min-h-0 px-1 sm:px-1.5 py-0.5 min-[1200px]:[@media(min-height:641px)]:py-1 rounded-md bg-black/75 border text-[8px] sm:text-[8.5px] font-black hover:bg-zinc-800 active:scale-95 ${
                Math.abs(throttleVal - preset.val) < 0.06
                  ? `${preset.activeCls} bg-zinc-800`
                  : 'border-zinc-700 text-zinc-400'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Stepless Throttle Slider (Multi-Touch Independent Pointer Capture, jitter-free) */}
        <div className="flex flex-col items-center">
          <div
            ref={throttleTrackRef}
            data-testid="throttle-slider"
            onPointerDown={handleThrottlePointerDown}
            onPointerMove={handleThrottlePointerMove}
            onPointerUp={handleThrottlePointerEnd}
            onPointerCancel={handleThrottlePointerEnd}
            onLostPointerCapture={handleThrottlePointerEnd}
            className="relative w-9 sm:w-11 min-[1200px]:[@media(min-height:641px)]:w-14 h-[108px] min-[410px]:h-[118px] sm:h-28 [@media(max-height:500px)]:h-24 min-[1200px]:[@media(min-height:641px)]:h-48 bg-black/75 border-2 border-emerald-500/40 rounded-lg p-1.5 flex flex-col justify-end select-none touch-none"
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

            {/* Engine N1 Spool Indicator Marker */}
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
          <span className="text-[8.5px] sm:text-[9.5px] [@media(max-height:520px)]:text-[8.5px] whitespace-nowrap font-bold text-emerald-300 mt-1 px-1 py-0.5 rounded bg-black/65 border border-emerald-500/25">
            油門 {Math.round(throttleVal * 100)}%
          </span>
        </div>
      </div>
    </div>
  );
};
