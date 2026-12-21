import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  type SurfaceArchetype,
  generateSobelNormalBuffer,
  getAircraftSurfacePbrMaps,
  setMaxAircraftTextureAnisotropy,
  getMaxAircraftTextureAnisotropy,
  ensurePlanarBoxUvs,
  normalizeExtrudeWingUvs,
  createAircraftSkinTextureHiRes,
  createF22RamSkinTextureHiRes,
  createSu57DigitalSplinterTextureHiRes,
  createA10GhostGreyTextureHiRes,
  createDarkstarThermalTileTextureHiRes,
  createF14TomcatSkinTextureHiRes,
  createA350LiveryTextureHiRes,
  createX15InconelSkinTextureHiRes,
} from './aircraftMaterials';
import { AIRCRAFT_REGISTRY } from '../data/aircraftConfigs';
import { buildAircraftMesh } from './fighterJets';

test('generateSobelNormalBuffer maps flat heightfield to neutral tangent normal (128,128,255)', () => {
  const w = 8;
  const h = 8;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = 128;
    rgba[i * 4 + 1] = 128;
    rgba[i * 4 + 2] = 128;
    rgba[i * 4 + 3] = 255;
  }
  const normals = generateSobelNormalBuffer(rgba, w, h, 2.4);
  assert.equal(normals.length, rgba.length);
  for (let i = 0; i < w * h; i++) {
    assert.equal(normals[i * 4], 128);
    assert.equal(normals[i * 4 + 1], 128);
    assert.equal(normals[i * 4 + 2], 255);
    assert.equal(normals[i * 4 + 3], 255);
  }
});

test('generateSobelNormalBuffer produces unit-length tilted normals across recessed seams with tileable wrap', () => {
  const w = 16;
  const h = 16;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Recessed vertical seam along x === 0 (tests wrap-around across tile boundary too)
      const val = x === 0 ? 40 : 140;
      const idx = (y * w + x) * 4;
      rgba[idx] = val;
      rgba[idx + 1] = val;
      rgba[idx + 2] = val;
      rgba[idx + 3] = 255;
    }
  }
  const normals = generateSobelNormalBuffer(rgba, w, h, 2.5);
  // Pixel at x=1 has recessed seam to its left -> surface tilts -X into groove -> R < 96
  const rightWallIdx = (8 * w + 1) * 4;
  assert.ok(normals[rightWallIdx] < 96, `Expected -X inward normal tilt on right seam wall, got ${normals[rightWallIdx]}`);
  // Pixel at x=15 (wrapped left neighbor of x=0 seam) -> surface tilts +X into groove -> R > 160
  const leftWallIdx = (8 * w + 15) * 4;
  assert.ok(normals[leftWallIdx] > 160, `Expected +X inward normal tilt on wrapped left seam wall, got ${normals[leftWallIdx]}`);

  // Check unit vector magnitude at sampled normal
  const nx = (normals[rightWallIdx] / 255) * 2 - 1;
  const ny = (normals[rightWallIdx + 1] / 255) * 2 - 1;
  const nz = (normals[rightWallIdx + 2] / 255) * 2 - 1;
  const len = Math.hypot(nx, ny, nz);
  assert.ok(Math.abs(len - 1.0) < 0.03, `Expected unit normal length ~1.0, got ${len}`);
});

test('PBR map cache & anisotropy synchronization update all archetypes consistently', () => {
  const archetypes: SurfaceArchetype[] = [
    'tactical-fighter',
    'stealth-ram',
    'weathered-cas',
    'thermal-tiles',
    'civilian-airliner',
    'inconel-rocket',
    'titanium-nozzle',
    'landing-strut',
    'tire-tread',
  ];

  setMaxAircraftTextureAnisotropy(16);
  assert.equal(getMaxAircraftTextureAnisotropy(), 16);

  for (const arch of archetypes) {
    const mapsA = getAircraftSurfacePbrMaps(arch);
    const mapsB = getAircraftSurfacePbrMaps(arch);
    assert.equal(mapsA, mapsB, `Expected cached PBR bundle identity for ${arch}`);
    for (const tex of [mapsA.normalMap, mapsA.bumpMap, mapsA.roughnessMap, mapsA.metalnessMap]) {
      assert.equal(tex.colorSpace, THREE.NoColorSpace);
      assert.equal(tex.generateMipmaps, true);
      assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter);
      assert.equal(tex.magFilter, THREE.LinearFilter);
      assert.equal(tex.anisotropy, 16);
    }
  }

  // Dynamic renderer capability sync updates existing cached textures
  setMaxAircraftTextureAnisotropy(8);
  assert.equal(getMaxAircraftTextureAnisotropy(), 8);
  assert.equal(getAircraftSurfacePbrMaps('stealth-ram').normalMap.anisotropy, 8);
  setMaxAircraftTextureAnisotropy(16);
});

