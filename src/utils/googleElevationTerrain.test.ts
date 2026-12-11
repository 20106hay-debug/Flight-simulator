import test from 'node:test';
import assert from 'node:assert/strict';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import {
  GoogleElevationService,
  GoogleElevationTerrainTracker,
  classifyElevationZone,
  computeAdaptiveSampleParams,
  projectLookAheadLatLon,
} from './googleElevationTerrain';

test('computeAdaptiveSampleParams & projectLookAheadLatLon scale step sizes and forward lead smoothly', () => {
  const lowSlow = computeAdaptiveSampleParams(30, 15);
  assert.equal(lowSlow.stepMeters, 18);
  assert.equal(lowSlow.lookAheadMeters, 0);

  const cruiseFast = computeAdaptiveSampleParams(800, 260);
  assert.ok(cruiseFast.stepMeters >= 40 && cruiseFast.stepMeters <= 64);
  assert.ok(cruiseFast.lookAheadMeters > 200);

  const projected = projectLookAheadLatLon(25.0, 121.0, 90, 1113.2);
  assert.ok(Math.abs(projected.lat - 25.0) < 1e-4);
  assert.ok(projected.lon > 121.008);
});

test('classifyElevationZone separates sea_level, coastal_flat, hill_slope, highland, and alpine', () => {
  assert.equal(classifyElevationZone(0.5, 1.0), 'sea_level');
  assert.equal(classifyElevationZone(45, 0.995), 'coastal_flat');
  assert.equal(classifyElevationZone(180, 0.91), 'hill_slope');
  assert.equal(classifyElevationZone(880, 0.94), 'highland');
  assert.equal(classifyElevationZone(2100, 0.89), 'alpine');
});

test('GoogleElevationTerrainTracker caches elevation patches in LRU and computes slope/band cleanly', () => {
  let serviceCalls = 0;
  const mockService: GoogleElevationService = {
    getElevationForLocations({ locations }, callback) {
      serviceCalls++;
      // Simulate a north-rising slope around (24.5, 121.5)
      const baseLat = locations[0].lat;
      const results = locations.map((loc) => ({
        elevation: 320 + (loc.lat - baseLat) * 111320 * 0.25,
      }));
      callback(results, 'OK');
    },
  };

  const tracker = new GoogleElevationTerrainTracker(GLOBAL_AIRPORTS, 20, mockService);

  // Inside flat RCTP runway plateau -> returns 0m flat without hitting elevation service slope query
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const runwaySample = tracker.sampleAt(rctp.lat, rctp.lon);
  assert.ok(runwaySample);
  assert.equal(runwaySample.elevationMeters, 0);
  assert.equal(runwaySample.slopeCos, 1);

  // Sample mountainous point outside airports
  tracker.maybeRefresh(24.5, 121.5, 300, true, 0, 20);
  assert.equal(serviceCalls, 1);
  assert.equal(tracker.getCacheSize(), 1);

  const sampled = tracker.sampleAt(24.5, 121.5);
  assert.ok(sampled);
  assert.ok(Math.abs(sampled.elevationMeters - 300) < 1);
  assert.ok(sampled.dhNorth > 0.2 && sampled.dhNorth < 0.3, `Expected ~0.25 slope, got ${sampled.dhNorth}`);
  assert.ok(sampled.slopeCos < 0.98);
  assert.equal(sampled.elevationBand, 'hill_slope');

  // Re-querying nearby point hits LRU cache without issuing a duplicate API call
  tracker.maybeRefresh(24.50005, 121.50005, 300, true, 0, 20);
  assert.equal(serviceCalls, 1, 'Expected LRU hit without duplicate ElevationService query');

  const visualHint = tracker.getSurfaceVisualHint(24.5, 121.5);
  assert.equal(visualHint.elevationBand, 'hill_slope');
  assert.ok(visualHint.slopeDeg > 10);
  assert.ok(visualHint.terrainContrastBoost > 0.12);
  assert.ok(tracker.getCacheStats().size >= 1);

  // Instant teleport (> 15 km jump) bypasses throttling interval and queries immediately
  tracker.maybeRefresh(35.55, 139.78, 50, true, 90, 20);
  assert.equal(serviceCalls, 2, 'Expected teleport > 15km to immediately query new elevation patch');
});
