import test from 'node:test';
import assert from 'node:assert/strict';
import {
  latLonToTileXY,
  tileXYToBounds,
  sampleProceduralTerrainElevation,
} from './geoTerrainSystem';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';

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
