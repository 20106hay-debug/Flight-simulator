import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  ONBOARDING_TUTORIAL_STEPS,
  clampTutorialStepIndex,
} from '../utils/onboardingTutorial';
import { BOOT_FLIGHT_TIPS, pickNextNonRepeatingTip } from '../utils/bootProgress';

interface OnboardingTutorialCardProps {
  isOpen: boolean;
  stepIndex: number;
  onPrevStep: () => void;
  onNextStep: () => void;
  onSkipOrFinish: () => void;
}

export const OnboardingTutorialCard: React.FC<OnboardingTutorialCardProps> = ({
  isOpen,
  stepIndex,
  onPrevStep,
  onNextStep,
  onSkipOrFinish,
}) => {
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [bodyHiddenAfterFade, setBodyHiddenAfterFade] = useState(false);
  const [bodyAnimVisible, setBodyAnimVisible] = useState(true);
  const [tipIndex, setTipIndex] = useState(0);
  const [tipFading, setTipFading] = useState(false);
  const collapseTimerRef = useRef<number | null>(null);
  const tipSwapTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setIsCollapsed(false);
      setBodyHiddenAfterFade(false);
      setBodyAnimVisible(true);
    }
    return () => {
      if (collapseTimerRef.current !== null) {
        window.clearTimeout(collapseTimerRef.current);
      }
      if (tipSwapTimerRef.current !== null) {
        window.clearTimeout(tipSwapTimerRef.current);
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const totalSteps = ONBOARDING_TUTORIAL_STEPS.length;
  const safeIdx = clampTutorialStepIndex(stepIndex, totalSteps);
  const step = ONBOARDING_TUTORIAL_STEPS[safeIdx];
  const isLastStep = safeIdx >= totalSteps - 1;

  const handleToggleCollapse = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.blur();
    if (collapseTimerRef.current !== null) {
      window.clearTimeout(collapseTimerRef.current);
      collapseTimerRef.current = null;
    }

    if (!isCollapsed) {
      // Collapse strictly via GPU-composited transform + opacity; hide body only after animation settles
      setIsCollapsed(true);
      setBodyAnimVisible(false);
      collapseTimerRef.current = window.setTimeout(() => {
        setBodyHiddenAfterFade(true);
      }, 210);
    } else {
      setIsCollapsed(false);
      setBodyHiddenAfterFade(false);
      window.requestAnimationFrame(() => {
        setBodyAnimVisible(true);
      });
    }
  };

  const handleCycleTip = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.currentTarget.blur();
    if (tipSwapTimerRef.current !== null) {
      window.clearTimeout(tipSwapTimerRef.current);
    }
    setTipFading(true);
    tipSwapTimerRef.current = window.setTimeout(() => {
      setTipIndex((prev) => pickNextNonRepeatingTip(prev, BOOT_FLIGHT_TIPS.length));
      setTipFading(false);
    }, 110);
  };

  return (
    <div
      data-testid="onboarding-tutorial-overlay"
      className="fixed inset-0 z-40 pointer-events-none"
      aria-live="polite"
    >
      <section
        data-testid="onboarding-tutorial-card"
        data-collapsed={isCollapsed ? 'true' : 'false'}
        aria-label="新手教學導覽與飛行貼士"
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        style={{ contain: 'layout style' }}
        className="pointer-events-auto absolute top-[196px] sm:top-[226px] left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-[114px] w-[min(90vw,312px)] bg-slate-950/94 border border-emerald-400/55 rounded-xl px-3.5 py-2.5 shadow-[0_8px_28px_rgba(0,0,0,0.62)] text-zinc-100 will-change-transform"
      >
        <div
          className={`flex items-center justify-between gap-2 ${
            bodyHiddenAfterFade ? '' : 'pb-1.5 border-b border-emerald-500/20'
          }`}
        >
          <button
            type="button"
            data-testid="tutorial-collapse-btn"
            aria-expanded={!isCollapsed}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={handleToggleCollapse}
            className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-300 tracking-wide hover:text-emerald-200 transition-colors cursor-pointer"
          >
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span>
              {String(step.stepNumber).padStart(2, '0')} / {String(totalSteps).padStart(2, '0')}
            </span>
            <span aria-hidden="true" className="text-zinc-500">
              ·
            </span>
            <span className="text-zinc-200">
              {isCollapsed ? '展開遊戲貼士' : '新手教學與貼士'}
            </span>
            <ChevronUp
              className={`w-3.5 h-3.5 text-emerald-300 transition-transform duration-200 ease-out will-change-transform ${
                isCollapsed ? 'rotate-180' : 'rotate-0'
              }`}
            />
          </button>

          <button
            type="button"
            data-testid="tutorial-skip-top-btn"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.currentTarget.blur();
              onSkipOrFinish();
            }}
            aria-label="略過新手教學"
            className="p-0.5 text-zinc-400 hover:text-white transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* GPU-composited body (transform + opacity only, zero per-frame height reflow) */}
        <div
          data-testid="tutorial-collapsible-body"
          onTransitionEnd={(e) => {
            if (e.target !== e.currentTarget) return;
            if (isCollapsed) setBodyHiddenAfterFade(true);
          }}
          className={`origin-top transition-[transform,opacity] duration-200 ease-out will-change-[transform,opacity] ${
            bodyHiddenAfterFade ? 'hidden' : 'block'
          } ${
            bodyAnimVisible
              ? 'opacity-100 translate-y-0 scale-y-100 pointer-events-auto'
              : 'opacity-0 -translate-y-2 scale-y-95 pointer-events-none'
          }`}
        >
          <h2
            data-testid="tutorial-step-title"
            className="mt-1.5 text-xs sm:text-[13px] font-bold text-white leading-snug"
          >
            {step.title}
          </h2>
          <p className="mt-1 text-[11px] text-zinc-300 leading-relaxed">{step.summary}</p>
          <div className="mt-1.5 text-[10px] font-mono text-cyan-300/90">{step.keyHint}</div>

          <div className="mt-2 px-2 py-1.5 rounded-lg bg-slate-900/90 border border-cyan-500/25">
            <div className="flex items-center justify-between gap-2 text-[9.5px] font-bold text-cyan-300">
              <span>飛行貼士 · {tipIndex + 1}/{BOOT_FLIGHT_TIPS.length}</span>
              <button
                type="button"
                data-testid="tutorial-cycle-tip-btn"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={handleCycleTip}
                className="flex items-center gap-0.5 text-zinc-300 hover:text-cyan-200 transition-colors cursor-pointer"
              >
                <RefreshCw className="w-2.5 h-2.5" />
                <span>換一則</span>
              </button>
            </div>
            <p
              data-testid="tutorial-live-tip-text"
              className={`mt-1 text-[10.5px] text-zinc-200 leading-snug transition-[transform,opacity] duration-150 ease-out will-change-[transform,opacity] ${
                tipFading ? 'opacity-0 translate-y-1' : 'opacity-100 translate-y-0'
              }`}
            >
              {BOOT_FLIGHT_TIPS[tipIndex]}
            </p>
          </div>

          <div className="mt-2.5 pt-2 border-t border-zinc-800/80 flex items-center justify-between gap-2">
            <button
              type="button"
              data-testid="tutorial-skip-btn"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.currentTarget.blur();
                onSkipOrFinish();
              }}
              className="px-2 py-1 text-[11px] font-medium text-zinc-400 hover:text-zinc-100 transition-colors"
            >
              略過教學
            </button>

            <div className="flex items-center gap-1.5">
              {safeIdx > 0 && (
                <button
                  type="button"
                  data-testid="tutorial-prev-btn"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.currentTarget.blur();
                    onPrevStep();
                  }}
                  className="flex items-center gap-0.5 px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-200 hover:bg-zinc-800 text-[11px] font-bold transition-colors"
                >
                  <ChevronLeft className="w-3 h-3" />
                  <span>上一步</span>
                </button>
              )}
              <button
                type="button"
                data-testid={isLastStep ? 'tutorial-finish-btn' : 'tutorial-next-btn'}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.currentTarget.blur();
                  if (isLastStep) {
                    onSkipOrFinish();
                  } else {
                    onNextStep();
                  }
                }}
                className="flex items-center gap-0.5 px-2.5 py-1 rounded-lg bg-emerald-400 hover:bg-emerald-300 text-slate-950 text-[11px] font-black transition-colors"
              >
                <span>{isLastStep ? '完成' : '下一步'}</span>
                {!isLastStep && <ChevronRight className="w-3 h-3" />}
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
