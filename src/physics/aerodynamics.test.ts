import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  computeAeroBuffet,
  computeAeroLiftCurve,
  computeAeroMomentsAndStability,
  computeAeroThermalTarget,
  computeAirflowAngles,
  computeBrakeThermalStep,
  computeDragPolar,
  computeDynamicPressure,
  computeEffectiveAspectRatio,
  computeEffectiveWingspanMeters,
  computeF14SweepFraction,
  computeGroundEffect,
  computeHypersonicStagnationHeat,
  computeMachTrimTuckRadS,
  computePropulsionThrustFactor,
  computeRcsControlBlend,
  createComponentAeroScratch,
  evaluateComponentAerodynamics,
  getAircraftAeroComponents,
  getAircraftAeroPolar,
  getAircraftBrakeSpec,
  getAircraftStructuralGLimits,
  stepAeroThermalState,
} from './aerodynamics';
import {
  EARTH_RADIUS,
  FlightPhysics,
  MIN_ALTITUDE,
  applyGroundFrictionAndBrakes,
  computeAtmosphere,
  resolveGroundContactImpact,
} from './flightModel';
import { AIRCRAFT_REGISTRY, getAircraftProfile } from '../data/aircraftConfigs';
import { latLonToVector3 } from '../models/runwayModel';

const baseUpgrades = { engine: 1, aerodynamics: 1, durability: 1, weapons: 1 };
const f16Cfg = AIRCRAFT_REGISTRY.find((a) => a.id === 'f16')!;

test('computeDynamicPressure & high-altitude density lapse attenuate q, IAS, and control authority toward near-vacuum', () => {
  const seaAtm = computeAtmosphere(0);
  const stratoAtm = computeAtmosphere(25000);
  const mesoAtm = computeAtmosphere(85000);

  const qSea = computeDynamicPressure(seaAtm.densityKgM3, 240);
  const qStrato = computeDynamicPressure(stratoAtm.densityKgM3, 240);
  const qMeso = computeDynamicPressure(mesoAtm.densityKgM3, 240);

  assert.ok(Math.abs(qSea.qPa - 0.5 * 1.225 * 240 * 240) < 5);
  assert.ok(Math.abs(qSea.iasMs - 240) < 1.0);
  assert.ok(qStrato.qPa < qSea.qPa * 0.06, '25 km dynamic pressure must drop >94% vs sea level at same TAS');
  assert.ok(qStrato.iasMs < 60, 'IAS must drop sharply with sqrt(sigma) at 25 km');

  const polar = getAircraftAeroPolar('f16');
  const seaMoments = computeAeroMomentsAndStability({
    polar,
    qPa: qSea.qPa,
    tasMs: 240,
    mach: 240 / seaAtm.speedOfSoundMs,
    betaRad: 0,
    rollCmd: 0,
    bankSin: 0,
    isOnGround: false,
    sasEnabled: true,
    hasTvc2D: false,
    smoothedThrottle: 0.7,
    postStallTvcAuthority: 0,
    inertiaScale: 1.0,
    isCivilian: false,
  });
  const mesoMoments = computeAeroMomentsAndStability({
    polar,
    qPa: qMeso.qPa,
    tasMs: 240,
    mach: 240 / mesoAtm.speedOfSoundMs,
    betaRad: 0,
    rollCmd: 0,
    bankSin: 0,
    isOnGround: false,
    sasEnabled: true,
    hasTvc2D: false,
    smoothedThrottle: 0.7,
    postStallTvcAuthority: 0,
    inertiaScale: 1.0,
    isCivilian: false,
  });

  assert.equal(seaMoments.qAuthority, 1.0);
  assert.ok(mesoMoments.qAuthority < 0.03, `Near-vacuum 85 km qAuthority must collapse near 0, got ${mesoMoments.qAuthority}`);
  assert.ok(mesoMoments.pitchTau > seaMoments.pitchTau, 'Thin-air rotational damping lag must lengthen at high altitude');
});

test('computeAirflowAngles and computeAeroLiftCurve model linear slope, CLmax crest roll-off, post-stall collapse, and hysteresis', () => {
  // Airflow moving backward (-Z) and downward (-Y in body frame -> positive AoA) and from right (+X -> positive beta)
  const angles = computeAirflowAngles(180, -32, 18, 183.7, 45, false);
  assert.ok(angles.aoaDeg > 9.5 && angles.aoaDeg < 11.0, `Expected AoA ~10.1 deg, got ${angles.aoaDeg}`);
  assert.ok(angles.betaDeg > 5.0 && angles.betaDeg < 6.5, `Expected beta ~5.6 deg, got ${angles.betaDeg}`);

  const polar = getAircraftAeroPolar('f16');
  const cl0 = computeAeroLiftCurve({
    polar, aoaRad: 0, aoaDeg: 0, mach: 0.55, flapsLevel: 0, criticalAoaDeg: 19.5, aeroUpgradeMult: 1.0,
  });
  const cl8 = computeAeroLiftCurve({
    polar, aoaRad: 8 * Math.PI / 180, aoaDeg: 8, mach: 0.55, flapsLevel: 0, criticalAoaDeg: 19.5, aeroUpgradeMult: 1.0,
  });
  const cl17 = computeAeroLiftCurve({
    polar, aoaRad: 17 * Math.PI / 180, aoaDeg: 17, mach: 0.55, flapsLevel: 0, criticalAoaDeg: 19.5, aeroUpgradeMult: 1.0,
  });
  const cl25 = computeAeroLiftCurve({
    polar, aoaRad: 25 * Math.PI / 180, aoaDeg: 25, mach: 0.55, flapsLevel: 0, criticalAoaDeg: 19.5, aeroUpgradeMult: 1.0,
  });
  const cl8Flaps2 = computeAeroLiftCurve({
    polar, aoaRad: 8 * Math.PI / 180, aoaDeg: 8, mach: 0.55, flapsLevel: 2, criticalAoaDeg: 22.5, aeroUpgradeMult: 1.0,
  });

  assert.ok(cl8.cl > cl0.cl + 0.5, 'Linear zone must raise CL strongly from 0 to 8 deg AoA');
  assert.equal(cl8.stallDepth, 0);
  assert.ok(cl17.boundaryRatio > 0.3 && cl17.stallBuffetIntensity > 0.1, 'Approaching critical AoA must trigger pre-stall buffet & crest roll-off');
  assert.ok(cl25.cl < cl17.cl * 0.85 && cl25.stallDepth > 0.8, `Post-stall 25 deg CL (${cl25.cl.toFixed(2)}) must drop below pre-stall (${cl17.cl.toFixed(2)})`);
  assert.ok(cl8Flaps2.cl > cl8.cl + 0.35, 'Deploying flaps must significantly boost CL');

  // Stall hysteresis: at 18.2 deg (< 19.5 clean critical AoA), clean wing is unstalled, previously stalled wing remains stalled
  const clean18 = computeAeroLiftCurve({
    polar, aoaRad: 18.2 * Math.PI / 180, aoaDeg: 18.2, mach: 0.5, flapsLevel: 0, criticalAoaDeg: 19.5, aeroUpgradeMult: 1.0, wasStalled: false,
  });
  const stalled18 = computeAeroLiftCurve({
    polar, aoaRad: 18.2 * Math.PI / 180, aoaDeg: 18.2, mach: 0.5, flapsLevel: 0, criticalAoaDeg: 19.5, aeroUpgradeMult: 1.0, wasStalled: true,
  });
  assert.equal(clean18.stallDepth, 0);
  assert.ok(stalled18.stallDepth > 0 && stalled18.cl < clean18.cl, 'Stall hysteresis must keep flow separated until AoA lowers below reattachment margin');
});

