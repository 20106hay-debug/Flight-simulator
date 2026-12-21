import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPilotHeadState,
  computePilotHeadDynamics,
  computeCollimatedHudProjection,
  computeCanopyWeatherState,
  getAircraftCanopyOpticsSpec,
} from './cockpitOptics';
import { computeSmoothChaseTargetFov } from './chaseCamera';

test('pilot head neck inertia compresses downward under positive G and leans laterally into rolls/turns', () => {
  const head = createPilotHeadState();

  // Pull hard +7.5G right turn with right roll input
  let out = computePilotHeadDynamics(head, {
    dt: 0.016,
    isOnGround: false,
    gForce: 7.5,
    throttle: 1.0,
    mach: 0.99,
    rollInput: 0.9,
    pitchInput: 0.85,
    yawInput: 0.1,
    rollDeg: 45,
    driftDeg: 3.5,
    airbrake: false,
    turbulenceIntensity: 0.3,
    speedKmh: 920,
    isOnPavedRunway: false,
    touchdownJolt: 0,
    cannonRecoilTimer: 0,
    freeLookYawOffset: 0,
    freeLookPitchOffset: 0,
  });

  // Step several frames (~0.32s)
  for (let i = 0; i < 20; i++) {
    out = computePilotHeadDynamics(head, {
      dt: 0.016,
      isOnGround: false,
      gForce: 7.5,
      throttle: 1.0,
      mach: 0.99,
      rollInput: 0.9,
      pitchInput: 0.85,
      yawInput: 0.1,
      rollDeg: 45,
      driftDeg: 3.5,
      airbrake: false,
      turbulenceIntensity: 0.3,
      speedKmh: 920,
      isOnPavedRunway: false,
      touchdownJolt: 0,
      cannonRecoilTimer: 0,
      freeLookYawOffset: 0,
      freeLookPitchOffset: 0,
    });
  }

  assert.ok(out.verticalSagM > 0.04, `Expected positive G-sag downward compression, got ${out.verticalSagM}`);
  assert.ok(out.fwdSurgeM > 0.01, `Expected afterburner acceleration head setback, got ${out.fwdSurgeM}`);
  assert.ok(out.lateralLeanM < -0.01, `Expected centrifugal head lean left under right roll, got ${out.lateralLeanM}`);
  assert.ok(out.bankTiltRad < -0.015, `Expected head bank tilt under roll, got ${out.bankTiltRad}`);
  assert.ok(out.lookTurnYawRad < -0.01, `Expected look-into-turn yaw lead toward right bank, got ${out.lookTurnYawRad}`);
  assert.ok(out.lookTurnPitchRad > 0.01, `Expected pitch-up look anticipation under pull, got ${out.lookTurnPitchRad}`);
  assert.ok(out.vibrationAmpM > 0.04, `Expected transonic + AB + high-G buffet vibration, got ${out.vibrationAmpM}`);
});

test('pilot head dynamics remain frame-rate-independent and suppress turn lead during active free-look', () => {
  const head = createPilotHeadState();
  const out = computePilotHeadDynamics(head, {
    dt: 2.0, // clamped safely to <= 0.1s
    isOnGround: false,
    gForce: 4.0,
    throttle: 0.6,
    mach: 0.7,
    rollInput: 0.8,
    pitchInput: 0.5,
    yawInput: 0,
    rollDeg: 55,
    driftDeg: 0,
    airbrake: true,
    turbulenceIntensity: 0,
    speedKmh: 720,
    isOnPavedRunway: false,
    touchdownJolt: 0,
    cannonRecoilTimer: 0,
    freeLookYawOffset: 0.9, // pilot actively looking left/right out the window
    freeLookPitchOffset: 0.1,
  });

  assert.ok(Number.isFinite(out.verticalSagM) && Math.abs(out.verticalSagM) < 0.08);
  assert.ok(Math.abs(out.lookTurnYawRad) < 0.015, 'Look-into-turn must yield cleanly during manual free-look');
});

