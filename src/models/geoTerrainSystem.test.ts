import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  GeoTerrainSystem,
  computeBuildingLodTier,
  computeForwardPrefetchCoords,
  computeTileStreamPriority,
  latLonToTileXY,
  tileXYToBounds,
  sampleProceduralTerrainElevation,
} from './geoTerrainSystem';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import { latLonToVector3 } from './runwayModel';
import { getQualityPreset } from '../utils/performanceSystems';

test('latLonToTileXY <-> tileXYToBounds round-trip contains target RCTP coordinates at zoom 12', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const tile = latLonToTileXY(rctp.lat, rctp.lon, 12);
  const bounds = tileXYToBounds(12, tile.x, tile.y);

  assert.ok(rctp.lon >= bounds.west && rctp.lon <= bounds.east, 'Longitude within Slippy tile bounds');
  assert.ok(rctp.lat >= bounds.south && rctp.lat <= bounds.north, 'Latitude within Slippy tile bounds');
  assert.ok(tile.x >= 0 && tile.x < 4096);
  assert.ok(tile.y >= 0 && tile.y < 4096);
});

test('sampleProceduralTerrainElevation flattens runway zone to 0m around every airport and produces non-flat ridges beyond', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const onRunway = sampleProceduralTerrainElevation(rctp.lat, rctp.lon, GLOBAL_AIRPORTS);
  assert.equal(onRunway, 0, 'Airport runway plateau must remain strictly flat at 0m');

  // Check 1.5 km offset along runway stays flat too
  const nearApron = sampleProceduralTerrainElevation(rctp.lat + 0.01, rctp.lon + 0.01, GLOBAL_AIRPORTS);
  assert.equal(nearApron, 0, 'Airport perimeter inside 3.8km radius must remain flat');

  // Check inland mountainous coordinate far from airports (> 25km from any runway) produces natural relief
  let maxPeak = 0;
  for (let i = 0; i < 20; i++) {
    const h = sampleProceduralTerrainElevation(24.3 + i * 0.04, 121.35 + i * 0.03, GLOBAL_AIRPORTS);
    if (h > maxPeak) maxPeak = h;
  }
  assert.ok(maxPeak > 80, `Expected natural mountain relief > 80m inland, got ${maxPeak}`);
});

test('computeBuildingLodTier applies tighter mobile budgets and hides distant non-landmark massing', () => {
  assert.equal(computeBuildingLodTier(12000, false, false), true);
  assert.equal(computeBuildingLodTier(31000, false, false), true);
  assert.equal(computeBuildingLodTier(31000, false, true), false); // Mobile fullRadius = 26km
  assert.equal(computeBuildingLodTier(45000, true, true), true); // Mobile landmarkRadius = 52km
  assert.equal(computeBuildingLodTier(62000, true, true), false);
  assert.equal(computeBuildingLodTier(62000, true, false), true); // Desktop landmarkRadius = 72km
  assert.equal(computeBuildingLodTier(80000, true, false), false);
});

test('computeTileStreamPriority prioritizes center and forward-cone Slippy tiles ahead of trailing tiles', () => {
  // Center tile is highest priority (0)
  const center = computeTileStreamPriority(0, 0, true, 90, 220);
  assert.equal(center, 0);

  // Heading East (90 deg): tile +1 East (dx=1, dy=0) must beat tile -1 West (dx=-1, dy=0)
  const aheadEast = computeTileStreamPriority(1, 0, true, 90, 220);
  const behindWest = computeTileStreamPriority(-1, 0, true, 90, 220);
  assert.ok(aheadEast < behindWest, `Expected aheadEast (${aheadEast}) < behindWest (${behindWest})`);

  // Heading North (0 deg): Slippy dy=-1 is North, dy=+1 is South
  const aheadNorth = computeTileStreamPriority(0, -1, true, 0, 220);
  const behindSouth = computeTileStreamPriority(0, 1, true, 0, 220);
  assert.ok(aheadNorth < behindSouth, `Expected aheadNorth (${aheadNorth}) < behindSouth (${behindSouth})`);

  // Inner zoom tiles strictly outrank outer zoom skirt
  const outerCenter = computeTileStreamPriority(0, 0, false, 0, 220);
  assert.ok(behindSouth < outerCenter);

  // Forward prefetch predicts upcoming edge tiles in heading direction
  const eastPrefetch = computeForwardPrefetchCoords(12, 3420, 1750, 90, 240);
  assert.ok(eastPrefetch.length >= 2);
  assert.ok(eastPrefetch.some((t) => t.x > 3420), 'Expected Eastward prefetch tile x > centerX');
  assert.equal(computeForwardPrefetchCoords(12, 3420, 1750, 90, 15).length, 0, 'Low ground taxi skips prefetch');
});