test('computeDragPolar reflects Aspect Ratio induced drag, config drag, sideslip drag, and sustained supersonic wave drag', () => {
  const f16Polar = getAircraftAeroPolar('f16');
  const a350Polar = getAircraftAeroPolar('a350');
  const f14Polar = getAircraftAeroPolar('f14');
  const darkstarPolar = getAircraftAeroPolar('darkstar');

  // 1. Induced drag comparison at equal CL = 0.85: A350 (AR 9.46) vs F-16 (AR 3.1)
  const f16Clean = computeDragPolar({
    polar: f16Polar, cl: 0.85, mach: 0.65, betaRad: 0, qPa: 12000,
    gearDeployProgress: 0, flapsLevel: 0, spoilersDeployed: false, groundEffectRatio: 0,
    boundaryRatio: 0, stallDepth: 0, aeroUpgradeMult: 1.0,
  });
  const a350Clean = computeDragPolar({
    polar: a350Polar, cl: 0.85, mach: 0.65, betaRad: 0, qPa: 12000,
    gearDeployProgress: 0, flapsLevel: 0, spoilersDeployed: false, groundEffectRatio: 0,
    boundaryRatio: 0, stallDepth: 0, aeroUpgradeMult: 1.0,
  });
  assert.ok(
    a350Clean.cdInduced < f16Clean.cdInduced * 0.4,
    `High-AR A350 induced drag (${a350Clean.cdInduced.toFixed(4)}) must be far lower than low-AR F-16 (${f16Clean.cdInduced.toFixed(4)})`
  );

  // 2. F-14D variable wing sweep lowers effective AR at supersonic Mach vs subsonic
  assert.ok(
    computeEffectiveAspectRatio(f14Polar, 0.35) > computeEffectiveAspectRatio(f14Polar, 1.5) + 3.0,
    'F-14D unswept subsonic AR must exceed swept supersonic AR'
  );

  // 3. Config & sideslip drag increments
  const f16Dirty = computeDragPolar({
    polar: f16Polar, cl: 0.85, mach: 0.65, betaRad: 12 * Math.PI / 180, qPa: 12000,
    gearDeployProgress: 1, flapsLevel: 2, spoilersDeployed: true, groundEffectRatio: 0,
    boundaryRatio: 0, stallDepth: 0, aeroUpgradeMult: 1.0,
  });
  assert.ok(f16Dirty.cdConfig > 0.15 && f16Dirty.cdSideslip > 0.008);
  assert.ok(f16Dirty.totalCd > f16Clean.totalCd + 0.16);

  // 4. Transonic drag rise & sustained supersonic wave drag (still elevated at M=1.6, lower on Darkstar waverider)
  const subsonic = computeDragPolar({
    polar: f16Polar, cl: 0.25, mach: 0.78, betaRad: 0, qPa: 18000,
    gearDeployProgress: 0, flapsLevel: 0, spoilersDeployed: false, groundEffectRatio: 0,
    boundaryRatio: 0, stallDepth: 0, aeroUpgradeMult: 1.0,
  });
  const transonic = computeDragPolar({
    polar: f16Polar, cl: 0.25, mach: 1.04, betaRad: 0, qPa: 28000,
    gearDeployProgress: 0, flapsLevel: 0, spoilersDeployed: false, groundEffectRatio: 0,
    boundaryRatio: 0, stallDepth: 0, aeroUpgradeMult: 1.0,
  });
  const supersonic = computeDragPolar({
    polar: f16Polar, cl: 0.25, mach: 1.65, betaRad: 0, qPa: 38000,
    gearDeployProgress: 0, flapsLevel: 0, spoilersDeployed: false, groundEffectRatio: 0,
    boundaryRatio: 0, stallDepth: 0, aeroUpgradeMult: 1.0,
  });
  const darkstarMach5 = computeDragPolar({
    polar: darkstarPolar, cl: 0.15, mach: 5.2, betaRad: 0, qPa: 55000,
    gearDeployProgress: 0, flapsLevel: 0, spoilersDeployed: false, groundEffectRatio: 0,
    boundaryRatio: 0, stallDepth: 0, aeroUpgradeMult: 1.0, isScramjetHypersonic: true, scramjetActive: true,
  });

  assert.equal(subsonic.cdWave, 0);
  assert.ok(transonic.cdWave > 0.02, 'Transonic wave drag must surge past Mach_dd');
  assert.ok(supersonic.cdWave > 0.015, 'Supersonic wave drag must remain sustained above Mach 1.6');
  assert.ok(darkstarMach5.cdWave < transonic.cdWave, 'Darkstar waverider shock-riding attenuation reduces high-Mach wave drag');
});

