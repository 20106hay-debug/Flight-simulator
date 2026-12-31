import React from 'react';
import {
  Activity,
  BookOpen,
  Compass,
  Globe,
  Mountain,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Snowflake,
  Volume2,
  VolumeX,
  Wrench,
  X,
} from 'lucide-react';
import type { MapPerformanceDiagnostics } from '../models/geoTerrainSystem';
import type { EffectiveQualityLevel, QualitySettingMode } from '../utils/performanceSystems';
import type { WorldMapMode } from '../world/proceduralTerrain';
import type { ProceduralWorldDiagnostics } from '../world/proceduralTerrainChunks';
import {
  SatelliteAbBenchmarkSnapshot,
  SatelliteAbMode,
  loadSatelliteAbMode,
  readCustomSatelliteRuntimeConfig,
} from '../utils/satelliteAbBenchmark';

export interface SettingsPanelProps {
  isOpen: boolean;
  onClose: () => void;
  qualityMode: QualitySettingMode;
  effectiveQualityLevel: EffectiveQualityLevel;
  onSelectQualityMode: (mode: QualitySettingMode) => void;
  isMuted: boolean;
  onToggleMute: () => void;
  audioVolume: number;
  onChangeVolume: (volume: number) => void;
  antiIceEnabled: boolean;
  onToggleAntiIce: () => void;
  icingLevel: number;
  unlimitedLimits: boolean;
  onToggleUnlimitedLimits: () => void;
  softbodyBreakupEnabled: boolean;
  onToggleSoftbodyBreakup: () => void;
  mapDiagnostics: MapPerformanceDiagnostics | null;
  abSnapshot?: SatelliteAbBenchmarkSnapshot;
  abCustomError?: string | null;
  onSelectSatelliteAbMode: (mode: SatelliteAbMode) => void;
  onResetSatelliteAb: () => void;
  onReopenTutorial: () => void;
  onResetAllSettings?: () => void;
  worldMapMode?: WorldMapMode;
  proceduralSeed?: string;
  proceduralStats?: ProceduralWorldDiagnostics | null;
  onSelectWorldMapMode?: (mode: WorldMapMode) => void;
  onApplyProceduralSeed?: (seed: string) => void;
  onRegenerateProceduralSeed?: () => void;
  onRespawnProceduralRunway?: () => void;
}

const QUALITY_OPTIONS: ReadonlyArray<{ id: QualitySettingMode; label: string }> = [
  { id: 'auto', label: 'AUTO' },
  { id: 'low', label: 'LOW' },
  { id: 'med', label: 'MED' },
  { id: 'high', label: 'HIGH' },
];

/**
 * Top-right standalone Settings button + Settings panel.
 * Houses quality, audio, anti-ice, unlimited flight limits, satellite tile A/B & diagnostics,
 * and tutorial / reset controls so the bottom "更多" menu stays focused on flight & camera actions.
 */
