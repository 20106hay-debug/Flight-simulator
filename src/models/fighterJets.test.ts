import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  AIRCRAFT_REGISTRY,
  HeatDistortionShader,
  PlasmaSheathShader,
  buildAircraftMesh,
  computeAfterburnerRingParams,
  computeF22TvcPaddleAngles,
  computeGearDoorOpenFraction,
  computeHeatDistortionIntensity,
  computeLeadingEdgeFlapAngle,
  computeNozzlePetalPitch,
  computePlasmaHeatIntensity,
  computeSequentialGearDoorFraction,
  computeSu57LevconAngle,
  computeSu57TvcNozzleAngles,
  computeTerrainPlumeDeflection,
  computeF14WingSweepRad,
  createHeatDistortionMaterial,
  createRealisticExhaustSystem,
  getAircraftAeroGeometry,
} from './fighterJets';
import { isPointInsideA350Fuselage } from './a350Airliner';
import { createAnimatedLandingGear } from './jetShared';
import {
  AIRCRAFT_CONFIGS,
  computeGearTireDropProfile,
  computeTailstrikePitchLimitRad,
  getAircraftProfile,
  getHudThemeForAircraft,
} from '../data/aircraftConfigs';
import { createDarkstarThermalBumpTexture, createDarkstarThermalRoughnessTexture } from './sr72Darkstar';
import {
  X15_THERMAL_PART,
  computeX15StagnationHeatFlux,
  computeX15ThermalColorAndEmissive,
  computeX15VacuumPlumeParams,
} from './x15RocketPlane';

test('computeHeatDistortionIntensity scales monotonically with throttle percentage and boosts in afterburner', () => {
  const idle = computeHeatDistortionIntensity(0.0, 0.0);
  const approach = computeHeatDistortionIntensity(0.45, 0.25);
  const mil = computeHeatDistortionIntensity(0.72, 0.6);
  const afterburner = computeHeatDistortionIntensity(1.0, 1.1);

  assert.ok(idle > 0.05 && idle < 0.2, `Idle shimmer expected subtle (~0.12), got ${idle}`);
  assert.ok(approach > idle, 'Approach throttle should produce stronger heat haze than idle');
  assert.ok(mil > approach, 'MIL power should produce stronger heat haze than approach');
  assert.ok(afterburner > mil + 0.25, 'Afterburner (>72%) should surge heat distortion intensity');
  assert.ok(afterburner <= 1.15, `Intensity should clamp cleanly <= 1.15, got ${afterburner}`);

  // Safety clamps for out-of-range / NaN inputs
  assert.equal(computeHeatDistortionIntensity(-0.5, 0), idle);
  assert.equal(computeHeatDistortionIntensity(Number.NaN, Number.NaN), idle);
});

test('computeAfterburnerRingParams activates strictly at throttle > 0.85 and grows diameter and brightness', () => {
  const atThreshold = computeAfterburnerRingParams(0.85);
  assert.equal(atThreshold.active, false);
  assert.equal(atThreshold.brightness, 0);
  assert.equal(atThreshold.diameterScale, 1.0);

  const subMil = computeAfterburnerRingParams(0.70);
  assert.equal(subMil.active, false);
  assert.equal(subMil.brightness, 0);
  assert.equal(subMil.diameterScale, 1.0);

  const partialAb = computeAfterburnerRingParams(0.92);
  const fullAb = computeAfterburnerRingParams(1.0);
  assert.equal(partialAb.active, true);
  assert.equal(fullAb.active, true);
  assert.ok(partialAb.brightness > 0 && fullAb.brightness > partialAb.brightness);
  assert.ok(partialAb.diameterScale > 1.0 && fullAb.diameterScale > partialAb.diameterScale);
  assert.equal(fullAb.brightness, 1);
  assert.equal(fullAb.diameterScale, 1.42);
});

test('HeatDistortionShader & createHeatDistortionMaterial configure independent ShaderMaterial uniforms', () => {
  assert.ok(HeatDistortionShader.vertexShader.includes('uIntensity'));
  assert.ok(HeatDistortionShader.vertexShader.includes('uAbRingDiameterScale'));
  assert.ok(HeatDistortionShader.fragmentShader.includes('uIntensity'));
  assert.ok(HeatDistortionShader.fragmentShader.includes('uThrottle'));
  assert.ok(HeatDistortionShader.fragmentShader.includes('uAbRingBrightness'));

  const matA = createHeatDistortionMaterial('#fdba74', '#bae6fd');
  const matB = createHeatDistortionMaterial('#7dd3fc', '#e0f2fe');

  assert.ok(matA instanceof THREE.ShaderMaterial);
  assert.equal(matA.transparent, true);
  assert.equal(matA.depthWrite, false);

  matA.uniforms.uIntensity.value = 0.99;
  assert.notEqual(
    matB.uniforms.uIntensity.value,
    matA.uniforms.uIntensity.value,
    'Twin nozzles must have isolated cloned uniforms'
  );
});

test('createRealisticExhaustSystem updates HeatDistortionShader uniforms & afterburner ring diameter dynamically from throttle', () => {
  const parent = new THREE.Group();
  const exhaust = createRealisticExhaustSystem(parent, [
    { position: new THREE.Vector3(-0.65, 0, 4.35), radius: 0.28, length: 2.4 },
    { position: new THREE.Vector3(0.65, 0, 4.35), radius: 0.28, length: 2.4 },
  ]);

  assert.equal(exhaust.heatHazeMeshes.length, 2, 'Twin-engine exhaust should create 2 heat haze meshes');

  // Idle check
  exhaust.update(0.05, 0.0, 1.0);
  const idleMat = exhaust.heatHazeMeshes[0].material as THREE.ShaderMaterial;
  const idleIntensity = idleMat.uniforms.uIntensity.value as number;
  const idleLengthScale = exhaust.heatHazeMeshes[0].scale.z;
  assert.equal(exhaust.heatHazeMeshes[0].visible, true);
  assert.equal(idleMat.uniforms.uTime.value, 1.0);
  assert.equal(idleMat.uniforms.uThrottle.value, 0.05);
  assert.equal(idleMat.uniforms.uAbRingBrightness.value, 0);

  // 85% threshold check (ring strictly inactive)
  exhaust.update(0.85, 0.85, 1.5);
  const thresholdDiam = exhaust.heatHazeMeshes[0].scale.x;
  assert.equal(idleMat.uniforms.uAbRingBrightness.value, 0);
  assert.equal(idleMat.uniforms.uAbRingDiameterScale.value, 1.0);

  // Full Afterburner check (> 0.85 activates and expands diameter & brightness)
  exhaust.update(1.0, 1.05, 2.5);
  const abIntensity = idleMat.uniforms.uIntensity.value as number;
  const abLengthScale = exhaust.heatHazeMeshes[0].scale.z;
  const abDiam = exhaust.heatHazeMeshes[0].scale.x;

  assert.ok(abIntensity > idleIntensity * 4.0, 'AB heat distortion intensity must strongly exceed idle');
  assert.ok(abLengthScale > idleLengthScale * 2.0, 'AB heat haze plume length must expand downstream');
  assert.ok(abDiam > thresholdDiam * 1.25, 'AB heat haze ring diameter must expand sharply above 85% throttle');
  assert.equal(idleMat.uniforms.uTime.value, 2.5);
  assert.equal(idleMat.uniforms.uThrottle.value, 1.0);
  assert.equal(idleMat.uniforms.uMach.value, 1.05);
  assert.equal(idleMat.uniforms.uAbRingBrightness.value, 1.0);
  assert.equal(idleMat.uniforms.uAbRingDiameterScale.value, 1.42);
});

test('SR-72 Darkstar registry metadata and 24m composite waverider mesh assemble cleanly', () => {
  const darkstarCfg = AIRCRAFT_REGISTRY.find((a) => a.id === 'darkstar');
  assert.ok(darkstarCfg, 'SR-72 Darkstar should be registered');
  assert.equal(darkstarCfg.unlocked, true);
  assert.equal(darkstarCfg.externalModelUrl, 'https://www.meshy.ai/s/RqfSko');

  const bundle = buildAircraftMesh('darkstar', 0);
  assert.ok(bundle.group.children.length >= 12, 'Darkstar should be a rich composite multi-part group');
  assert.equal(bundle.heatHazeMeshes.length, 2, 'Darkstar should feature twin scramjet heat haze plumes');
  assert.equal(bundle.afterburnerFlames.length, 4, 'Darkstar should feature twin plasma afterburners (outer + core)');

  bundle.updateGear(1, 0, 0, 0.25);
  bundle.updateSurfaces(0.8, 0, 0, 0, true, 1.0);
  bundle.group.updateMatrixWorld(true);
  const airframeBox = new THREE.Box3();
  const excludedSet = new Set<THREE.Object3D>([bundle.gearGroup]);
  for (const h of bundle.heatHazeMeshes) {
    if (h.parent) excludedSet.add(h.parent);
  }
  for (const child of bundle.group.children) {
    if (!excludedSet.has(child) && !(child instanceof THREE.Light) && child.visible) {
      airframeBox.expandByObject(child);
    }
  }
  const airframeSize = new THREE.Vector3();
  airframeBox.getSize(airframeSize);
  assert.ok(
    airframeSize.z > 20 && airframeSize.z < 28,
    `Darkstar airframe length should be ~24m scale (got ${airframeSize.z.toFixed(2)}m)`
  );
  assert.ok(
    airframeSize.x > 12 && airframeSize.x < 16,
    `Darkstar wingspan should be ~14m scale (got ${airframeSize.x.toFixed(2)}m)`
  );
  bundle.updateExhaust(1.0, 3.2, 2.0);
});

test('computeNozzlePetalPitch & computeGearDoorOpenFraction animate mechanical actuators across throttle and gear cycles', () => {
  const idlePetal = computeNozzlePetalPitch(0);
  const milPetal = computeNozzlePetalPitch(0.72);
  const abPetal = computeNozzlePetalPitch(1.0);
  assert.ok(idlePetal < milPetal, 'Petals converge tighter at idle than at MIL');
  assert.ok(abPetal > milPetal + 0.1, 'Petals flare open noticeably in afterburner');
  assert.equal(computeNozzlePetalPitch(Number.NaN), idlePetal);

  assert.equal(computeGearDoorOpenFraction(0), 0);
  assert.ok(computeGearDoorOpenFraction(0.17) > 0.45 && computeGearDoorOpenFraction(0.17) < 0.55);
  assert.equal(computeGearDoorOpenFraction(0.34), 1);
  assert.equal(computeGearDoorOpenFraction(1.0), 1);
});

test('upgraded F-16, F-22, Su-57, and A-10 multi-part assemblies include detailed cockpits, intakes, nozzles, and gear', () => {
  for (const id of ['f16', 'f22', 'su57', 'a10'] as const) {
    const bundle = buildAircraftMesh(id, 0);
    assert.ok(bundle.group.children.length >= 16, `${id} should assemble rich multi-part subassemblies`);
    assert.ok(bundle.heatHazeMeshes.length >= 1);
    bundle.updateGear(1.0, 0.25, 0.3, 0.1);
    bundle.updateExhaust(0.95, 1.1, 2.0);
    bundle.updateSurfaces(0.4, 0.5, -0.3, 2, true, 1.5);
    bundle.setCockpitMode(true);
    bundle.setCockpitMode(false);
    assert.equal(bundle.gearGroup.visible, true);
  }
});