test('dihedral roll coupling (Cl_beta), weathercock stability (Cn_beta), and adverse yaw act in physically accurate directions', () => {
  const polar = getAircraftAeroPolar('a350');

  // Nose yawed right of velocity -> relative wind strikes left cheek (beta < 0)
  const slipLeftMoments = computeAeroMomentsAndStability({
    polar,
    qPa: 14000,
    tasMs: 180,
    mach: 0.55,
    betaRad: -10 * Math.PI / 180,
    rollCmd: 0,
    bankSin: 0,
    isOnGround: false,
    sasEnabled: false,
    hasTvc2D: false,
    smoothedThrottle: 0.7,
    postStallTvcAuthority: 0,
    inertiaScale: 2.2,
    isCivilian: true,
  });
  // Dihedral lifts left wing -> rolls right (negative rollRate around +Z aft axis)
  assert.ok(slipLeftMoments.dihedralRollRateRadS < -0.05, `Expected right-bank dihedral roll (< -0.05), got ${slipLeftMoments.dihedralRollRateRadS}`);
  // Weathercock tail restores nose left toward wind (positive yawRate around +Y up axis)
  assert.ok(slipLeftMoments.weathercockYawRateRadS > 0.1, `Expected weathercock nose-left restoring yaw (> 0.1), got ${slipLeftMoments.weathercockYawRateRadS}`);

  // Right aileron roll entry induces subtle adverse yaw to the left (+Y) before SAS coordination
  const rollRightDirect = computeAeroMomentsAndStability({
    polar,
    qPa: 14000,
    tasMs: 180,
    mach: 0.55,
    betaRad: 0,
    rollCmd: 0.8,
    bankSin: 0,
    isOnGround: false,
    sasEnabled: false,
    hasTvc2D: false,
    smoothedThrottle: 0.7,
    postStallTvcAuthority: 0,
    inertiaScale: 2.2,
    isCivilian: true,
  });
  const rollRightSas = computeAeroMomentsAndStability({
    polar,
    qPa: 14000,
    tasMs: 180,
    mach: 0.55,
    betaRad: 0,
    rollCmd: 0.8,
    bankSin: 0,
    isOnGround: false,
    sasEnabled: true,
    hasTvc2D: false,
    smoothedThrottle: 0.7,
    postStallTvcAuthority: 0,
    inertiaScale: 2.2,
    isCivilian: true,
  });
  assert.ok(rollRightDirect.adverseYawRateRadS > rollRightSas.adverseYawRateRadS && rollRightSas.adverseYawRateRadS > 0);
});

test('FlightPhysics demonstrates climb-vs-level energy exchange, sideslip weathercocking, and stall recovery', () => {
  // 1. +30 deg steep climb bleeds airspeed strongly vs level cruise (potential energy exchange)
  const levelSim = new FlightPhysics(f16Cfg, baseUpgrades);
  const climbSim = new FlightPhysics(f16Cfg, baseUpgrades);
  climbSim.rotation.multiply(
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 30 * THREE.MathUtils.DEG2RAD)
  );
  const climbFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(climbSim.rotation);
  climbSim.velocity.copy(climbFwd).multiplyScalar(220);

  const cruiseInputs = {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.65,
    firingCannon: false, launchMissile: false, airbrake: false,
  };
  let levelSt = levelSim.update(0.02, cruiseInputs);
  let climbSt = climbSim.update(0.02, cruiseInputs);
  for (let i = 0; i < 150; i++) {
    levelSt = levelSim.update(0.02, cruiseInputs);
    climbSt = climbSim.update(0.02, cruiseInputs);
  }
  assert.ok(
    climbSt.speedKmh < levelSt.speedKmh - 45,
    `Expected steep +30 deg climb to trade airspeed for altitude (${climbSt.speedKmh} vs ${levelSt.speedKmh} km/h)`
  );

  // 2. Yawed sideslip disturbance weathercocks beta back toward zero with hands-off controls
  const slipSim = new FlightPhysics(f16Cfg, baseUpgrades);
  slipSim.rotation.multiply(
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -14 * THREE.MathUtils.DEG2RAD)
  );
  const initialSt = slipSim.update(0.02, {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.72,
    firingCannon: false, launchMissile: false, airbrake: false, sasEnabled: false,
  });
  let settledSt = initialSt;
  for (let i = 0; i < 90; i++) {
    settledSt = slipSim.update(0.02, {
      pitch: 0, roll: 0, yaw: 0, throttle: 0.72,
      firingCannon: false, launchMissile: false, airbrake: false, sasEnabled: false,
    });
  }
  assert.ok(Math.abs(initialSt.betaDeg ?? 0) > 8.0, `Expected initial sideslip > 8 deg, got ${initialSt.betaDeg}`);
  assert.ok(
    Math.abs(settledSt.betaDeg ?? 99) < Math.abs(initialSt.betaDeg ?? 0) * 0.45,
    `Weathercock directional stability must damp sideslip (${initialSt.betaDeg} -> ${settledSt.betaDeg} deg)`
  );

  // 3. Deep stall at low speed recovers cleanly when lowering nose & applying full power
  const stallSim = new FlightPhysics(getAircraftProfile('a10'), baseUpgrades);
  const pos3km = latLonToVector3(25.0, 121.2, 3000 + MIN_ALTITUDE);
  stallSim.position.copy(pos3km);
  const up3km = pos3km.clone().normalize();
  stallSim.rotation.copy(stallSim.buildHeadingQuaternion(up3km, 90, 22 * THREE.MathUtils.DEG2RAD));
  const horizFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(
    stallSim.buildHeadingQuaternion(up3km, 90, 0)
  );
  stallSim.velocity.copy(horizFwd).multiplyScalar(58); // Low speed + 22 deg AoA -> deep stall

  const stalledSt = stallSim.update(0.02, {
    pitch: 0, roll: 0, yaw: 0, throttle: 0.2,
    firingCannon: false, launchMissile: false, airbrake: false,
  });
  assert.equal(stalledSt.isStalled, true);
  assert.ok((stalledSt.stallBuffet ?? 0) > 0.3);

  // Push nose down & firewall throttle to recover airflow
  let recoveredSt = stalledSt;
  for (let i = 0; i < 160; i++) {
    recoveredSt = stallSim.update(0.02, {
      pitch: -0.7, roll: 0, yaw: 0, throttle: 1.0,
      firingCannon: false, launchMissile: false, airbrake: false,
    });
  }
  assert.equal(recoveredSt.isStalled, false, `Expected nose-down + throttle recovery from stall (aoa=${recoveredSt.aoaDeg}, ias=${recoveredSt.iasKnots})`);
});

