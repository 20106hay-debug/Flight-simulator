import React from 'react';
import { Award, Film, X } from 'lucide-react';
import { LandingDebriefReport } from '../physics/flightDataRecorder';

interface LandingDebriefCardProps {
  report: LandingDebriefReport;
  onOpenReplay: () => void;
  onDismiss: () => void;
}

const GRADE_STYLE: Record<LandingDebriefReport['grade'], string> = {
  S: 'bg-emerald-500 text-slate-950 border-emerald-200',
  A: 'bg-sky-500 text-slate-950 border-sky-200',
  B: 'bg-cyan-500 text-slate-950 border-cyan-200',
  C: 'bg-amber-500 text-slate-950 border-amber-200',
  D: 'bg-red-600 text-white border-red-300',
};

export const LandingDebriefCard: React.FC<LandingDebriefCardProps> = ({
  report,
  onOpenReplay,
  onDismiss,
}) => {
  return (
    <div
      data-testid="landing-score-card"
      className="pointer-events-auto w-[min(360px,calc(100vw-24px))] rounded-xl bg-slate-950/95 border border-emerald-400/55 shadow-2xl p-3 text-zinc-100 font-mono"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div
            data-testid="landing-score-grade"
            className={`w-10 h-10 rounded-lg border-2 flex items-center justify-center text-xl font-black shrink-0 ${GRADE_STYLE[report.grade]}`}
          >
            {report.grade}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs font-black text-emerald-300 truncate">
              <Award className="w-3.5 h-3.5 shrink-0" />
              <span>{report.title}</span>
            </div>
            <div className="text-[11px] text-zinc-300 tabular-nums">
              總評 <span className="font-bold text-white">{report.score}</span> / 100
              {report.touchdownVsiFpm !== null && (
                <span> · 接地 {report.touchdownVsiFpm} fpm</span>
              )}
            </div>
          </div>
        </div>
        <button
          type="button"
          data-testid="debrief-close-btn"
          onClick={onDismiss}
          aria-label="關閉著陸評分"
          className="p-1 rounded-md text-zinc-400 hover:text-white hover:bg-zinc-800 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <div className="mt-2 grid grid-cols-4 gap-1.5 rounded-lg bg-zinc-900/85 border border-zinc-800 px-2 py-1.5 text-center tabular-nums">
        <div>
          <div className="text-[8px] text-zinc-400">峰值空速</div>
          <div className="text-[11px] font-bold text-emerald-300">{report.peakSpeedKnots}kt</div>
        </div>
        <div>
          <div className="text-[8px] text-zinc-400">峰值馬赫</div>
          <div className="text-[11px] font-bold text-sky-300">M{report.peakMach.toFixed(2)}</div>
        </div>
        <div>
          <div className="text-[8px] text-zinc-400">最大 G</div>
          <div className="text-[11px] font-bold text-rose-300">{report.peakG.toFixed(1)}G</div>
        </div>
        <div>
          <div className="text-[8px] text-zinc-400">紀錄時長</div>
          <div className="text-[11px] font-bold text-amber-300">{report.durationSec.toFixed(0)}s</div>
        </div>
      </div>

      <ul className="mt-2 space-y-1 text-[10px] text-zinc-200 leading-snug">
        {report.advice.map((tip, i) => (
          <li key={i} className="flex items-start gap-1.5">
            <span className="text-amber-400 font-bold shrink-0">•</span>
            <span>{tip}</span>
          </li>
        ))}
      </ul>

      <div className="mt-2.5 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onDismiss}
          className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[10px] font-bold"
        >
          繼續飛行
        </button>
        <button
          type="button"
          data-testid="debrief-replay-btn"
          onClick={onOpenReplay}
          className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-[10px] font-black"
        >
          <Film className="w-3 h-3" />
          <span>重播航段</span>
        </button>
      </div>
    </div>
  );
};
