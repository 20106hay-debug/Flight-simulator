import React, { useRef, useState, useEffect, useCallback } from 'react';
import { CameraViewMode, FlightInputs, StickSensitivity, WeaponMode } from '../types/flight';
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
}) => {
  const joystickBaseRef = useRef<HTMLDivElement>(null);
  const [joystickPos, setJoystickPos] = useState({ x: 0, y: 0 });
  const [joystickActive, setJoystickActive] = useState(false);
  const joystickPointerId = useRef<number | null>(null);

  const throttleTrackRef = useRef<HTMLDivElement>(null);
  const [throttleVal, setThrottleVal] = useState(throttleValue);
  const throttlePointerId = useRef<number | null>(null);

  const cannonPointerId = useRef<number | null>(null);
  const leftRudderPointerId = useRef<number | null>(null);
  const rightRudderPointerId = useRef<number | null>(null);
  const pressedKeysRef = useRef<Set<string>>(new Set());
  const [cannonPressed, setCannonPressed] = useState(false);

  useEffect(() => {
    setThrottleVal(throttleValue);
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
      const maxRadius = Math.max(36, rect.width * 0.42);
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
    setThrottlePreset,
  ]);

  const sensLabel =
    stickSensitivity === 'soft' ? '柔和' : stickSensitivity === 'sport' ? '靈敏' : '標準';

  return (
    <div className="absolute inset-0 pointer-events-none select-none touch-none">
      {/* Bottom Center Multi-Function Control Deck (多功控制列 - No backdrop-blur over WebGL; keeps Google Maps attribution bar clear) */}
      <div className="absolute bottom-7 [@media(max-height:520px)]:bottom-5 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1.5 [@media(max-height:520px)]:gap-1 pointer-events-auto z-20 max-w-[64vw] [@media(max-height:520px)]:max-w-[46vw]">
        {/* Row 1: Camera Views + Flight Surfaces + FBW/Sensitivity + Weapons */}
        <div className="flex flex-wrap items-center justify-center gap-1 [@media(max-height:520px)]:gap-0.5 bg-black/75 px-2 py-1 [@media(max-height:520px)]:px-1.5 [@media(max-height:520px)]:py-0.5 border border-emerald-500/35 rounded-lg">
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

          <button
            onClick={onToggleMute}
            className="p-1.5 [@media(max-height:520px)]:p-1 bg-zinc-900 border border-emerald-500/40 text-emerald-300 rounded-lg text-xs hover:bg-emerald-950 active:scale-95 transition-all"
          >
            {isMuted ? <VolumeX className="w-3.5 h-3.5 text-red-400" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>

          <button
            onClick={onExportStandalone}
            title="導出為單一獨立 HTML 檔案 (earth_flight.html)"
            className="flex items-center gap-1 px-2 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-1 bg-amber-950/85 border border-amber-500/60 text-amber-300 rounded-lg text-xs font-semibold hover:bg-amber-900 active:scale-95 transition-all"
          >
            <Download className="w-3.5 h-3.5 text-amber-400" />
            <span className="hidden lg:inline">下載單檔</span>
          </button>
        </div>
      </div>

      {/* Bottom Left: Rudder Yaw Pedals + Multi-Touch Virtual Flight Joystick (clears Google logo) */}
      <div className="absolute bottom-8 [@media(max-height:520px)]:bottom-6 left-4 [@media(max-height:520px)]:left-2.5 flex flex-col items-center gap-2 [@media(max-height:520px)]:gap-1 pointer-events-auto">
        <div className="flex items-center gap-2 [@media(max-height:520px)]:gap-1">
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
            className="px-2.5 [@media(max-height:520px)]:px-1.5 py-1 [@media(max-height:520px)]:py-0.5 bg-black/75 border border-emerald-500/40 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold text-emerald-300 active:bg-emerald-500 active:text-black"
          >
            ◀ 左舵 Q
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
            className="px-2.5 [@media(max-height:520px)]:px-1.5 py-1 [@media(max-height:520px)]:py-0.5 bg-black/75 border border-emerald-500/40 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold text-emerald-300 active:bg-emerald-500 active:text-black"
          >
            右舵 E ▶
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
          className={`relative w-24 h-24 md:w-36 md:h-36 [@media(max-height:520px)]:w-24 [@media(max-height:520px)]:h-24 rounded-full border-2 touch-none ${
            joystickActive ? 'border-emerald-400 bg-emerald-950/60' : 'border-emerald-500/35 bg-black/65'
          } flex items-center justify-center transition-colors shadow-[0_0_15px_rgba(16,185,129,0.15)]`}
        >
          {/* Deadzone Ring & Crosshair */}
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="w-full h-px bg-emerald-500/20" />
            <div className="absolute h-full w-px bg-emerald-500/20" />
            <div className="w-6 h-6 md:w-8 md:h-8 rounded-full border border-emerald-400/25" />
          </div>

          <div
            className={`w-10 h-10 md:w-14 md:h-14 [@media(max-height:520px)]:w-10 [@media(max-height:520px)]:h-10 rounded-full border-2 flex items-center justify-center pointer-events-none ${
              joystickActive
                ? 'border-emerald-300 bg-emerald-500/60 shadow-[0_0_12px_#10b981]'
                : 'border-emerald-400/60 bg-emerald-700/40'
            }`}
            style={{
              transform: `translate(${joystickPos.x}px, ${joystickPos.y}px)`,
            }}
          >
            <div className="w-3.5 h-3.5 rounded-full bg-emerald-400" />
          </div>

          <span className="absolute -bottom-4 [@media(max-height:520px)]:-bottom-3 text-[9px] [@media(max-height:520px)]:text-[8px] font-bold text-emerald-400/80 tracking-wider whitespace-nowrap pointer-events-none">
            PITCH / ROLL (雙指可同時射擊)
          </span>
        </div>
      </div>

      {/* Bottom Right: Combat & Multi-Function Throttle Column (clears Google copyright strip) */}
      <div className="absolute bottom-8 [@media(max-height:520px)]:bottom-6 right-4 [@media(max-height:520px)]:right-2.5 flex items-end gap-2.5 [@media(max-height:520px)]:gap-1.5 pointer-events-auto">
        <div className="flex flex-col gap-2 [@media(max-height:520px)]:gap-1 items-end">
          {/* Row: Airbrake, Target Cycle & Countermeasure Flares */}
          <div className="flex flex-col [@media(max-height:520px)]:flex-row [@media(max-height:520px)]:flex-wrap [@media(max-height:520px)]:justify-end [@media(max-height:520px)]:max-w-[112px] gap-1.5 [@media(max-height:520px)]:gap-1 items-end">
            <button
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onCycleTarget();
              }}
              title="切換鎖定目標 (Tab)"
              className="px-2 [@media(max-height:520px)]:px-1.5 py-1 [@media(max-height:520px)]:py-0.5 rounded bg-black/75 border border-red-400/50 text-red-300 flex items-center gap-1 text-[10px] [@media(max-height:520px)]:text-[9px] font-bold active:scale-95 active:bg-red-500 active:text-white"
            >
              <Target className="w-3 h-3 text-red-400" />
              <span>目標</span>
            </button>

            <button
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onToggleAirbrake();
              }}
              className={`px-2.5 [@media(max-height:520px)]:px-1.5 py-1 [@media(max-height:520px)]:py-0.5 rounded text-[10px] [@media(max-height:520px)]:text-[9px] font-bold border transition-all active:scale-95 ${
                airbrakeActive
                  ? 'bg-amber-500 text-black border-amber-300'
                  : 'bg-black/75 text-emerald-300 border-emerald-500/40'
              }`}
            >
              <span className="[@media(max-height:520px)]:hidden">減速板 (BRAKE)</span>
              <span className="hidden [@media(max-height:520px)]:inline">減速</span>
            </button>

            <button
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onDeployFlare();
              }}
              className="px-2.5 [@media(max-height:520px)]:px-1.5 py-1.5 [@media(max-height:520px)]:py-0.5 rounded-lg bg-orange-950/85 border border-orange-400 text-orange-300 flex items-center gap-1 text-[10px] [@media(max-height:520px)]:text-[9px] font-bold active:scale-95 active:bg-orange-500 active:text-black"
            >
              <Flame className="w-3.5 h-3.5 [@media(max-height:520px)]:w-3 [@media(max-height:520px)]:h-3 text-orange-400" />
              <span>熱焰 ({flaresLeft})</span>
            </button>
          </div>

          <div className="flex flex-col [@media(max-height:520px)]:flex-row gap-2 [@media(max-height:520px)]:gap-1.5 items-end">
            {/* Cannon Hold Button — Independent Pointer Capture so it fires while steering! */}
            <button
              data-testid="btn-fire-gun"
              onPointerDown={handleCannonPointerDown}
              onPointerUp={handleCannonPointerEnd}
              onPointerCancel={handleCannonPointerEnd}
              onLostPointerCapture={handleCannonPointerEnd}
              className={`w-14 h-14 md:w-16 md:h-16 [@media(max-height:520px)]:w-12 [@media(max-height:520px)]:h-12 rounded-full border-2 flex flex-col items-center justify-center touch-none transition-transform ${
                cannonPressed
                  ? 'bg-red-600 text-white border-red-300 scale-95'
                  : 'bg-red-950/85 border-red-500 text-red-300'
              }`}
            >
              <Crosshair className="w-4 h-4 text-red-400 pointer-events-none" />
              <span className="text-[9px] font-bold mt-0.5 pointer-events-none">GUN</span>
            </button>

            {/* Missile Launch Button — Instant onPointerDown so it fires immediately while steering! */}
            <button
              data-testid="btn-launch-missile"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onLaunchMissile();
              }}
              className="w-14 h-14 md:w-16 md:h-16 [@media(max-height:520px)]:w-12 [@media(max-height:520px)]:h-12 rounded-full bg-sky-950/85 border-2 border-sky-400 text-sky-200 flex flex-col items-center justify-center touch-none active:scale-95 active:bg-sky-500 active:text-white transition-all"
            >
              <Rocket className="w-4 h-4 text-sky-400 pointer-events-none" />
              <span className="text-[9px] font-bold mt-0.5 pointer-events-none">MSL ({missilesLeft})</span>
            </button>
          </div>
        </div>

        {/* Quick Throttle Detent Presets */}
        <div className="flex flex-col gap-1.5 [@media(max-height:520px)]:gap-1 pb-5 [@media(max-height:520px)]:pb-4">
          {[
            { label: 'AB', val: 1.0, activeCls: 'border-red-400 text-red-300' },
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
              className={`px-1.5 py-1 [@media(max-height:520px)]:py-0.5 rounded bg-black/75 border text-[9px] font-black hover:bg-zinc-800 active:scale-95 ${
                Math.abs(throttleVal - preset.val) < 0.06
                  ? `${preset.activeCls} bg-zinc-800`
                  : 'border-zinc-700 text-zinc-400'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>

        {/* Stepless Throttle Slider (Multi-Touch Independent Pointer Capture) */}
        <div className="flex flex-col items-center">
          <div
            ref={throttleTrackRef}
            onPointerDown={handleThrottlePointerDown}
            onPointerMove={handleThrottlePointerMove}
            onPointerUp={handleThrottlePointerEnd}
            onPointerCancel={handleThrottlePointerEnd}
            onLostPointerCapture={handleThrottlePointerEnd}
            className="relative w-11 md:w-14 [@media(max-height:520px)]:w-10 h-32 md:h-48 [@media(max-height:520px)]:h-28 bg-black/75 border-2 border-emerald-500/40 rounded-lg p-1.5 flex flex-col justify-end select-none touch-none"
          >
            <div className="absolute inset-x-0 top-0 h-[15%] bg-red-500/20 border-b border-red-500/50 flex items-center justify-center pointer-events-none">
              <span className="text-[8px] font-bold text-red-400">AB</span>
            </div>
            <div className="absolute inset-x-0 top-[15%] h-[30%] bg-emerald-500/10 border-b border-emerald-500/30 flex items-center justify-center pointer-events-none">
              <span className="text-[8px] text-emerald-400">MIL</span>
            </div>

            <div
              className={`w-full rounded transition-all duration-75 pointer-events-none ${
                throttleVal > 0.85
                  ? 'bg-gradient-to-t from-emerald-500 via-amber-400 to-red-500'
                  : 'bg-emerald-500'
              }`}
              style={{ height: `${throttleVal * 100}%` }}
            />

            <div
              className="absolute left-0 right-0 h-3.5 bg-emerald-300 border border-white rounded shadow flex items-center justify-center pointer-events-none"
              style={{ bottom: `calc(${throttleVal * 100}% - 7px)` }}
            >
              <div className="w-5 h-0.5 bg-black" />
            </div>
          </div>
          <span className="text-[10px] [@media(max-height:520px)]:text-[9px] font-bold text-emerald-400/90 mt-1">
            油門 {Math.round(throttleVal * 100)}%
          </span>
        </div>
      </div>
    </div>
  );
};
