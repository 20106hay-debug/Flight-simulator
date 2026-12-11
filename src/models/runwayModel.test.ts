import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import { EARTH_RADIUS } from '../physics/flightModel';
import {
  buildGlobalAirportRunwayBundles,
  computePapiLightColors,
  computeRunwayGlideAngleDeg,
  createPulsatingRunwayLightMaterial,
  disposeRunwayBundles,
  latLonToVector3,
  updateAirportRunwayLights,
} from './runwayModel';

test('createPulsatingRunwayLightMaterial enables AdditiveBlending and depthWrite=false for nighttime visibility', () => {
  const appMat = createPulsatingRunwayLightMaterial('approach');
  const edgeMat = createPulsatingRunwayLightMaterial('edge');
  const beaconMat = createPulsatingRunwayLightMaterial('beacon');

  for (const mat of [appMat, edgeMat, beaconMat]) {
    assert.equal(mat.blending, THREE.AdditiveBlending);
    assert.equal(mat.transparent, true);
    assert.equal(mat.depthWrite, false);
    assert.ok(mat.uniforms.uTime !== undefined);
    assert.ok(mat.uniforms.uNightMix !== undefined);
    mat.dispose();
  }

  assert.equal(appMat.uniforms.uMode.value, 0.0);
  assert.equal(edgeMat.uniforms.uMode.value, 1.0);
  assert.equal(beaconMat.uniforms.uMode.value, 2.0);
});

test('buildGlobalAirportRunwayBundles creates pulsating approach lights, additive edge markers & ground-aligned runway elevation', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const bundles = buildGlobalAirportRunwayBundles([rctp]);
  assert.equal(bundles.length, 1);

  const b = bundles[0];
  assert.equal(b.groundElevationMeters, 0);
  assert.ok(b.approachLightMesh.count >= 200, `Expected full dual-end approach lighting bar count >= 200, got ${b.approachLightMesh.count}`);
  assert.ok(b.edgeMarkerMesh.count >= 140, `Expected runway edge + threshold + centerline marker count >= 140, got ${b.edgeMarkerMesh.count}`);

  const appMat = b.approachLightMesh.material as THREE.ShaderMaterial;
  const edgeMat = b.edgeMarkerMesh.material as THREE.ShaderMaterial;
  assert.equal(appMat.blending, THREE.AdditiveBlending);
  assert.equal(edgeMat.blending, THREE.AdditiveBlending);
  assert.ok(b.approachLightMesh.geometry.getAttribute('aPulsePhase'));
  assert.ok(b.edgeMarkerMesh.geometry.getAttribute('aPulsePhase'));

  updateAirportRunwayLights(bundles, 3.25, 1.0);
  assert.equal(appMat.uniforms.uTime.value, 3.25);
  assert.equal(appMat.uniforms.uNightMix.value, 1.0);
  assert.equal(edgeMat.uniforms.uTime.value, 3.25);

  disposeRunwayBundles(bundles);
});

test('runwayModel aligns runway, approach lights & edge markers to exact terrain elevation datum when terrain is elevated', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const plateauElev = 145;
  const bundles = buildGlobalAirportRunwayBundles([rctp], {
    getGroundElevationMeters: () => plateauElev,
  });

  const b = bundles[0];
  assert.equal(b.groundElevationMeters, plateauElev);
  const expectedCenter = latLonToVector3(rctp.lat, rctp.lon, plateauElev);
  assert.ok(b.worldCenter.distanceTo(expectedCenter) < 1e-4);
  assert.ok(Math.abs(b.worldCenter.length() - (EARTH_RADIUS + plateauElev)) < 1e-3);

  // Also test sloped ground elevation outside flat plateau: elevated ground lifts outer approach light fixture flush
  const flatBundles = buildGlobalAirportRunwayBundles([rctp], {
    getGroundElevationMeters: () => 0,
  });
  const hillOutsideRunwayBundles = buildGlobalAirportRunwayBundles([rctp], {
    getGroundElevationMeters: (lat, lon) => {
      const distApprox = Math.hypot(lat - rctp.lat, lon - rctp.lon) * 111320;
      return distApprox > 2000 ? 42 : 0;
    },
  });

  const mFlat = new THREE.Matrix4();
  const mHill = new THREE.Matrix4();
  const posFlat = new THREE.Vector3();
  const posHill = new THREE.Vector3();

  let liftedCount = 0;
  for (let i = 0; i < hillOutsideRunwayBundles[0].approachLightMesh.count; i++) {
    flatBundles[0].approachLightMesh.getMatrixAt(i, mFlat);
    hillOutsideRunwayBundles[0].approachLightMesh.getMatrixAt(i, mHill);
    posFlat.setFromMatrixPosition(mFlat);
    posHill.setFromMatrixPosition(mHill);
    if (posHill.y - posFlat.y > 35) {
      liftedCount++;
    }
  }
  assert.ok(liftedCount > 0, 'Expected outer approach lights beyond 2000m to conform flush to +42m ground elevation');

  disposeRunwayBundles(bundles);
  disposeRunwayBundles(flatBundles);
  disposeRunwayBundles(hillOutsideRunwayBundles);
});

