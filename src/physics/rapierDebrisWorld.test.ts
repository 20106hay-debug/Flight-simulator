import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RapierDebrisWorld,
  getRapierQualityBudget,
} from './rapierDebrisWorld';
import { createInitialSoftbodyDamageState } from './softbodyBreakup';
import type { DebrisKinematicsState } from './softbodyBreakup';

test('Rapier quality budgets scale monotonically LOW < MED < HIGH', () => {
  const low = getRapierQualityBudget('LOW');
  const med = getRapierQualityBudget('MED');
  const high = getRapierQualityBudget('HIGH');

  assert.ok(low.maxSubsteps < med.maxSubsteps && med.maxSubsteps < high.maxSubsteps);
  assert.ok(low.maxDebrisBodies < med.maxDebrisBodies && med.maxDebrisBodies < high.maxDebrisBodies);
  assert.ok(low.maxJointPanels < med.maxJointPanels && med.maxJointPanels < high.maxJointPanels);
  assert.ok(low.fixedDt >= med.fixedDt && med.fixedDt >= high.fixedDt);
});

test('RapierDebrisWorld lazy-inits, bounces debris above ground, drives revolute panel joints, clears cleanly, and frees WASM', async () => {
  const world = new RapierDebrisWorld();
  assert.equal(world.isReady(), false);
  assert.equal(world.getDiagnostics().worldActive, false);

  const ok = await world.activate();
  assert.equal(ok, true);
  assert.equal(world.isReady(), true);
  assert.equal(world.getDiagnostics().engine, 'rapier3d');
  assert.equal(world.getDiagnostics().worldActive, true);

  world.setQualityLevel('HIGH');
  world.syncGroundHeight(12, false);

  const spawned = world.spawnDebrisBody({
    id: 101,
    pos: { x: 0, y: 18, z: 0 },
    vel: { x: 14, y: 2, z: -4 },
    rotEuler: { x: 0.1, y: 0.2, z: -0.1 },
    angVel: { x: 2, y: -1, z: 1.5 },
    radiusM: 0.85,
    isWater: false,
    isEngineOrFuel: true,
  });
  assert.equal(spawned, true);

  const panelOk = world.spawnPanelJoint({
    id: 201,
    axis: 'x',
    baseOpenAngle: 0.65,
    flutterAmp: 0.22,
    flutterPhase: 0,
    halfWidthM: 0.4,
    halfLengthM: 0.55,
  });
  assert.equal(panelOk, true);

  const diagMid = world.getDiagnostics();
  assert.equal(diagMid.debrisCount, 1);
  assert.equal(diagMid.panelJointCount, 1);
  assert.equal(diagMid.jointCount, 1);

  const kin: DebrisKinematicsState = {
    pos: { x: 0, y: 18, z: 0 },
    vel: { x: 14, y: 2, z: -4 },
    rotEuler: { x: 0, y: 0, z: 0 },
    angVel: { x: 0, y: 0, z: 0 },
    radiusM: 0.85,
    ageSec: 0,
    onGround: false,
    bounceCount: 0,
    isEngineOrFuel: true,
  };

  for (let i = 0; i < 180; i++) {
    world.step(0.016, 120);
    world.syncDebrisKinematics(101, kin);
    assert.ok(Number.isFinite(kin.pos.x) && Number.isFinite(kin.pos.y) && Number.isFinite(kin.pos.z));
    assert.ok(kin.pos.y >= 12.19, `debris clipped below terrain height: ${kin.pos.y}`);
  }
  const angle = world.getPanelJointAngle(201);
  assert.ok(angle !== null && Number.isFinite(angle) && Math.abs(angle) > 0.05, `panel joint did not flutter: ${angle}`);
  assert.ok(kin.pos.x > 5, 'debris should travel horizontally with momentum');

  // Verify Repair / clearAll removes every temporary body and joint
  world.clearAll();
  const diagCleared = world.getDiagnostics();
  assert.equal(diagCleared.debrisCount, 0);
  assert.equal(diagCleared.panelJointCount, 0);
  assert.equal(diagCleared.jointCount, 0);
  // Only ground slab body remains while mode is still ON
  assert.equal(diagCleared.bodyCount, 1);

  // Verify NaN inputs never break simulation
  world.spawnDebrisBody({
    id: 102,
    pos: { x: Number.NaN, y: Number.POSITIVE_INFINITY, z: 0 },
    vel: { x: Number.NaN, y: 0, z: Number.NEGATIVE_INFINITY },
    rotEuler: { x: 0, y: 0, z: 0 },
    angVel: { x: 0, y: 0, z: 0 },
    radiusM: 0.7,
    isWater: true,
    isEngineOrFuel: false,
  });
  world.step(0.016, Number.NaN);
  world.syncDebrisKinematics(102, kin);
  assert.ok(Number.isFinite(kin.pos.x) && Number.isFinite(kin.pos.y) && Number.isFinite(kin.pos.z));

  // Verify deactivate/dispose frees world completely
  world.deactivate();
  const diagOff = world.getDiagnostics();
  assert.equal(diagOff.worldActive, false);
  assert.equal(diagOff.bodyCount, 0);
  assert.equal(diagOff.jointCount, 0);

  world.dispose();
  assert.equal(createInitialSoftbodyDamageState().airframeHealthPct, 100);
});
