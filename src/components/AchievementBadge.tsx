import React, { useState } from 'react';
import {
  Award,
  Check,
  Compass,
  Feather,
  Flame,
  Gauge,
  RotateCw,
  Rocket,
  Trophy,
  X,
} from 'lucide-react';
import {
  ACHIEVEMENT_CATALOG,
  AchievementDef,
  AchievementId,
  AchievementProgressSnapshot,
  LONG_DISTANCE_FLIGHT_METERS,
} from '../physics/achievements';

function renderAchievementIcon(icon: AchievementDef['icon'], className: string) {
  switch (icon) {
    case 'roll':
      return <RotateCw className={className} />;
    case 'distance':
      return <Compass className={className} />;
    case 'mach':
      return <Flame className={className} />;
    case 'landing':
      return <Feather className={className} />;
    case 'gforce':
      return <Gauge className={className} />;
    case 'altitude':
      return <Rocket className={className} />;
  }
}

interface AchievementNotificationBadgeProps {
  achievement: AchievementDef | null;
  onDismiss: () => void;
}

export const AchievementNotificationBadge: React.FC<AchievementNotificationBadgeProps> = ({
  achievement,
  onDismiss,
}) => {
  if (!achievement) return null;

  return (
    <div
      data-testid="achievement-notification-badge"
      role="status"
      aria-live="polite"
      className="pointer-events-auto absolute top-[258px] sm:top-[116px] [@media(max-height:640px)]:top-[80px] left-1/2 -translate-x-1/2 z-20 w-[min(92vw,440px)] bg-zinc-950/92 border border-amber-400/80 rounded-lg shadow-[0_12px_34px_rgba(0,0,0,0.72),0_0_24px_rgba(251,191,36,0.28)] px-3.5 py-2.5 flex items-center gap-3 font-mono animate-[fadeIn_0.25s_ease-out]"
    >
      <div className="shrink-0 w-10 h-10 rounded-md bg-amber-500/15 border border-amber-400/60 flex items-center justify-center text-amber-300 shadow-[0_0_12px_rgba(251,191,36,0.25)]">
        <Trophy className="w-5 h-5" />
      </div>

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 text-[9px] font-bold tracking-[0.16em] text-amber-300 uppercase">
          <Award className="w-3 h-3 shrink-0" />
          <span>ACHIEVEMENT UNLOCKED · 成就達成</span>
        </div>
        <div className="mt-0.5 text-xs sm:text-sm font-black text-white truncate">
          {achievement.titleEn} · {achievement.titleZh}
        </div>
        <div className="text-[10px] text-zinc-300 truncate">{achievement.description}</div>
      </div>

      <div className="shrink-0 flex flex-col items-end gap-1">
        <button
          type="button"
          onClick={onDismiss}
          aria-label="關閉成就通知"
          className="text-zinc-400 hover:text-white p-0.5 rounded transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
        <div className="px-1.5 py-0.5 rounded bg-emerald-950/90 border border-emerald-400/50 text-[10px] font-bold text-emerald-300 tabular-nums whitespace-nowrap">
          +{achievement.rewardCredits} CR
        </div>
      </div>
    </div>
  );
};

interface AchievementHudWidgetProps {
  progress: AchievementProgressSnapshot;
  embedded?: boolean;
}

