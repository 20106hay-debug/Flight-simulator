import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createPrecipitationSystem } from './precipitationSystem';

test('createPrecipitationSystem excludes cockpit/fuselage volume, respects daylight brightness, and fades above 13.5km', () => {
  const sys = createPrecipitationSystem(false);
  const rainLines = sys.group.children[0] as THREE.LineSegments;
  const snowPoints = sys.group.children[1] as THREE.Points;

  assert.equal(rainLines.renderOrder, 2);
  assert.equal(snowPoints.renderOrder, 2);

  const aircraftVel = new THREE.Vector3(0, 0, -140);
  const earthUp = new THREE.Vector3(0, 1, 0);

  // 1. Storm Rain in Cockpit Mode -> zero streaks inside r = 6.6m exclusion sphere
  sys.update({
    dt: 0.016,
    precipitationType: 'storm',
    intensity: 1.0,
    fallSpeedMs: 14,
    windEastMs: 10,
    windNorthMs: -6,
    aircraftVelocity: aircraftVel,
    earthUp,
    altitudeMeters: 1800,
    lightningFlash: 0,
    daylightFactor: 1.0,
    inCockpit: true,
  });

  assert.equal(rainLines.visible, true);
  assert.equal(snowPoints.visible, false);

  const rainPos = rainLines.geometry.getAttribute('position') as THREE.BufferAttribute;
  const drawVerts = rainLines.geometry.drawRange.count;
  assert.ok(drawVerts >= 100);

  let nonZeroStreakCount = 0;
  for (let i = 0; i < drawVerts; i += 2) {
    const x0 = rainPos.getX(i);
    const y0 = rainPos.getY(i);
    const z0 = rainPos.getZ(i);
    const x1 = rainPos.getX(i + 1);
    const y1 = rainPos.getY(i + 1);
    const z1 = rainPos.getZ(i + 1);
    const lenSq = (x1 - x0) ** 2 + (y1 - y0) ** 2 + (z1 - z0) ** 2;
    const d0 = Math.hypot(x0, y0, z0);
    const d1 = Math.hypot(x1, y1, z1);
    if (d0 < 6.59 || d1 < 6.59) {
      assert.equal(lenSq, 0, 'Rain streak inside cockpit exclusion sphere must collapse to zero-length');
    } else if (lenSq > 0.01) {
      nonZeroStreakCount++;
    }
  }
  assert.ok(nonZeroStreakCount > 50, 'Expected numerous visible exterior rain streaks around cockpit');

  const dayColorR = (rainLines.material as THREE.LineBasicMaterial).color.r;
  sys.update({
    dt: 0.016,
    precipitationType: 'storm',
    intensity: 1.0,
    fallSpeedMs: 14,
    windEastMs: 10,
    windNorthMs: -6,
    aircraftVelocity: aircraftVel,
    earthUp,
    altitudeMeters: 1800,
    lightningFlash: 0,
    daylightFactor: 0.08,
    inCockpit: true,
  });
  const nightColorR = (rainLines.material as THREE.LineBasicMaterial).color.r;
  assert.ok(nightColorR < dayColorR, 'Night rain tint must dim relative to noon daylight');

  // 2. Heavy Snow in Cockpit Mode -> all rendered snowflakes pushed outside r = 6.6m
  sys.update({
    dt: 0.016,
    precipitationType: 'snow',
    intensity: 0.9,
    fallSpeedMs: 2.5,
    windEastMs: 4,
    windNorthMs: 2,
    aircraftVelocity: aircraftVel,
    earthUp,
    altitudeMeters: 2200,
    lightningFlash: 0,
    daylightFactor: 0.9,
    inCockpit: true,
  });
  assert.equal(rainLines.visible, false);
  assert.equal(snowPoints.visible, true);

  const snowPos = snowPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
  const snowDrawCount = snowPoints.geometry.drawRange.count;
  assert.ok(snowDrawCount >= 100);
  for (let i = 0; i < snowDrawCount; i++) {
    const d = Math.hypot(snowPos.getX(i), snowPos.getY(i), snowPos.getZ(i));
    assert.ok(d >= 6.58, `Snowflake ${i} entered cockpit sphere (r=${d.toFixed(2)}m)`);
  }

  // 3. Stratosphere (> 13.5 km) hides precipitation cleanly
  sys.update({
    dt: 0.016,
    precipitationType: 'storm',
    intensity: 1.0,
    fallSpeedMs: 14,
    windEastMs: 10,
    windNorthMs: -6,
    aircraftVelocity: aircraftVel,
    earthUp,
    altitudeMeters: 15000,
    lightningFlash: 0,
    daylightFactor: 1.0,
    inCockpit: false,
  });
  assert.equal(rainLines.visible, false);
  assert.equal(snowPoints.visible, false);

  sys.dispose();
});
