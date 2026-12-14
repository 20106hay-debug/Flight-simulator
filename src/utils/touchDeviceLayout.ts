export type TouchDevicePresetId =
  | 'auto'
  | 'ipad'
  | 'ikko_mindone'
  | 'phone_landscape'
  | 'phone_portrait';

export type ResolvedTouchDeviceKind =
  | 'desktop'
  | 'ipad'
  | 'ikko_mindone'
  | 'phone_landscape'
  | 'phone_portrait';

export interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface TouchDevicePresetMeta {
  id: TouchDevicePresetId;
  label: string;
  shortLabel: string;
  description: string;
  simulatedWidth: number;
  simulatedHeight: number;
  aspectLabel: string;
}

export interface TouchLayoutMetrics {
  deviceKind: ResolvedTouchDeviceKind;
  presetId: TouchDevicePresetId;
  isSimulated: boolean;
  isCompactSquare: boolean;
  isDesktopFullDeck: boolean;
  viewportWidth: number;
  viewportHeight: number;
  frameWidth: number;
  frameHeight: number;
  frameScale: number;
  /** Ergonomic margin from horizontal viewport edges (px, excluding safe area) */
  edgeMarginX: number;
  /** Ergonomic margin from bottom viewport edge (px, excluding safe area) */
  edgeMarginBottom: number;
  /** Left joystick diameter (px) */
  joystickSize: number;
  /** Left joystick inner knob diameter (px) */
  joystickKnobSize: number;
  /** Rudder pedal button min height (px) */
  rudderMinHeight: number;
  /** Rudder horizontal padding (px) */
  rudderPadX: number;
  /** Rudder font size (px) */
  rudderFontSize: number;
  /** Right vertical throttle track width (px) */
  throttleWidth: number;
  /** Right vertical throttle track height (px) */
  throttleHeight: number;
  /** GUN / MSL circular button diameter (px) */
  weaponButtonSize: number;
  /** Utility button column width (目標 / 減速 / 熱焰) (px) */
  utilityColWidth: number;
  /** Utility button min height (px) */
  utilityMinHeight: number;
  /** Utility button font size (px) */
  utilityFontSize: number;
  /** Detent preset pills font size (px) */
  detentFontSize: number;
  /** Center bottom flight bar layout behavior */
  centerBarWrap: boolean;
  centerBarMaxWidth: number;
  centerBarMinBtnHeight: number;
  centerBarPadX: number;
  centerBarFontSize: number;
  centerBarGap: number;
  centerBarOffsetX: number;
  /** Max popover width/height inside simulated or real frame */
  moreMenuWidth: number;
  moreMenuMaxHeight: number;
}

export const TOUCH_DEVICE_PRESETS: ReadonlyArray<TouchDevicePresetMeta> = [
  {
    id: 'auto',
    label: '自動偵測',
    shortLabel: '自動',
    description: '依螢幕比例與安全區自動調整',
    simulatedWidth: 0,
    simulatedHeight: 0,
    aspectLabel: 'AUTO',
  },
  {
    id: 'ipad',
    label: 'iPad (4:3)',
    shortLabel: 'iPad',
    description: '4:3 寬屏平板雙手舒適內縮配置',
    simulatedWidth: 1024,
    simulatedHeight: 768,
    aspectLabel: '4:3 · 1024×768',
  },
  {
    id: 'ikko_mindone',
    label: 'iKKO MindOne',
    shortLabel: 'MindOne',
    description: '緊湊近方形小螢幕防遮擋配置',
    simulatedWidth: 400,
    simulatedHeight: 432,
    aspectLabel: '~1:1 · 400×432',
  },
  {
    id: 'phone_landscape',
    label: '手機橫向',
    shortLabel: '橫屏',
    description: '長條橫向手機低矮油門寬列配置',
    simulatedWidth: 844,
    simulatedHeight: 390,
    aspectLabel: '2.16:1 · 844×390',
  },
  {
    id: 'phone_portrait',
    label: '手機直向',
    shortLabel: '直屏',
    description: '長條直向手機緊湊底欄配置',
    simulatedWidth: 390,
    simulatedHeight: 844,
    aspectLabel: '9:19.5 · 390×844',
  },
];

export const ZERO_SAFE_AREA: SafeAreaInsets = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

