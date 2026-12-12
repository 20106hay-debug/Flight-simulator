import React, { useState } from 'react';
import { AircraftConfig } from '../types/flight';
import { AIRCRAFT_REGISTRY } from '../models/fighterJets';
import { getAircraftProfile } from '../data/aircraftConfigs';
import {
  Play,
  Wrench,
  HelpCircle,
  Download,
  Volume2,
  VolumeX,
  Target,
  Compass,
  Zap,
  Globe,
  Sliders,
  ChevronRight,
  Lock,
} from 'lucide-react';

import {
  EffectiveMapSourceConfig,
  MapSourcePreferences,
} from '../data/openSourceMapCatalog';
import { OpenMapSourceControl } from './OpenMapSourceControl';

export type GameMode = 'free_flight' | 'dogfight' | 'rings_challenge';
export type FlightDifficulty = 'arcade' | 'realistic';

interface GameLauncherModalProps {
  currentAircraftId: string;
  unlockedAircraftIds: string[];
  onSelectAircraft: (id: string) => void;
  onLaunchFlight: (mode: GameMode, difficulty: FlightDifficulty) => void;
  onOpenHangar: () => void;
  onExportStandalone: () => void;
  isMuted: boolean;
  onToggleMute: () => void;
  credits: number;
  score: number;
  effectiveMapConfig?: EffectiveMapSourceConfig;
  mapPrefs?: MapSourcePreferences;
  mapFallbackNotice?: string | null;
  onChangeMapPrefs?: (next: MapSourcePreferences) => void;
  onResetMapPrefsToAuto?: () => void;
}

