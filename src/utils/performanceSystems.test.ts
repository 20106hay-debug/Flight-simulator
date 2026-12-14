import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  VfxObjectPool,
  WingtipVortexRibbonSystem,
  MachVaporConeSystem,
  AdaptiveQualityController,
  classifyGpuRendererTier,
  classifyInitialQualityTier,
  getQualityPreset,
  computeAeroVaporState,
  computeLowAltWakeTrigger,
  computeMachVaporConeState,
  computeTireSkidTrigger,
  type QualityChangeReason,
  type QualityPresetConfig,
} from './performanceSystems';

test('computeTireSkidTrigger stays inactive when airborne, gear retracted, or parked/crawling', () => {
  assert.deepEqual(
    computeTireSkidTrigger({
      isOnGround: false,
      gearDown: true,
      speedMs: 75,
      gearCompression: 0.9,
      wheelBrakes: true,
      noseWheelSteerRad: 0.4,
      touchdownBurstRemaining: 0.8,
    }),
    { active: false, intensity: 0, includeNoseWheel: false }
  );

  assert.deepEqual(
    computeTireSkidTrigger({
      isOnGround: true,
      gearDown: false,
      speedMs: 40,
      gearCompression: 0,
      wheelBrakes: false,
      noseWheelSteerRad: 0,
      touchdownBurstRemaining: 0,
    }),
    { active: false, intensity: 0, includeNoseWheel: false }
  );

  assert.deepEqual(
    computeTireSkidTrigger({
      isOnGround: true,
      gearDown: true,
      speedMs: 3.5,
      gearCompression: 0.3,
      wheelBrakes: false,
      noseWheelSteerRad: 0.2,
      touchdownBurstRemaining: 0,
    }),
    { active: false, intensity: 0, includeNoseWheel: false }
  );
});

test('computeTireSkidTrigger activates on high-speed rollout, touchdown burst, braking, and hard steering', () => {
  // Fast rollout / taxi (>= 14 m/s)
  const fastRollout = computeTireSkidTrigger({
    isOnGround: true,
    gearDown: true,
    speedMs: 28,
    gearCompression: 0.3,
    wheelBrakes: false,
    noseWheelSteerRad: 0,
    touchdownBurstRemaining: 0,
  });
  assert.equal(fastRollout.active, true);
  assert.ok(fastRollout.intensity > 0.45 && fastRollout.intensity <= 1.0);
  assert.equal(fastRollout.includeNoseWheel, false);

  // Touchdown impact burst produces strong intensity
  const touchdown = computeTireSkidTrigger({
    isOnGround: true,
    gearDown: true,
    speedMs: 68,
    gearCompression: 0.85,
    wheelBrakes: false,
    noseWheelSteerRad: 0,
    touchdownBurstRemaining: 0.8,
  });
  assert.equal(touchdown.active, true);
  assert.ok(touchdown.intensity >= 0.95);

  // Wheel braking at significant taxi speed activates main + nosewheel skids
  const braking = computeTireSkidTrigger({
    isOnGround: true,
    gearDown: true,
    speedMs: 18,
    gearCompression: 0.46,
    wheelBrakes: true,
    noseWheelSteerRad: 0,
    touchdownBurstRemaining: 0,
  });
  assert.equal(braking.active, true);
  assert.equal(braking.includeNoseWheel, true);

  // Hard cornering at speed activates tire scrub on all wheels
  const cornering = computeTireSkidTrigger({
    isOnGround: true,
    gearDown: true,
    speedMs: 12,
    gearCompression: 0.3,
    wheelBrakes: false,
    noseWheelSteerRad: 0.32,
    touchdownBurstRemaining: 0,
  });
  assert.equal(cornering.active, true);
  assert.equal(cornering.includeNoseWheel, true);
});