test('X-15 XLR99 rocket propulsion sustains thrust in near-vacuum and Ballistic RCS seamlessly takes over above 25 km', () => {
  const x15Polar = getAircraftAeroPolar('x15');
  assert.ok(x15Polar.cd0CleanFloor < 0.02);
  assert.ok(x15Polar.waveDragPeakCd < 0.03);

  const jetVac = computePropulsionThrustFactor({
    densityRatio: 1e-4,
    mach: 3.5,
    hasAfterburner: true,
    isAfterburner: true,
    isCivilian: false,
    smoothedThrottle: 1.0,
    supercruiseMach: 0,
    isScramjetHypersonic: false,
    scramjetActive: false,
    scramjetMinMach: 0,
    maxMach: 2.5,
  });
  const rocketVac = computePropulsionThrustFactor({
    densityRatio: 1e-4,
    mach: 4.5,
    hasAfterburner: true,
    isAfterburner: true,
    isCivilian: false,
    smoothedThrottle: 1.0,
    supercruiseMach: 0,
    isScramjetHypersonic: false,
    scramjetActive: false,
    scramjetMinMach: 0,
    maxMach: 6.7,
    hasRocketEngine: true,
  });

  const jetNet = jetVac.throttleFactor * jetVac.densityAndMachMult * jetVac.supercruiseMult * jetVac.scramjetMult;
  const rocketNet = rocketVac.throttleFactor * rocketVac.densityAndMachMult * rocketVac.supercruiseMult * rocketVac.scramjetMult;

  assert.ok(jetNet < 0.12, `Air-breathing jet thrust must collapse in vacuum, got ${jetNet}`);
  assert.ok(rocketNet > 1.1, `XLR99 rocket with internal oxidizer must sustain >110% thrust in vacuum, got ${rocketNet}`);

  const lowRcs = computeRcsControlBlend(18000, 3000, true, false);
  const midRcs = computeRcsControlBlend(650, 27500, true, false);
  const spaceRcs = computeRcsControlBlend(5, 85000, true, false);

  assert.equal(lowRcs.rcsActive, false);
  assert.equal(lowRcs.rcsAuthority, 0);
  assert.equal(midRcs.rcsActive, true);
  assert.ok(midRcs.rcsAuthority > 0.25 && midRcs.rcsAuthority < 0.99);
  assert.equal(spaceRcs.rcsActive, true);
  assert.ok(spaceRcs.rcsAuthority > 0.85);
});

test('computeHypersonicStagnationHeat peaks in 25-50 km atmospheric reentry, cools cleanly to zero in >95 km vacuum, and high-AoA reentry increases X-15 braking drag', () => {
  const vacuumAtm = computeAtmosphere(100000);
  const mesoAtm = computeAtmosphere(48000);
  const reentryAtm = computeAtmosphere(28000);

  const spaceHeat = computeHypersonicStagnationHeat({
    mach: 5.8,
    glowStartMach: 3.2,
    densityRatio: vacuumAtm.densityRatio,
    isScramjetHypersonic: false,
    isOnGround: false,
    aoaDeg: 10,
  });
  const mesoHeat = computeHypersonicStagnationHeat({
    mach: 4.15,
    glowStartMach: 3.2,
    densityRatio: mesoAtm.densityRatio,
    isScramjetHypersonic: false,
    isOnGround: false,
    aoaDeg: 12,
  });
  const reentryHeat = computeHypersonicStagnationHeat({
    mach: 5.2,
    glowStartMach: 3.2,
    densityRatio: reentryAtm.densityRatio,
    isScramjetHypersonic: false,
    isOnGround: false,
    aoaDeg: 18,
  });

  assert.equal(spaceHeat, 0, 'Thermal glow must cool to zero in hard near-vacuum at 100 km');
  const scramjetSpaceHeat = computeHypersonicStagnationHeat({
    mach: 6.2,
    glowStartMach: 3.4,
    densityRatio: vacuumAtm.densityRatio,
    isScramjetHypersonic: true,
    isOnGround: false,
    aoaDeg: 6,
  });
  const scramjetStratoHeat = computeHypersonicStagnationHeat({
    mach: 5.5,
    glowStartMach: 3.4,
    densityRatio: reentryAtm.densityRatio,
    isScramjetHypersonic: true,
    isOnGround: false,
    aoaDeg: 4,
  });
  assert.equal(scramjetSpaceHeat, 0, 'Scramjet waverider heating must also cool to zero in >95 km vacuum');
  assert.ok(scramjetStratoHeat > 0.5, `Scramjet 28 km Mach 5.5 must glow strongly, got ${scramjetStratoHeat}`);
  assert.ok(mesoHeat > 0.2 && mesoHeat < 0.7, `48 km Mach 4.15 heating should be moderate, got ${mesoHeat}`);
  assert.ok(reentryHeat > 0.85, `Dense 28 km Mach 5.2 reentry must peak intensely, got ${reentryHeat}`);

  const x15Polar = getAircraftAeroPolar('x15');
  const cleanCruiseDrag = computeDragPolar({
    polar: x15Polar,
    cl: 0.15,
    mach: 4.5,
    betaRad: 0,
    qPa: 18000,
    gearDeployProgress: 0,
    flapsLevel: 0,
    spoilersDeployed: false,
    groundEffectRatio: 0,
    boundaryRatio: 0,
    stallDepth: 0,
    aeroUpgradeMult: 1.0,
    aoaDeg: 2.0,
  });
  const flareReentryDrag = computeDragPolar({
    polar: x15Polar,
    cl: 0.45,
    mach: 4.5,
    betaRad: 0,
    qPa: 18000,
    gearDeployProgress: 0,
    flapsLevel: 0,
    spoilersDeployed: true,
    groundEffectRatio: 0,
    boundaryRatio: 0,
    stallDepth: 0,
    aeroUpgradeMult: 1.0,
    aoaDeg: 20.0,
  });
  assert.ok(flareReentryDrag.totalCd > cleanCruiseDrag.totalCd * 3.0, 'Wedge speedbrake + high-AoA reentry attitude must strongly decelerate X-15');
});

