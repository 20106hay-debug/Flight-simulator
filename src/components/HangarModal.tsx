import React, { useState } from 'react';
import { AircraftConfig, AircraftUpgradeLevel } from '../types/flight';
import { AIRCRAFT_REGISTRY } from '../models/fighterJets';
import {
  TRIPO_F16C_GLB_FILENAME,
  TRIPO_F16C_GLB_PUBLIC_PATH,
} from '../models/aircraftModelLoader';
import { getAircraftProfile } from '../data/aircraftConfigs';
import {
  X,
  Gauge,
  Zap,
  Shield,
  Crosshair,
  Check,
  Lock,
  ArrowUpCircle,
  Coins,
  Palette,
  Upload,
  ExternalLink,
} from 'lucide-react';

interface HangarModalProps {
  currentAircraftId: string;
  unlockedAircraftIds: string[];
  upgradesMap: Record<string, AircraftUpgradeLevel>;
  selectedPaintMap: Record<string, number>;
  credits: number;
  customGlbName?: string | null;
  onUploadCustomGlb?: (url: string, fileName: string, targetJetId?: string) => void;
  onClearCustomGlb?: () => void;
  onSelectAircraft: (id: string) => void;
  onUnlockAircraft: (id: string, price: number) => void;
  onUpgradeAircraft: (
    aircraftId: string,
    category: keyof AircraftUpgradeLevel,
    cost: number
  ) => void;
  onSelectPaint: (aircraftId: string, paintIndex: number) => void;
  onClose: () => void;
}

const UPGRADE_COSTS = [400, 900, 1600, 2600, 4000];

