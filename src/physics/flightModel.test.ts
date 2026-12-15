import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  ATMOSPHERE_ALTITUDE_METERS,
  EARTH_RADIUS,
  FlightPhysics,
  MIN_ALTITUDE,
  computeAtmosphere,
  computeAircraftCapabilities,
  computeAltitudeWind,
  computeFlcsPitchLimitFactor,
  accumulateCloudWindUv,
  computeNavBearingAndDistance,
  computeOleoCompressionTarget,
  computeOleoTouchdownSpike,
  resolveGroundContactImpact,
  computeThrustReverserSafetyDecision,
  applyGroundFrictionAndBrakes,
  computeAtmosphericTurbulence,
  shapeStickInput,
  vector3ToLatLon,
} from './flightModel';
import {
  computePropulsionThrustFactor,
  getAircraftAeroPolar,
  stepRigidBodyAngularRates,
} from './aerodynamics';
import {
  createProceduralCloudsTexture,
  createVolumetricCloudLayerMesh,
} from '../models/earthAtmosphere';
import { latLonToVector3 } from '../models/runwayModel';
import { AIRCRAFT_REGISTRY, computeStabilatorPitchAngle, getAircraftAeroGeometry } from '../models/fighterJets';
import { computeGearTireDropProfile, getAircraftProfile } from '../data/aircraftConfigs';
import {
  createChaseCameraState,
  updateChaseCameraRig,
  computeSmoothChaseTargetFov,
  applyCameraDragDelta,
  wrapSignedCameraDeg,
  computeFreeOrbitCameraFrame,
  applyFlybyLookOffsets,
} from './chaseCamera';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';
import {
  isPointOnPavedAirportSurface,
  sampleProceduralTerrainBiome,
  sampleRenderedTileSurface,
} from '../models/terrainElevation';
import { computeAeroVaporState, computeLowAltWakeTrigger } from '../utils/performanceSystems';
import {
  buildDeterministicRoutePlan,
  computeAutonomousGuidance,
  offsetLatLonByBearing,
  resolveLocalEndpoint,
} from './aiAutopilot';
import { getCuratedOpen3dHkBuildings } from '../data/open3dHkBuildings';

const defaultF16 = AIRCRAFT_REGISTRY[0];
const baseUpgrades = { engine: 1, aerodynamics: 1, durability: 1, weapons: 1 };

test('1:1 Earth scale radius is 6,371,000 meters', () => {
  assert.equal(EARTH_RADIUS, 6371000);
});

test('latLonToVector3 <-> vector3ToLatLon round-trip preserves East/West sign and coordinates for RCTP', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const vec = latLonToVector3(rctp.lat, rctp.lon, 500);
  const res = vector3ToLatLon(vec);
  assert.ok(Math.abs(res.latitude - rctp.lat) < 0.005, `Expected lat near ${rctp.lat}, got ${res.latitude}`);
  assert.ok(Math.abs(res.longitude - rctp.lon) < 0.005, `Expected lon near ${rctp.lon}, got ${res.longitude}`);
});

test('spawnAtAirportRunway(RCTP) places F-16 flush on runway facing 053 deg', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const physics = new FlightPhysics(defaultF16, baseUpgrades);
  physics.spawnAtAirportRunway(rctp);

  const state = physics.update(0.016, {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  });

  assert.equal(state.isOnGround, true);
  assert.equal(state.gearDown, true);
  assert.ok(state.altitudeMeters <= 1, `Expected AGL <= 1m, got ${state.altitudeMeters}`);
  assert.ok(Math.abs(state.rollDeg) <= 1, `Expected wings-level rollDeg ~0, got ${state.rollDeg}`);
  assert.ok(
    Math.abs(state.headingDeg - rctp.runwayHeadingDeg) <= 2,
    `Expected heading near ${rctp.runwayHeadingDeg}, got ${state.headingDeg}`
  );
});

test('spawnAtAirportApproach(RCTP) aligns 5 NM (9,260m) glideslope at ~485m AGL', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const physics = new FlightPhysics(defaultF16, baseUpgrades);
  physics.spawnAtAirportApproach(rctp);

  const aptCenter = latLonToVector3(rctp.lat, rctp.lon, MIN_ALTITUDE);
  const distToRunway = physics.position.distanceTo(aptCenter);
  const agl = physics.position.length() - EARTH_RADIUS - MIN_ALTITUDE;

  assert.ok(Math.abs(distToRunway - 9260) < 120, `Expected ~9260m distance, got ${distToRunway}`);
  assert.ok(Math.abs(agl - 485) < 15, `Expected ~485m AGL, got ${agl}`);
  assert.equal(physics.gearDown, true);
  assert.equal(physics.flapsLevel, 2);
});

test('computeAtmosphere models ISA density and speed of sound drop up to 100 km boundary', () => {
  assert.equal(ATMOSPHERE_ALTITUDE_METERS, 100000);
  const sea = computeAtmosphere(0);
  const tropo = computeAtmosphere(11000);
  const strato = computeAtmosphere(25000);
  const meso = computeAtmosphere(70000);
  const karman = computeAtmosphere(100000);

  assert.ok(Math.abs(sea.densityKgM3 - 1.225) < 0.01);
  assert.ok(Math.abs(sea.speedOfSoundMs - 340.3) < 1.0);
  assert.ok(tropo.densityRatio < 0.35 && tropo.densityRatio > 0.25);
  assert.ok(tropo.speedOfSoundMs < 300);
  assert.ok(strato.densityRatio < 0.05);
  assert.ok(meso.densityKgM3 < strato.densityKgM3 && meso.densityKgM3 > 0);
  assert.ok(karman.densityKgM3 < meso.densityKgM3 && karman.densityKgM3 > 0 && karman.densityRatio < 0.001);
});

test('shapeStickInput applies GeoFS deadzone and calm non-linear expo near center', () => {
  assert.equal(shapeStickInput(0.05, 'soft'), 0);
  assert.equal(shapeStickInput(-0.06, 'standard'), 0);

  const gentleDeflection = shapeStickInput(0.35, 'soft');
  assert.ok(gentleDeflection > 0 && gentleDeflection < 0.12, `Expected calm < 0.12 for 0.35 soft input, got ${gentleDeflection}`);

  const fullSoft = shapeStickInput(1.0, 'soft');
  const fullSport = shapeStickInput(1.0, 'sport');
  assert.ok(Math.abs(fullSoft - 0.72) < 0.01);
  assert.ok(Math.abs(fullSport - 1.0) < 0.01);
});

test('high-G pull produces positive AoA, higher load factor, and bleeds more airspeed via induced drag', () => {
  const baseInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.5,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
    sasEnabled: true,
    sensitivity: 'standard' as const,
  };

  const levelSim = new FlightPhysics(defaultF16, baseUpgrades);
  const pullSim = new FlightPhysics(defaultF16, baseUpgrades);

  let levelState = levelSim.update(0.02, baseInputs);
  let pullState = pullSim.update(0.02, { ...baseInputs, pitch: 1.0 });

  for (let i = 0; i < 60; i++) {
    levelState = levelSim.update(0.02, baseInputs);
    pullState = pullSim.update(0.02, { ...baseInputs, pitch: 1.0 });
  }

  assert.ok(pullState.gForce > levelState.gForce + 1.0, `Expected pull G > level G (${pullState.gForce} vs ${levelState.gForce})`);
  assert.ok(pullState.aoaDeg > 2.0, `Expected positive AoA during pull-up, got ${pullState.aoaDeg}`);
  assert.ok(pullState.speedKmh < levelState.speedKmh, `Expected induced drag to bleed speed (${pullState.speedKmh} vs ${levelState.speedKmh})`);
});

test('wheel brakes decelerate realistically (~4.5 m/s^2) instead of stopping instantaneously', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const physics = new FlightPhysics(defaultF16, baseUpgrades);
  physics.spawnAtAirportRunway(rctp);

  // Simulate 75 m/s (~146 kt) landing rollout with brakes ON and idle throttle
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(physics.rotation);
  physics.velocity.copy(fwd).multiplyScalar(75);
  physics.setBrakes(true);

  const idleInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  };

  // Run 1.0 second (50 x 0.02s)
  for (let i = 0; i < 50; i++) {
    physics.update(0.02, idleInputs);
  }
  const speedAfter1s = physics.velocity.length();
  assert.ok(
    speedAfter1s > 65 && speedAfter1s < 72,
    `Expected realistic ~4.5-6 m/s decel in 1s from 75 m/s, got ${speedAfter1s.toFixed(2)} m/s`
  );

  // Run 18 more seconds -> should come to a full stop
  for (let i = 0; i < 900; i++) {
    physics.update(0.02, idleInputs);
  }
  assert.ok(physics.velocity.length() < 0.2, `Expected full stop after extended braking, got ${physics.velocity.length()}`);
});

test('post-landing flared nose pitch (+8 deg) smoothly settles onto nose gear instead of remaining tilted backward', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const physics = new FlightPhysics(defaultF16, baseUpgrades);
  physics.spawnAtAirportRunway(rctp);

  // Touchdown at 62 m/s with +8 deg nose-up flare and brakes applied
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(physics.rotation);
  physics.velocity.copy(fwd).multiplyScalar(62);
  physics.rotation.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 8 * THREE.MathUtils.DEG2RAD));
  physics.setBrakes(true);

  let state = physics.update(0.02, {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  });
  assert.ok(state.pitchDeg >= 5, `Expected initial flared touchdown pitch >= 5 deg, got ${state.pitchDeg}`);

  // Roll out for 2.5 seconds -> nose settles gently to 0 deg
  for (let i = 0; i < 125; i++) {
    state = physics.update(0.02, {
      pitch: 0,
      roll: 0,
      yaw: 0,
      throttle: 0,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
    });
  }
  assert.ok(Math.abs(state.pitchDeg) <= 1, `Expected nose gear settled <= 1 deg after rollout, got ${state.pitchDeg}`);
});

test('landing gear deployment animates smoothly over ~1.2 seconds', () => {
  const physics = new FlightPhysics(defaultF16, baseUpgrades);
  assert.equal(physics.gearDeployProgress, 0);

  physics.toggleGear();
  const baseInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.65,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  };

  // After 0.6s (~half cycle)
  let state = physics.update(0.02, baseInputs);
  for (let i = 0; i < 29; i++) {
    state = physics.update(0.02, baseInputs);
  }
  assert.ok(
    state.gearDeployProgress > 0.35 && state.gearDeployProgress < 0.7,
    `Expected mid-deployment progress ~0.5 at 0.6s, got ${state.gearDeployProgress}`
  );

  // After another 0.8s -> fully extended
  for (let i = 0; i < 40; i++) {
    state = physics.update(0.02, baseInputs);
  }
  assert.equal(state.gearDeployProgress, 1);
});

test('computeNavBearingAndDistance accurately computes bearing and distance between RCTP and RCSS', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const rcss = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCSS')!;
  const nav = computeNavBearingAndDistance(rctp.lat, rctp.lon, rcss.lat, rcss.lon);
  assert.ok(nav.distanceMeters > 26000 && nav.distanceMeters < 38000, `Expected ~31km, got ${nav.distanceMeters}`);
  assert.ok(nav.bearingDeg >= 75 && nav.bearingDeg <= 105, `Expected ~092 deg ENE, got ${nav.bearingDeg}`);
});

test('justSonicBoom fires once when accelerating across Mach 1.0', () => {
  const physics = new FlightPhysics(defaultF16, baseUpgrades);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(physics.rotation);
  physics.velocity.copy(fwd).multiplyScalar(320); // ~Mach 0.98 at 3800m

  let boomCount = 0;
  for (let i = 0; i < 120; i++) {
    const st = physics.update(0.02, {
      pitch: 0,
      roll: 0,
      yaw: 0,
      throttle: 1.0,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
    });
    if (st.justSonicBoom) boomCount++;
  }
  assert.equal(boomCount, 1, `Expected exactly 1 sonic boom crossing Mach 1.0, got ${boomCount}`);
});

test('touchdownEvent classifies smooth flared landing as BUTTER after airborne flight', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const physics = new FlightPhysics(defaultF16, baseUpgrades);
  physics.spawnAtAirportApproach(rctp);

  const glideInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.35,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  };

  // Fly airborne for 1.8s
  for (let i = 0; i < 90; i++) {
    physics.update(0.02, glideInputs);
  }

  // Place over flat RCTP runway threshold just above touchdown descending gently at -0.8 m/s (-157 fpm)
  const rwyPos = latLonToVector3(rctp.lat, rctp.lon, MIN_ALTITUDE + 0.12);
  const normal = rwyPos.clone().normalize();
  const qRwy = physics.buildHeadingQuaternion(normal, rctp.runwayHeadingDeg, 0);
  const rwyFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(qRwy);
  physics.position.copy(rwyPos);
  physics.rotation.copy(qRwy);
  physics.velocity.copy(rwyFwd).multiplyScalar(72).addScaledVector(normal, -0.8);

  const st = physics.update(0.02, { ...glideInputs, throttle: 0 });
  const event = st.touchdownEvent;
  assert.ok(event !== null && event !== undefined, 'Expected touchdownEvent upon ground contact');
  assert.equal(event!.grade, 'BUTTER');
});

test('arcade difficulty increases stall tolerance compared to realistic mode', () => {
  const realSim = new FlightPhysics(defaultF16, baseUpgrades);
  const arcSim = new FlightPhysics(defaultF16, baseUpgrades);

  // Set moderate slow airspeed (~58 m/s = 208 km/h above arcade IAS stall) and steep nose-up attitude (~21 deg AoA)
  const windAt3800 = computeAltitudeWind(3800, 25.08);
  for (const sim of [realSim, arcSim]) {
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
    sim.velocity.copy(fwd).multiplyScalar(58 + windAt3800.speedMs);
    sim.rotation.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 21 * THREE.MathUtils.DEG2RAD));
  }

  const realState = realSim.update(0.02, {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.2,
    firingCannon: false, launchMissile: false, airbrake: false, difficulty: 'realistic',
  });
  const arcState = arcSim.update(0.02, {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.2,
    firingCannon: false, launchMissile: false, airbrake: false, difficulty: 'arcade',
  });

  assert.equal(realState.isStalled, true);
  assert.equal(arcState.isStalled, false);
});

test('triggerLevelWings smoothly recovers banked attitude over ~1.5s instead of snapping in 1 frame', () => {
  const physics = new FlightPhysics(defaultF16, baseUpgrades);
  // Bank 55 deg right and pitch +25 deg nose up
  physics.rotation.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -55 * THREE.MathUtils.DEG2RAD));
  physics.rotation.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 25 * THREE.MathUtils.DEG2RAD));

  physics.triggerLevelWings();
  const baseInputs = {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.7,
    firingCannon: false, launchMissile: false, airbrake: false,
  };

  // Single frame (0.02s) must NOT snap straight to 0 deg roll
  const after1Frame = physics.update(0.02, baseInputs);
  assert.ok(Math.abs(after1Frame.rollDeg) > 35, `Expected gradual recovery >35 deg after 1 frame, got ${after1Frame.rollDeg}`);

  // After 2.2 seconds -> smoothly reaches level horizon
  let settled = after1Frame;
  for (let i = 0; i < 110; i++) {
    settled = physics.update(0.02, baseInputs);
  }
  assert.ok(Math.abs(settled.rollDeg) <= 1, `Expected settled roll <= 1 deg, got ${settled.rollDeg}`);
  assert.ok(Math.abs(settled.pitchDeg) <= 1, `Expected settled pitch <= 1 deg, got ${settled.pitchDeg}`);
  assert.equal(physics.levelingActive, false);
});

test('downward -35 deg dive accelerates decisively faster than level flight', () => {
  const levelSim = new FlightPhysics(defaultF16, baseUpgrades);
  const diveSim = new FlightPhysics(defaultF16, baseUpgrades);

  // Start both at 6000m cruising at 220 m/s; pitch diveSim nose down -35 deg along velocity
  for (const sim of [levelSim, diveSim]) {
    const up = sim.position.clone().normalize();
    sim.position.copy(up).multiplyScalar(EARTH_RADIUS + 6000 + MIN_ALTITUDE);
  }
  diveSim.rotation.multiply(
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -35 * THREE.MathUtils.DEG2RAD)
  );
  const diveFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(diveSim.rotation);
  diveSim.velocity.copy(diveFwd).multiplyScalar(220);

  const cruiseInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.65,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  };

  let levelState = levelSim.update(0.02, cruiseInputs);
  let diveState = diveSim.update(0.02, cruiseInputs);
  for (let i = 0; i < 100; i++) {
    levelState = levelSim.update(0.02, cruiseInputs);
    diveState = diveSim.update(0.02, cruiseInputs);
  }

  const levelGain = levelState.speedKmh - 792;
  const diveGain = diveState.speedKmh - 792;
  assert.ok(
    diveGain > levelGain + 55,
    `Expected strong dive speed gain (+55 km/h over level), got diveGain=${diveGain}, levelGain=${levelGain}`
  );
});

