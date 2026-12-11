export interface FloatingWindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
  compact: boolean;
}

export interface FloatingWindowBounds {
  viewportWidth: number;
  viewportHeight: number;
  minWidth: number;
  minHeight: number;
  maxWidth: number;
  maxHeight: number;
  margin?: number;
  snapThreshold?: number;
}

export interface FloatingWindowSize {
  width: number;
  height: number;
}

export type FloatingResizeCorner = 'bottom-right' | 'bottom-left';

const DEFAULT_MARGIN = 10;
const DEFAULT_SNAP_THRESHOLD = 22;

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

export function clampFloatingWindowRect(
  rect: FloatingWindowRect,
  bounds: FloatingWindowBounds
): FloatingWindowRect {
  const margin = Math.max(0, finiteOr(bounds.margin ?? DEFAULT_MARGIN, DEFAULT_MARGIN));
  const vw = Math.max(120, finiteOr(bounds.viewportWidth, 1280));
  const vh = Math.max(120, finiteOr(bounds.viewportHeight, 720));

  const availW = Math.max(80, vw - margin * 2);
  const availH = Math.max(80, vh - margin * 2);

  const minW = Math.min(availW, Math.max(80, finiteOr(bounds.minWidth, 180)));
  const maxW = Math.max(minW, Math.min(availW, finiteOr(bounds.maxWidth, availW)));
  const minH = Math.min(availH, Math.max(64, finiteOr(bounds.minHeight, 120)));
  const maxH = Math.max(minH, Math.min(availH, finiteOr(bounds.maxHeight, availH)));

  const width = Math.round(Math.min(maxW, Math.max(minW, finiteOr(rect.width, minW))));
  const height = Math.round(Math.min(maxH, Math.max(minH, finiteOr(rect.height, minH))));

  const maxX = Math.max(margin, vw - width - margin);
  const maxY = Math.max(margin, vh - height - margin);

  const x = Math.round(Math.min(maxX, Math.max(margin, finiteOr(rect.x, margin))));
  const y = Math.round(Math.min(maxY, Math.max(margin, finiteOr(rect.y, margin))));

  return {
    x,
    y,
    width,
    height,
    compact: Boolean(rect.compact),
  };
}

export function snapFloatingWindowToEdges(
  rect: FloatingWindowRect,
  bounds: FloatingWindowBounds
): FloatingWindowRect {
  const clamped = clampFloatingWindowRect(rect, bounds);
  const margin = Math.max(0, finiteOr(bounds.margin ?? DEFAULT_MARGIN, DEFAULT_MARGIN));
  const snapThreshold = Math.max(0, finiteOr(bounds.snapThreshold ?? DEFAULT_SNAP_THRESHOLD, DEFAULT_SNAP_THRESHOLD));
  const vw = Math.max(120, finiteOr(bounds.viewportWidth, 1280));
  const vh = Math.max(120, finiteOr(bounds.viewportHeight, 720));

  let { x, y } = clamped;
  const distLeft = x - margin;
  const distRight = (vw - margin) - (x + clamped.width);
  if (distLeft <= snapThreshold && distLeft <= distRight) {
    x = margin;
  } else if (distRight <= snapThreshold) {
    x = vw - margin - clamped.width;
  }

  const distTop = y - margin;
  const distBottom = (vh - margin) - (y + clamped.height);
  if (distTop <= snapThreshold && distTop <= distBottom) {
    y = margin;
  } else if (distBottom <= snapThreshold) {
    y = vh - margin - clamped.height;
  }

  return clampFloatingWindowRect({ ...clamped, x, y }, bounds);
}

export function toggleCompactWindowSize(
  rect: FloatingWindowRect,
  compactSize: FloatingWindowSize,
  standardSize: FloatingWindowSize,
  bounds: FloatingWindowBounds
): FloatingWindowRect {
  const nextCompact = !rect.compact;
  const target = nextCompact ? compactSize : standardSize;
  const vw = Math.max(120, finiteOr(bounds.viewportWidth, 1280));
  const vh = Math.max(120, finiteOr(bounds.viewportHeight, 720));

  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const anchorRight = centerX > vw * 0.55;
  const anchorBottom = centerY > vh * 0.55;

  const nextX = anchorRight ? rect.x + rect.width - target.width : rect.x;
  const nextY = anchorBottom ? rect.y + rect.height - target.height : rect.y;

  return snapFloatingWindowToEdges(
    {
      x: nextX,
      y: nextY,
      width: target.width,
      height: target.height,
      compact: nextCompact,
    },
    bounds
  );
}

