import React, { useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  RotateCw,
  Camera,
  Eye,
  LogOut,
  Repeat,
  Film,
} from 'lucide-react';
import {
  FdrBufferSummary,
  FdrTelemetryPoint,
  LandingDebriefReport,
  ReplaySpeedMultiplier,
} from '../physics/flightDataRecorder';
import { FdrTelemetryChart } from './FdrTelemetryChart';
import { FloatingWindowShell } from './FloatingWindowShell';

export type ReplayCameraSource = 'recorded' | 'free';

interface FlightDataRecorderBarProps {
  isPlaying: boolean;
  speed: ReplaySpeedMultiplier;
  loop: boolean;
  cursorOffsetSec: number;
  durationSec: number;
  cameraSource: ReplayCameraSource;
  summary: FdrBufferSummary;
  telemetrySeries: FdrTelemetryPoint[];
  liveTelemetry: {
    altitudeMeters: number;
    speedKnots: number;
    mach: number;
    gForce: number;
  };
  onTogglePlay: () => void;
  onSeekOffset: (offsetSec: number) => void;
  onStepSec: (deltaSec: number) => void;
  onSelectSpeed: (speed: ReplaySpeedMultiplier) => void;
  onToggleLoop: () => void;
  onToggleCameraSource: () => void;
  onExitReplay: () => void;
  debriefReport?: LandingDebriefReport | null;
  onClearBuffer?: () => void;
}

const SPEED_OPTIONS: ReplaySpeedMultiplier[] = [0.5, 1, 2, 4];