test('aircraft conforms pitch & roll to 15-deg sloped terrain, holds with brakes, and rolls downhill flush when brakes release', () => {
  // Synthetic 15-degree ramp rising monotonically toward North from base lat 24.0 deg
  const slopeAngleRad = 15 * THREE.MathUtils.DEG2RAD;
  const slopeGrade = Math.tan(slopeAngleRad); // ~0.2679 m rise per 1m North
  const baseLat = 24.0;
  const baseLon = 121.5;
  const rampHeightFn = (latDeg: number, _lonDeg: number) =>
    200 + (latDeg - baseLat) * 111320 * slopeGrade;

  // Case A: Facing North (0 deg) uphill with wheel brakes ON -> pitched +15 deg, stays planted at 0 m AGL & stationary
  const uphillSim = new FlightPhysics(defaultF16, baseUpgrades);
  uphillSim.setTerrainHeightFn(rampHeightFn);
  uphillSim.setBrakes(true);
  uphillSim.placeOnGroundAt(baseLat, baseLon, 0, 0);

  const idleInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  };

  let st = uphillSim.update(0.02, idleInputs);
  for (let i = 0; i < 40; i++) {
    st = uphillSim.update(0.02, idleInputs);
  }
  assert.equal(st.isOnGround, true);
  assert.equal(st.altitudeMeters, 0, `Expected 0 m AGL on sloped ground, got ${st.altitudeMeters}`);
  assert.ok(Math.abs(st.pitchDeg - 15) <= 2, `Expected +15 deg uphill pitch, got ${st.pitchDeg}`);
  assert.equal(st.speedKmh, 0, `Expected wheel brakes to hold stopped on 15 deg slope, got ${st.speedKmh}`);

  // Case B: Release wheel brakes facing downhill (180 deg) -> rolls downhill along slope and stays flush (0 m AGL, -15 deg pitch)
  uphillSim.placeOnGroundAt(baseLat + 0.005, baseLon, 180, 0);
  uphillSim.setBrakes(false);
  for (let i = 0; i < 120; i++) {
    st = uphillSim.update(0.02, idleInputs);
  }
  assert.equal(st.isOnGround, true, 'Aircraft must stay grounded while rolling downhill');
  assert.ok(st.altitudeMeters <= 1, `Expected <= 1 m AGL rolling downhill, got ${st.altitudeMeters}`);
  assert.ok(Math.abs(st.pitchDeg - -15) <= 2, `Expected -15 deg downhill pitch, got ${st.pitchDeg}`);
  assert.ok(st.speedKmh >= 18, `Expected gravity acceleration rolling downhill, got ${st.speedKmh} km/h`);

  // Case C: Facing East (090 deg) across the 15-deg North-rising slope -> wings tilt ~15 deg laterally and cornering grip prevents ice-sliding
  const crossSim = new FlightPhysics(defaultF16, baseUpgrades);
  crossSim.setTerrainHeightFn(rampHeightFn);
  crossSim.setBrakes(false);
  crossSim.placeOnGroundAt(baseLat, baseLon, 90, 0.25);
  const crossFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(crossSim.rotation);
  crossSim.velocity.copy(crossFwd).multiplyScalar(22);

  let crossState = crossSim.update(0.02, { ...idleInputs, throttle: 0.25 });
  for (let i = 0; i < 50; i++) {
    crossState = crossSim.update(0.02, { ...idleInputs, throttle: 0.25 });
  }
  assert.equal(crossState.isOnGround, true);
  assert.ok(crossState.altitudeMeters <= 1);
  assert.ok(
    Math.abs(Math.abs(crossState.rollDeg) - 15) <= 2.5,
    `Expected ~15 deg wing bank matching side-slope, got rollDeg=${crossState.rollDeg}`
  );
  const lateralSpeed = Math.abs(
    crossSim.velocity.dot(new THREE.Vector3(1, 0, 0).applyQuaternion(crossSim.rotation))
  );
  assert.ok(lateralSpeed < 1.2, `Expected strong lateral tire grip (< 1.2 m/s drift), got ${lateralSpeed.toFixed(2)}`);
});

test('alignToGroundNormal slerps physics.quaternion smoothly parallel to lastGroundNormal only when isOnGround is true', () => {
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  const airport = GLOBAL_AIRPORTS[0];
  sim.spawnAtAirportRunway(airport);

  // Tilt lastGroundNormal by 18 degrees around local right axis
  const localRight = new THREE.Vector3(1, 0, 0).applyQuaternion(sim.quaternion).normalize();
  const tiltedNormal = sim.lastGroundNormal
    .clone()
    .applyAxisAngle(localRight, 18 * THREE.MathUtils.DEG2RAD)
    .normalize();
  sim.lastGroundNormal.copy(tiltedNormal);

  // Airborne: alignToGroundNormal must be a complete no-op
  sim.isOnGround = false;
  const qAirBefore = sim.quaternion.clone();
  sim.alignToGroundNormal(0.02, 0);
  const airDelta = qAirBefore.angleTo(sim.quaternion);
  assert.equal(airDelta, 0, `Expected airborne alignToGroundNormal to do nothing, got angle delta ${airDelta}`);

  // On ground: first step smoothly interpolates partway (not an instant 1-frame snap)
  sim.isOnGround = true;
  const qGroundBefore = sim.quaternion.clone();
  sim.alignToGroundNormal(0.02, 0);
  const initialUp = new THREE.Vector3(0, 1, 0).applyQuaternion(qGroundBefore);
  const step1Up = new THREE.Vector3(0, 1, 0).applyQuaternion(sim.quaternion);
  const initialErrDeg = initialUp.angleTo(tiltedNormal) * THREE.MathUtils.RAD2DEG;
  const step1ErrDeg = step1Up.angleTo(tiltedNormal) * THREE.MathUtils.RAD2DEG;
  assert.ok(
    step1ErrDeg < initialErrDeg - 2 && step1ErrDeg > 2,
    `Expected gradual Slerp on step 1 (initialErr=${initialErrDeg.toFixed(2)} deg, step1Err=${step1ErrDeg.toFixed(2)} deg)`
  );

  // Continued Slerp steps converge aircraft up axis parallel to lastGroundNormal (< 0.25 deg)
  for (let i = 0; i < 30; i++) {
    sim.alignToGroundNormal(0.02, 0);
  }
  const convergedUp = new THREE.Vector3(0, 1, 0).applyQuaternion(sim.quaternion);
  const finalErrDeg = convergedUp.angleTo(tiltedNormal) * THREE.MathUtils.RAD2DEG;
  assert.ok(
    finalErrDeg < 0.25,
    `Expected physics.quaternion up axis to converge parallel to lastGroundNormal (< 0.25 deg), got ${finalErrDeg.toFixed(3)} deg`
  );
});

test('horizontal stabilator trailing edge deflects UP on nose-up pitch (+) and DOWN on nose-down pitch (-)', () => {
  const stabPivot = new THREE.Group();
  const trailingEdgeLocal = new THREE.Vector3(0, 0, 1.4);

  // Nose-up pitch (+0.75, W/ArrowUp): trailing edge (+Z) must move UP (+Y)
  stabPivot.rotation.x = computeStabilatorPitchAngle(0.75);
  stabPivot.updateMatrixWorld(true);
  const trailingUp = trailingEdgeLocal.clone().applyMatrix4(stabPivot.matrixWorld);
  assert.ok(
    trailingUp.y > 0.25,
    `Expected trailing edge +Y > 0.25 on nose-up pitch, got y=${trailingUp.y.toFixed(3)}`
  );

  // Nose-down pitch (-0.75, S/ArrowDown): trailing edge (+Z) must move DOWN (-Y)
  stabPivot.rotation.x = computeStabilatorPitchAngle(-0.75);
  stabPivot.updateMatrixWorld(true);
  const trailingDown = trailingEdgeLocal.clone().applyMatrix4(stabPivot.matrixWorld);
  assert.ok(
    trailingDown.y < -0.25,
    `Expected trailing edge -Y < -0.25 on nose-down pitch, got y=${trailingDown.y.toFixed(3)}`
  );
});

test('taxiing across rugged undulating terrain filters lastGroundNormal and eliminates high-frequency attitude jitter', () => {
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  const baseLat = 24.1;
  const baseLon = 121.4;
  // Corrugated bumpy terrain with 1.8m ridges every ~12m + gentle 6-deg cross-slope
  sim.setTerrainHeightFn((latDeg, lonDeg) => {
    const northMeters = (latDeg - baseLat) * 111320;
    const eastMeters = (lonDeg - baseLon) * 111320 * Math.cos(baseLat * THREE.MathUtils.DEG2RAD);
    return 150 + eastMeters * 0.1 + Math.sin(northMeters * 0.52) * 1.4;
  });
  sim.setBrakes(false);
  sim.placeOnGroundAt(baseLat, baseLon, 0, 0.25);

  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.quaternion);
  sim.velocity.copy(fwd).multiplyScalar(24); // ~47 kt taxi across bumps

  let prevQ = sim.quaternion.clone();
  let maxFrameDeltaDeg = 0;
  let lastState = sim.update(0.02, {
    pitch: 0,
    roll: 0.8, // Active lateral roll input must not rock wings on the ground
    yaw: 0,
    throttle: 0.25,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  });

  for (let i = 0; i < 80; i++) {
    prevQ.copy(sim.quaternion);
    lastState = sim.update(0.02, {
      pitch: 0,
      roll: 0.8,
      yaw: 0,
      throttle: 0.25,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
    });
    const deltaDeg = prevQ.angleTo(sim.quaternion) * THREE.MathUtils.RAD2DEG;
    if (deltaDeg > maxFrameDeltaDeg) {
      maxFrameDeltaDeg = deltaDeg;
    }
    assert.equal(lastState.isOnGround, true, `Expected grounded at step ${i}`);
  }

  assert.ok(lastState.altitudeMeters <= 1, `Expected <= 1m AGL over bumps, got ${lastState.altitudeMeters}`);
  assert.ok(
    maxFrameDeltaDeg < 1.2,
    `Expected smooth per-frame attitude transitions (< 1.2 deg/frame) over bumpy terrain, got ${maxFrameDeltaDeg.toFixed(3)} deg`
  );
  assert.ok(
    Math.abs(lastState.rollDeg) <= 8,
    `Expected grounded gear + Slerp to stay aligned to slope instead of rolling from stick input, got rollDeg=${lastState.rollDeg}`
  );
});

test('ground taxi steering turns smoothly via roll (A/D or joystick) AND yaw (Q/E) at slow taxi speeds and deflects nosewheel', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  sim.spawnAtAirportRunway(rctp);

  const initialHeading = rctp.runwayHeadingDeg;
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
  // Slow taxi at 7 m/s (~13.6 kt)
  sim.velocity.copy(fwd).multiplyScalar(7.0);

  // Case 1: Steer RIGHT using roll stick/D key only (yaw = 0)
  let st = sim.update(0.02, {
    pitch: 0,
    roll: 0.85,
    yaw: 0,
    throttle: 0.28,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  });
  for (let i = 0; i < 45; i++) {
    st = sim.update(0.02, {
      pitch: 0,
      roll: 0.85,
      yaw: 0,
      throttle: 0.28,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
    });
  }
  let deltaRight = st.headingDeg - initialHeading;
  if (deltaRight < -180) deltaRight += 360;
  assert.ok(deltaRight >= 8, `Expected right taxi turn >= 8 deg via roll/joystick, got delta=${deltaRight}`);
  assert.ok((st.noseWheelSteerRad ?? 0) < -0.15, `Expected right nosewheel angle (< -0.15 rad), got ${st.noseWheelSteerRad}`);
  assert.equal(st.isOnGround, true);

  // Case 2: Steer LEFT using yaw rudder Q key only (roll = 0)
  const headingBeforeLeft = st.headingDeg;
  for (let i = 0; i < 65; i++) {
    st = sim.update(0.02, {
      pitch: 0,
      roll: 0,
      yaw: -0.9,
      throttle: 0.28,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
    });
  }
  let deltaLeft = st.headingDeg - headingBeforeLeft;
  if (deltaLeft > 180) deltaLeft -= 360;
  assert.ok(deltaLeft <= -10, `Expected left taxi turn <= -10 deg via Q rudder, got delta=${deltaLeft}`);
  assert.ok((st.noseWheelSteerRad ?? 0) > 0.15, `Expected left nosewheel angle (> 0.15 rad), got ${st.noseWheelSteerRad}`);
});

test('oleo gearCompression spikes on touchdown impact and relaxes smoothly to static weight compression', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  sim.spawnAtAirportApproach(rctp);

  const airState = sim.update(0.02, {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.35,
    firingCannon: false, launchMissile: false, airbrake: false,
  });
  assert.ok((airState.gearCompression ?? 0) < 0.05, 'Airborne gear must be uncompressed');

  // Touch down firmly at -3.8 m/s sink rate
  const rwyPos = latLonToVector3(rctp.lat, rctp.lon, MIN_ALTITUDE + 0.08);
  const normal = rwyPos.clone().normalize();
  const qRwy = sim.buildHeadingQuaternion(normal, rctp.runwayHeadingDeg, 0);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(qRwy);
  sim.position.copy(rwyPos);
  sim.rotation.copy(qRwy);
  sim.velocity.copy(fwd).multiplyScalar(70).addScaledVector(normal, -3.8);

  const impactState = sim.update(0.02, {
    pitch: 0, roll: 0, yaw: 0, throttle: 0,
    firingCannon: false, launchMissile: false, airbrake: false,
  });
  assert.ok(
    (impactState.gearCompression ?? 0) >= 0.7,
    `Expected strong impact spike >= 0.7, got ${impactState.gearCompression}`
  );

  // Settle after 1.5s rollout
  let settled = impactState;
  for (let i = 0; i < 75; i++) {
    settled = sim.update(0.02, {
      pitch: 0, roll: 0, yaw: 0, throttle: 0,
      firingCannon: false, launchMissile: false, airbrake: false,
    });
  }
  assert.ok(
    (settled.gearCompression ?? 1) < (impactState.gearCompression ?? 1) - 0.25,
    `Expected oleo strut to rebound toward static load (impact=${impactState.gearCompression}, settled=${settled.gearCompression})`
  );
});

test('driving continuously from uphill +14 deg ramp over ridge crest onto downhill -14 deg slope stays grounded and matches slope angle', () => {
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  const baseLat = 24.25;
  const baseLon = 121.35;
  const crestDistM = 120;
  const maxGrade = Math.tan(14 * THREE.MathUtils.DEG2RAD); // ~0.2493

  // Smooth C1 hilltop ridge: rises +14 deg up to 120m North, rounds smoothly over 18m crest, then descends -14 deg
  sim.setTerrainHeightFn((latDeg, _lonDeg) => {
    const northM = (latDeg - baseLat) * 111320;
    const dx = northM - crestDistM;
    return 180 - Math.sqrt(dx * dx + 324) * maxGrade;
  });

  sim.setBrakes(false);
  sim.placeOnGroundAt(baseLat, baseLon, 0, 0.35);
  const startFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
  sim.velocity.copy(startFwd).multiplyScalar(16);

  const taxiInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.32,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  };

  let minPitchObserved = Infinity;
  let maxPitchObserved = -Infinity;
  let maxAglObserved = 0;

  // Drive ~250 meters total across the ridge crest onto the backside downhill slope
  for (let i = 0; i < 650; i++) {
    const st = sim.update(0.02, taxiInputs);
    assert.equal(st.isOnGround, true, `Must remain grounded across crest at step ${i} (AGL=${st.altitudeMeters})`);
    if (st.pitchDeg > maxPitchObserved) maxPitchObserved = st.pitchDeg;
    if (st.pitchDeg < minPitchObserved) minPitchObserved = st.pitchDeg;
    if (st.altitudeMeters > maxAglObserved) maxAglObserved = st.altitudeMeters;
  }

  assert.ok(maxAglObserved <= 1, `Expected continuous ground contact <= 1m AGL over crest, got ${maxAglObserved}`);
  assert.ok(maxPitchObserved >= 11, `Expected uphill +11..+14 deg pitch before crest, got ${maxPitchObserved}`);
  assert.ok(minPitchObserved <= -11, `Expected downhill -11..-14 deg pitch after crest, got ${minPitchObserved}`);
});

test('sampleRenderedTileSurface matches flat RCTP runway and aligns jet pitch/roll flush on procedural hillside triangles', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const rwyTri = sampleRenderedTileSurface(rctp.lat, rctp.lon, 13, 36, GLOBAL_AIRPORTS);
  assert.equal(rwyTri.elevationMeters, 0);
  assert.equal(rwyTri.dhNorth, 0);
  assert.equal(rwyTri.dhEast, 0);

  // Sample hillside point ~9 km SE of RCTP (outside 7200m flatten skirt)
  const hillLat = rctp.lat - 0.065;
  const hillLon = rctp.lon + 0.075;
  const hillTri = sampleRenderedTileSurface(hillLat, hillLon, 13, 36, GLOBAL_AIRPORTS);
  assert.ok(hillTri.elevationMeters > 10, `Expected non-zero mountain elevation, got ${hillTri.elevationMeters}`);
  assert.ok(
    Math.hypot(hillTri.dhNorth, hillTri.dhEast) > 0.01,
    `Expected sloped triangle gradients outside airport, got dhN=${hillTri.dhNorth}, dhE=${hillTri.dhEast}`
  );

  // Place aircraft using default GeoTerrainSystem rendered tile surface -> body up axis equals triangle normal
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  sim.setRenderedTileSegs(36);
  sim.placeOnGroundAt(hillLat, hillLon, 90, 0);
  const st = sim.update(0.02, {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  });

  const expectedPitchDeg = Math.atan(hillTri.dhEast) * THREE.MathUtils.RAD2DEG;
  const expectedRollDeg = Math.atan(-hillTri.dhNorth) * THREE.MathUtils.RAD2DEG;
  assert.ok(
    Math.abs(st.pitchDeg - expectedPitchDeg) <= 1.5,
    `Expected pitch ~${expectedPitchDeg.toFixed(1)} deg matching triangle slope, got ${st.pitchDeg}`
  );
  assert.ok(
    Math.abs(Math.abs(st.rollDeg) - Math.abs(expectedRollDeg)) <= 1.5,
    `Expected roll ~${expectedRollDeg.toFixed(1)} deg matching triangle cross-slope, got ${st.rollDeg}`
  );
});

