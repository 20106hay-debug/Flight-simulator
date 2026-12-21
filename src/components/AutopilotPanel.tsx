import React, { useState } from 'react';
import { AiFlightPlan, AutopilotState, FlightSurfaceControls } from '../types/geofs';
import { AutopilotCategory, getAutopilotEnvelope } from '../physics/aiAutopilot';
import { getAircraftProfile } from '../data/aircraftConfigs';
import { Cpu, Sliders, X, Navigation, Sparkles, Building2, MapPin, Square, Loader2, Compass, ArrowUpCircle, Gauge, Sun, Moon, Sunset } from 'lucide-react';
import { FloatingWindowShell } from './FloatingWindowShell';
import { resolveDefaultAutopilotRect } from '../utils/floatingWindowMath';

import { ContinuousSceneryStatus } from '../utils/continuousSceneryStreamer';
import {
  EffectiveMapSourceConfig,
  MapSourcePreferences,
} from '../data/openSourceMapCatalog';
import { OpenMapSourceControl } from './OpenMapSourceControl';
import { DestinationGuidanceBar } from './DestinationGuidanceBar';
import { DestinationGuidanceTelemetry } from '../utils/destinationGuidance';
import { ApproachGuidanceResult } from '../utils/airspaceApproach';

interface AutopilotPanelProps {
  aircraftId?: string;
  autopilot: AutopilotState;
  onUpdateAutopilot: (updater: (prev: AutopilotState) => AutopilotState) => void;
  surfaces: FlightSurfaceControls;
  onToggleGear: () => void;
  onStepFlaps: () => void;
  onToggleWheelBrakes: () => void;
  timeOfDay: 'noon' | 'sunset' | 'night';
  onChangeTimeOfDay: (time: 'noon' | 'sunset' | 'night') => void;
  activeFlightPlan: AiFlightPlan | null;
  routeTelemetry: {
    remainingDistanceMeters: number;
    etaSeconds: number;
    statusLabel: string;
    profileLabel?: string;
  } | null;
  onLaunchAiRoute: (params: {
    originQuery: string;
    useCurrentLocation: boolean;
    destQuery: string;
  }) => Promise<void>;
  onCancelAiRoute: () => void;
  onOptimizeMapWithAi: (themePrompt: string) => Promise<void>;
  onVisitOpen3dHk: () => Promise<void>;
  dynamicBuildingCount: number;
  open3dHkStatus: string;
  aiMapSummary: string | null;
  aiError: string | null;
  isPlanningRoute: boolean;
  isOptimizingMap: boolean;
  autoMapEnhance: boolean;
  onToggleAutoMapEnhance: () => void;
  sceneryStatus?: ContinuousSceneryStatus | null;
  effectiveMapConfig?: EffectiveMapSourceConfig;
  mapPrefs?: MapSourcePreferences;
  mapFallbackNotice?: string | null;
  onChangeMapPrefs?: (next: MapSourcePreferences) => void;
  onResetMapPrefsToAuto?: () => void;
  destinationGuidance?: DestinationGuidanceTelemetry | null;
  onSetDestination?: (query: string) => { ok: boolean; error?: string };
  onClearDestination?: () => void;
  onNextWaypoint?: () => void;
  approachGuidance?: ApproachGuidanceResult | null;
  onClose: () => void;
}

const ROUTE_QUICK_DESTS = [
  { label: 'VHHH 香港', value: 'VHHH 香港國際機場' },
  { label: '維多利亞港', value: '香港維多利亞港中環' },
  { label: 'RCTP 桃園', value: 'RCTP 台灣桃園國際機場' },
  { label: 'RCSS 松山', value: 'RCSS 台北松山機場' },
  { label: 'RJTT 東京', value: 'RJTT 東京羽田國際機場' },
];

const CATEGORY_BADGE_STYLES: Record<AutopilotCategory, string> = {
  airliner: 'bg-sky-500/20 border-sky-400/70 text-sky-200',
  fighter: 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200',
  attacker: 'bg-amber-500/20 border-amber-400/70 text-amber-200',
  hypersonic: 'bg-cyan-500/20 border-cyan-300/80 text-cyan-200',
};