test('VfxObjectPool.spawnTireSkid emits slope-aligned skid marks & smoke puffs that update and expire cleanly', () => {
  const scene = new THREE.Scene();
  const pool = new VfxObjectPool(scene);

  const origin = new THREE.Vector3(0, 6371000, 0);
  const wheelWorldPos = new THREE.Vector3(1.35, 6371000, 1.25);
  const travelDir = new THREE.Vector3(0, 0, -1);
  // Tilted 15-degree terrain slope normal
  const slopeNormal = new THREE.Vector3(0, Math.cos(Math.PI / 12), Math.sin(Math.PI / 12)).normalize();

  pool.spawnTireSkid(wheelWorldPos, origin, travelDir, slopeNormal, 0.85, 2.4, true, 1, true);

  const activeMarks = pool.skidMarks.filter((m) => m.active);
  const activePuffs = pool.tireSmokePuffs.filter((p) => p.active);
  assert.equal(activeMarks.length, 1);
  assert.equal(activePuffs.length, 2); // Touchdown burst spawns layered primary + secondary wake plumes
  assert.equal(activeMarks[0].mesh.visible, true);
  assert.equal(activePuffs[0].sprite.visible, true);

  // Skid mark mesh local +Y must align flush with slopeNormal
  const markUp = new THREE.Vector3(0, 1, 0).applyQuaternion(activeMarks[0].mesh.quaternion);
  assert.ok(markUp.angleTo(slopeNormal) < 0.01, `Expected skid mark aligned to slope normal, got angle ${markUp.angleTo(slopeNormal)}`);

  // Smoke sprite expands, rotates, and drifts upward/outward along ground vortex, then expires cleanly
  const initialScale = activePuffs[0].sprite.scale.x;
  const initialRot = activePuffs[0].sprite.material.rotation;
  pool.update(0.25, origin, slopeNormal, [], false, () => {});
  assert.ok(activePuffs[0].sprite.scale.x > initialScale, 'Smoke sprite should expand over lifetime');
  assert.notEqual(activePuffs[0].sprite.material.rotation, initialRot, 'Smoke sprite should swirl over lifetime');

  for (let i = 0; i < 45; i++) {
    pool.update(0.25, origin, slopeNormal, [], false, () => {});
  }
  assert.equal(pool.skidMarks.some((m) => m.active), false);
  assert.equal(pool.tireSmokePuffs.some((p) => p.active), false);
  assert.equal(activeMarks[0].mesh.visible, false);
  assert.equal(activePuffs[0].sprite.visible, false);

  pool.dispose();
});

test('off-runway rolling activates earthy dust plumes and soil tire tracks from moderate speed', () => {
  const offRunwayDecision = computeTireSkidTrigger({
    isOnGround: true,
    gearDown: true,
    speedMs: 9.5,
    gearCompression: 0.3,
    wheelBrakes: false,
    noseWheelSteerRad: 0,
    touchdownBurstRemaining: 0,
    isOffRunway: true,
  });
  assert.equal(offRunwayDecision.active, true);
  assert.ok(offRunwayDecision.intensity >= 0.35);

  const scene = new THREE.Scene();
  const pool = new VfxObjectPool(scene);
  const origin = new THREE.Vector3(0, 6371000, 0);
  const wheelPos = new THREE.Vector3(1.35, 6371000, 1.25);
  const fwd = new THREE.Vector3(0, 0, -1);
  const up = new THREE.Vector3(0, 1, 0);

  pool.spawnTireSkid(wheelPos, origin, fwd, up, 0.7, 2.0, true, 1, false, 'terrain');
  const mark = pool.skidMarks.find((m) => m.active)!;
  const puff = pool.tireSmokePuffs.find((p) => p.active)!;
  assert.ok(mark);
  assert.ok(puff);
  // Earthy dust & brown furrow colors
  const sColor = puff.sprite.material.color;
  assert.ok(sColor.r > sColor.b, 'Expected warm earthy dust color on off-runway terrain');

  pool.dispose();
});

test('VfxObjectPool supports 96-bullet / 28-explosion bursts, off-center muzzle origin, and elevated terrain impact', () => {
  const scene = new THREE.Scene();
  const pool = new VfxObjectPool(scene);
  assert.equal(pool.bullets.length, 96);
  assert.equal(pool.explosions.length, 28);

  const origin = new THREE.Vector3(0, 6371500, 0);
  const fwd = new THREE.Vector3(0, -1, 0); // Pointing straight down toward elevated plateau at 450m
  const up = new THREE.Vector3(0, 1, 0);
  const vel = new THREE.Vector3(0, 0, 0);
  const rot = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, -1), fwd);
  const muzzleOffset = new THREE.Vector3(-0.14, 6371500 - 9.1, 0);

  pool.spawnBullet(origin, fwd, vel, rot, muzzleOffset, 0.0045);
  const activeBullet = pool.bullets.find((b) => b.active)!;
  assert.ok(activeBullet, 'Bullet should activate');
  assert.ok(Math.abs(activeBullet.position.x - -0.14) < 1e-4, 'Bullet should spawn at off-center muzzle X');

  // Step 0.08s (~76m travel down from 6371490.9m -> ~6371414m, well below 6371000 + 450 + 3 = 6371453m)
  pool.update(0.08, origin, up, [], true, () => {}, 450);
  assert.equal(activeBullet.active, false, 'Bullet should detonate against elevated 450m terrain');
  assert.equal(pool.explosions.filter((e) => e.active).length, 1, 'Terrain impact should spawn explosion');
  assert.equal(pool.smokePuffs.filter((s) => s.active).length, 1, 'Terrain impact should spawn rising dust plume');

  pool.dispose();
});