test('F-16C Block 50 features Have Glass V primary scheme, InstancedMesh F110 nozzle petals, LEF AoA schedule, and LEX offsets', () => {
  const f16 = AIRCRAFT_REGISTRY[0];
  assert.equal(f16.id, 'f16');
  assert.ok(f16.paintSchemes[0].name.includes('Have Glass V'), `Expected Have Glass V primary scheme, got ${f16.paintSchemes[0].name}`);
  assert.equal(f16.paintSchemes[0].hullColor, '#4c545e');
  assert.equal(f16.paintSchemes[0].canopyColor, '#d9a441');

  const bundle = buildAircraftMesh('f16', 0);
  const primaryPetals = bundle.group.getObjectByName('f110_nozzle_primary_petals');
  assert.ok(primaryPetals instanceof THREE.InstancedMesh, 'F110 primary petals must use InstancedMesh for single-draw-call rendering');
  assert.equal((primaryPetals as THREE.InstancedMesh).count, 16);

  // LEF droop increases negatively with high AoA and flap settings
  const cruiseLef = computeLeadingEdgeFlapAngle(1.0, 0);
  const highAoaLef = computeLeadingEdgeFlapAngle(20.0, 0);
  const fullFlapLef = computeLeadingEdgeFlapAngle(2.0, 3);
  assert.equal(cruiseLef, 0);
  assert.ok(highAoaLef < -0.30, `Expected negative LEF droop at 20 deg AoA, got ${highAoaLef}`);
  assert.ok(fullFlapLef < -0.30, `Expected negative LEF droop at full flaps, got ${fullFlapLef}`);

  // Update surfaces with explicit AoA runs cleanly without errors
  bundle.updateSurfaces(0.6, 0.2, -0.1, 0, false, 2.0, 21.0);

  const aero = getAircraftAeroGeometry('f16');
  assert.ok(aero.lexOffsets, 'F-16 must define lexOffsets array');
  assert.equal(aero.lexOffsets.length, 2, 'F-16 must define symmetric LEX strake vortex emitters');
  assert.equal(aero.lexOffsets[0].x, -aero.lexOffsets[1].x);
});

test('F-22A Raptor features unlocked Metallic Silver-Grey RAM scheme, 18.92m chined silhouette, caret intakes, 2D-TVC paddles (±20°), and internal weapons bays', () => {
  const f22 = AIRCRAFT_REGISTRY[1];
  assert.equal(f22.id, 'f22');
  assert.equal(f22.unlocked, true);
  assert.ok(f22.paintSchemes[0].name.includes('Metallic Silver-Grey RAM'));
  assert.equal(f22.paintSchemes[0].hullColor, '#6d7783');
  assert.equal(f22.paintSchemes[0].accentColor, '#98a1ab');
  assert.equal(f22.paintSchemes[0].canopyColor, '#e5a928');

  const bundle = buildAircraftMesh('f22', 0);
  for (const name of [
    'f22_gold_ito_canopy',
    'f22_caret_intake_left',
    'f22_caret_intake_right',
    'f22_vtail_left',
    'f22_vtail_right',
    'f22_tvc_paddle_left_top',
    'f22_tvc_paddle_left_bottom',
    'f22_tvc_paddle_right_top',
    'f22_tvc_paddle_right_bottom',
    'f22_main_bay_door_left',
    'f22_main_bay_door_right',
    'f22_cheek_bay_door_left',
    'f22_cheek_bay_door_right',
  ]) {
    assert.ok(bundle.group.getObjectByName(name), `F-22A missing expected subassembly: ${name}`);
  }

  // Verify 1:1 dimensions (~18.92m length, ~13.56m span)
  bundle.group.updateMatrixWorld(true);
  const airframeBox = new THREE.Box3();
  const excludedSet = new Set<THREE.Object3D>([bundle.gearGroup]);
  for (const h of bundle.heatHazeMeshes) {
    if (h.parent) excludedSet.add(h.parent);
  }
  for (const child of bundle.group.children) {
    if (!excludedSet.has(child) && !(child instanceof THREE.Light) && child.visible) {
      airframeBox.expandByObject(child);
    }
  }
  const size = new THREE.Vector3();
  airframeBox.getSize(size);
  assert.ok(size.z > 17.8 && size.z < 20.0, `Expected F-22A length ~18.92m, got ${size.z.toFixed(2)}m`);
  assert.ok(size.x > 13.0 && size.x < 14.3, `Expected F-22A wingspan ~13.56m, got ${size.x.toFixed(2)}m`);

  // Verify 2D-TVC ±20° kinematics & differential roll
  const maxRad = (20 * Math.PI) / 180 + 1e-4;
  const pitchUp = computeF22TvcPaddleAngles(1.0, 0, 1.0, true);
  assert.ok(pitchUp.leftTopRad < -0.30 && pitchUp.leftTopRad >= -maxRad);
  assert.ok(pitchUp.leftBottomRad < -0.30 && pitchUp.leftBottomRad >= -maxRad);

  const pitchDown = computeF22TvcPaddleAngles(-1.0, 0, 1.0, true);
  assert.ok(pitchDown.leftTopRad > 0.30 && pitchDown.leftTopRad <= maxRad);

  const rollRight = computeF22TvcPaddleAngles(0, 1.0, 1.0, true);
  assert.ok(rollRight.leftTopRad > 0.10 && rollRight.rightTopRad < -0.10, 'Differential roll must vector left/right paddles asymmetrically');

  // Verify paddles deflect in 3D space and internal bay doors open on BVR/AIM-9 mode
  const paddlePivot = bundle.group.getObjectByName('f22_tvc_paddle_left_top')!;
  const bayDoor = bundle.group.getObjectByName('f22_main_bay_door_left')!;
  for (let i = 0; i < 20; i++) {
    bundle.updateExhaust(1.0, 1.5, i * 0.02);
    bundle.updateSurfaces(1.0, 0, 0, 0, false, i * 0.02, 35.0, true);
  }
  assert.ok(paddlePivot.rotation.x < -0.25, `Expected TVC paddle upward pitch rotation < -0.25, got ${paddlePivot.rotation.x}`);
  assert.ok(Math.abs(bayDoor.rotation.z) > 1.0, `Expected open main weapons bay door angle > 1.0 rad, got ${bayDoor.rotation.z}`);

  // Verify aero geometry
  const aero = getAircraftAeroGeometry('f22');
  assert.equal(aero.engineNozzleOffsets.length, 2);
  assert.ok(aero.lexOffsets && aero.lexOffsets.length === 2);
});

test('Su-57 Felon features Digital Splinter scheme, 19.8m BWB hull, LEVCON, all-moving twin tails, and 3D-TVC nozzles', () => {
  const su57Cfg = AIRCRAFT_REGISTRY.find((a) => a.id === 'su57')!;
  assert.equal(su57Cfg.unlocked, true);
  assert.ok(su57Cfg.paintSchemes[0].name.includes('Digital Splinter'));

  const bundle = buildAircraftMesh('su57', 0);
  for (const name of [
    'su57_irst_ball',
    'su57_canopy',
    'su57_intake_left',
    'su57_intake_right',
    'su57_levcon_left',
    'su57_levcon_right',
    'su57_vtail_left',
    'su57_vtail_right',
    'su57_tvc_nozzle_left',
    'su57_tvc_nozzle_right',
    'su57_bay_door_fwd_left',
  ]) {
    assert.ok(bundle.group.getObjectByName(name), `Su-57 missing expected subassembly: ${name}`);
  }

  // Verify 1:1 dimensions (~19.8m length + nose pitot = ~20.2m, ~14.1m wingspan)
  bundle.updateExhaust(0, 0, 0);
  bundle.group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const excluded = new Set<THREE.Object3D>([
    bundle.gearGroup,
    ...bundle.heatHazeMeshes,
    ...bundle.afterburnerFlames,
  ]);
  bundle.group.traverse((child) => {
    if (
      child instanceof THREE.Mesh &&
      !excluded.has(child) &&
      child.visible &&
      !(child.material instanceof THREE.ShaderMaterial)
    ) {
      let skip = false;
      let p: THREE.Object3D | null = child;
      while (p) {
        if (excluded.has(p)) {
          skip = true;
          break;
        }
        p = p.parent;
      }
      if (!skip) box.expandByObject(child);
    }
  });
  const size = new THREE.Vector3();
  box.getSize(size);
  assert.ok(size.z > 18.8 && size.z < 20.8, `Expected Su-57 length ~19.8m, got ${size.z.toFixed(2)}m`);
  assert.ok(size.x > 13.2 && size.x < 15.0, `Expected Su-57 span ~14.1m, got ${size.x.toFixed(2)}m`);

  // Verify LEVCON + 3D TVC asymmetric gimbal kinematics
  const cobraLev = computeSu57LevconAngle(45, 1.0, true);
  assert.ok(cobraLev < -0.1, `Expected negative LEVCON vortex trim in Cobra, got ${cobraLev}`);

  const tvcYaw = computeSu57TvcNozzleAngles(0.5, 0.8, 1.0, 0.9, true);
  assert.notEqual(tvcYaw.leftPitchRad, tvcYaw.rightPitchRad, 'Roll must differentially vector left/right 3D nozzles');
  assert.ok(Math.abs(tvcYaw.leftYawRad) > 0.15, 'Yaw command must gimbal 3D TVC nozzles horizontally');

  const vtailLeft = bundle.group.getObjectByName('su57_vtail_left')!;
  const nozLeft = bundle.group.getObjectByName('su57_tvc_nozzle_left')!;
  for (let i = 0; i < 16; i++) {
    bundle.updateExhaust(1.0, 1.1, i * 0.02);
    bundle.updateSurfaces(0.9, 0.3, 0.85, 0, false, i * 0.02, 42.0, true, false, 1.1, true);
  }
  assert.ok(Math.abs(vtailLeft.rotation.y) > 0.2, `Expected all-moving vertical tail deflection > 0.2 rad, got ${vtailLeft.rotation.y}`);
  assert.ok(Math.abs(nozLeft.rotation.y) > 0.1, `Expected 3D TVC yaw gimbal > 0.1 rad, got ${nozLeft.rotation.y}`);
});

