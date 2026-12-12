import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  CLOUD_SEA_HALF_EXTENT_M,
  wrapCloudLocalOffset,
  generate360CloudSeaInstances,
  computeLocalCloudImmersion,
  createVolumetricClouds360System,
} from './volumetricClouds360';
import { computeAtmosphereLightingState } from './earthAtmosphere';

test('wrapCloudLocalOffset maintains seamless periodicity within [-halfExtent, +halfExtent)', () => {
  const half = 42000;
  assert.equal(wrapCloudLocalOffset(0, half), 0);
  assert.equal(wrapCloudLocalOffset(41999, half), 41999);
  assert.equal(wrapCloudLocalOffset(42000, half), -42000);
  assert.equal(wrapCloudLocalOffset(-42000, half), -42000);
  assert.equal(wrapCloudLocalOffset(-42005, half), 41995);
  assert.equal(wrapCloudLocalOffset(42000 * 3 + 1234, half), -42000 + 1234);
});

test('generate360CloudSeaInstances populates all 4 horizontal quadrants and all 4 altitude regimes', () => {
  const instances = generate360CloudSeaInstances(2026, false);
  assert.ok(instances.length >= 250, `Expected rich 360 cloud sea, got ${instances.length}`);

  const quadrants = { ne: 0, nw: 0, sw: 0, se: 0 };
  const bands = {
    'low-cumulus': 0,
    'mid-altocumulus': 0,
    'high-cirrus': 0,
    'storm-cumulonimbus': 0,
  };

  for (const inst of instances) {
    assert.ok(
      inst.baseEastM >= -CLOUD_SEA_HALF_EXTENT_M && inst.baseEastM < CLOUD_SEA_HALF_EXTENT_M,
      'Cloud east offset must lie inside domain extent'
    );
    assert.ok(
      inst.baseNorthM >= -CLOUD_SEA_HALF_EXTENT_M && inst.baseNorthM < CLOUD_SEA_HALF_EXTENT_M,
      'Cloud north offset must lie inside domain extent'
    );
    assert.ok(inst.altitudeM >= 1000 && inst.altitudeM <= 11000);
    bands[inst.band]++;
    if (inst.baseEastM >= 0 && inst.baseNorthM >= 0) quadrants.ne++;
    else if (inst.baseEastM < 0 && inst.baseNorthM >= 0) quadrants.nw++;
    else if (inst.baseEastM < 0 && inst.baseNorthM < 0) quadrants.sw++;
    else quadrants.se++;
  }

  assert.ok(quadrants.ne >= 40, `Expected strong NE sector cloud coverage, got ${quadrants.ne}`);
  assert.ok(quadrants.nw >= 40, `Expected strong NW sector cloud coverage, got ${quadrants.nw}`);
  assert.ok(quadrants.sw >= 40, `Expected strong SW sector cloud coverage, got ${quadrants.sw}`);
  assert.ok(quadrants.se >= 40, `Expected strong SE sector cloud coverage, got ${quadrants.se}`);

  assert.ok(bands['low-cumulus'] >= 80);
  assert.ok(bands['mid-altocumulus'] >= 60);
  assert.ok(bands['high-cirrus'] >= 40);
  assert.ok(bands['storm-cumulonimbus'] >= 40);
});

test('computeLocalCloudImmersion ramps mist and fog boost cleanly inside active clouds and drops to zero in clear/stratospheric sky', () => {
  const instances = generate360CloudSeaInstances(2026, false);
  const lowSample = instances.find((c) => c.band === 'low-cumulus')!;

  // Place aircraft directly inside lowSample puff center
  const offsetsAtCloud = instances.map((inst) =>
    inst.index === lowSample.index
      ? { eastM: 0, northM: 0 }
      : { eastM: 25000, northM: 25000 }
  );

  const inCloud = computeLocalCloudImmersion(instances, offsetsAtCloud, lowSample.altitudeM, 0.85, 0.4);
  assert.ok(inCloud.inCloudFactor > 0.7, `Expected high inCloudFactor inside puff, got ${inCloud.inCloudFactor}`);
  assert.ok(inCloud.cloudMist > 0.55, `Expected thick cockpit cloudMist inside puff, got ${inCloud.cloudMist}`);
  assert.ok(inCloud.fogDensityBoost > 0.00012);

  const clearSky = computeLocalCloudImmersion(instances, offsetsAtCloud, lowSample.altitudeM, 0.01, 0);
  assert.equal(clearSky.inCloudFactor, 0);
  assert.equal(clearSky.cloudMist, 0);
  assert.equal(clearSky.fogDensityBoost, 0);

  const stratosphere = computeLocalCloudImmersion(instances, offsetsAtCloud, 24000, 0.9, 0.8);
  assert.equal(stratosphere.inCloudFactor, 0);
  assert.equal(stratosphere.cloudMist, 0);
});

