import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  CLOUD_LAYER_ALTITUDE_METERS,
  MESO_CLOUD_ALTITUDE_METERS,
  accumulateMesoscaleCloudWindUv,
  computeCloudShadowStrength,
  createCloudDetailNoiseTexture,
  intersectRayWithCloudShell,
} from './cloudShadowShader';

test('createCloudDetailNoiseTexture generates seamless periodic multi-octave RGBA DataTexture', () => {
  const size = 64;
  const tex = createCloudDetailNoiseTexture(size);
  assert.equal(tex.wrapS, THREE.RepeatWrapping);
  assert.equal(tex.wrapT, THREE.RepeatWrapping);
  assert.equal(tex.generateMipmaps, false);

  const data = tex.image.data as Uint8Array;
  assert.equal(data.length, size * size * 4);

  // Confirm broad non-constant cumulus distribution (both clear troughs and dense peaks exist)
  let minR = 255;
  let maxR = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i] < minR) minR = data[i];
    if (data[i] > maxR) maxR = data[i];
  }
  assert.ok(maxR - minR > 120, `Expected high dynamic range in cloud detail texture, got [${minR}, ${maxR}]`);

  // Verify periodic continuity across u=0 / u=1 seam (left col vs right col difference bounded smoothly)
  let maxEdgeJump = 0;
  for (let y = 0; y < size; y++) {
    const leftIdx = (y * size + 0) * 4;
    const rightIdx = (y * size + (size - 1)) * 4;
    const diff = Math.abs(data[leftIdx] - data[rightIdx]);
    if (diff > maxEdgeJump) maxEdgeJump = diff;
  }
  assert.ok(maxEdgeJump < 45, `Expected smooth wrap across seam, got max jump ${maxEdgeJump}`);
  tex.dispose();
});

test('intersectRayWithCloudShell projects overhead zenith with zero offset and shifts toward angled sun', () => {
  const surfN = new THREE.Vector3(0, 1, 0);
  const zenithSun = new THREE.Vector3(0, 1, 0);
  const hitZenith = intersectRayWithCloudShell(surfN, 0, zenithSun, CLOUD_LAYER_ALTITUDE_METERS);
  assert.ok(hitZenith.distanceTo(surfN) < 1e-6, 'Zenith sun should hit cloud deck directly overhead');

  // Angled sun toward +X at 45 degrees: cloud hit point shifts in +X relative to surface normal
  const angledSun = new THREE.Vector3(1, 1, 0).normalize();
  const hitAngled = intersectRayWithCloudShell(surfN, 0, angledSun, MESO_CLOUD_ALTITUDE_METERS);
  assert.ok(hitAngled.x > 0.0004 && hitAngled.x < 0.002, `Expected ~3.6km / R_E (~0.00056) shift, got ${hitAngled.x}`);
  assert.ok(Math.abs(hitAngled.length() - 1) < 1e-6, 'Projected cloud normal must stay unit length');

  // Higher terrain elevation (1800m mountain) shortens ray distance -> smaller horizontal shift than sea level
  const hitPeak = intersectRayWithCloudShell(surfN, 1800, angledSun, MESO_CLOUD_ALTITUDE_METERS);
  assert.ok(hitPeak.x < hitAngled.x && hitPeak.x > 0, 'Mountain peak closer to cloud deck has shorter shadow offset');
});

test('accumulateMesoscaleCloudWindUv advects smoothly along meteorological East/North and wraps cleanly', () => {
  const start = { u: 0.99999, v: 0.00001 };
  // Eastward wind (+15 m/s) & Southward wind (-15 m/s)
  const next = accumulateMesoscaleCloudWindUv(start, 15, -15, 0.25);
  assert.ok(next.u >= 0 && next.u < 1, 'u must wrap cleanly into [0, 1)');
  assert.ok(next.v >= 0 && next.v < 1, 'v must wrap cleanly into [0, 1)');
  assert.ok(next.u < 0.1, 'Positive East wind wrapped 0.99999 past 1.0 cleanly');
  assert.ok(next.v > 0.9, 'Negative North wind wrapped 0.00001 below 0.0 cleanly');
});

test('computeCloudShadowStrength scales meaningfully across clear, partly cloudy, overcast, sunset, and night', () => {
  const clear = computeCloudShadowStrength({
    cloudDensity: 0.0,
    overcastDim: 0,
    stormDarkness: 0,
    lightningFlash: 0,
    timeOfDay: 'noon',
    sunElevationCos: 0.9,
  });
  assert.equal(clear.shadowStrength, 0);

  const partlyCloudy = computeCloudShadowStrength({
    cloudDensity: 0.35,
    overcastDim: 0,
    stormDarkness: 0,
    lightningFlash: 0,
    timeOfDay: 'noon',
    sunElevationCos: 0.9,
  });
  assert.ok(partlyCloudy.shadowStrength >= 0.4 && partlyCloudy.shadowStrength <= 0.65);

  const stormFlash = computeCloudShadowStrength({
    cloudDensity: 0.95,
    overcastDim: 0.55,
    stormDarkness: 0.9,
    lightningFlash: 1.0,
    timeOfDay: 'noon',
    sunElevationCos: 0.85,
  });
  assert.ok(stormFlash.shadowStrength < partlyCloudy.shadowStrength, 'Lightning flash should illuminate shadows');

  const night = computeCloudShadowStrength({
    cloudDensity: 0.8,
    overcastDim: 0.3,
    stormDarkness: 0.2,
    lightningFlash: 0,
    timeOfDay: 'night',
    sunElevationCos: -0.35,
  });
  assert.equal(night.shadowStrength, 0);
});
