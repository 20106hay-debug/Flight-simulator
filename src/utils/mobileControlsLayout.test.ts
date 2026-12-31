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

test('index.html, main.tsx, App.tsx, and AppErrorBoundary enforce real monotonic boot milestones, clickable tips, and error halt', async () => {
  const { advanceBootMilestone, pickNextNonRepeatingTip, BOOT_FLIGHT_TIPS } = await import(
    './bootProgress'
  );
  const indexHtml = fs.readFileSync(path.join(WORKSPACE_ROOT, 'index.html'), 'utf8');
  const mainTsx = fs.readFileSync(path.join(WORKSPACE_ROOT, 'src/main.tsx'), 'utf8');
  const appTsx = fs.readFileSync(path.join(WORKSPACE_ROOT, 'src/App.tsx'), 'utf8');
  const boundaryTsx = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src/components/AppErrorBoundary.tsx'),
    'utf8'
  );

  // Pure monotonic progress & non-repeating tip logic
  assert.equal(advanceBootMilestone(5, 15), 15);
  assert.equal(advanceBootMilestone(42, 28), 42);
  assert.equal(advanceBootMilestone(95, 140), 100);
  assert.ok(BOOT_FLIGHT_TIPS.length >= 8 && BOOT_FLIGHT_TIPS.length <= 12);
  for (let idx = 0; idx < BOOT_FLIGHT_TIPS.length; idx++) {
    for (const r of [0, 0.25, 0.5, 0.99]) {
      const next = pickNextNonRepeatingTip(idx, BOOT_FLIGHT_TIPS.length, r);
      assert.notEqual(next, idx, 'Clicked tip must never repeat the currently displayed tip');
      assert.ok(next >= 0 && next < BOOT_FLIGHT_TIPS.length);
    }
  }

  // index.html native boot splash & global error hooks (no fake timer auto-reaching 100%)
  assert.match(indexHtml, /background-color:\s*#030712/);
  assert.match(indexHtml, /<div id="root">\s*<div id="flight-boot-splash"/);
  assert.match(indexHtml, /id="fbs-pct-text"/);
  assert.match(indexHtml, /id="fbs-bar-fill"/);
  assert.equal(/id="fbs-tip-btn"|id="fbs-tip-text"/.test(indexHtml), false, 'Boot splash must stay minimal without extra flight tips');
  assert.match(indexHtml, /id="fbs-error-box"/);
  assert.match(indexHtml, /window\.__setBootProgress\s*=/);
  assert.match(indexHtml, /window\.__getBootProgressState\s*=/);
  assert.match(indexHtml, /window\.__reportBootError\s*=/);
  assert.match(indexHtml, /window\.__finishFlightBootSplash\s*=/);
  assert.match(indexHtml, /requestAnimationFrame\(smoothStep\)/);
  assert.match(indexHtml, /window\.onerror\s*=/);
  assert.match(indexHtml, /addEventListener\(\s*'unhandledrejection'/);
  assert.equal(/\bsetInterval\b/.test(indexHtml), false, 'index.html must not run a fake progress setInterval timer');
  assert.equal(/15000/.test(indexHtml), false, 'index.html must not auto-fake 100% after 15s');

  // main.tsx reports 11% & 15% and moves splash out of #root without dismissing prematurely
  assert.match(mainTsx, /reportBootMilestone\(\s*11,/);
  assert.match(mainTsx, /reportBootMilestone\(\s*15,/);
  assert.match(mainTsx, /getElementById\('flight-boot-splash'\)/);
  assert.equal(/__finishFlightBootSplash/.test(mainTsx), false, 'main.tsx must not dismiss boot splash before first WebGL frame');

  // App.tsx reports granular real milestones 22..95 and finishes only after first WebGL frame + satellite readiness gate
  for (const pct of [22, 28, 36, 42, 50, 56, 64, 70, 78, 84, 95]) {
    assert.match(appTsx, new RegExp(`reportBootMilestone\\(\\s*${pct},`));
  }
  assert.match(appTsx, /renderer\.compile\(scene,\s*camera\)/);
  assert.match(appTsx, /renderer\.render\(scene,\s*camera\);[\s\S]{0,1800}finishBootSplash\(\)/);
  assert.match(appTsx, /hasInitialSatelliteTiles/);
  assert.match(appTsx, /\{isBootComplete\s*&&\s*\(/);
  assert.match(appTsx, /reportBootError\(/);

  // AppErrorBoundary forwards render errors to boot splash when still booting
  assert.match(boundaryTsx, /reportBootError\(/);
});

test('touchDeviceLayout classifies iPad, iKKO MindOne, phone landscape/portrait, and computes non-overlapping metrics', async () => {
  const { detectTouchDeviceKind, computeTouchLayoutMetrics, TOUCH_DEVICE_PRESETS } = await import(
    './touchDeviceLayout'
  );

  assert.equal(detectTouchDeviceKind(1024, 768, true), 'ipad');
  assert.equal(detectTouchDeviceKind(768, 1024, true), 'ipad');
  assert.equal(detectTouchDeviceKind(400, 432, true), 'ikko_mindone');
  assert.equal(detectTouchDeviceKind(380, 400, true), 'ikko_mindone');
  assert.equal(detectTouchDeviceKind(844, 390, true), 'phone_landscape');
  assert.equal(detectTouchDeviceKind(390, 844, true), 'phone_portrait');
  assert.equal(detectTouchDeviceKind(1440, 900, false), 'desktop');

  assert.deepEqual(
    TOUCH_DEVICE_PRESETS.map((p) => p.id),
    ['auto', 'ipad', 'ikko_mindone', 'phone_landscape', 'phone_portrait']
  );

  const mindOne = computeTouchLayoutMetrics({
    presetId: 'ikko_mindone',
    viewportWidth: 1440,
    viewportHeight: 900,
  });
  const ipad = computeTouchLayoutMetrics({
    presetId: 'ipad',
    viewportWidth: 390,
    viewportHeight: 844,
  });
  const landscape = computeTouchLayoutMetrics({
    presetId: 'phone_landscape',
    viewportWidth: 844,
    viewportHeight: 390,
  });

  // Compact MindOne has smaller joystick & shorter throttle than iPad
  assert.ok(mindOne.joystickSize < ipad.joystickSize);
  assert.ok(mindOne.throttleHeight < ipad.throttleHeight);
  assert.equal(mindOne.isSimulated, true);
  assert.equal(mindOne.frameWidth, 400);
  assert.equal(mindOne.frameHeight, 432);
  assert.equal(mindOne.frameScale, 1);

  // Simulating 1024x768 iPad inside a 390px phone scales frame cleanly <= 1 so bezel fits on screen
  assert.equal(ipad.isSimulated, true);
  assert.ok(ipad.frameScale > 0.3 && ipad.frameScale < 0.5);
  assert.ok(ipad.edgeMarginX >= 20);

  // Phone landscape keeps low-profile throttle so horizon stays clear
  assert.ok(landscape.throttleHeight <= 120);
  assert.equal(landscape.centerBarWrap, false);
});

test('TouchFlightControls removes device preview switcher (auto-only layout) and 輸出網站檔 feature cleanly', () => {
  const controlsTsx = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src/components/TouchFlightControls.tsx'),
    'utf8'
  );
  const launcherTsx = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src/components/GameLauncherModal.tsx'),
    'utf8'
  );
  const appTsx = fs.readFileSync(path.join(WORKSPACE_ROOT, 'src/App.tsx'), 'utf8');

  // Manual device preview switcher must be removed and default strictly to auto
  assert.equal(/device-preview-switcher-mobile|device-preview-switcher-desktop|device-preview-toggle-btn|device-preview-banner/.test(controlsTsx), false);
  assert.match(controlsTsx, /presetId:\s*'auto'/);

  // Export website file feature must be completely deleted from UI and App wiring
  assert.equal(/輸出網站/.test(controlsTsx), false);
  assert.equal(/onExportStandalone/.test(controlsTsx), false);
  assert.equal(/export-github-html-btn/.test(controlsTsx), false);
  assert.equal(/輸出 GitHub/.test(launcherTsx), false);
  assert.equal(/onExportStandalone/.test(launcherTsx), false);
  assert.equal(/exportStandaloneHtml|handleExportGitHubHtml|onExportStandalone/.test(appTsx), false);
  assert.equal(fs.existsSync(path.join(WORKSPACE_ROOT, 'src/utils/exportStandaloneHtml.ts')), false);
});

test('TouchFlightControls, AutopilotPanel, and App.tsx wire non-blocking tutorial and destination guidance indicator', () => {
  const controlsTsx = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src/components/TouchFlightControls.tsx'),
    'utf8'
  );
  const autopilotTsx = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src/components/AutopilotPanel.tsx'),
    'utf8'
  );
  const appTsx = fs.readFileSync(path.join(WORKSPACE_ROOT, 'src/App.tsx'), 'utf8');

  const settingsTsx = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'src/components/SettingsPanel.tsx'),
    'utf8'
  );
  assert.match(settingsTsx, /data-testid="settings-reopen-tutorial-btn"/);
  assert.equal(/btn-reopen-tutorial-mobile|btn-reopen-tutorial-desktop/.test(controlsTsx), false);
  assert.match(controlsTsx, /<DestinationGuidanceBar[\s\S]{0,120}variant="mobile_bar"/);
  assert.match(controlsTsx, /<DestinationGuidanceBar[\s\S]{0,120}variant="desktop_deck"/);

  assert.match(
    autopilotTsx,
    /<DestinationGuidanceBar[\s\S]{0,160}variant="autopilot_panel"[\s\S]{0,600}AI 起終點自動駕駛/
  );

  assert.match(appTsx, /<OnboardingTutorialCard/);
  assert.match(appTsx, /data-testid="settings-btn-top-right"/);
  assert.match(appTsx, /safeReadStorage\(TUTORIAL_COMPLETED_STORAGE_KEY\)/);
  assert.match(appTsx, /safeWriteStorage\(TUTORIAL_COMPLETED_STORAGE_KEY,\s*'1'\)/);
  assert.match(appTsx, /__flightDestGuidance/);
});