test('multi-point footprint solver prevents nose, tail, and wingtips from clipping into concave V-valleys and narrow ditches', () => {
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  const baseLat = 24.5;
  const baseLon = 121.6;
  // Steep symmetric V-valley trough centered along baseLat: elev rises at 22 deg both ahead (+North) and behind (-North)
  // AND steep lateral side walls rising East/West
  const vSlope = Math.tan(22 * THREE.MathUtils.DEG2RAD); // ~0.404 m per meter
  const vValleyHeightFn = (latDeg: number, lonDeg: number) => {
    const northM = (latDeg - baseLat) * 111320;
    const eastM = (lonDeg - baseLon) * 111320 * Math.cos(baseLat * THREE.MathUtils.DEG2RAD);
    return 120 + Math.abs(northM) * vSlope + Math.abs(eastM) * 0.25;
  };

  sim.setTerrainHeightFn(vValleyHeightFn);
  sim.setBrakes(false);
  sim.placeOnGroundAt(baseLat, baseLon, 0, 0);

  const st = sim.update(0.02, {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  });

  assert.equal(st.isOnGround, true);
  assert.equal(sim.isOnPavedRunway, false);

  // Verify every rotated physical contact & guard point (nose, tail, left/right wingtips, all 3 wheels) stays >= local terrain elevation
  const bodyPoints = [
    new THREE.Vector3(0, -MIN_ALTITUDE, -3.9),
    new THREE.Vector3(-1.35, -MIN_ALTITUDE, 1.25),
    new THREE.Vector3(1.35, -MIN_ALTITUDE, 1.25),
    new THREE.Vector3(0, -0.35, -7.2),
    new THREE.Vector3(0, -0.55, 6.8),
    new THREE.Vector3(-4.7, -0.35, 1.1),
    new THREE.Vector3(4.7, -0.35, 1.1),
  ];

  for (const pt of bodyPoints) {
    const worldPt = sim.position.clone().add(pt.clone().applyQuaternion(sim.quaternion));
    const unitUp = worldPt.clone().normalize();
    const latitude = Math.asin(Math.max(-1, Math.min(1, unitUp.y))) * THREE.MathUtils.RAD2DEG;
    const longitude = Math.atan2(-unitUp.z, unitUp.x) * THREE.MathUtils.RAD2DEG;
    const localElev = vValleyHeightFn(latitude, longitude);
    const ptAlt = worldPt.length() - EARTH_RADIUS;
    assert.ok(
      ptAlt >= localElev - 0.15,
      `Expected airframe/gear point (${pt.x}, ${pt.y}, ${pt.z}) alt=${ptAlt.toFixed(2)}m >= valley terrain=${localElev.toFixed(2)}m`
    );
  }
});

test('computeAltitudeWind models surface Ekman boundary layer, 11 km Jet Stream core, and safe NaN clamping', () => {
  const surface = computeAltitudeWind(0, 35);
  const midTropo = computeAltitudeWind(4500, 35);
  const jetCore = computeAltitudeWind(11000, 35);
  const tropicalTrade = computeAltitudeWind(3000, 10);
  const clampedInvalid = computeAltitudeWind(Number.NaN, -999);

  assert.ok(surface.speedMs >= 5 && surface.speedMs <= 10, `Surface wind should be calm, got ${surface.speedMs} m/s`);
  assert.ok(midTropo.speedMs > surface.speedMs, 'Mid-troposphere wind should exceed surface friction layer');
  assert.ok(jetCore.speedMs > 40 && jetCore.jetStreamFactor > 0.95, `Expected strong 11km jet stream >40 m/s, got ${jetCore.speedMs}`);
  assert.ok(jetCore.eastMs > 0, 'Mid-latitude westerlies should blow eastward (+eastMs)');
  assert.ok(tropicalTrade.eastMs < 0, 'Tropical trade belt (<15 deg) should blow westward (-eastMs)');
  assert.ok(Number.isFinite(clampedInvalid.speedMs) && Number.isFinite(clampedInvalid.uvOffsetPerSec.u));
});

test('accumulateCloudWindUv and volumetric cloud layer update cloud UV coordinates subtly without overflow', () => {
  const cloudsTex = createProceduralCloudsTexture();
  const cloudLayer = createVolumetricCloudLayerMesh(cloudsTex, true);
  const wind = computeAltitudeWind(11000, 35);

  let uv = { u: 0.999, v: 0.002 };
  for (let i = 0; i < 60; i++) {
    uv = accumulateCloudWindUv(uv, wind, 0.05);
  }

  assert.ok(uv.u >= 0 && uv.u < 1, `Wrapped U must remain in [0, 1), got ${uv.u}`);
  assert.ok(uv.v >= 0 && uv.v < 1, `Wrapped V must remain in [0, 1), got ${uv.v}`);
  assert.ok(uv.u !== 0.999, 'Cloud U coordinate must drift from altitude wind');

  cloudLayer.update(
    new THREE.Vector3(0, EARTH_RADIUS + 11000, 0),
    new THREE.Vector3(0.4, 0.8, 0.3),
    uv,
    'noon',
    0.64,
    11000,
    3.0
  );

  const shaderMat = cloudLayer.mesh.material as THREE.ShaderMaterial;
  const uWindUniform = shaderMat.uniforms.uWindUvOffset.value as THREE.Vector2;
  assert.ok(Math.abs(uWindUniform.x - uv.u) < 1e-6);
  assert.ok(Math.abs(uWindUniform.y - uv.v) < 1e-6);
  assert.ok(Math.abs(cloudsTex.offset.x - uv.u) < 1e-6);

  cloudLayer.dispose();
  cloudsTex.dispose();
});

test('11km jetstream crosswind produces realistic driftDeg and tasKnots delta while parked aircraft stays stationary', () => {
  // 1. Parked aircraft on flat runway must stay steady without drifting from wind
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const parked = new FlightPhysics(defaultF16, baseUpgrades);
  parked.spawnAtAirportRunway(rctp);
  parked.setBrakes(true);
  const idleInputs = {
    pitch: 0, roll: 0, yaw: 0, throttle: 0,
    firingCannon: false, launchMissile: false, airbrake: false,
  };
  let parkedSt = parked.update(0.02, idleInputs);
  for (let i = 0; i < 30; i++) {
    parkedSt = parked.update(0.02, idleInputs);
  }
  assert.equal(parkedSt.speedKmh, 0);
  assert.equal(parkedSt.driftDeg, 0);

  // 2. Aircraft flying North (000 deg) at 11 km altitude across strong mid-lat Eastward jetstream
  const jet = new FlightPhysics(defaultF16, baseUpgrades);
  const pos11km = latLonToVector3(36.0, 121.0, 11000 + MIN_ALTITUDE);
  const up11km = pos11km.clone().normalize();
  jet.position.copy(pos11km);
  jet.rotation.copy(jet.buildHeadingQuaternion(up11km, 0, 0));
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(jet.rotation);
  jet.velocity.copy(fwd).multiplyScalar(250);

  let airSt = jet.update(0.02, { ...idleInputs, throttle: 0.72 });
  for (let i = 0; i < 40; i++) {
    airSt = jet.update(0.02, { ...idleInputs, throttle: 0.72 });
  }
  assert.ok(Math.abs(airSt.driftDeg ?? 0) > 0.5, `Expected crosswind driftDeg > 0.5 deg in 11km jetstream, got ${airSt.driftDeg}`);
  assert.ok((airSt.tasKnots ?? 0) > 200);
});

test('ground effect cushion activates below 18m AGL and reduces climb/level sink vs 50m AGL', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const lowSim = new FlightPhysics(defaultF16, baseUpgrades);
  const highSim = new FlightPhysics(defaultF16, baseUpgrades);

  const lowPos = latLonToVector3(rctp.lat, rctp.lon, 2.5 + MIN_ALTITUDE);
  const highPos = latLonToVector3(rctp.lat, rctp.lon, 50.0 + MIN_ALTITUDE);
  for (const [sim, pos] of [[lowSim, lowPos], [highSim, highPos]] as const) {
    const up = pos.clone().normalize();
    sim.position.copy(pos);
    sim.rotation.copy(sim.buildHeadingQuaternion(up, rctp.runwayHeadingDeg, 0));
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
    sim.velocity.copy(fwd).multiplyScalar(92);
  }

  const inputs = {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.48,
    firingCannon: false, launchMissile: false, airbrake: false, sasEnabled: false,
  };
  let lowSt = lowSim.update(0.02, inputs);
  let highSt = highSim.update(0.02, inputs);
  for (let i = 0; i < 20; i++) {
    lowSt = lowSim.update(0.02, inputs);
    highSt = highSim.update(0.02, inputs);
  }

  assert.ok((lowSt.groundEffectPct ?? 0) >= 50, `Expected groundEffectPct >= 50 at 2.5m AGL, got ${lowSt.groundEffectPct}`);
  assert.equal(highSt.groundEffectPct, 0);
  assert.ok(lowSt.gForce > highSt.gForce, `Expected stronger lift G inside ground effect (${lowSt.gForce} vs ${highSt.gForce})`);
  assert.ok(lowSt.vsiFpm > highSt.vsiFpm, `Expected reduced sink rate inside ground effect (${lowSt.vsiFpm} vs ${highSt.vsiFpm} fpm)`);
});

test('fpaDeg accurately reflects downward dive flight path angle', () => {
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  const up = sim.position.clone().normalize();
  sim.rotation.copy(sim.buildHeadingQuaternion(up, 53, -18 * THREE.MathUtils.DEG2RAD));
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
  sim.velocity.copy(fwd).multiplyScalar(220);

  const st = sim.update(0.016, {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.65,
    firingCannon: false, launchMissile: false, airbrake: false,
  });
  assert.ok((st.fpaDeg ?? 0) < -12 && (st.fpaDeg ?? 0) > -24, `Expected fpaDeg near -18 deg, got ${st.fpaDeg}`);
});

test('computeAeroVaporState and getAircraftAeroGeometry enforce physical vapor altitudes & multi-engine coordinates', () => {
  const groundVapor = computeAeroVaporState({
    isOnGround: true, altitudeMeters: 0, gForce: 5, aoaDeg: 14, mach: 0.3, iasKnots: 150,
  });
  assert.equal(groundVapor.emitWingtipVortex, false);
  assert.equal(groundVapor.emitContrail, false);

  const lowHighGVapor = computeAeroVaporState({
    isOnGround: false, altitudeMeters: 2200, gForce: 6.2, aoaDeg: 14, mach: 0.72, iasKnots: 390,
  });
  assert.equal(lowHighGVapor.emitWingtipVortex, true);
  assert.ok(lowHighGVapor.vortexIntensity > 0.7);
  assert.equal(lowHighGVapor.emitContrail, false);

  const cruiseContrail = computeAeroVaporState({
    isOnGround: false, altitudeMeters: 10800, gForce: 1.0, aoaDeg: 2.5, mach: 0.85, iasKnots: 310,
  });
  assert.equal(cruiseContrail.emitWingtipVortex, false);
  assert.equal(cruiseContrail.emitContrail, true);
  assert.ok(cruiseContrail.contrailIntensity > 0.6);

  const darkstarGeo = getAircraftAeroGeometry('darkstar');
  const f16Geo = getAircraftAeroGeometry('f16');
  assert.equal(darkstarGeo.engineNozzleOffsets.length, 2);
  assert.equal(f16Geo.engineNozzleOffsets.length, 1);
  assert.ok(darkstarGeo.halfWingSpanM > f16Geo.halfWingSpanM);
});

test('AI route planner resolves Victoria Harbour / VHHH and advances waypoints + 3-deg ILS auto-gear/flaps + rollout completion', () => {
  const rctp = resolveLocalEndpoint('RCTP', GLOBAL_AIRPORTS)!;
  const vhhh = resolveLocalEndpoint('VHHH', GLOBAL_AIRPORTS)!;
  const hkHarbour = resolveLocalEndpoint('維多利亞港', GLOBAL_AIRPORTS)!;

  assert.equal(rctp.icao, 'RCTP');
  assert.equal(vhhh.icao, 'VHHH');
  assert.ok(Math.abs(hkHarbour.lat - 22.2908) < 0.01 && Math.abs(hkHarbour.lon - 114.1655) < 0.01);

  const plan = buildDeterministicRoutePlan(rctp, vhhh, 450);
  assert.equal(plan.waypoints.length, 4);

  // 1. Waypoint capture within radius advances activeWaypointIndex cleanly
  const nearWp0 = {
    latitude: plan.waypoints[0].lat,
    longitude: plan.waypoints[0].lon,
    altitudeMeters: 4200,
    speedKnots: 440,
    headingDeg: 245,
    isOnGround: false,
    gearDown: false,
    flapsLevel: 0,
  };
  const enrouteCmd = computeAutonomousGuidance(nearWp0, plan);
  assert.ok(enrouteCmd.nextWaypointIndex >= 1, `Expected waypoint capture advance >= 1, got ${enrouteCmd.nextWaypointIndex}`);

  // 2. Final leg aligned at 7.5 km (~4 NM) on 3-deg glideslope commands gearDown=true and flaps>=2
  plan.activeWaypointIndex = plan.waypoints.length - 1;
  const alignedSpot = offsetLatLonByBearing(vhhh.lat, vhhh.lon, (vhhh.runwayHeadingDeg! + 180) % 360, 7500);
  const ilsCmd = computeAutonomousGuidance(
    {
      latitude: alignedSpot.lat,
      longitude: alignedSpot.lon,
      altitudeMeters: 410,
      speedKnots: 185,
      headingDeg: vhhh.runwayHeadingDeg!,
      isOnGround: false,
      gearDown: false,
      flapsLevel: 0,
    },
    plan
  );
  assert.equal(ilsCmd.phase, 'APPROACH');
  assert.equal(ilsCmd.desiredGearDown, true);
  assert.ok(ilsCmd.desiredFlapsLevel >= 2);
  assert.ok(ilsCmd.targetSpeedKnots <= 185);

  // 3. Touchdown on destination runway applies brakes until parked -> COMPLETED
  const rollingCmd = computeAutonomousGuidance(
    {
      latitude: vhhh.lat,
      longitude: vhhh.lon,
      altitudeMeters: 0,
      speedKnots: 92,
      headingDeg: vhhh.runwayHeadingDeg!,
      isOnGround: true,
      gearDown: true,
      flapsLevel: 3,
    },
    plan
  );
  assert.equal(rollingCmd.desiredBrakes, true);
  assert.equal(rollingCmd.completed, false);

  const parkedCmd = computeAutonomousGuidance(
    {
      latitude: vhhh.lat,
      longitude: vhhh.lon,
      altitudeMeters: 0,
      speedKnots: 8,
      headingDeg: vhhh.runwayHeadingDeg!,
      isOnGround: true,
      gearDown: true,
      flapsLevel: 3,
    },
    plan
  );
  assert.equal(parkedCmd.phase, 'COMPLETED');
  assert.equal(parkedCmd.completed, true);

  // 4. Non-runway landmark arrival (Victoria Harbour) completes overflight cleanly
  const harbourPlan = buildDeterministicRoutePlan(rctp, hkHarbour, 420);
  harbourPlan.activeWaypointIndex = harbourPlan.waypoints.length - 1;
  const overHarbour = computeAutonomousGuidance(
    {
      latitude: hkHarbour.lat,
      longitude: hkHarbour.lon,
      altitudeMeters: 600,
      speedKnots: 280,
      headingDeg: 90,
      isOnGround: false,
      gearDown: false,
      flapsLevel: 0,
    },
    harbourPlan
  );
  assert.equal(overHarbour.phase, 'COMPLETED');
  assert.equal(overHarbour.completed, true);
});

test('Open3DHK building catalog includes IFC/ICC/Tsing Ma, keeps VHHH runway clear, and HK coastal channel matches sea level', () => {
  const buildings = getCuratedOpen3dHkBuildings();
  assert.ok(buildings.length >= 200, `Expected dense Open3DHK catalog >= 200 buildings, got ${buildings.length}`);
  assert.ok(buildings.some((b) => b.name.includes('Two IFC') && b.heightM > 400));
  assert.ok(buildings.some((b) => b.name.includes('ICC') && b.heightM > 480));
  assert.ok(buildings.some((b) => b.name.includes('Tsing Ma')));

  for (const b of buildings) {
    assert.equal(
      isPointOnPavedAirportSurface(b.lat, b.lon, GLOBAL_AIRPORTS),
      false,
      `Open3DHK building ${b.name} must stay clear of paved airport runways`
    );
  }

  // Mid-Victoria Harbour central shipping lane should be open sea (landFactor ~0, elev ~0)
  const harbourMid = sampleProceduralTerrainBiome(22.2896, 114.165, GLOBAL_AIRPORTS);
  assert.ok(harbourMid.elev < 2, `Expected sea level in Victoria Harbour channel, got ${harbourMid.elev}`);
  assert.ok(harbourMid.landFactor < 0.25, `Expected ocean biome in harbour channel, got landFactor=${harbourMid.landFactor}`);

  // Victoria Peak backdrop ridge reaches high elevation (> 450m)
  const peak = sampleProceduralTerrainBiome(22.2712, 114.1498, GLOBAL_AIRPORTS);
  assert.ok(peak.elev > 450, `Expected Victoria Peak elevation > 450m, got ${peak.elev}`);
  assert.ok(peak.landFactor >= 0.95, `Expected Peak landFactor near 1, got ${peak.landFactor}`);
});

test('FlightPhysics autopilot smoothly steers heading and climbs/descends to target altitude', () => {
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  const neutralInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.65,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  };
  const ap = {
    enabled: true,
    headingHold: true,
    targetHeadingDeg: 115,
    altitudeHold: true,
    targetAltitudeMeters: 4600,
    speedHold: true,
    targetSpeedKnots: 430,
  };

  let st = sim.update(0.02, neutralInputs, ap);
  for (let i = 0; i < 2250; i++) {
    st = sim.update(0.02, neutralInputs, ap);
  }

  let hdgDiff = Math.abs(st.headingDeg - 115);
  if (hdgDiff > 180) hdgDiff = 360 - hdgDiff;
  const mslAlt = sim.altitude - MIN_ALTITUDE;
  assert.ok(hdgDiff < 6, `Expected autopilot heading convergence near 115 deg, got ${st.headingDeg}`);
  assert.ok(
    mslAlt > 4550 && mslAlt < 4650,
    `Expected autopilot climb to converge at 4600m MSL from 3800m, got ${mslAlt.toFixed(1)}m`
  );
});

test('WeatherPhysicsControl overrides atmospheric wind and reduces wet/snowy runway braking friction', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const drySim = new FlightPhysics(defaultF16, baseUpgrades);
  const wetSim = new FlightPhysics(defaultF16, baseUpgrades);
  drySim.spawnAtAirportRunway(rctp);
  wetSim.spawnAtAirportRunway(rctp);

  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(drySim.rotation);
  drySim.velocity.copy(fwd).multiplyScalar(65);
  wetSim.velocity.copy(fwd).multiplyScalar(65);
  drySim.setBrakes(true);
  wetSim.setBrakes(true);

  const customWind = {
    speedMs: 28.3,
    speedKnots: 55,
    directionDeg: 310,
    eastMs: 21.68,
    northMs: -18.19,
    jetStreamFactor: 0.2,
    uvOffsetPerSec: { u: 0.003, v: -0.0025 },
  };
  const idleInputs = {
    pitch: 0, roll: 0, yaw: 0, throttle: 0,
    firingCannon: false, launchMissile: false, airbrake: false,
  };

  let drySt = drySim.update(0.02, idleInputs, undefined, { windOverride: customWind, runwayFrictionMult: 1.0 });
  let wetSt = wetSim.update(0.02, idleInputs, undefined, { windOverride: customWind, runwayFrictionMult: 0.62 });
  for (let i = 0; i < 60; i++) {
    drySt = drySim.update(0.02, idleInputs, undefined, { windOverride: customWind, runwayFrictionMult: 1.0 });
    wetSt = wetSim.update(0.02, idleInputs, undefined, { windOverride: customWind, runwayFrictionMult: 0.62 });
  }

  assert.equal(wetSt.windSpeedKnots, 55);
  assert.equal(wetSt.windDirectionDeg, 310);
  assert.ok(
    wetSim.velocity.length() > drySim.velocity.length() + 1.5,
    `Expected wet/snowy runway (0.62x friction) to leave higher residual speed than dry (${wetSim.velocity.length().toFixed(2)} vs ${drySim.velocity.length().toFixed(2)} m/s)`
  );
  assert.ok(drySt.speedKmh < wetSt.speedKmh);
});