export const AutopilotPanel: React.FC<AutopilotPanelProps> = ({
  aircraftId = 'f16',
  autopilot,
  onUpdateAutopilot,
  surfaces,
  onToggleGear,
  onStepFlaps,
  onToggleWheelBrakes,
  timeOfDay,
  onChangeTimeOfDay,
  activeFlightPlan,
  routeTelemetry,
  onLaunchAiRoute,
  onCancelAiRoute,
  onOptimizeMapWithAi,
  onVisitOpen3dHk,
  dynamicBuildingCount,
  open3dHkStatus,
  aiMapSummary,
  aiError,
  isPlanningRoute,
  isOptimizingMap,
  autoMapEnhance,
  onToggleAutoMapEnhance,
  sceneryStatus,
  effectiveMapConfig,
  mapPrefs,
  mapFallbackNotice,
  onChangeMapPrefs,
  onResetMapPrefsToAuto,
  destinationGuidance = null,
  onSetDestination,
  onClearDestination,
  onNextWaypoint,
  approachGuidance = null,
  onClose,
}) => {
  const [useCurrentOrigin, setUseCurrentOrigin] = useState(true);
  const [originInput, setOriginInput] = useState('目前位置');
  const [destInput, setDestInput] = useState('VHHH 香港國際機場');
  const [mapThemeInput, setMapThemeInput] = useState('');

  const activeEnv = getAutopilotEnvelope(autopilot.aircraftId || aircraftId);
  const activeAircraft = getAircraftProfile(activeEnv.aircraftId);
  const badgeStyle = CATEGORY_BADGE_STYLES[activeEnv.category];

  const flapsLabels = ['0° (平飛)', '15° (起飛)', '30° (進場)', '45° (著陸)'];

  const formatEta = (sec: number) => {
    const s = Math.max(0, Math.round(sec));
    const mins = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  };

  return (
    <FloatingWindowShell
      storageKey="fs_float_autopilot_v1"
      testId="autopilot-panel"
      ariaLabel="AI 自動駕駛與 3D 地圖控制視窗"
      zIndexClass="z-40"
      defaultRect={resolveDefaultAutopilotRect}
      compactSize={{ width: 296, height: 248 }}
      standardSize={{ width: 344, height: 530 }}
      minWidth={268}
      minHeight={210}
      maxWidth={540}
      maxHeight={760}
      className="bg-zinc-950/95 border-2 border-emerald-500/60 rounded-xl shadow-[0_0_25px_rgba(16,185,129,0.2)] font-mono text-xs text-zinc-100"
      headerClassName="px-3 pb-1.5 border-b border-zinc-800 bg-zinc-900/80"
      bodyClassName="overflow-y-auto p-3 pb-5"
      headerContent={
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-emerald-400 font-bold min-w-0">
            <Sliders className="w-4 h-4 shrink-0" />
            <span className="truncate">AI AUTOPILOT & 3D MAP</span>
          </div>
          <button
            onClick={onClose}
            aria-label="關閉自動駕駛面板"
            className="text-zinc-400 hover:text-white transition-colors p-0.5 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      }
    >

      {/* Aircraft-Specific Autopilot Profile Strategy Card */}
      <div
        data-testid="autopilot-profile-card"
        className="mb-2.5 p-2 bg-zinc-900/90 border border-zinc-700/80 rounded-lg space-y-1.5"
      >
        <div className="flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <Cpu className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="text-[10px] font-bold text-zinc-200 truncate">
              {activeAircraft.name}
            </span>
          </div>
          <span
            data-testid="autopilot-profile-badge"
            className={`px-1.5 py-0.5 rounded border text-[9px] font-black whitespace-nowrap shrink-0 ${badgeStyle}`}
          >
            {activeEnv.profileLabel}
          </span>
        </div>

        <div className="text-[9.5px] text-zinc-400 leading-snug">
          {activeEnv.summaryTag}
        </div>

        <div className="grid grid-cols-2 gap-1 text-[9px] pt-0.5 tabular-nums">
          <div className="px-1.5 py-1 rounded bg-black/55 border border-zinc-800 flex items-center justify-between gap-1">
            <span className="text-zinc-500">巡航/爬升</span>
            <span className="text-emerald-300 font-bold">
              M{activeEnv.cruiseMach.toFixed(2)} ({activeEnv.vCruiseTasKnots}KT)
            </span>
          </div>
          <div className="px-1.5 py-1 rounded bg-black/55 border border-zinc-800 flex items-center justify-between">
            <span className="text-zinc-500">建議巡航高</span>
            <span className="text-sky-300 font-bold">
              {activeEnv.cruiseAltMeters.toLocaleString()} m
            </span>
          </div>
          <div className="px-1.5 py-1 rounded bg-black/55 border border-zinc-800 flex items-center justify-between">
            <span className="text-zinc-500">坡度/爬升率</span>
            <span className="text-emerald-300 font-bold">
              ±{activeEnv.maxBankDeg}° · {activeEnv.maxVsiClimbMps}m/s
            </span>
          </div>
          <div className="px-1.5 py-1 rounded bg-black/55 border border-zinc-800 flex items-center justify-between">
            <span className="text-zinc-500">進場/抬輪</span>
            <span className="text-amber-300 font-bold">
              {activeEnv.vApproachKnots}/{activeEnv.vRotateKnots} KT
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-0.5 text-[9.5px] tabular-nums">
          <span className="text-zinc-400 truncate">
            目標 {Math.round(autopilot.targetHeadingDeg)}° · {Math.round(autopilot.targetAltitudeMeters).toLocaleString()}m · {Math.round(autopilot.targetSpeedKnots)}KT{autopilot.targetMach ? ` (M${autopilot.targetMach.toFixed(2)})` : ''}
          </span>
          <button
            type="button"
            data-testid="autopilot-apply-profile-btn"
            onClick={() =>
              onUpdateAutopilot((prev) => ({
                ...prev,
                aircraftId: activeEnv.aircraftId,
                category: activeEnv.category,
                profileLabel: activeEnv.profileLabel,
                strategyBadge: activeEnv.strategyBadge,
                targetAltitudeMeters: activeEnv.cruiseAltMeters,
                targetSpeedKnots: activeEnv.vCruiseTasKnots,
                targetMach: activeEnv.cruiseMach,
                maxBankDeg: activeEnv.maxBankDeg,
                maxClimbPitchDeg: activeEnv.maxClimbPitchDeg,
                maxDescentPitchDeg: activeEnv.maxDescentPitchDeg,
              }))
            }
            className="px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 border border-emerald-500/40 text-emerald-300 text-[9px] font-bold shrink-0 transition-colors"
          >
            套用預設包絡
          </button>
        </div>
      </div>

      {onSetDestination && onClearDestination && (
        <DestinationGuidanceBar
          onNextWaypoint={onNextWaypoint} approachGuidance={approachGuidance}
          variant="autopilot_panel" guidance={destinationGuidance}
          onSetDestination={onSetDestination} onClearDestination={onClearDestination}
        />
      )}

      {/* Section 1: AI Point-to-Point Autonomous Flight */}
      <div className="mb-2.5 p-2 bg-emerald-950/25 border border-emerald-500/40 rounded-lg space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="font-bold text-emerald-300 text-[11px] flex items-center gap-1.5">
            <Navigation className="w-3.5 h-3.5" />
            <span>AI 起終點自動駕駛</span>
          </span>
          {activeFlightPlan && (
            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/50 text-[9px] font-black text-emerald-300">
              {activeFlightPlan.phase}
              {autopilot.subPhase ? ` · ${autopilot.subPhase}` : ''}
            </span>
          )}
        </div>

        {/* Origin input */}
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] text-zinc-400">
            <label htmlFor="ai-origin-input">起點 (Origin)</label>
            <button
              type="button"
              onClick={() => {
                const next = !useCurrentOrigin;
                setUseCurrentOrigin(next);
                setOriginInput(next ? '目前位置' : 'RCTP 台灣桃園國際機場');
              }}
              className={`px-1.5 py-0.5 rounded border text-[9px] font-bold flex items-center gap-1 transition-colors ${
                useCurrentOrigin
                  ? 'bg-sky-900/70 border-sky-400 text-sky-200'
                  : 'bg-zinc-900 border-zinc-700 text-zinc-400'
              }`}
            >
              <MapPin className="w-2.5 h-2.5" />
              <span>{useCurrentOrigin ? '使用現在位置' : '自訂起點'}</span>
            </button>
          </div>
          <input
            id="ai-origin-input"
            type="text"
            value={useCurrentOrigin ? '目前飛行位置 (GPS 即時座標)' : originInput}
            disabled={useCurrentOrigin}
            onChange={(e) => setOriginInput(e.target.value)}
            placeholder="輸入機場 ICAO 或城市名稱"
            className="w-full px-2 py-1 bg-black/70 border border-zinc-700 rounded text-[11px] text-emerald-200 disabled:text-sky-300/90 disabled:border-sky-800/60 focus:outline-none focus:border-emerald-400"
          />
        </div>

        {/* Destination input + quick chips */}
        <div className="space-y-1">
          <label htmlFor="ai-dest-input" className="block text-[10px] text-zinc-400">
            終點 (Destination)
          </label>
          <input
            id="ai-dest-input"
            type="text"
            value={destInput}
            onChange={(e) => setDestInput(e.target.value)}
            placeholder="例如 VHHH、維多利亞港、RJTT、東京"
            className="w-full px-2 py-1 bg-black/70 border border-zinc-700 rounded text-[11px] text-emerald-200 focus:outline-none focus:border-emerald-400"
          />
          <div className="flex flex-wrap gap-1 pt-0.5">
            {ROUTE_QUICK_DESTS.map((d) => (
              <button
                key={d.label}
                type="button"
                onClick={() => setDestInput(d.value)}
                className={`px-1.5 py-0.5 rounded text-[9px] border transition-colors ${
                  destInput === d.value
                    ? 'bg-emerald-900/70 border-emerald-400 text-emerald-200 font-bold'
                    : 'bg-zinc-900/90 border-zinc-700 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {d.label}
              </button>
            ))}
          </div>
        </div>

        {/* Launch / Cancel AI Flight */}
        <div className="flex gap-1.5 pt-0.5">
          <button
            type="button"
            disabled={isPlanningRoute || !destInput.trim()}
            onClick={() =>
              void onLaunchAiRoute({
                originQuery: useCurrentOrigin ? '目前位置' : originInput,
                useCurrentLocation: useCurrentOrigin,
                destQuery: destInput,
              })
            }
            className="flex-1 py-1.5 px-2.5 rounded bg-emerald-500 hover:bg-emerald-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-black font-black text-[11px] flex items-center justify-center gap-1.5 transition-colors shadow-[0_0_10px_rgba(16,185,129,0.3)]"
          >
            {isPlanningRoute ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>AI 航線規劃中...</span>
              </>
            ) : (
              <>
                <Navigation className="w-3.5 h-3.5" />
                <span>AI 規劃並自動飛往終點</span>
              </>
            )}
          </button>
          {activeFlightPlan && (
            <button
              type="button"
              onClick={onCancelAiRoute}
              title="停止 AI 自動導航"
              className="px-2.5 py-1.5 rounded bg-red-950/90 border border-red-500/70 text-red-200 hover:bg-red-900 font-bold text-[10px] flex items-center gap-1"
            >
              <Square className="w-3 h-3" />
              <span>中止</span>
            </button>
          )}
        </div>

        {/* Active AI Flight Plan Telemetry */}
        {activeFlightPlan && (
          <div className="p-2 rounded bg-black/60 border border-emerald-500/35 space-y-1 text-[10px]">
            <div className="flex items-center justify-between text-emerald-300 font-bold">
              <span className="truncate max-w-[180px]">
                {activeFlightPlan.origin.name} → {activeFlightPlan.destination.name}
              </span>
              {routeTelemetry && (
                <span className="text-sky-300 whitespace-nowrap">
                  {(routeTelemetry.remainingDistanceMeters / 1000).toFixed(1)} km · {formatEta(routeTelemetry.etaSeconds)}
                </span>
              )}
            </div>
            <div className="text-zinc-300 leading-snug">
              {routeTelemetry?.statusLabel || activeFlightPlan.statusLabel}
            </div>
            <div className="text-[9px] text-zinc-400 leading-snug">
              ATC：{activeFlightPlan.briefing}
            </div>
          </div>
        )}
      </div>

      {/* Section 2: AI Map Enhancement & Open3DHK Integration */}
      <div className="mb-3 p-2.5 bg-sky-950/25 border border-sky-500/40 rounded-lg space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-bold text-sky-300 text-[11px] flex items-center gap-1.5">
            <Building2 className="w-3.5 h-3.5" />
            <span>AI 3D 建築與 Open3DHK 地圖</span>
          </span>
          <span data-testid="autopilot-building-count" className="text-[9px] text-cyan-300 font-bold">
            {dynamicBuildingCount} 棟 3D 建築
          </span>
        </div>

        {/* Always-On Continuous Background Generation Toggle */}
        <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-black/55 border border-sky-500/35">
          <div className="min-w-0">
            <div className="text-[10px] font-bold text-sky-200 flex items-center gap-1.5">
              <span>常駐自動生成</span>
              <span
                data-testid="auto-scenery-badge"
                className={`px-1.5 py-0.2 rounded text-[8.5px] font-black border ${
                  autoMapEnhance
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                    : 'bg-zinc-800 border-zinc-600 text-zinc-400'
                }`}
              >
                {autoMapEnhance ? 'AUTO / ON' : 'OFF'}
              </span>
            </div>
            <div className="text-[9px] text-zinc-400 truncate tabular-nums">
              {autoMapEnhance
                ? `每移動 ${((sceneryStatus?.triggerThresholdM ?? 2000) / 1000).toFixed(1)} km 自動優化 · 快取 ${sceneryStatus?.cachedSectors ?? 0} 區 · 下次 ${((sceneryStatus?.nextTriggerInM ?? 2000) / 1000).toFixed(1)} km`
                : '已暫停背景自動串流（可手動觸發）'}
            </div>
          </div>
          <button
            type="button"
            data-testid="auto-scenery-toggle-btn"
            onClick={onToggleAutoMapEnhance}
            className={`px-2.5 py-1 rounded text-[10px] font-black border shrink-0 transition-colors ${
              autoMapEnhance
                ? 'bg-emerald-500 text-black border-emerald-300'
                : 'bg-zinc-800 text-zinc-300 border-zinc-600 hover:bg-zinc-700'
            }`}
          >
            {autoMapEnhance ? 'AUTO' : 'OFF'}
          </button>
        </div>

        {effectiveMapConfig && mapPrefs && onChangeMapPrefs && onResetMapPrefsToAuto && (
          <OpenMapSourceControl
            compact
            effectiveConfig={effectiveMapConfig}
            prefs={mapPrefs}
            fallbackNotice={mapFallbackNotice}
            onChangePrefs={onChangeMapPrefs}
            onResetToAuto={onResetMapPrefsToAuto}
          />
        )}

        <input
          type="text"
          value={mapThemeInput}
          onChange={(e) => setMapThemeInput(e.target.value)}
          placeholder="選填需求：新增海灣摩天大樓 / 機場周邊建築..."
          className="w-full px-2 py-1 bg-black/70 border border-zinc-700 rounded text-[11px] text-sky-200 focus:outline-none focus:border-sky-400"
        />

        <div className="grid grid-cols-1 gap-1.5">
          <button
            type="button"
            disabled={isOptimizingMap}
            onClick={() => void onOptimizeMapWithAi(mapThemeInput)}
            className="w-full py-1.5 px-2.5 rounded bg-sky-500 hover:bg-sky-400 disabled:bg-zinc-800 disabled:text-zinc-500 text-black font-black text-[11px] flex items-center justify-center gap-1.5 transition-colors"
          >
            {isOptimizingMap ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>AI 生成 3D 建築與地貌優化中...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>AI 優化當前地圖與新增 3D 建築</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void onVisitOpen3dHk()}
            className="w-full py-1 px-2 rounded bg-zinc-900 hover:bg-zinc-800 border border-cyan-500/50 text-cyan-200 font-bold text-[10px] flex items-center justify-between"
          >
            <span>🇭🇰 飛往香港 Open3DHK 維多利亞港空域</span>
            <span className="text-[9px] text-emerald-300">{open3dHkStatus}</span>
          </button>
        </div>

        {aiMapSummary && (
          <div className="text-[10px] text-sky-200/90 bg-black/50 px-2 py-1 rounded border border-sky-500/25">
            ✨ {aiMapSummary}
          </div>
        )}
        {aiError && (
          <div className="text-[10px] text-amber-200 bg-red-950/70 px-2 py-1 rounded border border-red-500/60">
            ⚠️ {aiError}
          </div>
        )}
      </div>

      {/* Section 3: Classic Autopilot Master & Holds */}
      <div className="mb-2.5 p-1.5 bg-black/40 rounded border border-zinc-800 space-y-1">
        <div className="flex items-center justify-between">
          <span className="font-bold text-zinc-300 text-[11px]">自動駕駛總開關 (AP MASTER)</span>
          <button
            onClick={() =>
              onUpdateAutopilot((prev) => ({
                ...prev,
                enabled: !prev.enabled,
                aircraftId: activeEnv.aircraftId,
                category: activeEnv.category,
                profileLabel: activeEnv.profileLabel,
                strategyBadge: activeEnv.strategyBadge,
              }))
            }
            className={`px-3 py-1 rounded text-xs font-black transition-all ${
              autopilot.enabled
                ? 'bg-emerald-500 text-black shadow-[0_0_8px_#10b981]'
                : 'bg-zinc-800 text-zinc-500'
            }`}
          >
            {autopilot.enabled ? 'ENGAGED' : 'OFF'}
          </button>
        </div>
        {autopilot.enabled && (
          <div className="text-[9px] text-amber-300/90 leading-tight">
            手動推動搖桿將平順解除自動駕駛；拖動油門則切換為手動推力控制
          </div>
        )}
      </div>

      <div className="flex flex-col gap-2 mb-3">
        <div className="flex items-center justify-between">
          <button
            onClick={() =>
              onUpdateAutopilot((prev) => ({
                ...prev,
                headingHold: !prev.headingHold,
              }))
            }
            className={`px-2 py-1 rounded font-bold text-[11px] border flex items-center gap-1 ${
              autopilot.headingHold && autopilot.enabled
                ? 'bg-emerald-950 border-emerald-400 text-emerald-300'
                : 'bg-zinc-900 border-zinc-800 text-zinc-400'
            }`}
          >
            <Compass className="w-3 h-3" />
            <span>HDG 航向</span>
          </button>
          <div className="flex items-center gap-1 text-emerald-300">
            <input
              type="number"
              min="0"
              max="359"
              value={Math.round(autopilot.targetHeadingDeg)}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10) || 0;
                onUpdateAutopilot((prev) => ({ ...prev, targetHeadingDeg: val }));
              }}
              className="w-16 px-1.5 py-0.5 bg-black/60 border border-zinc-700 rounded text-center text-xs"
            />
            <span>°</span>
          </div>
        </div>

        <div className="flex items-center justify-between">
          <button
            onClick={() =>
              onUpdateAutopilot((prev) => ({
                ...prev,
                altitudeHold: !prev.altitudeHold,
              }))
            }
            className={`px-2 py-1 rounded font-bold text-[11px] border flex items-center gap-1 ${
              autopilot.altitudeHold && autopilot.enabled
                ? 'bg-emerald-950 border-emerald-400 text-emerald-300'
                : 'bg-zinc-900 border-zinc-800 text-zinc-400'
            }`}
          >
            <ArrowUpCircle className="w-3 h-3" />
            <span>ALT 高度</span>
          </button>
          <div className="flex items-center gap-1 text-emerald-300">
            <input
              type="number"
              step="500"
              min="100"
              max="35000"
              value={Math.round(autopilot.targetAltitudeMeters)}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10) || 3000;
                onUpdateAutopilot((prev) => ({ ...prev, targetAltitudeMeters: val }));
              }}
              className="w-20 px-1.5 py-0.5 bg-black/60 border border-zinc-700 rounded text-center text-xs"
            />
            <span>m</span>
          </div>
        </div>

        <div className="flex items-center justify-between">
          <button
            onClick={() =>
              onUpdateAutopilot((prev) => ({
                ...prev,
                speedHold: !prev.speedHold,
              }))
            }
            className={`px-2 py-1 rounded font-bold text-[11px] border flex items-center gap-1 ${
              autopilot.speedHold && autopilot.enabled
                ? 'bg-emerald-950 border-emerald-400 text-emerald-300'
                : 'bg-zinc-900 border-zinc-800 text-zinc-400'
            }`}
          >
            <Gauge className="w-3 h-3" />
            <span>SPD 空速</span>
          </button>
          <div className="flex items-center gap-1 text-emerald-300">
            <input
              type="number"
              step="10"
              min="90"
              max="3600"
              value={Math.round(autopilot.targetSpeedKnots)}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10) || activeEnv.vCruiseTasKnots;
                onUpdateAutopilot((prev) => ({ ...prev, targetSpeedKnots: val, targetMach: undefined }));
              }}
              className="w-16 px-1.5 py-0.5 bg-black/60 border border-zinc-700 rounded text-center text-xs"
            />
            <span>kts</span>
          </div>
        </div>
      </div>

      {/* Flight Surfaces Controls */}
      <div className="pt-2.5 border-t border-zinc-800 flex flex-col gap-2">
        <span className="font-bold text-zinc-400 text-[10px] uppercase">
          機體起降控制面 (FLIGHT SURFACES)
        </span>

        <div className="flex items-center justify-between">
          <span>起落架 (LANDING GEAR)</span>
          <button
            onClick={onToggleGear}
            className={`px-3 py-1 rounded font-black text-[11px] border transition-all ${
              surfaces.gearDown
                ? 'bg-emerald-600 text-black border-emerald-400 shadow-[0_0_8px_#10b981]'
                : 'bg-zinc-900 text-zinc-400 border-zinc-700'
            }`}
          >
            {surfaces.gearDown ? 'DOWN 放下' : 'UP 收起'}
          </button>
        </div>

        <div className="flex items-center justify-between">
          <span>襟翼 (FLAPS)</span>
          <button
            onClick={onStepFlaps}
            className="px-2.5 py-1 bg-zinc-900 border border-emerald-500/40 text-emerald-300 rounded font-bold text-[11px] hover:bg-zinc-800"
          >
            {flapsLabels[surfaces.flapsLevel]}
          </button>
        </div>

        <div className="flex items-center justify-between">
          <span>地面煞車 (WHEEL BRAKES)</span>
          <button
            onClick={onToggleWheelBrakes}
            className={`px-2.5 py-1 rounded font-bold text-[11px] border ${
              surfaces.wheelBrakes
                ? 'bg-amber-500 text-black border-amber-400'
                : 'bg-zinc-900 text-zinc-400 border-zinc-800'
            }`}
          >
            {surfaces.wheelBrakes ? 'ENGAGED' : 'RELEASED'}
          </button>
        </div>
      </div>

      {/* Time of Day Cycle */}
      <div className="pt-2.5 mt-2.5 border-t border-zinc-800 flex items-center justify-between">
        <span className="text-[10px] text-zinc-400">時段光影</span>
        <div className="flex gap-1">
          <button
            onClick={() => onChangeTimeOfDay('noon')}
            className={`p-1.5 rounded ${timeOfDay === 'noon' ? 'bg-amber-500 text-black' : 'bg-zinc-900 text-zinc-400'}`}
            title="正午 (Noon)"
          >
            <Sun className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onChangeTimeOfDay('sunset')}
            className={`p-1.5 rounded ${timeOfDay === 'sunset' ? 'bg-orange-500 text-black' : 'bg-zinc-900 text-zinc-400'}`}
            title="黃昏 (Sunset)"
          >
            <Sunset className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => onChangeTimeOfDay('night')}
            className={`p-1.5 rounded ${timeOfDay === 'night' ? 'bg-sky-900 text-white' : 'bg-zinc-900 text-zinc-400'}`}
            title="夜間 (Night)"
          >
            <Moon className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </FloatingWindowShell>
  );
};
