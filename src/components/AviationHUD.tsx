import React, { useState } from 'react';
import { FlightState, DroneTarget, CameraViewMode, WeaponMode, StickSensitivity } from '../types/flight';
import { AirportInfo } from '../types/geofs';
import { computeNavBearingAndDistance } from '../physics/flightModel';
import { AchievementDef, AchievementProgressSnapshot } from '../physics/achievements';
import { AchievementHudWidget, AchievementNotificationBadge } from './AchievementBadge';
import { getAircraftProfile, getHudThemeForAircraft } from '../data/aircraftConfigs';
import { CollimatedHudOpticsState, getAircraftCanopyOpticsSpec } from '../physics/cockpitOptics';
import { computeCrosswindComponents, evaluateLowAltitudeSafetyCue } from '../physics/weatherSystem';
import {
  DestinationGuidanceTelemetry,
  formatDestinationDistance,
} from '../utils/destinationGuidance';
import { FaultSystemSnapshot } from '../physics/faultSystem';

export interface HudNotice {
  text: string;
  tone: 'emerald' | 'amber' | 'sky' | 'red';
}

export interface AiRouteHudStatus {
  destinationName: string;
  phase: string;
  statusLabel: string;
  remainingDistanceMeters: number;
  etaSeconds: number;
  profileLabel?: string;
}

export interface TargetScreenPos {
  xPct: number;
  yPct: number;
  onScreen: boolean;
}

interface AviationHUDProps {
  flight: FlightState;
  targetDrone: DroneTarget | null;
  targetDistance: number | null;
  targetScreenPos?: TargetScreenPos | null;
  navAirport: AirportInfo | null;
  credits: number;
  score: number;
  cameraMode: CameraViewMode;
  weaponMode: WeaponMode;
  cameraOrbitDeg: { azimuth: number; elevation: number };
  sasEnabled: boolean;
  stickSensitivity: StickSensitivity;
  aircraftId?: string;
  hudNotice?: HudNotice | null;
  aiRouteHud?: AiRouteHudStatus | null;
  achievementProgress?: AchievementProgressSnapshot;
  activeAchievement?: AchievementDef | null;
  onDismissAchievement?: () => void;
  cockpitOptics?: CollimatedHudOpticsState | null;
  onReturnToBase?: () => void;
  miniMapSlot?: React.ReactNode;
  destinationGuidance?: DestinationGuidanceTelemetry | null;
  faultSnapshot?: FaultSystemSnapshot | null;
}

type MfdPage = 'SYS' | 'PFD' | 'WPN' | 'NAV';

