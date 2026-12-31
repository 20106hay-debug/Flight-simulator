import assert from 'node:assert/strict';
import test from 'node:test';
import { computeSkyEnvPalette, shouldRebuildSkyEnv, type SkyEnvParams } from './dynamicSkyEnv';

const baseParams: SkyEnvParams = {
  sunDir: { x: 0.4, y: 0.8, z: 0.3 },
  daylightFactor: 1.0,
  altitudeMeters: 1500,
  cloudCoverage: 0.25,
  isOverOcean: false,
  qualityLevel: 'HIGH',
};

test('shouldRebuildSkyEnv triggers on first build, large sun move, weather, altitude, or quality change', () => {
  assert.equal(shouldRebuildSkyEnv(null, baseParams), true);

  const snap = {
    sunX: baseParams.sunDir.x,
    sunY: baseParams.sunDir.y,
    sunZ: baseParams.sunDir.z,
    daylightFactor: baseParams.daylightFactor,
    altitudeMeters: baseParams.altitudeMeters,
    cloudCoverage: baseParams.cloudCoverage,
    isOverOcean: false,
    qualityLevel: 'HIGH' as const,
  };

  // Tiny jitter stays throttled
  assert.equal(
    shouldRebuildSkyEnv(snap, {
      ...baseParams,
      sunDir: { x: 0.405, y: 0.8, z: 0.305 },
      altitudeMeters: 1800,
      cloudCoverage: 0.28,
    }),
    false
  );

  // Larger sun angle triggers rebuild
  assert.equal(
    shouldRebuildSkyEnv(snap, {
      ...baseParams,
      sunDir: { x: 0.75, y: 0.45, z: 0.3 },
    }),
    true
  );

  // Altitude band change triggers rebuild
  assert.equal(
    shouldRebuildSkyEnv(snap, {
      ...baseParams,
      altitudeMeters: 18000,
    }),
    true
  );

  // Surface bounce change triggers rebuild
  assert.equal(
    shouldRebuildSkyEnv(snap, {
      ...baseParams,
      isOverOcean: true,
    }),
    true
  );

  // Quality tier downgrade triggers rebuild
  assert.equal(
    shouldRebuildSkyEnv(snap, {
      ...baseParams,
      qualityLevel: 'LOW',
    }),
    true
  );
});

test('computeSkyEnvPalette shifts from bright daylight sky to stratospheric navy and warm sunset', () => {
  const noon = computeSkyEnvPalette(baseParams);
  const highAlt = computeSkyEnvPalette({ ...baseParams, altitudeMeters: 35000 });
  const sunset = computeSkyEnvPalette({
    ...baseParams,
    sunDir: { x: 0.9, y: 0.12, z: 0.2 },
    daylightFactor: 0.45,
  });
  const night = computeSkyEnvPalette({
    ...baseParams,
    sunDir: { x: -0.5, y: -0.3, z: -0.2 },
    daylightFactor: 0.05,
  });

  assert.notEqual(noon.zenithHex, highAlt.zenithHex);
  assert.notEqual(noon.horizonHex, sunset.horizonHex);
  assert.ok(noon.sunIntensity > night.sunIntensity * 3, 'Noon sun energy must exceed night');
});