test('A-10C Thunderbolt II features matte Ghost Grey scheme, 16.26m/17.5m heavy CAS airframe, TF34 pods, H-tail, and spinning GAU-8 rotary cannon', () => {
  const a10Cfg = AIRCRAFT_REGISTRY.find((a) => a.id === 'a10')!;
  assert.equal(a10Cfg.unlocked, true);
  assert.equal(a10Cfg.baseStats.durability, 320);

  const bundle = buildAircraftMesh('a10', 0);
  for (const name of [
    'a10_titanium_bathtub',
    'a10_gau8_cannon',
    'a10_gau8_barrels',
    'a10_canopy',
    'a10_tf34_left',
    'a10_tf34_right',
    'a10_htail',
    'a10_vtail_left',
    'a10_vtail_right',
  ]) {
    assert.ok(bundle.group.getObjectByName(name), `A-10C missing expected subassembly: ${name}`);
  }

  const barrels = bundle.group.getObjectByName('a10_gau8_barrels')!;
  const muzzleFlashGroup = bundle.group.getObjectByName('a10_gau8_muzzle_flash')!;
  assert.ok(muzzleFlashGroup, 'A-10C must include daylight-visible 3D GAU-8 muzzle flash mesh');
  assert.equal(muzzleFlashGroup.visible, false, 'Muzzle flash mesh must stay hidden when idle');

  const zBefore = barrels.rotation.z;
  bundle.updateSurfaces(0, 0, 0, 0, false, 0.1, 2.0, false, true);
  assert.ok(barrels.rotation.z > zBefore + 0.5, 'GAU-8 rotary barrels must spin rapidly when firingCannon=true');
  assert.equal(muzzleFlashGroup.visible, true, '3D GAU-8 muzzle flash must appear when firingCannon=true');

  bundle.updateSurfaces(0, 0, 0, 0, false, 0.2, 2.0, false, false);
  assert.equal(muzzleFlashGroup.visible, false, '3D GAU-8 muzzle flash must hide when firing stops');

  bundle.group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const excluded = new Set<THREE.Object3D>([
    bundle.gearGroup,
    muzzleFlashGroup,
    ...bundle.heatHazeMeshes,
    ...bundle.afterburnerFlames,
  ]);
  bundle.group.traverse((child) => {
    if (
      child instanceof THREE.Mesh &&
      !excluded.has(child) &&
      child.visible &&
      !(child.material instanceof THREE.ShaderMaterial)
    ) {
      let skip = false;
      let p: THREE.Object3D | null = child;
      while (p) {
        if (excluded.has(p)) {
          skip = true;
          break;
        }
        p = p.parent;
      }
      if (!skip) box.expandByObject(child);
    }
  });
  const size = new THREE.Vector3();
  box.getSize(size);
  assert.ok(size.z > 15.2 && size.z < 18.2, `Expected A-10C length ~16.26m, got ${size.z.toFixed(2)}m`);
  assert.ok(size.x > 16.5 && size.x < 18.6, `Expected A-10C wingspan ~17.53m, got ${size.x.toFixed(2)}m`);
});

test('SR-72 Darkstar activates PlasmaSheathShader glow strictly above Mach 4.5', () => {
  assert.equal(computePlasmaHeatIntensity(3.5), 0);
  assert.ok(computePlasmaHeatIntensity(5.8) > 0.65);
  assert.ok(PlasmaSheathShader.fragmentShader.includes('uHeatIntensity'));

  const bundle = buildAircraftMesh('darkstar', 0);
  const sheath = bundle.group.getObjectByName('darkstar_plasma_sheath')!;
  assert.ok(sheath, 'Darkstar must include darkstar_plasma_sheath mesh group');

  bundle.updateSurfaces(0, 0, 0, 0, false, 1.0, 1.5, false, false, 2.8);
  assert.equal(sheath.visible, false, 'Plasma sheath must remain hidden below Mach 4.5');

  bundle.updateSurfaces(0, 0, 0, 0, false, 2.0, 1.5, false, false, 5.7);
  assert.equal(sheath.visible, true, 'Plasma sheath must glow brightly at Mach 5.7');
});

test('aircraftConfigs centralizes all 6 aircraft specs, HUD color themes, and Darkstar linear thermal bump texture', () => {
  for (const id of ['f16', 'f22', 'su57', 'a10', 'darkstar', 'f14']) {
    const cfg = AIRCRAFT_CONFIGS[id];
    assert.ok(cfg, `Missing config for ${id}`);
    assert.ok(cfg.maxThrustKn > 50, `Expected maxThrustKn > 50 for ${id}`);
    assert.ok(cfg.maxMach > 0.5, `Expected maxMach > 0.5 for ${id}`);
    assert.ok(cfg.maxAoaDeg >= 20, `Expected maxAoaDeg >= 20 for ${id}`);
    assert.ok(cfg.rollRateDegS >= 100, `Expected rollRateDegS >= 100 for ${id}`);
    assert.ok(cfg.wingAreaM2 > 20, `Expected wingAreaM2 > 20 for ${id}`);
    assert.ok(cfg.vfxThresholds.wingtipVortexAoaDeg >= 10, `Expected wingtipVortexAoaDeg >= 10 for ${id}`);
  }

  assert.equal(getHudThemeForAircraft('f16').style, 'usaf-green');
  assert.equal(getHudThemeForAircraft('f22').style, 'usaf-green');
  assert.equal(getHudThemeForAircraft('a10').style, 'usaf-green');
  assert.equal(getHudThemeForAircraft('f14').style, 'usaf-green');
  assert.equal(getHudThemeForAircraft('su57').style, 'russian-cyan');
  assert.equal(getHudThemeForAircraft('su57').primaryHex, '#18f0d8');
  assert.equal(getHudThemeForAircraft('darkstar').style, 'hypersonic-blue');
  assert.equal(getHudThemeForAircraft('darkstar').primaryHex, '#38bdf8');
  assert.equal(getAircraftProfile('a10').cannonName, 'GAU-8 30mm');
  assert.equal(getAircraftProfile('su57').cannonName, 'GSh-30-1 30mm');
  assert.equal(getAircraftProfile('f14').cannonName, 'M61A1 20mm');

  const bumpTex = createDarkstarThermalBumpTexture();
  assert.equal(bumpTex.colorSpace, THREE.NoColorSpace, 'Thermal bump map must stay linear NoColorSpace');
  const roughTex = createDarkstarThermalRoughnessTexture();
  assert.equal(roughTex.colorSpace, THREE.NoColorSpace, 'Thermal roughness map must stay linear NoColorSpace');
});

test('computeSequentialGearDoorFraction opens bay doors before leg swing and closes main bay doors after gear locks', () => {
  assert.equal(computeSequentialGearDoorFraction(0), 0);
  const opening = computeSequentialGearDoorFraction(0.12);
  assert.ok(opening > 0.45 && opening < 0.55, `Expected ~0.5 mid-opening at 0.12, got ${opening}`);
  assert.equal(computeSequentialGearDoorFraction(0.24), 1);
  assert.equal(computeSequentialGearDoorFraction(0.5), 1);
  const closing = computeSequentialGearDoorFraction(0.89);
  assert.ok(closing > 0.45 && closing < 0.55, `Expected ~0.5 closing at 0.89, got ${closing}`);
  assert.equal(computeSequentialGearDoorFraction(1.0), 0);
});

test('createAnimatedLandingGear animates sequential doors, independent main/nose oleo travel, steering, and wheel spin', () => {
  const { gearGroup, update } = createAnimatedLandingGear(-2.0, -3.9, 1.25, 1.35, -0.58);

  // Mid-deploy: sequential inner bay doors must be wide open
  update(0.5, 0, 0, 0, 0);
  const seqDoor = gearGroup.getObjectByName('main_bay_door_seq_left')!;
  assert.ok(seqDoor && Math.abs(seqDoor.rotation.z) > 1.0, 'Main inner bay door must open during gear transit');

  // Locked down: inner bay doors swing shut again, while wheels roll and nose fork steers
  update(1.0, 0.42, 0.85, -0.35, 0.15);
  assert.ok(Math.abs(seqDoor.rotation.z) < 0.05, 'Main inner bay door must close flush once gear is locked down');

  const steerFork = gearGroup.getObjectByName('nose_gear_steer_fork')!;
  const noseWheel = steerFork.children[steerFork.children.length - 1];
  const mainPiston = gearGroup.getObjectByName('main_gear_piston_left')!;
  const nosePiston = gearGroup.getObjectByName('nose_oleo_piston')!;

  assert.ok(Math.abs(steerFork.rotation.y - -0.35) < 1e-4, 'Nose steering fork must track steerAngleRad');
  assert.ok(Math.abs(noseWheel.rotation.x - -0.42) < 1e-4, 'Wheel mesh must rotate forward (-X) by wheelSpinDeltaRad');
  assert.ok(
    mainPiston.position.y > nosePiston.position.y + 0.05,
    `Main oleo (comp=0.85, y=${mainPiston.position.y.toFixed(3)}) must compress higher than nose oleo (comp=0.15, y=${nosePiston.position.y.toFixed(3)})`
  );
});

test('all 6 aircraft feature signature micro-details and day/night cockpit lighting adaptation', () => {
  const expectedParts: Record<'f16' | 'f22' | 'su57' | 'a10' | 'darkstar' | 'f14', string[]> = {
    f16: ['f16_intake_splitter', 'f16_underwing_ordnance', 'f110_nozzle_actuator_rods', 'cockpit_hud_combiner_glass'],
    f22: ['f22_caret_bleed_left', 'f22_caret_bleed_right', 'f22_tvc_actuator_fairing', 'cockpit_hud_combiner_glass'],
    su57: ['su57_levcon_actuator_left', 'su57_vtail_spindle_left', 'su57_tvc_gimbal_ring_left', 'cockpit_hud_combiner_glass'],
    a10: ['a10_gau8_feed_chute', 'cockpit_hud_combiner_glass'],
    darkstar: ['darkstar_chine_seam_left', 'darkstar_chine_seam_right', 'cockpit_hud_combiner_glass'],
    f14: ['f14_swing_wing_left', 'f14_swing_wing_right', 'f14_engine_nozzle_left', 'f14_engine_nozzle_right', 'f14_ventral_fin_left', 'cockpit_hud_combiner_glass'],
  };

  for (const [id, names] of Object.entries(expectedParts) as Array<[keyof typeof expectedParts, string[]]>) {
    const bundle = buildAircraftMesh(id, 0);
    for (const partName of names) {
      assert.ok(bundle.group.getObjectByName(partName), `${id} missing detailed subassembly: ${partName}`);
    }

    const hudGlass = bundle.group.getObjectByName('cockpit_hud_combiner_glass') as THREE.Mesh;
    const hudMat = hudGlass.material as THREE.MeshPhysicalMaterial;
    const canopyOptics = bundle.group.getObjectByName('cockpit_canopy_optics') as THREE.Mesh;
    assert.equal(hudMat.transparent, true);
    assert.equal(hudMat.depthWrite, false);
    assert.ok(hudGlass.renderOrder >= 10, `${id} HUD combiner renderOrder must exceed clouds/rain`);
    assert.ok(canopyOptics && canopyOptics.renderOrder >= 11, `${id} canopy optics renderOrder must exceed clouds/rain`);
    assert.ok(bundle.group.getObjectByName('cockpit_aoa_indexer'), `${id} missing cockpit_aoa_indexer`);
    assert.ok(bundle.group.getObjectByName('cockpit_standby_gauge'), `${id} missing cockpit_standby_gauge`);
    const mirrors = bundle.group.getObjectByName('cockpit_mirrors');
    assert.ok(mirrors && mirrors.children.length >= 6, `${id} mirrors must include anchored mount stalks`);

    // Day vs Night + Stall/Gear/AoA warning updates without error and adapts HUD combiner intensity
    bundle.updateCockpit?.({
      daylightFactor: 1.0,
      isStalled: false,
      gForce: 1.0,
      throttle: 0.7,
      gearTransit: false,
      timeSec: 1.0,
      pitch: 0.2,
      roll: -0.1,
      aoaDeg: 8.2,
    });
    const dayOpacity = hudMat.opacity;

    bundle.updateCockpit?.({
      daylightFactor: 0.08,
      isStalled: true,
      gForce: 8.5,
      throttle: 1.0,
      gearTransit: true,
      timeSec: 2.25,
      pitch: -0.1,
      roll: 0.4,
      aoaDeg: 18.5,
    });
    assert.notEqual(hudMat.opacity, dayOpacity, `${id} HUD combiner opacity should adapt between day and night`);
  }
});

