import * as THREE from 'three';

export interface ChaseCameraState {
  initialized: boolean;
  airborneBlend: number;
  surgeLag: number;
  gSag: number;
  groundRollVibAmp: number;
  camPos: THREE.Vector3;
  camUp: THREE.Vector3;
  camTarget: THREE.Vector3;
}

export interface CameraOrbitOffsets {
  yawOffset: number;
  pitchOffset: number;
  distance: number;
}

export function createChaseCameraState(): ChaseCameraState {
  return {
    initialized: false,
    airborneBlend: 0,
    surgeLag: 0,
    gSag: 0,
    groundRollVibAmp: 0,
    camPos: new THREE.Vector3(),
    camUp: new THREE.Vector3(0, 1, 0),
    camTarget: new THREE.Vector3(),
  };
}

export interface ChaseCameraInput {
  dt: number;
  isOnGround: boolean;
  snap: boolean;
  distance: number;
  yawOffset: number;
  pitchOffset: number;
  throttle: number;
  mach: number;
  gForce: number;
  speedKmh: number;
  isOnPavedRunway: boolean;
  altitudeMeters: number;
  slopeCos: number;
  effectiveDrop: number;
  vForward: THREE.Vector3;
  vRight: THREE.Vector3;
  vUp: THREE.Vector3;
  earthUp: THREE.Vector3;
  groundNormal: THREE.Vector3;
}

export interface FreeOrbitCameraInput {
  distance: number;
  yawOffset: number;
  pitchOffset: number;
  isOnGround: boolean;
  altitudeMeters: number;
  slopeCos: number;
  effectiveDrop: number;
  vForward: THREE.Vector3;
  earthUp: THREE.Vector3;
  groundNormal: THREE.Vector3;
}

export interface FreeOrbitCameraOutput {
  camPos: THREE.Vector3;
  camUp: THREE.Vector3;
}

const _gFwd = new THREE.Vector3();
const _gRight = new THREE.Vector3();
const _slopeRefUp = new THREE.Vector3();
const _refFwd = new THREE.Vector3();
const _refUp = new THREE.Vector3();
const _refRight = new THREE.Vector3();
const _yawFwd = new THREE.Vector3();
const _orbitUp = new THREE.Vector3();
const _tmpCamUp = new THREE.Vector3();
const _desiredPos = new THREE.Vector3();
const _desiredGroundTarget = new THREE.Vector3();
const _desiredAirTarget = new THREE.Vector3();
const _desiredTarget = new THREE.Vector3();
const _horizFwd = new THREE.Vector3();
const _horizRight = new THREE.Vector3();
const _flybyLookDir = new THREE.Vector3();
const _flybyRight = new THREE.Vector3();
const _flybyBaseUp = new THREE.Vector3();
const _flybyYawFwd = new THREE.Vector3();
const _flybyOrbitUp = new THREE.Vector3();
const _flybyTarget = new THREE.Vector3();

/**
 * Applies mouse/touch drag deltas without any pitch or yaw clamps so users
 * can freely orbit 360° horizontally and vertically around the aircraft.
 */
export function applyCameraDragDelta(
  orbit: { yawOffset: number; pitchOffset: number },
  dx: number,
  dy: number,
  yawSens: number,
  pitchSens: number
): void {
  if (Number.isFinite(dx)) {
    orbit.yawOffset -= dx * yawSens;
  }
  if (Number.isFinite(dy)) {
    orbit.pitchOffset += dy * pitchSens;
  }
}

/**
 * Wraps a continuous angle in radians into signed integer degrees (-180..180]
 * for clean HUD display without clamping or resetting the continuous camera angle.
 */
export function wrapSignedCameraDeg(rad: number): number {
  if (!Number.isFinite(rad)) return 0;
  let deg = Math.round(rad * THREE.MathUtils.RAD2DEG) % 360;
  if (deg > 180) deg -= 360;
  if (deg <= -180) deg += 360;
  return deg === 0 ? 0 : deg;
}

/**
 * Singularity-free, Zero-GC 360° horizon-level spherical orbit solver.
 * Rotates both camera position and camera up-vector continuously through ±90° zenith/nadir
 * and ±180° inverted arcs without gimbal lock or pole snapping.
 */
