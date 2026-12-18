export interface BootBridgeWindow extends Window {
  __setBootProgress?: (percent: number, statusText?: string) => void;
  __finishFlightBootSplash?: () => void;
  __reportBootError?: (reason: string, detail?: string) => boolean;
}

export interface BootMilestoneDef {
  percent: number;
  label: string;
}

export const BOOT_MILESTONES: readonly BootMilestoneDef[] = [
  { percent: 5, label: '啟動畫面與基礎 DOM 就緒' },
  { percent: 11, label: '儲存狀態、畫質預設與環境金鑰就緒' },
  { percent: 15, label: 'React 根元件與錯誤邊界掛載' },
  { percent: 22, label: 'HUD 儀表板、更多選單與新手教學模組就緒' },
  { percent: 28, label: '操控介面、目的地指示器與自動駕駛就緒' },
  { percent: 36, label: 'WebGL 渲染器、相機與反射環境建立完成' },
  { percent: 42, label: '場景光影與大氣散射天空建立完成' },
  { percent: 50, label: '飛行物理引擎與高程採樣模組就緒' },
  { percent: 56, label: '飛機模型、座艙與尾焰特效系統完成' },
  { percent: 64, label: '3D 地球球體與全球雲層材質建立完成' },
  { percent: 70, label: '地形網格、跑道與天氣系統初始化完成' },
  { percent: 78, label: '空域雷達目標與地圖圖資設定完成' },
  { percent: 84, label: '背景非同步圖資與小地圖串流啟動' },
  { percent: 95, label: '著色器／材質編譯完成，等待首幀繪製' },
  { percent: 98, label: '確認畫面幀率穩定中...' },
  { percent: 100, label: '首幀繪製完成 · READY FOR TAKEOFF' },
];

export interface BootSmoothState {
  targetPercent: number;
  displayedPercent: number;
  finishRequested: boolean;
  finished: boolean;
  failed: boolean;
}

export interface BootSmoothStepResult {
  nextDisplayed: number;
  displayInt: number;
  reached100: boolean;
}

export const BOOT_FLIGHT_TIPS: readonly string[] = [
  '戰術脫離：遭遇飛彈鎖定時點擊「熱焰」釋放干擾彈，並配合高 G 滾轉機動脫離鎖定',
  '起降時機：起飛離地後儘快收起起落架（G）降阻；進場低於 220 節時放輪並分級展開襟翼（F）',
  '地形遮蔽：貼近山谷低空飛行可利用地形遮蔽降低雷達曝露，並感受真實地形起伏與地表效應',
  '氣動熱效應：高馬赫數與低空超音速衝刺會觸發機體氣動加熱與穿音速凝結雲錐，注意過載控制',
  '雷達縮放：點擊左上角戰術雷達或展開小地圖，可切換顯示範圍並即時掌握目標與機場跑道方位',
  '自動駕駛：開啟「自駕」面板可切換航向、高度與速度保持（HDG/ALT/SPD），動桿或油門即可手動接管',
  '進場減速：速度過快時開啟右側「減速」空氣煞車板，接地後搭配輪煞車（B）或反推力（Y）縮短滑跑',
  '視角切換：拖曳畫面可 360° 環視戰機，雙指捏合縮放距離，切換座艙模式可體驗準直 HUD 抬頭顯示器',
  '結冰防護：穿越雷雨或高空濃雲可能導致機翼結冰降低升力，記得開啟「防冰（I）」維持氣動穩定',
  '背景串流：全球公開衛星圖磚、高程 DEM 與 3D 建築於背景非同步載入，免金鑰即可全球機場起降',
];

export function advanceBootMilestone(
  currentPercent: number,
  nextPercent: number
): number {
  const safeCurrent = Number.isFinite(currentPercent)
    ? Math.max(0, Math.min(100, currentPercent))
    : 0;
  if (!Number.isFinite(nextPercent)) return safeCurrent;
  const clampedNext = Math.max(0, Math.min(100, nextPercent));
  return Math.max(safeCurrent, clampedNext);
}

