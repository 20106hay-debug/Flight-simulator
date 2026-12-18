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