export function detectTouchDeviceKind(
  viewportWidth: number,
  viewportHeight: number,
  hasCoarsePointer = false
): ResolvedTouchDeviceKind {
  const w = Math.max(240, viewportWidth || 390);
  const h = Math.max(240, viewportHeight || 844);
  const minSide = Math.min(w, h);
  const maxSide = Math.max(w, h);
  const aspect = w / h;

  // Compact near-square pocket screens (e.g. iKKO MindOne ~400x432 or small 4:5 / 1:1 viewports)
  if (
    (minSide <= 480 && maxSide <= 560 && aspect >= 0.72 && aspect <= 1.38) ||
    (maxSide <= 540 && aspect >= 0.78 && aspect <= 1.28)
  ) {
    return 'ikko_mindone';
  }

  // Full desktop viewport (large screen with fine pointer unless overridden by preview)
  if (w >= 1200 && h >= 641 && !hasCoarsePointer) {
    return 'desktop';
  }

  // Tablet / iPad 4:3 (~0.72..1.48 aspect with >= 600px minor axis)
  if (minSide >= 600 && maxSide >= 760 && aspect >= 0.72 && aspect <= 1.48) {
    return 'ipad';
  }

  // Elongated mobile landscape vs portrait
  if (w > h) {
    return 'phone_landscape';
  }

  return 'phone_portrait';
}

