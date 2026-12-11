import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ReferenceLine,
} from 'recharts';
import { Activity, ChevronDown, ChevronUp } from 'lucide-react';
import { FdrTelemetryPoint } from '../physics/flightDataRecorder';

interface FdrTelemetryChartProps {
  data: FdrTelemetryPoint[];
  cursorOffsetSec: number;
  durationSec: number;
  liveValues: {
    altitudeMeters: number;
    speedKnots: number;
    mach: number;
    gForce: number;
  };
  onSeekOffset: (offsetSec: number) => void;
}

interface CustomTooltipPayloadItem {
  payload?: FdrTelemetryPoint;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
}

const TelemetryTooltip: React.FC<CustomTooltipProps> = ({ active, payload }) => {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const pt = payload[0].payload;
  return (
    <div className="bg-zinc-950/95 border border-zinc-700 rounded-lg px-2.5 py-1.5 text-[10px] font-mono text-zinc-200 shadow-xl tabular-nums">
      <div className="text-amber-300 font-bold mb-1">
        T+{pt.offsetSec.toFixed(1)}s · 油門 {pt.throttlePct}%
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sky-300">高度 ALT</span>
        <span className="font-bold">{pt.altitudeMeters.toLocaleString()} m</span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-emerald-300">空速 SPD</span>
        <span className="font-bold">
          {pt.speedKnots} KT (M{pt.mach.toFixed(2)})
        </span>
      </div>
      <div className="flex items-center justify-between gap-3">
        <span className="text-rose-300">過載 G力</span>
        <span className="font-bold">{pt.gForce.toFixed(2)} G</span>
      </div>
    </div>
  );
};

