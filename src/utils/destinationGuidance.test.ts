import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveDestinationInput,
  computeRelativeBearingDeg,
  computeDestinationGuidance,
  formatRelativeTurnHint,
  formatDestinationDistance,
  getNextRadarRangeMeters,
  projectDestinationToRadarBlip,
} from './destinationGuidance';

test('resolveDestinationInput parses coordinates, ICAO codes, and curated landmarks', () => {
  const coords = resolveDestinationInput('25.0339, 121.5645');
  assert.ok(coords);
  assert.ok(Math.abs(coords.lat - 25.0339) < 1e-4);
  assert.ok(Math.abs(coords.lon - 121.5645) < 1e-4);

  const hemi = resolveDestinationInput('22.30N 114.17E');
  assert.ok(hemi);
  assert.equal(hemi.lat, 22.3);
  assert.equal(hemi.lon, 114.17);

  const icao = resolveDestinationInput('VHHH');
  assert.ok(icao);
  assert.equal(icao.icao, 'VHHH');

  const landmark = resolveDestinationInput('台北101');
  assert.ok(landmark);
  assert.ok(landmark.name.includes('101'));

  assert.equal(resolveDestinationInput('   '), null);
  assert.equal(resolveDestinationInput('999, 999'), null);
});

test('computeDestinationGuidance updates bearing, relative arrow angle, and arrival threshold accurately', () => {
  assert.equal(computeRelativeBearingDeg(90, 90), 0);
  assert.equal(computeRelativeBearingDeg(10, 350), 20);
  assert.equal(computeRelativeBearingDeg(350, 10), -20);
  assert.equal(computeRelativeBearingDeg(270, 90), 180);

  assert.equal(formatRelativeTurnHint(5), '正前方');
  assert.equal(formatRelativeTurnHint(45), '右偏 45°');
  assert.equal(formatRelativeTurnHint(-75), '左偏 75°');
  assert.equal(formatRelativeTurnHint(175), '正後方');

  assert.equal(formatDestinationDistance(320), '320 m');
  assert.equal(formatDestinationDistance(12450), '12.4 km');

  const target = resolveDestinationInput('25.1000, 121.5000')!;
  const far = computeDestinationGuidance(25.0, 121.5, 0, target);
  assert.ok(far);
  assert.equal(far.approaching, false);
  assert.equal(far.arrived, false);
  assert.equal(far.statusLabel, '導航中');
  assert.ok(Math.abs(far.relativeBearingDeg) < 2, 'Target due north while heading 000° should point straight ahead');

  const turnedRight = computeDestinationGuidance(25.0, 121.5, 90, target);
  assert.ok(turnedRight);
  assert.ok(turnedRight.relativeBearingDeg < -85, 'Target north while heading east should point ~90° left');

  const approaching = computeDestinationGuidance(25.086, 121.5, 0, target);
  assert.ok(approaching);
  assert.equal(approaching.approaching, true, 'Within 2.5km approaching radius should mark destination as approaching');
  assert.equal(approaching.arrived, false);
  assert.equal(approaching.statusLabel, '接近中');

  const near = computeDestinationGuidance(25.1005, 121.5005, 0, target);
  assert.ok(near);
  assert.equal(near.arrived, true, 'Within 450m arrival radius should mark destination as arrived');
  assert.equal(near.approaching, false);
  assert.equal(near.statusLabel, '已抵達');
});

test('getNextRadarRangeMeters cycles zoom levels cleanly and projectDestinationToRadarBlip clamps distant pins to rim', () => {
  assert.equal(getNextRadarRangeMeters(5000), 15000);
  assert.equal(getNextRadarRangeMeters(15000), 40000);
  assert.equal(getNextRadarRangeMeters(40000), 120000);
  assert.equal(getNextRadarRangeMeters(120000), 5000);

  const inside = projectDestinationToRadarBlip(90, 7500, 15000, 30);
  assert.equal(inside.clamped, false);
  assert.ok(Math.abs(inside.sx - 15) < 1e-6);
  assert.ok(Math.abs(inside.sy) < 1e-6);

  const rim = projectDestinationToRadarBlip(180, 90000, 15000, 30);
  assert.equal(rim.clamped, true);
  assert.ok(Math.abs(rim.sx) < 1e-6);
  assert.ok(Math.abs(rim.sy - 30) < 1e-6);
});