export function computeFreeOrbitCameraFrame(
  input: FreeOrbitCameraInput,
  outPos: THREE.Vector3,
  outUp: THREE.Vector3
): void {
  _horizFwd.copy(input.vForward).addScaledVector(input.earthUp, -input.vForward.dot(input.earthUp));
  if (_horizFwd.lengthSq() < 1e-5) {
    _horizFwd.set(0, 0, -1);
  } else {
    _horizFwd.normalize();
  }
  _horizRight.crossVectors(_horizFwd, input.earthUp);
  if (_horizRight.lengthSq() < 1e-6) {
    _horizRight.set(1, 0, 0);
  } else {
    _horizRight.normalize();
  }

  const effDist = input.isOnGround ? Math.max(16, input.distance * 0.92) : input.distance;
  const cosP = Math.cos(input.pitchOffset);
  const sinP = Math.sin(input.pitchOffset);
  const sinY = Math.sin(input.yawOffset);
  const cosY = Math.cos(input.yawOffset);

  _yawFwd.copy(_horizFwd).multiplyScalar(cosY).addScaledVector(_horizRight, -sinY).normalize();
  outUp.copy(input.earthUp).multiplyScalar(cosP).addScaledVector(_yawFwd, sinP).normalize();

  outPos
    .copy(_yawFwd)
    .multiplyScalar(-cosP * effDist)
    .addScaledVector(input.earthUp, sinP * effDist);

  const minCamAboveSlope = -(input.altitudeMeters * input.slopeCos + input.effectiveDrop) + 0.7;
  const camGroundDot = outPos.dot(input.groundNormal);
  if (camGroundDot < minCamAboveSlope) {
    outPos.addScaledVector(input.groundNormal, minCamAboveSlope - camGroundDot);
  }
}

/**
 * Applies optional 360° free-look offsets to the trackside fly-by camera while
 * keeping the aircraft centered when offsets are zero.
 */
export function applyFlybyLookOffsets(
  camera: THREE.Camera,
  relCamPos: THREE.Vector3,
  yawOffset: number,
  pitchOffset: number,
  earthUp: THREE.Vector3
): void {
  camera.position.copy(relCamPos);

  _flybyLookDir.copy(relCamPos).multiplyScalar(-1);
  if (_flybyLookDir.lengthSq() < 1e-6) {
    _flybyLookDir.set(0, 0, -1);
  } else {
    _flybyLookDir.normalize();
  }

  _flybyRight.crossVectors(_flybyLookDir, earthUp);
  if (_flybyRight.lengthSq() < 1e-6) {
    _flybyRight.set(1, 0, 0);
  } else {
    _flybyRight.normalize();
  }
  _flybyBaseUp.crossVectors(_flybyRight, _flybyLookDir).normalize();

  const cosY = Math.cos(yawOffset);
  const sinY = Math.sin(yawOffset);
  const cosP = Math.cos(pitchOffset);
  const sinP = Math.sin(pitchOffset);

  _flybyYawFwd
    .copy(_flybyLookDir)
    .multiplyScalar(cosY)
    .addScaledVector(_flybyRight, -sinY)
    .normalize();
  _flybyOrbitUp
    .copy(_flybyBaseUp)
    .multiplyScalar(cosP)
    .addScaledVector(_flybyYawFwd, sinP)
    .normalize();

  const lookDist = Math.max(12, relCamPos.length());
  _flybyTarget
    .copy(relCamPos)
    .addScaledVector(_flybyYawFwd, cosP * lookDist)
    .addScaledVector(_flybyBaseUp, -sinP * lookDist);

  camera.up.copy(_flybyOrbitUp);
  camera.lookAt(_flybyTarget);
}

/**
 * Continuous, Zero-GC chase camera solver that eliminates 1-frame snaps at liftoff
 * (ground -> airborne), smoothly tracks terrain slope pitch/grade, and supports
 * unrestricted 360° horizontal & vertical free orbit without pole flips.
 */