test('component-based multi-angle aerodynamics compute per-part local airflow, fuselage crossflow, asymmetric roll/yaw damping, F-14 sweep, and exact symmetric cruise balance', () => {
  const scratch = createComponentAeroScratch();

  for (const id of ['f16', 'f22', 'su57', 'a10', 'darkstar', 'f14', 'a350', 'x15']) {
    const layout = getAircraftAeroComponents(id);
    assert.equal(layout.components.length, 10, `${id} should decompose into 10 aerodynamic components`);
    const polar = getAircraftAeroPolar(id);

    // 1. Symmetric straight-and-level cruise: zero roll/yaw imbalance and zero stowed gear drag
    const symRes = evaluateComponentAerodynamics({
      aircraftId: id,
      polar,
      densityKgM3: 0.9,
      airFwdMs: 220,
      airUpMs: -12,
      airRightMs: 0,
      airSpeedMs: Math.hypot(220, 12),
      omegaPitchRadS: 0,
      omegaRollRadS: 0,
      omegaYawRadS: 0,
      pitchCmd: 0,
      rollCmd: 0,
      yawCmd: 0,
      flapsLevel: 0,
      spoilersDeployed: false,
      gearDeployProgress: 0,
      mach: 0.7,
      criticalAoaDeg: 18,
      aeroUpgradeMult: 1.0,
      groundEffectRatio: 0,
    }, scratch);

    assert.equal(symRes, scratch, 'Zero-GC scratch return reference must match input scratch');
    assert.equal(symRes.wingLeftLocalAoaDeg, symRes.wingRightLocalAoaDeg, `${id} symmetric flight must have identical L/R AoA`);
    assert.equal(symRes.wingDifferentialLiftNorm, 0, `${id} symmetric flight must have 0 L/R lift imbalance`);
    assert.equal(symRes.rollDampingAccelRadS2, 0, `${id} symmetric flight must have 0 roll damping torque`);
    assert.equal(symRes.yawDampingAccelRadS2, 0, `${id} symmetric flight must have 0 yaw damping torque`);
    assert.equal(symRes.cdControlDeflection, 0, `${id} neutral controls must produce 0 deflection drag`);
    assert.equal(symRes.cdSpeedbrakeDynamic, 0, `${id} retracted speedbrake must produce 0 speedbrake drag`);
    assert.equal(symRes.cdGearDynamic, 0, `${id} stowed gear must produce strictly 0 gear drag`);
  }

  // 2. Fuselage sin^2(alpha) + sin^2(beta) crossflow drag grows sharply in high-AoA / sideslip
  const f16Polar = getAircraftAeroPolar('f16');
  const lowAngle = evaluateComponentAerodynamics({
    aircraftId: 'f16',
    polar: f16Polar,
    densityKgM3: 1.225,
    airFwdMs: 180,
    airUpMs: -6,
    airRightMs: 0,
    airSpeedMs: Math.hypot(180, 6),
    omegaPitchRadS: 0,
    omegaRollRadS: 0,
    omegaYawRadS: 0,
    pitchCmd: 0,
    rollCmd: 0,
    yawCmd: 0,
    flapsLevel: 0,
    spoilersDeployed: false,
    gearDeployProgress: 0,
    mach: 0.55,
    criticalAoaDeg: 19.5,
    aeroUpgradeMult: 1.0,
    groundEffectRatio: 0,
  }, createComponentAeroScratch());
  const highCrossflow = evaluateComponentAerodynamics({
    aircraftId: 'f16',
    polar: f16Polar,
    densityKgM3: 1.225,
    airFwdMs: 130,
    airUpMs: -75,
    airRightMs: 36,
    airSpeedMs: Math.hypot(130, 75, 36),
    omegaPitchRadS: 0,
    omegaRollRadS: 0,
    omegaYawRadS: 0,
    pitchCmd: 0,
    rollCmd: 0,
    yawCmd: 0,
    flapsLevel: 0,
    spoilersDeployed: false,
    gearDeployProgress: 0,
    mach: 0.45,
    criticalAoaDeg: 19.5,
    aeroUpgradeMult: 1.0,
    groundEffectRatio: 0,
  }, createComponentAeroScratch());
  assert.ok(
    highCrossflow.cdFuselageCrossflow > lowAngle.cdFuselageCrossflow * 20,
    `High-AoA/sideslip crossflow drag (${highCrossflow.cdFuselageCrossflow.toFixed(4)}) must far exceed low-angle (${lowAngle.cdFuselageCrossflow.toFixed(4)})`
  );
  assert.ok(highCrossflow.sideForceAccelMs2 < -1.0, 'Rightward crosswind must create leftward restoring sideforce');

  // 3. Roll angular rate induces opposing wing local AoA & damping torque; yaw angular rate induces asymmetric airspeed roll coupling
  const rollingLeft = evaluateComponentAerodynamics({
    aircraftId: 'a350',
    polar: getAircraftAeroPolar('a350'),
    densityKgM3: 1.0,
    airFwdMs: 180,
    airUpMs: -10,
    airRightMs: 0,
    airSpeedMs: Math.hypot(180, 10),
    omegaPitchRadS: 0,
    omegaRollRadS: 0.85, // Rolling left (+Z) -> right wing goes UP, left wing goes DOWN
    omegaYawRadS: 0,
    pitchCmd: 0,
    rollCmd: 0,
    yawCmd: 0,
    flapsLevel: 0,
    spoilersDeployed: false,
    gearDeployProgress: 0,
    mach: 0.55,
    criticalAoaDeg: 16,
    aeroUpgradeMult: 1.0,
    groundEffectRatio: 0,
  }, createComponentAeroScratch());
  assert.ok(
    rollingLeft.wingLeftLocalAoaDeg > rollingLeft.wingRightLocalAoaDeg + 3.0,
    `Rolling left must raise descending left-wing AoA (${rollingLeft.wingLeftLocalAoaDeg.toFixed(2)} vs ${rollingLeft.wingRightLocalAoaDeg.toFixed(2)})`
  );
  assert.ok(
    rollingLeft.rollDampingAccelRadS2 < -0.1,
    `Wing local AoA difference must damp positive roll rate (< 0), got ${rollingLeft.rollDampingAccelRadS2}`
  );
  assert.ok(rollingLeft.cdWingDifferential > 0, 'Asymmetric wing loading must add differential induced drag');

  // 4. Pitch & yaw rate damping at horizontal/vertical stabilizers + control deflection drag + speedbrake Mach boost
  const maneuvering = evaluateComponentAerodynamics({
    aircraftId: 'f16',
    polar: f16Polar,
    densityKgM3: 0.9,
    airFwdMs: 280,
    airUpMs: -18,
    airRightMs: 0,
    airSpeedMs: Math.hypot(280, 18),
    omegaPitchRadS: 0.65,
    omegaRollRadS: 0,
    omegaYawRadS: 0.45,
    pitchCmd: 0.85,
    rollCmd: -0.7,
    yawCmd: 0.6,
    flapsLevel: 0,
    spoilersDeployed: true,
    gearDeployProgress: 0.5,
    mach: 1.15,
    criticalAoaDeg: 19.5,
    aeroUpgradeMult: 1.0,
    groundEffectRatio: 0,
  }, createComponentAeroScratch());
  assert.ok(maneuvering.pitchDampingAccelRadS2 < -0.05, 'Positive pitch-up rate must produce nose-down stabilizer damping');
  assert.ok(maneuvering.yawDampingAccelRadS2 < -0.05, 'Positive nose-left yaw rate must produce restoring fin damping');
  assert.ok(maneuvering.cdControlDeflection > 0.015, 'Deflected surfaces must add profile drag');
  assert.ok(maneuvering.cdSpeedbrakeDynamic > 0.04, 'Extended speedbrake at transonic Mach must produce strong drag');
  assert.ok(maneuvering.cdGearDynamic > 0.02, 'Mid-transit gear + doors must produce gear drag');

  // 5. F-14D dynamic sweep coupling shortens wing arm and trims Aspect Ratio cleanly at supersonic Mach
  const f14Polar = getAircraftAeroPolar('f14');
  assert.equal(computeF14SweepFraction(0.4, 0, false), 0);
  assert.ok(computeF14SweepFraction(1.4, 0, false) > 0.95);
  assert.ok(computeF14SweepFraction(1.4, 2, false) < 0.1, 'Flaps override locks F-14 wing unswept');

  const f14Sub = evaluateComponentAerodynamics({
    aircraftId: 'f14',
    polar: f14Polar,
    densityKgM3: 1.1,
    airFwdMs: 140,
    airUpMs: -12,
    airRightMs: 0,
    airSpeedMs: Math.hypot(140, 12),
    omegaPitchRadS: 0,
    omegaRollRadS: 0,
    omegaYawRadS: 0,
    pitchCmd: 0,
    rollCmd: 0,
    yawCmd: 0,
    flapsLevel: 0,
    spoilersDeployed: false,
    gearDeployProgress: 0,
    mach: 0.42,
    criticalAoaDeg: 21,
    aeroUpgradeMult: 1.0,
    groundEffectRatio: 0,
  }, createComponentAeroScratch());
  const f14Sup = evaluateComponentAerodynamics({
    aircraftId: 'f14',
    polar: f14Polar,
    densityKgM3: 0.4,
    airFwdMs: 420,
    airUpMs: -8,
    airRightMs: 0,
    airSpeedMs: Math.hypot(420, 8),
    omegaPitchRadS: 0,
    omegaRollRadS: 0,
    omegaYawRadS: 0,
    pitchCmd: 0,
    rollCmd: 0,
    yawCmd: 0,
    flapsLevel: 0,
    spoilersDeployed: false,
    gearDeployProgress: 0,
    mach: 1.45,
    criticalAoaDeg: 21,
    aeroUpgradeMult: 1.0,
    groundEffectRatio: 0,
  }, createComponentAeroScratch());
  assert.ok(f14Sup.effectiveSweepDeg > 66, `F-14 M=1.45 sweep expected ~68 deg, got ${f14Sup.effectiveSweepDeg}`);
  assert.ok(f14Sub.effectiveSweepDeg < 21, `F-14 M=0.42 sweep expected ~20 deg, got ${f14Sub.effectiveSweepDeg}`);
  assert.ok(f14Sup.effectiveWingSpanArmM < f14Sub.effectiveWingSpanArmM * 0.72);
  assert.ok(f14Sup.effectiveAspectRatio < f14Sub.effectiveAspectRatio - 3.0);
});

