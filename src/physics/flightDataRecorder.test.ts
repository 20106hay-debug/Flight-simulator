import test from 'node:test';
import assert from 'node:assert/strict';
import {
  FlightDataRecorder,
  advanceReplayCursor,
  createEmptyFdrFrame,
} from './flightDataRecorder';

test('FlightDataRecorder maintains exact 60s rolling window & sampling interval', () => {
  const fdr = new FlightDataRecorder(60, 0.05);
  const frame = createEmptyFdrFrame();

  // Record 75 seconds at 100 Hz (0.01s step) — recorder should throttle to 20 Hz (0.05s) and trim <= 60s
  for (let i = 0; i <= 7500; i++) {
    const t = i * 0.01;
    frame.posX = t * 100;
    frame.altitudeMeters = 1000 + t * 10;
    frame.mach = 0.5 + (t / 75) * 2.5;
    frame.gForce = t > 40 ? 6.2 : 1.1;
    fdr.record(t, frame);
  }

  const range = fdr.getTimeRange();
  assert.ok(range.durationSec <= 60.0 + 1e-4, `Expected duration <= 60s, got ${range.durationSec}`);
  assert.ok(range.durationSec >= 59.8, `Expected ~60s retained, got ${range.durationSec}`);
  assert.ok(range.startSec >= 14.95, `Expected oldest sample trimmed past ~15s, got ${range.startSec}`);
  assert.ok(Math.abs(range.endSec - 75.0) < 0.05, `Expected end ~75s, got ${range.endSec}`);
  assert.ok(fdr.getFrameCount() <= 1205, `Frame count should stay near 1201, got ${fdr.getFrameCount()}`);

  const summary = fdr.getSummary();
  assert.ok(summary.maxG > 6.1);
  assert.ok(summary.maxMach > 2.95);
  assert.ok(summary.minAltitudeM >= 1149);
});

test('FlightDataRecorder interpolates kinematics, camera pose, FOV, heading wrap-around, and inverted-sign quaternion slerp', () => {
  const fdr = new FlightDataRecorder(60, 0.05);
  const a = createEmptyFdrFrame();
  a.posX = 100;
  a.posY = 200;
  a.posZ = 300;
  a.quatX = 0;
  a.quatY = 0;
  a.quatZ = 0;
  a.quatW = 1;
  a.headingDeg = 355;
  a.camPosX = 0;
  a.camPosY = 5;
  a.camPosZ = 30;
  a.camQuatX = 0;
  a.camQuatY = 0;
  a.camQuatZ = 0;
  a.camQuatW = 1;
  a.camFov = 62;
  a.throttle = 0.4;
  fdr.record(0.0, a);

  // Opposite hemisphere quaternion representing tiny 0 rad rotation (-w) + heading wrap past 0°
  const b = createEmptyFdrFrame();
  b.posX = 200;
  b.posY = 400;
  b.posZ = 500;
  b.quatX = 0;
  b.quatY = 0;
  b.quatZ = 0;
  b.quatW = -1;
  b.headingDeg = 5;
  b.camPosX = 10;
  b.camPosY = 15;
  b.camPosZ = 40;
  b.camQuatX = 0;
  b.camQuatY = 0;
  b.camQuatZ = 0;
  b.camQuatW = -1;
  b.camFov = 74;
  b.throttle = 1.0;
  fdr.record(1.0, b);

  const out = createEmptyFdrFrame();
  const ok = fdr.sampleInto(0.5, out);
  assert.equal(ok, true);
  assert.ok(Math.abs(out.posX - 150) < 1e-4);
  assert.ok(Math.abs(out.posY - 300) < 1e-4);
  assert.ok(Math.abs(out.camPosZ - 35) < 1e-4);
  assert.ok(Math.abs(out.camFov - 68) < 1e-4);
  assert.ok(Math.abs(out.throttle - 0.7) < 1e-4);
  // Heading midpoint between 355° and 5° should be 0° (or 360°), NOT 180°
  assert.ok(out.headingDeg < 0.01 || out.headingDeg > 359.99, `Unexpected wrapped heading: ${out.headingDeg}`);
  // Shortest-arc slerp between (0,0,0,1) and (0,0,0,-1) stays identity magnitude 1
  assert.ok(Math.abs(Math.abs(out.quatW) - 1) < 1e-4);
  assert.ok(Math.abs(Math.abs(out.camQuatW) - 1) < 1e-4);

  // Boundary clamping
  fdr.sampleInto(-10, out);
  assert.equal(out.posX, 100);
  fdr.sampleInto(99, out);
  assert.equal(out.posX, 200);
});