test('collimated HUD projection clips within physical combiner bounds and tracks parallax/daylight contrast', () => {
  const centeredDay = computeCollimatedHudProjection({
    cornersNdc: [
      { x: -0.22, y: 0.34, z: 0.1 },
      { x: 0.22, y: 0.34, z: 0.1 },
      { x: 0.22, y: -0.20, z: 0.1 },
      { x: -0.22, y: -0.20, z: 0.1 },
    ],
    boresightNdc: { x: 0, y: 0.12, z: 0.99 },
    viewportWidth: 1440,
    viewportHeight: 900,
    daylightFactor: 1.0,
    sunFacingScore: 0.8,
  });

  assert.equal(centeredDay.visible, true);
  assert.ok(Math.abs(centeredDay.clipLeftPct - 39) < 0.5);
  assert.ok(Math.abs(centeredDay.clipRightPct - 61) < 0.5);
  assert.ok(centeredDay.boresightOffsetYPx < 0, 'Horizon boresight above screen center should yield negative Y offset');
  assert.ok(centeredDay.contrastFactor > 1.1, 'Noon daylight should raise HUD phosphor contrast');
  assert.ok(centeredDay.glareWash > 0.4, 'Direct sun facing should increase combiner dichroic glare wash');

  // Head turned 55 degrees right -> combiner slides far off-screen left / behind camera
  const offAxisNight = computeCollimatedHudProjection({
    cornersNdc: [
      { x: -1.45, y: 0.2, z: 0.5 },
      { x: -1.05, y: 0.2, z: 0.5 },
      { x: -1.05, y: -0.2, z: 0.5 },
      { x: -1.45, y: -0.2, z: 0.5 },
    ],
    boresightNdc: { x: -1.25, y: 0, z: 0.99 },
    viewportWidth: 1440,
    viewportHeight: 900,
    daylightFactor: 0.08,
    sunFacingScore: 0.0,
  });

  assert.equal(offAxisNight.visible, false, 'Off-axis combiner should clip cleanly to zero width');
  assert.ok(offAxisNight.contrastFactor < 0.85, 'Night mode should soften HUD contrast to avoid glare');
});

test('canopy weather state captures storm droplets, snow mix, and cloud deck condensation mist', () => {
  const stormLow = computeCanopyWeatherState({
    precipitationType: 'storm',
    precipitationIntensity: 0.9,
    cloudDensity: 0.85,
    altitudeMeters: 1800,
    speedKmh: 850,
    daylightFactor: 0.45,
    sunFacingScore: 0.2,
  });
  assert.ok(stormLow.wetness > 0.75);
  assert.ok(stormLow.cloudMist > 0.5, 'Flying through dense clouds around 1.8km should build canopy mist');
  assert.equal(stormLow.snowMix, 0);
  assert.equal(stormLow.speedStreak, 1.0);

  const snowCalm = computeCanopyWeatherState({
    precipitationType: 'snow',
    precipitationIntensity: 0.8,
    cloudDensity: 0.4,
    altitudeMeters: 400,
    speedKmh: 260,
    daylightFactor: 0.9,
    sunFacingScore: 0.7,
  });
  assert.ok(snowCalm.snowMix > 0.7);
  assert.ok(snowCalm.sunGlare > 0.65);
});

test('computeSmoothChaseTargetFov responds smoothly to cockpit afterburner surge and high-G tunnel tension', () => {
  const cruiseFov = computeSmoothChaseTargetFov('cockpit', 0.65, 0.82, 1.0);
  const abFov = computeSmoothChaseTargetFov('cockpit', 1.0, 0.82, 1.0);
  const highGFov = computeSmoothChaseTargetFov('cockpit', 0.65, 0.82, 7.8);

  assert.ok(abFov > cruiseFov + 1.5, `Expected cockpit afterburner FOV boost (${abFov} > ${cruiseFov})`);
  assert.ok(highGFov < cruiseFov - 2.0, `Expected high-G tunnel FOV narrowing (${highGFov} < ${cruiseFov})`);
});

