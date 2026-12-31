import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialSoftbodyDamageState,
  evaluateSoftbodyImpact,
  computeSoftbodyVertexDisplacement,
  stepDebrisFragment,
  computeBreakupAeroBias,
  classifyNodeNameToBreakupPart,
  getSoftbodyQualityBudget,
  buildPaperDollSnapshot,
  type DebrisKinematicsState,
} from './softbodyBreakup';

test('vertex denting pushes inward smoothly within maxDentM and avoids NaN', () => {
  const rest = { x: 0, y: 0, z: 0 };
  const hit = { x: 0, y: 0, z: 0 };
  const normal = { x: 0, y: 1, z: 0 };

  const dented = computeSoftbodyVertexDisplacement({
    restPos: rest,
    currentPos: rest,
    hitPos: hit,
    hitNormal: normal,
    radiusM: 2.0,
    strengthM: 0.2,
    maxDentM: 0.35,
  });
  assert.ok(Number.isFinite(dented.x) && Number.isFinite(dented.y) && Number.isFinite(dented.z));
  assert.ok(dented.y < 0, 'vertex should push inward along -normal');

  // Repeated violent impacts must never exceed maxDentM from restPos
  let cur = dented;
  for (let i = 0; i < 12; i++) {
    cur = computeSoftbodyVertexDisplacement({
      restPos: rest,
      currentPos: cur,
      hitPos: hit,
      hitNormal: normal,
      radiusM: 2.0,
      strengthM: 0.32,
      maxDentM: 0.35,
    });
  }
  const totalDist = Math.hypot(cur.x - rest.x, cur.y - rest.y, cur.z - rest.z);
  assert.ok(totalDist <= 0.3501, `total displacement ${totalDist} exceeded maxDentM`);

  // Outside radius remains untouched
  const far = { x: 5, y: 0, z: 0 };
  const untouched = computeSoftbodyVertexDisplacement({
    restPos: far,
    currentPos: far,
    hitPos: hit,
    hitNormal: normal,
    radiusM: 2.0,
    strengthM: 0.25,
    maxDentM: 0.35,
  });
  assert.deepEqual(untouched, far);
});

test('two-stage damage: light impact dents only, repeated or heavy impact detaches part', () => {
  const state = createInitialSoftbodyDamageState();
  const avail = ['left_wing', 'right_wing', 'left_tail', 'right_tail', 'engine_left', 'gear'] as const;

  const light = evaluateSoftbodyImpact(state, {
    localPoint: { x: -3.5, y: 0, z: 0.5 },
    localNormal: { x: 0, y: 1, z: 0 },
    impactSpeedMs: 6.0,
    partHint: 'wing',
    availableParts: avail,
  });
  assert.equal(light.severity, 'dent');
  assert.equal(light.primaryPartId, 'left_wing');
  assert.equal(light.newlyDetached.length, 0);
  assert.equal(state.parts.left_wing.detached, false);
  assert.ok(state.parts.left_wing.dentLevel > 0);

  // Follow-up medium-heavy hits accumulate past breakImpulseThreshold -> detach
  const breakHit = evaluateSoftbodyImpact(state, {
    localPoint: { x: -3.5, y: 0, z: 0.5 },
    localNormal: { x: 0, y: 1, z: 0 },
    impactSpeedMs: 12.2,
    partHint: 'wing',
    availableParts: avail,
  });
  assert.equal(breakHit.severity, 'breakup');
  assert.ok(breakHit.newlyDetached.includes('left_wing'));
  assert.equal(state.parts.left_wing.detached, true);

  // Hitting an already-detached wing must not detach it a second time
  const repeat = evaluateSoftbodyImpact(state, {
    localPoint: { x: -3.5, y: 0, z: 0.5 },
    localNormal: { x: 0, y: 1, z: 0 },
    impactSpeedMs: 14.0,
    partHint: 'left_wing',
    availableParts: avail,
  });
  assert.equal(repeat.newlyDetached.includes('left_wing'), false);
  assert.equal(state.detachedCount, 1);
});

