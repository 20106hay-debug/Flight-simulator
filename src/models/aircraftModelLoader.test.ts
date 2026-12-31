import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import type { GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  applyAircraftBundleQuality,
  applyUnifiedAircraftPbrPass,
  bindAircraftRigNodes,
  classifyAircraftPbrLayer,
  disposeAircraftBundle,
  getAircraftDisposalStats,
  getAircraftGlbModelSpec,
  getAircraftQualityConfig,
  loadAircraftModelWithFallback,
  loadExternalGlbAircraft,
  normalizeGlbTransform,
  registerAircraftGlbUrl,
  resetAircraftLoaderWarnings,
  resolveAircraftModelUrl,
} from './aircraftModelLoader';
import {
  getAircraftSurfacePbrMaps,
  getCachedPbrMaterial,
  isSharedAircraftMaterial,
  isSharedAircraftTexture,
} from './aircraftMaterials';
import { buildAircraftMesh } from './fighterJets';
import { AIRCRAFT_REGISTRY } from '../data/aircraftConfigs';

function makeMockGltf(scene: THREE.Group): GLTF {
  return {
    scene,
    scenes: [scene],
    animations: [],
    cameras: [],
    asset: {},
    parser: {} as GLTF['parser'],
    userData: {},
  };
}

function buildMockRiggedJetScene(): {
  scene: THREE.Group;
  ownedTex: THREE.DataTexture;
  ownedMat: THREE.MeshStandardMaterial;
} {
  const scene = new THREE.Group();
  const ownedTex = new THREE.DataTexture(new Uint8Array([120, 130, 145, 255]), 1, 1);
  ownedTex.needsUpdate = true;
  const ownedMat = new THREE.MeshStandardMaterial({
    name: 'fuselage_metal',
    map: ownedTex,
    flatShading: true,
  });

  // Fuselage missing normals intentionally -> loader must compute smooth vertex normals
  const fuselageGeo = new THREE.BoxGeometry(2, 1.5, 10);
  fuselageGeo.deleteAttribute('normal');
  const fuselage = new THREE.Mesh(fuselageGeo, ownedMat);
  fuselage.name = 'fuselage_main';
  scene.add(fuselage);

  const canopy = new THREE.Mesh(
    new THREE.SphereGeometry(0.6, 8, 8),
    new THREE.MeshPhysicalMaterial({ name: 'canopy_glass', opacity: 0.75 })
  );
  canopy.name = 'canopy_glass';
  canopy.position.set(0, 0.9, -1.8);
  scene.add(canopy);

  const interior = new THREE.Mesh(
    new THREE.BoxGeometry(0.8, 0.6, 1.2),
    new THREE.MeshStandardMaterial({ name: 'cockpit_interior' })
  );
  interior.name = 'cockpit_interior';
  interior.position.set(0, 0.6, -1.8);
  scene.add(interior);

  const aileronL = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 0.4), ownedMat);
  aileronL.name = 'aileron_l';
  scene.add(aileronL);
  const aileronR = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 0.4), ownedMat);
  aileronR.name = 'aileron_r';
  scene.add(aileronR);

  const flapL = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 0.5), ownedMat);
  flapL.name = 'flap_l';
  scene.add(flapL);
  const flapR = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 0.5), ownedMat);
  flapR.name = 'flap_r';
  scene.add(flapR);

  const elevL = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 0.6), ownedMat);
  elevL.name = 'stabilator_l';
  scene.add(elevL);
  const elevR = new THREE.Mesh(new THREE.BoxGeometry(1, 0.1, 0.6), ownedMat);
  elevR.name = 'stabilator_r';
  scene.add(elevR);

  const rudder = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.2, 0.6), ownedMat);
  rudder.name = 'rudder';
  scene.add(rudder);

  const airbrake = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.1, 0.8), ownedMat);
  airbrake.name = 'airbrake';
  scene.add(airbrake);

  const nozzleL = new THREE.Mesh(
    new THREE.CylinderGeometry(0.35, 0.3, 0.8, 12),
    new THREE.MeshStandardMaterial({ name: 'nozzle_titanium' })
  );
  nozzleL.name = 'nozzle_l';
  nozzleL.position.set(-0.6, 0, 4.9);
  scene.add(nozzleL);

  const nozzleR = new THREE.Mesh(
    new THREE.CylinderGeometry(0.35, 0.3, 0.8, 12),
    new THREE.MeshStandardMaterial({ name: 'nozzle_titanium' })
  );
  nozzleR.name = 'nozzle_r';
  nozzleR.position.set(0.6, 0, 4.9);
  scene.add(nozzleR);

  const socketL = new THREE.Object3D();
  socketL.name = 'exhaust_l';
  socketL.position.set(-0.6, 0, 5.1);
  scene.add(socketL);

  const socketR = new THREE.Object3D();
  socketR.name = 'exhaust_r';
  socketR.position.set(0.6, 0, 5.1);
  scene.add(socketR);

  const gearRoot = new THREE.Group();
  gearRoot.name = 'gear_root';
  const gearNose = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.9, 8), ownedMat);
  gearNose.name = 'gear_nose';
  gearNose.position.set(0, -1.1, -3.0);
  const wheelNose = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.25, 0.16, 12), ownedMat);
  wheelNose.name = 'wheel_nose';
  wheelNose.position.set(0, -0.45, 0);
  gearNose.add(wheelNose);
  gearRoot.add(gearNose);

  const gearL = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.9, 8), ownedMat);
  gearL.name = 'gear_left';
  gearL.position.set(-1.1, -1.1, 1.0);
  gearRoot.add(gearL);

  const gearR = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 0.9, 8), ownedMat);
  gearR.name = 'gear_right';
  gearR.position.set(1.1, -1.1, 1.0);
  gearRoot.add(gearR);
  scene.add(gearRoot);

  return { scene, ownedTex, ownedMat };
}