test('computePapiLightColors and computeRunwayGlideAngleDeg produce accurate 4-box ICAO glideslope guidance and directional optics', () => {
  assert.deepEqual(computePapiLightColors(2.2), ['red', 'red', 'red', 'red']);
  assert.deepEqual(computePapiLightColors(2.65), ['white', 'red', 'red', 'red']);
  assert.deepEqual(computePapiLightColors(3.0), ['white', 'white', 'red', 'red']);
  assert.deepEqual(computePapiLightColors(3.35), ['white', 'white', 'white', 'red']);
  assert.deepEqual(computePapiLightColors(3.8), ['white', 'white', 'white', 'white']);

  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const bundles = buildGlobalAirportRunwayBundles([rctp]);
  const b = bundles[0];

  // Feathered airfield skirt with procedural turf map, concrete apron texture, terminal/radar dome, TDZ distance bars & blast chevrons are present
  const airfieldBase = b.group.getObjectByName('airfield_base') as THREE.Mesh;
  assert.ok(airfieldBase && (airfieldBase.material as THREE.MeshStandardMaterial).transparent === true);
  assert.ok((airfieldBase.material as THREE.MeshStandardMaterial).map);
  const apronPad = b.group.getObjectByName('airport_apron_pad') as THREE.Mesh;
  assert.ok(apronPad && (apronPad.material as THREE.MeshStandardMaterial).map);
  assert.ok(b.group.getObjectByName('airport_terminal_main'));
  assert.ok(b.group.getObjectByName('airport_radar_radome'));
  assert.ok(b.group.getObjectByName('runway_tdz_bars'));
  assert.ok(b.group.getObjectByName('runway_blast_chevrons'));

  // Verify edge and approach light lens scales stay compact so close-up fixtures never clip pavement into giant semi-spheres
  const m = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scl = new THREE.Vector3();
  for (let i = 0; i < b.edgeMarkerMesh.count; i++) {
    b.edgeMarkerMesh.getMatrixAt(i, m);
    m.decompose(pos, quat, scl);
    assert.ok(scl.x <= 0.5 && scl.y <= 0.45, `Edge/PAPI light scale (${scl.x}, ${scl.y}) must stay compact`);
    const localCurvedGroundY = -(pos.x * pos.x + pos.z * pos.z) / (2 * EARTH_RADIUS);
    if (scl.y > 0.2) {
      assert.ok(
        pos.y - scl.y > localCurvedGroundY + 0.22,
        `Raised light bottom y=${pos.y - scl.y} must clear asphalt/ground at y=${localCurvedGroundY}`
      );
    }
  }

  // Directional beam vector & PAPI attributes + fog halo boost uniform
  assert.ok(b.approachLightMesh.geometry.getAttribute('aLightDir'));
  assert.ok(b.edgeMarkerMesh.geometry.getAttribute('aLightDir'));
  assert.ok(b.edgeMarkerMesh.geometry.getAttribute('aPapiInfo'));

  // Construct an aircraft world position on a 3.0 deg glideslope 2000m out along local +Z approach path
  const aimZ = b.runwayLengthMeters / 2 - 310;
  const distOut = 2000;
  const heightM = Math.tan(3.0 * THREE.MathUtils.DEG2RAD) * distOut;
  const localApproachPos = new THREE.Vector3(0, b.aimGroundYPos + heightM, aimZ + distOut);
  const worldApproachPos = localApproachPos.clone().applyQuaternion(b.group.quaternion).add(b.worldCenter);

  const glide = computeRunwayGlideAngleDeg(worldApproachPos, b);
  assert.equal(glide.endSign, 1);
  assert.ok(Math.abs(glide.glideAngleDeg - 3.0) < 0.08, `Expected ~3.0 deg glide, got ${glide.glideAngleDeg}`);

  updateAirportRunwayLights(bundles, 5.0, 0.92, {
    fogBoost: 0.65,
    daylightFactor: 0.4,
    wetness: 0.7,
    aircraftWorldPos: worldApproachPos,
  });
  const edgeMat = b.edgeMarkerMesh.material as THREE.ShaderMaterial;
  assert.equal(edgeMat.uniforms.uFogBoost.value, 0.65);
  assert.ok(Math.abs(edgeMat.uniforms.uPapiGlideDegPos.value - 3.0) < 0.08);

  disposeRunwayBundles(bundles);
});

