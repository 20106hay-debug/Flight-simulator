import test from 'node:test';
import assert from 'node:assert/strict';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import {
  classifyTerrainSurface,
  sampleProceduralTerrainElevation,
  sampleProceduralTerrainSurface,
} from './terrainElevation';

test('classifyTerrainSurface accurately separates ocean, shoreline, forest slope, cliff rock, and alpine bands', () => {
  const ocean = classifyTerrainSurface(22.0, 114.5, 0, 0.02, 1.0);
  assert.equal(ocean.band, 'deep_water');
  assert.ok(ocean.waterWeight > 0.9);
  assert.ok(ocean.coastalWaterDepth > 0.7);

  const shelf = classifyTerrainSurface(22.2, 114.1, 0, 0.11, 1.0);
  assert.equal(shelf.band, 'coastal_shelf');
  assert.ok(shelf.coastalWaterDepth > 0 && shelf.coastalWaterDepth < ocean.coastalWaterDepth);

  const beach = classifyTerrainSurface(22.25, 114.15, 0.8, 0.36, 0.99);
  assert.equal(beach.band, 'shore_sand');
  assert.ok(beach.beachWeight > 0.5);

  const lowlandGrass = classifyTerrainSurface(48.0, 2.5, 45, 0.72, 0.99);
  assert.ok(lowlandGrass.grassWeight > 0.1);
  assert.ok(lowlandGrass.reliefContrast >= 0 && lowlandGrass.reliefContrast < 0.25);

  const cliff = classifyTerrainSurface(24.0, 121.4, 180, 0.95, 0.72);
  assert.equal(cliff.band, 'rock_ridge');
  assert.ok(cliff.rockWeight > 0.75);
  assert.ok(cliff.slopeDeg > 40);
  assert.ok(cliff.reliefContrast > 0.5 && cliff.reliefContrast > lowlandGrass.reliefContrast);

  const alpine = classifyTerrainSurface(35.0, 138.7, 720, 1.0, 0.95);
  assert.equal(alpine.band, 'alpine_snow');
  assert.ok(alpine.alpineWeight > 0.7);
});

test('sampleProceduralTerrainSurface preserves exact flat runway zones while measuring real Victoria Peak slope', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const flatSurf = sampleProceduralTerrainSurface(rctp.lat, rctp.lon, GLOBAL_AIRPORTS);
  assert.equal(flatSurf.elev, 0);
  assert.equal(flatSurf.dhNorth, 0);
  assert.equal(flatSurf.dhEast, 0);
  assert.equal(flatSurf.slopeCos, 1);

  // Near Victoria Peak flank in Hong Kong (elevation rises steeply toward 22.2712, 114.1498)
  const peakFlank = sampleProceduralTerrainSurface(22.276, 114.1498, GLOBAL_AIRPORTS, 35);
  assert.ok(peakFlank.elev > 220, `Expected Victoria Peak flank > 220m, got ${peakFlank.elev}`);
  assert.ok(peakFlank.slopeCos < 0.985, `Expected measurable mountain slope, got ${peakFlank.slopeCos}`);
  assert.ok(peakFlank.dhNorth < -0.05, 'Expected negative Northward gradient moving away from summit');

  // Consistency with sampleProceduralTerrainElevation
  assert.equal(
    peakFlank.elev,
    sampleProceduralTerrainElevation(22.276, 114.1498, GLOBAL_AIRPORTS)
  );
});
