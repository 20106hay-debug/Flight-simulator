import test from 'node:test';
import assert from 'node:assert/strict';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import {
  applyWaterSurfaceHydrodynamics,
  classifySatellitePixelWaterProbability,
  computeHybridWaterMask,
  computeOceanWaveHeightM,
  evaluateWaterSurfaceState,
} from './oceanWater';

function srgbToLin(c255: number): number {
  const s = c255 / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

test('classifySatellitePixelWaterProbability accurately separates ocean/reefs/lakes from runways, forests, and clouds', () => {
  const deepOcean = classifySatellitePixelWaterProbability(
    srgbToLin(10),
    srgbToLin(34),
    srgbToLin(74),
    0.0,
    1.0
  );
  assert.ok(deepOcean > 0.85, `Expected deep ocean high probability, got ${deepOcean}`);

  const coralShallow = classifySatellitePixelWaterProbability(
    srgbToLin(28),
    srgbToLin(126),
    srgbToLin(152),
    0.0,
    1.0
  );
  assert.ok(coralShallow > 0.7, `Expected turquoise coastal reef high probability, got ${coralShallow}`);

  const greyRunway = classifySatellitePixelWaterProbability(
    srgbToLin(122),
    srgbToLin(124),
    srgbToLin(126),
    0.0,
    1.0
  );
  assert.ok(greyRunway < 0.05, `Grey concrete runway must be rejected, got ${greyRunway}`);

  const wetAsphalt = classifySatellitePixelWaterProbability(
    srgbToLin(46),
    srgbToLin(48),
    srgbToLin(50),
    0.0,
    1.0
  );
  assert.ok(wetAsphalt < 0.05, `Dark wet asphalt runway must be rejected, got ${wetAsphalt}`);

  const greenForest = classifySatellitePixelWaterProbability(
    srgbToLin(42),
    srgbToLin(92),
    srgbToLin(36),
    15.0,
    0.99
  );
  assert.equal(greenForest, 0, 'Green forest must have zero water probability');

  const cloudOrSnow = classifySatellitePixelWaterProbability(
    srgbToLin(230),
    srgbToLin(232),
    srgbToLin(236),
    0.0,
    1.0
  );
  assert.ok(cloudOrSnow < 0.05, `Bright cloud/snow must be rejected, got ${cloudOrSnow}`);

  const mountainShadow = classifySatellitePixelWaterProbability(
    srgbToLin(16),
    srgbToLin(26),
    srgbToLin(46),
    240.0,
    0.78
  );
  assert.equal(mountainShadow, 0, 'Steep mountain shadows must not trigger water mask');

  const alpineLake = classifySatellitePixelWaterProbability(
    srgbToLin(12),
    srgbToLin(56),
    srgbToLin(108),
    160.0,
    0.996
  );
  assert.ok(alpineLake > 0.6, `Flat inland lake below 240m should be detected, got ${alpineLake}`);
});

test('computeHybridWaterMask reveals coastal harbors next to airports when ArcGIS imagery is loaded while keeping fallback coherent', () => {
  // Without satellite tiles, procedural landFactor governs mask
  assert.ok(computeHybridWaterMask(0.9, 0.0, 0.0, 0.0) > 0.95);
  assert.equal(computeHybridWaterMask(0.9, 1.0, 0.0, 0.0), 0);

  // With satellite loaded at sea level (e.g. Tokyo Bay just outside RJTT seawall where proc landFactor=1.0)
  const coastalBay = computeHybridWaterMask(0.92, 1.0, 0.0, 1.0);
  assert.ok(coastalBay > 0.85, `Expected ArcGIS bay water to activate near sea level, got ${coastalBay}`);

  // High dry land remains dry land
  const highLand = computeHybridWaterMask(0.02, 1.0, 120.0, 1.0);
  assert.equal(highLand, 0);
});

test('computeOceanWaveHeightM is strictly periodic every 256m for zero tile-seam discontinuities', () => {
  const w0 = computeOceanWaveHeightM(113.4, 29.7, 14.2, 8.0, -4.0);
  const wShiftX = computeOceanWaveHeightM(113.4 + 256, 29.7, 14.2, 8.0, -4.0);
  const wShiftXZ = computeOceanWaveHeightM(113.4 - 512, 29.7 + 768, 14.2, 8.0, -4.0);

  assert.ok(Math.abs(w0 - wShiftX) < 1e-10, `Wave height must wrap cleanly at +256m X`);
  assert.ok(Math.abs(w0 - wShiftXZ) < 1e-10, `Wave height must wrap cleanly at integer 256m multiples`);

  const calmAmp = Math.abs(computeOceanWaveHeightM(12, 34, 1.5, 1, 0));
  const stormAmp = Math.abs(computeOceanWaveHeightM(12, 34, 1.5, 24, 10));
  assert.ok(Number.isFinite(calmAmp) && Number.isFinite(stormAmp));
});

test('evaluateWaterSurfaceState protects paved airport runways while identifying Victoria Harbour and open ocean', () => {
  const rctp = GLOBAL_AIRPORTS[0];
  const runwayState = evaluateWaterSurfaceState(rctp.lat, rctp.lon, GLOBAL_AIRPORTS, 0, 5.0, 6, 3);
  assert.equal(runwayState.isWater, false, 'RCTP paved runway must never classify as water');

  const vhhh = GLOBAL_AIRPORTS.find((a) => a.icao === 'VHHH');
  if (vhhh) {
    const hkRunway = evaluateWaterSurfaceState(vhhh.lat, vhhh.lon, GLOBAL_AIRPORTS, 0, 5.0, 6, 3);
    assert.equal(hkRunway.isWater, false, 'Coastal airport VHHH paved runway must stay solid land');
  }

  // Victoria Harbour shipping channel carved in terrainElevation.ts (lat 22.2902, lon 114.165)
  const harbour = evaluateWaterSurfaceState(22.2902, 114.165, GLOBAL_AIRPORTS, 0, 10.0, 8, 2);
  assert.equal(harbour.isWater, true, 'Victoria Harbour deep channel should evaluate as active water');
  assert.ok(harbour.depthRatio > 0.5);

  // Open Pacific Ocean far from any airport
  const pacific = evaluateWaterSurfaceState(20.0, 145.0, GLOBAL_AIRPORTS, 0, 12.0, 10, 4);
  assert.equal(pacific.isWater, true, 'Open Pacific Ocean must classify as deep water');
  assert.ok(pacific.depthRatio > 0.75, `Expected deep ocean depthRatio > 0.75, got ${pacific.depthRatio}`);
});

test('applyWaterSurfaceHydrodynamics cushions vertical drop, applies hydroplaning drag without crash, and yields gentle wave bob', () => {
  const step = applyWaterSurfaceHydrodynamics({
    vLong: 65,
    vLat: 12,
    vNorm: -4.2,
    dt: 0.016,
    gearReady: false,
    throttleCmd: 0.0,
    waveHeightM: 0.24,
    windSpeedMs: 12,
  });

  assert.ok(step.vLong < 65 && step.vLong > 58, 'Water planing drag should bleed forward speed smoothly');
  assert.ok(Math.abs(step.vLat) < 12, 'Lateral slip should damp smoothly on water');
  assert.ok(step.vNorm >= 0, 'Buoyant surface clamp must prevent downward fall-through');
  assert.ok(step.sprayIntensity > 0.5, 'High-speed water contact should emit dense spray intensity');
});