test('all 6 jets tire bottom meshes align flush at y = 0.00m on runway under oleo compression and 3-point trim', () => {
  for (const id of ['f16', 'f22', 'su57', 'a10', 'darkstar', 'f14'] as const) {
    const bundle = buildAircraftMesh(id, 0);
    const profSpec = getAircraftProfile(id).gearGeometry;

    // 1. Uncompressed (gearDeploy = 1, oleo = 0) tire bottoms must sit near -wheelBottomOffsetM (-2.0m)
    bundle.updateGear(1.0, 0, 0, 0, 0);
    bundle.group.position.set(0, 0, 0);
    bundle.group.rotation.set(0, 0, 0);
    bundle.group.updateMatrixWorld(true);

    const noseWheel = bundle.group.getObjectByName('nose_wheel_tire')!;
    const mainWheelL = bundle.group.getObjectByName('main_wheel_tire_left')!;
    assert.ok(noseWheel && mainWheelL, `${id} missing nose_wheel_tire or main_wheel_tire_left`);

    const uncompNoseBox = new THREE.Box3().setFromObject(noseWheel);
    const uncompMainBox = new THREE.Box3().setFromObject(mainWheelL);
    assert.ok(
      Math.abs(uncompNoseBox.min.y - -profSpec.wheelBottomOffsetM) < 0.03,
      `${id} uncompressed nose tire minY=${uncompNoseBox.min.y.toFixed(3)} expected -${profSpec.wheelBottomOffsetM}`
    );
    assert.ok(
      Math.abs(uncompMainBox.min.y - -profSpec.wheelBottomOffsetM) < 0.03,
      `${id} uncompressed main tire minY=${uncompMainBox.min.y.toFixed(3)} expected -${profSpec.wheelBottomOffsetM}`
    );

    // 2. Loaded runway stance (mainComp=0.28, noseComp=0.24) with computed cgClearanceM + oleoPitchTrimRad
    bundle.updateGear(1.0, 0, 0.28, 0, 0.24);
    const gearProf = computeGearTireDropProfile(profSpec, 1.0, 0.28, 0.24);
    bundle.group.rotation.set(gearProf.oleoPitchTrimRad, 0, 0);
    bundle.group.position.set(0, gearProf.cgClearanceM, 0);
    bundle.group.updateMatrixWorld(true);

    const noseBox = new THREE.Box3().setFromObject(noseWheel);
    const mainBox = new THREE.Box3().setFromObject(mainWheelL);
    assert.ok(
      Math.abs(noseBox.min.y) < 0.025,
      `${id} runway nose tire bottom expected ~0.00m, got ${noseBox.min.y.toFixed(4)}m`
    );
    assert.ok(
      Math.abs(mainBox.min.y) < 0.025,
      `${id} runway main tire bottom expected ~0.00m, got ${mainBox.min.y.toFixed(4)}m`
    );
  }
});

test('all 6 jets rotated to tailstrike pitch limit keep engine nacelles, nozzles, and ventral fins above runway y = 0.00m', () => {
  const v = new THREE.Vector3();
  for (const id of ['f16', 'f22', 'su57', 'a10', 'darkstar', 'f14'] as const) {
    const bundle = buildAircraftMesh(id, 0);
    const profile = getAircraftProfile(id);
    const tailstrikeLimit = computeTailstrikePitchLimitRad(profile, 1.0, 0.28);
    const safeRotatePitch = tailstrikeLimit * 0.96;
    const gearProf = computeGearTireDropProfile(profile.gearGeometry, 1.0, 0.28, 0.0, safeRotatePitch);

    bundle.updateGear(1.0, 0, 0.28, 0, 0.0);
    bundle.updateExhaust(0, 0, 0);
    bundle.group.rotation.set(safeRotatePitch, 0, 0);
    bundle.group.position.set(0, gearProf.effectiveSupportDropM, 0);
    bundle.group.updateMatrixWorld(true);

    const excluded = new Set<THREE.Object3D>([
      bundle.gearGroup,
      ...bundle.afterburnerFlames,
      ...bundle.heatHazeMeshes,
    ]);
    for (const f of bundle.afterburnerFlames) {
      if (f.parent && f.parent !== bundle.group) excluded.add(f.parent);
    }
    let lowestAirframeY = Infinity;
    let lowestObj = '';

    bundle.group.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      let p: THREE.Object3D | null = obj;
      while (p) {
        if (!p.visible || excluded.has(p)) return;
        p = p.parent;
      }
      if (
        (obj as THREE.Mesh).material instanceof THREE.MeshBasicMaterial ||
        obj.name.includes('shadow') ||
        obj.name.includes('cone') ||
        obj.name.includes('glare') ||
        obj.name.includes('vapor') ||
        obj.name.includes('plasma')
      ) {
        return;
      }
      const mesh = obj as THREE.Mesh;
      const pos = mesh.geometry?.attributes?.position;
      if (!pos) return;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
        if (v.y < lowestAirframeY) {
          lowestAirframeY = v.y;
          lowestObj = obj.name || mesh.parent?.name || '';
        }
      }
    });

    assert.ok(
      lowestAirframeY >= -0.025,
      `${id} rotated ${(safeRotatePitch * THREE.MathUtils.RAD2DEG).toFixed(2)} deg plunged ${lowestObj} below runway y=${lowestAirframeY.toFixed(4)}m`
    );
  }
});

test('F-14D Super Tomcat variable-sweep wings pivot backward symmetrically from 20 deg unswept to 68 deg supersonic sweep', () => {
  assert.equal(computeF14WingSweepRad(0.35, 0, false), 0);
  assert.equal(computeF14WingSweepRad(1.3, 1, false), 0, 'Flaps down locks Tomcat wings forward at 20 deg');
  const supersonicSweep = computeF14WingSweepRad(1.35, 0, false);
  assert.ok(supersonicSweep > 0.80, `Expected full ~48 deg sweep delta (>0.80 rad), got ${supersonicSweep}`);

  const f14 = buildAircraftMesh('f14', 0);
  const leftWing = f14.group.getObjectByName('f14_swing_wing_left')!;
  const rightWing = f14.group.getObjectByName('f14_swing_wing_right')!;
  const leftTip = new THREE.Vector3(-7.2, 0, 2.6);
  const rightTip = new THREE.Vector3(7.2, 0, 2.6);

  f14.updateSurfaces(0, 0, 0, 0, false, 0, 2, false, false, 0.25, false, 0.05);
  f14.group.updateMatrixWorld(true);
  const unsweptWidth = rightWing.localToWorld(rightTip.clone()).x - leftWing.localToWorld(leftTip.clone()).x;

  for (let i = 0; i < 60; i++) {
    f14.updateSurfaces(0, 0, 0, 0, false, i * 0.05, 2, false, false, 1.45, false, 0.05);
  }
  f14.group.updateMatrixWorld(true);
  const sweptLeftWorld = leftWing.localToWorld(leftTip.clone());
  const sweptRightWorld = rightWing.localToWorld(rightTip.clone());
  const sweptWidth = sweptRightWorld.x - sweptLeftWorld.x;

  assert.ok(
    sweptWidth < unsweptWidth - 4.5,
    `Expected F-14D wingspan to shrink significantly when swept (${unsweptWidth.toFixed(2)}m -> ${sweptWidth.toFixed(2)}m)`
  );
  assert.ok(sweptLeftWorld.z > 5.0 && sweptRightWorld.z > 5.0, 'Both swept wingtips must fold aft (+Z) symmetrically');
  assert.equal(getAircraftAeroGeometry('f14').engineNozzleOffsets.length, 2);
});

test('Airbus A350-900 XWB features widebody 1:1 proportions, Trent XWB turbofans without afterburners, Fowler flaps, reversers, and flush bogie gear', () => {
  const a350Cfg = getAircraftProfile('a350');
  assert.equal(a350Cfg.id, 'a350');
  assert.equal(a350Cfg.isCivilian, true);
  assert.equal(a350Cfg.hasAfterburner, false);
  assert.equal(a350Cfg.hasThrustReverser, true);
  assert.equal(getHudThemeForAircraft('a350').style, 'airliner-efis');

  const bundle = buildAircraftMesh('a350', 0);
  assert.equal(bundle.afterburnerFlames.length, 0, 'Civilian turbofan airliner must have zero afterburner flame meshes');
  assert.equal(bundle.heatHazeMeshes.length, 2, 'Twin Trent XWB turbofans must provide 2 exhaust heat-distortion cones');

  for (const name of [
    'a350_cockpit_windscreen',
    'a350_cabin_windows',
    'a350_flight_deck',
    'cockpit_hud_combiner_glass',
    'a350_wing_left',
    'a350_wing_right',
    'a350_trent_xwb_left',
    'a350_trent_xwb_right',
    'reverser_sleeve_left',
    'reverser_sleeve_right',
    'nose_wheel_tire',
    'main_wheel_tire_left',
    'main_wheel_tire_right',
  ]) {
    assert.ok(bundle.group.getObjectByName(name), `A350-900 missing expected subassembly: ${name}`);
  }

  // Verify 1:1 widebody scale (~66.8m length, ~64.75m wingspan)
  bundle.group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const excluded = new Set<THREE.Object3D>([bundle.gearGroup, ...bundle.heatHazeMeshes]);
  bundle.group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    let p: THREE.Object3D | null = obj;
    while (p) {
      if (excluded.has(p)) return;
      p = p.parent;
    }
    if (obj.material instanceof THREE.MeshBasicMaterial || obj.name.includes('shadow')) return;
    box.expandByObject(obj);
  });
  const size = new THREE.Vector3();
  box.getSize(size);
  assert.ok(size.z > 64 && size.z < 69, `Expected A350 length ~66.8m, got ${size.z.toFixed(2)}m`);
  assert.ok(size.x > 62 && size.x < 67, `Expected A350 wingspan ~64.75m, got ${size.x.toFixed(2)}m`);

  // Verify nose dual-wheel and 4-wheel main bogie tire bottoms sit flush on runway y = 0.00m
  const gearProf = computeGearTireDropProfile(a350Cfg.gearGeometry, 1.0, 0.28, 0.24);
  bundle.updateGear(1.0, 0, 0.28, 0, 0.24);
  bundle.group.rotation.set(gearProf.oleoPitchTrimRad, 0, 0);
  bundle.group.position.set(0, gearProf.cgClearanceM, 0);
  bundle.group.updateMatrixWorld(true);

  const noseWheel = bundle.group.getObjectByName('nose_wheel_tire')!;
  const mainWheelL = bundle.group.getObjectByName('main_wheel_tire_left')!;
  const noseBox = new THREE.Box3().setFromObject(noseWheel);
  const mainBox = new THREE.Box3().setFromObject(mainWheelL);
  assert.ok(Math.abs(noseBox.min.y) < 0.03, `A350 nose tire bottom expected ~0.00m, got ${noseBox.min.y.toFixed(4)}m`);
  assert.ok(Math.abs(mainBox.min.y) < 0.03, `A350 main bogie tire bottom expected ~0.00m, got ${mainBox.min.y.toFixed(4)}m`);

  // Verify thrust reverser sleeve translates aft and cockpit toggle keeps combiner glass visible
  const revSleeve = bundle.group.getObjectByName('reverser_sleeve_left')!;
  const initialRevZ = revSleeve.position.z;
  for (let i = 0; i < 30; i++) {
    bundle.updateExhaust(0.75, 0.15, i * 0.03);
    bundle.updateSurfaces(0.1, 0, 0, 3, true, i * 0.03, 2, false, false, 0.15, false, 0.03, true, true);
  }
  assert.ok(revSleeve.position.z > initialRevZ + 0.55, `Expected reverser sleeve aft translation, got ${revSleeve.position.z.toFixed(3)}`);

  assert.ok(bundle.group.getObjectByName('a350_hud_overhead_mount'));
  assert.ok(bundle.group.getObjectByName('a350_sidestick_left'));
  assert.ok(bundle.group.getObjectByName('cockpit_standby_gauge'));
  const a350CanopyOptics = bundle.group.getObjectByName('cockpit_canopy_optics')!;
  assert.ok(a350CanopyOptics);

  bundle.setCockpitMode(true);
  const a350HudGlass = bundle.group.getObjectByName('cockpit_hud_combiner_glass')!;
  assert.equal(a350HudGlass.visible, true);
  assert.equal(a350CanopyOptics.visible, true);
  assert.ok(a350HudGlass.renderOrder >= 10, 'A350 HUD combiner renderOrder must exceed clouds/rain');
  assert.ok(a350CanopyOptics.renderOrder >= 11, 'A350 canopy optics renderOrder must exceed clouds/rain');
  bundle.updateCockpit?.({
    daylightFactor: 0.25,
    isStalled: false,
    gForce: 1.2,
    throttle: 0.65,
    gearTransit: false,
    timeSec: 1.4,
    pitch: 0.35,
    roll: -0.25,
    yaw: 0.15,
    pitchDeg: 6,
    rollDeg: -12,
    weatherWetness: 0.7,
    cloudMist: 0.4,
  });
  bundle.setCockpitMode(false);
  assert.equal(a350CanopyOptics.visible, false);
  assert.equal(getAircraftAeroGeometry('a350').engineNozzleOffsets.length, 2);
});