export const FdrTelemetryChart: React.FC<FdrTelemetryChartProps> = ({
  data,
  cursorOffsetSec,
  durationSec,
  liveValues,
  onSeekOffset,
}) => {
  const [expanded, setExpanded] = useState(true);
  const [showAlt, setShowAlt] = useState(true);
  const [showSpeed, setShowSpeed] = useState(true);
  const [showG, setShowG] = useState(true);

  const safeDuration = Math.max(0.05, durationSec);
  const clampedCursor = Math.max(0, Math.min(safeDuration, cursorOffsetSec));

  const chartData = useMemo(() => {
    if (data.length >= 2) return data;
    if (data.length === 1) {
      return [data[0], { ...data[0], offsetSec: safeDuration }];
    }
    return [
      {
        offsetSec: 0,
        altitudeMeters: Math.round(liveValues.altitudeMeters),
        speedKnots: Math.round(liveValues.speedKnots),
        mach: Number(liveValues.mach.toFixed(2)),
        gForce: Number(liveValues.gForce.toFixed(2)),
        throttlePct: 0,
      },
      {
        offsetSec: safeDuration,
        altitudeMeters: Math.round(liveValues.altitudeMeters),
        speedKnots: Math.round(liveValues.speedKnots),
        mach: Number(liveValues.mach.toFixed(2)),
        gForce: Number(liveValues.gForce.toFixed(2)),
        throttlePct: 0,
      },
    ];
  }, [data, liveValues.altitudeMeters, liveValues.gForce, liveValues.mach, liveValues.speedKnots, safeDuration]);

  return (
    <div
      data-testid="fdr-telemetry-panel"
      className="mb-2.5 rounded-lg border border-zinc-800 bg-zinc-900/75 px-3 py-2"
    >
      {/* Header: Metric Toggles & Instant Playback Values */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            data-testid="fdr-chart-toggle-btn"
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center gap-1.5 text-[11px] font-bold text-zinc-200 hover:text-amber-300 transition-colors"
          >
            <Activity className="w-3.5 h-3.5 text-amber-400" />
            <span>60秒遙測曲線</span>
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-zinc-400" />
            ) : (
              <ChevronUp className="w-3.5 h-3.5 text-zinc-400" />
            )}
          </button>

          <div className="hidden sm:flex items-center gap-1.5 text-[10px] tabular-nums text-zinc-300">
            <span className="text-sky-300 font-bold">
              {Math.round(liveValues.altitudeMeters).toLocaleString()}m
            </span>
            <span className="text-zinc-600">·</span>
            <span className="text-emerald-300 font-bold">
              {Math.round(liveValues.speedKnots)}kt
            </span>
            <span className="text-zinc-600">·</span>
            <span className="text-rose-300 font-bold">{liveValues.gForce.toFixed(1)}G</span>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            data-testid="fdr-metric-alt-btn"
            onClick={() => setShowAlt((v) => (!v || showSpeed || showG ? !v : v))}
            className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
              showAlt
                ? 'bg-sky-950/90 border-sky-400/70 text-sky-300'
                : 'bg-zinc-950/70 border-zinc-800 text-zinc-500'
            }`}
          >
            高度 m
          </button>
          <button
            type="button"
            data-testid="fdr-metric-spd-btn"
            onClick={() => setShowSpeed((v) => (!v || showAlt || showG ? !v : v))}
            className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
              showSpeed
                ? 'bg-emerald-950/90 border-emerald-400/70 text-emerald-300'
                : 'bg-zinc-950/70 border-zinc-800 text-zinc-500'
            }`}
          >
            空速 KT
          </button>
          <button
            type="button"
            data-testid="fdr-metric-g-btn"
            onClick={() => setShowG((v) => (!v || showAlt || showSpeed ? !v : v))}
            className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${
              showG
                ? 'bg-rose-950/90 border-rose-400/70 text-rose-300'
                : 'bg-zinc-950/70 border-zinc-800 text-zinc-500'
            }`}
          >
            過載 G
          </button>
        </div>
      </div>

      {/* Recharts Multi-Axis Telemetry Graph */}
      {expanded && (
        <div
          data-testid="fdr-recharts-container"
          className="mt-1.5 w-full h-[96px] [@media(max-height:600px)]:h-[78px] cursor-crosshair"
        >
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={chartData}
              margin={{ top: 4, right: 4, left: 0, bottom: 0 }}
              onClick={(chartState) => {
                const rawLabel = chartState?.activeLabel;
                const val = typeof rawLabel === 'number' ? rawLabel : Number(rawLabel);
                if (Number.isFinite(val)) {
                  onSeekOffset(val);
                }
              }}
            >
              <defs>
                <linearGradient id="fdrAltGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.02} />
                </linearGradient>
              </defs>

              <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />

              <XAxis
                dataKey="offsetSec"
                type="number"
                domain={[0, safeDuration]}
                tick={{ fontSize: 9, fill: '#a1a1aa' }}
                tickFormatter={(v) =>
                  safeDuration < 6 ? `${Number(v).toFixed(1)}s` : `${Number(v).toFixed(0)}s`
                }
                stroke="#3f3f46"
                minTickGap={32}
              />

              <YAxis
                yAxisId="alt"
                orientation="left"
                hide={!showAlt}
                width={showAlt ? 44 : 0}
                stroke="#38bdf8"
                tick={{ fontSize: 9, fill: '#7dd3fc' }}
                domain={['dataMin - 20', 'dataMax + 20']}
                tickFormatter={(v) =>
                  Math.abs(v) >= 10000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`
                }
              />

              <YAxis
                yAxisId="spd"
                orientation="right"
                hide={!showSpeed}
                width={showSpeed ? 36 : 0}
                stroke="#34d399"
                tick={{ fontSize: 9, fill: '#6ee7b7' }}
                domain={['dataMin - 15', 'dataMax + 15']}
                tickFormatter={(v) => `${Math.round(v)}`}
              />

              <YAxis
                yAxisId="g"
                hide
                domain={[
                  (dataMin: number) => Math.min(0, Math.floor(dataMin - 0.5)),
                  (dataMax: number) => Math.max(2.5, Math.ceil(dataMax + 0.5)),
                ]}
              />

              <Tooltip content={<TelemetryTooltip />} />

              {showAlt && (
                <Area
                  yAxisId="alt"
                  type="monotone"
                  dataKey="altitudeMeters"
                  name="高度 (m)"
                  stroke="#38bdf8"
                  strokeWidth={1.75}
                  fill="url(#fdrAltGradient)"
                  dot={false}
                  isAnimationActive={false}
                />
              )}

              {showSpeed && (
                <Line
                  yAxisId="spd"
                  type="monotone"
                  dataKey="speedKnots"
                  name="空速 (KT)"
                  stroke="#34d399"
                  strokeWidth={1.75}
                  dot={false}
                  isAnimationActive={false}
                />
              )}

              {showG && (
                <Line
                  yAxisId="g"
                  type="monotone"
                  dataKey="gForce"
                  name="過載 (G)"
                  stroke="#fb7185"
                  strokeWidth={1.5}
                  dot={false}
                  isAnimationActive={false}
                />
              )}

              <ReferenceLine
                yAxisId="g"
                x={clampedCursor}
                stroke="#fbbf24"
                strokeWidth={1.5}
                strokeDasharray="3 3"
                ifOverflow="extendDomain"
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
};
