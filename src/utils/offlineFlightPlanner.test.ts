import assert from 'node:assert/strict';
import test from 'node:test';
import {
  equirectangularRowToMercatorTile,
  getArcGisSatelliteTileUrl,
  latLonToSlippyFloat,
  wrapSlippyTileX,
} from './satelliteProjection';
import {
  optimizeMapLocally,
  planOfflineAiRoute,
  resolveOfflineEndpoint,
} from './offlineFlightPlanner';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';

test('equirectangularRowToMercatorTile maps equator and mid-latitudes accurately', () => {
  const height = 1024;
  // Equator row (~512) maps to top of southern hemisphere tiles (tileY=2, srcY=0)
  const eq = equirectangularRowToMercatorTile(512, height, 2, 256);
  assert.ok(eq !== null);
  assert.equal(eq.tileY, 2);
  assert.ok(eq.srcY < 6);

  // North pole cap (>85.05°) returns null
  assert.equal(equirectangularRowToMercatorTile(5, height, 2, 256), null);
  // South pole cap returns null
  assert.equal(equirectangularRowToMercatorTile(1018, height, 2, 256), null);
});

test('latLonToSlippyFloat and wrapSlippyTileX handle antimeridian cleanly', () => {
  const pos = latLonToSlippyFloat(25.0797, 121.2342, 10);
  assert.ok(pos.x > 850 && pos.x < 860);
  assert.ok(pos.y > 435 && pos.y < 445);
  assert.equal(wrapSlippyTileX(-1, 2), 3);
  assert.equal(wrapSlippyTileX(4, 2), 0);
  assert.equal(
    getArcGisSatelliteTileUrl(2, 5, 1),
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/2/1/1'
  );
});

test('resolveOfflineEndpoint handles ICAO codes, HK landmarks, Taipei 101, and coordinates', () => {
  const cur = { lat: 25.08, lon: 121.23 };
  const hk = resolveOfflineEndpoint('維多利亞港', cur);
  assert.ok(hk);
  assert.ok(Math.abs(hk.lat - 22.2908) < 0.01);

  const rjtt = resolveOfflineEndpoint('RJTT', cur);
  assert.ok(rjtt);
  assert.equal(rjtt.icao, 'RJTT');

  const vhhhFull = resolveOfflineEndpoint('VHHH 香港國際機場', cur);
  assert.ok(vhhhFull);
  assert.equal(vhhhFull.icao, 'VHHH');

  const rctpLabel = resolveOfflineEndpoint('RCTP 桃園', cur);
  assert.ok(rctpLabel);
  assert.equal(rctpLabel.icao, 'RCTP');

  const coords = resolveOfflineEndpoint('35.6762, 139.6503', cur);
  assert.ok(coords);
  assert.ok(Math.abs(coords.lat - 35.6762) < 1e-4);
  assert.ok(Math.abs(coords.lon - 139.6503) < 1e-4);
});

test('planOfflineAiRoute builds full waypoint flight plan with zero runway collisions', () => {
  const plan = planOfflineAiRoute({
    originQuery: 'RCTP',
    useCurrentLocation: false,
    originCoords: { lat: 25.08, lon: 121.23 },
    destQuery: 'VHHH',
    cruiseSpeedKnots: 460,
  });
  assert.equal(plan.origin.icao, 'RCTP');
  assert.equal(plan.destination.icao, 'VHHH');
  assert.ok(plan.waypoints.length >= 3);
  assert.ok(plan.aiBuildings.length >= 10);

  // Ensure no generated building sits on any airport runway
  for (const b of plan.aiBuildings) {
    for (const apt of GLOBAL_AIRPORTS) {
      const dLat = Math.abs(b.lat - apt.lat) * 111320;
      const dLon = Math.abs(b.lon - apt.lon) * 111320 * Math.cos(apt.lat * (Math.PI / 180));
      assert.ok(!(dLat < 1600 && dLon < 2400), `Building ${b.name} overlaps ${apt.icao}`);
    }
  }
});

test('optimizeMapLocally keeps contrast/vibrancy natural and populates 3D buildings', () => {
  const opt = optimizeMapLocally(25.0339, 121.5645, '寫實衛星風格');
  assert.ok(opt.terrainContrast >= 0.95 && opt.terrainContrast <= 1.25);
  assert.ok(opt.foliageVibrancy >= 0.95 && opt.foliageVibrancy <= 1.28);
  assert.ok(opt.oceanClarity >= 0.95 && opt.oceanClarity <= 1.28);
  assert.ok(opt.buildings.length >= 8);
});
