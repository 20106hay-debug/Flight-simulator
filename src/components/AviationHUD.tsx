import React, { useState } from 'react';
import { FlightState, DroneTarget, CameraViewMode, WeaponMode, StickSensitivity } from '../types/flight';
import { AirportInfo } from '../types/geofs';
import { computeNavBearingAndDistance } from '../physics/flightModel';

export interface HudNotice {
  text: string;
  tone: 'emerald' | 'amber' | 'sky' | 'red';
}

interface AviationHUDProps {
  flight: FlightState;
  targetDrone: DroneTarget | null;
  targetDistance: number | null;
  navAirport: AirportInfo | null;
  credits: number;
  score: number;
  cameraMode: CameraViewMode;
  weaponMode: WeaponMode;
  cameraOrbitDeg: { azimuth: number; elevation: number };
  sasEnabled: boolean;
  stickSensitivity: StickSensitivity;
  hudNotice?: HudNotice | null;
}

type MfdPage = 'SYS' | 'PFD' | 'WPN' | 'NAV';

export const AviationHUD: React.FC<AviationHUDProps> = ({
  flight,
  targetDrone,
  targetDistance,
  navAirport,
  credits,
  score,
  cameraMode,
  weaponMode,
  cameraOrbitDeg,
  sasEnabled,
  stickSensitivity,
  hudNotice,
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

  const formatDist = (meters: number) =>
    meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;

  const weaponLabels: Record<WeaponMode, string> = {
    cannon: 'M61A1 20mm',
    aim9: 'AIM-9X IR',
    bvr: 'AIM-120 BVR',
  };

  return (
    <div className="absolute inset-0 pointer-events-none select-none overflow-hidden font-mono text-emerald-400">
      {/* Top Bar: Compass Tape & Quick Stats */}
      <div className="absolute top-2 left-0 right-0 flex flex-col items-center">
        <div className="relative w-72 md:w-96 h-10 border-b border-emerald-500/50 bg-black/65 flex items-center justify-center overflow-hidden">
          <div className="absolute top-0 bottom-0 w-0.5 bg-emerald-400 z-10" />
          <div className="absolute top-0 w-2 h-1.5 bg-emerald-400 z-10" />

          <div className="relative flex items-center justify-center w-full">
            {compassTicks.map((tick, i) => (
              <div
                key={i}
                className="absolute flex flex-col items-center"
                style={{ transform: `translateX(${tick.deg * 4.2}px)` }}
              >
                <div className={`w-0.5 bg-emerald-400/70 ${tick.label ? 'h-3' : 'h-1.5'}`} />
                {tick.label && (
                  <span className="text-[10px] font-bold text-emerald-300 mt-0.5">
                    {tick.label}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="mt-1 flex items-center gap-2">
          <div className="px-2.5 py-0.5 bg-black/70 border border-emerald-500/40 rounded text-xs font-bold tracking-widest">
            HDG: {String(flight.headingDeg).padStart(3, '0')}°
          </div>

          {navAirport && navData && (
            <div className="px-2.5 py-0.5 bg-sky-950/85 border border-sky-400 rounded text-xs [@media(max-height:520px)]:text-[10px] font-bold text-sky-300 flex items-center gap-1.5 shadow-[0_0_8px_rgba(56,189,248,0.25)]">
              <span>NAV: {navAirport.icao} ({navAirport.runwayDesignator})</span>
              <span className="text-sky-400">
                BRG {String(navData.bearingDeg).padStart(3, '0')}° · {formatDist(navData.distanceMeters)}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* Top Left: Score & Credits / Earth Coordinates */}
      <div className="absolute top-3 [@media(max-height:520px)]:top-1.5 left-3 [@media(max-height:520px)]:left-2 text-xs [@media(max-height:520px)]:text-[10px] flex flex-col gap-0.5 bg-black/70 p-2 [@media(max-height:520px)]:p-1 border border-emerald-500/35 rounded">
        <div className="flex items-center gap-2">
          <span className="text-emerald-500 font-semibold">COORDS:</span>
          <span className="text-emerald-300 font-mono">
            {flight.latitude >= 0 ? `${flight.latitude}°N` : `${Math.abs(flight.latitude)}°S`},{' '}
            {flight.longitude >= 0 ? `${flight.longitude}°E` : `${Math.abs(flight.longitude)}°W`}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-emerald-500">CREDITS:</span>
          <span className="text-amber-300 font-bold tracking-wider">${credits.toLocaleString()}</span>
          <span className="text-emerald-500 ml-2">SCORE:</span>
          <span className="text-emerald-200 font-bold">{score}</span>
        </div>
      </div>

      {/* Top Right: Camera Orbit Status & Toggleable Multi-Function Display (MFD) */}
      <div className="absolute top-3 [@media(max-height:520px)]:top-1.5 right-3 [@media(max-height:520px)]:right-2 flex flex-col items-end gap-1.5 z-10">
        <div className="text-xs [@media(max-height:520px)]:text-[10px] flex flex-col items-end gap-0.5 bg-black/70 p-2 [@media(max-height:520px)]:p-1 border border-emerald-500/35 rounded">
          <div className="flex items-center gap-2">
            <span className="text-emerald-500">CAM:</span>
            <span className="text-emerald-200 font-bold uppercase">{cameraMode}</span>
            <span className="text-[10px] text-sky-300">
              ({cameraOrbitDeg.azimuth >= 0 ? `+${cameraOrbitDeg.azimuth}` : cameraOrbitDeg.azimuth}° / {cameraOrbitDeg.elevation >= 0 ? `+${cameraOrbitDeg.elevation}` : cameraOrbitDeg.elevation}°)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-emerald-500">G-LOAD:</span>
            <span className={`font-bold ${flight.gForce > 6.0 ? 'text-red-400 animate-pulse' : 'text-emerald-300'}`}>
              {flight.gForce} G
            </span>
            <span className="text-[9px] text-zinc-400">拖曳畫面旋轉視角</span>
          </div>
        </div>

        {/* MFD Multi-Function Display Widget (desktop / tablet) */}
        <div className="pointer-events-auto bg-black/75 border border-emerald-500/45 rounded w-52 overflow-hidden hidden lg:block">
          <div className="flex items-center justify-between px-1.5 py-1 bg-emerald-950/70 border-b border-emerald-500/30">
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
                      ? 'bg-emerald-400 text-black'
                      : 'text-emerald-300 hover:bg-emerald-900/60'
                  }`}
                >
                  {pg}
                </button>
              ))}
            </div>
            <button
              onClick={() => setMfdExpanded((v) => !v)}
              className="text-[9px] text-emerald-400 px-1 hover:text-white"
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
                      {sasEnabled ? 'SAS ON' : 'RAW'} · {stickSensitivity}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">HULL INTEGRITY</span>
                    <span className={flight.health < 40 ? 'text-red-400 font-bold' : 'text-emerald-300 font-bold'}>
                      {flight.health}/{flight.maxHealth}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">SURFACES</span>
                    <span className="text-sky-300 font-bold">
                      G:{flight.gearDown ? 'DN' : 'UP'} F:{flight.flapsLevel * 15}° B:{flight.wheelBrakes ? 'ON' : 'OFF'}
                    </span>
                  </div>
                </>
              )}
              {mfdPage === 'PFD' && (
                <>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">AoA / PITCH</span>
                    <span className="text-emerald-300 font-bold">
                      α {flight.aoaDeg}° / {flight.pitchDeg}°
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-zinc-400">IAS / TAS</span>
                    <span className="text-emerald-300 font-bold">
                      {flight.iasKnots} / {flight.speedKnots} KT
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
              {mfdPage === 'WPN' && (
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
              )}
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
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Center Flight Ladder & Artificial Horizon */}
      <div className="absolute inset-0 flex items-center justify-center pointer-events-none [@media(max-height:520px)]:scale-75">
        <div className="relative w-8 h-8 flex items-center justify-center">
          <div className="w-2.5 h-2.5 border-2 border-emerald-400 rounded-full" />
          <div className="absolute w-6 h-0.5 bg-emerald-400 -left-6" />
          <div className="absolute w-6 h-0.5 bg-emerald-400 -right-6" />
          <div className="absolute h-3 w-0.5 bg-emerald-400 -top-4" />
        </div>

        <div
          className="absolute w-72 h-72 flex flex-col items-center justify-center transition-transform duration-75"
          style={{
            transform: `rotate(${rollRotation}deg) translateY(${pitchOffset}px)`,
          }}
        >
          <div className="absolute w-56 flex items-center justify-between">
            <div className="w-20 h-0.5 bg-emerald-400 shadow-[0_0_6px_#10b981]" />
            <span className="text-[10px] font-bold text-emerald-400">00</span>
            <div className="w-20 h-0.5 bg-emerald-400 shadow-[0_0_6px_#10b981]" />
          </div>

          <div className="absolute -top-12 w-40 flex items-center justify-between">
            <div className="w-12 h-0.5 border-t border-l border-emerald-400/80" />
            <span className="text-[9px] text-emerald-400/80">+10</span>
            <div className="w-12 h-0.5 border-t border-r border-emerald-400/80" />
          </div>

          <div className="absolute -top-24 w-32 flex items-center justify-between">
            <div className="w-10 h-0.5 border-t border-l border-emerald-400/70" />
            <span className="text-[9px] text-emerald-400/70">+20</span>
            <div className="w-10 h-0.5 border-t border-r border-emerald-400/70" />
          </div>

          <div className="absolute top-12 w-40 flex items-center justify-between">
            <div className="w-12 border-t border-dashed border-emerald-400/80" />
            <span className="text-[9px] text-emerald-400/80">-10</span>
            <div className="w-12 border-t border-dashed border-emerald-400/80" />
          </div>

          <div className="absolute top-24 w-32 flex items-center justify-between">
            <div className="w-10 border-t border-dashed border-emerald-400/70" />
            <span className="text-[9px] text-emerald-400/70">-20</span>
            <div className="w-10 border-t border-dashed border-emerald-400/70" />
          </div>
        </div>
      </div>

      {/* Target Diamond Lock Reticle */}
      {targetDrone && targetDrone.active && (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
          <div className="relative w-14 h-14 border-2 border-red-500 rotate-45 animate-pulse flex items-center justify-center">
            <div className="w-2 h-2 bg-red-500 rounded-full" />
            <div className="absolute -bottom-6 -rotate-45 text-[10px] text-red-400 font-bold whitespace-nowrap">
              TGT LOCK {targetDistance !== null ? formatDist(targetDistance) : ''}
            </div>
          </div>
        </div>
      )}

      {/* Left Airspeed Tape */}
      <div className="absolute left-2 md:left-3 top-[42%] md:top-[52%] [@media(max-height:520px)]:top-[136px] [@media(max-height:520px)]:translate-y-0 -translate-y-1/2 flex flex-col items-start bg-black/65 border-l-2 border-y border-emerald-500/60 p-1 md:p-1.5 [@media(max-height:520px)]:p-1 rounded-r w-16 md:w-20 [@media(max-height:520px)]:w-16 z-10">
        <span className="text-[8px] md:text-[9px] text-emerald-500 font-bold">IAS / KT</span>
        <div className="text-base md:text-lg [@media(max-height:520px)]:text-sm font-black text-emerald-300 tracking-wider leading-tight">
          {flight.iasKnots}
        </div>
        <span className="text-[7px] md:text-[8px] text-emerald-400/80">TAS {flight.speedKnots}</span>
        <div className="text-[9px] md:text-[10px] [@media(max-height:520px)]:text-[8px] text-emerald-400">
          α {flight.aoaDeg}°
        </div>
        <div className="mt-0.5 px-1 py-0.5 bg-emerald-950/90 border border-emerald-500/40 rounded text-[9px] md:text-[10px] [@media(max-height:520px)]:text-[8px] font-bold text-emerald-200">
          M {flight.mach}
        </div>
      </div>

      {/* Right Altitude Tape */}
      <div className="absolute right-2 md:right-3 top-[42%] md:top-[52%] [@media(max-height:520px)]:top-[54px] [@media(max-height:520px)]:translate-y-0 -translate-y-1/2 flex flex-col items-end bg-black/65 border-r-2 border-y border-emerald-500/60 p-1 md:p-1.5 [@media(max-height:520px)]:p-1 rounded-l w-16 md:w-20 [@media(max-height:520px)]:w-16 text-right z-10">
        <span className="text-[8px] md:text-[9px] text-emerald-500 font-bold">ALTITUDE</span>
        <div className="text-base md:text-lg [@media(max-height:520px)]:text-sm font-black text-emerald-300 tracking-wider leading-tight">
          {flight.altitudeFeet.toLocaleString()}
        </div>
        <span className="text-[7px] md:text-[8px] text-emerald-400/80">FEET</span>
        <div className="text-[9px] md:text-[10px] [@media(max-height:520px)]:text-[8px] text-emerald-400">
          {flight.altitudeMeters.toLocaleString()} <span className="text-[7px] md:text-[8px] text-emerald-500">M</span>
        </div>
        <div className="text-[8px] md:text-[9px] text-sky-300/90">
          {flight.vsiFpm >= 0 ? `+${flight.vsiFpm}` : flight.vsiFpm} fpm
        </div>
        {flight.altitudeMeters >= 35000 && (
          <div
            className={`mt-0.5 px-1 py-0.5 rounded text-[8px] font-bold border ${
              flight.altitudeMeters >= 100000
                ? 'bg-indigo-950/90 border-indigo-400 text-indigo-200'
                : 'bg-sky-950/90 border-sky-400/60 text-sky-300'
            }`}
          >
            {flight.altitudeMeters >= 100000
              ? 'SPACE >100KM'
              : `ATM ${Math.max(0, Math.round((100000 - flight.altitudeMeters) / 1000))}KM`}
          </div>
        )}
      </div>

      {/* Critical Stall / Warning Banner */}
      {flight.isStalled && (
        <div className="absolute top-24 left-1/2 -translate-x-1/2 px-6 py-2 bg-red-950/95 border-2 border-red-500 text-red-300 font-black text-sm tracking-widest rounded shadow-[0_0_20px_#ef4444] animate-bounce">
          ⚠️ STALL WARNING ! 失速警告 ! PUSH NOSE DOWN
        </div>
      )}

      {!flight.isOnGround && flight.altitudeMeters < 200 && (
        <div className="absolute top-36 [@media(max-height:520px)]:top-20 left-1/2 -translate-x-1/2 px-4 py-1.5 bg-amber-950/90 border border-amber-500 text-amber-300 font-bold text-xs tracking-wider rounded">
          ⚠️ LOW ALTITUDE / 接近地表 ({flight.altitudeMeters}m)
        </div>
      )}

      {/* Event / Combat / Landing Toast Notice */}
      {hudNotice && (
        <div
          className={`absolute top-20 [@media(max-height:520px)]:top-14 left-1/2 -translate-x-1/2 px-4 py-1.5 rounded border font-black text-xs tracking-wider shadow-lg ${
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
    </div>
  );
};