test('Airbus A350-900 XWB flight deck fits strictly inside nose fuselage skin with zero clipping and cascade reversers remain stowed in flight', () => {
  const bundle = buildAircraftMesh('a350', 0);
  const flightDeck = bundle.group.getObjectByName('a350_flight_deck')!;
  const racoonMask = bundle.group.getObjectByName('a350_racoon_mask')!;
  const cascadeL = bundle.group.getObjectByName('cascade_ring_left')!;
  const cascadeR = bundle.group.getObjectByName('cascade_ring_right')!;
  const blastL = bundle.group.getObjectByName('reverser_blast_left')!;
  const wingletL = bundle.group.getObjectByName('a350_winglet_left')!;
  const wingletR = bundle.group.getObjectByName('a350_winglet_right')!;

  assert.ok(flightDeck && racoonMask && cascadeL && cascadeR && blastL && wingletL && wingletR);
  // Default external mode hides interior flight deck to guarantee zero external clipping
  assert.equal(flightDeck.visible, false);

  // Even when flight deck is visible in cockpit mode, all 8 bounding corners of every interior mesh stay inside nose loft
  bundle.setCockpitMode(true);
  assert.equal(flightDeck.visible, true);
  bundle.group.position.set(0, 0, 0);
  bundle.group.rotation.set(0, 0, 0);
  bundle.group.updateMatrixWorld(true);

  const meshBox = new THREE.Box3();
  flightDeck.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || obj.name === 'cockpit_canopy_optics') return;
    meshBox.setFromObject(obj);
    if (meshBox.isEmpty()) return;
    const xs = [meshBox.min.x, meshBox.max.x];
    const ys = [meshBox.min.y, meshBox.max.y];
    const zs = [meshBox.min.z, meshBox.max.z];
    for (const x of xs) {
      for (const y of ys) {
        for (const z of zs) {
          assert.ok(
            isPointInsideA350Fuselage(x, y, z, 0.14),
            `A350 cockpit mesh corner (${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}) clipped nose fuselage`
          );
        }
      }
    }
  });

  // Return to external mode and verify airborne reverse thrust input keeps cascade grille & blast hidden
  bundle.setCockpitMode(false);
  assert.equal(flightDeck.visible, false);
  for (let i = 0; i < 20; i++) {
    bundle.updateExhaust(0.85, 0.78, i * 0.03);
    bundle.updateSurfaces(0, 0, 0, 0, false, i * 0.03, 2, false, false, 0.78, false, 0.03, true, false);
  }
  assert.equal(cascadeL.visible, false, 'Cascade grille must remain stowed while airborne');
  assert.equal(blastL.visible, false, 'Reverser airflow plume must remain hidden while airborne');

  // Deploying on ground opens sleeve, reveals 360-deg cascade ring, and activates forward reverser airflow plume
  for (let i = 20; i < 60; i++) {
    bundle.updateExhaust(0.75, 0.14, i * 0.03);
    bundle.updateSurfaces(0, 0, 0, 3, false, i * 0.03, 0, false, false, 0.14, false, 0.03, true, true);
  }
  assert.equal(cascadeL.visible, true, 'Cascade grille must appear when reverser deploys on ground');
  assert.equal(cascadeR.visible, true);
  assert.equal(blastL.visible, true, 'Reverser forward airflow plume must appear on ground deployment');
});

test('all 7 aircraft include unified nav, strobe, beacon, and gear-linked day/night landing lights', () => {
  for (const id of ['f16', 'f22', 'su57', 'a10', 'darkstar', 'f14', 'a350'] as const) {
    const bundle = buildAircraftMesh(id, 0);
    const lightsGroup = bundle.group.getObjectByName('aircraft_ext_lights');
    const portNav = bundle.group.getObjectByName('ext_nav_port_halo') as THREE.Sprite;
    const stbdNav = bundle.group.getObjectByName('ext_nav_stbd_halo') as THREE.Sprite;
    const beacon = bundle.group.getObjectByName('ext_beacon_halo_0') as THREE.Sprite;
    const landingCone = bundle.group.getObjectByName('aircraft_landing_light_cone_0') as THREE.Mesh;

    assert.ok(lightsGroup, `${id} missing aircraft_ext_lights`);
    assert.ok(portNav && stbdNav, `${id} missing port/starboard nav lights`);
    assert.ok(beacon, `${id} missing anti-collision beacon light`);
    assert.ok(landingCone, `${id} missing landing light cone`);

    // Bright daylight keeps landing beam cone stowed compactly
    bundle.updateCockpit?.({
      daylightFactor: 1.0,
      isStalled: false,
      gForce: 1.0,
      throttle: 0.7,
      gearTransit: false,
      timeSec: 0.08,
      gearDown: true,
    });
    assert.equal(landingCone.visible, false, `${id} landing cone should hide in bright noon daylight`);
    assert.ok(landingCone.scale.x < 0.05, `${id} hidden landing cone scale should remain compact`);

    // Night + gear down opens full landing light beam cone and illuminates nav/strobes
    bundle.updateCockpit?.({
      daylightFactor: 0.12,
      isStalled: false,
      gForce: 1.0,
      throttle: 0.7,
      gearTransit: false,
      timeSec: 0.08,
      gearDown: true,
    });
    assert.equal(landingCone.visible, true, `${id} landing cone must illuminate at night with gear down`);
    assert.ok(landingCone.scale.z > 5.0, `${id} active landing cone scale should extend >= 5m`);

    // Night + gear up extinguishes landing light beam cleanly
    bundle.updateCockpit?.({
      daylightFactor: 0.12,
      isStalled: false,
      gForce: 1.0,
      throttle: 0.7,
      gearTransit: false,
      timeSec: 0.08,
      gearDown: false,
    });
    assert.equal(landingCone.visible, false, `${id} landing cone must retract when gear is up`);
  }
});