/**
 * Pure frame-by-frame smooth progress interpolator (no jumping/skipping).
 * Advances `displayedPercent` smoothly toward `targetPercent` based on frame `dtMs`,
 * clamping per-frame delta so numbers flow continuously without skipping stages.
 */
export function stepSmoothBootProgress(
  state: BootSmoothState,
  dtMs: number
): BootSmoothStepResult {
  const target = Math.max(0, Math.min(100, state.targetPercent));
  const current = Math.max(0, Math.min(target, state.displayedPercent));
  if (state.failed) {
    const frozenInt = Math.max(0, Math.min(100, Math.round(current)));
    return { nextDisplayed: current, displayInt: frozenInt, reached100: false };
  }

  const clampedDtSec = Number.isFinite(dtMs)
    ? Math.max(0, Math.min(0.05, dtMs / 1000))
    : 0;
  const gap = Math.max(0, target - current);

  let nextDisplayed = current;
  if (gap <= 0.04) {
    nextDisplayed = target;
  } else if (clampedDtSec > 0) {
    const easeDelta = gap * (1 - Math.exp(-clampedDtSec * 12.0));
    const minDelta = Math.min(gap, 28 * clampedDtSec);
    const maxDelta = Math.min(3.2, 115 * clampedDtSec);
    const step = Math.min(gap, Math.min(maxDelta, Math.max(minDelta, easeDelta)));
    nextDisplayed = current + step;
  }

  const displayInt = Math.max(0, Math.min(100, Math.round(nextDisplayed)));
  const reached100 =
    !state.failed &&
    state.finishRequested &&
    target >= 100 &&
    nextDisplayed >= 99.95;

  return {
    nextDisplayed: reached100 ? 100 : nextDisplayed,
    displayInt: reached100 ? 100 : displayInt,
    reached100,
  };
}

export function pickNextNonRepeatingTip(
  currentIndex: number,
  totalTips: number,
  randomValue: number = Math.random()
): number {
  if (totalTips <= 1) return 0;
  const safeCurrent =
    ((Math.floor(currentIndex) % totalTips) + totalTips) % totalTips;
  const clampedRand = Math.max(0, Math.min(0.999999999, randomValue));
  const offset = 1 + Math.floor(clampedRand * (totalTips - 1));
  return (safeCurrent + offset) % totalTips;
}

export interface BootSmoothnessGateOptions {
  isSoftwareGl?: boolean;
  minStableFrames?: number;
  maxFrameMs?: number;
  minWindowAvgFps?: number;
  fallbackTimeoutMs?: number;
}

export interface BootSmoothnessSample {
  ready: boolean;
  reason: 'smooth' | 'timeout' | 'pending';
  consecutiveSmoothFrames: number;
  windowAvgFps: number;
  elapsedMs: number;
}

export interface BootSmoothnessGate {
  sampleFrame: (nowMs: number) => BootSmoothnessSample;
  isTimedOut: (nowMs: number) => boolean;
}

/**
 * Gates boot splash dismissal on a short real frame-time stability window
 * (consecutive frames within frame budget + healthy average FPS), backed by
 * a bounded fallback timeout so low-end / software-WebGL devices never hang.
 */