test('computeLowAltWakeTrigger triggers on high-speed low passes and wet/ground-effect landing flares', () => {
  // Normal 4-arg high-speed low pass stays unchanged
  const fastOcean = computeLowAltWakeTrigger(12, 260, false, true);
  assert.equal(fastOcean.active, true);
  assert.equal(fastOcean.surface, 'ocean');
  assert.ok(fastOcean.intensity > 0.4);

  // Slow approach without ground effect or wetness stays inactive
  const dryHighApproach = computeLowAltWakeTrigger(10, 75, false, false, {
    groundEffectPct: 5,
    wetness: 0,
  });
  assert.equal(dryHighApproach.active, false);

  // Flare below 16m AGL with ground effect or wet runway activates gentle flare feedback
  const wetFlare = computeLowAltWakeTrigger(6, 78, false, false, {
    groundEffectPct: 48,
    wetness: 0.65,
  });
  assert.equal(wetFlare.active, true);
  assert.equal(wetFlare.surface, 'land');
  assert.ok(wetFlare.intensity > 0.05 && wetFlare.intensity <= 0.85);

  // Water planing on ocean surface emits wake spray above 10 m/s while dry land stays inactive
  const dryGrounded = computeLowAltWakeTrigger(0, 65, true, false, { isOnWater: false });
  assert.equal(dryGrounded.active, false);

  const waterPlaning = computeLowAltWakeTrigger(0, 58, true, true, { isOnWater: true });
  assert.equal(waterPlaning.active, true);
  assert.equal(waterPlaning.surface, 'ocean');
  assert.ok(waterPlaning.intensity > 0.45 && waterPlaning.intensity <= 1.0);
});

test('WingtipVortexRibbonSystem emits continuous tapered trails, handles break/clear, and expires nodes cleanly', () => {
  const scene = new THREE.Scene();
  const ribbons = new WingtipVortexRibbonSystem(scene);

  const rightAxis = new THREE.Vector3(1, 0, 0);
  const origin = new THREE.Vector3(0, 6372000, 0);

  for (let i = 0; i < 6; i++) {
    const z = -i * 12;
    const curOrigin = new THREE.Vector3(0, 6372000, z);
    ribbons.emit(
      new THREE.Vector3(-5, 6372000, z),
      new THREE.Vector3(5, 6372000, z),
      rightAxis,
      0.8,
      0.9,
      0.3
    );
    ribbons.update(0.05, curOrigin);
  }

  const counts = ribbons.getActiveNodeCounts();
  assert.equal(counts.left, 6);
  assert.equal(counts.right, 6);

  ribbons.endTrail();
  ribbons.emit(
    new THREE.Vector3(-5, 6372000, -140),
    new THREE.Vector3(5, 6372000, -140),
    rightAxis,
    0.7,
    0.9,
    0.3
  );
  ribbons.update(0.05, new THREE.Vector3(0, 6372000, -140));
  assert.equal(ribbons.getActiveNodeCounts().left, 7);

  // Advance beyond maxAge -> all nodes expire cleanly
  for (let i = 0; i < 25; i++) {
    ribbons.update(0.1, origin);
  }
  assert.deepEqual(ribbons.getActiveNodeCounts(), { left: 0, right: 0 });

  ribbons.emit(
    new THREE.Vector3(-5, 6372000, 0),
    new THREE.Vector3(5, 6372000, 0),
    rightAxis,
    0.8
  );
  ribbons.clear();
  assert.deepEqual(ribbons.getActiveNodeCounts(), { left: 0, right: 0 });

  ribbons.dispose();
});