test('aerodynamic stagnation & skin temperature model produces realistic Celsius temperatures across subsonic cruise, Mach 2 fighter, X-15 hypersonic, and vacuum cooling', () => {
  const stratoAtm = computeAtmosphere(16000);
  const reentryAtm = computeAtmosphere(28000);
  const vacuumAtm = computeAtmosphere(100000);

  // 1. A350 high-altitude subsonic cruise (M 0.85 @ 11 km): cool TAT ~ -28°C to +10°C
  const cruiseAtm = computeAtmosphere(11000);
  const a350Cruise = computeAeroThermalTarget({
    aircraftId: 'a350',
    mach: 0.85,
    tasMs: 250,
    oatKelvin: cruiseAtm.temperatureK,
    densityRatio: cruiseAtm.densityRatio,
  });
  assert.ok(
    a350Cruise.stagnationTempCelsius > -35 && a350Cruise.stagnationTempCelsius < 10,
    `Expected A350 M0.85 cruise TAT between -35 and 10°C, got ${a350Cruise.stagnationTempCelsius}`
  );

  // 2. Fighter Mach 2.0 at high altitude: TAT ~ 100-140°C
  const fighterM2 = computeAeroThermalTarget({
    aircraftId: 'f16',
    mach: 2.0,
    tasMs: 590,
    oatKelvin: stratoAtm.temperatureK,
    densityRatio: stratoAtm.densityRatio,
  });
  assert.ok(
    fighterM2.stagnationTempCelsius >= 95 && fighterM2.stagnationTempCelsius <= 145,
    `Expected fighter M2.0 TAT ~100-135°C, got ${fighterM2.stagnationTempCelsius}`
  );

  // 3. X-15 Mach 5.8 in 28 km air reaches 1,000-1,350°C nose stagnation and triggers thermalWarn >= 0.85
  const x15Hot = computeAeroThermalTarget({
    aircraftId: 'x15',
    mach: 5.8,
    tasMs: 1750,
    oatKelvin: reentryAtm.temperatureK,
    densityRatio: reentryAtm.densityRatio,
    aoaDeg: 14,
  });
  assert.ok(
    x15Hot.stagnationTempCelsius >= 950 && x15Hot.stagnationTempCelsius <= 1400,
    `Expected X-15 M5.8 reentry peak ~1,000-1,300°C, got ${x15Hot.stagnationTempCelsius}`
  );

  let skin = 40;
  let stepped = stepAeroThermalState(skin, {
    aircraftId: 'x15',
    mach: 5.8,
    tasMs: 1750,
    oatKelvin: reentryAtm.temperatureK,
    densityRatio: reentryAtm.densityRatio,
    aoaDeg: 14,
  }, 0.2);
  for (let i = 0; i < 60; i++) {
    stepped = stepAeroThermalState(stepped.skinTempCelsius, {
      aircraftId: 'x15',
      mach: 5.8,
      tasMs: 1750,
      oatKelvin: reentryAtm.temperatureK,
      densityRatio: reentryAtm.densityRatio,
      aoaDeg: 14,
    }, 0.2);
  }
  assert.ok(stepped.skinTempCelsius > 980, `Expected X-15 skin equilibrium > 980°C, got ${stepped.skinTempCelsius}`);
  assert.equal(stepped.thermalWarn, true, 'Expected thermalWarn at >= 85% Inconel limit');

  // 4. In 100 km near-vacuum or slow subsonic glide, target temperature drops back near ambient OAT
  const x15Vacuum = computeAeroThermalTarget({
    aircraftId: 'x15',
    mach: 5.8,
    tasMs: 1750,
    oatKelvin: vacuumAtm.temperatureK,
    densityRatio: vacuumAtm.densityRatio,
  });
  assert.ok(
    Math.abs(x15Vacuum.stagnationTempCelsius - x15Vacuum.oatCelsius) < 15,
    `Expected near-vacuum target near OAT (${x15Vacuum.oatCelsius}°C), got ${x15Vacuum.stagnationTempCelsius}°C`
  );
});