test('single heavy crash immediately detaches wing/engine and induces bounded aero bias', () => {
  const state = createInitialSoftbodyDamageState();
  const res = evaluateSoftbodyImpact(state, {
    localPoint: { x: 3.4, y: 0, z: 0.2 },
    localNormal: { x: 0, y: 1, z: 0 },
    impactSpeedMs: 22.0,
    partHint: 'right_wing',
    availableParts: ['left_wing', 'right_wing', 'engine_right', 'gear'],
  });
  assert.equal(res.severity, 'breakup');
  assert.ok(res.newlyDetached.includes('right_wing'));

  const bias = computeBreakupAeroBias(state);
  assert.ok(bias.rollBias > 0.5, 'losing right wing should introduce strong positive roll bias');
  assert.ok(bias.liftScale < 0.6 && bias.liftScale >= 0.0, `expected severe lift loss, got ${bias.liftScale}`);
  assert.ok(bias.thrustScale <= 1.0 && bias.thrustScale >= 0.0);
  assert.ok(bias.controlScale < 0.75 && bias.controlScale >= 0.06);
  assert.ok(bias.detachedLabels.length >= 1);

  // Reset simulates Repair -> exact identity restored
  const repaired = createInitialSoftbodyDamageState();
  const repairedBias = computeBreakupAeroBias(repaired);
  assert.equal(repairedBias.rollBias, 0);
  assert.equal(repairedBias.yawBias, 0);
  assert.equal(repairedBias.liftScale, 1);
  assert.equal(repairedBias.thrustScale, 1);
  assert.equal(repairedBias.controlScale, 1);
  assert.equal(repairedBias.pitchStabilityScale, 1);
  assert.equal(repairedBias.yawStabilityScale, 1);
  assert.equal(repairedBias.forcedStallTumble, false);
  assert.equal(repairedBias.gearDisabled, false);
  assert.equal(repairedBias.detachedLabels.length, 0);
});

test('rigid-body debris falls, bounces on ground, applies friction, and never clips below surface', () => {
  const frag: DebrisKinematicsState = {
    pos: { x: 0, y: 5.0, z: 0 },
    vel: { x: 18, y: 2, z: -6 },
    rotEuler: { x: 0, y: 0, z: 0 },
    angVel: { x: 2.5, y: -1.2, z: 1.8 },
    radiusM: 0.6,
    ageSec: 0,
    onGround: false,
    bounceCount: 0,
    isEngineOrFuel: true,
  };

  for (let i = 0; i < 360; i++) {
    stepDebrisFragment(frag, 0.016, 1.0, false);
    assert.ok(frag.pos.y >= 1.6 - 1e-6, `fragment clipped below surface: ${frag.pos.y}`);
    assert.ok(
      Number.isFinite(frag.pos.x) && Number.isFinite(frag.pos.y) && Number.isFinite(frag.pos.z)
    );
  }
  assert.ok(frag.bounceCount >= 1, 'falling fragment should bounce at least once');
  assert.ok(Math.hypot(frag.vel.x, frag.vel.z) < 18, 'friction and drag should slow sliding');
});

test('node classification preserves cockpit/fuselage and maps wings, tails, engines, gear', () => {
  assert.equal(classifyNodeNameToBreakupPart('cockpit_interior_details', 0, -4.5), null);
  assert.equal(classifyNodeNameToBreakupPart('a350_fuselage', 0, 0), null);
  assert.equal(classifyNodeNameToBreakupPart('f14_canopy_group', 0, -4.0), null);
  assert.equal(classifyNodeNameToBreakupPart('a10_wing_left', -4.8, -0.3), 'left_wing');
  assert.equal(classifyNodeNameToBreakupPart('f14_swing_wing_right', 2.5, -0.3), 'right_wing');
  assert.equal(classifyNodeNameToBreakupPart('horizontal_stabilator_left', -2.0, 6.7), 'left_tail');
  assert.equal(classifyNodeNameToBreakupPart('f22_vtail_right', 1.4, 4.5), 'vtail_right');
  assert.equal(classifyNodeNameToBreakupPart('a350_trent_xwb_left', -9.6, -4.2), 'engine_left');
  assert.equal(classifyNodeNameToBreakupPart('exhaust_nozzle_assembly_0', 0, 7.5), 'engine_center');
  assert.equal(classifyNodeNameToBreakupPart('landing_gear', 0, 0), 'gear');
  assert.equal(classifyNodeNameToBreakupPart('x15_qball_nose', 0, -6.6), 'nose');
});

test('quality tier budgets scale monotonically LOW < MED < HIGH', () => {
  const low = getSoftbodyQualityBudget('LOW');
  const med = getSoftbodyQualityBudget('MED');
  const high = getSoftbodyQualityBudget('HIGH');

  assert.ok(low.maxDebris < med.maxDebris && med.maxDebris < high.maxDebris);
  assert.ok(low.particleDensity < med.particleDensity && med.particleDensity < high.particleDensity);
  assert.ok(
    low.maxDeformVerticesPerHit < med.maxDeformVerticesPerHit &&
      med.maxDeformVerticesPerHit < high.maxDeformVerticesPerHit
  );
});