test('FLCS limiter caps positive load factor at +9.0G / -3.0G and protects 25-deg AoA envelope', () => {
  assert.equal(computeFlcsPitchLimitFactor(1.0, 26.0, 4.0, true), 0);
  assert.equal(computeFlcsPitchLimitFactor(1.0, 12.0, 9.2, true), 0);
  assert.equal(computeFlcsPitchLimitFactor(-1.0, 0.0, -3.1, true), 0);
  assert.equal(computeFlcsPitchLimitFactor(1.0, 26.0, 9.2, false), 1.0);

  const highSpeedSim = new FlightPhysics(defaultF16, baseUpgrades);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(highSpeedSim.rotation);
  highSpeedSim.velocity.copy(fwd).multiplyScalar(325); // High dynamic pressure ~Mach 1.0

  let peakG = -Infinity;
  let peakAoa = -Infinity;
  for (let i = 0; i < 80; i++) {
    const st = highSpeedSim.update(0.02, {
      pitch: 1.0,
      roll: 0,
      yaw: 0,
      throttle: 1.0,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sasEnabled: true,
      sensitivity: 'sport',
    });
    if (st.gForce > peakG) peakG = st.gForce;
    if (st.aoaDeg > peakAoa) peakAoa = st.aoaDeg;
  }

  assert.ok(peakG <= 9.15, `Expected FLCS +9.0G limiter to clamp peak G <= 9.15, got ${peakG}`);
  assert.ok(peakAoa <= 27.0, `Expected FLCS AoA limiter to prevent runaway stall <= 27 deg, got ${peakAoa}`);
});

test('computeLowAltWakeTrigger fires only airborne below 35m AGL at high speed and separates ocean vs land', () => {
  assert.equal(computeLowAltWakeTrigger(10, 240, true, true).active, false);
  assert.equal(computeLowAltWakeTrigger(42, 260, false, true).active, false);
  assert.equal(computeLowAltWakeTrigger(12, 140, false, false).active, false);

  const seaWake = computeLowAltWakeTrigger(8, 290, false, true);
  assert.equal(seaWake.active, true);
  assert.equal(seaWake.surface, 'ocean');
  assert.ok(seaWake.intensity > 0.5);

  const landWake = computeLowAltWakeTrigger(15, 250, false, false);
  assert.equal(landWake.active, true);
  assert.equal(landWake.surface, 'land');
});

test('F-22A Raptor sustains Mach ~1.8 dry Supercruise without afterburner and unlocks 60-deg AoA 2D-TVC Cobra envelope', () => {
  const f22 = AIRCRAFT_REGISTRY[1];
  assert.equal(f22.id, 'f22');
  const caps = computeAircraftCapabilities('f22');
  assert.equal(caps.hasTvc2D, true);
  assert.equal(caps.maxAoaDeg, 60.0);
  assert.ok(caps.supercruiseMach >= 1.8);

  // 1. Dry Supercruise at 11km altitude with MIL throttle 0.84 (below 0.85 AB threshold)
  const cruiseSim = new FlightPhysics(f22, baseUpgrades);
  const pos11km = latLonToVector3(35.0, 139.0, 11000 + MIN_ALTITUDE);
  const up11km = pos11km.clone().normalize();
  cruiseSim.position.copy(pos11km);
  cruiseSim.rotation.copy(cruiseSim.buildHeadingQuaternion(up11km, 90, 0));
  const fwdCruise = new THREE.Vector3(0, 0, -1).applyQuaternion(cruiseSim.rotation);
  cruiseSim.velocity.copy(fwdCruise).multiplyScalar(430); // ~Mach 1.45 starting supersonic push

  let cruiseState = cruiseSim.update(0.02, {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.84,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
    sasEnabled: true,
    sensitivity: 'sport',
  });
  for (let i = 0; i < 1200; i++) {
    cruiseState = cruiseSim.update(0.02, {
      pitch: 0,
      roll: 0,
      yaw: 0,
      throttle: 0.84,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sasEnabled: true,
      sensitivity: 'sport',
    });
  }
  assert.equal(cruiseState.supercruiseActive, true, `Expected dry supercruiseActive at throttle 0.84, got mach=${cruiseState.mach}`);
  assert.ok(cruiseState.mach >= 1.70 && cruiseState.mach <= 1.92, `Expected dry supercruise near Mach 1.8, got M ${cruiseState.mach}`);

  // 2. Post-stall 60-deg AoA Cobra pull with 2D-TVC authority
  const cobraSim = new FlightPhysics(f22, baseUpgrades);
  const fwdCobra = new THREE.Vector3(0, 0, -1).applyQuaternion(cobraSim.rotation);
  cobraSim.velocity.copy(fwdCobra).multiplyScalar(155); // Classic Cobra entry speed (~300 kt)

  let peakAoa = 0;
  let sawTvcActive = false;
  for (let i = 0; i < 70; i++) {
    const st = cobraSim.update(0.02, {
      pitch: 1.0,
      roll: 0,
      yaw: 0,
      throttle: 0.82,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sasEnabled: true,
      sensitivity: 'sport',
    });
    if (st.aoaDeg > peakAoa) peakAoa = st.aoaDeg;
    if (st.tvcActive) sawTvcActive = true;
  }
  assert.equal(sawTvcActive, true, 'F-22A must report tvcActive === true in flight');
  assert.ok(peakAoa > 42 && peakAoa <= 68, `Expected F-22A Cobra AoA > 42 deg within 60 deg envelope, got ${peakAoa}`);
});

test('Su-57 Felon supports 3D-TVC and unlocks 110-deg Pugachev Cobra AoA envelope when cobraMode=true', () => {
  const su57 = AIRCRAFT_REGISTRY.find((a) => a.id === 'su57')!;
  const caps = computeAircraftCapabilities('su57');
  assert.equal(caps.hasTvc3D, true);
  assert.equal(caps.cobraMaxAoaDeg, 110.0);

  const cobraSim = new FlightPhysics(su57, baseUpgrades);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(cobraSim.rotation);
  cobraSim.velocity.copy(fwd).multiplyScalar(145);

  let peakAoa = 0;
  let lastState = cobraSim.update(0.02, {
    pitch: 1.0,
    roll: 0,
    yaw: 0,
    throttle: 0.72,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
    sasEnabled: true,
    sensitivity: 'sport',
    cobraMode: true,
  });
  for (let i = 0; i < 65; i++) {
    lastState = cobraSim.update(0.02, {
      pitch: 1.0,
      roll: 0,
      yaw: 0,
      throttle: 0.72,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sasEnabled: true,
      sensitivity: 'sport',
      cobraMode: true,
    });
    if (lastState.aoaDeg > peakAoa) peakAoa = lastState.aoaDeg;
  }

  assert.equal(lastState.cobraMode, true);
  assert.ok(peakAoa > 72 && peakAoa <= 116, `Expected Su-57 Cobra AoA > 72 deg within 110 deg envelope, got ${peakAoa}`);
});

test('A-10C Thunderbolt II loads 1174 cannon rounds, holds low-speed stability, and decelerates under GAU-8 recoil', () => {
  const a10 = AIRCRAFT_REGISTRY.find((a) => a.id === 'a10')!;
  const caps = computeAircraftCapabilities('a10');
  assert.equal(caps.cannonRecoilMs2, 5.2);

  const noFireSim = new FlightPhysics(a10, baseUpgrades);
  const fireSim = new FlightPhysics(a10, baseUpgrades);
  assert.equal(fireSim.cannonAmmo, 1174);

  for (const sim of [noFireSim, fireSim]) {
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
    sim.velocity.copy(fwd).multiplyScalar(120); // ~233 kt CAS attack dive/cruise
  }

  let noFireSt = noFireSim.update(0.02, {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.55,
    firingCannon: false, launchMissile: false, airbrake: false,
  });
  let fireSt = fireSim.update(0.02, {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.55,
    firingCannon: true, launchMissile: false, airbrake: false,
  });
  for (let i = 0; i < 90; i++) {
    noFireSt = noFireSim.update(0.02, {
      pitch: 0, roll: 0, yaw: 0, throttle: 0.55,
      firingCannon: false, launchMissile: false, airbrake: false,
    });
    fireSt = fireSim.update(0.02, {
      pitch: 0, roll: 0, yaw: 0, throttle: 0.55,
      firingCannon: true, launchMissile: false, airbrake: false,
    });
  }

  assert.ok(
    noFireSt.speedKmh > fireSt.speedKmh + 12,
    `Expected GAU-8 30mm recoil to bleed airspeed noticeably (${noFireSt.speedKmh} vs ${fireSt.speedKmh} km/h)`
  );
  assert.equal(noFireSt.isStalled, false);
});

test('SR-72 Darkstar auto-ignites TBCC Scramjet above 15,240m & Mach 2.95 and accelerates toward Mach 6.0 with plasma heat', () => {
  const darkstar = AIRCRAFT_REGISTRY.find((a) => a.id === 'darkstar')!;
  const caps = computeAircraftCapabilities('darkstar');
  assert.equal(caps.isScramjetHypersonic, true);

  const sim = new FlightPhysics(darkstar, baseUpgrades);
  const pos18km = latLonToVector3(32.0, -118.0, 18500 + MIN_ALTITUDE);
  const up18km = pos18km.clone().normalize();
  sim.position.copy(pos18km);
  sim.rotation.copy(sim.buildHeadingQuaternion(up18km, 90, 0));
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
  sim.velocity.copy(fwd).multiplyScalar(960); // ~Mach 3.25 handoff speed

  let st = sim.update(0.02, {
    pitch: 0, roll: 0, yaw: 0, throttle: 1.0,
    firingCannon: false, launchMissile: false, airbrake: false,
  });
  for (let i = 0; i < 20; i++) {
    st = sim.update(0.02, {
      pitch: 0, roll: 0, yaw: 0, throttle: 1.0,
      firingCannon: false, launchMissile: false, airbrake: false,
    });
  }
  assert.equal(st.scramjetActive, true, 'TBCC Scramjet must ignite at 18.5 km & Mach > 2.95 with AB throttle');

  for (let i = 0; i < 1600; i++) {
    st = sim.update(0.02, {
      pitch: 0, roll: 0, yaw: 0, throttle: 1.0,
      firingCannon: false, launchMissile: false, airbrake: false,
    });
  }

  assert.ok(st.mach >= 5.2 && st.mach <= 6.3, `Expected Darkstar scramjet cruise near Mach 6.0, got M ${st.mach}`);
  assert.ok((st.plasmaHeatIntensity ?? 0) > 0.45, `Expected strong aerodynamic plasma sheath intensity at M ${st.mach}, got ${st.plasmaHeatIntensity}`);
});

test('SR-72 Darkstar sustains 80,000+ ft (24,500m) Mach 6.0 flight and exhibits large hypersonic turn radius', () => {
  const darkstar = AIRCRAFT_REGISTRY.find((a) => a.id === 'darkstar')!;
  const f16 = AIRCRAFT_REGISTRY.find((a) => a.id === 'f16')!;

  const dsSim = new FlightPhysics(darkstar, baseUpgrades);
  const pos24km = latLonToVector3(34.0, -116.0, 24850 + MIN_ALTITUDE); // ~81,528 ft
  const up24km = pos24km.clone().normalize();
  dsSim.position.copy(pos24km);
  dsSim.rotation.copy(dsSim.buildHeadingQuaternion(up24km, 90, 0));
  const dsFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(dsSim.rotation);
  dsSim.velocity.copy(dsFwd).multiplyScalar(1720); // ~Mach 5.8 stratosphere

  let dsSt = dsSim.update(0.02, {
    pitch: 0.06, roll: 0, yaw: 0, throttle: 1.0,
    firingCannon: false, launchMissile: false, airbrake: false,
  });
  for (let i = 0; i < 300; i++) {
    dsSt = dsSim.update(0.02, {
      pitch: 0.06, roll: 0, yaw: 0, throttle: 1.0,
      firingCannon: false, launchMissile: false, airbrake: false,
    });
  }
  assert.ok(dsSt.altitudeFeet >= 80000, `Expected Darkstar >= 80,000 ft, got ${dsSt.altitudeFeet} ft`);
  assert.equal(dsSt.scramjetActive, true);
  assert.ok(dsSt.mach >= 5.5 && dsSt.mach <= 6.2, `Expected Darkstar Mach ~5.8-6.0 at 80k+ ft, got M ${dsSt.mach}`);

  // Compare banked turn heading change over 2 seconds: F-16C agile turn vs Darkstar hypersonic turn
  const f16Sim = new FlightPhysics(f16, baseUpgrades);
  f16Sim.position.copy(latLonToVector3(34.0, -116.0, 6000 + MIN_ALTITUDE));
  f16Sim.rotation.copy(f16Sim.buildHeadingQuaternion(f16Sim.position.clone().normalize(), 90, 0));
  f16Sim.velocity.copy(new THREE.Vector3(0, 0, -1).applyQuaternion(f16Sim.rotation)).multiplyScalar(240);

  let dsTurn = dsSim.update(0.02, {
    pitch: 0.4, roll: 0.5, yaw: 0, throttle: 1.0,
    firingCannon: false, launchMissile: false, airbrake: false,
  });
  let f16Turn = f16Sim.update(0.02, {
    pitch: 0.4, roll: 0.5, yaw: 0, throttle: 1.0,
    firingCannon: false, launchMissile: false, airbrake: false,
  });
  const dsStartHdg = dsTurn.headingDeg;
  const f16StartHdg = f16Turn.headingDeg;

  for (let i = 0; i < 100; i++) {
    dsTurn = dsSim.update(0.02, {
      pitch: 0.4, roll: 0.5, yaw: 0, throttle: 1.0,
      firingCannon: false, launchMissile: false, airbrake: false,
    });
    f16Turn = f16Sim.update(0.02, {
      pitch: 0.4, roll: 0.5, yaw: 0, throttle: 1.0,
      firingCannon: false, launchMissile: false, airbrake: false,
    });
  }

  const hdgDelta = (a: number, b: number) => {
    const d = Math.abs(b - a);
    return d > 180 ? 360 - d : d;
  };
  assert.ok(
    hdgDelta(f16StartHdg, f16Turn.headingDeg) > hdgDelta(dsStartHdg, dsTurn.headingDeg),
    `Expected F-16C agile heading rate > Darkstar hypersonic wide-radius turn (${hdgDelta(f16StartHdg, f16Turn.headingDeg).toFixed(1)} vs ${hdgDelta(dsStartHdg, dsTurn.headingDeg).toFixed(1)} deg)`
  );
});

test('computeOleoTouchdownSpike & computeOleoCompressionTarget scale with aircraft weight, sink rate, flare, and braking', () => {
  const lightFirmMain = computeOleoTouchdownSpike(-3.2, 8570, true, 0.035);
  const heavyFirmMain = computeOleoTouchdownSpike(-3.2, 22500, true, 0.035);
  const gentleFlareMain = computeOleoTouchdownSpike(-0.8, 12000, true, 0.15);
  const gentleFlareNose = computeOleoTouchdownSpike(-0.8, 12000, false, 0.15);

  assert.ok(heavyFirmMain > lightFirmMain, 'Heavier jet must compress main oleo deeper at identical sink rate');
  assert.ok(heavyFirmMain > gentleFlareMain + 0.25, 'Hard sink rate must spike oleo far above butter landing');
  assert.ok(gentleFlareNose < gentleFlareMain, 'Nose-high flare reduces initial nose gear impact');

  const brakingNose = computeOleoCompressionTarget({
    massKg: 14000,
    liftRelief: 0.2,
    wheelBrakes: true,
    groundPitchRad: 0.008,
    isMain: false,
  });
  const rotatingNose = computeOleoCompressionTarget({
    massKg: 14000,
    liftRelief: 0.75,
    wheelBrakes: false,
    groundPitchRad: 0.11,
    isMain: false,
  });
  const staticMain = computeOleoCompressionTarget({
    massKg: 14000,
    liftRelief: 0.1,
    wheelBrakes: false,
    groundPitchRad: 0.008,
    isMain: true,
  });
  const liftUnloadedMain = computeOleoCompressionTarget({
    massKg: 14000,
    liftRelief: 0.75,
    wheelBrakes: false,
    groundPitchRad: 0.008,
    isMain: true,
  });

  assert.ok(
    brakingNose > rotatingNose + 0.25,
    `Braking nose-dive (${brakingNose.toFixed(2)}) must exceed unloaded rotation nose (${rotatingNose.toFixed(2)})`
  );
  assert.ok(
    staticMain > liftUnloadedMain,
    'Aerodynamic lift relief during high-speed takeoff roll must unload main oleo struts'
  );
});

test('FlightPhysics exposes independent mainGearCompression & noseGearCompression under braking vs flared takeoff', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  sim.spawnAtAirportRunway(rctp);

  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
  sim.velocity.copy(fwd).multiplyScalar(55);
  sim.setBrakes(true);

  let brakeSt = sim.update(0.02, {
    pitch: 0, roll: 0, yaw: 0, throttle: 0,
    firingCannon: false, launchMissile: false, airbrake: false,
  });
  for (let i = 0; i < 30; i++) {
    brakeSt = sim.update(0.02, {
      pitch: 0, roll: 0, yaw: 0, throttle: 0,
      firingCannon: false, launchMissile: false, airbrake: false,
    });
  }
  assert.ok((brakeSt.noseGearCompression ?? 0) > (brakeSt.mainGearCompression ?? 0) + 0.1, 'Hard braking transfers weight onto nose strut');

  // Verify per-aircraft gearGeometry footprint exists for all 6 aircraft
  for (const id of ['f16', 'f22', 'su57', 'a10', 'darkstar', 'f14'] as const) {
    const geo = getAircraftAeroGeometry(id);
    assert.ok(geo.gearGeometry.trackX > 1.0);
    assert.ok(geo.gearGeometry.wheelRadiusM >= 0.30);
  }
});