export const AviationHUD: React.FC<AviationHUDProps> = ({
  flight,
  targetDrone,
  targetDistance,
  targetScreenPos,
  navAirport,
  credits,
  score,
  cameraMode,
  weaponMode,
  cameraOrbitDeg,
  sasEnabled,
  stickSensitivity,
  aircraftId = 'f16',
  hudNotice,
  aiRouteHud,
  achievementProgress,
  activeAchievement,
  onDismissAchievement,
  cockpitOptics,
  onReturnToBase,
  miniMapSlot,
  destinationGuidance = null,
  faultSnapshot = null,
}) => {
  const [mfdPage, setMfdPage] = useState<MfdPage>('SYS');
  const [mfdExpanded, setMfdExpanded] = useState(true);

  const navData = navAirport
    ? computeNavBearingAndDistance(flight.latitude, flight.longitude, navAirport.lat, navAirport.lon)
    : null;

  const pitchOffset = Math.max(-140, Math.min(140, flight.pitchDeg * 3.5));
  const rollRotation = flight.rollDeg;

  const compassTicks: { deg: number; label: string }[] = [];
  const currentHeading = flight.headingDeg;
  const baseDeg = Math.floor(currentHeading / 5) * 5;
  for (let d = baseDeg - 40; d <= baseDeg + 40; d += 5) {
    const offset = d - currentHeading;
    const deg = ((d % 360) + 360) % 360;
    let label = '';
    if (deg === 0 || deg === 360) label = 'N';
    else if (deg === 90) label = 'E';
    else if (deg === 180) label = 'S';
    else if (deg === 270) label = 'W';
    else if (deg % 10 === 0) label = deg.toString().padStart(3, '0');
    compassTicks.push({ deg: offset, label });
  }

  // Rolling vertical tape tick offsets aligned to live IAS (KT) and ALT (FT)
  const iasTickBase = Math.floor(flight.iasKnots / 20) * 20;
  const iasTicks = [-40, -20, 0, 20, 40].map((step) => {
    const val = iasTickBase + step;
    return { val, offsetPx: (flight.iasKnots - val) * 0.85, major: val % 40 === 0 };
  });
  const altTickBase = Math.floor(flight.altitudeFeet / 100) * 100;
  const altTicks = [-200, -100, 0, 100, 200].map((step) => {
    const val = altTickBase + step;
    return { val, offsetPx: (flight.altitudeFeet - val) * 0.17, major: val % 200 === 0 };
  });

  // Destination bearing diamond caret on top Compass Tape (clamped inside tape edges when off-axis)
  const destCaret = destinationGuidance
    ? (() => {
        const rel = destinationGuidance.relativeBearingDeg;
        const clampedDeg = Math.max(-38, Math.min(38, rel));
        return {
          xPx: clampedDeg * 4.2,
          offAxis: Math.abs(rel) > 38,
          arrived: destinationGuidance.arrived,
          approaching: destinationGuidance.approaching,
        };
      })()
    : null;

  const formatDist = (meters: number) =>
    meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;

  const aircraftProfile = getAircraftProfile(aircraftId);
  const hudTheme = getHudThemeForAircraft(aircraftId);
  const isCivilian = Boolean(aircraftProfile.isCivilian);
  const isRocketHypersonic = Boolean(aircraftProfile.hasRocketEngine || flight.hasRocketEngine);
  const hasWeapons =
    !isCivilian && (aircraftProfile.baseStats.cannonRate > 0 || aircraftProfile.baseStats.missileCount > 0);

  const weaponLabels: Record<WeaponMode, string> = {
    cannon: aircraftProfile.cannonName,
    aim9: 'AIM-9X IR',
    bvr: 'AIM-120 BVR',
  };

  // Real aerodynamic skin / stagnation temperature & thermal load ratio (with physics fallbacks)
  const oatCelsius =
    flight.oatCelsius ?? Math.max(-56.5, 15 - (flight.altitudeMeters / 1000) * 6.5);
  const stagnationTempCelsius =
    flight.stagnationTempCelsius ??
    (oatCelsius + 273.15) * (1 + 0.178 * flight.mach * flight.mach) - 273.15;
  const isHypersonicCraft = isRocketHypersonic || aircraftId === 'darkstar';
  const skinTempCelsius =
    flight.skinTempCelsius ??
    (isHypersonicCraft
      ? oatCelsius +
        (stagnationTempCelsius - oatCelsius) *
          Math.min(1, 0.25 + (flight.thermalGlowIntensity ?? 0))
      : stagnationTempCelsius);
  const thermalLoadRatio = Math.max(
    0,
    Math.min(
      1.25,
      flight.thermalLoadRatio ??
        (isHypersonicCraft
          ? Math.max(
              flight.thermalGlowIntensity ?? 0,
              Math.max(0, (skinTempCelsius - 35) / 1165)
            )
          : Math.max(0, (stagnationTempCelsius - 25) / 185))
    )
  );
  const thermalWarn = Boolean(flight.thermalWarn ?? thermalLoadRatio >= 0.85);
  const displayTempC = Math.round(isHypersonicCraft ? skinTempCelsius : stagnationTempCelsius);
  const tempTag = isHypersonicCraft ? 'SKIN' : 'TAT';
  const tempDisplayText =
    isHypersonicCraft || displayTempC < 0 ? `${displayTempC}°C` : `+${displayTempC}°C`;
  const oatDisplayText = `${Math.round(oatCelsius)}°C`;
  const thermalPctClamped = Math.max(0, Math.min(100, Math.round(thermalLoadRatio * 100)));
  const thermalBarColorClass =
    thermalLoadRatio >= 0.85
      ? 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.85)]'
      : thermalLoadRatio >= 0.45
      ? 'bg-amber-400 shadow-[0_0_6px_rgba(251,191,36,0.6)]'
      : 'bg-cyan-400';
  const thermalTextColorClass =
    thermalLoadRatio >= 0.85
      ? 'text-red-400 font-black'
      : thermalLoadRatio >= 0.45
      ? 'text-amber-300 font-bold'
      : 'text-cyan-300 font-bold';

  // Physiological G-LOC blackout (> 5.5G) & redout (< -1.5G) radial vignette
  const blackoutAlpha =
    flight.gForce > 5.5 ? Math.min(0.86, (flight.gForce - 5.5) / 3.8) : 0;
  const redoutAlpha =
    flight.gForce < -1.5 ? Math.min(0.68, Math.abs(flight.gForce + 1.5) / 2.2) : 0;

  // True Flight Path Marker (Velocity Vector) offsets in px around reticle
  const fpmOffsetX = Math.max(-92, Math.min(92, (flight.driftDeg ?? 0) * 3.5));
  const fpmOffsetY = Math.max(
    -92,
    Math.min(92, (flight.pitchDeg - (flight.fpaDeg ?? flight.pitchDeg)) * 3.5)
  );

  // Gear-down airborne AoA E-bracket (11.5° target approach AoA)
  const showAoaBracket = flight.gearDown && !flight.isOnGround;
  const aoaErrorDeg = flight.aoaDeg - 11.5;
  const aoaColorClass =
    Math.abs(aoaErrorDeg) <= 2.0
      ? 'border-emerald-400 text-emerald-300'
      : aoaErrorDeg > 2.0
      ? 'border-red-400 text-red-300'
      : 'border-amber-400 text-amber-300';

  // ILS Localizer & 3° Glideslope deviation during approach (<2200m or gear down) within 38 km
  const showIls = Boolean(
    navAirport &&
      navData &&
      navData.distanceMeters < 38000 &&
      (flight.gearDown || flight.altitudeMeters < 2200)
  );
  let locNorm = 0;
  let gsNorm = 0;
  if (showIls && navAirport && navData) {
    const locErrDeg = ((navData.bearingDeg - navAirport.runwayHeadingDeg + 540) % 360) - 180;
    locNorm = Math.max(-1, Math.min(1, locErrDeg / 12));
    const targetGsAltM = navData.distanceMeters * Math.tan((3 * Math.PI) / 180);
    const gsErrDeg =
      (Math.atan2(flight.altitudeMeters - targetGsAltM, Math.max(150, navData.distanceMeters)) * 180) /
      Math.PI;
    gsNorm = Math.max(-1, Math.min(1, gsErrDeg / 1.5));
  }

  // Unified GPWS Terrain Pull-Up, Gear-Up Approach & Low-Altitude Safety Cues
  const lowAltSafety = evaluateLowAltitudeSafetyCue({
    isOnGround: flight.isOnGround,
    gearDown: flight.gearDown,
    altitudeMeters: flight.altitudeMeters,
    vsiFpm: flight.vsiFpm,
    speedKmh: flight.speedKmh,
  });
  const gpwsActive = lowAltSafety.gpwsPullUp;

  // Dynamic weather, IFR visibility, icing, and runway crosswind / crab angle cues
  const icingLevel = Math.max(0, Math.min(1, flight.icingLevel ?? 0));
  const icingPct = Math.round(icingLevel * 100);
  const windShearIntensity = Math.max(0, Math.min(1, flight.windShearIntensity ?? 0));
  const windGustKnots = flight.windGustKnots ?? flight.windSpeedKnots ?? 0;
  const hasSignificantGusts =
    flight.windSpeedKnots !== undefined && windGustKnots >= flight.windSpeedKnots + 4;
  const ifrVisMeters = flight.visibilityMeters ?? 50000;
  const showIfrVis = ifrVisMeters < 12000 && flight.altitudeMeters < 16000;
  const ifrVisText =
    ifrVisMeters >= 1000
      ? `${(ifrVisMeters / 1000).toFixed(1)}KM`
      : `${Math.round(ifrVisMeters)}M`;
  const approachCrosswind =
    !flight.isOnGround &&
    (flight.gearDown || flight.altitudeMeters < 1800) &&
    navAirport &&
    flight.windSpeedKnots !== undefined &&
    flight.windDirectionDeg !== undefined
      ? computeCrosswindComponents(
          flight.windDirectionDeg,
          flight.windSpeedKnots,
          navAirport.runwayHeadingDeg,
          flight.tasKnots ?? flight.speedKnots ?? 145
        )
      : null;
  const icingCautionActive = icingLevel >= 0.28 && !flight.antiIceEnabled && !flight.isStalled && !gpwsActive;

  return (
    <div
      data-hud-style={hudTheme.style}
      className="absolute inset-0 pointer-events-none select-none overflow-hidden font-mono text-[var(--hud)]"
      style={
        {
          '--hud': hudTheme.primaryHex,
          '--hud-sub': hudTheme.secondaryHex,
          '--hud-border': hudTheme.borderRgba,
          '--hud-glow': hudTheme.glowRgba,
        } as React.CSSProperties
      }
    >
      {/* Physiological >7G G-LOC Tunnel Vision & Negative-G Redout Overlay */}
      {blackoutAlpha > 0.01 && (
        <div
          className="absolute inset-0 z-30 pointer-events-none transition-opacity duration-100"
          style={{
            opacity: blackoutAlpha,
            background:
              'radial-gradient(circle at 50% 50%, rgba(0,0,0,0.06) 24%, rgba(0,0,0,0.72) 56%, rgba(0,0,0,0.98) 88%)',
          }}
        />
      )}
      {redoutAlpha > 0.01 && (
        <div
          className="absolute inset-0 z-30 pointer-events-none transition-opacity duration-100"
          style={{
            opacity: redoutAlpha,
            background:
              'radial-gradient(circle at 50% 50%, rgba(127,29,29,0.08) 26%, rgba(153,27,27,0.65) 62%, rgba(69,10,10,0.94) 92%)',
          }}
        />
      )}
      {flight.gForce > 7.0 && (
        <div className="absolute bottom-[28%] left-1/2 -translate-x-1/2 z-30 px-3 py-0.5 bg-red-950/90 border border-red-400 text-red-200 font-black text-[10px] sm:text-xs tracking-widest rounded animate-pulse">
          G-LOC CRITICAL ({flight.gForce.toFixed(1)}G)
        </div>
      )}
      {/* Top Bar: Aircraft-Matched Military Compass Tape & Quick Stats */}
      <div
        data-testid="hud-compass"
        className="absolute top-[162px] sm:top-2 [@media(max-height:520px)]:top-1 left-0 right-0 flex flex-col items-center"
      >
        <div className="relative w-40 sm:w-64 md:w-80 lg:w-96 [@media(max-height:520px)]:w-52 h-7 sm:h-10 [@media(max-height:520px)]:h-7 border-b border-[var(--hud-border)] bg-black/72 shadow-[0_2px_10px_rgba(0,0,0,0.45)] flex items-center justify-center overflow-hidden">
          <div className="absolute top-0 bottom-0 w-0.5 bg-[var(--hud)] z-10" />
          <div className="absolute top-0 w-2 h-1.5 bg-[var(--hud)] z-10" />

          <div className="relative flex items-center justify-center w-full">
            {compassTicks.map((tick, i) => (
              <div
                key={i}
                className="absolute flex flex-col items-center"
                style={{ transform: `translateX(${tick.deg * 4.2}px)` }}
              >
                <div className={`w-0.5 bg-[var(--hud)] opacity-85 ${tick.label ? 'h-2.5 sm:h-3 [@media(max-height:520px)]:h-2' : 'h-1.5'}`} />
                {tick.label && (
                  <span className="text-[9px] sm:text-[10px] [@media(max-height:520px)]:text-[8px] font-bold text-[var(--hud)] mt-0.5 [text-shadow:0_1px_2px_rgba(0,0,0,0.95)]">
                    {tick.label}
                  </span>
                )}
              </div>
            ))}
            {destCaret && (
              <div
                data-testid="hud-compass-dest-bug"
                className="absolute top-0.5 z-20 flex flex-col items-center transition-transform duration-75"
                style={{ transform: `translateX(${destCaret.xPx}px)` }}
              >
                <div
                  className={`w-2 h-2 rotate-45 border ${
                    destCaret.arrived
                      ? 'bg-emerald-400 border-emerald-200'
                      : destCaret.approaching
                      ? 'bg-amber-400 border-amber-100'
                      : destCaret.offAxis
                      ? 'bg-cyan-400/80 border-cyan-100'
                      : 'bg-sky-300 border-white'
                  } shadow-[0_0_6px_rgba(56,189,248,0.85)]`}
                />
              </div>
            )}
          </div>
        </div>

        <div className="mt-0.5 sm:mt-1 flex items-center gap-1.5 sm:gap-2 flex-wrap justify-center max-w-[92vw]">
          <div className="px-2 sm:px-2.5 [@media(max-height:520px)]:px-1.5 py-0.5 bg-black/75 border border-[var(--hud-border)] rounded text-[10px] sm:text-xs [@media(max-height:520px)]:text-[10px] font-bold tracking-widest [text-shadow:0_1px_2px_rgba(0,0,0,0.95)]">
            HDG {String(flight.headingDeg).padStart(3, '0')}°
          </div>

          {destinationGuidance && (
            <div
              data-testid="hud-dest-readout"
              className={`px-2 sm:px-2.5 [@media(max-height:520px)]:px-1.5 py-0.5 bg-black/75 border rounded text-[10px] sm:text-xs [@media(max-height:520px)]:text-[10px] font-bold flex items-center gap-1 sm:gap-1.5 ${
                destinationGuidance.arrived
                  ? 'border-emerald-400/75 text-emerald-300'
                  : destinationGuidance.approaching
                  ? 'border-amber-400/75 text-amber-300'
                  : 'border-sky-400/70 text-sky-200'
              }`}
            >
              <span>◆ {destinationGuidance.target.icao || destinationGuidance.target.name.slice(0, 8)}</span>
              <span className="opacity-90">
                {String(destinationGuidance.bearingDeg).padStart(3, '0')}° · {formatDestinationDistance(destinationGuidance.distanceMeters)}
              </span>
            </div>
          )}

          {navAirport && navData && (
            <div className="px-2 sm:px-2.5 [@media(max-height:520px)]:px-1.5 py-0.5 bg-black/72 border border-[var(--hud-border)] rounded text-[10px] sm:text-xs [@media(max-height:520px)]:text-[10px] font-bold text-[var(--hud)] flex items-center gap-1 sm:gap-1.5">
              <span>NAV: {navAirport.icao} ({navAirport.runwayDesignator})</span>
              <span className="text-[var(--hud-sub)]">
                {String(navData.bearingDeg).padStart(3, '0')}° · {formatDist(navData.distanceMeters)}
              </span>
            </div>
          )}
        </div>

        {aiRouteHud && (
          <div
            data-testid="hud-ai-route-banner"
            className="mt-1 px-2.5 py-0.5 bg-black/75 border border-[var(--hud-border)] rounded text-[9px] sm:text-[11px] font-bold text-[var(--hud)] flex items-center gap-2 max-w-[90vw] truncate"
          >
            <span className="px-1 py-0.2 bg-[var(--hud)] text-black rounded text-[8px] sm:text-[9px] font-black">
              AI {aiRouteHud.phase}
            </span>
            {aiRouteHud.profileLabel && (
              <span className="hidden md:inline px-1 py-0.2 rounded border border-[var(--hud-border)] text-[8px] text-[var(--hud-sub)] whitespace-nowrap">
                {aiRouteHud.profileLabel}
              </span>
            )}
            <span className="truncate max-w-[160px] sm:max-w-[260px]">
              {aiRouteHud.statusLabel}
            </span>
            <span className="text-[var(--hud-sub)] whitespace-nowrap">
              {formatDist(aiRouteHud.remainingDistanceMeters)} · {Math.floor(aiRouteHud.etaSeconds / 60)}m{String(Math.round(aiRouteHud.etaSeconds % 60)).padStart(2, '0')}s
            </span>
          </div>
        )}
      </div>

      {/* Top Left Unified Dock: Telemetry Card + Status Badges + MiniMapRadar + Achievement Counter */}
      <div className="absolute top-2 sm:top-3 [@media(max-height:640px)]:top-1.5 left-2 sm:left-3 z-20 flex flex-col items-start gap-2 [@media(max-height:640px)]:gap-1.5 pointer-events-none">
        <div
          data-testid="hud-top-left-telemetry"
          className="w-fit max-w-[min(56vw,320px)] sm:max-w-[320px] md:max-w-[348px] [@media(max-height:640px)]:max-w-[296px] text-[9px] sm:text-xs [@media(max-height:640px)]:text-[9.5px] flex flex-col gap-1 [@media(max-height:640px)]:gap-0.5 bg-black/68 px-2 py-1.5 sm:px-2.5 sm:py-2 [@media(max-height:640px)]:px-1.5 [@media(max-height:640px)]:py-1 border border-[var(--hud-border)] rounded tabular-nums drop-shadow-[0_0_4px_var(--hud-glow)]"
        >
          <div className="flex items-center gap-1.5 sm:gap-2.5 font-black tracking-wider whitespace-nowrap">
            <span className={flight.gForce > 7.0 ? 'text-red-400' : 'text-[var(--hud)]'}>
              G {flight.gForce.toFixed(1)}
            </span>
            <span>M {flight.mach.toFixed(2)}</span>
            <span className={Math.abs(flight.aoaDeg) > 18 ? 'text-amber-300' : 'text-[var(--hud)]'}>
              AOA {flight.aoaDeg.toFixed(1)}°
            </span>
          </div>

          {/* Aerodynamic Skin / Stagnation Temperature & Color-Graded Thermal Bar */}
          <div data-testid="hud-thermal-telemetry" className="w-full flex flex-col gap-0.5">
            <div className="flex items-center justify-between gap-2 text-[8.5px] sm:text-[10px] [@media(max-height:640px)]:text-[9px] leading-tight whitespace-nowrap">
              <div className="flex items-center gap-1.5">
                <span className="text-[var(--hud)] opacity-75">{tempTag}:</span>
                <span data-testid="hud-skin-temp" className={thermalTextColorClass}>
                  {tempDisplayText}
                </span>
                <span className="hidden sm:inline text-zinc-400">OAT {oatDisplayText}</span>
              </div>
              {thermalWarn ? (
                <span
                  data-testid="hud-temp-warn"
                  className="text-red-400 font-black tracking-wider animate-pulse"
                >
                  TEMP WARN
                </span>
              ) : (
                <span className="text-[var(--hud)] opacity-75">{thermalPctClamped}%</span>
              )}
            </div>
            <div className="w-full h-1 sm:h-1.5 rounded-sm bg-white/10 overflow-hidden">
              <div
                data-testid="hud-thermal-bar"
                className={`h-full transition-all duration-150 ${thermalBarColorClass}`}
                style={{ width: `${Math.max(4, thermalPctClamped)}%` }}
              />
            </div>
            {thermalWarn && (
              <div className="hidden sm:block text-[8.5px] text-red-300/90 font-semibold tracking-wide">
                CLIMB / THROTTLE DOWN
              </div>
            )}
          </div>

          {(icingLevel >= 0.04 || flight.antiIceEnabled || flight.inIcingConditions) && (
            <div className="flex items-center justify-between gap-2 text-[8.5px] sm:text-[9.5px] leading-tight whitespace-nowrap">
              <span
                data-testid="hud-icing-badge"
                className={`font-bold ${
                  icingLevel >= 0.35
                    ? 'text-red-300 animate-pulse'
                    : icingLevel >= 0.08 || flight.inIcingConditions
                    ? 'text-amber-300'
                    : 'text-sky-300'
                }`}
              >
                ICE {icingPct}%
                {flight.inIcingConditions && !flight.antiIceEnabled ? ' · ACCRETING' : ''}
              </span>
              <span
                data-testid="hud-anti-ice-status"
                className={`px-1 rounded text-[8px] font-black border ${
                  flight.antiIceEnabled
                    ? 'bg-cyan-500/25 border-cyan-300/75 text-cyan-200'
                    : 'bg-zinc-900/80 border-zinc-700 text-zinc-400'
                }`}
              >
                {flight.antiIceEnabled ? 'ANTI-ICE ON' : 'A/ICE OFF (I)'}
              </span>
            </div>
          )}

          {(flight.supercruiseActive ||
            flight.cobraMode ||
            flight.scramjetActive ||
            isRocketHypersonic ||
            flight.rcsActive ||
            (flight.plasmaHeatIntensity ?? 0) > 0.05 ||
            (flight.thermalGlowIntensity ?? 0) > 0.05 ||
            windShearIntensity >= 0.45 ||
            flight.reverseThrustActive ||
            (isCivilian && flight.spoilersDeployed)) && (
            <div className="hidden sm:flex flex-wrap items-center gap-1.5 pt-0.5">
              {flight.supercruiseActive && (
                <span
                  data-testid="hud-supercruise-badge"
                  className="whitespace-nowrap px-1.5 py-0.5 leading-none rounded bg-cyan-400/20 border border-cyan-300/70 text-cyan-200 text-[8.5px] font-black tracking-wider"
                >
                  SUPERCRUISE
                </span>
              )}
              {flight.cobraMode && (
                <span
                  data-testid="hud-cobra-badge"
                  className="whitespace-nowrap px-1.5 py-0.5 leading-none rounded bg-fuchsia-500/25 border border-fuchsia-300/80 text-fuchsia-200 text-[8.5px] font-black tracking-wider animate-pulse"
                >
                  COBRA 110°
                </span>
              )}
              {flight.scramjetActive && (
                <span
                  data-testid="hud-scramjet-badge"
                  className="whitespace-nowrap px-1.5 py-0.5 leading-none rounded bg-sky-500/25 border border-sky-300/80 text-sky-200 text-[8.5px] font-black tracking-wider"
                >
                  SCRAMJET
                </span>
              )}
              {isRocketHypersonic && (
                <span
                  data-testid="hud-rocket-badge"
                  className="whitespace-nowrap px-1.5 py-0.5 leading-none rounded bg-amber-500/25 border border-amber-300/80 text-amber-200 text-[8.5px] font-black tracking-wider"
                >
                  XLR99 {flight.throttle > 0.04 ? 'BURN' : 'ARMED'}
                </span>
              )}
              {flight.rcsActive && (
                <span
                  data-testid="hud-rcs-badge"
                  className="whitespace-nowrap px-1.5 py-0.5 leading-none rounded bg-cyan-500/25 border border-cyan-300/80 text-cyan-200 text-[8.5px] font-black tracking-wider animate-pulse"
                >
                  BALLISTIC RCS
                </span>
              )}
              {(flight.plasmaHeatIntensity ?? 0) > 0.05 && (
                <span
                  data-testid="hud-plasma-badge"
                  className="whitespace-nowrap px-1.5 py-0.5 leading-none rounded bg-orange-500/25 border border-orange-300/80 text-orange-200 text-[8.5px] font-black tracking-wider"
                >
                  PLASMA {Math.round((flight.plasmaHeatIntensity ?? 0) * 100)}%
                </span>
              )}
              {(flight.thermalGlowIntensity ?? 0) > 0.05 && (
                <span
                  data-testid="hud-thermal-badge"
                  className="whitespace-nowrap px-1.5 py-0.5 leading-none rounded bg-orange-500/25 border border-orange-300/80 text-orange-200 text-[8.5px] font-black tracking-wider"
                >
                  THERMAL {Math.round((flight.thermalGlowIntensity ?? 0) * 100)}%
                </span>
              )}
              {flight.reverseThrustActive && (
                <span
                  data-testid="hud-reverse-badge"
                  className="whitespace-nowrap px-1.5 py-0.5 leading-none rounded bg-amber-500/30 border border-amber-300 text-amber-200 text-[8.5px] font-black tracking-wider"
                >
                  REV THRUST
                </span>
              )}
              {windShearIntensity >= 0.45 && (
                <span
                  data-testid="hud-windshear-badge"
                  className="whitespace-nowrap px-1.5 py-0.5 leading-none rounded bg-amber-500/25 border border-amber-300/80 text-amber-200 text-[8.5px] font-black tracking-wider animate-pulse"
                >
                  WIND SHEAR
                </span>
              )}
              {isCivilian && flight.spoilersDeployed && (
                <span
                  data-testid="hud-spoilers-badge"
                  className="whitespace-nowrap px-1.5 py-0.5 leading-none rounded bg-sky-500/25 border border-sky-300 text-sky-200 text-[8.5px] font-black tracking-wider"
                >
                  SPLRS
                </span>
              )}
            </div>
          )}

          <div className="flex items-center gap-1 sm:gap-2 text-[8.5px] sm:text-[10px] [@media(max-height:640px)]:text-[9px] leading-tight">
            <span className="text-[var(--hud)] opacity-75 font-semibold hidden sm:inline">POS:</span>
            <span className="text-[var(--hud)] opacity-90 font-mono whitespace-nowrap">
              {flight.latitude >= 0 ? `${flight.latitude.toFixed(2)}°N` : `${Math.abs(flight.latitude).toFixed(2)}°S`},{' '}
              {flight.longitude >= 0 ? `${flight.longitude.toFixed(2)}°E` : `${Math.abs(flight.longitude).toFixed(2)}°W`}
            </span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2 text-[8.5px] sm:text-[10px] [@media(max-height:640px)]:text-[9px] leading-tight">
            <span className="text-[var(--hud)] opacity-75">CR:</span>
            <span className="text-amber-300 font-bold tracking-wider">${credits.toLocaleString()}</span>
            <span className="text-[var(--hud)] opacity-75 ml-0.5 sm:ml-2">PTS:</span>
            <span className="text-[var(--hud)] font-bold">{score}</span>
          </div>
        </div>

        {(miniMapSlot || achievementProgress) && (
          <div className="flex flex-col [@media(max-height:640px)]:flex-row [@media(max-height:640px)]:items-center items-start gap-2 [@media(max-height:640px)]:gap-2 pointer-events-none">
            {miniMapSlot}
            {achievementProgress && <AchievementHudWidget progress={achievementProgress} embedded />}
          </div>
        )}
      </div>

      {/* Top Right: Camera Orbit Status & Toggleable Multi-Function Display (MFD) */}
      <div
        data-testid="hud-top-right"
        className="absolute top-2 sm:top-3 [@media(max-height:520px)]:top-1.5 right-2 sm:right-3 max-w-[40vw] sm:max-w-none flex flex-col items-end gap-1.5 z-10"
      >
        <div className="text-[9px] sm:text-xs [@media(max-height:520px)]:text-[10px] flex flex-col items-end gap-0.5 bg-black/65 p-1 sm:p-2 [@media(max-height:520px)]:p-1 border border-[var(--hud-border)] rounded">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <span className="text-[var(--hud)] opacity-75">CAM:</span>
            <span className="text-[var(--hud)] font-bold uppercase">{cameraMode}</span>
            <span className="hidden sm:inline text-[10px] text-[var(--hud-sub)]">
              ({cameraOrbitDeg.azimuth >= 0 ? `+${cameraOrbitDeg.azimuth}` : cameraOrbitDeg.azimuth}° / {cameraOrbitDeg.elevation >= 0 ? `+${cameraOrbitDeg.elevation}` : cameraOrbitDeg.elevation}°)
            </span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <span className="text-[var(--hud)] opacity-75">FLCS:</span>
            <span data-testid="hud-flcs-mode" className="font-bold text-[var(--hud)]">
              {sasEnabled
                ? isCivilian
                  ? 'AIRBUS FBW +2.5G'
                  : aircraftId === 'x15'
                  ? flight.rcsActive
                    ? 'BALLISTIC RCS'
                    : 'XLR99 AERO'
                  : aircraftId === 'su57'
                  ? flight.cobraMode
                    ? 'COBRA 110°'
                    : 'TVC 3D / 60°'
                  : aircraftId === 'darkstar'
                  ? flight.scramjetActive
                    ? 'TBCC SCRAMJET'
                    : 'HYPERSONIC'
                  : flight.tvcActive
                  ? 'TVC ±20° / 60°'
                  : 'FBW +9G/-3G'
                : 'DIRECT'}
            </span>
            <span className="hidden sm:inline text-[9px] text-zinc-400">拖曳畫面旋轉視角</span>
          </div>
        </div>

        {/* MFD Multi-Function Display Widget (desktop >=1200x641) */}
        <div className="pointer-events-auto bg-black/75 border border-[var(--hud-border)] rounded w-52 overflow-hidden hidden xl:block [@media(max-height:640px)]:hidden">
          <div className="flex items-center justify-between px-1.5 py-1 bg-black/80 border-b border-[var(--hud-border)]">
            <div className="flex items-center gap-1">
              {(['SYS', 'PFD', 'WPN', 'NAV'] as MfdPage[]).map((pg) => (
                <button
                  key={pg}
                  onClick={() => {
                    setMfdPage(pg);
                    setMfdExpanded(true);
                  }}
                  className={`px-1.5 py-0.5 rounded text-[9px] font-black transition-colors ${
                    mfdPage === pg && mfdExpanded
                      ? 'bg-[var(--hud)] text-black'
                      : 'text-[var(--hud-sub)] hover:bg-white/10'
                  }`}
                >
                  {(isCivilian || !hasWeapons) && pg === 'WPN' ? 'ENG' : pg}
                </button>
              ))}
            </div>
            <button
              onClick={() => setMfdExpanded((v) => !v)}
              className="text-[9px] text-[var(--hud)] px-1 hover:text-white"
            >
              {mfdExpanded ? '▾' : '▸'}
            </button>
          </div>

          {mfdExpanded && (
            <div className="p-2 text-[10px] space-y-1">
              {mfdPage === 'SYS' && (
                <>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">FBW / STICK</span>
                    <span className="text-cyan-300 font-bold uppercase">
                      {sasEnabled
                        ? isCivilian
                          ? 'NORMAL LAW'
                          : aircraftId === 'x15'
                          ? flight.rcsActive
                            ? 'RCS BALLISTIC'
                            : 'X-15 AERO'
                          : aircraftId === 'su57'
                          ? flight.cobraMode
                            ? 'COBRA 110°'
                            : 'TVC 3D 60°'
                          : aircraftId === 'darkstar'
                          ? flight.scramjetActive
                            ? 'SCRAMJET M6'
                            : 'TBCC TURBO'
                          : flight.tvcActive
                          ? 'TVC 60° AoA'
                          : 'SAS ON'
                        : 'RAW'}{' '}
                      · {stickSensitivity}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">AIRFRAME</span>
                    <span
                      className={
                        !faultSnapshot?.hasActiveIssue
                          ? 'text-emerald-300 font-bold'
                          : faultSnapshot.alertLevel === 'critical'
                          ? 'text-red-300 font-bold animate-pulse'
                          : 'text-amber-300 font-bold'
                      }
                    >
                      {!faultSnapshot?.hasActiveIssue
                        ? 'INTACT · 100%'
                        : `${faultSnapshot.alertLevel === 'critical' ? 'CRIT' : 'FAULT'} · ${Math.round(
                            Math.min(
                              faultSnapshot.thrustMult,
                              faultSnapshot.controlMult,
                              1 - faultSnapshot.fatigueRatio * 0.5
                            ) * 100
                          )}%`}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">SURFACES</span>
                    <span className="text-sky-300 font-bold">
                      G:{flight.gearDown ? 'DN' : 'UP'} F:{flight.flapsLevel * 15}° B:{flight.wheelBrakes ? 'ON' : 'OFF'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">{tempTag} / OAT</span>
                    <span className={thermalTextColorClass}>
                      {tempDisplayText} / {oatDisplayText}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">ICE / A-ICE</span>
                    <span className={icingLevel >= 0.25 && !flight.antiIceEnabled ? 'text-amber-300 font-bold' : 'text-cyan-300 font-bold'}>
                      {icingPct}% · {flight.antiIceEnabled ? 'ON' : 'OFF'}
                    </span>
                  </div>
                </>
              )}
              {mfdPage === 'PFD' && (
                <>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">AoA / β SLIP</span>
                    <span className="text-emerald-300 font-bold">
                      α {flight.aoaDeg}° / β {(flight.betaDeg ?? 0).toFixed(1)}°
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">IAS / qBAR</span>
                    <span className="text-emerald-300 font-bold">
                      {flight.iasKnots}KT · {(flight.dynamicPressureKpa ?? 0).toFixed(1)}kPa
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">CL / CD</span>
                    <span className="text-cyan-300 font-bold">
                      {(flight.liftCoeff ?? 0).toFixed(2)} / {(flight.dragCoeff ?? 0).toFixed(3)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">VSI / STATE</span>
                    <span className="text-amber-300 font-bold">
                      {flight.vsiFpm >= 0 ? `+${flight.vsiFpm}` : flight.vsiFpm} fpm
                    </span>
                  </div>
                </>
              )}
              {mfdPage === 'WPN' &&
                (isRocketHypersonic ? (
                  <>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">XLR99 CHAMBER</span>
                      <span className="text-amber-300 font-bold">
                        {flight.throttle > 0.04 ? `${Math.round(flight.throttle * 600)} PSI` : 'SHUTOFF'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">RCS BALLISTIC</span>
                      <span className={flight.rcsActive ? 'text-cyan-300 font-bold' : 'text-emerald-300 font-bold'}>
                        {flight.rcsActive ? `ACTIVE (${Math.round((flight.rcsBlend ?? 1) * 100)}%)` : 'AERO MODE'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">INCONEL-X SKIN</span>
                      <span
                        className={
                          thermalWarn
                            ? 'text-red-400 font-black'
                            : thermalLoadRatio > 0.45
                            ? 'text-orange-300 font-bold'
                            : 'text-cyan-300 font-bold'
                        }
                      >
                        {Math.round(skinTempCelsius)}°C
                      </span>
                    </div>
                  </>
                ) : isCivilian ? (
                  <>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">TRENT XWB N1</span>
                      <span className="text-sky-300 font-bold">
                        {Math.round(24 + flight.throttle * 74)}% / {Math.round(24 + flight.throttle * 74)}%
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">THRUST MODE</span>
                      <span className={flight.reverseThrustActive ? 'text-amber-300 font-bold' : 'text-emerald-300 font-bold'}>
                        {flight.reverseThrustActive
                          ? 'REV MAX'
                          : flight.throttle > 0.9
                          ? 'TOGA'
                          : flight.throttle > 0.72
                          ? 'CLB / CRZ'
                          : 'IDLE / APP'}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">SPOILERS</span>
                      <span className={flight.spoilersDeployed ? 'text-amber-300 font-bold' : 'text-zinc-400 font-bold'}>
                        {flight.spoilersDeployed ? 'DEPLOYED' : 'RETRACTED'}
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">ACTIVE WPN</span>
                      <span className="text-amber-300 font-bold">{weaponLabels[weaponMode]}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">GUN / MSL</span>
                      <span className="text-emerald-300 font-bold">
                        {flight.cannonAmmo} / {flight.missilesLeft}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-zinc-400">DECOY FLARES</span>
                      <span className="text-orange-300 font-bold">{flight.flaresLeft} CHAFF/FLR</span>
                    </div>
                  </>
                ))}
              {mfdPage === 'NAV' && (
                <>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">DEST ICAO</span>
                    <span className="text-sky-300 font-bold">{navAirport?.icao || 'NONE'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">RWY HDG</span>
                    <span className="text-sky-300 font-bold">
                      {navAirport ? `${navAirport.runwayHeadingDeg}° (${navAirport.runwayLengthMeters}m)` : '--'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">BRG / DIST</span>
                    <span className="text-emerald-300 font-bold">
                      {navData ? `${String(navData.bearingDeg).padStart(3, '0')}° / ${formatDist(navData.distanceMeters)}` : '--'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">WND / VIS</span>
                    <span className="text-cyan-300 font-bold">
                      {flight.windSpeedKnots ?? 0}
                      {hasSignificantGusts ? `G${windGustKnots}` : ''}KT · {showIfrVis ? ifrVisText : 'CAVOK'}
                    </span>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Center Flight Ladder, Flight Path Marker, EEGS Gun Funnel, AoA E-Bracket & ILS Needles */}
      {(() => {
        const centerSymbology = (
          <>
            {/* Aircraft Boresight / Gun Cross Symbol */}
            <div className="relative w-8 h-8 flex items-center justify-center [filter:drop-shadow(0_0_2px_rgba(0,0,0,0.92))]">
              <div className="w-2.5 h-2.5 border border-[var(--hud)] rounded-full shadow-[0_0_4px_var(--hud-glow)]" />
              <div className="absolute w-4 h-0.5 bg-[var(--hud)] opacity-90 -left-4" />
              <div className="absolute w-4 h-0.5 bg-[var(--hud)] opacity-90 -right-4" />
            </div>

            {/* True Flight Path Marker (Velocity Vector) */}
            <div
              data-testid="hud-fpm"
              className="absolute w-6 h-6 flex items-center justify-center transition-transform duration-75 [filter:drop-shadow(0_0_2px_rgba(0,0,0,0.92))]"
              style={{ transform: `translate(${fpmOffsetX}px, ${fpmOffsetY}px)` }}
            >
              <div className="w-3.5 h-3.5 border-2 border-[var(--hud)] rounded-full shadow-[0_0_6px_var(--hud-glow)]" />
              <div className="absolute w-3.5 h-0.5 bg-[var(--hud)] -left-3" />
              <div className="absolute w-3.5 h-0.5 bg-[var(--hud)] -right-3" />
              <div className="absolute h-2.5 w-0.5 bg-[var(--hud)] -top-2" />
            </div>

            {/* EEGS (Enhanced Envelope Gunsight) Funnel when Cannon is selected (armed fighters only) */}
            {hasWeapons && weaponMode === 'cannon' && (
              <svg
                data-testid="hud-eegs-funnel"
                viewBox="0 0 220 220"
                className="absolute w-52 h-52 overflow-visible drop-shadow-[0_0_5px_var(--hud-glow)]"
                style={{ transform: `translate(${fpmOffsetX * 0.45}px, ${fpmOffsetY * 0.45}px)` }}
              >
                <path
                  d="M 96 70 Q 91 124 62 188 M 124 70 Q 129 124 158 188"
                  fill="none"
                  stroke={hudTheme.primaryHex}
                  strokeWidth="1.6"
                  strokeOpacity="0.88"
                />
                <line x1="98" y1="95" x2="122" y2="95" stroke={hudTheme.primaryHex} strokeWidth="1.2" strokeDasharray="3 3" />
                <line x1="88" y1="130" x2="132" y2="130" stroke={hudTheme.primaryHex} strokeWidth="1.2" strokeDasharray="3 3" />
                <circle cx="110" cy="110" r="2.5" fill={hudTheme.primaryHex} />
                <text
                  x="110"
                  y="198"
                  textAnchor="middle"
                  fill={hudTheme.primaryHex}
                  fontSize="9"
                  fontWeight="bold"
                  stroke={hudTheme.strokeBgRgba}
                  strokeWidth="2.5"
                  paintOrder="stroke"
                >
                  EEGS {flight.cannonAmmo}
                </text>
              </svg>
            )}

            {/* Gear-Down Airborne Landing AoA E-Bracket */}
            {showAoaBracket && (
              <div
                className={`absolute -translate-x-24 w-3 h-10 border-l-2 border-y-2 flex items-center ${aoaColorClass}`}
              >
                <div
                  className="w-2.5 h-0.5 bg-current transition-transform duration-75"
                  style={{
                    transform: `translateY(${Math.max(-16, Math.min(16, -aoaErrorDeg * 3.2))}px)`,
                  }}
                />
                <span className="ml-1.5 text-[8px] font-bold whitespace-nowrap">
                  {Math.abs(aoaErrorDeg) <= 2.0 ? 'ON SPD' : aoaErrorDeg > 2.0 ? 'SLOW' : 'FAST'}
                </span>
              </div>
            )}

            {/* ILS Localizer & 3° Glideslope Deviation Bars */}
            {showIls && (
              <div className="absolute w-44 h-44 pointer-events-none flex items-center justify-center">
                <div
                  className="absolute h-28 w-0.5 bg-[var(--hud)] opacity-90 shadow-[0_0_6px_var(--hud-glow)] transition-transform duration-100"
                  style={{ transform: `translateX(${locNorm * 58}px)` }}
                />
                <div
                  className="absolute w-28 h-0.5 bg-[var(--hud)] opacity-90 shadow-[0_0_6px_var(--hud-glow)] transition-transform duration-100"
                  style={{ transform: `translateY(${gsNorm * 58}px)` }}
                />
                <span className="absolute -top-4 right-0 px-1 bg-black/55 rounded text-[8px] font-bold text-[var(--hud)] tracking-wider whitespace-nowrap">
                  ILS LOC / GS
                </span>
              </div>
            )}

            {/* Roll & Pitch Linked Pitch Ladder (exact 3.5 px/deg matching pitchOffset) */}
            <div
              data-testid="hud-pitch-ladder"
              className="absolute w-72 h-72 flex items-center justify-center transition-transform duration-75 [text-shadow:0_1px_2px_rgba(0,0,0,0.96)] [filter:drop-shadow(0_0_2px_rgba(0,0,0,0.88))]"
              style={{
                transform: `rotate(${rollRotation}deg) translateY(${pitchOffset}px)`,
              }}
            >
              <div className="absolute w-56 flex items-center justify-between">
                <div className="w-20 h-0.5 bg-[var(--hud)] shadow-[0_0_6px_var(--hud-glow)]" />
                <span className="text-[10px] font-bold text-[var(--hud)]">00</span>
                <div className="w-20 h-0.5 bg-[var(--hud)] shadow-[0_0_6px_var(--hud-glow)]" />
              </div>

              {[10, 20, 30].map((deg) => {
                const rungW = deg === 10 ? 'w-40' : deg === 20 ? 'w-32' : 'w-28';
                const barW = deg === 10 ? 'w-12' : deg === 20 ? 'w-10' : 'w-8';
                const yPx = deg * 3.5;
                return (
                  <React.Fragment key={deg}>
                    <div
                      className={`absolute ${rungW} flex items-center justify-between`}
                      style={{ transform: `translateY(${-yPx}px)` }}
                    >
                      <div className={`${barW} h-1.5 border-t border-l border-[var(--hud)] opacity-95`} />
                      <span className="text-[9px] font-semibold text-[var(--hud)]">+{deg}</span>
                      <div className={`${barW} h-1.5 border-t border-r border-[var(--hud)] opacity-95`} />
                    </div>
                    <div
                      className={`absolute ${rungW} flex items-center justify-between`}
                      style={{ transform: `translateY(${yPx}px)` }}
                    >
                      <div className={`${barW} h-1.5 border-t border-l border-dashed border-[var(--hud)] opacity-90`} />
                      <span className="text-[9px] font-semibold text-[var(--hud)]">-{deg}</span>
                      <div className={`${barW} h-1.5 border-t border-r border-dashed border-[var(--hud)] opacity-90`} />
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </>
        );

        if (cameraMode === 'cockpit' && cockpitOptics) {
          if (!cockpitOptics.visible) return null;
          const clipW = Math.max(0.5, cockpitOptics.clipRightPct - cockpitOptics.clipLeftPct);
          const clipH = Math.max(0.5, cockpitOptics.clipBottomPct - cockpitOptics.clipTopPct);
          const relX = ((cockpitOptics.boresightXPct - cockpitOptics.clipLeftPct) / clipW) * 100;
          const relY = ((cockpitOptics.boresightYPct - cockpitOptics.clipTopPct) / clipH) * 100;
          const phosphorGlowPx = Math.round(4 + cockpitOptics.contrastFactor * 4);
          const glassSpec = getAircraftCanopyOpticsSpec(aircraftId);
          return (
            <div
              data-testid="hud-collimated-aperture"
              className="absolute overflow-hidden pointer-events-none rounded-[4px]"
              style={{
                left: `${cockpitOptics.clipLeftPct}%`,
                top: `${cockpitOptics.clipTopPct}%`,
                width: `${clipW}%`,
                height: `${clipH}%`,
                filter: `brightness(${cockpitOptics.contrastFactor}) contrast(${(1.04 + cockpitOptics.glareWash * 0.14).toFixed(2)}) drop-shadow(0 0 ${phosphorGlowPx}px var(--hud-glow))`,
                boxShadow: `inset 0 0 18px ${glassSpec.hudEdgeHex}26, inset 0 1px 0 ${glassSpec.hudEdgeHex}44, inset 0 -1px 0 ${glassSpec.coatingHex}22`,
                border: `1px solid ${glassSpec.hudEdgeHex}30`,
              }}
            >
              {cockpitOptics.glareWash > 0.05 && (
                <div
                  className="absolute inset-0 pointer-events-none"
                  style={{
                    opacity: Math.min(0.16, cockpitOptics.glareWash * 0.22),
                    background: `linear-gradient(135deg, ${glassSpec.hudEdgeHex}4d 0%, ${glassSpec.coatingHex}18 52%, rgba(255,255,255,0.16) 100%)`,
                  }}
                />
              )}
              <div
                className="absolute -translate-x-1/2 -translate-y-1/2 flex items-center justify-center [@media(max-height:520px)]:scale-75 scale-[0.82] sm:scale-[0.88]"
                style={{
                  left: `${relX}%`,
                  top: `${relY}%`,
                }}
              >
                {centerSymbology}
              </div>
            </div>
          );
        }

        return (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none [@media(max-height:520px)]:scale-75">
            {centerSymbology}
          </div>
        );
      })()}

      {/* Projected Target Designator Box (TD Box, armed fighters only) */}
      {hasWeapons && targetDrone && targetDrone.active && (
        targetScreenPos ? (
          <div
            data-testid="hud-td-box"
            className="absolute pointer-events-none -translate-x-1/2 -translate-y-1/2 z-10"
            style={{
              left: `${Math.max(8, Math.min(92, targetScreenPos.xPct))}%`,
              top: `${Math.max(14, Math.min(72, targetScreenPos.yPct))}%`,
            }}
          >
            <div
              className={`relative w-10 h-10 border-2 ${
                targetScreenPos.onScreen ? 'border-[var(--hud)]' : 'border-amber-400 border-dashed'
              } shadow-[0_0_8px_var(--hud-glow)] flex items-center justify-center`}
            >
              <div className="w-1.5 h-1.5 bg-[var(--hud)] rounded-full" />
              <div className="absolute -bottom-5 left-1/2 -translate-x-1/2 text-[9px] font-bold text-[var(--hud)] bg-black/60 px-1 rounded whitespace-nowrap">
                {targetScreenPos.onScreen ? 'TD' : 'TD EDGE'} {targetDistance !== null ? formatDist(targetDistance) : ''}
              </div>
            </div>
          </div>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div
              data-testid="hud-td-box"
              className="relative w-12 h-12 border-2 border-[var(--hud)] shadow-[0_0_8px_var(--hud-glow)] flex items-center justify-center"
            >
              <div className="w-1.5 h-1.5 bg-[var(--hud)] rounded-full" />
              <div className="absolute -bottom-5 text-[9px] text-[var(--hud)] font-bold whitespace-nowrap bg-black/60 px-1 rounded">
                TD LOCK {targetDistance !== null ? formatDist(targetDistance) : ''}
              </div>
            </div>
          </div>
        )
      )}

      {/* Left Airspeed Tape (IAS Knots) with Rolling Vertical Reference Ticks */}
      <div
        data-testid="hud-airspeed-tape"
        className="absolute left-1.5 sm:left-3 top-[44%] sm:top-[48%] lg:top-[50%] xl:top-[52%] [@media(max-height:640px)]:top-[126px] [@media(max-height:500px)]:top-[114px] [@media(max-height:640px)]:translate-y-0 -translate-y-1/2 flex flex-col items-start bg-black/72 border-l-2 border-y border-[var(--hud-border)] shadow-[0_2px_10px_rgba(0,0,0,0.45)] p-1 md:p-1.5 [@media(max-height:640px)]:p-1 rounded-r w-[64px] sm:w-[74px] md:w-[88px] [@media(max-height:640px)]:w-[70px] z-10 tabular-nums [text-shadow:0_1px_2px_rgba(0,0,0,0.95)]"
      >
        <div
          aria-hidden="true"
          className="hidden sm:block absolute -right-2.5 top-2 bottom-2 w-2 overflow-hidden opacity-85 pointer-events-none"
        >
          {iasTicks.map((t) => (
            <div
              key={t.val}
              className="absolute left-0 flex items-center"
              style={{ top: '50%', transform: `translateY(${t.offsetPx}px)` }}
            >
              <div className={`${t.major ? 'w-2 h-[1.5px]' : 'w-1 h-px'} bg-[var(--hud)]`} />
            </div>
          ))}
        </div>
        <span className="text-[8px] md:text-[9px] text-[var(--hud)] opacity-85 font-bold">IAS / KT</span>
        <div className="text-sm sm:text-base md:text-lg [@media(max-height:640px)]:text-sm font-black text-[var(--hud)] tracking-normal sm:tracking-wider leading-tight">
          {flight.iasKnots}
        </div>
        <div className="text-[7px] md:text-[8px] text-[var(--hud)] opacity-90 leading-tight whitespace-nowrap">
          TAS {flight.tasKnots ?? flight.speedKnots}
        </div>
        <div className="text-[7px] md:text-[8px] text-[var(--hud)] opacity-75 leading-tight whitespace-nowrap">
          GS {flight.speedKnots}
        </div>
        <div className="text-[9px] md:text-[10px] [@media(max-height:640px)]:text-[8px] text-[var(--hud)]">
          α {flight.aoaDeg}°
        </div>
        <div className="mt-0.5 px-1 py-0.5 bg-black/85 border border-[var(--hud-border)] rounded text-[9px] md:text-[10px] [@media(max-height:640px)]:text-[8px] font-bold text-[var(--hud)] whitespace-nowrap">
          M {flight.mach}
        </div>
      </div>

      {/* Right Altitude Tape (ALT Feet) with Rolling Vertical Reference Ticks */}
      <div
        data-testid="hud-altitude-tape"
        className="absolute right-1.5 sm:right-3 top-[44%] sm:top-[48%] lg:top-[50%] xl:top-[52%] [@media(max-height:640px)]:top-[126px] [@media(max-height:500px)]:top-[114px] [@media(max-height:640px)]:translate-y-0 -translate-y-1/2 flex flex-col items-end bg-black/72 border-r-2 border-y border-[var(--hud-border)] shadow-[0_2px_10px_rgba(0,0,0,0.45)] p-1 md:p-1.5 [@media(max-height:640px)]:p-1 rounded-l w-[66px] sm:w-[78px] md:w-[92px] [@media(max-height:640px)]:w-[72px] text-right z-10 tabular-nums [text-shadow:0_1px_2px_rgba(0,0,0,0.95)]"
      >
        <div
          aria-hidden="true"
          className="hidden sm:block absolute -left-2.5 top-2 bottom-2 w-2 overflow-hidden opacity-85 pointer-events-none"
        >
          {altTicks.map((t) => (
            <div
              key={t.val}
              className="absolute right-0 flex items-center"
              style={{ top: '50%', transform: `translateY(${t.offsetPx}px)` }}
            >
              <div className={`${t.major ? 'w-2 h-[1.5px]' : 'w-1 h-px'} bg-[var(--hud)]`} />
            </div>
          ))}
        </div>
        <span className="text-[8px] md:text-[9px] text-[var(--hud)] opacity-80 font-bold">ALT / FT</span>
        <div className="text-sm sm:text-base md:text-lg [@media(max-height:640px)]:text-sm font-black text-[var(--hud)] tracking-normal sm:tracking-wider leading-tight whitespace-nowrap">
          {flight.altitudeFeet.toLocaleString()}
        </div>
        <span className="text-[7px] md:text-[8px] text-[var(--hud)] opacity-80">FEET</span>
        <div className="text-[9px] md:text-[10px] [@media(max-height:520px)]:text-[8px] text-[var(--hud)] whitespace-nowrap">
          {flight.altitudeMeters >= 30000 ? (
            <>
              {(flight.altitudeMeters / 1000).toFixed(1)}{' '}
              <span className="text-[7px] md:text-[8px] text-[var(--hud)] opacity-75">KM</span>
            </>
          ) : (
            <>
              {flight.altitudeMeters.toLocaleString()}{' '}
              <span className="text-[7px] md:text-[8px] text-[var(--hud)] opacity-75">M</span>
            </>
          )}
        </div>
        <div className="text-[8px] md:text-[9px] text-[var(--hud-sub)] whitespace-nowrap">
          {flight.vsiFpm >= 0 ? `+${flight.vsiFpm}` : flight.vsiFpm} fpm
        </div>
        {flight.windSpeedKnots !== undefined && flight.windDirectionDeg !== undefined && (
          <div
            data-testid="hud-wind-readout"
            className="mt-0.5 text-[7px] md:text-[8px] font-bold tracking-tight whitespace-nowrap text-[var(--hud)] opacity-90"
          >
            WND {String(flight.windDirectionDeg).padStart(3, '0')}°/{flight.windSpeedKnots}
            {hasSignificantGusts ? `G${windGustKnots}` : ''}KT
          </div>
        )}
        {windShearIntensity >= 0.45 && (
          <div
            data-testid="hud-alt-windshear"
            className="mt-0.5 px-1 py-0.5 bg-amber-950/85 border border-amber-400/75 rounded text-[7px] md:text-[8px] font-black text-amber-200 animate-pulse whitespace-nowrap"
          >
            WIND SHEAR
          </div>
        )}
        {showIfrVis && (
          <div
            data-testid="hud-ifr-vis"
            className="mt-0.5 text-[7px] md:text-[8px] font-bold text-cyan-300 whitespace-nowrap"
          >
            VIS {ifrVisText}
          </div>
        )}
        {approachCrosswind && approachCrosswind.crosswindKnots >= 4 && (
          <div
            data-testid="hud-crosswind-crab"
            className="mt-0.5 text-[7px] md:text-[8px] font-bold text-amber-200 whitespace-nowrap"
          >
            XW {approachCrosswind.crosswindKnots}KT {approachCrosswind.crosswindSide} · CRAB{' '}
            {approachCrosswind.crabCorrectionDeg > 0
              ? `+${approachCrosswind.crabCorrectionDeg}`
              : approachCrosswind.crabCorrectionDeg}
            °
          </div>
        )}
        {!flight.isOnGround && (flight.groundEffectPct ?? 0) >= 20 && (
          <div className="mt-0.5 px-1 py-0.5 bg-black/80 border border-[var(--hud-border)] rounded text-[8px] font-bold text-[var(--hud)]">
            GND EFF {flight.groundEffectPct}%
          </div>
        )}
        {flight.altitudeMeters >= 35000 && (
          <div
            className={`mt-0.5 px-1 py-0.5 rounded text-[8px] font-bold border ${
              flight.altitudeMeters >= 100000
                ? 'bg-indigo-950/90 border-indigo-400 text-indigo-200'
                : 'bg-black/80 border-[var(--hud-border)] text-[var(--hud)]'
            }`}
          >
            {flight.altitudeMeters >= 100000
              ? 'SPACE >100KM'
              : `ATM ${Math.max(0, Math.round((100000 - flight.altitudeMeters) / 1000))}KM`}
          </div>
        )}
      </div>

      {/* Critical Stall / GPWS / Low Altitude Banners */}
      {flight.isStalled && (
        <div className="absolute top-[224px] sm:top-24 [@media(max-height:520px)]:top-14 left-1/2 -translate-x-1/2 px-4 sm:px-6 py-1.5 sm:py-2 [@media(max-height:520px)]:px-3 [@media(max-height:520px)]:py-1 bg-red-950/95 border-2 border-red-500 text-red-300 font-black text-xs sm:text-sm [@media(max-height:520px)]:text-xs tracking-widest rounded shadow-[0_0_20px_#ef4444] animate-bounce whitespace-nowrap">
          ⚠️ STALL WARNING ! 失速警告 ! PUSH NOSE DOWN
        </div>
      )}

      {gpwsActive ? (
        <div
          data-testid="hud-gpws-pullup"
          className="absolute top-[256px] sm:top-36 [@media(max-height:520px)]:top-[54px] left-1/2 -translate-x-1/2 px-4 py-1 sm:py-1.5 bg-red-950/95 border-2 border-red-500 text-red-200 font-black text-xs sm:text-sm tracking-widest rounded shadow-[0_0_16px_#ef4444] animate-pulse whitespace-nowrap"
        >
          {lowAltSafety.label}
        </div>
      ) : icingCautionActive ? (
        <div
          data-testid="hud-icing-caution-banner"
          className="absolute top-[256px] sm:top-36 [@media(max-height:520px)]:top-[54px] left-1/2 -translate-x-1/2 px-3 sm:px-4 py-1 sm:py-1.5 bg-amber-950/95 border border-amber-400 text-amber-200 font-black text-[10px] sm:text-xs tracking-wider rounded shadow-[0_0_14px_rgba(251,191,36,0.45)] animate-pulse whitespace-nowrap"
        >
          ❄️ AIRFRAME ICING ({icingPct}%) · ENGAGE ANTI-ICE (I)
        </div>
      ) : (
        lowAltSafety.lowAltitudeCaution && (
          <div
            data-testid="hud-low-altitude-caution"
            className={`absolute top-[256px] sm:top-36 [@media(max-height:520px)]:top-[54px] left-1/2 -translate-x-1/2 px-3 sm:px-4 py-1 sm:py-1.5 [@media(max-height:520px)]:px-2.5 [@media(max-height:520px)]:py-0.5 border font-bold text-[10px] sm:text-xs [@media(max-height:520px)]:text-[10px] tracking-wider rounded whitespace-nowrap ${
              lowAltSafety.gearWarning
                ? 'bg-red-950/92 border-red-400 text-red-200 animate-pulse'
                : 'bg-amber-950/90 border-amber-500 text-amber-300'
            }`}
          >
            {lowAltSafety.label}
          </div>
        )
      )}

      {/* Event / Combat / Landing Toast Notice */}
      {hudNotice && (
        <div
          className={`absolute ${
            faultSnapshot?.hasActiveIssue
              ? 'top-[258px] sm:top-[114px] [@media(max-height:520px)]:top-[84px]'
              : 'top-[224px] sm:top-20 [@media(max-height:520px)]:top-[54px]'
          } left-1/2 -translate-x-1/2 z-20 px-3 sm:px-4 py-1 sm:py-1.5 [@media(max-height:520px)]:px-2.5 [@media(max-height:520px)]:py-0.5 rounded border font-black text-[10px] sm:text-xs [@media(max-height:520px)]:text-[10px] tracking-wider shadow-lg whitespace-nowrap ${
            hudNotice.tone === 'amber'
              ? 'bg-amber-950/95 border-amber-400 text-amber-200'
              : hudNotice.tone === 'sky'
              ? 'bg-sky-950/95 border-sky-400 text-sky-200'
              : hudNotice.tone === 'red'
              ? 'bg-red-950/95 border-red-400 text-red-200'
              : 'bg-emerald-950/95 border-emerald-400 text-emerald-200'
          }`}
        >
          {hudNotice.text}
        </div>
      )}

      {/* System Fault / Structural Fatigue / Aero-Thermal Damage Banner (hidden during nominal casual flight) */}
      {faultSnapshot && faultSnapshot.hasActiveIssue && (
        <div
          data-testid="hud-fault-banner"
          className={`absolute top-[116px] sm:top-[76px] left-1/2 -translate-x-1/2 z-10 px-2.5 py-1 rounded-lg border text-[9px] sm:text-[10px] font-bold shadow-lg max-w-[92vw] flex flex-wrap items-center justify-center gap-x-2 gap-y-0.5 pointer-events-none ${
            faultSnapshot.alertLevel === 'critical'
              ? 'bg-red-950/92 border-red-400 text-red-100 animate-pulse'
              : faultSnapshot.alertLevel === 'warning'
              ? 'bg-amber-950/92 border-amber-400 text-amber-100'
              : 'bg-sky-950/90 border-sky-400/80 text-sky-100'
          }`}
        >
          <span className="uppercase tracking-wider font-black">
            {faultSnapshot.alertLevel === 'critical'
              ? 'CRITICAL'
              : faultSnapshot.alertLevel === 'warning'
              ? 'WARNING'
              : 'CAUTION'}
          </span>
          {faultSnapshot.damagedParts.map((part) => (
            <span key={part.id} className="whitespace-nowrap">
              {part.label}
              {part.id === 'flaps' || part.id === 'gear' ? '' : ` -${part.lossPct}%`}
            </span>
          ))}
          {faultSnapshot.landingAdvice && (
            <span className="text-zinc-200 font-semibold hidden md:inline">
              · {faultSnapshot.landingAdvice}
            </span>
          )}
        </div>
      )}

      {/* Achievement Unlock Notification Toast */}
      {onDismissAchievement && (
        <AchievementNotificationBadge
          achievement={activeAchievement ?? null}
          onDismiss={onDismissAchievement}
        />
      )}
    </div>
  );
};