export function createBootSmoothnessGate(
  options?: BootSmoothnessGateOptions
): BootSmoothnessGate {
  const isSoftwareGl = Boolean(options?.isSoftwareGl);
  const minStableFrames = Math.max(
    1,
    Math.round(options?.minStableFrames ?? (isSoftwareGl ? 2 : 4))
  );
  const maxFrameMs = Math.max(
    16,
    options?.maxFrameMs ?? (isSoftwareGl ? 130 : 36)
  );
  const minWindowAvgFps = Math.max(
    5,
    options?.minWindowAvgFps ?? (isSoftwareGl ? 8 : 28)
  );
  const fallbackTimeoutMs = Math.max(
    200,
    options?.fallbackTimeoutMs ?? (isSoftwareGl ? 900 : 1800)
  );

  let startMs: number | null = null;
  let prevMs: number | null = null;
  let consecutiveSmoothFrames = 0;
  const recentDtMs: number[] = [];

  const isTimedOut = (nowMs: number): boolean => {
    if (startMs === null) return false;
    return Math.max(0, nowMs - startMs) >= fallbackTimeoutMs;
  };

  const sampleFrame = (nowMs: number): BootSmoothnessSample => {
    const safeNow = Number.isFinite(nowMs) ? nowMs : 0;
    if (startMs === null || prevMs === null) {
      startMs = safeNow;
      prevMs = safeNow;
      return {
        ready: false,
        reason: 'pending',
        consecutiveSmoothFrames: 0,
        windowAvgFps: 0,
        elapsedMs: 0,
      };
    }

    const dtMs = Math.max(0.5, safeNow - prevMs);
    prevMs = safeNow;
    const elapsedMs = Math.max(0, safeNow - startMs);

    recentDtMs.push(dtMs);
    if (recentDtMs.length > minStableFrames) {
      recentDtMs.shift();
    }

    if (dtMs <= maxFrameMs) {
      consecutiveSmoothFrames++;
    } else {
      consecutiveSmoothFrames = 0;
    }

    const sumDtMs = recentDtMs.reduce((acc, v) => acc + v, 0);
    const windowAvgFps =
      sumDtMs > 0 ? (recentDtMs.length * 1000) / sumDtMs : 0;

    if (
      consecutiveSmoothFrames >= minStableFrames &&
      windowAvgFps >= minWindowAvgFps
    ) {
      return {
        ready: true,
        reason: 'smooth',
        consecutiveSmoothFrames,
        windowAvgFps,
        elapsedMs,
      };
    }

    if (elapsedMs >= fallbackTimeoutMs) {
      return {
        ready: true,
        reason: 'timeout',
        consecutiveSmoothFrames,
        windowAvgFps,
        elapsedMs,
      };
    }

    return {
      ready: false,
      reason: 'pending',
      consecutiveSmoothFrames,
      windowAvgFps,
      elapsedMs,
    };
  };

  return { sampleFrame, isTimedOut };
}

export function scheduleSmoothBootFinish(
  onReady: (reason: 'smooth' | 'timeout') => void,
  options?: BootSmoothnessGateOptions
): () => void {
  if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') {
    onReady('smooth');
    return () => {};
  }

  const gate = createBootSmoothnessGate(options);
  const fallbackMs = Math.max(
    200,
    options?.fallbackTimeoutMs ?? (options?.isSoftwareGl ? 900 : 1800)
  );
  let settled = false;
  let rafId = 0;
  let timerId = 0;

  const complete = (reason: 'smooth' | 'timeout') => {
    if (settled) return;
    settled = true;
    if (rafId) window.cancelAnimationFrame(rafId);
    if (timerId) window.clearTimeout(timerId);
    onReady(reason);
  };

  const step = (now: number) => {
    if (settled) return;
    const res = gate.sampleFrame(now);
    if (res.ready) {
      complete(res.reason === 'timeout' ? 'timeout' : 'smooth');
      return;
    }
    rafId = window.requestAnimationFrame(step);
  };

  rafId = window.requestAnimationFrame(step);
  timerId = window.setTimeout(() => complete('timeout'), fallbackMs + 60);

  return () => {
    settled = true;
    if (rafId) window.cancelAnimationFrame(rafId);
    if (timerId) window.clearTimeout(timerId);
  };
}

export function reportBootMilestone(percent: number, statusText: string): void {
  if (typeof window === 'undefined') return;
  (window as BootBridgeWindow).__setBootProgress?.(percent, statusText);
}

export function reportBootError(reason: string, detail?: string): boolean {
  if (typeof window === 'undefined') return false;
  const reporter = (window as BootBridgeWindow).__reportBootError;
  if (typeof reporter === 'function') {
    return Boolean(reporter(reason, detail));
  }
  return false;
}

export function finishBootSplash(): void {
  if (typeof window === 'undefined') return;
  (window as BootBridgeWindow).__finishFlightBootSplash?.();
}