test('North American X-15A-2 features Q-Ball nose, side fairings, differential rolling tail, retractable ventral fin, 5 Mach Diamonds, RCS plumes, and flush skid/nosewheel stance', () => {
  const x15Cfg = AIRCRAFT_REGISTRY.find((a) => a.id === 'x15');
  assert.ok(x15Cfg, 'X-15A-2 must be registered in AIRCRAFT_REGISTRY');
  assert.equal(x15Cfg.unlocked, true);
  const x15Profile = getAircraftProfile('x15');
  assert.equal(x15Profile.hasRocketEngine, true);
  assert.equal(x15Profile.hasRcsThrusters, true);
  assert.equal(getHudThemeForAircraft('x15').style, 'x15-rocket');

  const bundle = buildAircraftMesh('x15', 0);
  for (const name of [
    'x15_fuselage_main',
    'x15_qball_nose',
    'x15_side_fairing_left',
    'x15_side_fairing_right',
    'x15_wing_left',
    'x15_wing_right',
    'horizontal_stabilator_left',
    'horizontal_stabilator_right',
    'x15_upper_fin',
    'x15_ventral_fin',
    'x15_tail_skid_left',
    'x15_tail_skid_right',
    'x15_rocket_plume_outer',
    'x15_rocket_plume_core',
    'x15_mach_diamond_0',
    'x15_mach_diamond_4',
    'x15_rcs_nose_pitch_down',
    'x15_rcs_wing_left_down',
    'nose_wheel_tire',
    'main_wheel_tire_left',
    'main_wheel_tire_right',
    'cockpit_hud_combiner_glass',
  ]) {
    assert.ok(bundle.group.getObjectByName(name), `X-15A-2 missing expected subassembly: ${name}`);
  }

  // Verify 1:1 dimensions (~15.4m length, ~6.8m wingspan)
  bundle.updateGear(0, 0, 0, 0, 0);
  bundle.updateExhaust(0, 0, 0);
  bundle.group.updateMatrixWorld(true);
  const box = new THREE.Box3();
  const excluded = new Set<THREE.Object3D>([
    bundle.gearGroup,
    ...bundle.afterburnerFlames,
    ...bundle.heatHazeMeshes,
  ]);
  bundle.group.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    let p: THREE.Object3D | null = obj;
    while (p) {
      if (excluded.has(p)) return;
      p = p.parent;
    }
    if (obj.material instanceof THREE.MeshBasicMaterial || obj.name.includes('shadow')) return;
    box.expandByObject(obj);
  });
  const size = new THREE.Vector3();
  box.getSize(size);
  assert.ok(size.z > 14.2 && size.z < 17.2, `Expected X-15 length ~15.45m, got ${size.z.toFixed(2)}m`);
  assert.ok(size.x > 6.0 && size.x < 7.6, `Expected X-15 wingspan ~6.80m, got ${size.x.toFixed(2)}m`);

  // Verify lower ventral fin stows/retracts before landing gear touches down
  const ventralFin = bundle.group.getObjectByName('x15_ventral_fin')!;
  bundle.updateGear(0, 0, 0, 0, 0);
  assert.equal(ventralFin.visible, true, 'Lower ventral fin must be deployed in high-speed clean flight');
  bundle.updateGear(1.0, 0, 0.28, 0, 0.24);
  assert.equal(ventralFin.visible, false, 'Lower ventral fin must jettison/retract cleanly when gear deploys');

  // Verify differential rolling tail deflection
  const stabL = bundle.group.getObjectByName('horizontal_stabilator_left')!;
  const stabR = bundle.group.getObjectByName('horizontal_stabilator_right')!;
  bundle.updateSurfaces(0.4, 0.8, 0, 0, false, 1.0);
  assert.notEqual(stabL.rotation.x, stabR.rotation.x, 'X-15 Rolling Tail must deflect differentially on roll');

  // Verify XLR99 Mach Diamonds & high-altitude Ballistic RCS + thermal glow
  bundle.updateExhaust(0.95, 5.2, 1.5);
  const diamond0 = bundle.group.getObjectByName('x15_mach_diamond_0')!;
  assert.equal(diamond0.visible, true, 'Mach diamonds must glow during full XLR99 rocket burn');

  bundle.updateHypersonicState?.({
    rcsActive: true,
    rcsPitch: 0.8,
    rcsRoll: -0.7,
    rcsYaw: 0,
    thermalGlowIntensity: 0.75,
    timeSec: 2.0,
  });
  assert.equal(bundle.group.getObjectByName('x15_rcs_nose_pitch_down')!.visible, true);
  assert.equal(bundle.group.getObjectByName('x15_thermal_glow_nose')!.visible, true);

  // Verify dual nosewheel + twin aft tail skids rest flush on y = 0.00m runway
  const profSpec = getAircraftProfile('x15').gearGeometry;
  const gearProf = computeGearTireDropProfile(profSpec, 1.0, 0.28, 0.24);
  bundle.updateGear(1.0, 0, 0.28, 0, 0.24);
  bundle.group.rotation.set(gearProf.oleoPitchTrimRad, 0, 0);
  bundle.group.position.set(0, gearProf.cgClearanceM, 0);
  bundle.group.updateMatrixWorld(true);

  const noseBox = new THREE.Box3().setFromObject(bundle.group.getObjectByName('nose_wheel_tire')!);
  const skidBox = new THREE.Box3().setFromObject(bundle.group.getObjectByName('main_wheel_tire_left')!);
  assert.ok(Math.abs(noseBox.min.y) < 0.03, `X-15 nosewheel bottom expected ~0.00m, got ${noseBox.min.y.toFixed(4)}m`);
  assert.ok(Math.abs(skidBox.min.y) < 0.03, `X-15 tail skid bottom expected ~0.00m, got ${skidBox.min.y.toFixed(4)}m`);
  assert.equal(getAircraftAeroGeometry('x15').engineNozzleOffsets.length, 1);
});

test('all 8 aircraft hide interior cockpit canopy frame & optics when in external chase/orbit view to prevent exterior clipping', () => {
  for (const cfg of AIRCRAFT_REGISTRY) {
    const bundle = buildAircraftMesh(cfg.id, 0);
    bundle.setCockpitMode(false);
    const frame = bundle.group.getObjectByName('cockpit_interior_canopy_frame');
    if (frame) {
      assert.equal(frame.visible, false, `${cfg.id} interior canopy bow/frame must stay hidden in external view`);
    }
    const optics = bundle.group.getObjectByName('cockpit_canopy_optics');
    if (optics) {
      assert.equal(optics.visible, false, `${cfg.id} canopy optics dome must stay hidden in external view`);
    }

    bundle.setCockpitMode(true);
    if (frame) {
      assert.equal(frame.visible, true, `${cfg.id} interior canopy frame must appear in cockpit view`);
    }
    if (optics) {
      assert.equal(optics.visible, true, `${cfg.id} canopy optics dome must appear in cockpit view`);
    }
  }
});

test('computeX15VacuumPlumeParams expands plume bell and fades Mach diamonds & smoke from dense atmosphere to 95 km near-vacuum', () => {
  const lowAlt = computeX15VacuumPlumeParams(0.95, 2.2, 0.72, 2500);
  const midAlt = computeX15VacuumPlumeParams(0.95, 4.8, 0.008, 34000);
  const spaceAlt = computeX15VacuumPlumeParams(0.95, 5.9, 0.00001, 95000);

  assert.equal(lowAlt.firing, true);
  assert.ok(lowAlt.diamondSharpness > 0.7, 'Dense lower atmosphere must produce crisp standing Mach diamonds');
  assert.ok(lowAlt.smokeOpacity > 0.4, 'Dense lower atmosphere must emit visible rocket exhaust smoke');

  assert.ok(midAlt.vacuumExpansion > lowAlt.vacuumExpansion + 0.3);
  assert.ok(spaceAlt.vacuumExpansion > 0.95, '95 km altitude must reach full near-vacuum plume expansion');
  assert.ok(spaceAlt.bellFlare > lowAlt.bellFlare * 4.0, 'Vacuum plume bell flare must widen dramatically in space');
  assert.ok(spaceAlt.outerWidthScale > lowAlt.outerWidthScale * 1.8);
  assert.ok(spaceAlt.diamondSharpness < lowAlt.diamondSharpness * 0.25, 'Mach diamonds soften into diffuse vacuum bell');
  assert.ok(spaceAlt.smokeOpacity < 0.05, 'Exhaust smoke dissipates cleanly in near-vacuum');

  // Verify live bundle updateExhaust accepts airDensityRatio and altitudeMeters cleanly
  const bundle = buildAircraftMesh('x15', 0);
  bundle.updateExhaust(0.95, 5.8, 1.25, 0.00001, 95000);
  const outerPlume = bundle.group.getObjectByName('x15_rocket_plume_outer') as THREE.Mesh;
  assert.equal(outerPlume.visible, true);

  // Verify thermal glow blackbody progression (cherry red -> orange-red -> hot yellow-white)
  const cold = computeX15ThermalColorAndEmissive(0);
  const warm = computeX15ThermalColorAndEmissive(0.35);
  const hot = computeX15ThermalColorAndEmissive(0.95);
  assert.equal(cold.emissiveIntensity, 0);
  assert.ok(warm.emissiveIntensity > 0.5 && hot.emissiveIntensity > warm.emissiveIntensity + 1.5);
  assert.ok(hot.glowOpacity > warm.glowOpacity);
});

test('plasma sheath intensity fades in vacuum and X-15 localized thermal state avoids full-hull emissive wash', () => {
  const legacyMach6 = computePlasmaHeatIntensity(5.8);
  const stratoMach6 = computePlasmaHeatIntensity(5.8, undefined, 0.025);
  const vacuumMach6 = computePlasmaHeatIntensity(5.8, undefined, 1e-6);

  assert.ok(legacyMach6 > 0.65, 'Omitted airDensityRatio preserves full atmospheric plasma curve');
  assert.ok(stratoMach6 > 0.65, 'Stratospheric Mach 5.8 cruise sustains bright plasma sheath');
  assert.equal(vacuumMach6, 0, 'Exo-atmospheric near-vacuum must extinguish air-compression plasma sheath');

  const bundle = buildAircraftMesh('x15', 0);
  // First cool at 0 -> calling updateSurfaces at Mach 4.5 must NOT override thermal glow in vacuum
  bundle.updateHypersonicState?.({
    rcsActive: true,
    rcsPitch: 0,
    rcsRoll: 0,
    rcsYaw: 0,
    thermalGlowIntensity: 0,
    timeSec: 1.0,
  });
  bundle.updateSurfaces(0, 0, 0, 0, false, 1.0, 2.0, false, false, 4.5, false, 0.016, false, false, 1e-5);
  assert.equal(
    bundle.group.getObjectByName('x15_thermal_glow_nose')!.visible,
    false,
    'Mach-only updateSurfaces must not force thermal glow on during cold vacuum coast'
  );

  // When heated strongly, localized shader uniforms glow while hullMat scalar emissive stays 0 (no uniform dorsal wash)
  bundle.updateHypersonicState?.({
    rcsActive: false,
    rcsPitch: 0,
    rcsRoll: 0,
    rcsYaw: 0,
    thermalGlowIntensity: 0.85,
    timeSec: 2.0,
  });
  const hullMesh = bundle.group.getObjectByName('x15_fuselage_main') as THREE.Mesh;
  const hullMat = hullMesh.material as THREE.MeshStandardMaterial;
  assert.equal(hullMat.emissiveIntensity, 0, 'X-15 hullMat scalar emissive should stay 0 so localized thermal shader drives hot zones');
  assert.equal(bundle.group.getObjectByName('x15_thermal_glow_nose')!.visible, true);
  assert.equal(bundle.group.getObjectByName('x15_thermal_glow_stab_right')!.visible, true);
  assert.equal(bundle.group.getObjectByName('x15_thermal_glow_ventral_fin')!.visible, true);
});

