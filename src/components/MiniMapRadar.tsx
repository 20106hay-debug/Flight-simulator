import React from 'react';
import { FlightState, DroneTarget, WaypointRing } from '../types/flight';

interface MiniMapRadarProps {
  flight: FlightState;
  droneTargets: DroneTarget[];
  waypointRings: WaypointRing[];
  embedded?: boolean;
}

export const MiniMapRadar: React.FC<MiniMapRadarProps> = ({
  flight,
  droneTargets,
  waypointRings,
  embedded = false,
}) => {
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

  // 15 km radar range -> 32px radius (scale = 32 / 15000 ≈ 0.00213)
  const radarScale = 32 / 15000;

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
        <div className="absolute w-8 h-8 sm:w-12 sm:h-12 [@media(max-height:640px)]:w-6 [@media(max-height:640px)]:h-6 rounded-full border border-emerald-500/25" />
        <div className="absolute w-4 h-4 sm:w-6 sm:h-6 [@media(max-height:640px)]:w-3 [@media(max-height:640px)]:h-3 rounded-full border border-emerald-500/25" />
        <div className="absolute w-full h-px bg-emerald-500/30" />
        <div className="absolute h-full w-px bg-emerald-500/30" />

        <div className="absolute inset-0 rounded-full animate-spin [animation-duration:3.5s] [background:conic-gradient(from_0deg,transparent_0deg,transparent_300deg,rgba(16,185,129,0.35)_360deg)] pointer-events-none" />

        <div
          className="relative w-2.5 h-2.5 flex items-center justify-center z-10"
          style={{ transform: `rotate(${flight.headingDeg}deg)` }}
        >
          <div className="w-0 h-0 border-l-[3px] border-l-transparent border-r-[3px] border-r-transparent border-b-[6px] border-b-emerald-400" />
        </div>

        {droneTargets
          .filter((d) => d.active)
          .map((drone) => {
            const { sx, sy, dist } = projectBlip(drone.position);
            if (dist > 32) return null;
            return (
              <div
                key={drone.id}
                className="absolute w-1.5 h-1.5 bg-red-500 rounded-full shadow-[0_0_4px_#ef4444]"
                style={{ transform: `translate(${sx}px, ${sy}px)` }}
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

      <div className="[@media(max-height:640px)]:hidden px-1.5 py-0.5 bg-black/75 border border-emerald-500/30 rounded text-[8px] sm:text-[9px] text-emerald-300 font-mono font-semibold max-w-[90px] sm:max-w-[128px] truncate">
        {region} · 15km
      </div>
    </div>
  );
};
