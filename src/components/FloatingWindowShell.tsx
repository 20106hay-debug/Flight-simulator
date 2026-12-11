import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FloatingResizeCorner,
  FloatingWindowBounds,
  FloatingWindowRect,
  FloatingWindowSize,
  clampFloatingWindowRect,
  computeCornerResizeRect,
  computePinchResizeRect,
  loadFloatingWindowState,
  saveFloatingWindowState,
  snapFloatingWindowToEdges,
  toggleCompactWindowSize,
} from '../utils/floatingWindowMath';

export interface FloatingWindowShellProps {
  storageKey: string;
  testId?: string;
  ariaLabel?: string;
  zIndexClass?: string;
  defaultRect: (viewport: { width: number; height: number }) => FloatingWindowRect;
  compactSize: FloatingWindowSize;
  standardSize: FloatingWindowSize;
  minWidth: number;
  minHeight: number;
  maxWidth: number;
  maxHeight: number;
  margin?: number;
  snapThreshold?: number;
  className?: string;
  headerClassName?: string;
  bodyClassName?: string;
  headerContent?: React.ReactNode;
  disableResize?: boolean;
  onSizeChange?: (size: { width: number; height: number; compact: boolean }) => void;
  children: React.ReactNode;
}

function getViewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 720 };
  }
  return {
    width: Math.max(320, window.innerWidth || 1280),
    height: Math.max(320, window.innerHeight || 720),
  };
}

function touchPairDistance(touches: React.TouchList | TouchList): number {
  if (touches.length < 2) return 0;
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
}

const floatingFocusListeners = new Set<() => void>();
let floatingFocusOrder: string[] = [];

function getFloatingWindowZOffset(storageKey: string): number {
  const idx = floatingFocusOrder.indexOf(storageKey);
  return idx === -1 ? 0 : idx + 1;
}

function bringFloatingWindowToFront(storageKey: string): void {
  if (floatingFocusOrder[floatingFocusOrder.length - 1] === storageKey) return;
  floatingFocusOrder = [...floatingFocusOrder.filter((k) => k !== storageKey), storageKey];
  if (floatingFocusOrder.length > 8) {
    floatingFocusOrder = floatingFocusOrder.slice(-8);
  }
  for (const fn of floatingFocusListeners) fn();
}