test('Runway ground roll accelerates cleanly and lifts off on pitch-up without sticking across F-16C, F-14D, A-10C, and SR-72 Darkstar', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  for (const jetId of ['f16', 'f14', 'a10', 'darkstar'] as const) {
    const jet = AIRCRAFT_REGISTRY.find((a) => a.id === jetId)!;
    const sim = new FlightPhysics(jet, baseUpgrades);
    sim.spawnAtAirportRunway(rctp);

    let liftoffStep = -1;
    let peakAlt = 0;
    let st = sim.update(0.02, {
      pitch: 0,
      roll: 0,
      yaw: 0,
      throttle: 1.0,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sensitivity: 'soft',
    });

    for (let i = 0; i < 650; i++) {
      const rotateCmd = st.speedKmh > jet.baseStats.stallSpeed * 1.02 ? 0.85 : 0;
      st = sim.update(0.02, {
        pitch: rotateCmd,
        roll: 0,
        yaw: 0,
        throttle: 1.0,
        firingCannon: false,
        launchMissile: false,
        airbrake: false,
        sensitivity: 'soft',
      });
      if (!st.isOnGround && liftoffStep < 0) {
        liftoffStep = i;
      }
      if (st.altitudeMeters > peakAlt) peakAlt = st.altitudeMeters;
    }

    assert.ok(
      liftoffStep >= 0,
      `${jet.name} should lift off smoothly within 13s runway roll without sticking`
    );
    assert.equal(st.isOnGround, false, `${jet.name} should remain airborne after liftoff`);
    assert.ok(
      peakAlt > 25,
      `${jet.name} should climb clearly above ground after rotation, peakAlt=${peakAlt.toFixed(1)}m`
    );
  }
});

test('resolveGroundContactImpact distinguishes upright roll, hard bounce, gear-up belly scrape, and crash-free high-sink rebound', () => {
  const gentleRoll = resolveGroundContactImpact({
    gearDown: true,
    gearDeployProgress: 1.0,
    normalVelocityMs: -2.2,
    forwardSpeedMs: 75,
    upDotNormal: 0.996,
    fwdDotNormal: 0.087,
    wasOnGround: false,
    durabilityMult: 1.0,
  });
  assert.equal(gentleRoll.outcome, 'roll');
  assert.equal(gentleRoll.isGrounded, true);
  assert.equal(gentleRoll.reboundNormalVelMs, 0);
  assert.equal(gentleRoll.healthDelta, 0);

  const hardBounce = resolveGroundContactImpact({
    gearDown: true,
    gearDeployProgress: 1.0,
    normalVelocityMs: -8.0,
    forwardSpeedMs: 85,
    upDotNormal: 0.996,
    fwdDotNormal: 0.07,
    wasOnGround: false,
    durabilityMult: 1.0,
  });
  assert.equal(hardBounce.outcome, 'bounce');
  assert.equal(hardBounce.isGrounded, false);
  assert.ok(hardBounce.reboundNormalVelMs > 0.5);
  assert.equal(hardBounce.healthDelta, 0);

  const bellyScrape = resolveGroundContactImpact({
    gearDown: false,
    gearDeployProgress: 0.0,
    normalVelocityMs: -2.5,
    forwardSpeedMs: 85,
    upDotNormal: 0.998,
    fwdDotNormal: 0.035,
    wasOnGround: false,
    durabilityMult: 1.0,
  });
  assert.equal(bellyScrape.outcome, 'belly-scrape');
  assert.equal(bellyScrape.isGrounded, true);
  assert.ok(bellyScrape.tangentialRetention > 0.8);
  assert.ok(bellyScrape.scrapeDecelMs2 > 2.0);
  assert.equal(bellyScrape.healthDelta, 0);

  const severeImpact = resolveGroundContactImpact({
    gearDown: true,
    gearDeployProgress: 1.0,
    normalVelocityMs: -22.0,
    forwardSpeedMs: 140,
    upDotNormal: 0.99,
    fwdDotNormal: 0.10,
    wasOnGround: false,
    durabilityMult: 1.0,
  });
  assert.equal(severeImpact.outcome, 'bounce');
  assert.equal(severeImpact.healthDelta, 0);
  assert.ok(severeImpact.reboundNormalVelMs > 0);

  // Live FlightPhysics severe impact rebounds cleanly with zero underground penetration and no crash lockout
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  sim.placeOnGroundAt(rctp.lat, rctp.lon, rctp.runwayHeadingDeg, 0.5);
  sim.isOnGround = false;
  sim.position.copy(sim.position.clone().normalize().multiplyScalar(EARTH_RADIUS + MIN_ALTITUDE + 1.5));
  const up = sim.position.clone().normalize();
  sim.velocity.copy(up).multiplyScalar(-24.0); // Severe sink into runway (~4,700 fpm)
  let postState = sim.update(0.02, {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.4,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  });
  for (let i = 0; i < 6; i++) {
    postState = sim.update(0.02, {
      pitch: 0,
      roll: 0,
      yaw: 0,
      throttle: 0.4,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
    });
    assert.ok(
      sim.position.length() - EARTH_RADIUS >= sim.lastGroundElevation + sim.getEffectiveSupportHeight() - 0.05,
      'Aircraft must never penetrate underground during severe impact'
    );
  }
  assert.equal('crashEvent' in postState, false);
  assert.equal(postState.health, postState.maxHealth);
});

test('applyGroundFrictionAndBrakes and FlightPhysics remain dt-consistent across 30Hz, 60Hz, and 120Hz timesteps', () => {
  // Compare pure ground friction over 1.0s at 30Hz vs 120Hz
  let s30 = { vLong: 60, vLat: 6 };
  for (let i = 0; i < 30; i++) {
    s30 = applyGroundFrictionAndBrakes({
      vLong: s30.vLong,
      vLat: s30.vLat,
      dt: 1 / 30,
      isOnPavedRunway: true,
      wheelBrakes: true,
      gearReady: true,
      frictionMult: 1.0,
      throttleCmd: 0,
    });
  }
  let s120 = { vLong: 60, vLat: 6 };
  for (let i = 0; i < 120; i++) {
    s120 = applyGroundFrictionAndBrakes({
      vLong: s120.vLong,
      vLat: s120.vLat,
      dt: 1 / 120,
      isOnPavedRunway: true,
      wheelBrakes: true,
      gearReady: true,
      frictionMult: 1.0,
      throttleCmd: 0,
    });
  }
  assert.ok(Math.abs(s30.vLong - s120.vLong) < 0.25, `dt-stable braking vLong (${s30.vLong.toFixed(3)} vs ${s120.vLong.toFixed(3)})`);
  assert.ok(Math.abs(s30.vLat - s120.vLat) < 0.05, `dt-stable lateral grip vLat (${s30.vLat.toFixed(4)} vs ${s120.vLat.toFixed(4)})`);

  // Compare full FlightPhysics airborne banked pull over 2.0s at 30Hz vs 120Hz
  const runSim = (hz: number) => {
    const sim = new FlightPhysics(defaultF16, baseUpgrades);
    const dt = 1 / hz;
    let st = sim.update(dt, {
      pitch: 0.35,
      roll: 0.45,
      yaw: 0,
      throttle: 0.82,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sensitivity: 'standard',
    });
    for (let i = 1; i < hz * 2; i++) {
      st = sim.update(dt, {
        pitch: 0.35,
        roll: 0.45,
        yaw: 0,
        throttle: 0.82,
        firingCannon: false,
        launchMissile: false,
        airbrake: false,
        sensitivity: 'standard',
      });
    }
    return st;
  };

  const st30 = runSim(30);
  const st120 = runSim(120);
  assert.ok(Number.isFinite(st30.speedKmh) && Number.isFinite(st120.speedKmh));
  assert.ok(
    Math.abs(st30.speedKmh - st120.speedKmh) < 12,
    `Expected 30Hz vs 120Hz speed convergence (${st30.speedKmh} vs ${st120.speedKmh} km/h)`
  );
  assert.ok(
    Math.abs(st30.altitudeMeters - st120.altitudeMeters) < 35,
    `Expected 30Hz vs 120Hz altitude convergence (${st30.altitudeMeters} vs ${st120.altitudeMeters}m)`
  );
});

test('computeAtmosphericTurbulence responds to low-altitude wind, cloud layer, and storm weather without triggering on ground', () => {
  const groundTurb = computeAtmosphericTurbulence({
    timeSec: 1.5,
    altitudeMeters: 2,
    airSpeedMs: 120,
    windSpeedMs: 25,
    cloudDensity: 1.0,
    precipitationType: 'storm',
    precipitationIntensity: 1.0,
    isOnGround: true,
  });
  assert.equal(groundTurb.intensity, 0);

  const calmCruise = computeAtmosphericTurbulence({
    timeSec: 2.0,
    altitudeMeters: 15000,
    airSpeedMs: 250,
    windSpeedMs: 8,
    cloudDensity: 0.1,
    precipitationType: 'none',
    precipitationIntensity: 0,
    isOnGround: false,
  });

  const stormCloud = computeAtmosphericTurbulence({
    timeSec: 2.0,
    altitudeMeters: 2400,
    airSpeedMs: 240,
    windSpeedMs: 28,
    cloudDensity: 0.95,
    precipitationType: 'storm',
    precipitationIntensity: 0.9,
    isOnGround: false,
  });
  assert.ok(stormCloud.intensity > calmCruise.intensity + 0.35, 'Storm cloud layer must generate significantly stronger turbulence');
  assert.ok(stormCloud.intensity <= 1.0);
});

test('all 6 jets settle flush onto RCTP runway and preserve wheel contact height after Hangar setAircraft()', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const idleInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  };

  for (const cfg of AIRCRAFT_REGISTRY) {
    const sim = new FlightPhysics(cfg, baseUpgrades);
    sim.spawnAtAirportRunway(rctp);
    let st = sim.update(0.02, idleInputs);
    for (let i = 0; i < 10; i++) {
      st = sim.update(0.02, idleInputs);
    }
    const spec = getAircraftProfile(cfg.id).gearGeometry;
    const expectedProf = computeGearTireDropProfile(
      spec,
      st.gearDeployProgress,
      st.mainGearCompression ?? 0,
      st.noseGearCompression ?? 0
    );
    const cgAboveRunway = sim.position.length() - EARTH_RADIUS - sim.lastGroundElevation;
    assert.equal(st.isOnGround, true, `${cfg.id} should stay grounded on RCTP runway`);
    assert.ok(
      Math.abs(sim.getEffectiveSupportHeight() - expectedProf.effectiveSupportDropM) < 0.02,
      `${cfg.id} support height mismatch (${sim.getEffectiveSupportHeight().toFixed(3)} vs ${expectedProf.effectiveSupportDropM.toFixed(3)})`
    );
    assert.ok(
      Math.abs(cgAboveRunway - expectedProf.effectiveSupportDropM) < 0.035,
      `${cfg.id} runway CG alt above pavement=${cgAboveRunway.toFixed(3)}m expected=${expectedProf.effectiveSupportDropM.toFixed(3)}m`
    );
  }

  // Hangar swap while grounded on RCTP must immediately re-align height without floating or sinking
  const swapSim = new FlightPhysics(AIRCRAFT_REGISTRY[0], baseUpgrades);
  swapSim.spawnAtAirportRunway(rctp);
  swapSim.update(0.02, idleInputs);
  const darkstarCfg = AIRCRAFT_REGISTRY.find((a) => a.id === 'darkstar')!;
  swapSim.setAircraft(darkstarCfg, baseUpgrades);
  const postSwapState = swapSim.update(0.02, idleInputs);
  const dsSpec = getAircraftProfile('darkstar').gearGeometry;
  const dsExpected = computeGearTireDropProfile(
    dsSpec,
    postSwapState.gearDeployProgress,
    postSwapState.mainGearCompression ?? 0,
    postSwapState.noseGearCompression ?? 0
  );
  const dsCgAboveRunway = swapSim.position.length() - EARTH_RADIUS - swapSim.lastGroundElevation;
  assert.ok(
    Math.abs(dsCgAboveRunway - dsExpected.effectiveSupportDropM) < 0.035,
    `Swapped Darkstar CG height=${dsCgAboveRunway.toFixed(3)}m expected=${dsExpected.effectiveSupportDropM.toFixed(3)}m`
  );
});

test('high-sink or gear-up terrain impacts preserve anti-clipping and allow continuous recovery & takeoff without crash lockout', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  sim.placeOnGroundAt(rctp.lat, rctp.lon, rctp.runwayHeadingDeg, 0.5);
  sim.isOnGround = false;
  sim.gearDown = false;
  sim.gearDeployProgress = 0;
  sim.position.copy(
    sim.position.clone().normalize().multiplyScalar(EARTH_RADIUS + sim.lastGroundElevation + MIN_ALTITUDE + 1.5)
  );
  const up = sim.position.clone().normalize();
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
  sim.velocity.copy(fwd).multiplyScalar(75).addScaledVector(up, -26.0);

  const fullThrottleClimbInput = {
    pitch: 0.65,
    roll: 0,
    yaw: 0,
    throttle: 1.0,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  };
  let st = sim.update(0.02, fullThrottleClimbInput);
  for (let i = 0; i < 15; i++) {
    st = sim.update(0.02, fullThrottleClimbInput);
    assert.ok(sim.position.length() >= EARTH_RADIUS + sim.lastGroundElevation + 0.5, 'Gear-up impact must never clip underground');
    assert.equal(st.health, st.maxHealth);
  }

  // Lowering landing gear while keeping full throttle allows rotating and climbing cleanly back airborne
  sim.toggleGear();
  for (let i = 0; i < 220; i++) {
    st = sim.update(0.02, fullThrottleClimbInput);
    assert.ok(sim.position.length() >= EARTH_RADIUS + sim.lastGroundElevation + 0.5);
  }
  assert.equal(st.health, st.maxHealth);
  assert.equal(st.isOnGround, false, 'Aircraft should smoothly recover and climb airborne under full thrust');
  assert.ok(st.altitudeMeters >= 20, `Expected positive climb recovery altitude, got ${st.altitudeMeters}m`);
  assert.ok(st.speedKmh >= 240, `Expected healthy climb airspeed, got ${st.speedKmh} km/h`);
});

test('engine nacelles, nozzles, and tail surfaces never penetrate below ground during rotation or gear-up scrape', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const tmpPt = new THREE.Vector3();

  for (const jetId of ['f16', 'darkstar', 'f14', 'su57', 'f22', 'a10'] as const) {
    const cfg = AIRCRAFT_REGISTRY.find((a) => a.id === jetId)!;
    const sim = new FlightPhysics(cfg, baseUpgrades);
    sim.spawnAtAirportRunway(rctp);

    // 1. Aggressive full nose-up rotation across runway acceleration
    for (let i = 0; i < 160; i++) {
      sim.update(0.02, {
        pitch: 1.0,
        roll: 0,
        yaw: 0,
        throttle: 1.0,
        firingCannon: false,
        launchMissile: false,
        airbrake: false,
        sensitivity: 'sport',
      });
      const profile = getAircraftProfile(jetId);
      for (const pt of profile.airframeContactPoints) {
        tmpPt.set(pt.x, pt.y, pt.z).applyQuaternion(sim.rotation).add(sim.position);
        const ptAlt = tmpPt.length() - EARTH_RADIUS;
        assert.ok(
          ptAlt >= sim.lastGroundElevation - 0.04,
          `${jetId} contact point (${pt.kind} z=${pt.z}) penetrated ground: alt=${ptAlt.toFixed(3)}m < elev=${sim.lastGroundElevation.toFixed(3)}m`
        );
      }
    }

    // 2. Low-speed gear-up scrape onto runway triggers groundScrape without dipping engine/belly underground
    const scrapeSim = new FlightPhysics(cfg, baseUpgrades);
    scrapeSim.placeOnGroundAt(rctp.lat, rctp.lon, rctp.runwayHeadingDeg, 0);
    scrapeSim.gearDown = false;
    scrapeSim.gearDeployProgress = 0;
    scrapeSim.isOnGround = false;
    const up = scrapeSim.position.clone().normalize();
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(scrapeSim.rotation);
    scrapeSim.position.copy(up).multiplyScalar(EARTH_RADIUS + scrapeSim.lastGroundElevation + getAircraftProfile(jetId).gearGeometry.bellyBottomOffsetM + 0.4);
    scrapeSim.velocity.copy(fwd).multiplyScalar(38).addScaledVector(up, -1.8);

    let sawScrape = false;
    for (let i = 0; i < 45; i++) {
      const st = scrapeSim.update(0.02, {
        pitch: 0.4,
        roll: 0,
        yaw: 0,
        throttle: 0,
        firingCannon: false,
        launchMissile: false,
        airbrake: false,
      });
      if (st.groundScrape) sawScrape = true;
      const profile = getAircraftProfile(jetId);
      for (const pt of profile.airframeContactPoints) {
        tmpPt.set(pt.x, pt.y, pt.z).applyQuaternion(scrapeSim.rotation).add(scrapeSim.position);
        const ptAlt = tmpPt.length() - EARTH_RADIUS;
        assert.ok(
          ptAlt >= scrapeSim.lastGroundElevation - 0.05,
          `${jetId} gear-up scrape (${pt.kind}) sank below ground: alt=${ptAlt.toFixed(3)}m < elev=${scrapeSim.lastGroundElevation.toFixed(3)}m`
        );
      }
    }
    assert.equal(sawScrape, true, `${jetId} gear-up touch must report groundScrape telemetry`);
  }
});