export function updateChaseCameraRig(state: ChaseCameraState, input: ChaseCameraInput): void {
  const dt = Number.isFinite(input.dt) ? Math.max(0.001, Math.min(input.dt, 0.05)) : 1 / 60;
  const targetAirborne = input.isOnGround ? 0 : 1;

  if (input.snap || !state.initialized) {
    state.airborneBlend = targetAirborne;
    state.surgeLag = 0;
    state.gSag = 0;
    state.groundRollVibAmp = 0;
  } else {
    state.airborneBlend = THREE.MathUtils.damp(state.airborneBlend, targetAirborne, 1.85, dt);
  }

  const blend = THREE.MathUtils.clamp(state.airborneBlend, 0, 1);

  // Smooth ground-slope basis: follows terrain slope naturally while keeping cross-slope horizon comfortable
  if (input.groundNormal.lengthSq() > 1e-6) {
    _slopeRefUp.copy(input.earthUp).lerp(input.groundNormal, 0.75).normalize();
  } else {
    _slopeRefUp.copy(input.earthUp);
  }
  _gFwd.copy(input.vForward).addScaledVector(_slopeRefUp, -input.vForward.dot(_slopeRefUp));
  if (_gFwd.lengthSq() < 1e-5) {
    _gFwd.set(0, 0, -1);
  } else {
    _gFwd.normalize();
  }
  _gRight.crossVectors(_gFwd, _slopeRefUp).normalize();

  // Continuously blend reference frame from slope-aligned ground frame -> body-aligned air frame
  _refFwd.copy(_gFwd).lerp(input.vForward, blend);
  if (_refFwd.lengthSq() < 1e-6) {
    _refFwd.copy(input.vForward);
  } else {
    _refFwd.normalize();
  }
  _refUp.copy(_slopeRefUp).lerp(input.vUp, blend);
  if (_refUp.lengthSq() < 1e-6) {
    _refUp.copy(_slopeRefUp);
  } else {
    _refUp.normalize();
  }
  _refRight.crossVectors(_refFwd, _refUp);
  if (_refRight.lengthSq() < 1e-6) {
    _refRight.copy(_gRight).lerp(input.vRight, blend).normalize();
  } else {
    _refRight.normalize();
  }
  _refUp.crossVectors(_refRight, _refFwd).normalize();

  // Keep chase camera framing distance continuous across ground roll, nose rotation, and liftoff
  const groundDist = Math.max(16, input.distance * 0.92);
  const effDist = THREE.MathUtils.lerp(groundDist, input.distance, blend);

  const abExcess = Math.max(0, input.throttle - 0.85) / 0.15;
  const smoothAb = abExcess * abExcess * (3 - 2 * abExcess);
  const targetSurgeLag = THREE.MathUtils.clamp(
    (input.throttle - 0.55) * 1.45 + smoothAb * 0.30 + input.mach * 0.22,
    -0.45,
    1.25
  );
  const targetGSag = THREE.MathUtils.clamp((input.gForce - 1.0) * 0.14, -0.35, 0.95) * blend;
  const targetRollVib =
    input.isOnGround && input.speedKmh > 18
      ? Math.min(1, input.speedKmh / 220) * (input.isOnPavedRunway ? 0.016 : 0.042)
      : 0;

  if (input.snap || !state.initialized) {
    state.surgeLag = targetSurgeLag;
    state.gSag = targetGSag;
    state.groundRollVibAmp = targetRollVib;
  } else {
    state.surgeLag = THREE.MathUtils.damp(state.surgeLag, targetSurgeLag, 3.2, dt);
    state.gSag = THREE.MathUtils.damp(state.gSag, targetGSag, 5.4, dt);
    state.groundRollVibAmp = THREE.MathUtils.damp(state.groundRollVibAmp, targetRollVib, 7.5, dt);
  }

  const surgeScale = THREE.MathUtils.lerp(0.45, 1.0, blend);
  const chaseDistWithSurge = effDist + state.surgeLag * surgeScale;

  const cosP = Math.cos(input.pitchOffset);
  const sinP = Math.sin(input.pitchOffset);
  const sinY = Math.sin(input.yawOffset);
  const cosY = Math.cos(input.yawOffset);

  // Singularity-free spherical orbit basis: supports smooth 360° pitch & yaw loops without pole flips
  _yawFwd.copy(_refFwd).multiplyScalar(cosY).addScaledVector(_refRight, -sinY).normalize();
  _orbitUp.copy(_refUp).multiplyScalar(cosP).addScaledVector(_yawFwd, sinP).normalize();

  _desiredPos
    .copy(_yawFwd)
    .multiplyScalar(-cosP * chaseDistWithSurge)
    .addScaledVector(_refUp, sinP * chaseDistWithSurge - state.gSag);

  // Keep chase camera strictly above the sloped ground plane
  const aglSafe = input.isOnGround ? 0 : Math.max(0, input.altitudeMeters);
  const minCamAboveSlope = -(aglSafe * input.slopeCos + input.effectiveDrop) + 1.05;
  const camGroundDot = _desiredPos.dot(input.groundNormal);
  if (camGroundDot < minCamAboveSlope) {
    _desiredPos.addScaledVector(input.groundNormal, minCamAboveSlope - camGroundDot);
  }

  // Forward look-ahead lead behind tail; smoothly centers on aircraft when orbiting side/overhead/nose
  const tailFollowWeight = THREE.MathUtils.clamp((cosP * cosY - 0.15) / 0.70, 0, 1);
  const airlinerScale = THREE.MathUtils.clamp((input.distance - 38) / 50, 0, 1);
  _desiredGroundTarget
    .copy(_gFwd)
    .multiplyScalar((16 + airlinerScale * 10) * tailFollowWeight)
    .addScaledVector(_slopeRefUp, 0.72 + airlinerScale * 2.1);
  _desiredAirTarget
    .copy(input.vForward)
    .multiplyScalar((20 + airlinerScale * 12) * tailFollowWeight)
    .addScaledVector(input.vUp, 0.90 + airlinerScale * 2.4);
  _desiredTarget.lerpVectors(_desiredGroundTarget, _desiredAirTarget, blend);

  if (input.snap || !state.initialized) {
    state.camPos.copy(_desiredPos);
    state.camUp.copy(_orbitUp);
    state.camTarget.copy(_desiredTarget);
    state.initialized = true;
  } else {
    const posAlpha = 1 - Math.exp(-dt * 11.0);
    const upAlpha = 1 - Math.exp(-dt * 9.5);
    const targetAlpha = 1 - Math.exp(-dt * 8.5);
    state.camPos.lerp(_desiredPos, posAlpha);
    if (_tmpCamUp.copy(state.camUp).lerp(_orbitUp, upAlpha).lengthSq() < 1e-6) {
      state.camUp.copy(_orbitUp);
    } else {
      state.camUp.copy(_tmpCamUp).normalize();
    }
    state.camTarget.lerp(_desiredTarget, targetAlpha);
  }

  const finalGroundDot = state.camPos.dot(input.groundNormal);
  if (finalGroundDot < minCamAboveSlope) {
    state.camPos.addScaledVector(input.groundNormal, minCamAboveSlope - finalGroundDot);
  }
}

