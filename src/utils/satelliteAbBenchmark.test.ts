import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SATELLITE_AB_MODE,
  SatelliteAbBenchmarkTracker,
  buildCustomSatelliteTileUrl,
  readCustomSatelliteRuntimeConfig,
  resolveSatelliteTileRoute,
} from './satelliteAbBenchmark';

test('readCustomSatelliteRuntimeConfig reads env/window/storage strictly without hardcoded keys and validates templates', () => {
  // Missing config yields clear unconfigured state without hardcoded fallback key
  const emptyCfg = readCustomSatelliteRuntimeConfig({
    windowConfig: {},
    env: {},
    storage: { getItem: () => null },
  });
  assert.equal(emptyCfg.configured, false);
  assert.equal(emptyCfg.apiKey, '');
  assert.ok(emptyCfg.configError && emptyCfg.configError.length > 0);

  // Env var with {key} placeholder requires VITE_CUSTOM_SATELLITE_API_KEY
  const missingKeyCfg = readCustomSatelliteRuntimeConfig({
    windowConfig: {},
    env: {
      VITE_CUSTOM_SATELLITE_TILE_URL: 'https://tiles.example.com/{z}/{x}/{y}.jpg?key={key}',
      VITE_CUSTOM_SATELLITE_API_KEY: '',
    },
    storage: { getItem: () => null },
  });
  assert.equal(missingKeyCfg.configured, false);
  assert.match(missingKeyCfg.configError || '', /VITE_CUSTOM_SATELLITE_API_KEY/);

  // Valid runtime window config resolves URL cleanly
  const validCfg = readCustomSatelliteRuntimeConfig({
    windowConfig: {
      tileUrlTemplate: 'https://sat.example.org/v1/{z}/{x}/{y}.webp?token={apiKey}',
      apiKey: 'runtime-token-123',
      maxZoom: 16,
      timeoutMs: 4200,
    },
  });
  assert.equal(validCfg.configured, true);
  assert.equal(validCfg.sourceKind, 'window');
  const built = buildCustomSatelliteTileUrl(validCfg, 18, -1, 120);
  assert.equal(built.ok, true);
  assert.equal(
    built.url,
    'https://sat.example.org/v1/16/65535/120.webp?token=runtime-token-123'
  );
});

test('resolveSatelliteTileRoute isolates built-in satellite sources from non-satellite open maps', () => {
  const builtinRes = resolveSatelliteTileRoute({
    abMode: 'builtin',
    sourceId: 'arcgis_imagery',
    z: 13,
    x: 6850,
    y: 3500,
    builtInUrl: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/13/3500/6850',
  });
  assert.equal(builtinRes.armUsed, 'builtin');
  assert.ok(builtinRes.url?.includes('arcgisonline.com'));

  // When custom_api is selected without configured key/URL, built-in satellite is NOT silently used as custom_api
  const missingCustom = resolveSatelliteTileRoute({
    abMode: 'custom_api',
    sourceId: 'arcgis_imagery',
    z: 13,
    x: 6850,
    y: 3500,
    builtInUrl: 'https://server.arcgisonline.com/...',
    customConfig: readCustomSatelliteRuntimeConfig({
      windowConfig: {},
      env: {},
      storage: { getItem: () => null },
    }),
  });
  assert.equal(missingCustom.armUsed, 'custom_api');
  assert.equal(missingCustom.url, null);
  assert.ok(missingCustom.error);

  // Non-satellite cartographic/street sources stay intact
  const osmRes = resolveSatelliteTileRoute({
    abMode: 'custom_api',
    sourceId: 'osm_standard',
    z: 13,
    x: 6850,
    y: 3500,
    builtInUrl: 'https://tile.openstreetmap.org/13/6850/3500.png',
  });
  assert.equal(osmRes.armUsed, 'non_satellite');
  assert.ok(osmRes.url?.includes('openstreetmap.org'));
});

