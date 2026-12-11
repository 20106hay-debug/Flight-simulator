import React from 'react';
import { Building2, Globe2, Map as MapIcon, RotateCcw, Sparkles } from 'lucide-react';
import {
  EffectiveMapSourceConfig,
  MapSourcePreferences,
  OPEN_BUILDING_SOURCE_LIST,
  OPEN_MAP_SOURCE_LIST,
  OpenBuildingSourceId,
  OpenMapSourceId,
} from '../data/openSourceMapCatalog';

interface OpenMapSourceControlProps {
  effectiveConfig: EffectiveMapSourceConfig;
  prefs: MapSourcePreferences;
  fallbackNotice?: string | null;
  compact?: boolean;
  onChangePrefs: (next: MapSourcePreferences) => void;
  onResetToAuto: () => void;
}

export const OpenMapSourceControl: React.FC<OpenMapSourceControlProps> = ({
  effectiveConfig,
  prefs,
  fallbackNotice,
  compact = false,
  onChangePrefs,
  onResetToAuto,
}) => {
  const isAuto = prefs.mode === 'auto';

  const handleMapSelect = (value: OpenMapSourceId) => {
    onChangePrefs({
      mode: 'manual',
      manualMapSource: value,
      manualBuildingSource: isAuto
        ? effectiveConfig.activeBuildingSource
        : prefs.manualBuildingSource,
    });
  };

  const handleBuildingSelect = (value: OpenBuildingSourceId) => {
    onChangePrefs({
      mode: 'manual',
      manualMapSource: isAuto
        ? effectiveConfig.activeMapSource
        : prefs.manualMapSource,
      manualBuildingSource: value,
    });
  };

  return (
    <div
      data-testid={compact ? 'open-map-source-compact' : 'open-map-source-panel'}
      className={`rounded-lg border border-emerald-500/35 bg-zinc-950/85 font-mono text-zinc-100 ${
        compact ? 'p-2 space-y-1.5' : 'p-3 space-y-2.5'
      }`}
    >
      {/* Region + Mode Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Globe2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span className="text-[10px] font-bold text-zinc-400 shrink-0">目前分區</span>
          <span
            data-testid="active-map-region-label"
            className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/45 text-[10px] font-black text-emerald-300 truncate max-w-[200px]"
          >
            {effectiveConfig.region.shortName}
          </span>
          <span
            data-testid="map-mode-badge"
            className={`px-1.5 py-0.5 rounded text-[9px] font-black border shrink-0 ${
              isAuto
                ? 'bg-sky-500/20 border-sky-400/50 text-sky-300'
                : 'bg-amber-500/20 border-amber-400/50 text-amber-300'
            }`}
          >
            {isAuto ? '依經緯度自動' : '手動指定來源'}
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            data-testid="map-mode-auto-btn"
            onClick={onResetToAuto}
            className={`px-2 py-0.5 rounded text-[10px] font-bold border flex items-center gap-1 transition-colors ${
              isAuto
                ? 'bg-emerald-500 text-black border-emerald-300'
                : 'bg-zinc-800 hover:bg-zinc-700 text-emerald-300 border-emerald-500/45'
            }`}
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span>{isAuto ? '自動分區中' : '切回自動'}</span>
          </button>
        </div>
      </div>

      {/* Active Region Hint */}
      {!compact && (
        <div className="text-[10px] text-zinc-400 leading-snug flex items-start gap-1.5">
          <Sparkles className="w-3 h-3 text-sky-400 shrink-0 mt-0.5" />
          <span>
            <strong className="text-zinc-200">{effectiveConfig.region.name}</strong>：
            {effectiveConfig.region.description}
          </span>
        </div>
      )}

      {/* Source Selectors */}
      <div className={`grid gap-2 ${compact ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'}`}>
        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-bold text-sky-300 flex items-center gap-1">
            <MapIcon className="w-3 h-3" />
            <span>開源地圖圖磚來源</span>
          </span>
          <select
            data-testid="open-map-source-select"
            aria-label="開源地圖圖磚來源"
            value={effectiveConfig.activeMapSource}
            onChange={(e) => handleMapSelect(e.target.value as OpenMapSourceId)}
            className="w-full px-2 py-1 rounded bg-black/80 border border-zinc-700 text-[11px] text-zinc-100 focus:outline-none focus:border-emerald-400"
          >
            {OPEN_MAP_SOURCE_LIST.map((src) => (
              <option key={src.id} value={src.id}>
                {src.label}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[10px] font-bold text-amber-300 flex items-center gap-1">
            <Building2 className="w-3 h-3" />
            <span>3D 建築群優先來源</span>
          </span>
          <select
            data-testid="open-building-source-select"
            aria-label="3D 建築群優先來源"
            value={effectiveConfig.activeBuildingSource}
            onChange={(e) => handleBuildingSelect(e.target.value as OpenBuildingSourceId)}
            className="w-full px-2 py-1 rounded bg-black/80 border border-zinc-700 text-[11px] text-zinc-100 focus:outline-none focus:border-amber-400"
          >
            {OPEN_BUILDING_SOURCE_LIST.map((bSrc) => (
              <option key={bSrc.id} value={bSrc.id}>
                {bSrc.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {/* Fallback or Active Status Line */}
      <div className="flex flex-wrap items-center justify-between gap-1 text-[9.5px] text-zinc-400">
        <span data-testid="active-source-summary" className="truncate">
          圖層：<span className="text-sky-300 font-bold">{effectiveConfig.activeMapMeta.shortLabel}</span> · 3D 建築：
          <span className="text-amber-300 font-bold">{effectiveConfig.activeBuildingMeta.shortLabel}</span>
        </span>
        {fallbackNotice ? (
          <span className="text-amber-300 font-bold truncate">{fallbackNotice}</span>
        ) : (
          <span className="text-emerald-400/80">
            備援鏈：{effectiveConfig.mapFallbackChain.slice(1, 3).map((id) => id.replace('_', ' ')).join(' → ')}
          </span>
        )}
      </div>
    </div>
  );
};
