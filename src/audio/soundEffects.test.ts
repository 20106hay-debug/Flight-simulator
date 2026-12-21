import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeEngineAudioProfile,
  getAircraftAudioCategory,
  soundEngine,
} from './soundEffects';

test('getAircraftAudioCategory distinguishes fighter, airliner, attacker, hypersonic, and rocket signatures', () => {
  assert.equal(getAircraftAudioCategory('f16'), 'fighter');
  assert.equal(getAircraftAudioCategory('f22'), 'fighter');
  assert.equal(getAircraftAudioCategory('a350'), 'airliner');
  assert.equal(getAircraftAudioCategory('a10'), 'attacker');
  assert.equal(getAircraftAudioCategory('darkstar'), 'hypersonic');
  assert.equal(getAircraftAudioCategory('x15'), 'rocket');
});

test('computeEngineAudioProfile differentiates propulsion acoustics, cockpit supersonic shift, rain/storm, and shear wind', () => {
  const base = {
    throttle: 0.78,
    speedRatio: 0.45,
    mach: 0.85,
    airbrake: false,
    gearDown: false,
    aoaDeg: 3,
    turbulenceIntensity: 0,
    isOnGround: false,
    hasAfterburner: true,
    reverseThrustActive: false,
    airDensityRatio: 0.55,
    isOnPavedRunway: true,
    rcsActivity: 0,
  };

  const fighter = computeEngineAudioProfile({ ...base, category: 'fighter' });
  const airliner = computeEngineAudioProfile({ ...base, category: 'airliner', hasAfterburner: false });
  const attacker = computeEngineAudioProfile({ ...base, category: 'attacker', hasAfterburner: false });
  const scramjet = computeEngineAudioProfile({
    ...base,
    category: 'hypersonic',
    mach: 4.5,
    throttle: 0.95,
    scramjetActive: true,
  });
  const rocketRcs = computeEngineAudioProfile({
    ...base,
    category: 'rocket',
    throttle: 0.9,
    mach: 5.2,
    airDensityRatio: 0.002,
    rcsActivity: 0.8,
  });

  // Airliner high-bypass Trent XWB runs lower N1/core pitch than supersonic fighter
  assert.ok(airliner.coreFreqHz < fighter.coreFreqHz);
  assert.ok(airliner.n1FreqHz < fighter.n1FreqHz);
  // A-10 TF34 whine stands out above airliner N1 gain
  assert.ok(attacker.n1Gain > airliner.n1Gain);
  // Darkstar scramjet generates higher combustor cutoff & core frequency
  assert.ok(scramjet.abCutoffHz > fighter.abCutoffHz);
  // X-15 cold-gas RCS pulses clearly in thin upper atmosphere
  assert.ok(rocketRcs.rcsGain > 0.1 && rocketRcs.rcsFreqHz > 2000);

  // Cockpit view engages acoustic canopy insulation and supersonic Mach > 1.02 exhaust dampening
  const extSupersonic = computeEngineAudioProfile({
    ...base,
    category: 'fighter',
    mach: 1.5,
    throttle: 0.95,
    inCockpit: false,
  });
  const cockpitSupersonic = computeEngineAudioProfile({
    ...base,
    category: 'fighter',
    mach: 1.5,
    throttle: 0.95,
    inCockpit: true,
  });
  assert.ok(cockpitSupersonic.muffleCutoffHz < 2000);
  assert.ok(extSupersonic.muffleCutoffHz > 15000);
  assert.ok(cockpitSupersonic.rumbleGain < extSupersonic.rumbleGain);

  // Storm rain + wind shear elevate cockpit precipitation patter and wind rush
  const clearCockpit = computeEngineAudioProfile({ ...base, category: 'fighter', inCockpit: true });
  const stormCockpit = computeEngineAudioProfile({
    ...base,
    category: 'fighter',
    inCockpit: true,
    precipitationType: 'storm',
    precipitationIntensity: 0.95,
    windShearIntensity: 0.85,
  });
  assert.equal(clearCockpit.rainGain, 0);
  assert.ok(stormCockpit.rainGain > 0.04);
  assert.ok(stormCockpit.windGain > clearCockpit.windGain);
});