test('SatelliteAbBenchmarkTracker computes avgLoadMs, failure/timeout counts, cache hit rate, avg FPS, 1% Low FPS, and winner', () => {
  const tracker = new SatelliteAbBenchmarkTracker(DEFAULT_SATELLITE_AB_MODE);
  assert.equal(tracker.getMode(), 'builtin');

  // Record builtin arm: 45fps avg with several 50ms spikes (20fps 1% low), 240ms tile loads
  for (let i = 0; i < 98; i++) tracker.recordFrameDt(1 / 48);
  for (let i = 0; i < 2; i++) tracker.recordFrameDt(0.05); // 20 FPS slowest 1%
  for (let i = 0; i < 6; i++) {
    tracker.recordCacheLookup('builtin', i % 3 === 0);
    tracker.recordTileLoadSuccess('builtin', 240);
  }
  tracker.recordTileLoadFailure('builtin', true, 'Request timeout');

  // Switch to custom_api arm: 60fps steady, 90ms tile loads, high cache hit rate
  tracker.setMode('custom_api');
  for (let i = 0; i < 100; i++) tracker.recordFrameDt(1 / 60);
  for (let i = 0; i < 6; i++) {
    tracker.recordCacheLookup('custom_api', i > 0);
    tracker.recordTileLoadSuccess('custom_api', 90);
  }

  const snap = tracker.getSnapshot();
  assert.equal(snap.builtin.successCount, 6);
  assert.equal(snap.builtin.failureCount, 1);
  assert.equal(snap.builtin.timeoutCount, 1);
  assert.equal(snap.builtin.avgLoadMs, 240);
  assert.equal(snap.builtin.cacheHits, 2);
  assert.equal(snap.builtin.cacheMisses, 4);
  assert.equal(snap.builtin.cacheHitRatePct, 33.3);
  assert.ok(snap.builtin.avgFps > 40 && snap.builtin.avgFps < 50);
  assert.equal(snap.builtin.low1Fps, 20);

  assert.equal(snap.customApi.avgLoadMs, 90);
  assert.equal(snap.customApi.cacheHitRatePct, 83.3);
  assert.equal(snap.customApi.avgFps, 60);
  assert.equal(snap.customApi.low1Fps, 60);

  assert.equal(snap.comparison.ready, true);
  assert.equal(snap.comparison.winner, 'custom_api');
  assert.equal(snap.comparison.canIsolateBuiltin, true);
});

test('map cleanup, GPU-composited collapsible tips, and key-safe A/B controls stay enforced', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');

  const liveMinimap = fs.readFileSync(path.join(root, 'src/components/LiveMinimapPanel.tsx'), 'utf8');
  const radar = fs.readFileSync(path.join(root, 'src/components/MiniMapRadar.tsx'), 'utf8');
  assert.equal(/droneTargets|waypointRings/.test(liveMinimap), false);
  assert.equal(/droneTargets|w-3\/4 h-3\/4 rounded-full|w-1\/2 h-1\/2 rounded-full/.test(radar), false);

  const tutorialCard = fs.readFileSync(path.join(root, 'src/components/OnboardingTutorialCard.tsx'), 'utf8');
  const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.equal(/backdrop-blur/.test(tutorialCard), false);
  assert.match(tutorialCard, /data-testid="tutorial-collapse-btn"/);
  assert.match(tutorialCard, /will-change-\[transform,opacity\]/);
  assert.equal(/offsetWidth/.test(indexHtml), false);

  const settings = fs.readFileSync(path.join(root, 'src/components/SettingsPanel.tsx'), 'utf8');
  assert.match(settings, /data-testid="settings-satellite-diagnostics-section"/);
  assert.match(settings, /data-testid="map-diagnostics-panel"/);
  assert.match(settings, /data-testid="settings-ab-mode-builtin"/);
  assert.match(settings, /data-testid="settings-ab-mode-custom"/);
  assert.equal(/<input[^>]*apiKey/i.test(settings), false);

  const controls = fs.readFileSync(path.join(root, 'src/components/TouchFlightControls.tsx'), 'utf8');
  assert.equal(/satellite-ab-panel-mobile|satellite-ab-panel-desktop/.test(controls), false);
  assert.equal(/<input[^>]*apiKey/i.test(controls), false);
});

