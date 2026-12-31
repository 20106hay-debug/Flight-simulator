import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  applyCameraDragDelta,
  blendCameraPoseTransition,
  createCameraTransitionState,
  triggerCameraTransition,
} from './chaseCamera';

test('applyCameraDragDelta preserves unrestricted 360° pitch and yaw without hard clamping', () => {
  const orbit = { yawOffset: 0, pitchOffset: 0, distance: 34 };
  // Large continuous right/up drags exceeding -360° yaw and -360° pitch
  for (let i = 0; i < 40; i++) {
    applyCameraDragDelta(orbit, 120, -120, 0.006, 0.005);
  }
  assert.ok(orbit.yawOffset < -Math.PI * 2, `Expected unrestricted yaw < -2pi, got ${orbit.yawOffset}`);
  assert.ok(orbit.pitchOffset < -Math.PI * 2, `Expected unrestricted pitch < -2pi, got ${orbit.pitchOffset}`);

  // Opposite direction rotates smoothly past +360° yaw and +360° pitch
  for (let i = 0; i < 90; i++) {
    applyCameraDragDelta(orbit, -120, 120, 0.006, 0.005);
  }
  assert.ok(orbit.yawOffset > Math.PI * 2, `Expected unrestricted positive yaw > 2pi, got ${orbit.yawOffset}`);
  assert.ok(orbit.pitchOffset > Math.PI * 2, `Expected unrestricted positive pitch > 2pi, got ${orbit.pitchOffset}`);
});

test('camera mode transition blends position & orientation smoothly and completes cleanly', () => {
  const trans = createCameraTransitionState('chase');
  const startPos = new THREE.Vector3(0, 8, 34);
  const startQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 0.25);

  triggerCameraTransition(trans, 'chase', 'orbit', startPos, startQuat);
  assert.equal(trans.active, true);

  const cam = new THREE.PerspectiveCamera(65, 16 / 9, 0.5, 10000);
  const endPos = new THREE.Vector3(24, 14, -18);
  const endQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 1.4);

  cam.position.copy(endPos);
  cam.quaternion.copy(endQuat);
  blendCameraPoseTransition(trans, cam, 0.05);
  assert.equal(trans.active, true);
  // Halfway/partial blend should lie strictly between startPos and endPos
  assert.ok(cam.position.distanceTo(startPos) > 1 && cam.position.distanceTo(endPos) > 1);

  // Step through remaining duration until completion
  for (let i = 0; i < 15; i++) {
    cam.position.copy(endPos);
    cam.quaternion.copy(endQuat);
    blendCameraPoseTransition(trans, cam, 0.03);
  }
  assert.equal(trans.active, false);
  assert.ok(cam.position.distanceTo(endPos) < 1e-4);

  // Entering cockpit should settle immediately so exterior fuselage never clips camera
  triggerCameraTransition(trans, 'chase', 'cockpit', startPos, startQuat);
  assert.equal(trans.active, false);
});

import {
  clampCameraAboveSurface,
  computeAircraftCameraBounds,
  computeExteriorNearPlane,
  computeFreeOrbitCameraFrame,
  computeSmoothChaseTargetFov,
} from './chaseCamera';

test('bounding-box camera bounds frame small fighters & X-15 closer while keeping skin-safe minDistance', () => {
  const f16 = computeAircraftCameraBounds(10.3, 5.7, 15.8);
  const x15 = computeAircraftCameraBounds(6.9, 3.9, 16.5);
  const a350 = computeAircraftCameraBounds(64.9, 16.5, 67.2);

  assert.ok(f16.defaultDistanceM < 20, `Expected tighter F-16 default distance, got ${f16.defaultDistanceM}`);
  assert.ok(x15.defaultDistanceM < 20, `Expected tighter X-15 default distance, got ${x15.defaultDistanceM}`);
  assert.ok(f16.minDistanceM > 7.9 && f16.minDistanceM < 11, `Expected skin-safe F-16 minDistance, got ${f16.minDistanceM}`);
  assert.ok(x15.minDistanceM > 8.25 && x15.minDistanceM < 11.5, `Expected skin-safe X-15 minDistance, got ${x15.minDistanceM}`);
  assert.ok(a350.minDistanceM > 33.6, `Expected skin-safe A350 minDistance, got ${a350.minDistanceM}`);
  assert.ok(a350.defaultDistanceM > f16.defaultDistanceM * 3);

  // Exterior near plane tightens smoothly when zoomed in close
  assert.ok(computeExteriorNearPlane(f16.minDistanceM, f16.minDistanceM) < 0.2);
  assert.ok(computeExteriorNearPlane(f16.defaultDistanceM * 3, f16.minDistanceM) >= 0.4);

  // Exterior FOV is tightened relative to legacy 62..78
  const fov = computeSmoothChaseTargetFov('chase', 0.65, 0.5, 1.0);
  assert.ok(fov >= 50 && fov <= 56, `Expected tighter default chase FOV, got ${fov}`);
});

test('low-altitude orbit and clampCameraAboveSurface never dip below terrain or sea level', () => {
  const outPos = new THREE.Vector3();
  const outUp = new THREE.Vector3();
  const earthUp = new THREE.Vector3(0, 1, 0);
  const fwd = new THREE.Vector3(0, 0, -1);

  // Orbit sharply downward directly beneath aircraft at only 2m AGL over ocean (sea level)
  computeFreeOrbitCameraFrame(
    {
      distance: 14,
      minDistanceM: 9.5,
      yawOffset: 0.4,
      pitchOffset: -1.1,
      isOnGround: false,
      altitudeMeters: 2.0,
      worldAltitudeMeters: 2.0,
      slopeCos: 1.0,
      effectiveDrop: 0,
      vForward: fwd,
      earthUp,
      groundNormal: earthUp,
    },
    outPos,
    outUp
  );
  assert.ok(outPos.y >= -2.0 + 1.1 - 1e-4, `Camera dipped below sea level/terrain: y=${outPos.y}`);

  const testPos = new THREE.Vector3(0, -12, 8);
  clampCameraAboveSurface(testPos, {
    isOnGround: false,
    altitudeMeters: 1.5,
    worldAltitudeMeters: 1.5,
    slopeCos: 1.0,
    effectiveDrop: 0,
    earthUp,
    groundNormal: earthUp,
    clearanceM: 1.4,
  });
  assert.ok(testPos.y >= -1.5 + 1.4 - 1e-4, `Expected clamped above surface, got ${testPos.y}`);

  // Ridge directly below camera is 14m higher than datum while aircraft is at 12m over a valley
  const ridgeCamPos = new THREE.Vector3(0, -1, 10);
  clampCameraAboveSurface(ridgeCamPos, {
    isOnGround: false,
    altitudeMeters: 12.0,
    worldAltitudeMeters: 12.0,
    slopeCos: 1.0,
    effectiveDrop: 0,
    earthUp,
    groundNormal: earthUp,
    cameraGroundAltM: 14.0,
    clearanceM: 1.4,
  });
  assert.ok(ridgeCamPos.y >= 14.0 - 12.0 + 1.4 - 1e-4, `Camera dipped into camera-local ridge: y=${ridgeCamPos.y}`);
});

