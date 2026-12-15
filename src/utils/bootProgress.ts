export interface BootBridgeWindow extends Window {
  __setBootProgress?: (percent: number, statusText?: string) => void;
  __finishFlightBootSplash?: () => void;
  __reportBootError?: (reason: string, detail?: string) => boolean;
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