test('pitch-up rotation at low airspeed tilts nose realistically without premature liftoff until lift exceeds weight', () => {
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  for (const jetId of ['f16', 'f14'] as const) {
    const jet = AIRCRAFT_REGISTRY.find((a) => a.id === jetId)!;
    const sim = new FlightPhysics(jet, baseUpgrades);
    sim.spawnAtAirportRunway(rctp);

    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
    sim.velocity.copy(fwd).multiplyScalar(32); // ~62 knots: enough airflow to pitch nose, well below liftoff speed

    let maxLowSpeedPitch = 0;
    let st = sim.update(0.02, {
      pitch: 1.0,
      roll: 0,
      yaw: 0,
      throttle: 0.15,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sensitivity: 'sport',
    });
    for (let i = 0; i < 35; i++) {
      st = sim.update(0.02, {
        pitch: 1.0,
        roll: 0,
        yaw: 0,
        throttle: 0.15,
        firingCannon: false,
        launchMissile: false,
        airbrake: false,
        sensitivity: 'sport',
      });
      if (st.pitchDeg > maxLowSpeedPitch) maxLowSpeedPitch = st.pitchDeg;
      assert.equal(st.isOnGround, true, `${jetId} low-speed pitch-up (~${st.speedKnots} kt) must NOT lift off while lift < weight`);
      assert.ok(st.altitudeMeters <= 1, `${jetId} must not float upward at low speed, alt=${st.altitudeMeters}m`);
    }
    assert.ok(maxLowSpeedPitch >= 2, `${jetId} expected nose attitude to pitch up >= 2 deg at 62 kt, got ${maxLowSpeedPitch} deg`);
  }
});

test('chase camera transitions continuously across liftoff and afterburner throttle snap with zero 1-frame jump', () => {
  const camState = createChaseCameraState();
  const earthUp = new THREE.Vector3(0, 1, 0);
  const pitchRad = 10 * THREE.MathUtils.DEG2RAD;
  const vForward = new THREE.Vector3(0, Math.sin(pitchRad), -Math.cos(pitchRad)).normalize();
  const vRight = new THREE.Vector3(1, 0, 0);
  const vUp = new THREE.Vector3().crossVectors(vRight, vForward).normalize();

  // Initialize on ground while rotated 10 deg at takeoff speed
  for (let i = 0; i < 20; i++) {
    updateChaseCameraRig(camState, {
      dt: 0.016,
      isOnGround: true,
      snap: i === 0,
      distance: 22,
      yawOffset: 0,
      pitchOffset: 0.14,
      throttle: 0.6,
      mach: 0.23,
      gForce: 1.0,
      speedKmh: 280,
      isOnPavedRunway: true,
      altitudeMeters: 0,
      slopeCos: 1,
      effectiveDrop: 2.0,
      vForward,
      vRight,
      vUp,
      earthUp,
      groundNormal: earthUp,
    });
  }

  const prePos = camState.camPos.clone();
  const preTarget = camState.camTarget.clone();
  const preFov = computeSmoothChaseTargetFov('chase', 0.6, 0.23);

  // Exact liftoff frame (isOnGround flips false AND throttle slams to 1.0 AB)
  updateChaseCameraRig(camState, {
    dt: 0.016,
    isOnGround: false,
    snap: false,
    distance: 22,
    yawOffset: 0,
    pitchOffset: 0.14,
    throttle: 1.0,
    mach: 0.24,
    gForce: 1.25,
    speedKmh: 286,
    isOnPavedRunway: true,
    altitudeMeters: 0.2,
    slopeCos: 1,
    effectiveDrop: 2.0,
    vForward,
    vRight,
    vUp,
    earthUp,
    groundNormal: earthUp,
  });

  const posStep = camState.camPos.distanceTo(prePos);
  const targetStep = camState.camTarget.distanceTo(preTarget);
  const fovStep = Math.abs(computeSmoothChaseTargetFov('chase', 1.0, 0.24) - preFov);

  assert.ok(posStep < 0.25, `Liftoff frame chase camera position delta must stay smooth (< 0.25m), got ${posStep.toFixed(3)}m`);
  assert.ok(targetStep < 0.35, `Liftoff frame chase camera lookAt target delta must stay smooth (< 0.35m), got ${targetStep.toFixed(3)}m`);
  assert.ok(fovStep < 4.5, `Afterburner FOV target change must stay bounded, got ${fovStep.toFixed(2)} deg`);
});

test('pitch angle, VSI, and FLCS limiter remain smooth and monotonic without threshold stutter across stick, liftoff, and AoA limits', () => {
  // 1. Airborne gentle stick ramp across center-trim boundary (0 -> 0.15) must produce smooth VSI without step jumps
  const airSim = new FlightPhysics(defaultF16, baseUpgrades);
  let prevVsi = airSim.update(1 / 60, {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.72,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
    sasEnabled: true,
    sensitivity: 'standard',
  }).vsiFpm;
  let prevPitch = 0;
  let maxSingleStepVsiJump = 0;

  for (let i = 0; i < 90; i++) {
    const pitchCmd = Math.min(0.45, (i / 45) * 0.45);
    const st = airSim.update(1 / 60, {
      pitch: pitchCmd,
      roll: 0,
      yaw: 0,
      throttle: 0.72,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sasEnabled: true,
      sensitivity: 'standard',
    });
    const dv = Math.abs(st.vsiFpm - prevVsi);
    if (i > 2 && dv > maxSingleStepVsiJump) maxSingleStepVsiJump = dv;
    if (i > 15) {
      assert.ok(st.pitchDeg >= prevPitch - 0.15, `Pitch must advance smoothly upward without stuttering backward (${prevPitch} -> ${st.pitchDeg})`);
    }
    prevVsi = st.vsiFpm;
    prevPitch = st.pitchDeg;
  }
  assert.ok(
    maxSingleStepVsiJump < 280,
    `Expected smooth VSI progression across FBW trim band (< 280 fpm/frame), got max jump ${maxSingleStepVsiJump} fpm`
  );

  // 2. Runway liftoff must transition cleanly once from grounded -> airborne without bouncing back onto ground
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const takeoffSim = new FlightPhysics(defaultF16, baseUpgrades);
  takeoffSim.spawnAtAirportRunway(rctp);
  let liftedOff = false;
  let relandedAfterLiftoff = false;
  for (let i = 0; i < 450; i++) {
    const st = takeoffSim.update(1 / 60, {
      pitch: i > 180 ? 0.55 : 0,
      roll: 0,
      yaw: 0,
      throttle: 1.0,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sasEnabled: true,
      sensitivity: 'standard',
    });
    if (!st.isOnGround) {
      liftedOff = true;
    } else if (liftedOff) {
      relandedAfterLiftoff = true;
      break;
    }
  }
  assert.equal(liftedOff, true, 'Jet must lift off during continuous runway acceleration + pitch-up');
  assert.equal(relandedAfterLiftoff, false, 'Liftoff must not stutter back onto isOnGround=true');

  // 3. Full backstick into 25-deg AoA FLCS limiter must settle without pitch chatter reversals
  const flcsSim = new FlightPhysics(defaultF16, baseUpgrades);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(flcsSim.rotation);
  flcsSim.velocity.copy(fwd).multiplyScalar(195);
  let signFlips = 0;
  let lastDelta = 0;
  let prevAoa = 0;
  for (let i = 0; i < 160; i++) {
    const st = flcsSim.update(1 / 60, {
      pitch: 1.0,
      roll: 0,
      yaw: 0,
      throttle: 0.9,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sasEnabled: true,
      sensitivity: 'sport',
    });
    if (i > 40) {
      const delta = st.aoaDeg - prevAoa;
      if (Math.abs(delta) > 0.2 && Math.abs(lastDelta) > 0.2 && Math.sign(delta) !== Math.sign(lastDelta)) {
        signFlips++;
      }
      lastDelta = delta;
    }
    prevAoa = st.aoaDeg;
  }
  assert.ok(signFlips <= 2, `Expected steady FLCS AoA settle without chatter oscillations, got ${signFlips} flips`);
});

test('Airbus A350-900 XWB enforces +2.5G/-1.0G normal-law FBW limits, omits afterburner surge, gains flap lift, and decelerates with thrust reversers on ground', () => {
  const a350Cfg = getAircraftProfile('a350');
  const zeroUpgrades = { engine: 0, aerodynamics: 0, durability: 0, weapons: 0 };

  // 1. +2.5G / -1.0G Airbus FBW load-factor limiter unit check
  assert.equal(computeFlcsPitchLimitFactor(1.0, 3.0, 2.5, true, 18.5, 2.5, -1.0), 0);
  assert.equal(computeFlcsPitchLimitFactor(-1.0, -2.0, -1.0, true, 18.5, 2.5, -1.0), 0);
  assert.ok(computeFlcsPitchLimitFactor(1.0, 3.0, 2.25, true, 18.5, 2.5, -1.0) < 0.6);

  // 2. Airborne A350 full backstick pull stays bounded by Airbus +2.5G normal law & has zero AB surge
  const airSim = new FlightPhysics(a350Cfg, zeroUpgrades);
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(airSim.rotation);
  airSim.velocity.copy(fwd).multiplyScalar(235); // ~456 kt cruise
  let maxG = 0;
  for (let i = 0; i < 120; i++) {
    const st = airSim.update(1 / 60, {
      pitch: 1.0,
      roll: 0,
      yaw: 0,
      throttle: 1.0,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sasEnabled: true,
      reverseThrust: true, // Must remain false while airborne
    });
    if (st.gForce > maxG) maxG = st.gForce;
    assert.equal(st.reverseThrustActive, false, 'Thrust reversers must stay inhibited in flight');
    assert.equal(st.isCivilian, true);
  }
  assert.ok(maxG <= 3.1, `Airbus +2.5G FBW law must keep peak G bounded (<= 3.1G), got ${maxG.toFixed(2)}G`);

  // 3. Runway rollout: Thrust reversers + spoilers stop A350 cleanly at 0 without reversing backward
  const rctp = GLOBAL_AIRPORTS.find((a) => a.icao === 'RCTP')!;
  const noRevSim = new FlightPhysics(a350Cfg, zeroUpgrades);
  const revSim = new FlightPhysics(a350Cfg, zeroUpgrades);
  noRevSim.spawnAtAirportRunway(rctp);
  revSim.spawnAtAirportRunway(rctp);

  const rollSpeedMs = 68; // ~132 kt rollout after touchdown
  for (const s of [noRevSim, revSim]) {
    const rwyFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(s.rotation);
    s.velocity.copy(rwyFwd).multiplyScalar(rollSpeedMs);
    s.setFlaps(3);
  }

  let noRevState = noRevSim.update(0.02, {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.0,
    firingCannon: false, launchMissile: false, airbrake: false, reverseThrust: false,
  });
  let revState = revSim.update(0.02, {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.0,
    firingCannon: false, launchMissile: false, airbrake: false, reverseThrust: true,
  });
  for (let i = 0; i < 150; i++) {
    noRevState = noRevSim.update(0.02, {
      pitch: 0, roll: 0, yaw: 0, throttle: 0.0,
      firingCannon: false, launchMissile: false, airbrake: false, reverseThrust: false,
    });
    revState = revSim.update(0.02, {
      pitch: 0, roll: 0, yaw: 0, throttle: 0.0,
      firingCannon: false, launchMissile: false, airbrake: false, reverseThrust: true,
    });
  }
  assert.equal(revState.reverseThrustActive, true);
  assert.equal(revState.spoilersDeployed, true);
  assert.ok(
    revState.speedKmh < noRevState.speedKmh - 25,
    `Reverse thrust + ground spoilers must decelerate significantly faster (rev=${revState.speedKmh} vs noRev=${noRevState.speedKmh})`
  );

  // Extended braking + reverse thrust must clamp cleanly at 0 km/h (never reverse backward)
  for (let i = 0; i < 400; i++) {
    revState = revSim.update(0.02, {
      pitch: 0, roll: 0, yaw: 0, throttle: 0.0,
      firingCannon: false, launchMissile: false, airbrake: true, reverseThrust: true,
    });
  }
  assert.equal(revState.speedKmh, 0, `Reverse thrust rollout must stop cleanly at 0 km/h, got ${revState.speedKmh}`);
});

test('aircraft naturally aligns pitch and roll to uphill, downhill, and cross-slope terrain with 3-wheel ground contact and slope gravity', () => {
  const baseLat = 24.0;
  const baseLon = 121.5;
  const cosLat = Math.cos(baseLat * THREE.MathUtils.DEG2RAD);

  const makeTiltedPlane = (slopeNorth: number, slopeEast: number) => (lat: number, lon: number) => {
    const dN = (lat - baseLat) * 111320;
    const dE = (lon - baseLon) * 111320 * cosLat;
    return 120 + dN * slopeNorth + dE * slopeEast;
  };

  const idleInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  };

  // 1. Uphill 12° slope facing North (heading 0) -> positive pitchDeg ~ +12° (plus static oleo trim)
  const uphillDeg = 12;
  const uphillSlope = Math.tan(uphillDeg * THREE.MathUtils.DEG2RAD);
  const simUp = new FlightPhysics(defaultF16, baseUpgrades);
  simUp.setTerrainHeightFn(makeTiltedPlane(uphillSlope, 0));
  simUp.placeOnGroundAt(baseLat, baseLon, 0, 0);
  simUp.setBrakes(true);
  let stUp = simUp.update(0.02, idleInputs);
  for (let i = 0; i < 20; i++) {
    stUp = simUp.update(0.02, idleInputs);
  }
  assert.equal(stUp.isOnGround, true);
  assert.ok(Math.abs(stUp.pitchDeg - uphillDeg) < 1.5, `Expected ~+${uphillDeg}° uphill pitch, got ${stUp.pitchDeg}°`);
  assert.ok(Math.abs(stUp.rollDeg) < 1.0, `Expected near-zero roll on pure uphill slope, got ${stUp.rollDeg}°`);
  assert.equal(stUp.speedKmh, 0, 'Wheel brakes must hold aircraft stationary on 12° slope');

  // Releasing brakes on a 12° uphill slope causes aircraft to roll backward downhill under tangential gravity
  simUp.setBrakes(false);
  for (let i = 0; i < 60; i++) {
    stUp = simUp.update(0.02, idleInputs);
  }
  const upFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(simUp.rotation);
  assert.ok(simUp.velocity.dot(upFwd) < -1.0, 'Releasing brakes on 12° uphill slope must accelerate backward downhill');

  // 2. Downhill 10° slope facing North (heading 0, terrain slopes down toward North) -> negative pitchDeg ~ -10°
  const downhillDeg = 10;
  const downhillSlope = -Math.tan(downhillDeg * THREE.MathUtils.DEG2RAD);
  const simDown = new FlightPhysics(defaultF16, baseUpgrades);
  simDown.setTerrainHeightFn(makeTiltedPlane(downhillSlope, 0));
  simDown.placeOnGroundAt(baseLat, baseLon, 0, 0);
  simDown.setBrakes(false);
  let stDown = simDown.update(0.02, idleInputs);
  for (let i = 0; i < 60; i++) {
    stDown = simDown.update(0.02, idleInputs);
  }
  assert.equal(stDown.isOnGround, true);
  assert.ok(Math.abs(stDown.pitchDeg + downhillDeg) < 1.5, `Expected ~-${downhillDeg}° downhill pitch, got ${stDown.pitchDeg}°`);
  const downFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(simDown.rotation);
  assert.ok(simDown.velocity.dot(downFwd) > 1.0, 'Releasing brakes on 10° downhill slope must roll forward downhill');

  // 3. Cross-slope (terrain rises 9° toward East while facing North) -> aircraft banks left wing up (+roll / right wing lower)
  const crossDeg = 9;
  const crossSlope = Math.tan(crossDeg * THREE.MathUtils.DEG2RAD);
  const simCross = new FlightPhysics(getAircraftProfile('a350'), baseUpgrades);
  simCross.setTerrainHeightFn(makeTiltedPlane(0, crossSlope));
  simCross.placeOnGroundAt(baseLat, baseLon, 0, 0);
  simCross.setBrakes(true);
  let stCross = simCross.update(0.02, idleInputs);
  for (let i = 0; i < 20; i++) {
    stCross = simCross.update(0.02, idleInputs);
  }
  assert.ok(
    Math.abs(Math.abs(stCross.rollDeg) - crossDeg) < 1.5,
    `Expected A350 cross-slope roll magnitude ~${crossDeg}°, got ${stCross.rollDeg}°`
  );

  // Verify zero wheel/airframe underground penetration for A350 on cross-slope + curved crest transition
  const a350Profile = getAircraftProfile('a350');
  const tmpPt = new THREE.Vector3();
  const checkPoints = (sim: FlightPhysics, elevFn: (la: number, lo: number) => number) => {
    const gg = a350Profile.gearGeometry;
    const gearProf = computeGearTireDropProfile(
      gg,
      sim.gearDeployProgress,
      sim.mainGearCompression,
      sim.noseGearCompression,
      0
    );
    const pts = [
      { x: 0, y: -gearProf.noseClearanceM, z: gg.noseZ },
      { x: -gg.trackX, y: -gearProf.mainClearanceM, z: gg.mainZ },
      { x: gg.trackX, y: -gearProf.mainClearanceM, z: gg.mainZ },
      ...a350Profile.airframeContactPoints,
    ];
    for (const pt of pts) {
      tmpPt.set(pt.x, pt.y, pt.z).applyQuaternion(sim.rotation).add(sim.position);
      const u = tmpPt.clone().normalize();
      const latD = Math.asin(Math.max(-1, Math.min(1, u.y))) * THREE.MathUtils.RAD2DEG;
      const lonD = Math.atan2(-u.z, u.x) * THREE.MathUtils.RAD2DEG;
      const gElev = elevFn(latD, lonD);
      const ptAlt = tmpPt.length() - EARTH_RADIUS;
      assert.ok(ptAlt >= gElev - 0.12, `A350 point clipped slope (${ptAlt.toFixed(2)}m < ${gElev.toFixed(2)}m)`);
    }
  };
  checkPoints(simCross, makeTiltedPlane(0, crossSlope));

  // 4. Driving over a smooth terrain ramp & taking off releases slope alignment smoothly with zero chase-camera jump
  const rampFn = (lat: number, _lon: number) => {
    const dN = (lat - baseLat) * 111320;
    return 100 + Math.max(0, dN) * 0.10; // Flat south of origin, transitions to +5.7° uphill ramp north
  };
  const rampSim = new FlightPhysics(defaultF16, baseUpgrades);
  rampSim.setTerrainHeightFn(rampFn);
  rampSim.placeOnGroundAt(baseLat - 40 / 111320, baseLon, 0, 0.8);
  const camState = createChaseCameraState();
  let prevCamPos = new THREE.Vector3();
  let maxCamStepM = 0;

  for (let i = 0; i < 240; i++) {
    const pitchCmd = i > 110 ? 0.65 : 0;
    const st = rampSim.update(0.02, {
      pitch: pitchCmd,
      roll: 0,
      yaw: 0,
      throttle: 1.0,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
    });
    const earthUp = rampSim.position.clone().normalize();
    const vFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(rampSim.rotation);
    const vRight = new THREE.Vector3(1, 0, 0).applyQuaternion(rampSim.rotation);
    const vUp = new THREE.Vector3(0, 1, 0).applyQuaternion(rampSim.rotation);
    updateChaseCameraRig(camState, {
      dt: 0.02,
      isOnGround: st.isOnGround,
      snap: i === 0,
      distance: 22,
      yawOffset: 0,
      pitchOffset: 0.14,
      throttle: st.throttle,
      mach: st.mach,
      gForce: st.gForce,
      speedKmh: st.speedKmh,
      isOnPavedRunway: false,
      altitudeMeters: st.altitudeMeters,
      slopeCos: Math.max(0.45, rampSim.lastGroundNormal.dot(earthUp)),
      effectiveDrop: rampSim.getEffectiveSupportHeight(),
      vForward: vFwd,
      vRight,
      vUp,
      earthUp,
      groundNormal: rampSim.lastGroundNormal,
    });
    if (i > 0) {
      const stepDist = camState.camPos.distanceTo(prevCamPos);
      if (stepDist > maxCamStepM) maxCamStepM = stepDist;
    }
    prevCamPos.copy(camState.camPos);
  }
  assert.equal(rampSim.isOnGround, false, 'Aircraft accelerating up ramp must lift off cleanly');
  assert.ok(maxCamStepM < 1.2, `Chase camera must stay continuous across slope & liftoff (max step ${maxCamStepM.toFixed(3)}m)`);
});

