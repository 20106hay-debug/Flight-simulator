import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  ATMOSPHERE_ALTITUDE_METERS,
  EARTH_RADIUS,
  FlightPhysics,
  MIN_ALTITUDE,
  computeAtmosphere,
  computeNavBearingAndDistance,
  shapeStickInput,
  vector3ToLatLon,
} from './flightModel';
import { latLonToVector3 } from '../models/runwayModel';
import { AIRCRAFT_REGISTRY, computeStabilatorPitchAngle } from '../models/fighterJets';
import { GLOBAL_AIRPORTS } from '../data/globalAirports';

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

  // Set moderate slow speed (58 m/s = 208 km/h) and steep nose-up attitude (~21 deg AoA)
  for (const sim of [realSim, arcSim]) {
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(sim.rotation);
    sim.velocity.copy(fwd).multiplyScalar(58);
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



