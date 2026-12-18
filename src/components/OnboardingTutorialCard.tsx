import React from 'react';
import { BookOpen, ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  ONBOARDING_TUTORIAL_STEPS,
  clampTutorialStepIndex,
} from '../utils/onboardingTutorial';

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
  if (!isOpen) return null;

  const totalSteps = ONBOARDING_TUTORIAL_STEPS.length;
  const safeIdx = clampTutorialStepIndex(stepIndex, totalSteps);
  const step = ONBOARDING_TUTORIAL_STEPS[safeIdx];
  const isLastStep = safeIdx >= totalSteps - 1;

  return (
    <div
      data-testid="onboarding-tutorial-overlay"
      className="fixed inset-0 z-40 pointer-events-none"
      aria-live="polite"
    >
      <section
        data-testid="onboarding-tutorial-card"
        aria-label="新手教學導覽"
        onPointerDown={(e) => e.stopPropagation()}
        onPointerUp={(e) => e.stopPropagation()}
        className="pointer-events-auto absolute top-[196px] sm:top-[246px] left-1/2 -translate-x-1/2 sm:left-auto sm:translate-x-0 sm:right-3 w-[min(90vw,312px)] bg-slate-950/88 backdrop-blur-sm border border-emerald-400/55 rounded-xl px-3.5 py-2.5 shadow-[0_8px_28px_rgba(0,0,0,0.55)] text-zinc-100"
      >
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-emerald-500/20">
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-300 tracking-wide">
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
            <span>
              {String(step.stepNumber).padStart(2, '0')} / {String(totalSteps).padStart(2, '0')}
            </span>
            <span aria-hidden="true" className="text-zinc-500">
              ·
            </span>
            <span className="text-zinc-300">新手教學</span>
          </div>
          <button
            type="button"
            data-testid="tutorial-skip-top-btn"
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

        <h2
          data-testid="tutorial-step-title"
          className="mt-1.5 text-xs sm:text-[13px] font-bold text-white leading-snug"
        >
          {step.title}
        </h2>
        <p className="mt-1 text-[11px] text-zinc-300 leading-relaxed">{step.summary}</p>
        <div className="mt-1.5 text-[10px] font-mono text-cyan-300/90">{step.keyHint}</div>

        <div className="mt-2.5 pt-2 border-t border-zinc-800/80 flex items-center justify-between gap-2">
          <button
            type="button"
            data-testid="tutorial-skip-btn"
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
      </section>
    </div>
  );
};
