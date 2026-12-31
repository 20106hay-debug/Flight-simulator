import * as THREE from 'three';
import {
  ALL_BREAKUP_PART_IDS,
  BREAKUP_PART_SPECS,
  type BreakupAeroBias,
  type BreakupPartId,
  type DebrisKinematicsState,
  type ImpactEvalInput,
  type ImpactEvalResult,
  type SoftbodyDamageState,
  type SoftbodyPaperDollSnapshot,
  type SoftbodyQualityBudget,
  buildPaperDollSnapshot,
  classifyNodeNameToBreakupPart,
  computeBreakupAeroBias,
  computeSoftbodyVertexDisplacement,
  createInitialSoftbodyDamageState,
  evaluateSoftbodyImpact,
  getSoftbodyQualityBudget,
  stepDebrisFragment,
} from '../physics/softbodyBreakup';
import {
  RapierDebrisWorld,
  type RapierWorldDiagnostics,
} from '../physics/rapierDebrisWorld';
import type { EffectiveQualityLevel } from '../utils/performanceSystems';

export interface SoftbodyParticleSpawnFn {
  (
    worldPos: THREE.Vector3,
    origin: THREE.Vector3,
    velocity: THREE.Vector3,
    scale: number,
    maxAgeSec: number,
    colorHex: string,
    gravityHint?: number
  ): void;
}

export interface SoftbodyImpactCallbacks {
  spawnParticle?: SoftbodyParticleSpawnFn;
  onCameraShake?: (amplitude: number) => void;
  onImpactSfx?: (intensity: number, isBreakup: boolean) => void;
}

export interface SoftbodyStatusSnapshot {
  enabled: boolean;
  dentCount: number;
  detachedCount: number;
  airframeHealthPct: number;
  detachedLabels: string[];
  hasDamage: boolean;
  lastHitLabel: string | null;
  lastSeverity: 'none' | 'dent' | 'breakup';
  paperDoll: SoftbodyPaperDollSnapshot;
  tornPanelsCount: number;
  groundMarksCount: number;
  rapier: RapierWorldDiagnostics;
}

interface DeformedMeshRecord {
  mesh: THREE.Mesh;
  originalGeometry: THREE.BufferGeometry;
  clonedGeometry: THREE.BufferGeometry;
  restPositions: Float32Array;
}

interface SlicedFuselageMeshRecord {
  mesh: THREE.Mesh;
  originalGeometry: THREE.BufferGeometry;
  frontGeometry: THREE.BufferGeometry;
  aftGeometry: THREE.BufferGeometry;
  aftCloneMesh: THREE.Mesh;
  wasDeformedBeforeSplit: boolean;
}

interface MovedWholeMeshRecord {
  mesh: THREE.Object3D;
  originalParent: THREE.Object3D;
  localPos: THREE.Vector3;
  localQuat: THREE.Quaternion;
  localScale: THREE.Vector3;
  originalVisible: boolean;
}

interface FuselageSplitState {
  active: boolean;
  splitZ: number;
  slicedMeshes: SlicedFuselageMeshRecord[];
  movedMeshes: MovedWholeMeshRecord[];
  bulkheadCaps: THREE.Mesh[];
  wrapper: THREE.Group | null;
}

interface PartNodeBinding {
  partId: BreakupPartId;
  node: THREE.Object3D;
  originalParent: THREE.Object3D;
  localPos: THREE.Vector3;
  localQuat: THREE.Quaternion;
  localScale: THREE.Vector3;
  originalVisible: boolean;
  localCenter: THREE.Vector3;
  radiusM: number;
}

interface DetachedFragmentRecord {
  partId: BreakupPartId;
  wrapper: THREE.Group;
  innerPivot: THREE.Group;
  bindings: PartNodeBinding[];
  anchorOrigin: THREE.Vector3;
  basisUp: THREE.Vector3;
  basisEast: THREE.Vector3;
  basisNorth: THREE.Vector3;
  kin: DebrisKinematicsState;
  smokeCooldown: number;
  rapierId: number;
}

interface ShardParticle {
  active: boolean;
  anchorOrigin: THREE.Vector3;
  basisUp: THREE.Vector3;
  basisEast: THREE.Vector3;
  basisNorth: THREE.Vector3;
  kin: DebrisKinematicsState;
  scale: number;
  maxAgeSec: number;
  color: THREE.Color;
}

interface SmokeAnchor {
  partId: BreakupPartId;
  localPos: THREE.Vector3;
  isEngineOrFuel: boolean;
  cooldown: number;
}

interface TornPanelRecord {
  hingeGroup: THREE.Group;
  baseOpenAngle: number;
  flutterPhase: number;
  flutterAmp: number;
  axis: 'x' | 'z';
  rapierId: number;
}

interface GroundMarkRecord {
  active: boolean;
  anchorOrigin: THREE.Vector3;
  basisUp: THREE.Vector3;
  basisEast: THREE.Vector3;
  basisNorth: THREE.Vector3;
  localX: number;
  localY: number;
  localZ: number;
  yawRad: number;
  widthM: number;
  lengthM: number;
  ageSec: number;
  maxAgeSec: number;
}

const MAX_SHARD_POOL = 72;
const MAX_TORN_PANELS = 8;
const MAX_GROUND_MARKS = 96;

const _tmpBox = new THREE.Box3();
const _tmpCenter = new THREE.Vector3();
const _tmpSize = new THREE.Vector3();
const _tmpWorldPos = new THREE.Vector3();
const _tmpVel = new THREE.Vector3();
const _tmpZero = new THREE.Vector3();
const _tmpDelta = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _qYawHelper = new THREE.Quaternion();
const _tmpMat = new THREE.Matrix4();
const _tmpScale = new THREE.Vector3();
const _tmpEuler = new THREE.Euler();
const _tmpBasisEast = new THREE.Vector3();
const _tmpBasisNorth = new THREE.Vector3();
const _tmpBasisUp = new THREE.Vector3();
const _tmpSouth = new THREE.Vector3();
const _tmpRefNorth = new THREE.Vector3(0, 1, 0);

function buildLocalTangentBasis(
  origin: THREE.Vector3,
  outEast: THREE.Vector3,
  outUp: THREE.Vector3,
  outNorth: THREE.Vector3
): void {
  outUp.copy(origin);
  if (outUp.lengthSq() < 1e-6) {
    outUp.set(0, 1, 0);
  } else {
    outUp.normalize();
  }
  _tmpRefNorth.set(0, 1, 0);
  if (Math.abs(outUp.dot(_tmpRefNorth)) > 0.96) {
    _tmpRefNorth.set(1, 0, 0);
  }
  outEast.crossVectors(_tmpRefNorth, outUp).normalize();
  outNorth.crossVectors(outUp, outEast).normalize();
}

/**
 * Runtime Three.js controller bridging pure two-stage soft-body/breakup physics
 * with live aircraft scene graphs using floating-origin-safe tangent debris frames.
 *
 * Resource safety invariants:
 * - Never mutates shared cached BufferGeometries (clones lazily once per deformed mesh).
 * - Never disposes shared PBR materials/textures owned by aircraftMaterials.ts.
 * - Restores exact original geometry & parent transforms on Repair / dispose.
 * - Strictly disposes cloned geometries + controller-owned shard geometry/material.
 */
export class SoftbodyBreakupController {
  private readonly scene: THREE.Scene;
  private readonly debrisRoot = new THREE.Group();
  private readonly shardGeometry: THREE.BoxGeometry;
  private readonly shardMaterial: THREE.MeshStandardMaterial;
  private readonly shardMesh: THREE.InstancedMesh;
  private readonly shards: ShardParticle[] = [];
  private shardCursor = 0;

  private readonly groundMarkGeometry: THREE.PlaneGeometry;
  private readonly groundMarkMaterial: THREE.MeshBasicMaterial;
  private readonly groundMarkMesh: THREE.InstancedMesh;
  private readonly groundMarks: GroundMarkRecord[] = [];
  private groundMarkCursor = 0;

  private readonly tornPanelGeometry: THREE.BoxGeometry;
  private readonly tornPanelMaterial: THREE.MeshStandardMaterial;
  private tornPanels: TornPanelRecord[] = [];

  private aircraftGroup: THREE.Group | null = null;
  private partBindings = new Map<BreakupPartId, PartNodeBinding[]>();
  private deformedMeshes = new Map<THREE.Mesh, DeformedMeshRecord>();
  private detachedFragments: DetachedFragmentRecord[] = [];
  private smokeAnchors: SmokeAnchor[] = [];

