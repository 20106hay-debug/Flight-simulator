import React, { useState } from 'react';
import { Map as GoogleMap, AdvancedMarker, Pin } from '@vis.gl/react-google-maps';
import { AirportInfo } from '../types/geofs';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import {
  X,
  Search,
  PlaneTakeoff,
  PlaneLanding,
  MapPin,
  Globe,
  Navigation,
} from 'lucide-react';
import {
  DEFAULT_MAP_SOURCE_PREFS,
  EffectiveMapSourceConfig,
  MapSourcePreferences,
  OPEN_MAP_SOURCES,
  OpenMapSourceId,
  getMapSourceUrl,
  resolveEffectiveMapConfig,
} from '../data/openSourceMapCatalog';
import { latLonToSlippyFloat } from '../utils/satelliteProjection';
import { OpenMapSourceControl } from './OpenMapSourceControl';
import { MapErrorBoundary } from './MapErrorBoundary';

interface GeoFSNavMapModalProps {
  currentLat: number;
  currentLon: number;
  hasMapsKey?: boolean;
  initialSelectedIcao?: string;
  effectiveMapConfig?: EffectiveMapSourceConfig;
  mapPrefs?: MapSourcePreferences;
  mapFallbackNotice?: string | null;
  onChangeMapPrefs?: (next: MapSourcePreferences) => void;
  onResetMapPrefsToAuto?: () => void;
  onSpawnAtRunway: (airport: AirportInfo) => void;
  onSpawnAtApproach: (airport: AirportInfo) => void;
  onSetNavWaypoint: (airport: AirportInfo) => void;
  onClose: () => void;
}