export function computeSmoothChaseTargetFov(
  mode: string,
  throttle: number,
  mach: number,
  gForce: number = 1.0
): number {
  const abFrac = THREE.MathUtils.clamp((throttle - 0.85) / 0.15, 0, 1);
  const smoothAb = abFrac * abFrac * (3 - 2 * abFrac);
  if (mode === 'cockpit') {
    const highGTunnel = Math.min(4.2, Math.max(0, gForce - 3.0) * 0.65);
    return THREE.MathUtils.clamp(68 + Math.min(7.5, mach * 4.5) + smoothAb * 2.1 - highGTunnel, 62, 77);
  }
  const abBoost = smoothAb * 3.8;
  return THREE.MathUtils.clamp(62 + mach * 10.5 + abBoost, 62, 78);
}

export interface CameraTransitionState {
  active: boolean;
  elapsedSec: number;
  durationSec: number;
  fromPos: THREE.Vector3;
  fromQuat: THREE.Quaternion;
  fromMode: string;
  toMode: string;
}

const _transEndQuat = new THREE.Quaternion();

export function createCameraTransitionState(initialMode: string = 'chase'): CameraTransitionState {
  return {
    active: false,
    elapsedSec: 0,
    durationSec: 0.28,
    fromPos: new THREE.Vector3(),
    fromQuat: new THREE.Quaternion(),
    fromMode: initialMode,
    toMode: initialMode,
  };
}

/**
 * Starts a brief, smooth pose/orientation blend when switching camera modes
 * without resetting or clamping 360° free-look yaw/pitch offsets.
 */
export function triggerCameraTransition(
  state: CameraTransitionState,
  fromMode: string,
  toMode: string,
  currentCamPos: THREE.Vector3,
  currentCamQuat: THREE.Quaternion
): void {
  if (fromMode === toMode) return;
  // Switching into or out of cockpit should seat immediately without clipping through rear fuselage/tail
  if (fromMode === 'cockpit' || toMode === 'cockpit') {
    state.active = false;
    state.fromMode = fromMode;
    state.toMode = toMode;
    return;
  }
  state.active = true;
  state.elapsedSec = 0;
  state.fromMode = fromMode;
  state.toMode = toMode;
  state.durationSec = 0.30;
  state.fromPos.copy(currentCamPos);
  state.fromQuat.copy(currentCamQuat);
}

/**
 * Applies smooth cubic ease-out blending from the previous camera pose to the active target pose.
 * Zero allocations per frame.
 */
export function blendCameraPoseTransition(
  state: CameraTransitionState,
  camera: THREE.Camera,
  dt: number
): void {
  if (!state.active) return;
  const safeDt = Number.isFinite(dt) ? Math.max(0.001, Math.min(dt, 0.05)) : 1 / 60;
  state.elapsedSec += safeDt;
  const rawT = THREE.MathUtils.clamp(state.elapsedSec / Math.max(0.05, state.durationSec), 0, 1);
  if (rawT >= 1) {
    state.active = false;
    return;
  }
  // Smooth ease-out cubic: 1 - (1 - t)^3
  const inv = 1 - rawT;
  const alpha = 1 - inv * inv * inv;
  _transEndQuat.copy(camera.quaternion);
  camera.position.lerpVectors(state.fromPos, camera.position, alpha);
  camera.quaternion.copy(state.fromQuat).slerp(_transEndQuat, alpha);
  camera.up.set(0, 1, 0).applyQuaternion(camera.quaternion);
}