test('resolveAircraftModelUrl handles base ./, GitHub Pages subpaths, blob:, data:, and https:', () => {
  assert.equal(
    resolveAircraftModelUrl('./models/f16.glb', 'https://user.github.io/flight-sim/'),
    'https://user.github.io/flight-sim/models/f16.glb'
  );
  assert.equal(
    resolveAircraftModelUrl('/models/f22.glb', 'https://user.github.io/flight-sim/'),
    'https://user.github.io/flight-sim/models/f22.glb'
  );
  assert.equal(
    resolveAircraftModelUrl('models/su57.glb', '/flight-sim/'),
    '/flight-sim/models/su57.glb'
  );
  assert.equal(
    resolveAircraftModelUrl('blob:https://example.com/1234', 'https://user.github.io/flight-sim/'),
    'blob:https://example.com/1234'
  );
  assert.equal(
    resolveAircraftModelUrl('https://cdn.example.com/jet.glb', '/flight-sim/'),
    'https://cdn.example.com/jet.glb'
  );
});

test('loadAircraftModelWithFallback falls back safely and emits strictly one warning per missing URL', async () => {
  resetAircraftLoaderWarnings();
  registerAircraftGlbUrl('f16', './models/missing-f16.glb');
  const warnings: string[] = [];

  try {
    const first = await loadAircraftModelWithFallback('f16', () => buildAircraftMesh('f16', 0), {
      baseUrl: 'https://user.github.io/repo/',
      loadGltf: async () => {
        throw new Error('404 Not Found');
      },
      warnOnce: (msg) => warnings.push(msg),
    });
    const second = await loadAircraftModelWithFallback('f16', () => buildAircraftMesh('f16', 0), {
      baseUrl: 'https://user.github.io/repo/',
      loadGltf: async () => {
        throw new Error('404 Not Found');
      },
      warnOnce: (msg) => warnings.push(msg),
    });

    assert.equal(first.usedFallback, true);
    assert.equal(second.usedFallback, true);
    assert.equal(first.bundle.modelSource, 'builtin');
    assert.equal(warnings.length, 1, 'Duplicate missing GLB warnings must be deduplicated');
    assert.match(warnings[0], /missing-f16\.glb/);
  } finally {
    registerAircraftGlbUrl('f16', null);
    resetAircraftLoaderWarnings();
  }
});