test('GeoTerrainSystem distance-based LOD activates nearby city landmarks/scenery and auto-hides distant hubs', () => {
  const terrain = new GeoTerrainSystem(GLOBAL_AIRPORTS, 4, false);

  // Near Tokyo Haneda (RJTT): both Tokyo landmarks & RJTT airport props active
  const rjtt = GLOBAL_AIRPORTS.find((a) => a.icao === 'RJTT')!;
  terrain.updateLodVisibility(latLonToVector3(rjtt.lat, rjtt.lon, 500), true);
  const tokyoCounts = terrain.getLodVisibleCounts();
  assert.ok(tokyoCounts.dynamicBuildings >= 50, `Expected Tokyo 3D skyline active near RJTT, got ${tokyoCounts.dynamicBuildings}`);
  assert.ok(tokyoCounts.scenery > 0 && tokyoCounts.hangars > 0 && tokyoCounts.trees > 0);

  // Near New York (KJFK): Manhattan landmarks active while distant cities remain culled
  const kjfk = GLOBAL_AIRPORTS.find((a) => a.icao === 'KJFK')!;
  terrain.updateLodVisibility(latLonToVector3(kjfk.lat, kjfk.lon, 500), true);
  const nycCounts = terrain.getLodVisibleCounts();
  assert.ok(nycCounts.dynamicBuildings >= 40 && nycCounts.dynamicBuildings < 250);

  // Mid-Pacific ocean (> 2000km from any city/airport): all city buildings & airport props auto-hidden (0 count)
  terrain.updateLodVisibility(latLonToVector3(0, -160, 3000), true);
  const oceanCounts = terrain.getLodVisibleCounts();
  assert.equal(oceanCounts.dynamicBuildings, 0);
  assert.equal(oceanCounts.dynamicSpires, 0);
  assert.equal(oceanCounts.scenery, 0);
  assert.equal(oceanCounts.hangars, 0);
  assert.equal(oceanCounts.trees, 0);

  terrain.dispose();
});

test('GeoTerrainSystem supports incremental streamed sector upsert and far-sector eviction without dropping curated landmarks', () => {
  const terrain = new GeoTerrainSystem(GLOBAL_AIRPORTS, 4, false);
  const baseStats = terrain.getDynamicBuildingBucketStats();
  assert.equal(baseStats.streamedBuckets, 0);
  assert.ok(baseStats.totalRecords > 500);

  terrain.upsertDynamicBuildingSector('1200:6050', [
    {
      id: 'stream-test-1',
      name: 'Stream Tower 1',
      lat: 24.0,
      lon: 121.0,
      widthM: 40,
      depthM: 40,
      heightM: 210,
      yawDeg: 15,
      style: 'supertall',
      colorHex: '#d5e2ee',
      source: 'ai_generated',
    },
  ]);

  const afterUpsert = terrain.getDynamicBuildingBucketStats();
  assert.equal(afterUpsert.streamedBuckets, 1);
  assert.equal(afterUpsert.streamedRecords, 1);
  assert.equal(afterUpsert.totalRecords, baseStats.totalRecords + 1);

  terrain.updateLodVisibility(latLonToVector3(24.0, 121.0, 500), true);
  assert.ok(terrain.getLodVisibleCounts().dynamicBuildings >= 1);

  const removed = terrain.evictDynamicBuildingSectors(['1200:6050']);
  assert.equal(removed, 1);
  const afterEvict = terrain.getDynamicBuildingBucketStats();
  assert.equal(afterEvict.streamedBuckets, 0);
  assert.equal(afterEvict.totalRecords, baseStats.totalRecords);

  terrain.dispose();
});

