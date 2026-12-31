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

/**
 * 20 authentic Traditional Chinese aviation & aerospace trivia facts displayed
 * on the boot/loading splash without numeric counters.
 */
export const BOOT_AVIATION_TRIVIA: readonly string[] = [
  '穿過音障時的白色圓錐雲並不是「音爆本身」，而是局部氣流急劇降壓冷卻形成的普朗特－格勞厄脫凝結雲錐。',
  '超音速巡航（Supercruise）指的是戰機不必開啟耗油的後燃器，就能長期維持超過音速的飛行速度，代表機型如 F-22 與協和號。',
  'SR-71 黑鳥偵察機在地面時刻意保留鈦合金蒙皮伸縮縫，因此停在停機坪會輕微漏油，直到 3 馬赫氣動加熱膨脹後才會完全密封。',
  '美國 X-15 火箭試驗機曾創下 6.72 馬赫（時速超過 7,200 公里）與 107.9 公里的飛行紀錄，其飛行員獲頒宇航員之翼勳章。',
  '概念中的高超音速飛行器 SR-72 採用渦輪與超燃衝壓複合循環引擎，目標是在高空突破 6 馬赫並於一小時內飛越各大洲。',
  '協和號超音速客機在 2 馬赫巡航時，機體受空氣摩擦高溫加熱，整架飛機的長度會比在地面上拉長約 15 至 25 公分。',
  '飛機貼近跑道或海面（高度小於翼展）時會進入「地面效應」，翼尖渦流被地面抑制使阻力降低、升力增加，降落時容易飄浮滑行。',
  '高空結冰不一定只發生在暴風雪裡，只要飛進 -15°C 至 0°C 的過冷水滴雲層，幾分鐘內機翼前緣就可能結出改變氣動外型的厚冰。',
  '噴射尾焰中一格格發亮的「馬赫鑽石」，是超音速廢氣與外界氣壓不平衡，在噴口後方反覆產生膨脹波與斜激波所形成的駐波光環。',
  'F-16 與 F/A-18 的機翼前緣「邊條（LEX）」能在大迎角飛行時拉出穩定渦流，延緩機翼氣流分離，讓戰機維持高機動性。',
  '早期噴射機的機身在跨音速區阻力暴增，工程師發現把機身中段「收腰」成可樂瓶形狀（面積律），竟能大幅減少波阻。',
  '戰機的「失速」與飛得慢沒有絕對關係，真正原因是機翼迎角過大導致氣流剝離；即使時速 800 公里，只要迎角超過臨界值同樣會失速。',
  '向量推力（TVC）噴口能直接偏轉引擎廢氣方向，使戰機在速度極低、傳統尾翼幾乎失去效用的情況下，依然能靈活控制俯仰與偏航。',
  '飛翼轟炸機（如 B-2）沒有垂直尾翼，只能靠翼尖兩側可開合的「阻力方向舵」與飛控電腦每秒數百次的微調，才能穩定直線飛行。',
  '高空中越往平流層攀升空氣越稀薄，真實空速（TAS）可能已經很高，但儀表空速（IAS）仍偏低，這正是「棺材角」操作的挑戰所在。',
  '民航客機降落後開啟的「反推力」其實只改變旁通冷氣流的噴射方向，並不會讓渦輪引擎本身倒轉。',
  '後燃器（加力燃燒室）直接將燃油噴入高溫廢氣中二次燃燒，能瞬間提升約 40% 至 60% 的推力，但耗油量也會倍增數倍。',
  'X-15 在超過 50 公里高的稀薄大氣邊緣幾乎沒有空氣舵效，必須仰賴機鼻與翼尖的冷氮氣反應控制推進器（RCS）維持姿態。',
  '所謂航空「黑盒子」其實是鮮豔的國際橘紅色，外殼還附有反光條，目的是在墜毀現場或深海中能被搜救人員第一眼辨識出來。',
  '對流層頂的高度隨緯度變化，赤道附近可達 17 公里而兩極僅約 8 公里；客機通常巡航於平流層底部，以避開多數雷雨對流雲。',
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

/**
 * Generates a shuffled index cycle covering every tip once without repeating,
 * and avoiding placing `avoidFirstIndex` at index 0 across cycle boundaries.
 */
export function createNonRepeatingTipDeck(
  totalTips: number,
  avoidFirstIndex: number = -1,
  rng: () => number = Math.random
): number[] {
  const n = Math.max(0, Math.floor(totalTips));
  if (n === 0) return [];
  if (n === 1) return [0];

  const deck = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const r = Math.max(0, Math.min(0.999999999, rng()));
    const j = Math.floor(r * (i + 1));
    const tmp = deck[i];
    deck[i] = deck[j];
    deck[j] = tmp;
  }
  if (deck[0] === avoidFirstIndex) {
    const swapIdx = 1 + Math.floor(Math.max(0, Math.min(0.999999999, rng())) * (n - 1));
    const tmp = deck[0];
    deck[0] = deck[swapIdx];
    deck[swapIdx] = tmp;
  }
  return deck;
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
