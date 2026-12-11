import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { computeAtmosphereLightingState, createAtmosphereGlowMesh, createSkyDomeMesh } from './earthAtmosphere';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import { latLonToVector3 } from './runwayModel';

test('computeAtmosphereLightingState maintains consistent local tangent sun elevation globally across Noon, Sunset, and Night', () => {
  const sampleIcaos = ['RCTP', 'KJFK', 'EGLL', 'YSSY'];
  for (const icao of sampleIcaos) {
    const apt = GLOBAL_AIRPORTS.find((a) => a.icao === icao)!;
    const up = latLonToVector3(apt.lat, apt.lon, 0).normalize();

    const noon = computeAtmosphereLightingState({ earthUp: up, timeOfDay: 'noon', altitudeMeters: 1200 });
    const sunset = computeAtmosphereLightingState({ earthUp: up, timeOfDay: 'sunset', altitudeMeters: 1200 });
    const night = computeAtmosphereLightingState({ earthUp: up, timeOfDay: 'night', altitudeMeters: 1200 });

    const noonDot = new THREE.Vector3(noon.sunDir.x, noon.sunDir.y, noon.sunDir.z).dot(up);
    const sunsetDot = new THREE.Vector3(sunset.sunDir.x, sunset.sunDir.y, sunset.sunDir.z).dot(up);
    const nightDot = new THREE.Vector3(night.sunDir.x, night.sunDir.y, night.sunDir.z).dot(up);

    assert.ok(noonDot > 0.72, `${icao} noon sun should stay high above horizon, got ${noonDot}`);
    assert.ok(sunsetDot > 0.10 && sunsetDot < 0.25, `${icao} sunset sun should sit cleanly near horizon, got ${sunsetDot}`);
    assert.ok(nightDot < -0.25, `${icao} night sun should stay below horizon, got ${nightDot}`);

    // Monotonic PBR brightness & daylight progression
    assert.ok(noon.daylightFactor > sunset.daylightFactor && sunset.daylightFactor > night.daylightFactor);
    assert.ok(noon.hemiIntensity > sunset.hemiIntensity && sunset.hemiIntensity > night.hemiIntensity);

    // Unified horizon haze & SkyDome horizon color stay 1:1 synchronized
    assert.equal(noon.hazeColorHex, noon.horizonColorHex);
    assert.equal(sunset.hazeColorHex, sunset.horizonColorHex);
    assert.equal(night.hazeColorHex, night.horizonColorHex);
  }
});

test('computeAtmosphereLightingState boosts runway approach visibility and atmospheric fog halo during rain/storm weather', () => {
  const up = new THREE.Vector3(0, 1, 0);
  const clearNoon = computeAtmosphereLightingState({
    earthUp: up,
    timeOfDay: 'noon',
    precipFogFactor: 0,
    stormDarkness: 0,
    overcastDim: 0,
  });
  const stormNoon = computeAtmosphereLightingState({
    earthUp: up,
    timeOfDay: 'noon',
    precipFogFactor: 0.85,
    stormDarkness: 0.75,
    overcastDim: 0.7,
    lightningFlash: 0.5,
  });

  assert.ok(stormNoon.runwayNightMix > clearNoon.runwayNightMix + 0.35);
  assert.ok(stormNoon.runwayFogBoost > clearNoon.runwayFogBoost + 0.55);
  assert.ok(stormNoon.fogDensity > clearNoon.fogDensity);
  assert.ok(stormNoon.daylightFactor < clearNoon.daylightFactor);
});

test('high-altitude Kármán line atmosphere sharpens solar contrast, zeroes vacuum fog, and updates SkyDome/Limb meshes cleanly', () => {
  const up = new THREE.Vector3(0, 1, 0);
  const lowAlt = computeAtmosphereLightingState({ earthUp: up, timeOfDay: 'noon', altitudeMeters: 1500 });
  const spaceAlt = computeAtmosphereLightingState({ earthUp: up, timeOfDay: 'noon', altitudeMeters: 102000 });

  assert.ok(spaceAlt.spaceRatio > 0.98);
  assert.equal(spaceAlt.fogDensity, 0, 'Exo-atmospheric fog density must vanish above Kármán line');
  assert.ok(spaceAlt.sunIntensity > lowAlt.sunIntensity * 1.25, 'Unfiltered sunlight intensity increases in space');
  assert.ok(spaceAlt.hemiIntensity < lowAlt.hemiIntensity * 0.65, 'Sky fill drops in vacuum for sharper metal/shadow contrast');

  const atmoLimb = createAtmosphereGlowMesh();
  const sunVec = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
  atmoLimb.userData.setOpacity?.(0.95);
  atmoLimb.userData.setSunDir?.(sunVec);
  assert.equal(atmoLimb.children.length, 2, 'Atmospheric limb must layer outer Rayleigh shell and inner grazing halo');

  const skyDome = createSkyDomeMesh();
  skyDome.update(up, sunVec, 102000, 'noon', false, 2.5);
  const mat = skyDome.mesh.material as THREE.ShaderMaterial;
  assert.ok(mat.uniforms.uSpaceRatio.value > 0.98);
});
