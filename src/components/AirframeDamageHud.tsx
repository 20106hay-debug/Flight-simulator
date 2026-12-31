import React from 'react';
import { RotateCcw, Wrench } from 'lucide-react';
import type {
  PaperDollPartStatus,
  SoftbodyPaperDollSnapshot,
} from '../physics/softbodyBreakup';
import type { SoftbodyStatusSnapshot } from '../models/softbodyBreakupController';

export interface AirframeDamageHudProps {
  status: SoftbodyStatusSnapshot;
  onRepairAll: () => void;
  onQuickRefly: () => void;
}

function partFill(state: PaperDollPartStatus): string {
  switch (state) {
    case 'detached':
      return 'rgba(239, 68, 68, 0.22)';
    case 'dented':
      return 'rgba(251, 191, 36, 0.55)';
    case 'intact':
    default:
      return 'rgba(52, 211, 153, 0.45)';
  }
}

function partStroke(state: PaperDollPartStatus): string {
  switch (state) {
    case 'detached':
      return '#f87171';
    case 'dented':
      return '#fbbf24';
    case 'intact':
    default:
      return '#34d399';
  }
}

function partDash(state: PaperDollPartStatus): string | undefined {
  return state === 'detached' ? '3 2' : undefined;
}

const DEFAULT_DOLL: SoftbodyPaperDollSnapshot = {
  nose: 'intact',
  leftWing: 'intact',
  rightWing: 'intact',
  tail: 'intact',
  fuselage: 'intact',
  engines: 'intact',
  gear: 'intact',
  liftPct: 100,
  thrustPct: 100,
  healthPct: 100,
  rollDir: null,
  isDestroyed: false,
};

/**
 * Compact paper-doll airframe integrity silhouette synced 1:1 with real lift/thrust loss
 * and asymmetric roll direction. Includes one-tap Repair and crash Quick-Refly controls.
 */