test('Albedo generators cache per palette and enforce SRGBColorSpace + mipmaps', () => {
  const f16a = createAircraftSkinTextureHiRes('#495059');
  const f16b = createAircraftSkinTextureHiRes('#495059');
  assert.equal(f16a, f16b);
  assert.equal(f16a.colorSpace, THREE.SRGBColorSpace);

  const skins = [
    createF22RamSkinTextureHiRes('#68727d', '#9ba5b0'),
    createSu57DigitalSplinterTextureHiRes('#8ba1b2', '#3f4c58'),
    createA10GhostGreyTextureHiRes('#7b8288', '#5c6369'),
    createDarkstarThermalTileTextureHiRes('#14161a'),
    createF14TomcatSkinTextureHiRes('#8d969e', '#1a1d21'),
    createA350LiveryTextureHiRes('#eef2f6', '#0f4c81'),
    createX15InconelSkinTextureHiRes('#12151a', '#f59e0b'),
  ];
  for (const tex of skins) {
    assert.equal(tex.colorSpace, THREE.SRGBColorSpace);
    assert.equal(tex.generateMipmaps, true);
    assert.equal(tex.minFilter, THREE.LinearMipmapLinearFilter);
    assert.equal(tex.magFilter, THREE.LinearFilter);
  }
});

test('ensurePlanarBoxUvs and normalizeExtrudeWingUvs generate valid UV coordinates', () => {
  const box = new THREE.BoxGeometry(2, 1, 4).toNonIndexed();
  box.deleteAttribute('uv');
  assert.equal(box.getAttribute('uv'), undefined);
  ensurePlanarBoxUvs(box, 2.0);
  const uv = box.getAttribute('uv');
  assert.ok(uv && uv.count === box.getAttribute('position').count);
  let hasNonZero = false;
  for (let i = 0; i < uv.count; i++) {
    if (Math.abs(uv.getX(i)) > 0.01 || Math.abs(uv.getY(i)) > 0.01) {
      hasNonZero = true;
      break;
    }
  }
  assert.ok(hasNonZero, 'Expected non-zero planar box UVs');
  box.dispose();

  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(6.4, 0);
  shape.lineTo(6.4, 3.2);
  shape.lineTo(0, 3.2);
  shape.closePath();
  const extrude = new THREE.ExtrudeGeometry(shape, { depth: 0.2, bevelEnabled: false });
  normalizeExtrudeWingUvs(extrude, 3.2);
  const extUv = extrude.getAttribute('uv');
  let maxU = 0;
  for (let i = 0; i < extUv.count; i++) {
    maxU = Math.max(maxU, Math.abs(extUv.getX(i)));
  }
  assert.ok(maxU <= 2.1, `Expected normalized extrude UVs <= 2.1 tiles, got ${maxU}`);
  extrude.dispose();
});

test('All 7 aircraft models attach full PBR maps (map, normalMap, roughnessMap, metalnessMap) and valid UVs', () => {
  for (const cfg of AIRCRAFT_REGISTRY) {
    const bundle = buildAircraftMesh(cfg.id, 0);
    let texturedPbrMeshes = 0;
    let missingUvCount = 0;

    bundle.group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (!mat) return;
      if (
        (mat instanceof THREE.MeshStandardMaterial || mat instanceof THREE.MeshPhysicalMaterial) &&
        mat.map &&
        mat.normalMap &&
        mat.roughnessMap &&
        mat.metalnessMap
      ) {
        texturedPbrMeshes++;
        assert.equal(mat.map.colorSpace, THREE.SRGBColorSpace, `${cfg.id} albedo map must be sRGB`);
        assert.equal(mat.normalMap.colorSpace, THREE.NoColorSpace, `${cfg.id} normalMap must be NoColorSpace`);
        assert.equal(mat.roughnessMap.colorSpace, THREE.NoColorSpace, `${cfg.id} roughnessMap must be NoColorSpace`);
        assert.equal(mat.metalnessMap.colorSpace, THREE.NoColorSpace, `${cfg.id} metalnessMap must be NoColorSpace`);
        if (!obj.geometry.getAttribute('uv')) {
          missingUvCount++;
        }
      }
    });

    assert.ok(texturedPbrMeshes >= 3, `${cfg.id}: expected >= 3 full PBR textured meshes, found ${texturedPbrMeshes}`);
    assert.equal(missingUvCount, 0, `${cfg.id}: found ${missingUvCount} PBR-textured meshes missing UVs`);
  }
});

