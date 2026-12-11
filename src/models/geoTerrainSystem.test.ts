import test from 'node:test';
import assert from 'node:assert/strict';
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

  // Switch tile source and toggle buildings off -> 0 visible dynamic buildings cleanly
  terrain.setMapSourceConfig('osm_standard', undefined, 'off');
  terrain.updateLodVisibility(latLonToVector3(rctp.lat, rctp.lon, 500), true);
  assert.equal(terrain.getMapTileStatus().activeMapSource, 'osm_standard');
  assert.equal(terrain.getMapTileStatus().activeBuildingSource, 'off');
  assert.equal(terrain.getLodVisibleCounts().dynamicBuildings, 0);

  // Restore auto_priority -> buildings reappear immediately
  terrain.setMapSourceConfig('arcgis_imagery', undefined, 'auto_priority');
  terrain.updateLodVisibility(latLonToVector3(25.033, 121.565, 500), true);
  assert.ok(terrain.getLodVisibleCounts().dynamicBuildings > 0);

  terrain.dispose();
});