test('X-15 aerodynamic heating concentrates strictly on stagnation nose & leading edges with physical blackbody spectrum (no uniform yellow hull wash)', () => {
  // 1. Verify spatial heat flux physics across hull, wing, stabilator, upper/ventral fins, and cool flaps
  const noseTipFlux = computeX15StagnationHeatFlux(X15_THERMAL_PART.FUSELAGE, 0, 0, -6.55, 0, 0, -1);
  const aftHullFlux = computeX15StagnationHeatFlux(X15_THERMAL_PART.FUSELAGE, 0, 0.25, 2.4, 0, 1, 0);
  assert.ok(noseTipFlux > 0.85, `Expected nose tip stagnation heat flux > 0.85, got ${noseTipFlux}`);
  assert.equal(aftHullFlux, 0, 'Aft upper fuselage must remain completely unheated');

  const wingLeFlux = computeX15StagnationHeatFlux(X15_THERMAL_PART.WING, 2.08, 0, 0.45, 0, 0, -1);
  const wingMidFlux = computeX15StagnationHeatFlux(X15_THERMAL_PART.WING, 2.08, 0, 1.35, 0, 1, 0);
  const wingTeFlux = computeX15StagnationHeatFlux(X15_THERMAL_PART.WING, 2.08, 0, 2.95, 0, 0, 1);
  assert.ok(wingLeFlux > 0.85, `Expected wing leading edge flux > 0.85, got ${wingLeFlux}`);
  assert.ok(wingMidFlux < 0.08, `Expected wing mid-chord flux < 0.08, got ${wingMidFlux}`);
  assert.ok(wingTeFlux < 0.01, `Expected wing trailing edge flux < 0.01, got ${wingTeFlux}`);

  const stabLeFlux = computeX15StagnationHeatFlux(X15_THERMAL_PART.STABILATOR, 0.9, 0, -0.03, 0, 0, -1);
  const stabTeFlux = computeX15StagnationHeatFlux(X15_THERMAL_PART.STABILATOR, 0.9, 0, 1.15, 0, 0, 1);
  assert.ok(stabLeFlux > 0.78 && stabTeFlux < 0.01);

  const finLeFlux = computeX15StagnationHeatFlux(X15_THERMAL_PART.UPPER_FIN, 0, 1.4, 5.12, 0, 0, -1);
  const finTeFlux = computeX15StagnationHeatFlux(X15_THERMAL_PART.UPPER_FIN, 0, 1.4, 7.05, 0, 0, 1);
  assert.ok(finLeFlux > 0.80 && finTeFlux < 0.01);

  // 2. Verify geometry aHeatFlux & aThermalPart attributes exist and bound max vs trailing zones
  const bundle = buildAircraftMesh('x15', 0);
  for (const meshName of [
    'x15_fuselage_main',
    'x15_wing_right',
    'x15_wing_left',
    'x15_upper_fin',
  ]) {
    const mesh = bundle.group.getObjectByName(meshName) as THREE.Mesh;
    const flux = mesh.geometry.getAttribute('aHeatFlux') as THREE.BufferAttribute;
    assert.ok(flux, `${meshName} missing aHeatFlux vertex attribute`);
    let maxF = 0;
    let minF = 1;
    for (let i = 0; i < flux.count; i++) {
      const v = flux.getX(i);
      if (v > maxF) maxF = v;
      if (v < minF) minF = v;
    }
    assert.ok(maxF > 0.75, `${meshName} max heat flux expected > 0.75, got ${maxF}`);
    assert.ok(minF < 0.05, `${meshName} aft/trailing heat flux expected < 0.05, got ${minF}`);
  }

  const flapPivot = bundle.group.getObjectByName('x15_flap_right')!;
  const flapMesh = flapPivot.children[0] as THREE.Mesh;
  const flapFlux = flapMesh.geometry.getAttribute('aHeatFlux') as THREE.BufferAttribute;
  assert.ok(flapFlux, 'Flap mesh must carry aHeatFlux attribute');
  for (let i = 0; i < flapFlux.count; i++) {
    assert.equal(flapFlux.getX(i), 0, 'Trailing wing flaps must stay cool (0 heat flux)');
  }

  // 3. Verify physical blackbody spectrum (crimson -> red-orange -> localized orange-amber, never flat pale yellow)
  const crimson = computeX15ThermalColorAndEmissive(0.30);
  const redOrange = computeX15ThermalColorAndEmissive(0.62);
  const peak = computeX15ThermalColorAndEmissive(0.95);
  const cCrimson = new THREE.Color(crimson.emissiveHex);
  const cRedOrange = new THREE.Color(redOrange.emissiveHex);
  const cPeak = new THREE.Color(peak.emissiveHex);

  assert.ok(cCrimson.r > cCrimson.g * 3.0 && cCrimson.b < 0.08, 'Low-to-mid thermal must be deep crimson');
  assert.ok(cRedOrange.r > 0.5 && cRedOrange.g > cCrimson.g && cRedOrange.b < 0.08, 'Mid thermal must transition to red-orange');
  assert.ok(cPeak.r > 0.75 && cPeak.g > 0.12 && cPeak.r > cPeak.g * 1.45, 'Peak thermal must remain incandescent orange-amber, not pale yellow');
  assert.ok(peak.glowOpacity <= 0.30, `Boundary sheath opacity must remain translucent (<= 0.30), got ${peak.glowOpacity}`);
});

test('all 8 aircraft enforce zero-clipping retraction kinematics, door sequencing (0.24..0.78), and exact y = 0.00m tire/skid grounding', () => {
  const allIds = ['f16', 'f22', 'su57', 'a10', 'darkstar', 'f14', 'a350', 'x15'] as const;

  for (const id of allIds) {
    const bundle = buildAircraftMesh(id, 0);
    const profSpec = getAircraftProfile(id).gearGeometry;

    // 1. Stowed at p = 0.0: gearGroup strictly hidden, and X-15 ventral fin deployed
    bundle.updateGear(0, 0, 0, 0, 0);
    assert.equal(bundle.gearGroup.visible, false, `${id} gearGroup must stay hidden at p=0`);
    if (id === 'x15') {
      assert.equal(bundle.group.getObjectByName('x15_ventral_fin')!.visible, true);
    }

    // 2. Sequential bay door opening phase p = 0.24: bay doors open 100% while struts remain inside bay!
    bundle.updateGear(0.24, 0, 0, 0, 0);
    bundle.group.position.set(0, 0, 0);
    bundle.group.rotation.set(0, 0, 0);
    bundle.group.updateMatrixWorld(true);
    assert.equal(bundle.gearGroup.visible, true, `${id} gearGroup must appear when bay doors begin opening`);

    const noseTire = bundle.group.getObjectByName('nose_wheel_tire')!;
    const mainTireL = bundle.group.getObjectByName('main_wheel_tire_left')!;
    const mainTireR = bundle.group.getObjectByName('main_wheel_tire_right')!;
    assert.ok(noseTire && mainTireL && mainTireR, `${id} missing tire meshes`);

    const bayNoseBox = new THREE.Box3().setFromObject(noseTire);
    const bayMainLBox = new THREE.Box3().setFromObject(mainTireL);
    const bayMainRBox = new THREE.Box3().setFromObject(mainTireR);

    // At p=0.24, stowed tires must still sit neatly near hipY/belly well (not dangling down to runway yet)
    assert.ok(
      bayNoseBox.min.y > -profSpec.wheelBottomOffsetM * 0.65,
      `${id} nose tire at p=0.24 dropped too early (minY=${bayNoseBox.min.y.toFixed(3)}m)`
    );
    assert.ok(
      bayMainLBox.min.y > -profSpec.wheelBottomOffsetM * 0.65,
      `${id} main tire at p=0.24 dropped too early (minY=${bayMainLBox.min.y.toFixed(3)}m)`
    );
    // Retracted tires must NEVER protrude above upper wing/fuselage dorsal plane or cross onto opposite side!
    const maxSafeUpperY = id === 'a350' ? -0.9 : 0.15;
    assert.ok(
      bayNoseBox.max.y < maxSafeUpperY,
      `${id} nose tire clipped upper hull at p=0.24 (maxY=${bayNoseBox.max.y.toFixed(3)}m)`
    );
    assert.ok(
      bayMainLBox.max.y < maxSafeUpperY && bayMainRBox.max.y < maxSafeUpperY,
      `${id} main tire clipped above upper wing/hull at p=0.24 (maxY=${bayMainLBox.max.y.toFixed(3)}m)`
    );

    // 3. Mid-retraction sweep p = 0.50: zero wing/dorsal piercing during forward/inward fold
    bundle.updateGear(0.50, 0, 0, 0, 0);
    bundle.group.updateMatrixWorld(true);
    const midNoseBox = new THREE.Box3().setFromObject(noseTire);
    const midMainLBox = new THREE.Box3().setFromObject(mainTireL);
    const midMainRBox = new THREE.Box3().setFromObject(mainTireR);
    assert.ok(
      midNoseBox.max.y < maxSafeUpperY,
      `${id} nose tire clipped dorsal hull during transit p=0.50 (maxY=${midNoseBox.max.y.toFixed(3)}m)`
    );
    assert.ok(
      midMainLBox.max.y < maxSafeUpperY && midMainRBox.max.y < maxSafeUpperY,
      `${id} main tire clipped above wing during transit p=0.50 (maxY=${midMainLBox.max.y.toFixed(3)}m)`
    );
    // Symmetric L/R stowage check
    assert.ok(
      Math.abs(midMainLBox.min.y - midMainRBox.min.y) < 0.02,
      `${id} L/R main gear transit must stay symmetric`
    );

    // 4. Locked down p = 1.0 under loaded oleo compression + 3-point runway pitch trim -> exact y = 0.00m grounding
    const gearProf = computeGearTireDropProfile(profSpec, 1.0, 0.28, 0.24);
    bundle.updateGear(1.0, 0, 0.28, 0, 0.24);
    bundle.group.rotation.set(gearProf.oleoPitchTrimRad, 0, 0);
    bundle.group.position.set(0, gearProf.cgClearanceM, 0);
    bundle.group.updateMatrixWorld(true);

    const gndNoseBox = new THREE.Box3().setFromObject(noseTire);
    const gndMainLBox = new THREE.Box3().setFromObject(mainTireL);
    const gndMainRBox = new THREE.Box3().setFromObject(mainTireR);

    assert.ok(
      Math.abs(gndNoseBox.min.y) < 0.03,
      `${id} grounded nose tire minY=${gndNoseBox.min.y.toFixed(4)}m expected ~0.00m`
    );
    assert.ok(
      Math.abs(gndMainLBox.min.y) < 0.03 && Math.abs(gndMainRBox.min.y) < 0.03,
      `${id} grounded main tire minY=(${gndMainLBox.min.y.toFixed(4)}, ${gndMainRBox.min.y.toFixed(4)}) expected ~0.00m`
    );
  }
});

