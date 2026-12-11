import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ContinuousSceneryStreamer,
  MAX_STREAMED_SECTORS,
  SCENERY_TRIGGER_DISTANCE_M,
  approxGeoDistanceMeters,
  computeRegionalMapAtmosphere,
  generateSectorBuildings,
  isClearedOfAirportCorridors,
  quantizeScenerySector,
} from './continuousSceneryStreamer';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import { sampleProceduralTerrainBiome } from '../models/terrainElevation';

test('ContinuousSceneryStreamer is enabled by default and triggers every ~2.0 km with 1-sector frame budget', () => {
  const streamer = new ContinuousSceneryStreamer();
  assert.equal(streamer.isEnabled(), true);

  // Initial inland position near Taipei Xinyi (clear of RCSS runway)
  const step0 = streamer.step({
    lat: 25.025,
    lon: 121.585,
    headingDeg: 90,
    speedMs: 210,
  });
  assert.equal(step0.triggered, true);
  assert.ok(step0.optimization, 'Initial step computes regional terrain optimization');
  assert.ok(step0.upsertedSector, 'Builds center sector immediately on first tick');
  assert.ok(step0.status.cachedSectors === 1);
  assert.ok(step0.status.queuedSectors <= 1, 'Prefetch forward sector queued cleanly without blocking');

  // Next tick builds the queued forward sector without re-triggering distance threshold
  const stepDrain = streamer.step({
    lat: 25.025,
    lon: 121.587, // ~200m east
    headingDeg: 90,
    speedMs: 210,
  });
  assert.equal(stepDrain.triggered, false);
  assert.ok(stepDrain.upsertedSector, 'Drains 1 queued forward sector on subsequent slice');
  assert.equal(stepDrain.status.queuedSectors, 0);

  // Move < 1.0 km -> should NOT trigger new optimization
  const shortMove = streamer.step({
    lat: 25.025,
    lon: 121.592, // ~700m from 121.585
    headingDeg: 90,
    speedMs: 210,
  });
  assert.equal(shortMove.triggered, false);
  assert.ok(shortMove.status.nextTriggerInM > 0);

  // Move >= 2.0 km -> automatically triggers regional optimization & sector enqueue
  const longMove = streamer.step({
    lat: 25.025,
    lon: 121.610, // ~2.5 km east of 121.585
    headingDeg: 90,
    speedMs: 210,
  });
  assert.equal(longMove.triggered, true);
  assert.ok(longMove.optimization);
  assert.ok(longMove.status.totalAutoUpdates >= 2);
});

test('ContinuousSceneryStreamer respects pause toggle, evicts far sectors, and enforces LRU sector cap', () => {
  const streamer = new ContinuousSceneryStreamer({
    enabled: true,
    triggerThresholdM: SCENERY_TRIGGER_DISTANCE_M,
    maxSectors: 5,
    evictDistanceM: 45000,
  });

  // Visit 8 distinct inland locations spaced ~3.5 km apart in Taiwan, plus a 100 km jump
  for (let i = 0; i < 7; i++) {
    streamer.step({
      lat: 24.10 + i * 0.032,
      lon: 120.75,
      headingDeg: 0,
      speedMs: 40,
    });
  }
  const midStatus = streamer.getStatus(24.3, 120.75);
  assert.ok(
    midStatus.cachedSectors <= 5,
    `Expected LRU cap <= 5 sectors, got ${midStatus.cachedSectors}`
  );

  // Jump > 90 km away -> all previous sectors exceed evictDistanceM (45km) and get recycled
  const farStep = streamer.step({
    lat: 25.25,
    lon: 121.65,
    headingDeg: 45,
    speedMs: 180,
  });
  assert.ok(farStep.evictedSectorKeys.length >= 1, 'Evicts stale sectors beyond 45 km');

  // Toggle OFF -> background moves stop triggering until turned back ON
  streamer.setEnabled(false);
  const pausedStep = streamer.step({
    lat: 25.45,
    lon: 121.75,
    headingDeg: 45,
    speedMs: 180,
  });
  assert.equal(pausedStep.triggered, false);
  assert.equal(pausedStep.upsertedSector, undefined);
  assert.equal(pausedStep.status.enabled, false);
  assert.ok(MAX_STREAMED_SECTORS >= 20);
});