test('GeoTerrainSystem supports dynamic open-source map switching, 3D building off-mode, and runway safety filtering', () => {
  const terrain = new GeoTerrainSystem(GLOBAL_AIRPORTS, 4, false);
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;

  // Attempting to upsert a building right on RCTP runway must be filtered out
  terrain.upsertDynamicBuildingSector('1254:6062', [
    {
      id: 'unsafe-runway-block',
      name: 'Unsafe Obstacle',
      lat: rctp.lat,
      lon: rctp.lon,
      widthM: 40,
      depthM: 40,
      heightM: 120,
      source: 'osm_3d',
    },
  ]);
  assert.equal(terrain.getDynamicBuildingBucketStats().streamedRecords, 0);

  // Switch to legacy non-satellite source -> sanitizes to arcgis_imagery; toggle buildings off -> 0 visible dynamic buildings cleanly
  terrain.setMapSourceConfig('osm_standard', undefined, 'off');
  terrain.updateLodVisibility(latLonToVector3(rctp.lat, rctp.lon, 500), true);
  assert.equal(terrain.getMapTileStatus().activeMapSource, 'arcgis_imagery');
  assert.equal(terrain.getMapTileStatus().activeBuildingSource, 'off');
  assert.equal(terrain.getLodVisibleCounts().dynamicBuildings, 0);

  // Attempting to upsert a building inside Victoria Harbour shipping channel must be filtered out
  terrain.upsertDynamicBuildingSector('hk-harbour-test', [
    {
      id: 'unsafe-harbour-block',
      name: 'Ocean Obstacle',
      lat: 22.2902,
      lon: 114.170,
      widthM: 40,
      depthM: 40,
      heightM: 120,
      source: 'osm_3d',
    },
  ]);
  assert.equal(terrain.getDynamicBuildingBucketStats().streamedRecords, 0);
  assert.equal(terrain.purgeOceanBuildings(), 0);

  // Restore auto_priority -> buildings reappear immediately
  terrain.setMapSourceConfig('arcgis_imagery', undefined, 'auto_priority');
  terrain.updateLodVisibility(latLonToVector3(25.033, 121.565, 500), true);
  assert.ok(terrain.getLodVisibleCounts().dynamicBuildings > 0);

  // Switch to eox_s2 satellite imagery layer cleanly
  terrain.setMapSourceConfig('eox_s2', ['arcgis_imagery'], 'auto_priority');
  assert.equal(terrain.getMapTileStatus().activeMapSource, 'eox_s2');

  terrain.dispose();
});

import { GlobalTerrariumDemManager } from '../utils/terrariumDemProvider';
import { latLonToSlippyFloat } from '../utils/satelliteProjection';

test('GeoTerrainSystem uses shared GlobalTerrariumDemManager relief while keeping airports flat and re-grounding buildings', () => {
  const demManager = new GlobalTerrariumDemManager();
  const terrain = new GeoTerrainSystem(GLOBAL_AIRPORTS, 4, false, undefined, demManager);

  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const inlandLat = 24.45;
  const inlandLon = 121.35;
  const demTile = latLonToSlippyFloat(inlandLat, inlandLon, 11);
  const tx = Math.floor(demTile.x);
  const ty = Math.floor(demTile.y);
  const grid = new Float32Array(256 * 256);
  grid.fill(2450);
  demManager.seedTile(11, tx, ty, grid);

  // Seed DEM tile covering RCTP as well to ensure runway stays strictly 0m
  const rctpDem = latLonToSlippyFloat(rctp.lat, rctp.lon, 11);
  const rctpGrid = new Float32Array(256 * 256);
  rctpGrid.fill(180);
  demManager.seedTile(11, Math.floor(rctpDem.x), Math.floor(rctpDem.y), rctpGrid);

  const onRunway = demManager.sampleBiomeAt(rctp.lat, rctp.lon, GLOBAL_AIRPORTS);
  assert.equal(onRunway.elev, 0, 'RCTP runway plateau must remain at 0m even with active DEM');

  const inland = demManager.sampleBiomeAt(inlandLat, inlandLon, GLOBAL_AIRPORTS);
  assert.ok(inland.elev > 2200, `Expected inland DEM elevation near 2450m, got ${inland.elev}`);

  // Upsert a dynamic building in the inland DEM sector and verify terrain accepts it without error
  terrain.upsertDynamicBuildingSector('978:4854', [
    {
      id: 'dem-ridge-tower',
      name: 'Ridge Beacon',
      lat: inlandLat,
      lon: inlandLon,
      widthM: 28,
      depthM: 28,
      heightM: 80,
      source: 'osm_3d',
    },
  ]);
  terrain.updateLodVisibility(latLonToVector3(inlandLat, inlandLon, 2900), true);
  assert.ok(terrain.getLodVisibleCounts().dynamicBuildings >= 1);
  assert.equal(terrain.getDemStats().cachedTiles, 2);

  terrain.dispose();
  demManager.dispose();
});