test('computeBrakeThermalStep heats brake discs rapidly under high-speed ground braking and cools via airflow', () => {
  let brakeHeat = 0;
  for (let i = 0; i < 40; i++) {
    brakeHeat = computeBrakeThermalStep(brakeHeat, true, true, false, 72, 0.1);
  }
  assert.ok(brakeHeat > 0.65, `Heavy high-speed braking should glow brakes hot (>0.65), got ${brakeHeat}`);

  let cooled = brakeHeat;
  for (let i = 0; i < 80; i++) {
    cooled = computeBrakeThermalStep(cooled, false, false, false, 140, 0.2);
  }
  assert.ok(cooled < brakeHeat * 0.35, `Airborne airflow should cool brake discs rapidly (${brakeHeat} -> ${cooled})`);
});

test('computeAtmosphere ISA 1976 is continuous across every layer boundary with monotonic pressure and density lapse', () => {
  // Geopotential boundary altitudes converted back to geometric h = (R_E * H) / (R_E - H)
  const geopotBoundaries = [11000, 20000, 32000, 47000, 51000, 71000, 84852];
  for (const hGeopot of geopotBoundaries) {
    const hGeom = (EARTH_RADIUS * hGeopot) / (EARTH_RADIUS - hGeopot);
    const below = computeAtmosphere(hGeom - 1.0);
    const above = computeAtmosphere(hGeom + 1.0);
    assert.ok(
      Math.abs(above.temperatureK - below.temperatureK) < 0.05,
      `Temperature jump at H=${hGeopot}m: ${below.temperatureK} -> ${above.temperatureK}`
    );
    const relP = Math.abs(above.pressurePa - below.pressurePa) / Math.max(1e-9, below.pressurePa);
    assert.ok(relP < 0.002, `Pressure discontinuity at H=${hGeopot}m: rel=${relP}`);
  }

  let prev = computeAtmosphere(0);
  for (let alt = 2000; alt <= 100000; alt += 2000) {
    const cur = computeAtmosphere(alt);
    assert.ok(cur.pressurePa < prev.pressurePa, `Pressure must decrease at ${alt}m`);
    assert.ok(cur.densityKgM3 <= prev.densityKgM3, `Density must not rise at ${alt}m`);
    prev = cur;
  }
});