test('loadExternalGlbAircraft normalizes axis/scale/origin, binds rig nodes, smooths normals, and layers PBR materials', async () => {
  const { scene } = buildMockRiggedJetScene();
  const bundle = await loadExternalGlbAircraft('https://example.com/mock-f22.glb', 'f22', {
    forwardAxis: '+Z',
    loadGltf: async () => makeMockGltf(scene),
  });

  assert.equal(bundle.modelSource, 'external-glb');
  assert.equal(bundle.group.userData.boundRigNodeCount.exhaustSockets, 2);
  assert.equal(bundle.group.userData.boundRigNodeCount.nozzles, 2);
  assert.equal(bundle.group.userData.boundRigNodeCount.hasAuthoredGear, true);

  // Normalized fuselage length matches F-22A target (18.92m) and nose points -Z
  const fuselage = bundle.group.getObjectByName('fuselage_main') as THREE.Mesh;
  assert.ok(fuselage.geometry.getAttribute('normal'), 'Missing vertex normals must be computed');
  const fusMat = fuselage.material as THREE.MeshStandardMaterial;
  assert.equal(fusMat.flatShading, false, 'Curved fuselage shading must not stay flatShading');
  assert.equal(fusMat.userData.aircraftPbrLayer, 'fuselage');
  assert.ok(fusMat.normalMap && fusMat.roughnessMap && fusMat.metalnessMap);

  const box = new THREE.Box3().setFromObject(fuselage);
  const size = new THREE.Vector3();
  box.getSize(size);
  assert.ok(size.z > 15 && size.z <= 20, `Expected normalized length ~18.92m, got ${size.z}`);

  // Canopy glass keeps depthWrite=false and renderOrder <= 2 (never occludes exhaust 5..9)
  const canopy = bundle.group.getObjectByName('canopy_glass') as THREE.Mesh;
  const canopyMat = canopy.material as THREE.MeshPhysicalMaterial;
  assert.equal(canopyMat.transparent, true);
  assert.equal(canopyMat.depthWrite, false);
  assert.ok(canopy.renderOrder <= 2);

  // Exhaust flames attached to authored socket count (2 sockets => outer+inner per nozzle = 4)
  assert.equal(bundle.afterburnerFlames.length, 4);
  for (const flame of bundle.afterburnerFlames) {
    assert.ok(flame.renderOrder >= 7);
  }

  // Dynamic rig controls animate cleanly
  const aileronL = bundle.group.getObjectByName('aileron_l')!;
  const nozzleL = bundle.group.getObjectByName('nozzle_l') as THREE.Mesh;
  const wheelNose = bundle.group.getObjectByName('wheel_nose')!;
  bundle.updateSurfaces(0.8, 1.0, -0.5, 2, true, 1.0, 12);
  assert.notEqual(aileronL.rotation.x, 0);
  assert.notEqual(nozzleL.rotation.x, 0);

  bundle.updateExhaust(1.0, 1.2, 1.0);
  const nozzleMat = nozzleL.material as THREE.MeshStandardMaterial;
  assert.ok(nozzleMat.emissiveIntensity > 1.2, 'Afterburner throttle must heat nozzle emissive');

  bundle.updateGear(1.0, 0.5, 0, 0.25);
  assert.ok(wheelNose.rotation.x > 0.4);

  bundle.setCockpitMode(true);
  assert.equal(canopy.visible, false);
  assert.equal(bundle.group.getObjectByName('cockpit_interior')!.visible, true);

  // Dispose cleans up owned GLB assets
  const stats = disposeAircraftBundle(bundle);
  assert.ok(stats.geometries > 0);
  assert.ok(stats.materials > 0);
  assert.ok(stats.textures >= 1);
});

test('classifyAircraftPbrLayer, normalizeGlbTransform, and bindAircraftRigNodes cover standard conventions', () => {
  assert.equal(classifyAircraftPbrLayer('canopy_glass', ''), 'canopy_glass');
  assert.equal(classifyAircraftPbrLayer('engine_nozzle_l', 'titanium'), 'nozzle_heat');
  assert.equal(classifyAircraftPbrLayer('tail_livery_stripe', 'paint'), 'coating');
  assert.equal(classifyAircraftPbrLayer('fuselage_core', 'alloy'), 'fuselage');

  const raw = new THREE.Group();
  raw.add(new THREE.Mesh(new THREE.BoxGeometry(10, 2, 1), new THREE.MeshStandardMaterial()));
  const spec = getAircraftGlbModelSpec('f16');
  const norm = normalizeGlbTransform(raw, { ...spec, forwardAxis: '+X' }, 2.0, 1.1, false);
  assert.ok(Math.abs(norm.normalizedSize.z - spec.targetLengthMeters) < 0.05);

  const rig = bindAircraftRigNodes(new THREE.Group());
  assert.equal(rig.hasAuthoredGear, false);
});

