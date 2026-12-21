import React, { useState } from 'react';
import { FlightState, WaypointRing } from '../types/flight';
import {
  DestinationGuidanceTelemetry,
  RADAR_RANGE_STEPS_M,
  formatDestinationDistance,
  getNextRadarRangeMeters,
  projectDestinationToRadarBlip,
} from '../utils/destinationGuidance';

import { AirspaceTrafficContact } from '../utils/airspaceApproach';

export { RADAR_RANGE_STEPS_M, getNextRadarRangeMeters, projectDestinationToRadarBlip };

interface MiniMapRadarProps {
  flight: FlightState;
  waypointRings?: WaypointRing[];
  destinationGuidance?: DestinationGuidanceTelemetry | null;
  airspaceContacts?: AirspaceTrafficContact[];
  embedded?: boolean;
}

export const MiniMapRadar: React.FC<MiniMapRadarProps> = ({
  flight,
  waypointRings = [],
  destinationGuidance = null,
  airspaceContacts = [],
  embedded = false,
}) => {
  const [rangeMeters, setRangeMeters] = useState<number>(15000);

  const getRegionName = (lat: number, lon: number): string => {
    if (lat > 66) return '北極空域 (Arctic)';
    if (lat < -60) return '南極空域 (Antarctic)';
    if (lon >= 118 && lon <= 124 && lat >= 21 && lat <= 26) return '台灣海峽/桃園空域';
    if (lon >= 60 && lon <= 150 && lat >= 0) return '亞太空域 (APAC)';
    if (lon >= -15 && lon <= 50 && lat >= 35) return '歐洲空域 (Europe)';
    if (lon >= -130 && lon <= -60 && lat >= 15) return '北美空域 (N. America)';
    if (lon >= -85 && lon <= -35 && lat < 15 && lat >= -55) return '南美空域 (S. America)';
    if (lon >= -20 && lon <= 55 && lat < 35 && lat >= -35) return '非洲空域 (Africa)';
    if (lon >= 110 && lon <= 180 && lat < 0 && lat >= -50) return '大洋洲 (Oceania)';
    return '洋際巡航空域 (Oceanic)';
  };

  const region = getRegionName(flight.latitude, flight.longitude);

  // Compute tangent local East & North unit vectors at player position for accurate spherical radar blips
  const px = flight.position.x;
  const py = flight.position.y;
  const pz = flight.position.z;
  const plen = Math.hypot(px, py, pz) || 1;
  const ux = px / plen;
  const uy = py / plen;
  const uz = pz / plen;

  // NorthPole(0,1,0) projected onto tangent plane: N = (0,1,0) - uy * U
  let nx = -uy * ux;
  let ny = 1 - uy * uy;
  let nz = -uy * uz;
  const nlen = Math.hypot(nx, ny, nz);
  if (nlen < 1e-4) {
    nx = 0; ny = 0; nz = -1;
  } else {
    nx /= nlen; ny /= nlen; nz /= nlen;
  }
  // localEast = N x U
  const ex = ny * uz - nz * uy;
  const ey = nz * ux - nx * uz;
  const ez = nx * uy - ny * ux;

  // 32px visual radius scaled by selected radar range (5km / 15km / 40km / 120km)
  const radarScale = 32 / rangeMeters;

  const projectBlip = (pos: { x: number; y: number; z: number }) => {
    const rx = pos.x - px;
    const ry = pos.y - py;
    const rz = pos.z - pz;
    const eastMeters = rx * ex + ry * ey + rz * ez;
    const northMeters = rx * nx + ry * ny + rz * nz;
    const sx = eastMeters * radarScale;
    const sy = -northMeters * radarScale;
    return { sx, sy, dist: Math.hypot(sx, sy) };
  };

  const destBlip = destinationGuidance
    ? projectDestinationToRadarBlip(
        destinationGuidance.bearingDeg,
        destinationGuidance.distanceMeters,
        rangeMeters,
        29
      )
    : null;

  return (
    <div
      data-testid="minimap-radar"
      className={`${
        embedded
          ? 'relative shrink-0'
          : 'absolute top-[128px] sm:top-14 [@media(max-height:640px)]:top-[54px] left-2 sm:left-3 [@media(max-height:640px)]:left-[90px]'
      } pointer-events-none select-none flex flex-col items-start gap-0.5 z-10`}
    >
      {/* Tactical Radar Display (No backdrop-blur for 60fps WebGL) */}
      <div className="relative w-12 h-12 sm:w-18 sm:h-18 [@media(max-height:640px)]:w-10 [@media(max-height:640px)]:h-10 rounded-full border border-emerald-500/50 bg-black/75 overflow-hidden flex items-center justify-center shadow-[0_0_10px_rgba(16,185,129,0.2)]">
        <div className="absolute w-full h-px bg-emerald-500/30" />
        <div className="absolute h-full w-px bg-emerald-500/30" />

        <div className="absolute inset-0 rounded-full animate-spin [animation-duration:3.5s] [background:conic-gradient(from_0deg,transparent_0deg,transparent_300deg,rgba(16,185,129,0.35)_360deg)] pointer-events-none" />

        {/* Active Destination Bearing Line & Marker */}
        {destinationGuidance && destBlip && (
          <>
            <div
              className="absolute left-1/2 top-1/2 origin-bottom w-px bg-cyan-300/75"
              style={{
                height: `${Math.max(4, Math.hypot(destBlip.sx, destBlip.sy))}px`,
                transform: `translate(-50%, -100%) rotate(${destinationGuidance.bearingDeg}deg)`,
              }}
            />
            <div
              data-testid="radar-destination-blip"
              className={`absolute w-2 h-2 rotate-45 border ${
                destinationGuidance.arrived
                  ? 'bg-emerald-400 border-white shadow-[0_0_6px_#34d399]'
                  : destinationGuidance.approaching
                  ? 'bg-amber-400 border-white shadow-[0_0_6px_#fbbf24]'
                  : 'bg-cyan-300 border-cyan-950 shadow-[0_0_5px_#22d3ee]'
              }`}
              style={{ transform: `translate(${destBlip.sx}px, ${destBlip.sy}px) rotate(45deg)` }}
            />
          </>
        )}

        <div
          className="relative w-2.5 h-2.5 flex items-center justify-center z-10"
          style={{ transform: `rotate(${flight.headingDeg}deg)` }}
        >
          <div className="w-0 h-0 border-l-[3px] border-l-transparent border-r-[3px] border-r-transparent border-b-[6px] border-b-emerald-400" />
        </div>

        {airspaceContacts.map((contact) => {
          if (contact.distanceMeters > rangeMeters * 1.05) return null;
          const pt = projectDestinationToRadarBlip(
            contact.bearingDeg,
            contact.distanceMeters,
            rangeMeters,
            29
          );
          const colorClass =
            contact.proximity === 'alert'
              ? 'border-b-red-400'
              : contact.proximity === 'advisory'
              ? 'border-b-amber-300'
              : 'border-b-sky-300';
          return (
            <div
              key={contact.id}
              data-testid="radar-traffic-marker"
              className={`absolute w-0 h-0 border-l-[2.5px] border-l-transparent border-r-[2.5px] border-r-transparent border-b-[5px] ${colorClass}`}
              style={{
                transform: `translate(${pt.sx}px, ${pt.sy}px) rotate(${contact.headingDeg}deg)`,
              }}
            />
          );
        })}

        {waypointRings
          .filter((r) => !r.passed)
          .map((ring) => {
            const { sx, sy, dist } = projectBlip(ring.position);
            if (dist > 32) return null;
            return (
              <div
                key={ring.id}
                className="absolute w-1.5 h-1.5 bg-cyan-400 rounded-xs shadow-[0_0_4px_#22d3ee]"
                style={{ transform: `translate(${sx}px, ${sy}px)` }}
              />
            );
          })}
      </div>

      <button
        type="button"
        data-testid="radar-zoom-cycle-btn"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.currentTarget.blur();
          setRangeMeters((prev) => getNextRadarRangeMeters(prev));
        }}
        title="點擊切換雷達偵測距離 (5 / 15 / 40 / 120 km)"
        className="pointer-events-auto [@media(max-height:640px)]:hidden px-1.5 py-0.5 bg-black/80 hover:bg-emerald-950/90 border border-emerald-500/40 rounded text-[8px] sm:text-[9px] text-emerald-300 font-mono font-semibold max-w-[104px] sm:max-w-[144px] truncate transition-colors cursor-pointer"
      >
        {region} · {Math.round(rangeMeters / 1000)}km
      </button>

      {destinationGuidance && (
        <div
          data-testid="radar-destination-chip"
          className="[@media(max-height:640px)]:hidden px-1.5 py-0.5 bg-cyan-950/85 border border-cyan-400/50 rounded text-[8px] font-mono font-bold text-cyan-200 max-w-[120px] truncate tabular-nums"
        >
          {destinationGuidance.target.icao || destinationGuidance.target.name}{' '}
          {formatDestinationDistance(destinationGuidance.distanceMeters)}
        </div>
      )}
    </div>
  );
};