export const HangarModal: React.FC<HangarModalProps> = ({
  currentAircraftId,
  unlockedAircraftIds,
  upgradesMap,
  selectedPaintMap,
  credits,
  customGlbName,
  onUploadCustomGlb,
  onClearCustomGlb,
  onSelectAircraft,
  onUnlockAircraft,
  onUpgradeAircraft,
  onSelectPaint,
  onClose,
}) => {
  const [selectedId, setSelectedId] = useState<string>(currentAircraftId);
  const [glbUrlInput, setGlbUrlInput] = useState('');
  const [isDraggingGlb, setIsDraggingGlb] = useState(false);

  const selectedAircraft: AircraftConfig =
    AIRCRAFT_REGISTRY.find((a) => a.id === selectedId) || AIRCRAFT_REGISTRY[0];

  const isUnlocked = unlockedAircraftIds.includes(selectedId);
  const isEquipped = currentAircraftId === selectedId;

  const currentUpgrades: AircraftUpgradeLevel = upgradesMap[selectedId] || {
    engine: 0,
    aerodynamics: 0,
    durability: 0,
    weapons: 0,
  };

  const currentPaintIdx = selectedPaintMap[selectedId] || 0;

  // Calculate upgraded stats for display
  const effectiveMaxSpeed = Math.round(
    selectedAircraft.baseStats.maxSpeed * (1 + currentUpgrades.engine * 0.12)
  );
  const effectiveTurnRate = Math.round(
    selectedAircraft.baseStats.turnRate * (1 + currentUpgrades.aerodynamics * 0.12)
  );
  const effectiveDurability = Math.round(
    selectedAircraft.baseStats.durability * (1 + currentUpgrades.durability * 0.15)
  );
  const effectiveMissiles =
    selectedAircraft.baseStats.missileCount + currentUpgrades.weapons * 2;

  const renderUpgradeRow = (
    title: string,
    category: keyof AircraftUpgradeLevel,
    level: number,
    icon: React.ReactNode,
    desc: string
  ) => {
    const isMax = level >= 5;
    const nextCost = isMax ? 0 : UPGRADE_COSTS[level];
    const canAfford = credits >= nextCost;

    return (
      <div className="flex items-center justify-between p-2.5 bg-black/40 border border-emerald-500/20 rounded-lg">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-emerald-950/60 border border-emerald-500/40 rounded text-emerald-400">
            {icon}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-emerald-200">{title}</span>
              <span className="text-xs text-emerald-400 font-mono">Lv.{level}/5</span>
            </div>
            <p className="text-[11px] text-zinc-400">{desc}</p>
            {/* Level Bars */}
            <div className="flex gap-1 mt-1.5">
              {[1, 2, 3, 4, 5].map((lvl) => (
                <div
                  key={lvl}
                  className={`w-4 h-1.5 rounded-xs ${
                    lvl <= level ? 'bg-emerald-400 shadow-[0_0_6px_#10b981]' : 'bg-zinc-800'
                  }`}
                />
              ))}
            </div>
          </div>
        </div>

        {isUnlocked ? (
          <button
            disabled={isMax || !canAfford}
            onClick={() => onUpgradeAircraft(selectedId, category, nextCost)}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded text-xs font-bold transition-all ${
              isMax
                ? 'bg-zinc-800 text-zinc-500 cursor-not-allowed'
                : canAfford
                ? 'bg-emerald-600 hover:bg-emerald-500 text-black active:scale-95 shadow-[0_0_10px_rgba(16,185,129,0.3)]'
                : 'bg-zinc-900 border border-red-500/40 text-red-400 cursor-not-allowed'
            }`}
          >
            {isMax ? (
              <span>已滿級</span>
            ) : (
              <>
                <ArrowUpCircle className="w-3.5 h-3.5" />
                <span>${nextCost.toLocaleString()}</span>
              </>
            )}
          </button>
        ) : (
          <span className="text-xs text-zinc-500 italic">需先解鎖戰機</span>
        )}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 [@media(max-height:520px)]:p-1.5 bg-black/85 backdrop-blur-md select-none touch-none">
      <div className="relative w-full max-w-4xl max-h-[92dvh] [@media(max-height:520px)]:max-h-[97dvh] bg-zinc-950 border-2 border-emerald-500/60 rounded-xl overflow-hidden shadow-[0_0_35px_rgba(16,185,129,0.2)] flex flex-col font-mono text-zinc-200">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 [@media(max-height:520px)]:px-3 [@media(max-height:520px)]:py-2 border-b border-emerald-500/40 bg-zinc-900/80 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="text-base md:text-lg [@media(max-height:520px)]:text-sm font-black text-emerald-400 tracking-wider truncate">
              HANGAR & UPGRADES // 戰機機庫與改裝工坊
            </span>
          </div>

          <div className="flex items-center gap-4">
            <div className="flex items-center gap-1.5 px-3 py-1 bg-amber-950/60 border border-amber-500/60 rounded text-amber-300 font-bold text-sm">
              <Coins className="w-4 h-4 text-amber-400" />
              <span>${credits.toLocaleString()}</span>
            </div>

            <button
              onClick={onClose}
              className="p-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Body Grid: Left Aircraft Selector, Right Details & Upgrades */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-zinc-800">
          {/* Left Column: Aircraft List */}
          <div className="md:col-span-5 p-4 flex flex-col gap-2.5">
            <span className="text-xs font-bold text-emerald-400 uppercase tracking-widest mb-1">
              可選機型列表 (FLEET INVENTORY)
            </span>

            {AIRCRAFT_REGISTRY.map((jet) => {
              const unlocked = unlockedAircraftIds.includes(jet.id);
              const isSelected = jet.id === selectedId;
              const equipped = jet.id === currentAircraftId;

              return (
                <div
                  key={jet.id}
                  onClick={() => setSelectedId(jet.id)}
                  className={`p-3 rounded-lg border cursor-pointer transition-all ${
                    isSelected
                      ? 'bg-emerald-950/50 border-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.2)]'
                      : 'bg-zinc-900/60 border-zinc-800 hover:border-zinc-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-black text-emerald-200">
                      {jet.name}
                    </span>
                    {equipped ? (
                      <span className="px-2 py-0.5 bg-emerald-500 text-black text-[10px] font-black rounded uppercase">
                        已裝備
                      </span>
                    ) : unlocked ? (
                      <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                        <Check className="w-3 h-3" /> 已解鎖
                      </span>
                    ) : (
                      <span className="text-[10px] text-amber-400 font-bold flex items-center gap-1">
                        <Lock className="w-3 h-3" /> ${jet.price.toLocaleString()}
                      </span>
                    )}
                  </div>

                  <p className="text-[11px] text-zinc-400 mt-1 line-clamp-1">
                    {jet.role}
                  </p>

                  <div className="flex items-center gap-3 mt-2 text-[10px] text-zinc-400">
                    <span>速: {jet.baseStats.maxSpeed}km/h</span>
                    <span>轉: {jet.baseStats.turnRate}°/s</span>
                    <span>裝甲: {jet.baseStats.durability}HP</span>
                    {getAircraftProfile(jet.id).hasRocketEngine && (
                      <span className="ml-auto text-amber-400 font-bold">ROCKET HYPERSONIC</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Column: Active Aircraft Details, Camo & Upgrades */}
          <div className="md:col-span-7 p-4 flex flex-col gap-4">
            {/* Top Info Card */}
            <div className="p-4 bg-zinc-900/70 border border-zinc-800 rounded-lg">
              <div className="flex items-start justify-between">
                <div>
                  <h3 className="text-lg font-black text-white">
                    {selectedAircraft.name}
                  </h3>
                  <span className="text-xs text-emerald-400 font-semibold">
                    {selectedAircraft.role} // 代號: {selectedAircraft.codename}
                  </span>
                </div>

                {isUnlocked ? (
                  !isEquipped ? (
                    <button
                      onClick={() => onSelectAircraft(selectedId)}
                      className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black font-black text-xs rounded transition-all shadow-[0_0_12px_#10b981] active:scale-95"
                    >
                      出擊裝備 (DEPLOY)
                    </button>
                  ) : (
                    <span className="px-3 py-1.5 bg-emerald-950 border border-emerald-500 text-emerald-300 font-bold text-xs rounded whitespace-nowrap shrink-0">
                      目前飛行中
                    </span>
                  )
                ) : (
                  <button
                    disabled={credits < selectedAircraft.price}
                    onClick={() => onUnlockAircraft(selectedId, selectedAircraft.price)}
                    className={`px-4 py-2 rounded font-black text-xs transition-all active:scale-95 ${
                      credits >= selectedAircraft.price
                        ? 'bg-amber-500 hover:bg-amber-400 text-black shadow-[0_0_12px_#f59e0b]'
                        : 'bg-zinc-800 text-zinc-500 border border-zinc-700 cursor-not-allowed'
                    }`}
                  >
                    購買解鎖 (${selectedAircraft.price.toLocaleString()})
                  </button>
                )}
              </div>

              <p className="text-xs text-zinc-300 mt-2 leading-relaxed">
                {selectedAircraft.description}
              </p>

              {/* Performance Meters */}
              <div className="grid grid-cols-2 gap-3 mt-3.5 pt-3 border-t border-zinc-800 text-xs">
                <div>
                  <div className="flex justify-between text-zinc-400 mb-1">
                    <span className="flex items-center gap-1">
                      <Gauge className="w-3.5 h-3.5 text-sky-400" /> 極速 (Airspeed)
                    </span>
                    <span className="text-sky-300 font-bold">
                      {effectiveMaxSpeed} km/h{getAircraftProfile(selectedId).hasRocketEngine ? ' (M6.7)' : ''}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-zinc-800 rounded overflow-hidden">
                    <div
                      className="h-full bg-sky-400"
                      style={{ width: `${Math.min(100, (effectiveMaxSpeed / 7450) * 100)}%` }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-zinc-400 mb-1">
                    <span className="flex items-center gap-1">
                      <Zap className="w-3.5 h-3.5 text-amber-400" /> 機動性 (Turn Rate)
                    </span>
                    <span className="text-amber-300 font-bold">{effectiveTurnRate}°/s</span>
                  </div>
                  <div className="w-full h-1.5 bg-zinc-800 rounded overflow-hidden">
                    <div
                      className="h-full bg-amber-400"
                      style={{ width: `${Math.min(100, (effectiveTurnRate / 50) * 100)}%` }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-zinc-400 mb-1">
                    <span className="flex items-center gap-1">
                      <Shield className="w-3.5 h-3.5 text-emerald-400" /> 機身裝甲 (HP)
                    </span>
                    <span className="text-emerald-300 font-bold">{effectiveDurability} HP</span>
                  </div>
                  <div className="w-full h-1.5 bg-zinc-800 rounded overflow-hidden">
                    <div
                      className="h-full bg-emerald-400"
                      style={{ width: `${Math.min(100, (effectiveDurability / 280) * 100)}%` }}
                    />
                  </div>
                </div>

                <div>
                  <div className="flex justify-between text-zinc-400 mb-1">
                    <span className="flex items-center gap-1">
                      <Crosshair className="w-3.5 h-3.5 text-red-400" />{' '}
                      {getAircraftProfile(selectedId).isCivilian || getAircraftProfile(selectedId).hasRocketEngine
                        ? '推進系統 (Propulsion)'
                        : '空對空飛彈 (Missiles)'}
                    </span>
                    <span className="text-red-300 font-bold">
                      {getAircraftProfile(selectedId).isCivilian
                        ? 'Trent XWB + 反推'
                        : getAircraftProfile(selectedId).hasRocketEngine
                        ? 'XLR99 液態火箭 + RCS'
                        : `${effectiveMissiles} 枚`}
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-zinc-800 rounded overflow-hidden">
                    <div
                      className="h-full bg-red-400"
                      style={{
                        width:
                          getAircraftProfile(selectedId).isCivilian || getAircraftProfile(selectedId).hasRocketEngine
                            ? '92%'
                            : `${Math.min(100, (effectiveMissiles / 14) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Camouflage / Paint Schemes */}
            <div>
              <div className="flex items-center gap-2 mb-2 text-xs font-bold text-emerald-400 uppercase tracking-widest">
                <Palette className="w-3.5 h-3.5" />
                <span>塗裝選擇 (LIVERY / CAMO)</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {selectedAircraft.paintSchemes.map((paint, idx) => (
                  <button
                    key={idx}
                    onClick={() => onSelectPaint(selectedId, idx)}
                    className={`min-w-0 p-2 rounded border text-left text-xs transition-all ${
                      currentPaintIdx === idx
                        ? 'border-emerald-400 bg-emerald-950/40 text-emerald-200'
                        : 'border-zinc-800 bg-zinc-900/60 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <div
                        className="w-3 h-3 rounded-full border border-white/20 shrink-0"
                        style={{ backgroundColor: paint.hullColor }}
                      />
                      <span className="font-bold text-[11px] truncate">{paint.name}</span>
                    </div>
                  </button>
                ))}
              </div>
            </div>

            {/* Custom Meshy / Tripo3D .GLB Model Import (supports Drag & Drop + public/models/) */}
            {onUploadCustomGlb && (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingGlb(true);
                }}
                onDragLeave={() => setIsDraggingGlb(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingGlb(false);
                  const file = Array.from(e.dataTransfer.files).find((f) =>
                    /\.(glb|gltf)$/i.test(f.name)
                  );
                  if (!file) return;
                  const blobUrl = URL.createObjectURL(file);
                  onUploadCustomGlb(blobUrl, file.name, selectedId);
                }}
                className={`p-3 rounded-lg flex flex-col gap-2.5 border transition-colors ${
                  isDraggingGlb
                    ? 'bg-sky-900/45 border-sky-300 ring-2 ring-sky-400/50'
                    : 'bg-sky-950/25 border-sky-500/35'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-bold text-sky-300">
                      自訂 3D 機體匯入（支援拖放 .GLB / Tripo3D / Meshy）
                    </span>
                    <span className="text-[10px] text-zinc-400">
                      {isDraggingGlb
                        ? '放開滑鼠即可直接掛載此 .GLB / .GLTF 模型'
                        : customGlbName
                        ? `目前掛載自訂模型：${customGlbName}`
                        : selectedId === 'f16'
                        ? `可將 ${TRIPO_F16C_GLB_FILENAME} 放入 public/models/ 後點按鈕載入，或直接拖放本機 .glb 至此區塊。`
                        : selectedId === 'darkstar'
                        ? '已升級內建 SR-72 暗星高超音速波乘機體；可開啟下方 Meshy 模型 (RqfSko / 3CmLrA) 匯出 .glb 後直接拖放掛載！'
                        : '已內建真實比例機體；可拖放本機 .glb、從 public/models/ 載入，或貼上模型檔直連即時替換。'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {selectedId === 'f16' && (
                      <button
                        type="button"
                        onClick={() =>
                          onUploadCustomGlb(
                            TRIPO_F16C_GLB_PUBLIC_PATH,
                            TRIPO_F16C_GLB_FILENAME,
                            'f16'
                          )
                        }
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white font-bold text-[11px] rounded transition-colors"
                      >
                        <span>載入 Tripo3D F-16C</span>
                      </button>
                    )}
                    <a
                      href={selectedAircraft.externalModelUrl || 'https://www.meshy.ai/s/RqfSko'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-950/90 hover:bg-amber-900 border border-amber-400/60 text-amber-300 font-bold text-[11px] rounded transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Meshy RqfSko</span>
                    </a>
                    <a
                      href="https://www.meshy.ai/s/3CmLrA"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-1 px-2.5 py-1.5 bg-amber-950/90 hover:bg-amber-900 border border-amber-400/60 text-amber-300 font-bold text-[11px] rounded transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Meshy 3CmLrA</span>
                    </a>
                    <label className="cursor-pointer flex items-center gap-1.5 px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-black font-bold text-xs rounded transition-colors">
                      <Upload className="w-3.5 h-3.5" />
                      <span>選擇 .GLB 檔</span>
                      <input
                        type="file"
                        accept=".glb,.gltf"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const blobUrl = URL.createObjectURL(file);
                          onUploadCustomGlb(blobUrl, file.name, selectedId);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {customGlbName && onClearCustomGlb && (
                      <button
                        onClick={onClearCustomGlb}
                        className="px-2.5 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-bold rounded"
                      >
                        還原內建
                      </button>
                    )}
                  </div>
                </div>

                {/* Optional Direct .GLB/.GLTF Asset URL Loader */}
                <div className="flex items-center gap-2">
                  <input
                    type="url"
                    value={glbUrlInput}
                    onChange={(e) => setGlbUrlInput(e.target.value)}
                    placeholder="貼上 .glb / .gltf 直接下載網址即可線上掛載..."
                    className="flex-1 min-w-0 bg-zinc-900/90 border border-zinc-700 focus:border-sky-400 rounded px-2.5 py-1 text-[11px] text-zinc-200 placeholder:text-zinc-500 outline-none"
                  />
                  <button
                    type="button"
                    disabled={!glbUrlInput.trim()}
                    onClick={() => {
                      const trimmed = glbUrlInput.trim();
                      if (!trimmed) return;
                      onUploadCustomGlb(trimmed, trimmed.split('/').pop() || 'custom.glb', selectedId);
                    }}
                    className="px-2.5 py-1 rounded bg-sky-700 hover:bg-sky-600 disabled:bg-zinc-800 disabled:text-zinc-500 text-white text-[11px] font-bold shrink-0"
                  >
                    載入網址
                  </button>
                </div>
              </div>
            )}

            {/* Upgrade Categories */}
            <div className="flex flex-col gap-2">
              <span className="text-xs font-bold text-emerald-400 uppercase tracking-widest">
                機體升級改裝 (AIRFRAME UPGRADES)
              </span>

              {renderUpgradeRow(
                getAircraftProfile(selectedId).isCivilian
                  ? '高涵道比渦扇發動機'
                  : getAircraftProfile(selectedId).hasRocketEngine
                  ? 'XLR99 液態火箭推進室'
                  : '噴射發動機與後燃器',
                'engine',
                currentUpgrades.engine,
                <Gauge className="w-4 h-4" />,
                getAircraftProfile(selectedId).isCivilian
                  ? '提升渦輪扇引擎推力、爬升率與巡航效能'
                  : getAircraftProfile(selectedId).hasRocketEngine
                  ? '提升液態氧 / 氨火箭比衝、亞軌道爬升率與極速效能'
                  : '增加發動機推重比、最高飛行速度與後燃器爆發力'
              )}

              {renderUpgradeRow(
                getAircraftProfile(selectedId).isCivilian
                  ? '高展弦比超臨界機翼與襟翼'
                  : getAircraftProfile(selectedId).hasRocketEngine
                  ? '差動水平尾翼與彈道 RCS 姿控'
                  : '氣動前翼與向量操縱面',
                'aerodynamics',
                currentUpgrades.aerodynamics,
                <Zap className="w-4 h-4" />,
                getAircraftProfile(selectedId).hasRocketEngine
                  ? '增強高空冷氣 RCS 姿態響應並降低高速降落失速門檻'
                  : '提高俯仰滾轉率，大幅降低失速速度並增強進場操控'
              )}

              {renderUpgradeRow(
                getAircraftProfile(selectedId).hasRocketEngine ? 'Inconel-X 耐熱合金隔熱結構' : '碳纖複材結構與裝甲',
                'durability',
                currentUpgrades.durability,
                <Shield className="w-4 h-4" />,
                '減輕機身自重，提高結構耐受度與最大生命值'
              )}

              {!getAircraftProfile(selectedId).isCivilian &&
                !getAircraftProfile(selectedId).hasRocketEngine &&
                renderUpgradeRow(
                  '火控雷達與精準掛載',
                  'weapons',
                  currentUpgrades.weapons,
                  <Crosshair className="w-4 h-4" />,
                  '提升機砲射速、擴大飛彈鎖定範圍並增加攜彈量 (+2枚/級)'
                )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 [@media(max-height:520px)]:px-3 [@media(max-height:520px)]:py-2 border-t border-zinc-800 bg-zinc-900/90 flex items-center justify-between gap-2 text-xs text-zinc-400 shrink-0">
          <span className="truncate">提示：擊落無人機、穿過超音速環圈或平順降落（BUTTER）皆可獲得獎勵幣！</span>
          <button
            onClick={onClose}
            className="px-5 py-2 [@media(max-height:520px)]:py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black font-black rounded transition-all shadow-[0_0_15px_#10b981] shrink-0"
          >
            返回天空 (FLY)
          </button>
        </div>
      </div>
    </div>
  );
};
