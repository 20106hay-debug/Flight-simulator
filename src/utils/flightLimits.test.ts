import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_UNLIMITED_LIMITS,
  UNLIMITED_LIMITS_STORAGE_KEY,
  parseUnlimitedLimits,
  finiteOr,
} from './flightLimits.ts';
import {
  computePropulsionThrustFactor,
  stepRigidBodyAngularRates,
  getAircraftAeroPolar,
} from '../physics/aerodynamics.ts';
import {
  createDefaultFaultToggles,
  createInitialStructuralThermalState,
  stepStructuralThermalState,
  computeFaultSnapshot,
} from '../physics/faultSystem.ts';
import { computeFlightAlertState } from '../audio/soundEffects.ts';
import { computeAutonomousGuidance, buildDeterministicRoutePlan } from '../physics/aiAutopilot.ts';
import { FlightPhysics } from '../physics/flightModel.ts';
import { AIRCRAFT_REGISTRY } from '../data/aircraftConfigs.ts';
import { GLOBAL_AIRPORTS } from '../data/globalAirports.ts';

describe('Unlimited Flight Limits (解除 G 力與飛控限制)', () => {
  it('defaults to true when unset or invalid and parses explicit off/on values', () => {
    assert.equal(DEFAULT_UNLIMITED_LIMITS, true);
    assert.equal(UNLIMITED_LIMITS_STORAGE_KEY, 'sim_unlimited_limits_v1');
    assert.equal(parseUnlimitedLimits(null), true);
    assert.equal(parseUnlimitedLimits(undefined), true);
    assert.equal(parseUnlimitedLimits(''), true);
    assert.equal(parseUnlimitedLimits('corrupt'), true);
    assert.equal(parseUnlimitedLimits('0'), false);
    assert.equal(parseUnlimitedLimits('false'), false);
    assert.equal(parseUnlimitedLimits('OFF'), false);
    assert.equal(parseUnlimitedLimits('1'), true);
    assert.equal(parseUnlimitedLimits('true'), true);
    assert.equal(parseUnlimitedLimits('on'), true);
  });

  it('guards non-finite numbers via finiteOr helper', () => {
    assert.equal(finiteOr(42, 1), 42);
    assert.equal(finiteOr(Number.NaN, 1), 1);
    assert.equal(finiteOr(Number.POSITIVE_INFINITY, 1), 1);
    assert.equal(finiteOr(Number.NEGATIVE_INFINITY, 0), 0);
  });

  it('bypasses rocket, supercruise, and scramjet Mach governors when unlimitedLimits is true', () => {
    const rocketLimited = computePropulsionThrustFactor({
      densityRatio: 0.1,
      mach: 7.5,
      hasAfterburner: true,
      isAfterburner: true,
      isCivilian: false,
      smoothedThrottle: 1,
      supercruiseMach: 0,
      isScramjetHypersonic: false,
      scramjetActive: false,
      scramjetMinMach: 3,
      maxMach: 6.7,
      hasRocketEngine: true,
      unlimitedLimits: false,
    });
    const rocketUnlimited = computePropulsionThrustFactor({
      densityRatio: 0.1,
      mach: 7.5,
      hasAfterburner: true,
      isAfterburner: true,
      isCivilian: false,
      smoothedThrottle: 1,
      supercruiseMach: 0,
      isScramjetHypersonic: false,
      scramjetActive: false,
      scramjetMinMach: 3,
      maxMach: 6.7,
      hasRocketEngine: true,
      unlimitedLimits: true,
    });
    assert.ok(rocketUnlimited.densityAndMachMult > rocketLimited.densityAndMachMult * 5);
    assert.ok(Number.isFinite(rocketUnlimited.densityAndMachMult));

    const scLimited = computePropulsionThrustFactor({
      densityRatio: 0.35,
      mach: 2.3,
      hasAfterburner: true,
      isAfterburner: false,
      isCivilian: false,
      smoothedThrottle: 0.8,
      supercruiseMach: 1.8,
      isScramjetHypersonic: false,
      scramjetActive: false,
      scramjetMinMach: 3,
      maxMach: 2.25,
      unlimitedLimits: false,
    });
    const scUnlimited = computePropulsionThrustFactor({
      densityRatio: 0.35,
      mach: 2.3,
      hasAfterburner: true,
      isAfterburner: false,
      isCivilian: false,
      smoothedThrottle: 0.8,
      supercruiseMach: 1.8,
      isScramjetHypersonic: false,
      scramjetActive: false,
      scramjetMinMach: 3,
      maxMach: 2.25,
      unlimitedLimits: true,
    });
    assert.ok(scUnlimited.supercruiseMult > scLimited.supercruiseMult);

    const scramLimited = computePropulsionThrustFactor({
      densityRatio: 0.08,
      mach: 10.5,
      hasAfterburner: true,
      isAfterburner: true,
      isCivilian: false,
      smoothedThrottle: 1,
      supercruiseMach: 0,
      isScramjetHypersonic: true,
      scramjetActive: true,
      scramjetMinMach: 2.95,
      maxMach: 10,
      unlimitedLimits: false,
    });
    const scramUnlimited = computePropulsionThrustFactor({
      densityRatio: 0.08,
      mach: 10.5,
      hasAfterburner: true,
      isAfterburner: true,
      isCivilian: false,
      smoothedThrottle: 1,
      supercruiseMach: 0,
      isScramjetHypersonic: true,
      scramjetActive: true,
      scramjetMinMach: 2.95,
      maxMach: 10,
      unlimitedLimits: true,
    });
    assert.ok(scramUnlimited.scramjetMult > scramLimited.scramjetMult * 5);
  });

  it('relaxes rigid-body angular rate ceilings while staying finite under extreme commands', () => {
    const polar = getAircraftAeroPolar('f16');
    const limited = stepRigidBodyAngularRates({
      dt: 0.1,
      polar,
      omegaPitch: 0,
      omegaRoll: 0,
      omegaYaw: 0,
      desiredPitchRate: 14,
      desiredRollRate: 15,
      desiredYawRate: 12,
      pitchTau: 0.02,
      rollTau: 0.02,
      yawTau: 0.02,
      aoaDeg: 0,
      criticalAoaDeg: 28,
      betaRad: 0,
      stallDepth: 0,
      qStabScale: 0,
      isOnGround: false,
      sasEnabled: false,
      hasTvc2D: false,
      simTimeSec: 0,
      rollCmd: 0,
      yawCmd: 0,
      unlimitedLimits: false,
    });
    const unlimited = stepRigidBodyAngularRates({
      dt: 0.1,
      polar,
      omegaPitch: 0,
      omegaRoll: 0,
      omegaYaw: 0,
      desiredPitchRate: 14,
      desiredRollRate: 15,
      desiredYawRate: 12,
      pitchTau: 0.02,
      rollTau: 0.02,
      yawTau: 0.02,
      aoaDeg: 0,
      criticalAoaDeg: 28,
      betaRad: 0,
      stallDepth: 0,
      qStabScale: 0,
      isOnGround: false,
      sasEnabled: false,
      hasTvc2D: false,
      simTimeSec: 0,
      rollCmd: 0,
      yawCmd: 0,
      unlimitedLimits: true,
    });
    assert.ok(limited.pitchRate <= 6.5);
    assert.ok(limited.rollRate <= 8.5);
    assert.ok(limited.yawRate <= 5.0);
    assert.ok(unlimited.pitchRate > 6.5 && unlimited.pitchRate <= 18);
    assert.ok(unlimited.rollRate > 8.5 && unlimited.rollRate <= 18);
    assert.ok(unlimited.yawRate > 5.0 && unlimited.yawRate <= 18);
  });

  it('suppresses overspeed and high-G alerts when unlimitedLimits is true', () => {
    const base = {
      isOnGround: false,
      isStalled: false,
      aoaDeg: 10,
      mach: 3.5,
      maxMach: 2.0,
      speedKmh: 3800,
      maxSpeedKmh: 2200,
      gForce: 14,
      maxSafeG: 9.0,
    };
    const limitedAlerts = computeFlightAlertState({ ...base, unlimitedLimits: false });
    assert.equal(limitedAlerts.overspeedActive, true);
    assert.equal(limitedAlerts.highGActive, true);

    const unlimitedAlerts = computeFlightAlertState({ ...base, unlimitedLimits: true });
    assert.equal(unlimitedAlerts.overspeedActive, false);
    assert.equal(unlimitedAlerts.highGActive, false);
  });

  it('clears over-G fatigue and overload penalties when unlimitedLimits is true while preserving manual fault toggles', () => {
    let state = createInitialStructuralThermalState();
    state = stepStructuralThermalState(state, {
      dt: 0.25,
      isOnGround: false,
      gForce: 15,
      maxSafeG: 9.0,
      mach: 4.0,
      dynamicPressureKpa: 120,
      thermalLoadRatio: 0.98,
      unlimitedLimits: true,
    });
    assert.equal(state.fatigueRatio, 0);
    assert.equal(state.thermalAccumRatio, 0);

    const fatigued = { fatigueRatio: 0.8, thermalAccumRatio: 0.9, overGTimerSec: 4, highHeatTimerSec: 5 };
    const snapUnlimited = computeFaultSnapshot(createDefaultFaultToggles(), fatigued, 0.95, true);
    assert.equal(snapUnlimited.thrustMult, 1.0);
    assert.equal(snapUnlimited.controlMult, 1.0);
    assert.equal(snapUnlimited.hasActiveIssue, false);

    const manualToggles = { ...createDefaultFaultToggles(), engineLimited: true };
    const snapManual = computeFaultSnapshot(manualToggles, fatigued, 0.95, true);
    assert.ok(snapManual.thrustMult < 1.0);
    assert.equal(snapManual.hasActiveIssue, true);
  });

  it('relaxes AI autopilot bank and climb/descent envelopes when unlimitedLimits is true', () => {
    const origin = GLOBAL_AIRPORTS[0];
    const dest = GLOBAL_AIRPORTS[1];
    const plan = buildDeterministicRoutePlan(origin, dest, undefined, 'a350');
    // Advance to en-route waypoint so cruise envelope is evaluated
    plan.activeWaypointIndex = Math.min(2, plan.waypoints.length - 1);
    const flightInput = {
      latitude: origin.lat,
      longitude: origin.lon,
      altitudeMeters: 18000,
      speedKnots: 480,
      headingDeg: 90,
      isOnGround: false,
      gearDown: false,
      flapsLevel: 0,
    };
    const limitedCmd = computeAutonomousGuidance(flightInput, plan, {
      aircraftId: 'a350',
      unlimitedLimits: false,
    });
    const unlimitedCmd = computeAutonomousGuidance(flightInput, plan, {
      aircraftId: 'a350',
      unlimitedLimits: true,
    });
    assert.ok(unlimitedCmd.maxBankDeg > limitedCmd.maxBankDeg);
    assert.ok(unlimitedCmd.maxClimbPitchDeg > limitedCmd.maxClimbPitchDeg);
    assert.ok(unlimitedCmd.maxDescentPitchDeg < limitedCmd.maxDescentPitchDeg);
  });

  it('keeps FlightPhysics finite under extreme inputs when unlimitedLimits is enabled', () => {
    const jet = AIRCRAFT_REGISTRY[0];
    const physics = new FlightPhysics(jet, { engine: 1, aerodynamics: 1, durability: 1, weapons: 1 });
    assert.equal(physics.isUnlimitedLimits(), false);
    physics.setUnlimitedLimits(true);
    assert.equal(physics.isUnlimitedLimits(), true);

    let last = physics.update(0.016, {
      pitch: 1,
      roll: 1,
      yaw: 1,
      throttle: 1,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
    });
    for (let i = 0; i < 60; i++) {
      last = physics.update(0.016, {
        pitch: 1,
        roll: 1,
        yaw: 0.5,
        throttle: 1,
        firingCannon: false,
        launchMissile: false,
        airbrake: false,
      });
    }
    assert.ok(Number.isFinite(last.gForce));
    assert.ok(Number.isFinite(last.speedKnots));
    assert.ok(Number.isFinite(last.mach));
    assert.ok(Number.isFinite(last.aoaDeg));

    physics.setUnlimitedLimits(false);
    assert.equal(physics.isUnlimitedLimits(), false);
  });

  it('enforces static HUD blackout/redout gating, App default-on sync, and More-menu toggle invariants', () => {
    const hudSrc = fs.readFileSync(path.resolve('src/components/AviationHUD.tsx'), 'utf8');
    assert.match(hudSrc, /!unlimitedLimits && flight\.gForce > 5\.5/);
    assert.match(hudSrc, /!unlimitedLimits && flight\.gForce < -1\.5/);
    assert.match(hudSrc, /!unlimitedLimits && flight\.gForce > 7\.0/);

    const settingsSrc = fs.readFileSync(path.resolve('src/components/SettingsPanel.tsx'), 'utf8');
    assert.match(settingsSrc, /data-testid="unlimited-limits-toggle"/);

    const controlsSrc = fs.readFileSync(path.resolve('src/components/TouchFlightControls.tsx'), 'utf8');
    assert.equal(/unlimited-limits-toggle-mobile|unlimited-limits-toggle-desktop/.test(controlsSrc), false);

    const appSrc = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
    assert.match(appSrc, /<SettingsPanel/);
    assert.match(appSrc, /useState<boolean>\(\(\) => loadUnlimitedLimits\(\)\)/);
    assert.match(appSrc, /physics\.setUnlimitedLimits\(unlimitedLimitsRef\.current\)/);
  });
});