export const AchievementHudWidget: React.FC<AchievementHudWidgetProps> = ({
  progress,
  embedded = false,
}) => {
  const [open, setOpen] = useState(false);
  const unlockedSet = new Set<AchievementId>(progress.unlockedIds);
  const unlockedCount = unlockedSet.size;
  const totalCount = ACHIEVEMENT_CATALOG.length;
  const distKm = (progress.airborneDistanceMeters / 1000).toFixed(1);
  const distTargetKm = (LONG_DISTANCE_FLIGHT_METERS / 1000).toFixed(0);
  const distRatio = Math.min(1, progress.airborneDistanceMeters / LONG_DISTANCE_FLIGHT_METERS);

  return (
    <div
      className={`pointer-events-auto font-mono ${
        embedded
          ? 'relative z-20 shrink-0'
          : 'absolute top-[200px] sm:top-[158px] [@media(max-height:640px)]:top-1.5 left-2 sm:left-3 [@media(max-height:640px)]:left-[162px] z-20'
      }`}
    >
      <button
        type="button"
        data-testid="achievement-toggle-btn"
        onClick={() => setOpen((v) => !v)}
        className={`min-w-max flex items-center gap-1.5 px-2 sm:px-2.5 [@media(max-height:640px)]:px-2 py-1 [@media(max-height:640px)]:py-0.5 rounded border text-[9.5px] sm:text-xs [@media(max-height:640px)]:text-[10px] font-bold transition-colors shadow-sm whitespace-nowrap ${
          open || unlockedCount > 0
            ? 'bg-zinc-950/88 border-amber-400/60 text-amber-200 hover:border-amber-300'
            : 'bg-black/78 border-emerald-500/40 text-emerald-200 hover:border-emerald-400/70'
        }`}
      >
        <Trophy className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-300 shrink-0" />
        <span className="tabular-nums">
          {unlockedCount}/{totalCount}
        </span>
        <span className="text-zinc-500">·</span>
        <span className="text-sky-300 tabular-nums">{distKm}km</span>
      </button>

      {open && (
        <div
          data-testid="achievement-drawer"
          className="absolute left-0 top-full mt-1.5 z-30 w-[280px] sm:w-[324px] max-h-[min(390px,46dvh)] overflow-y-auto bg-zinc-950/92 border border-amber-400/45 rounded-lg p-2.5 shadow-[0_12px_28px_rgba(0,0,0,0.75)] space-y-1.5"
        >
          <div className="flex items-center justify-between border-b border-zinc-800 pb-1.5">
            <div className="flex items-center gap-1.5 text-[11px] font-black text-amber-300 tracking-wider">
              <Trophy className="w-3.5 h-3.5" />
              <span>FLIGHT ACHIEVEMENTS ({unlockedCount}/{totalCount})</span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="關閉成就列表"
              className="text-zinc-400 hover:text-white p-0.5 rounded"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-1.5">
            {ACHIEVEMENT_CATALOG.map((item) => {
              const unlocked = unlockedSet.has(item.id);
              const isDistance = item.id === 'long_distance_flight';
              const isRoll = item.id === 'perfect_barrel_roll';

              return (
                <div
                  key={item.id}
                  data-testid={`achievement-item-${item.id}`}
                  className={`p-2 rounded border text-[10px] transition-colors ${
                    unlocked
                      ? 'bg-amber-950/35 border-amber-400/55 text-amber-100'
                      : 'bg-zinc-900/75 border-zinc-800 text-zinc-300'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <div
                        className={`w-5 h-5 rounded flex items-center justify-center shrink-0 border ${
                          unlocked
                            ? 'bg-amber-400/20 border-amber-400/60 text-amber-300'
                            : 'bg-zinc-800 border-zinc-700 text-zinc-400'
                        }`}
                      >
                        {unlocked ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          renderAchievementIcon(item.icon, 'w-3 h-3')
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="font-bold text-[11px] truncate text-white">
                          {item.titleEn} · {item.titleZh}
                        </div>
                        <div className="text-[9px] text-zinc-400 leading-snug">
                          {item.description}
                        </div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 px-1 py-0.5 rounded border text-[9px] font-bold tabular-nums ${
                        unlocked
                          ? 'bg-emerald-950/90 border-emerald-400/50 text-emerald-300'
                          : 'bg-zinc-950 border-zinc-700 text-zinc-400'
                      }`}
                    >
                      +{item.rewardCredits}
                    </span>
                  </div>

                  {isDistance && !unlocked && (
                    <div className="mt-1.5">
                      <div className="flex justify-between text-[9px] text-sky-300 mb-0.5 tabular-nums">
                        <span>AIRBORNE TRACK</span>
                        <span>
                          {distKm} / {distTargetKm}.0 km
                        </span>
                      </div>
                      <div className="h-1 w-full bg-zinc-800 rounded overflow-hidden">
                        <div
                          className="h-full bg-sky-400 transition-all duration-200"
                          style={{ width: `${Math.round(distRatio * 100)}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {isRoll && !unlocked && progress.rollProgressPct > 0 && (
                    <div className="mt-1.5">
                      <div className="flex justify-between text-[9px] text-amber-300 mb-0.5 tabular-nums">
                        <span>BARREL ROLL</span>
                        <span>{progress.rollProgressPct}%</span>
                      </div>
                      <div className="h-1 w-full bg-zinc-800 rounded overflow-hidden">
                        <div
                          className="h-full bg-amber-400 transition-all duration-100"
                          style={{ width: `${progress.rollProgressPct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
