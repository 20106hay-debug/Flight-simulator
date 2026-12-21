import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeFaultSnapshot,
  createDefaultFaultToggles,
  createInitialStructuralThermalState,
  stepStructuralThermalState,
} from './faultSystem.ts';
import { FlightPhysics } from './flightModel.ts';
import { AIRCRAFT_REGISTRY } from '../data/aircraftConfigs.ts';

const defaultF16 = AIRCRAFT_REGISTRY[0];
const baseUpgrades = { engine: 1, aerodynamics: 1, durability: 1, weapons: 1 };

describe('Phase 8 / 9: Structural Overload, Aero-Thermal Accumulation & Fault Model', () => {
  it('keeps casual flying nominal with zero fatigue, zero debuffs, and no active banner', () => {
    let state = createInitialStructuralThermalState();
    for (let i = 0; i < 120; i++) {
      state = stepStructuralThermalState(state, {
        dt: 0.1,
        isOnGround: false,
        gForce: 1.2,
        maxSafeG: 9.0,
        mach: 0.72,
        dynamicPressureKpa: 18,
        thermalLoadRatio: 0.15,
        isCivilian: false,
      });
    }
    assert.equal(state.fatigueRatio, 0);
    assert.equal(state.thermalAccumRatio, 0);
    const snap = computeFaultSnapshot(createDefaultFaultToggles(), state, 0.15);
    assert.equal(snap.alertLevel, 'nominal');
    assert.equal(snap.hasActiveIssue, false);
    assert.equal(snap.thrustMult, 1.0);
    assert.equal(snap.controlMult, 1.0);
    assert.equal(snap.flapsLocked, false);
    assert.equal(snap.gearLocked, false);
    assert.equal(snap.damagedParts.length, 0);
  });

  it('accumulates structural fatigue under sustained over-G and degrades control authority', () => {
    let state = createInitialStructuralThermalState();
    for (let i = 0; i < 120; i++) {
      state = stepStructuralThermalState(state, {
        dt: 0.1,
        isOnGround: false,
        gForce: 10.5,
        maxSafeG: 9.0,
        mach: 0.9,
        dynamicPressureKpa: 65,
        thermalLoadRatio: 0.2,
      });
    }
    assert.ok(state.fatigueRatio >= 0.42, `expected fatigue >= 0.42, got ${state.fatigueRatio}`);
    const snap = computeFaultSnapshot(createDefaultFaultToggles(), state, 0.2);
    assert.ok(snap.hasActiveIssue);
    assert.ok(snap.alertLevel === 'warning' || snap.alertLevel === 'critical');
    assert.ok(snap.controlMult < 0.9, `expected control degradation, got ${snap.controlMult}`);
    assert.ok(snap.damagedParts.some((p) => p.id === 'airframe'));
  });

  it('accumulates aero-thermal soak at high Mach and cools smoothly when returning subsonic', () => {
    let state = createInitialStructuralThermalState();
    for (let i = 0; i < 150; i++) {
      state = stepStructuralThermalState(state, {
        dt: 0.1,
        isOnGround: false,
        gForce: 1.0,
        maxSafeG: 9.0,
        mach: 3.1,
        dynamicPressureKpa: 55,
        thermalLoadRatio: 0.92,
      });
    }
    assert.ok(state.thermalAccumRatio >= 0.7, `expected thermal soak >= 0.7, got ${state.thermalAccumRatio}`);
    const hotSnap = computeFaultSnapshot(createDefaultFaultToggles(), state, 0.92);
    assert.equal(hotSnap.alertLevel, 'critical');
    assert.ok(hotSnap.thrustMult < 0.9);
    assert.ok(hotSnap.controlMult < 0.95);
    assert.ok(hotSnap.damagedParts.some((p) => p.id === 'thermal'));

    // Cool down subsonic
    const peakHeat = state.thermalAccumRatio;
    for (let i = 0; i < 100; i++) {
      state = stepStructuralThermalState(state, {
        dt: 0.1,
        isOnGround: false,
        gForce: 1.0,
        maxSafeG: 9.0,
        mach: 0.55,
        dynamicPressureKpa: 12,
        thermalLoadRatio: 0.05,
      });
    }
    assert.ok(state.thermalAccumRatio < peakHeat, 'thermal soak should dissipate when cool');
  });

  it('applies exact multipliers, locks, alert levels, and landing advice for all 4 fault toggles', () => {
    const base = createInitialStructuralThermalState();

    const eng = computeFaultSnapshot({ ...createDefaultFaultToggles(), engineLimited: true }, base, 0);
    assert.equal(eng.thrustMult, 0.52);
    assert.equal(eng.alertLevel, 'warning');
    assert.ok(eng.landingAdvice.length > 0);

    const hyd = computeFaultSnapshot({ ...createDefaultFaultToggles(), hydraulicLag: true }, base, 0);
    assert.equal(hyd.controlMult, 0.52);
    assert.equal(hyd.alertLevel, 'warning');

    const flp = computeFaultSnapshot({ ...createDefaultFaultToggles(), flapsJammed: true }, base, 0);
    assert.equal(flp.flapsLocked, true);
    assert.equal(flp.alertLevel, 'caution');

    const gear = computeFaultSnapshot({ ...createDefaultFaultToggles(), gearStuck: true }, base, 0);
    assert.equal(gear.gearLocked, true);
    assert.equal(gear.alertLevel, 'critical');
    assert.ok(gear.landingAdvice.includes('機腹迫降'));
  });

  it('locks gear deployment and flap changes in FlightPhysics and cleanly resets on repair', () => {
    const physics = new FlightPhysics(defaultF16, baseUpgrades);
    physics.gearDown = false;
    physics.setFlaps(1);
    physics.setFaultConstraints({
      thrustMult: 0.52,
      controlMult: 0.52,
      flapsLocked: true,
      gearLocked: true,
    });

    // Attempting to deploy locked gear should stay retracted
    const gearAfter = physics.toggleGear();
    assert.equal(gearAfter, false);
    assert.equal(physics.gearDown, false);

    // Attempting to move jammed flaps should keep current level
    physics.setFlaps(3);
    assert.equal(physics.flapsLevel, 1);

    // Full repair must restore all controls and thermal/icing residual states
    physics.resetFaultConstraints();
    const afterReset = physics.update(0.001, {
      pitch: 0,
      roll: 0,
      yaw: 0,
      throttle: 0.5,
      firingCannon: false,
      launchMissile: false,
      airbrake: false,
    });
    assert.equal(afterReset.brakeTempRatio, 0);
    assert.equal(afterReset.icingLevel, 0);
    const gearAfterRepair = physics.toggleGear();
    assert.equal(gearAfterRepair, true);
    physics.setFlaps(3);
    assert.equal(physics.flapsLevel, 3);
  });

  it('contains zero interval timers in faultSystem.ts and setSystemFaultAlarm', () => {
    const faultSrc = fs.readFileSync(path.resolve('src/physics/faultSystem.ts'), 'utf8');
    assert.ok(!/setInterval|setTimeout/.test(faultSrc), 'faultSystem.ts must be timer-free');

    const audioSrc = fs.readFileSync(path.resolve('src/audio/soundEffects.ts'), 'utf8');
    const idx = audioSrc.indexOf('setSystemFaultAlarm(');
    assert.ok(idx !== -1, 'setSystemFaultAlarm method must exist');
    const slice = audioSrc.slice(idx, idx + 1200);
    assert.ok(!/setInterval|setTimeout/.test(slice), 'setSystemFaultAlarm must be timer-free');
    assert.ok(slice.includes('this.isMuted'), 'setSystemFaultAlarm must honor mute');
  });
});
