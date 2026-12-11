import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampFloatingWindowRect,
  snapFloatingWindowToEdges,
  toggleCompactWindowSize,
  computePinchResizeRect,
  computeCornerResizeRect,
  loadFloatingWindowState,
  floatingWindowRectsOverlap,
  resolveDefaultMinimapRect,
  resolveDefaultAutopilotRect,
  resolveDefaultWeatherRect,
  type FloatingWindowBounds,
  type FloatingWindowRect,
} from './floatingWindowMath.ts';

const BOUNDS: FloatingWindowBounds = {
  viewportWidth: 1280,
  viewportHeight: 720,
  minWidth: 210,
  minHeight: 180,
  maxWidth: 560,
  maxHeight: 540,
  margin: 12,
  snapThreshold: 24,
};

test('clampFloatingWindowRect keeps windows inside viewport bounds and enforces size limits', () => {
  const clamped = clampFloatingWindowRect(
    { x: -120, y: 900, width: 800, height: 90, compact: false },
    BOUNDS
  );
  assert.equal(clamped.x, 12);
  assert.equal(clamped.width, 560);
  assert.equal(clamped.height, 180);
  assert.equal(clamped.y, 720 - 180 - 12);
});

test('snapFloatingWindowToEdges snaps smoothly within threshold to nearest viewport edges', () => {
  const snappedLeftTop = snapFloatingWindowToEdges(
    { x: 26, y: 20, width: 260, height: 240, compact: false },
    BOUNDS
  );
  assert.equal(snappedLeftTop.x, 12);
  assert.equal(snappedLeftTop.y, 12);

  const snappedRightBottom = snapFloatingWindowToEdges(
    { x: 1280 - 12 - 260 - 15, y: 720 - 12 - 240 - 10, width: 260, height: 240, compact: false },
    BOUNDS
  );
  assert.equal(snappedRightBottom.x, 1280 - 12 - 260);
  assert.equal(snappedRightBottom.y, 720 - 12 - 240);

  const freeMid = snapFloatingWindowToEdges(
    { x: 420, y: 210, width: 260, height: 240, compact: false },
    BOUNDS
  );
  assert.equal(freeMid.x, 420);
  assert.equal(freeMid.y, 210);
});

test('toggleCompactWindowSize preserves edge anchoring when expanding from right/bottom', () => {
  const start: FloatingWindowRect = {
    x: 1280 - 12 - 210,
    y: 720 - 12 - 180,
    width: 210,
    height: 180,
    compact: true,
  };
  const expanded = toggleCompactWindowSize(
    start,
    { width: 210, height: 180 },
    { width: 320, height: 320 },
    BOUNDS
  );
  assert.equal(expanded.compact, false);
  assert.equal(expanded.width, 320);
  assert.equal(expanded.height, 320);
  assert.equal(expanded.x + expanded.width, 1280 - 12);
  assert.equal(expanded.y + expanded.height, 720 - 12);
});

test('computePinchResizeRect scales centered around initial center and respects bounds', () => {
  const start: FloatingWindowRect = { x: 400, y: 200, width: 260, height: 260, compact: false };
  const grown = computePinchResizeRect(start, 100, 150, BOUNDS);
  assert.equal(grown.width, 390);
  assert.equal(grown.height, 390);
  assert.ok(Math.abs((grown.x + grown.width / 2) - (start.x + start.width / 2)) <= 2);
});

test('computeCornerResizeRect handles bottom-right and bottom-left resizing accurately', () => {
  const start: FloatingWindowRect = { x: 400, y: 120, width: 300, height: 260, compact: false };
  const br = computeCornerResizeRect(start, 'bottom-right', 80, 60, BOUNDS);
  assert.equal(br.x, 400);
  assert.equal(br.width, 380);
  assert.equal(br.height, 320);

  const bl = computeCornerResizeRect(start, 'bottom-left', -60, 40, BOUNDS);
  assert.equal(bl.x + bl.width, start.x + start.width);
  assert.equal(bl.width, 360);
  assert.equal(bl.height, 300);
});

test('loadFloatingWindowState safely falls back when storage is unavailable', () => {
  const fallback: FloatingWindowRect = { x: 16, y: 64, width: 260, height: 280, compact: false };
  const loaded = loadFloatingWindowState('missing_key_test', fallback, BOUNDS);
  assert.deepEqual(loaded, fallback);
});

test('responsive default floating window rects avoid HUD/panel overlaps across desktop, compact desktop, and mobile viewports', () => {
  const viewports = [
    { width: 1440, height: 900, expectSideBySide: true, expectHudClear: true },
    { width: 1024, height: 768, expectSideBySide: true, expectHudClear: true },
    { width: 844, height: 390, expectSideBySide: true, expectHudClear: false },
    { width: 390, height: 844, expectSideBySide: false, expectHudClear: false },
  ];

  for (const vp of viewports) {
    const minimap = resolveDefaultMinimapRect(vp);
    const autopilot = resolveDefaultAutopilotRect(vp);
    const weather = resolveDefaultWeatherRect(vp);

    for (const r of [minimap, autopilot, weather]) {
      assert.ok(r.x >= 8, `x (${r.x}) must stay inside left viewport margin at ${vp.width}x${vp.height}`);
      assert.ok(r.y >= 48, `y (${r.y}) must clear top status strip at ${vp.width}x${vp.height}`);
      assert.ok(r.x + r.width <= vp.width - 8, `right edge must stay inside viewport at ${vp.width}x${vp.height}`);
      assert.ok(r.y + r.height <= vp.height - 8, `bottom edge must stay inside viewport at ${vp.width}x${vp.height}`);
    }

    if (vp.expectHudClear) {
      assert.ok(
        minimap.x >= 362,
        `Desktop minimap x (${minimap.x}) must clear top-left HUD telemetry dock at ${vp.width}x${vp.height}`
      );
    }
    if (vp.expectSideBySide) {
      assert.equal(
        floatingWindowRectsOverlap(minimap, autopilot, 8),
        false,
        `Minimap and Autopilot panels must not overlap at ${vp.width}x${vp.height}`
      );
    }
    if (vp.width < 768 && vp.height > 640) {
      assert.ok(minimap.y >= 244, 'Mobile portrait minimap must sit below compass strip');
      assert.ok(minimap.x >= 74 && minimap.x + minimap.width <= vp.width - 74, 'Mobile portrait minimap must fit between left/right HUD tapes');
    }
  }
});
