import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WEATHER_STATE,
  WEATHER_PRESETS,
  applyWeatherPreset,
  computeCrosswindComponents,
  computeIfrVisibilityMeters,
  computeStormLightningFlash,
  computeWeatherShaderParams,
  evaluateLowAltitudeSafetyCue,
  formatCompassCardinal,
  resolveDynamicWeatherWind,
  resolveWeatherWind,
  stepAirframeIcing,
} from './weatherSystem';
import { computeAltitudeWind } from './flightModel';

test('applyWeatherPreset populates coherent cloud, wind, and precipitation configurations', () => {
  assert.equal(WEATHER_PRESETS.length, 6);
  const clear = applyWeatherPreset('clear');
  assert.equal(clear.precipitationType, 'none');
  assert.equal(clear.precipitationIntensity, 0);
  assert.ok(clear.cloudDensity < 0.12);

  const storm = applyWeatherPreset('storm');
  assert.equal(storm.mode, 'manual');
  assert.equal(storm.precipitationType, 'storm');
  assert.ok(storm.cloudDensity >= 0.9);
  assert.ok(storm.precipitationIntensity >= 0.85);
  assert.ok(storm.windSpeedKnots >= 50);

  const snow = applyWeatherPreset('snow');
  assert.equal(snow.precipitationType, 'snow');
  assert.equal('snowCover' in snow, false);
  assert.ok(snow.precipitationIntensity > 0.5);
});

test('resolveWeatherWind preserves altitude wind in auto mode and honors meteorological FROM azimuth in manual mode', () => {
  const baseWind = computeAltitudeWind(5000, 25);
  const autoResolved = resolveWeatherWind(baseWind, DEFAULT_WEATHER_STATE, 5000);
  assert.deepEqual(autoResolved, baseWind);

  // Wind FROM 270 deg (West wind) blows strictly toward East (+eastMs, ~0 northMs)
  const westWind = resolveWeatherWind(
    baseWind,
    {
      ...DEFAULT_WEATHER_STATE,
      mode: 'manual',
      windSpeedKnots: 60,
      windDirectionDeg: 270,
    },
    3000
  );
  assert.equal(westWind.speedKnots, 60);
  assert.equal(westWind.directionDeg, 270);
  assert.ok(westWind.eastMs > 29, `Expected positive eastMs (~30.9), got ${westWind.eastMs}`);
  assert.ok(Math.abs(westWind.northMs) < 0.05, `Expected ~0 northMs, got ${westWind.northMs}`);
  assert.ok(westWind.uvOffsetPerSec.u > 0, 'West wind must advect cloud UVs eastward (+u)');

  // Wind FROM 0 deg (North wind) blows strictly toward South (negative northMs)
  const northWind = resolveWeatherWind(
    baseWind,
    {
      ...DEFAULT_WEATHER_STATE,
      mode: 'manual',
      windSpeedKnots: 40,
      windDirectionDeg: 0,
    },
    3000
  );
  assert.ok(Math.abs(northWind.eastMs) < 0.05);
  assert.ok(northWind.northMs < -19, `Expected negative northMs (~-20.6), got ${northWind.northMs}`);
});

test('computeWeatherShaderParams outputs bounded shader drivers for clear, rain, storm, and snow states', () => {
  const clearParams = computeWeatherShaderParams(applyWeatherPreset('clear'), 2.0, 2000);
  assert.equal(clearParams.wetness, 0);
  assert.equal(clearParams.snowCover, 0);
  assert.equal(clearParams.lightningFlash, 0);
  assert.equal(clearParams.runwayFrictionMult, 1.0);
  assert.ok(clearParams.visibilityScale > 0.9);

  const rainParams = computeWeatherShaderParams(applyWeatherPreset('rain'), 2.0, 1200);
  assert.ok(rainParams.wetness > 0.7 && rainParams.wetness <= 1.0);
  assert.equal(rainParams.snowCover, 0);
  assert.ok(rainParams.runwayFrictionMult < 0.9);
  assert.ok(rainParams.precipFallSpeedMs > 15);
  assert.ok(rainParams.metarCode.includes('RA'));

  const stormParams = computeWeatherShaderParams(applyWeatherPreset('storm'), 0.35, 1200);
  assert.ok(stormParams.wetness > 0.9);
  assert.ok(stormParams.stormDarkness > 0.8);
  assert.ok(stormParams.lightningFlash > 0.7, 'Storm lightning pulse should peak near phase 0.35s');
  assert.ok(stormParams.visibilityScale < 0.5);
  assert.ok(stormParams.metarCode.includes('+TSRA'));

  const snowParams = computeWeatherShaderParams(applyWeatherPreset('snow'), 2.0, 1200);
  assert.equal(snowParams.wetness, 0);
  assert.ok(snowParams.snowCover > 0.75);
  assert.ok(snowParams.precipFallSpeedMs < 6, 'Snow falls much slower than rain');
  assert.ok(snowParams.runwayFrictionMult < 0.75, 'Snowy runway lowers braking traction');
  assert.ok(snowParams.metarCode.includes('SN'));

  // High stratospheric altitude fades out precip fog & lightning
  const highAltStorm = computeWeatherShaderParams(applyWeatherPreset('storm'), 0.35, 18000);
  assert.equal(highAltStorm.lightningFlash, 0);
  assert.equal(highAltStorm.precipFogFactor, 0);
  assert.equal(computeStormLightningFlash('rain', 1, 0.35), 0);
});

