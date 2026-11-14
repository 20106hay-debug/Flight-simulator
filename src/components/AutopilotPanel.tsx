import React from 'react';
import { AutopilotState, FlightSurfaceControls } from '../types/geofs';
import {
  Compass,
  ArrowUpCircle,
  Gauge,
  Sliders,
  Sun,
  Moon,
  Sunset,
  X,
} from 'lucide-react';

interface AutopilotPanelProps {
  autopilot: AutopilotState;
  onUpdateAutopilot: (updater: (prev: AutopilotState) => AutopilotState) => void;
  surfaces: FlightSurfaceControls;
  onToggleGear: () => void;
  onStepFlaps: () => void;
  onToggleWheelBrakes: () => void;
  timeOfDay: 'noon' | 'sunset' | 'night';
  onChangeTimeOfDay: (time: 'noon' | 'sunset' | 'night') => void;
  onClose: () => void;
}

export const AutopilotPanel: React.FC<AutopilotPanelProps> = ({
  autopilot,
  onUpdateAutopilot,
  surfaces,
  onToggleGear,
  onStepFlaps,
  onToggleWheelBrakes,
  timeOfDay,
  onChangeTimeOfDay,
  onClose,
}) => {
  const flapsLabels = ['0° (平飛)', '15° (起飛)', '30° (進場)', '45° (著陸)'];

  return (
    <div className="absolute top-16 right-4 z-40 bg-zinc-950/95 border-2 border-emerald-500/60 rounded-xl p-3.5 shadow-[0_0_25px_rgba(16,185,129,0.2)] font-mono text-xs text-zinc-100 select-none w-72 backdrop-blur-md">
      {/* Panel Header */}
      <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-zinc-800">
        <div className="flex items-center gap-1.5 text-emerald-400 font-bold">
          <Sliders className="w-4 h-4" />
          <span>AUTOPILOT & SURFACES</span>
        </div>
        <button
          onClick={onClose}
          className="text-zinc-400 hover:text-white transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Autopilot Master Toggle */}
      <div className="flex items-center justify-between mb-3 p-1.5 bg-black/40 rounded border border-zinc-800">
        <span className="font-bold text-zinc-300">自動駕駛總開關 (AP MASTER)</span>
        <button
          onClick={() =>
            onUpdateAutopilot((prev) => ({ ...prev, enabled: !prev.enabled }))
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

      {/* Autopilot Modes */}
      <div className="flex flex-col gap-2 mb-3.5">
        {/* Heading Hold */}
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
              value={autopilot.targetHeadingDeg}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10) || 0;
                onUpdateAutopilot((prev) => ({ ...prev, targetHeadingDeg: val }));
              }}
              className="w-16 px-1.5 py-0.5 bg-black/60 border border-zinc-700 rounded text-center text-xs"
            />
            <span>°</span>
          </div>
        </div>

        {/* Altitude Hold */}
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
              min="500"
              max="30000"
              value={autopilot.targetAltitudeMeters}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10) || 3000;
                onUpdateAutopilot((prev) => ({ ...prev, targetAltitudeMeters: val }));
              }}
              className="w-20 px-1.5 py-0.5 bg-black/60 border border-zinc-700 rounded text-center text-xs"
            />
            <span>m</span>
          </div>
        </div>

        {/* Speed Hold */}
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
              min="150"
              max="1200"
              value={autopilot.targetSpeedKnots}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10) || 350;
                onUpdateAutopilot((prev) => ({ ...prev, targetSpeedKnots: val }));
              }}
              className="w-16 px-1.5 py-0.5 bg-black/60 border border-zinc-700 rounded text-center text-xs"
            />
            <span>kts</span>
          </div>
        </div>
      </div>

      {/* Flight Surfaces Controls (Flaps & Gear) */}
      <div className="pt-2.5 border-t border-zinc-800 flex flex-col gap-2">
        <span className="font-bold text-zinc-400 text-[10px] uppercase">
          機體起降控制面 (FLIGHT SURFACES)
        </span>

        {/* Landing Gear Toggle */}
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

        {/* Flaps Step */}
        <div className="flex items-center justify-between">
          <span>襟翼 (FLAPS)</span>
          <button
            onClick={onStepFlaps}
            className="px-2.5 py-1 bg-zinc-900 border border-emerald-500/40 text-emerald-300 rounded font-bold text-[11px] hover:bg-zinc-800"
          >
            {flapsLabels[surfaces.flapsLevel]}
          </button>
        </div>

        {/* Wheel Brakes */}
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
    </div>
  );
};
