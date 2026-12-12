import test from 'node:test';
import assert from 'node:assert/strict';
import { GLOBAL_AIRPORTS } from '../data/globalAirports.ts';
import { latLonToTileXY, sampleProceduralTerrainElevation } from '../models/terrainElevation.ts';
import {
  GlobalTerrariumDemManager,
  TERRARIUM_TILE_SIZE,
  computeAirportDemFlattenProfile,
  decodeTerrariumRgb,
  decodeTerrariumRgbaBuffer,
  fuseDemWithProceduralBiome,
  getTerrariumDemTileUrl,
  sampleDemTileBilinear,
} from './terrariumDemProvider.ts';

test('decodeTerrariumRgb accurately converts AWS Terrarium RGB channels to meters', () => {
  // Sea level: (128 * 256 + 0 + 0/256) - 32768 = 0m
  assert.equal(decodeTerrariumRgb(128, 0, 0), 0);
  // 1000.5m: 32768 + 1000.5 = 33768.5 -> R=131 (131*256=33536), G=232 (33536+232=33768), B=128 (0.5)
  const elev = decodeTerrariumRgb(131, 232, 128);
  assert.ok(Math.abs(elev - 1000.5) < 0.01, `Expected ~1000.5m, got ${elev}`);

  // Buffer decoding
  const rgba = new Uint8ClampedArray(16);
  rgba.set([128, 0, 0, 255, 131, 232, 128, 255, 127, 250, 0, 255, 140, 0, 0, 255]);
  const grid = decodeTerrariumRgbaBuffer(rgba, 2, 2);
  assert.equal(grid[0], 0);
  assert.ok(Math.abs(grid[1] - 1000.5) < 0.01);
  assert.equal(grid[2], -6);
  assert.equal(grid[3], 3072);

  // URL format check
  const url = getTerrariumDemTileUrl(11, 1712, 876);
  assert.equal(url, 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/11/1712/876.png');
});

test('sampleDemTileBilinear interpolates smoothly across DEM grid cells', () => {
  const size = 4;
  const grid = new Float32Array(size * size);
  // Row 0: 0, 100, 200, 300; Row 1: 100, 200, 300, 400
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      grid[y * size + x] = (x + y) * 100;
    }
  }
  const mid = sampleDemTileBilinear(grid, 0.5 / 3, 0.5 / 3, size);
  assert.ok(Math.abs(mid - 100) < 0.01, `Expected 100m at center of first cell, got ${mid}`);
});

test('fuseDemWithProceduralBiome flattens airport runways to 0m while preserving real mountain DEM outside', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const onRunway = fuseDemWithProceduralBiome(rctp.lat, rctp.lon, GLOBAL_AIRPORTS, 42);
  assert.equal(onRunway.elev, 0);
  assert.equal(onRunway.landFactor, 1.0);
  assert.equal(onRunway.demLoaded, true);

  // Far from airports (Taiwan Central Mountain Range / Yushan ~3952m)
  const mountain = fuseDemWithProceduralBiome(23.47, 120.957, GLOBAL_AIRPORTS, 3820);
  assert.ok(mountain.elev > 3700 && mountain.elev <= 3820);
  assert.equal(mountain.landFactor, 1.0);
  assert.equal(mountain.demLoaded, true);

  // Offline / null DEM seamlessly falls back to procedural elevation
  const offline = fuseDemWithProceduralBiome(23.47, 120.957, GLOBAL_AIRPORTS, null);
  assert.equal(offline.demLoaded, false);
  assert.equal(
    offline.elev,
    sampleProceduralTerrainElevation(23.47, 120.957, GLOBAL_AIRPORTS)
  );

  // High-elevation inland plateau airport (e.g. KDEN 1655m) blends smoothly instead of sheer cliff
  const syntheticKden = { ...rctp, icao: 'KDEN', lat: 39.8561, lon: -104.6737, elevationMeters: 1655 };
  const nearKden = computeAirportDemFlattenProfile(syntheticKden.lat + 0.05, syntheticKden.lon, [syntheticKden]);
  assert.ok(nearKden.plateauBiasMeters > 800);
});

test('GlobalTerrariumDemManager caches fetched tiles, fires tileLoaded callbacks, and handles network failures gracefully', async () => {
  const loadedEvents: Array<{ z: number; x: number; y: number }> = [];
  let failMode = false;

  const manager = new GlobalTerrariumDemManager({
    zoom: 11,
    fetcher: async () => {
      if (failMode) return null;
      const arr = new Float32Array(TERRARIUM_TILE_SIZE * TERRARIUM_TILE_SIZE);
      arr.fill(642);
      return arr;
    },
  });
  manager.onTileLoaded((tile) => loadedEvents.push(tile));

  // Victoria Peak Hong Kong coordinates
  const peakLat = 22.2712;
  const peakLon = 114.1498;
  const tileCoord = latLonToTileXY(peakLat, peakLon, 11);

  assert.equal(manager.sampleRawCachedMeters(peakLat, peakLon), null);
  const ok = await manager.ensureTileRequested(11, tileCoord.x, tileCoord.y);
  assert.equal(ok, true);
  assert.equal(loadedEvents.length, 1);

  const sampled = manager.sampleBiomeAt(peakLat, peakLon, GLOBAL_AIRPORTS);
  assert.equal(sampled.demLoaded, true);
  assert.ok(Math.abs(sampled.elev - 642) < 1.0, `Expected ~642m at Victoria Peak, got ${sampled.elev}`);

  // Failure on another tile must not throw and should cleanly fall back to procedural
  failMode = true;
  const failOk = await manager.ensureTileRequested(11, tileCoord.x + 2, tileCoord.y + 2);
  assert.equal(failOk, false);

  manager.dispose();
});
