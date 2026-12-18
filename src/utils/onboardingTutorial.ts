export const TUTORIAL_COMPLETED_STORAGE_KEY = 'sim_tutorial_completed_v1';

export interface TutorialStepDef {
  id: 'controls_takeoff' | 'free_camera' | 'quality_settings' | 'dest_autopilot';
  stepNumber: number;
  title: string;
  summary: string;
  keyHint: string;
}

export const ONBOARDING_TUTORIAL_STEPS: readonly TutorialStepDef[] = [
  {
    id: 'controls_takeoff',
    stepNumber: 1,
    title: '基本操控與起飛',
    summary:
      '推高右側油門至 MIL/AB，使用左下虛擬搖桿（或 W/S/A/D）控制俯仰與滾轉；離地後按起落架（G）與襟翼（F）收放。',
    keyHint: '油門 + 搖桿 / WASD · G 起落架 · F 襟翼',
  },
  {
    id: 'free_camera',
    stepNumber: 2,
    title: '360° 自由鏡頭與視角',
    summary:
      '在畫面空白處滑動或拖曳即可無限制 360° 自由轉動視角檢視機身與尾焰；可隨時切換 chase / cockpit / orbit / flyby，按「重設鏡頭」或 R 鍵回正。',
    keyHint: '任意拖曳 360° 旋轉 · R / 雙擊回正視角',
  },
  {
    id: 'quality_settings',
    stepNumber: 3,
    title: '畫質設定（AUTO / LOW / MED / HIGH）',
    summary:
      '點擊下方畫質鈕或手機「更多」選單即可即時切換畫質；預設 AUTO 會依裝置與 FPS 自動調節，並附帶地圖網格／快取耗時診斷。',
    keyHint: '更多 / 畫質設定 · 支援即時免重整切換',
  },
  {
    id: 'dest_autopilot',
    stepNumber: 4,
    title: '目的地指向與 AI 自動駕駛',
    summary:
      '在「自駕 AP」上方的目的地欄輸入座標、機場代碼或地標（如 VHHH、台北101），畫面將持續以方向箭頭與距離指引航向，也能一鍵啟動 AI 自動飛往終點。',
    keyHint: '目的地輸入框 / 自駕 AP · 即時方位箭頭導引',
  },
];

export function parseTutorialCompletedFlag(raw: string | null | undefined): boolean {
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'done';
}

export function shouldAutoOpenTutorial(storedFlag: string | null | undefined): boolean {
  return !parseTutorialCompletedFlag(storedFlag);
}

export function clampTutorialStepIndex(index: number, totalSteps: number = ONBOARDING_TUTORIAL_STEPS.length): number {
  if (totalSteps <= 0) return 0;
  if (!Number.isFinite(index)) return 0;
  return Math.max(0, Math.min(totalSteps - 1, Math.floor(index)));
}

export function getNextTutorialStepIndex(
  currentIndex: number,
  totalSteps: number = ONBOARDING_TUTORIAL_STEPS.length
): { nextIndex: number; completed: boolean } {
  const clamped = clampTutorialStepIndex(currentIndex, totalSteps);
  if (clamped >= totalSteps - 1) {
    return { nextIndex: clamped, completed: true };
  }
  return { nextIndex: clamped + 1, completed: false };
}