test('createVolumetricClouds360System updates matrices cleanly across weather, wind advection, and lightning without NaNs', () => {
  const sys = createVolumetricClouds360System(false);
  assert.equal(sys.mesh.isInstancedMesh, true);

  const originPos = new THREE.Vector3(0, 6371000 + 1850, 0);
  const cameraPos = new THREE.Vector3(0, 4, 18);
  const sunDir = new THREE.Vector3(0.4, 0.7, 0.5).normalize();
  const atmo = computeAtmosphereLightingState({
    earthUp: originPos,
    timeOfDay: 'sunset',
    cloudDensity: 0.88,
    overcastDim: 0.6,
    stormDarkness: 0.85,
    lightningFlash: 0.9,
    altitudeMeters: 1850,
  });

  const res = sys.update({
    originPos,
    cameraPos,
    sunDir,
    dt: 0.016,
    elapsedSec: 12.5,
    windEastMs: 18,
    windNorthMs: -9,
    cloudCoverage: 0.88,
    stormDarkness: 0.85,
    overcastDim: 0.6,
    lightningFlash: 0.9,
    altitudeMeters: 1850,
    timeOfDay: 'sunset',
    lightingState: atmo,
    visible: true,
  });

  assert.equal(sys.mesh.visible, true);
  assert.ok(Number.isFinite(res.inCloudFactor));
  assert.ok(Number.isFinite(res.cloudMist));
  assert.ok(Number.isFinite(res.fogDensityBoost));

  const arr = sys.mesh.instanceMatrix.array as Float32Array;
  for (let i = 0; i < arr.length; i++) {
    assert.ok(Number.isFinite(arr[i]), `Instance matrix element ${i} must be finite`);
  }

  // Verify storm cumulonimbus instances became active
  const metaAttr = sys.mesh.geometry.getAttribute('aCloudMeta') as THREE.InstancedBufferAttribute;
  let activeStormCount = 0;
  for (let i = 0; i < sys.instances.length; i++) {
    if (metaAttr.getX(i) > 2.5 && metaAttr.getW(i) > 0.2) {
      activeStormCount++;
    }
  }
  assert.ok(activeStormCount >= 20, `Expected active storm anvil clouds in storm mode, got ${activeStormCount}`);

  // Verify hiding disables output cleanly
  const hiddenRes = sys.update({
    originPos,
    cameraPos,
    sunDir,
    dt: 0.016,
    elapsedSec: 12.6,
    windEastMs: 0,
    windNorthMs: 0,
    cloudCoverage: 0,
    stormDarkness: 0,
    overcastDim: 0,
    lightningFlash: 0,
    altitudeMeters: 1850,
    timeOfDay: 'noon',
    lightingState: atmo,
    visible: false,
  });
  assert.equal(sys.mesh.visible, false);
  assert.equal(hiddenRes.cloudMist, 0);

  sys.dispose();
});

test('generate360CloudSeaInstances with isLowPower generates compact budget while maintaining coverage', () => {
  const instances = generate360CloudSeaInstances(2026, false, true);
  assert.ok(instances.length >= 250, `Expected at least 250 instances, got ${instances.length}`);
  assert.ok(instances.length <= 350, `Expected compact count <= 350, got ${instances.length}`);

  const sys = createVolumetricClouds360System(false, true);
  assert.equal(sys.mesh.count, instances.length);
  // Verify baseGeo uses subdivision 2 (540 non-indexed vertices) instead of subdivision 3 (2,400+ vertices)
  assert.equal(sys.mesh.geometry.getAttribute('position').count, 540);

  const originPos = new THREE.Vector3(0, 6371000 + 2500, 0);
  const sunDir = new THREE.Vector3(0, 1, 0);
  const atmo = computeAtmosphereLightingState({
    earthUp: originPos,
    timeOfDay: 'noon',
    cloudDensity: 0.5,
    altitudeMeters: 2500,
  });

  const res = sys.update({
    originPos,
    cameraPos: new THREE.Vector3(0, 0, 0),
    sunDir,
    dt: 0.016,
    elapsedSec: 1.0,
    windEastMs: 5,
    windNorthMs: 2,
    cloudCoverage: 0.5,
    stormDarkness: 0,
    overcastDim: 0,
    lightningFlash: 0,
    altitudeMeters: 2500,
    timeOfDay: 'noon',
    lightingState: atmo,
    visible: true,
  });

  assert.equal(sys.mesh.visible, true);
  assert.ok(Number.isFinite(res.inCloudFactor));
  sys.dispose();
});