test('soundEngine master volume clamps cleanly in [0, 1] without throwing in headless Node', () => {
  const initial = soundEngine.getVolume();
  assert.ok(initial >= 0 && initial <= 1);
  soundEngine.setVolume(0.42);
  assert.equal(soundEngine.getVolume(), 0.42);
  soundEngine.setVolume(2.5);
  assert.equal(soundEngine.getVolume(), 1);
  soundEngine.setVolume(-1);
  assert.equal(soundEngine.getVolume(), 0);
  soundEngine.setVolume(initial);
});

test('dynamicPressureKpa scales slipstream wind rush and cockpit muffles external wind distinctly', async () => {
  const { computeEngineAudioProfile: calc } = await import('./soundEffects');
  const common = {
    category: 'fighter' as const,
    throttle: 0.85,
    speedRatio: 0.65,
    mach: 1.15,
    airbrake: false,
    gearDown: false,
    aoaDeg: 2,
    turbulenceIntensity: 0,
    isOnGround: false,
    hasAfterburner: true,
    reverseThrustActive: false,
    airDensityRatio: 0.72,
    isOnPavedRunway: true,
    rcsActivity: 0,
  };

  const lowQExt = calc({ ...common, dynamicPressureKpa: 4, inCockpit: false });
  const highQExt = calc({ ...common, dynamicPressureKpa: 48, inCockpit: false });
  const highQCockpit = calc({ ...common, dynamicPressureKpa: 48, inCockpit: true });

  assert.ok(highQExt.windGain > lowQExt.windGain + 0.03);
  assert.ok(highQExt.windCutoffHz > lowQExt.windCutoffHz + 150);
  assert.ok(highQCockpit.windGain < highQExt.windGain);
  assert.ok(highQCockpit.windCutoffHz < highQExt.windCutoffHz);
});

test('computeFlightAlertState evaluates stall proximity, overspeed, and high-G safely per aircraft envelope', async () => {
  const { computeFlightAlertState } = await import('./soundEffects');

  const onGround = computeFlightAlertState({
    isOnGround: true,
    isStalled: true,
    aoaDeg: 25,
    mach: 2.5,
    maxMach: 2.0,
    speedKmh: 2800,
    maxSpeedKmh: 2150,
    gForce: 9.5,
    maxSafeG: 9.0,
  });
  assert.deepEqual(onGround, {
    stallActive: false,
    stallProximity: 0,
    overspeedActive: false,
    highGActive: false,
  });

  const preStall = computeFlightAlertState({
    isOnGround: false,
    isStalled: false,
    aoaDeg: 18,
    mach: 0.4,
    maxMach: 2.0,
    speedKmh: 420,
    maxSpeedKmh: 2150,
    gForce: 1.4,
    maxSafeG: 9.0,
  });
  assert.equal(preStall.stallActive, false);
  assert.ok(preStall.stallProximity > 0.5 && preStall.stallProximity < 1);
  assert.equal(preStall.overspeedActive, false);

  const a350OverspeedHighG = computeFlightAlertState({
    isOnGround: false,
    isStalled: false,
    aoaDeg: 3,
    mach: 0.94,
    maxMach: 0.89,
    speedKmh: 1010,
    maxSpeedKmh: 950,
    gForce: 2.42,
    maxSafeG: 2.5,
  });
  assert.equal(a350OverspeedHighG.overspeedActive, true);
  assert.equal(a350OverspeedHighG.highGActive, true);

  // Headless mobile lifecycle methods must never throw without AudioContext
  assert.doesNotThrow(() => {
    soundEngine.suspend();
    soundEngine.resume();
    soundEngine.setStallAlarm(false, 0.72);
    soundEngine.setOverspeedAlarm(true);
    soundEngine.setOverspeedAlarm(false);
    soundEngine.playSonicBoom();
    soundEngine.playTouchdown(0.8, true);
  });
});