export const AirframeDamageHud: React.FC<AirframeDamageHudProps> = ({
  status,
  onRepairAll,
  onQuickRefly,
}) => {
  if (!status.enabled) return null;
  const doll = status.paperDoll ?? DEFAULT_DOLL;
  const hasAnyDamage = status.hasDamage || status.detachedCount > 0 || doll.isDestroyed;

  return (
    <div
      data-testid="airframe-damage-hud"
      className={`fixed left-[max(13.5rem,calc(env(safe-area-inset-left,0px)+13rem))] top-[max(0.5rem,env(safe-area-inset-top,0px))] z-40 pointer-events-auto flex flex-col gap-1 p-1.5 rounded-xl border font-mono text-[10px] shadow-xl backdrop-blur-sm transition-colors ${
        doll.isDestroyed
          ? 'bg-red-950/94 border-red-400/90 text-red-100'
          : hasAnyDamage
          ? 'bg-slate-950/90 border-amber-400/75 text-amber-100'
          : 'bg-slate-950/80 border-emerald-500/40 text-emerald-200'
      }`}
    >
      <div className="flex items-center gap-2">
        {/* Top-down vector fighter jet silhouette */}
        <svg
          width="54"
          height="58"
          viewBox="0 0 64 70"
          aria-label="機體損毀剪影"
          data-testid="airframe-damage-svg"
          className="shrink-0"
        >
          {/* Nose cone */}
          <polygon
            data-part="nose"
            data-state={doll.nose}
            points="32,3 27,16 37,16"
            fill={partFill(doll.nose)}
            stroke={partStroke(doll.nose)}
            strokeWidth="1.5"
            strokeDasharray={partDash(doll.nose)}
          />
          {/* Core / aft fuselage */}
          <polygon
            data-part="fuselage"
            data-state={doll.fuselage}
            points="27,16 37,16 39,50 25,50"
            fill={partFill(doll.fuselage)}
            stroke={partStroke(doll.fuselage)}
            strokeWidth="1.5"
            strokeDasharray={partDash(doll.fuselage)}
          />
          {/* Left wing */}
          <polygon
            data-part="leftWing"
            data-state={doll.leftWing}
            points="27,26 5,41 8,47 26,42"
            fill={partFill(doll.leftWing)}
            stroke={partStroke(doll.leftWing)}
            strokeWidth="1.5"
            strokeDasharray={partDash(doll.leftWing)}
          />
          {/* Right wing */}
          <polygon
            data-part="rightWing"
            data-state={doll.rightWing}
            points="37,26 59,41 56,47 38,42"
            fill={partFill(doll.rightWing)}
            stroke={partStroke(doll.rightWing)}
            strokeWidth="1.5"
            strokeDasharray={partDash(doll.rightWing)}
          />
          {/* Tailplanes */}
          <polygon
            data-part="tail"
            data-state={doll.tail}
            points="25,50 13,59 17,63 29,57 35,57 47,63 51,59 39,50"
            fill={partFill(doll.tail)}
            stroke={partStroke(doll.tail)}
            strokeWidth="1.4"
            strokeDasharray={partDash(doll.tail)}
          />
          {/* Engine nozzle */}
          <rect
            data-part="engines"
            data-state={doll.engines}
            x="28"
            y="50"
            width="8"
            height="12"
            rx="2"
            fill={partFill(doll.engines)}
            stroke={partStroke(doll.engines)}
            strokeWidth="1.4"
            strokeDasharray={partDash(doll.engines)}
          />
          {/* Center gear indicator dot */}
          <circle
            data-part="gear"
            data-state={doll.gear}
            cx="32"
            cy="33"
            r="2.6"
            fill={partFill(doll.gear)}
            stroke={partStroke(doll.gear)}
            strokeWidth="1.2"
          />
          {/* Detached red X overlays for instant readability */}
          {doll.leftWing === 'detached' && (
            <path d="M12,35 L20,43 M20,35 L12,43" stroke="#fca5a5" strokeWidth="2" />
          )}
          {doll.rightWing === 'detached' && (
            <path d="M44,35 L52,43 M52,35 L44,43" stroke="#fca5a5" strokeWidth="2" />
          )}
          {doll.fuselage === 'detached' && (
            <path d="M24,38 L40,38" stroke="#fca5a5" strokeWidth="2.4" strokeDasharray="3 1" />
          )}
        </svg>

        <div className="flex flex-col gap-0.5 tabular-nums min-w-[76px]">
          <div className="flex items-center justify-between gap-2 text-[10px] font-black">
            <span>機體</span>
            <span
              data-testid="airframe-health-pct"
              className={
                doll.isDestroyed
                  ? 'text-red-300'
                  : hasAnyDamage
                  ? 'text-amber-300'
                  : 'text-emerald-300'
              }
            >
              {doll.healthPct}%
            </span>
          </div>
          <div className="flex items-center justify-between text-[9px] text-zinc-200">
            <span>升力</span>
            <span data-testid="airframe-lift-pct">{doll.liftPct}%</span>
          </div>
          <div className="flex items-center justify-between text-[9px] text-zinc-200">
            <span>推力</span>
            <span data-testid="airframe-thrust-pct">{doll.thrustPct}%</span>
          </div>
          {doll.rollDir && (
            <div
              data-testid="airframe-roll-bias"
              className="text-[9px] font-black text-red-300"
            >
              {doll.rollDir === 'L' ? '↙ 左傾失衡' : '↘ 右傾失衡'}
            </div>
          )}
          {status.lastHitLabel && hasAnyDamage && (
            <div className="text-[8px] text-zinc-300 truncate max-w-[82px]">
              {status.lastHitLabel}
            </div>
          )}
        </div>
      </div>

      {/* Action buttons: quick Repair always when damaged; prominent Quick Refly when crashed */}
      {hasAnyDamage && (
        <div className="flex items-center gap-1 pt-0.5">
          <button
            type="button"
            data-testid="damage-hud-repair-btn"
            onClick={onRepairAll}
            className="shrink-0 flex items-center justify-center gap-1 px-2 py-1 rounded-lg bg-slate-900/90 hover:bg-emerald-950 border border-emerald-400/60 text-emerald-200 text-[9px] font-black whitespace-nowrap"
          >
            <Wrench className="w-3 h-3 shrink-0" />
            <span>修復</span>
          </button>
          <button
            type="button"
            data-testid="damage-hud-refly-btn"
            onClick={onQuickRefly}
            className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded-lg border text-[9px] font-black whitespace-nowrap ${
              doll.isDestroyed
                ? 'bg-red-600/90 hover:bg-red-500 border-red-200 text-white animate-pulse'
                : 'bg-sky-950/90 hover:bg-sky-900 border-sky-400/65 text-sky-100'
            }`}
          >
            <RotateCcw className="w-3 h-3 shrink-0" />
            <span>再一次飛行</span>
          </button>
        </div>
      )}
    </div>
  );
};