export const FloatingWindowShell: React.FC<FloatingWindowShellProps> = ({
  storageKey,
  testId,
  ariaLabel,
  zIndexClass = 'z-40',
  defaultRect,
  compactSize,
  standardSize,
  minWidth,
  minHeight,
  maxWidth,
  maxHeight,
  margin = 10,
  snapThreshold = 22,
  className = '',
  headerClassName = '',
  bodyClassName = '',
  headerContent,
  disableResize = false,
  onSizeChange,
  children,
}) => {
  const [viewport, setViewport] = useState<{ width: number; height: number }>(getViewportSize);

  const bounds: FloatingWindowBounds = useMemo(
    () => ({
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      minWidth,
      minHeight,
      maxWidth,
      maxHeight,
      margin,
      snapThreshold,
    }),
    [viewport.width, viewport.height, minWidth, minHeight, maxWidth, maxHeight, margin, snapThreshold]
  );

  const [rect, setRect] = useState<FloatingWindowRect>(() => {
    const vp = getViewportSize();
    const initialBounds: FloatingWindowBounds = {
      viewportWidth: vp.width,
      viewportHeight: vp.height,
      minWidth,
      minHeight,
      maxWidth,
      maxHeight,
      margin,
      snapThreshold,
    };
    return loadFloatingWindowState(storageKey, defaultRect(vp), initialBounds);
  });

  const rectRef = useRef<FloatingWindowRect>(rect);
  rectRef.current = rect;

  const [isInteracting, setIsInteracting] = useState(false);
  const [focusZIndex, setFocusZIndex] = useState<number>(() => {
    const base = zIndexClass === 'z-30' ? 31 : 32;
    return base + getFloatingWindowZOffset(storageKey);
  });

  useEffect(() => {
    const base = zIndexClass === 'z-30' ? 31 : 32;
    const syncFocus = () => {
      setFocusZIndex(Math.min(39, base + getFloatingWindowZOffset(storageKey)));
    };
    floatingFocusListeners.add(syncFocus);
    bringFloatingWindowToFront(storageKey);
    return () => {
      floatingFocusListeners.delete(syncFocus);
    };
  }, [storageKey, zIndexClass]);

  const dragSessionRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startRect: FloatingWindowRect;
    moved: boolean;
  } | null>(null);

  const resizeSessionRef = useRef<{
    pointerId: number;
    corner: FloatingResizeCorner;
    startClientX: number;
    startClientY: number;
    startRect: FloatingWindowRect;
  } | null>(null);

  const pinchSessionRef = useRef<{
    startDist: number;
    startRect: FloatingWindowRect;
  } | null>(null);

  const lastHeaderTapMsRef = useRef<number>(0);

  // Keep window clamped when viewport resizes or rotates
  useEffect(() => {
    const handleWindowResize = () => {
      const vp = getViewportSize();
      setViewport(vp);
      const nextBounds: FloatingWindowBounds = {
        viewportWidth: vp.width,
        viewportHeight: vp.height,
        minWidth,
        minHeight,
        maxWidth,
        maxHeight,
        margin,
        snapThreshold,
      };
      setRect((prev) => {
        const clamped = clampFloatingWindowRect(prev, nextBounds);
        saveFloatingWindowState(storageKey, clamped);
        return clamped;
      });
    };
    window.addEventListener('resize', handleWindowResize);
    return () => window.removeEventListener('resize', handleWindowResize);
  }, [storageKey, minWidth, minHeight, maxWidth, maxHeight, margin, snapThreshold]);

  useEffect(() => {
    onSizeChange?.({
      width: rect.width,
      height: rect.height,
      compact: rect.compact,
    });
  }, [rect.width, rect.height, rect.compact, onSizeChange]);

  const handleToggleCompact = useCallback(() => {
    setIsInteracting(false);
    setRect((prev) => {
      const toggled = toggleCompactWindowSize(prev, compactSize, standardSize, bounds);
      saveFloatingWindowState(storageKey, toggled);
      return toggled;
    });
  }, [bounds, compactSize, standardSize, storageKey]);

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, select, textarea, a, [data-no-drag="true"]')) {
      return;
    }
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const now = performance.now();
    if (e.pointerType !== 'mouse' && now - lastHeaderTapMsRef.current < 280) {
      lastHeaderTapMsRef.current = 0;
      handleToggleCompact();
      return;
    }
    lastHeaderTapMsRef.current = now;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic pointer events without active capture id
    }

    dragSessionRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startRect: rectRef.current,
      moved: false,
    };
    setIsInteracting(true);
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const sess = dragSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    e.stopPropagation();

    const dx = e.clientX - sess.startClientX;
    const dy = e.clientY - sess.startClientY;
    if (!sess.moved && Math.hypot(dx, dy) > 3) {
      sess.moved = true;
    }

    const next = clampFloatingWindowRect(
      {
        ...sess.startRect,
        x: sess.startRect.x + dx,
        y: sess.startRect.y + dy,
      },
      bounds
    );
    setRect(next);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const sess = dragSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    dragSessionRef.current = null;
    setIsInteracting(false);
    setRect((prev) => {
      const snapped = snapFloatingWindowToEdges(prev, bounds);
      saveFloatingWindowState(storageKey, snapped);
      return snapped;
    });
  };

  const handleResizePointerDown =
    (corner: FloatingResizeCorner) => (e: React.PointerEvent<HTMLDivElement>) => {
      if (disableResize) return;
      e.stopPropagation();
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      resizeSessionRef.current = {
        pointerId: e.pointerId,
        corner,
        startClientX: e.clientX,
        startClientY: e.clientY,
        startRect: rectRef.current,
      };
      setIsInteracting(true);
    };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const sess = resizeSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const dx = e.clientX - sess.startClientX;
    const dy = e.clientY - sess.startClientY;
    const next = computeCornerResizeRect(sess.startRect, sess.corner, dx, dy, bounds);
    setRect(next);
  };

  const finishResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const sess = resizeSessionRef.current;
    if (!sess || sess.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    resizeSessionRef.current = null;
    setIsInteracting(false);
    setRect((prev) => {
      const clamped = clampFloatingWindowRect(prev, bounds);
      saveFloatingWindowState(storageKey, clamped);
      return clamped;
    });
  };

  // Two-finger mobile pinch-to-resize on floating window
  const handleContainerTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    bringFloatingWindowToFront(storageKey);
    if (!disableResize && e.touches.length === 2) {
      pinchSessionRef.current = {
        startDist: Math.max(16, touchPairDistance(e.touches)),
        startRect: rectRef.current,
      };
      dragSessionRef.current = null;
      setIsInteracting(true);
    }
  };

  const handleContainerTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const pinch = pinchSessionRef.current;
    if (!disableResize && pinch && e.touches.length === 2) {
      const curDist = touchPairDistance(e.touches);
      const next = computePinchResizeRect(pinch.startRect, pinch.startDist, curDist, bounds);
      setRect(next);
    }
  };

  const handleContainerTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (pinchSessionRef.current && e.touches.length < 2) {
      pinchSessionRef.current = null;
      setIsInteracting(false);
      setRect((prev) => {
        const snapped = snapFloatingWindowToEdges(prev, bounds);
        saveFloatingWindowState(storageKey, snapped);
        return snapped;
      });
    }
  };

  return (
    <div
      data-testid={testId}
      aria-label={ariaLabel}
      onPointerDown={(e) => {
        e.stopPropagation();
        bringFloatingWindowToFront(storageKey);
      }}
      onMouseDown={(e) => e.stopPropagation()}
      onTouchStart={handleContainerTouchStart}
      onTouchMove={handleContainerTouchMove}
      onTouchEnd={handleContainerTouchEnd}
      onTouchCancel={handleContainerTouchEnd}
      onWheel={(e) => e.stopPropagation()}
      style={{
        left: 0,
        top: 0,
        zIndex: focusZIndex,
        width: `${rect.width}px`,
        height: `${rect.height}px`,
        transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
        transition: isInteracting
          ? 'none'
          : 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), width 240ms cubic-bezier(0.22, 1, 0.36, 1), height 240ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
      className={`fixed pointer-events-auto select-none flex flex-col overflow-hidden ${className}`}
    >
      {/* iOS Grabber + Draggable Header */}
      <div
        data-testid={testId ? `${testId}-drag-handle` : undefined}
        onPointerDown={handleHeaderPointerDown}
        onPointerMove={handleHeaderPointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onDoubleClick={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, input, select, textarea, a, [data-no-drag="true"]')) {
            return;
          }
          e.stopPropagation();
          handleToggleCompact();
        }}
        title="拖曳移動視窗 · 雙擊切換精簡／標準尺寸"
        className={`relative shrink-0 touch-none cursor-grab active:cursor-grabbing ${headerClassName}`}
      >
        <div className="flex justify-center pt-1 pb-0.5 pointer-events-none">
          <div className="w-8 h-1 rounded-full bg-zinc-500/60" />
        </div>
        {headerContent}
      </div>

      {/* Main Content */}
      <div className={`flex-1 min-h-0 flex flex-col ${bodyClassName}`}>{children}</div>

      {/* Bottom-Left & Bottom-Right Corner Resize Grips (40x40px touch hit targets) */}
      {!disableResize && (
        <>
          <div
            data-testid={testId ? `${testId}-resize-bl` : undefined}
            aria-label="左下角調整視窗大小"
            onPointerDown={handleResizePointerDown('bottom-left')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={finishResize}
            onPointerCancel={finishResize}
            className="absolute bottom-0 left-0 w-10 h-10 touch-none cursor-nesw-resize z-20 flex items-end justify-start p-1.5 group"
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              className="text-zinc-400/75 group-hover:text-emerald-300 transition-colors pointer-events-none"
            >
              <path
                d="M1 1 L1 9 L9 9"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>

          <div
            data-testid={testId ? `${testId}-resize-br` : undefined}
            aria-label="右下角調整視窗大小"
            onPointerDown={handleResizePointerDown('bottom-right')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={finishResize}
            onPointerCancel={finishResize}
            className="absolute bottom-0 right-0 w-10 h-10 touch-none cursor-nwse-resize z-20 flex items-end justify-end p-1.5 group"
          >
            <svg
              width="10"
              height="10"
              viewBox="0 0 10 10"
              className="text-zinc-400/75 group-hover:text-emerald-300 transition-colors pointer-events-none"
            >
              <path
                d="M9 1 L9 9 L1 9"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </div>
        </>
      )}
    </div>
  );
};