export function computePinchResizeRect(
  startRect: FloatingWindowRect,
  startDistance: number,
  currentDistance: number,
  bounds: FloatingWindowBounds
): FloatingWindowRect {
  const safeStart = Math.max(16, finiteOr(startDistance, 16));
  const safeCurrent = Math.max(16, finiteOr(currentDistance, safeStart));
  const ratio = Math.min(2.4, Math.max(0.45, safeCurrent / safeStart));

  const rawWidth = startRect.width * ratio;
  const rawHeight = startRect.height * ratio;

  const prelim = clampFloatingWindowRect(
    {
      ...startRect,
      width: rawWidth,
      height: rawHeight,
    },
    bounds
  );

  const centerX = startRect.x + startRect.width / 2;
  const centerY = startRect.y + startRect.height / 2;

  return clampFloatingWindowRect(
    {
      x: centerX - prelim.width / 2,
      y: centerY - prelim.height / 2,
      width: prelim.width,
      height: prelim.height,
      compact: prelim.width <= bounds.minWidth + 28 && prelim.height <= bounds.minHeight + 28,
    },
    bounds
  );
}

export function computeCornerResizeRect(
  startRect: FloatingWindowRect,
  corner: FloatingResizeCorner,
  dx: number,
  dy: number,
  bounds: FloatingWindowBounds
): FloatingWindowRect {
  const margin = Math.max(0, finiteOr(bounds.margin ?? DEFAULT_MARGIN, DEFAULT_MARGIN));
  const vw = Math.max(120, finiteOr(bounds.viewportWidth, 1280));
  const vh = Math.max(120, finiteOr(bounds.viewportHeight, 720));

  const availW = Math.max(80, vw - margin * 2);
  const availH = Math.max(80, vh - margin * 2);

  const minW = Math.min(availW, Math.max(80, finiteOr(bounds.minWidth, 180)));
  const minH = Math.min(availH, Math.max(64, finiteOr(bounds.minHeight, 120)));

  const safeMaxH = Math.max(minH, Math.min(bounds.maxHeight, vh - margin - startRect.y));
  const nextHeight = Math.round(Math.min(safeMaxH, Math.max(minH, startRect.height + dy)));

  if (corner === 'bottom-right') {
    const safeMaxW = Math.max(minW, Math.min(bounds.maxWidth, vw - margin - startRect.x));
    const nextWidth = Math.round(Math.min(safeMaxW, Math.max(minW, startRect.width + dx)));
    return clampFloatingWindowRect(
      {
        x: startRect.x,
        y: startRect.y,
        width: nextWidth,
        height: nextHeight,
        compact: nextWidth <= minW + 24 && nextHeight <= minH + 24,
      },
      bounds
    );
  }

  const rightEdge = startRect.x + startRect.width;
  const safeMaxW = Math.max(minW, Math.min(bounds.maxWidth, rightEdge - margin));
  const nextWidth = Math.round(Math.min(safeMaxW, Math.max(minW, startRect.width - dx)));
  const nextX = rightEdge - nextWidth;

  return clampFloatingWindowRect(
    {
      x: nextX,
      y: startRect.y,
      width: nextWidth,
      height: nextHeight,
      compact: nextWidth <= minW + 24 && nextHeight <= minH + 24,
    },
    bounds
  );
}

export function loadFloatingWindowState(
  storageKey: string,
  fallbackRect: FloatingWindowRect,
  bounds: FloatingWindowBounds
): FloatingWindowRect {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return clampFloatingWindowRect(fallbackRect, bounds);
    }
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) {
      return clampFloatingWindowRect(fallbackRect, bounds);
    }
    const parsed = JSON.parse(raw) as Partial<FloatingWindowRect>;
    if (
      typeof parsed.x !== 'number' ||
      typeof parsed.y !== 'number' ||
      typeof parsed.width !== 'number' ||
      typeof parsed.height !== 'number'
    ) {
      return clampFloatingWindowRect(fallbackRect, bounds);
    }
    return clampFloatingWindowRect(
      {
        x: parsed.x,
        y: parsed.y,
        width: parsed.width,
        height: parsed.height,
        compact: Boolean(parsed.compact),
      },
      bounds
    );
  } catch {
    return clampFloatingWindowRect(fallbackRect, bounds);
  }
}

