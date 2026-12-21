import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  computeAtmosphereLightingState,
  createAtmosphereGlowMesh,
  createSkyDomeMesh,
  createStarfield,
  createVolumetricCloudLayerMesh,
} from './earthAtmosphere';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import { latLonToVector3 } from './runwayModel';
import { EARTH_RADIUS } from '../physics/flightModel';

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

test('renderOrder depth hierarchy keeps starfield, skyDome, Earth, Rayleigh limb, and clouds strictly behind afterburner layers', () => {
  const stars = createStarfield();
  const skyDome = createSkyDomeMesh();
  const atmoLimb = createAtmosphereGlowMesh();
  const cloudLayer = createVolumetricCloudLayerMesh(new THREE.Texture());

  assert.ok(stars.renderOrder < skyDome.mesh.renderOrder, 'starfield must render before skyDome');
  assert.ok(skyDome.mesh.renderOrder < -3, 'skyDome must render behind planet Earth (-3)');
  assert.equal(atmoLimb.children[0].renderOrder, -2, 'outer Rayleigh halo renders just after Earth (-3)');
  assert.equal(atmoLimb.children[1].renderOrder, -2, 'inner grazing Rayleigh shell renders at -2');
  assert.ok(cloudLayer.mesh.renderOrder === 1, 'global cloud deck renders at 1 above terrain (-1/0)');
  assert.ok(cloudLayer.mesh.renderOrder < 5, 'cloud deck must stay strictly behind afterburner/heat-haze layers (5..9)');
});

test('SkyDome radius clears 120km horizon tangent, horizon dip matches spherical Earth above 300k ft, and cloudOctaves respects quality tiers', () => {
  const up = new THREE.Vector3(0, 1, 0);
  const sunVec = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
  const skyDome = createSkyDomeMesh();
  const geo = skyDome.mesh.geometry as THREE.SphereGeometry;
  assert.ok(geo.parameters.radius >= 4000000, 'SkyDome radius must far exceed 120 km orbital horizon tangent');

  const mat = skyDome.mesh.material as THREE.ShaderMaterial;
  const testAlts = [91440, 100000]; // 300,000 ft and Kármán line (100 km)
  for (const alt of testAlts) {
    skyDome.update(up, sunVec, alt, 'noon', false, 1.0);
    const expectedDip = -Math.acos(EARTH_RADIUS / (EARTH_RADIUS + alt));
    const actualDip = mat.uniforms.uHorizonDip.value;
    assert.ok(
      Math.abs(actualDip - expectedDip) < 0.002,
      `Horizon dip at ${alt}m should match spherical formula (${expectedDip}), got ${actualDip}`
    );
  }

  skyDome.update(up, sunVec, 5000, 'noon', false, 1.0, undefined, undefined, 3);
  assert.equal(mat.uniforms.uCloudOctaves.value, 3);
  skyDome.update(up, sunVec, 5000, 'noon', false, 1.0, undefined, undefined, 4);
  assert.equal(mat.uniforms.uCloudOctaves.value, 4);
  skyDome.update(up, sunVec, 5000, 'noon', false, 1.0, undefined, undefined, 5);
  assert.equal(mat.uniforms.uCloudOctaves.value, 5);
  skyDome.update(up, sunVec, 5000, 'noon', false, 1.0, undefined, undefined, 9);
  assert.equal(mat.uniforms.uCloudOctaves.value, 5, 'cloudOctaves must clamp to max 5');
  skyDome.update(up, sunVec, 5000, 'noon', false, 1.0, undefined, undefined, 1);
  assert.equal(mat.uniforms.uCloudOctaves.value, 2, 'cloudOctaves must clamp to min 2');

  // Verify fragment shader declares vDir matching vertex shader varying
  assert.match(mat.fragmentShader, /varying\s+vec3\s+vDir\s*;/);
});
