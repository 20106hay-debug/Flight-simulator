import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAircraftMesh } from './fighterJets';
import { disposeAircraftBundle } from './aircraftModelLoader';
import { F16_FRACTURE_NODE_NAMES, validateF16FractureRig } from './f16FractureRig';
import { classifyNodeNameToBreakupPart } from '../physics/softbodyBreakup';

test('F-16C Block 50 exposes all 19 standardized Named Fracture Rig nodes', () => {
  const f16 = buildAircraftMesh('f16', 0);
  const check = validateF16FractureRig(f16.group);
  assert.equal(
    check.valid,
    true,
    `Missing F-16 fracture rig nodes: ${check.missing.join(', ')}`
  );
  assert.equal(check.present.length, F16_FRACTURE_NODE_NAMES.length);
  disposeAircraftBundle(f16);
});

test('F-16 control surfaces, nozzle petals, and intake fan actuate cleanly around local pivots', () => {
  const f16 = buildAircraftMesh('f16', 0);
  const aileronL = f16.group.getObjectByName('aileron_l')!;
  const aileronR = f16.group.getObjectByName('aileron_r')!;
  const flapL = f16.group.getObjectByName('flap_l')!;
  const stabL = f16.group.getObjectByName('stabilator_l')!;
  const rudder = f16.group.getObjectByName('rudder')!;
  const fan = f16.group.getObjectByName('intake_fan')!;
  const initFanRot = fan.rotation.z;

  // Step surfaces with roll, flaps, pitch, and yaw
  for (let i = 0; i < 8; i++) {
    f16.updateExhaust(1.0, 0.85, i * 0.05);
    f16.updateSurfaces(0.6, 0.8, 0.7, 2, false, i * 0.05, 6, false, false, 0.85, false, 0.04);
  }

  assert.ok(aileronL.rotation.x * aileronR.rotation.x < 0, 'Ailerons must deflect asymmetrically on roll');
  assert.ok(Math.abs(flapL.rotation.x) > 0.05, 'Flaps must deflect down when flaps deployed');
  assert.ok(Math.abs(stabL.rotation.x) > 0.05, 'Stabilator must pitch');
  assert.ok(Math.abs(rudder.rotation.y) > 0.05, 'Rudder must deflect on yaw');
  assert.ok(Math.abs(fan.rotation.z - initFanRot) > 0.5, 'Compressor intake_fan must spin with throttle');
  disposeAircraftBundle(f16);
});

test('Breakup classifier maps all F-16 Named Fracture Rig nodes properly', () => {
  assert.equal(classifyNodeNameToBreakupPart('fuselage_rear', 0, 4.5), 'fuselage_aft');
  assert.equal(classifyNodeNameToBreakupPart('wing_l', -2.5, 1.0), 'left_wing');
  assert.equal(classifyNodeNameToBreakupPart('wing_r', 2.5, 1.0), 'right_wing');
  assert.equal(classifyNodeNameToBreakupPart('stabilator_l', -1.5, 5.8), 'left_tail');
  assert.equal(classifyNodeNameToBreakupPart('stabilator_r', 1.5, 5.8), 'right_tail');
  assert.equal(classifyNodeNameToBreakupPart('rudder', 0, 6.2), 'vtail_left');
  assert.equal(classifyNodeNameToBreakupPart('nozzle_petals', 0, 6.9), 'engine_center');
  assert.equal(classifyNodeNameToBreakupPart('landing_gear_nose', 0, -3.9), 'gear');
  assert.equal(classifyNodeNameToBreakupPart('landing_gear_l', -1.35, 1.25), 'gear');
  assert.equal(classifyNodeNameToBreakupPart('landing_gear_r', 1.35, 1.25), 'gear');
  // Core cockpit & front fuselage remain protected
  assert.equal(classifyNodeNameToBreakupPart('fuselage_front', 0, -4.2), null);
  assert.equal(classifyNodeNameToBreakupPart('canopy_glass', 0, -2.3), null);
  assert.equal(classifyNodeNameToBreakupPart('ejection_seat', 0, -2.2), null);
});