test('XLR99 rocket burn and hypersonic thermal heating amplify forward head surge & chamber buffet', () => {
  const headBase = createPilotHeadState();
  const headRocket = createPilotHeadState();

  let outBase = computePilotHeadDynamics(headBase, {
    dt: 0.016,
    isOnGround: false,
    gForce: 1.5,
    throttle: 0.85,
    mach: 4.8,
    rollInput: 0,
    pitchInput: 0,
    yawInput: 0,
    rollDeg: 0,
    driftDeg: 0,
    airbrake: false,
    turbulenceIntensity: 0,
    speedKmh: 5200,
    isOnPavedRunway: false,
    touchdownJolt: 0,
    cannonRecoilTimer: 0,
    freeLookYawOffset: 0,
    freeLookPitchOffset: 0,
    hasRocketEngine: false,
    thermalGlowIntensity: 0,
  });

  let outRocket = computePilotHeadDynamics(headRocket, {
    dt: 0.016,
    isOnGround: false,
    gForce: 1.5,
    throttle: 0.85,
    mach: 4.8,
    rollInput: 0,
    pitchInput: 0,
    yawInput: 0,
    rollDeg: 0,
    driftDeg: 0,
    airbrake: false,
    turbulenceIntensity: 0,
    speedKmh: 5200,
    isOnPavedRunway: false,
    touchdownJolt: 0,
    cannonRecoilTimer: 0,
    freeLookYawOffset: 0,
    freeLookPitchOffset: 0,
    hasRocketEngine: true,
    thermalGlowIntensity: 0.85,
  });

  for (let i = 0; i < 15; i++) {
    outBase = computePilotHeadDynamics(headBase, {
      dt: 0.016,
      isOnGround: false,
      gForce: 1.5,
      throttle: 0.85,
      mach: 4.8,
      rollInput: 0,
      pitchInput: 0,
      yawInput: 0,
      rollDeg: 0,
      driftDeg: 0,
      airbrake: false,
      turbulenceIntensity: 0,
      speedKmh: 5200,
      isOnPavedRunway: false,
      touchdownJolt: 0,
      cannonRecoilTimer: 0,
      freeLookYawOffset: 0,
      freeLookPitchOffset: 0,
      hasRocketEngine: false,
      thermalGlowIntensity: 0,
    });
    outRocket = computePilotHeadDynamics(headRocket, {
      dt: 0.016,
      isOnGround: false,
      gForce: 1.5,
      throttle: 0.85,
      mach: 4.8,
      rollInput: 0,
      pitchInput: 0,
      yawInput: 0,
      rollDeg: 0,
      driftDeg: 0,
      airbrake: false,
      turbulenceIntensity: 0,
      speedKmh: 5200,
      isOnPavedRunway: false,
      touchdownJolt: 0,
      cannonRecoilTimer: 0,
      freeLookYawOffset: 0,
      freeLookPitchOffset: 0,
      hasRocketEngine: true,
      thermalGlowIntensity: 0.85,
    });
  }

  assert.ok(outRocket.fwdSurgeM > outBase.fwdSurgeM + 0.01, 'Rocket burn should surge pilot head forward/back');
  assert.ok(outRocket.vibrationAmpM > outBase.vibrationAmpM + 0.02, 'XLR99 + thermal load should add crisp chamber buffet');
});

test('aircraft canopy optics specs provide distinct coatings, dual-pane X-15 quartz, and A350 wiper capability', () => {
  const f16Spec = getAircraftCanopyOpticsSpec('f16');
  const su57Spec = getAircraftCanopyOpticsSpec('su57');
  const x15Spec = getAircraftCanopyOpticsSpec('x15');
  const a350Spec = getAircraftCanopyOpticsSpec('a350');
  const darkstarSpec = getAircraftCanopyOpticsSpec('darkstar');

  assert.equal(f16Spec.presetId, 'gold-ito');
  assert.equal(su57Spec.presetId, 'emerald-ar');
  assert.equal(x15Spec.presetId, 'x15-quartz');
  assert.equal(x15Spec.dualPaneSplit, true);
  assert.equal(a350Spec.presetId, 'airliner-heated');
  assert.equal(a350Spec.hasWipers, true);
  assert.equal(a350Spec.panelMullions, 6);
  assert.equal(darkstarSpec.presetId, 'hypersonic-quartz');
});

test('airliner wipers activate during low-altitude rain/storm and park cleanly in dry flight', () => {
  const dryA350 = computeCanopyWeatherState({
    precipitationType: 'none',
    precipitationIntensity: 0,
    cloudDensity: 0.1,
    altitudeMeters: 500,
    speedKmh: 280,
    daylightFactor: 1.0,
    sunFacingScore: 0.2,
    hasWipers: true,
    timeSec: 1.5,
  });
  assert.equal(dryA350.wiperActive, false);
  assert.equal(dryA350.wiperPhase, 0);
  assert.ok(dryA350.wiperAngleRad < -0.8);

  const rainLowA350 = computeCanopyWeatherState({
    precipitationType: 'storm',
    precipitationIntensity: 0.85,
    cloudDensity: 0.75,
    altitudeMeters: 350,
    speedKmh: 280,
    daylightFactor: 0.55,
    sunFacingScore: 0.1,
    hasWipers: true,
    timeSec: 0.32,
  });
  assert.equal(rainLowA350.wiperActive, true);
  assert.ok(rainLowA350.wiperPhase > 0.1, `Expected active storm wiper sweep phase, got ${rainLowA350.wiperPhase}`);
  assert.ok(rainLowA350.wiperAngleRad > -0.82);
  assert.ok(rainLowA350.defogLevel > 0.65);

  const fastJetRain = computeCanopyWeatherState({
    precipitationType: 'rain',
    precipitationIntensity: 0.9,
    cloudDensity: 0.6,
    altitudeMeters: 1200,
    speedKmh: 820,
    daylightFactor: 0.8,
    sunFacingScore: 0.3,
    hasWipers: false,
    timeSec: 2.0,
  });
  assert.equal(fastJetRain.wiperActive, false);
  assert.equal(fastJetRain.streakShearFactor, 1.0);
});