test('computeMachVaporConeState activates cleanly in Mach 0.96-1.06 below 12 km and fades outside envelope', () => {
  const transonicPeak = computeMachVaporConeState({
    isOnGround: false,
    mach: 1.0,
    altitudeMeters: 1800,
    airDensityRatio: 0.85,
    weatherHumidity: 0.7,
  });
  assert.equal(transonicPeak.active, true);
  assert.ok(transonicPeak.intensity > 0.7, `Expected strong Mach 1.0 vapor cone, got ${transonicPeak.intensity}`);

  const subsonic = computeMachVaporConeState({
    isOnGround: false,
    mach: 0.82,
    altitudeMeters: 1800,
    airDensityRatio: 0.85,
  });
  const supersonic = computeMachVaporConeState({
    isOnGround: false,
    mach: 1.25,
    altitudeMeters: 1800,
    airDensityRatio: 0.85,
  });
  const highStrato = computeMachVaporConeState({
    isOnGround: false,
    mach: 1.0,
    altitudeMeters: 18000,
    airDensityRatio: 0.1,
  });
  assert.equal(subsonic.active, false);
  assert.equal(supersonic.active, false);
  assert.equal(highStrato.active, false);

  // Weather humidity amplifies low-altitude wingtip vortex intensity
  const dryVortex = computeAeroVaporState({
    isOnGround: false,
    altitudeMeters: 1200,
    gForce: 4.5,
    aoaDeg: 13,
    mach: 0.72,
    iasKnots: 320,
    weatherHumidity: 0.1,
  });
  const humidVortex = computeAeroVaporState({
    isOnGround: false,
    altitudeMeters: 1200,
    gForce: 4.5,
    aoaDeg: 13,
    mach: 0.72,
    iasKnots: 320,
    weatherHumidity: 0.9,
  });
  assert.ok(humidVortex.vortexIntensity > dryVortex.vortexIntensity);

  // Instantiation & disposal smoke check on MachVaporConeSystem
  const scene = new THREE.Scene();
  const cone = new MachVaporConeSystem(scene);
  const q = new THREE.Quaternion();
  cone.update({ isOnGround: false, mach: 1.0, altitudeMeters: 1500, airDensityRatio: 0.85 }, q, 16, 10, false, 1.0, 0.016);
  cone.update({ isOnGround: false, mach: 0.7, altitudeMeters: 1500, airDensityRatio: 0.85 }, q, 16, 10, false, 2.0, 0.016);
  cone.dispose();
});

test('classifyGpuRendererTier and classifyInitialQualityTier map hardware profiles to balanced tiers', () => {
  assert.equal(classifyGpuRendererTier('Google SwiftShader', false), 'software');
  assert.equal(classifyGpuRendererTier('ANGLE (Apple, Apple M3 Pro)', false), 'high');
  assert.equal(classifyGpuRendererTier('ANGLE (NVIDIA GeForce RTX 4070)', false), 'high');
  assert.equal(classifyGpuRendererTier('Adreno (TM) 740', false), 'high');
  assert.equal(classifyGpuRendererTier('Mali-G52 MC2', false), 'low');
  assert.equal(classifyGpuRendererTier('Adreno (TM) 618', false), 'low');
  assert.equal(classifyGpuRendererTier('Intel Iris Xe Graphics', false), 'mid');

  assert.equal(
    classifyInitialQualityTier({
      cores: 8,
      memoryGb: 8,
      isMobile: false,
      rawDpr: 2,
      isSoftwareGl: true,
      gpuRenderer: 'SwiftShader',
      gpuTierHint: 'software',
    }),
    'low'
  );

  assert.equal(
    classifyInitialQualityTier({
      cores: 4,
      memoryGb: 3,
      isMobile: true,
      rawDpr: 3,
      isSoftwareGl: false,
      gpuRenderer: 'Adreno (TM) 618',
      gpuTierHint: 'low',
    }),
    'low'
  );

  assert.equal(
    classifyInitialQualityTier({
      cores: 8,
      memoryGb: 4,
      isMobile: true,
      rawDpr: 2.5,
      isSoftwareGl: false,
      gpuRenderer: 'Mali-G68',
      gpuTierHint: 'mid',
    }),
    'medium'
  );

  assert.equal(
    classifyInitialQualityTier({
      cores: 8,
      memoryGb: 8,
      isMobile: true,
      rawDpr: 3,
      isSoftwareGl: false,
      gpuRenderer: 'Apple GPU',
      gpuTierHint: 'high',
    }),
    'high'
  );

  assert.equal(
    classifyInitialQualityTier({
      cores: 12,
      memoryGb: 16,
      isMobile: false,
      rawDpr: 2,
      isSoftwareGl: false,
      gpuRenderer: 'NVIDIA GeForce RTX 4080',
      gpuTierHint: 'high',
    }),
    'ultra'
  );
});

