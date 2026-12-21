import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  APPROACH_WAYPOINT_PRESETS,
  buildAirportApproachFixes,
  computeAirspaceTraffic,
  computeApproachGuidance,
  computeSafeBearingAndDistance,
  findAirportByIcao,
  formatEtaLabel,
  getAirspaceQualityBudget,
  normalizeGeoCoord,
  projectGeoPoint,
  shortestDeltaLonDeg,
  wrapLonDeg,
} from './airspaceApproach';

test('wrapLonDeg and shortestDeltaLonDeg handle antimeridian (±180°) accurately', () => {
  assert.equal(wrapLonDeg(181), -179);
  assert.equal(wrapLonDeg(-181), 179);
  assert.equal(wrapLonDeg(540), 180);
  assert.equal(wrapLonDeg(Number.NaN), 0);

  const eastCross = shortestDeltaLonDeg(179.5, -179.5);
  assert.ok(Math.abs(eastCross - 1.0) < 1e-9, `Expected +1° east delta, got ${eastCross}`);

  const westCross = shortestDeltaLonDeg(-179.5, 179.5);
  assert.ok(Math.abs(westCross + 1.0) < 1e-9, `Expected -1° west delta, got ${westCross}`);

  const norm = normalizeGeoCoord(95, 200);
  assert.equal(norm.lat, 85);
  assert.equal(norm.lon, -160);
});

test('computeSafeBearingAndDistance stays accurate across the dateline', () => {
  const eastbound = computeSafeBearingAndDistance(0, 179.5, 0, -179.5);
  assert.ok(eastbound.distanceMeters > 105000 && eastbound.distanceMeters < 118000);
  assert.ok(
    eastbound.bearingDeg > 88 && eastbound.bearingDeg < 92,
    `Expected ~90° bearing, got ${eastbound.bearingDeg}`
  );

  const westbound = computeSafeBearingAndDistance(0, -179.5, 0, 179.5);
  assert.ok(westbound.distanceMeters > 105000 && westbound.distanceMeters < 118000);
  assert.ok(
    westbound.bearingDeg > 268 && westbound.bearingDeg < 272,
    `Expected ~270° bearing, got ${westbound.bearingDeg}`
  );
});

test('projectGeoPoint wraps across ±180° smoothly', () => {
  const p = projectGeoPoint(10, 179.9, 90, 50000);
  assert.ok(p.lon < -179, `Expected wrapped western longitude, got ${p.lon}`);
  assert.ok(p.lat > 9.9 && p.lat < 10.1);
});

test('APPROACH_WAYPOINT_PRESETS includes HK/PRD and major APAC routes', () => {
  const ids = APPROACH_WAYPOINT_PRESETS.map((p) => p.id);
  assert.ok(ids.includes('vhhh-07l'));
  assert.ok(ids.includes('hk-victoria'));
  assert.ok(ids.includes('vmmc-macau'));
  assert.ok(ids.includes('zgsz-shenzhen'));
  assert.ok(ids.includes('zggg-guangzhou'));
  assert.ok(ids.includes('rctp-05l'));
  assert.ok(ids.includes('rjtt-16l'));
});

test('buildAirportApproachFixes creates ordered 3° glideslope legs aligned to VHHH runway', () => {
  const vhhh = findAirportByIcao('VHHH');
  assert.ok(vhhh, 'Expected VHHH airport in GLOBAL_AIRPORTS');

  const fixes = buildAirportApproachFixes(vhhh);
  assert.equal(fixes.length, 3);
  assert.equal(fixes[0].kind, 'iaf');
  assert.equal(fixes[1].kind, 'faf');
  assert.equal(fixes[2].kind, 'threshold');

  assert.ok(fixes[0].targetAltMeters > fixes[1].targetAltMeters);
  assert.ok(fixes[1].targetAltMeters > fixes[2].targetAltMeters);

  const iafToThr = computeSafeBearingAndDistance(
    fixes[0].lat,
    fixes[0].lon,
    fixes[2].lat,
    fixes[2].lon
  );
  assert.ok(iafToThr.distanceMeters > 9500 && iafToThr.distanceMeters < 10500);
  const hdgErr = Math.abs((((iafToThr.bearingDeg - vhhh.runwayHeadingDeg) + 540) % 360) - 180);
  assert.ok(hdgErr < 1.5, `Expected IAF inbound bearing aligned to ${vhhh.runwayHeadingDeg}°, got ${iafToThr.bearingDeg}°`);
});