export const GameLauncherModal: React.FC<GameLauncherModalProps> = ({
  currentAircraftId,
  unlockedAircraftIds,
  onSelectAircraft,
  onLaunchFlight,
  onOpenHangar,
  onExportStandalone,
  isMuted,
  onToggleMute,
  credits,
  score,
  effectiveMapConfig,
  mapPrefs,
  mapFallbackNotice,
  onChangeMapPrefs,
  onResetMapPrefsToAuto,
}) => {
  const [activeTab, setActiveTab] = useState<'launch' | 'missions' | 'controls' | 'settings'>('launch');
  const [selectedMode, setSelectedMode] = useState<GameMode>('free_flight');
  const [difficulty, setDifficulty] = useState<FlightDifficulty>('realistic');

  const currentJet: AircraftConfig =
    AIRCRAFT_REGISTRY.find((a) => a.id === currentAircraftId) || AIRCRAFT_REGISTRY[0];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 [@media(max-height:520px)]:p-1.5 md:p-6 bg-black/90 backdrop-blur-md select-none touch-none font-mono text-zinc-100">
      <div className="relative w-full max-w-4xl max-h-[94dvh] [@media(max-height:520px)]:max-h-[97dvh] bg-zinc-950 border-2 border-emerald-500/70 rounded-2xl overflow-hidden shadow-[0_0_50px_rgba(16,185,129,0.25)] flex flex-col">
        {/* Top Header / Branding */}
        <div className="px-6 py-4 [@media(max-height:520px)]:px-3 [@media(max-height:520px)]:py-2 border-b border-emerald-500/30 bg-zinc-900/90 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 [@media(max-height:520px)]:w-7 [@media(max-height:520px)]:h-7 rounded-lg bg-emerald-500/20 border border-emerald-400 flex items-center justify-center text-emerald-400 shadow-[0_0_15px_rgba(16,185,129,0.3)]">
              <Globe className="w-5 h-5 [@media(max-height:520px)]:w-4 [@media(max-height:520px)]:h-4" />
            </div>
            <div>
              <h1 className="text-base md:text-lg [@media(max-height:520px)]:text-sm font-black tracking-wider text-emerald-400">
                EARTH FIGHTER // 3D 戰機飛行模擬器開啟器
              </h1>
              <p className="text-[11px] [@media(max-height:520px)]:hidden text-zinc-400">
                SYSTEM STATUS: READY • 3D SPHERICAL ATMOSPHERE GLOW ENGINE
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden sm:flex items-center gap-2 px-3 py-1 bg-black/60 border border-emerald-500/40 rounded-lg text-xs">
              <span className="text-zinc-400">戰備資金:</span>
              <span className="text-amber-400 font-bold">${credits.toLocaleString()}</span>
            </div>
            <button
              onClick={onToggleMute}
              className="p-2 [@media(max-height:520px)]:p-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded-lg transition-colors"
            >
              {isMuted ? <VolumeX className="w-4 h-4 text-red-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex overflow-x-auto border-b border-zinc-800 bg-zinc-900/40 px-6 [@media(max-height:520px)]:px-3 gap-2 text-xs font-bold shrink-0">
          <button
            onClick={() => setActiveTab('launch')}
            className={`py-3 [@media(max-height:520px)]:py-1.5 px-4 [@media(max-height:520px)]:px-2.5 border-b-2 flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              activeTab === 'launch'
                ? 'border-emerald-400 text-emerald-400 bg-emerald-950/20'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Play className="w-3.5 h-3.5" />
            <span>即刻起飛 (LAUNCH)</span>
          </button>

          <button
            onClick={() => setActiveTab('missions')}
            className={`py-3 [@media(max-height:520px)]:py-1.5 px-4 [@media(max-height:520px)]:px-2.5 border-b-2 flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              activeTab === 'missions'
                ? 'border-emerald-400 text-emerald-400 bg-emerald-950/20'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Target className="w-3.5 h-3.5" />
            <span>任務模式 (MODES)</span>
          </button>

          <button
            onClick={() => setActiveTab('controls')}
            className={`py-3 [@media(max-height:520px)]:py-1.5 px-4 [@media(max-height:520px)]:px-2.5 border-b-2 flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              activeTab === 'controls'
                ? 'border-emerald-400 text-emerald-400 bg-emerald-950/20'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <HelpCircle className="w-3.5 h-3.5" />
            <span>操作指南 (CONTROLS)</span>
          </button>

          <button
            onClick={() => setActiveTab('settings')}
            className={`py-3 [@media(max-height:520px)]:py-1.5 px-4 [@media(max-height:520px)]:px-2.5 border-b-2 flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              activeTab === 'settings'
                ? 'border-emerald-400 text-emerald-400 bg-emerald-950/20'
                : 'border-transparent text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>飛行參數設定</span>
          </button>
        </div>

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-5 [@media(max-height:520px)]:p-3 md:p-6">
          {activeTab === 'launch' && (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-6">
              {/* Left Column: Aircraft Readiness Card */}
              <div className="md:col-span-7 flex flex-col gap-4">
                <div className="p-5 bg-zinc-900/60 border border-emerald-500/30 rounded-xl relative overflow-hidden">
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-widest">
                        當前就緒戰機 (READY FOR SORTIE)
                      </span>
                      <h2 className="text-xl font-black text-white mt-0.5">
                        {currentJet.name}
                      </h2>
                      <p className="text-xs text-emerald-300 font-semibold mt-0.5">
                        {currentJet.role} • 代號: {currentJet.codename}
                      </p>
                    </div>

                    <button
                      onClick={onOpenHangar}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-sky-950 border border-sky-400 text-sky-300 rounded-lg text-xs font-bold hover:bg-sky-900 transition-all active:scale-95 shadow-[0_0_10px_rgba(56,189,248,0.2)]"
                    >
                      <Wrench className="w-3.5 h-3.5 text-sky-400" />
                      <span>更換 / 升級戰機</span>
                    </button>
                  </div>

                  <p className="text-xs text-zinc-300 mt-3 leading-relaxed">
                    {currentJet.description}
                  </p>

                  {/* Core Specs Grid */}
                  <div className="grid grid-cols-3 gap-2.5 mt-4 pt-3 border-t border-zinc-800 text-xs">
                    <div className="p-2 bg-black/40 border border-zinc-800 rounded">
                      <span className="text-[10px] text-zinc-400">極限空速</span>
                      <div className="text-sm font-bold text-sky-300">
                        {currentJet.baseStats.maxSpeed} km/h
                      </div>
                    </div>
                    <div className="p-2 bg-black/40 border border-zinc-800 rounded">
                      <span className="text-[10px] text-zinc-400">轉彎機動性</span>
                      <div className="text-sm font-bold text-amber-300">
                        {currentJet.baseStats.turnRate}°/s
                      </div>
                    </div>
                    <div className="p-2 bg-black/40 border border-zinc-800 rounded">
                      <span className="text-[10px] text-zinc-400">
                        {getAircraftProfile(currentJet.id).isCivilian ? '航電與反推' : '飛彈掛載'}
                      </span>
                      <div className="text-sm font-bold text-red-300">
                        {getAircraftProfile(currentJet.id).isCivilian
                          ? 'EFIS / REV'
                          : `${currentJet.baseStats.missileCount} 枚`}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Quick Jet Switcher Carousel (enforces Hangar unlock economy) */}
                <div>
                  <span className="text-xs font-bold text-zinc-400 uppercase tracking-wider mb-2 block">
                    快速換機 (QUICK FLEET SELECT)
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {AIRCRAFT_REGISTRY.map((jet) => {
                      const unlocked = unlockedAircraftIds.includes(jet.id);
                      const equipped = jet.id === currentAircraftId;
                      return (
                        <button
                          key={jet.id}
                          onClick={() => (unlocked ? onSelectAircraft(jet.id) : onOpenHangar())}
                          className={`p-2.5 [@media(max-height:520px)]:p-2 rounded-lg border text-left text-xs transition-all ${
                            equipped
                              ? 'border-emerald-400 bg-emerald-950/40 text-emerald-200 shadow-[0_0_10px_rgba(16,185,129,0.2)]'
                              : unlocked
                              ? 'border-zinc-800 bg-zinc-900/60 text-zinc-300 hover:border-zinc-600'
                              : 'border-amber-500/30 bg-zinc-900/40 text-zinc-400 hover:border-amber-400/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold truncate text-[11px] text-white">
                              {jet.name}
                            </span>
                            {!unlocked && <Lock className="w-3 h-3 text-amber-400 shrink-0" />}
                          </div>
                          <div className="text-[10px] text-zinc-400 truncate mt-0.5 flex items-center justify-between">
                            <span>{jet.baseStats.maxSpeed} km/h</span>
                            {!unlocked && (
                              <span className="text-amber-400 font-bold">${jet.price.toLocaleString()}</span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Right Column: Mission Selection & Launch Button */}
              <div className="md:col-span-5 flex flex-col justify-between gap-4">
                <div className="flex flex-col gap-2.5">
                  <span className="text-xs font-bold text-emerald-400 uppercase tracking-widest">
                    出擊模式選擇 (SORTIE OBJECTIVE)
                  </span>

                  {/* Mode 1: Free flight */}
                  <div
                    onClick={() => setSelectedMode('free_flight')}
                    className={`p-3 rounded-xl border cursor-pointer transition-all ${
                      selectedMode === 'free_flight'
                        ? 'border-emerald-400 bg-emerald-950/40 shadow-[0_0_12px_rgba(16,185,129,0.2)]'
                        : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Globe className="w-4 h-4 text-emerald-400" />
                      <span className="text-xs font-bold text-emerald-200">
                        自由環球巡航 (Free Flight)
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1">
                      無限制環繞 3D 地球飛行，俯瞰大氣層藍光、各大洋與大陸板塊。
                    </p>
                  </div>

                  {/* Mode 2: Dogfight */}
                  <div
                    onClick={() => setSelectedMode('dogfight')}
                    className={`p-3 rounded-xl border cursor-pointer transition-all ${
                      selectedMode === 'dogfight'
                        ? 'border-red-400 bg-red-950/40 shadow-[0_0_12px_rgba(239,68,68,0.2)]'
                        : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Target className="w-4 h-4 text-red-400" />
                      <span className="text-xs font-bold text-red-200">
                        空戰攔截作戰 (Ace Dogfight)
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1">
                      雷達鎖定地表空域無人靶機，使用 20mm/30mm 機砲與熱追蹤飛彈擊墜目標賺取巨額獎勵金！
                    </p>
                  </div>

                  {/* Mode 3: Rings */}
                  <div
                    onClick={() => setSelectedMode('rings_challenge')}
                    className={`p-3 rounded-xl border cursor-pointer transition-all ${
                      selectedMode === 'rings_challenge'
                        ? 'border-cyan-400 bg-cyan-950/40 shadow-[0_0_12px_rgba(34,211,238,0.2)]'
                        : 'border-zinc-800 bg-zinc-900/40 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Zap className="w-4 h-4 text-cyan-400" />
                      <span className="text-xs font-bold text-cyan-200">
                        超音速極限穿環 (Ring Rush)
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-400 mt-1">
                      考驗高速精準轉向，連續穿過環繞地球的超音速特技環圈。
                    </p>
                  </div>
                </div>

                {/* Big Launch Action Button */}
                <button
                  onClick={() => onLaunchFlight(selectedMode, difficulty)}
                  className="w-full py-4 [@media(max-height:520px)]:py-2.5 bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 text-black font-black text-base [@media(max-height:520px)]:text-sm rounded-xl transition-all shadow-[0_0_25px_rgba(16,185,129,0.4)] active:scale-98 flex items-center justify-center gap-2"
                >
                  <Play className="w-5 h-5 fill-current" />
                  <span>進入座艙 • 立即起飛 (START FLIGHT)</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'missions' && (
            <div className="flex flex-col gap-4">
              <span className="text-xs font-bold text-emerald-400 uppercase tracking-widest">
                戰術空域任務指南 (TACTICAL MISSIONS BRIEFING)
              </span>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 bg-zinc-900/60 border border-emerald-500/30 rounded-xl">
                  <div className="w-8 h-8 rounded bg-emerald-950 border border-emerald-400 flex items-center justify-center text-emerald-400 mb-2">
                    <Globe className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-bold text-white">任務 1: 大氣層高空巡航</h3>
                  <p className="text-xs text-zinc-400 mt-1.5 leading-relaxed">
                    將油門推至 85% 以上啟動後燃器，爬升至 40,000 呎平流層，觀賞真實地球曲率與瑞立散射發光大氣層。
                  </p>
                  <span className="inline-block mt-3 px-2 py-0.5 bg-emerald-950 text-emerald-300 text-[10px] rounded border border-emerald-500/40">
                    目標: 巡航賺取飛行獎勵金
                  </span>
                </div>

                <div className="p-4 bg-zinc-900/60 border border-red-500/30 rounded-xl">
                  <div className="w-8 h-8 rounded bg-red-950 border border-red-400 flex items-center justify-center text-red-400 mb-2">
                    <Target className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-bold text-white">任務 2: 空中無人機攔截</h3>
                  <p className="text-xs text-zinc-400 mt-1.5 leading-relaxed">
                    在微縮雷達（MiniMap）上尋找紅色標記點，當 HUD 紅色菱形框鎖定時，發射 AIM-9/AIM-120 空對空飛彈摧毀目標！
                  </p>
                  <span className="inline-block mt-3 px-2 py-0.5 bg-red-950 text-red-300 text-[10px] rounded border border-red-500/40">
                    獎勵: 擊墜每架獲 $600 幣
                  </span>
                </div>

                <div className="p-4 bg-zinc-900/60 border border-cyan-500/30 rounded-xl">
                  <div className="w-8 h-8 rounded bg-cyan-950 border border-cyan-400 flex items-center justify-center text-cyan-400 mb-2">
                    <Zap className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-bold text-white">任務 3: 超音速穿環特技</h3>
                  <p className="text-xs text-zinc-400 mt-1.5 leading-relaxed">
                    循著微縮雷達上的青色環圈航道，保持高速穿過環圈，解鎖特技連擊計分與獎勵。
                  </p>
                  <span className="inline-block mt-3 px-2 py-0.5 bg-cyan-950 text-cyan-300 text-[10px] rounded border border-cyan-500/40">
                    獎勵: 每次穿越獲 $150 幣
                  </span>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'controls' && (
            <div className="flex flex-col gap-4 text-xs">
              <span className="text-xs font-bold text-emerald-400 uppercase tracking-widest">
                手機觸控與鍵盤操縱指南 (FLIGHT CONTROLS MANUAL)
              </span>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 bg-zinc-900/60 border border-zinc-800 rounded-xl flex flex-col gap-2.5">
                  <span className="font-bold text-emerald-300 text-sm">
                    📱 手機觸控操作 (Touch UI，支援橫屏)
                  </span>
                  <div className="flex items-start gap-2">
                    <div className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-[10px]">
                      1
                    </div>
                    <div>
                      <span className="font-bold text-white">左下角虛擬搖桿：</span>
                      <p className="text-zinc-400">控制機身俯仰（Pitch，向後拉抬頭、向前推進低頭）與滾轉（Roll，左右側傾）。</p>
                    </div>
                  </div>

                  <div className="flex items-start gap-2">
                    <div className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-[10px]">
                      2
                    </div>
                    <div>
                      <span className="font-bold text-white">右下角無段式油門推桿：</span>
                      <p className="text-zinc-400">上下推拉無段調節 0%~100% 引擎推力。推至 85% 以上啟動後燃器（Afterburner）。</p>
                    </div>
                  </div>

                  <div className="flex items-start gap-2">
                    <div className="w-5 h-5 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center font-bold text-[10px]">
                      3
                    </div>
                    <div>
                      <span className="font-bold text-white">武器與減速按鈕：</span>
                      <p className="text-zinc-400">長按「GUN 射擊」進行機砲連射，點擊「飛彈發射」發射熱追蹤空對空飛彈，點擊「減速板 (BRAKE)」可在高速下急遽減速降溫。</p>
                    </div>
                  </div>
                </div>

                <div className="p-4 bg-zinc-900/60 border border-zinc-800 rounded-xl flex flex-col gap-2.5">
                  <span className="font-bold text-sky-300 text-sm">
                    ⌨️ 桌面鍵盤快速鍵 (Keyboard Controls)
                  </span>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-zinc-300">
                    <div className="p-2 bg-black/40 rounded border border-zinc-800">
                      <span className="text-emerald-400 font-bold">W / S 或 ↑ / ↓</span>
                      <p className="text-[11px] text-zinc-400">俯仰 (Pitch)</p>
                    </div>
                    <div className="p-2 bg-black/40 rounded border border-zinc-800">
                      <span className="text-emerald-400 font-bold">A / D 或 ← / →</span>
                      <p className="text-[11px] text-zinc-400">滾轉 (Roll)</p>
                    </div>
                    <div className="p-2 bg-black/40 rounded border border-zinc-800">
                      <span className="text-emerald-400 font-bold">Q / E</span>
                      <p className="text-[11px] text-zinc-400">左右方向舵 (Yaw)</p>
                    </div>
                    <div className="p-2 bg-black/40 rounded border border-zinc-800">
                      <span className="text-emerald-400 font-bold">空白鍵 (Space)</span>
                      <p className="text-[11px] text-zinc-400">機砲連發 (Fire Gun)</p>
                    </div>
                    <div className="p-2 bg-black/40 rounded border border-zinc-800">
                      <span className="text-emerald-400 font-bold">Enter / J 鍵</span>
                      <p className="text-[11px] text-zinc-400">發射飛彈 (Missile)</p>
                    </div>
                    <div className="p-2 bg-black/40 rounded border border-zinc-800">
                      <span className="text-emerald-400 font-bold">X / Tab</span>
                      <p className="text-[11px] text-zinc-400">熱焰彈 / 切換目標</p>
                    </div>
                    <div className="p-2 bg-black/40 rounded border border-zinc-800">
                      <span className="text-emerald-400 font-bold">G / F / B / V</span>
                      <p className="text-[11px] text-zinc-400">起落架/襟翼/輪煞/減速板</p>
                    </div>
                    <div className="p-2 bg-black/40 rounded border border-zinc-800">
                      <span className="text-emerald-400 font-bold">C / R / M / P</span>
                      <p className="text-[11px] text-zinc-400">視角/重設/地圖/自駕</p>
                    </div>
                    <div className="p-2 bg-black/40 rounded border border-zinc-800">
                      <span className="text-emerald-400 font-bold">1-4 或 +/-</span>
                      <p className="text-[11px] text-zinc-400">油門 0/45/75/100% / 微調</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'settings' && (
            <div className="flex flex-col gap-4 text-xs">
              <span className="text-xs font-bold text-emerald-400 uppercase tracking-widest">
                飛行物理難度與單檔導出 (SIMULATOR SETTINGS)
              </span>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 bg-zinc-900/60 border border-zinc-800 rounded-xl flex flex-col gap-3">
                  <span className="font-bold text-white text-sm">飛行物理擬真度</span>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setDifficulty('realistic')}
                      className={`flex-1 p-3 rounded-lg border text-left transition-all ${
                        difficulty === 'realistic'
                          ? 'border-emerald-400 bg-emerald-950/40 text-emerald-200'
                          : 'border-zinc-800 bg-zinc-900/50 text-zinc-400'
                      }`}
                    >
                      <div className="font-bold">真實物理 (Realistic)</div>
                      <p className="text-[10px] text-zinc-400 mt-1">
                        具備真實升力、氣阻、攻角失速抖動與球型地心重力。
                      </p>
                    </button>

                    <button
                      onClick={() => setDifficulty('arcade')}
                      className={`flex-1 p-3 rounded-lg border text-left transition-all ${
                        difficulty === 'arcade'
                          ? 'border-emerald-400 bg-emerald-950/40 text-emerald-200'
                          : 'border-zinc-800 bg-zinc-900/50 text-zinc-400'
                      }`}
                    >
                      <div className="font-bold">街機輔助 (Arcade)</div>
                      <p className="text-[10px] text-zinc-400 mt-1">
                        失速容忍度提升，操控更加平穩容易上手。
                      </p>
                    </button>
                  </div>
                </div>

                <div className="p-4 bg-zinc-900/60 border border-amber-500/30 rounded-xl flex flex-col justify-between gap-3">
                  <div>
                    <span className="font-bold text-amber-300 text-sm">
                      🌐 輸出 GitHub Pages 網站單檔 (index.html)
                    </span>
                    <p className="text-xs text-zinc-400 mt-1.5 leading-relaxed">
                      下載與預覽畫面 1:1 相同的單一 <code className="text-amber-300">index.html</code>（含真實全球衛星 3D 地球、氣象雲影、黑盒子、Open3DHK 與戰機全功能）。直接上傳到 GitHub Repository 並啟用 Pages 即可上線！
                    </p>
                  </div>

                  <button
                    data-testid="launcher-export-github-btn"
                    onClick={onExportStandalone}
                    className="flex items-center justify-center gap-2 py-2.5 px-4 bg-amber-500 hover:bg-amber-400 text-black font-bold rounded-lg transition-all shadow-[0_0_12px_#f59e0b] active:scale-95"
                  >
                    <Download className="w-4 h-4" />
                    <span>輸出 GitHub 網站單檔 (index.html)</span>
                  </button>
                </div>
              </div>

              {effectiveMapConfig && mapPrefs && onChangeMapPrefs && onResetMapPrefsToAuto && (
                <div className="p-4 bg-zinc-900/60 border border-emerald-500/35 rounded-xl flex flex-col gap-2">
                  <span className="font-bold text-emerald-300 text-sm">
                    🗺️ 全球分區開源地圖與 3D 建築引擎設定 (GLOBAL MAP & 3D BUILDINGS)
                  </span>
                  <OpenMapSourceControl
                    effectiveConfig={effectiveMapConfig}
                    prefs={mapPrefs}
                    fallbackNotice={mapFallbackNotice}
                    onChangePrefs={onChangeMapPrefs}
                    onResetToAuto={onResetMapPrefsToAuto}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-3 [@media(max-height:520px)]:px-3 [@media(max-height:520px)]:py-2 border-t border-zinc-800 bg-zinc-900/90 flex items-center justify-between text-xs text-zinc-400 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-2 h-2 rounded-full bg-emerald-400 inline-block shrink-0 shadow-[0_0_6px_#10b981]" />
            <span className="truncate">開源 3D 地球飛行模擬器 • 支援 Chrome / Safari 手機與桌面操作</span>
          </div>

          <button
            onClick={() => onLaunchFlight(selectedMode, difficulty)}
            className="flex items-center gap-1.5 px-4 py-2 [@media(max-height:520px)]:py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black font-black rounded-lg transition-all shadow-[0_0_12px_#10b981] active:scale-95 shrink-0"
          >
            <span>出發試玩</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
