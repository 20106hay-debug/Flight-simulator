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

const _gFwd = new THREE.Vector3();
const _gRight = new THREE.Vector3();
const _slopeRefUp = new THREE.Vector3();
const _refFwd = new THREE.Vector3();
const _refUp = new THREE.Vector3();
const _refRight = new THREE.Vector3();
const _desiredPos = new THREE.Vector3();
const _desiredGroundTarget = new THREE.Vector3();
const _desiredAirTarget = new THREE.Vector3();
const _desiredTarget = new THREE.Vector3();

/**
 * Continuous, Zero-GC chase camera solver that eliminates 1-frame snaps at liftoff
 * (ground -> airborne), smoothly tracks terrain slope pitch/grade, and softens surge/FOV.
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

  _desiredPos
    .copy(_refFwd)
    .multiplyScalar(-cosP * cosY * chaseDistWithSurge)
    .addScaledVector(_refRight, cosP * sinY * chaseDistWithSurge)
    .addScaledVector(_refUp, sinP * chaseDistWithSurge - state.gSag);

  // Keep chase camera strictly above the sloped ground plane
  const aglSafe = input.isOnGround ? 0 : Math.max(0, input.altitudeMeters);
  const minCamAboveSlope = -(aglSafe * input.slopeCos + input.effectiveDrop) + 1.05;
  const camGroundDot = _desiredPos.dot(input.groundNormal);
  if (camGroundDot < minCamAboveSlope) {
    _desiredPos.addScaledVector(input.groundNormal, minCamAboveSlope - camGroundDot);
  }

  const airlinerScale = THREE.MathUtils.clamp((input.distance - 38) / 50, 0, 1);
  _desiredGroundTarget.copy(_gFwd).multiplyScalar(16 + airlinerScale * 10).addScaledVector(_slopeRefUp, 0.72 + airlinerScale * 2.1);
  _desiredAirTarget.copy(input.vForward).multiplyScalar(20 + airlinerScale * 12).addScaledVector(input.vUp, 0.90 + airlinerScale * 2.4);
  _desiredTarget.lerpVectors(_desiredGroundTarget, _desiredAirTarget, blend);

  if (input.snap || !state.initialized) {
    state.camPos.copy(_desiredPos);
    state.camUp.copy(_refUp);
    state.camTarget.copy(_desiredTarget);
    state.initialized = true;
  } else {
    const posAlpha = 1 - Math.exp(-dt * 11.0);
    const upAlpha = 1 - Math.exp(-dt * 9.5);
    const targetAlpha = 1 - Math.exp(-dt * 8.5);
    state.camPos.lerp(_desiredPos, posAlpha);
    state.camUp.lerp(_refUp, upAlpha).normalize();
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