test('6-DOF sub-stepping maintains frame-rate invariance across 20Hz (dt=0.05s), 60Hz, and 120Hz in maneuvers and sloped rolls', () => {
  const runManeuverAtHz = (hz: number) => {
    const sim = new FlightPhysics(defaultF16, baseUpgrades);
    const totalSec = 1.8;
    const steps = Math.round(totalSec * hz);
    const dt = 1 / hz;
    let st = sim.update(dt, {
      pitch: 0.45,
      roll: 0.55,
      yaw: 0,
      throttle: 0.9,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sasEnabled: true,
      sensitivity: 'standard',
    });
    for (let i = 1; i < steps; i++) {
      st = sim.update(dt, {
        pitch: 0.45,
        roll: 0.55,
        yaw: 0,
        throttle: 0.9,
        firingCannon: false,
        launchMissile: false,
        airbrake: false,
        sasEnabled: true,
        sensitivity: 'standard',
      });
    }
    return st;
  };

  const st20 = runManeuverAtHz(20);
  const st60 = runManeuverAtHz(60);
  const st120 = runManeuverAtHz(120);

  assert.ok(
    Math.abs(st20.speedKmh - st120.speedKmh) < 10,
    `Expected 20Hz vs 120Hz maneuvering speed convergence (${st20.speedKmh} vs ${st120.speedKmh} km/h)`
  );
  assert.ok(
    Math.abs(st20.altitudeMeters - st120.altitudeMeters) < 25,
    `Expected 20Hz vs 120Hz maneuvering altitude convergence (${st20.altitudeMeters} vs ${st120.altitudeMeters}m)`
  );
  assert.ok(
    Math.abs(st60.pitchDeg - st120.pitchDeg) < 1.8 && Math.abs(st20.pitchDeg - st120.pitchDeg) < 3.5,
    `Expected 20Hz/60Hz/120Hz pitch convergence (${st20.pitchDeg} / ${st60.pitchDeg} / ${st120.pitchDeg} deg)`
  );

  // Sloped downhill rollout at 20Hz vs 120Hz must remain flush and consistent
  const baseLat = 24.0;
  const baseLon = 121.5;
  const slopeFn = (lat: number) => 200 - (lat - baseLat) * 111320 * Math.tan(10 * THREE.MathUtils.DEG2RAD);
  const runSlopeRoll = (hz: number) => {
    const sim = new FlightPhysics(defaultF16, baseUpgrades);
    sim.setTerrainHeightFn(slopeFn);
    sim.placeOnGroundAt(baseLat, baseLon, 0, 0);
    sim.setBrakes(false);
    const steps = Math.round(1.5 * hz);
    let st = sim.update(1 / hz, {
      pitch: 0, roll: 0, yaw: 0, throttle: 0,
      firingCannon: false, launchMissile: false, airbrake: false,
    });
    for (let i = 1; i < steps; i++) {
      st = sim.update(1 / hz, {
        pitch: 0, roll: 0, yaw: 0, throttle: 0,
        firingCannon: false, launchMissile: false, airbrake: false,
      });
    }
    return st;
  };
  const slope20 = runSlopeRoll(20);
  const slope120 = runSlopeRoll(120);
  assert.equal(slope20.isOnGround, true);
  assert.equal(slope120.isOnGround, true);
  assert.ok(Math.abs(slope20.speedKmh - slope120.speedKmh) <= 3, `Expected slope roll convergence (${slope20.speedKmh} vs ${slope120.speedKmh})`);
  assert.ok(Math.abs(slope20.pitchDeg - slope120.pitchDeg) < 1.0);
});

test('6-DOF principal inertia axes, gyroscopic coupling, Cm_alpha pitch stability, and SAS-OFF spin coupling differentiate fighters and widebody airliners', () => {
  const f16Polar = getAircraftAeroPolar('f16');
  const a350Polar = getAircraftAeroPolar('a350');
  assert.ok(a350Polar.inertiaAxes.roll > f16Polar.inertiaAxes.roll * 4, 'Widebody A350 roll inertia must exceed agile fighter F-16');

  // Compare roll agility between F-16 and A350 over 0.6s at equal 210 m/s airspeed
  const measureBank = (cfg: ReturnType<typeof getAircraftProfile>) => {
    const sim = new FlightPhysics(cfg, baseUpgrades);
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
    sim.velocity.copy(fwd).multiplyScalar(210);
    let st = sim.update(1 / 60, {
      pitch: 0, roll: 0.85, yaw: 0, throttle: 0.7,
      firingCannon: false, launchMissile: false, airbrake: false, sensitivity: 'sport',
    });
    for (let i = 1; i < 36; i++) {
      st = sim.update(1 / 60, {
        pitch: 0, roll: 0.85, yaw: 0, throttle: 0.7,
        firingCannon: false, launchMissile: false, airbrake: false, sensitivity: 'sport',
      });
    }
    return Math.abs(st.rollDeg);
  };
  const f16Bank = measureBank(getAircraftProfile('f16'));
  const a350Bank = measureBank(getAircraftProfile('a350'));
  assert.ok(f16Bank > a350Bank * 2.2, `Expected F-16 roll response (${f16Bank.toFixed(1)}°) >> A350 (${a350Bank.toFixed(1)}°)`);

  // Post-stall Cm_alpha pitch restoring + asymmetric spin coupling with SAS OFF
  const stallStep = stepRigidBodyAngularRates({
    dt: 0.05,
    polar: f16Polar,
    omegaPitch: 0,
    omegaRoll: 0,
    omegaYaw: 0,
    desiredPitchRate: 0,
    desiredRollRate: 0,
    desiredYawRate: 0,
    pitchTau: 0.14,
    rollTau: 0.12,
    yawTau: 0.16,
    aoaDeg: 28, // Well past 19.5° critical AoA
    criticalAoaDeg: 19.5,
    betaRad: 0.18,
    stallDepth: 0.85,
    qStabScale: 0.8,
    isOnGround: false,
    sasEnabled: false,
    hasTvc2D: false,
    simTimeSec: 1.0,
    rollCmd: 0,
    yawCmd: 0.4,
  });
  assert.ok(stallStep.pitchRate < 0, `Expected Cm_alpha nose-down restoring pitch rate in deep stall, got ${stallStep.pitchRate}`);
  assert.ok(Math.abs(stallStep.rollRate) > 0.01, 'Expected asymmetric wing-drop roll rate in SAS-OFF yawed stall');
  assert.ok(Math.abs(stallStep.yawRate) > 0.005, 'Expected yaw spin coupling in SAS-OFF yawed stall');
});

test('computePropulsionThrustFactor models high-bypass turbofan speed lapse vs supersonic ram recovery and scramjet boost', () => {
  const civLow = computePropulsionThrustFactor({
    densityRatio: 0.8,
    mach: 0.25,
    hasAfterburner: false,
    isAfterburner: false,
    isCivilian: true,
    smoothedThrottle: 0.9,
    supercruiseMach: 0,
    isScramjetHypersonic: false,
    scramjetActive: false,
    scramjetMinMach: 3,
    maxMach: 0.89,
  });
  const civFast = computePropulsionThrustFactor({
    densityRatio: 0.8,
    mach: 0.85,
    hasAfterburner: false,
    isAfterburner: false,
    isCivilian: true,
    smoothedThrottle: 0.9,
    supercruiseMach: 0,
    isScramjetHypersonic: false,
    scramjetActive: false,
    scramjetMinMach: 3,
    maxMach: 0.89,
  });
  assert.ok(
    civFast.densityAndMachMult < civLow.densityAndMachMult,
    'High-bypass turbofan net thrust must lapse with forward Mach above M 0.42'
  );

  const fighterSub = computePropulsionThrustFactor({
    densityRatio: 0.4,
    mach: 0.35,
    hasAfterburner: true,
    isAfterburner: true,
    isCivilian: false,
    smoothedThrottle: 1.0,
    supercruiseMach: 0,
    isScramjetHypersonic: false,
    scramjetActive: false,
    scramjetMinMach: 3,
    maxMach: 2.05,
  });
  const fighterSup = computePropulsionThrustFactor({
    densityRatio: 0.4,
    mach: 1.65,
    hasAfterburner: true,
    isAfterburner: true,
    isCivilian: false,
    smoothedThrottle: 1.0,
    supercruiseMach: 0,
    isScramjetHypersonic: false,
    scramjetActive: false,
    scramjetMinMach: 3,
    maxMach: 2.05,
  });
  assert.ok(
    fighterSup.densityAndMachMult > fighterSub.densityAndMachMult,
    'Supersonic fighter inlet must gain oblique-shock ram-pressure recovery'
  );

  const scramBoost = computePropulsionThrustFactor({
    densityRatio: 0.08,
    mach: 4.3,
    hasAfterburner: true,
    isAfterburner: true,
    isCivilian: false,
    smoothedThrottle: 1.0,
    supercruiseMach: 0,
    isScramjetHypersonic: true,
    scramjetActive: true,
    scramjetMinMach: 2.95,
    maxMach: 6.0,
  });
  assert.ok(scramBoost.scramjetMult > 2.0, `Expected strong TBCC scramjet boost at M4.3, got ${scramBoost.scramjetMult}`);
});

test('open ocean water contact activates isOnWater buoyancy, hydrodynamic drag without crash, and permits accelerating back airborne', () => {
  const sim = new FlightPhysics(defaultF16, baseUpgrades);
  // Open Pacific Ocean coordinates (sea-level elev=0, far from any airport flatten disk)
  const oceanLat = 18.0;
  const oceanLon = 148.0;
  const lowOceanPos = latLonToVector3(oceanLat, oceanLon, 2.2);
  const up = lowOceanPos.clone().normalize();
  sim.position.copy(lowOceanPos);
  sim.rotation.copy(sim.buildHeadingQuaternion(up, 90, -0.08));
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
  sim.velocity.copy(fwd).multiplyScalar(48);
  sim.gearDown = false;
  sim.gearDeployProgress = 0;

  let touchedWater = false;
  let maxWaterDepth = 0;
  let lastSt = sim.update(0.02, {
    pitch: -0.12,
    roll: 0,
    yaw: 0,
    throttle: 0.05,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
    sasEnabled: false,
  });

  // Glide down onto ocean surface under low throttle and verify floating/hydrodynamic drag
  for (let i = 0; i < 80; i++) {
    lastSt = sim.update(0.02, {
      pitch: touchedWater ? 0 : -0.1,
      roll: 0,
      yaw: 0,
      throttle: 0.05,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sasEnabled: false,
    });
    assert.ok(lastSt.altitudeMeters >= 0, `Aircraft must never sink below ocean surface (alt=${lastSt.altitudeMeters})`);
    assert.ok(sim.altitude >= 0, 'Center altitude over ocean must stay buoyant >= 0');
    assert.equal(lastSt.touchdownEvent, null, 'Ocean water contact must not emit runway tire touchdown grade');
    if (lastSt.isOnWater) {
      touchedWater = true;
      maxWaterDepth = Math.max(maxWaterDepth, lastSt.waterDepthRatio ?? 0);
    }
  }

  assert.equal(touchedWater, true, 'Expected touching sea-level open ocean to activate isOnWater');
  assert.ok(maxWaterDepth > 0.75, `Expected deep open ocean waterDepthRatio > 0.75, got ${maxWaterDepth}`);
  assert.equal(lastSt.health, lastSt.maxHealth, 'Water contact must not trigger crash or hull damage');
  assert.ok(lastSt.speedKmh < 165, `Hydrodynamic water drag should decelerate jet at low throttle, got ${lastSt.speedKmh} km/h`);

  // Apply full afterburner, accelerate on the planing step, then rotate nose-up off the waves
  for (let i = 0; i < 240; i++) {
    lastSt = sim.update(0.02, {
      pitch: i > 115 ? 0.95 : 0.08,
      roll: 0,
      yaw: 0,
      throttle: 1.0,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
    });
  }
  assert.equal(lastSt.isOnWater, false, 'Aircraft should release ocean contact after accelerating and rotating airborne');
  assert.equal(lastSt.isOnGround, false);
  assert.ok(lastSt.altitudeMeters >= 8, `Expected clean climb above ocean after water takeoff, got ${lastSt.altitudeMeters}m`);
});

test('computeThrustReverserSafetyDecision strictly inhibits reversers in flight, on water, with gear up, or above high-speed cutoff', () => {
  // Normal landing rollout on runway with gear ready -> allowed
  assert.equal(
    computeThrustReverserSafetyDecision({
      hasThrustReverser: true,
      isOnGround: true,
      isOnWater: false,
      gearReady: true,
      speedMs: 68,
      requestedReverseThrust: true,
      wheelBrakes: false,
      throttleCmd: 0.4,
    }),
    true
  );

  // Airborne cruise -> strictly inhibited
  assert.equal(
    computeThrustReverserSafetyDecision({
      hasThrustReverser: true,
      isOnGround: false,
      isOnWater: false,
      gearReady: true,
      speedMs: 220,
      requestedReverseThrust: true,
      wheelBrakes: true,
      throttleCmd: 0.0,
    }),
    false
  );

  // Gear retracted -> inhibited
  assert.equal(
    computeThrustReverserSafetyDecision({
      hasThrustReverser: true,
      isOnGround: true,
      isOnWater: false,
      gearReady: false,
      speedMs: 60,
      requestedReverseThrust: true,
      wheelBrakes: true,
      throttleCmd: 0.0,
    }),
    false
  );

  // High-speed (> 105 m/s) ground skim -> inhibited
  assert.equal(
    computeThrustReverserSafetyDecision({
      hasThrustReverser: true,
      isOnGround: true,
      isOnWater: false,
      gearReady: true,
      speedMs: 145,
      requestedReverseThrust: true,
      wheelBrakes: true,
      throttleCmd: 0.0,
    }),
    false
  );

  // On water -> inhibited
  assert.equal(
    computeThrustReverserSafetyDecision({
      hasThrustReverser: true,
      isOnGround: true,
      isOnWater: true,
      gearReady: true,
      speedMs: 55,
      requestedReverseThrust: true,
      wheelBrakes: false,
      throttleCmd: 0.0,
    }),
    false
  );
});

test('North American X-15A-2 delivers XLR99 Mach 5+ suborbital thrust, Ballistic RCS control above 35km, and zero phantom missiles', () => {
  const x15Cfg = AIRCRAFT_REGISTRY.find((a) => a.id === 'x15')!;
  assert.ok(x15Cfg, 'X-15A-2 must exist in AIRCRAFT_REGISTRY');
  const sim = new FlightPhysics(x15Cfg, { engine: 2, aerodynamics: 2, durability: 2, weapons: 3 });

  // Unarmed experimental rocket plane must never receive phantom missiles from weapons upgrades
  assert.equal(sim.missilesLeft, 0);

  // Place X-15 at 48 km stratospheric/mesospheric corridor flying East at 1350 m/s (~Mach 4.3)
  const pos48km = latLonToVector3(34.9, -117.8, 48000 + MIN_ALTITUDE);
  const up48km = pos48km.clone().normalize();
  sim.position.copy(pos48km);
  sim.rotation.copy(sim.buildHeadingQuaternion(up48km, 90, 12 * THREE.MathUtils.DEG2RAD));
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
  sim.velocity.copy(fwd).multiplyScalar(1350);

  let st = sim.update(0.02, {
    pitch: 0.85,
    roll: 0.75,
    yaw: 0,
    throttle: 1.0,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
    sensitivity: 'standard',
  });
  for (let i = 0; i < 20; i++) {
    st = sim.update(0.02, {
      pitch: 0.85,
      roll: 0.75,
      yaw: 0,
      throttle: 1.0,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
      sensitivity: 'standard',
    });
  }

  assert.equal(st.hasRocketEngine, true);
  assert.equal(st.hasRcsThrusters, true);
  assert.equal(st.rcsActive, true, 'Ballistic RCS must be active in near-vacuum 48km altitude');
  assert.ok((st.rcsBlend ?? 0) > 0.85);
  assert.equal(st.isStalled, false, 'High-altitude RCS envelope must suppress false low-IAS stall');
  assert.ok((st.thermalGlowIntensity ?? 0) > 0.15, `Expected Mach > 3.4 thermal heating glow, got ${st.thermalGlowIntensity}`);
  assert.ok(Math.abs(st.rcsCommand?.pitch ?? 0) > 0.25 && Math.abs(st.rcsCommand?.roll ?? 0) > 0.15, `Ballistic RCS thrusters must fire cleanly for pilot pitch/roll commands (got pitch=${st.rcsCommand?.pitch}, roll=${st.rcsCommand?.roll})`);
});