export function saveFloatingWindowState(storageKey: string, rect: FloatingWindowRect): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(
      storageKey,
      JSON.stringify({
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
        compact: Boolean(rect.compact),
      })
    );
  } catch {
    // Ignore quota or storage restriction errors cleanly.
  }
}

export interface ViewportSizeInput {
  width: number;
  height: number;
}

export function floatingWindowRectsOverlap(
  a: Pick<FloatingWindowRect, 'x' | 'y' | 'width' | 'height'>,
  b: Pick<FloatingWindowRect, 'x' | 'y' | 'width' | 'height'>,
  padding = 0
): boolean {
  const pad = Math.max(0, finiteOr(padding, 0));
  return !(
    a.x + a.width + pad <= b.x ||
    b.x + b.width + pad <= a.x ||
    a.y + a.height + pad <= b.y ||
    b.y + b.height + pad <= a.y
  );
}

export function resolveDefaultAutopilotRect(vp: ViewportSizeInput): FloatingWindowRect {
  const vw = Math.max(280, finiteOr(vp.width, 1280));
  const vh = Math.max(240, finiteOr(vp.height, 720));

  if (vh <= 640) {
    const w = Math.min(296, Math.max(268, vw - 20));
    const h = Math.min(248, Math.max(180, vh - 140));
    return {
      x: Math.max(10, vw - w - 12),
      y: 52,
      width: w,
      height: h,
      compact: false,
    };
  }

  if (vw < 768) {
    const w = Math.min(310, Math.max(268, vw - 20));
    const h = Math.min(350, Math.max(210, vh - 490));
    return {
      x: Math.max(10, vw - w - 10),
      y: 246,
      width: w,
      height: h,
      compact: false,
    };
  }

  const w = 342;
  const h = Math.min(540, Math.max(240, vh - 200));
  return {
    x: Math.max(10, vw - w - 14),
    y: 96,
    width: w,
    height: h,
    compact: false,
  };
}

export function resolveDefaultMinimapRect(vp: ViewportSizeInput): FloatingWindowRect {
  const vw = Math.max(280, finiteOr(vp.width, 1280));
  const vh = Math.max(240, finiteOr(vp.height, 720));

  if (vh <= 640) {
    const ap = resolveDefaultAutopilotRect(vp);
    const w = 226;
    const h = Math.min(196, Math.max(168, vh - 140));
    const x = Math.max(10, Math.min(Math.round(vw * 0.5) - Math.round(w * 0.5), ap.x - w - 12));
    return {
      x,
      y: 56,
      width: w,
      height: h,
      compact: false,
    };
  }

  if (vw < 768) {
    const w = Math.min(236, Math.max(200, vw - 154));
    return {
      x: Math.round((vw - w) * 0.5),
      y: 246,
      width: w,
      height: 208,
      compact: false,
    };
  }

  const ap = resolveDefaultAutopilotRect(vp);
  const w = vw >= 1120 ? 304 : 272;
  const h = Math.min(286, Math.max(196, vh - 200));
  const desktopHudClearX = 362;
  const sideBySideX = ap.x - w - 14;
  return {
    x: Math.max(desktopHudClearX, sideBySideX),
    y: 96,
    width: w,
    height: h,
    compact: false,
  };
}

export function resolveDefaultWeatherRect(vp: ViewportSizeInput): FloatingWindowRect {
  const vw = Math.max(280, finiteOr(vp.width, 1280));
  const vh = Math.max(240, finiteOr(vp.height, 720));
  const w = Math.min(400, Math.max(276, vw - 24));
  const h = Math.min(615, Math.max(220, vh - 140));
  const y = vh <= 640 ? 52 : vw < 768 ? 112 : 92;
  return {
    x: Math.round((vw - w) * 0.5),
    y,
    width: w,
    height: h,
    compact: false,
  };
}