export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  isOpen,
  onClose,
  qualityMode,
  effectiveQualityLevel,
  onSelectQualityMode,
  isMuted,
  onToggleMute,
  audioVolume,
  onChangeVolume,
  antiIceEnabled,
  onToggleAntiIce,
  icingLevel,
  unlimitedLimits,
  onToggleUnlimitedLimits,
  softbodyBreakupEnabled,
  onToggleSoftbodyBreakup,
  mapDiagnostics,
  abSnapshot: abSnapshotProp,
  abCustomError: abCustomErrorProp,
  onSelectSatelliteAbMode,
  onResetSatelliteAb,
  onReopenTutorial,
  onResetAllSettings,
  worldMapMode = 'satellite',
  proceduralSeed = 'APEX-2026',
  proceduralStats = null,
  onSelectWorldMapMode,
  onApplyProceduralSeed,
  onRegenerateProceduralSeed,
  onRespawnProceduralRunway,
}) => {
  const [seedDraft, setSeedDraft] = React.useState(proceduralSeed);
  React.useEffect(() => {
    setSeedDraft(proceduralSeed);
  }, [proceduralSeed]);
  const abSnapshot: SatelliteAbBenchmarkSnapshot = React.useMemo(() => {
    if (abSnapshotProp) return abSnapshotProp;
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
  }, [abSnapshotProp, mapDiagnostics]);

  const abCustomError =
    abCustomErrorProp ??
    (abSnapshot.activeMode === 'custom_api'
      ? abSnapshot.customConfig.configError || abSnapshot.customApi.lastError
      : abSnapshot.customConfig.configError);

  if (!isOpen) return null;

  return (
    <div
      data-testid="settings-panel-backdrop"
      className="fixed inset-0 z-50 flex items-start justify-end p-[max(0.75rem,env(safe-area-inset-top,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] bg-black/45 backdrop-blur-[2px]"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="系統設定"
        data-testid="settings-panel"
        onPointerDown={(e) => e.stopPropagation()}
        className="w-full max-w-[380px] max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-slate-950/95 border border-emerald-500/50 shadow-2xl p-3.5 text-zinc-100 font-mono space-y-3"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-emerald-500/30 pb-2">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-black tracking-wide text-emerald-300">設定</h2>
          </div>
          <button
            type="button"
            data-testid="settings-panel-close-btn"
            aria-label="關閉設定"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 1. Quality preset */}
        <section
          data-testid="settings-quality-section"
          className="p-2.5 rounded-xl bg-black/60 border border-emerald-500/30 space-y-2"
        >
          <div className="flex items-center justify-between text-[11px] font-bold">
            <span className="flex items-center gap-1.5 text-emerald-300">
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>畫質檔位</span>
            </span>
            <span
              data-testid="settings-quality-effective"
              className="text-[10px] text-amber-300 tabular-nums"
            >
              {qualityMode === 'auto'
                ? `AUTO → ${effectiveQualityLevel}`
                : `手動 · ${effectiveQualityLevel}`}
            </span>
          </div>
          <div className="grid grid-cols-4 gap-1.5">
            {QUALITY_OPTIONS.map((opt) => {
              const selected = qualityMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  data-testid={`settings-quality-btn-${opt.id}`}
                  onClick={() => onSelectQualityMode(opt.id)}
                  className={`min-h-[32px] rounded-lg text-[11px] font-black border transition-colors ${
                    selected
                      ? 'bg-emerald-400 text-slate-950 border-emerald-200'
                      : 'bg-zinc-900 text-emerald-200 border-emerald-500/35 hover:bg-emerald-950'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </section>

        {/* 2. Audio mute + volume */}
        <section
          data-testid="settings-audio-section"
          className="p-2.5 rounded-xl bg-black/60 border border-emerald-500/30 space-y-2"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-emerald-300 flex items-center gap-1.5">
              {isMuted ? <VolumeX className="w-3.5 h-3.5 text-red-400" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span>音效與主音量</span>
            </span>
            <button
              type="button"
              data-testid="settings-audio-mute-btn"
              onClick={onToggleMute}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-black border transition-colors ${
                isMuted
                  ? 'bg-red-600/80 text-white border-red-300'
                  : 'bg-emerald-500/20 text-emerald-200 border-emerald-400/60'
              }`}
            >
              {isMuted ? '已靜音' : '開啟中'}
            </button>
          </div>
          <label className="flex items-center gap-2 text-[10px] text-zinc-300">
            <span className="shrink-0">音量</span>
            <input
              type="range"
              data-testid="settings-audio-volume-slider"
              aria-label="主音量"
              min={0}
              max={100}
              step={1}
              value={isMuted ? 0 : Math.round(audioVolume * 100)}
              onChange={(e) => onChangeVolume(Number(e.target.value) / 100)}
              className="w-full accent-emerald-400 cursor-pointer"
            />
            <span className="w-8 text-right tabular-nums font-bold text-emerald-300">
              {isMuted ? 0 : Math.round(audioVolume * 100)}%
            </span>
          </label>
        </section>

        {/* 3. Anti-ice & 4. Unlimited limits */}
        <section className="space-y-2">
          <button
            type="button"
            data-testid="settings-anti-ice-toggle"
            onClick={onToggleAntiIce}
            className={`w-full min-h-[38px] px-3 py-1.5 rounded-xl text-[11px] font-bold border flex items-center justify-between transition-colors ${
              antiIceEnabled
                ? 'bg-cyan-500/20 text-cyan-200 border-cyan-400/70'
                : icingLevel >= 0.15
                ? 'bg-amber-950/90 text-amber-200 border-amber-400 animate-pulse'
                : 'bg-black/60 text-zinc-200 border-zinc-700 hover:bg-zinc-900'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Snowflake className="w-3.5 h-3.5 text-cyan-300" />
              <span>機翼防冰系統 (Anti-Ice)</span>
            </span>
            <span className="text-[10px] font-black tabular-nums">
              {antiIceEnabled
                ? 'ON'
                : icingLevel >= 0.08
                ? `結冰 ${Math.round(icingLevel * 100)}%`
                : 'OFF'}
            </span>
          </button>

          <button
            type="button"
            data-testid="unlimited-limits-toggle"
            onClick={onToggleUnlimitedLimits}
            className={`w-full min-h-[38px] px-3 py-1.5 rounded-xl text-[11px] font-bold border flex items-center justify-between transition-colors ${
              unlimitedLimits
                ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/70'
                : 'bg-black/60 text-zinc-200 border-zinc-700 hover:bg-zinc-900'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
              <span>解除 G 力與飛控限制 (Unlimited Limits)</span>
            </span>
            <span
              className={`text-[10px] font-black ${
                unlimitedLimits ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {unlimitedLimits ? 'ON' : 'OFF'}
            </span>
          </button>

          <button
            type="button"
            data-testid="settings-softbody-breakup-toggle"
            aria-pressed={softbodyBreakupEnabled}
            onClick={onToggleSoftbodyBreakup}
            className={`w-full min-h-[38px] px-3 py-1.5 rounded-xl text-[11px] font-bold border flex items-center justify-between transition-colors ${
              softbodyBreakupEnabled
                ? 'bg-orange-500/20 text-orange-200 border-orange-400/75'
                : 'bg-black/60 text-zinc-200 border-zinc-700 hover:bg-zinc-900'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Wrench className="w-3.5 h-3.5 text-orange-300" />
              <span>柔體撞擊與斷裂模式 (Soft-body & Breakup Mode)</span>
            </span>
            <span
              className={`text-[10px] font-black ${
                softbodyBreakupEnabled ? 'text-orange-300' : 'text-zinc-400'
              }`}
            >
              {softbodyBreakupEnabled ? 'ON' : 'OFF'}
            </span>
          </button>
        </section>

        {/* 4. World map source toggle: Satellite vs Infinite Procedural World */}
        <section
          data-testid="settings-world-map-section"
          className="p-2.5 rounded-xl bg-black/65 border border-emerald-500/35 space-y-2 text-[10px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-emerald-300 flex items-center gap-1.5">
              {worldMapMode === 'procedural' ? (
                <Mountain className="w-3.5 h-3.5 text-emerald-300" />
              ) : (
                <Globe className="w-3.5 h-3.5 text-sky-300" />
              )}
              <span>世界地圖來源</span>
            </span>
            <span
              data-testid="settings-world-map-active-label"
              className={`text-[9px] font-black ${
                worldMapMode === 'procedural' ? 'text-emerald-300' : 'text-sky-300'
              }`}
            >
              {worldMapMode === 'procedural' ? '無限程序地形' : '衛星地圖'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              data-testid="settings-map-mode-satellite"
              onClick={() => onSelectWorldMapMode?.('satellite')}
              className={`min-h-[32px] px-2 rounded-lg border text-[10px] font-black flex items-center justify-center gap-1.5 transition-colors ${
                worldMapMode === 'satellite'
                  ? 'bg-sky-400 text-slate-950 border-sky-200'
                  : 'bg-zinc-900 text-sky-200 border-sky-500/35 hover:bg-sky-950'
              }`}
            >
              <Globe className="w-3 h-3" />
              <span>衛星地圖</span>
            </button>
            <button
              type="button"
              data-testid="settings-map-mode-procedural"
              onClick={() => onSelectWorldMapMode?.('procedural')}
              className={`min-h-[32px] px-2 rounded-lg border text-[10px] font-black flex items-center justify-center gap-1.5 transition-colors ${
                worldMapMode === 'procedural'
                  ? 'bg-emerald-400 text-slate-950 border-emerald-200'
                  : 'bg-zinc-900 text-emerald-200 border-emerald-500/35 hover:bg-emerald-950'
              }`}
            >
              <Mountain className="w-3 h-3" />
              <span>無限程序地形 (Seed)</span>
            </button>
          </div>

          {worldMapMode === 'procedural' && (
            <div className="space-y-1.5 pt-1 border-t border-emerald-500/20">
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  data-testid="settings-procedural-seed-input"
                  aria-label="程序地形 Seed"
                  maxLength={32}
                  value={seedDraft}
                  onChange={(e) => setSeedDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      onApplyProceduralSeed?.(seedDraft);
                    }
                  }}
                  placeholder="輸入 Seed..."
                  className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-slate-950 border border-emerald-500/40 text-emerald-200 text-[10px] font-bold outline-none focus:border-emerald-300"
                />
                <button
                  type="button"
                  data-testid="settings-procedural-seed-apply"
                  onClick={() => onApplyProceduralSeed?.(seedDraft)}
                  className="px-2 py-1 rounded-lg bg-emerald-500/25 hover:bg-emerald-500/40 border border-emerald-400/60 text-emerald-100 text-[10px] font-black shrink-0"
                >
                  套用
                </button>
                <button
                  type="button"
                  data-testid="settings-procedural-seed-random"
                  onClick={() => onRegenerateProceduralSeed?.()}
                  title="重新生成隨機 Seed"
                  className="px-2 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-emerald-500/40 text-emerald-200 text-[10px] font-bold flex items-center gap-1 shrink-0"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>重新生成</span>
                </button>
              </div>
              <button
                type="button"
                data-testid="settings-procedural-respawn-btn"
                onClick={() => {
                  onRespawnProceduralRunway?.();
                }}
                className="w-full min-h-[32px] px-2.5 py-1 rounded-lg bg-emerald-600/25 hover:bg-emerald-600/40 border border-emerald-400/60 text-emerald-100 text-[10px] font-black flex items-center justify-center gap-1.5"
              >
                <Compass className="w-3.5 h-3.5" />
                <span>跑道重生並修復機體</span>
              </button>
              <div
                data-testid="procedural-world-stats"
                className="grid grid-cols-2 gap-x-2 gap-y-0.5 px-2 py-1.5 rounded-lg bg-slate-950/90 border border-emerald-500/20 text-[9px] text-zinc-300 tabular-nums"
              >
                <span>Chunks: {proceduralStats?.activeChunks ?? 0}</span>
                <span className="text-right">已卸載: {proceduralStats?.disposedChunks ?? 0}</span>
                <span className="text-emerald-300">
                  跑道高程: {proceduralStats?.runwayElevationM ?? 0}m
                </span>
                <span className="text-right text-amber-300">
                  網格: {proceduralStats?.gridSegments ?? 0} · R{proceduralStats?.viewRadiusChunks ?? 0}
                </span>
              </div>
            </div>
          )}
        </section>

        {/* 5. Satellite tile status, A/B benchmark & diagnostics */}
        {worldMapMode !== 'procedural' && (
        <section
          data-testid="settings-satellite-diagnostics-section"
          className="p-2.5 rounded-xl bg-black/65 border border-sky-500/35 space-y-2 text-[10px]"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-sky-300 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5" />
              <span>衛星圖磚狀態與診斷</span>
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                data-testid="settings-ab-mode-builtin"
                onClick={() => onSelectSatelliteAbMode('builtin')}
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
                data-testid="settings-ab-mode-custom"
                onClick={() => onSelectSatelliteAbMode('custom_api')}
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
                data-testid="settings-ab-reset"
                onClick={onResetSatelliteAb}
                className="px-1.5 py-0.5 rounded border border-zinc-600 bg-zinc-900 text-zinc-300 text-[9px]"
              >
                重置
              </button>
            </div>
          </div>

          <div
            data-testid="map-diagnostics-panel"
            className="grid grid-cols-2 gap-x-2 gap-y-0.5 px-2 py-1.5 rounded-lg bg-slate-950/90 border border-emerald-500/20 text-[9px] text-zinc-300 tabular-nums"
          >
            <span>
              網格: {mapDiagnostics?.activeMeshCount ?? 50} (內{mapDiagnostics?.innerMeshCount ?? 25}/外
              {mapDiagnostics?.outerMeshCount ?? 25})
            </span>
            <span className="text-right">
              快取: {mapDiagnostics?.cachedTiles ?? 0}/{mapDiagnostics?.maxCacheSize ?? 160} (載:
              {mapDiagnostics?.pendingTileLoads ?? 0})
            </span>
            <span className="text-amber-300">
              耗時: {(mapDiagnostics?.updateDurationMs ?? 0).toFixed(2)}ms (
              {(mapDiagnostics?.updateTimeRatioPct ?? 0).toFixed(1)}%)
            </span>
            <span className="text-right text-emerald-300">
              清:{mapDiagnostics?.evictedOutOfRangeCount ?? 0}張 · 節流:
              {mapDiagnostics?.throttledFramesCount ?? 0}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-1.5 text-[9px] tabular-nums">
            <div className="p-1.5 rounded-lg bg-slate-950/90 border border-sky-500/25">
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
            <div className="p-1.5 rounded-lg bg-slate-950/90 border border-amber-500/25">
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

          <div className="text-[9px] text-emerald-300 leading-snug">
            結論：{abSnapshot.comparison.summaryText}
          </div>
          {abCustomError && (
            <div
              data-testid="settings-ab-custom-error"
              className="px-2 py-1 rounded bg-amber-950/85 border border-amber-500/50 text-[9px] text-amber-200 leading-tight"
            >
              {abCustomError}
            </div>
          )}
        </section>
        )}

        {/* 6. Tutorial & reset */}
        <section className="flex items-center gap-2 pt-1">
          <button
            type="button"
            data-testid="settings-reopen-tutorial-btn"
            onClick={() => {
              onClose();
              onReopenTutorial();
            }}
            className="flex-1 min-h-[36px] px-3 py-1.5 rounded-xl bg-emerald-950/90 hover:bg-emerald-900 border border-emerald-400/60 text-emerald-200 text-[11px] font-bold flex items-center justify-center gap-1.5"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span>重新開啟新手教學</span>
          </button>
          {onResetAllSettings && (
            <button
              type="button"
              data-testid="settings-reset-btn"
              onClick={onResetAllSettings}
              className="min-h-[36px] px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-600 text-zinc-200 text-[11px] font-bold flex items-center justify-center gap-1"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>重設</span>
            </button>
          )}
        </section>
      </div>
    </div>
  );
};