test('getQualityPreset scales DPR (0.85..1.5), terrain subdivision, DEM/tile budgets, buildings, and cloud/VFX density monotonically', () => {
  const desktopCaps = { isMobile: false, rawDpr: 2.0, isSoftwareGl: false };
  const low = getQualityPreset('low', desktopCaps);
  const med = getQualityPreset('medium', desktopCaps);
  const high = getQualityPreset('high', desktopCaps);
  const ultra = getQualityPreset('ultra', desktopCaps);

  assert.equal(low.maxDpr, 0.85);
  assert.equal(ultra.maxDpr, 1.5);
  assert.ok(low.terrainInnerSegs < med.terrainInnerSegs && med.terrainInnerSegs < high.terrainInnerSegs && high.terrainInnerSegs < ultra.terrainInnerSegs);
  assert.ok(low.maxPendingTiles < med.maxPendingTiles && med.maxPendingTiles < high.maxPendingTiles && high.maxPendingTiles < ultra.maxPendingTiles);
  assert.ok(low.demPrefetchIntervalFrames > med.demPrefetchIntervalFrames && med.demPrefetchIntervalFrames > high.demPrefetchIntervalFrames);
  assert.ok(low.buildingFullRadiusM < med.buildingFullRadiusM && med.buildingFullRadiusM < high.buildingFullRadiusM);
  assert.ok(low.maxDynamicBuildings < med.maxDynamicBuildings && med.maxDynamicBuildings < high.maxDynamicBuildings);
  assert.ok(low.cloudDensityScale < med.cloudDensityScale && med.cloudDensityScale < high.cloudDensityScale);
  assert.ok(low.vfxDensityScale < med.vfxDensityScale && med.vfxDensityScale < high.vfxDensityScale);
  assert.equal(low.enableShadows, false);
  assert.equal(low.enableTerrainBump, false);
  assert.equal(med.enableShadows, true);
  assert.equal(med.enableTerrainBump, true);
});

test('AdaptiveQualityController downgrades under sustained low FPS, respects hysteresis deadband, and delays upgrade via anti-oscillation hold', () => {
  let pixelRatio = 1;
  const mockRenderer = {
    setPixelRatio(r: number) {
      pixelRatio = r;
    },
    getContext() {
      return null;
    },
  } as unknown as THREE.WebGLRenderer;

  const events: Array<{ tier: string; reason: QualityChangeReason }> = [];
  const controller = new AdaptiveQualityController(mockRenderer, {
    capabilitiesOverride: {
      cores: 8,
      memoryGb: 8,
      isMobile: true,
      rawDpr: 3,
      isSoftwareGl: false,
      gpuRenderer: 'Apple GPU',
      gpuTierHint: 'high',
    },
    downgradeFpsThreshold: 35,
    upgradeFpsThreshold: 52,
    downgradeSustainSec: 1.5,
    upgradeSustainSec: 2.0,
    downgradeCooldownSec: 2.0,
    upgradeCooldownSec: 2.0,
    postDowngradeUpgradeHoldSec: 4.0,
    minSampleFrames: 12,
    onTierChange: (preset: QualityPresetConfig, reason: QualityChangeReason) => {
      events.push({ tier: preset.tier, reason });
    },
  });

  assert.equal(controller.getTier(), 'high');
  assert.equal(pixelRatio, getQualityPreset('high', controller.getHardwareCapabilities()).maxDpr);
  assert.deepEqual(events[0], { tier: 'high', reason: 'hardware' });

  // Hysteresis deadband (42 FPS) must remain stable on 'high'
  for (let i = 0; i < 120; i++) {
    controller.sampleFrame(1 / 42);
  }
  assert.equal(controller.getTier(), 'high');

  // Sustained low FPS (~26 FPS for > 2s) triggers step-down to 'medium'
  for (let i = 0; i < 90; i++) {
    controller.sampleFrame(1 / 26);
  }
  assert.equal(controller.getTier(), 'medium');
  assert.equal(events[events.length - 1].reason, 'fps_drop');
  assert.equal(pixelRatio, getQualityPreset('medium', controller.getHardwareCapabilities()).maxDpr);

  // Brief high-FPS spike during post-downgrade upgrade hold (4s) must NOT bounce immediately back up
  for (let i = 0; i < 120; i++) {
    controller.sampleFrame(1 / 60); // 2.0s elapsed < 4.0s hold
  }
  assert.equal(controller.getTier(), 'medium');

  // Sustained 60 FPS beyond hold + upgrade sustain promotes smoothly back to 'high'
  for (let i = 0; i < 300; i++) {
    controller.sampleFrame(1 / 60); // +5.0s elapsed
  }
  assert.equal(controller.getTier(), 'high');
  assert.equal(events[events.length - 1].reason, 'fps_headroom');
});