export const FlightDataRecorderBar: React.FC<FlightDataRecorderBarProps> = ({
  isPlaying,
  speed,
  loop,
  cursorOffsetSec,
  durationSec,
  cameraSource,
  summary,
  telemetrySeries,
  liveTelemetry,
  onTogglePlay,
  onSeekOffset,
  onStepSec,
  onSelectSpeed,
  onToggleLoop,
  onToggleCameraSource,
  onExitReplay,
  debriefReport = null,
  onClearBuffer,
}) => {
  const safeDuration = Math.max(0.05, durationSec);
  const clampedOffset = Math.max(0, Math.min(safeDuration, cursorOffsetSec));
  const trailingSec = Math.max(0, durationSec - clampedOffset);
  const [isCompact, setIsCompact] = useState(false);

  return (
    <FloatingWindowShell
      storageKey="fs_float_fdr_v1"
      testId="fdr-replay-bar"
      ariaLabel="FDR 黑盒子重播控制視窗"
      zIndexClass="z-40"
      defaultRect={(vp) => {
        const w = Math.min(740, Math.max(330, vp.width - 20));
        const h = vp.width < 640 ? 256 : 232;
        return {
          x: Math.round((vp.width - w) * 0.5),
          y: Math.max(16, vp.height - h - 14),
          width: w,
          height: h,
          compact: false,
        };
      }}
      compactSize={{ width: 420, height: 158 }}
      standardSize={{ width: 740, height: 232 }}
      minWidth={330}
      minHeight={148}
      maxWidth={940}
      maxHeight={390}
      onSizeChange={(s) => setIsCompact(s.compact || s.height < 185)}
      className="bg-zinc-950/95 border border-amber-400/65 rounded-xl text-zinc-100 font-mono shadow-2xl"
      headerClassName="px-4 pb-1.5 border-b border-zinc-800 bg-zinc-900/70"
      bodyClassName="overflow-y-auto px-4 py-1.5 pb-4"
      headerContent={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Film className="w-4 h-4 text-amber-400 shrink-0" />
            <span className="text-xs font-black tracking-wider text-amber-300 uppercase truncate">
              FDR 黑盒子重播
            </span>
            <span className="text-[11px] text-zinc-400 tabular-nums shrink-0">
              T-{trailingSec.toFixed(1)}s · {durationSec.toFixed(1)}s
            </span>
          </div>

          <div className="flex items-center gap-2 text-[10px] text-zinc-300 tabular-nums shrink-0">
            {debriefReport && (
              <span
                data-testid="fdr-debrief-grade-badge"
                className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/60 text-emerald-300 font-black"
              >
                {debriefReport.grade} · {debriefReport.score}
              </span>
            )}
            <span>MAX M{summary.maxMach.toFixed(2)}</span>
            <span className="text-zinc-600">·</span>
            <span>{summary.maxG.toFixed(1)}G</span>
            {debriefReport?.touchdownVsiFpm !== null && debriefReport?.touchdownVsiFpm !== undefined && (
              <>
                <span className="text-zinc-600">·</span>
                <span>TD {debriefReport.touchdownVsiFpm}fpm</span>
              </>
            )}
            <span className="text-zinc-600">·</span>
            <span>{Math.round(summary.maxAltitudeM).toLocaleString()}m</span>
          </div>
        </div>
      }
    >
      {/* Recharts 60-Second Telemetry Visualization Overlay */}
      {!isCompact && (
        <div className="pt-0.5">
          <FdrTelemetryChart
            data={telemetrySeries}
            cursorOffsetSec={clampedOffset}
            durationSec={durationSec}
            liveValues={liveTelemetry}
            onSeekOffset={onSeekOffset}
          />
        </div>
      )}

      {/* Interactive Timeline Scrubber */}
      <div className="flex items-center gap-3 py-1.5">
        <span className="text-[11px] font-bold text-amber-300 tabular-nums w-14 text-left shrink-0">
          {clampedOffset.toFixed(1)}s
        </span>
        <input
          data-testid="fdr-scrubber"
          type="range"
          min={0}
          max={safeDuration}
          step={0.05}
          value={clampedOffset}
          onChange={(e) => onSeekOffset(parseFloat(e.target.value))}
          onInput={(e) => onSeekOffset(parseFloat((e.target as HTMLInputElement).value))}
          aria-label="飛行資料時間軸"
          className="flex-1 h-2 bg-zinc-800 rounded-lg appearance-none cursor-pointer accent-amber-400"
        />
        <span className="text-[11px] font-bold text-zinc-400 tabular-nums w-14 text-right shrink-0">
          {durationSec.toFixed(1)}s
        </span>
      </div>

      {/* Transport, Speed, Camera Override & Exit Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        {/* Left: Transport */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onStepSec(-5)}
            title="倒轉 5 秒"
            className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-[11px] font-bold active:scale-95"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>-5s</span>
          </button>

          <button
            type="button"
            data-testid="fdr-play-pause-btn"
            onClick={onTogglePlay}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-black text-xs font-black active:scale-95"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? '暫停' : '播放'}</span>
          </button>

          <button
            type="button"
            onClick={() => onStepSec(5)}
            title="快轉 5 秒"
            className="flex items-center gap-1 px-2 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-[11px] font-bold active:scale-95"
          >
            <span>+5s</span>
            <RotateCw className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleLoop}
            title="循環重播"
            className={`p-1.5 rounded-lg border text-xs transition-colors ${
              loop
                ? 'bg-amber-950/80 border-amber-400 text-amber-300'
                : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Center: Speed Selector */}
        <div className="flex items-center gap-1 bg-zinc-900 border border-zinc-800 rounded-lg p-0.5">
          {SPEED_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              data-testid={`fdr-speed-${opt}`}
              onClick={() => onSelectSpeed(opt)}
              className={`px-2 py-1 rounded text-[11px] font-bold tabular-nums transition-colors ${
                speed === opt
                  ? 'bg-amber-400 text-black'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {opt}x
            </button>
          ))}
        </div>

        {/* Right: Camera Source Override & Exit Replay */}
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="fdr-cam-mode-btn"
            onClick={onToggleCameraSource}
            title={
              cameraSource === 'recorded'
                ? '目前使用紀錄鏡頭角度；點擊切換為自由軌道視角（可拖曳環視機體）'
                : '目前使用自由軌道視角；點擊切回原紀錄鏡頭角度'
            }
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-bold transition-colors ${
              cameraSource === 'recorded'
                ? 'bg-sky-950/90 border-sky-400/70 text-sky-300 hover:bg-sky-900'
                : 'bg-emerald-950/90 border-emerald-400 text-emerald-300 hover:bg-emerald-900'
            }`}
          >
            {cameraSource === 'recorded' ? (
              <Eye className="w-3.5 h-3.5" />
            ) : (
              <Camera className="w-3.5 h-3.5" />
            )}
            <span>{cameraSource === 'recorded' ? '紀錄視角' : '自由軌道'}</span>
          </button>

          {onClearBuffer && (
            <button
              type="button"
              data-testid="fdr-clear-btn"
              onClick={onClearBuffer}
              title="清除暫存緩衝區並退出重播"
              className="px-2 py-1.5 rounded-lg bg-zinc-900 hover:bg-red-950 border border-zinc-700 hover:border-red-400/70 text-zinc-300 hover:text-red-200 text-[10px] font-bold transition-colors"
            >
              釋放暫存
            </button>
          )}

          <button
            type="button"
            data-testid="fdr-exit-btn"
            onClick={onExitReplay}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-black text-xs font-black active:scale-95"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>返回飛行</span>
          </button>
        </div>
      </div>
    </FloatingWindowShell>
  );
};