test('formatCompassCardinal converts azimuth degrees cleanly across wrap boundaries', () => {
  assert.equal(formatCompassCardinal(0), 'N');
  assert.equal(formatCompassCardinal(360), 'N');
  assert.equal(formatCompassCardinal(90), 'E');
  assert.equal(formatCompassCardinal(225), 'SW');
  assert.equal(formatCompassCardinal(-90), 'W');
});

test('resolveDynamicWeatherWind models low-level wind shear, 11km CAT jetstream, gusts, and vertical drafts', () => {
  const stormWx = applyWeatherPreset('storm');
  const lowWind = computeAltitudeWind(180, 25);
  const llwsSample = resolveDynamicWeatherWind(lowWind, stormWx, 180, {
    timeSec: 1.4,
    latDeg: 25.08,
    lonDeg: 121.23,
    isOnGround: false,
    aglMeters: 180,
  });
  assert.ok(llwsSample.lowLevelShear > 0.45, `Expected LLWS > 0.45 at 180m AGL storm, got ${llwsSample.lowLevelShear}`);
  assert.ok(llwsSample.gustKnots > llwsSample.baseSpeedKnots + 8, 'Storm should produce strong gust spread');
  assert.ok(llwsSample.shearIntensity >= llwsSample.lowLevelShear);

  const jetBase = computeAltitudeWind(11000, 35);
  const jetSample = resolveDynamicWeatherWind(jetBase, DEFAULT_WEATHER_STATE, 11000, {
    timeSec: 3.1,
    latDeg: 35,
    lonDeg: 138,
    isOnGround: false,
    aglMeters: 11000,
  });
  assert.ok(jetSample.jetstreamTurbulence > 0.5, `Expected 11km CAT > 0.5, got ${jetSample.jetstreamTurbulence}`);

  // High stratospheric / orbital altitudes remain laminar
  const orbitalSample = resolveDynamicWeatherWind(computeAltitudeWind(35000, 35), stormWx, 35000, {
    timeSec: 2.0,
    isOnGround: false,
    aglMeters: 35000,
  });
  assert.equal(orbitalSample.verticalDraftMs, 0);
  assert.equal(orbitalSample.shearIntensity, 0);
});

test('computeCrosswindComponents decomposes runway crosswind and crab correction angle', () => {
  // Runway 360, wind FROM 090 at 30 KT -> pure 30 KT right crosswind, positive crab correction into right wind
  const rightCross = computeCrosswindComponents(90, 30, 360, 140);
  assert.equal(rightCross.crosswindKnots, 30);
  assert.equal(rightCross.crosswindSide, 'R');
  assert.equal(rightCross.headwindKnots, 0);
  assert.ok(rightCross.crabCorrectionDeg > 10 && rightCross.crabCorrectionDeg < 16);

  // Pure headwind (wind FROM 053 on runway 053) -> 0 crosswind
  const headwind = computeCrosswindComponents(53, 25, 53, 140);
  assert.equal(headwind.crosswindKnots, 0);
  assert.equal(headwind.crosswindSide, 'C');
  assert.equal(headwind.headwindKnots, 25);
});