export function computeTouchLayoutMetrics(params: {
  presetId: TouchDevicePresetId;
  viewportWidth: number;
  viewportHeight: number;
  safeArea?: SafeAreaInsets;
  hasCoarsePointer?: boolean;
}): TouchLayoutMetrics {
  const {
    presetId,
    viewportWidth,
    viewportHeight,
    safeArea = ZERO_SAFE_AREA,
    hasCoarsePointer = false,
  } = params;

  const hostW = Math.max(280, viewportWidth || 390);
  const hostH = Math.max(280, viewportHeight || 844);
  const isSimulated = presetId !== 'auto';

  const presetMeta = TOUCH_DEVICE_PRESETS.find((p) => p.id === presetId);
  const effectiveW = isSimulated && presetMeta ? presetMeta.simulatedWidth : hostW;
  const effectiveH = isSimulated && presetMeta ? presetMeta.simulatedHeight : hostH;

  // When simulating a device whose dimensions exceed the current host viewport (e.g., iPad 1024x768 on a 390px phone),
  // scale the preview frame smoothly so the entire simulated device bezel stays visible inside the host screen.
  const availW = Math.max(220, hostW - 24);
  const availH = Math.max(220, hostH - 44);
  const frameScale = isSimulated
    ? clampNumber(Math.min(1, availW / effectiveW, availH / effectiveH), 0.34, 1)
    : 1;

  const deviceKind: ResolvedTouchDeviceKind =
    presetId === 'auto'
      ? detectTouchDeviceKind(effectiveW, effectiveH, hasCoarsePointer)
      : presetId;

  const effectiveSafeLeft = isSimulated ? 0 : Math.max(0, safeArea.left);
  const effectiveSafeRight = isSimulated ? 0 : Math.max(0, safeArea.right);
  const effectiveSafeBottom = isSimulated ? 0 : Math.max(0, safeArea.bottom);

  if (deviceKind === 'desktop') {
    return {
      deviceKind,
      presetId,
      isSimulated,
      isCompactSquare: false,
      isDesktopFullDeck: true,
      viewportWidth: effectiveW,
      viewportHeight: effectiveH,
      frameWidth: effectiveW,
      frameHeight: effectiveH,
      frameScale,
      edgeMarginX: 16,
      edgeMarginBottom: 16,
      joystickSize: 144,
      joystickKnobSize: 56,
      rudderMinHeight: 32,
      rudderPadX: 10,
      rudderFontSize: 10,
      throttleWidth: 56,
      throttleHeight: 192,
      weaponButtonSize: 64,
      utilityColWidth: 74,
      utilityMinHeight: 28,
      utilityFontSize: 10,
      detentFontSize: 9,
      centerBarWrap: false,
      centerBarMaxWidth: Math.max(360, effectiveW - 440),
      centerBarMinBtnHeight: 32,
      centerBarPadX: 8,
      centerBarFontSize: 10,
      centerBarGap: 6,
      centerBarOffsetX: 0,
      moreMenuWidth: 340,
      moreMenuMaxHeight: Math.max(260, effectiveH - 120),
    };
  }

  if (deviceKind === 'ipad') {
    const edgeMarginX = clampNumber(Math.round(effectiveW * 0.028), 20, 34);
    const edgeMarginBottom = clampNumber(Math.round(effectiveH * 0.022), 14, 24);
    const joystickSize = clampNumber(Math.round(Math.min(effectiveW, effectiveH) * 0.16), 112, 136);
    const throttleHeight = clampNumber(Math.round(effectiveH * 0.2), 136, 168);
    // Reserve generous room for left thumb cluster & right weapon/throttle cluster
    const reservedSides = edgeMarginX * 2 + effectiveSafeLeft + effectiveSafeRight + joystickSize + 240;
    const centerBarMaxWidth = Math.max(280, effectiveW - reservedSides);

    return {
      deviceKind,
      presetId,
      isSimulated,
      isCompactSquare: false,
      isDesktopFullDeck: false,
      viewportWidth: effectiveW,
      viewportHeight: effectiveH,
      frameWidth: effectiveW,
      frameHeight: effectiveH,
      frameScale,
      edgeMarginX,
      edgeMarginBottom,
      joystickSize,
      joystickKnobSize: Math.round(joystickSize * 0.4),
      rudderMinHeight: 34,
      rudderPadX: 10,
      rudderFontSize: 10,
      throttleWidth: 48,
      throttleHeight,
      weaponButtonSize: 52,
      utilityColWidth: 64,
      utilityMinHeight: 30,
      utilityFontSize: 10,
      detentFontSize: 9,
      centerBarWrap: false,
      centerBarMaxWidth,
      centerBarMinBtnHeight: 36,
      centerBarPadX: 10,
      centerBarFontSize: 11,
      centerBarGap: 6,
      centerBarOffsetX: 0,
      moreMenuWidth: 360,
      moreMenuMaxHeight: Math.max(260, effectiveH - 130),
    };
  }

  if (deviceKind === 'ikko_mindone') {
    // Near-square compact screen (~360..460 x ~380..480)
    // Maximize unobstructed center HUD & prevent horizontal overlap between left joystick, center bar, and right combat/throttle
    const edgeMarginX = 6;
    const edgeMarginBottom = 6;
    const joystickSize = clampNumber(Math.round(effectiveW * 0.185), 68, 82);
    const throttleHeight = clampNumber(Math.round(effectiveH * 0.21), 82, 98);
    const weaponButtonSize = 36;
    const utilityColWidth = 44;
    const throttleWidth = 34;

    // Estimate exact horizontal footprints so center bar stays strictly inside clear center gap
    const leftClusterWidth = joystickSize + 10;
    const rightClusterWidth = utilityColWidth + weaponButtonSize + throttleWidth + 40; // utility + weapons + detents + throttle + gaps
    const availableCenter = Math.max(
      118,
      effectiveW - edgeMarginX * 2 - effectiveSafeLeft - effectiveSafeRight - leftClusterWidth - rightClusterWidth - 10
    );
    const centerBarMaxWidth = clampNumber(availableCenter, 118, 152);
    const centerBarOffsetX = Math.round((leftClusterWidth - rightClusterWidth) * 0.35);

    return {
      deviceKind,
      presetId,
      isSimulated,
      isCompactSquare: true,
      isDesktopFullDeck: false,
      viewportWidth: effectiveW,
      viewportHeight: effectiveH,
      frameWidth: effectiveW,
      frameHeight: effectiveH,
      frameScale,
      edgeMarginX,
      edgeMarginBottom,
      joystickSize,
      joystickKnobSize: Math.round(joystickSize * 0.44),
      rudderMinHeight: 24,
      rudderPadX: 5,
      rudderFontSize: 8.5,
      throttleWidth,
      throttleHeight,
      weaponButtonSize,
      utilityColWidth,
      utilityMinHeight: 22,
      utilityFontSize: 8,
      detentFontSize: 7.5,
      centerBarWrap: true,
      centerBarMaxWidth,
      centerBarMinBtnHeight: 26,
      centerBarPadX: 5,
      centerBarFontSize: 8.5,
      centerBarGap: 3,
      centerBarOffsetX,
      moreMenuWidth: Math.min(296, effectiveW - 18),
      moreMenuMaxHeight: Math.max(200, effectiveH - 94),
    };
  }

  if (deviceKind === 'phone_landscape') {
    const edgeMarginX = clampNumber(Math.round(effectiveW * 0.016), 10, 18);
    const edgeMarginBottom = 8;
    const joystickSize = clampNumber(Math.round(effectiveH * 0.24), 84, 108);
    const throttleHeight = clampNumber(Math.round(effectiveH * 0.25), 90, 118);
    const weaponButtonSize = clampNumber(Math.round(effectiveH * 0.115), 42, 48);
    const utilityColWidth = 54;
    const throttleWidth = 42;
    const leftClusterWidth = joystickSize + 14;
    const rightClusterWidth = utilityColWidth + weaponButtonSize + throttleWidth + 56;
    const centerBarMaxWidth = Math.max(
      220,
      effectiveW - edgeMarginX * 2 - effectiveSafeLeft - effectiveSafeRight - leftClusterWidth - rightClusterWidth - 20
    );

    return {
      deviceKind,
      presetId,
      isSimulated,
      isCompactSquare: false,
      isDesktopFullDeck: false,
      viewportWidth: effectiveW,
      viewportHeight: effectiveH,
      frameWidth: effectiveW,
      frameHeight: effectiveH,
      frameScale,
      edgeMarginX,
      edgeMarginBottom,
      joystickSize,
      joystickKnobSize: Math.round(joystickSize * 0.42),
      rudderMinHeight: 28,
      rudderPadX: 8,
      rudderFontSize: 9.5,
      throttleWidth,
      throttleHeight,
      weaponButtonSize,
      utilityColWidth,
      utilityMinHeight: 26,
      utilityFontSize: 9,
      detentFontSize: 8,
      centerBarWrap: false,
      centerBarMaxWidth,
      centerBarMinBtnHeight: 32,
      centerBarPadX: 8,
      centerBarFontSize: 10,
      centerBarGap: 5,
      centerBarOffsetX: Math.round((leftClusterWidth - rightClusterWidth) * 0.28),
      moreMenuWidth: Math.min(340, effectiveW - 24),
      moreMenuMaxHeight: Math.max(190, effectiveH - 84),
    };
  }

  // Default: phone_portrait
  const edgeMarginX = 6;
  const edgeMarginBottom = 8;
  const joystickSize = clampNumber(Math.round(effectiveW * 0.225), 82, 98);
  const throttleHeight = clampNumber(Math.round(effectiveH * 0.138), 104, 126);
  const weaponButtonSize = clampNumber(Math.round(effectiveW * 0.112), 42, 48);
  const utilityColWidth = 52;
  const throttleWidth = 38;
  const leftClusterWidth = joystickSize + 8;
  const rightClusterWidth = Math.max(utilityColWidth, weaponButtonSize) + throttleWidth + 40;
  const availableCenter = Math.max(
    136,
    effectiveW - edgeMarginX * 2 - effectiveSafeLeft - effectiveSafeRight - leftClusterWidth - rightClusterWidth - 12
  );
  const centerBarMaxWidth = clampNumber(availableCenter, 136, 166);
  const centerBarOffsetX = Math.round((leftClusterWidth - rightClusterWidth) * 0.42);

  return {
    deviceKind: 'phone_portrait',
    presetId,
    isSimulated,
    isCompactSquare: false,
    isDesktopFullDeck: false,
    viewportWidth: effectiveW,
    viewportHeight: effectiveH,
    frameWidth: effectiveW,
    frameHeight: effectiveH,
    frameScale,
    edgeMarginX,
    edgeMarginBottom,
    joystickSize,
    joystickKnobSize: Math.round(joystickSize * 0.45),
    rudderMinHeight: 28,
    rudderPadX: 7,
    rudderFontSize: 9,
    throttleWidth,
    throttleHeight,
    weaponButtonSize,
    utilityColWidth,
    utilityMinHeight: 26,
    utilityFontSize: 8.5,
    detentFontSize: 8,
    centerBarWrap: true,
    centerBarMaxWidth,
    centerBarMinBtnHeight: 30,
    centerBarPadX: 6,
    centerBarFontSize: 9,
    centerBarGap: 4,
    centerBarOffsetX,
    moreMenuWidth: Math.min(320, effectiveW - 20),
    moreMenuMaxHeight: Math.max(240, effectiveH - 110),
  };
}