test('all aircraft feature layered cockpit optical glass covers, HUD sheen, X-15 quartz dial lenses, and A350 animated wipers', () => {
  // 1. Fighters & hypersonic jets: MFD glass covers, standby glass cover, HUD combiner sheen, distinct canopy preset uniforms
  for (const id of ['f16', 'f22', 'su57', 'a10', 'darkstar', 'f14'] as const) {
    const bundle = buildAircraftMesh(id, 0);
    bundle.setCockpitMode(true);
    for (const part of [
      'cockpit_mfd_left_glass',
      'cockpit_mfd_right_glass',
      'cockpit_standby_glass',
      'cockpit_hud_combiner_sheen',
      'cockpit_canopy_optics',
    ]) {
      const mesh = bundle.group.getObjectByName(part) as THREE.Mesh | undefined;
      assert.ok(mesh, `${id} missing cockpit glass mesh: ${part}`);
      const mat = mesh.material as THREE.ShaderMaterial;
      assert.equal(mat.transparent, true, `${id} ${part} must be transparent`);
      assert.equal(mat.depthWrite, false, `${id} ${part} must have depthWrite=false`);
    }
    const canopyMat = (bundle.group.getObjectByName('cockpit_canopy_optics') as THREE.Mesh)
      .material as THREE.ShaderMaterial;
    assert.ok(canopyMat.uniforms.uFresnelPower.value >= 3.5);
    assert.ok(canopyMat.uniforms.uCoatingStrength.value > 0.15);
  }

  // 2. X-15: dual-pane quartz canopy optics + convex 8-Ball FDAI watch-crystal dome + 4 flanking dial lenses
  const x15Bundle = buildAircraftMesh('x15', 0);
  x15Bundle.setCockpitMode(true);
  const x15CanopyMat = (x15Bundle.group.getObjectByName('cockpit_canopy_optics') as THREE.Mesh)
    .material as THREE.ShaderMaterial;
  assert.equal(x15CanopyMat.uniforms.uDualPaneSplit.value, 1.0);
  assert.ok(x15Bundle.group.getObjectByName('x15_fdai_dome_glass'), 'X-15 missing 8-Ball dome glass cover');
  for (let i = 1; i <= 4; i++) {
    assert.ok(x15Bundle.group.getObjectByName(`x15_dial_glass_${i}`), `X-15 missing dial glass cover ${i}`);
  }

  // 3. A350: 5 EFIS glass covers, ISIS glass cover, HUD combiner sheen, 6-pane wiper-capable canopy optics & animated wiper arms
  const a350Bundle = buildAircraftMesh('a350', 0);
  a350Bundle.setCockpitMode(true);
  for (let i = 0; i < 5; i++) {
    assert.ok(a350Bundle.group.getObjectByName(`a350_efis_glass_${i}`), `A350 missing EFIS glass cover ${i}`);
  }
  assert.ok(a350Bundle.group.getObjectByName('a350_isis_glass'), 'A350 missing ISIS glass cover');
  assert.ok(a350Bundle.group.getObjectByName('cockpit_hud_combiner_sheen'), 'A350 missing HUD combiner sheen');

  const wiperL = a350Bundle.group.getObjectByName('a350_wiper_left')!;
  const wiperR = a350Bundle.group.getObjectByName('a350_wiper_right')!;
  assert.ok(wiperL && wiperR, 'A350 missing animated cockpit wipers');
  a350Bundle.updateCockpit?.({
    daylightFactor: 0.7,
    isStalled: false,
    gForce: 1.0,
    throttle: 0.5,
    gearTransit: false,
    timeSec: 0.45,
    weatherWetness: 0.85,
    wiperActive: true,
    wiperPhase: 0.75,
    wiperAngleRad: -0.07,
  });
  assert.ok(Math.abs(wiperL.rotation.z - 0.07) < 0.001);
  assert.ok(Math.abs(wiperR.rotation.z - -0.07) < 0.001);
  const a350CanopyMat = (a350Bundle.group.getObjectByName('cockpit_canopy_optics') as THREE.Mesh)
    .material as THREE.ShaderMaterial;
  assert.equal(a350CanopyMat.uniforms.uWiperEnabled.value, 1.0);
  assert.equal(a350CanopyMat.uniforms.uPanelMullions.value, 6);
  a350Bundle.setCockpitMode(false);
  assert.equal(wiperL.visible, false);
});

test('landing gear brake discs glow orange-red per aircraft instance under heavy wheel braking', () => {
  const f16Cold = buildAircraftMesh('f16', 0);
  const f16Hot = buildAircraftMesh('f16', 0);
  const a350Hot = buildAircraftMesh('a350', 0);

  f16Cold.updateGear(1.0, 0, 0.2, 0, 0.2, 0.0);
  f16Hot.updateGear(1.0, 0, 0.2, 0, 0.2, 0.92);
  a350Hot.updateGear(1.0, 0, 0.2, 0, 0.2, 0.95);

  const getDiscIntensity = (bundle: ReturnType<typeof buildAircraftMesh>) => {
    let maxEmissive = 0;
    let found = 0;
    bundle.gearGroup.traverse((obj) => {
      if (obj.name === 'gear_brake_disc' && obj instanceof THREE.Mesh && obj.material instanceof THREE.MeshStandardMaterial) {
        found++;
        maxEmissive = Math.max(maxEmissive, obj.material.emissiveIntensity);
      }
    });
    assert.ok(found > 0, 'Expected at least one gear_brake_disc mesh');
    return maxEmissive;
  };

  assert.equal(getDiscIntensity(f16Cold), 0, 'Cold landing gear brakes must have 0 emissive glow');
  assert.ok(getDiscIntensity(f16Hot) > 1.5, 'Hot F-16 landing gear brake discs must glow strongly');
  assert.ok(getDiscIntensity(a350Hot) > 1.5, 'Hot A350 main bogie brake discs must glow strongly');
});

test('afterburner flames, heat haze, and plasma shaders preserve logdepthbuf, CustomBlending alpha, and safe renderOrder layering', () => {
  for (const chunk of [
    '#include <logdepthbuf_pars_vertex>',
    '#include <logdepthbuf_vertex>',
    '#include <logdepthbuf_pars_fragment>',
    '#include <logdepthbuf_fragment>',
  ]) {
    assert.ok(HeatDistortionShader.vertexShader.includes(chunk) || HeatDistortionShader.fragmentShader.includes(chunk), `HeatDistortionShader missing ${chunk}`);
    assert.ok(PlasmaSheathShader.vertexShader.includes(chunk) || PlasmaSheathShader.fragmentShader.includes(chunk), `PlasmaSheathShader missing ${chunk}`);
  }

  for (const id of ['f16', 'f22', 'su57', 'a10', 'darkstar', 'f14', 'x15'] as const) {
    const bundle = buildAircraftMesh(id, 0);
    assert.ok(bundle.afterburnerFlames.length >= 2, `${id} expected afterburner flame meshes`);

    for (const flame of bundle.afterburnerFlames) {
      assert.ok(
        flame.renderOrder >= 6 && flame.renderOrder <= 9,
        `${id} flame ${flame.name || '(unnamed)'} renderOrder=${flame.renderOrder} must stay in [6..9] above terrain/clouds/haze and below HUD (>=10)`
      );
      assert.equal(flame.frustumCulled, false, `${id} flame frustumCulled must be false`);
      const mat = flame.material as THREE.Material & { fog?: boolean };
      assert.equal(mat.transparent, true);
      assert.equal(mat.depthTest, true);
      assert.equal(mat.depthWrite, false);
      assert.equal(mat.blending, THREE.CustomBlending, `${id} flame must use CustomBlending to preserve WebGL alpha over Google Maps`);
      assert.equal(mat.blendEquation, THREE.AddEquation);
      assert.equal(mat.blendSrc, THREE.SrcAlphaFactor);
      assert.equal(mat.blendDst, THREE.OneFactor);
      assert.equal(mat.blendSrcAlpha, THREE.OneFactor);
      assert.equal(mat.blendDstAlpha, THREE.OneMinusSrcAlphaFactor);
      if ('fog' in mat) {
        assert.equal(mat.fog, false, `${id} flame fog must be disabled`);
      }
      if (mat instanceof THREE.ShaderMaterial) {
        assert.ok(mat.vertexShader.includes('#include <logdepthbuf_vertex>'), `${id} flame vertexShader missing logdepthbuf_vertex`);
        assert.ok(mat.fragmentShader.includes('#include <logdepthbuf_fragment>'), `${id} flame fragmentShader missing logdepthbuf_fragment`);
      }
    }

    for (const haze of bundle.heatHazeMeshes) {
      assert.equal(haze.renderOrder, 5, `${id} heatHazeMesh renderOrder must be 5`);
      assert.equal(haze.frustumCulled, false, `${id} heatHazeMesh frustumCulled must be false`);
      const hMat = haze.material as THREE.ShaderMaterial;
      assert.equal(hMat.depthTest, true);
      assert.equal(hMat.depthWrite, false);
    }
  }

  const x15 = buildAircraftMesh('x15', 0);
  const diamond0 = x15.group.getObjectByName('x15_mach_diamond_0') as THREE.Mesh;
  const dMat = diamond0.material as THREE.ShaderMaterial;
  assert.equal(diamond0.renderOrder, 9);
  assert.equal(diamond0.frustumCulled, false);
  assert.equal(dMat.blending, THREE.CustomBlending);
  assert.ok(dMat.vertexShader.includes('#include <logdepthbuf_vertex>'));
  assert.ok(dMat.fragmentShader.includes('#include <logdepthbuf_fragment>'));
});

test('computeTerrainPlumeDeflection lifts low-altitude nose-up plumes clear of terrain without shortening high-altitude plumes', () => {
  const highAlt = computeTerrainPlumeDeflection(
    { x: 0, y: 0, z: 5.5 },
    { x: 0, y: 0, z: 1 },
    7.0,
    0.45,
    { cgHeightAboveGroundM: 1200, localGroundNormal: new THREE.Vector3(0, 1, 0) }
  );
  assert.equal(highAlt.deflectAngleRad, 0);
  assert.equal(highAlt.lengthScale, 1);

  const noCtx = computeTerrainPlumeDeflection({ x: 0, y: 0, z: 5.5 }, { x: 0, y: 0, z: 1 }, 7.0, 0.45);
  assert.equal(noCtx.deflectAngleRad, 0);
  assert.equal(noCtx.lengthScale, 1);

  // Nose pitched up ~20 deg at 2.1m CG height above ground -> aft plume would clip terrain without deflection
  const axis = new THREE.Vector3();
  const pitchUpLow = computeTerrainPlumeDeflection(
    { x: 0, y: 0, z: 5.5 },
    { x: 0, y: 0, z: 1 },
    6.5,
    0.45,
    { cgHeightAboveGroundM: 2.1, localGroundNormal: new THREE.Vector3(0, 0.9397, -0.342) },
    axis
  );
  assert.ok(pitchUpLow.deflectAngleRad > 0.18, `Expected upward terrain deflection > 0.18 rad, got ${pitchUpLow.deflectAngleRad}`);
  assert.ok(pitchUpLow.minTipHeightM >= 0.22, `Expected deflected tip >= 0.22m AGL, got ${pitchUpLow.minTipHeightM}`);
  assert.ok(Math.abs(axis.length() - 1) < 1e-4, 'Deflection axis must remain unit normalized');

  // Sloped/banked terrain normal still resolves cleanly
  const bankedAxis = new THREE.Vector3();
  const bankedLow = computeTerrainPlumeDeflection(
    { x: -0.65, y: 0, z: 5.8 },
    { x: 0, y: 0, z: 1 },
    6.0,
    0.40,
    { cgHeightAboveGroundM: 2.0, localGroundNormal: new THREE.Vector3(0.24, 0.90, -0.36).normalize() },
    bankedAxis
  );
  assert.ok(bankedLow.deflectAngleRad > 0.15);
  assert.ok(bankedLow.minTipHeightM >= 0.22);

  // Live bundles deflect exhaust parent quaternion at low altitude and restore identity when climbing high
  const lowCtx = { cgHeightAboveGroundM: 2.0, localGroundNormal: new THREE.Vector3(0, 0.92, -0.39).normalize() };
  const highCtx = { cgHeightAboveGroundM: 850, localGroundNormal: new THREE.Vector3(0, 1, 0) };
  for (const id of ['f16', 'f22', 'su57', 'x15'] as const) {
    const bundle = buildAircraftMesh(id, 0);
    if (id === 'su57') {
      bundle.updateSurfaces(0.8, 0.2, 0.4, 0, false, 1.0, 22, false, false, 0.9, true, 0.016);
    }
    bundle.updateExhaust(1.0, 1.25, 1.5, 1.0, 4, lowCtx);
    const flameParent = bundle.afterburnerFlames[0].parent!;
    assert.ok(
      Math.abs(flameParent.quaternion.w - 1) > 1e-4,
      `${id} flame parent quaternion must deflect away from terrain at low altitude`
    );

    bundle.updateExhaust(1.0, 1.25, 2.0, 0.9, 850, highCtx);
    assert.ok(
      Math.abs(flameParent.quaternion.w - 1) < 1e-5,
      `${id} flame parent quaternion must reset to identity at cruise altitude`
    );
  }
});


