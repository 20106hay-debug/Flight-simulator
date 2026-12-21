import React from 'react';
import { Cloud, CloudFog, CloudRain, CloudSnow, CloudSun, CloudLightning, Wind, X, RotateCcw } from 'lucide-react';
import { FloatingWindowShell } from './FloatingWindowShell';
import { resolveDefaultWeatherRect } from '../utils/floatingWindowMath';
import {
  WEATHER_PRESETS,
  WeatherState,
  WeatherPreset,
  PrecipitationType,
  TurbulenceLevel,
  WindShearLevel,
  applyWeatherPreset,
  computeIfrVisibilityMeters,
  computeWeatherShaderParams,
  formatCompassCardinal,
} from '../physics/weatherSystem';

interface WeatherControlPanelProps {
  weather: WeatherState;
  activeWindKnots: number;
  activeWindDeg: number;
  metarCode: string;
  activeWindGustKnots?: number;
  windShearIntensity?: number;
  visibilityMeters?: number;
  icingLevel?: number;
  inIcingConditions?: boolean;
  antiIceEnabled?: boolean;
  onToggleAntiIce?: () => void;
  onChange: (next: WeatherState) => void;
  onReset: () => void;
  onClose: () => void;
}

const PRECIP_OPTIONS: ReadonlyArray<{ id: PrecipitationType; label: string }> = [
  { id: 'none', label: '無降水' },
  { id: 'rain', label: '鋒面降雨' },
  { id: 'storm', label: '強雷暴' },
  { id: 'snow', label: '寒流降雪' },
];

const TURB_OPTIONS: ReadonlyArray<{ id: TurbulenceLevel; label: string }> = [
  { id: 'auto', label: '自動' },
  { id: 'calm', label: '平穩' },
  { id: 'moderate', label: '中度' },
  { id: 'severe', label: '劇烈' },
];

const SHEAR_OPTIONS: ReadonlyArray<{ id: WindShearLevel; label: string }> = [
  { id: 'auto', label: '自動' },
  { id: 'off', label: '關閉' },
  { id: 'moderate', label: '中度' },
  { id: 'strong', label: '強烈' },
];