test('GeoTerrainSystem queues all 50 terrain tile slots center-outward without dropping and drains on load/fallback', () => {
  const terrain = new GeoTerrainSystem(GLOBAL_AIRPORTS, 4, false);
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const origin = latLonToVector3(rctp.lat, rctp.lon, 50);

  interface PendingReq {
    url: string;
    onLoad?: (tex: THREE.Texture) => void;
    onError?: (err: unknown) => void;
  }
  const inFlight: PendingReq[] = [];

  // Stub TextureLoader.load for deterministic Node testing without DOM Image
  (terrain as unknown as {
    textureLoader: {
      load: (
        url: string,
        onLoad?: (tex: THREE.Texture) => void,
        _onProgress?: unknown,
        onError?: (err: unknown) => void
      ) => void;
    };
  }).textureLoader.load = (url, onLoad, _onProgress, onError) => {
    inFlight.push({ url, onLoad, onError });
  };

  // First visibility populates 25 inner (z13) + 25 outer (z11) = 50 tile slots
  terrain.update(rctp.lat, rctp.lon, origin, true);
  const initStatus = terrain.getMapTileStatus();
  assert.equal(initStatus.pendingTileLoads, 16, 'Desktop concurrency cap should start 16 pending loads');
  assert.equal(initStatus.queuedTileLoads, 34, 'Remaining 34 tiles must stay queued rather than being dropped');
  assert.equal(inFlight.length, 16);

  // Switch to eox_s2: stale requests must clear and all 50 tiles re-queue center-outward (z13 before z11)
  inFlight.length = 0;
  terrain.setMapSourceConfig('eox_s2', ['arcgis_imagery'], 'auto_priority');
  const switchStatus = terrain.getMapTileStatus();
  assert.equal(switchStatus.activeMapSource, 'eox_s2');
  assert.equal(switchStatus.pendingTileLoads, 16);
  assert.equal(switchStatus.queuedTileLoads, 34);
  assert.equal(inFlight.length, 16);
  assert.ok(
    inFlight.every((r) => r.url.includes('/13/')),
    'All initial 16 concurrent slots must prioritize inner zoom-13 tiles ahead of zoom-11 skirt'
  );

  // Simulate primary failure on first tile -> triggers satellite fallback chain (arcgis_imagery)
  const failedFirst = inFlight.shift()!;
  failedFirst.onError?.(new Error('502 simulated'));
  assert.ok(
    inFlight.some((r) => r.url.includes('arcgisonline.com')),
    'Failed primary satellite tile should seamlessly fall back to arcgis_imagery'
  );

  // Drain every in-flight tile until queue and pending counts reach 0
  let safetyCounter = 0;
  while (inFlight.length > 0 && safetyCounter < 200) {
    safetyCounter++;
    const req = inFlight.shift()!;
    const tex = new THREE.DataTexture(new Uint8Array([32, 48, 64, 255]), 1, 1);
    tex.needsUpdate = true;
    req.onLoad?.(tex);
  }

  const finalStatus = terrain.getMapTileStatus();
  assert.equal(finalStatus.pendingTileLoads, 0, 'All pending tile loads must drain to 0');
  assert.equal(finalStatus.queuedTileLoads, 0, 'All queued tile loads must drain to 0');
  assert.equal(finalStatus.cachedTiles, 50, 'All 50 unique tiles (25 inner + 25 outer) must be cached');
  assert.equal(finalStatus.tileLoadErrors, 1);
  assert.equal(finalStatus.lastFallbackSource, 'arcgis_imagery');

  terrain.dispose();
});