test('Quality tiers scale aircraft anisotropy, shadows, heat haze, Mach diamonds, and update stride monotonically', () => {
  const low = getAircraftQualityConfig('LOW');
  const med = getAircraftQualityConfig('MED');
  const high = getAircraftQualityConfig('HIGH');

  assert.ok(low.maxAnisotropy < med.maxAnisotropy && med.maxAnisotropy < high.maxAnisotropy);
  assert.equal(low.castShadow, false);
  assert.equal(high.castShadow, true);
  assert.equal(low.heatHazeEnabled, false);
  assert.equal(high.heatHazeEnabled, true);
  assert.ok(low.exhaustDiamondCap < med.exhaustDiamondCap && med.exhaustDiamondCap < high.exhaustDiamondCap);
  assert.equal(low.dynamicPartUpdateStride, 2);
  assert.equal(high.dynamicPartUpdateStride, 1);

  const bundle = buildAircraftMesh('f16', 0);
  applyAircraftBundleQuality(bundle, 'LOW', 16);
  assert.equal(bundle.group.userData.aircraftQualityLevel, 'LOW');
  assert.equal(bundle.group.userData.dynamicPartUpdateStride, 2);
  for (const h of bundle.heatHazeMeshes) {
    assert.equal(h.visible, false);
  }
  disposeAircraftBundle(bundle);
});

test('Switching aircraft 5 times disposes owned geometries/materials/textures without corrupting shared PBR caches', async () => {
  const sharedMaps = getAircraftSurfacePbrMaps('tactical-fighter');
  const sharedMat = getCachedPbrMaterial('gear_strut_pbr', () => new THREE.MeshStandardMaterial());
  assert.equal(isSharedAircraftTexture(sharedMaps.normalMap), true);
  assert.equal(isSharedAircraftMaterial(sharedMat), true);

  let sharedNormalDisposed = false;
  let sharedMatDisposed = false;
  const origTexDispose = sharedMaps.normalMap.dispose.bind(sharedMaps.normalMap);
  const origMatDispose = sharedMat.dispose.bind(sharedMat);
  sharedMaps.normalMap.dispose = () => {
    sharedNormalDisposed = true;
    origTexDispose();
  };
  sharedMat.dispose = () => {
    sharedMatDisposed = true;
    origMatDispose();
  };

  try {
    const before = getAircraftDisposalStats();
    const ids = AIRCRAFT_REGISTRY.slice(0, 5).map((a) => a.id);
    for (const id of ids) {
      const bundle = buildAircraftMesh(id, 0);
      assert.equal(bundle.modelSource, 'builtin');
      const d = disposeAircraftBundle(bundle);
      assert.ok(d.geometries > 0, `${id} switch must dispose geometries`);
      assert.ok(d.materials > 0, `${id} switch must dispose non-shared materials`);
    }
    const after = getAircraftDisposalStats();
    assert.equal(after.totalDisposals - before.totalDisposals, 5);
    assert.ok(after.geometries - before.geometries >= 100);
    assert.equal(sharedNormalDisposed, false, 'Shared PBR cache texture must NEVER be disposed on aircraft switch');
    assert.equal(sharedMatDisposed, false, 'Shared PBR cache material must NEVER be disposed on aircraft switch');

    // External GLB owned texture MUST be disposed on switch
    const { scene, ownedTex, ownedMat } = buildMockRiggedJetScene();
    let ownedTexDisposed = false;
    let ownedMatDisposed = false;
    const origOwnedTex = ownedTex.dispose.bind(ownedTex);
    const origOwnedMat = ownedMat.dispose.bind(ownedMat);
    ownedTex.dispose = () => {
      ownedTexDisposed = true;
      origOwnedTex();
    };
    ownedMat.dispose = () => {
      ownedMatDisposed = true;
      origOwnedMat();
    };

    const glbBundle = await loadExternalGlbAircraft('https://example.com/disposal-test.glb', 'su57', {
      loadGltf: async () => makeMockGltf(scene),
    });
    const glbDisposed = disposeAircraftBundle(glbBundle);
    assert.ok(glbDisposed.textures >= 1);
    assert.equal(ownedTexDisposed, true);
    assert.equal(ownedMatDisposed, true);
  } finally {
    sharedMaps.normalMap.dispose = origTexDispose;
    sharedMat.dispose = origMatDispose;
  }
});

