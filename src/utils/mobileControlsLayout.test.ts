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