test('severe head-on/fuselage crash splits mid-fuselage, cuts lift & thrust to 0, and triggers forced tumble', () => {
  const state = createInitialSoftbodyDamageState();
  const res = evaluateSoftbodyImpact(state, {
    localPoint: { x: 0, y: -0.2, z: -4.5 },
    localNormal: { x: 0, y: 0.4, z: 1 },
    impactSpeedMs: 28.0,
    partHint: 'fuselage',
    availableParts: ['nose', 'left_wing', 'right_wing', 'left_tail', 'right_tail', 'fuselage_aft'],
  });
  assert.equal(res.severity, 'breakup');
  assert.ok(res.newlyDetached.includes('fuselage_aft'), `expected fuselage_aft split, got ${res.newlyDetached}`);
  assert.equal(state.parts.fuselage_aft.detached, true);

  const bias = computeBreakupAeroBias(state);
  assert.equal(bias.fuselageSplit, true);
  assert.equal(bias.liftScale, 0, 'severed fuselage must have 0 lift');
  assert.equal(bias.thrustScale, 0, 'severed fuselage must flame out (0 thrust)');
  assert.ok(bias.controlScale <= 0.1, `expected near-zero control authority, got ${bias.controlScale}`);
  assert.ok(bias.pitchStabilityScale <= 0.1);
  assert.ok(bias.yawStabilityScale <= 0.1);
  assert.equal(bias.forcedStallTumble, true);
  assert.ok(bias.extraDragDelta >= 0.35);

  // Explicit node classification accepts aft fuselage segments while preserving front cockpit/fuselage
  assert.equal(classifyNodeNameToBreakupPart('fuselage_aft', 0, 2.5), 'fuselage_aft');
  assert.equal(classifyNodeNameToBreakupPart('rear_fuselage_section', 0, 3.0), 'fuselage_aft');
  assert.equal(classifyNodeNameToBreakupPart('main_fuselage', 0, 0), null);
});

test('losing both wings drops lift to 0 and triggers forced stall tumble even with fuselage intact', () => {
  const state = createInitialSoftbodyDamageState();
  state.parts.left_wing.detached = true;
  state.parts.right_wing.detached = true;
  state.detachedCount = 2;

  const bias = computeBreakupAeroBias(state);
  assert.equal(bias.bothWingsLost, true);
  assert.equal(bias.fuselageSplit, false);
  assert.equal(bias.liftScale, 0);
  assert.equal(bias.forcedStallTumble, true);
  assert.ok(Math.abs(bias.rollBias) >= 0.5);
  assert.ok(bias.pitchBias <= -0.5);
});

test('paper-doll snapshot matches lift/thrust loss, roll imbalance direction, and destroyed flag', () => {
  const intact = createInitialSoftbodyDamageState();
  const intactDoll = buildPaperDollSnapshot(intact);
  assert.equal(intactDoll.leftWing, 'intact');
  assert.equal(intactDoll.rightWing, 'intact');
  assert.equal(intactDoll.fuselage, 'intact');
  assert.equal(intactDoll.liftPct, 100);
  assert.equal(intactDoll.thrustPct, 100);
  assert.equal(intactDoll.healthPct, 100);
  assert.equal(intactDoll.rollDir, null);
  assert.equal(intactDoll.isDestroyed, false);

  const leftLoss = createInitialSoftbodyDamageState();
  evaluateSoftbodyImpact(leftLoss, {
    localPoint: { x: -3.4, y: 0, z: 0.2 },
    localNormal: { x: 0, y: 1, z: 0 },
    impactSpeedMs: 24,
    partHint: 'left_wing',
    availableParts: ['left_wing', 'right_wing', 'fuselage_aft'],
  });
  const leftDoll = buildPaperDollSnapshot(leftLoss);
  assert.equal(leftDoll.leftWing, 'detached');
  assert.equal(leftDoll.rightWing, 'intact');
  assert.equal(leftDoll.rollDir, 'L');
  assert.ok(leftDoll.liftPct < 60);

  const rightLoss = createInitialSoftbodyDamageState();
  evaluateSoftbodyImpact(rightLoss, {
    localPoint: { x: 3.4, y: 0, z: 0.2 },
    localNormal: { x: 0, y: 1, z: 0 },
    impactSpeedMs: 24,
    partHint: 'right_wing',
    availableParts: ['left_wing', 'right_wing', 'fuselage_aft'],
  });
  const rightDoll = buildPaperDollSnapshot(rightLoss);
  assert.equal(rightDoll.rightWing, 'detached');
  assert.equal(rightDoll.leftWing, 'intact');
  assert.equal(rightDoll.rollDir, 'R');
  assert.ok(rightDoll.liftPct < 60);

  const split = createInitialSoftbodyDamageState();
  evaluateSoftbodyImpact(split, {
    localPoint: { x: 0, y: 0, z: -4.2 },
    localNormal: { x: 0, y: 0.3, z: 1 },
    impactSpeedMs: 30,
    partHint: 'fuselage',
    availableParts: ['nose', 'left_wing', 'right_wing', 'fuselage_aft'],
  });
  const splitDoll = buildPaperDollSnapshot(split);
  assert.equal(splitDoll.fuselage, 'detached');
  assert.equal(splitDoll.liftPct, 0);
  assert.equal(splitDoll.thrustPct, 0);
  assert.equal(splitDoll.isDestroyed, true);
});