test('computeApproachGuidance reports aligned vs off-course cues and ETA', () => {
  const vhhh = findAirportByIcao('VHHH');
  assert.ok(vhhh);
  const fixes = buildAirportApproachFixes(vhhh);
  const faf = fixes[1];

  const onTrack = computeApproachGuidance({
    aircraftLat: faf.lat,
    aircraftLon: faf.lon,
    aircraftAltMeters: faf.targetAltMeters,
    aircraftHeadingDeg: vhhh.runwayHeadingDeg,
    groundSpeedMs: 80,
    airport: vhhh,
  });
  assert.equal(onTrack.aligned, true);
  assert.ok(onTrack.cueText.includes('對齊'));
  assert.ok(onTrack.etaSeconds >= 45 && onTrack.etaSeconds <= 55);
  assert.equal(formatEtaLabel(125), '2m05s');
  assert.equal(formatEtaLabel(0), '--');

  const highOff = computeApproachGuidance({
    aircraftLat: faf.lat + 0.02,
    aircraftLon: faf.lon,
    aircraftAltMeters: faf.targetAltMeters + 450,
    aircraftHeadingDeg: (vhhh.runwayHeadingDeg + 30) % 360,
    groundSpeedMs: 100,
    airport: vhhh,
  });
  assert.equal(highOff.aligned, false);
  assert.ok(highOff.glideslopeDevM > 350);
  assert.ok(highOff.cueText.includes('下高'));
});

test('getAirspaceQualityBudget and computeAirspaceTraffic enforce LOW/MED/HIGH caps & antimeridian safety', () => {
  const low = getAirspaceQualityBudget('LOW');
  const med = getAirspaceQualityBudget('MED');
  const high = getAirspaceQualityBudget('HIGH');

  assert.equal(low.maxContacts, 4);
  assert.equal(med.maxContacts, 7);
  assert.equal(high.maxContacts, 10);
  assert.ok(low.updateIntervalMs > med.updateIntervalMs);
  assert.ok(med.updateIntervalMs > high.updateIntervalMs);
  assert.equal(low.showTrail, false);
  assert.equal(med.showTrail, false);
  assert.equal(high.showTrail, true);

  const lowContacts = computeAirspaceTraffic({
    aircraftLat: 22.3,
    aircraftLon: 179.95,
    aircraftAltMeters: 3000,
    timeSec: 12.5,
    qualityLevel: 'LOW',
  });
  assert.equal(lowContacts.length, 4);
  for (const c of lowContacts) {
    assert.ok(c.lon >= -180 && c.lon <= 180);
    assert.equal(c.trail.length, 0);
    assert.match(c.altDeltaLabel, /^(00|[+-]\d{2})$/);
    assert.ok(['clear', 'advisory', 'alert'].includes(c.proximity));
  }

  const highContacts = computeAirspaceTraffic({
    aircraftLat: 22.3,
    aircraftLon: 179.95,
    aircraftAltMeters: 3000,
    timeSec: 12.5,
    qualityLevel: 'HIGH',
  });
  assert.equal(highContacts.length, 10);
  assert.equal(highContacts[0].trail.length, 2);
});

test('clean radar invariant: zero circle arcs, zero UAV/drone markers, antimeridian raster delta fix, zero extra timers', () => {
  const radarSrc = fs.readFileSync(path.resolve('src/components/MiniMapRadar.tsx'), 'utf8');
  const minimapSrc = fs.readFileSync(path.resolve('src/components/LiveMinimapPanel.tsx'), 'utf8');
  const modelSrc = fs.readFileSync(path.resolve('src/utils/airspaceApproach.ts'), 'utf8');

  const stripComments = (src: string) =>
    src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const radarCode = stripComments(radarSrc);
  const minimapCode = stripComments(minimapSrc);

  assert.equal(/\.arc\s*\(/.test(radarCode), false, 'MiniMapRadar must not draw circle arcs');
  assert.equal(/\.arc\s*\(/.test(minimapCode), false, 'LiveMinimapPanel must not draw circle arcs');
  assert.equal(/uav|drone/i.test(radarCode), false, 'MiniMapRadar must not reference UAV/drone markers');
  assert.equal(/uav|drone/i.test(minimapCode), false, 'LiveMinimapPanel must not reference UAV/drone markers');
  assert.equal(
    minimapSrc.includes('shortestDeltaLonDeg'),
    true,
    'LiveMinimapPanel must use shortestDeltaLonDeg for antimeridian-safe terrain raster offsets'
  );
  assert.equal(/setInterval\s*\(/.test(modelSrc), false, 'airspaceApproach must not spawn setInterval timers');
});
