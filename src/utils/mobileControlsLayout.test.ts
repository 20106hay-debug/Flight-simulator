import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const WORKSPACE_ROOT = process.cwd();

test('root layout uses dynamic viewport height (100dvh / fixed inset-0) instead of 100vh h-screen', () => {
  const indexCss = fs.readFileSync(path.join(WORKSPACE_ROOT, 'src/index.css'), 'utf8');
  const appTsx = fs.readFileSync(path.join(WORKSPACE_ROOT, 'src/App.tsx'), 'utf8');

  assert.match(indexCss, /height:\s*100dvh;/);
  assert.equal(
    /\bh-screen\b/.test(appTsx),
    false,
    'App.tsx root container must not use h-screen (100vh clips bottom controls on mobile browsers)'
  );
  assert.match(appTsx, /className="fixed inset-0 w-full h-full overflow-hidden/);
  assert.match(
    appTsx,
    /className="absolute inset-0 z-30 pointer-events-none">\s*<TouchFlightControls/
  );
});

test('TouchFlightControls preserves safe-area-inset-bottom across mobile portrait, landscape, and desktop', () => {
  const controlsTsx = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src/components/TouchFlightControls.tsx'),
    'utf8'
  );

  assert.match(controlsTsx, /data-testid="mobile-flight-bar-wrapper"[\s\S]{0,600}safe-area-inset-bottom/);
  assert.match(controlsTsx, /data-testid="desktop-control-deck"[\s\S]{0,300}safe-area-inset-bottom/);
  assert.match(controlsTsx, /data-testid="left-flight-cluster"[\s\S]{0,600}safe-area-inset-bottom/);
  assert.match(controlsTsx, /data-testid="right-combat-cluster"[\s\S]{0,600}safe-area-inset-bottom/);
  assert.match(controlsTsx, /max-h-\[calc\(100dvh-/);
});

test('AchievementNotificationBadge renders in upper HUD band so it never blocks bottom flight controls', () => {
  const badgeTsx = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src/components/AchievementBadge.tsx'),
    'utf8'
  );

  const match = badgeTsx.match(/data-testid="achievement-notification-badge"[\s\S]{0,250}className="([^"]+)"/);
  assert.ok(match, 'AchievementNotificationBadge className must be present');
  const classes = match[1];
  assert.match(classes, /\btop-\[/);
  assert.equal(/\bbottom-\[/.test(classes), false, 'Achievement toast must not anchor near bottom controls');
});

test('main entry wraps App inside outermost AppErrorBoundary and App.tsx guards storage and WebGL', () => {
  const mainTsx = fs.readFileSync(path.join(WORKSPACE_ROOT, 'src/main.tsx'), 'utf8');
  const boundaryTsx = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src/components/AppErrorBoundary.tsx'),
    'utf8'
  );
  const appTsx = fs.readFileSync(path.join(WORKSPACE_ROOT, 'src/App.tsx'), 'utf8');

  assert.match(mainTsx, /<AppErrorBoundary>\s*<App\s*\/>\s*<\/AppErrorBoundary>/);
  assert.match(boundaryTsx, /getDerivedStateFromError/);
  assert.match(boundaryTsx, /data-testid="app-error-boundary-fallback"/);

  // Ensure App.tsx only accesses localStorage inside safeReadStorage/safeWriteStorage and guards WebGLRenderer
  const directStorageHits = appTsx.match(/\blocalStorage\.(getItem|setItem)\b/g) ?? [];
  assert.equal(directStorageHits.length, 2);
  assert.match(appTsx, /function safeReadStorage\(/);
  assert.match(appTsx, /function safeWriteStorage\(/);
  assert.match(appTsx, /function safeParseJson</);
  assert.match(appTsx, /try\s*\{\s*renderer\s*=\s*new THREE\.WebGLRenderer/);
});

test('modals use dynamic viewport height (dvh) instead of fixed vh on mobile browsers', () => {
  const modalPaths = [
    'src/components/GameLauncherModal.tsx',
    'src/components/HangarModal.tsx',
    'src/components/GeoFSNavMapModal.tsx',
    'src/components/AchievementBadge.tsx',
  ];
  for (const relPath of modalPaths) {
    const content = fs.readFileSync(path.join(WORKSPACE_ROOT, relPath), 'utf8');
    assert.equal(
      /\d+vh\b/.test(content),
      false,
      `${relPath} should use dvh instead of vh to prevent mobile browser bar clipping`
    );
  }
});

test('TouchFlightControls aligns mobile-flight-bar flush to bottom center and stacks utility buttons cleanly beside throttle', () => {
  const controlsTsx = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src/components/TouchFlightControls.tsx'),
    'utf8'
  );

  // Must NOT float 174px/188px above bottom in the middle of the screen
  assert.equal(
    /safe-area-inset-bottom,0px\)\+(174|188)px/.test(controlsTsx),
    false,
    'mobile-flight-bar-wrapper must not float 174px/188px above bottom over the aircraft'
  );
  assert.match(
    controlsTsx,
    /data-testid="mobile-flight-bar-wrapper"[\s\S]{0,200}bottom-\[max\(0\.5rem,calc\(env\(safe-area-inset-bottom,0px\)\+0\.4rem\)\)\]/
  );
  assert.match(
    controlsTsx,
    /data-testid="left-flight-cluster"[\s\S]{0,200}bottom-\[max\(0\.5rem,calc\(env\(safe-area-inset-bottom,0px\)\+0\.4rem\)\)\]/
  );
  assert.match(
    controlsTsx,
    /data-testid="right-combat-cluster"[\s\S]{0,200}bottom-\[max\(0\.5rem,calc\(env\(safe-area-inset-bottom,0px\)\+0\.4rem\)\)\]/
  );

  // Right utility column stacks 目標 / 減速 / 熱焰 in a clean vertical column beside weapons/throttle
  const rightIdx = controlsTsx.indexOf('data-testid="right-combat-cluster"');
  assert.ok(rightIdx !== -1);
  const rightSlice = controlsTsx.slice(rightIdx, rightIdx + 8000);
  assert.match(rightSlice, /className="flex flex-col gap-1/);
  assert.match(rightSlice, /目標[\s\S]*減速[\s\S]*熱焰/);
});

test('DynamicResolutionScaler caps mobile viewport devicePixelRatio at <= 1.35', async () => {
  const { DynamicResolutionScaler } = await import('./performanceSystems');
  const origWindow = (globalThis as Record<string, unknown>).window;
  const origNavigator = (globalThis as Record<string, unknown>).navigator;

  let appliedRatio = 0;
  const mockRenderer = {
    setPixelRatio(r: number) {
      appliedRatio = r;
    },
  } as unknown as import('three').WebGLRenderer;

  try {
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: { devicePixelRatio: 3, innerWidth: 390, innerHeight: 844 },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', maxTouchPoints: 5 },
    });

    const scaler = new DynamicResolutionScaler(mockRenderer, false);
    assert.ok(scaler.getMaxRatio() <= 1.35, `Expected mobile maxRatio <= 1.35, got ${scaler.getMaxRatio()}`);
    assert.ok(appliedRatio <= 1.35 && appliedRatio > 0);
  } finally {
    if (origWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow });
    }
    if (origNavigator === undefined) {
      delete (globalThis as Record<string, unknown>).navigator;
    } else {
      Object.defineProperty(globalThis, 'navigator', { configurable: true, value: origNavigator });
    }
  }
});


