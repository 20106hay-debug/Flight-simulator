import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createProceduralTerrainSampler,
  getProceduralQualityBudget,
  getRunwaySpecForSeed,
  resolveTerrainImpactDepenetration,
  sanitizeProceduralSeed,
} from './proceduralTerrain';

test('procedural terrain sampler is deterministic per seed and distinct across seeds', () => {
  const a1 = createProceduralTerrainSampler('ALPHA-101');
  const a2 = createProceduralTerrainSampler('ALPHA-101');
  const b = createProceduralTerrainSampler('BRAVO-202');

  let diffCount = 0;
  for (let x = -6000; x <= 6000; x += 1500) {
    for (let z = -6000; z <= 6000; z += 1500) {
      const ha1 = a1.getTerrainHeight(x, z);
      const ha2 = a2.getTerrainHeight(x, z);
      const hb = b.getTerrainHeight(x, z);
      assert.equal(ha1, ha2, `same seed must match at (${x}, ${z})`);
      assert.ok(Number.isFinite(ha1) && Number.isFinite(hb));
      if (Math.abs(ha1 - hb) > 1.0) diffCount++;
    }
  }
  assert.ok(diffCount > 20, `different seeds should diverge meaningfully (diffCount=${diffCount})`);
});

test('runway platform is perfectly flat with upward unit normal', () => {
  const sampler = createProceduralTerrainSampler('RUNWAY-TEST-7');
  const rw = getRunwaySpecForSeed('RUNWAY-TEST-7');
  assert.ok(rw.elevationM >= 12);

  const cosH = Math.cos(rw.headingRad);
  const sinH = Math.sin(rw.headingRad);

  for (const localZ of [-1100, -500, 0, 500, 1100]) {
    for (const localX of [-25, 0, 25]) {
      const wx = rw.centerX + localX * cosH - localZ * sinH;
      const wz = rw.centerZ + localX * sinH + localZ * cosH;
      const h = sampler.getTerrainHeight(wx, wz);
      const n = sampler.getTerrainNormal(wx, wz);
      assert.ok(Math.abs(h - rw.elevationM) < 1e-4, `runway deck height ${h} != ${rw.elevationM}`);
      assert.ok(Math.abs(n.x) < 1e-3 && Math.abs(n.y - 1) < 1e-3 && Math.abs(n.z) < 1e-3);
    }
  }
});

test('terrain generates both ocean basins and alpine ridges with no NaN/Infinity', () => {
  const sampler = createProceduralTerrainSampler('PEAKS-AND-SEA');
  let minH = Infinity;
  let maxH = -Infinity;

  for (let x = -18000; x <= 18000; x += 600) {
    for (let z = -18000; z <= 18000; z += 600) {
      const h = sampler.getTerrainHeight(x, z);
      const n = sampler.getTerrainNormal(x, z);
      assert.ok(Number.isFinite(h), `height NaN/Inf at ${x},${z}`);
      assert.ok(Number.isFinite(n.x) && Number.isFinite(n.y) && Number.isFinite(n.z));
      const len = Math.hypot(n.x, n.y, n.z);
      assert.ok(Math.abs(len - 1) < 1e-3, `normal length must be unit: ${len}`);
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  }

  assert.ok(minH <= 0, `expected ocean/water below 0m, got minH=${minH}`);
  assert.ok(maxH >= 250, `expected alpine ridges >= 250m, got maxH=${maxH}`);
});

test('sanitizeProceduralSeed trims whitespace and falls back when empty', () => {
  assert.equal(sanitizeProceduralSeed('  my seed  '), 'my-seed');
  assert.ok(sanitizeProceduralSeed('   ').length > 0);
});

test('quality budget scales monotonically from LOW to HIGH', () => {
  const low = getProceduralQualityBudget('LOW');
  const med = getProceduralQualityBudget('MED');
  const high = getProceduralQualityBudget('HIGH');

  assert.ok(low.viewRadiusChunks < med.viewRadiusChunks);
  assert.ok(med.viewRadiusChunks < high.viewRadiusChunks);
  assert.ok(low.gridSegments < med.gridSegments);
  assert.ok(med.gridSegments < high.gridSegments);
  assert.ok(low.maxActiveChunks < med.maxActiveChunks);
  assert.ok(med.maxActiveChunks < high.maxActiveChunks);
});

test('swept sub-stepped depenetration prevents supersonic dive tunneling', () => {
  const sampler = createProceduralTerrainSampler('TUNNEL-GUARD');
  const rw = sampler.runway;
  const surfaceH = rw.elevationM;

  // Aircraft dives 600 m/s in a single 0.2s frame straight through the runway deck (120m drop).
  const result = resolveTerrainImpactDepenetration({
    prevPos: { x: 0, y: surfaceH + 40, z: 0 },
    currPos: { x: 0, y: surfaceH - 80, z: 0 },
    velocity: { x: 0, y: -600, z: 0 },
    supportClearanceM: 2.2,
    maxSubSteps: 24,
    query: sampler,
  });

  assert.equal(result.collided, true);
  assert.equal(result.wasSubStepped, true);
  assert.ok(result.correctedPos.y >= surfaceH + 2.2 - 1e-4, 'must stay above runway deck');
  assert.ok(result.closingSpeedMs > 500);
});

test('swept sub-stepped depenetration catches narrow vertical ridge crossed mid-frame', () => {
  const ridgeQuery = {
    getTerrainHeight(x: number, _z: number) {
      return Math.abs(x) < 12 ? 300 : 10;
    },
    getTerrainNormal(_x: number, _z: number) {
      return { x: 0, y: 1, z: 0 };
    },
  };

  // Start and end points are both outside the ridge horizontally, at y=150 (above 10m ground, below 300m ridge).
  const result = resolveTerrainImpactDepenetration({
    prevPos: { x: -45, y: 150, z: 0 },
    currPos: { x: 45, y: 150, z: 0 },
    velocity: { x: 900, y: 0, z: 0 },
    supportClearanceM: 2.0,
    maxSubSteps: 24,
    query: ridgeQuery,
  });

  assert.equal(result.collided, true);
  assert.equal(result.clampedFromTunnel, true);
  assert.ok(result.correctedPos.y >= 302, `expected ridge crest clamp >= 302m, got ${result.correctedPos.y}`);
});