export const WeatherControlPanel: React.FC<WeatherControlPanelProps> = ({
  weather,
  activeWindKnots,
  activeWindDeg,
  metarCode,
  activeWindGustKnots,
  windShearIntensity = 0,
  visibilityMeters,
  icingLevel = 0,
  inIcingConditions = false,
  antiIceEnabled = false,
  onToggleAntiIce,
  onChange,
  onReset,
  onClose,
}) => {
  const shaderPreview = computeWeatherShaderParams(weather, 1.2, 500);
  const effectiveWindDir = weather.mode === 'manual' ? weather.windDirectionDeg : activeWindDeg;
  const effectiveWindKts = weather.mode === 'manual' ? weather.windSpeedKnots : activeWindKnots;
  const displayGustKts = activeWindGustKnots ?? effectiveWindKts;
  const effectiveVisM = visibilityMeters ?? computeIfrVisibilityMeters(shaderPreview, 0, 500);
  const visLabel =
    effectiveVisM >= 10000
      ? `${Math.round(effectiveVisM / 1000)} km`
      : effectiveVisM >= 1000
      ? `${(effectiveVisM / 1000).toFixed(1)} km`
      : `${Math.round(effectiveVisM)} m`;
  const icingPct = Math.round(Math.max(0, Math.min(1, icingLevel)) * 100);
  const shearLabel =
    windShearIntensity >= 0.6
      ? '強風切 / 亂流'
      : windShearIntensity >= 0.25
      ? '中度陣風 / 急流'
      : '穩定氣流';

  const handlePresetClick = (preset: WeatherPreset) => {
    onChange(applyWeatherPreset(preset));
  };

  const handleCloudChange = (val: number) => {
    onChange({
      ...weather,
      cloudDensity: Math.max(0, Math.min(1, val)),
    });
  };

  const handleWindModeChange = (mode: 'auto' | 'manual') => {
    onChange({
      ...weather,
      mode,
    });
  };

  const handleWindSpeedChange = (kts: number) => {
    onChange({
      ...weather,
      mode: 'manual',
      windSpeedKnots: Math.max(0, Math.min(120, Math.round(kts))),
    });
  };

  const handleWindDirChange = (deg: number) => {
    onChange({
      ...weather,
      mode: 'manual',
      windDirectionDeg: ((Math.round(deg) % 360) + 360) % 360,
    });
  };

  const handlePrecipType = (type: PrecipitationType) => {
    const defaultInt =
      type === 'none'
        ? 0
        : weather.precipitationIntensity > 0.1
        ? weather.precipitationIntensity
        : type === 'storm'
        ? 0.92
        : 0.72;
    const minCloud = type === 'none' ? weather.cloudDensity : Math.max(weather.cloudDensity, 0.72);
    onChange({
      ...weather,
      precipitationType: type,
      precipitationIntensity: defaultInt,
      cloudDensity: minCloud,
    });
  };

  const handlePrecipIntensity = (val: number) => {
    const clamped = Math.max(0, Math.min(1, val));
    onChange({
      ...weather,
      precipitationType: clamped <= 0.02 ? 'none' : weather.precipitationType === 'none' ? 'rain' : weather.precipitationType,
      precipitationIntensity: clamped,
    });
  };

  const renderPresetIcon = (id: WeatherPreset) => {
    if (id === 'rain') return <CloudRain className="w-3.5 h-3.5 text-sky-300" />;
    if (id === 'storm') return <CloudLightning className="w-3.5 h-3.5 text-amber-300" />;
    if (id === 'snow') return <CloudSnow className="w-3.5 h-3.5 text-cyan-200" />;
    if (id === 'mist') return <CloudFog className="w-3.5 h-3.5 text-slate-300" />;
    if (id === 'cloud_deck') return <Cloud className="w-3.5 h-3.5 text-indigo-200" />;
    return <CloudSun className="w-3.5 h-3.5 text-emerald-300" />;
  };

  return (
    <FloatingWindowShell
      storageKey="fs_float_weather_v1"
      testId="weather-panel"
      ariaLabel="即時氣象與環境控制視窗"
      zIndexClass="z-40"
      defaultRect={resolveDefaultWeatherRect}
      compactSize={{ width: 312, height: 268 }}
      standardSize={{ width: 400, height: 615 }}
      minWidth={276}
      minHeight={220}
      maxWidth={560}
      maxHeight={680}
      className="bg-zinc-950/95 border border-sky-400/55 rounded-xl shadow-2xl text-zinc-100 font-mono"
      headerClassName="px-3 pb-2 border-b border-sky-500/25 bg-zinc-900/80"
      bodyClassName="overflow-y-auto p-3 pb-5"
      headerContent={
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <CloudRain className="w-4 h-4 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-sky-200 tracking-wide truncate">即時氣象與環境控制</h2>
              <p className="text-[10px] text-zinc-400 truncate">同步驅動天穹、14km 雲層、地表著色與風場</p>
            </div>
          </div>
          <button
            data-testid="weather-close-btn"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-300 hover:bg-zinc-800 hover:text-white shrink-0"
            title="關閉氣象面板"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      }
    >

      {/* Live METAR Strip */}
      <div className="mb-2.5 px-2.5 py-1.5 rounded-lg bg-black/80 border border-emerald-500/35 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
        <div className="flex items-center gap-1.5">
          <span className="px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-500/40 font-bold text-[10px]">
            METAR
          </span>
          <span className="text-emerald-200 font-bold">{metarCode}</span>
        </div>
        <div className="text-sky-300 font-semibold">
          風場 {String(Math.round(effectiveWindDir)).padStart(3, '0')}° {formatCompassCardinal(effectiveWindDir)}{' '}
          {Math.round(effectiveWindKts)}
          {displayGustKts >= Math.round(effectiveWindKts) + 4 ? `G${Math.round(displayGustKts)}` : ''} KT
        </div>
        <div className="text-amber-300 text-[10px]">
          能見度 {visLabel} · 跑道摩擦 {Math.round(shaderPreview.runwayFrictionMult * 100)}%
        </div>
      </div>

      {/* Weather Presets Grid */}
      <div className="mb-2.5">
        <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-1">快速天象預設</div>
        <div className="grid grid-cols-4 gap-1.5">
          {WEATHER_PRESETS.map((preset) => {
            const active =
              weather.preset === preset.id &&
              Math.abs(weather.cloudDensity - preset.cloudDensity) < 0.05 &&
              weather.precipitationType === preset.precipitationType;
            return (
              <button
                key={preset.id}
                data-testid={`wx-preset-${preset.id}`}
                onClick={() => handlePresetClick(preset.id)}
                className={`flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg border text-xs font-bold transition-colors ${
                  active
                    ? 'bg-sky-500 text-zinc-950 border-sky-300'
                    : 'bg-zinc-900/90 text-zinc-200 border-zinc-700 hover:border-sky-400/60 hover:bg-zinc-800'
                }`}
              >
                {renderPresetIcon(preset.id)}
                <span>{preset.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Cloud Density Slider */}
      <div className="mb-2.5 p-2 rounded-lg bg-zinc-900/75 border border-zinc-800">
        <div className="flex items-center justify-between text-xs mb-1.5">
          <span className="font-bold text-sky-200">雲層覆蓋密度 (Cloud Density)</span>
          <span className="text-sky-300 font-bold tabular-nums">{Math.round(weather.cloudDensity * 100)}%</span>
        </div>
        <input
          data-testid="wx-cloud-slider"
          type="range"
          min={0}
          max={100}
          step={1}
          value={Math.round(weather.cloudDensity * 100)}
          onChange={(e) => handleCloudChange(Number(e.target.value) / 100)}
          className="w-full accent-sky-400 cursor-pointer"
        />
        <div className="flex justify-between text-[9px] text-zinc-500 mt-0.5">
          <span>晴朗 0%</span>
          <span>疏雲 35%</span>
          <span>密雲 100%</span>
        </div>
      </div>

      {/* Wind Vector Control */}
      <div className="mb-2.5 p-2 rounded-lg bg-zinc-900/75 border border-zinc-800">
        <div className="flex items-center justify-between mb-1.5">
          <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-200">
            <Wind className="w-3.5 h-3.5 text-emerald-400" />
            <span>大氣風場設定</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => handleWindModeChange('auto')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                weather.mode === 'auto'
                  ? 'bg-emerald-500 text-black border-emerald-300'
                  : 'bg-zinc-950 text-zinc-400 border-zinc-700'
              }`}
            >
              自動高空風
            </button>
            <button
              onClick={() => handleWindModeChange('manual')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold border ${
                weather.mode === 'manual'
                  ? 'bg-amber-400 text-black border-amber-200'
                  : 'bg-zinc-950 text-zinc-400 border-zinc-700'
              }`}
            >
              手動覆寫
            </button>
          </div>
        </div>

        <div className="space-y-1.5">
          <div>
            <div className="flex justify-between text-[11px] mb-0.5">
              <span className="text-zinc-300">風速 (Wind Speed)</span>
              <span className="text-emerald-300 font-bold tabular-nums">{weather.windSpeedKnots} KT</span>
            </div>
            <input
              data-testid="wx-wind-speed-slider"
              type="range"
              min={0}
              max={120}
              step={1}
              value={weather.windSpeedKnots}
              onChange={(e) => handleWindSpeedChange(Number(e.target.value))}
              className="w-full accent-emerald-400 cursor-pointer"
            />
          </div>

          <div>
            <div className="flex justify-between text-[11px] mb-0.5">
              <span className="text-zinc-300">風向來向 (FROM Azimuth)</span>
              <span className="text-emerald-300 font-bold tabular-nums">
                {String(weather.windDirectionDeg).padStart(3, '0')}° ({formatCompassCardinal(weather.windDirectionDeg)})
              </span>
            </div>
            <input
              data-testid="wx-wind-dir-slider"
              type="range"
              min={0}
              max={359}
              step={1}
              value={weather.windDirectionDeg}
              onChange={(e) => handleWindDirChange(Number(e.target.value))}
              className="w-full accent-emerald-400 cursor-pointer"
            />
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-zinc-800/80">
            <div>
              <div className="text-[10px] text-zinc-400 mb-1">亂流強度 (Turbulence)</div>
              <div className="grid grid-cols-4 gap-1">
                {TURB_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    data-testid={`wx-turb-${opt.id}`}
                    onClick={() => onChange({ ...weather, turbulenceLevel: opt.id })}
                    className={`py-0.5 rounded text-[9px] font-bold border transition-colors ${
                      (weather.turbulenceLevel ?? 'auto') === opt.id
                        ? 'bg-emerald-400 text-zinc-950 border-emerald-200'
                        : 'bg-zinc-950 text-zinc-400 border-zinc-700 hover:border-emerald-400/50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-zinc-400 mb-1">風切變 (Wind Shear)</div>
              <div className="grid grid-cols-4 gap-1">
                {SHEAR_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    data-testid={`wx-shear-${opt.id}`}
                    onClick={() => onChange({ ...weather, windShearLevel: opt.id })}
                    className={`py-0.5 rounded text-[9px] font-bold border transition-colors ${
                      (weather.windShearLevel ?? 'auto') === opt.id
                        ? 'bg-amber-400 text-zinc-950 border-amber-200'
                        : 'bg-zinc-950 text-zinc-400 border-zinc-700 hover:border-amber-400/50'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Precipitation Mode & Intensity */}
      <div className="mb-2.5 p-2 rounded-lg bg-zinc-900/75 border border-zinc-800">
        <div className="flex items-center justify-between text-xs mb-1.5">
          <span className="font-bold text-cyan-200">降水與雷暴效應 (Precipitation)</span>
          <span className="text-cyan-300 font-bold tabular-nums">
            {weather.precipitationType === 'none'
              ? 'OFF'
              : `${Math.round(weather.precipitationIntensity * 100)}%`}
          </span>
        </div>

        <div className="grid grid-cols-4 gap-1.5 mb-2.5">
          {PRECIP_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              data-testid={`wx-precip-${opt.id}`}
              onClick={() => handlePrecipType(opt.id)}
              className={`py-1.5 px-1 rounded-lg text-[10px] font-bold border transition-colors ${
                weather.precipitationType === opt.id
                  ? 'bg-cyan-400 text-zinc-950 border-cyan-200'
                  : 'bg-zinc-950 text-zinc-300 border-zinc-700 hover:border-cyan-400/50'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <input
          data-testid="wx-precip-slider"
          type="range"
          min={0}
          max={100}
          step={1}
          value={Math.round(weather.precipitationIntensity * 100)}
          onChange={(e) => handlePrecipIntensity(Number(e.target.value) / 100)}
          className="w-full accent-cyan-400 cursor-pointer"
        />
        <div className="flex justify-between text-[9px] text-zinc-400 mt-1 tabular-nums">
          <span>地表濕潤: {Math.round(shaderPreview.wetness * 100)}%</span>
          <span>積雪覆蓋: {Math.round(shaderPreview.snowCover * 100)}%</span>
          <span>能見度: {visLabel}</span>
        </div>
      </div>

      {/* Wind Shear, Icing Risk & Anti-Ice Bleed-Air Control */}
      <div className="mb-2.5 p-2 rounded-lg bg-zinc-900/75 border border-zinc-800 flex items-center justify-between gap-2 text-[10px] tabular-nums">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1.5">
            <span className="text-zinc-400">風切/急流:</span>
            <span
              data-testid="wx-shear-status"
              className={`font-bold ${
                windShearIntensity >= 0.55
                  ? 'text-amber-300'
                  : windShearIntensity >= 0.25
                  ? 'text-sky-300'
                  : 'text-emerald-300'
              }`}
            >
              {shearLabel}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-zinc-400">機體結冰:</span>
            <span
              data-testid="wx-icing-status"
              className={`font-bold ${
                icingPct >= 25
                  ? 'text-red-300'
                  : inIcingConditions || icingPct > 0
                  ? 'text-amber-300'
                  : 'text-cyan-300'
              }`}
            >
              {icingPct}% {inIcingConditions ? '(過冷雲區)' : '(正常)'}
            </span>
          </div>
        </div>
        {onToggleAntiIce && (
          <button
            data-testid="wx-anti-ice-btn"
            onClick={onToggleAntiIce}
            className={`px-2.5 py-1.5 rounded-lg border text-[10px] font-bold shrink-0 transition-colors ${
              antiIceEnabled
                ? 'bg-cyan-400 text-zinc-950 border-cyan-200'
                : 'bg-zinc-950 text-cyan-300 border-cyan-500/45 hover:bg-cyan-950'
            }`}
          >
            {antiIceEnabled ? '防冰開啟 (I)' : '開啟防冰 (I)'}
          </button>
        )}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between gap-2 pt-1 border-t border-zinc-800">
        <button
          data-testid="wx-reset-btn"
          onClick={onReset}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-300 hover:bg-zinc-800 text-xs font-bold"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>重設預設</span>
        </button>
        <button
          onClick={onClose}
          className="px-4 py-1.5 rounded-lg bg-sky-500 text-zinc-950 hover:bg-sky-400 text-xs font-bold"
        >
          套用並關閉
        </button>
      </div>
    </FloatingWindowShell>
  );
};