test('FlightPhysics autopilot applies gentler bank, VSI, and non-AB throttle on A350 vs agile tactical F-22', () => {
  const a350Profile = AIRCRAFT_REGISTRY.find((a) => a.id === 'a350')!;
  const f22Profile = AIRCRAFT_REGISTRY.find((a) => a.id === 'f22')!;
  const a350Sim = new FlightPhysics(a350Profile, baseUpgrades);
  const f22Sim = new FlightPhysics(f22Profile, baseUpgrades);

  const neutralInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.65,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  };

  const a350Ap = {
    enabled: true,
    headingHold: true,
    targetHeadingDeg: 130,
    altitudeHold: true,
    targetAltitudeMeters: 6200,
    speedHold: true,
    targetSpeedKnots: 440,
    aircraftId: 'a350',
  };
  const f22Ap = {
    enabled: true,
    headingHold: true,
    targetHeadingDeg: 130,
    altitudeHold: true,
    targetAltitudeMeters: 6200,
    speedHold: true,
    targetSpeedKnots: 520,
    aircraftId: 'f22',
  };

  let a350MaxBank = 0;
  let f22MaxBank = 0;
  let a350PeakThrottle = 0;
  let f22PeakThrottle = 0;
  let a350PeakVsi = 0;
  let f22PeakVsi = 0;

  for (let i = 0; i < 240; i++) {
    const stA = a350Sim.update(0.02, neutralInputs, a350Ap);
    const stF = f22Sim.update(0.02, neutralInputs, f22Ap);
    a350MaxBank = Math.max(a350MaxBank, Math.abs(stA.rollDeg));
    f22MaxBank = Math.max(f22MaxBank, Math.abs(stF.rollDeg));
    a350PeakThrottle = Math.max(a350PeakThrottle, stA.throttle);
    f22PeakThrottle = Math.max(f22PeakThrottle, stF.throttle);
    a350PeakVsi = Math.max(a350PeakVsi, stA.vsiFpm);
    f22PeakVsi = Math.max(f22PeakVsi, stF.vsiFpm);
  }

  assert.ok(a350MaxBank <= 27, `A350 comfort bank (${a350MaxBank.toFixed(1)}°) should stay gentle <= 27°`);
  assert.ok(f22MaxBank > a350MaxBank + 5, `F-22 tactical bank (${f22MaxBank.toFixed(1)}°) should noticeably exceed A350 (${a350MaxBank.toFixed(1)}°)`);
  assert.ok(f22PeakVsi > a350PeakVsi, `F-22 climb VSI (${f22PeakVsi}) should exceed A350 (${a350PeakVsi})`);
  assert.ok(f22PeakThrottle > a350PeakThrottle, `F-22 climb throttle (${f22PeakThrottle.toFixed(2)}) should exceed A350 (${a350PeakThrottle.toFixed(2)})`);
});

test('FlightPhysics high-alt Mach/TAS autothrottle sustains X-15 hypersonic climb/cruise without collapsing throttle at Mach 1.4', () => {
  const x15Profile = AIRCRAFT_REGISTRY.find((a) => a.id === 'x15')!;
  const sim = new FlightPhysics(x15Profile, baseUpgrades);
  const startPos = latLonToVector3(25.0797, 121.2342, 26000 + MIN_ALTITUDE);
  const up = startPos.clone().normalize();
  const north = new THREE.Vector3(0, 1, 0).projectOnPlane(up).normalize();
  const east = new THREE.Vector3().crossVectors(north, up).normalize();
  const hdgRad = 53 * (Math.PI / 180);
  const fwd = north.clone().multiplyScalar(Math.cos(hdgRad)).add(east.clone().multiplyScalar(Math.sin(hdgRad))).normalize();
  const right = new THREE.Vector3().crossVectors(fwd, up).normalize();
  const basis = new THREE.Matrix4().makeBasis(right, up, fwd.clone().negate());

  // Seed X-15 at 26 km moving at Mach ~1.45 (~435 m/s) — previously AP throttled to 6% here
  (sim as any).position.copy(startPos);
  (sim as any).rotation.setFromRotationMatrix(basis);
  (sim as any).velocity.copy(fwd).multiplyScalar(435);
  (sim as any).speedKmh = 435 * 3.6;
  (sim as any).isOnGround = false;
  (sim as any).gearDown = false;
  (sim as any).gearDeployProgress = 0;

  const ap = {
    enabled: true,
    headingHold: true,
    targetHeadingDeg: 53,
    altitudeHold: true,
    targetAltitudeMeters: 28000,
    speedHold: true,
    targetSpeedKnots: 2860,
    targetMach: 4.95,
    aircraftId: 'x15',
    subPhase: 'TOD_CRZ',
  };
  const neutralInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.5,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
  };

  let st = sim.update(0.02, neutralInputs, ap);
  assert.ok(st.throttle > 0.45, `Initial X-15 Mach 1.45 throttle (${st.throttle.toFixed(2)}) must drive hard toward Mach 4.95, not collapse to 6%`);

  for (let i = 0; i < 650; i++) {
    st = sim.update(0.05, neutralInputs, ap);
  }
  assert.ok(st.mach >= 3.5, `X-15 AP cruise should accelerate well past Mach 3.5 (got Mach ${st.mach.toFixed(2)})`);
  assert.ok(st.throttle >= 0.18, `X-15 AP hypersonic sustain throttle (${st.throttle.toFixed(2)}) should stay active`);

  // Also verify F-22 high-alt cruise sustains supersonic Mach 1.35+ at 10.8 km
  const f22Profile = AIRCRAFT_REGISTRY.find((a) => a.id === 'f22')!;
  const f22Sim = new FlightPhysics(f22Profile, baseUpgrades);
  const f22Pos = latLonToVector3(25.0797, 121.2342, 10800 + MIN_ALTITUDE);
  const f22Up = f22Pos.clone().normalize();
  const f22North = new THREE.Vector3(0, 1, 0).projectOnPlane(f22Up).normalize();
  const f22East = new THREE.Vector3().crossVectors(f22North, f22Up).normalize();
  const f22Fwd = f22North.clone().multiplyScalar(Math.cos(hdgRad)).add(f22East.clone().multiplyScalar(Math.sin(hdgRad))).normalize();
  const f22Right = new THREE.Vector3().crossVectors(f22Fwd, f22Up).normalize();
  const f22Basis = new THREE.Matrix4().makeBasis(f22Right, f22Up, f22Fwd.clone().negate());

  (f22Sim as any).position.copy(f22Pos);
  (f22Sim as any).rotation.setFromRotationMatrix(f22Basis);
  (f22Sim as any).velocity.copy(f22Fwd).multiplyScalar(320);
  (f22Sim as any).speedKmh = 320 * 3.6;
  (f22Sim as any).isOnGround = false;
  (f22Sim as any).gearDown = false;
  (f22Sim as any).gearDeployProgress = 0;

  const f22Ap = {
    enabled: true,
    headingHold: true,
    targetHeadingDeg: 53,
    altitudeHold: true,
    targetAltitudeMeters: 10800,
    speedHold: true,
    targetSpeedKnots: 885,
    targetMach: 1.52,
    aircraftId: 'f22',
    subPhase: 'TOD_CRZ',
  };
  let f22St = f22Sim.update(0.02, neutralInputs, f22Ap);
  for (let i = 0; i < 450; i++) {
    f22St = f22Sim.update(0.05, neutralInputs, f22Ap);
  }
  assert.ok(f22St.mach >= 1.35, `F-22 AP cruise at 10.8 km should sustain Mach >= 1.35 (got Mach ${f22St.mach.toFixed(2)})`);
  assert.ok(f22St.throttle >= 0.4, `F-22 supersonic cruise throttle (${f22St.throttle.toFixed(2)}) should stay healthy`);
});

test('FlightPhysics stays controllable in low-level wind shear and degrades/recovers aerodynamics with icing & Anti-Ice', () => {
  const a350Profile = AIRCRAFT_REGISTRY.find((a) => a.id === 'a350')!;
  const icingSim = new FlightPhysics(a350Profile, baseUpgrades);
  const cleanSim = new FlightPhysics(a350Profile, baseUpgrades);

  for (const sim of [icingSim, cleanSim]) {
    const pos = latLonToVector3(25.08, 121.23, 3800 + MIN_ALTITUDE);
    const up = pos.clone().normalize();
    sim.position.copy(pos);
    sim.rotation.copy(sim.buildHeadingQuaternion(up, 53, 0));
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
    sim.velocity.copy(fwd).multiplyScalar(175);
    sim.speedKmh = 175 * 3.6;
    sim.isOnGround = false;
    sim.gearDown = false;
  }

  const cruiseInputs = {
    pitch: 0,
    roll: 0,
    yaw: 0,
    throttle: 0.65,
    firingCannon: false,
    launchMissile: false,
    airbrake: false,
    sasEnabled: true,
  };

  let icedSt = icingSim.update(0.02, cruiseInputs);
  let cleanSt = cleanSim.update(0.02, cruiseInputs);

  // Fly 10 seconds in freezing storm cloud vs clean dry air
  for (let i = 0; i < 200; i++) {
    icedSt = icingSim.update(0.05, cruiseInputs, undefined, {
      cloudDensity: 0.98,
      inCloudFactor: 0.9,
      precipitationType: 'storm',
      precipitationIntensity: 0.95,
      windGustKnots: 62,
      windShearIntensity: 0.78,
      verticalDraftMs: i % 2 === 0 ? -1.4 : 1.2,
      antiIceEnabled: false,
      visibilityMeters: 650,
    });
    cleanSt = cleanSim.update(0.05, cruiseInputs, undefined, {
      cloudDensity: 0.1,
      inCloudFactor: 0,
      precipitationType: 'none',
      precipitationIntensity: 0,
      windGustKnots: 12,
      windShearIntensity: 0,
      verticalDraftMs: 0,
      antiIceEnabled: false,
      visibilityMeters: 45000,
    });
  }

  assert.equal(icedSt.inIcingConditions, true);
  assert.ok((icedSt.icingLevel ?? 0) > 0.25, `Expected airframe icing > 0.25 after 10s, got ${icedSt.icingLevel}`);
  assert.ok((icedSt.dragCoeff ?? 0) > (cleanSt.dragCoeff ?? 0), 'Icing should raise dragCoeff vs clean airframe');
  assert.ok(Number.isFinite(icedSt.pitchDeg) && Math.abs(icedSt.rollDeg) < 25, 'SAS should remain controllable in storm wind shear');

  // Engage Anti-Ice bleed air for 6 seconds -> ice melts away cleanly
  for (let i = 0; i < 120; i++) {
    icedSt = icingSim.update(0.05, cruiseInputs, undefined, {
      cloudDensity: 0.98,
      inCloudFactor: 0.9,
      precipitationType: 'storm',
      precipitationIntensity: 0.95,
      antiIceEnabled: true,
    });
  }
  assert.equal(icedSt.antiIceEnabled, true);
  assert.equal(icedSt.icingLevel, 0, 'Anti-Ice should clear accumulated ice completely');
});

test('unrestricted 360° camera orbit & chase rig sweep full vertical/horizontal loops without clamps or pole flips', () => {
  // 1. applyCameraDragDelta accumulates continuously past ±90° and ±180° without [-1.25, 1.35] clamp
  const orbit = { yawOffset: 0, pitchOffset: 0 };
  for (let i = 0; i < 40; i++) {
    applyCameraDragDelta(orbit, 45, 35, 0.006, 0.005);
  }
  assert.ok(orbit.pitchOffset > Math.PI * 2, `Pitch must accumulate past 360° without clamp, got ${orbit.pitchOffset}`);
  assert.ok(orbit.yawOffset < -Math.PI * 2, `Yaw must accumulate past -360° without clamp, got ${orbit.yawOffset}`);

  // Dragging downward far past -90° and -180° also remains unclamped
  for (let i = 0; i < 100; i++) {
    applyCameraDragDelta(orbit, -30, -40, 0.006, 0.005);
  }
  assert.ok(orbit.pitchOffset < -Math.PI, `Negative pitch must pass -180° cleanly, got ${orbit.pitchOffset}`);

  // 2. wrapSignedCameraDeg maps continuous radians into (-180, 180]
  assert.equal(wrapSignedCameraDeg(0), 0);
  assert.equal(wrapSignedCameraDeg(Math.PI), 180);
  assert.equal(wrapSignedCameraDeg(-Math.PI), 180);
  assert.equal(wrapSignedCameraDeg(Math.PI * 2.5), 90);
  assert.equal(wrapSignedCameraDeg(-Math.PI * 1.5), 90);

  // 3. computeFreeOrbitCameraFrame & updateChaseCameraRig remain finite, orthonormal, and flip-free across 360° pitch
  const camState = createChaseCameraState();
  const earthUp = new THREE.Vector3(0, 1, 0);
  const vForward = new THREE.Vector3(0, 0, -1);
  const vRight = new THREE.Vector3(1, 0, 0);
  const vUp = new THREE.Vector3(0, 1, 0);
  const orbitPos = new THREE.Vector3();
  const orbitUp = new THREE.Vector3();

  const prevOrbitUp = new THREE.Vector3(0, 1, 0);
  const prevChaseUp = new THREE.Vector3(0, 1, 0);
  const steps = 72; // 5° increments from 0° to 360°

  for (let s = 0; s <= steps; s++) {
    const pitchRad = (s / steps) * Math.PI * 2;
    const yawRad = (s / steps) * Math.PI * 2;

    computeFreeOrbitCameraFrame(
      {
        distance: 34,
        yawOffset: yawRad,
        pitchOffset: pitchRad,
        isOnGround: false,
        altitudeMeters: 1500,
        slopeCos: 1,
        effectiveDrop: 2,
        vForward,
        earthUp,
        groundNormal: earthUp,
      },
      orbitPos,
      orbitUp
    );
    assert.ok(
      Number.isFinite(orbitPos.x) && Number.isFinite(orbitPos.y) && Number.isFinite(orbitPos.z),
      `Orbit position must remain finite at pitch=${pitchRad.toFixed(2)}`
    );
    assert.ok(
      Math.abs(orbitUp.length() - 1) < 1e-4,
      `Orbit up-vector must remain unit length at pitch=${pitchRad.toFixed(2)}`
    );
    if (s > 0) {
      assert.ok(
        orbitUp.dot(prevOrbitUp) > 0.85,
        `Orbit up-vector must rotate continuously without 180° pole snap (dot=${orbitUp.dot(prevOrbitUp).toFixed(3)})`
      );
    }
    prevOrbitUp.copy(orbitUp);

    updateChaseCameraRig(camState, {
      dt: 0.016,
      isOnGround: false,
      snap: s === 0,
      distance: 34,
      yawOffset: 0,
      pitchOffset: pitchRad,
      throttle: 0.7,
      mach: 0.5,
      gForce: 1.0,
      speedKmh: 550,
      isOnPavedRunway: true,
      altitudeMeters: 1500,
      slopeCos: 1,
      effectiveDrop: 2,
      vForward,
      vRight,
      vUp,
      earthUp,
      groundNormal: earthUp,
    });
    assert.ok(
      Number.isFinite(camState.camPos.x) && Number.isFinite(camState.camUp.y),
      `Chase cam must remain finite across full 360° loop at pitch=${pitchRad.toFixed(2)}`
    );
    assert.ok(
      Math.abs(camState.camUp.length() - 1) < 1e-4,
      `Chase camUp must remain normalized at pitch=${pitchRad.toFixed(2)}`
    );
    if (s > 0) {
      assert.ok(
        camState.camUp.dot(prevChaseUp) > 0.75,
        `Chase camUp must stay smooth across ±90° zenith/nadir (dot=${camState.camUp.dot(prevChaseUp).toFixed(3)})`
      );
    }
    prevChaseUp.copy(camState.camUp);
  }

  // Exact zenith (+90°) and inverted (+180°) orbit checks
  computeFreeOrbitCameraFrame(
    {
      distance: 30,
      yawOffset: 0,
      pitchOffset: Math.PI / 2,
      isOnGround: false,
      altitudeMeters: 1500,
      slopeCos: 1,
      effectiveDrop: 2,
      vForward,
      earthUp,
      groundNormal: earthUp,
    },
    orbitPos,
    orbitUp
  );
  assert.ok(orbitPos.y > 29.9, `Exact zenith +90° must place camera directly overhead, y=${orbitPos.y}`);
  assert.ok(orbitUp.z < -0.99, `Zenith +90° up-vector should point along forward nose without singularity`);

  computeFreeOrbitCameraFrame(
    {
      distance: 30,
      yawOffset: 0,
      pitchOffset: Math.PI,
      isOnGround: false,
      altitudeMeters: 1500,
      slopeCos: 1,
      effectiveDrop: 2,
      vForward,
      earthUp,
      groundNormal: earthUp,
    },
    orbitPos,
    orbitUp
  );
  assert.ok(orbitPos.z < -29.9, `Inverted +180° pitch must place camera directly in front looking back, z=${orbitPos.z}`);
  assert.ok(orbitUp.y < -0.99, `Inverted +180° pitch must smoothly invert up-vector, y=${orbitUp.y}`);

  // 4. applyFlybyLookOffsets centers on aircraft at (0,0) and allows full 360° free look
  const flybyCam = new THREE.PerspectiveCamera(65, 1.5, 0.5, 10000);
  const relPos = new THREE.Vector3(42, 14, -280);
  applyFlybyLookOffsets(flybyCam, relPos, 0, 0, earthUp);
  const forwardDefault = new THREE.Vector3(0, 0, -1).applyQuaternion(flybyCam.quaternion);
  const toJet = relPos.clone().multiplyScalar(-1).normalize();
  assert.ok(forwardDefault.dot(toJet) > 0.999, 'Flyby camera at (0,0) offset must aim directly at aircraft');

  applyFlybyLookOffsets(flybyCam, relPos, Math.PI, Math.PI / 2, earthUp);
  assert.ok(
    Number.isFinite(flybyCam.quaternion.x) && Number.isFinite(flybyCam.quaternion.w),
    'Flyby camera quaternion must remain valid across full 360° look offsets'
  );
});







