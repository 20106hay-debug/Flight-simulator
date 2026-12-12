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