test('GeoTerrainSystem enforces low-power mobile concurrency cap (4), expanded cache (160), and outer-skirt Z-fighting separation', () => {
  const terrain = new GeoTerrainSystem(GLOBAL_AIRPORTS, 8, true);
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const origin = latLonToVector3(rctp.lat, rctp.lon, 50);

  const inFlight: { url: string; onLoad?: (tex: THREE.Texture) => void }[] = [];
  (terrain as unknown as {
    textureLoader: {
      load: (url: string, onLoad?: (tex: THREE.Texture) => void) => void;
    };
  }).textureLoader.load = (url, onLoad) => {
    inFlight.push({ url, onLoad });
  };

  terrain.update(rctp.lat, rctp.lon, origin, true);
  const status = terrain.getMapTileStatus();
  assert.equal(status.pendingTileLoads, 4, 'Low-power mobile concurrency cap should throttle to 4 concurrent loads');
  assert.equal(status.queuedTileLoads, 46, 'Remaining 46 tiles should stay queued center-outward');
  assert.equal(inFlight.length, 4);

  const internals = terrain as unknown as {
    maxCacheSize: number;
    innerSlots: { mesh: THREE.Mesh }[];
    outerSlots: { mesh: THREE.Mesh }[];
    uInnerLonSpan: { value: THREE.Vector2 };
  };
  assert.equal(internals.maxCacheSize, 160);
  assert.equal(internals.innerSlots[0].mesh.renderOrder, 0);
  assert.equal(internals.outerSlots[0].mesh.renderOrder, -1);
  assert.ok(internals.uInnerLonSpan.value.y > 0.05, 'Inner footprint cutout bounds must be active for outer skirt');

  terrain.dispose();
});

test('GeoTerrainSystem reports map performance diagnostics, throttles small micro-moves, and evicts out-of-range tiles', () => {
  const terrain = new GeoTerrainSystem(GLOBAL_AIRPORTS, 16, false);
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const origin = latLonToVector3(rctp.lat, rctp.lon, 150);

  (terrain as unknown as {
    textureLoader: {
      load: (url: string, onLoad?: (tex: THREE.Texture) => void) => void;
    };
  }).textureLoader.load = (_url, onLoad) => {
    const tex = new THREE.Texture();
    onLoad?.(tex);
  };

  // Initial populate & drain rebuild queue so steady-state throttling can engage
  terrain.update(rctp.lat, rctp.lon, origin, true);
  for (let i = 0; i < 4; i++) {
    terrain.update(rctp.lat + 0.00001 * i, rctp.lon + 0.00001 * i, origin, true);
  }

  const beforeDiag = terrain.getMapPerformanceDiagnostics();
  assert.equal(beforeDiag.activeMeshCount, 50);
  assert.equal(beforeDiag.innerMeshCount, 25);
  assert.equal(beforeDiag.outerMeshCount, 25);
  assert.equal(beforeDiag.maxCacheSize, 240);
  assert.ok(beforeDiag.cachedTiles > 0, 'Tiles should be cached after initial populate');
  assert.ok(beforeDiag.updateDurationMs >= 0, 'Update duration metric should be recorded');
  assert.ok(beforeDiag.throttledFramesCount >= 1, 'Small displacements within <35m and <75ms must trigger throttling');

  // Inject distant out-of-range cached tiles (>4 tiles away from RCTP) and verify eviction
  const internals = terrain as unknown as {
    tileCache: Map<string, { key: string; texture: THREE.Texture; lastUsed: number }>;
  };
  for (let i = 0; i < 6; i++) {
    const farKey = `osm_std:13/${100 + i}/100`;
    internals.tileCache.set(farKey, {
      key: farKey,
      texture: new THREE.Texture(),
      lastUsed: 1,
    });
  }
  const cacheBeforeEvict = internals.tileCache.size;
  const evicted = terrain.evictOutOfRangeTiles(rctp.lat, rctp.lon);
  assert.equal(evicted, 6, 'All 6 far-away zoom-13 tiles should be evicted');
  assert.equal(internals.tileCache.size, cacheBeforeEvict - 6);
  const afterDiag = terrain.getMapPerformanceDiagnostics();
  assert.ok(afterDiag.evictedOutOfRangeCount >= 6);
  assert.ok(afterDiag.recentLogs.length >= 1, 'Runtime map diagnostic logs should be recorded');

  terrain.setQualityConfig(
    getQualityPreset('low', { isMobile: false, rawDpr: 1, isSoftwareGl: false })
  );
  assert.equal(terrain.getMapPerformanceDiagnostics().maxCacheSize, 48);

  terrain.dispose();
});