test('elevated thermalLoadRatio introduces subtle structural cockpit thermal shudder', () => {
  const coolHead = createPilotHeadState();
  const hotHead = createPilotHeadState();

  const coolOut = computePilotHeadDynamics(coolHead, {
    dt: 0.016,
    isOnGround: false,
    gForce: 1.0,
    throttle: 0.5,
    mach: 2.2,
    rollInput: 0,
    pitchInput: 0,
    yawInput: 0,
    rollDeg: 0,
    driftDeg: 0,
    airbrake: false,
    turbulenceIntensity: 0,
    speedKmh: 2200,
    isOnPavedRunway: false,
    touchdownJolt: 0,
    cannonRecoilTimer: 0,
    freeLookYawOffset: 0,
    freeLookPitchOffset: 0,
    thermalLoadRatio: 0.3,
  });
  const hotOut = computePilotHeadDynamics(hotHead, {
    dt: 0.016,
    isOnGround: false,
    gForce: 1.0,
    throttle: 0.5,
    mach: 2.2,
    rollInput: 0,
    pitchInput: 0,
    yawInput: 0,
    rollDeg: 0,
    driftDeg: 0,
    airbrake: false,
    turbulenceIntensity: 0,
    speedKmh: 2200,
    isOnPavedRunway: false,
    touchdownJolt: 0,
    cannonRecoilTimer: 0,
    freeLookYawOffset: 0,
    freeLookPitchOffset: 0,
    thermalLoadRatio: 0.96,
  });

  assert.ok(hotOut.vibrationAmpM > coolOut.vibrationAmpM + 0.005);
});

test('high AoA, stall buffet, and sonic boom impulse drive cockpit micro-shake within safe HUD clarity clamp', () => {
  const baseInput = {
    dt: 0.016,
    isOnGround: false,
    gForce: 1.0,
    throttle: 0.5,
    mach: 0.72,
    rollInput: 0,
    pitchInput: 0,
    yawInput: 0,
    rollDeg: 0,
    driftDeg: 0,
    airbrake: false,
    turbulenceIntensity: 0,
    speedKmh: 520,
    isOnPavedRunway: false,
    touchdownJolt: 0,
    cannonRecoilTimer: 0,
    freeLookYawOffset: 0,
    freeLookPitchOffset: 0,
  };

  const levelOut = computePilotHeadDynamics(createPilotHeadState(), {
    ...baseInput,
    aoaDeg: 2,
    isStalled: false,
  });
  const highAoaOut = computePilotHeadDynamics(createPilotHeadState(), {
    ...baseInput,
    aoaDeg: 22,
    isStalled: false,
  });
  const stalledOut = computePilotHeadDynamics(createPilotHeadState(), {
    ...baseInput,
    aoaDeg: 24,
    isStalled: true,
  });
  const boomOut = computePilotHeadDynamics(createPilotHeadState(), {
    ...baseInput,
    mach: 1.01,
    sonicBoomImpulse: 0.65,
  });
  const extremeOut = computePilotHeadDynamics(createPilotHeadState(), {
    ...baseInput,
    gForce: 10.5,
    throttle: 1.0,
    mach: 1.0,
    airbrake: true,
    turbulenceIntensity: 1.5,
    touchdownJolt: 1.0,
    cannonRecoilTimer: 0.08,
    aoaDeg: 28,
    isStalled: true,
    sonicBoomImpulse: 1.0,
    hasRocketEngine: true,
    thermalGlowIntensity: 1.0,
    thermalLoadRatio: 1.0,
  });

  assert.ok(highAoaOut.vibrationAmpM > levelOut.vibrationAmpM + 0.005);
  assert.ok(stalledOut.vibrationAmpM > highAoaOut.vibrationAmpM + 0.005);
  assert.ok(boomOut.vibrationAmpM > levelOut.vibrationAmpM + 0.02);
  assert.ok(extremeOut.vibrationAmpM <= 0.068 + 1e-9);
});

test('AviationHUD maintains exact 3.5 px/deg pitch ladder scale, destination compass bug, and high-contrast tapes', async () => {
  const { readFileSync } = await import('node:fs');
  const hudSrc = readFileSync(new URL('../components/AviationHUD.tsx', import.meta.url), 'utf8');

  assert.match(hudSrc, /deg \* 3\.5|top:\s*`\$\{-deg \* 3\.5\}px`|translateY\(|-\$\{deg \* 3\.5\}|pitchOffset\s*=\s*flight\.pitchDeg\s*\*\s*3\.5/);
  assert.ok(hudSrc.includes('data-testid="hud-pitch-ladder"'), 'Expected hud-pitch-ladder test id');
  assert.ok(hudSrc.includes('data-testid="hud-compass-dest-bug"'), 'Expected hud-compass-dest-bug test id');
  assert.ok(hudSrc.includes('data-testid="hud-dest-readout"'), 'Expected hud-dest-readout test id');
  assert.ok(hudSrc.includes('bg-black/72'), 'Expected dark translucent backing on HUD tapes');
});