  private damageState: SoftbodyDamageState = createInitialSoftbodyDamageState();
  private cachedBias: BreakupAeroBias = computeBreakupAeroBias(this.damageState);
  private cachedPaperDoll: SoftbodyPaperDollSnapshot = buildPaperDollSnapshot(
    this.damageState,
    this.cachedBias
  );
  private readonly rapierWorld = new RapierDebrisWorld();
  private nextRapierId = 1;
  private enabled = false;
  private qualityLevel: EffectiveQualityLevel = 'HIGH';
  private budget: SoftbodyQualityBudget = getSoftbodyQualityBudget('HIGH');
  private deformFrameCounter = 0;
  private impactCooldown = 0;
  private fuselageSplitZ = 1.2;
  private canSliceFuselage = false;
  private bulkheadMaterial: THREE.MeshStandardMaterial;
  private fuselageSplitState: FuselageSplitState = {
    active: false,
    splitZ: 1.2,
    slicedMeshes: [],
    movedMeshes: [],
    bulkheadCaps: [],
    wrapper: null,
  };

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.debrisRoot.name = 'softbody_debris_root';
    this.debrisRoot.frustumCulled = false;
    this.scene.add(this.debrisRoot);

    this.shardGeometry = new THREE.BoxGeometry(0.46, 0.12, 0.62);
    this.shardMaterial = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.52,
      metalness: 0.72,
    });
    this.bulkheadMaterial = new THREE.MeshStandardMaterial({
      color: 0x181c22,
      roughness: 0.92,
      metalness: 0.35,
      emissive: 0x3b1206,
      emissiveIntensity: 0.45,
      side: THREE.DoubleSide,
    });
    this.tornPanelGeometry = new THREE.BoxGeometry(0.85, 0.045, 1.15);
    this.tornPanelGeometry.translate(0, 0, 0.55); // pivot at leading tear edge
    this.tornPanelMaterial = new THREE.MeshStandardMaterial({
      color: 0x262b33,
      roughness: 0.78,
      metalness: 0.58,
      emissive: 0x2b0b02,
      emissiveIntensity: 0.25,
      side: THREE.DoubleSide,
    });
    this.groundMarkGeometry = new THREE.PlaneGeometry(1, 1);
    this.groundMarkGeometry.rotateX(-Math.PI / 2);
    this.groundMarkMaterial = new THREE.MeshBasicMaterial({
      color: 0x111317,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.groundMarkMesh = new THREE.InstancedMesh(
      this.groundMarkGeometry,
      this.groundMarkMaterial,
      MAX_GROUND_MARKS
    );
    this.groundMarkMesh.name = 'softbody_ground_marks';
    this.groundMarkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.groundMarkMesh.frustumCulled = false;
    this.groundMarkMesh.count = 0;
    this.groundMarkMesh.visible = false;
    this.debrisRoot.add(this.groundMarkMesh);

    this.shardMesh = new THREE.InstancedMesh(
      this.shardGeometry,
      this.shardMaterial,
      MAX_SHARD_POOL
    );
    this.shardMesh.name = 'softbody_metal_shards';
    this.shardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.shardMesh.frustumCulled = false;
    this.shardMesh.count = 0;
    this.debrisRoot.add(this.shardMesh);

    for (let i = 0; i < MAX_SHARD_POOL; i++) {
      this.shards.push({
        active: false,
        anchorOrigin: new THREE.Vector3(),
        basisUp: new THREE.Vector3(0, 1, 0),
        basisEast: new THREE.Vector3(1, 0, 0),
        basisNorth: new THREE.Vector3(0, 0, -1),
        kin: {
          pos: { x: 0, y: 0, z: 0 },
          vel: { x: 0, y: 0, z: 0 },
          rotEuler: { x: 0, y: 0, z: 0 },
          angVel: { x: 0, y: 0, z: 0 },
          radiusM: 0.25,
          ageSec: 0,
          onGround: false,
          bounceCount: 0,
          isEngineOrFuel: false,
        },
        scale: 1,
        maxAgeSec: 8,
        color: new THREE.Color(0x64748b),
      });
    }
    for (let i = 0; i < MAX_GROUND_MARKS; i++) {
      this.groundMarks.push({
        active: false,
        anchorOrigin: new THREE.Vector3(),
        basisUp: new THREE.Vector3(0, 1, 0),
        basisEast: new THREE.Vector3(1, 0, 0),
        basisNorth: new THREE.Vector3(0, 0, -1),
        localX: 0,
        localY: 0,
        localZ: 0,
        yawRad: 0,
        widthM: 0.8,
        lengthM: 2.8,
        ageSec: 0,
        maxAgeSec: 36,
      });
    }
  }

  public setEnabled(enabled: boolean): void {
    const next = Boolean(enabled);
    if (this.enabled === next) return;
    this.enabled = next;
    if (next) {
      this.rapierWorld.setQualityLevel(this.qualityLevel);
      void this.rapierWorld.activate();
    } else {
      this.rapierWorld.deactivate();
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setQualityLevel(level: EffectiveQualityLevel): void {
    this.qualityLevel = level;
    this.budget = getSoftbodyQualityBudget(level);
    this.rapierWorld.setQualityLevel(level);
    // Trim excess detached debris wrappers if quality drops on mobile
    while (this.detachedFragments.length > this.budget.maxDebris) {
      const oldest = this.detachedFragments.shift();
      if (oldest) {
        this.restoreDetachedRecord(oldest);
      }
    }
  }

  public getDamageState(): SoftbodyDamageState {
    return this.damageState;
  }

  public getAeroBias(): BreakupAeroBias {
    return this.cachedBias;
  }

  public getStatusSnapshot(): SoftbodyStatusSnapshot {
    const lastId = this.damageState.lastHitPartId;
    let activeGroundMarks = 0;
    for (let i = 0; i < MAX_GROUND_MARKS; i++) {
      if (this.groundMarks[i].active) activeGroundMarks++;
    }
    return {
      enabled: this.enabled,
      dentCount: this.damageState.dentCount,
      detachedCount: this.damageState.detachedCount,
      airframeHealthPct: this.damageState.airframeHealthPct,
      detachedLabels: this.cachedBias.detachedLabels,
      hasDamage:
        this.damageState.dentCount > 0 ||
        this.damageState.detachedCount > 0 ||
        this.tornPanels.length > 0,
      lastHitLabel: lastId ? BREAKUP_PART_SPECS[lastId].labelZh : null,
      lastSeverity: this.damageState.lastSeverity,
      paperDoll: this.cachedPaperDoll,
      tornPanelsCount: this.tornPanels.length,
      groundMarksCount: activeGroundMarks,
      rapier: this.rapierWorld.getDiagnostics(),
    };
  }

  public getAvailablePartIds(): BreakupPartId[] {
    const ids = Array.from(this.partBindings.keys());
    if (this.canSliceFuselage && !ids.includes('fuselage_aft')) {
      ids.push('fuselage_aft');
    }
    return ids;
  }

  /**
   * Returns a camera target offset in aircraft-relative coordinates.
   * Defaults to (0,0,0) (main/front airframe). If the front airframe has no visible solid meshes,
   * safely falls back to a surviving detached debris fragment so the camera never goes black or loses lock.
   */
  public getCameraTrackOffset(out: THREE.Vector3): boolean {
    let frontVisible = false;
    if (this.aircraftGroup && this.aircraftGroup.visible) {
      this.aircraftGroup.traverse((obj) => {
        if (frontVisible) return;
        if (obj instanceof THREE.Mesh && obj.visible && obj.geometry) {
          const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
          if (mat && mat.transparent && mat.opacity < 0.35) return;
          frontVisible = true;
        }
      });
    }
    if (frontVisible) {
      out.set(0, 0, 0);
      return true;
    }
    for (let i = 0; i < this.detachedFragments.length; i++) {
      const w = this.detachedFragments[i].wrapper;
      if (w && w.visible) {
        out.copy(w.position);
        return true;
      }
    }
    out.set(0, 0, 0);
    return false;
  }

  /**
   * Scans the newly active aircraft group (built-in or GLB) to index detachable subtrees.
   * Automatically repairs and clears any previous aircraft's debris & cloned buffers first.
   */
  public attachAircraft(group: THREE.Group | null): void {
    this.repairAll();
    this.partBindings.clear();
    this.canSliceFuselage = false;
    this.fuselageSplitZ = 1.2;
    this.aircraftGroup = group;
    if (!group) return;

    // Ensure matrices are current before computing local bounding boxes
    group.updateMatrixWorld(true);
    const invGroupMat = new THREE.Matrix4().copy(group.matrixWorld).invert();

    for (const child of group.children) {
      if (child instanceof THREE.Light) continue;
      if (!child.visible && child.name !== 'landing_gear') continue;

      let meshCount = 0;
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh) meshCount++;
      });
      if (meshCount === 0) continue;

      _tmpBox.makeEmpty();
      child.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.geometry) {
          if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
          if (obj.geometry.boundingBox) {
            _tmpMat.multiplyMatrices(invGroupMat, obj.matrixWorld);
            const childBox = obj.geometry.boundingBox.clone().applyMatrix4(_tmpMat);
            _tmpBox.union(childBox);
          }
        }
      });
      if (_tmpBox.isEmpty()) continue;

      _tmpBox.getCenter(_tmpCenter);
      _tmpBox.getSize(_tmpSize);

      // Classify named nodes first, then safe spatial fallback for unnamed wings/nose/tails
      let partId = classifyNodeNameToBreakupPart(child.name, _tmpCenter.x, _tmpCenter.z);
      if (!partId && !child.name) {
        const sizeMax = Math.max(_tmpSize.x, _tmpSize.y, _tmpSize.z);
        if (sizeMax > 0.7 && sizeMax < 16) {
          if (Math.abs(_tmpCenter.x) > 2.3 && _tmpCenter.z > -3.5 && _tmpCenter.z < 5.0) {
            partId = _tmpCenter.x < 0 ? 'left_wing' : 'right_wing';
          } else if (_tmpCenter.z > 4.6 && Math.abs(_tmpCenter.x) > 0.75) {
            partId = _tmpCenter.x < 0 ? 'left_tail' : 'right_tail';
          } else if (_tmpCenter.z < -5.4 && Math.abs(_tmpCenter.x) < 1.1 && Math.abs(_tmpCenter.y) < 1.2) {
            partId = 'nose';
          }
        }
      }
      if (!partId) continue;

      const binding: PartNodeBinding = {
        partId,
        node: child,
        originalParent: group,
        localPos: child.position.clone(),
        localQuat: child.quaternion.clone(),
        localScale: child.scale.clone(),
        originalVisible: child.visible,
        localCenter: _tmpCenter.clone(),
        radiusM: THREE.MathUtils.clamp(_tmpSize.length() * 0.24, 0.35, 2.2),
      };
      const list = this.partBindings.get(partId) ?? [];
      list.push(binding);
      this.partBindings.set(partId, list);
    }

    // Measure longitudinal airframe Z span to determine safe mid-fuselage cut plane for single-mesh hulls
    _tmpBox.makeEmpty();
    group.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.visible || !obj.geometry) return;
      const lower = (obj.name || '').toLowerCase();
      if (lower.includes('flame') || lower.includes('plume') || lower.includes('haze') || lower.includes('plasma') || lower.includes('shadow')) {
        return;
      }
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (mat && mat.transparent && mat.opacity < 0.45) return;
      if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
      if (!obj.geometry.boundingBox) return;
      _tmpMat.multiplyMatrices(invGroupMat, obj.matrixWorld);
      const b = obj.geometry.boundingBox.clone().applyMatrix4(_tmpMat);
      _tmpBox.union(b);
    });
    if (!_tmpBox.isEmpty()) {
      _tmpBox.getSize(_tmpSize);
      // Cut slightly aft of cockpit / mid-section (48% back from nose -Z toward tail +Z)
      if (_tmpSize.z >= 5.0) {
        this.fuselageSplitZ = _tmpBox.min.z + _tmpSize.z * 0.52;
        this.canSliceFuselage = true;
      }
    }
  }

  /**
   * Evaluates and applies a collision/scrape impact to the active aircraft.
   * Safe no-op when mode is disabled or cooling down.
   */
  public applyImpact(params: {
    origin: THREE.Vector3;
    aircraftQuat: THREE.Quaternion;
    aircraftVel: THREE.Vector3;
    localPoint: THREE.Vector3;
    localNormal: THREE.Vector3;
    impactSpeedMs: number;
    groundAltitudeM: number;
    partHint?: ImpactEvalInput['partHint'];
    isWater?: boolean;
    force?: boolean;
    callbacks?: SoftbodyImpactCallbacks;
  }): ImpactEvalResult | null {
    if (!this.enabled || !this.aircraftGroup) return null;
    if (!params.force && this.impactCooldown > 0) return null;

    const availableParts = this.getAvailablePartIds();
    const evalResult = evaluateSoftbodyImpact(this.damageState, {
      localPoint: {
        x: params.localPoint.x,
        y: params.localPoint.y,
        z: params.localPoint.z,
      },
      localNormal: {
        x: params.localNormal.x,
        y: params.localNormal.y,
        z: params.localNormal.z,
      },
      impactSpeedMs: params.impactSpeedMs,
      partHint: params.partHint,
      availableParts: availableParts.length > 0 ? availableParts : ALL_BREAKUP_PART_IDS,
      isWater: params.isWater,
    });

    if (evalResult.severity === 'none') return evalResult;

    this.impactCooldown = evalResult.severity === 'breakup' ? 0.22 : 0.14;
    this.cachedBias = computeBreakupAeroBias(this.damageState);
    this.cachedPaperDoll = buildPaperDollSnapshot(this.damageState, this.cachedBias);

    // Stage 1: soft-body inward vertex denting on nearby attached meshes (throttled by quality tier)
    this.deformFrameCounter += 1;
    if (
      params.force ||
      evalResult.severity === 'breakup' ||
      this.deformFrameCounter % this.budget.deformFrameStride === 0
    ) {
      this.applyVertexDentToAirframe(
        params.localPoint,
        params.localNormal,
        evalResult.dentRadiusM,
        evalResult.dentStrength * 0.34
      );
    }

    // Spawn hinged semi-detached torn skin/cowling panel on strong hits or breakup
    if (
      (evalResult.severity === 'breakup' || evalResult.dentStrength >= 0.58) &&
      this.tornPanels.length < MAX_TORN_PANELS
    ) {
      this.spawnTornPanelAt(params.localPoint, evalResult.primaryPartId);
    }

    // Impact sparks, orange fireball core & thick black smoke burst
    const cb = params.callbacks;
    if (cb?.spawnParticle) {
      _tmpWorldPos
        .copy(params.localPoint)
        .applyQuaternion(params.aircraftQuat)
        .add(params.origin);
      const isBreakup = evalResult.severity === 'breakup';
      const sparkCount = Math.max(
        3,
        Math.round((isBreakup ? 14 : 6) * this.budget.particleDensity)
      );
      for (let i = 0; i < sparkCount; i++) {
        _tmpVel
          .copy(params.aircraftVel)
          .multiplyScalar(0.32)
          .addScaledVector(
            _tmpZero.set((Math.random() - 0.5) * 32, Math.random() * 18 + 5, (Math.random() - 0.5) * 32),
            1
          );
        const colorHex = params.isWater
          ? '#e0f2fe'
          : i % 3 === 0
          ? '#fde047'
          : '#fb923c';
        cb.spawnParticle(
          _tmpWorldPos,
          params.origin,
          _tmpVel,
          isBreakup ? 0.5 + Math.random() * 0.45 : 0.32 + Math.random() * 0.25,
          isBreakup ? 0.45 + Math.random() * 0.3 : 0.28 + Math.random() * 0.2,
          colorHex,
          0.55
        );
      }
      if (isBreakup && !params.isWater) {
        // Dense orange-yellow fireball blast core + rising charcoal black smoke clouds
        const fireCount = Math.max(4, Math.round(10 * this.budget.particleDensity));
        for (let i = 0; i < fireCount; i++) {
          _tmpVel
            .copy(params.aircraftVel)
            .multiplyScalar(0.18)
            .addScaledVector(
              _tmpZero.set((Math.random() - 0.5) * 20, 4 + Math.random() * 14, (Math.random() - 0.5) * 20),
              1
            );
          const coreColor = i % 3 === 0 ? '#fde047' : i % 2 === 0 ? '#ff6b00' : '#f97316';
          cb.spawnParticle(
            _tmpWorldPos,
            params.origin,
            _tmpVel,
            1.6 + Math.random() * 1.4,
            0.55 + Math.random() * 0.45,
            coreColor,
            0.92
          );
        }
        const sootCount = Math.max(4, Math.round(9 * this.budget.particleDensity));
        for (let i = 0; i < sootCount; i++) {
          _tmpVel
            .copy(params.aircraftVel)
            .multiplyScalar(0.12)
            .addScaledVector(
              _tmpZero.set((Math.random() - 0.5) * 16, 6 + Math.random() * 12, (Math.random() - 0.5) * 16),
              1
            );
          cb.spawnParticle(
            _tmpWorldPos,
            params.origin,
            _tmpVel,
            2.1 + Math.random() * 1.5,
            2.2 + Math.random() * 1.4,
            i % 2 === 0 ? '#09090b' : '#1f2937',
            0.82
          );
        }
      }
    }

    // Stage 2: detach broken structural subtrees into independent rigid-body debris fragments
    if (evalResult.newlyDetached.length > 0) {
      for (const partId of evalResult.newlyDetached) {
        this.detachPart(
          partId,
          params.origin,
          params.aircraftQuat,
          params.aircraftVel,
          params.groundAltitudeM,
          params.impactSpeedMs,
          Boolean(params.isWater)
        );
      }
      this.spawnMetalShards(
        params.origin,
        params.aircraftQuat,
        params.aircraftVel,
        params.localPoint,
        params.groundAltitudeM,
        params.impactSpeedMs,
        Boolean(params.isWater)
      );
      this.cachedPaperDoll = buildPaperDollSnapshot(this.damageState, this.cachedBias);
    }

    cb?.onCameraShake?.(evalResult.cameraShakeAmp);
    cb?.onImpactSfx?.(evalResult.sfxIntensity, evalResult.severity === 'breakup');

    return evalResult;
  }

  private spawnTornPanelAt(localPoint: THREE.Vector3, partId: BreakupPartId): void {
    if (!this.aircraftGroup) return;
    const hingeGroup = new THREE.Group();
    hingeGroup.name = `torn_panel_${partId}_${this.tornPanels.length}`;
    // Place panel cleanly near the damaged skin surface without covering cockpit view
    const clampedZ = THREE.MathUtils.clamp(localPoint.z, -5.8, 3.8);
    const sideSign = localPoint.x >= 0 ? 1 : -1;
    hingeGroup.position.set(
      THREE.MathUtils.clamp(localPoint.x * 0.55, -1.6, 1.6),
      THREE.MathUtils.clamp(localPoint.y + 0.35, -0.35, 0.85),
      clampedZ
    );
    const plate = new THREE.Mesh(this.tornPanelGeometry, this.tornPanelMaterial);
    plate.scale.set(
      0.55 + Math.random() * 0.45,
      1,
      0.55 + Math.random() * 0.55
    );
    plate.rotation.set(
      (Math.random() - 0.5) * 0.25,
      sideSign * (0.2 + Math.random() * 0.35),
      sideSign * (0.18 + Math.random() * 0.28)
    );
    hingeGroup.add(plate);
    this.aircraftGroup.add(hingeGroup);

    const baseOpenAngle = 0.42 + Math.random() * 0.58;
    const flutterPhase = Math.random() * Math.PI * 2;
    const flutterAmp = 0.14 + Math.random() * 0.18;
    const axis: 'x' | 'z' = Math.random() < 0.72 ? 'x' : 'z';
    const rapierId = this.nextRapierId++;
    this.rapierWorld.spawnPanelJoint({
      id: rapierId,
      axis,
      baseOpenAngle,
      flutterAmp,
      flutterPhase,
      halfWidthM: 0.42 * plate.scale.x,
      halfLengthM: 0.56 * plate.scale.z,
    });

    this.tornPanels.push({
      hingeGroup,
      baseOpenAngle,
      flutterPhase,
      flutterAmp,
      axis,
      rapierId,
    });
  }

  /**
   * Records a persistent floating-origin-safe ground skid/scrape decal aligned flush
   * to the unified ground height (`groundAltitudeM`).
   */
  public recordGroundMark(
    origin: THREE.Vector3,
    worldContactPos: THREE.Vector3,
    forwardDir: THREE.Vector3,
    groundAltitudeM: number,
    kind: 'tire' | 'scrape',
    intensity: number = 0.75
  ): void {
    if (!this.enabled) return;
    buildLocalTangentBasis(origin, _tmpBasisEast, _tmpBasisUp, _tmpBasisNorth);
    _tmpDelta.subVectors(worldContactPos, origin);
    const localX = _tmpDelta.dot(_tmpBasisEast);
    const localZ = _tmpDelta.dot(_tmpBasisNorth);
    const fE = forwardDir.dot(_tmpBasisEast);
    const fN = forwardDir.dot(_tmpBasisNorth);
    const yawRad = Math.atan2(fE, -fN);
    const safeIntensity = THREE.MathUtils.clamp(intensity, 0.25, 1.0);

    const slot = this.groundMarks[this.groundMarkCursor];
    this.groundMarkCursor = (this.groundMarkCursor + 1) % MAX_GROUND_MARKS;
    slot.active = true;
    slot.anchorOrigin.copy(origin);
    slot.basisEast.copy(_tmpBasisEast);
    slot.basisUp.copy(_tmpBasisUp);
    slot.basisNorth.copy(_tmpBasisNorth);
    slot.localX = localX;
    slot.localY = groundAltitudeM + (kind === 'scrape' ? 0.14 : 0.11);
    slot.localZ = localZ;
    slot.yawRad = yawRad;
    slot.widthM = kind === 'scrape' ? 0.95 + safeIntensity * 1.15 : 0.52 + safeIntensity * 0.35;
    slot.lengthM = kind === 'scrape' ? 3.8 + safeIntensity * 2.8 : 2.9 + safeIntensity * 1.6;
    slot.ageSec = 0;
    slot.maxAgeSec = kind === 'scrape' ? 42 : 28;
  }

  private applyVertexDentToAirframe(
    localHitPoint: THREE.Vector3,
    localHitNormal: THREE.Vector3,
    radiusM: number,
    strengthM: number
  ): void {
    if (!this.aircraftGroup) return;
    this.aircraftGroup.updateMatrixWorld(true);
    const invGroup = _tmpMat.copy(this.aircraftGroup.matrixWorld).invert();
    const maxDentM = 0.38;
    let remainingVerts = this.budget.maxDeformVerticesPerHit;

    const hitSphere = new THREE.Sphere(localHitPoint.clone(), radiusM);
    const localMeshHit = new THREE.Vector3();
    const localMeshNormal = new THREE.Vector3();
    const meshToGroup = new THREE.Matrix4();
    const groupToMesh = new THREE.Matrix4();
    const normalMat = new THREE.Matrix3();
    const vRest = new THREE.Vector3();
    const vCurr = new THREE.Vector3();

    this.aircraftGroup.traverse((obj) => {
      if (remainingVerts <= 0) return;
      if (!(obj instanceof THREE.Mesh) || !obj.visible || !obj.geometry) return;
      const lowerName = (obj.name || '').toLowerCase();
      // Skip transparent flames/canopy glass/lights so dents stay realistic on metal skins
      if (
        lowerName.includes('flame') ||
        lowerName.includes('glow') ||
        lowerName.includes('plasma') ||
        lowerName.includes('canopy') ||
        lowerName.includes('windscreen') ||
        lowerName.includes('light') ||
        lowerName.includes('cockpit')
      ) {
        return;
      }
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (mat && mat.transparent && mat.opacity < 0.7) return;

      const posAttr = obj.geometry.getAttribute('position');
      if (!posAttr || posAttr.count < 3 || posAttr.count > 12000) return;

      if (!obj.geometry.boundingSphere) obj.geometry.computeBoundingSphere();
      if (!obj.geometry.boundingSphere) return;

      meshToGroup.multiplyMatrices(invGroup, obj.matrixWorld);
      const worldSphere = obj.geometry.boundingSphere.clone().applyMatrix4(meshToGroup);
      if (!worldSphere.intersectsSphere(hitSphere)) return;

      // Lazy clone so we never mutate shared geometries
      let record = this.deformedMeshes.get(obj);
      if (!record) {
        const cloned = obj.geometry.clone();
        const clonedPos = cloned.getAttribute('position') as THREE.BufferAttribute;
        const restPositions = new Float32Array(clonedPos.array as ArrayLike<number>);
        record = {
          mesh: obj,
          originalGeometry: obj.geometry,
          clonedGeometry: cloned,
          restPositions,
        };
        obj.geometry = cloned;
        this.deformedMeshes.set(obj, record);
      }

      const clonedPos = record.clonedGeometry.getAttribute('position') as THREE.BufferAttribute;
      groupToMesh.copy(meshToGroup).invert();
      localMeshHit.copy(localHitPoint).applyMatrix4(groupToMesh);
      normalMat.getNormalMatrix(groupToMesh);
      localMeshNormal.copy(localHitNormal).applyMatrix3(normalMat).normalize();

      const scaleFactor = Math.max(
        0.2,
        groupToMesh.getMaxScaleOnAxis()
      );
      const meshRadius = radiusM * scaleFactor;
      const meshStrength = Math.min(0.28, strengthM * scaleFactor);
      const meshMaxDent = Math.min(0.46, maxDentM * scaleFactor);

      let modified = false;
      const count = Math.min(clonedPos.count, remainingVerts);
      for (let i = 0; i < clonedPos.count && remainingVerts > 0; i++) {
        const i3 = i * 3;
        vRest.set(
          record.restPositions[i3],
          record.restPositions[i3 + 1],
          record.restPositions[i3 + 2]
        );
        if (vRest.distanceToSquared(localMeshHit) > meshRadius * meshRadius) continue;

        vCurr.set(clonedPos.getX(i), clonedPos.getY(i), clonedPos.getZ(i));
        const next = computeSoftbodyVertexDisplacement({
          restPos: { x: vRest.x, y: vRest.y, z: vRest.z },
          currentPos: { x: vCurr.x, y: vCurr.y, z: vCurr.z },
          hitPos: { x: localMeshHit.x, y: localMeshHit.y, z: localMeshHit.z },
          hitNormal: { x: localMeshNormal.x, y: localMeshNormal.y, z: localMeshNormal.z },
          radiusM: meshRadius,
          strengthM: meshStrength,
          maxDentM: meshMaxDent,
        });
        clonedPos.setXYZ(i, next.x, next.y, next.z);
        modified = true;
        remainingVerts -= 1;
      }

      if (modified && count > 0) {
        clonedPos.needsUpdate = true;
        record.clonedGeometry.computeVertexNormals();
      }
    });
  }

  private detachPart(
    partId: BreakupPartId,
    origin: THREE.Vector3,
    aircraftQuat: THREE.Quaternion,
    aircraftVel: THREE.Vector3,
    groundAltitudeM: number,
    impactSpeedMs: number,
    isWater: boolean
  ): void {
    const bindings = this.partBindings.get(partId);
    const spec = BREAKUP_PART_SPECS[partId];

    // Add persistent smoke/fire root anchor on the aircraft socket (respecting budget cap)
    if (this.smokeAnchors.length < this.budget.maxSmokeAnchors) {
      const socket =
        bindings && bindings.length > 0
          ? bindings[0].localCenter.clone()
          : new THREE.Vector3(
              spec.fallbackLocalSocket.x,
              spec.fallbackLocalSocket.y,
              spec.fallbackLocalSocket.z
            );
      this.smokeAnchors.push({
        partId,
        localPos: socket,
        isEngineOrFuel: spec.isFuelOrEngine,
        cooldown: 0,
      });
    }

    // Special path: mid-fuselage split (supports both named aft nodes and single-mesh safe Z-axis slicing)
    if (partId === 'fuselage_aft' && (!bindings || bindings.length === 0)) {
      this.splitUnifiedFuselageAtMidpoint(
        origin,
        aircraftQuat,
        aircraftVel,
        groundAltitudeM,
        impactSpeedMs,
        isWater
      );
      return;
    }

    if (!bindings || bindings.length === 0) return;

    // Enforce max concurrent debris cap
    while (this.detachedFragments.length >= this.budget.maxDebris) {
      const oldest = this.detachedFragments.shift();
      if (oldest) this.restoreDetachedRecord(oldest);
    }

    // Average local center of grouped nodes (e.g., wing + aileron + flap)
    const center = new THREE.Vector3();
    let maxRadius = 0.45;
    for (const b of bindings) {
      center.add(b.localCenter);
      maxRadius = Math.max(maxRadius, b.radiusM);
    }
    center.divideScalar(bindings.length);

    buildLocalTangentBasis(origin, _tmpBasisEast, _tmpBasisUp, _tmpBasisNorth);

    const wrapper = new THREE.Group();
    wrapper.name = `debris_${partId}`;
    const innerPivot = new THREE.Group();
    innerPivot.position.copy(center).negate();
    wrapper.add(innerPivot);

    // Move actual model subtrees cleanly into the wrapper pivot
    for (const b of bindings) {
      b.originalParent.remove(b.node);
      b.node.position.copy(b.localPos);
      b.node.quaternion.copy(b.localQuat);
      b.node.scale.copy(b.localScale);
      b.node.visible = b.originalVisible;
      innerPivot.add(b.node);
    }

    // Transform local offset & aircraft velocity into tangent frame (east, up, north)
    const worldOffset = center.clone().applyQuaternion(aircraftQuat);
    const startX = worldOffset.dot(_tmpBasisEast);
    const startY = origin.length() - 6371000 + worldOffset.dot(_tmpBasisUp);
    const startZ = worldOffset.dot(_tmpBasisNorth);
    const safeStartY = Math.max(groundAltitudeM + maxRadius + 0.15, startY);

    const sepDir = new THREE.Vector3(
      center.x !== 0 ? Math.sign(center.x) : (Math.random() - 0.5) * 1.4,
      0.55 + Math.random() * 0.35,
      center.z > 0 ? 0.35 : -0.25
    )
      .normalize()
      .applyQuaternion(aircraftQuat);
    const sepSpeed = Math.min(18, Math.max(4.5, impactSpeedMs * 0.38));

    const combinedVel = _tmpVel
      .copy(aircraftVel)
      .multiplyScalar(isWater ? 0.55 : 0.78)
      .addScaledVector(sepDir, sepSpeed);

    _tmpEuler.setFromQuaternion(aircraftQuat, 'YXZ');
    wrapper.position.copy(worldOffset);
    wrapper.quaternion.copy(aircraftQuat);
    this.debrisRoot.add(wrapper);

    const kin: DebrisKinematicsState = {
      pos: { x: startX, y: safeStartY, z: startZ },
      vel: {
        x: combinedVel.dot(_tmpBasisEast),
        y: Math.max(2.2, combinedVel.dot(_tmpBasisUp) + 3.2),
        z: combinedVel.dot(_tmpBasisNorth),
      },
      rotEuler: { x: _tmpEuler.x, y: _tmpEuler.y, z: _tmpEuler.z },
      angVel: {
        x: (Math.random() - 0.5) * 5.2,
        y: (Math.random() - 0.5) * 4.4,
        z: (Math.random() - 0.5) * 6.0,
      },
      radiusM: maxRadius,
      ageSec: 0,
      onGround: false,
      bounceCount: 0,
      isEngineOrFuel: spec.isFuelOrEngine,
    };
    const rapierId = this.nextRapierId++;
    this.rapierWorld.syncGroundHeight(groundAltitudeM, isWater);
    this.rapierWorld.spawnDebrisBody({
      id: rapierId,
      pos: kin.pos,
      vel: kin.vel,
      rotEuler: kin.rotEuler,
      angVel: kin.angVel,
      radiusM: kin.radiusM,
      isWater,
      isEngineOrFuel: kin.isEngineOrFuel,
    });

    this.detachedFragments.push({
      partId,
      wrapper,
      innerPivot,
      bindings,
      anchorOrigin: origin.clone(),
      basisUp: _tmpBasisUp.clone(),
      basisEast: _tmpBasisEast.clone(),
      basisNorth: _tmpBasisNorth.clone(),
      kin,
      smokeCooldown: 0,
      rapierId,
    });
  }

  /**
   * Slices a unified single-mesh fuselage along local Z = this.fuselageSplitZ so the front half
   * (cockpit/nose) stays visible as the primary tracking anchor while the aft half detaches as a
   * rigid-body burning tail section complete with charred cross-section bulkhead caps.
   */
  private splitUnifiedFuselageAtMidpoint(
    origin: THREE.Vector3,
    aircraftQuat: THREE.Quaternion,
    aircraftVel: THREE.Vector3,
    groundAltitudeM: number,
    impactSpeedMs: number,
    isWater: boolean
  ): void {
    if (!this.aircraftGroup || this.fuselageSplitState.active) return;
    this.aircraftGroup.updateMatrixWorld(true);
    const invGroup = new THREE.Matrix4().copy(this.aircraftGroup.matrixWorld).invert();
    const splitZ = this.fuselageSplitZ;

    // Enforce max concurrent debris cap
    while (this.detachedFragments.length >= this.budget.maxDebris) {
      const oldest = this.detachedFragments.shift();
      if (oldest) this.restoreDetachedRecord(oldest);
    }

    buildLocalTangentBasis(origin, _tmpBasisEast, _tmpBasisUp, _tmpBasisNorth);

    const aftCenter = new THREE.Vector3(0, 0, splitZ + 2.8);
    const wrapper = new THREE.Group();
    wrapper.name = 'debris_fuselage_aft';
    const innerPivot = new THREE.Group();
    innerPivot.position.copy(aftCenter).negate();
    wrapper.add(innerPivot);

    const slicedMeshes: SlicedFuselageMeshRecord[] = [];
    const movedMeshes: MovedWholeMeshRecord[] = [];
    const movedBindings: PartNodeBinding[] = [];
    const bulkheadCaps: THREE.Mesh[] = [];

    let cutHalfW = 0.72;
    let cutHalfH = 0.56;
    let cutCenterY = 0.0;

    // 1. Collect candidate opaque non-cockpit meshes attached directly under aircraftGroup (excluding detached parts)
    const meshesToInspect: THREE.Mesh[] = [];
    const wholeAftChildren: THREE.Object3D[] = [];
    const aftPartIds: BreakupPartId[] = [
      'left_tail',
      'right_tail',
      'vtail_left',
      'vtail_right',
      'engine_center',
      'engine_left',
      'engine_right',
    ];
    for (const apId of aftPartIds) {
      const list = this.partBindings.get(apId);
      if (!list) continue;
      for (const b of list) {
        if (b.node.parent === b.originalParent && b.localCenter.z > splitZ - 0.5) {
          wholeAftChildren.push(b.node);
          movedBindings.push(b);
          this.damageState.parts[apId].detached = true;
        }
      }
    }
    const aftSet = new Set<THREE.Object3D>(wholeAftChildren);

    this.aircraftGroup.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh) || !obj.visible || !obj.geometry) return;
      // Skip anything already inside an aft subtree we are moving intact
      let cur: THREE.Object3D | null = obj;
      while (cur && cur !== this.aircraftGroup) {
        if (aftSet.has(cur)) return;
        cur = cur.parent;
      }
      const lower = (obj.name || '').toLowerCase();
      if (
        lower.includes('cockpit') ||
        lower.includes('flight_deck') ||
        lower.includes('canopy') ||
        lower.includes('windscreen') ||
        lower.includes('light') ||
        lower.includes('flame') ||
        lower.includes('plume') ||
        lower.includes('haze') ||
        lower.includes('plasma') ||
        lower.includes('shadow')
      ) {
        return;
      }
      const mat = Array.isArray(obj.material) ? obj.material[0] : obj.material;
      if (mat && mat.transparent && mat.opacity < 0.55) return;
      meshesToInspect.push(obj);
    });

    const meshToGroup = new THREE.Matrix4();
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    const pC = new THREE.Vector3();

    for (const mesh of meshesToInspect) {
      const posAttr = mesh.geometry.getAttribute('position');
      if (!posAttr || posAttr.count < 3) continue;
      meshToGroup.multiplyMatrices(invGroup, mesh.matrixWorld);
      if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
      if (!mesh.geometry.boundingBox) continue;
      const gBox = mesh.geometry.boundingBox.clone().applyMatrix4(meshToGroup);

      // Entirely in front of split plane -> keep untouched on front fuselage
      if (gBox.max.z <= splitZ + 0.05) continue;

      // Entirely aft of split plane -> move whole mesh to detached aft section
      if (gBox.min.z >= splitZ - 0.05 && mesh.parent) {
        const rec: MovedWholeMeshRecord = {
          mesh,
          originalParent: mesh.parent,
          localPos: mesh.position.clone(),
          localQuat: mesh.quaternion.clone(),
          localScale: mesh.scale.clone(),
          originalVisible: mesh.visible,
        };
        const localMat = new THREE.Matrix4().multiplyMatrices(invGroup, mesh.matrixWorld);
        mesh.parent.remove(mesh);
        mesh.position.setFromMatrixPosition(localMat);
        mesh.quaternion.setFromRotationMatrix(localMat);
        mesh.scale.setFromMatrixScale(localMat);
        innerPivot.add(mesh);
        movedMeshes.push(rec);
        continue;
      }

      // Spans across splitZ -> safely partition triangles into frontGeometry & aftGeometry
      const idxAttr = mesh.geometry.getIndex();
      const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);
      if (triCount < 1) continue;

      const frontIdx: number[] = [];
      const aftIdx: number[] = [];
      for (let t = 0; t < triCount; t++) {
        const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
        const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;
        pA.fromBufferAttribute(posAttr, i0).applyMatrix4(meshToGroup);
        pB.fromBufferAttribute(posAttr, i1).applyMatrix4(meshToGroup);
        pC.fromBufferAttribute(posAttr, i2).applyMatrix4(meshToGroup);
        const cz = (pA.z + pB.z + pC.z) / 3;
        if (cz <= splitZ) {
          frontIdx.push(i0, i1, i2);
        } else {
          aftIdx.push(i0, i1, i2);
        }
      }

      // Guard against empty front slice on a single mesh
      if (frontIdx.length === 0 || aftIdx.length === 0) continue;

      const baseGeo = mesh.geometry;
      const frontGeo = baseGeo.clone();
      const aftGeo = baseGeo.clone();
      frontGeo.setIndex(frontIdx);
      aftGeo.setIndex(aftIdx);
      frontGeo.computeBoundingBox();
      frontGeo.computeBoundingSphere();
      aftGeo.computeBoundingBox();
      aftGeo.computeBoundingSphere();

      const size = gBox.getSize(_tmpSize);
      if (size.x > 0.9 && size.x < 3.6 && size.z > 4.0) {
        cutHalfW = THREE.MathUtils.clamp(size.x * 0.36, 0.55, 1.05);
        cutHalfH = THREE.MathUtils.clamp(size.y * 0.34, 0.45, 0.78);
        cutCenterY = gBox.getCenter(_tmpCenter).y;
      }

      const aftClone = new THREE.Mesh(aftGeo, mesh.material);
      aftClone.name = `${mesh.name || 'fuselage'}_aft_slice`;
      aftClone.castShadow = mesh.castShadow;
      aftClone.receiveShadow = mesh.receiveShadow;
      aftClone.position.setFromMatrixPosition(meshToGroup);
      aftClone.quaternion.setFromRotationMatrix(meshToGroup);
      aftClone.scale.setFromMatrixScale(meshToGroup);
      innerPivot.add(aftClone);

      const wasDeformed = this.deformedMeshes.has(mesh);
      mesh.geometry = frontGeo;

      slicedMeshes.push({
        mesh,
        originalGeometry: baseGeo,
        frontGeometry: frontGeo,
        aftGeometry: aftGeo,
        aftCloneMesh: aftClone,
        wasDeformedBeforeSplit: wasDeformed,
      });
    }

    // Move intact aft tail / engine subtrees into the detached aft wrapper
    for (const b of movedBindings) {
      b.originalParent.remove(b.node);
      b.node.position.copy(b.localPos);
      b.node.quaternion.copy(b.localQuat);
      b.node.scale.copy(b.localScale);
      b.node.visible = b.originalVisible;
      innerPivot.add(b.node);
    }

    // Add charred structural bulkhead plates on BOTH cut faces so halves look solid & torn open
    const capGeo = new THREE.CylinderGeometry(cutHalfW, cutHalfW * 0.92, 0.18, 12);
    capGeo.rotateX(Math.PI / 2);
    capGeo.scale(1, Math.max(0.55, cutHalfH / Math.max(0.35, cutHalfW)), 1);
    const frontCap = new THREE.Mesh(capGeo, this.bulkheadMaterial);
    frontCap.name = 'fuselage_front_bulkhead_cap';
    frontCap.position.set(0, cutCenterY, splitZ + 0.04);
    this.aircraftGroup.add(frontCap);
    bulkheadCaps.push(frontCap);

    const aftCap = new THREE.Mesh(capGeo.clone(), this.bulkheadMaterial);
    aftCap.name = 'fuselage_aft_bulkhead_cap';
    aftCap.position.set(0, cutCenterY, splitZ + 0.08);
    innerPivot.add(aftCap);
    bulkheadCaps.push(aftCap);

    // Ensure at least one visible fragment piece exists inside wrapper
    if (slicedMeshes.length === 0 && movedMeshes.length === 0 && movedBindings.length === 0) {
      const fallbackChunk = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 1.1, 3.6),
        this.bulkheadMaterial
      );
      fallbackChunk.position.copy(aftCenter);
      innerPivot.add(fallbackChunk);
      bulkheadCaps.push(fallbackChunk);
    }

    const worldOffset = aftCenter.clone().applyQuaternion(aircraftQuat);
    const startX = worldOffset.dot(_tmpBasisEast);
    const startY = origin.length() - 6371000 + worldOffset.dot(_tmpBasisUp);
    const startZ = worldOffset.dot(_tmpBasisNorth);
    const safeStartY = Math.max(groundAltitudeM + 1.4, startY);

    const sepDir = new THREE.Vector3(
      (Math.random() - 0.5) * 0.65,
      0.48,
      0.85
    )
      .normalize()
      .applyQuaternion(aircraftQuat);
    const sepSpeed = Math.min(20, Math.max(6.5, impactSpeedMs * 0.42));
    const combinedVel = _tmpVel
      .copy(aircraftVel)
      .multiplyScalar(isWater ? 0.5 : 0.72)
      .addScaledVector(sepDir, sepSpeed);

    _tmpEuler.setFromQuaternion(aircraftQuat, 'YXZ');
    wrapper.position.copy(worldOffset);
    wrapper.quaternion.copy(aircraftQuat);
    this.debrisRoot.add(wrapper);

    this.fuselageSplitState = {
      active: true,
      splitZ,
      slicedMeshes,
      movedMeshes,
      bulkheadCaps,
      wrapper,
    };

    // Recompute aero bias now that aft tail/engines detached with the rear fuselage
    this.cachedBias = computeBreakupAeroBias(this.damageState);
    this.cachedPaperDoll = buildPaperDollSnapshot(this.damageState, this.cachedBias);

    const aftKin: DebrisKinematicsState = {
      pos: { x: startX, y: safeStartY, z: startZ },
      vel: {
        x: combinedVel.dot(_tmpBasisEast),
        y: Math.max(2.6, combinedVel.dot(_tmpBasisUp) + 3.0),
        z: combinedVel.dot(_tmpBasisNorth),
      },
      rotEuler: { x: _tmpEuler.x, y: _tmpEuler.y, z: _tmpEuler.z },
      angVel: {
        x: (Math.random() - 0.5) * 3.8 + 1.1,
        y: (Math.random() - 0.5) * 3.2,
        z: (Math.random() - 0.5) * 4.2,
      },
      radiusM: 1.5,
      ageSec: 0,
      onGround: false,
      bounceCount: 0,
      isEngineOrFuel: true,
    };
    const rapierId = this.nextRapierId++;
    this.rapierWorld.syncGroundHeight(groundAltitudeM, isWater);
    this.rapierWorld.spawnDebrisBody({
      id: rapierId,
      pos: aftKin.pos,
      vel: aftKin.vel,
      rotEuler: aftKin.rotEuler,
      angVel: aftKin.angVel,
      radiusM: aftKin.radiusM,
      isWater,
      isEngineOrFuel: true,
    });

    this.detachedFragments.push({
      partId: 'fuselage_aft',
      wrapper,
      innerPivot,
      bindings: movedBindings,
      anchorOrigin: origin.clone(),
      basisUp: _tmpBasisUp.clone(),
      basisEast: _tmpBasisEast.clone(),
      basisNorth: _tmpBasisNorth.clone(),
      kin: aftKin,
      smokeCooldown: 0,
      rapierId,
    });
  }

  private spawnMetalShards(
    origin: THREE.Vector3,
    aircraftQuat: THREE.Quaternion,
    aircraftVel: THREE.Vector3,
    localPoint: THREE.Vector3,
    groundAltitudeM: number,
    impactSpeedMs: number,
    isWater: boolean
  ): void {
    buildLocalTangentBasis(origin, _tmpBasisEast, _tmpBasisUp, _tmpBasisNorth);
    const worldOffset = localPoint.clone().applyQuaternion(aircraftQuat);
    const baseAlt = Math.max(
      groundAltitudeM + 0.4,
      origin.length() - 6371000 + worldOffset.dot(_tmpBasisUp)
    );
    const shardCount = this.budget.shardCountPerBreakup;
    const baseVx = aircraftVel.dot(_tmpBasisEast) * (isWater ? 0.5 : 0.72);
    const baseVy = Math.max(2.0, aircraftVel.dot(_tmpBasisUp) * 0.5);
    const baseVz = aircraftVel.dot(_tmpBasisNorth) * (isWater ? 0.5 : 0.72);

    const shardTone = new THREE.Color();
    for (let i = 0; i < shardCount; i++) {
      const slotIdx = this.shardCursor;
      const slot = this.shards[slotIdx];
      this.shardCursor = (this.shardCursor + 1) % MAX_SHARD_POOL;
      const spread = 12 + Math.min(26, impactSpeedMs * 0.65);
      slot.active = true;
      slot.anchorOrigin.copy(origin);
      slot.basisUp.copy(_tmpBasisUp);
      slot.basisEast.copy(_tmpBasisEast);
      slot.basisNorth.copy(_tmpBasisNorth);
      slot.scale = 0.42 + Math.random() * 1.35;
      slot.maxAgeSec = 8 + Math.random() * 6;
      slot.kin.pos.x = worldOffset.dot(_tmpBasisEast) + (Math.random() - 0.5) * 1.8;
      slot.kin.pos.y = baseAlt + Math.random() * 0.8;
      slot.kin.pos.z = worldOffset.dot(_tmpBasisNorth) + (Math.random() - 0.5) * 1.8;
      slot.kin.vel.x = baseVx + (Math.random() - 0.5) * spread * 2.2;
      slot.kin.vel.y = baseVy + 4.0 + Math.random() * spread * 0.95;
      slot.kin.vel.z = baseVz + (Math.random() - 0.5) * spread * 2.2;
      slot.kin.rotEuler.x = Math.random() * Math.PI * 2;
      slot.kin.rotEuler.y = Math.random() * Math.PI * 2;
      slot.kin.rotEuler.z = Math.random() * Math.PI * 2;
      slot.kin.angVel.x = (Math.random() - 0.5) * 15;
      slot.kin.angVel.y = (Math.random() - 0.5) * 15;
      slot.kin.angVel.z = (Math.random() - 0.5) * 15;
      slot.kin.radiusM = 0.24 * slot.scale;
      slot.kin.ageSec = 0;
      slot.kin.onGround = false;
      slot.kin.bounceCount = 0;
      slot.kin.isEngineOrFuel = false;
      if (i % 5 === 0 && !isWater) {
        shardTone.setHex(0xb45309); // scorched hot metal fragment
      } else if (i % 2 === 0) {
        shardTone.setHex(0x1f2937); // charred composite/gunmetal
      } else {
        shardTone.setHex(0x64748b); // torn aluminum skin
      }
      slot.color.copy(shardTone);
      this.shardMesh.setColorAt(slotIdx, shardTone);
    }
    if (this.shardMesh.instanceColor) {
      this.shardMesh.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Per-frame update for detached debris fragments, metal shards, and smoke/fire trails.
   */
  public update(
    dt: number,
    currentOrigin: THREE.Vector3,
    aircraftQuat: THREE.Quaternion,
    aircraftVel: THREE.Vector3,
    groundAltitudeM: number,
    isWater: boolean,
    spawnParticle?: SoftbodyParticleSpawnFn
  ): void {
    const safeDt = Math.max(0.001, Math.min(0.05, dt));
    if (this.impactCooldown > 0) {
      this.impactCooldown = Math.max(0, this.impactCooldown - safeDt);
    }

    const density = this.budget.particleDensity;
    const smokeInterval = density >= 0.9 ? 0.055 : density >= 0.7 ? 0.085 : 0.13;

    // 1. Update aircraft broken socket smoke & fire plumes
    if (spawnParticle && this.smokeAnchors.length > 0 && this.aircraftGroup) {
      for (const anchor of this.smokeAnchors) {
        anchor.cooldown -= safeDt;
        if (anchor.cooldown > 0) continue;
        anchor.cooldown = smokeInterval + Math.random() * 0.025;

        _tmpWorldPos
          .copy(anchor.localPos)
          .applyQuaternion(aircraftQuat)
          .add(currentOrigin);
        _tmpVel.copy(aircraftVel).multiplyScalar(0.38);

        // Thick dark rising soot smoke plume
        spawnParticle(
          _tmpWorldPos,
          currentOrigin,
          _tmpVel,
          (anchor.isEngineOrFuel ? 2.15 : 1.45) + Math.random() * 0.65,
          1.85 + Math.random() * 0.75,
          anchor.isEngineOrFuel ? '#09090b' : '#18181b',
          0.78
        );
        // Flickering bright orange-yellow fire core on engine/fuel/split sockets
        if (anchor.isEngineOrFuel && Math.random() < Math.max(0.65, 0.85 * density)) {
          spawnParticle(
            _tmpWorldPos,
            currentOrigin,
            _tmpVel,
            1.05 + Math.random() * 0.55,
            0.46 + Math.random() * 0.22,
            Math.random() < 0.55 ? '#f97316' : '#fde047',
            0.9
          );
        }
      }
    }

    // 2. Step Rapier3D physics world (synced to unified groundAltitudeM) & detached debris fragments
    const airSpeed = aircraftVel.length();
    if (this.rapierWorld.isReady()) {
      this.rapierWorld.syncGroundHeight(groundAltitudeM, isWater);
      this.rapierWorld.step(safeDt, airSpeed);
    }
    for (let i = 0; i < this.detachedFragments.length; i++) {
      const rec = this.detachedFragments[i];
      const prevGround = rec.kin.onGround;
      const anchorAltBase = rec.anchorOrigin.length() - 6371000;
      const prevY = rec.kin.pos.y;
      if (!this.rapierWorld.syncDebrisKinematics(rec.rapierId, rec.kin)) {
        stepDebrisFragment(rec.kin, safeDt, groundAltitudeM, isWater);
      }

      // Reconstruct world-relative position from double-precision origin delta + local tangent offset
      _tmpDelta
        .copy(rec.anchorOrigin)
        .sub(currentOrigin)
        .addScaledVector(rec.basisEast, rec.kin.pos.x)
        .addScaledVector(rec.basisNorth, rec.kin.pos.z)
        .addScaledVector(rec.basisUp, rec.kin.pos.y - anchorAltBase);
      rec.wrapper.position.copy(_tmpDelta);
      _tmpEuler.set(rec.kin.rotEuler.x, rec.kin.rotEuler.y, rec.kin.rotEuler.z, 'YXZ');
      rec.wrapper.quaternion.setFromEuler(_tmpEuler);

      // Emit trailing black smoke/fire from detached debris while moving or burning
      if (spawnParticle && rec.kin.ageSec < 18) {
        rec.smokeCooldown -= safeDt;
        const justBounced = !prevGround && rec.kin.bounceCount > 0 && prevY > rec.kin.pos.y;
        if (rec.smokeCooldown <= 0 || justBounced) {
          rec.smokeCooldown = smokeInterval * 1.45;
          _tmpWorldPos.copy(currentOrigin).add(_tmpDelta);
          _tmpZero.set(0, 1.4, 0);
          spawnParticle(
            _tmpWorldPos,
            currentOrigin,
            _tmpZero,
            justBounced ? 1.5 : rec.kin.isEngineOrFuel ? 1.35 : 0.85,
            1.6,
            justBounced && isWater ? '#e0f2fe' : '#0f172a',
            0.72
          );
          if (rec.kin.isEngineOrFuel && rec.kin.ageSec < 11 && Math.random() < 0.6 * density) {
            spawnParticle(
              _tmpWorldPos,
              currentOrigin,
              _tmpZero,
              0.78,
              0.38,
              '#fb923c',
              0.88
            );
          }
        }
      }
    }

    // 3. Step pooled metal shard instanced mesh
    let activeCount = 0;
    for (let i = 0; i < MAX_SHARD_POOL; i++) {
      const shard = this.shards[i];
      if (!shard.active) continue;
      stepDebrisFragment(shard.kin, safeDt, groundAltitudeM, isWater);
      if (shard.kin.ageSec >= shard.maxAgeSec) {
        shard.active = false;
        continue;
      }
      const fade =
        shard.kin.ageSec > shard.maxAgeSec - 1.5
          ? Math.max(0.01, (shard.maxAgeSec - shard.kin.ageSec) / 1.5)
          : 1.0;
      const anchorAltBase = shard.anchorOrigin.length() - 6371000;
      _tmpDelta
        .copy(shard.anchorOrigin)
        .sub(currentOrigin)
        .addScaledVector(shard.basisEast, shard.kin.pos.x)
        .addScaledVector(shard.basisNorth, shard.kin.pos.z)
        .addScaledVector(shard.basisUp, shard.kin.pos.y - anchorAltBase);
      _tmpEuler.set(shard.kin.rotEuler.x, shard.kin.rotEuler.y, shard.kin.rotEuler.z, 'YXZ');
      _tmpQuat.setFromEuler(_tmpEuler);
      _tmpScale.setScalar(shard.scale * fade);
      _tmpMat.compose(_tmpDelta, _tmpQuat, _tmpScale);
      this.shardMesh.setMatrixAt(activeCount, _tmpMat);
      this.shardMesh.setColorAt(activeCount, shard.color);
      activeCount++;
    }
    this.shardMesh.count = activeCount;
    if (activeCount > 0 || this.shardMesh.visible) {
      this.shardMesh.instanceMatrix.needsUpdate = true;
      if (this.shardMesh.instanceColor) {
        this.shardMesh.instanceColor.needsUpdate = true;
      }
      this.shardMesh.visible = activeCount > 0;
    }

    // 4. Flutter hinged torn skin panels via Rapier3D revolute joints (fallback to sinusoidal wave)
    if (this.tornPanels.length > 0) {
      const flutterFreq = 9 + Math.min(28, airSpeed * 0.14);
      for (let i = 0; i < this.tornPanels.length; i++) {
        const tp = this.tornPanels[i];
        const jointAngle = this.rapierWorld.getPanelJointAngle(tp.rapierId);
        let angle: number;
        if (jointAngle !== null && Number.isFinite(jointAngle)) {
          angle = jointAngle;
        } else {
          tp.flutterPhase += safeDt * flutterFreq;
          angle = tp.baseOpenAngle + Math.sin(tp.flutterPhase) * tp.flutterAmp;
        }
        if (tp.axis === 'x') {
          tp.hingeGroup.rotation.x = angle;
        } else {
          tp.hingeGroup.rotation.z = angle;
        }
      }
    }

    // 5. Update pooled floating-origin-safe ground skid / scrape mark decals
    let markCount = 0;
    for (let i = 0; i < MAX_GROUND_MARKS; i++) {
      const mk = this.groundMarks[i];
      if (!mk.active) continue;
      mk.ageSec += safeDt;
      if (mk.ageSec >= mk.maxAgeSec) {
        mk.active = false;
        continue;
      }
      const fade =
        mk.ageSec > mk.maxAgeSec - 6 ? Math.max(0.05, (mk.maxAgeSec - mk.ageSec) / 6) : 1.0;
      const anchorAltBase = mk.anchorOrigin.length() - 6371000;
      _tmpDelta
        .copy(mk.anchorOrigin)
        .sub(currentOrigin)
        .addScaledVector(mk.basisEast, mk.localX)
        .addScaledVector(mk.basisNorth, mk.localZ)
        .addScaledVector(mk.basisUp, mk.localY - anchorAltBase);
      _tmpSouth.copy(mk.basisNorth).negate();
      _tmpMat.makeBasis(mk.basisEast, mk.basisUp, _tmpSouth);
      _tmpQuat.setFromRotationMatrix(_tmpMat);
      _tmpEuler.set(0, mk.yawRad, 0);
      _tmpQuat.multiply(_qYawHelper.setFromEuler(_tmpEuler));
      _tmpScale.set(mk.widthM, 1, mk.lengthM * fade);
      _tmpMat.compose(_tmpDelta, _tmpQuat, _tmpScale);
      this.groundMarkMesh.setMatrixAt(markCount, _tmpMat);
      markCount++;
    }
    this.groundMarkMesh.count = markCount;
    if (markCount > 0 || this.groundMarkMesh.visible) {
      this.groundMarkMesh.instanceMatrix.needsUpdate = true;
      this.groundMarkMesh.visible = markCount > 0;
    }
  }

  private restoreDetachedRecord(rec: DetachedFragmentRecord): void {
    this.rapierWorld.removeDebrisBody(rec.rapierId);
    this.debrisRoot.remove(rec.wrapper);
    for (const b of rec.bindings) {
      rec.innerPivot.remove(b.node);
      b.node.position.copy(b.localPos);
      b.node.quaternion.copy(b.localQuat);
      b.node.scale.copy(b.localScale);
      b.node.visible = b.originalVisible;
      b.originalParent.add(b.node);
    }
  }

  /**
   * Instantly restores all dented vertices, re-attaches every detached aircraft subtree,
   * clears all debris/shards/smoke anchors, and resets aerodynamic bias to identity.
   */
  public repairAll(): void {
    // 1. Restore sliced fuselage meshes & remove/dispose bulkhead caps
    if (this.fuselageSplitState.active) {
      for (const s of this.fuselageSplitState.slicedMeshes) {
        s.mesh.geometry = s.originalGeometry;
        s.frontGeometry.dispose();
        s.aftGeometry.dispose();
        s.aftCloneMesh.parent?.remove(s.aftCloneMesh);
      }
      for (const m of this.fuselageSplitState.movedMeshes) {
        m.mesh.parent?.remove(m.mesh);
        m.mesh.position.copy(m.localPos);
        m.mesh.quaternion.copy(m.localQuat);
        m.mesh.scale.copy(m.localScale);
        m.mesh.visible = m.originalVisible;
        m.originalParent.add(m.mesh);
      }
      for (const cap of this.fuselageSplitState.bulkheadCaps) {
        cap.parent?.remove(cap);
        cap.geometry.dispose();
      }
      this.fuselageSplitState = {
        active: false,
        splitZ: this.fuselageSplitZ,
        slicedMeshes: [],
        movedMeshes: [],
        bulkheadCaps: [],
        wrapper: null,
      };
    }

    // 2. Restore every detached node back to its exact original parent & transform
    for (let i = this.detachedFragments.length - 1; i >= 0; i--) {
      this.restoreDetachedRecord(this.detachedFragments[i]);
    }
    this.detachedFragments = [];

    // 3. Restore original un-dented geometries and strictly dispose temporary cloned buffers
    for (const record of this.deformedMeshes.values()) {
      record.mesh.geometry = record.originalGeometry;
      record.clonedGeometry.dispose();
    }
    this.deformedMeshes.clear();

    // 4. Clear torn panels, ground marks, shards & smoke/fire anchors
    for (const tp of this.tornPanels) {
      tp.hingeGroup.parent?.remove(tp.hingeGroup);
    }
    this.tornPanels = [];
    for (let i = 0; i < MAX_GROUND_MARKS; i++) {
      this.groundMarks[i].active = false;
    }
    this.groundMarkMesh.count = 0;
    this.groundMarkMesh.visible = false;
    for (let i = 0; i < MAX_SHARD_POOL; i++) {
      this.shards[i].active = false;
    }
    this.shardMesh.count = 0;
    this.shardMesh.visible = false;
    this.smokeAnchors = [];
    this.impactCooldown = 0;
    this.rapierWorld.clearAll();

    // 5. Reset pure damage state, aero bias & paper-doll snapshot
    this.damageState = createInitialSoftbodyDamageState();
    this.cachedBias = computeBreakupAeroBias(this.damageState);
    this.cachedPaperDoll = buildPaperDollSnapshot(this.damageState, this.cachedBias);
  }

  public dispose(): void {
    this.repairAll();
    this.rapierWorld.dispose();
    this.partBindings.clear();
    this.aircraftGroup = null;
    this.debrisRoot.remove(this.shardMesh);
    this.debrisRoot.remove(this.groundMarkMesh);
    this.shardGeometry.dispose();
    this.shardMaterial.dispose();
    this.groundMarkGeometry.dispose();
    this.groundMarkMaterial.dispose();
    this.tornPanelGeometry.dispose();
    this.tornPanelMaterial.dispose();
    this.bulkheadMaterial.dispose();
    this.scene.remove(this.debrisRoot);
  }
}