test('advanceReplayCursor steps cleanly across 0.5x / 1x / 2x / 4x speeds and stops or loops at buffer end', () => {
  const step1 = advanceReplayCursor(10, 0.5, 2, 0, 20, false);
  assert.equal(step1.nextCursorSec, 11);
  assert.equal(step1.isPlaying, true);

  const stepEnd = advanceReplayCursor(19.5, 1.0, 4, 0, 20, false);
  assert.equal(stepEnd.nextCursorSec, 20);
  assert.equal(stepEnd.isPlaying, false);

  const stepLoop = advanceReplayCursor(19.5, 1.0, 1, 10, 20, true);
  assert.ok(Math.abs(stepLoop.nextCursorSec - 10.5) < 1e-6);
  assert.equal(stepLoop.isPlaying, true);
});

test('exportTelemetrySeries exports bounded monotonic altitude, speed, and G-force points for Recharts', () => {
  const fdr = new FlightDataRecorder(60, 0.05);
  assert.deepEqual(fdr.exportTelemetrySeries(120), []);

  const frame = createEmptyFdrFrame();
  for (let i = 0; i <= 400; i++) {
    const t = i * 0.1; // 40 seconds
    frame.altitudeMeters = 2000 + i * 5;
    frame.speedKnots = 320 + i * 0.8;
    frame.mach = 0.6 + i * 0.002;
    frame.gForce = 1.0 + Math.sin(i * 0.1) * 2.5;
    frame.throttle = 0.85;
    fdr.record(t, frame);
  }

  const series = fdr.exportTelemetrySeries(100);
  assert.equal(series.length, 100);
  assert.equal(series[0].offsetSec, 0);
  assert.ok(Math.abs(series[series.length - 1].offsetSec - 40) < 0.1);
  assert.equal(series[0].altitudeMeters, 2000);
  assert.equal(series[series.length - 1].altitudeMeters, 4000);
  assert.equal(series[0].throttlePct, 85);

  for (let i = 1; i < series.length; i++) {
    assert.ok(series[i].offsetSec > series[i - 1].offsetSec, 'Offsets must be strictly increasing');
  }
});

test('FlightDataRecorder records and interpolates airDensityRatio, thermal glow, plasma sheath, and RCS thruster commands', () => {
  const fdr = new FlightDataRecorder(60, 0.05);
  const f0 = createEmptyFdrFrame();
  f0.airDensityRatio = 0.02;
  f0.thermalGlowIntensity = 0.2;
  f0.plasmaHeatIntensity = 0.1;
  f0.rcsActive = false;
  f0.rcsPitch = -0.4;
  f0.rcsRoll = 0.2;
  f0.rcsYaw = 0.0;
  fdr.record(0.0, f0);

  const f1 = createEmptyFdrFrame();
  f1.airDensityRatio = 0.004;
  f1.thermalGlowIntensity = 0.8;
  f1.plasmaHeatIntensity = 0.7;
  f1.rcsActive = true;
  f1.rcsPitch = 0.8;
  f1.rcsRoll = -0.6;
  f1.rcsYaw = 0.5;
  fdr.record(1.0, f1);

  const mid = createEmptyFdrFrame();
  assert.equal(fdr.sampleInto(0.6, mid), true);
  assert.ok(Math.abs(mid.airDensityRatio - 0.0104) < 1e-4);
  assert.ok(Math.abs(mid.thermalGlowIntensity - 0.56) < 1e-4);
  assert.ok(Math.abs(mid.plasmaHeatIntensity - 0.46) < 1e-4);
  assert.equal(mid.rcsActive, true);
  assert.ok(Math.abs(mid.rcsPitch - 0.32) < 1e-4);
  assert.ok(Math.abs(mid.rcsRoll - (-0.28)) < 1e-4);
  assert.ok(Math.abs(mid.rcsYaw - 0.30) < 1e-4);
});

