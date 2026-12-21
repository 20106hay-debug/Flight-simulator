import React, { useState } from 'react';
import { Compass, MapPin, Navigation2, X } from 'lucide-react';
import {
  DestinationGuidanceTelemetry,
  QUICK_DESTINATION_PRESETS,
  formatDestinationDistance,
} from '../utils/destinationGuidance';
import { ApproachGuidanceResult } from '../utils/airspaceApproach';

interface DestinationGuidanceBarProps {
  guidance: DestinationGuidanceTelemetry | null;
  onSetDestination: (query: string) => { ok: boolean; error?: string };
  onClearDestination: () => void;
  onNextWaypoint?: () => void;
  approachGuidance?: ApproachGuidanceResult | null;
  variant: 'desktop_deck' | 'mobile_bar' | 'autopilot_panel';
}

export const DestinationGuidanceBar: React.FC<DestinationGuidanceBarProps> = ({
  guidance,
  onSetDestination,
  onClearDestination,
  onNextWaypoint,
  approachGuidance = null,
  variant,
}) => {
  const [query, setQuery] = useState('');
  const [isEditing, setIsEditing] = useState(variant === 'autopilot_panel');
  const [showPresets, setShowPresets] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = (rawQuery: string) => {
    const res = onSetDestination(rawQuery);
    if (!res.ok) {
      setErrorMsg(res.error || '無法辨識目的地，請輸入座標（如 25.03,121.56）或機場/地標');
      return;
    }
    setErrorMsg(null);
    setShowPresets(false);
    if (variant !== 'autopilot_panel') {
      setIsEditing(false);
    }
  };

  const arrowDeg = guidance ? Math.round(guidance.relativeBearingDeg) : 0;

  if (variant === 'autopilot_panel') {
    return (
      <div
        data-testid="dest-guidance-autopilot-panel"
        className="mb-2.5 p-2 bg-cyan-950/30 border border-cyan-500/45 rounded-lg space-y-1.5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold text-cyan-300 text-[11px] flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5 shrink-0" />
            <span>目的地持續指向指引</span>
          </span>
          {guidance && (
            <button
              type="button"
              data-testid="dest-clear-btn-autopilot_panel"
              onClick={() => {
                setErrorMsg(null);
                onClearDestination();
              }}
              className="px-1.5 py-0.5 rounded bg-red-950/80 border border-red-500/50 text-red-200 hover:bg-red-900 text-[9px] font-bold flex items-center gap-0.5"
            >
              <X className="w-2.5 h-2.5" />
              <span>清除目的地</span>
            </button>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit(query);
          }}
          className="flex items-center gap-1.5"
        >
          <input
            data-testid="dest-input-autopilot_panel"
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder="輸入座標 (25.03,121.56)、ICAO 或地標"
            className="flex-1 min-w-0 px-2 py-1 bg-black/75 border border-cyan-500/40 rounded text-[11px] text-cyan-100 placeholder:text-zinc-500 focus:outline-none focus:border-cyan-300"
          />
          <button
            type="submit"
            data-testid="dest-submit-btn-autopilot_panel"
            className="px-2.5 py-1 rounded bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-[10px] font-black shrink-0"
          >
            指向
          </button>
        </form>

        <div className="flex flex-wrap gap-1">
          {QUICK_DESTINATION_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              data-testid={`dest-preset-${preset.id}-autopilot_panel`}
              onClick={() => {
                setQuery(preset.query);
                handleSubmit(preset.query);
              }}
              className="px-1.5 py-0.5 rounded bg-zinc-900/90 hover:bg-cyan-950 border border-cyan-500/35 text-[9px] text-cyan-200 font-semibold"
            >
              {preset.label}
            </button>
          ))}
        </div>

        {errorMsg && (
          <div className="text-[10px] text-amber-300 bg-red-950/60 border border-red-500/40 rounded px-2 py-1">
            {errorMsg}
          </div>
        )}

        {guidance && (
          <div
            data-testid="dest-guidance-indicator-autopilot_panel"
            className="px-2 py-1.5 rounded bg-black/75 border border-emerald-400/50 flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 rounded-full border border-emerald-400/70 bg-emerald-950/60 flex items-center justify-center shrink-0">
                <Navigation2
                  data-testid="dest-arrow-autopilot_panel"
                  className="w-4 h-4 text-emerald-300 transition-transform duration-75"
                  style={{ transform: `rotate(${arrowDeg}deg)` }}
                />
              </div>
              <div className="min-w-0">
                <div className="text-[10px] font-bold text-emerald-200 truncate flex items-center gap-1.5">
                  <span className="truncate">{guidance.target.name}</span>
                  {(guidance.arrived || guidance.approaching) && (
                    <span
                      data-testid="dest-status-badge-autopilot_panel"
                      className={`px-1 py-0.2 rounded text-[8.5px] font-black shrink-0 ${
                        guidance.arrived
                          ? 'bg-emerald-400 text-slate-950'
                          : 'bg-amber-400/90 text-slate-950'
                      }`}
                    >
                      {guidance.statusLabel}
                    </span>
                  )}
                </div>
                <div className="text-[9.5px] font-mono text-cyan-300 tabular-nums">
                  方位 {String(guidance.bearingDeg).padStart(3, '0')}° · {guidance.cardinalHint}
                </div>
              </div>
            </div>
            <div className="text-right font-mono text-[10px] font-black text-amber-300 tabular-nums shrink-0">
              {formatDestinationDistance(guidance.distanceMeters)}
            </div>
          </div>
        )}
        {approachGuidance && approachGuidance.distanceMeters <= 45000 && (
          <div
            data-testid="dest-approach-cue-autopilot_panel"
            className={`px-2 py-1 rounded border text-[9.5px] font-mono font-bold tabular-nums flex items-center justify-between gap-2 ${
              approachGuidance.aligned
                ? 'bg-emerald-950/75 border-emerald-400/60 text-emerald-200'
                : 'bg-sky-950/75 border-sky-400/55 text-sky-200'
            }`}
          >
            <span className="truncate">{approachGuidance.cueText}</span>
            {onNextWaypoint && (
              <button
                type="button"
                data-testid="dest-next-wp-btn-autopilot_panel"
                onClick={onNextWaypoint}
                className="px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-cyan-950 border border-cyan-500/45 text-cyan-200 text-[8.5px] font-bold shrink-0"
              >
                下一航點
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  // Inline / floating controls mounted directly above AI Autopilot on desktop deck or mobile bar
  const isMobile = variant === 'mobile_bar';

  return (
    <div
      data-testid={`dest-guidance-container-${variant}`}
      onPointerDown={(e) => e.stopPropagation()}
      className={`pointer-events-auto flex flex-col items-center gap-1 ${
        isMobile ? 'max-w-[184px]' : 'max-w-full'
      }`}
    >
      {isEditing && showPresets && (
        <div className="px-2 py-1 rounded-lg bg-slate-950/95 border border-cyan-500/45 shadow-xl flex flex-wrap items-center justify-center gap-1">
          {QUICK_DESTINATION_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              data-testid={`dest-preset-${preset.id}-${variant}`}
              onClick={(e) => {
                e.currentTarget.blur();
                setQuery(preset.query);
                handleSubmit(preset.query);
              }}
              className="px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-cyan-950 border border-cyan-500/40 text-[9px] text-cyan-200 font-bold whitespace-nowrap"
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}

      {errorMsg && isEditing && (
        <div className="px-2 py-0.5 rounded bg-red-950/90 border border-red-400/70 text-[9px] text-amber-200 whitespace-nowrap">
          {errorMsg}
        </div>
      )}

      {guidance && !isEditing ? (
        isMobile ? (
          <div
            data-testid={`dest-guidance-indicator-${variant}`}
            className="w-full max-w-[182px] px-1.5 py-1 bg-slate-950/90 border border-cyan-400/65 rounded-lg shadow-lg flex flex-col gap-0.5 text-[9px]"
          >
            <div className="flex items-center justify-between gap-1 min-w-0">
              <div className="flex items-center gap-1 min-w-0">
                <div
                  className="w-4 h-4 rounded-full border border-emerald-400/80 bg-emerald-950/75 flex items-center justify-center shrink-0"
                  title={`相對機頭 ${arrowDeg >= 0 ? `+${arrowDeg}` : arrowDeg}°`}
                >
                  <Navigation2
                    data-testid={`dest-arrow-${variant}`}
                    className="w-2.5 h-2.5 text-emerald-300 transition-transform duration-75"
                    style={{ transform: `rotate(${arrowDeg}deg)` }}
                  />
                </div>
                <span className="font-bold text-cyan-200 truncate">
                  {guidance.target.icao || guidance.target.name}
                </span>
                {(guidance.arrived || guidance.approaching) && (
                  <span
                    data-testid={`dest-status-badge-${variant}`}
                    className={`px-1 py-0.2 rounded text-[7.5px] font-black shrink-0 ${
                      guidance.arrived
                        ? 'bg-emerald-400 text-slate-950'
                        : 'bg-amber-400/90 text-slate-950'
                    }`}
                  >
                    {guidance.statusLabel}
                  </span>
                )}
              </div>
              <button
                type="button"
                data-testid={`dest-clear-btn-${variant}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setErrorMsg(null);
                  onClearDestination();
                }}
                title="清除目的地"
                aria-label="清除目的地"
                className="px-1 py-0.5 rounded bg-red-950/90 hover:bg-red-900 border border-red-500/55 text-red-200 text-[8.5px] font-bold flex items-center shrink-0"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </div>
            <div className="flex items-center justify-between gap-1 text-[8.5px] font-mono tabular-nums">
              <span className="text-emerald-300 font-bold truncate">
                {String(guidance.bearingDeg).padStart(3, '0')}° · {guidance.cardinalHint}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <span className="text-amber-300 font-black">
                  {formatDestinationDistance(guidance.distanceMeters)}
                </span>
                {onNextWaypoint && (
                  <button
                    type="button"
                    data-testid={`dest-next-wp-btn-${variant}`}
                    onClick={(e) => {
                      e.currentTarget.blur();
                      onNextWaypoint();
                    }}
                    className="px-1 py-0.2 rounded bg-cyan-950/90 border border-cyan-400/50 text-cyan-200 text-[8px] font-bold"
                  >
                    下點
                  </button>
                )}
                <button
                  type="button"
                  data-testid={`dest-edit-btn-${variant}`}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    setQuery(guidance.target.queryText);
                    setIsEditing(true);
                    setShowPresets(true);
                  }}
                  className="px-1 py-0.2 rounded bg-zinc-900 border border-cyan-500/40 text-cyan-200 text-[8px] font-bold"
                >
                  改點
                </button>
              </div>
            </div>
            {approachGuidance && approachGuidance.distanceMeters <= 45000 && (
              <div
                data-testid={`dest-approach-cue-${variant}`}
                className={`text-[8px] font-mono font-bold truncate ${
                  approachGuidance.aligned ? 'text-emerald-300' : 'text-sky-200'
                }`}
              >
                {approachGuidance.cueText}
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col items-center gap-0.5">
            <div
              data-testid={`dest-guidance-indicator-${variant}`}
              className="flex items-center gap-1.5 bg-slate-950/88 border border-cyan-400/65 rounded-lg shadow-lg px-2.5 py-1 text-[10.5px]"
            >
              <div
                className="w-6 h-6 rounded-full border border-emerald-400/80 bg-emerald-950/75 flex items-center justify-center shrink-0"
                title={`相對機頭 ${arrowDeg >= 0 ? `+${arrowDeg}` : arrowDeg}°`}
              >
                <Navigation2
                  data-testid={`dest-arrow-${variant}`}
                  className="w-3.5 h-3.5 text-emerald-300 transition-transform duration-75"
                  style={{ transform: `rotate(${arrowDeg}deg)` }}
                />
              </div>
              <span className="font-bold text-cyan-200 truncate max-w-[96px] sm:max-w-[160px]">
                {guidance.target.icao || guidance.target.name}
              </span>
              {(guidance.arrived || guidance.approaching) && (
                <span
                  data-testid={`dest-status-badge-${variant}`}
                  className={`px-1.5 py-0.2 rounded text-[9px] font-black whitespace-nowrap ${
                    guidance.arrived
                      ? 'bg-emerald-400 text-slate-950'
                      : 'bg-amber-400/90 text-slate-950'
                  }`}
                >
                  {guidance.statusLabel}
                </span>
              )}
              <span className="font-mono font-bold text-emerald-300 tabular-nums whitespace-nowrap">
                {String(guidance.bearingDeg).padStart(3, '0')}° · {guidance.cardinalHint}
              </span>
              <span className="font-mono font-black text-amber-300 tabular-nums whitespace-nowrap">
                {formatDestinationDistance(guidance.distanceMeters)}
              </span>
              {onNextWaypoint && (
                <button
                  type="button"
                  data-testid={`dest-next-wp-btn-${variant}`}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onNextWaypoint();
                  }}
                  title="一鍵切換下一個航點 / 進場點"
                  className="px-1.5 py-0.5 rounded bg-cyan-950/90 hover:bg-cyan-900 border border-cyan-400/55 text-cyan-200 text-[9px] font-bold whitespace-nowrap"
                >
                  下點
                </button>
              )}
              <button
                type="button"
                data-testid={`dest-edit-btn-${variant}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setQuery(guidance.target.queryText);
                  setIsEditing(true);
                  setShowPresets(true);
                }}
                className="px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-cyan-950 border border-cyan-500/40 text-cyan-200 text-[9px] font-bold whitespace-nowrap"
              >
                改點
              </button>
              <button
                type="button"
                data-testid={`dest-clear-btn-${variant}`}
                onClick={(e) => {
                  e.currentTarget.blur();
                  setErrorMsg(null);
                  onClearDestination();
                }}
                title="清除目的地"
                className="px-1.5 py-0.5 rounded bg-red-950/90 hover:bg-red-900 border border-red-500/55 text-red-200 text-[9px] font-bold flex items-center gap-0.5 whitespace-nowrap"
              >
                <X className="w-2.5 h-2.5" />
                <span>清除</span>
              </button>
            </div>
            {approachGuidance && approachGuidance.distanceMeters <= 45000 && (
              <div
                data-testid={`dest-approach-cue-${variant}`}
                className={`px-2 py-0.5 rounded border text-[9px] font-mono font-bold tabular-nums whitespace-nowrap shadow ${
                  approachGuidance.aligned
                    ? 'bg-emerald-950/90 border-emerald-400/65 text-emerald-200'
                    : 'bg-slate-950/88 border-sky-400/55 text-sky-200'
                }`}
              >
                {approachGuidance.airportIcao} · {approachGuidance.cueText}
              </div>
            )}
          </div>
        )
      ) : isEditing ? (
        <form
          data-testid={`dest-form-${variant}`}
          onSubmit={(e) => {
            e.preventDefault();
            handleSubmit(query);
          }}
          className={`flex items-center gap-1 bg-slate-950/92 border border-cyan-400/60 rounded-lg shadow-lg ${
            isMobile ? 'px-1.5 py-1' : 'px-2 py-1'
          }`}
        >
          <MapPin className="w-3 h-3 text-cyan-300 shrink-0" />
          <input
            data-testid={`dest-input-${variant}`}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder={isMobile ? '座標 / ICAO / 地標' : '輸入座標(25.03,121.56)、VHHH 或 台北101'}
            className={`${
              isMobile ? 'w-[108px] text-[10px]' : 'w-[225px] text-[10.5px]'
            } px-1.5 py-0.5 bg-black/80 border border-zinc-700 rounded text-cyan-100 placeholder:text-zinc-500 focus:outline-none focus:border-cyan-300`}
          />
          <button
            type="button"
            data-testid={`dest-presets-toggle-${variant}`}
            onClick={(e) => {
              e.currentTarget.blur();
              setShowPresets((v) => !v);
            }}
            className="px-1.5 py-0.5 rounded bg-zinc-900 hover:bg-zinc-800 border border-cyan-500/40 text-cyan-200 text-[9px] font-bold whitespace-nowrap"
          >
            快選
          </button>
          <button
            type="submit"
            data-testid={`dest-submit-btn-${variant}`}
            className="px-2 py-0.5 rounded bg-cyan-400 hover:bg-cyan-300 text-slate-950 text-[9.5px] font-black whitespace-nowrap"
          >
            指向
          </button>
          {guidance && (
            <button
              type="button"
              data-testid={`dest-clear-btn-${variant}`}
              onClick={(e) => {
                e.currentTarget.blur();
                setErrorMsg(null);
                setIsEditing(false);
                onClearDestination();
              }}
              className="px-1.5 py-0.5 rounded bg-red-950/90 border border-red-500/55 text-red-200 text-[9px] font-bold"
            >
              清除
            </button>
          )}
          <button
            type="button"
            aria-label="收合目的地輸入列"
            onClick={(e) => {
              e.currentTarget.blur();
              setIsEditing(false);
              setShowPresets(false);
              setErrorMsg(null);
            }}
            className="p-0.5 text-zinc-400 hover:text-white"
          >
            <X className="w-3 h-3" />
          </button>
        </form>
      ) : (
        <button
          type="button"
          data-testid={`dest-open-btn-${variant}`}
          onClick={(e) => {
            e.currentTarget.blur();
            setIsEditing(true);
            setShowPresets(true);
          }}
          title="設定目的地並顯示持續指向箭頭（位於自駕 AP 上方）"
          className={`flex items-center gap-1 rounded-lg bg-black/75 hover:bg-cyan-950/90 border border-cyan-500/45 text-cyan-200 font-bold shadow transition-colors whitespace-nowrap ${
            isMobile ? 'px-2 py-0.5 text-[9px]' : 'px-2.5 py-0.5 text-[10px]'
          }`}
        >
          <Compass className="w-3 h-3 text-cyan-300 shrink-0" />
          <span>目的地指向</span>
        </button>
      )}
    </div>
  );
};