test('stepAirframeIcing accumulates ice in supercooled storm clouds and sheds via Anti-Ice or kinetic heating', () => {
  let icing = 0;
  let lastStep = stepAirframeIcing({
    prevIcingLevel: 0,
    oatCelsius: -8,
    skinTempCelsius: -5,
    cloudDensity: 0.95,
    inCloudFactor: 0.85,
    precipitationType: 'storm',
    precipitationIntensity: 0.9,
    altitudeMeters: 3600,
    antiIceEnabled: false,
    dt: 0.2,
  });
  for (let i = 0; i < 60; i++) {
    lastStep = stepAirframeIcing({
      prevIcingLevel: icing,
      oatCelsius: -8,
      skinTempCelsius: -5,
      cloudDensity: 0.95,
      inCloudFactor: 0.85,
      precipitationType: 'storm',
      precipitationIntensity: 0.9,
      altitudeMeters: 3600,
      antiIceEnabled: false,
      dt: 0.2,
    });
    icing = lastStep.icingLevel;
  }
  assert.equal(lastStep.inIcingConditions, true);
  assert.ok(icing > 0.35, `Expected significant icing accumulation after 12s in supercooled storm, got ${icing}`);
  assert.ok(lastStep.liftMult < 0.92);
  assert.ok(lastStep.dragDeltaCd > 0.01);
  assert.ok(lastStep.stallSpeedMult > 1.04);

  // Engaging Anti-Ice bleed air melts ice back toward zero
  for (let i = 0; i < 40; i++) {
    lastStep = stepAirframeIcing({
      prevIcingLevel: icing,
      oatCelsius: -8,
      skinTempCelsius: -5,
      cloudDensity: 0.95,
      inCloudFactor: 0.85,
      precipitationType: 'storm',
      precipitationIntensity: 0.9,
      altitudeMeters: 3600,
      antiIceEnabled: true,
      dt: 0.2,
    });
    icing = lastStep.icingLevel;
  }
  assert.equal(icing, 0, 'Anti-Ice must completely melt airframe ice over 8 seconds');
  assert.equal(lastStep.liftMult, 1.0);
  assert.equal(lastStep.dragDeltaCd, 0);

  // Supersonic kinetic skin heating (+90°C) sheds ice naturally even without Anti-Ice
  const hotStep = stepAirframeIcing({
    prevIcingLevel: 0.5,
    oatCelsius: -15,
    skinTempCelsius: 90,
    cloudDensity: 0.95,
    inCloudFactor: 0.8,
    precipitationType: 'rain',
    precipitationIntensity: 0.8,
    altitudeMeters: 4500,
    antiIceEnabled: false,
    dt: 0.2,
  });
  assert.equal(hotStep.inIcingConditions, false);
  assert.ok(hotStep.icingLevel < 0.4, 'Kinetic heating should rapidly melt existing ice');
});

test('computeIfrVisibilityMeters drops sharply in storm + cloud immersion while staying clear above 16 km', () => {
  const clearVis = computeIfrVisibilityMeters(computeWeatherShaderParams(applyWeatherPreset('clear'), 1, 800), 0, 800);
  const stormOutsideVis = computeIfrVisibilityMeters(computeWeatherShaderParams(applyWeatherPreset('storm'), 1, 800), 0, 800);
  const stormInCloudVis = computeIfrVisibilityMeters(computeWeatherShaderParams(applyWeatherPreset('storm'), 1, 800), 0.95, 800);
  const spaceVis = computeIfrVisibilityMeters(computeWeatherShaderParams(applyWeatherPreset('storm'), 1, 18000), 0.9, 18000);

  assert.ok(clearVis > 35000);
  assert.ok(stormOutsideVis < 5000);
  assert.ok(stormInCloudVis < stormOutsideVis * 0.3 && stormInCloudVis >= 320);
  assert.equal(spaceVis, 50000);
});

test('evaluateLowAltitudeSafetyCue covers ground silence, high-sink pull-up, gear-up approach warning, and low-alt caution', () => {
  const onGround = evaluateLowAltitudeSafetyCue({
    isOnGround: true,
    gearDown: true,
    altitudeMeters: 0,
    vsiFpm: -50,
    speedKmh: 220,
  });
  assert.equal(onGround.level, 'none');
  assert.equal(onGround.gpwsPullUp, false);

  const highSinkClean = evaluateLowAltitudeSafetyCue({
    isOnGround: false,
    gearDown: false,
    altitudeMeters: 420,
    vsiFpm: -2200,
    speedKmh: 580,
  });
  assert.equal(highSinkClean.level, 'pull_up');
  assert.equal(highSinkClean.gpwsPullUp, true);

  const gearUpApproach = evaluateLowAltitudeSafetyCue({
    isOnGround: false,
    gearDown: false,
    altitudeMeters: 110,
    vsiFpm: -650,
    speedKmh: 280,
  });
  assert.equal(gearUpApproach.level, 'caution');
  assert.equal(gearUpApproach.gearWarning, true);
  assert.ok(gearUpApproach.label.includes('GEAR'));

  const gearDownNormalApproach = evaluateLowAltitudeSafetyCue({
    isOnGround: false,
    gearDown: true,
    altitudeMeters: 120,
    vsiFpm: -720,
    speedKmh: 265,
  });
  assert.equal(gearDownNormalApproach.level, 'caution');
  assert.equal(gearDownNormalApproach.gearWarning, false);
  assert.equal(gearDownNormalApproach.gpwsPullUp, false);
  assert.equal(gearDownNormalApproach.lowAltitudeCaution, true);
});