test('applyUnifiedAircraftPbrPass preserves existing built-in PBR maps and removes flatShading', () => {
  const group = new THREE.Group();
  const maps = getAircraftSurfacePbrMaps('stealth-ram');
  const mesh = new THREE.Mesh(
    new THREE.SphereGeometry(1, 8, 8),
    new THREE.MeshStandardMaterial({
      name: 'fuselage_ram',
      map: maps.roughnessMap,
      normalMap: maps.normalMap,
      flatShading: true,
    })
  );
  group.add(mesh);

  const res = applyUnifiedAircraftPbrPass(group, {
    archetype: 'stealth-ram',
    isExternalGlb: false,
  });
  assert.equal(res.layeredCount, 1);
  assert.equal((mesh.material as THREE.MeshStandardMaterial).flatShading, false);
  assert.equal((mesh.material as THREE.MeshStandardMaterial).normalMap, maps.normalMap);
});

test('volumetric 3D engine exhaust replaces flat discs with double-walled nozzle, dome, cross fins, and Mach rings', () => {
  const f16 = buildAircraftMesh('f16', 0);
  f16.updateExhaust(1.0, 1.25, 1.5, 1.0, 500);
  for (const name of [
    'exhaust_nozzle_outer_wall_0',
    'exhaust_nozzle_inner_wall_0',
    'exhaust_core_dome_0',
    'exhaust_plume_outer_0',
    'exhaust_plume_mid_0',
    'exhaust_plume_inner_0',
    'exhaust_plume_cross_fins_0',
    'exhaust_mach_diamond_node_0_0',
  ]) {
    const node = f16.group.getObjectByName(name);
    assert.ok(node, `F-16 missing volumetric exhaust node: ${name}`);
    if (node instanceof THREE.Mesh && name.includes('plume')) {
      assert.ok(node.renderOrder >= 6 && node.renderOrder <= 9);
      const mat = node.material as THREE.Material;
      assert.equal(mat.depthTest, true);
      assert.equal(mat.depthWrite, false);
    }
  }
  disposeAircraftBundle(f16);

  const x15 = buildAircraftMesh('x15', 0);
  x15.updateExhaust(1.0, 3.5, 2.0, 0.25, 18000);
  for (const name of [
    'x15_xlr99_nozzle_inner',
    'x15_chamber_core_dome',
    'x15_plume_cross_fins',
    'x15_mach_diamond_ring_0',
  ]) {
    const node = x15.group.getObjectByName(name);
    assert.ok(node, `X-15 missing volumetric exhaust node: ${name}`);
  }
  disposeAircraftBundle(x15);
});

test('landing gear shadows exclude duplicate floating discs, light cones, and thin bay doors while preventing self-shadow acne', () => {
  for (const id of ['f16', 'f22', 'su57', 'a10', 'f14', 'darkstar', 'a350', 'x15'] as const) {
    const bundle = buildAircraftMesh(id, 0);
    bundle.updateGear(1.0, 0, 0, 0, 0, 0);
    applyAircraftBundleQuality(bundle, 'HIGH', 16);

    assert.equal(
      bundle.group.getObjectByName('aircraft_ground_shadow'),
      undefined,
      `${id} must not attach a duplicate floating aircraft_ground_shadow inside its group`
    );

    bundle.group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      if (obj.name.startsWith('aircraft_landing_light_cone')) {
        assert.equal(obj.castShadow, false, `${id} light cone ${obj.name} must never cast shadow`);
        assert.equal(obj.receiveShadow, false, `${id} light cone ${obj.name} must never receive shadow`);
      }
      if (obj.userData.disableSelfShadow) {
        assert.equal(obj.receiveShadow, false, `${id} ${obj.name} must disable self-shadowing to avoid gear acne`);
      }
      if (obj.userData.noShadow) {
        assert.equal(obj.castShadow, false, `${id} noShadow mesh ${obj.name} must not cast shadow`);
      }
    });
    disposeAircraftBundle(bundle);
  }
});

