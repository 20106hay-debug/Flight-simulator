import test from 'node:test';
import assert from 'node:assert/strict';
import { computeGoogleMapsVisualStyle } from './googleMapsAtmosphere';

test('computeGoogleMapsVisualStyle scales close-range micro-detail fade and synchronizes horizon fog & sunset scatter', () => {
  const lowNoon = computeGoogleMapsVisualStyle({
    timeOfDay: 'noon',
    altitudeMeters: 120,
    headingDeg: 148,
    weatherAtmosphere: {
      cloudCoverage: 0.2,
      overcastDim: 0,
      stormDarkness: 0,
      snowCover: 0,
      precipFogFactor: 0,
      hazeColorHex: '#9fd2f9',
    },
  });

  const highCruise = computeGoogleMapsVisualStyle({
    timeOfDay: 'noon',
    altitudeMeters: 4200,
    headingDeg: 148,
  });

  assert.ok(lowNoon.detailOverlayOpacity > 0.14, 'Low-altitude view should apply close-range micro-detail grain');
  assert.equal(highCruise.detailOverlayOpacity, 0, 'High-altitude cruise should cleanly fade out close-range grain');
  assert.ok(lowNoon.horizonFogGradient.includes('159, 210, 249'), 'Horizon gradient must match Three.js hazeColorHex');

  const sunsetLookingWest = computeGoogleMapsVisualStyle({
    timeOfDay: 'sunset',
    altitudeMeters: 600,
    headingDeg: 258,
  });
  assert.ok(sunsetLookingWest.solarGlowGradient.includes('radial-gradient'));
  assert.ok(sunsetLookingWest.filterCss.includes('sepia'));

  const stormNight = computeGoogleMapsVisualStyle({
    timeOfDay: 'night',
    altitudeMeters: 300,
    headingDeg: 0,
    weatherAtmosphere: {
      cloudCoverage: 0.9,
      overcastDim: 0.7,
      stormDarkness: 0.8,
      snowCover: 0,
      precipFogFactor: 0.85,
      lightningFlash: 0.9,
    },
  });
  assert.ok(stormNight.nightVignetteOpacity > 0.35);
  assert.ok(stormNight.lightningOverlayOpacity > 0.15);
  assert.equal(stormNight.solarGlowGradient, 'none');

  const steepCoastalRain = computeGoogleMapsVisualStyle({
    timeOfDay: 'noon',
    altitudeMeters: 160,
    headingDeg: 180,
    pitchDeg: -14,
    weatherAtmosphere: {
      cloudCoverage: 0.7,
      overcastDim: 0.4,
      stormDarkness: 0.2,
      snowCover: 0,
      precipFogFactor: 0.35,
      wetness: 0.9,
      hazeColorHex: '#88b4dc',
    },
    terrainContext: {
      elevationBand: 'hill_slope',
      slopeDeg: 28,
      terrainContrastBoost: 0.85,
      coastalMistFactor: 0.52,
      alpineCrispFactor: 0.3,
    },
  });
  assert.ok(steepCoastalRain.macroDetailOpacity > 0.1);
  assert.ok(steepCoastalRain.wetSpecularOpacity > 0.08);
  assert.ok(steepCoastalRain.coastalMistGradient.includes('linear-gradient'));
  assert.ok(steepCoastalRain.horizonAnchorPct < 30, 'Nose-down pitch should shift horizon anchor higher');
});