test('computeGroundEffect scales physically with wingspan and aspect ratio (A350 > F-16 > X-15)', () => {
  const f16Polar = getAircraftAeroPolar('f16');
  const a350Polar = getAircraftAeroPolar('a350');
  const x15Polar = getAircraftAeroPolar('x15');
  const f14Polar = getAircraftAeroPolar('f14');

  const f16Span = computeEffectiveWingspanMeters(f16Polar, 0.25);
  const a350Span = computeEffectiveWingspanMeters(a350Polar, 0.25);
  const x15Span = computeEffectiveWingspanMeters(x15Polar, 0.25);
  const f14UnsweptSpan = computeEffectiveWingspanMeters(f14Polar, 0.35);
  const f14SweptSpan = computeEffectiveWingspanMeters(f14Polar, 1.5);

  assert.ok(a350Span > f16Span * 5, `A350 span (${a350Span.toFixed(1)}m) must vastly exceed F-16 (${f16Span.toFixed(1)}m)`);
  assert.ok(f14UnsweptSpan > f14SweptSpan + 5, 'F-14D unswept span must exceed swept supersonic span');

  const f16Low = computeGroundEffect(2.5, f16Span, f16Polar.aspectRatio);
  const a350Low = computeGroundEffect(2.5, a350Span, a350Polar.aspectRatio);
  const x15Low = computeGroundEffect(2.5, x15Span, x15Polar.aspectRatio);

  assert.ok(a350Low.geRatio > f16Low.geRatio && f16Low.geRatio > x15Low.geRatio);
  assert.ok(a350Low.inducedDragMult < f16Low.inducedDragMult);
  assert.ok(f16Low.liftBoost > 1.1 && f16Low.inducedDragMult < 0.8);

  // At 30m AGL, F-16 is completely out of ground effect while widebody A350 still rides the cushion
  const f16High = computeGroundEffect(30, f16Span, f16Polar.aspectRatio);
  const a350High = computeGroundEffect(30, a350Span, a350Polar.aspectRatio);
  assert.equal(f16High.geRatio, 0);
  assert.equal(f16High.liftBoost, 1.0);
  assert.equal(f16High.inducedDragMult, 1.0);
  assert.ok(a350High.geRatio > 0.3 && a350High.inducedDragMult < 0.88);
});

test('computeAeroBuffet and computeMachTrimTuckRadS remain zero in calm cruise and activate across transonic/high-G regimes', () => {
  const calmCruise = computeAeroBuffet({
    stallBuffetIntensity: 0,
    iasStallDepth: 0,
    mach: 0.72,
    qPa: 18000,
    aoaDeg: 2.5,
    criticalAoaDeg: 19.5,
    absGForce: 1.0,
    maxStructuralG: 9.0,
    isOnGround: false,
    isVacuumExempt: false,
    tvcActive: false,
  });
  assert.equal(calmCruise.totalBuffet, 0);

  const transonic = computeAeroBuffet({
    stallBuffetIntensity: 0,
    iasStallDepth: 0,
    mach: 1.0,
    qPa: 32000,
    aoaDeg: 1.5,
    criticalAoaDeg: 19.5,
    absGForce: 1.0,
    maxStructuralG: 9.0,
    isOnGround: false,
    isVacuumExempt: false,
    tvcActive: false,
  });
  const transonicWaverider = computeAeroBuffet({
    stallBuffetIntensity: 0,
    iasStallDepth: 0,
    mach: 1.0,
    qPa: 32000,
    aoaDeg: 1.5,
    criticalAoaDeg: 21.0,
    absGForce: 1.0,
    maxStructuralG: 6.0,
    isOnGround: false,
    isVacuumExempt: false,
    tvcActive: false,
    isWaverider: true,
  });
  assert.ok(transonic.transonicBuffet > 0.15 && transonic.totalBuffet > 0.15);
  assert.ok(transonicWaverider.transonicBuffet < transonic.transonicBuffet);

  const highG = computeAeroBuffet({
    stallBuffetIntensity: 0,
    iasStallDepth: 0,
    mach: 0.78,
    qPa: 25000,
    aoaDeg: 12,
    criticalAoaDeg: 19.5,
    absGForce: 8.4,
    maxStructuralG: 9.0,
    isOnGround: false,
    isVacuumExempt: false,
    tvcActive: false,
  });
  assert.ok(highG.maneuverBuffet > 0.1);

  const tuckOff = computeMachTrimTuckRadS(0.99, 25000, false, false, false);
  const tuckSas = computeMachTrimTuckRadS(0.99, 25000, false, true, false);
  assert.ok(tuckOff < 0 && Math.abs(tuckSas) < Math.abs(tuckOff) * 0.4);
  assert.equal(computeMachTrimTuckRadS(0.7, 25000, false, false, false), 0);
});

test('per-aircraft structural G limits, brake fade, weight-on-wheels grip, and damped touchdown behave physically', () => {
  assert.equal(getAircraftStructuralGLimits('a350', true).maxG, 2.5);
  assert.ok(getAircraftStructuralGLimits('f14', true).maxG < getAircraftStructuralGLimits('f16', true).maxG);
  assert.ok(getAircraftStructuralGLimits('a10', true).maxG > getAircraftStructuralGLimits('darkstar', true).maxG);

  const f16Brake = getAircraftBrakeSpec('f16');
  const a350Brake = getAircraftBrakeSpec('a350');
  const x15Brake = getAircraftBrakeSpec('x15');
  assert.ok(f16Brake.maxDecelMs2 > a350Brake.maxDecelMs2 && a350Brake.maxDecelMs2 > x15Brake.maxDecelMs2);

  // Cool weighted tire stops decisively faster than unloaded hot brakes, yet hot brakes still decelerate strongly
  const coolWeighted = applyGroundFrictionAndBrakes({
    vLong: 65, vLat: 0, dt: 0.05, isOnPavedRunway: true, wheelBrakes: true, gearReady: true,
    frictionMult: 1.0, throttleCmd: 0, liftRelief: 0.0, brakeTempRatio: 0.2, brakeDecelMaxMs2: f16Brake.maxDecelMs2,
  });
  const hotUnloaded = applyGroundFrictionAndBrakes({
    vLong: 65, vLat: 0, dt: 0.05, isOnPavedRunway: true, wheelBrakes: true, gearReady: true,
    frictionMult: 1.0, throttleCmd: 0, liftRelief: 0.7, brakeTempRatio: 0.98, brakeDecelMaxMs2: f16Brake.maxDecelMs2,
  });
  assert.ok(coolWeighted.vLong < hotUnloaded.vLong && hotUnloaded.vLong < 65);

  // Normal landing sink rate (-4.2 m/s ~ 825 fpm) plants cleanly without bouncing
  const normalLanding = resolveGroundContactImpact({
    gearDown: true, gearDeployProgress: 1.0, normalVelocityMs: -4.2, forwardSpeedMs: 70,
    upDotNormal: 0.99, fwdDotNormal: 0.05, wasOnGround: false, durabilityMult: 1.0,
  });
  assert.equal(normalLanding.outcome, 'roll');
  assert.equal(normalLanding.isGrounded, true);
});