test('generateSectorBuildings avoids ocean water and airport runway corridors', () => {
  // Open Ocean (elev=0, landFactor=0) -> 0 procedural buildings
  const oceanSector = quantizeScenerySector(15.0, 125.0);
  const oceanBuildings = generateSectorBuildings(
    oceanSector.latIdx,
    oceanSector.lonIdx,
    GLOBAL_AIRPORTS
  );
  assert.equal(oceanBuildings.length, 0, 'Deep ocean must not spawn floating 3D buildings');

  // Directly on RCTP runway center -> strictly cleared
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  assert.equal(isClearedOfAirportCorridors(rctp.lat, rctp.lon, GLOBAL_AIRPORTS), false);

  // Inland Taipei/Taoyuan basin -> generates valid land-based, runway-safe buildings
  const landSector = quantizeScenerySector(24.98, 121.32);
  const landBuildings = generateSectorBuildings(
    landSector.latIdx,
    landSector.lonIdx,
    GLOBAL_AIRPORTS
  );
  assert.ok(landBuildings.length >= 1, 'Expected procedural 3D buildings on inland basin');
  for (const b of landBuildings) {
    assert.ok(
      isClearedOfAirportCorridors(b.lat, b.lon, GLOBAL_AIRPORTS),
      `Building ${b.id} must stay clear of runway corridors`
    );
    const biome = sampleProceduralTerrainBiome(b.lat, b.lon, GLOBAL_AIRPORTS);
    assert.ok(biome.elev > 1.0 && biome.landFactor >= 0.45, `Building ${b.id} must sit on solid land`);
  }

  const atmo = computeRegionalMapAtmosphere(22.29, 114.16, GLOBAL_AIRPORTS, '寫實攝影');
  assert.ok(atmo.terrainContrast >= 1.05 && atmo.oceanClarity >= 1.1);
  assert.ok(approxGeoDistanceMeters(25, 121, 25.018, 121) > 1950);
});

test('ContinuousSceneryStreamer skips urban building spawns above 14km AGL and adapts budget for supersonic flight', () => {
  const streamer = new ContinuousSceneryStreamer({
    enabled: true,
    triggerThresholdM: 2000,
    maxSectors: 16,
    evictDistanceM: 45000,
  });

  // 1. High-altitude flight (> 14 km): still computes atmospheric preset, zero urban building spawns
  const highStep = streamer.step({
    lat: 25.025,
    lon: 121.585,
    headingDeg: 90,
    speedMs: 520,
    altitudeMeters: 18500,
  });
  assert.equal(highStep.triggered, true);
  assert.ok(highStep.optimization);
  assert.equal(highStep.upsertedSector, undefined);
  assert.equal(highStep.status.cachedSectors, 0);
  assert.equal(highStep.status.queuedSectors, 0);

  // 2. Descend below 14 km at supersonic speed (> 320 m/s): drains up to 2 sectors per step budget
  const lowFast = streamer.step({
    lat: 25.025,
    lon: 121.625,
    headingDeg: 90,
    speedMs: 460,
    altitudeMeters: 2200,
  });
  assert.equal(lowFast.triggered, true);
  assert.ok(lowFast.upsertedSector, 'Should resume building sectors below 14 km AGL');
  assert.ok(lowFast.status.cachedSectors >= 2, `Supersonic speed should build up to 2 sectors per step, got ${lowFast.status.cachedSectors}`);
});

test('ContinuousSceneryStreamer signals live OSM sync under auto_priority and skips spawns when set to off', () => {
  const streamer = new ContinuousSceneryStreamer();
  const s1 = streamer.step({
    lat: 25.033,
    lon: 121.565,
    headingDeg: 90,
    speedMs: 180,
    altitudeMeters: 900,
    buildingSourceMode: 'auto_priority',
  });
  assert.equal(s1.needsLiveOsmSync, true);
  assert.ok(s1.targetSectorKey.length > 0);

  // Switching to off prevents sector spawning while keeping status clean
  streamer.clearStreamedSectors();
  const s2 = streamer.step({
    lat: 25.075,
    lon: 121.595,
    headingDeg: 90,
    speedMs: 180,
    altitudeMeters: 900,
    buildingSourceMode: 'off',
  });
  assert.equal(s2.needsLiveOsmSync, false);
  assert.equal(s2.upsertedSector, undefined);
  assert.equal(s2.status.cachedSectors, 0);
});