export const GeoFSNavMapModal: React.FC<GeoFSNavMapModalProps> = ({
  currentLat,
  currentLon,
  hasMapsKey = false,
  initialSelectedIcao,
  effectiveMapConfig,
  mapPrefs,
  mapFallbackNotice,
  onChangeMapPrefs,
  onResetMapPrefsToAuto,
  onSpawnAtRunway,
  onSpawnAtApproach,
  onSetNavWaypoint,
  onClose,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedIcao, setSelectedIcao] = useState<string>(initialSelectedIcao || 'RCTP');
  const [localPrefs, setLocalPrefs] = useState<MapSourcePreferences>(DEFAULT_MAP_SOURCE_PREFS);
  const [failedTileFallbackIdx, setFailedTileFallbackIdx] = useState<Record<string, number>>({});
  const [mapsModalFailed, setMapsModalFailed] = useState(false);

  const activePrefs = mapPrefs ?? localPrefs;
  const activeConfig =
    effectiveMapConfig ?? resolveEffectiveMapConfig(currentLat, currentLon, activePrefs);
  const handlePrefsChange = (next: MapSourcePreferences) => {
    setFailedTileFallbackIdx({});
    if (onChangeMapPrefs) onChangeMapPrefs(next);
    else setLocalPrefs(next);
  };
  const handleResetAuto = () => {
    setFailedTileFallbackIdx({});
    if (onResetMapPrefsToAuto) onResetMapPrefsToAuto();
    else setLocalPrefs({ ...DEFAULT_MAP_SOURCE_PREFS });
  };

  // Calculate approximate distance (km) using Haversine formula
  const getDistanceKm = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371; // km
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c);
  };

  const filteredAirports = GLOBAL_AIRPORTS.filter((a) => {
    const term = searchTerm.toLowerCase();
    return (
      a.icao.toLowerCase().includes(term) ||
      a.name.toLowerCase().includes(term) ||
      a.city.toLowerCase().includes(term) ||
      a.country.toLowerCase().includes(term)
    );
  });

  const selectedAirport = GLOBAL_AIRPORTS.find((a) => a.icao === selectedIcao) || GLOBAL_AIRPORTS[0];
  const distToSelected = getDistanceKm(currentLat, currentLon, selectedAirport.lat, selectedAirport.lon);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6 bg-black/85 backdrop-blur-md select-none touch-none font-mono text-zinc-100">
      <div className="relative w-full max-w-4xl max-h-[92dvh] bg-zinc-950 border-2 border-emerald-500/60 rounded-xl overflow-hidden shadow-[0_0_40px_rgba(16,185,129,0.25)] flex flex-col">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-emerald-500/40 bg-zinc-900/90 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Globe className="w-5 h-5 text-emerald-400" />
            <h2 className="text-base font-black text-emerald-300 tracking-wider">
              GEOFS GLOBAL NAVIGATION // 全球機場與起降導航地圖
            </h2>
          </div>

          <button
            onClick={onClose}
            className="p-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search Bar */}
        <div className="p-3 border-b border-zinc-800 bg-zinc-900/40 flex items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input
              type="text"
              placeholder="搜尋 ICAO 代碼、機場名稱、城市 (例如: RCTP, Haneda, JFK, London)..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 bg-black/60 border border-zinc-700 rounded text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-emerald-400"
            />
          </div>
          <span className="text-[11px] text-zinc-400 hidden sm:inline">
            共收錄 {GLOBAL_AIRPORTS.length} 座國際航站
          </span>
        </div>

        {/* Body Grid: Left Airport List, Right Airport Detail & Departure Controls */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-zinc-800">
          {/* Left Column: Airport Directory */}
          <div className="md:col-span-5 p-3 flex flex-col gap-2 overflow-y-auto max-h-[58dvh]">
            {filteredAirports.map((apt) => {
              const isSelected = apt.icao === selectedIcao;
              const dist = getDistanceKm(currentLat, currentLon, apt.lat, apt.lon);

              return (
                <button
                  type="button"
                  key={apt.icao}
                  onClick={() => setSelectedIcao(apt.icao)}
                  className={`w-full text-left p-2.5 rounded-lg border cursor-pointer transition-all ${
                    isSelected
                      ? 'border-emerald-400 bg-emerald-950/40 shadow-[0_0_10px_rgba(16,185,129,0.2)]'
                      : 'border-zinc-800 bg-zinc-900/50 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-black text-emerald-300">
                      {apt.icao} • {apt.city}
                    </span>
                    <span className="text-[10px] text-zinc-400 font-bold">
                      {dist.toLocaleString()} km
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-300 mt-0.5 line-clamp-1">
                    {apt.name}
                  </p>
                  <div className="flex items-center gap-2 mt-1 text-[10px] text-zinc-400">
                    <span>跑道 {apt.runwayDesignator}</span>
                    <span>航向 {apt.runwayHeadingDeg}°</span>
                    <span>長度 {apt.runwayLengthMeters}m</span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Right Column: Selected Airport Detail & Teleport / Approach Controls */}
          <div className="md:col-span-7 p-4 flex flex-col justify-between gap-4">
            <div className="flex flex-col gap-3">
              <div className="p-4 bg-zinc-900/60 border border-zinc-800 rounded-xl">
                <div className="flex items-start justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 bg-emerald-500 text-black text-xs font-black rounded">
                        {selectedAirport.icao}
                      </span>
                      <h3 className="text-base font-black text-white">
                        {selectedAirport.name}
                      </h3>
                    </div>
                    <p className="text-xs text-zinc-400 mt-1">
                      {selectedAirport.city}, {selectedAirport.country}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-zinc-400">目前距離</span>
                    <div className="text-sm font-bold text-amber-300">
                      {distToSelected.toLocaleString()} km
                    </div>
                  </div>
                </div>

                {/* Airport Specs Table */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-3 pt-3 border-t border-zinc-800 text-xs">
                  <div className="p-2 bg-black/40 rounded border border-zinc-800">
                    <span className="text-[10px] text-zinc-400">跑道編號</span>
                    <div className="font-bold text-emerald-300">{selectedAirport.runwayDesignator}</div>
                  </div>
                  <div className="p-2 bg-black/40 rounded border border-zinc-800">
                    <span className="text-[10px] text-zinc-400">跑道航向</span>
                    <div className="font-bold text-emerald-300">{selectedAirport.runwayHeadingDeg}°</div>
                  </div>
                  <div className="p-2 bg-black/40 rounded border border-zinc-800">
                    <span className="text-[10px] text-zinc-400">跑道長度</span>
                    <div className="font-bold text-emerald-300">{selectedAirport.runwayLengthMeters}m</div>
                  </div>
                  <div className="p-2 bg-black/40 rounded border border-zinc-800">
                    <span className="text-[10px] text-zinc-400">場高標高</span>
                    <div className="font-bold text-emerald-300">{selectedAirport.elevationMeters}m MSL</div>
                  </div>
                </div>

                <div className="mt-3 text-[11px] text-zinc-400 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                  <span>
                    真實地理座標：{selectedAirport.lat.toFixed(4)}°N, {selectedAirport.lon.toFixed(4)}°E
                  </span>
                </div>
              </div>

              {/* Global Region & Open-Source Map / 3D Building Source Switcher */}
              <OpenMapSourceControl
                effectiveConfig={activeConfig}
                prefs={activePrefs}
                fallbackNotice={mapFallbackNotice}
                onChangePrefs={handlePrefsChange}
                onResetToAuto={handleResetAuto}
              />

              {hasMapsKey && activePrefs.mode === 'auto' && !mapsModalFailed ? (
                <div className="w-full h-44 sm:h-52 rounded-xl overflow-hidden border border-emerald-500/40 bg-zinc-900">
                  <MapErrorBoundary onError={() => setMapsModalFailed(true)}>
                    <GoogleMap
                      internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
                      mapId="DEMO_MAP_ID"
                      center={{ lat: selectedAirport.lat, lng: selectedAirport.lon }}
                      zoom={10}
                      mapTypeId="hybrid"
                      disableDefaultUI
                      gestureHandling="greedy"
                      style={{ width: '100%', height: '100%' }}
                    >
                      <AdvancedMarker position={{ lat: currentLat, lng: currentLon }} title="目前戰機位置">
                        <Pin background="#38bdf8" borderColor="#0284c7" glyphColor="#000" scale={0.9} />
                      </AdvancedMarker>
                      {GLOBAL_AIRPORTS.map((apt) => (
                        <AdvancedMarker
                          key={apt.icao}
                          position={{ lat: apt.lat, lng: apt.lon }}
                          title={`${apt.icao} ${apt.name}`}
                          onClick={() => setSelectedIcao(apt.icao)}
                        >
                          <Pin
                            background={apt.icao === selectedAirport.icao ? '#10b981' : '#f59e0b'}
                            borderColor="#064e3b"
                            glyphColor="#000"
                            scale={apt.icao === selectedAirport.icao ? 1.05 : 0.8}
                          />
                        </AdvancedMarker>
                      ))}
                    </GoogleMap>
                  </MapErrorBoundary>
                </div>
              ) : (
                (() => {
                  const zoom = 10;
                  const tilePx = 192;
                  const centerFloat = latLonToSlippyFloat(selectedAirport.lat, selectedAirport.lon, zoom);
                  const baseTileX = Math.floor(centerFloat.x);
                  const baseTileY = Math.floor(centerFloat.y);
                  const fracX = centerFloat.x - baseTileX;
                  const fracY = centerFloat.y - baseTileY;
                  // 5x3 tile grid (cols -2..2, rows -1..1) guarantees full edge-to-edge coverage at any fractional offset
                  const gridShiftX = -((2 + fracX) * tilePx);
                  const gridShiftY = -((1 + fracY) * tilePx);
                  const acFloat = latLonToSlippyFloat(currentLat, currentLon, zoom);
                  const acDxPx = (acFloat.x - centerFloat.x) * tilePx;
                  const acDyPx = (acFloat.y - centerFloat.y) * tilePx;
                  const acInView = Math.abs(acDxPx) <= 230 && Math.abs(acDyPx) <= 95;
                  const isProceduralOffline = activeConfig.activeMapSource === 'procedural_terrain';

                  return (
                    <div className="relative w-full h-44 sm:h-52 rounded-xl overflow-hidden border border-emerald-500/40 bg-slate-950 select-none">
                      {isProceduralOffline ? (
                        <div
                          className="absolute inset-0 opacity-90"
                          style={{
                            backgroundImage:
                              'radial-gradient(circle at 50% 45%, rgba(16,185,129,0.22), rgba(6,24,38,0.96)), repeating-linear-gradient(0deg, rgba(52,211,153,0.08) 0 1px, transparent 1px 24px), repeating-linear-gradient(90deg, rgba(52,211,153,0.08) 0 1px, transparent 1px 24px)',
                          }}
                        />
                      ) : (
                        <div
                          className="absolute left-1/2 top-1/2 grid grid-cols-5"
                          style={{
                            width: `${tilePx * 5}px`,
                            height: `${tilePx * 3}px`,
                            transform: `translate(${gridShiftX}px, ${gridShiftY}px)`,
                          }}
                        >
                          {[-1, 0, 1].map((dy) =>
                            [-2, -1, 0, 1, 2].map((dx) => {
                              const cellKey = `${activeConfig.activeMapSource}-${baseTileX + dx}-${baseTileY + dy}`;
                              const chainIdx = failedTileFallbackIdx[cellKey] ?? 0;
                              const sourceForCell: OpenMapSourceId =
                                activeConfig.mapFallbackChain[chainIdx] ?? 'procedural_terrain';
                              const tileUrl = getMapSourceUrl(
                                sourceForCell,
                                zoom,
                                baseTileX + dx,
                                baseTileY + dy
                              );
                              if (!tileUrl) {
                                return (
                                  <div
                                    key={cellKey}
                                    style={{ width: `${tilePx}px`, height: `${tilePx}px` }}
                                    className="bg-slate-900/90 border border-emerald-500/10"
                                  />
                                );
                              }
                              return (
                                <img
                                  key={cellKey}
                                  src={tileUrl}
                                  alt=""
                                  crossOrigin="anonymous"
                                  draggable={false}
                                  onError={() => {
                                    setFailedTileFallbackIdx((prev) => ({
                                      ...prev,
                                      [cellKey]: (prev[cellKey] ?? 0) + 1,
                                    }));
                                  }}
                                  style={{ width: `${tilePx}px`, height: `${tilePx}px` }}
                                  className="object-cover block"
                                />
                              );
                            })
                          )}
                        </div>
                      )}

                      {/* Subtle vignette & center runway vector */}
                      <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-black/25 pointer-events-none" />

                      {/* Selected Airport Center Pin */}
                      <div
                        className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 pointer-events-none flex flex-col items-center"
                        title={`${selectedAirport.icao} ${selectedAirport.name}`}
                      >
                        <div
                          className="w-7 h-0.5 bg-emerald-300/90 shadow-[0_0_8px_#10b981]"
                          style={{ transform: `rotate(${selectedAirport.runwayHeadingDeg - 90}deg)` }}
                        />
                        <span className="mt-1 px-1.5 py-0.5 rounded bg-emerald-500/90 text-black text-[10px] font-black shadow">
                          {selectedAirport.icao}
                        </span>
                      </div>

                      {/* Aircraft Live Pin if within viewport */}
                      {acInView && (
                        <div
                          className="absolute -translate-x-1/2 -translate-y-1/2 pointer-events-none flex flex-col items-center"
                          style={{
                            left: `calc(50% + ${acDxPx}px)`,
                            top: `calc(50% + ${acDyPx}px)`,
                          }}
                        >
                          <span className="w-2.5 h-2.5 rounded-full bg-sky-400 border-2 border-white shadow-[0_0_10px_#38bdf8]" />
                          <span className="mt-0.5 px-1 rounded bg-black/75 text-sky-300 text-[9px] font-bold">
                            YOU
                          </span>
                        </div>
                      )}

                      <div className="absolute bottom-2 left-2.5 px-2 py-0.5 rounded bg-black/75 border border-emerald-500/40 text-[10px] text-emerald-300 font-semibold pointer-events-none">
                        🛰️ {OPEN_MAP_SOURCES[activeConfig.activeMapSource].shortLabel} •{' '}
                        {activeConfig.region.shortName} • {selectedAirport.runwayDesignator} (
                        {selectedAirport.runwayHeadingDeg}°)
                      </div>
                    </div>
                  );
                })()
              )}

              {/* Set Navigation Waypoint */}
              <button
                onClick={() => {
                  onSetNavWaypoint(selectedAirport);
                  onClose();
                }}
                className="flex items-center justify-center gap-2 py-2 px-3 bg-zinc-900 hover:bg-zinc-800 border border-emerald-500/40 text-emerald-300 rounded-lg text-xs font-bold transition-all active:scale-95"
              >
                <Navigation className="w-4 h-4 text-emerald-400" />
                <span>設定為 HUD 目標導航航點 (SET AS NAV WAYPOINT)</span>
              </button>
            </div>

            {/* Quick Flight Spawn Options (GeoFS iconic feature) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-zinc-800">
              {/* Option A: Spawn on Runway for Takeoff */}
              <button
                onClick={() => {
                  onSpawnAtRunway(selectedAirport);
                  onClose();
                }}
                className="flex items-center justify-center gap-2 py-3 px-4 bg-emerald-600 hover:bg-emerald-500 text-black font-black text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(16,185,129,0.3)] active:scale-95"
              >
                <PlaneTakeoff className="w-4 h-4" />
                <span>跑道對正起飛 (RUNWAY TAKEOFF)</span>
              </button>

              {/* Option B: Spawn on 5NM Final Approach for Landing */}
              <button
                onClick={() => {
                  onSpawnAtApproach(selectedAirport);
                  onClose();
                }}
                className="flex items-center justify-center gap-2 py-3 px-4 bg-sky-600 hover:bg-sky-500 text-black font-black text-xs rounded-xl transition-all shadow-[0_0_15px_rgba(56,189,248,0.3)] active:scale-95"
              >
                <PlaneLanding className="w-4 h-4" />
                <span>5浬進場降落 (5NM FINAL APPROACH)</span>
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-zinc-800 bg-zinc-900/90 flex items-center justify-between text-xs text-zinc-400">
          <span>支援真實地球座標轉換與跑道中心線導引 (ILS Glidepath)</span>
          <button
            onClick={onClose}
            className="px-4 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 font-bold rounded transition-colors"
          >
            關閉地圖
          </button>
        </div>
      </div>
    </div>
  );
};