test('Phase 3 control blowback, nozzle thermal emissive ramp, and Mach diamond quality cap operate accurately', async () => {
  const {
    computeControlSurfaceBlowbackScale,
    computeNozzleThermalEmissive,
  } = await import('./jetShared');

  assert.equal(computeControlSurfaceBlowbackScale(0.45, 1.0), 1.0);
  assert.equal(computeControlSurfaceBlowbackScale(0.65, 1.0), 1.0);
  const superBlowback = computeControlSurfaceBlowbackScale(2.0, 1.0);
  const highAltBlowback = computeControlSurfaceBlowbackScale(2.0, 0.12);
  assert.ok(superBlowback < 0.75 && superBlowback >= 0.56, `Expected stiffened supersonic throw, got ${superBlowback}`);
  assert.ok(highAltBlowback > superBlowback, 'Thinner air at altitude reduces aerodynamic blowback stiffness');

  const idleGlow = computeNozzleThermalEmissive(0.0, false);
  const milGlow = computeNozzleThermalEmissive(0.7, false);
  const abGlow = computeNozzleThermalEmissive(1.0, false);
  assert.ok(idleGlow.intensity < milGlow.intensity && milGlow.intensity < abGlow.intensity);
  assert.equal(abGlow.colorHex, '#ffedd5');
  assert.equal(computeNozzleThermalEmissive(1.0, true).colorHex, '#bae6fd');

  // Verify Mach diamond quality cap on built F-16C limits visible diamonds strictly at full AB
  const f16 = buildAircraftMesh('f16', 0);
  f16.group.userData.setExhaustDiamondCap?.(3);
  f16.updateExhaust(1.0, 1.2, 1.0, 1.0, 1000);
  let visibleDiamonds = 0;
  f16.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.renderOrder === 9 && obj.visible) {
      visibleDiamonds++;
    }
  });
  assert.equal(visibleDiamonds, 3, 'LOW preset diamond cap (3) must hide diamonds 4 & 5');

  f16.group.userData.setExhaustDiamondCap?.(5);
  f16.updateExhaust(1.0, 1.2, 1.0, 1.0, 1000);
  visibleDiamonds = 0;
  f16.group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.renderOrder === 9 && obj.visible) {
      visibleDiamonds++;
    }
  });
  assert.equal(visibleDiamonds, 5, 'HIGH preset diamond cap (5) restores all 5 Mach diamonds');
});

test('Phase 3 VFX systems enforce logdepthbuf, unoccluded 360° renderOrder (>=4), and quality-tier vortex node cap', async () => {
  const {
    WingtipVortexRibbonSystem,
    MachVaporConeSystem,
    VfxObjectPool,
  } = await import('../utils/performanceSystems');

  const scene = new THREE.Scene();
  const vfxPool = new VfxObjectPool(scene);
  const vortex = new WingtipVortexRibbonSystem(scene);
  const cone = new MachVaporConeSystem(scene);

  const leftRibbon = scene.getObjectByName('wingtip_vortex_left') as THREE.Mesh;
  const rightRibbon = scene.getObjectByName('wingtip_vortex_right') as THREE.Mesh;
  assert.ok(leftRibbon && rightRibbon);
  assert.equal(leftRibbon.renderOrder, 4, 'wingtip vortices must render above clouds (<=3) and below exhaust (5..9)');
  assert.equal(rightRibbon.renderOrder, 4);

  // Quality cap trims excess vortex trail nodes immediately
  for (let i = 0; i < 40; i++) {
    vortex.emit(new THREE.Vector3(-5, 0, -i * 5), new THREE.Vector3(5, 0, -i * 5), new THREE.Vector3(1, 0, 0), 0.8);
  }
  assert.equal(vortex.getActiveNodeCounts().left, 40);
  vortex.setQualityScale(0.4);
  assert.ok(vortex.getActiveNodeCounts().left <= 18, `Expected trimmed LOW node cap <=18, got ${vortex.getActiveNodeCounts().left}`);

  const primaryCone = scene.getObjectByName('mach_vapor_cone_primary') as THREE.Mesh;
  const secondaryCone = scene.getObjectByName('mach_vapor_cone_secondary') as THREE.Mesh;
  assert.ok(primaryCone && secondaryCone);
  assert.ok(primaryCone.renderOrder >= 6 && primaryCone.renderOrder <= 7);
  assert.ok(secondaryCone.renderOrder >= 6 && secondaryCone.renderOrder <= 7);
  const coneMat = primaryCone.material as THREE.ShaderMaterial;
  assert.match(coneMat.vertexShader, /#include <logdepthbuf_vertex>/);
  assert.match(coneMat.fragmentShader, /#include <logdepthbuf_fragment>/);
  assert.equal(primaryCone.frustumCulled, false);

  vfxPool.dispose();
  vortex.dispose();
  cone.dispose();
});
