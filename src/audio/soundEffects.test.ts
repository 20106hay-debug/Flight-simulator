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
